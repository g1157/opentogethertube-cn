use std::error::Error as StdError;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};

use anyhow::{anyhow, Context};
use bytes::Bytes;
use futures_util::Future;
use http_body_util::combinators::BoxBody;
use http_body_util::{BodyExt, Full, LengthLimitError, Limited};
use hyper::header::{HeaderMap, HeaderName, HeaderValue};
use hyper::service::Service;
use hyper::StatusCode;
use hyper::{body::Incoming as IncomingBody, Request, Response};
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::Client as HyperClient;
use hyper_util::rt::TokioExecutor;

type BoxError = Box<dyn std::error::Error + Send + Sync>;
type ServiceBody = BoxBody<Bytes, BoxError>;

fn boxed_full(bytes: impl Into<Bytes>) -> ServiceBody {
    http_body_util::BodyExt::boxed(Full::new(bytes.into()).map_err(|never| match never {}))
}

fn box_infallible_body(body: Full<Bytes>) -> ServiceBody {
    http_body_util::BodyExt::boxed(body.map_err(|never| match never {}))
}
use once_cell::sync::Lazy;
use ott_balancer_protocol::{Region, RoomName};
use ott_common::websocket::{is_websocket_upgrade, upgrade};
use prometheus::{
    register_histogram_vec, register_int_counter, register_int_counter_vec, register_int_gauge,
    Encoder, HistogramVec, IntCounter, IntCounterVec, IntGauge, TextEncoder,
};
use reqwest::Url;
use route_recognizer::Router;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::sync::RwLock;
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tracing::{debug, error, field, info, span, trace, warn, Instrument, Level};

use crate::balancer::{BalancerContext, BalancerLink};
use crate::client::client_entry;
use crate::config::BalancerConfig;
use crate::connection::BALANCER_ID;
use crate::monolith::MonolithProxyTarget;

static NOTFOUND: &[u8] = b"Not Found";

/// API bodies are small; a balancer must not turn an unauthenticated upload into an
/// unbounded allocation. Larger payloads get a 413 before any upstream connection.
const MAX_PROXY_REQUEST_BYTES: usize = 16 * 1024 * 1024;
const MAX_WS_PAYLOAD_BYTES: usize = 256 * 1024;

fn client_ws_config() -> WebSocketConfig {
    WebSocketConfig {
        max_message_size: Some(MAX_WS_PAYLOAD_BYTES),
        max_frame_size: Some(MAX_WS_PAYLOAD_BYTES),
        ..Default::default()
    }
}

/// Rejects dot-segments (`.` / `..`) and percent-encoded path traversal / separator bytes
/// before routing so WHATWG URL normalization during proxying can never rewrite a request
/// into a different route (e.g. `/api/status/./metrics` or `/api/room/x/../../status/metrics`).
fn has_unsafe_path_segments(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    if lower.contains("%2e")
        || lower.contains("%2f")
        || lower.contains("%5c")
        || lower.contains('\\')
    {
        return true;
    }
    path.split('/').any(|seg| seg == "." || seg == "..")
}

fn bad_request() -> Response<ServiceBody> {
    Response::builder()
        .status(StatusCode::BAD_REQUEST)
        .body(boxed_full("Bad Request"))
        .expect("failed to build BAD_REQUEST")
}

static ROUTER: Lazy<Router<&'static str>> = Lazy::new(|| {
    let mut router = Router::new();
    router.add("/api/status", "status");
    router.add("/api/status/metrics", "status_metrics");
    router.add("/api/status/voice", "status_voice");
    router.add("/api/balancer/health", "health");
    router.add("/api/balancing", "balancing_status");
    router.add("/api/balancing/metrics", "balancer_metrics");
    router.add("/api/state", "state");
    router.add("/api/state/stream", "state_stream");
    router.add("/api/room/:room_name", "room");
    router.add("/api/room/:room_name/", "room");
    router.add("/api/room/:room_name/*", "room");
    router.add("/", "other");
    router.add("*", "other");
    router
});

/// A service that handles HTTP requests.
///
/// An instance of this service is spawned for each incoming connection.
#[derive(Clone)]
pub struct BalancerService {
    pub(crate) ctx: Arc<RwLock<BalancerContext>>,
    pub(crate) link: BalancerLink,
    pub(crate) task_handle_tx: tokio::sync::mpsc::Sender<JoinHandle<()>>,
    /// The remote address of the connection this service instance is serving.
    pub(crate) peer_addr: Option<SocketAddr>,
}

impl Service<Request<IncomingBody>> for BalancerService {
    type Response = Response<ServiceBody>;
    type Error = hyper::Error;
    type Future = Pin<Box<dyn Future<Output = Result<Self::Response, Self::Error>> + Send>>;

    fn call(&self, req: Request<hyper::body::Incoming>) -> Self::Future {
        COUNTER_HTTP_REQUESTS.inc();
        let request_id = COUNTER_HTTP_REQUESTS.get();
        let edge_region: Region = req
            .headers()
            .get("Fly-Region")
            .map(|v| v.to_str())
            .and_then(Result::ok)
            .map(Region::from)
            .unwrap_or_default();
        let request_span = span!(
            Level::INFO,
            "http_request",
            request_id = request_id,
            version = ?req.version(),
            method = %req.method(),
            edge_region = ?edge_region,
            path = %req.uri().path(),
            handler = field::Empty,
        );

        fn mk_response(s: String) -> anyhow::Result<Response<ServiceBody>, hyper::Error> {
            Ok(Response::builder().body(boxed_full(s)).unwrap())
        }

        if has_unsafe_path_segments(req.uri().path()) {
            warn!(path = %req.uri().path(), "rejecting request with unsafe path segments");
            return Box::pin(async move { Ok(bad_request()) }.instrument(request_span));
        }

        let ctx: Arc<RwLock<BalancerContext>> = self.ctx.clone();
        let link = self.link.clone();
        let task_handle_tx = self.task_handle_tx.clone();
        let peer_addr = self.peer_addr;

        let Ok(route) = ROUTER.recognize(req.uri().path()) else {
            warn!("no route found for {}", req.uri().path());
            return Box::pin(async move { Ok(not_found()) }.instrument(request_span));
        };
        let handler = **route.handler();
        request_span.record("handler", handler);
        {
            let _enter = request_span.enter();
            match handler {
                "status" | "health" | "balancing_status" | "balancer_metrics" => {
                    trace!("inbound request")
                }
                _ => info!("inbound request"),
            }
        }

        Box::pin(async move {
            let res = match handler {
                "health" => mk_response("OK".to_owned()),
                "status" => {
                    let monolith = {
                        let ctx_read = ctx.read().await;
                        ctx_read
                            .random_monolith()
                            .ok()
                            .map(|monolith| monolith.proxy_target())
                    };
                    match monolith {
                        Some(monolith) => match proxy_request(req, monolith, peer_addr, None).await
                        {
                            Ok(res) => Ok(res),
                            Err(err) => {
                                COUNTER_PROXY_REQUEST_ERRORS
                                    .with_label_values(&["status"])
                                    .inc();
                                error!("error proxying status request: {}", err);
                                Ok(bad_gateway())
                            }
                        },
                        None => Ok(degraded_status()),
                    }
                }
                "status_metrics" | "status_voice" => {
                    if !is_authorized(&req) {
                        return Ok(forbidden());
                    }
                    let monolith = {
                        let ctx_read = ctx.read().await;
                        ctx_read
                            .random_monolith()
                            .ok()
                            .map(|monolith| monolith.proxy_target())
                    };
                    if let Some(monolith) = monolith {
                        let api_key = BalancerConfig::get().api_key.clone();
                        match proxy_request(req, monolith, peer_addr, api_key.as_deref()).await {
                            Ok(res) => Ok(res),
                            Err(err) => {
                                COUNTER_PROXY_REQUEST_ERRORS
                                    .with_label_values(&["status"])
                                    .inc();
                                error!("error proxying status request: {}", err);
                                Ok(bad_gateway())
                            }
                        }
                    } else {
                        Ok(no_monoliths())
                    }
                }
                "balancing_status" => {
                    if !is_authorized(&req) {
                        return Ok(Response::builder()
                            .status(StatusCode::UNAUTHORIZED)
                            .body(boxed_full("unauthorized"))
                            .unwrap());
                    }
                    let ctx_read = ctx.read().await;
                    let rendered = [
                        format!("monoliths: {}", ctx_read.monoliths.len()),
                        format!("clients: {}", ctx_read.clients.len()),
                        format!("room mappings: {:#?}", ctx_read.rooms_to_monoliths),
                        format!("region mappings: {:#?}", ctx_read.monoliths_by_region),
                    ]
                    .join("\n");
                    mk_response(rendered)
                }
                "state" => {
                    if !is_authorized(&req) {
                        return Ok(Response::builder()
                            .status(StatusCode::UNAUTHORIZED)
                            .body(boxed_full("unauthorized"))
                            .unwrap());
                    }
                    let ctx_read = ctx.read().await;
                    let state = ctx_read.current_state();
                    let Ok(body) = serde_json::to_vec(&state) else {
                        error!("error serializing state");
                        return Ok(interval_server_error());
                    };
                    Ok(Response::builder()
                        .status(StatusCode::OK)
                        .header("Content-Type", "application/json")
                        .body(boxed_full(body))
                        .unwrap())
                }
                "state_stream" => {
                    if !is_authorized(&req) {
                        return Ok(Response::builder()
                            .status(StatusCode::UNAUTHORIZED)
                            .body(boxed_full("unauthorized"))
                            .unwrap());
                    }
                    if is_websocket_upgrade(&req) {
                        let (response, websocket) = match upgrade(req, None) {
                            Ok((response, websocket)) => (response, websocket),
                            Err(err) => {
                                error!(message = "failed to upgrade websocket: {:?}", request_id, error = %err);
                                return Ok(interval_server_error());
                            }
                        };

                        let handle = tokio::spawn(async move {
                            if let Err(err) =
                                crate::state_stream::handle_stream_websocket(websocket).await
                            {
                                error!("error handling event stream websocket: {}", err);
                            }
                        });
                        let _ = task_handle_tx.send(handle).await;

                        Ok(response.map(box_infallible_body))
                    } else {
                        Ok(Response::builder()
                            .status(StatusCode::BAD_REQUEST)
                            .body(boxed_full("expected websocket connection"))
                            .unwrap())
                    }
                }
                "balancer_metrics" => {
                    if !is_authorized(&req) {
                        return Ok(Response::builder()
                            .status(StatusCode::UNAUTHORIZED)
                            .body(boxed_full("unauthorized"))
                            .unwrap());
                    }
                    let bytes = match gather_metrics() {
                        Ok(bytes) => bytes,
                        Err(e) => {
                            error!("error gathering metrics: {}", e);
                            return Ok(Response::builder()
                                .status(StatusCode::INTERNAL_SERVER_ERROR)
                                .body(boxed_full(format!("error gathering metrics: {e}")))
                                .unwrap());
                        }
                    };

                    Ok(Response::builder()
                        .header("Content-Type", "text/plain; version=0.0.4")
                        .body(boxed_full(bytes))
                        .unwrap())
                }
                "room" => {
                    let Some(raw_room_name) = route.params().find("room_name") else {
                        return Ok(not_found());
                    };
                    let decoded_room = url::form_urlencoded::parse(
                        format!("r={raw_room_name}").as_bytes(),
                    )
                    .next()
                    .map(|(_, v)| v.into_owned())
                    .unwrap_or_else(|| raw_room_name.to_owned());
                    let room_name: RoomName = decoded_room.into();
                    let has_subpath = route.params().find("").is_some();

                    if is_websocket_upgrade(&req) {
                        if has_subpath || raw_room_name.eq_ignore_ascii_case("list") {
                            return Ok(not_found());
                        }
                        if !is_allowed_websocket_origin(&req) {
                            let origin = req
                                .headers()
                                .get("origin")
                                .and_then(|value| value.to_str().ok())
                                .unwrap_or("<invalid>");
                            warn!(
                                message = "rejecting websocket upgrade from disallowed origin",
                                request_id,
                                room = %room_name,
                                origin = %origin,
                                host = ?req.headers().get("host"),
                            );
                            return Ok(forbidden());
                        }
                        let reconnect = is_reconnect_request(req.uri());
                        let has_monoliths = {
                            let ctx_read = ctx.read().await;
                            !ctx_read.monoliths.is_empty()
                        };
                        if !has_monoliths {
                            debug!(message = "no monoliths", request_id, room = %room_name);
                            return Ok(no_monoliths());
                        }
                        debug!(message = "upgrading to websocket", request_id, room = %room_name);
                        let (response, websocket) = match upgrade(req, Some(client_ws_config())) {
                            Ok((response, websocket)) => (response, websocket),
                            Err(err) => {
                                error!(message = "failed to upgrade websocket: {:?}", request_id, room = %room_name, error = %err);
                                return Ok(interval_server_error());
                            }
                        };

                        // Spawn a task to handle the websocket connection.
                        let handle = tokio::task::Builder::new().name("client connection").spawn(
                            async move {
                                GAUGE_CLIENTS.inc();
                                if let Err(e) =
                                    client_entry(room_name, websocket, link, edge_region, reconnect)
                                        .await
                                {
                                    error!("Error in websocket connection: {}", e);
                                }
                                GAUGE_CLIENTS.dec();
                            },
                        );
                        match handle {
                            Ok(handle) => {
                                let _ = task_handle_tx.send(handle).await;
                            }
                            Err(err) => {
                                error!("Error spawning task to handle websocket: {}", err);
                                return Ok(interval_server_error());
                            }
                        }

                        // Return the response so the spawned future can continue.
                        Ok(response.map(box_infallible_body))
                    } else {
                        let selected_monolith = {
                            let ctx_read = ctx.read().await;
                            if ctx_read.monoliths.is_empty() {
                                None
                            } else if let Some(locator) = ctx_read.rooms_to_monoliths.get(&room_name)
                            {
                                info!(
                                    "found room {} in monolith {}",
                                    room_name,
                                    locator.monolith_id()
                                );
                                ctx_read
                                    .monoliths
                                    .get(&locator.monolith_id())
                                    .map(|monolith| monolith.proxy_target())
                            } else {
                                ctx_read
                                    .select_monolith(&room_name)
                                    .ok()
                                    .map(|monolith| monolith.proxy_target())
                            }
                        };
                        if let Some(monolith) = selected_monolith {
                            info!("proxying request to monolith {}", monolith.id());
                            debug!(event = "proxy", balancer_id = %*BALANCER_ID,  direction = "tx", room = %room_name, node_id = %monolith.id());
                            match proxy_request(req, monolith, peer_addr, None).await {
                                Ok(res) => Ok(res),
                                Err(err) => {
                                    COUNTER_PROXY_REQUEST_ERRORS
                                        .with_label_values(&["room"])
                                        .inc();
                                    error!("error proxying request: {}", err);
                                    Ok(bad_gateway())
                                }
                            }
                        } else {
                            debug!(message = "no monoliths", request_id, room = %room_name);
                            Ok(no_monoliths())
                        }
                    }
                }
                "other" => {
                    let sensitive_status = is_sensitive_status_path(req.uri().path());
                    if sensitive_status && !is_authorized(&req) {
                        return Ok(forbidden());
                    }
                    if let Some(response) = try_serve_static(&req).await {
                        return Ok(response);
                    }
                    let monolith = {
                        let ctx_read = ctx.read().await;
                        ctx_read
                            .random_monolith()
                            .ok()
                            .map(|monolith| monolith.proxy_target())
                    };
                    if let Some(monolith) = monolith {
                        info!(
                            message = "proxying request to monolith",
                            monolith = %monolith.id(),
                        );
                        debug!(event = "proxy", balancer_id = %*BALANCER_ID,  direction = "tx", node_id = %monolith.id());
                        let api_key = if sensitive_status {
                            BalancerConfig::get().api_key.clone()
                        } else {
                            None
                        };
                        match proxy_request(req, monolith, peer_addr, api_key.as_deref()).await {
                            Ok(res) => Ok(res),
                            Err(err) => {
                                COUNTER_PROXY_REQUEST_ERRORS
                                    .with_label_values(&["other"])
                                    .inc();
                                error!("error proxying request: {}", err);
                                Ok(bad_gateway())
                            }
                        }
                    } else {
                        Ok(no_monoliths())
                    }
                }
                _ => Ok(not_found()),
            };
            res
        }
        .instrument(request_span))
    }
}

/// HTTP status code 404
fn not_found() -> Response<ServiceBody> {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .body(boxed_full(NOTFOUND))
        .unwrap()
}

fn interval_server_error() -> Response<ServiceBody> {
    Response::builder()
        .status(StatusCode::INTERNAL_SERVER_ERROR)
        .body(boxed_full("internal server error"))
        .unwrap()
}

fn bad_gateway() -> Response<ServiceBody> {
    Response::builder()
        .status(StatusCode::BAD_GATEWAY)
        .body(boxed_full("error proxying request"))
        .unwrap()
}

fn no_monoliths() -> Response<ServiceBody> {
    Response::builder()
        .status(StatusCode::SERVICE_UNAVAILABLE)
        .body(boxed_full("No monoliths available to handle request."))
        .expect("failed to build NO_MONOLITHS")
}

fn forbidden() -> Response<ServiceBody> {
    Response::builder()
        .status(StatusCode::FORBIDDEN)
        .body(boxed_full("Forbidden"))
        .expect("failed to build FORBIDDEN")
}

fn degraded_status() -> Response<ServiceBody> {
    Response::builder()
        .status(StatusCode::SERVICE_UNAVAILABLE)
        .header("Content-Type", "application/json")
        .body(boxed_full(r#"{"status":"degraded"}"#))
        .expect("failed to build degraded status")
}

struct ProxyRequestInFlightGuard;

impl ProxyRequestInFlightGuard {
    fn new() -> Self {
        GAUGE_PROXY_REQUESTS_IN_FLIGHT.inc();
        Self
    }
}

impl Drop for ProxyRequestInFlightGuard {
    fn drop(&mut self) {
        GAUGE_PROXY_REQUESTS_IN_FLIGHT.dec();
    }
}

static PROXY_CLIENT: Lazy<HyperClient<HttpConnector, ServiceBody>> = Lazy::new(|| {
    let mut connector = HttpConnector::new();
    connector.set_connect_timeout(Some(Duration::from_secs(5)));
    connector.set_nodelay(true);
    HyperClient::builder(TokioExecutor::new())
        .pool_idle_timeout(Duration::from_secs(30))
        .pool_max_idle_per_host(16)
        .build(connector)
});

fn is_length_limit_error(err: &(dyn StdError + 'static)) -> bool {
    let mut current: Option<&(dyn StdError + 'static)> = Some(err);
    while let Some(source) = current {
        if source.is::<LengthLimitError>() {
            return true;
        }
        current = source.source();
    }
    false
}

async fn proxy_request(
    in_req: Request<IncomingBody>,
    target: MonolithProxyTarget,
    peer_addr: Option<SocketAddr>,
    inject_api_key: Option<&str>,
) -> anyhow::Result<Response<ServiceBody>> {
    let request_timer = HISTOGRAM_PROXY_REQUEST_SECONDS
        .with_label_values(&[&target.id().to_string()])
        .start_timer();
    let _in_flight_guard = ProxyRequestInFlightGuard::new();
    let response = async {
        let (parts, body) = in_req.into_parts();
        if let Some(cl) = parts
            .headers
            .get(hyper::header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<usize>().ok())
        {
            if cl > MAX_PROXY_REQUEST_BYTES {
                return Ok(Response::builder()
                    .status(StatusCode::PAYLOAD_TOO_LARGE)
                    .body(boxed_full(Bytes::from_static(b"request body too large")))
                    .expect("failed to build payload-too-large response"));
            }
        }

        let mut url: Url = target.config().uri().clone();
        url.set_scheme("http")
            .map_err(|_| anyhow!("failed to set proxy request scheme to http"))?;
        url.set_port(Some(target.proxy_port()))
            .map_err(|_| anyhow!("failed to set proxy request port to monolith proxy port"))?;
        url.set_path(parts.uri.path());
        url.set_query(parts.uri.query());
        let uri: hyper::Uri = url
            .as_str()
            .parse()
            .context("failed to encode proxy upstream URI")?;

        // Stream the request body directly to the monolith with a hard 16 MiB cap (zero buffering).
        let streamed_req_body: ServiceBody = Limited::new(body, MAX_PROXY_REQUEST_BYTES).boxed();
        let mut headers = parts.headers;
        prepare_proxy_headers(&mut headers, peer_addr, inject_api_key)?;
        let mut req_builder = Request::builder().method(parts.method).uri(uri);
        if let Some(out_headers) = req_builder.headers_mut() {
            *out_headers = headers;
        }
        let out_req = req_builder
            .body(streamed_req_body)
            .context("failed to build upstream proxy request")?;

        let res = match tokio::time::timeout(Duration::from_secs(60), PROXY_CLIENT.request(out_req))
            .await
        {
            Ok(Ok(res)) => res,
            Ok(Err(err)) => {
                if is_length_limit_error(&err) {
                    return Ok(Response::builder()
                        .status(StatusCode::PAYLOAD_TOO_LARGE)
                        .body(boxed_full(Bytes::from_static(b"request body too large")))
                        .expect("failed to build payload-too-large response"));
                }
                return Err(err.into());
            }
            Err(_) => anyhow::bail!("upstream monolith proxy request timed out"),
        };

        let (mut resp_parts, resp_body) = res.into_parts();
        remove_hop_by_hop_headers(&mut resp_parts.headers);
        let mut builder = Response::builder().status(resp_parts.status);
        for (k, v) in resp_parts.headers.iter() {
            builder = builder.header(k, v);
        }
        // Stream the upstream response body zero-copy directly to the client.
        let streamed_body: ServiceBody = resp_body
            .map_err(|err| {
                warn!("upstream proxy stream terminated early: {err}");
                Box::new(err) as BoxError
            })
            .boxed();
        builder
            .body(streamed_body)
            .context("failed to build proxied response")
    }
    .await;
    request_timer.observe_duration();
    response
}

/// Keep proxy semantics correct when the gateway sits in front of Node: strip hop-by-hop
/// headers, append the real peer IP to `X-Forwarded-For`, preserve an upstream
/// `X-Forwarded-Proto` (or default to http), and optionally inject the gateway API key so
/// the monolith's local-only admin endpoints keep working behind `TRUST_PROXY`.
fn remove_hop_by_hop_headers(headers: &mut HeaderMap) {
    let mut connection_tokens = Vec::new();
    for value in headers.get_all(hyper::header::CONNECTION) {
        if let Ok(value) = value.to_str() {
            connection_tokens.extend(
                value
                    .split(',')
                    .map(|token| token.trim().to_ascii_lowercase())
                    .filter(|token| !token.is_empty()),
            );
        }
    }
    for name in [
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
    ] {
        headers.remove(name);
    }
    for token in connection_tokens {
        if let Ok(name) = HeaderName::from_bytes(token.as_bytes()) {
            headers.remove(name);
        }
    }
}

fn prepare_proxy_headers(
    headers: &mut HeaderMap,
    peer_addr: Option<SocketAddr>,
    inject_api_key: Option<&str>,
) -> anyhow::Result<()> {
    remove_hop_by_hop_headers(headers);

    if let Some(peer_addr) = peer_addr {
        let mut forwarded: Vec<String> = headers
            .get_all("x-forwarded-for")
            .iter()
            .filter_map(|value| value.to_str().ok())
            .map(str::to_owned)
            .collect();
        forwarded.push(peer_addr.ip().to_string());
        let value = HeaderValue::from_str(&forwarded.join(", "))
            .context("failed to build X-Forwarded-For header")?;
        headers.insert("x-forwarded-for", value);
    }
    if !headers.contains_key("x-forwarded-proto") {
        headers.insert("x-forwarded-proto", HeaderValue::from_static("http"));
    }
    if let Some(api_key) = inject_api_key {
        let value = HeaderValue::from_str(api_key).context("failed to encode apikey header")?;
        headers.insert("apikey", value);
    }
    Ok(())
}

/// Matches `server/client-assets.ts` `HASHED_ASSET_PATH`
/// (`^assets/(?:[^/]+/)*[^/]+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9.]+$`). The grammar is simple
/// enough to implement by hand and avoids pulling a regex engine into the gateway binary.
fn is_hashed_asset_path(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("assets/") else {
        return false;
    };
    if rest.is_empty() || rest.split('/').any(|segment| segment.is_empty()) {
        return false;
    }
    let file_name = rest.rsplit('/').next().unwrap_or_default();
    let bytes = file_name.as_bytes();
    // Find `-` + 8 hash chars + `.` + non-empty extension of alnum/dot characters. The
    // extension may itself contain dots (e.g. `app-abcdefgh.js.br`), matching the TS regex.
    for (index, byte) in bytes.iter().enumerate() {
        if *byte != b'-' || index == 0 || index + 10 >= bytes.len() {
            continue;
        }
        let hash = &bytes[index + 1..index + 9];
        let hash_ok = hash
            .iter()
            .all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-');
        if !hash_ok || bytes[index + 9] != b'.' {
            continue;
        }
        let ext = &bytes[index + 10..];
        if !ext.is_empty() && ext.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'.') {
            return true;
        }
    }
    false
}

/// True for the monolith's local-or-admin status endpoints. Checks are intentionally
/// case-insensitive and ignore trailing/duplicate slashes because Express matches routes
/// that way; otherwise a variant path could reach the loopback monolith unauthenticated.
fn is_sensitive_status_path(path: &str) -> bool {
    let collapsed = path
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect::<Vec<_>>()
        .join("/")
        .to_ascii_lowercase();
    matches!(
        collapsed.as_str(),
        "api/status/metrics" | "api/status/voice"
    )
}

fn static_content_type(path: &str) -> &'static str {
    let decoded = path
        .strip_suffix(".br")
        .or_else(|| path.strip_suffix(".gz"))
        .unwrap_or(path);
    let ext = decoded
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=UTF-8",
        "css" => "text/css; charset=UTF-8",
        "json" | "map" | "webmanifest" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "ogg" => "audio/ogg",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn static_security_and_cache_headers(
    builder: hyper::http::response::Builder,
    path: &str,
) -> hyper::http::response::Builder {
    let builder = builder
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "strict-origin-when-cross-origin");
    if is_hashed_asset_path(path) {
        builder.header("Cache-Control", "public, max-age=31536000, immutable")
    } else {
        builder
            .header("Cache-Control", "no-store, max-age=0")
            .header("Pragma", "no-cache")
            .header("Expires", "0")
    }
}

/// Accept-Encoding negotiation for precompressed hashed assets. Returns `Some(encoding)`
/// when the client prefers `br` or `gzip` (and the matching sibling file exists), or
/// `Some("identity")`, or `None` when all acceptable encodings are rejected.
fn choose_encoding(accept_encoding: Option<&str>, variants: &[&str]) -> Option<&'static str> {
    let has_br = variants.contains(&"br");
    let has_gzip = variants.contains(&"gzip");
    let header = accept_encoding.unwrap_or("");
    let mut br_q = None;
    let mut gzip_q = None;
    for part in header.split(',') {
        let mut pieces = part.trim().split(';');
        let name = pieces
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let mut q = 1.0_f32;
        for param in pieces {
            let param = param.trim();
            if let Some(value) = param.strip_prefix("q=") {
                q = value.trim().parse::<f32>().unwrap_or(0.0);
            }
        }
        match name.as_str() {
            "br" => br_q = Some(q),
            "gzip" => gzip_q = Some(q),
            "*" => {
                if br_q.is_none() {
                    br_q = Some(q);
                }
                if gzip_q.is_none() {
                    gzip_q = Some(q);
                }
            }
            _ => {}
        }
    }
    let br_allowed = has_br && br_q.unwrap_or(0.0) > 0.0;
    let gzip_allowed = has_gzip && gzip_q.unwrap_or(0.0) > 0.0;
    let br_quality = if br_allowed { br_q.unwrap_or(0.0) } else { 0.0 };
    let gzip_quality = if gzip_allowed {
        gzip_q.unwrap_or(0.0)
    } else {
        0.0
    };
    if br_quality > 0.0 && br_quality >= gzip_quality {
        return Some("br");
    }
    if gzip_quality > 0.0 {
        return Some("gzip");
    }
    // Identity is always available. Explicit `identity;q=0` or `*;q=0` rejects it.
    let mut identity_q = 1.0_f32;
    for part in header.split(',') {
        let mut pieces = part.trim().split(';');
        let name = pieces
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let mut q = 1.0_f32;
        for param in pieces {
            let param = param.trim();
            if let Some(value) = param.strip_prefix("q=") {
                q = value.trim().parse::<f32>().unwrap_or(0.0);
            }
        }
        if name == "identity" || (name == "*" && identity_q == 1.0) {
            identity_q = q;
        }
    }
    if identity_q > 0.0 {
        Some("identity")
    } else {
        None
    }
}

fn is_room_share_route(path: &str) -> bool {
    let segments: Vec<&str> = path
        .trim_start_matches('/')
        .trim_end_matches('/')
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect();
    matches!(segments.as_slice(), [first, _] if matches!(first.to_ascii_lowercase().as_str(), "room" | "rooms" | "r"))
}

async fn read_static_file(path: &Path) -> Option<Vec<u8>> {
    tokio::fs::read(path).await.ok()
}

/// Serve built client assets from `static_dir` when configured. Existing files (including
/// precompressed `.br`/`.gz` variants) are returned directly, and unknown dotless navigation
/// paths fall back to `index.html` like Express does. `/api`, room share links (where the
/// monolith injects share-card metadata), and unknown file-like paths stay on the Node
/// monolith so its route handling remains unchanged.
async fn try_serve_static<B>(req: &Request<B>) -> Option<Response<ServiceBody>> {
    let static_dir = BalancerConfig::get().static_dir.as_ref()?;
    try_serve_static_from(req, static_dir).await
}

async fn try_serve_static_from<B>(
    req: &Request<B>,
    static_dir: &Path,
) -> Option<Response<ServiceBody>> {
    if req.method() != hyper::Method::GET && req.method() != hyper::Method::HEAD {
        return None;
    }
    let path = req.uri().path();
    let trimmed_leading = path.trim_start_matches('/');
    let lower_trimmed = trimmed_leading.to_ascii_lowercase();
    if lower_trimmed == "api"
        || lower_trimmed.starts_with("api/")
        || is_room_share_route(&format!("/{trimmed_leading}"))
    {
        return None;
    }
    let head_only = req.method() == hyper::Method::HEAD;

    // Resolve a request path to a file inside static_dir without allowing traversal. Only
    // plain normal components are accepted; percent-encoded traversal attempts simply miss
    // and fall through to the monolith.
    let relative = path.trim_start_matches('/');
    let mut rel_path = PathBuf::new();
    if !relative.is_empty() {
        let candidate = Path::new(relative);
        for component in candidate.components() {
            match component {
                Component::Normal(part) => rel_path.push(part),
                _ => return None,
            }
        }
    }
    let file_path = if relative.is_empty() {
        static_dir.join("index.html")
    } else {
        static_dir.join(&rel_path)
    };
    // `/` resolves to index.html; keep the content type keyed to the resolved file name.
    let content_type_path = if relative.is_empty() {
        "index.html"
    } else {
        relative
    };
    let file_metadata = tokio::fs::metadata(&file_path)
        .await
        .ok()
        .filter(|meta| meta.is_file());
    if let Some(metadata) = file_metadata {
        let direct_encoding = if is_hashed_asset_path(relative) {
            if relative.ends_with(".js.br") || relative.ends_with(".css.br") {
                Some("br")
            } else if relative.ends_with(".js.gz") || relative.ends_with(".css.gz") {
                Some("gzip")
            } else {
                None
            }
        } else {
            None
        };
        let is_compressible_asset = is_hashed_asset_path(relative)
            && (relative.ends_with(".js") || relative.ends_with(".css"));
        if is_compressible_asset {
            let mut variants: Vec<&'static str> = Vec::new();
            let accepts_br = tokio::fs::metadata(format!("{}.br", file_path.display()))
                .await
                .map(|meta| meta.is_file())
                .unwrap_or(false);
            let accepts_gz = tokio::fs::metadata(format!("{}.gz", file_path.display()))
                .await
                .map(|meta| meta.is_file())
                .unwrap_or(false);
            if accepts_br {
                variants.push("br");
            }
            if accepts_gz {
                variants.push("gzip");
            }
            if !variants.is_empty() {
                let accept_encoding = if req.headers().get("range").is_some() {
                    Some("identity")
                } else {
                    req.headers()
                        .get("accept-encoding")
                        .and_then(|value| value.to_str().ok())
                };
                let encoding = match choose_encoding(accept_encoding, &variants) {
                    Some(encoding) => encoding,
                    None => {
                        return Some(
                            Response::builder()
                                .status(StatusCode::NOT_ACCEPTABLE)
                                .header("Vary", "Accept-Encoding")
                                .body(boxed_full(""))
                                .expect("failed to build 406 response"),
                        );
                    }
                };
                if encoding != "identity" {
                    let encoded_path = format!(
                        "{}.{}",
                        file_path.display(),
                        if encoding == "br" { "br" } else { "gz" }
                    );
                    let encoded_len = tokio::fs::metadata(&encoded_path)
                        .await
                        .ok()
                        .filter(|meta| meta.is_file())
                        .map(|meta| meta.len());
                    if let Some(encoded_meta_len) = encoded_len {
                        let (bytes, len) = if head_only {
                            (Vec::new(), encoded_meta_len)
                        } else {
                            match read_static_file(Path::new(&encoded_path)).await {
                                Some(bytes) => {
                                    let len = bytes.len() as u64;
                                    (bytes, len)
                                }
                                None => return None,
                            }
                        };
                        let mut builder = Response::builder()
                            .status(StatusCode::OK)
                            .header("Content-Type", static_content_type(content_type_path))
                            .header("Content-Encoding", encoding)
                            .header("Vary", "Accept-Encoding")
                            .header("Content-Length", len);
                        builder = static_security_and_cache_headers(builder, relative);
                        return builder.body(boxed_full(bytes)).ok();
                    }
                }
                let (bytes, len) = if head_only {
                    (Vec::new(), metadata.len())
                } else {
                    let bytes = match read_static_file(&file_path).await {
                        Some(bytes) => bytes,
                        None => return None,
                    };
                    let len = bytes.len() as u64;
                    (bytes, len)
                };
                let mut builder = Response::builder()
                    .status(StatusCode::OK)
                    .header("Content-Type", static_content_type(content_type_path))
                    .header("Vary", "Accept-Encoding")
                    .header("Content-Length", len);
                builder = static_security_and_cache_headers(builder, relative);
                return builder.body(boxed_full(bytes)).ok();
            }
        }
        let (bytes, len) = if head_only {
            (Vec::new(), metadata.len())
        } else {
            match read_static_file(&file_path).await {
                Some(bytes) => {
                    let len = bytes.len() as u64;
                    (bytes, len)
                }
                None => return None,
            }
        };
        let mut builder = Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", static_content_type(content_type_path))
            .header("Content-Length", len);
        if let Some(encoding) = direct_encoding {
            builder = builder.header("Content-Encoding", encoding);
        }
        builder = static_security_and_cache_headers(builder, relative);
        return builder.body(boxed_full(bytes)).ok();
    }

    // Unknown non-API, non-room navigation path: SPA fallback to index.html, matching
    // Express `serveBuiltFiles` for routes without share-card metadata.
    if relative.contains('.') {
        // File-like unknown paths still fall through to Node so its 404/SPA behavior is
        // unchanged for missing assets.
        return None;
    }
    let index_path = static_dir.join("index.html");
    let (index_bytes, index_len) = if head_only {
        (
            Vec::new(),
            tokio::fs::metadata(&index_path).await.ok()?.len(),
        )
    } else {
        let bytes = read_static_file(&index_path).await?;
        let len = bytes.len() as u64;
        (bytes, len)
    };
    let builder = Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Length", index_len)
        .header("Cache-Control", "no-store, max-age=0")
        .header("Pragma", "no-cache")
        .header("Expires", "0")
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "strict-origin-when-cross-origin");
    builder.body(boxed_full(index_bytes)).ok()
}

fn gather_metrics() -> anyhow::Result<Bytes> {
    // Register zero-valued gauges even before the first client or discovery cycle so
    // scrapers and startup checks see a stable metric surface.
    Lazy::force(&GAUGE_CLIENTS);
    Lazy::force(&GAUGE_DISCOVERY_COMPLETED);
    Lazy::force(&GAUGE_DISCOVERED_MONOLITHS);
    Lazy::force(&GAUGE_CONNECTED_MONOLITHS);
    Lazy::force(&GAUGE_HEALTHY);
    let mut buffer = vec![];
    let encoder = TextEncoder::new();
    let metric_families = prometheus::gather();
    encoder.encode(&metric_families, &mut buffer)?;
    Ok(Bytes::from(buffer))
}

fn update_health_gauge() {
    let healthy = GAUGE_DISCOVERY_COMPLETED.get() != 0
        && GAUGE_DISCOVERED_MONOLITHS.get() == GAUGE_CONNECTED_MONOLITHS.get();
    GAUGE_HEALTHY.set(if healthy { 1 } else { 0 });
}

pub(crate) fn set_discovery_metrics(discovered_monolith_count: usize) {
    GAUGE_DISCOVERY_COMPLETED.set(1);
    GAUGE_DISCOVERED_MONOLITHS.set(discovered_monolith_count as i64);
    update_health_gauge();
}

pub(crate) fn set_connected_monolith_metrics(connected_monolith_count: usize) {
    GAUGE_CONNECTED_MONOLITHS.set(connected_monolith_count as i64);
    update_health_gauge();
}

fn is_authorized<B>(req: &Request<B>) -> bool {
    is_authorized_with_key(req, BalancerConfig::get().api_key.as_deref())
}

fn is_authorized_with_key<B>(req: &Request<B>, api_key: Option<&str>) -> bool {
    let Some(api_key) = api_key.map(str::trim).filter(|k| !k.is_empty()) else {
        return false;
    };
    let headers = req.headers();
    if let Some(auth) = headers.get("Authorization") {
        if auth.as_bytes().starts_with(b"Bearer ")
            && constant_time_eq(&auth.as_bytes()[7..], api_key.as_bytes())
        {
            return true;
        }
    }
    if let Some(key) = headers.get("apikey") {
        if constant_time_eq(key.as_bytes(), api_key.as_bytes()) {
            return true;
        }
    }
    false
}

/// WebSocket Origin validation mirroring `server/websockets.ts`: browser sockets must be
/// same-origin with either the request Host or the configured public hostname. Requests
/// without an Origin header (non-browser clients) are allowed and still authenticated by
/// token; malformed, multi-valued, non-http(s), or mismatched origins are rejected.
fn is_allowed_websocket_origin<B>(req: &Request<B>) -> bool {
    is_allowed_websocket_origin_with_hostname(req, BalancerConfig::get().hostname.as_deref())
}

fn is_allowed_websocket_origin_with_hostname<B>(
    req: &Request<B>,
    configured_hostname: Option<&str>,
) -> bool {
    let values: Vec<&HeaderValue> = req.headers().get_all("origin").iter().collect();
    if values.is_empty() {
        return true;
    }
    if values.len() > 1 {
        return false;
    }
    let Some(origin) = values[0].to_str().ok() else {
        return false;
    };
    let Ok(parsed) = Url::parse(origin) else {
        return false;
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return false;
    }
    let Some(origin_host) = parsed.host_str() else {
        return false;
    };
    let Some(origin_port) = parsed.port_or_known_default() else {
        return false;
    };
    let request_host = req
        .headers()
        .get("host")
        .and_then(|value| value.to_str().ok());
    for host in [request_host, configured_hostname] {
        let Some(host) = host else {
            continue;
        };
        let Some(allowed_host) = normalize_host_for_origin(host) else {
            continue;
        };
        if parsed.scheme() == "http"
            && origin_port == allowed_host.http_port
            && origin_host.eq_ignore_ascii_case(&allowed_host.host)
        {
            return true;
        }
        if parsed.scheme() == "https"
            && origin_port == allowed_host.https_port
            && origin_host.eq_ignore_ascii_case(&allowed_host.host)
        {
            return true;
        }
    }
    false
}

struct OriginHost {
    host: String,
    http_port: u16,
    https_port: u16,
}

fn normalize_host_for_origin(raw: &str) -> Option<OriginHost> {
    let candidate = if raw.contains("://") {
        raw.to_owned()
    } else {
        format!("http://{raw}")
    };
    let parsed = Url::parse(&candidate).ok()?;
    let host = parsed.host_str()?.to_owned();
    // URL parsing strips scheme-default ports (e.g. :80 for http), matching
    // `new URL(...).host` in server/websockets.ts.
    let explicit_port = parsed.port();
    let http_port = explicit_port.unwrap_or(80);
    let https_port = explicit_port.unwrap_or(443);
    Some(OriginHost {
        host,
        http_port,
        https_port,
    })
}

fn is_reconnect_request(uri: &hyper::Uri) -> bool {
    let Some(query) = uri.query() else {
        return false;
    };
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        if key == "reconnect" {
            return value == "true";
        }
    }
    false
}

/// Timing-safe comparison via SHA-256 digests so neither key length nor content leaks.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let ha = Sha256::digest(a);
    let hb = Sha256::digest(b);
    ha.as_slice().ct_eq(hb.as_slice()).into()
}

static GAUGE_CLIENTS: Lazy<IntGauge> = Lazy::new(|| {
    register_int_gauge!("balancer_clients", "Number of connected websocket clients").unwrap()
});

pub(crate) static GAUGE_DISCOVERY_COMPLETED: Lazy<IntGauge> = Lazy::new(|| {
    register_int_gauge!(
        "balancer_discovery_completed",
        "Whether the balancer has completed at least one discovery cycle"
    )
    .unwrap()
});

pub(crate) static GAUGE_DISCOVERED_MONOLITHS: Lazy<IntGauge> = Lazy::new(|| {
    register_int_gauge!(
        "balancer_discovered_monoliths",
        "Number of monoliths currently discovered"
    )
    .unwrap()
});

pub(crate) static GAUGE_CONNECTED_MONOLITHS: Lazy<IntGauge> = Lazy::new(|| {
    register_int_gauge!(
        "balancer_connected_monoliths",
        "Number of monoliths currently connected to the balancer"
    )
    .unwrap()
});

pub(crate) static GAUGE_HEALTHY: Lazy<IntGauge> = Lazy::new(|| {
    register_int_gauge!(
        "balancer_readiness_healthy",
        "Whether the balancer readiness check is currently healthy"
    )
    .unwrap()
});

static COUNTER_HTTP_REQUESTS: Lazy<IntCounter> = Lazy::new(|| {
    register_int_counter!("balancer_http_requests", "Number of HTTP requests received").unwrap()
});

static COUNTER_PROXY_REQUEST_ERRORS: Lazy<IntCounterVec> = Lazy::new(|| {
    register_int_counter_vec!(
        "balancer_proxy_request_errors_total",
        "Count of proxy request failures",
        &["route"]
    )
    .unwrap()
});

static GAUGE_PROXY_REQUESTS_IN_FLIGHT: Lazy<IntGauge> = Lazy::new(|| {
    register_int_gauge!(
        "balancer_proxy_requests_in_flight",
        "Number of proxied requests currently in flight"
    )
    .unwrap()
});

static HISTOGRAM_PROXY_REQUEST_SECONDS: Lazy<HistogramVec> = Lazy::new(|| {
    register_histogram_vec!(
        "balancer_proxy_request_seconds",
        "Proxy request latency in seconds",
        &["monolith_id"]
    )
    .unwrap()
});

#[cfg(test)]
mod test {
    use super::*;
    use crate::balancer::Balancer;
    use crate::monolith::{BalancerMonolith, NewMonolith};
    use ott_balancer_protocol::MonolithId;
    use ott_common::discovery::{ConnectionConfig, HostOrIp};
    use std::future::pending;
    use std::net::Ipv4Addr;

    /// The proxy in-flight gauge is process-wide, so the two tests that reset and read it
    /// must not overlap; the default test harness runs them on separate threads.
    static IN_FLIGHT_METRIC_TEST_LOCK: Lazy<tokio::sync::Mutex<()>> =
        Lazy::new(|| tokio::sync::Mutex::new(()));

    /// The readiness gauges are process-wide as well, so tests that reset and assert on
    /// them must be serialized to avoid cross-test interference.
    static READINESS_METRIC_TEST_LOCK: Lazy<std::sync::Mutex<()>> =
        Lazy::new(|| std::sync::Mutex::new(()));

    fn reset_readiness_metrics() {
        GAUGE_DISCOVERY_COMPLETED.set(0);
        GAUGE_DISCOVERED_MONOLITHS.set(0);
        GAUGE_CONNECTED_MONOLITHS.set(0);
        GAUGE_HEALTHY.set(0);
    }

    fn reset_proxy_request_metrics() {
        GAUGE_PROXY_REQUESTS_IN_FLIGHT.set(0);
    }

    #[test]
    fn route_rules_status() {
        assert_eq!(
            ROUTER.recognize("/api/status").unwrap().handler(),
            &&"status"
        );
        assert_eq!(
            ROUTER.recognize("/api/status/metrics").unwrap().handler(),
            &&"status_metrics"
        );
        assert_eq!(
            ROUTER.recognize("/api/status/voice").unwrap().handler(),
            &&"status_voice"
        );
        assert_eq!(
            ROUTER.recognize("/api/balancer/health").unwrap().handler(),
            &&"health"
        );
        assert_eq!(
            ROUTER.recognize("/api/balancing").unwrap().handler(),
            &&"balancing_status"
        );
        assert_eq!(
            ROUTER
                .recognize("/api/balancing/metrics")
                .unwrap()
                .handler(),
            &&"balancer_metrics"
        );
        assert_eq!(ROUTER.recognize("/api/state").unwrap().handler(), &&"state");
        assert_eq!(
            ROUTER.recognize("/api/state/stream").unwrap().handler(),
            &&"state_stream"
        );
        // `/api/room/list` is a room route now; it must be proxied, not handled locally.
        assert_eq!(
            ROUTER.recognize("/api/room/list").unwrap().handler(),
            &&"room"
        );
    }

    #[test]
    fn route_rules_room() {
        let cases = [
            "/api/room/abc",
            "/api/room/abc/",
            "/api/room/abc/def",
            "/api/room/abc/def/",
            "/api/room/ded6b388-ff31-4e58-8cbc-24995d9a7356/queue",
        ];
        for case in cases.iter() {
            println!("case: {case}");
            assert_eq!(ROUTER.recognize(case).unwrap().handler(), &&"room");
        }
    }

    #[test]
    fn route_rules_other() {
        let cases = [
            "/",
            "/foo",
            "/foo/bar",
            "/foo/bar/",
            "/foo/bar/baz",
            "/foo/bar/baz/",
            "/assets/foo.svg",
            "/api/data/previewAdd",
            "/api/auth/grant",
        ];
        for case in cases.iter() {
            println!("case: {case}");
            assert_eq!(ROUTER.recognize(case).unwrap().handler(), &&"other");
        }
    }

    #[test]
    fn test_is_authorized_with_valid_api_key() {
        let req = Request::builder()
            .header("Authorization", "Bearer YOUR_API_KEY")
            .body(Full::new(Bytes::new()))
            .unwrap();

        assert!(is_authorized_with_key(&req, Some("YOUR_API_KEY")));
    }

    #[test]
    fn test_is_authorized_with_invalid_api_key() {
        let req = Request::builder()
            .header("Authorization", "Bearer INVALID_API_KEY")
            .body(Full::new(Bytes::new()))
            .unwrap();

        assert!(!is_authorized_with_key(&req, Some("YOUR_API_KEY")));
    }

    #[test]
    fn test_is_authorized_without_authorization_header() {
        let req = Request::builder().body(Full::new(Bytes::new())).unwrap();

        assert!(!is_authorized_with_key(&req, Some("YOUR_API_KEY")));
    }

    #[test]
    fn test_is_authorized_with_different_authorization_scheme() {
        let req = Request::builder()
            .header("Authorization", "Basic YOUR_API_KEY")
            .body(Full::new(Bytes::new()))
            .unwrap();

        assert!(!is_authorized_with_key(&req, Some("YOUR_API_KEY")));
    }

    #[test]
    fn test_is_authorized_without_api_key_set() {
        let req = Request::builder()
            .header("Authorization", "Bearer YOUR_API_KEY")
            .body(Full::new(Bytes::new()))
            .unwrap();

        assert!(!is_authorized_with_key(&req, None));
    }

    #[test]
    fn readiness_metrics_unhealthy_before_discovery() {
        let _lock = READINESS_METRIC_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        reset_readiness_metrics();

        assert_eq!(GAUGE_HEALTHY.get(), 0);
    }

    #[test]
    fn gather_metrics_includes_readiness_gauges_before_discovery() {
        let _lock = READINESS_METRIC_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let metrics = gather_metrics().expect("gather metrics");
        let text = String::from_utf8(metrics.to_vec()).expect("utf8 metrics");
        for name in [
            "balancer_clients",
            "balancer_connected_monoliths",
            "balancer_readiness_healthy",
        ] {
            assert!(text.contains(name), "metrics missing {name}");
        }
    }

    #[test]
    fn readiness_metrics_healthy_when_counts_match() {
        let _lock = READINESS_METRIC_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        reset_readiness_metrics();
        set_connected_monolith_metrics(0);
        set_discovery_metrics(0);
        assert_eq!(GAUGE_HEALTHY.get(), 1);

        set_connected_monolith_metrics(2);
        set_discovery_metrics(2);
        assert_eq!(GAUGE_HEALTHY.get(), 1);
    }

    #[test]
    fn readiness_metrics_unhealthy_when_counts_do_not_match() {
        let _lock = READINESS_METRIC_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        reset_readiness_metrics();
        set_discovery_metrics(2);
        set_connected_monolith_metrics(1);

        assert_eq!(GAUGE_HEALTHY.get(), 0);
    }

    #[tokio::test]
    async fn proxy_request_in_flight_guard_updates_gauge_on_drop() {
        let _lock = IN_FLIGHT_METRIC_TEST_LOCK.lock().await;
        reset_proxy_request_metrics();
        assert_eq!(GAUGE_PROXY_REQUESTS_IN_FLIGHT.get(), 0);

        {
            let _guard = ProxyRequestInFlightGuard::new();
            assert_eq!(GAUGE_PROXY_REQUESTS_IN_FLIGHT.get(), 1);
        }

        assert_eq!(GAUGE_PROXY_REQUESTS_IN_FLIGHT.get(), 0);
    }

    #[tokio::test]
    async fn proxy_request_in_flight_guard_cleans_up_on_task_abort() {
        let _lock = IN_FLIGHT_METRIC_TEST_LOCK.lock().await;
        reset_proxy_request_metrics();
        assert_eq!(GAUGE_PROXY_REQUESTS_IN_FLIGHT.get(), 0);

        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let handle = tokio::spawn(async move {
            let _guard = ProxyRequestInFlightGuard::new();
            let _ = started_tx.send(());
            pending::<()>().await;
        });

        started_rx.await.expect("guard task should start");
        assert_eq!(GAUGE_PROXY_REQUESTS_IN_FLIGHT.get(), 1);

        handle.abort();
        let _ = handle.await;

        assert_eq!(GAUGE_PROXY_REQUESTS_IN_FLIGHT.get(), 0);
    }

    async fn response_parts(response: Response<ServiceBody>) -> (StatusCode, HeaderMap, Vec<u8>) {
        let (parts, body) = response.into_parts();
        let bytes = body
            .collect()
            .await
            .expect("response body should collect")
            .to_bytes()
            .to_vec();
        (parts.status, parts.headers, bytes)
    }

    fn add_test_monolith(ctx: &mut BalancerContext, proxy_port: u16) -> MonolithId {
        let (monolith_outbound_tx, _monolith_outbound_rx) = tokio::sync::mpsc::channel(100);
        let (client_inbound_tx, _client_inbound_rx) = tokio::sync::mpsc::channel(100);
        let id = uuid::Uuid::new_v4().into();
        let monolith = BalancerMonolith::new(
            NewMonolith {
                id,
                region: Default::default(),
                config: ConnectionConfig {
                    host: HostOrIp::Ip(Ipv4Addr::LOCALHOST.into()),
                    port: 3002,
                },
                proxy_port,
            },
            Arc::new(monolith_outbound_tx),
            client_inbound_tx,
        );
        ctx.add_monolith(monolith);
        id
    }

    async fn spawn_gateway(
        ctx: Arc<RwLock<BalancerContext>>,
    ) -> (SocketAddr, tokio::task::JoinHandle<()>) {
        let balancer = Balancer::new(ctx.clone());
        let link = balancer.new_link();
        let (task_handle_tx, task_handle_rx) = tokio::sync::mpsc::channel(10);
        let service = BalancerService {
            ctx,
            link,
            task_handle_tx,
            peer_addr: None,
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("gateway should bind");
        let addr = listener.local_addr().expect("gateway addr");
        let handle = tokio::spawn(async move {
            // Keep the balancer dispatcher channels and task receiver alive for the test.
            let _balancer = balancer;
            let _task_handle_rx = task_handle_rx;
            loop {
                let Ok((stream, peer)) = listener.accept().await else {
                    break;
                };
                let mut service = service.clone();
                service.peer_addr = Some(peer);
                tokio::spawn(async move {
                    let io = hyper_util::rt::TokioIo::new(stream);
                    let serve = hyper_util::server::conn::auto::Builder::new(
                        hyper_util::rt::TokioExecutor::new(),
                    );
                    let _ = serve.serve_connection_with_upgrades(io, service).await;
                });
            }
        });
        (addr, handle)
    }

    #[derive(Debug, Clone)]
    struct CapturedRequest {
        method: String,
        path: String,
        query: Option<String>,
        headers: HeaderMap,
        body: Vec<u8>,
    }

    async fn spawn_upstream() -> (
        u16,
        Arc<tokio::sync::Mutex<Vec<CapturedRequest>>>,
        tokio::task::JoinHandle<()>,
    ) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("upstream should bind");
        let port = listener.local_addr().expect("upstream addr").port();
        let captured = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let captured_for_task = captured.clone();
        let handle = tokio::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    break;
                };
                let captured = captured_for_task.clone();
                tokio::spawn(async move {
                    let service = hyper::service::service_fn(move |req: Request<IncomingBody>| {
                        let captured = captured.clone();
                        async move {
                            let (parts, body) = req.into_parts();
                            let body = body
                                .collect()
                                .await
                                .map(|collected| collected.to_bytes().to_vec())
                                .unwrap_or_default();
                            captured.lock().await.push(CapturedRequest {
                                method: parts.method.to_string(),
                                path: parts.uri.path().to_owned(),
                                query: parts.uri.query().map(str::to_owned),
                                headers: parts.headers,
                                body,
                            });
                            let response = Response::builder()
                                .status(StatusCode::OK)
                                .header("content-type", "application/json")
                                .header("connection", "keep-alive")
                                .header("x-upstream", "1")
                                .body(Full::new(Bytes::from_static(b"{\"status\":\"ok\"}")))
                                .expect("upstream response should build");
                            Ok::<_, std::convert::Infallible>(response)
                        }
                    });
                    let io = hyper_util::rt::TokioIo::new(stream);
                    let _ = hyper::server::conn::http1::Builder::new()
                        .serve_connection(io, service)
                        .await;
                });
            }
        });
        (port, captured, handle)
    }

    #[test]
    fn test_is_authorized_with_apikey_header() {
        let req = Request::builder()
            .header("apikey", "YOUR_API_KEY")
            .body(Full::new(Bytes::new()))
            .unwrap();
        assert!(is_authorized_with_key(&req, Some("YOUR_API_KEY")));

        let req = Request::builder()
            .header("apikey", "INVALID_API_KEY")
            .body(Full::new(Bytes::new()))
            .unwrap();
        assert!(!is_authorized_with_key(&req, Some("YOUR_API_KEY")));
    }

    #[test]
    fn sensitive_status_path_detection() {
        for path in [
            "/api/status/metrics",
            "/api/status/metrics/",
            "/api/status//metrics",
            "/API/STATUS/METRICS",
            "/api/status/voice",
            "/api/status/voice/",
            "/API/Status/Voice",
        ] {
            assert!(is_sensitive_status_path(path), "expected sensitive: {path}");
        }
        for path in [
            "/api/status",
            "/api/status/metadata",
            "/api/status/voices",
            "/api/status/metrics/extra",
            "/api/statusx/metrics",
            "/api/room/list",
        ] {
            assert!(!is_sensitive_status_path(path), "expected public: {path}");
        }
    }

    #[test]
    fn reconnect_query_parsing() {
        let parse = |value: &str| value.parse::<hyper::Uri>().unwrap();
        assert!(is_reconnect_request(&parse("/api/room/foo?reconnect=true")));
        assert!(is_reconnect_request(&parse(
            "/api/room/foo?foo=1&reconnect=true"
        )));
        assert!(is_reconnect_request(&parse(
            "/api/room/foo?reconnect=tru%65"
        )));
        assert!(!is_reconnect_request(&parse(
            "/api/room/foo?reconnect=false"
        )));
        assert!(!is_reconnect_request(&parse(
            "/api/room/foo?reconnect=TRUE"
        )));
        assert!(!is_reconnect_request(&parse("/api/room/foo")));
        assert!(!is_reconnect_request(&parse(
            "/api/room/foo?reconnect=true2"
        )));
    }

    #[test]
    fn websocket_origin_validation_mirrors_node() {
        fn build(host: Option<&str>, origins: &[&str]) -> Request<Full<Bytes>> {
            let mut builder = Request::builder().uri("/api/room/foo");
            if let Some(host) = host {
                builder = builder.header("host", host);
            }
            for origin in origins {
                builder = builder.header("origin", *origin);
            }
            builder.body(Full::new(Bytes::new())).unwrap()
        }

        // Non-browser clients without Origin are allowed.
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com:8080"), &[]),
            None
        ));
        // Same request Host over both http and https with the explicit port.
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com:8080"), &["http://example.com:8080"]),
            None
        ));
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com:8080"), &["https://example.com:8080"]),
            None
        ));
        // Port must match the explicit Host port.
        assert!(!is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com:8080"), &["http://example.com"]),
            None
        ));
        assert!(!is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com:8080"), &["https://example.com"]),
            None
        ));
        // Default ports are implied when Host has no port.
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com"), &["http://example.com"]),
            None
        ));
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com"), &["https://example.com"]),
            None
        ));
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com"), &["https://example.com:443"]),
            None
        ));
        assert!(!is_allowed_websocket_origin_with_hostname(
            &build(Some("example.com"), &["https://example.com:8443"]),
            None
        ));
        // Configured public hostname is accepted even when Host was rewritten.
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("127.0.0.1:8080"), &["https://app.example.com"]),
            Some("app.example.com")
        ));
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("127.0.0.1:8080"), &["https://app.example.com:8443"]),
            Some("https://app.example.com:8443")
        ));
        // Hostnames are case-insensitive.
        assert!(is_allowed_websocket_origin_with_hostname(
            &build(Some("Example.COM"), &["https://example.com"]),
            None
        ));
        // Invalid / mismatched origins are rejected.
        for origin in [
            "https://evil.example",
            "null",
            "ftp://example.com",
            "not a url",
            "file:///tmp/index.html",
        ] {
            assert!(
                !is_allowed_websocket_origin_with_hostname(
                    &build(Some("example.com"), &[origin]),
                    Some("app.example.com")
                ),
                "expected origin to be rejected: {origin}"
            );
        }
        // Duplicate Origin headers are rejected as ambiguous.
        assert!(!is_allowed_websocket_origin_with_hostname(
            &build(
                Some("example.com"),
                &["http://example.com", "https://example.com"]
            ),
            None
        ));
    }

    #[test]
    fn prepare_proxy_headers_forwards_peer_and_strips_hop_by_hop() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "connection",
            HeaderValue::from_static("keep-alive, x-remove-me"),
        );
        headers.insert("keep-alive", HeaderValue::from_static("timeout=5"));
        headers.insert("x-remove-me", HeaderValue::from_static("secret"));
        headers.insert("proxy-authorization", HeaderValue::from_static("Basic abc"));
        headers.insert("upgrade", HeaderValue::from_static("websocket"));
        headers.insert("transfer-encoding", HeaderValue::from_static("chunked"));
        headers.append("x-forwarded-for", HeaderValue::from_static("198.51.100.7"));
        headers.append("x-forwarded-for", HeaderValue::from_static("198.51.100.8"));
        headers.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        headers.insert("x-keep", HeaderValue::from_static("yes"));

        prepare_proxy_headers(
            &mut headers,
            Some("203.0.113.9:4321".parse().expect("peer addr")),
            Some("gateway-key"),
        )
        .expect("header preparation should succeed");

        for removed in [
            "connection",
            "keep-alive",
            "x-remove-me",
            "proxy-authorization",
            "upgrade",
            "transfer-encoding",
        ] {
            assert!(!headers.contains_key(removed), "should strip {removed}");
        }
        assert_eq!(headers.get("x-keep").unwrap(), "yes");
        assert_eq!(
            headers.get("x-forwarded-for").unwrap(),
            "198.51.100.7, 198.51.100.8, 203.0.113.9"
        );
        assert_eq!(headers.get("x-forwarded-proto").unwrap(), "https");
        assert_eq!(headers.get("apikey").unwrap(), "gateway-key");
    }

    #[test]
    fn prepare_proxy_headers_defaults_forwarded_proto() {
        let mut headers = HeaderMap::new();
        prepare_proxy_headers(&mut headers, None, None).expect("header preparation");
        assert_eq!(headers.get("x-forwarded-proto").unwrap(), "http");
        assert!(!headers.contains_key("x-forwarded-for"));
        assert!(!headers.contains_key("apikey"));
    }

    #[tokio::test]
    async fn http_health_status_and_sensitive_paths_require_auth() {
        BalancerConfig::init_default();
        let ctx = Arc::new(RwLock::new(BalancerContext::new()));
        let (addr, handle) = spawn_gateway(ctx).await;
        let base = format!("http://{addr}");
        let client = reqwest::Client::new();

        let res = client
            .get(format!("{base}/api/balancer/health"))
            .send()
            .await
            .expect("health request");
        assert_eq!(res.status(), StatusCode::OK.as_u16());
        assert_eq!(res.text().await.expect("health body"), "OK");

        let res = client
            .get(format!("{base}/api/status"))
            .send()
            .await
            .expect("status request");
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE.as_u16());
        assert_eq!(
            res.headers()
                .get("content-type")
                .and_then(|value| value.to_str().ok()),
            Some("application/json")
        );
        assert_eq!(
            res.text().await.expect("status body"),
            r#"{"status":"degraded"}"#
        );

        for path in [
            "/api/status/metrics",
            "/api/status/metrics/",
            "/api/status//metrics",
            "/API/STATUS/METRICS",
            "/api/status/voice",
            "/api/status/voice/",
        ] {
            let res = client
                .get(format!("{base}{path}"))
                .header("apikey", "wrong")
                .send()
                .await
                .expect("sensitive status request");
            assert_eq!(
                res.status(),
                StatusCode::FORBIDDEN.as_u16(),
                "path should be gated: {path}"
            );
        }

        let res = client
            .get(format!("{base}/api/balancing/metrics"))
            .send()
            .await
            .expect("metrics request");
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED.as_u16());
        let res = client
            .get(format!("{base}/api/state"))
            .send()
            .await
            .expect("state request");
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED.as_u16());

        handle.abort();
    }

    #[tokio::test]
    async fn http_websocket_origin_rejected_before_upgrade() {
        BalancerConfig::init_default();
        let ctx = Arc::new(RwLock::new(BalancerContext::new()));
        let (addr, handle) = spawn_gateway(ctx).await;
        let base = format!("http://{addr}");
        let client = reqwest::Client::new();

        let upgrade = |res: reqwest::Response| {
            assert_eq!(res.status(), StatusCode::FORBIDDEN.as_u16());
        };
        let res = client
            .get(format!("{base}/api/room/foo"))
            .header("host", "example.com:8080")
            .header("origin", "https://evil.example")
            .header("connection", "Upgrade")
            .header("upgrade", "websocket")
            .header("sec-websocket-version", "13")
            .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==")
            .send()
            .await
            .expect("upgrade request");
        upgrade(res);

        // A matching Origin passes validation and reaches the no-monolith check instead.
        let res = client
            .get(format!("{base}/api/room/foo"))
            .header("host", "example.com:8080")
            .header("origin", "http://example.com:8080")
            .header("connection", "Upgrade")
            .header("upgrade", "websocket")
            .header("sec-websocket-version", "13")
            .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==")
            .send()
            .await
            .expect("upgrade request");
        assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE.as_u16());

        handle.abort();
    }

    #[tokio::test]
    async fn http_proxy_forwards_path_query_peer_ip_and_room_list() {
        let _lock = IN_FLIGHT_METRIC_TEST_LOCK.lock().await;
        BalancerConfig::init_default();
        let (upstream_port, captured, upstream_handle) = spawn_upstream().await;
        let ctx = Arc::new(RwLock::new(BalancerContext::new()));
        {
            let mut ctx_write = ctx.write().await;
            add_test_monolith(&mut ctx_write, upstream_port);
        }
        let (addr, handle) = spawn_gateway(ctx).await;
        let base = format!("http://{addr}");
        let client = reqwest::Client::new();

        let res = client
            .post(format!("{base}/api/status?foo=bar"))
            .header("x-test", "yes")
            .header("x-forwarded-for", "198.51.100.7")
            .body("hello")
            .send()
            .await
            .expect("status proxy request");
        assert_eq!(res.status(), StatusCode::OK.as_u16());
        assert_eq!(res.headers().get("x-upstream").unwrap(), "1");
        // Hop-by-hop response headers from upstream are filtered out.
        assert!(!res.headers().contains_key("connection"));
        assert_eq!(
            res.text().await.expect("proxied body"),
            r#"{"status":"ok"}"#
        );

        let res = client
            .get(format!("{base}/api/room/list?q=abc"))
            .send()
            .await
            .expect("room list proxy request");
        assert_eq!(res.status(), StatusCode::OK.as_u16());

        let requests = captured.lock().await;
        assert_eq!(requests.len(), 2, "both requests should reach monolith");
        let status_req = &requests[0];
        assert_eq!(status_req.method, "POST");
        assert_eq!(status_req.path, "/api/status");
        assert_eq!(status_req.query.as_deref(), Some("foo=bar"));
        assert_eq!(status_req.body, b"hello");
        assert!(!status_req.headers.contains_key("connection"));
        assert_eq!(status_req.headers.get("x-test").unwrap(), "yes");
        assert_eq!(status_req.headers.get("x-forwarded-proto").unwrap(), "http");
        let forwarded = status_req
            .headers
            .get("x-forwarded-for")
            .unwrap()
            .to_str()
            .unwrap();
        assert!(
            forwarded.starts_with("198.51.100.7, ") && forwarded.ends_with("127.0.0.1"),
            "unexpected X-Forwarded-For: {forwarded}"
        );
        assert!(!status_req.headers.contains_key("apikey"));

        let list_req = &requests[1];
        assert_eq!(list_req.path, "/api/room/list");
        assert_eq!(list_req.query.as_deref(), Some("q=abc"));

        drop(requests);
        handle.abort();
        upstream_handle.abort();
    }

    #[test]
    fn hashed_asset_path_matches_vite_pattern() {
        for path in [
            "assets/app-abcdefgh.js",
            "assets/app-abcdefgh.css",
            "assets/chunks/app-12345678.js",
            "assets/app-abc_def1.js",
            "assets/app-abcdefgh.js.br",
        ] {
            assert!(is_hashed_asset_path(path), "expected hashed: {path}");
        }
        for path in [
            "assets/app-abcdefg.js",
            "assets/app-abcdefghi.js",
            "assets/app-12345678",
            "assets/-12345678.js",
            "assets/app_12345678.js",
            "other/app-abcdefgh.js",
            "assets/foo abcdefgh.js",
        ] {
            assert!(!is_hashed_asset_path(path), "expected unhashed: {path}");
        }
    }

    #[test]
    fn choose_encoding_negotiates_precompressed_variants() {
        assert_eq!(
            choose_encoding(Some("gzip, deflate, br"), &["br", "gzip"]),
            Some("br")
        );
        assert_eq!(choose_encoding(Some("gzip"), &["br", "gzip"]), Some("gzip"));
        assert_eq!(
            choose_encoding(Some("br;q=0.5, gzip;q=0.9"), &["br", "gzip"]),
            Some("gzip")
        );
        assert_eq!(
            choose_encoding(Some("*;q=0.5"), &["br", "gzip"]),
            Some("br")
        );
        assert_eq!(
            choose_encoding(Some("br;q=0, gzip;q=0"), &["br", "gzip"]),
            Some("identity")
        );
        assert_eq!(choose_encoding(Some("*;q=0"), &["br", "gzip"]), None);
        assert_eq!(choose_encoding(None, &["br", "gzip"]), Some("identity"));
        assert_eq!(choose_encoding(Some("gzip"), &["br"]), Some("identity"));
    }

    struct TempDirGuard(PathBuf);
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    async fn static_request(
        dir: &Path,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
    ) -> Option<(StatusCode, HeaderMap, Vec<u8>)> {
        let mut builder = Request::builder().method(method).uri(path);
        for (name, value) in headers {
            builder = builder.header(*name, *value);
        }
        let req = builder
            .body(Full::new(Bytes::new()))
            .expect("static request should build");
        let response = try_serve_static_from(&req, dir).await?;
        Some(response_parts(response).await)
    }

    #[tokio::test]
    async fn static_serving_hashed_cache_compression_spa_and_routing() {
        let dir =
            std::env::temp_dir().join(format!("ott-balancer-static-{}", uuid::Uuid::new_v4()));
        let _guard = TempDirGuard(dir.clone());
        std::fs::create_dir_all(dir.join("assets")).expect("create assets dir");
        std::fs::write(dir.join("index.html"), "<div id=app>index</div>").expect("write index");
        std::fs::write(dir.join("robots.txt"), "User-agent: *").expect("write robots");
        std::fs::write(dir.join("assets/app-abcdefgh.js"), "plain-js").expect("write js");
        std::fs::write(dir.join("assets/app-abcdefgh.js.br"), "br-js").expect("write br");
        std::fs::write(dir.join("assets/app-abcdefgh.js.gz"), "gz-js").expect("write gz");
        std::fs::write(dir.join("assets/style-abcdefgh.css"), "body{}").expect("write css");

        // Brotli preferred when accepted.
        let (status, headers, body) = static_request(
            &dir,
            "GET",
            "/assets/app-abcdefgh.js",
            &[("accept-encoding", "gzip, deflate, br")],
        )
        .await
        .expect("hashed asset should be served");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers.get("content-encoding").unwrap(), "br");
        assert_eq!(headers.get("vary").unwrap(), "Accept-Encoding");
        assert_eq!(
            headers.get("cache-control").unwrap(),
            "public, max-age=31536000, immutable"
        );
        assert_eq!(
            headers.get("content-type").unwrap(),
            "application/javascript; charset=UTF-8"
        );
        assert_eq!(headers.get("content-length").unwrap(), "5");
        assert_eq!(body, b"br-js");

        // Gzip fallback.
        let (status, headers, body) = static_request(
            &dir,
            "GET",
            "/assets/app-abcdefgh.js",
            &[("accept-encoding", "gzip")],
        )
        .await
        .expect("gzip asset should be served");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers.get("content-encoding").unwrap(), "gzip");
        assert_eq!(body, b"gz-js");

        // Identity when no encoding is advertised; cache headers still immutable.
        let (status, headers, body) = static_request(&dir, "GET", "/assets/app-abcdefgh.js", &[])
            .await
            .expect("identity asset should be served");
        assert_eq!(status, StatusCode::OK);
        assert!(!headers.contains_key("content-encoding"));
        assert_eq!(headers.get("vary").unwrap(), "Accept-Encoding");
        assert_eq!(
            headers.get("cache-control").unwrap(),
            "public, max-age=31536000, immutable"
        );
        assert_eq!(body, b"plain-js");

        // Explicitly rejecting every available encoding returns 406.
        let (status, headers, _) = static_request(
            &dir,
            "GET",
            "/assets/app-abcdefgh.js",
            &[("accept-encoding", "*;q=0")],
        )
        .await
        .expect("406 should be a static response");
        assert_eq!(status, StatusCode::NOT_ACCEPTABLE);
        assert_eq!(headers.get("vary").unwrap(), "Accept-Encoding");

        // Range requests skip compressed variants and fall back to identity.
        let (status, headers, body) = static_request(
            &dir,
            "GET",
            "/assets/app-abcdefgh.js",
            &[("accept-encoding", "br"), ("range", "bytes=0-3")],
        )
        .await
        .expect("range asset should be served");
        assert_eq!(status, StatusCode::OK);
        assert!(!headers.contains_key("content-encoding"));
        assert_eq!(body, b"plain-js");

        // HEAD negotiates encoding headers without a body.
        let (status, headers, body) = static_request(
            &dir,
            "HEAD",
            "/assets/app-abcdefgh.js",
            &[("accept-encoding", "br")],
        )
        .await
        .expect("head asset should be served");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers.get("content-encoding").unwrap(), "br");
        assert_eq!(headers.get("content-length").unwrap(), "5");
        assert!(body.is_empty());

        // Asset without precompressed siblings still gets immutable caching.
        let (status, headers, body) = static_request(
            &dir,
            "GET",
            "/assets/style-abcdefgh.css",
            &[("accept-encoding", "br")],
        )
        .await
        .expect("css asset should be served");
        assert_eq!(status, StatusCode::OK);
        assert!(!headers.contains_key("content-encoding"));
        assert_eq!(
            headers.get("cache-control").unwrap(),
            "public, max-age=31536000, immutable"
        );
        assert_eq!(body, b"body{}");

        // Direct .br requests keep Content-Encoding and base content type.
        let (status, headers, body) =
            static_request(&dir, "GET", "/assets/app-abcdefgh.js.br", &[])
                .await
                .expect("direct br asset should be served");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers.get("content-encoding").unwrap(), "br");
        assert_eq!(
            headers.get("content-type").unwrap(),
            "application/javascript; charset=UTF-8"
        );
        assert_eq!(body, b"br-js");

        // Non-hashed static files are no-store.
        let (status, headers, _) = static_request(&dir, "GET", "/robots.txt", &[])
            .await
            .expect("robots should be served");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers.get("cache-control").unwrap(), "no-store, max-age=0");
        assert_eq!(headers.get("pragma").unwrap(), "no-cache");
        assert_eq!(headers.get("expires").unwrap(), "0");

        let (status, headers, _) = static_request(&dir, "GET", "/index.html", &[])
            .await
            .expect("index should be served");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers.get("content-type").unwrap(),
            "text/html; charset=utf-8"
        );
        assert_eq!(headers.get("cache-control").unwrap(), "no-store, max-age=0");

        // Root path resolves to index.html with an HTML content type rather than octet-stream.
        let (status, headers, body) = static_request(&dir, "GET", "/", &[])
            .await
            .expect("root should be served");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers.get("content-type").unwrap(),
            "text/html; charset=utf-8"
        );
        assert_eq!(headers.get("cache-control").unwrap(), "no-store, max-age=0");
        assert_eq!(body, b"<div id=app>index</div>");

        // Unknown navigation path falls back to index.html without share-card injection.
        let (status, headers, body) = static_request(&dir, "GET", "/watch/library", &[])
            .await
            .expect("SPA fallback should be served");
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers.get("cache-control").unwrap(), "no-store, max-age=0");
        assert_eq!(body, b"<div id=app>index</div>");

        // API, room share-card routes, and unknown file-like paths stay on the monolith.
        for path in [
            "/api/status",
            "//api/status",
            "/api/status/metrics",
            "/API/room/foo",
            "/room/foo",
            "//room/foo",
            "/room/foo/",
            "/rooms/foo",
            "/r/foo",
            "/missing.js",
            "/assets/missing-abcdefgh.js",
            "/../secret",
            "/assets/../../index.html",
        ] {
            let result = static_request(&dir, "GET", path, &[]).await;
            assert!(result.is_none(), "expected proxy fallback for {path}");
        }
        // Non-GET/HEAD methods are never served from the static handler.
        assert!(static_request(&dir, "POST", "/index.html", &[])
            .await
            .is_none());
    }

    #[test]
    fn rejects_dot_segments_encoded_traversal_and_empty_api_keys() {
        for unsafe_path in [
            "/api/status/./metrics",
            "/api/status/a/../metrics",
            "/api/room/x/../../status/metrics",
            "/api/status/%2e/metrics",
            "/api/status/%2fmetrics",
            "/api/status/..\\metrics",
        ] {
            assert!(
                has_unsafe_path_segments(unsafe_path),
                "expected {unsafe_path} to be rejected"
            );
        }
        assert!(!has_unsafe_path_segments("/api/status/metrics"));
        assert!(!has_unsafe_path_segments("/api/room/my.room-1"));

        let req = Request::builder()
            .header("apikey", "")
            .header("Authorization", "Bearer ")
            .body(())
            .unwrap();
        assert!(!is_authorized_with_key(&req, Some("")));
        assert!(!is_authorized_with_key(&req, Some("   ")));
    }
}
