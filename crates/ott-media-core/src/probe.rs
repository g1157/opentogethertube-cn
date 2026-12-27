//! Single-connection direct media probing: pinned SSRF validation, CORS/Referer access probe,
//! and pure-Rust Range-based container header extraction without spawning `ffprobe`.

use std::time::Duration;

use futures_util::StreamExt;
use ott_net_guard::{NetGuardError, SafeHttpClient};
use reqwest::header::{HeaderMap, HeaderValue, ORIGIN, RANGE, REFERER};
use reqwest::{Method, StatusCode};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use url::Url;

use crate::audio_flv::parse_audio_or_flv_prefix;
use crate::mkv::{parse_mkv_extra_chunk, parse_mkv_prefix};
use crate::mp4::{parse_mp4_moov_chunk, parse_mp4_prefix};
use crate::mpegts::parse_mpegts_prefix;
use crate::{ContainerMetadata, ParseStep};

const INITIAL_RANGE_BYTES: usize = 64 * 1024;
const MAX_TOTAL_PROBE_BYTES: usize = 2 * 1024 * 1024;
const MAX_PROBE_RANGE_HOPS: usize = 4;

#[derive(Debug, Error)]
pub enum MediaProbeError {
    #[error(transparent)]
    Net(#[from] NetGuardError),
    #[error("Upstream responded with HTTP {0}")]
    UpstreamStatus(u16),
    #[error("Media container could not be identified by fast header probe")]
    UnrecognizedContainer,
    #[error("Media probe exceeded byte budget ({0} bytes)")]
    ByteBudgetExceeded(usize),
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MediaAccessDiagnosis {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub referrer_policy: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires_origin_referer: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container_mismatch: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DirectProbeOutcome {
    pub final_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metadata: Option<ContainerMetadata>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cors: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_access: Option<MediaAccessDiagnosis>,
    pub bytes_downloaded: u64,
}

fn normalize_origin(raw: &str) -> Option<String> {
    let url = Url::parse(raw.trim()).ok()?;
    let origin = url.origin().ascii_serialization();
    if origin == "null" {
        None
    } else {
        Some(origin)
    }
}

fn cors_from_headers(headers: &HeaderMap, app_origin: Option<&str>) -> Option<bool> {
    let raw = match headers.get("access-control-allow-origin") {
        Some(v) => v.to_str().ok().map(str::trim).unwrap_or(""),
        None => return Some(false),
    };
    if raw.is_empty() {
        return Some(false);
    }
    if raw == "*" {
        return Some(true);
    }
    match app_origin {
        Some(origin) => {
            let allowed = normalize_origin(raw);
            let expected = normalize_origin(origin);
            Some(allowed.is_some() && allowed == expected)
        }
        None => Some(true),
    }
}

fn has_container_mismatch(headers: &HeaderMap) -> bool {
    let Some(ct) = headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_ascii_lowercase())
    else {
        return false;
    };
    ct.starts_with("image/")
        || ct.starts_with("text/")
        || ct.starts_with("application/json")
        || ct.starts_with("application/xml")
        || ct.starts_with("application/javascript")
        || ct.starts_with("application/pdf")
}

fn parse_total_size(headers: &HeaderMap, status: StatusCode) -> Option<u64> {
    if let Some(cr) = headers.get("content-range").and_then(|v| v.to_str().ok()) {
        // Format: `bytes 0-65535/12345678`
        if let Some(total_part) = cr.rsplit('/').next() {
            if let Ok(total) = total_part.trim().parse::<u64>() {
                return Some(total);
            }
        }
    }
    if status == StatusCode::OK {
        if let Some(cl) = headers.get("content-length").and_then(|v| v.to_str().ok()) {
            if let Ok(total) = cl.trim().parse::<u64>() {
                return Some(total);
            }
        }
    }
    None
}

fn is_access_denied(status: StatusCode) -> bool {
    matches!(status.as_u16(), 401 | 403 | 410 | 451)
}

async fn read_prefix_bytes(
    resp: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, MediaProbeError> {
    let mut out = Vec::with_capacity(max_bytes.min(INITIAL_RANGE_BYTES));
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| NetGuardError::Http(e.to_string()))?;
        let remaining = max_bytes.saturating_sub(out.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        out.extend_from_slice(&chunk[..take]);
        if out.len() >= max_bytes {
            break;
        }
    }
    Ok(out)
}

struct RangeFetchCtx<'a> {
    client: &'a SafeHttpClient,
    url: &'a Url,
    app_origin: Option<&'a str>,
    referer: Option<&'a str>,
    timeout: Duration,
}

async fn fetch_range_slice(
    ctx: &RangeFetchCtx<'_>,
    offset: u64,
    length: u64,
    max_budget: usize,
) -> Result<Vec<u8>, MediaProbeError> {
    let clamped_len = usize::try_from(length)
        .unwrap_or(max_budget)
        .min(max_budget);
    if clamped_len == 0 {
        return Err(MediaProbeError::ByteBudgetExceeded(MAX_TOTAL_PROBE_BYTES));
    }
    let end = offset.saturating_add(clamped_len as u64).saturating_sub(1);
    let mut headers = HeaderMap::new();
    headers.insert(
        RANGE,
        HeaderValue::from_str(&format!("bytes={offset}-{end}")).unwrap(),
    );
    if let Some(origin) = ctx.app_origin {
        if let Ok(v) = HeaderValue::from_str(origin) {
            headers.insert(ORIGIN, v);
        }
    }
    if let Some(r) = ctx.referer {
        if let Ok(v) = HeaderValue::from_str(r) {
            headers.insert(REFERER, v);
        }
    }
    let (_final, resp) = ctx
        .client
        .send_checked(Method::GET, ctx.url.as_str(), headers, 0, Some(ctx.timeout))
        .await?;
    if resp.status() != StatusCode::PARTIAL_CONTENT {
        return Err(MediaProbeError::UpstreamStatus(resp.status().as_u16()));
    }
    let expected_prefix = format!("bytes {offset}-");
    let content_range_ok = resp
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|cr| cr.trim().starts_with(&expected_prefix));
    if !content_range_ok {
        return Err(MediaProbeError::UnrecognizedContainer);
    }
    read_prefix_bytes(resp, clamped_len).await
}

/// Probes a direct media URL over a single pinned-DNS connection pool:
/// 1. Resolves redirects securely (validating every hop).
/// 2. Reads the initial 64 KiB with browser-like `Origin`/`Referer`, simultaneously capturing
///    CORS & hotlink diagnostics (retrying once without `Referer` if denied).
/// 3. Parses MP4/MOV, MKV/WebM, MPEG-TS, FLV, WAV, FLAC, OGG, or MP3 headers, jumping over
///    large `mdat` or `SeekHead` sections with targeted HTTP Range reads under a 2 MiB cap.
pub async fn probe_direct_media(
    client: &SafeHttpClient,
    raw_url: &str,
    app_origin: Option<&str>,
    timeout: Duration,
) -> Result<DirectProbeOutcome, MediaProbeError> {
    let mut headers = HeaderMap::new();
    headers.insert(
        RANGE,
        HeaderValue::from_str(&format!("bytes=0-{}", INITIAL_RANGE_BYTES - 1)).unwrap(),
    );
    if let Some(origin) = app_origin {
        if let Ok(v) = HeaderValue::from_str(origin) {
            headers.insert(ORIGIN, v);
        }
        if let Ok(v) = HeaderValue::from_str(&format!("{origin}/")) {
            headers.insert(REFERER, v);
        }
    }

    let browser_referer = app_origin.map(|o| format!("{o}/"));
    let (mut final_url, first_resp) = client
        .send_checked(
            Method::GET,
            raw_url,
            headers,
            client.config().max_redirects,
            Some(timeout),
        )
        .await?;

    let first_status = first_resp.status();
    let mut active_referer = browser_referer.as_deref();
    let cors: Option<bool>;
    let mut media_access: Option<MediaAccessDiagnosis> = None;

    let active_resp = if first_status.is_success() {
        cors = cors_from_headers(first_resp.headers(), app_origin);
        if has_container_mismatch(first_resp.headers()) {
            media_access = Some(MediaAccessDiagnosis {
                container_mismatch: Some(true),
                ..Default::default()
            });
        }
        first_resp
    } else if app_origin.is_some() {
        // Retry without Referer on the same connection pool (hotlink probe).
        drop(first_resp);
        let mut retry_headers = HeaderMap::new();
        retry_headers.insert(
            RANGE,
            HeaderValue::from_str(&format!("bytes=0-{}", INITIAL_RANGE_BYTES - 1)).unwrap(),
        );
        if let Some(origin) = app_origin {
            if let Ok(v) = HeaderValue::from_str(origin) {
                retry_headers.insert(ORIGIN, v);
            }
        }
        let (u2, resp2) = client
            .send_checked(
                Method::GET,
                final_url.as_str(),
                retry_headers,
                0,
                Some(timeout),
            )
            .await?;
        final_url = u2;
        if resp2.status().is_success() {
            active_referer = None;
            cors = cors_from_headers(resp2.headers(), app_origin);
            media_access = Some(MediaAccessDiagnosis {
                referrer_policy: Some("no-referrer".to_owned()),
                container_mismatch: has_container_mismatch(resp2.headers()).then_some(true),
                requires_origin_referer: None,
            });
            resp2
        } else {
            if is_access_denied(first_status) {
                media_access = Some(MediaAccessDiagnosis {
                    requires_origin_referer: Some(true),
                    ..Default::default()
                });
            }
            return Ok(DirectProbeOutcome {
                final_url: final_url.to_string(),
                metadata: None,
                cors: None,
                media_access,
                bytes_downloaded: 0,
            });
        }
    } else {
        return Err(MediaProbeError::UpstreamStatus(first_status.as_u16()));
    };

    let status = active_resp.status();
    let total_size = parse_total_size(active_resp.headers(), status);
    let prefix = read_prefix_bytes(active_resp, INITIAL_RANGE_BYTES).await?;
    let mut downloaded = prefix.len() as u64;
    let range_ctx = RangeFetchCtx {
        client,
        url: &final_url,
        app_origin,
        referer: active_referer,
        timeout,
    };

    // 1. Try MP4 / MOV (including tail-indexed `moov` seeking)
    let is_quicktime = prefix.len() >= 12 && &prefix[4..8] == b"ftyp" && &prefix[8..12] == b"qt  ";
    match parse_mp4_prefix(&prefix, total_size) {
        ParseStep::Parsed(meta) => {
            return Ok(DirectProbeOutcome {
                final_url: final_url.to_string(),
                metadata: Some(meta),
                cors,
                media_access,
                bytes_downloaded: downloaded,
            });
        }
        ParseStep::NeedRange(mut hint) => {
            for _ in 0..MAX_PROBE_RANGE_HOPS {
                let remaining_budget = MAX_TOTAL_PROBE_BYTES.saturating_sub(downloaded as usize);
                if remaining_budget == 0 {
                    break;
                }
                let Ok(chunk) =
                    fetch_range_slice(&range_ctx, hint.offset, hint.length, remaining_budget).await
                else {
                    break;
                };
                downloaded += chunk.len() as u64;
                match parse_mp4_moov_chunk(&chunk, hint.offset, total_size, is_quicktime) {
                    ParseStep::Parsed(meta) => {
                        return Ok(DirectProbeOutcome {
                            final_url: final_url.to_string(),
                            metadata: Some(meta),
                            cors,
                            media_access,
                            bytes_downloaded: downloaded,
                        });
                    }
                    ParseStep::NeedRange(next_hint) => {
                        hint = next_hint;
                    }
                    ParseStep::NotRecognized => break,
                }
            }
        }
        ParseStep::NotRecognized => {}
    }

    // 2. Try MKV / WebM (including SeekHead tail metadata)
    match parse_mkv_prefix(&prefix, total_size) {
        ParseStep::Parsed(meta) => {
            return Ok(DirectProbeOutcome {
                final_url: final_url.to_string(),
                metadata: Some(meta),
                cors,
                media_access,
                bytes_downloaded: downloaded,
            });
        }
        ParseStep::NeedRange(hint) => {
            let remaining_budget = MAX_TOTAL_PROBE_BYTES.saturating_sub(downloaded as usize);
            if remaining_budget > 0 {
                if let Ok(chunk) =
                    fetch_range_slice(&range_ctx, hint.offset, hint.length, remaining_budget).await
                {
                    downloaded += chunk.len() as u64;
                    if let Some(meta) = parse_mkv_extra_chunk(&prefix, &chunk, total_size) {
                        return Ok(DirectProbeOutcome {
                            final_url: final_url.to_string(),
                            metadata: Some(meta),
                            cors,
                            media_access,
                            bytes_downloaded: downloaded,
                        });
                    }
                }
            }
        }
        ParseStep::NotRecognized => {}
    }

    // 3. Try MPEG-TS
    if let ParseStep::Parsed(meta) = parse_mpegts_prefix(&prefix) {
        return Ok(DirectProbeOutcome {
            final_url: final_url.to_string(),
            metadata: Some(meta),
            cors,
            media_access,
            bytes_downloaded: downloaded,
        });
    }

    // 4. Try FLV / WAV / FLAC / OGG / MP3
    if let ParseStep::Parsed(meta) = parse_audio_or_flv_prefix(&prefix, total_size) {
        return Ok(DirectProbeOutcome {
            final_url: final_url.to_string(),
            metadata: Some(meta),
            cors,
            media_access,
            bytes_downloaded: downloaded,
        });
    }

    Ok(DirectProbeOutcome {
        final_url: final_url.to_string(),
        metadata: None,
        cors,
        media_access,
        bytes_downloaded: downloaded,
    })
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MediaAccessProbeOutcome {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media_access: Option<MediaAccessDiagnosis>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cors: Option<bool>,
}

async fn send_header_probe(
    client: &SafeHttpClient,
    uri: &str,
    request_origin: Option<&str>,
    referer: Option<&str>,
    timeout: Duration,
) -> Option<(StatusCode, HeaderMap)> {
    let mut headers = HeaderMap::new();
    headers.insert(RANGE, HeaderValue::from_static("bytes=0-0"));
    if let Some(origin) = request_origin {
        if let Ok(val) = HeaderValue::from_str(origin) {
            headers.insert(ORIGIN, val);
        }
    }
    if let Some(ref_val) = referer {
        if let Ok(val) = HeaderValue::from_str(ref_val) {
            headers.insert(REFERER, val);
        }
    }
    let (_, resp) = client
        .send_checked(Method::GET, uri, headers, 0, Some(timeout))
        .await
        .ok()?;
    let status = resp.status();
    let resp_headers = resp.headers().clone();
    drop(resp);
    Some((status, resp_headers))
}

/// Probes CORS and Referer policy on a media URL using pinned DNS and zero redirects.
pub async fn probe_media_access(
    client: &SafeHttpClient,
    uri: &str,
    app_origin: &str,
    timeout: Duration,
) -> MediaAccessProbeOutcome {
    let referer = format!("{app_origin}/");
    let as_browser =
        send_header_probe(client, uri, Some(app_origin), Some(&referer), timeout).await;
    if let Some((status, headers)) = &as_browser {
        if status.is_success() {
            let mismatch = has_container_mismatch(headers);
            return MediaAccessProbeOutcome {
                cors: cors_from_headers(headers, Some(app_origin)),
                media_access: mismatch.then_some(MediaAccessDiagnosis {
                    container_mismatch: Some(true),
                    ..MediaAccessDiagnosis::default()
                }),
            };
        }
    }

    let without_referer = send_header_probe(client, uri, Some(app_origin), None, timeout).await;
    if let Some((status, headers)) = &without_referer {
        if status.is_success() {
            let mismatch = has_container_mismatch(headers);
            return MediaAccessProbeOutcome {
                cors: cors_from_headers(headers, Some(app_origin)),
                media_access: Some(MediaAccessDiagnosis {
                    referrer_policy: Some("no-referrer".to_owned()),
                    container_mismatch: mismatch.then_some(true),
                    ..MediaAccessDiagnosis::default()
                }),
            };
        }
    }

    if let Some((status, _)) = as_browser {
        if is_access_denied(status) {
            return MediaAccessProbeOutcome {
                cors: None,
                media_access: Some(MediaAccessDiagnosis {
                    requires_origin_referer: Some(true),
                    ..MediaAccessDiagnosis::default()
                }),
            };
        }
    }

    MediaAccessProbeOutcome::default()
}

/// Probes whether a media URL allows cross-origin reading via ranged GET without redirects.
pub async fn probe_cors(
    client: &SafeHttpClient,
    uri: &str,
    request_origin: Option<&str>,
    timeout: Duration,
) -> Option<bool> {
    let (status, headers) = send_header_probe(client, uri, request_origin, None, timeout).await?;
    if status.as_u16() >= 200 && status.as_u16() < 400 {
        cors_from_headers(&headers, request_origin)
    } else {
        None
    }
}

/// Checks HTTP existence status using `HEAD` (falling back to ranged `GET` on 405/501)
/// through pinned DNS and zero redirects.
pub async fn media_file_status(
    client: &SafeHttpClient,
    uri: &str,
    timeout: Duration,
) -> Option<u16> {
    let (_, resp) = client
        .send_checked(Method::HEAD, uri, HeaderMap::new(), 0, Some(timeout))
        .await
        .ok()?;
    let status = resp.status();
    drop(resp);
    if status == StatusCode::METHOD_NOT_ALLOWED || status == StatusCode::NOT_IMPLEMENTED {
        let mut headers = HeaderMap::new();
        headers.insert(RANGE, HeaderValue::from_static("bytes=0-0"));
        let (_, get_resp) = client
            .send_checked(Method::GET, uri, headers, 0, Some(timeout))
            .await
            .ok()?;
        let get_status = get_resp.status();
        drop(get_resp);
        return Some(get_status.as_u16());
    }
    Some(status.as_u16())
}
