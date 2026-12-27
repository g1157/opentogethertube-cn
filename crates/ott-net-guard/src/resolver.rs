//! URL validation and pinned asynchronous DNS resolution that cancels cleanly on timeout.

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use hickory_resolver::TokioAsyncResolver;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use thiserror::Error;
use url::Url;

use crate::ip::is_private_ip;

const MAX_URL_LENGTH: usize = 4096;

#[derive(Debug, Error)]
pub enum NetGuardError {
    #[error("Invalid media URL")]
    InvalidUrl,
    #[error("Malformed media URL")]
    MalformedUrl,
    #[error("Only http and https URLs are allowed")]
    UnsupportedProtocol,
    #[error("URLs with embedded credentials are not allowed")]
    EmbeddedCredentials,
    #[error("Local or private hostnames are not allowed")]
    PrivateHostname,
    #[error("Private IP addresses are not allowed")]
    PrivateIp,
    #[error("Media DNS lookup timed out")]
    DnsTimeout,
    #[error("Could not resolve media hostname")]
    DnsResolutionFailed,
    #[error("Too many media URL redirects")]
    TooManyRedirects,
    #[error("Media URL redirected without a location (HTTP {0})")]
    RedirectWithoutLocation(u16),
    #[error("Response exceeded byte limit ({0} bytes)")]
    ResponseTooLarge(usize),
    #[error("HTTP request failed: {0}")]
    Http(String),
    #[error("HTTP status error: {0}")]
    HttpStatus(u16),
}

fn is_allowed_ip(ip: IpAddr, allow_loopback: bool) -> bool {
    if !is_private_ip(ip) {
        return true;
    }
    if allow_loopback {
        return match ip {
            IpAddr::V4(v4) => v4.is_loopback(),
            IpAddr::V6(v6) => {
                v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback())
            }
        };
    }
    false
}

fn is_disallowed_hostname(bare: &str, allow_loopback: bool) -> bool {
    let normalized = bare.trim_end_matches('.');
    if normalized.is_empty() {
        return true;
    }
    if normalized.ends_with(".local") || normalized.ends_with(".internal") {
        return true;
    }
    if !allow_loopback && (normalized == "localhost" || normalized.ends_with(".localhost")) {
        return true;
    }
    false
}

/// Validates syntax, scheme, credentials, hostname suffixes, and literal IP addresses.
pub fn validate_url(raw: &str, allow_loopback: bool) -> Result<Url, NetGuardError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LENGTH {
        return Err(NetGuardError::InvalidUrl);
    }
    let parsed = Url::parse(trimmed).map_err(|_| NetGuardError::MalformedUrl)?;
    match parsed.scheme() {
        "http" | "https" => {}
        _ => return Err(NetGuardError::UnsupportedProtocol),
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(NetGuardError::EmbeddedCredentials);
    }
    let Some(host) = parsed.host_str() else {
        return Err(NetGuardError::MalformedUrl);
    };
    let bare = host
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(host)
        .to_ascii_lowercase();

    if let Ok(ip) = bare.parse::<IpAddr>() {
        if !is_allowed_ip(ip, allow_loopback) {
            return Err(NetGuardError::PrivateIp);
        }
        return Ok(parsed);
    }

    if is_disallowed_hostname(&bare, allow_loopback) {
        return Err(NetGuardError::PrivateHostname);
    }

    Ok(parsed)
}

/// Async DNS resolver that rejects any host resolving to a private/special IP and feeds
/// the validated `SocketAddr` directly into `reqwest` / TCP sockets to close DNS rebinding.
#[derive(Clone)]
pub struct PinnedPublicResolver {
    inner: Arc<TokioAsyncResolver>,
    timeout: Duration,
    allow_loopback: bool,
}

impl PinnedPublicResolver {
    pub fn new(timeout: Duration, allow_loopback: bool) -> Result<Self, NetGuardError> {
        let resolver = TokioAsyncResolver::tokio_from_system_conf()
            .unwrap_or_else(|_| TokioAsyncResolver::tokio(Default::default(), Default::default()));
        Ok(Self {
            inner: Arc::new(resolver),
            timeout,
            allow_loopback,
        })
    }

    pub fn allow_loopback(&self) -> bool {
        self.allow_loopback
    }

    /// Resolves a host (or validates a literal IP) and returns only verified addresses.
    /// If *any* record returned by DNS is private (when `allow_loopback == false`), the
    /// entire resolution fails closed.
    pub async fn resolve_ips(&self, host: &str) -> Result<Vec<IpAddr>, NetGuardError> {
        let bare = host
            .trim()
            .strip_prefix('[')
            .and_then(|s| s.strip_suffix(']'))
            .unwrap_or(host.trim())
            .to_ascii_lowercase();

        if let Ok(ip) = bare.parse::<IpAddr>() {
            if !is_allowed_ip(ip, self.allow_loopback) {
                return Err(NetGuardError::PrivateIp);
            }
            return Ok(vec![ip]);
        }

        if is_disallowed_hostname(&bare, self.allow_loopback) {
            return Err(NetGuardError::PrivateHostname);
        }

        let lookup = tokio::time::timeout(self.timeout, self.inner.lookup_ip(bare.as_str()))
            .await
            .map_err(|_| NetGuardError::DnsTimeout)?
            .map_err(|_| NetGuardError::DnsResolutionFailed)?;

        let ips: Vec<IpAddr> = lookup.iter().collect();
        if ips.is_empty() {
            return Err(NetGuardError::DnsResolutionFailed);
        }
        if ips
            .iter()
            .any(|ip| !is_allowed_ip(*ip, self.allow_loopback))
        {
            return Err(NetGuardError::PrivateIp);
        }
        Ok(ips)
    }

    pub async fn resolve_socket_addrs(
        &self,
        host: &str,
        port: u16,
    ) -> Result<Vec<SocketAddr>, NetGuardError> {
        let ips = self.resolve_ips(host).await?;
        Ok(ips
            .into_iter()
            .map(|ip| SocketAddr::new(ip, port))
            .collect())
    }
}

impl Resolve for PinnedPublicResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let resolver = self.clone();
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let ips = resolver
                .resolve_ips(&host)
                .await
                .map_err(|err| Box::new(err) as Box<dyn std::error::Error + Send + Sync>)?;
            let addrs: Addrs = Box::new(ips.into_iter().map(|ip| SocketAddr::new(ip, 0)));
            Ok(addrs)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_urls_strictly() {
        assert!(validate_url("http://[::1]/a.mp4", false).is_err());
        assert!(validate_url("http://[::ffff:127.0.0.1]/a.mp4", false).is_err());
        assert!(validate_url("http://user:pass@example.com/a.mp4", false).is_err());
        assert!(validate_url("file:///etc/passwd", false).is_err());
        assert!(validate_url("http://service.internal/a.mp4", false).is_err());
        assert!(validate_url("http://service.internal./a.mp4", false).is_err());
        assert!(validate_url("http://localhost:8080/a.mp4", false).is_err());
        assert!(validate_url("http://localhost.:8080/a.mp4", false).is_err());
        assert!(validate_url("http://127.0.0.1:8080/a.mp4", true).is_ok());
        assert!(validate_url("http://169.254.169.254/latest/meta-data", true).is_err());
        assert!(validate_url("http://10.0.0.1/a.mp4", true).is_err());
        assert!(validate_url("http://metadata.google.internal./a", true).is_err());

        let v6 = validate_url("http://[2001:4860:4860::8888]/a.mp4", false).unwrap();
        assert_eq!(v6.host_str(), Some("[2001:4860:4860::8888]"));
    }
}
