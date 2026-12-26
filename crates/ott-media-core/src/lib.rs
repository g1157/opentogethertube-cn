//! Zero-fork container header probing (MP4/MOV, MKV/WebM, MPEG-TS, FLV, OGG, MP3, FLAC, WAV)
//! and streaming SSRF-safe danmaku XML parsing.

pub mod audio_flv;
pub mod danmaku;
pub mod dash;
pub mod hls;
pub mod mkv;
pub mod mp4;
pub mod mpegts;
#[cfg(feature = "network")]
pub mod probe;

use serde::{Deserialize, Serialize};

/// Stream metadata returned by pure-Rust container header probing.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbedStreamInfo {
    pub index: u32,
    pub codec_type: String,
    pub codec_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pix_fmt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channels: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    pub is_default: bool,
    pub attached_pic: bool,
}

/// Container metadata extracted without spawning `ffprobe`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContainerMetadata {
    /// Canonical FFmpeg demuxer name (e.g., `mov`, `matroska`, `webm`, `mpegts`, `flv`, `ogg`, `mp3`, `flac`, `wav`).
    pub demuxer: String,
    /// Comma-separated format names matching ffprobe convention (e.g., `mov,mp4,m4a,3gp,3g2,mj2`).
    pub format_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub streams: Vec<ProbedStreamInfo>,
}

/// Hint returned by a single-pass parser when the container index lives later in the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRangeHint {
    pub offset: u64,
    pub length: u64,
}

/// Result of attempting to parse a container from a prefix buffer.
#[derive(Debug)]
pub enum ParseStep {
    Parsed(ContainerMetadata),
    NeedRange(ByteRangeHint),
    NotRecognized,
}
