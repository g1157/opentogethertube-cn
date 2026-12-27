use std::net::SocketAddr;
use std::sync::Arc;

use anyhow::Context;
use axum::extract::{State, WebSocketUpgrade};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, options};
use axum::{Json, Router};
use clap::Parser;
use collector::{Collector, CURRENT_STATE};
use event_bus::{handle_event_socket, EventBusSubscriber};
use ott_balancer_protocol::collector::BalancerState;
use ott_common::discovery::{
    start_discovery_task, DiscoveryConfig, DnsServiceDiscoverer, FlyServiceDiscoverer,
    HarnessServiceDiscoverer, ManualServiceDiscoverer,
};
use serde::Serialize;
use tokio::sync::Mutex;
use tracing::info;
use tracing_subscriber::EnvFilter;
use typeshare::typeshare;

mod collector;
mod config;
mod cors;
mod event_bus;

#[derive(Debug, Clone, Serialize)]
#[typeshare]
pub struct SystemState(Vec<BalancerState>);

#[derive(Clone)]
struct AppState {
    system_state: Arc<Mutex<SystemState>>,
    event_bus: EventBusSubscriber,
    inbound_api_key: Option<String>,
    allowed_origins: Arc<Vec<String>>,
}

async fn status() -> &'static str {
    "OK"
}

async fn preflight(State(app): State<AppState>, req_headers: HeaderMap) -> Response {
    let mut resp = StatusCode::NO_CONTENT.into_response();
    cors::apply_cors_headers(&req_headers, resp.headers_mut(), &app.allowed_origins);
    resp
}

async fn serve_state(State(app): State<AppState>, req_headers: HeaderMap) -> Response {
    if !cors::is_authorized(&req_headers, app.inbound_api_key.as_deref()) {
        let mut resp = (StatusCode::UNAUTHORIZED, "unauthorized").into_response();
        cors::apply_cors_headers(&req_headers, resp.headers_mut(), &app.allowed_origins);
        return resp;
    }
    let snapshot = app.system_state.lock().await.clone();
    let mut resp = Json(snapshot).into_response();
    cors::apply_cors_headers(&req_headers, resp.headers_mut(), &app.allowed_origins);
    resp
}

async fn serve_event_stream(
    ws: WebSocketUpgrade,
    State(app): State<AppState>,
    req_headers: HeaderMap,
) -> Response {
    if !cors::is_authorized(&req_headers, app.inbound_api_key.as_deref()) {
        return (StatusCode::UNAUTHORIZED, "unauthorized").into_response();
    }
    let bus = app.event_bus.clone();
    ws.on_upgrade(move |socket| handle_event_socket(socket, bus))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let args = config::Cli::parse();
    let config = config::CollectorConfig::load(&args.config_path).context("loading config")?;

    let (discovery_tx, discovery_rx) = tokio::sync::mpsc::channel(2);

    let _discovery_handle = match &config.discovery {
        DiscoveryConfig::Dns(config) => {
            let discovery = DnsServiceDiscoverer::new(config.clone());
            start_discovery_task(discovery, discovery_tx)
        }
        DiscoveryConfig::Fly(config) => {
            let discovery = FlyServiceDiscoverer::new(config.clone());
            start_discovery_task(discovery, discovery_tx)
        }
        DiscoveryConfig::Manual(config) => {
            let discovery = ManualServiceDiscoverer::new(config.clone());
            start_discovery_task(discovery, discovery_tx)
        }
        DiscoveryConfig::Harness(config) => {
            let discovery = HarnessServiceDiscoverer::new(config.clone());
            start_discovery_task(discovery, discovery_tx)
        }
    };

    let (events_tx, events_rx) = tokio::sync::mpsc::channel(100);
    let inbound_api_key = config.effective_inbound_api_key().map(str::to_owned);
    let allowed_origins = Arc::new(config.allowed_origins.clone());
    let bind_addr: SocketAddr = config.bind_addr.parse().context("invalid bind_addr")?;

    let _collector_handle = Collector::new(
        discovery_rx,
        events_tx,
        config.collect_interval,
        config.balancer_api_key,
    )
    .spawn();

    let event_bus = event_bus::EventBus::new(events_rx);
    let event_subscriber = event_bus.subscriber();
    let _event_bus_task = event_bus.spawn();

    let app_state = AppState {
        system_state: CURRENT_STATE.clone(),
        event_bus: event_subscriber,
        inbound_api_key,
        allowed_origins,
    };

    let router = Router::new()
        .route("/status", get(status).options(preflight))
        .route("/state", get(serve_state).options(preflight))
        .route("/state/stream", get(serve_event_stream).options(preflight))
        .route("/{*path}", options(preflight))
        .with_state(app_state);

    let listener = tokio::net::TcpListener::bind(bind_addr).await?;
    info!(addr = %bind_addr, "ott-collector (Axum) listening");
    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sigterm) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sigterm.recv().await;
        } else {
            std::future::pending::<()>().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
}
