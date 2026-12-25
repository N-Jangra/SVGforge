//! Native counterparts of the web presets (`web/src/utils/presets.ts`).
use crate::TraceConfig;

pub const PRESET_NAMES: [&str; 6] = ["logo", "lineart", "illustration", "sketch", "photo", "pixel"];

#[derive(Debug, Clone, Default)]
pub struct Preprocess {
    /// Composite transparency onto white first.
    pub flatten_white: bool,
    pub brightness: f32,
    pub contrast: f32,
    pub threshold: Option<u8>,
    /// Compare each pixel with its local mean instead of a fixed threshold.
    pub adaptive: bool,
}

pub fn preset(name: &str) -> Option<(Preprocess, TraceConfig)> {
    let base = TraceConfig::default();
    let none = Preprocess::default();
    Some(match name {
        "logo" => (
            none.clone(),
            TraceConfig { filter_speckle: 8, color_precision: 5, layer_difference: 24, corner_threshold: 55, length_threshold: 4.5, ..base },
        ),
        "lineart" => (
            Preprocess { flatten_white: true, contrast: 35.0, threshold: Some(160), ..none },
            TraceConfig { color_mode: "binary".into(), filter_speckle: 6, corner_threshold: 50, length_threshold: 3.5, ..base },
        ),
        "illustration" => (
            none,
            TraceConfig { color_precision: 7, layer_difference: 12, length_threshold: 3.5, path_precision: Some(3), ..base },
        ),
        "sketch" => (
            Preprocess { flatten_white: true, brightness: 5.0, contrast: 30.0, adaptive: true, ..none },
            TraceConfig { color_mode: "binary".into(), filter_speckle: 12, corner_threshold: 65, ..base },
        ),
        "photo" => (
            none,
            TraceConfig { filter_speckle: 10, color_precision: 6, layer_difference: 32, corner_threshold: 90, ..base },
        ),
        "pixel" => (
            none,
            TraceConfig { mode: "none".into(), filter_speckle: 0, color_precision: 8, layer_difference: 0, ..base },
        ),
        _ => return None,
    })
}

/// Applies the pre-filters to an RGBA buffer of `width * height` pixels.
pub fn preprocess(pixels: &mut [u8], width: usize, height: usize, opts: &Preprocess) {
    let c = opts.contrast / 100.0 * 255.0;
    let factor = 259.0 * (c + 255.0) / (255.0 * (259.0 - c));
    let offset = opts.brightness / 100.0 * 255.0;
    let binary = opts.adaptive || opts.threshold.is_some();

    for px in pixels.chunks_exact_mut(4) {
        if opts.flatten_white {
            let a = px[3] as f32 / 255.0;
            for v in &mut px[..3] {
                *v = (*v as f32 * a + 255.0 * (1.0 - a)).round() as u8;
            }
            px[3] = 255;
        }
        for v in &mut px[..3] {
            *v = (factor * (*v as f32 + offset - 128.0) + 128.0).clamp(0.0, 255.0).round() as u8;
        }
        if binary {
            let lum = (0.2126 * px[0] as f32 + 0.7152 * px[1] as f32 + 0.0722 * px[2] as f32).round() as u8;
            px[..3].fill(lum);
        }
    }

    if opts.adaptive {
        adaptive_threshold(pixels, width, height);
    } else if let Some(t) = opts.threshold {
        for px in pixels.chunks_exact_mut(4) {
            let v = if px[0] >= t { 255 } else { 0 };
            px[..3].fill(v);
        }
    }
}

/// Bradley-Roth threshold over a grayscale RGBA buffer, using an integral image.
fn adaptive_threshold(pixels: &mut [u8], width: usize, height: usize) {
    let stride = width + 1;
    let mut sum = vec![0u64; stride * (height + 1)];
    for y in 0..height {
        let mut row = 0u64;
        for x in 0..width {
            row += pixels[(y * width + x) * 4] as u64;
            sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
        }
    }
    let r = (width.max(height) / 32).max(7);
    for y in 0..height {
        let (y0, y1) = (y.saturating_sub(r), (y + r + 1).min(height));
        for x in 0..width {
            let (x0, x1) = (x.saturating_sub(r), (x + r + 1).min(width));
            let total = sum[y1 * stride + x1] + sum[y0 * stride + x0]
                - sum[y0 * stride + x1]
                - sum[y1 * stride + x0];
            let mean = total as f64 / ((x1 - x0) * (y1 - y0)) as f64;
            let i = (y * width + x) * 4;
            let v = if (pixels[i] as f64) < mean * 0.85 { 0 } else { 255 };
            pixels[i..i + 3].fill(v);
        }
    }
}
