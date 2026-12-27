//! Fast pure-Rust SVG-to-PNG share card rasterizer backed by `resvg` + `tiny-skia` + `fontdb`.
//!
//! Replaces `sharp` / `libvips` / `fontconfig` with a zero-C++-dependency pipeline that caches
//! the loaded font database in process memory and supports CJK + Latin multilingual rendering.

use std::path::Path;
use std::sync::{Arc, OnceLock};

use thiserror::Error;
use usvg::fontdb;

pub const SHARE_IMAGE_WIDTH: u32 = 1200;
pub const SHARE_IMAGE_HEIGHT: u32 = 630;
pub const MAX_PNG_BYTES: usize = 1_500_000;

const EXTRA_FONT_PATHS: &[&str] = &[
    "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
    "C:\\Windows\\Fonts\\msyh.ttc",
];

#[derive(Debug, Error)]
pub enum ShareCardError {
    #[error("Failed to parse share card SVG: {0}")]
    InvalidSvg(String),
    #[error("Invalid share card dimensions: {0}x{1}")]
    InvalidDimensions(u32, u32),
    #[error("Failed to allocate pixel buffer")]
    AllocationFailed,
    #[error("Failed to encode PNG: {0}")]
    PngEncode(String),
    #[error("Rendered PNG exceeded safety limit ({0} bytes)")]
    PngTooLarge(usize),
}

struct FontCache {
    db: Arc<fontdb::Database>,
    has_cjk: bool,
}

static FONT_CACHE: OnceLock<FontCache> = OnceLock::new();

fn build_font_cache() -> FontCache {
    let mut db = fontdb::Database::new();

    // Load custom font directory if specified via env var (e.g., container-bundled CJK font).
    if let Ok(dir) = std::env::var("OTT_SHARE_CARD_FONT_DIR") {
        let trimmed = dir.trim();
        if !trimmed.is_empty() && Path::new(trimmed).exists() {
            db.load_fonts_dir(trimmed);
        }
    }

    // Load well-known CJK/multilingual system fonts explicitly (no `fontconfig` or `fc-match` required).
    for path_str in EXTRA_FONT_PATHS {
        let p = Path::new(path_str);
        if p.is_file() {
            let _ = db.load_font_file(p);
        }
    }

    // Also scan standard OS font directories so Latin/Cyrillic/European locales always have crisp glyphs.
    db.load_system_fonts();

    // Pick a clean default sans-serif family favoring CJK-capable faces when present.
    let preferred_sans = [
        "Noto Sans CJK SC",
        "Noto Sans SC",
        "PingFang SC",
        "Microsoft YaHei",
        "WenQuanYi Micro Hei",
        "Hiragino Sans GB",
        "Arial Unicode MS",
        "DejaVu Sans",
    ];
    for family in preferred_sans {
        if db.faces().any(|face| {
            face.families
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case(family))
        }) {
            db.set_sans_serif_family(family);
            break;
        }
    }

    let has_cjk = detect_cjk_capability(&db);
    FontCache {
        db: Arc::new(db),
        has_cjk,
    }
}

fn detect_cjk_capability(db: &fontdb::Database) -> bool {
    const CJK_FAMILIES: &[&str] = &[
        "noto sans cjk",
        "noto serif cjk",
        "noto sans sc",
        "pingfang",
        "microsoft yahei",
        "wenquanyi",
        "hiragino sans gb",
        "stheiti",
        "simhei",
        "simsun",
        "nsimsun",
        "dengxian",
        "source han sans",
        "sarasa",
        "harmonyos sans",
        "misans",
        "lxgw",
        "yu gothic",
        "malgun gothic",
        "arial unicode",
    ];
    for face in db.faces() {
        for (name, _) in &face.families {
            let lower = name.to_ascii_lowercase();
            if CJK_FAMILIES.iter().any(|pat| lower.contains(pat)) {
                return true;
            }
        }
    }
    false
}

fn font_cache() -> &'static FontCache {
    FONT_CACHE.get_or_init(build_font_cache)
}

/// Returns `true` when at least one CJK-capable font face is loaded in the in-memory font database.
pub fn has_cjk_font() -> bool {
    font_cache().has_cjk
}

/// Rasterizes an SVG string into a compressed PNG buffer using the cached in-memory `fontdb`.
pub fn render_svg_to_png(svg: &str) -> Result<Vec<u8>, ShareCardError> {
    let cache = font_cache();
    let opts = usvg::Options {
        fontdb: cache.db.clone(),
        // Defense-in-depth: disallow external file/URL and embedded data-URI image decoding
        // inside share-card SVGs so untrusted inputs cannot read local files or trigger pixel bombs.
        image_href_resolver: usvg::ImageHrefResolver {
            resolve_data: Box::new(|_, _, _| None),
            resolve_string: Box::new(|_, _| None),
        },
        ..usvg::Options::default()
    };

    let tree =
        usvg::Tree::from_str(svg, &opts).map_err(|e| ShareCardError::InvalidSvg(e.to_string()))?;

    let size = tree.size().to_int_size();
    let width = size.width();
    let height = size.height();
    if width == 0 || height == 0 || width > 4096 || height > 4096 {
        return Err(ShareCardError::InvalidDimensions(width, height));
    }

    let mut pixmap =
        tiny_skia::Pixmap::new(width, height).ok_or(ShareCardError::AllocationFailed)?;

    resvg::render(&tree, tiny_skia::Transform::default(), &mut pixmap.as_mut());

    // Convert premultiplied RGBA from tiny-skia back to straight RGBA for PNG encoding.
    let mut rgba = pixmap.take();
    unpremultiply_rgba(&mut rgba);

    let mut png_bytes = Vec::with_capacity(64 * 1024);
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Default);
        let mut writer = encoder
            .write_header()
            .map_err(|e| ShareCardError::PngEncode(e.to_string()))?;
        writer
            .write_image_data(&rgba)
            .map_err(|e| ShareCardError::PngEncode(e.to_string()))?;
    }

    if png_bytes.is_empty() || png_bytes.len() > MAX_PNG_BYTES {
        return Err(ShareCardError::PngTooLarge(png_bytes.len()));
    }

    Ok(png_bytes)
}

#[inline]
fn unpremultiply_rgba(pixels: &mut [u8]) {
    for px in pixels.as_chunks_mut::<4>().0 {
        let a = px[3];
        if a == 0 || a == 255 {
            continue;
        }
        let a_u16 = u16::from(a);
        px[0] = ((u16::from(px[0]) * 255 + a_u16 / 2) / a_u16).min(255) as u8;
        px[1] = ((u16::from(px[1]) * 255 + a_u16 / 2) / a_u16).min(255) as u8;
        px[2] = ((u16::from(px[2]) * 255 + a_u16 / 2) / a_u16).min(255) as u8;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_1200x630_png_with_valid_signature_and_dimensions() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
            <rect width="1200" height="630" fill="#0f1118"/>
            <text x="80" y="200" font-size="48" fill="#f5f6fa">OpenTogetherTube 一起看</text>
        </svg>"##;
        let png = render_svg_to_png(svg).expect("PNG should render");
        assert_eq!(&png[..8], &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        let width = u32::from_be_bytes(png[16..20].try_into().unwrap());
        let height = u32::from_be_bytes(png[20..24].try_into().unwrap());
        assert_eq!(width, 1200);
        assert_eq!(height, 630);
    }
}
