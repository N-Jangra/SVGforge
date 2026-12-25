/** Pure RGBA pixel operations. They run inside the tracer worker. */

export type ColorFilter = "none" | "grayscale" | "bw" | "sepia" | "invert" | "posterize";

export const luma = (d: Uint8ClampedArray, i: number) =>
  0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

export function colorFilter(d: Uint8ClampedArray, kind: ColorFilter, threshold: number): void {
  if (kind === "none") return;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    if (kind === "grayscale") d[i] = d[i + 1] = d[i + 2] = luma(d, i);
    else if (kind === "bw") d[i] = d[i + 1] = d[i + 2] = luma(d, i) >= threshold ? 255 : 0;
    else if (kind === "sepia") {
      d[i] = 0.393 * r + 0.769 * g + 0.189 * b;
      d[i + 1] = 0.349 * r + 0.686 * g + 0.168 * b;
      d[i + 2] = 0.272 * r + 0.534 * g + 0.131 * b;
    } else for (let c = 0; c < 3; c++) {
      d[i + c] = kind === "invert" ? 255 - d[i + c] : Math.round(d[i + c] / 85) * 85;
    }
  }
}

/** Stretches luminance so the darkest and lightest 0.5% become black and white. */
export function normalize(d: Uint8ClampedArray): void {
  const hist = histogram(d);
  const clip = (d.length / 4) * 0.005;
  let lo = 0, hi = 255;
  for (let n = 0; lo < 255 && (n += hist[lo]) <= clip; lo++);
  for (let n = 0; hi > 0 && (n += hist[hi]) <= clip; hi--);
  if (hi <= lo) return;
  for (let i = 0; i < d.length; i += 4)
    for (let c = 0; c < 3; c++) d[i + c] = ((d[i + c] - lo) * 255) / (hi - lo);
}

export function equalize(d: Uint8ClampedArray): void {
  const hist = histogram(d);
  const cdf = new Float64Array(256);
  hist.reduce((sum, n, v) => (cdf[v] = sum + n), 0);
  const min = cdf.find((v) => v > 0) ?? 0;
  const range = cdf[255] - min;
  if (range <= 0) return;
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(luma(d, i));
    const delta = ((cdf[y] - min) / range) * 255 - y;
    for (let c = 0; c < 3; c++) d[i + c] += delta;
  }
}

function histogram(d: Uint8ClampedArray): number[] {
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < d.length; i += 4) hist[Math.round(luma(d, i))]++;
  return hist;
}

export function enhance(d: Uint8ClampedArray): void {
  for (let i = 0; i < d.length; i += 4) {
    const y = luma(d, i);
    for (let c = 0; c < 3; c++) d[i + c] = (y + (d[i + c] - y) * 1.25 - 128) * 1.12 + 128;
  }
}

export function median(d: Uint8ClampedArray, w: number, h: number, passes = 1): void {
  const win = new Array<number>(9);
  for (let p = 0; p < passes; p++) {
    const src = d.slice();
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++)
        for (let c = 0; c < 3; c++) {
          let n = 0;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) win[n++] = src[((y + dy) * w + x + dx) * 4 + c];
          win.sort((a, b) => a - b);
          d[(y * w + x) * 4 + c] = win[4];
        }
  }
}

/** Separable box blur of the color channels. */
export function blur(d: Uint8ClampedArray, w: number, h: number, radius: number): void {
  if (radius < 1) return;
  const line = new Float64Array(Math.max(w, h));
  const pass = (count: number, length: number, at: (l: number, i: number) => number) => {
    for (let l = 0; l < count; l++)
      for (let c = 0; c < 3; c++) {
        for (let i = 0; i < length; i++) line[i] = d[at(l, i) + c];
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += line[Math.min(length - 1, Math.max(0, k))];
        for (let i = 0; i < length; i++) {
          d[at(l, i) + c] = sum / (2 * radius + 1);
          sum += line[Math.min(length - 1, i + radius + 1)] - line[Math.max(0, i - radius)];
        }
      }
  };
  pass(h, w, (y, x) => (y * w + x) * 4);
  pass(w, h, (x, y) => (y * w + x) * 4);
}

export function sharpen(d: Uint8ClampedArray, w: number, h: number, amount = 0.8): void {
  const soft = d.slice();
  blur(soft, w, h, 1);
  for (let i = 0; i < d.length; i += 4)
    for (let c = 0; c < 3; c++) d[i + c] += (d[i + c] - soft[i + c]) * amount;
}

/**
 * Makes the backdrop transparent. Floods in from the border through smooth
 * changes, so glows and vignettes go with it while hard edges stop it.
 */
export function removeBackground(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number,
  holes: boolean
): void {
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  const opaque = border.filter((p) => d[p * 4 + 3] >= 128);
  if (opaque.length === 0) return;
  const bg = [0, 1, 2].map(
    (c) => opaque.map((p) => d[p * 4 + c]).sort((a, b) => a - b)[opaque.length >> 1]
  );

  const fromBg = (p: number) =>
    Math.hypot(d[p * 4] - bg[0], d[p * 4 + 1] - bg[1], d[p * 4 + 2] - bg[2]);
  const between = (p: number, q: number) =>
    Math.hypot(d[p * 4] - d[q * 4], d[p * 4 + 1] - d[q * 4 + 1], d[p * 4 + 2] - d[q * 4 + 2]);
  const limit = 24 + strength * 1.6;
  const step = 6 + strength * 0.2;
  const tight = 14 + strength * 0.3;

  const gone = new Uint8Array(w * h);
  const stack: number[] = [];
  const take = (p: number) => {
    gone[p] = 1;
    stack.push(p);
  };
  for (const p of opaque) if (!gone[p] && fromBg(p) < limit) take(p);
  if (holes) for (let p = 0; p < w * h; p++) if (!gone[p] && fromBg(p) < tight) take(p);

  const neighbours = (p: number) => {
    const x = p % w;
    return [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w].filter((q) => q >= 0 && q < w * h);
  };
  while (stack.length) {
    const p = stack.pop()!;
    for (const q of neighbours(p))
      if (!gone[q] && fromBg(q) < limit && between(p, q) < step) take(q);
  }
  // Eat the last of the glow and the anti-aliased rim. A few passes only, and a
  // hard edge stops it, so dark artwork next to the backdrop survives.
  for (let pass = 0; pass < 6; pass++) {
    const rim: number[] = [];
    for (let p = 0; p < w * h; p++)
      if (!gone[p] && fromBg(p) < limit * 1.6 && neighbours(p).some((q) => gone[q] && between(p, q) < step * 2))
        rim.push(p);
    for (const p of rim) gone[p] = 1;
  }
  for (let p = 0; p < w * h; p++) if (gone[p]) d[p * 4 + 3] = 0;
}
