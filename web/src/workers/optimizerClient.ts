import type { OptimizeRequest, OptimizeResponse } from "./optimizer.worker";

/** Separate from the tracer so aborting a trace never kills an export. */
export class OptimizerClient {
  private worker = new Worker(new URL("./optimizer.worker.ts", import.meta.url), {
    type: "module",
  });
  private nextId = 0;
  private pending = new Map<number, (res: OptimizeResponse) => void>();

  constructor() {
    this.worker.onmessage = (event: MessageEvent<OptimizeResponse>) => {
      this.pending.get(event.data.id)?.(event.data);
      this.pending.delete(event.data.id);
    };
  }

  optimize(svg: string, precision: number): Promise<string> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, (res) =>
        res.svg ? resolve(res.svg) : reject(new Error(res.error ?? "SVGO failed."))
      );
      this.worker.postMessage({ id, svg, precision } satisfies OptimizeRequest);
    });
  }
}
