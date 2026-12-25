use tracer_core::{trace_rgba_bytes, TraceConfig};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn trace_rgba(
    pixels: &[u8],
    width: u32,
    height: u32,
    config_json: &str,
) -> Result<String, JsValue> {
    let config: TraceConfig = if config_json.trim().is_empty() {
        TraceConfig::default()
    } else {
        serde_json::from_str(config_json)
            .map_err(|e| JsValue::from_str(&format!("Invalid config JSON: {e}")))?
    };

    let output = trace_rgba_bytes(pixels.to_vec(), width as usize, height as usize, config)
        .map_err(|e| JsValue::from_str(&e))?;

    serde_json::to_string(&output)
        .map_err(|e| JsValue::from_str(&format!("Serialization error: {e}")))
}
