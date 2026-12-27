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
            }
        }
        off += TS_PACKET_SIZE;
    }

    // Do not derive total media duration from the leading 64 KiB prefix PTS span:
    // a multi-hour TS file spans only ~0.2-0.5s in its initial 64 KiB, which would
    // cause players/rooms to auto-skip after 1 second.
    ParseStep::Parsed(ContainerMetadata {
        demuxer: "mpegts".to_owned(),
        format_name: "mpegts".to_owned(),
        mime: Some("video/mp2t".to_owned()),
        duration: None,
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
    let end = if 3 + section_len <= sec.len() {
        (3 + section_len).saturating_sub(4)
    } else {
        sec.len()
    };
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
    let end = if 3 + section_len <= sec.len() {
        (3 + section_len).saturating_sub(4)
    } else {
        sec.len()
    };
    let mut pos = 12 + prog_info_len;
    let mut idx = 0u32;
    let mut seen_video = false;
    let mut seen_audio = false;
    while pos + 5 <= end {
        let stream_type = sec[pos];
        let es_info_len = (usize::from(sec[pos + 3] & 0x0F) << 8) | usize::from(sec[pos + 4]);
        if let Some((codec_type, codec_name)) = map_ts_stream_type(stream_type) {
            let is_default = match codec_type {
                "video" if !seen_video => {
                    seen_video = true;
                    true
                }
                "audio" if !seen_audio => {
                    seen_audio = true;
                    true
                }
                _ => false,
            };
            out.push(ProbedStreamInfo {
                index: idx,
                codec_type: codec_type.to_owned(),
                codec_name: codec_name.to_owned(),
                pix_fmt: None,
                width: None,
                height: None,
                channels: None,
                duration: None,
                is_default,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mpegts_prefix_omits_bogus_short_pts_duration() {
        let mut buf = vec![0u8; TS_PACKET_SIZE * 4];
        for i in 0..4 {
            buf[i * TS_PACKET_SIZE] = TS_SYNC_BYTE;
            buf[i * TS_PACKET_SIZE + 1] = 0x41; // PUSI + PID 0x100
            buf[i * TS_PACKET_SIZE + 2] = 0x00;
            buf[i * TS_PACKET_SIZE + 3] = 0x10; // payload only
        }
        match parse_mpegts_prefix(&buf) {
            ParseStep::Parsed(meta) => {
                assert_eq!(meta.demuxer, "mpegts");
                assert_eq!(meta.duration, None);
            }
            other => panic!("expected Parsed, got {other:?}"),
        }
    }
}
