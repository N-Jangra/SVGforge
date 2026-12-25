import type { TraceConfig, TraceRequest, TraceResponse } from "./tracer.worker";
import type { PipelineOptions } from "../utils/pipeline";

export const DEFAULT_CONFIG: TraceConfig = {
  colorMode: "color",
  hierarchical: "stacked",
  mode: "spline",
  filterSpeckle: 4,
  colorPrecision: 6,
  layerDifference: 16,
  cornerThreshold: 60,
  lengthThreshold: 4.0,
  maxIterations: 10,
  spliceThreshold: 45,
  pathPrecision: 2,
};

export class TracerClient {
  private worker: Worker;
  private latestJobId = 0;
  private pending = new Map<
    number,
    { resolve: (res: TraceResponse) => void; reject: (err: Error) => void }
  >();

  constructor() {
    this.worker = this.spawn();
  }

  private spawn(): Worker {
    const worker = new Worker(new URL("./tracer.worker.ts", import.meta.url), {
      type: "module",
    });

    worker.onmessage = (event: MessageEvent<TraceResponse>) => {
      const res = event.data;
      const entry = this.pending.get(res.jobId);
      if (!entry) return;
      this.pending.delete(res.jobId);

      if (res.error) {
        entry.reject(new Error(res.error));
      } else {
        entry.resolve(res);
      }
    };
    worker.onerror = (event) => {
      this.rejectAll(new Error(event.message || "Tracing worker crashed."));
      worker.terminate();
      this.worker = this.spawn();
    };
    return worker;
  }

  /** Kills a running trace; WASM cannot be interrupted any other way. */
  abort(): void {
    if (this.pending.size === 0) return;
    this.worker.terminate();
    this.rejectAll(new DOMException("Trace superseded.", "AbortError"));
    this.worker = this.spawn();
  }

  private rejectAll(error: Error): void {
    this.pending.forEach((entry) => entry.reject(error));
    this.pending.clear();
  }

  traceImageData(
    imageData: ImageData,
    config: TraceConfig,
    pipeline: PipelineOptions,
    gradients = false
  ): Promise<TraceResponse> {
    this.abort();
    const jobId = ++this.latestJobId;
    const buffer = imageData.data.buffer.slice(0);

    const req: TraceRequest = {
      jobId,
      buffer,
      width: imageData.width,
      height: imageData.height,
      config,
      pipeline,
      gradients,
    };

    return new Promise((resolve, reject) => {
      this.pending.set(jobId, { resolve, reject });
      this.worker.postMessage(req, [buffer]);
    });
  }

  dispose() {
    this.worker.terminate();
    this.pending.clear();
  }
}
