/** User-drawn areas, stored relative to the image so they survive resizing. */
export interface Region {
  action: "keep" | "remove" | "fill";
  /** polygon: filled outline. stroke: brushed line. seed: similar colors around a point. */
  shape: "polygon" | "stroke" | "seed";
  points: [number, number][];
  /** Brush radius as a fraction of the image width. */
  radius?: number;
  color?: string;
}

export type Mirror = "none" | "left" | "right" | "top";

/** Copies one half onto the other. */
export function mirror(d: Uint8ClampedArray, w: number, h: number, side: Mirror): void {
  if (side === "none") return;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let sx = x, sy = y;
      if (side === "left" && x >= w / 2) sx = w - 1 - x;
      if (side === "right" && x < w / 2) sx = w - 1 - x;
      if (side === "top" && y >= h / 2) sy = h - 1 - y;
      if (sx !== x || sy !== y)
        d.copyWithin((y * w + x) * 4, (sy * w + sx) * 4, (sy * w + sx) * 4 + 4);
    }
}

function rasterize(region: Region, w: number, h: number): Uint8ClampedArray {
  const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true })!;
  ctx.beginPath();
  region.points.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
  if (region.shape === "polygon") ctx.fill();
  else {
    if (region.points.length === 1) ctx.lineTo(region.points[0][0] * w + 0.01, region.points[0][1] * h);
    ctx.lineWidth = Math.max(1, (region.radius ?? 0.01) * w * 2);
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.stroke();
  }
  return ctx.getImageData(0, 0, w, h).data;
}

/** Pixels connected to the seed whose original color is close to it. */
function flood(original: Uint8ClampedArray, w: number, h: number, [x, y]: [number, number]): Uint8Array {
  const mask = new Uint8Array(w * h);
  const start = Math.min(h - 1, Math.floor(y * h)) * w + Math.min(w - 1, Math.floor(x * w));
  const stack = [start];
  mask[start] = 1;
  while (stack.length) {
    const p = stack.pop()!;
    const px = p % w;
    for (const q of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, p - w, p + w]) {
      if (q < 0 || q >= w * h || mask[q]) continue;
      const diff = Math.hypot(
        original[q * 4] - original[start * 4],
        original[q * 4 + 1] - original[start * 4 + 1],
        original[q * 4 + 2] - original[start * 4 + 2]
      );
      if (diff < 40) {
        mask[q] = 1;
        stack.push(q);
      }
    }
  }
  return mask;
}

export function applyRegions(
  d: Uint8ClampedArray,
  original: Uint8ClampedArray,
  w: number,
  h: number,
  regions: Region[]
): void {
  for (const region of regions) {
    const seeded = region.shape === "seed" ? flood(original, w, h, region.points[0]) : null;
    const drawn = seeded ? null : rasterize(region, w, h);
    const color = region.color ? [1, 3, 5].map((i) => parseInt(region.color!.slice(i, i + 2), 16)) : null;
    for (let p = 0; p < w * h; p++) {
      if (seeded ? !seeded[p] : drawn![p * 4 + 3] < 128) continue;
      const i = p * 4;
      if (region.action === "remove") d[i + 3] = 0;
      else if (region.action === "keep") {
        d.set(original.subarray(i, i + 3), i);
        d[i + 3] = 255;
      } else if (color) {
        d.set(color, i);
        d[i + 3] = 255;
      }
    }
  }
}
