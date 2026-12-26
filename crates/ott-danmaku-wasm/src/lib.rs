//! Zero-DOM streaming danmaku parser crate suitable for `wasm32-unknown-unknown` and edge runtimes.
//!
//! Wraps `ott-media-core::danmaku` without network dependencies and exposes compact binary SoA
//! encoding so browser Web Workers and Cloudflare Workers can transfer 100k+ comments with
//! zero main-thread stalls and exact byte accounting.

use ott_media_core::danmaku::{parse_danmaku_xml_soa, parse_danmaku_xml_str, DanmakuParseError};

/// Encodes `DanmakuSoa` into a single contiguous little-endian binary buffer suitable for
/// zero-copy `ArrayBuffer` transfer between WASM / Web Worker / main thread:
///
/// Layout:
/// - `[0..4]`: `count: u32`
/// - `[4..8]`: `text_blob_len: u32`
/// - `times`: `count * 4` bytes (`f32` LE)
/// - `colors`: `count * 4` bytes (`u32` LE)
/// - `text_offsets`: `(count + 1) * 4` bytes (`u32` LE)
/// - `modes`: `count` bytes (`u8`: 0=scroll, 1=top, 2=bottom)
/// - `text_blob`: `text_blob_len` bytes (UTF-8)
pub fn encode_danmaku_soa_binary(xml: &str) -> Result<Vec<u8>, DanmakuParseError> {
    let soa = parse_danmaku_xml_soa(xml)?;
    let count = soa.len() as u32;
    let blob_len = soa.text_blob.len() as u32;
    let total = 8
        + soa.times.len() * 4
        + soa.colors.len() * 4
        + soa.text_offsets.len() * 4
        + soa.modes.len()
        + soa.text_blob.len();

    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&blob_len.to_le_bytes());
    for t in &soa.times {
        out.extend_from_slice(&t.to_le_bytes());
    }
    for c in &soa.colors {
        out.extend_from_slice(&c.to_le_bytes());
    }
    for off in &soa.text_offsets {
        out.extend_from_slice(&off.to_le_bytes());
    }
    out.extend_from_slice(&soa.modes);
    out.extend_from_slice(&soa.text_blob);
    Ok(out)
}

/// Parses danmaku XML into JSON string (for simple JS/edge interop).
pub fn parse_danmaku_json(xml: &str) -> Result<String, DanmakuParseError> {
    let items = parse_danmaku_xml_str(xml)?;
    Ok(serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_soa_binary_header_and_payload_accurately() {
        let xml = r#"<i><d p="5.5,1,25,16777215">hi</d><d p="1.0,5,25,255">yo</d></i>"#;
        let bin = encode_danmaku_soa_binary(xml).unwrap();
        let count = u32::from_le_bytes(bin[0..4].try_into().unwrap());
        let blob_len = u32::from_le_bytes(bin[4..8].try_into().unwrap());
        assert_eq!(count, 2);
        assert_eq!(blob_len, 4); // "yo" + "hi" sorted by time
        let t0 = f32::from_le_bytes(bin[8..12].try_into().unwrap());
        let t1 = f32::from_le_bytes(bin[12..16].try_into().unwrap());
        assert_eq!(t0, 1.0);
        assert_eq!(t1, 5.5);
        assert_eq!(&bin[bin.len() - 4..], b"yohi");
    }
}
