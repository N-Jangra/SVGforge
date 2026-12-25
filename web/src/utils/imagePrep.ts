import type { PreprocessOptions } from "./presets";

export interface PreparedImage {
  imageData: ImageData;
  /** Unfiltered (but downscaled) pixels, for the before/after view. */
  previewUrl: string;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  wasDownscaled: boolean;
}

function createCanvas(
  width: number,
  height: number
): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export interface Geometry {
  maxEdge: number;
  flattenBg: string | null;
  /** 0 keeps the source size; one side alone keeps the aspect ratio. */
  width: number;
  height: number;
  crop: { top: number; right: number; bottom: number; left: number };
  antialias: boolean;
  deskew: boolean;
}

const MAX_RESIZE = 4096;

/** Decodes, crops, resizes and straightens. Pixel filters run in the worker. */
export async function prepareImageForTracing(
  source: Blob | File,
  options: Geometry
): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(source);

  try {
    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;
    const { crop } = options;
    const sx = Math.min(crop.left, originalWidth - 1);
    const sy = Math.min(crop.top, originalHeight - 1);
    const sw = Math.max(1, originalWidth - sx - crop.right);
    const sh = Math.max(1, originalHeight - sy - crop.bottom);

    let width = options.width || (options.height ? Math.round((sw * options.height) / sh) : sw);
    let height = options.height || (options.width ? Math.round((sh * options.width) / sw) : sh);
    let wasDownscaled = false;

    // An explicit size wins over the preset's cap, within a hard limit.
    const cap = options.width || options.height ? MAX_RESIZE : options.maxEdge;
    if (cap > 0 && Math.max(width, height) > cap) {
      const scale = cap / Math.max(width, height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
      wasDownscaled = true;
    }

    const canvas = createCanvas(Math.max(1, width), Math.max(1, height));
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null;

    if (!ctx) {
      throw new Error("Failed to acquire 2D canvas context.");
    }

    ctx.imageSmoothingEnabled = options.antialias;
    ctx.imageSmoothingQuality = "high";
    const draw = () => ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
    draw();

    if (options.deskew) {
      const angle = estimateSkew(ctx.getImageData(0, 0, width, height));
      if (angle !== 0) {
        const straight = createCanvas(width, height);
        const sctx = straight.getContext("2d") as CanvasRenderingContext2D;
        sctx.drawImage(canvas, 0, 0);
        ctx.fillStyle = options.flattenBg ?? "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.save();
        ctx.translate(width / 2, height / 2);
        ctx.rotate((-angle * Math.PI) / 180);
        ctx.drawImage(straight, -width / 2, -height / 2);
        ctx.restore();
      }
    }
    const previewUrl = URL.createObjectURL(await toPngBlob(canvas));

    if (options.flattenBg) {
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = options.flattenBg;
      ctx.fillRect(0, 0, width, height);
    }

    return {
      imageData: ctx.getImageData(0, 0, width, height),
      previewUrl,
      originalWidth,
      originalHeight,
      width,
      height,
      wasDownscaled,
    };
  } finally {
    bitmap.close();
  }
}

/** Angle (degrees) whose row projection of dark pixels is the most peaked. */
function estimateSkew({ data, width, height }: ImageData): number {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 400));
  const points: [number, number][] = [];
  for (let y = 0; y < height; y += step)
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] > 128 && data[i] + data[i + 1] + data[i + 2] < 384) points.push([x / step, y / step]);
    }
  if (points.length < 20) return 0;

  const score = (deg: number) => {
    const t = Math.tan((deg * Math.PI) / 180);
    const rows = new Map<number, number>();
    for (const [x, y] of points) {
      const row = Math.round(y - x * t);
      rows.set(row, (rows.get(row) ?? 0) + 1);
    }
    let sum = 0;
    rows.forEach((n) => (sum += n * n));
    return sum;
  };
  let best = 0, bestScore = score(0) * 1.02; // Leave straight images alone.
  for (let deg = -15; deg <= 15; deg += 0.5) {
    const s = score(deg);
    if (s > bestScore) { best = deg; bestScore = s; }
  }
  return best;
}

export function toPngBlob(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<Blob> {
  if (!(canvas instanceof HTMLCanvasElement)) return canvas.convertToBlob({ type: "image/png" });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed."))), "image/png")
  );
}

/** Bradley-Roth threshold over grayscale RGBA pixels, using an integral image. */
export function adaptiveThreshold(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  invert: boolean
): void {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[(y * width + x) * 4];
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
    }
  }
  const r = Math.max(7, Math.floor(Math.max(width, height) / 32));
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width, x + r + 1);
      const total =
        sum[y1 * stride + x1] + sum[y0 * stride + x0] -
        sum[y0 * stride + x1] - sum[y1 * stride + x0];
      const i = (y * width + x) * 4;
      let v = data[i] < (total / ((x1 - x0) * (y1 - y0))) * 0.85 ? 0 : 255;
      if (invert) v = 255 - v;
      data[i] = data[i + 1] = data[i + 2] = v;
    }
  }
}

export function applyPixelFilters(
  data: Uint8ClampedArray,
  opts: PreprocessOptions
): void {
  const needsPass =
    opts.brightness !== 0 ||
    opts.contrast !== 0 ||
    opts.grayscale ||
    opts.threshold !== null ||
    opts.adaptive ||
    opts.invert;

  if (!needsPass) return;

  const c = (opts.contrast / 100) * 255;
  const contrastFactor = (259 * (c + 255)) / (255 * (259 - c));
  const brightnessOffset = (opts.brightness / 100) * 255;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;

    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    if (opts.brightness !== 0) {
      r += brightnessOffset;
      g += brightnessOffset;
      b += brightnessOffset;
    }

    if (opts.contrast !== 0) {
      r = contrastFactor * (r - 128) + 128;
      g = contrastFactor * (g - 128) + 128;
      b = contrastFactor * (b - 128) + 128;
    }

    r = r < 0 ? 0 : r > 255 ? 255 : r;
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    b = b < 0 ? 0 : b > 255 ? 255 : b;

    if (opts.grayscale || opts.threshold !== null || opts.adaptive) {
      let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (opts.threshold !== null) {
        lum = lum >= opts.threshold ? 255 : 0;
      }
      r = g = b = lum;
    }

    // Adaptive thresholding inverts afterwards, on its own output.
    if (opts.invert && !opts.adaptive) {
      r = 255 - r;
      g = 255 - g;
      b = 255 - b;
    }

    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}
