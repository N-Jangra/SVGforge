import init, { trace_rgba } from "../wasm/tracer_wasm";
import { runPipeline, type PipelineOptions } from "../utils/pipeline";
import { addGradients } from "../utils/gradients";
import { mirror } from "../utils/regions";
import { fromHex, nearest, toHex } from "../utils/palette";

export interface TraceConfig {
  colorMode: "color" | "binary";
  hierarchical: "stacked" | "cutout";
  mode: "spline" | "polygon" | "none";
  filterSpeckle: number;
  colorPrecision: number;
  layerDifference: number;
  cornerThreshold: number;
  lengthThreshold: number;
  maxIterations: number;
  spliceThreshold: number;
  pathPrecision: number | null;
}

export interface TraceRequest {
  jobId: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  config: TraceConfig;
  pipeline: PipelineOptions;
  gradients: boolean;
}

export interface TraceResponse {
  jobId: number;
  svg?: string;
  pathCount?: number;
  durationMs?: number;
  palette?: string[];
  error?: string;
}

let wasmReady: Promise<unknown> | null = null;

function ensureWasm() {
  if (!wasmReady) {
    wasmReady = init();
  }
  return wasmReady;
}

function snapFills(svg: string, palette: string[]): string {
  const colors = palette.map(fromHex);
  return svg.replace(/fill="(#[0-9a-fA-F]{6})"/g, (_, hex: string) =>
    `fill="${toHex(colors[nearest(colors, ...fromHex(hex))])}"`
  );
}

self.onmessage = async (event: MessageEvent<TraceRequest>) => {
  const { jobId, buffer, width, height, config, pipeline, gradients } = event.data;

  try {
    await ensureWasm();
    const start = performance.now();
    const original = gradients ? new Uint8ClampedArray(buffer.slice(0)) : null;
    if (original) mirror(original, width, height, pipeline.mirror);
    const palette = runPipeline(new Uint8ClampedArray(buffer), width, height, pipeline);
    const pixels = new Uint8Array(buffer);
    const rawResult = trace_rgba(pixels, width, height, JSON.stringify(config));
    const parsed: { svg: string; pathCount: number } = JSON.parse(rawResult);

    const response: TraceResponse = {
      jobId,
      // The tracer averages colors inside a cluster, so snap them back.
      svg: (() => {
        const svg = palette.length ? snapFills(parsed.svg, palette) : parsed.svg;
        return original ? addGradients(svg, original, width, height) : svg;
      })(),
      palette,
      pathCount: parsed.pathCount,
      durationMs: Math.round(performance.now() - start),
    };
    self.postMessage(response);
  } catch (err) {
    const response: TraceResponse = {
      jobId,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
