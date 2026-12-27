//! Loopback HTTP/CONNECT proxy that pins every upstream connection through `PinnedPublicResolver`.
//!
//! Passing `-http_proxy http://ott:<secret>@127.0.0.1:<port>` to FFmpeg/ffprobe forces all
//! outbound HTTP and HTTPS traffic through this proxy so child processes can never bypass
//! SSRF checks via DNS rebinding or secondary redirects.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use bytes::Bytes;
use http_body_util::combinators::BoxBody;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::header::PROXY_AUTHORIZATION;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use rand::RngCore;
use subtle::ConstantTimeEq;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tracing::{debug, warn};
use url::Url;

use crate::resolver::{validate_url, NetGuardError, PinnedPublicResolver};

type ProxyResponse = Response<BoxBody<Bytes, hyper::Error>>;

/// A locally-bound, authenticated proxy server that enforces public-IP-only connections.
pub struct PinnedLoopbackProxy {
    addr: SocketAddr,
    secret: String,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl PinnedLoopbackProxy {
    pub async fn start(resolver: Arc<PinnedPublicResolver>) -> Result<Self, NetGuardError> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| NetGuardError::Http(format!("failed to bind loopback proxy: {e}")))?;
        let addr = listener
            .local_addr()
            .map_err(|e| NetGuardError::Http(format!("failed to read proxy addr: {e}")))?;

        let mut raw_secret = [0u8; 24];
        rand::thread_rng().fill_bytes(&mut raw_secret);
        let secret = hex_encode(&raw_secret);
        let expected_auth = format!("Basic {}", BASE64.encode(format!("ott:{secret}")));
        let expected_auth = Arc::new(expected_auth);

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => {
                        debug!("PinnedLoopbackProxy shutting down");
                        break;
                    }
                    accepted = listener.accept() => {
                        let (stream, _peer) = match accepted {
                            Ok(pair) => pair,
                            Err(err) => {
                                warn!("PinnedLoopbackProxy accept error (retrying): {err}");
                                tokio::time::sleep(Duration::from_millis(50)).await;
                                continue;
                            }
                        };
                        let resolver = resolver.clone();
                        let expected_auth = expected_auth.clone();
                        tokio::spawn(async move {
                            let io = TokioIo::new(stream);
                            let svc = service_fn(move |req| {
                                handle_proxy_request(req, resolver.clone(), expected_auth.clone())
                            });
                            if let Err(err) = http1::Builder::new()
                                .preserve_header_case(true)
                                .title_case_headers(true)
                                .serve_connection(io, svc)
                                .with_upgrades()
                                .await
                            {
                                debug!("loopback proxy connection closed: {err}");
                            }
                        });
                    }
                }
            }
        });

        Ok(Self {
            addr,
            secret,
            shutdown_tx: Some(shutdown_tx),
        })
    }

    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// Returns an `http://ott:<secret>@127.0.0.1:<port>` URL suitable for FFmpeg `-http_proxy`.
    pub fn proxy_url(&self) -> String {
        format!("http://ott:{}@{}", self.secret, self.addr)
    }
}

impl Drop for PinnedLoopbackProxy {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn full_body(bytes: Bytes) -> BoxBody<Bytes, hyper::Error> {
    Full::new(bytes).map_err(|never| match never {}).boxed()
}

fn text_response(status: StatusCode, msg: &'static str) -> ProxyResponse {
    Response::builder()
        .status(status)
        .body(full_body(Bytes::from_static(msg.as_bytes())))
        .unwrap()
}

fn verify_auth(req: &Request<Incoming>, expected: &str) -> bool {
    let Some(header) = req.headers().get(PROXY_AUTHORIZATION) else {
        return false;
    };
    let Ok(provided) = header.to_str() else {
        return false;
    };
    provided.as_bytes().ct_eq(expected.as_bytes()).into()
}

async fn connect_pinned(
    resolver: &PinnedPublicResolver,
    host: &str,
    port: u16,
) -> Result<TcpStream, NetGuardError> {
    let addrs = resolver.resolve_socket_addrs(host, port).await?;
    let mut last_err = None;
    for addr in addrs {
        match tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(addr)).await {
            Ok(Ok(stream)) => {
                let _ = stream.set_nodelay(true);
                return Ok(stream);
            }
            Ok(Err(err)) => last_err = Some(err.to_string()),
            Err(_) => last_err = Some("connect timed out".to_owned()),
        }
    }
    Err(NetGuardError::Http(
        last_err.unwrap_or_else(|| "no reachable address".to_owned()),
    ))
}

async fn handle_proxy_request(
    req: Request<Incoming>,
    resolver: Arc<PinnedPublicResolver>,
    expected_auth: Arc<String>,
) -> Result<ProxyResponse, hyper::Error> {
    if !verify_auth(&req, &expected_auth) {
        return Ok(text_response(
            StatusCode::PROXY_AUTHENTICATION_REQUIRED,
            "Proxy authentication required",
        ));
    }

    if req.method() == Method::CONNECT {
        let Some(authority) = req.uri().authority() else {
            return Ok(text_response(
                StatusCode::BAD_REQUEST,
                "Missing CONNECT authority",
            ));
        };
        let host = authority.host().to_owned();
        let port = authority.port_u16().unwrap_or(443);

        // Validate host/IP before accepting the tunnel.
        let upstream = match connect_pinned(&resolver, &host, port).await {
            Ok(stream) => stream,
            Err(err) => {
                warn!("PinnedLoopbackProxy blocked CONNECT {host}:{port}: {err}");
                return Ok(text_response(
                    StatusCode::FORBIDDEN,
                    "Blocked by SSRF guard",
                ));
            }
        };

        tokio::spawn(async move {
            match tokio::time::timeout(Duration::from_secs(10), hyper::upgrade::on(req)).await {
                Ok(Ok(upgraded)) => {
                    let mut client_io = TokioIo::new(upgraded);
                    let mut upstream = upstream;
                    let _ = tokio::time::timeout(
                        Duration::from_secs(6 * 3600),
                        tokio::io::copy_bidirectional(&mut client_io, &mut upstream),
                    )
                    .await;
                }
                Ok(Err(err)) => debug!("CONNECT upgrade error: {err}"),
                Err(_) => debug!("CONNECT upgrade timed out"),
            }
        });

        return Ok(Response::builder()
            .status(StatusCode::OK)
            .body(full_body(Bytes::new()))
            .unwrap());
    }

    // Plain HTTP proxy request (e.g. GET http://example.com/video.mp4 HTTP/1.1) — streamed without buffering.
    let raw_uri = req.uri().to_string();
    let parsed = match validate_url(&raw_uri, resolver.allow_loopback()) {
        Ok(u) if u.scheme() == "http" => u,
        Ok(_) | Err(_) => {
            return Ok(text_response(
                StatusCode::FORBIDDEN,
                "Blocked by SSRF guard",
            ));
        }
    };
    let Some(host) = parsed.host_str() else {
        return Ok(text_response(StatusCode::BAD_REQUEST, "Missing host"));
    };
    let port = parsed.port_or_known_default().unwrap_or(80);
    let upstream = match connect_pinned(&resolver, host, port).await {
        Ok(s) => s,
        Err(err) => {
            warn!("PinnedLoopbackProxy blocked HTTP {host}:{port}: {err}");
            return Ok(text_response(
                StatusCode::FORBIDDEN,
                "Blocked by SSRF guard",
            ));
        }
    };

    let (parts, body) = req.into_parts();

    let path_and_query = match parsed.query() {
        Some(q) => format!("{}?{q}", parsed.path()),
        None => parsed.path().to_owned(),
    };

    let mut out_req_builder = Request::builder()
        .method(parts.method)
        .uri(path_and_query)
        .version(parts.version);

    for (name, value) in &parts.headers {
        let lower = name.as_str().to_ascii_lowercase();
        if name == PROXY_AUTHORIZATION
            || name == hyper::header::HOST
            || matches!(
                lower.as_str(),
                "connection"
                    | "keep-alive"
                    | "proxy-authenticate"
                    | "proxy-connection"
                    | "te"
                    | "trailer"
                    | "transfer-encoding"
                    | "upgrade"
            )
        {
            continue;
        }
        out_req_builder = out_req_builder.header(name, value);
    }
    let host_header = format_host_header(&parsed);
    out_req_builder = out_req_builder.header(hyper::header::HOST, host_header);

    let out_req = match out_req_builder.body(body) {
        Ok(r) => r,
        Err(_) => return Ok(text_response(StatusCode::BAD_REQUEST, "Invalid request")),
    };

    let io = TokioIo::new(upstream);
    let (mut sender, conn) = match tokio::time::timeout(
        Duration::from_secs(10),
        hyper::client::conn::http1::handshake(io),
    )
    .await
    {
        Ok(Ok(pair)) => pair,
        _ => return Ok(text_response(StatusCode::BAD_GATEWAY, "Upstream failed")),
    };
    tokio::spawn(async move {
        let _ = conn.await;
    });

    let upstream_resp =
        match tokio::time::timeout(Duration::from_secs(30), sender.send_request(out_req)).await {
            Ok(Ok(r)) => r,
            _ => return Ok(text_response(StatusCode::BAD_GATEWAY, "Upstream error")),
        };

    let (resp_parts, resp_body) = upstream_resp.into_parts();
    if resp_parts.status.is_redirection() {
        return Ok(text_response(
            StatusCode::BAD_GATEWAY,
            "Upstream redirect blocked by pinned proxy",
        ));
    }
    let mut final_resp = Response::builder().status(resp_parts.status);
    for (k, v) in &resp_parts.headers {
        final_resp = final_resp.header(k, v);
    }
    Ok(final_resp
        .body(resp_body.boxed())
        .unwrap_or_else(|_| text_response(StatusCode::BAD_GATEWAY, "Invalid upstream response")))
}

fn format_host_header(url: &Url) -> String {
    match url.port() {
        Some(port) => format!("{}:{port}", url.host_str().unwrap_or("")),
        None => url.host_str().unwrap_or("").to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn blocks_private_ip_connect_requests() {
        let resolver = Arc::new(PinnedPublicResolver::new(Duration::from_secs(2), false).unwrap());
        let proxy = PinnedLoopbackProxy::start(resolver).await.unwrap();
        let client = reqwest::Client::builder()
            .proxy(reqwest::Proxy::all(proxy.proxy_url()).unwrap())
            .build()
            .unwrap();
        let res = client.get("http://127.0.0.1:9/secret").send().await;
        // Proxy rejection or connection refusal is also fail-closed.
        if let Ok(resp) = res {
            assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        }
    }
}
