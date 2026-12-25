pub mod presets;

use serde::{Deserialize, Serialize};
use visioncortex::PathSimplifyMode;
use vtracer::{ColorImage, ColorMode, Config, Hierarchical};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceConfig {
    /// "color" or "binary"
    pub color_mode: String,
    /// "stacked" or "cutout"
    pub hierarchical: String,
    /// "spline", "polygon", or "none"
    pub mode: String,
    pub filter_speckle: usize,
    pub color_precision: i32,
    pub layer_difference: i32,
    pub corner_threshold: i32,
    pub length_threshold: f64,
    pub max_iterations: usize,
    pub splice_threshold: i32,
    pub path_precision: Option<u32>,
}

impl Default for TraceConfig {
    fn default() -> Self {
        Self {
            color_mode: "color".into(),
            hierarchical: "stacked".into(),
            mode: "spline".into(),
            filter_speckle: 4,
            color_precision: 6,
            layer_difference: 16,
            corner_threshold: 60,
            length_threshold: 4.0,
            max_iterations: 10,
            splice_threshold: 45,
            path_precision: Some(2),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceOutput {
    pub svg: String,
    pub path_count: usize,
}

impl From<TraceConfig> for Config {
    fn from(c: TraceConfig) -> Self {
        let color_mode = match c.color_mode.as_str() {
            "binary" => ColorMode::Binary,
            _ => ColorMode::Color,
        };
        let hierarchical = match c.hierarchical.as_str() {
            "cutout" => Hierarchical::Cutout,
            _ => Hierarchical::Stacked,
        };
        let mode = match c.mode.as_str() {
            "polygon" => PathSimplifyMode::Polygon,
            "none" => PathSimplifyMode::None,
            _ => PathSimplifyMode::Spline,
        };

        Config {
            color_mode,
            hierarchical,
            filter_speckle: c.filter_speckle,
            color_precision: c.color_precision,
            layer_difference: c.layer_difference,
            mode,
            corner_threshold: c.corner_threshold,
            length_threshold: c.length_threshold,
            max_iterations: c.max_iterations,
            splice_threshold: c.splice_threshold,
            path_precision: c.path_precision,
        }
    }
}

pub fn trace_rgba_bytes(
    pixels: Vec<u8>,
    width: usize,
    height: usize,
    config: TraceConfig,
) -> Result<TraceOutput, String> {
    if pixels.len() != width * height * 4 {
        return Err(format!(
            "Invalid RGBA buffer length: expected {}, got {}",
            width * height * 4,
            pixels.len()
        ));
    }

    let img = ColorImage {
        pixels,
        width,
        height,
    };

    let svg_file = vtracer::convert(img, config.into())?;
    let svg = svg_file.to_string();
    let path_count = svg.matches("<path").count();

    Ok(TraceOutput { svg, path_count })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::presets::{preprocess, preset, Preprocess, PRESET_NAMES};

    /// White canvas with a red and a black square.
    fn fixture() -> Vec<u8> {
        let mut px = vec![255u8; 64 * 64 * 4];
        for y in 8..40 {
            for x in 8..40 {
                let color: [u8; 3] = if x < 24 { [220, 20, 20] } else { [10, 10, 10] };
                px[(y * 64 + x) * 4..][..3].copy_from_slice(&color);
            }
        }
        px
    }

    fn trace(name: &str) -> TraceOutput {
        let (pre, config) = preset(name).unwrap();
        let mut px = fixture();
        preprocess(&mut px, 64, 64, &pre);
        trace_rgba_bytes(px, 64, 64, config).unwrap()
    }

    #[test]
    fn every_preset_is_deterministic() {
        for name in PRESET_NAMES {
            let (a, b) = (trace(name), trace(name));
            assert!(a.path_count > 0, "{name} produced no paths");
            assert_eq!(a.svg, b.svg, "{name} is not deterministic");
        }
    }

    #[test]
    fn rejects_wrong_buffer_length() {
        assert!(trace_rgba_bytes(vec![0; 7], 2, 2, TraceConfig::default()).is_err());
    }

    #[test]
    fn unknown_preset() {
        assert!(preset("nope").is_none());
    }

    #[test]
    fn adaptive_threshold_survives_uneven_lighting() {
        // A dark-to-light gradient with one dark stroke in each half.
        let (w, h) = (128, 32);
        let mut px = vec![255u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let bg = 80 + x as u8;
                let v = if x == 20 || x == 108 { bg / 2 } else { bg };
                px[(y * w + x) * 4..][..3].fill(v);
            }
        }
        preprocess(&mut px, w, h, &Preprocess { adaptive: true, ..Default::default() });
        let at = |x: usize| px[(16 * w + x) * 4];
        assert_eq!((at(20), at(108), at(5), at(120)), (0, 0, 255, 255));
    }
}
