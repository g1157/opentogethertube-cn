//! Lightweight MPEG-TS (188-byte packet) header & PAT/PMT codec detector.

use crate::{ContainerMetadata, ParseStep, ProbedStreamInfo};

const TS_PACKET_SIZE: usize = 188;
const TS_SYNC_BYTE: u8 = 0x47;

/// Recognizes an MPEG-TS stream from at least 3 consecutive 188-byte sync packets and
/// extracts elementary stream codecs from PAT/PMT tables when present.
pub fn parse_mpegts_prefix(prefix: &[u8]) -> ParseStep {
    if prefix.len() < TS_PACKET_SIZE * 3 {
        return ParseStep::NotRecognized;
    }

    // Find alignment offset (normally 0)
    let sync_offset = (0..TS_PACKET_SIZE).find(|&off| {
        off + TS_PACKET_SIZE * 2 < prefix.len()
            && prefix[off] == TS_SYNC_BYTE
            && prefix[off + TS_PACKET_SIZE] == TS_SYNC_BYTE
            && prefix[off + TS_PACKET_SIZE * 2] == TS_SYNC_BYTE
    });
    let Some(start) = sync_offset else {
        return ParseStep::NotRecognized;
    };

    let mut pmt_pid: Option<u16> = None;
    let mut streams: Vec<ProbedStreamInfo> = Vec::new();
    let mut first_pts: Option<u64> = None;
    let mut last_pts: Option<u64> = None;

    let mut off = start;
    while off + TS_PACKET_SIZE <= prefix.len() {
        let pkt = &prefix[off..off + TS_PACKET_SIZE];
        if pkt[0] != TS_SYNC_BYTE {
            break;
        }
        let pusi = (pkt[1] & 0x40) != 0;
        let pid = (u16::from(pkt[1] & 0x1F) << 8) | u16::from(pkt[2]);
        let afc = (pkt[3] >> 4) & 0x03;

        let mut payload_off = 4usize;
        if afc == 2 || afc == 3 {
            let afl = usize::from(pkt[4]);
            payload_off = 5 + afl;
        }

        if (afc == 1 || afc == 3) && payload_off < TS_PACKET_SIZE {
            let payload = &pkt[payload_off..];
            if pid == 0 && pusi && pmt_pid.is_none() {
                pmt_pid = parse_pat_pmt_pid(payload);
            } else if Some(pid) == pmt_pid && pusi && streams.is_empty() {
                streams = parse_pmt_streams(payload);
            } else if pusi
                && payload.len() >= 14
                && payload[0] == 0
                && payload[1] == 0
                && payload[2] == 1
            {
                if let Some(pts) = parse_pes_pts(payload) {
                    if first_pts.is_none() {
                        first_pts = Some(pts);
                    }
                    last_pts = Some(pts);
                }
            }
        }
        off += TS_PACKET_SIZE;
    }

    let duration = match (first_pts, last_pts) {
        (Some(a), Some(b)) if b > a => Some((b - a) as f64 / 90_000.0),
        _ => None,
    };

    ParseStep::Parsed(ContainerMetadata {
        demuxer: "mpegts".to_owned(),
        format_name: "mpegts".to_owned(),
        mime: Some("video/mp2t".to_owned()),
        duration,
        title: None,
        streams,
    })
}

fn parse_pat_pmt_pid(payload: &[u8]) -> Option<u16> {
    let pointer = usize::from(*payload.first()?);
    let sec = payload.get(1 + pointer..)?;
    if sec.len() < 12 || sec[0] != 0x00 {
        return None;
    }
    let section_len = (usize::from(sec[1] & 0x0F) << 8) | usize::from(sec[2]);
    let end = (3 + section_len).min(sec.len()).saturating_sub(4);
    let mut pos = 8;
    while pos + 4 <= end {
        let program_num = (u16::from(sec[pos]) << 8) | u16::from(sec[pos + 1]);
        let pid = (u16::from(sec[pos + 2] & 0x1F) << 8) | u16::from(sec[pos + 3]);
        if program_num != 0 {
            return Some(pid);
        }
        pos += 4;
    }
    None
}

fn parse_pmt_streams(payload: &[u8]) -> Vec<ProbedStreamInfo> {
    let mut out = Vec::new();
    let Some(&pointer) = payload.first() else {
        return out;
    };
    let Some(sec) = payload.get(1 + usize::from(pointer)..) else {
        return out;
    };
    if sec.len() < 16 || sec[0] != 0x02 {
        return out;
    }
    let section_len = (usize::from(sec[1] & 0x0F) << 8) | usize::from(sec[2]);
    let prog_info_len = (usize::from(sec[10] & 0x0F) << 8) | usize::from(sec[11]);
    let end = (3 + section_len).min(sec.len()).saturating_sub(4);
    let mut pos = 12 + prog_info_len;
    let mut idx = 0u32;
    while pos + 5 <= end {
        let stream_type = sec[pos];
        let es_info_len = (usize::from(sec[pos + 3] & 0x0F) << 8) | usize::from(sec[pos + 4]);
        if let Some((codec_type, codec_name)) = map_ts_stream_type(stream_type) {
            out.push(ProbedStreamInfo {
                index: idx,
                codec_type: codec_type.to_owned(),
                codec_name: codec_name.to_owned(),
                pix_fmt: None,
                width: None,
                height: None,
                channels: None,
                duration: None,
                is_default: idx == 0,
                attached_pic: false,
            });
            idx += 1;
        }
        pos += 5 + es_info_len;
    }
    out
}

fn map_ts_stream_type(stream_type: u8) -> Option<(&'static str, &'static str)> {
    match stream_type {
        0x1B => Some(("video", "h264")),
        0x24 => Some(("video", "hevc")),
        0x02 => Some(("video", "mpeg2video")),
        0x0F | 0x11 => Some(("audio", "aac")),
        0x03 | 0x04 => Some(("audio", "mp3")),
        0x81 => Some(("audio", "ac3")),
        0x87 => Some(("audio", "eac3")),
        _ => None,
    }
}

fn parse_pes_pts(pes: &[u8]) -> Option<u64> {
    if pes.len() < 14 {
        return None;
    }
    let pts_dts_flags = (pes[7] >> 6) & 0x03;
    if pts_dts_flags < 2 {
        return None;
    }
    let b = &pes[9..14];
    let pts = ((u64::from(b[0] & 0x0E)) << 29)
        | (u64::from(b[1]) << 22)
        | ((u64::from(b[2] & 0xFE)) << 14)
        | (u64::from(b[3]) << 7)
        | (u64::from(b[4]) >> 1);
    Some(pts)
}
