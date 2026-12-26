//! Lightweight header parsers for FLV, WAV, FLAC, OGG, and MP3 direct streams.

use crate::{ContainerMetadata, ParseStep, ProbedStreamInfo};

pub fn parse_audio_or_flv_prefix(prefix: &[u8], total_file_size: Option<u64>) -> ParseStep {
    if let Some(meta) = parse_flv(prefix) {
        return ParseStep::Parsed(meta);
    }
    if let Some(meta) = parse_wav(prefix) {
        return ParseStep::Parsed(meta);
    }
    if let Some(meta) = parse_flac(prefix) {
        return ParseStep::Parsed(meta);
    }
    if let Some(meta) = parse_ogg(prefix) {
        return ParseStep::Parsed(meta);
    }
    if let Some(meta) = parse_mp3(prefix, total_file_size) {
        return ParseStep::Parsed(meta);
    }
    ParseStep::NotRecognized
}

fn parse_flv(buf: &[u8]) -> Option<ContainerMetadata> {
    if buf.len() < 13 || &buf[..3] != b"FLV" || buf[3] != 1 {
        return None;
    }
    let flags = buf[4];
    let has_audio = (flags & 0x04) != 0;
    let has_video = (flags & 0x01) != 0;
    let mut streams = Vec::new();
    let mut idx = 0u32;
    if has_video {
        streams.push(ProbedStreamInfo {
            index: idx,
            codec_type: "video".to_owned(),
            codec_name: "h264".to_owned(),
            pix_fmt: None,
            width: None,
            height: None,
            channels: None,
            duration: None,
            is_default: true,
            attached_pic: false,
        });
        idx += 1;
    }
    if has_audio {
        streams.push(ProbedStreamInfo {
            index: idx,
            codec_type: "audio".to_owned(),
            codec_name: "aac".to_owned(),
            pix_fmt: None,
            width: None,
            height: None,
            channels: Some(2),
            duration: None,
            is_default: true,
            attached_pic: false,
        });
    }
    // Extract AMF0 onMetaData `duration` if present in the first script tag.
    let duration = extract_flv_amf_duration(buf);
    Some(ContainerMetadata {
        demuxer: "flv".to_owned(),
        format_name: "flv".to_owned(),
        mime: Some("video/x-flv".to_owned()),
        duration,
        title: None,
        streams,
    })
}

fn extract_flv_amf_duration(buf: &[u8]) -> Option<f64> {
    let needle = b"duration";
    let pos = buf.windows(needle.len()).position(|w| w == needle)?;
    let num_off = pos + needle.len();
    // AMF0 Number type tag is 0x00 followed by 8-byte IEEE 754 big-endian double.
    if *buf.get(num_off)? != 0x00 {
        return None;
    }
    let raw: [u8; 8] = buf.get(num_off + 1..num_off + 9)?.try_into().ok()?;
    let d = f64::from_be_bytes(raw);
    if d.is_finite() && d > 0.0 && d < 86_400.0 * 7.0 {
        Some(d)
    } else {
        None
    }
}

fn parse_wav(buf: &[u8]) -> Option<ContainerMetadata> {
    if buf.len() < 44 || &buf[..4] != b"RIFF" || &buf[8..12] != b"WAVE" {
        return None;
    }
    let mut off = 12usize;
    let mut channels = 2u32;
    let mut byte_rate = 0u32;
    let mut data_size = None;
    while off + 8 <= buf.len() {
        let kind = &buf[off..off + 4];
        let size = u32::from_le_bytes(buf[off + 4..off + 8].try_into().ok()?) as usize;
        let body_start = off + 8;
        if kind == b"fmt " && body_start + 16 <= buf.len() {
            channels = u32::from(u16::from_le_bytes(
                buf[body_start + 2..body_start + 4].try_into().ok()?,
            ));
            byte_rate = u32::from_le_bytes(buf[body_start + 8..body_start + 12].try_into().ok()?);
        } else if kind == b"data" {
            data_size = Some(size);
            break;
        }
        off = body_start.saturating_add(size).saturating_add(size & 1);
    }
    let duration = data_size
        .filter(|_| byte_rate > 0)
        .map(|sz| sz as f64 / f64::from(byte_rate));

    Some(ContainerMetadata {
        demuxer: "wav".to_owned(),
        format_name: "wav".to_owned(),
        mime: Some("audio/x-wav".to_owned()),
        duration,
        title: None,
        streams: vec![ProbedStreamInfo {
            index: 0,
            codec_type: "audio".to_owned(),
            codec_name: "pcm".to_owned(),
            pix_fmt: None,
            width: None,
            height: None,
            channels: Some(channels),
            duration,
            is_default: true,
            attached_pic: false,
        }],
    })
}

fn parse_flac(buf: &[u8]) -> Option<ContainerMetadata> {
    if buf.len() < 42 || &buf[..4] != b"fLaC" {
        return None;
    }
    // STREAMINFO is always the first metadata block (type 0, length 34 bytes).
    if (buf[4] & 0x7F) != 0 {
        return None;
    }
    let si = &buf[8..42];
    let packed = u64::from_be_bytes(si[10..18].try_into().ok()?);
    let sample_rate = ((packed >> 44) & 0xF_FFFF) as u32;
    let channels = (((packed >> 41) & 0x07) + 1) as u32;
    let total_samples = packed & 0x000F_FFFF_FFFF;
    let duration = if sample_rate > 0 && total_samples > 0 {
        Some(total_samples as f64 / f64::from(sample_rate))
    } else {
        None
    };

    Some(ContainerMetadata {
        demuxer: "flac".to_owned(),
        format_name: "flac".to_owned(),
        mime: Some("audio/flac".to_owned()),
        duration,
        title: None,
        streams: vec![ProbedStreamInfo {
            index: 0,
            codec_type: "audio".to_owned(),
            codec_name: "flac".to_owned(),
            pix_fmt: None,
            width: None,
            height: None,
            channels: Some(channels),
            duration,
            is_default: true,
            attached_pic: false,
        }],
    })
}

fn parse_ogg(buf: &[u8]) -> Option<ContainerMetadata> {
    if buf.len() < 36 || &buf[..4] != b"OggS" {
        return None;
    }
    let has_theora = buf.windows(7).any(|w| w == b"\x80theora");
    let has_opus = buf.windows(8).any(|w| w == b"OpusHead");
    let has_vorbis = buf.windows(7).any(|w| w == b"\x01vorbis");

    let mut streams = Vec::new();
    let mut idx = 0u32;
    if has_theora {
        streams.push(ProbedStreamInfo {
            index: idx,
            codec_type: "video".to_owned(),
            codec_name: "theora".to_owned(),
            pix_fmt: None,
            width: None,
            height: None,
            channels: None,
            duration: None,
            is_default: true,
            attached_pic: false,
        });
        idx += 1;
    }
    if has_opus || has_vorbis || !has_theora {
        streams.push(ProbedStreamInfo {
            index: idx,
            codec_type: "audio".to_owned(),
            codec_name: if has_opus { "opus" } else { "vorbis" }.to_owned(),
            pix_fmt: None,
            width: None,
            height: None,
            channels: Some(2),
            duration: None,
            is_default: true,
            attached_pic: false,
        });
    }

    Some(ContainerMetadata {
        demuxer: "ogg".to_owned(),
        format_name: "ogg".to_owned(),
        mime: Some(if has_theora { "video/ogg" } else { "audio/ogg" }.to_owned()),
        duration: None,
        title: None,
        streams,
    })
}

fn parse_mp3(buf: &[u8], total_file_size: Option<u64>) -> Option<ContainerMetadata> {
    if buf.len() < 16 {
        return None;
    }
    let mut off = 0usize;
    if &buf[..3] == b"ID3" && buf.len() >= 10 {
        let tag_size = ((usize::from(buf[6] & 0x7F)) << 21)
            | ((usize::from(buf[7] & 0x7F)) << 14)
            | ((usize::from(buf[8] & 0x7F)) << 7)
            | usize::from(buf[9] & 0x7F);
        off = 10 + tag_size;
    }
    if off + 4 > buf.len() {
        return if &buf[..3] == b"ID3" {
            Some(mp3_meta(None))
        } else {
            None
        };
    }

    // Check MPEG-1 Layer III frame sync (11 bits set)
    let h = u32::from_be_bytes(buf[off..off + 4].try_into().ok()?);
    if (h & 0xFFE0_0000) != 0xFFE0_0000 {
        return None;
    }
    let version_bits = (h >> 19) & 0x03;
    let layer_bits = (h >> 17) & 0x03;
    let bitrate_idx = ((h >> 12) & 0x0F) as usize;
    let sr_idx = ((h >> 10) & 0x03) as usize;
    if version_bits == 1 || layer_bits != 1 || bitrate_idx == 0 || bitrate_idx == 15 || sr_idx == 3
    {
        return None;
    }
    const MPEG1_L3_BITRATES: [u32; 16] = [
        0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
    ];
    let kbps = MPEG1_L3_BITRATES[bitrate_idx];
    let duration = total_file_size.and_then(|total| {
        if kbps > 0 && total > off as u64 {
            let audio_bytes = total - off as u64;
            Some((audio_bytes as f64 * 8.0) / (f64::from(kbps) * 1000.0))
        } else {
            None
        }
    });
    Some(mp3_meta(duration))
}

fn mp3_meta(duration: Option<f64>) -> ContainerMetadata {
    ContainerMetadata {
        demuxer: "mp3".to_owned(),
        format_name: "mp3".to_owned(),
        mime: Some("audio/mpeg".to_owned()),
        duration,
        title: None,
        streams: vec![ProbedStreamInfo {
            index: 0,
            codec_type: "audio".to_owned(),
            codec_name: "mp3".to_owned(),
            pix_fmt: None,
            width: None,
            height: None,
            channels: Some(2),
            duration,
            is_default: true,
            attached_pic: false,
        }],
    }
}
