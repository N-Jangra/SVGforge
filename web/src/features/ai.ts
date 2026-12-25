let worker: Worker | null = null;

/** Foreground mask for the image; loads the model on first use. */
export async function aiMask(image: ImageData): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(image);
  worker ??= new Worker(new URL("../workers/ai.worker.ts", import.meta.url), { type: "module" });
  const w = worker;
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<{ mask?: Uint8Array; error?: string }>) =>
      e.data.mask ? resolve(e.data.mask) : reject(new Error(e.data.error));
    w.onerror = (e) => reject(new Error(e.message || "AI worker failed."));
    w.postMessage({ bitmap, width: image.width, height: image.height }, [bitmap]);
  });
}
