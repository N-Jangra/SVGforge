/** Deterministic k-means color quantization. */
export type Rgb = [number, number, number];

export const toHex = (c: Rgb) =>
  "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();

export const fromHex = (hex: string): Rgb =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

export function nearest(palette: Rgb[], r: number, g: number, b: number): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const [pr, pg, pb] = palette[i];
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export function extractPalette(d: Uint8ClampedArray, count: number): Rgb[] {
  const pixels: Rgb[] = [];
  const step = 4 * Math.max(1, Math.floor(d.length / 4 / 20000));
  for (let i = 0; i < d.length; i += step)
    if (d[i + 3] >= 128) pixels.push([d[i], d[i + 1], d[i + 2]]);
  if (pixels.length === 0) return [];

  // Start from the most common color, then repeatedly take the farthest one.
  const bins = new Map<number, number>();
  for (const [r, g, b] of pixels) {
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    bins.set(key, (bins.get(key) ?? 0) + 1);
  }
  const top = [...bins].sort((a, b) => b[1] - a[1])[0][0];
  const centers: Rgb[] = [[(top >> 8) * 16 + 8, ((top >> 4) & 15) * 16 + 8, (top & 15) * 16 + 8]];
  const dist = pixels.map(() => Infinity);
  while (centers.length < count) {
    const last = centers[centers.length - 1];
    let far = 0;
    pixels.forEach((p, i) => {
      dist[i] = Math.min(dist[i], (p[0] - last[0]) ** 2 + (p[1] - last[1]) ** 2 + (p[2] - last[2]) ** 2);
      if (dist[i] > dist[far]) far = i;
    });
    if (dist[far] < 64) break; // Fewer distinct colors than asked for.
    centers.push([...pixels[far]]);
  }

  for (let round = 0; round < 8; round++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const [r, g, b] of pixels) {
      const s = sums[nearest(centers, r, g, b)];
      s[0] += r; s[1] += g; s[2] += b; s[3]++;
    }
    sums.forEach((s, i) => {
      if (s[3]) centers[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
    });
  }
  return centers.map((c) => c.map(Math.round) as Rgb);
}

/** Snaps every pixel to the palette; hidden colors become transparent. */
export function quantize(
  d: Uint8ClampedArray,
  palette: Rgb[],
  hidden: Set<string>,
  width = 0,
  /** Passes of majority voting, which removes banding and ragged edges. */
  tidy = 0
): void {
  const gone = palette.map((c) => hidden.has(toHex(c)));
  const CLEAR = palette.length;
  let index = new Uint16Array(d.length / 4);
  for (let p = 0; p < index.length; p++) {
    const i = p * 4;
    index[p] = d[i + 3] < 128 ? CLEAR : nearest(palette, d[i], d[i + 1], d[i + 2]);
  }
  const votes = new Uint8Array(palette.length + 1);
  for (let pass = 0; pass < tidy && width > 0; pass++) {
    const next = index.slice();
    for (let p = width + 1; p < index.length - width - 1; p++) {
      const around = [p - width - 1, p - width, p - width + 1, p - 1, p, p + 1, p + width - 1, p + width, p + width + 1];
      for (const q of around) {
        const v = index[q];
        if (++votes[v] >= 5) next[p] = v;
      }
      for (const q of around) votes[index[q]] = 0;
    }
    index = next;
  }
  for (let p = 0; p < index.length; p++) {
    const i = p * 4;
    const n = index[p];
    if (n !== CLEAR) [d[i], d[i + 1], d[i + 2]] = palette[n];
    d[i + 3] = n === CLEAR || gone[n] ? 0 : 255;
  }
}
