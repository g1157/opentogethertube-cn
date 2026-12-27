use std::{
    path::PathBuf,
    sync::{OnceLock, RwLock},
};

use clap::{Parser, ValueEnum};
use figment::providers::Format;
use ott_balancer_protocol::Region;
use serde::Deserialize;

use ott_common::discovery::DiscoveryConfig;

use crate::selection::MonolithSelectionConfig;

/// The config is written once during startup (or by a test before any reader exists) and read
/// concurrently afterwards. `OnceLock` is what makes the first write win without a data race:
/// tests run in parallel in one process and each calls `init_default`.
static CONFIG: OnceLock<BalancerConfig> = OnceLock::new();

/// The region is the one setting that is changed while readers exist (the benchmarks vary it),
/// so it lives behind its own lock instead of being mutated through a shared reference.
#[derive(Debug, Deserialize)]
#[serde(from = "Region")]
pub struct RegionSetting(RwLock<Region>);

impl Default for RegionSetting {
    fn default() -> Self {
        Self(RwLock::new(Region::default()))
    }
}

impl From<Region> for RegionSetting {
    fn from(region: Region) -> Self {
        Self(RwLock::new(region))
    }
}

impl RegionSetting {
    pub fn get(&self) -> Region {
        let region = self.0.read().unwrap_or_else(|err| err.into_inner());
        region.clone()
    }

    pub fn set(&self, region: Region) {
        let mut current = self.0.write().unwrap_or_else(|err| err.into_inner());
        *current = region;
    }
}

#[derive(Debug, Deserialize)]
#[serde(default)]
pub struct BalancerConfig {
    /// The port to listen on for HTTP requests.
    pub port: u16,
    pub discovery: DiscoveryConfig,
    pub region: RegionSetting,
    /// The API key that clients can use to access restricted endpoints.
    pub api_key: Option<String>,
    pub selection_strategy: Option<MonolithSelectionConfig>,
    /// Public hostname clients use to reach this balancer (used for WebSocket Origin validation).
    pub hostname: Option<String>,
    /// Optional directory of built client assets to serve directly (e.g. `client/dist`).
    pub static_dir: Option<PathBuf>,
}

impl Default for BalancerConfig {
    fn default() -> Self {
        Self {
            port: 8081,
            discovery: DiscoveryConfig::default(),
            region: RegionSetting::default(),
            api_key: None,
            selection_strategy: None,
            hostname: None,
            static_dir: None,
        }
    }
}

impl BalancerConfig {
    pub fn load(path: &PathBuf) -> Result<(), anyhow::Error> {
        let mut config: BalancerConfig = figment::Figment::new()
            .merge(figment::providers::Toml::file(path))
            .merge(figment::providers::Env::prefixed("BALANCER_"))
            .extract()?;

        config.api_key = config
            .api_key
            .map(|k| k.trim().to_owned())
            .filter(|k| !k.is_empty());
        config.hostname = config
            .hostname
            .map(|h| h.trim().to_owned())
            .filter(|h| !h.is_empty());

        if let Some(region) = figment::providers::Env::var("FLY_REGION") {
            config.region.set(region.into());
        }
        // A second load keeps the first winner, matching the previous Once semantics.
        let _ = CONFIG.set(config);
        Ok(())
    }

    /// Initialize the config with default values.
    pub fn init_default() {
        let _ = CONFIG.set(BalancerConfig::default());
    }

    pub fn get() -> &'static Self {
        debug_assert!(CONFIG.get().is_some(), "config not initialized");
        CONFIG.get().expect("config not initialized")
    }

    pub fn try_get() -> Option<&'static Self> {
        CONFIG.get()
    }
}

#[derive(Debug, Parser)]
pub struct Cli {
    #[clap(short, long, default_value = "balancer.toml")]
    pub config_path: PathBuf,

    #[clap(short, long, default_value_t = LogLevel::Info, value_enum)]
    pub log_level: LogLevel,

    /// Enable the console-subscriber for debugging via tokio-console.
    #[clap(long)]
    pub console: bool,

    /// Allow remote connections via tokio-console for debugging. By default, only local connections are allowed.
    ///
    /// The default port for tokio-console is 6669.
    #[clap(long, requires("console"))]
    pub remote_console: bool,

    /// Validate the configuration file.
    #[clap(long, short)]
    pub validate: bool,
}

impl Cli {
    pub fn build_tracing_filter(&self) -> String {
        self.log_level.into()
    }
}

#[derive(ValueEnum, Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[clap(rename_all = "lowercase")]
#[derive(Default)]
pub enum LogLevel {
    Trace,
    Debug,
    #[default]
    Info,
    Warn,
    Error,
}

impl From<LogLevel> for String {
    fn from(val: LogLevel) -> Self {
        match val {
            LogLevel::Trace => "trace",
            LogLevel::Debug => "debug",
            LogLevel::Info => "info",
            LogLevel::Warn => "warn",
            LogLevel::Error => "error",
        }
        .into()
    }
}

impl From<LogLevel> for tracing::Level {
    fn from(val: LogLevel) -> Self {
        match val {
            LogLevel::Trace => Self::TRACE,
            LogLevel::Debug => Self::DEBUG,
            LogLevel::Info => Self::INFO,
            LogLevel::Warn => Self::WARN,
            LogLevel::Error => Self::ERROR,
        }
    }
}
