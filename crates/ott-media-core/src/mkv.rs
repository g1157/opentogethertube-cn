//! Lightweight zero-decode EBML / Matroska (MKV) & WebM header parser.
//!
//! Extracts DocType (`matroska` / `webm`), Segment Info (`TimestampScale`, `Duration`, `Title`),
//! and Track entries (`TrackNumber`, `TrackType`, `CodecID`, `FlagDefault`, `PixelWidth/Height`,
//! `Channels`) directly from the leading bytes or `SeekHead`-referenced metadata blocks.

use crate::{ByteRangeHint, ContainerMetadata, ParseStep, ProbedStreamInfo};

const EBML_MAGIC: [u8; 4] = [0x1A, 0x45, 0xDF, 0xA3];
const ID_EBML: u32 = 0x1A45_DFA3;
const ID_DOC_TYPE: u32 = 0x4282;
const ID_SEGMENT: u32 = 0x1853_8067;
const ID_SEEK_HEAD: u32 = 0x114D_9B74;
const ID_SEEK: u32 = 0x4DBB;
const ID_SEEK_ID: u32 = 0x53AB;
const ID_SEEK_POSITION: u32 = 0x53AC;
const ID_INFO: u32 = 0x1549_A966;
const ID_TIMESTAMP_SCALE: u32 = 0x002A_D7B1;
const ID_DURATION: u32 = 0x4489;
const ID_TITLE: u32 = 0x7BA9;
const ID_TRACKS: u32 = 0x1654_AE6B;
const ID_TRACK_ENTRY: u32 = 0xAE;
const ID_TRACK_NUMBER: u32 = 0xD7;
const ID_TRACK_TYPE: u32 = 0x83;
const ID_FLAG_DEFAULT: u32 = 0x88;
const ID_CODEC_ID: u32 = 0x86;
const ID_VIDEO: u32 = 0xE0;
const ID_PIXEL_WIDTH: u32 = 0xB0;
const ID_PIXEL_HEIGHT: u32 = 0xBA;
const ID_AUDIO: u32 = 0xE1;
const ID_CHANNELS: u32 = 0x9F;
const ID_CLUSTER: u32 = 0x1F43_B675;

fn read_vint_id(buf: &[u8], pos: usize) -> Option<(u32, usize)> {
    let first = *buf.get(pos)?;
    if first == 0 {
        return None;
    }
    let len = first.leading_zeros() as usize + 1;
    if len > 4 || pos + len > buf.len() {
        return None;
    }
    let mut val = 0u32;
    for i in 0..len {
        val = (val << 8) | u32::from(buf[pos + i]);
    }
    Some((val, len))
}

fn read_vint_size(buf: &[u8], pos: usize) -> Option<(Option<u64>, usize)> {
    let first = *buf.get(pos)?;
    if first == 0 {
        return None;
    }
    let len = first.leading_zeros() as usize + 1;
    if len > 8 || pos + len > buf.len() {
        return None;
    }
    let mask = if len == 8 {
        0u8
    } else {
        (1u8 << (8 - len)) - 1
    };
    let mut val = u64::from(first & mask);
    let mut all_ones = (first & mask) == mask;
    for i in 1..len {
        let b = buf[pos + i];
        val = (val << 8) | u64::from(b);
        if b != 0xFF {
            all_ones = false;
        }
    }
    Some((if all_ones { None } else { Some(val) }, len))
}

fn read_uint(slice: &[u8]) -> u64 {
    let mut v = 0u64;
    for &b in slice.iter().take(8) {
        v = (v << 8) | u64::from(b);
    }
    v
}

fn read_float(slice: &[u8]) -> Option<f64> {
    match slice.len() {
        4 => Some(f64::from(f32::from_be_bytes(slice.try_into().ok()?))),
        8 => Some(f64::from_be_bytes(slice.try_into().ok()?)),
        _ => None,
    }
}

pub fn parse_mkv_prefix(prefix: &[u8], total_file_size: Option<u64>) -> ParseStep {
    if prefix.len() < 12 || prefix[..4] != EBML_MAGIC {
        return ParseStep::NotRecognized;
    }

    let mut pos = 0usize;
    let mut doc_type = String::from("matroska");

    // 1. Parse EBML header
    let Some((id, id_len)) = read_vint_id(prefix, pos) else {
        return ParseStep::NotRecognized;
    };
    if id != ID_EBML {
        return ParseStep::NotRecognized;
    }
    pos += id_len;
    let Some((Some(ebml_size), sz_len)) = read_vint_size(prefix, pos) else {
        return ParseStep::NotRecognized;
    };
    pos += sz_len;
    let ebml_end = usize::try_from(ebml_size)
        .ok()
        .and_then(|sz| pos.checked_add(sz))
        .unwrap_or(prefix.len())
        .min(prefix.len());
    parse_ebml_header(&prefix[pos..ebml_end], &mut doc_type);
    pos = ebml_end;

    // 2. Enter Segment
    if pos + 4 >= prefix.len() {
        return ParseStep::NotRecognized;
    }
    let Some((seg_id, seg_id_len)) = read_vint_id(prefix, pos) else {
        return ParseStep::NotRecognized;
    };
    if seg_id != ID_SEGMENT {
        return ParseStep::NotRecognized;
    }
    pos += seg_id_len;
    let Some((_seg_size, seg_sz_len)) = read_vint_size(prefix, pos) else {
        return ParseStep::NotRecognized;
    };
    pos += seg_sz_len;
    let segment_data_offset = Some(pos as u64);

    let mut timestamp_scale: u64 = 1_000_000;
    let mut raw_duration: Option<f64> = None;
    let mut title: Option<String> = None;
    let mut streams: Vec<ProbedStreamInfo> = Vec::new();
    let mut seek_info_pos: Option<u64> = None;
    let mut seek_tracks_pos: Option<u64> = None;

    while pos + 2 <= prefix.len() {
        let Some((el_id, el_id_len)) = read_vint_id(prefix, pos) else {
            break;
        };
        if el_id == ID_CLUSTER {
            break;
        }
        let Some((size_opt, el_sz_len)) = read_vint_size(prefix, pos + el_id_len) else {
            break;
        };
        let body_start = pos + el_id_len + el_sz_len;
        let Some(el_size) = size_opt else {
            break;
        };
        let body_end_u64 = (body_start as u64).saturating_add(el_size);
        if body_end_u64 > prefix.len() as u64 {
            // An Info or Tracks element straddles the prefix boundary; fetch a larger window.
            if matches!(el_id, ID_INFO | ID_TRACKS | ID_SEEK_HEAD) && el_size <= 2 * 1024 * 1024 {
                return ParseStep::NeedRange(ByteRangeHint {
                    offset: pos as u64,
                    length: (el_id_len as u64 + el_sz_len as u64 + el_size).min(2 * 1024 * 1024),
                });
            }
            break;
        }
        let body = &prefix[body_start..body_end_u64 as usize];
        match el_id {
            ID_SEEK_HEAD => parse_seek_head(body, &mut seek_info_pos, &mut seek_tracks_pos),
            ID_INFO => parse_info(body, &mut timestamp_scale, &mut raw_duration, &mut title),
            ID_TRACKS => parse_tracks(body, &mut streams),
            _ => {}
        }
        pos = body_end_u64 as usize;
    }

    // If Info or Tracks were deferred to the tail via SeekHead, request that range.
    if streams.is_empty() || raw_duration.is_none() {
        if let Some(seg_off) = segment_data_offset {
            let target_rel = if streams.is_empty() {
                seek_tracks_pos.or(seek_info_pos)
            } else {
                seek_info_pos
            };
            if let Some(rel) = target_rel {
                let abs = seg_off.saturating_add(rel);
                let in_bounds = total_file_size.is_none_or(|t| abs < t);
                if abs >= prefix.len() as u64 && in_bounds {
                    let len = total_file_size
                        .map(|t| t.saturating_sub(abs).min(256 * 1024))
                        .unwrap_or(128 * 1024)
                        .max(1);
                    return ParseStep::NeedRange(ByteRangeHint {
                        offset: abs,
                        length: len,
                    });
                }
            }
        }
    }

    if streams.is_empty() && raw_duration.is_none() {
        return ParseStep::NotRecognized;
    }

    let duration = raw_duration
        .map(|d| d * (timestamp_scale as f64) / 1_000_000_000.0)
        .filter(|d| d.is_finite() && *d > 0.0);

    ParseStep::Parsed(build_mkv_metadata(&doc_type, duration, title, streams))
}

/// Parses an additional chunk fetched at a `SeekHead` offset and merges it with any prefix metadata.
pub fn parse_mkv_extra_chunk(
    prefix: &[u8],
    extra: &[u8],
    _total_file_size: Option<u64>,
) -> Option<ContainerMetadata> {
    if prefix.len() < 12 || prefix[..4] != EBML_MAGIC {
        return None;
    }
    let mut doc_type = String::from("matroska");
    let (_, id_len) = read_vint_id(prefix, 0)?;
    let (Some(ebml_size), sz_len) = read_vint_size(prefix, id_len)? else {
        return None;
    };
    let ebml_start = id_len + sz_len;
    let ebml_end = usize::try_from(ebml_size)
        .ok()
        .and_then(|sz| ebml_start.checked_add(sz))
        .unwrap_or(prefix.len())
        .min(prefix.len());
    parse_ebml_header(&prefix[ebml_start..ebml_end], &mut doc_type);

    let mut timestamp_scale: u64 = 1_000_000;
    let mut raw_duration: Option<f64> = None;
    let mut title: Option<String> = None;
    let mut streams: Vec<ProbedStreamInfo> = Vec::new();

    // First extract any Info/Tracks already present in the leading prefix so merging never loses them.
    let mut p = ebml_end;
    if p + 4 < prefix.len() {
        if let Some((seg_id, seg_id_len)) = read_vint_id(prefix, p) {
            if seg_id == ID_SEGMENT {
                if let Some((_, seg_sz_len)) = read_vint_size(prefix, p + seg_id_len) {
                    p += seg_id_len + seg_sz_len;
                    while p + 2 <= prefix.len() {
                        let Some((el_id, el_id_len)) = read_vint_id(prefix, p) else {
                            break;
                        };
                        if el_id == ID_CLUSTER {
                            break;
                        }
                        let Some((Some(el_size), el_sz_len)) =
                            read_vint_size(prefix, p + el_id_len)
                        else {
                            break;
                        };
                        let body_start = p + el_id_len + el_sz_len;
                        let body_end = (body_start as u64).saturating_add(el_size);
                        if body_end > prefix.len() as u64 {
                            break;
                        }
                        let body = &prefix[body_start..body_end as usize];
                        match el_id {
                            ID_INFO => parse_info(
                                body,
                                &mut timestamp_scale,
                                &mut raw_duration,
                                &mut title,
                            ),
                            ID_TRACKS => parse_tracks(body, &mut streams),
                            _ => {}
                        }
                        p = body_end as usize;
                    }
                }
            }
        }
    }

    // Scan extra chunk for top-level Info / Tracks elements and fill in missing pieces.
    let mut pos = 0usize;
    while pos + 2 <= extra.len() {
        let Some((el_id, el_id_len)) = read_vint_id(extra, pos) else {
            break;
        };
        let Some((Some(el_size), el_sz_len)) = read_vint_size(extra, pos + el_id_len) else {
            break;
        };
        let body_start = pos + el_id_len + el_sz_len;
        let body_end = (body_start as u64).saturating_add(el_size);
        if body_end > extra.len() as u64 {
            break;
        }
        let body = &extra[body_start..body_end as usize];
        match el_id {
            ID_INFO => parse_info(body, &mut timestamp_scale, &mut raw_duration, &mut title),
            ID_TRACKS if streams.is_empty() => parse_tracks(body, &mut streams),
            _ => {}
        }
        pos = body_end as usize;
    }

    if streams.is_empty() && raw_duration.is_none() {
        return None;
    }

    let duration = raw_duration
        .map(|d| d * (timestamp_scale as f64) / 1_000_000_000.0)
        .filter(|d| d.is_finite() && *d > 0.0);

    Some(build_mkv_metadata(&doc_type, duration, title, streams))
}

fn build_mkv_metadata(
    doc_type: &str,
    duration: Option<f64>,
    title: Option<String>,
    streams: Vec<ProbedStreamInfo>,
) -> ContainerMetadata {
    let is_webm = doc_type.eq_ignore_ascii_case("webm");
    let has_video = streams
        .iter()
        .any(|s| s.codec_type == "video" && !s.attached_pic);
    let has_audio = streams.iter().any(|s| s.codec_type == "audio");
    let mime = if is_webm {
        if has_audio && !has_video {
            "audio/webm"
        } else {
            "video/webm"
        }
    } else {
        "video/x-matroska"
    };
    ContainerMetadata {
        demuxer: "matroska".to_owned(),
        format_name: "matroska,webm".to_owned(),
        mime: Some(mime.to_owned()),
        duration,
        title,
        streams,
    }
}

fn parse_ebml_header(body: &[u8], doc_type: &mut String) {
    let mut pos = 0usize;
    while pos + 2 <= body.len() {
        let Some((id, id_len)) = read_vint_id(body, pos) else {
            break;
        };
        let Some((Some(sz), sz_len)) = read_vint_size(body, pos + id_len) else {
            break;
        };
        let start = pos + id_len + sz_len;
        let end = usize::try_from(sz)
            .ok()
            .and_then(|s| start.checked_add(s))
            .unwrap_or(body.len())
            .min(body.len());
        if id == ID_DOC_TYPE {
            if let Ok(s) = std::str::from_utf8(&body[start..end]) {
                let clean = s.trim_end_matches('\0').trim();
                if !clean.is_empty() {
                    *doc_type = clean.to_ascii_lowercase();
                }
            }
        }
        pos = end;
    }
}

fn parse_seek_head(
    body: &[u8],
    seek_info_pos: &mut Option<u64>,
    seek_tracks_pos: &mut Option<u64>,
) {
    let mut pos = 0usize;
    while pos + 2 <= body.len() {
        let Some((id, id_len)) = read_vint_id(body, pos) else {
            break;
        };
        let Some((Some(sz), sz_len)) = read_vint_size(body, pos + id_len) else {
            break;
        };
        let start = pos + id_len + sz_len;
        let end = usize::try_from(sz)
            .ok()
            .and_then(|s| start.checked_add(s))
            .unwrap_or(body.len())
            .min(body.len());
        if id == ID_SEEK {
            let mut target_id: Option<u32> = None;
            let mut target_pos: Option<u64> = None;
            let mut inner = start;
            while inner + 2 < end {
                let Some((sub_id, sub_id_len)) = read_vint_id(body, inner) else {
                    break;
                };
                let Some((Some(sub_sz), sub_sz_len)) = read_vint_size(body, inner + sub_id_len)
                else {
                    break;
                };
                let sub_start = inner + sub_id_len + sub_sz_len;
                let sub_end = (sub_start + sub_sz as usize).min(end);
                match sub_id {
                    ID_SEEK_ID => target_id = Some(read_uint(&body[sub_start..sub_end]) as u32),
                    ID_SEEK_POSITION => target_pos = Some(read_uint(&body[sub_start..sub_end])),
                    _ => {}
                }
                inner = sub_end;
            }
            if let (Some(tid), Some(seek_pos)) = (target_id, target_pos) {
                if tid == ID_INFO {
                    *seek_info_pos = Some(seek_pos);
                } else if tid == ID_TRACKS {
                    *seek_tracks_pos = Some(seek_pos);
                }
            }
        }
        pos = end;
    }
}

fn parse_info(
    body: &[u8],
    timestamp_scale: &mut u64,
    raw_duration: &mut Option<f64>,
    title: &mut Option<String>,
) {
    let mut pos = 0usize;
    while pos + 2 <= body.len() {
        let Some((id, id_len)) = read_vint_id(body, pos) else {
            break;
        };
        let Some((Some(sz), sz_len)) = read_vint_size(body, pos + id_len) else {
            break;
        };
        let start = pos + id_len + sz_len;
        let end = usize::try_from(sz)
            .ok()
            .and_then(|s| start.checked_add(s))
            .unwrap_or(body.len())
            .min(body.len());
        match id {
            ID_TIMESTAMP_SCALE => {
                let scale = read_uint(&body[start..end]);
                if scale > 0 {
                    *timestamp_scale = scale;
                }
            }
            ID_DURATION => {
                *raw_duration = read_float(&body[start..end]);
            }
            ID_TITLE => {
                if let Ok(s) = std::str::from_utf8(&body[start..end]) {
                    let clean = s.trim();
                    if !clean.is_empty() {
                        *title = Some(clean.to_owned());
                    }
                }
            }
            _ => {}
        }
        pos = end;
    }
}

fn parse_tracks(body: &[u8], streams: &mut Vec<ProbedStreamInfo>) {
    let mut pos = 0usize;
    let mut idx = streams.len() as u32;
    while pos + 2 < body.len() {
        let Some((id, id_len)) = read_vint_id(body, pos) else {
            break;
        };
        let Some((Some(sz), sz_len)) = read_vint_size(body, pos + id_len) else {
            break;
        };
        let start = pos + id_len + sz_len;
        let end = (start + sz as usize).min(body.len());
        if id == ID_TRACK_ENTRY {
            if let Some(entry) = parse_track_entry(&body[start..end], idx) {
                streams.push(entry);
                idx += 1;
            }
        }
        pos = end;
    }
}

fn parse_track_entry(body: &[u8], fallback_index: u32) -> Option<ProbedStreamInfo> {
    let mut _track_number: Option<u32> = None;
    let mut track_type: Option<u64> = None;
    let mut flag_default = true;
    let mut codec_id = String::new();
    let mut width = None;
    let mut height = None;
    let mut channels = None;

    let mut pos = 0usize;
    while pos + 2 <= body.len() {
        let Some((id, id_len)) = read_vint_id(body, pos) else {
            break;
        };
        let Some((Some(sz), sz_len)) = read_vint_size(body, pos + id_len) else {
            break;
        };
        let start = pos + id_len + sz_len;
        let end = usize::try_from(sz)
            .ok()
            .and_then(|s| start.checked_add(s))
            .unwrap_or(body.len())
            .min(body.len());
        let slice = &body[start..end];
        match id {
            ID_TRACK_NUMBER => _track_number = Some(read_uint(slice) as u32),
            ID_TRACK_TYPE => track_type = Some(read_uint(slice)),
            ID_FLAG_DEFAULT => flag_default = read_uint(slice) != 0,
            ID_CODEC_ID => {
                if let Ok(s) = std::str::from_utf8(slice) {
                    codec_id = s.trim_end_matches('\0').to_owned();
                }
            }
            ID_VIDEO => parse_video_settings(slice, &mut width, &mut height),
            ID_AUDIO => parse_audio_settings(slice, &mut channels),
            _ => {}
        }
        pos = end;
    }

    let codec_type = match track_type? {
        1 => "video",
        2 => "audio",
        17 => "subtitle",
        _ => return None,
    };

    Some(ProbedStreamInfo {
        index: fallback_index,
        codec_type: codec_type.to_owned(),
        codec_name: map_mkv_codec(&codec_id).to_owned(),
        pix_fmt: None,
        width,
        height,
        channels,
        duration: None,
        is_default: flag_default,
        attached_pic: false,
    })
}

fn parse_video_settings(body: &[u8], width: &mut Option<u32>, height: &mut Option<u32>) {
    let mut pos = 0usize;
    while pos + 2 <= body.len() {
        let Some((id, id_len)) = read_vint_id(body, pos) else {
            break;
        };
        let Some((Some(sz), sz_len)) = read_vint_size(body, pos + id_len) else {
            break;
        };
        let start = pos + id_len + sz_len;
        let end = usize::try_from(sz)
            .ok()
            .and_then(|s| start.checked_add(s))
            .unwrap_or(body.len())
            .min(body.len());
        match id {
            ID_PIXEL_WIDTH => *width = Some(read_uint(&body[start..end]) as u32),
            ID_PIXEL_HEIGHT => *height = Some(read_uint(&body[start..end]) as u32),
            _ => {}
        }
        pos = end;
    }
}

fn parse_audio_settings(body: &[u8], channels: &mut Option<u32>) {
    let mut pos = 0usize;
    while pos + 2 <= body.len() {
        let Some((id, id_len)) = read_vint_id(body, pos) else {
            break;
        };
        let Some((Some(sz), sz_len)) = read_vint_size(body, pos + id_len) else {
            break;
        };
        let start = pos + id_len + sz_len;
        let end = usize::try_from(sz)
            .ok()
            .and_then(|s| start.checked_add(s))
            .unwrap_or(body.len())
            .min(body.len());
        if id == ID_CHANNELS {
            *channels = Some(read_uint(&body[start..end]) as u32);
        }
        pos = end;
    }
}

fn map_mkv_codec(codec_id: &str) -> &'static str {
    match codec_id {
        "V_MPEG4/ISO/AVC" => "h264",
        "V_MPEGH/ISO/HEVC" => "hevc",
        "V_VP8" => "vp8",
        "V_VP9" => "vp9",
        "V_AV1" => "av1",
        "A_AAC" | "A_AAC/MPEG2/LC" | "A_AAC/MPEG4/LC" => "aac",
        "A_OPUS" => "opus",
        "A_VORBIS" => "vorbis",
        "A_AC3" => "ac3",
        "A_EAC3" => "eac3",
        "A_DTS" => "dts",
        "A_FLAC" => "flac",
        "A_MPEG/L3" => "mp3",
        "A_TRUEHD" => "truehd",
        s if s.starts_with("A_AAC") => "aac",
        s if s.starts_with("A_PCM") => "pcm",
        s if s.starts_with("S_") => "subtitle",
        _ => "unknown",
    }
}
