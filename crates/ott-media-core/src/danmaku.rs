//! Streaming, zero-DOM-allocation Bilibili danmaku XML parser with strict safety limits.
//!
//! Enforces the exact budgets defined in `common/danmaku.ts`:
//! - Max decoded XML input: 8 MiB
//! - Max comment count: 100,000
//! - Max per-comment text length: 2,000 UTF-16 code units
//! - Rejects `<!DOCTYPE` / `<!ENTITY` declarations (outside comments/CDATA/PI)
//! - Strips illegal XML 1.0 control characters on the fly
//! - Discards `<d>` elements containing nested child elements
//! - Outputs comments sorted by media timestamp, in either object or compact SoA layout.

use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const DANMAKU_MAX_XML_BYTES: usize = 8 * 1024 * 1024;
pub const DANMAKU_MAX_COMMENTS: usize = 100_000;
pub const DANMAKU_MAX_TEXT_UTF16_UNITS: usize = 2_000;

#[derive(Debug, Error)]
pub enum DanmakuParseError {
    #[error("Danmaku XML exceeds size limit")]
    XmlTooLarge,
    #[error("Danmaku XML must not declare DOCTYPE or ENTITY")]
    UnsafeXmlDeclaration,
    #[error("Danmaku XML exceeds comment limit")]
    TooManyComments,
    #[error("Invalid UTF-8 in danmaku XML")]
    InvalidUtf8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DanmakuMode {
    Scroll = 0,
    Top = 1,
    Bottom = 2,
}

impl DanmakuMode {
    fn from_bilibili(value: i32) -> Option<Self> {
        match value {
            1 | 2 | 3 | 6 => Some(Self::Scroll),
            4 => Some(Self::Bottom),
            5 => Some(Self::Top),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DanmakuComment {
    pub time: f64,
    pub mode: DanmakuMode,
    pub color: String,
    pub text: String,
}

/// Structure-of-Arrays compact representation for zero-copy transfer across WASM / Worker / N-API.
#[derive(Debug, Clone)]
pub struct DanmakuSoa {
    pub times: Vec<f32>,
    pub modes: Vec<u8>,
    pub colors: Vec<u32>,
    /// Byte offset into `text_blob` for each comment, length == `count + 1`.
    pub text_offsets: Vec<u32>,
    pub text_blob: Vec<u8>,
}

impl DanmakuSoa {
    pub fn len(&self) -> usize {
        self.times.len()
    }

    pub fn is_empty(&self) -> bool {
        self.times.is_empty()
    }

    pub fn accounted_bytes(&self) -> usize {
        self.times.len() * 4
            + self.modes.len()
            + self.colors.len() * 4
            + self.text_offsets.len() * 4
            + self.text_blob.len()
    }
}

#[inline]
fn is_invalid_xml_char(c: char) -> bool {
    let cp = c as u32;
    matches!(
        cp,
        0x0000..=0x0008 | 0x000B | 0x000C | 0x000E..=0x001F | 0xFFFE | 0xFFFF
    )
}

fn strip_invalid_xml_chars(input: &str) -> std::borrow::Cow<'_, str> {
    if !input.chars().any(is_invalid_xml_char) {
        return std::borrow::Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    for c in input.chars() {
        if !is_invalid_xml_char(c) {
            out.push(c);
        }
    }
    std::borrow::Cow::Owned(out)
}

fn contains_unsafe_xml_decl(xml: &str) -> bool {
    let bytes = xml.as_bytes();
    let mut i = 0usize;
    let mut in_tag = false;
    let mut quote: Option<u8> = None;

    while i < bytes.len() {
        if let Some(q) = quote {
            if bytes[i] == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if in_tag {
            match bytes[i] {
                b'"' | b'\'' => quote = Some(bytes[i]),
                b'>' => in_tag = false,
                _ => {}
            }
            i += 1;
            continue;
        }
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        let rest = &bytes[i..];
        if rest.starts_with(b"<!--") {
            if let Some(end) = rest[4..].windows(3).position(|w| w == b"-->") {
                i += 4 + end + 3;
                continue;
            }
            return false;
        }
        if rest.starts_with(b"<![CDATA[") {
            if let Some(end) = rest[9..].windows(3).position(|w| w == b"]]>") {
                i += 9 + end + 3;
                continue;
            }
            return false;
        }
        if rest.starts_with(b"<?") {
            if let Some(end) = rest[2..].windows(2).position(|w| w == b"?>") {
                i += 2 + end + 2;
                continue;
            }
            return false;
        }
        if rest.starts_with(b"<!") {
            let mut j = 2usize;
            while j < rest.len() && rest[j].is_ascii_whitespace() {
                j += 1;
            }
            let after_ws = &rest[j..];
            let upper_prefix: String = after_ws
                .iter()
                .take(8)
                .map(|&b| (b as char).to_ascii_uppercase())
                .collect();
            if upper_prefix.starts_with("DOCTYPE") || upper_prefix.starts_with("ENTITY") {
                return true;
            }
            i += 2;
            continue;
        }
        in_tag = true;
        i += 1;
    }
    false
}

/// Decodes standard XML entities (`&lt;`, `&gt;`, `&amp;`, `&quot;`, `&apos;`, numeric refs)
/// while preserving bare `&` or unrecognized entities verbatim (matching `common/danmaku.ts`).
fn decode_xml_entities_lenient(raw: &str) -> std::borrow::Cow<'_, str> {
    if !raw.contains('&') {
        return std::borrow::Cow::Borrowed(raw);
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after_amp = &rest[amp + 1..];
        if let Some(semi) = after_amp.find(';') {
            let entity = &after_amp[..semi];
            let decoded = match entity {
                "lt" => Some('<'),
                "gt" => Some('>'),
                "amp" => Some('&'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                    u32::from_str_radix(&entity[2..], 16)
                        .ok()
                        .and_then(char::from_u32)
                        .filter(|&c| !is_invalid_xml_char(c))
                }
                _ if entity.starts_with('#') => entity[1..]
                    .parse::<u32>()
                    .ok()
                    .and_then(char::from_u32)
                    .filter(|&c| !is_invalid_xml_char(c)),
                _ => None,
            };
            if let Some(ch) = decoded {
                out.push(ch);
                rest = &after_amp[semi + 1..];
                continue;
            }
        }
        out.push('&');
        rest = after_amp;
    }
    out.push_str(rest);
    std::borrow::Cow::Owned(out)
}

struct RawComment {
    time: f64,
    mode: DanmakuMode,
    color: u32,
    text: String,
}

fn parse_raw_comments(xml: &str) -> Result<Vec<RawComment>, DanmakuParseError> {
    if xml.len() > DANMAKU_MAX_XML_BYTES {
        return Err(DanmakuParseError::XmlTooLarge);
    }
    if contains_unsafe_xml_decl(xml) {
        return Err(DanmakuParseError::UnsafeXmlDeclaration);
    }

    let cleaned = strip_invalid_xml_chars(xml);
    if cleaned.len() != xml.len() && contains_unsafe_xml_decl(&cleaned) {
        return Err(DanmakuParseError::UnsafeXmlDeclaration);
    }

    let mut reader = Reader::from_str(&cleaned);
    reader.config_mut().check_end_names = false;
    reader.config_mut().trim_text(false);

    let mut items: Vec<RawComment> = Vec::with_capacity(1024);
    let mut in_d = false;
    let mut d_depth = 0usize;
    let mut has_nested = false;
    let mut current_meta: Option<(f64, DanmakuMode, u32)> = None;
    let mut current_text = String::new();
    let mut current_utf16_len = 0usize;
    let mut text_overflowed = false;

    loop {
        match reader.read_event() {
            Ok(Event::DocType(_)) => return Err(DanmakuParseError::UnsafeXmlDeclaration),
            Ok(Event::Start(e)) => {
                if !in_d && e.name().as_ref() == b"d" {
                    in_d = true;
                    d_depth = 1;
                    has_nested = false;
                    current_text.clear();
                    current_utf16_len = 0;
                    text_overflowed = false;
                    current_meta = extract_p_meta(&e);
                } else if in_d {
                    d_depth += 1;
                    has_nested = true;
                }
            }
            Ok(Event::Empty(e)) => {
                if in_d {
                    has_nested = true;
                } else if e.name().as_ref() == b"d" {
                    // Empty `<d .../>` carries no text; ignore safely.
                }
            }
            Ok(Event::Text(e)) => {
                if in_d && !has_nested && !text_overflowed && current_meta.is_some() {
                    if let Ok(raw) = std::str::from_utf8(e.as_ref()) {
                        let unescaped = decode_xml_entities_lenient(raw);
                        let normalized = unescaped.replace("\r\n", "\n").replace('\r', "\n");
                        let units: usize = normalized.chars().map(char::len_utf16).sum();
                        if current_utf16_len + units > DANMAKU_MAX_TEXT_UTF16_UNITS {
                            text_overflowed = true;
                        } else {
                            current_utf16_len += units;
                            current_text.push_str(&normalized);
                        }
                    }
                }
            }
            Ok(Event::CData(e)) => {
                if in_d && !has_nested && !text_overflowed && current_meta.is_some() {
                    if let Ok(raw) = std::str::from_utf8(e.as_ref()) {
                        let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
                        let units: usize = normalized.chars().map(char::len_utf16).sum();
                        if current_utf16_len + units > DANMAKU_MAX_TEXT_UTF16_UNITS {
                            text_overflowed = true;
                        } else {
                            current_utf16_len += units;
                            current_text.push_str(&normalized);
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                if in_d {
                    if e.name().as_ref() == b"d" {
                        in_d = false;
                        d_depth = 0;
                        if !has_nested && !text_overflowed && !current_text.is_empty() {
                            if let Some((time, mode, color)) = current_meta.take() {
                                if items.len() >= DANMAKU_MAX_COMMENTS {
                                    return Err(DanmakuParseError::TooManyComments);
                                }
                                items.push(RawComment {
                                    time,
                                    mode,
                                    color,
                                    text: std::mem::take(&mut current_text),
                                });
                            }
                        }
                    } else if d_depth > 1 {
                        d_depth -= 1;
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => {
                // Keep partial comments decoded before malformed tail, matching tolerant XML handling.
                break;
            }
        }
    }

    items.sort_by(|a, b| a.time.total_cmp(&b.time));
    Ok(items)
}

fn extract_p_meta(e: &quick_xml::events::BytesStart<'_>) -> Option<(f64, DanmakuMode, u32)> {
    for attr in e.attributes().flatten() {
        if attr.key.as_ref() == b"p" {
            let val = attr.unescape_value().ok()?;
            let mut parts = val.split(',');
            let time = parts.next()?.trim().parse::<f64>().ok()?;
            if !time.is_finite() || time < 0.0 || time > f64::from(f32::MAX) {
                return None;
            }
            let mode_num = parts.next()?.trim().parse::<i32>().ok()?;
            let mode = DanmakuMode::from_bilibili(mode_num)?;
            let _font_size = parts.next();
            let color = parts
                .next()
                .and_then(|s| s.trim().parse::<u64>().ok())
                .map(|v| (v & 0x00FF_FFFF) as u32)
                .unwrap_or(0x00FF_FFFF);
            return Some((time, mode, color));
        }
    }
    None
}

/// Parses danmaku XML bytes into standard `DanmakuComment` structs sorted by time.
pub fn parse_danmaku_xml_bytes(bytes: &[u8]) -> Result<Vec<DanmakuComment>, DanmakuParseError> {
    if bytes.len() > DANMAKU_MAX_XML_BYTES {
        return Err(DanmakuParseError::XmlTooLarge);
    }
    let xml = std::str::from_utf8(bytes).map_err(|_| DanmakuParseError::InvalidUtf8)?;
    parse_danmaku_xml_str(xml)
}

/// Parses danmaku XML string into standard `DanmakuComment` structs sorted by time.
pub fn parse_danmaku_xml_str(xml: &str) -> Result<Vec<DanmakuComment>, DanmakuParseError> {
    let raw = parse_raw_comments(xml)?;
    Ok(raw
        .into_iter()
        .map(|item| DanmakuComment {
            time: item.time,
            mode: item.mode,
            color: format!("#{:06x}", item.color),
            text: item.text,
        })
        .collect())
}

/// Parses danmaku XML into a compact Structure-of-Arrays layout for zero-copy Worker/WASM handoff.
pub fn parse_danmaku_xml_soa(xml: &str) -> Result<DanmakuSoa, DanmakuParseError> {
    let raw = parse_raw_comments(xml)?;
    let count = raw.len();
    let total_text_bytes: usize = raw.iter().map(|c| c.text.len()).sum();

    let mut times = Vec::with_capacity(count);
    let mut modes = Vec::with_capacity(count);
    let mut colors = Vec::with_capacity(count);
    let mut text_offsets = Vec::with_capacity(count + 1);
    let mut text_blob = Vec::with_capacity(total_text_bytes);

    text_offsets.push(0u32);
    for item in raw {
        times.push(item.time as f32);
        modes.push(item.mode as u8);
        colors.push(item.color);
        text_blob.extend_from_slice(item.text.as_bytes());
        text_offsets.push(text_blob.len() as u32);
    }

    Ok(DanmakuSoa {
        times,
        modes,
        colors,
        text_offsets,
        text_blob,
    })
}

/// Encodes parsed danmaku comments into a single contiguous little-endian binary SoA buffer:
/// `[count: u32][text_blob_len: u32][times: f32*N][colors: u32*N][text_offsets: u32*(N+1)][modes: u8*N][text_blob: u8*M]`
pub fn encode_danmaku_soa_binary(xml: &str) -> Result<(u32, Vec<u8>), DanmakuParseError> {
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
    Ok((count, out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_comments_cdata_entities_and_sorts_by_time() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?><i>
            <!-- comment with <!DOCTYPE ignored -->
            <d p="12.5,5,25,16711680,0,0,0,0">hello &amp; world</d>
            <d p="3.0,1,25,16777215,0,0,0,0"><![CDATA[raw <tag> & text]]></d>
            <d p="4.0,4,25,255,0,0,0,0">with<span>nested</span></d>
            <d p="1.25,1,25,65280,0,0,0,0">first&#x20;item</d>
        </i>"#;
        let items = parse_danmaku_xml_str(xml).unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].time, 1.25);
        assert_eq!(items[0].color, "#00ff00");
        assert_eq!(items[0].text, "first item");
        assert_eq!(items[1].time, 3.0);
        assert_eq!(items[1].text, "raw <tag> & text");
        assert_eq!(items[2].time, 12.5);
        assert_eq!(items[2].mode, DanmakuMode::Top);
        assert_eq!(items[2].color, "#ff0000");
        assert_eq!(items[2].text, "hello & world");

        let soa = parse_danmaku_xml_soa(xml).unwrap();
        assert_eq!(soa.len(), 3);
        assert_eq!(soa.modes, vec![0, 0, 1]);
        assert_eq!(soa.colors, vec![0x00ff00, 0xffffff, 0xff0000]);
    }

    #[test]
    fn rejects_doctype_and_entity() {
        let evil = r#"<!DOCTYPE foo [<!ENTITY xxe "boom">]><i><d p="1,1,25,16777215">a</d></i>"#;
        assert!(matches!(
            parse_danmaku_xml_str(evil),
            Err(DanmakuParseError::UnsafeXmlDeclaration)
        ));
    }

    #[test]
    fn strips_illegal_xml_control_chars_and_rechecks() {
        let with_bs = "<i><d p=\"2,1,25,16777215\">ok\x08text</d></i>";
        let items = parse_danmaku_xml_str(with_bs).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].text, "oktext");

        let smuggled = "<!DOC\x08TYPE foo><i><d p=\"2,1,25,16777215\">x</d></i>";
        assert!(matches!(
            parse_danmaku_xml_str(smuggled),
            Err(DanmakuParseError::UnsafeXmlDeclaration)
        ));
    }

    #[test]
    fn recovers_after_unclosed_nested_tag_and_preserves_bare_ampersands() {
        let xml = r#"<i>
            <d p="1.0,1,25,16777215">a<br>b</d>
            <d p="2.0,1,25,16777215">Q&A &amp; R&B &nbsp;</d>
            <d p="-5.0,1,25,16777215">negative dropped</d>
        </i>"#;
        let items = parse_danmaku_xml_str(xml).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].time, 2.0);
        assert_eq!(items[0].text, "Q&A & R&B &nbsp;");

        let pi_ok =
            r#"<?pi <!DOCTYPE ignored?><i><d p="1,1,25,16777215" title="<!DOCTYPE">ok</d></i>"#;
        assert_eq!(parse_danmaku_xml_str(pi_ok).unwrap().len(), 1);
    }
}
