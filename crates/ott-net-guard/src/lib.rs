//! SSRF-safe outbound networking, pinned DNS resolution, and a loopback proxy tunnel for FFmpeg.

pub mod client;
pub mod ip;
pub mod proxy;
pub mod resolver;

pub use client::{BoundedResponse, SafeHttpClient, SafeHttpConfig};
pub use ip::{is_private_address, is_private_ip, is_private_ipv4, is_private_ipv6};
pub use proxy::PinnedLoopbackProxy;
pub use resolver::{validate_url, NetGuardError, PinnedPublicResolver};
