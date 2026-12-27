use async_trait::async_trait;
use hickory_resolver::TokioAsyncResolver;
use serde::Deserialize;
use tracing::info;

use super::*;

#[derive(Debug, Clone, Deserialize)]
pub struct FlyDiscoveryConfig {
    /// The port that monoliths should be listening on for load balancer connections.
    pub service_port: u16,
    pub fly_app: String,
    /// The polling mode discovery interval.
    ///
    #[serde(default = "default_polling_interval")]
    #[serde(with = "humantime_serde")]
    pub polling_interval: Duration,
}

fn default_polling_interval() -> Duration {
    Duration::from_secs(5)
}

pub struct FlyServiceDiscoverer {
    config: FlyDiscoveryConfig,
    query: String,
    resolver: Option<TokioAsyncResolver>,
}

impl FlyServiceDiscoverer {
    pub fn new(config: FlyDiscoveryConfig) -> Self {
        info!(
            "Creating FlyServiceDiscoverer, fly app: {}",
            &config.fly_app
        );
        let query = format!("global.{}.internal", config.fly_app);
        let resolver = TokioAsyncResolver::tokio_from_system_conf().ok();
        Self {
            config,
            query,
            resolver,
        }
    }
}

#[async_trait]
impl ServiceDiscoverer for FlyServiceDiscoverer {
    async fn discover(&mut self) -> anyhow::Result<Vec<ConnectionConfig>> {
        if self.resolver.is_none() {
            self.resolver = TokioAsyncResolver::tokio_from_system_conf().ok();
        }
        let resolver = self
            .resolver
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("failed to initialize system DNS resolver"))?;

        let lookup = resolver.ipv6_lookup(&self.query).await?;
        let instances = lookup
            .iter()
            .map(|ip| ConnectionConfig {
                host: HostOrIp::Ip(ip.0.into()),
                port: self.config.service_port,
            })
            .collect::<Vec<_>>();

        Ok(instances)
    }

    fn mode(&self) -> DiscoveryMode {
        DiscoveryMode::Polling(self.config.polling_interval)
    }
}
