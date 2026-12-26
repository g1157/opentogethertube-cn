//! Standalone high-performance VOD HLS remux/transcode gateway for OpenTogetherTube.

mod config;
mod http;
mod manager;

use std::net::SocketAddr;

use tracing::{error, info};
use tracing_subscriber::EnvFilter;

use crate::config::TranscoderConfig;
use crate::http::build_router;
use crate::manager::TranscoderState;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let cfg = TranscoderConfig::from_env();
    if cfg.token.is_empty() && !cfg.allow_unauthenticated {
        error!(
            "Refusing to start without TRANSCODER_TOKEN (set TRANSCODER_TOKEN, or set ALLOW_UNAUTHENTICATED=1 to opt in explicitly)"
        );
        std::process::exit(1);
    }

    let addr: SocketAddr = format!("{}:{}", cfg.host, cfg.port).parse()?;
    let state = TranscoderState::new(cfg.clone()).await?;
    let app = build_router(state.clone());

    let listener = tokio::net::TcpListener::bind(addr).await?;
    info!(
        host = %cfg.host,
        port = cfg.port,
        cache_dir = %cfg.cache_dir.display(),
        auth_required = !cfg.token.is_empty(),
        max_workers = cfg.max_workers,
        max_probes = cfg.max_probes,
        hwaccel = ?cfg.hwaccel,
        "ott-transcoder (Rust) listening"
    );

    let shutdown_state = state.clone();
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            info!("shutting down ott-transcoder");
            shutdown_state.shutdown().await;
        })
        .await?;

    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
}
