/** Named line-art filters. Each produces black lines on white. */
import { adaptiveThreshold } from "./imagePrep";
import { blur, luma, median, sharpen } from "./filters";

export type Strength = "light" | "medium" | "strong";

type Recipe =
  | { kind: "gradient"; k: [number, number]; blur: number; cut: number }
  | { kind: "laplacian"; blur: number; cut: number }
  | { kind: "dog"; radius: number; cut: number }
  | { kind: "local"; blur: number; median: number; sharpen: number }
  | { kind: "hatch"; spacing: number }
  | { kind: "halftone"; cell: number };

export const LINE_FILTERS: Record<string, { group: string; label: string; recipe: Recipe }> = {};

function group(name: string, prefix: string, recipes: Recipe[]) {
  recipes.forEach((recipe, i) => {
    LINE_FILTERS[`${prefix.toLowerCase()}${i + 1}`] = { group: name, label: `${prefix} ${i + 1}`, recipe };
  });
}

group("Edge detection", "Edge", [
  { kind: "gradient", k: [1, 2], blur: 0, cut: 90 }, // Sobel
  { kind: "gradient", k: [1, 2], blur: 1, cut: 60 }, // Sobel, smoothed
  { kind: "gradient", k: [1, 1], blur: 1, cut: 50 }, // Prewitt
  { kind: "gradient", k: [3, 10], blur: 1, cut: 80 }, // Scharr
  { kind: "laplacian", blur: 1, cut: 18 },
  { kind: "dog", radius: 2, cut: 8 },
]);
group("Internal details", "Internal", [
  { kind: "local", blur: 0, median: 0, sharpen: 0 },
  { kind: "local", blur: 1, median: 0, sharpen: 0 },
  { kind: "local", blur: 0, median: 1, sharpen: 1 },
  { kind: "dog", radius: 4, cut: 6 },
  { kind: "dog", radius: 8, cut: 10 },
]);
group("Smooth & clean", "Smooth", [
  { kind: "local", blur: 2, median: 0, sharpen: 0 },
  { kind: "local", blur: 1, median: 2, sharpen: 0 },
]);
group("Smooth & clean", "Clean", [{ kind: "gradient", k: [1, 2], blur: 2, cut: 55 }]);
group("Sharp & detail", "Sharp", [{ kind: "local", blur: 0, median: 0, sharpen: 2 }]);
group("Sharp & detail", "Detail", [{ kind: "dog", radius: 1, cut: 4 }]);
group("Artistic", "Artistic", [
  { kind: "hatch", spacing: 6 },
  { kind: "halftone", cell: 8 },
]);

export function applyLineFilter(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  id: string,
  strength: Strength
): void {
  const recipe = LINE_FILTERS[id]?.recipe;
  if (!recipe) return;
  // Stronger means more lines, so a lower cut-off.
  const scale = strength === "light" ? 1.5 : strength === "strong" ? 0.6 : 1;

  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    d[i] = d[i + 1] = d[i + 2] = luma(d, i) * a + 255 * (1 - a);
    d[i + 3] = 255;
  }
  const paint = (i: number, ink: boolean) => {
    d[i] = d[i + 1] = d[i + 2] = ink ? 0 : 255;
  };

  if (recipe.kind === "local") {
    median(d, w, h, recipe.median);
    blur(d, w, h, recipe.blur);
    if (recipe.sharpen) sharpen(d, w, h, recipe.sharpen);
    adaptiveThreshold(d, w, h, false);
    if (strength === "strong") thicken(d, w, h);
    if (strength === "light") median(d, w, h, 1);
    return;
  }

  if (recipe.kind === "gradient" || recipe.kind === "laplacian") blur(d, w, h, recipe.blur);
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4];
  const at = (x: number, y: number) =>
    g[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];

  if (recipe.kind === "dog") {
    const wide = d.slice();
    blur(wide, w, h, recipe.radius * 2);
    blur(d, w, h, recipe.radius >> 1);
    for (let i = 0; i < d.length; i += 4) paint(i, wide[i] - d[i] > recipe.cut * scale);
    return;
  }

  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (recipe.kind === "gradient") {
        const [a, b] = recipe.k;
        const gx =
          a * (at(x + 1, y - 1) - at(x - 1, y - 1) + at(x + 1, y + 1) - at(x - 1, y + 1)) +
          b * (at(x + 1, y) - at(x - 1, y));
        const gy =
          a * (at(x - 1, y + 1) - at(x - 1, y - 1) + at(x + 1, y + 1) - at(x + 1, y - 1)) +
          b * (at(x, y + 1) - at(x, y - 1));
        paint(i, Math.hypot(gx, gy) / ((2 * a + b) / 4) > recipe.cut * scale);
      } else if (recipe.kind === "laplacian") {
        const v = at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1) - 4 * at(x, y);
        paint(i, v > recipe.cut * scale);
      } else if (recipe.kind === "hatch") {
        const v = at(x, y) / scale;
        const s = recipe.spacing;
        paint(
          i,
          (v < 190 && (x + y) % s < 2) || (v < 120 && (x - y + h * s) % s < 2) || v < 50
        );
      } else {
        const c = recipe.cell;
        const cx = x - (x % c) + c / 2, cy = y - (y % c) + c / 2;
        const dark = 1 - Math.min(255, at(Math.floor(cx), Math.floor(cy)) * scale) / 255;
        paint(i, Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < Math.sqrt(dark) * c * 0.65);
      }
    }
}

function thicken(d: Uint8ClampedArray, w: number, h: number): void {
  const src = d.slice();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if ((x + 1 < w && src[i + 4] === 0) || (y + 1 < h && src[i + w * 4] === 0))
        d[i] = d[i + 1] = d[i + 2] = 0;
    }
}
