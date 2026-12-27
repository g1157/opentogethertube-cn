//! Bounded, streaming DASH (`.mpd`) metadata parser backed by `quick-xml`.
//!
//! Replaces Node's `saxes` parser while enforcing the exact security limits of
//! `server/services/parsing/dash-metadata.ts`:
//! - Max XML size: 2 MiB
//! - Max depth: 64
//! - Max elements: 20,000
//! - Max attributes per element: 64
//! - Max title text length: 8,192 chars
//! - Rejects `<!DOCTYPE` and validates the DASH MPD root & namespace.

use std::collections::HashMap;

use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const MAX_DASH_MANIFEST_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_DASH_XML_DEPTH: usize = 64;
pub const MAX_DASH_XML_ELEMENTS: usize = 20_000;
const MAX_ATTRIBUTES: usize = 64;
const MAX_TITLE_LENGTH: usize = 8192;
const DASH_NAMESPACE: &str = "urn:mpeg:DASH:schema:MPD:2011";

#[derive(Debug, Error)]
pub enum DashParseError {
    #[error("DASH manifest exceeds the size limit")]
    TooLarge,
    #[error("DASH document types are not supported")]
    DoctypeDisallowed,
    #[error("DASH XML exceeds the structure limit")]
    StructureLimit,
    #[error("DASH XML exceeds the attribute limit")]
    AttributeLimit,
    #[error("DASH title exceeds the text limit")]
    TitleTooLong,
    #[error("Expected a DASH MPD root")]
    InvalidRoot,
    #[error("Invalid DASH XML")]
    InvalidXml,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DashMetadata {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<String>,
    pub dynamic: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    pub top_bandwidth: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_resolution: Option<String>,
}

struct ElementFrame {
    local: String,
    ns_uri: String,
    namespaces: HashMap<String, String>,
    width: Option<u32>,
    height: Option<u32>,
    content_type: Option<String>,
    mime_type: Option<String>,
}

struct ActiveTitle {
    depth: usize,
    priority: u8,
    text: String,
}

fn parse_dimension(val: Option<&str>) -> Option<u32> {
    let raw = val?.trim();
    let parsed = raw.parse::<u32>().ok()?;
    (parsed > 0 && parsed <= 65_536).then_some(parsed)
}

fn split_qname(raw: &str) -> (Option<&str>, &str) {
    match raw.split_once(':') {
        Some((p, l)) => (Some(p), l),
        None => (None, raw),
    }
}

fn resolve_ns(
    stack: &[ElementFrame],
    current: &HashMap<String, String>,
    prefix: Option<&str>,
) -> String {
    let key = prefix.unwrap_or("");
    if let Some(uri) = current.get(key) {
        return uri.clone();
    }
    for frame in stack.iter().rev() {
        if let Some(uri) = frame.namespaces.get(key) {
            return uri.clone();
        }
    }
    String::new()
}

pub fn parse_dash_metadata(xml: &str) -> Result<DashMetadata, DashParseError> {
    if xml.len() > MAX_DASH_MANIFEST_BYTES {
        return Err(DashParseError::TooLarge);
    }

    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    reader.config_mut().check_end_names = true;

    let mut metadata = DashMetadata::default();
    let mut stack: Vec<ElementFrame> = Vec::with_capacity(16);
    let mut elements = 0usize;
    let mut root_seen = false;
    let mut root_ns = String::new();
    let mut title_priority = 0u8;
    let mut active_title: Option<ActiveTitle> = None;

    let handle_open = |e: &BytesStart<'_>,
                       is_empty: bool,
                       stack: &mut Vec<ElementFrame>,
                       elements: &mut usize,
                       root_seen: &mut bool,
                       root_ns: &mut String,
                       metadata: &mut DashMetadata,
                       title_priority: &mut u8,
                       active_title: &mut Option<ActiveTitle>|
     -> Result<(), DashParseError> {
        *elements += 1;
        if stack.len() >= MAX_DASH_XML_DEPTH || *elements > MAX_DASH_XML_ELEMENTS {
            return Err(DashParseError::StructureLimit);
        }

        let mut namespaces = HashMap::new();
        let mut attrs: HashMap<String, String> = HashMap::new();
        let mut attr_count = 0usize;

        for attr_res in e.attributes() {
            let attr = attr_res.map_err(|_| DashParseError::InvalidXml)?;
            attr_count += 1;
            if attr_count > MAX_ATTRIBUTES {
                return Err(DashParseError::AttributeLimit);
            }
            let key =
                std::str::from_utf8(attr.key.as_ref()).map_err(|_| DashParseError::InvalidXml)?;
            let val = attr
                .unescape_value()
                .map_err(|_| DashParseError::InvalidXml)?
                .into_owned();
            if key == "xmlns" {
                namespaces.insert(String::new(), val);
            } else if let Some(prefix) = key.strip_prefix("xmlns:") {
                namespaces.insert(prefix.to_owned(), val);
            } else if !key.contains(':') {
                attrs.insert(key.to_owned(), val);
            }
        }

        let name_ref = e.name();
        let qname =
            std::str::from_utf8(name_ref.as_ref()).map_err(|_| DashParseError::InvalidXml)?;
        let (prefix, local) = split_qname(qname);
        let ns_uri = resolve_ns(stack, &namespaces, prefix);

        if stack.is_empty() {
            if *root_seen
                || local != "MPD"
                || (!ns_uri.is_empty() && !ns_uri.eq_ignore_ascii_case(DASH_NAMESPACE))
            {
                return Err(DashParseError::InvalidRoot);
            }
            *root_seen = true;
            *root_ns = ns_uri.clone();
            metadata.duration = attrs.get("mediaPresentationDuration").cloned();
            metadata.dynamic = attrs.get("type").map(String::as_str) == Some("dynamic");
        }

        let parent = stack.last();
        let frame = ElementFrame {
            local: local.to_owned(),
            ns_uri: ns_uri.clone(),
            namespaces,
            width: parse_dimension(attrs.get("width").map(String::as_str))
                .or_else(|| parent.and_then(|p| p.width)),
            height: parse_dimension(attrs.get("height").map(String::as_str))
                .or_else(|| parent.and_then(|p| p.height)),
            content_type: attrs
                .get("contentType")
                .cloned()
                .or_else(|| parent.and_then(|p| p.content_type.clone())),
            mime_type: attrs
                .get("mimeType")
                .cloned()
                .or_else(|| parent.and_then(|p| p.mime_type.clone())),
        };

        let in_dash_ns = frame.ns_uri == *root_ns;
        let is_non_video_content = frame
            .content_type
            .as_deref()
            .is_some_and(|ct| !ct.eq_ignore_ascii_case("video"));
        let is_non_video_mime = frame
            .mime_type
            .as_deref()
            .map(|m| m.trim().to_ascii_lowercase())
            .is_some_and(|m| {
                m.starts_with("audio/")
                    || m.starts_with("text/")
                    || m.starts_with("image/")
                    || m == "application/ttml+xml"
                    || m == "application/mp4"
                        && frame
                            .content_type
                            .as_deref()
                            .is_some_and(|ct| ct.eq_ignore_ascii_case("text"))
            });
        if in_dash_ns
            && frame.local == "Representation"
            && stack.len() == 3
            && parent.is_some_and(|p| p.local == "AdaptationSet" && p.ns_uri == frame.ns_uri)
            && stack[1].local == "Period"
            && stack[1].ns_uri == frame.ns_uri
            && !is_non_video_content
            && !is_non_video_mime
        {
            if let (Some(w), Some(h)) = (frame.width, frame.height) {
                if metadata.width.is_none_or(|cur| w > cur) {
                    metadata.width = Some(w);
                    metadata.height = Some(h);
                }
            }
            if let Some(bw) = attrs
                .get("bandwidth")
                .and_then(|s| s.trim().parse::<u64>().ok())
            {
                if bw > metadata.top_bandwidth {
                    metadata.top_bandwidth = bw;
                    metadata.top_resolution = match (frame.width, frame.height) {
                        (Some(w), Some(h)) => Some(format!("{w}x{h}")),
                        _ => None,
                    };
                }
            }
        }

        if !is_empty
            && in_dash_ns
            && frame.local == "Title"
            && parent.is_some_and(|p| p.ns_uri == frame.ns_uri)
        {
            let priority = match (parent.map(|p| p.local.as_str()), stack.len()) {
                (Some("ProgramInformation"), 2) => 2,
                (Some("Representation"), 4) => 1,
                _ => 0,
            };
            if priority > *title_priority {
                *active_title = Some(ActiveTitle {
                    depth: stack.len() + 1,
                    priority,
                    text: String::new(),
                });
            }
        }

        if !is_empty {
            stack.push(frame);
        }
        Ok(())
    };

    loop {
        match reader.read_event() {
            Ok(Event::DocType(_)) => return Err(DashParseError::DoctypeDisallowed),
            Ok(Event::Start(e)) => {
                handle_open(
                    &e,
                    false,
                    &mut stack,
                    &mut elements,
                    &mut root_seen,
                    &mut root_ns,
                    &mut metadata,
                    &mut title_priority,
                    &mut active_title,
                )?;
            }
            Ok(Event::Empty(e)) => {
                handle_open(
                    &e,
                    true,
                    &mut stack,
                    &mut elements,
                    &mut root_seen,
                    &mut root_ns,
                    &mut metadata,
                    &mut title_priority,
                    &mut active_title,
                )?;
            }
            Ok(Event::Text(e)) => {
                if let Some(ref mut title) = active_title {
                    if stack.len() == title.depth {
                        let part = e.unescape().map_err(|_| DashParseError::InvalidXml)?;
                        if title.text.len() + part.len() > MAX_TITLE_LENGTH {
                            return Err(DashParseError::TitleTooLong);
                        }
                        title.text.push_str(&part);
                    }
                }
            }
            Ok(Event::CData(e)) => {
                if let Some(ref mut title) = active_title {
                    if stack.len() == title.depth {
                        let part = std::str::from_utf8(e.as_ref())
                            .map_err(|_| DashParseError::InvalidXml)?;
                        if title.text.len() + part.len() > MAX_TITLE_LENGTH {
                            return Err(DashParseError::TitleTooLong);
                        }
                        title.text.push_str(part);
                    }
                }
            }
            Ok(Event::End(_)) => {
                let current_depth = stack.len();
                stack.pop();
                if let Some(title) = active_title.as_ref() {
                    if title.depth == current_depth {
                        let completed = active_title.take().unwrap();
                        let trimmed = completed.text.trim();
                        if !trimmed.is_empty() {
                            metadata.title = Some(trimmed.to_owned());
                            title_priority = completed.priority;
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => return Err(DashParseError::InvalidXml),
        }
    }

    if !root_seen {
        return Err(DashParseError::InvalidRoot);
    }
    if !stack.is_empty() {
        return Err(DashParseError::InvalidXml);
    }

    Ok(metadata)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_mpd_metadata_and_rejects_doctype() {
        let mpd = r#"<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:DASH:schema:MPD:2011" type="static" mediaPresentationDuration="PT120.5S">
  <ProgramInformation><Title>Cinema Stream</Title></ProgramInformation>
  <Period>
    <AdaptationSet mimeType="video/mp4">
      <Representation bandwidth="1500000" width="1280" height="720"/>
      <Representation bandwidth="4500000" width="1920" height="1080"/>
    </AdaptationSet>
    <AdaptationSet contentType="audio">
      <Representation bandwidth="9999999" width="9999" height="9999"/>
    </AdaptationSet>
  </Period>
</MPD>"#;
        let meta = parse_dash_metadata(mpd).unwrap();
        assert_eq!(meta.duration.as_deref(), Some("PT120.5S"));
        assert!(!meta.dynamic);
        assert_eq!(meta.title.as_deref(), Some("Cinema Stream"));
        assert_eq!(meta.width, Some(1920));
        assert_eq!(meta.height, Some(1080));
        assert_eq!(meta.top_bandwidth, 4_500_000);
        assert_eq!(meta.top_resolution.as_deref(), Some("1920x1080"));

        let evil = r#"<!DOCTYPE MPD><MPD/>"#;
        assert!(matches!(
            parse_dash_metadata(evil),
            Err(DashParseError::DoctypeDisallowed)
        ));
    }

    #[test]
    fn accepts_iso_lowercase_namespace_and_rejects_unclosed_xml() {
        let mpd = r#"<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" mediaPresentationDuration="PT60S">
  <Period>
    <AdaptationSet mimeType="video/mp4">
      <Representation bandwidth="2000000" width="1280" height="720"/>
    </AdaptationSet>
    <AdaptationSet mimeType="text/vtt">
      <Representation bandwidth="9999999" width="9999" height="9999"/>
    </AdaptationSet>
  </Period>
</MPD>"#;
        let meta = parse_dash_metadata(mpd).unwrap();
        assert_eq!(meta.duration.as_deref(), Some("PT60S"));
        assert_eq!(meta.width, Some(1280));
        assert_eq!(meta.top_bandwidth, 2_000_000);

        let truncated = r#"<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><Period>"#;
        assert!(matches!(
            parse_dash_metadata(truncated),
            Err(DashParseError::InvalidXml)
        ));
    }
}
