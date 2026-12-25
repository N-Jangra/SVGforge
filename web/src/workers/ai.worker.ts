/** Background segmentation with the U-2-Netp model, run locally. */
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.wasm.numThreads = 1;

const SIZE = 320;
let session: Promise<ort.InferenceSession> | null = null;

self.onmessage = async (event: MessageEvent<{ bitmap: ImageBitmap; width: number; height: number }>) => {
  const { bitmap, width, height } = event.data;
  try {
    session ??= ort.InferenceSession.create("/models/u2netp.onnx");
    const model = await session;

    const ctx = new OffscreenCanvas(SIZE, SIZE).getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0, SIZE, SIZE);
    const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
    const input = new Float32Array(3 * SIZE * SIZE);
    const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
    for (let p = 0; p < SIZE * SIZE; p++)
      for (let c = 0; c < 3; c++) input[c * SIZE * SIZE + p] = (data[p * 4 + c] / 255 - mean[c]) / std[c];

    const outputs = await model.run({ [model.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
    const out = outputs[model.outputNames[0]].data as Float32Array;
    let lo = Infinity, hi = -Infinity;
    for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); }

    // Scale the 320px mask back up to the image.
    const small = new ImageData(SIZE, SIZE);
    for (let p = 0; p < SIZE * SIZE; p++) small.data[p * 4 + 3] = ((out[p] - lo) / (hi - lo || 1)) * 255;
    const source = new OffscreenCanvas(SIZE, SIZE);
    source.getContext("2d")!.putImageData(small, 0, 0);
    const full = new OffscreenCanvas(width, height).getContext("2d")!;
    full.drawImage(source, 0, 0, width, height);
    const pixels = full.getImageData(0, 0, width, height).data;
    const mask = new Uint8Array(width * height);
    for (let p = 0; p < mask.length; p++) mask[p] = pixels[p * 4 + 3];
    self.postMessage({ mask }, { transfer: [mask.buffer] });
  } catch (err) {
    session = null;
    self.postMessage({ error: String(err) });
  }
};
