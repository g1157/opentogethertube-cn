//! Zero-dependency pure-Rust HLS (`.m3u8`) master and media playlist parser.
//!
//! Replaces Node's `m3u8-parser` with bounded, allocation-light line scanning that extracts
//! variant playlists (`BANDWIDTH`, `RESOLUTION`, URI), media segments (`EXTINF`, title, URI),
//! and live/VOD classification (`#EXT-X-ENDLIST`).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HlsVariant {
    pub uri: String,
    pub bandwidth: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HlsSegment {
    pub uri: String,
    pub duration: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HlsManifestSummary {
    pub variants: Vec<HlsVariant>,
    pub segments: Vec<HlsSegment>,
    pub total_duration: f64,
    pub is_live: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map_uri: Option<String>,
}

pub fn parse_hls_manifest(text: &str) -> HlsManifestSummary {
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let mut variants = Vec::new();
    let mut segments = Vec::new();
    let mut total_duration = 0.0f64;
    let mut has_endlist = false;
    let mut map_uri: Option<String> = None;

    let mut pending_variant: Option<(u64, Option<u32>, Option<u32>)> = None;
    let mut pending_segment: Option<(f64, Option<String>)> = None;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('#') {
            if line == "#EXT-X-ENDLIST" || line.starts_with("#EXT-X-ENDLIST:") {
                has_endlist = true;
            } else if let Some(attrs) = line.strip_prefix("#EXT-X-STREAM-INF:") {
                let (bw, w, h) = parse_stream_inf_attrs(attrs);
                pending_variant = Some((bw, w, h));
                pending_segment = None;
            } else if let Some(rest) = line.strip_prefix("#EXTINF:") {
                let (dur_str, title_str) = match rest.split_once(',') {
                    Some((d, t)) => (d.trim(), Some(t.trim()).filter(|s| !s.is_empty())),
                    None => (rest.trim(), None),
                };
                if let Ok(dur) = dur_str.parse::<f64>() {
                    if dur.is_finite() && dur >= 0.0 {
                        pending_segment = Some((dur, title_str.map(str::to_owned)));
                        pending_variant = None;
                    }
                }
            } else if let Some(attrs) = line.strip_prefix("#EXT-X-MAP:") {
                if map_uri.is_none() {
                    map_uri = parse_quoted_attr(attrs, "URI");
                }
            }
            continue;
        }

        if let Some((bandwidth, width, height)) = pending_variant.take() {
            variants.push(HlsVariant {
                uri: line.to_owned(),
                bandwidth,
                width,
                height,
            });
        } else if let Some((duration, title)) = pending_segment.take() {
            total_duration += duration;
            segments.push(HlsSegment {
                uri: line.to_owned(),
                duration,
                title,
            });
        }
    }

    let is_live = variants.is_empty() && !has_endlist;
    HlsManifestSummary {
        variants,
        segments,
        total_duration,
        is_live,
        map_uri,
    }
}

fn parse_stream_inf_attrs(attrs: &str) -> (u64, Option<u32>, Option<u32>) {
    let mut bandwidth = 0u64;
    let mut average_bandwidth = 0u64;
    let mut width = None;
    let mut height = None;

    for token in split_m3u8_attrs(attrs) {
        let Some((key, val)) = token.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let val = val.trim().trim_matches('"');
        if key.eq_ignore_ascii_case("BANDWIDTH") {
            if let Ok(bw) = val.parse::<u64>() {
                bandwidth = bw;
            }
        } else if key.eq_ignore_ascii_case("AVERAGE-BANDWIDTH") {
            if let Ok(bw) = val.parse::<u64>() {
                average_bandwidth = bw;
            }
        } else if key.eq_ignore_ascii_case("RESOLUTION") {
            if let Some((w_s, h_s)) = val.split_once('x').or_else(|| val.split_once('X')) {
                if let (Ok(w), Ok(h)) = (w_s.parse::<u32>(), h_s.parse::<u32>()) {
                    if w > 0 && h > 0 {
                        width = Some(w);
                        height = Some(h);
                    }
                }
            }
        }
    }

    (
        if bandwidth > 0 {
            bandwidth
        } else {
            average_bandwidth
        },
        width,
        height,
    )
}

fn parse_quoted_attr(attrs: &str, name: &str) -> Option<String> {
    for token in split_m3u8_attrs(attrs) {
        let Some((key, val)) = token.split_once('=') else {
            continue;
        };
        if key.trim().eq_ignore_ascii_case(name) {
            let clean = val.trim().trim_matches('"');
            if !clean.is_empty() {
                return Some(clean.to_owned());
            }
        }
    }
    None
}

fn split_m3u8_attrs(input: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut in_quotes = false;
    for (idx, b) in input.bytes().enumerate() {
        match b {
            b'"' => in_quotes = !in_quotes,
            b',' if !in_quotes => {
                out.push(&input[start..idx]);
                start = idx + 1;
            }
            _ => {}
        }
    }
    if start < input.len() {
        out.push(&input[start..]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_master_and_media_playlists() {
        let master = r#"#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
720p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
360p/index.m3u8
"#;
        let m = parse_hls_manifest(master);
        assert_eq!(m.variants.len(), 2);
        assert_eq!(m.variants[0].width, Some(1280));
        assert_eq!(m.variants[0].height, Some(720));
        assert_eq!(m.variants[1].bandwidth, 800_000);
        assert_eq!(m.variants[1].uri, "360p/index.m3u8");

        let media = r#"#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MAP:URI="init.mp4"
#EXTINF:6.000,Episode 1
seg_00000.m4s
#EXTINF:4.500,
seg_00001.m4s
#EXT-X-ENDLIST
"#;
        let vod = parse_hls_manifest(media);
        assert!(!vod.is_live);
        assert_eq!(vod.map_uri.as_deref(), Some("init.mp4"));
        assert_eq!(vod.segments.len(), 2);
        assert!((vod.total_duration - 10.5).abs() < 1e-6);
        assert_eq!(vod.segments[0].title.as_deref(), Some("Episode 1"));
    }
}
