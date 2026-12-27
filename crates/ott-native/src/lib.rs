//! Unified Node-API (`napi-rs`) native addon exposing OpenTogetherTube's high-performance Rust
//! subsystems (`ott-net-guard`, `ott-media-core`, `ott-share-card`) to the Node.js server.

use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use napi::bindgen_prelude::{Buffer, Uint32Array, Uint8Array};
use napi_derive::napi;
use ott_media_core::danmaku::{
    encode_danmaku_soa_binary, parse_danmaku_xml_soa, parse_danmaku_xml_str,
};
use ott_media_core::dash::parse_dash_metadata;
use ott_media_core::hls::parse_hls_manifest;
use ott_media_core::probe::{
    media_file_status, probe_cors, probe_direct_media, probe_media_access,
};
use ott_net_guard::{SafeHttpClient, SafeHttpConfig};
use rand::RngCore;

static PUBLIC_CLIENT: OnceLock<SafeHttpClient> = OnceLock::new();
static TEST_CLIENT: OnceLock<SafeHttpClient> = OnceLock::new();

fn get_http_client(allow_loopback: bool) -> napi::Result<&'static SafeHttpClient> {
    let slot = if allow_loopback {
        &TEST_CLIENT
    } else {
        &PUBLIC_CLIENT
    };
    if let Some(c) = slot.get() {
        return Ok(c);
    }
    let client = SafeHttpClient::new(SafeHttpConfig {
        dns_timeout: Duration::from_secs(5),
        connect_timeout: Duration::from_secs(5),
        request_timeout: Duration::from_secs(15),
        max_redirects: 5,
        allow_loopback,
        ..SafeHttpConfig::default()
    })
    .map_err(|e| napi::Error::from_reason(e.to_string()))?;
    let _ = slot.set(client);
    slot.get()
        .ok_or_else(|| napi::Error::from_reason("Failed to initialize HTTP client"))
}

/// Returns `true` if `address` is a private, loopback, link-local, or reserved IP (or invalid).
#[napi]
pub fn is_private_address(address: String) -> bool {
    ott_net_guard::is_private_address(&address)
}

/// Validates a URL and checks all DNS records against the public-IP guard.
#[napi]
pub async fn assert_public_media_url(
    uri: String,
    allow_loopback: Option<bool>,
) -> napi::Result<()> {
    let client = get_http_client(allow_loopback.unwrap_or(false))?;
    client
        .assert_public_url(&uri)
        .await
        .map(|_| ())
        .map_err(|e| napi::Error::from_reason(e.to_string()))
}

/// Resolves a media URL's redirect chain (up to 5 hops) validating every hop via pinned DNS.
#[napi]
pub async fn resolve_public_media_url(
    uri: String,
    allow_loopback: Option<bool>,
) -> napi::Result<String> {
    let client = get_http_client(allow_loopback.unwrap_or(false))?;
    client
        .resolve_redirect_chain(&uri, Some(5), false, false)
        .await
        .map(|u| u.to_string())
        .map_err(|e| napi::Error::from_reason(e.to_string()))
}

#[napi(object)]
pub struct NativeFetchResponse {
    pub final_url: String,
    pub status: u32,
    pub headers: HashMap<String, String>,
    pub body: Buffer,
}

/// Fetches a public URL with pinned DNS, strict byte budget, and optional redirect limit.
#[napi]
pub async fn fetch_public_bounded(
    uri: String,
    max_bytes: u32,
    timeout_ms: u32,
    max_redirects: u32,
    headers: Option<HashMap<String, String>>,
    allow_loopback: Option<bool>,
) -> napi::Result<NativeFetchResponse> {
    let client = get_http_client(allow_loopback.unwrap_or(false))?;
    let mut header_map = reqwest::header::HeaderMap::new();
    if let Some(map) = headers {
        for (k, v) in map {
            if let (Ok(name), Ok(val)) = (
                reqwest::header::HeaderName::from_bytes(k.as_bytes()),
                reqwest::header::HeaderValue::from_str(&v),
            ) {
                header_map.insert(name, val);
            }
        }
    }
    let resp = client
        .fetch_bounded(
            &uri,
            header_map,
            max_bytes as usize,
            max_redirects as usize,
            Some(Duration::from_millis(u64::from(timeout_ms))),
        )
        .await
        .map_err(|e| napi::Error::from_reason(e.to_string()))?;

    let mut out_headers: HashMap<String, String> = HashMap::new();
    for (k, v) in &resp.headers {
        if let Ok(s) = v.to_str() {
            let key = k.as_str().to_ascii_lowercase();
            out_headers
                .entry(key)
                .and_modify(|existing| {
                    existing.push_str(", ");
                    existing.push_str(s);
                })
                .or_insert_with(|| s.to_owned());
        }
    }

    Ok(NativeFetchResponse {
        final_url: resp.final_url.to_string(),
        status: u32::from(resp.status.as_u16()),
        headers: out_headers,
        body: Buffer::from(resp.body.to_vec()),
    })
}

/// Probes a direct media URL over a single pinned connection (CORS/Referer + pure-Rust container
/// header parsing) and returns JSON-serialized `DirectProbeOutcome`.
#[napi]
pub async fn probe_direct_media_json(
    uri: String,
    app_origin: Option<String>,
    timeout_ms: Option<u32>,
    allow_loopback: Option<bool>,
) -> napi::Result<String> {
    let client = get_http_client(allow_loopback.unwrap_or(false))?;
    let timeout = Duration::from_millis(u64::from(timeout_ms.unwrap_or(10_000)));
    let outcome = probe_direct_media(client, &uri, app_origin.as_deref(), timeout)
        .await
        .map_err(|e| napi::Error::from_reason(e.to_string()))?;
    serde_json::to_string(&outcome).map_err(|e| napi::Error::from_reason(e.to_string()))
}

/// Probes CORS and Referer access policy using pinned DNS and zero redirects.
#[napi]
pub async fn probe_media_access_json(
    uri: String,
    app_origin: String,
    timeout_ms: Option<u32>,
    allow_loopback: Option<bool>,
) -> napi::Result<String> {
    let client = get_http_client(allow_loopback.unwrap_or(false))?;
    let timeout = Duration::from_millis(u64::from(timeout_ms.unwrap_or(5_000)));
    let outcome = probe_media_access(client, &uri, &app_origin, timeout).await;
    serde_json::to_string(&outcome).map_err(|e| napi::Error::from_reason(e.to_string()))
}

/// Checks media HTTP status via `HEAD` (falling back to ranged `GET` on 405/501) with pinned DNS.
#[napi]
pub async fn media_file_status_native(
    uri: String,
    timeout_ms: Option<u32>,
    allow_loopback: Option<bool>,
) -> napi::Result<Option<u32>> {
    let client = get_http_client(allow_loopback.unwrap_or(false))?;
    let timeout = Duration::from_millis(u64::from(timeout_ms.unwrap_or(5_000)));
    Ok(media_file_status(client, &uri, timeout)
        .await
        .map(u32::from))
}

/// Probes cross-origin media readability via ranged `GET` with pinned DNS and zero redirects.
#[napi]
pub async fn probe_cors_native(
    uri: String,
    request_origin: Option<String>,
    timeout_ms: Option<u32>,
    allow_loopback: Option<bool>,
) -> napi::Result<Option<bool>> {
    let client = get_http_client(allow_loopback.unwrap_or(false))?;
    let timeout = Duration::from_millis(u64::from(timeout_ms.unwrap_or(5_000)));
    Ok(probe_cors(client, &uri, request_origin.as_deref(), timeout).await)
}

/// Returns `true` if a CJK-capable font is present in the cached in-memory font database.
#[napi]
pub fn has_cjk_font() -> bool {
    ott_share_card::has_cjk_font()
}

/// Renders a 1200x630 share card SVG to PNG on a blocking worker thread (never stalls JS event loop).
#[napi]
pub async fn render_share_card_png(svg: String) -> napi::Result<Buffer> {
    let bytes = tokio::task::spawn_blocking(move || ott_share_card::render_svg_to_png(&svg))
        .await
        .map_err(|e| napi::Error::from_reason(format!("render task panicked: {e}")))?
        .map_err(|e| napi::Error::from_reason(e.to_string()))?;
    Ok(Buffer::from(bytes))
}

#[napi(object)]
pub struct NativeDanmakuPayload {
    pub count: u32,
    pub buffer: Buffer,
}

/// Parses Bilibili danmaku XML on a blocking worker thread and emits a pre-wrapped
/// `{"items":[...]}` UTF-8 Buffer directly (eliminating Node JSON parse/stringify passes).
#[napi]
pub async fn parse_danmaku_xml_json_buffer(xml: String) -> napi::Result<NativeDanmakuPayload> {
    tokio::task::spawn_blocking(move || {
        let comments =
            parse_danmaku_xml_str(&xml).map_err(|e| napi::Error::from_reason(e.to_string()))?;
        let count = comments.len() as u32;
        #[derive(serde::Serialize)]
        struct Envelope {
            items: Vec<ott_media_core::danmaku::DanmakuComment>,
        }
        let bytes = serde_json::to_vec(&Envelope { items: comments })
            .map_err(|e| napi::Error::from_reason(e.to_string()))?;
        Ok(NativeDanmakuPayload {
            count,
            buffer: Buffer::from(bytes),
        })
    })
    .await
    .map_err(|e| napi::Error::from_reason(format!("danmaku json task panicked: {e}")))?
}

/// Parses Bilibili danmaku XML on a blocking worker thread into a compact little-endian
/// Structure-of-Arrays binary Buffer (`application/x-ott-danmaku-soa`).
#[napi]
pub async fn parse_danmaku_xml_soa_binary(xml: String) -> napi::Result<NativeDanmakuPayload> {
    tokio::task::spawn_blocking(move || {
        let (count, bytes) =
            encode_danmaku_soa_binary(&xml).map_err(|e| napi::Error::from_reason(e.to_string()))?;
        Ok(NativeDanmakuPayload {
            count,
            buffer: Buffer::from(bytes),
        })
    })
    .await
    .map_err(|e| napi::Error::from_reason(format!("danmaku soa task panicked: {e}")))?
}

/// Parses Bilibili danmaku XML using streaming `quick-xml` and returns JSON array of comments.
#[napi]
pub fn parse_danmaku_xml_json(xml: String) -> napi::Result<String> {
    let comments =
        parse_danmaku_xml_str(&xml).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    serde_json::to_string(&comments).map_err(|e| napi::Error::from_reason(e.to_string()))
}

#[napi(object)]
pub struct NativeDanmakuSoa {
    pub count: u32,
    pub accounted_bytes: u32,
    pub times: napi::bindgen_prelude::Float32Array,
    pub modes: Uint8Array,
    pub colors: Uint32Array,
    pub text_offsets: Uint32Array,
    pub text_blob: Uint8Array,
}

/// Parses Bilibili danmaku XML into a compact Structure-of-Arrays payload with exact byte accounting.
#[napi]
pub fn parse_danmaku_xml_soa_native(xml: String) -> napi::Result<NativeDanmakuSoa> {
    let soa = parse_danmaku_xml_soa(&xml).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    Ok(NativeDanmakuSoa {
        count: soa.len() as u32,
        accounted_bytes: soa.accounted_bytes() as u32,
        times: napi::bindgen_prelude::Float32Array::new(soa.times),
        modes: Uint8Array::new(soa.modes),
        colors: Uint32Array::new(soa.colors),
        text_offsets: Uint32Array::new(soa.text_offsets),
        text_blob: Uint8Array::new(soa.text_blob),
    })
}

/// Parses an HLS `.m3u8` master or media playlist and returns JSON-serialized `HlsManifestSummary`.
#[napi]
pub fn parse_hls_manifest_json(text: String) -> napi::Result<String> {
    let summary = parse_hls_manifest(&text);
    serde_json::to_string(&summary).map_err(|e| napi::Error::from_reason(e.to_string()))
}

/// Parses a DASH `.mpd` manifest on a blocking worker thread (never stalls JS event loop).
#[napi]
pub async fn parse_dash_metadata_json(xml: String) -> napi::Result<String> {
    tokio::task::spawn_blocking(move || {
        let meta =
            parse_dash_metadata(&xml).map_err(|e| napi::Error::from_reason(e.to_string()))?;
        serde_json::to_string(&meta).map_err(|e| napi::Error::from_reason(e.to_string()))
    })
    .await
    .map_err(|e| napi::Error::from_reason(format!("dash parse task panicked: {e}")))?
}

// Defaults match node-argon2's secure Argon2id v19 parameters (64 MiB, 3 iterations, 4 lanes).
const DEFAULT_ARGON2_MEMORY_KIB: u32 = 65_536;
const DEFAULT_ARGON2_TIME_COST: u32 = 3;
const DEFAULT_ARGON2_PARALLELISM: u32 = 4;

fn build_argon2(
    memory_cost: Option<u32>,
    time_cost: Option<u32>,
    parallelism: Option<u32>,
) -> napi::Result<Argon2<'static>> {
    let m = memory_cost.unwrap_or(DEFAULT_ARGON2_MEMORY_KIB);
    let t = time_cost.unwrap_or(DEFAULT_ARGON2_TIME_COST);
    let p = parallelism.unwrap_or(DEFAULT_ARGON2_PARALLELISM);
    let params = Params::new(m, t, p, None).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

/// Computes an Argon2id PHC password hash on a blocking worker thread (compatible with node-argon2).
#[napi]
pub async fn argon2_hash(
    input: Buffer,
    memory_cost: Option<u32>,
    time_cost: Option<u32>,
    parallelism: Option<u32>,
) -> napi::Result<String> {
    let mut bytes = input.to_vec();
    tokio::task::spawn_blocking(move || {
        let argon = build_argon2(memory_cost, time_cost, parallelism)?;
        let mut salt_bytes = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut salt_bytes);
        let salt = SaltString::encode_b64(&salt_bytes)
            .map_err(|e| napi::Error::from_reason(e.to_string()))?;
        let res = argon
            .hash_password(&bytes, &salt)
            .map(|h| h.to_string())
            .map_err(|e| napi::Error::from_reason(e.to_string()));
        bytes.fill(0);
        std::hint::black_box(&bytes);
        res
    })
    .await
    .map_err(|e| napi::Error::from_reason(format!("argon2 hash task panicked: {e}")))?
}

/// Verifies an Argon2 PHC hash (supports Argon2id, Argon2i, and Argon2d legacy hashes) off-thread.
#[napi]
pub async fn argon2_verify(hash: String, input: Buffer) -> napi::Result<bool> {
    let mut bytes = input.to_vec();
    tokio::task::spawn_blocking(move || {
        let ok = match PasswordHash::new(&hash) {
            Ok(parsed) => Argon2::default().verify_password(&bytes, &parsed).is_ok(),
            Err(_) => false,
        };
        bytes.fill(0);
        std::hint::black_box(&bytes);
        Ok(ok)
    })
    .await
    .map_err(|e| napi::Error::from_reason(format!("argon2 verify task panicked: {e}")))?
}

/// Returns `true` if a stored PHC hash uses weaker/older parameters than the target configuration.
#[napi]
pub fn argon2_needs_rehash(
    hash: String,
    memory_cost: Option<u32>,
    time_cost: Option<u32>,
    parallelism: Option<u32>,
) -> bool {
    let Ok(parsed) = PasswordHash::new(&hash) else {
        return true;
    };
    let target_m = memory_cost.unwrap_or(DEFAULT_ARGON2_MEMORY_KIB);
    let target_t = time_cost.unwrap_or(DEFAULT_ARGON2_TIME_COST);
    let target_p = parallelism.unwrap_or(DEFAULT_ARGON2_PARALLELISM);

    let alg_ok = parsed.algorithm.as_str() == "argon2id";
    let ver_ok = parsed.version == Some(0x13);
    let m_ok = parsed
        .params
        .get_decimal("m")
        .is_some_and(|v| v >= target_m);
    let t_ok = parsed
        .params
        .get_decimal("t")
        .is_some_and(|v| v >= target_t);
    let p_ok = parsed
        .params
        .get_decimal("p")
        .is_some_and(|v| v >= target_p);
    !(alg_ok && ver_ok && m_ok && t_ok && p_ok)
}
