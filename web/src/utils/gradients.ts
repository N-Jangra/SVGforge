/**
 * Gives paths a linear gradient fitted to the original pixels under them.
 * The flat fill attribute stays as the base color; the gradient is a style.
 */
export function addGradients(svg: string, original: Uint8ClampedArray, w: number, h: number): string {
  const paths = [...svg.matchAll(/<path d="([^"]*)" fill="(#[0-9a-fA-F]{6})" transform="translate\(([-\d.]+),([-\d.]+)\)"\/>/g)];
  if (paths.length === 0 || paths.length > 60000) return svg;

  // One pass: paint every path in a color that encodes its index.
  const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true })!;
  paths.forEach(([, d, , tx, ty], n) => {
    ctx.setTransform(1, 0, 0, 1, Number(tx), Number(ty));
    ctx.fillStyle = "#" + (n + 1).toString(16).padStart(6, "0");
    ctx.fill(new Path2D(d));
  });
  const ids = ctx.getImageData(0, 0, w, h).data;
  const idAt = (i: number) => (ids[i + 3] === 255 ? (ids[i] << 16) | (ids[i + 1] << 8) | ids[i + 2] : 0);

  // n, x, y, xx, yy, xy, then per channel: c, xc, yc
  const sums = new Float64Array(paths.length * 15);
  const box = paths.map(() => [w, h, 0, 0]);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const id = idAt(i);
      // Skip anti-aliased edges, whose color decodes to the wrong path.
      if (!id || id > paths.length || idAt(i + 4) !== id || idAt(i - 4) !== id || original[i + 3] < 128) continue;
      const s = (id - 1) * 15;
      sums[s]++; sums[s + 1] += x; sums[s + 2] += y;
      sums[s + 3] += x * x; sums[s + 4] += y * y; sums[s + 5] += x * y;
      for (let c = 0; c < 3; c++) {
        const v = original[i + c];
        sums[s + 6 + c * 3] += v; sums[s + 7 + c * 3] += x * v; sums[s + 8 + c * 3] += y * v;
      }
      const b = box[id - 1];
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
    }

  const defs: string[] = [];
  const styled = new Map<number, string>();
  paths.forEach((match, n) => {
    const s = n * 15;
    const count = sums[s];
    if (count < 64) return;
    const mx = sums[s + 1] / count, my = sums[s + 2] / count;
    const vxx = sums[s + 3] / count - mx * mx;
    const vyy = sums[s + 4] / count - my * my;
    const vxy = sums[s + 5] / count - mx * my;
    const det = vxx * vyy - vxy * vxy;
    if (det < 1) return;

    const fit = [0, 1, 2].map((c) => {
      const mean = sums[s + 6 + c * 3] / count;
      const cx = sums[s + 7 + c * 3] / count - mx * mean;
      const cy = sums[s + 8 + c * 3] / count - my * mean;
      return { mean, gx: (cx * vyy - cy * vxy) / det, gy: (cy * vxx - cx * vxy) / det };
    });
    const gx = 0.2126 * fit[0].gx + 0.7152 * fit[1].gx + 0.0722 * fit[2].gx;
    const gy = 0.2126 * fit[0].gy + 0.7152 * fit[1].gy + 0.0722 * fit[2].gy;
    const length = Math.hypot(gx, gy);
    if (length === 0) return;
    const ux = gx / length, uy = gy / length;

    const [x0, y0, x1, y1] = box[n];
    const along = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => (x - mx) * ux + (y - my) * uy);
    const lo = Math.min(...along), hi = Math.max(...along);
    const colorAt = (t: number) =>
      "#" + fit.map((f) => Math.round(Math.min(255, Math.max(0, f.mean + (f.gx * ux + f.gy * uy) * t)))
        .toString(16).padStart(2, "0")).join("");
    const a = colorAt(lo), b = colorAt(hi);
    const contrast = Math.max(...[1, 3, 5].map((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))));
    if (contrast < 12) return;

    // Coordinates are local to the path, which is translated.
    const [tx, ty] = [Number(match[3]), Number(match[4])];
    const at = (t: number) => [(mx + ux * t - tx).toFixed(1), (my + uy * t - ty).toFixed(1)];
    const [p, q] = [at(lo), at(hi)];
    defs.push(
      `<linearGradient id="sfg${n}" gradientUnits="userSpaceOnUse" x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}">` +
        `<stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`
    );
    styled.set(match.index!, match[0].replace("/>", ` style="fill:url(#sfg${n})"/>`));
  });
  if (defs.length === 0) return svg;

  let out = "", last = 0;
  for (const match of paths) {
    const next = styled.get(match.index!);
    if (!next) continue;
    out += svg.slice(last, match.index) + next;
    last = match.index! + match[0].length;
  }
  return (out + svg.slice(last)).replace(/<svg[^>]*>/, (root) => `${root}<defs>${defs.join("")}</defs>`);
}
