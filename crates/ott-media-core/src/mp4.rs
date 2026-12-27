//! Fast, zero-allocation ISO BMFF (MP4 / MOV / M4V / M4A) header and `moov` parser.
//!
//! Handles both fast-start (`moov` at head) and tail-indexed (`moov` after huge `mdat`) files
//! by returning an exact `ByteRangeHint` to jump directly over `mdat` with a single HTTP Range.

use crate::{ByteRangeHint, ContainerMetadata, ParseStep, ProbedStreamInfo};

const MAX_MOOV_BYTES: u64 = 16 * 1024 * 1024;
const DEFAULT_TAIL_READ: u64 = 256 * 1024;

fn read_u16_be(buf: &[u8], off: usize) -> Option<u16> {
    let slice: [u8; 2] = buf.get(off..off + 2)?.try_into().ok()?;
    Some(u16::from_be_bytes(slice))
}

fn read_u32_be(buf: &[u8], off: usize) -> Option<u32> {
    let slice: [u8; 4] = buf.get(off..off + 4)?.try_into().ok()?;
    Some(u32::from_be_bytes(slice))
}

fn read_u64_be(buf: &[u8], off: usize) -> Option<u64> {
    let slice: [u8; 8] = buf.get(off..off + 8)?.try_into().ok()?;
    Some(u64::from_be_bytes(slice))
}

#[derive(Debug, Clone, Copy)]
struct BoxHeader {
    kind: [u8; 4],
    header_len: u64,
    total_len: u64, // 0 means "until EOF"
}

fn next_box_slice(buf: &[u8], off: usize) -> Option<([u8; 4], &[u8], usize)> {
    let hdr = read_box_header(buf, off)?;
    let body_start = off.checked_add(usize::try_from(hdr.header_len).ok()?)?;
    if body_start > buf.len() {
        return None;
    }
    let end = if hdr.total_len == 0 {
        buf.len()
    } else {
        usize::try_from(hdr.total_len)
            .ok()
            .and_then(|len| off.checked_add(len))
            .unwrap_or(buf.len())
            .min(buf.len())
    };
    if end < body_start {
        return None;
    }
    Some((hdr.kind, &buf[body_start..end], end))
}

fn read_box_header(buf: &[u8], off: usize) -> Option<BoxHeader> {
    let size32 = read_u32_be(buf, off)?;
    let kind: [u8; 4] = buf.get(off + 4..off + 8)?.try_into().ok()?;
    if size32 == 1 {
        let size64 = read_u64_be(buf, off + 8)?;
        if size64 < 16 {
            return None;
        }
        Some(BoxHeader {
            kind,
            header_len: 16,
            total_len: size64,
        })
    } else if size32 == 0 {
        Some(BoxHeader {
            kind,
            header_len: 8,
            total_len: 0,
        })
    } else if size32 >= 8 {
        Some(BoxHeader {
            kind,
            header_len: 8,
            total_len: u64::from(size32),
        })
    } else {
        None
    }
}

/// Inspects the leading bytes of a suspected MP4/MOV file.
pub fn parse_mp4_prefix(prefix: &[u8], total_file_size: Option<u64>) -> ParseStep {
    if prefix.len() < 12 {
        return ParseStep::NotRecognized;
    }

    let first = match read_box_header(prefix, 0) {
        Some(h) => h,
        None => return ParseStep::NotRecognized,
    };

    // Valid ISO BMFF files normally start with `ftyp`, `moov`, `mdat`, `free`, `wide`, `skip`, or `styp`.
    let looks_like_bmff = matches!(
        &first.kind,
        b"ftyp" | b"styp" | b"moov" | b"mdat" | b"free" | b"wide" | b"skip" | b"pdin"
    );
    if !looks_like_bmff {
        return ParseStep::NotRecognized;
    }

    let mut is_quicktime = false;
    let mut is_audio_brand = false;
    let mut recognized_ftyp = false;
    let mut off: u64 = 0;

    while (off as usize) + 8 <= prefix.len() {
        let off_usize = match usize::try_from(off) {
            Ok(v) => v,
            Err(_) => break,
        };
        let Some(hdr) = read_box_header(prefix, off_usize) else {
            break;
        };

        if &hdr.kind == b"ftyp" {
            recognized_ftyp = true;
            if let Some((_, ftyp_body, _)) = next_box_slice(prefix, off_usize) {
                if let Some(brand) = ftyp_body.get(0..4) {
                    if brand == b"qt  " {
                        is_quicktime = true;
                    } else if brand == b"M4A " || brand == b"M4B " {
                        is_audio_brand = true;
                    }
                }
            }
        } else if &hdr.kind == b"moov" {
            let body_start_u64 = off.saturating_add(hdr.header_len);
            let box_end = if hdr.total_len == 0 {
                total_file_size
                    .filter(|&total| total >= body_start_u64)
                    .unwrap_or(prefix.len() as u64)
            } else {
                off.saturating_add(hdr.total_len)
            };
            if box_end >= body_start_u64 && box_end <= prefix.len() as u64 {
                let body = &prefix[body_start_u64 as usize..box_end as usize];
                if let Some(meta) = parse_moov_body(body, is_quicktime, is_audio_brand) {
                    return ParseStep::Parsed(meta);
                }
                return ParseStep::NotRecognized;
            }
            if box_end < body_start_u64 {
                return ParseStep::NotRecognized;
            }
            // `moov` starts inside the prefix but extends beyond it.
            let needed = (box_end - off).min(MAX_MOOV_BYTES);
            return ParseStep::NeedRange(ByteRangeHint {
                offset: off,
                length: needed,
            });
        }

        if hdr.total_len == 0 {
            break;
        }
        let next_off = off.saturating_add(hdr.total_len);
        if next_off <= off {
            break;
        }
        if next_off as usize >= prefix.len() {
            // The next top-level box starts after our prefix (e.g., right after a giant `mdat`).
            if recognized_ftyp || &hdr.kind == b"mdat" || &hdr.kind == b"free" {
                let hint_len = match total_file_size {
                    Some(total) if total > next_off => {
                        (total - next_off).clamp(16 * 1024, MAX_MOOV_BYTES)
                    }
                    _ => DEFAULT_TAIL_READ,
                };
                return ParseStep::NeedRange(ByteRangeHint {
                    offset: next_off,
                    length: hint_len,
                });
            }
            break;
        }
        off = next_off;
    }

    if recognized_ftyp {
        if let Some(total) = total_file_size {
            if total > prefix.len() as u64 {
                let tail_len = total.min(DEFAULT_TAIL_READ);
                return ParseStep::NeedRange(ByteRangeHint {
                    offset: total.saturating_sub(tail_len),
                    length: tail_len,
                });
            }
        }
    }

    ParseStep::NotRecognized
}

/// Parses a fetched chunk that should begin at (or contain) a `moov` box.
pub fn parse_mp4_moov_chunk(
    chunk: &[u8],
    chunk_offset: u64,
    total_file_size: Option<u64>,
    is_quicktime: bool,
) -> ParseStep {
    let mut off: usize = 0;
    while off + 8 <= chunk.len() {
        let Some(hdr) = read_box_header(chunk, off) else {
            break;
        };
        if &hdr.kind == b"moov" {
            let body_start_u64 = (off as u64).saturating_add(hdr.header_len);
            let box_end = if hdr.total_len == 0 {
                chunk.len() as u64
            } else {
                (off as u64).saturating_add(hdr.total_len)
            };
            if box_end >= body_start_u64 && box_end <= chunk.len() as u64 {
                let body = &chunk[body_start_u64 as usize..box_end as usize];
                if let Some(meta) = parse_moov_body(body, is_quicktime, false) {
                    return ParseStep::Parsed(meta);
                }
                return ParseStep::NotRecognized;
            }
            if box_end < body_start_u64 {
                return ParseStep::NotRecognized;
            }
            // Need the rest of the `moov` box.
            let abs_off = chunk_offset.saturating_add(off as u64);
            let needed = hdr.total_len.min(MAX_MOOV_BYTES);
            return ParseStep::NeedRange(ByteRangeHint {
                offset: abs_off,
                length: needed,
            });
        }
        if hdr.total_len == 0 {
            break;
        }
        let next = (off as u64).saturating_add(hdr.total_len);
        if next >= chunk.len() as u64 {
            let abs_next = chunk_offset.saturating_add(next);
            if let Some(total) = total_file_size {
                if abs_next < total {
                    let rem = (total - abs_next).min(MAX_MOOV_BYTES);
                    return ParseStep::NeedRange(ByteRangeHint {
                        offset: abs_next,
                        length: rem,
                    });
                }
            }
            break;
        }
        off = next as usize;
    }

    // Scan for a `moov` signature inside a tail-read chunk (when starting at `total - 256KB`).
    if let Some(pos) = find_moov_in_tail(chunk) {
        if let Some(hdr) = read_box_header(chunk, pos) {
            let box_end = (pos as u64).saturating_add(hdr.total_len);
            if hdr.total_len >= 8 && box_end <= chunk.len() as u64 {
                let body = &chunk[pos + hdr.header_len as usize..box_end as usize];
                if let Some(meta) = parse_moov_body(body, is_quicktime, false) {
                    return ParseStep::Parsed(meta);
                }
            } else if hdr.total_len > 8 && hdr.total_len <= MAX_MOOV_BYTES {
                return ParseStep::NeedRange(ByteRangeHint {
                    offset: chunk_offset.saturating_add(pos as u64),
                    length: hdr.total_len,
                });
            }
        }
    }

    ParseStep::NotRecognized
}

fn find_moov_in_tail(chunk: &[u8]) -> Option<usize> {
    if chunk.len() < 16 {
        return None;
    }
    for i in 4..chunk.len().saturating_sub(4) {
        if &chunk[i..i + 4] == b"moov" {
            let start = i - 4;
            if let Some(hdr) = read_box_header(chunk, start) {
                if hdr.total_len >= 16 && hdr.total_len <= MAX_MOOV_BYTES {
                    return Some(start);
                }
            }
        }
    }
    None
}

fn parse_moov_body(
    body: &[u8],
    is_quicktime: bool,
    is_audio_brand: bool,
) -> Option<ContainerMetadata> {
    let mut movie_duration: Option<f64> = None;
    let mut title: Option<String> = None;
    let mut streams = Vec::new();
    let mut stream_index: u32 = 0;

    let mut off = 0usize;
    while off + 8 <= body.len() {
        let Some((kind, child, end)) = next_box_slice(body, off) else {
            break;
        };
        match &kind {
            b"mvhd" => {
                if let Some(d) = parse_mvhd(child) {
                    movie_duration = Some(d);
                }
            }
            b"trak" => {
                if let Some(mut s) = parse_trak(child, stream_index) {
                    if s.duration.is_none() {
                        s.duration = movie_duration;
                    }
                    streams.push(s);
                    stream_index += 1;
                }
            }
            b"udta" if title.is_none() => {
                title = parse_udta_title(child);
            }
            b"meta" if title.is_none() => {
                title = parse_meta_title(child);
            }
            _ => {}
        }
        if end <= off {
            break;
        }
        off = end;
    }

    // Only classify still-image video tracks (`png` / `mjpeg`) as attached cover art when
    // accompanied by another primary video stream or in an audio-focused container (`M4A`/audio).
    let has_primary_video = streams
        .iter()
        .any(|s| s.codec_type == "video" && !matches!(s.codec_name.as_str(), "mjpeg" | "png"));
    let has_audio_track = streams.iter().any(|s| s.codec_type == "audio");
    for s in &mut streams {
        if s.codec_type == "video" {
            s.attached_pic = match s.codec_name.as_str() {
                "png" => has_primary_video || has_audio_track || is_audio_brand,
                "mjpeg" => has_primary_video || is_audio_brand,
                _ => false,
            };
        }
    }

    // Backfill duration if `mvhd` came after `trak`.
    if let Some(md) = movie_duration {
        for s in &mut streams {
            if s.duration.is_none() {
                s.duration = Some(md);
            }
        }
    } else {
        movie_duration = streams.iter().filter_map(|s| s.duration).reduce(f64::max);
    }

    let has_video = streams
        .iter()
        .any(|s| s.codec_type == "video" && !s.attached_pic);
    let has_audio = streams.iter().any(|s| s.codec_type == "audio");

    if streams.is_empty() && movie_duration.is_none() {
        return None;
    }

    // Mark the first audio stream default if none was explicitly marked.
    if has_audio
        && !streams
            .iter()
            .any(|s| s.codec_type == "audio" && s.is_default)
    {
        if let Some(first_audio) = streams.iter_mut().find(|s| s.codec_type == "audio") {
            first_audio.is_default = true;
        }
    }

    let mime = if is_quicktime {
        Some("video/quicktime".to_owned())
    } else if !has_video && (has_audio || is_audio_brand) {
        Some("audio/mp4".to_owned())
    } else {
        Some("video/mp4".to_owned())
    };

    Some(ContainerMetadata {
        demuxer: "mov".to_owned(),
        format_name: "mov,mp4,m4a,3gp,3g2,mj2".to_owned(),
        mime,
        duration: movie_duration.filter(|d| d.is_finite() && *d > 0.0),
        title,
        streams,
    })
}

fn parse_mvhd(body: &[u8]) -> Option<f64> {
    let version = *body.first()?;
    if version == 0 {
        let timescale = read_u32_be(body, 12)?;
        let duration = read_u32_be(body, 16)?;
        if timescale == 0 || duration == 0 || duration == u32::MAX {
            return None;
        }
        Some(f64::from(duration) / f64::from(timescale))
    } else if version == 1 {
        let timescale = read_u32_be(body, 20)?;
        let duration = read_u64_be(body, 24)?;
        if timescale == 0 || duration == 0 || duration == u64::MAX {
            return None;
        }
        Some((duration as f64) / f64::from(timescale))
    } else {
        None
    }
}

fn parse_mdhd(body: &[u8]) -> Option<f64> {
    let version = *body.first()?;
    if version == 0 {
        let timescale = read_u32_be(body, 12)?;
        let duration = read_u32_be(body, 16)?;
        if timescale == 0 || duration == 0 || duration == u32::MAX {
            return None;
        }
        Some(f64::from(duration) / f64::from(timescale))
    } else if version == 1 {
        let timescale = read_u32_be(body, 20)?;
        let duration = read_u64_be(body, 24)?;
        if timescale == 0 || duration == 0 || duration == u64::MAX {
            return None;
        }
        Some((duration as f64) / f64::from(timescale))
    } else {
        None
    }
}

fn parse_tkhd(body: &[u8]) -> (Option<u32>, Option<u32>, bool) {
    let Some(&version) = body.first() else {
        return (None, None, false);
    };
    let flags = body
        .get(1..4)
        .map(|f| (u32::from(f[0]) << 16) | (u32::from(f[1]) << 8) | u32::from(f[2]));
    let enabled = flags.map(|f| (f & 1) != 0).unwrap_or(true);
    let dim_off = if version == 1 { 88 } else { 76 };
    let width = read_u32_be(body, dim_off)
        .map(|w| w >> 16)
        .filter(|&w| w > 0);
    let height = read_u32_be(body, dim_off + 4)
        .map(|h| h >> 16)
        .filter(|&h| h > 0);
    (width, height, enabled)
}

fn parse_trak(body: &[u8], index: u32) -> Option<ProbedStreamInfo> {
    let mut tkhd_width = None;
    let mut tkhd_height = None;
    let mut enabled = true;
    let mut handler: Option<[u8; 4]> = None;
    let mut duration: Option<f64> = None;
    let mut codec_name = String::new();
    let mut stsd_width = None;
    let mut stsd_height = None;
    let mut channels = None;

    let mut off = 0usize;
    while off + 8 <= body.len() {
        let Some((kind, child, end)) = next_box_slice(body, off) else {
            break;
        };
        match &kind {
            b"tkhd" => {
                let (w, h, en) = parse_tkhd(child);
                tkhd_width = w;
                tkhd_height = h;
                enabled = en;
            }
            b"mdia" => {
                parse_mdia(
                    child,
                    &mut handler,
                    &mut duration,
                    &mut codec_name,
                    &mut stsd_width,
                    &mut stsd_height,
                    &mut channels,
                );
            }
            _ => {}
        }
        if end <= off {
            break;
        }
        off = end;
    }

    let codec_type = match handler.as_ref()? {
        b"vide" => "video",
        b"soun" => "audio",
        b"sbtl" | b"text" | b"tx3g" => "subtitle",
        _ => return None,
    };

    Some(ProbedStreamInfo {
        index,
        codec_type: codec_type.to_owned(),
        codec_name,
        pix_fmt: None,
        width: if codec_type == "video" {
            stsd_width.or(tkhd_width)
        } else {
            None
        },
        height: if codec_type == "video" {
            stsd_height.or(tkhd_height)
        } else {
            None
        },
        channels: if codec_type == "audio" {
            channels
        } else {
            None
        },
        duration,
        is_default: enabled,
        attached_pic: false,
    })
}

fn parse_mdia(
    body: &[u8],
    handler: &mut Option<[u8; 4]>,
    duration: &mut Option<f64>,
    codec_name: &mut String,
    stsd_width: &mut Option<u32>,
    stsd_height: &mut Option<u32>,
    channels: &mut Option<u32>,
) {
    let mut off = 0usize;
    while off + 8 <= body.len() {
        let Some((kind, child, end)) = next_box_slice(body, off) else {
            break;
        };
        match &kind {
            b"mdhd" => *duration = parse_mdhd(child),
            b"hdlr" => {
                if let Some(h) = child.get(8..12) {
                    if let Ok(arr) = <[u8; 4]>::try_from(h) {
                        *handler = Some(arr);
                    }
                }
            }
            b"minf" => {
                parse_minf(child, codec_name, stsd_width, stsd_height, channels);
            }
            _ => {}
        }
        if end <= off {
            break;
        }
        off = end;
    }
}

fn parse_minf(
    body: &[u8],
    codec_name: &mut String,
    stsd_width: &mut Option<u32>,
    stsd_height: &mut Option<u32>,
    channels: &mut Option<u32>,
) {
    let mut off = 0usize;
    while off + 8 <= body.len() {
        let Some((kind, child, end)) = next_box_slice(body, off) else {
            break;
        };
        if &kind == b"stbl" {
            parse_stbl(child, codec_name, stsd_width, stsd_height, channels);
        }
        if end <= off {
            break;
        }
        off = end;
    }
}

fn parse_stbl(
    body: &[u8],
    codec_name: &mut String,
    stsd_width: &mut Option<u32>,
    stsd_height: &mut Option<u32>,
    channels: &mut Option<u32>,
) {
    let mut off = 0usize;
    while off + 8 <= body.len() {
        let Some((kind, child, end)) = next_box_slice(body, off) else {
            break;
        };
        if &kind == b"stsd" {
            parse_stsd(child, codec_name, stsd_width, stsd_height, channels);
        }
        if end <= off {
            break;
        }
        off = end;
    }
}

fn parse_stsd(
    body: &[u8],
    codec_name: &mut String,
    stsd_width: &mut Option<u32>,
    stsd_height: &mut Option<u32>,
    channels: &mut Option<u32>,
) {
    // FullBox: 4 bytes version/flags + 4 bytes entry_count
    if body.len() < 16 {
        return;
    }
    if read_u32_be(body, 4).unwrap_or(0) == 0 {
        return;
    }
    let Some((kind, entry, _)) = next_box_slice(body, 8) else {
        return;
    };
    *codec_name = map_mp4_fourcc(&kind).to_owned();

    // VisualSampleEntry: width at offset 24 (u16), height at offset 26 (u16) after 8-byte header
    if matches!(
        codec_name.as_str(),
        "h264" | "hevc" | "vp8" | "vp9" | "av1" | "mpeg4" | "mjpeg" | "png"
    ) {
        if let (Some(w), Some(h)) = (read_u16_be(entry, 24), read_u16_be(entry, 26)) {
            if w > 0 && h > 0 {
                *stsd_width = Some(u32::from(w));
                *stsd_height = Some(u32::from(h));
            }
        }
    } else if let Some(ch) = read_u16_be(entry, 16) {
        // AudioSampleEntry: channelcount at offset 16 (u16) after 8-byte header
        if ch > 0 && ch <= 16 {
            *channels = Some(u32::from(ch));
        }
    }
}

fn map_mp4_fourcc(fourcc: &[u8; 4]) -> &'static str {
    match fourcc {
        b"avc1" | b"avc3" => "h264",
        b"hvc1" | b"hev1" | b"dvh1" | b"dvhe" => "hevc",
        b"vp08" => "vp8",
        b"vp09" => "vp9",
        b"av01" => "av1",
        b"mp4v" => "mpeg4",
        b"jpeg" | b"mjpa" => "mjpeg",
        b"png " => "png",
        b"mp4a" => "aac",
        b"Opus" => "opus",
        b"ac-3" => "ac3",
        b"ec-3" => "eac3",
        b"fLaC" => "flac",
        b".mp3" => "mp3",
        b"alac" => "alac",
        b"lpcm" | b"sowt" | b"twos" => "pcm",
        _ => "unknown",
    }
}

fn parse_udta_title(body: &[u8]) -> Option<String> {
    let mut off = 0usize;
    while off + 8 <= body.len() {
        let Some((kind, child, end)) = next_box_slice(body, off) else {
            break;
        };
        if &kind == b"meta" {
            if let Some(t) = parse_meta_title(child) {
                return Some(t);
            }
        }
        if end <= off {
            break;
        }
        off = end;
    }
    None
}

fn parse_meta_title(body: &[u8]) -> Option<String> {
    // `meta` is usually a FullBox (4-byte version+flags) followed by sub-boxes, though QuickTime may omit flags.
    let start = if body.len() >= 12
        && (body.get(8..12) == Some(b"hdlr")
            || (body.get(0..4) == Some(&[0, 0, 0, 0]) && read_box_header(body, 4).is_some()))
    {
        4
    } else {
        0
    };
    let mut off = start;
    while off + 8 <= body.len() {
        let Some((kind, child, end)) = next_box_slice(body, off) else {
            break;
        };
        if &kind == b"ilst" {
            return parse_ilst_title(child);
        }
        if end <= off {
            break;
        }
        off = end;
    }
    None
}

fn parse_ilst_title(body: &[u8]) -> Option<String> {
    let mut off = 0usize;
    while off + 8 <= body.len() {
        let Some((kind, child, end)) = next_box_slice(body, off) else {
            break;
        };
        if &kind == b"\xa9nam" {
            // Contains a `data` box with 8-byte type/locale header before UTF-8 payload.
            let mut inner = 0usize;
            while inner + 8 <= child.len() {
                let Some((data_kind, data_body, data_end)) = next_box_slice(child, inner) else {
                    break;
                };
                if &data_kind == b"data" && data_body.len() > 8 {
                    if let Ok(s) = std::str::from_utf8(&data_body[8..]) {
                        let trimmed = s.trim();
                        if !trimmed.is_empty() {
                            return Some(trimmed.to_owned());
                        }
                    }
                }
                if data_end <= inner {
                    break;
                }
                inner = data_end;
            }
        }
        if end <= off {
            break;
        }
        off = end;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_real_mp4_fixture_and_tail_moov() {
        let fixture_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/assets/Big_Buck_Bunny_360_10s_1MB.mp4"
        );
        let bytes = std::fs::read(fixture_path).expect("fixture should exist");
        match parse_mp4_prefix(&bytes, Some(bytes.len() as u64)) {
            ParseStep::Parsed(meta) => {
                assert_eq!(meta.demuxer, "mov");
                assert_eq!(meta.mime.as_deref(), Some("video/mp4"));
                let dur = meta.duration.expect("duration");
                assert!((dur - 10.0).abs() < 0.5, "unexpected duration {dur}");
                let video = meta
                    .streams
                    .iter()
                    .find(|s| s.codec_type == "video")
                    .expect("video stream");
                assert_eq!(video.codec_name, "h264");
                assert_eq!(video.width, Some(640));
                assert_eq!(video.height, Some(360));
            }
            other => panic!("expected Parsed, got {other:?}"),
        }

        // Simulate tail moov behind a 32 MiB virtual mdat (mirroring server/tests/unit/ffprobe.spec.ts)
        let index_size = u32::from_be_bytes(bytes[32..36].try_into().unwrap()) as usize;
        let moov_bytes = &bytes[32..32 + index_size];
        let mut prefix = bytes[..32 + index_size + 16].to_vec();
        prefix[36..40].copy_from_slice(b"free");
        let mdat_off = 32 + index_size;
        prefix[mdat_off..mdat_off + 4].copy_from_slice(&(32u32 * 1024 * 1024).to_be_bytes());
        prefix[mdat_off + 4..mdat_off + 8].copy_from_slice(b"mdat");
        let total = (mdat_off as u64) + 32 * 1024 * 1024 + (moov_bytes.len() as u64);

        match parse_mp4_prefix(&prefix, Some(total)) {
            ParseStep::NeedRange(hint) => {
                assert_eq!(hint.offset, (mdat_off as u64) + 32 * 1024 * 1024);
                match parse_mp4_moov_chunk(moov_bytes, hint.offset, Some(total), false) {
                    ParseStep::Parsed(meta) => {
                        assert!((meta.duration.unwrap() - 10.0).abs() < 0.5);
                    }
                    other => panic!("expected Parsed from moov chunk, got {other:?}"),
                }
            }
            other => panic!("expected NeedRange, got {other:?}"),
        }
    }

    #[test]
    fn handles_malformed_size64_and_zero_length_boxes_without_panicking() {
        // 64-bit box with size64 = u64::MAX inside moov at non-zero offset
        let mut moov = Vec::new();
        moov.extend_from_slice(&8u32.to_be_bytes());
        moov.extend_from_slice(b"free");
        moov.extend_from_slice(&1u32.to_be_bytes());
        moov.extend_from_slice(b"trak");
        moov.extend_from_slice(&u64::MAX.to_be_bytes());
        let _ = parse_moov_body(&moov, false, false);

        // stsd entry with size32 == 0 ("until EOF")
        let mut stsd = vec![0u8; 20];
        stsd[4..8].copy_from_slice(&1u32.to_be_bytes());
        stsd[8..12].copy_from_slice(&0u32.to_be_bytes());
        stsd[12..16].copy_from_slice(b"avc1");
        let mut codec = String::new();
        let mut w = None;
        let mut h = None;
        let mut ch = None;
        parse_stsd(&stsd, &mut codec, &mut w, &mut h, &mut ch);
        assert_eq!(codec, "h264");

        // moov with size32 == 0 and mismatched smaller total_file_size
        let mut prefix = Vec::new();
        prefix.extend_from_slice(&16u32.to_be_bytes());
        prefix.extend_from_slice(b"ftypisom\x00\x00\x02\x00");
        prefix.extend_from_slice(&0u32.to_be_bytes());
        prefix.extend_from_slice(b"moov");
        prefix.extend_from_slice(&[0u8; 16]);
        let _ = parse_mp4_prefix(&prefix, Some(8));
    }
}
