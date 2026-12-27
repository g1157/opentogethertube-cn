//! Pinned-DNS HTTP client with explicit redirect validation and bounded streaming reads.

use std::error::Error as StdError;
use std::sync::Arc;
use std::time::{Duration, Instant};

use bytes::Bytes;
use futures_util::StreamExt;
use reqwest::header::{
    HeaderMap, HeaderName, HeaderValue, AUTHORIZATION, COOKIE, LOCATION, PROXY_AUTHORIZATION,
    USER_AGENT,
};
use reqwest::redirect::Policy;
use reqwest::{Client, Method, Response, StatusCode};
use url::Url;

use crate::resolver::{validate_url, NetGuardError, PinnedPublicResolver};

fn extract_net_guard_rejection(err: &reqwest::Error) -> Option<NetGuardError> {
    let mut source: Option<&(dyn StdError + 'static)> = err.source();
    while let Some(cur) = source {
        if let Some(guard_err) = cur.downcast_ref::<NetGuardError>() {
            return match guard_err {
                NetGuardError::PrivateIp => Some(NetGuardError::PrivateIp),
                NetGuardError::PrivateHostname => Some(NetGuardError::PrivateHostname),
                NetGuardError::UnsupportedProtocol => Some(NetGuardError::UnsupportedProtocol),
                NetGuardError::EmbeddedCredentials => Some(NetGuardError::EmbeddedCredentials),
                NetGuardError::InvalidUrl => Some(NetGuardError::InvalidUrl),
                NetGuardError::MalformedUrl => Some(NetGuardError::MalformedUrl),
                _ => None,
            };
        }
        source = cur.source();
    }
    None
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

pub const DEFAULT_BROWSER_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Debug, Clone)]
pub struct SafeHttpConfig {
    pub dns_timeout: Duration,
    pub connect_timeout: Duration,
    pub request_timeout: Duration,
    pub max_redirects: usize,
    pub allow_loopback: bool,
    pub user_agent: String,
}

impl Default for SafeHttpConfig {
    fn default() -> Self {
        Self {
            dns_timeout: Duration::from_secs(5),
            connect_timeout: Duration::from_secs(5),
            request_timeout: Duration::from_secs(10),
            max_redirects: 5,
            allow_loopback: false,
            user_agent: DEFAULT_BROWSER_UA.to_owned(),
        }
    }
}

#[derive(Debug)]
pub struct BoundedResponse {
    pub final_url: Url,
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Bytes,
}

#[derive(Clone)]
pub struct SafeHttpClient {
    client: Client,
    resolver: Arc<PinnedPublicResolver>,
    config: SafeHttpConfig,
}

impl SafeHttpClient {
    pub fn new(config: SafeHttpConfig) -> Result<Self, NetGuardError> {
        let resolver = Arc::new(PinnedPublicResolver::new(
            config.dns_timeout,
            config.allow_loopback,
        )?);
        let client = Client::builder()
            .dns_resolver(resolver.clone())
            .redirect(Policy::none())
            .connect_timeout(config.connect_timeout)
            .timeout(config.request_timeout)
            .pool_max_idle_per_host(4)
            .pool_idle_timeout(Duration::from_secs(30))
            .build()
            .map_err(|err| NetGuardError::Http(err.to_string()))?;

        Ok(Self {
            client,
            resolver,
            config,
        })
    }

    pub fn resolver(&self) -> Arc<PinnedPublicResolver> {
        self.resolver.clone()
    }

    pub fn raw_client(&self) -> &Client {
        &self.client
    }

    pub fn config(&self) -> &SafeHttpConfig {
        &self.config
    }

    /// Validates URL syntax and resolves DNS through the pinned guard.
    pub async fn assert_public_url(&self, raw: &str) -> Result<Url, NetGuardError> {
        let url = validate_url(raw, self.config.allow_loopback)?;
        let Some(host) = url.host_str() else {
            return Err(NetGuardError::MalformedUrl);
        };
        let _ = self.resolver.resolve_ips(host).await?;
        Ok(url)
    }

    /// Follows up to `max_redirects` redirects manually, validating every hop before connecting.
    /// Uses `GET Range: bytes=0-0` when `use_head == false` (handles hosts that reject `HEAD`).
    pub async fn resolve_redirect_chain(
        &self,
        raw: &str,
        max_redirects: Option<usize>,
        use_head: bool,
        fallback_on_network_error: bool,
    ) -> Result<Url, NetGuardError> {
        let limit = max_redirects.unwrap_or(self.config.max_redirects);
        let deadline = Instant::now() + self.config.request_timeout;
        let mut current = self.assert_public_url(raw).await?;

        for hop in 0..=limit {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(NetGuardError::Http("request timed out".to_owned()));
            }
            let mut req = if use_head {
                self.client.request(Method::HEAD, current.clone())
            } else {
                self.client
                    .request(Method::GET, current.clone())
                    .header("Range", "bytes=0-0")
            };
            req = req
                .header(USER_AGENT, &self.config.user_agent)
                .timeout(remaining);

            let resp = match req.send().await {
                Ok(resp) => resp,
                Err(err) => {
                    if let Some(guard_err) = extract_net_guard_rejection(&err) {
                        return Err(guard_err);
                    }
                    if fallback_on_network_error {
                        return Ok(current);
                    }
                    return Err(NetGuardError::Http(err.to_string()));
                }
            };

            let status = resp.status();
            if status.is_redirection() {
                let location = resp
                    .headers()
                    .get(LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let Some(loc) = location else {
                    return Err(NetGuardError::RedirectWithoutLocation(status.as_u16()));
                };
                if hop == limit {
                    return Err(NetGuardError::TooManyRedirects);
                }
                let next = current.join(loc).map_err(|_| NetGuardError::MalformedUrl)?;
                current = self.assert_public_url(next.as_str()).await?;
                continue;
            }
            return Ok(current);
        }

        Ok(current)
    }

    /// Sends a single pinned request (with optional manual redirect hops) and returns the raw `Response`.
    pub async fn send_checked(
        &self,
        method: Method,
        raw: &str,
        mut headers: HeaderMap,
        max_redirects: usize,
        timeout_override: Option<Duration>,
    ) -> Result<(Url, Response), NetGuardError> {
        let total_timeout = timeout_override.unwrap_or(self.config.request_timeout);
        let deadline = Instant::now() + total_timeout;
        let mut current = self.assert_public_url(raw).await?;

        for hop in 0..=max_redirects {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(NetGuardError::Http("request timed out".to_owned()));
            }
            let mut req = self.client.request(method.clone(), current.clone());
            if !headers.contains_key(USER_AGENT) {
                req = req.header(USER_AGENT, &self.config.user_agent);
            }
            for (k, v) in &headers {
                req = req.header(k, v);
            }
            req = req.timeout(remaining);

            let resp = req.send().await.map_err(|err| {
                extract_net_guard_rejection(&err)
                    .unwrap_or_else(|| NetGuardError::Http(err.to_string()))
            })?;

            if resp.status().is_redirection() && max_redirects > 0 {
                let location = resp
                    .headers()
                    .get(LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let Some(loc) = location else {
                    return Err(NetGuardError::RedirectWithoutLocation(
                        resp.status().as_u16(),
                    ));
                };
                if hop == max_redirects {
                    return Err(NetGuardError::TooManyRedirects);
                }
                let next = current.join(loc).map_err(|_| NetGuardError::MalformedUrl)?;
                let validated = self.assert_public_url(next.as_str()).await?;
                if !same_origin(&current, &validated) {
                    headers.remove(AUTHORIZATION);
                    headers.remove(COOKIE);
                    headers.remove(PROXY_AUTHORIZATION);
                }
                current = validated;
                continue;
            }

            return Ok((current, resp));
        }

        Err(NetGuardError::TooManyRedirects)
    }

    /// Reads an HTTP body up to `max_bytes`, failing immediately if the byte budget is exceeded.
    pub async fn fetch_bounded(
        &self,
        raw: &str,
        headers: HeaderMap,
        max_bytes: usize,
        max_redirects: usize,
        timeout_override: Option<Duration>,
    ) -> Result<BoundedResponse, NetGuardError> {
        let (final_url, resp) = self
            .send_checked(Method::GET, raw, headers, max_redirects, timeout_override)
            .await?;

        let status = resp.status();
        let resp_headers = resp.headers().clone();

        if let Some(len) = resp.content_length() {
            if len as usize > max_bytes {
                return Err(NetGuardError::ResponseTooLarge(max_bytes));
            }
        }

        let mut buf = Vec::with_capacity(
            resp.content_length()
                .map(|n| (n as usize).min(max_bytes).min(256 * 1024))
                .unwrap_or(8192),
        );
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|err| NetGuardError::Http(err.to_string()))?;
            if buf.len().saturating_add(chunk.len()) > max_bytes {
                return Err(NetGuardError::ResponseTooLarge(max_bytes));
            }
            buf.extend_from_slice(&chunk);
        }

        Ok(BoundedResponse {
            final_url,
            status,
            headers: resp_headers,
            body: Bytes::from(buf),
        })
    }

    /// Convenience helper to construct a `HeaderMap` from `(key, value)` string pairs.
    pub fn build_headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (k, v) in pairs {
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(v),
            ) {
                map.insert(name, val);
            }
        }
        map
    }
}
