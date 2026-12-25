/** Helpers for the option panels: form values, palette UI, export extras. */
import type { Geometry } from "../utils/imagePrep";
import type { PreprocessOptions } from "../utils/presets";
import { extractPalette, toHex } from "../utils/palette";

const input = (id: string) => document.getElementById(id) as HTMLInputElement;

export const checked = (name: string) => input(`${name}-check`).checked;

export function numberOr(id: string, fallback: number): number {
  const raw = input(id).value.trim();
  const n = Number(raw);
  return raw === "" || !Number.isFinite(n) ? fallback : Math.max(0, n);
}

export const lengthFromDetail = (detail: number) => Math.round((10 - detail * 0.065) * 10) / 10;
export const detailFromLength = (length: number) => Math.round((10 - length) / 0.065);

export function readGeometry(pre: PreprocessOptions): Geometry {
  const n = (id: string) => Math.round(numberOr(id, 0));
  return {
    maxEdge: pre.maxEdge,
    flattenBg: pre.flattenBg,
    width: n("resize-width"),
    height: n("resize-height"),
    crop: { top: n("crop-top"), right: n("crop-right"), bottom: n("crop-bottom"), left: n("crop-left") },
    antialias: checked("antialias"),
    deskew: checked("deskew"),
  };
}

export class PaletteState {
  fixed: string[] | null = null;
  hidden = new Set<string>();
  /** Colors that stay in the palette whatever the color count is. */
  locked = new Set<string>();

  reset(): void {
    this.fixed = null;
    this.hidden.clear();
  }

  toggle(color: string): void {
    if (!this.hidden.delete(color)) this.hidden.add(color);
  }
}

export function renderSwatches(
  root: HTMLElement,
  fills: string[],
  hidden: Set<string>,
  locked: Set<string>,
  areas: Map<string, number>,
  actions: {
    recolor(from: string, to: string): void;
    toggle(color: string): void;
    lock(color: string): void;
    hover(color: string | null): void;
  }
): void {
  // Photos can produce thousands of fills; a palette that long is useless.
  const shown = [...fills.slice(0, 32), ...hidden];
  root.replaceChildren(
    ...shown.map((color) => {
      const gone = hidden.has(color);
      const row = document.createElement("div");
      row.className = gone ? "swatch gone" : "swatch";
      row.dataset.color = color;
      const share = areas.get(color);
      row.title = gone ? "Hidden" : `${color}${share === undefined ? "" : ` · ${share}% of the art`}. Drag onto another to merge.`;

      // Drag one color onto another to merge them.
      row.draggable = !gone;
      row.addEventListener("dragstart", (e) => e.dataTransfer!.setData("text/x-color", color));
      row.addEventListener("dragover", (e) => e.preventDefault());
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const from = e.dataTransfer!.getData("text/x-color");
        if (from && from !== color && !gone) actions.recolor(from, color);
      });
      row.addEventListener("mouseenter", () => actions.hover(color));
      row.addEventListener("mouseleave", () => actions.hover(null));

      const picker = document.createElement("input");
      picker.type = "color";
      const hex = document.createElement("input");
      hex.type = "text";
      for (const field of [picker, hex]) {
        field.value = field === picker ? color.toLowerCase() : color;
        field.disabled = gone;
        field.setAttribute("aria-label", `${field === picker ? "Pick" : "Hex code for"} ${color}`);
        field.addEventListener("change", () => {
          const next = field.value.trim().replace(/^#?/, "#").toUpperCase();
          if (/^#[0-9A-F]{6}$/.test(next)) actions.recolor(color, next);
          else field.value = color;
        });
      }

      const area = document.createElement("small");
      area.textContent = share === undefined ? "" : share === 0 ? "<1%" : `${share}%`;
      const lock = document.createElement("button");
      lock.className = "lock";
      lock.textContent = locked.has(color) ? "●" : "○";
      lock.title = locked.has(color) ? "Unlock color" : "Lock color";
      lock.setAttribute("aria-pressed", String(locked.has(color)));
      lock.setAttribute("aria-label", `Lock ${color}`);
      lock.addEventListener("click", () => actions.lock(color));

      const toggle = document.createElement("button");
      toggle.className = "toggle";
      toggle.textContent = gone ? "↺" : "✕";
      toggle.title = gone ? "Restore color" : "Make transparent";
      toggle.setAttribute("aria-label", `${toggle.title}: ${color}`);
      toggle.addEventListener("click", () => actions.toggle(color));
      row.append(picker, hex, area, lock, toggle);
      return row;
    })
  );
}

export function renderSuggested(
  root: HTMLElement,
  palettes: string[][],
  choose: (palette: string[]) => void
): void {
  root.replaceChildren(
    ...palettes.map((palette) => {
      const button = document.createElement("button");
      button.setAttribute("aria-label", `${palette.length} color palette`);
      for (const color of palette) {
        const chip = document.createElement("i");
        chip.style.background = color;
        button.appendChild(chip);
      }
      button.append(String(palette.length));
      button.addEventListener("click", () => choose(palette));
      return button;
    })
  );
}

/** Looks at a thumbnail to guess the image type and propose palettes. */
export async function analyze(file: Blob) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const bins = new Map<number, number>();
  let total = 0, grey = 0, mid = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    bins.set(key, (bins.get(key) ?? 0) + 1);
    total++;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 24) grey++;
    if (r + g + b > 180 && r + g + b < 585) mid++;
  }
  // How many coarse colors it takes to cover 90% of the picture.
  let covered = 0, needed = 0;
  for (const n of [...bins.values()].sort((a, b) => b - a)) {
    if (covered >= total * 0.9) break;
    covered += n;
    needed++;
  }
  const lineArt = grey > total * 0.95 && mid < total * 0.3 && needed <= 6;
  const type = lineArt ? "sketch" : needed <= 24 ? "logo" : "photo";
  const palettes = [2, 3, 4, 6, 8, 12, 16]
    .map((n) => extractPalette(data, n).map(toHex))
    // Images with few colors would repeat the same suggestion.
    .filter((p, i, all) => p.length > 0 && (i === 0 || p.length !== all[i - 1].length));
  return { type, palettes };
}

export function pickColor(img: HTMLImageElement, x: number, y: number): string | null {
  const r = img.getBoundingClientRect();
  if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(
    img,
    ((x - r.left) / r.width) * img.naturalWidth,
    ((y - r.top) / r.height) * img.naturalHeight,
    1, 1, 0, 0, 1, 1
  );
  const [red, green, blue, alpha] = ctx.getImageData(0, 0, 1, 1).data;
  return alpha < 128 ? null : toHex([red, green, blue]);
}

/** Adds registration marks and physical dimensions to an exported SVG. */
export function decorate(svg: string, opts: { marks: boolean; dpi: number }): string {
  if (!opts.marks && !opts.dpi) return svg;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  let [x, y, w, h] = root.getAttribute("viewBox")!.split(/[\s,]+/).map(Number);

  if (opts.marks) {
    const size = Math.max(w, h) * 0.02;
    const pad = size * 2;
    for (const [mx, my] of [[-pad, -pad], [w + size, -pad], [-pad, h + size], [w + size, h + size]]) {
      const rect = doc.createElementNS(root.namespaceURI, "rect");
      rect.setAttribute("x", String(x + mx));
      rect.setAttribute("y", String(y + my));
      rect.setAttribute("width", String(size));
      rect.setAttribute("height", String(size));
      rect.setAttribute("fill", "#000000");
      root.appendChild(rect);
    }
    [x, y, w, h] = [x - pad, y - pad, w + 2 * pad, h + 2 * pad];
    root.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
  }
  if (opts.dpi) {
    root.setAttribute("width", `${+(w / opts.dpi).toFixed(3)}in`);
    root.setAttribute("height", `${+(h / opts.dpi).toFixed(3)}in`);
  }
  return new XMLSerializer().serializeToString(doc);
}
