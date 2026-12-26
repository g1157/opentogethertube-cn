//! Configuration, security helpers, and VOD playlist builder for `ott-transcoder`.

use std::path::PathBuf;
use std::time::Duration;

use axum::http::HeaderMap;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

pub const ALLOWED_LOCKED_DEMUXERS: &[&str] = &[
    "matroska", "mov", "mpegts", "mpeg", "flv", "ogg", "mp3", "flac", "wav", "mxf",
];
pub const DISALLOWED_DEMUXERS: &[&str] = &[
    "hls",
    "applehttp",
    "concat",
    "subfile",
    "dash",
    "rtsp",
    "rtp",
    "sdp",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HwAccel {
    None,
    Vaapi,
    Nvenc,
    Qsv,
    VideoToolbox,
}

impl HwAccel {
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "vaapi" => Self::Vaapi,
            "nvenc" => Self::Nvenc,
            "qsv" => Self::Qsv,
            "videotoolbox" => Self::VideoToolbox,
            _ => Self::None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct TranscoderConfig {
    pub host: String,
    pub port: u16,
    pub public_base_url: String,
    pub token: String,
    pub allow_unauthenticated: bool,
    pub cache_dir: PathBuf,
    pub seg_seconds: u32,
    pub session_ttl: Duration,
    pub max_workers: usize,
    pub max_probes: usize,
    pub max_sessions: usize,
    pub max_cache_bytes: u64,
    pub max_duration_seconds: f64,
    pub max_redirects: usize,
    pub max_subtitle_bytes: usize,
    pub segment_wait_timeout: Duration,
    pub probe_timeout: Duration,
    pub worker_idle_kill: Duration,
    pub x264_preset: String,
    pub x264_crf: String,
    pub hwaccel: HwAccel,
    pub dedup_sessions: bool,
    pub allow_loopback: bool,
}

impl TranscoderConfig {
    pub fn from_env() -> Self {
        let port = env_u64("PORT", 8095) as u16;
        let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_owned());
        let public_base_url = std::env::var("PUBLIC_BASE_URL")
            .unwrap_or_default()
            .trim_end_matches('/')
            .to_owned();
        let token = std::env::var("TRANSCODER_TOKEN")
            .unwrap_or_default()
            .trim()
            .to_owned();
        let allow_unauthenticated = matches!(
            std::env::var("ALLOW_UNAUTHENTICATED").as_deref(),
            Ok("1") | Ok("true")
        );
        let cache_dir = std::env::var("CACHE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| std::env::temp_dir().join("ott-transcoder"));
        let seg_seconds = (env_u64("SEG_SECONDS", 6) as u32).clamp(2, 10);
        let session_ttl_min = env_u64("SESSION_TTL_MINUTES", 120).max(5);
        let max_workers = (env_u64("MAX_WORKERS", 2) as usize).max(1);
        let max_probes = (env_u64("MAX_PROBES", 4) as usize).max(1);
        let max_sessions = (env_u64("MAX_SESSIONS", 16) as usize).max(2);
        let max_cache_bytes =
            env_u64("MAX_CACHE_BYTES", 4 * 1024 * 1024 * 1024).max(256 * 1024 * 1024);
        let max_duration_cap = 99_999.0 * f64::from(seg_seconds);
        let max_duration_seconds =
            (env_u64("MAX_DURATION_SECONDS", 24 * 3600) as f64).clamp(60.0, max_duration_cap);
        let x264_preset = std::env::var("X264_PRESET").unwrap_or_else(|_| "veryfast".to_owned());
        let x264_crf = std::env::var("X264_CRF").unwrap_or_else(|_| "23".to_owned());
        let hwaccel = HwAccel::parse(&std::env::var("HWACCEL").unwrap_or_default());
        let dedup_sessions = !matches!(
            std::env::var("DEDUP_SESSIONS").as_deref(),
            Ok("0") | Ok("false")
        );
        let allow_loopback = matches!(
            std::env::var("OTT_ALLOW_LOOPBACK").as_deref(),
            Ok("1") | Ok("true")
        );

        Self {
            host,
            port,
            public_base_url,
            token,
            allow_unauthenticated,
            cache_dir,
            seg_seconds,
            session_ttl: Duration::from_secs(session_ttl_min * 60),
            max_workers,
            max_probes,
            max_sessions,
            max_cache_bytes,
            max_duration_seconds,
            max_redirects: 3,
            max_subtitle_bytes: 15 * 1024 * 1024,
            segment_wait_timeout: Duration::from_secs(35),
            probe_timeout: Duration::from_secs(20),
            worker_idle_kill: Duration::from_secs(90),
            x264_preset,
            x264_crf,
            hwaccel,
            dedup_sessions,
            allow_loopback,
        }
    }
}

fn env_u64(key: &str, default: u64) -> u64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(default)
}

pub fn select_safe_demuxer(format_name: &str) -> Option<&'static str> {
    let parts: Vec<String> = format_name
        .to_ascii_lowercase()
        .split(',')
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .collect();
    if parts.is_empty()
        || parts
            .iter()
            .any(|p| DISALLOWED_DEMUXERS.contains(&p.as_str()))
    {
        return None;
    }
    for p in &parts {
        if let Some(&allowed) = ALLOWED_LOCKED_DEMUXERS.iter().find(|&&a| a == p.as_str()) {
            return Some(allowed);
        }
    }
    None
}

pub fn validate_duration_seconds(raw: f64, max_duration_seconds: f64) -> Option<f64> {
    if !raw.is_finite() || raw <= 0.0 || raw > max_duration_seconds {
        return None;
    }
    Some(raw)
}

pub fn extract_token(headers: &HeaderMap) -> Option<&str> {
    if let Some(auth) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        if let Some(rest) = auth
            .strip_prefix("Bearer ")
            .or_else(|| auth.strip_prefix("bearer "))
        {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
    }
    headers
        .get("x-transcoder-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub fn is_authorized(headers: &HeaderMap, expected_token: &str, allow_unauth: bool) -> bool {
    if expected_token.is_empty() {
        return allow_unauth;
    }
    let Some(provided) = extract_token(headers) else {
        return false;
    };
    let expected_hash = Sha256::digest(expected_token.as_bytes());
    let provided_hash = Sha256::digest(provided.as_bytes());
    expected_hash
        .as_slice()
        .ct_eq(provided_hash.as_slice())
        .into()
}

pub fn is_safe_host_header(candidate: &str) -> bool {
    if candidate.is_empty() || candidate.len() > 255 {
        return false;
    }
    let (host, port) = if let Some(rest) = candidate.strip_prefix('[') {
        let Some((v6, after)) = rest.split_once(']') else {
            return false;
        };
        if v6.is_empty() || !v6.bytes().all(|b| b.is_ascii_hexdigit() || b == b':') {
            return false;
        }
        let port = after.strip_prefix(':');
        if !after.is_empty() && port.is_none() {
            return false;
        }
        (v6, port)
    } else if let Some((h, p)) = candidate.rsplit_once(':') {
        (h, Some(p))
    } else {
        (candidate, None)
    };

    if !candidate.starts_with('[')
        && (host.is_empty()
            || !host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-'))
    {
        return false;
    }

    if let Some(p) = port {
        if p.is_empty() || p.len() > 5 || p.parse::<u16>().is_err() {
            return false;
        }
    }
    true
}

pub fn resolve_public_base(headers: &HeaderMap, configured_base: &str, port: u16) -> String {
    if !configured_base.is_empty() {
        return configured_base.trim_end_matches('/').to_owned();
    }
    let proto = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s == "https")
        .unwrap_or_else(|| "http".to_owned());

    let candidate = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get("host"))
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(str::trim)
        .unwrap_or("");

    let host = if is_safe_host_header(candidate) {
        candidate.to_owned()
    } else {
        format!("127.0.0.1:{port}")
    };
    format!("{proto}://{host}").trim_end_matches('/').to_owned()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SegmentType {
    MpegTs,
    Fmp4,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PipelineSpec {
    pub mode: &'static str,
    pub segment_ext: &'static str,
    pub segment_type: SegmentType,
    pub copy_video: bool,
    pub codec: Option<&'static str>,
}

pub fn choose_pipeline(mode: &str, video_codec: &str, pix_fmt: &str) -> PipelineSpec {
    let is_8bit_h264 = video_codec == "h264"
        && (pix_fmt.is_empty() || pix_fmt == "yuv420p" || pix_fmt == "yuvj420p");
    let is_hevc = video_codec == "hevc" || video_codec == "h265";

    if mode == "transcode" {
        return PipelineSpec {
            mode: "transcode",
            segment_ext: "ts",
            segment_type: SegmentType::MpegTs,
            copy_video: false,
            codec: None,
        };
    }

    if is_8bit_h264 {
        return PipelineSpec {
            mode: "remux",
            segment_ext: "ts",
            segment_type: SegmentType::MpegTs,
            copy_video: true,
            codec: Some("h264"),
        };
    }
    if is_hevc {
        return PipelineSpec {
            mode: "remux",
            segment_ext: "m4s",
            segment_type: SegmentType::Fmp4,
            copy_video: true,
            codec: Some("hevc"),
        };
    }
    PipelineSpec {
        mode: "transcode",
        segment_ext: "ts",
        segment_type: SegmentType::MpegTs,
        copy_video: false,
        codec: None,
    }
}

pub fn build_vod_playlist(
    total_segments: u32,
    duration: f64,
    seg_seconds: u32,
    pipeline: PipelineSpec,
) -> Result<String, &'static str> {
    if total_segments == 0 || total_segments > 99_999 || !duration.is_finite() || duration <= 0.0 {
        return Err("Invalid session segment count");
    }
    let mut out = String::with_capacity(total_segments as usize * 32 + 256);
    out.push_str("#EXTM3U\n");
    match pipeline.segment_type {
        SegmentType::Fmp4 => {
            out.push_str("#EXT-X-VERSION:7\n");
            out.push_str(&format!("#EXT-X-TARGETDURATION:{}\n", seg_seconds + 2));
            out.push_str("#EXT-X-MEDIA-SEQUENCE:0\n");
            out.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
            out.push_str("#EXT-X-MAP:URI=\"init.mp4\"\n");
        }
        SegmentType::MpegTs => {
            out.push_str("#EXT-X-VERSION:3\n");
            out.push_str(&format!("#EXT-X-TARGETDURATION:{}\n", seg_seconds + 2));
            out.push_str("#EXT-X-MEDIA-SEQUENCE:0\n");
            out.push_str("#EXT-X-PLAYLIST-TYPE:VOD\n");
        }
    }
    let seg_f = f64::from(seg_seconds);
    for i in 0..total_segments {
        let remaining = duration - f64::from(i) * seg_f;
        let seg_dur = if i == total_segments - 1 {
            remaining.max(0.5)
        } else {
            seg_f
        };
        out.push_str(&format!("#EXTINF:{seg_dur:.3},\n"));
        out.push_str(&format!("seg_{i:05}.{}\n", pipeline.segment_ext));
    }
    out.push_str("#EXT-X-ENDLIST\n");
    Ok(out)
}

pub fn is_valid_session_id(id: &str) -> bool {
    id.len() == 24 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn auth_fails_closed_by_default() {
        let empty = HeaderMap::new();
        assert!(!is_authorized(&empty, "", false));
        assert!(is_authorized(&empty, "", true));

        let mut h = HeaderMap::new();
        h.insert("authorization", HeaderValue::from_static("Bearer secret"));
        assert!(is_authorized(&h, "secret", false));
        assert!(!is_authorized(&h, "other", false));
    }

    #[test]
    fn sanitizes_forwarded_headers() {
        let mut safe = HeaderMap::new();
        safe.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        safe.insert(
            "x-forwarded-host",
            HeaderValue::from_static("transcode.example.com:8443"),
        );
        assert_eq!(
            resolve_public_base(&safe, "", 8095),
            "https://transcode.example.com:8443"
        );

        let mut hostile = HeaderMap::new();
        hostile.insert("x-forwarded-proto", HeaderValue::from_static("javascript"));
        hostile.insert(
            "x-forwarded-host",
            HeaderValue::from_static("evil.example/injected?x=1"),
        );
        assert_eq!(
            resolve_public_base(&hostile, "", 8095),
            "http://127.0.0.1:8095"
        );
    }

    #[test]
    fn validates_playlist_bounds() {
        let pipe = choose_pipeline("auto", "h264", "yuv420p");
        assert!(build_vod_playlist(0, 10.0, 6, pipe).is_err());
        assert!(build_vod_playlist(100_000, 600_000.0, 6, pipe).is_err());
        let m3u8 = build_vod_playlist(2, 10.5, 6, pipe).unwrap();
        assert!(m3u8.contains("seg_00000.ts"));
        assert!(m3u8.contains("seg_00001.ts"));
        assert!(m3u8.contains("#EXTINF:4.500,"));
    }
}
