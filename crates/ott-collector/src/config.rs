use std::{path::PathBuf, time::Duration};

use clap::Parser;
use figment::providers::Format;
use ott_common::discovery::DiscoveryConfig;
use serde::Deserialize;

fn default_collect_interval() -> Duration {
    Duration::from_secs(5)
}

fn default_bind_addr() -> String {
    "127.0.0.1:8000".to_owned()
}

#[derive(Debug, Deserialize)]
pub struct CollectorConfig {
    #[serde(default)]
    pub discovery: DiscoveryConfig,
    #[serde(default = "default_collect_interval")]
    #[serde(with = "humantime_serde")]
    pub collect_interval: Duration,
    pub balancer_api_key: String,
    /// Optional dedicated inbound API key for `/state` and `/state/stream`.
    /// Falls back to `balancer_api_key` when omitted so endpoints are never exposed anonymously.
    #[serde(default)]
    pub collector_api_key: Option<String>,
    /// Explicit CORS origin allowlist. Empty by default (cross-origin browser requests denied).
    #[serde(default)]
    pub allowed_origins: Vec<String>,
    /// Bind address for the Axum HTTP/WS server.
    #[serde(default = "default_bind_addr")]
    pub bind_addr: String,
}

impl Default for CollectorConfig {
    fn default() -> Self {
        CollectorConfig {
            discovery: Default::default(),
            collect_interval: default_collect_interval(),
            balancer_api_key: "".to_owned(),
            collector_api_key: None,
            allowed_origins: Vec::new(),
            bind_addr: default_bind_addr(),
        }
    }
}

impl CollectorConfig {
    pub fn load(path: &PathBuf) -> Result<Self, anyhow::Error> {
        let config: CollectorConfig = figment::Figment::new()
            .merge(figment::providers::Toml::file(path))
            .extract()?;
        anyhow::ensure!(
            !config.collect_interval.is_zero(),
            "collect_interval must be greater than zero"
        );
        Ok(config)
    }

    pub fn effective_inbound_api_key(&self) -> Option<&str> {
        self.collector_api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                let b = self.balancer_api_key.trim();
                (!b.is_empty()).then_some(b)
            })
    }
}

#[derive(Debug, Parser)]
pub struct Cli {
    #[clap(short, long, default_value = "collector.toml")]
    pub config_path: PathBuf,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_config_collect_interval_1() {
        let json = serde_json::json!({
            "collect_interval": "10s",
            "balancer_api_key": "test"
        });
        let conf = serde_json::from_value::<CollectorConfig>(json).expect("failed to parse json");
        assert_eq!(conf.collect_interval, Duration::from_secs(10));
        assert_eq!(conf.effective_inbound_api_key(), Some("test"));
    }

    #[test]
    fn test_config_collect_interval_default() {
        let json = serde_json::json!({
            "balancer_api_key": "test"
        });
        let conf = serde_json::from_value::<CollectorConfig>(json).expect("failed to parse json");
        assert_eq!(conf.collect_interval, Duration::from_secs(5));
        assert!(conf.allowed_origins.is_empty());
    }
}
