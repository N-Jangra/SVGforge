import { optimize } from "svgo/browser";

export interface OptimizeRequest {
  id: number;
  svg: string;
  precision: number;
}

export interface OptimizeResponse {
  id: number;
  svg?: string;
  error?: string;
}

self.onmessage = (event: MessageEvent<OptimizeRequest>) => {
  const { id, svg, precision } = event.data;
  try {
    // preset-default keeps viewBox (removeViewBox is not part of it) and merges paths.
    const result = optimize(svg, {
      multipass: true,
      floatPrecision: precision,
      plugins: /<g [^>]*id=/.test(svg)
        ? [{ name: "preset-default", params: { overrides: { collapseGroups: false, cleanupIds: false, moveElemsAttrsToGroup: false } } }]
        : ["preset-default"],
    });
    self.postMessage({ id, svg: result.data } satisfies OptimizeResponse);
  } catch (err) {
    self.postMessage({ id, error: String(err) } satisfies OptimizeResponse);
  }
};
