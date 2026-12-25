/** Organizer, background studio, batch, comparison, projects and extra exports. */
import type { CleanSvgEditor } from "../editor/cleanSvgEditor";
import type { Edit } from "../editor/edits";
import type { LayerRecord } from "../editor/layers";
import type { Region } from "../utils/regions";
import { fromHex, nearest, type Rgb } from "../utils/palette";
import { toPngBlob } from "../utils/imagePrep";
import { compose, type Backdrop } from "./compose";
import { dxf, ico, pdf, zip, type Shape } from "./formats";
import { cleanShapes } from "./shapes";
import type { PaletteState } from "../ui/options";

export interface StudioHost {
  editor: CleanSvgEditor;
  paint: PaletteState;
  regions: Region[];
  file(): File | null;
  open(file: File): Promise<void>;
  retrace(): Promise<void>;
  /** Traces any file with the current settings, without touching the editor. */
  traceFile(file: File, colors?: number): Promise<string>;
  settings(): Record<string, string | boolean>;
  restore(settings: Record<string, string | boolean>): void;
  /** Editor SVG with export-only additions applied. */
  exportSvg(): Promise<string>;
  status(text: string): void;
}

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const on = (id: string, event: string, fn: () => unknown) => $(id).addEventListener(event, () => guard(fn));
let report: (text: string) => void = () => {};

async function guard(fn: () => unknown) {
  try {
    await fn();
  } catch (err) {
    report(`Error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Draws SVG markup into a canvas whose longest side is `edge` pixels. */
export async function rasterize(svg: string, edge: number, square = false): Promise<HTMLCanvasElement> {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  const [, , w, h] = doc.getAttribute("viewBox")!.split(/[\s,]+/).map(Number);
  const scale = edge / Math.max(w, h);
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  doc.setAttribute("width", String(width));
  doc.setAttribute("height", String(height));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = square ? edge : width;
    canvas.height = square ? edge : height;
    canvas.getContext("2d")!.drawImage(img, (canvas.width - width) / 2, (canvas.height - height) / 2);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const pngBytes = async (c: HTMLCanvasElement) => new Uint8Array(await (await toPngBlob(c)).arrayBuffer());

export function backdrop(image: string | null): Backdrop {
  const value = (id: string) => $<HTMLSelectElement>(id).value;
  const checked = (id: string) => $(id).checked;
  return {
    fill: value("bd-fill") as Backdrop["fill"],
    color: value("bd-color"),
    color2: value("bd-color2"),
    image,
    frame: value("bd-frame") as Backdrop["frame"],
    padding: Number(value("bd-padding-range")),
    trim: checked("bd-trim-check"),
    outline: Number(value("bd-outline-range")),
    outlineColor: value("bd-outline-color"),
    shadow: checked("bd-shadow-check"),
  };
}

/** Union of all shapes, in artboard units. */
export function contentBox(editor: CleanSvgEditor) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const el of editor.visible()) {
    const shape = el as SVGGraphicsElement;
    const box = shape.getBBox();
    const t = shape.transform.baseVal.consolidate()?.matrix;
    x0 = Math.min(x0, box.x + (t?.e ?? 0));
    y0 = Math.min(y0, box.y + (t?.f ?? 0));
    x1 = Math.max(x1, box.x + box.width + (t?.e ?? 0));
    y1 = Math.max(y1, box.y + box.height + (t?.f ?? 0));
  }
  return x1 > x0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

const THEMES: Record<string, string[]> = {
  "Mono": ["#111111", "#555555", "#999999", "#EEEEEE"],
  "Ocean": ["#03212E", "#0B5563", "#1C9C9C", "#BFEFE6"],
  "Sunset": ["#2B1055", "#B3305B", "#F0803C", "#FFE3A3"],
  "Forest": ["#10261B", "#2F5D3A", "#8AAE5B", "#EEF3D2"],
};

const PALETTE_KEY = "svgforge-palettes";

export function initStudio(host: StudioHost) {
  report = host.status;
  const { editor, paint } = host;
  let backdropImage: string | null = null;
  const baseName = () => host.file()?.name.replace(/\.[^.]+$/, "") || "artwork";
  const needArt = () => {
    if (!editor.svg) throw new Error("Open an image first.");
  };

  const shapes = (): Shape[] =>
    editor.visible().filter((el) => el.getAttribute("d")).map((el) => {
      const t = (el as SVGGraphicsElement).transform.baseVal.consolidate()?.matrix;
      return {
        d: el.getAttribute("d")!, fill: el.getAttribute("fill") ?? "#000000", tx: t?.e ?? 0, ty: t?.f ?? 0,
        stroke: el.getAttribute("stroke") ?? undefined,
        strokeWidth: Number(el.getAttribute("stroke-width") ?? 1),
      };
    });
  const size = () => editor.svg!.viewBox.baseVal;

  // Color organizer
  /** Recolors so that each color takes the value the map gives it. */
  const remap = (map: (color: string) => string | undefined) =>
    editor.setFills(
      editor.editable().flatMap((el): [SVGElement, string][] => {
        const next = map(el.getAttribute("fill")?.toUpperCase() ?? "");
        return next ? [[el, next]] : [];
      })
    );

  on("btn-merge-similar", "click", () => {
    const fills = editor.fills(); // most used first
    const kept: Rgb[] = [];
    const to = new Map<string, string>();
    for (const color of fills) {
      const c = fromHex(color);
      const close = kept.find((k) => Math.hypot(k[0] - c[0], k[1] - c[1], k[2] - c[2]) < 56);
      if (close && !paint.locked.has(color)) to.set(color, fills.find((f) => fromHex(f).join() === close.join())!);
      else kept.push(c);
    }
    remap((c) => to.get(c));
    host.status(`Merged ${to.size} similar colors.`);
  });

  const saved = (): string[][] => JSON.parse(localStorage.getItem(PALETTE_KEY) ?? "[]");
  const fillThemes = () => {
    const select = $<HTMLSelectElement>("theme-select");
    select.replaceChildren(new Option("Apply a theme or saved palette…", ""));
    for (const [name, colors] of Object.entries(THEMES)) select.add(new Option(name, colors.join()));
    saved().forEach((colors, i) => select.add(new Option(`Saved palette ${i + 1} (${colors.length})`, colors.join())));
  };
  fillThemes();
  on("btn-save-palette", "click", () => {
    needArt();
    localStorage.setItem(PALETTE_KEY, JSON.stringify([...saved(), editor.fills().slice(0, 32)].slice(-12)));
    fillThemes();
    host.status("Palette saved on this device.");
  });
  on("theme-select", "change", () => {
    const select = $<HTMLSelectElement>("theme-select");
    if (!select.value || !editor.svg) return;
    const light = (c: string) => fromHex(c).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const theme = select.value.split(",").sort((a, b) => light(a) - light(b));
    const fills = editor.fills().filter((c) => !paint.locked.has(c)).sort((a, b) => light(a) - light(b));
    const map = new Map(fills.map((c, i) => [c, theme[Math.floor((i * theme.length) / fills.length)]]));
    remap((c) => map.get(c));
    select.value = "";
  });

  // Shape clean-up and cut check
  on("btn-clean-shapes", "click", () => {
    needArt();
    const r = cleanShapes(editor);
    host.status(`Rounded ${r.circles} circles and straightened ${r.straightened} shapes.`);
  });
  const tiny = () => {
    const min = Number($("cut-size").value) || 8;
    return editor.editable().filter((el) => {
      const b = (el as SVGGraphicsElement).getBBox();
      return Math.min(b.width, b.height) < min;
    });
  };
  on("btn-cut-check", "click", () => {
    needArt();
    const n = tiny().length;
    $("cut-result").textContent = n ? `${n} pieces are too small or thin to cut.` : "No pieces are too small.";
    $<HTMLButtonElement>("btn-cut-remove").disabled = n === 0;
  });
  on("btn-cut-remove", "click", () => {
    editor.removeShapes(tiny());
    $("cut-result").textContent = "Removed.";
    $<HTMLButtonElement>("btn-cut-remove").disabled = true;
  });

  // Background studio
  let previewTimer = 0;
  const preview = () => {
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(() => guard(async () => {
      const img = $<HTMLImageElement>("bd-preview");
      if (!editor.svg || !$<HTMLDetailsElement>("backdrop-section").open) return;
      img.src = (await rasterize(await host.exportSvg(), 260)).toDataURL();
      img.hidden = false;
    }), 250);
  };
  for (const id of ["bd-fill", "bd-color", "bd-color2", "bd-frame", "bd-padding-range", "bd-trim-check", "bd-outline-range", "bd-outline-color", "bd-shadow-check"])
    on(id, "input", () => {
      for (const r of ["bd-padding", "bd-outline"]) $(`${r}-val`).textContent = $(`${r}-range`).value;
      preview();
    });
  on("backdrop-section", "toggle", preview);
  on("bd-image", "change", () => {
    const file = $("bd-image").files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      backdropImage = reader.result as string;
      $<HTMLSelectElement>("bd-fill").value = "image";
      preview();
    };
    reader.readAsDataURL(file);
  });

  // Extra export formats
  on("btn-pdf", "click", () => {
    needArt();
    download(new Blob([pdf(shapes(), size().width, size().height) as BlobPart], { type: "application/pdf" }), `${baseName()}.pdf`);
  });
  on("btn-dxf", "click", () => {
    needArt();
    download(new Blob([dxf(shapes(), size().height)], { type: "application/dxf" }), `${baseName()}.dxf`);
  });
  on("btn-layers", "click", () => {
    needArt();
    const vb = size();
    const files = editor.fills().slice(0, 64).map((color, i) => ({
      name: `${baseName()}-${i + 1}-${color.slice(1)}.svg`,
      data:
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb.width} ${vb.height}">` +
        shapes().filter((s) => s.fill.toUpperCase() === color)
          .map((s) => `<path d="${s.d}" fill="${color}"${s.stroke ? ` stroke="${s.stroke}" stroke-width="${s.strokeWidth}"` : ""} transform="translate(${s.tx},${s.ty})"/>`).join("") +
        "</svg>",
    }));
    download(zip(files), `${baseName()}-layers.zip`);
  });
  on("btn-icons", "click", async () => {
    needArt();
    const svg = await host.exportSvg();
    const files: { name: string; data: Uint8Array | string }[] = [{ name: "icon.svg", data: svg }];
    const small: { size: number; png: Uint8Array }[] = [];
    for (const s of [16, 32, 48, 180, 192, 512]) {
      const png = await pngBytes(await rasterize(svg, s, true));
      files.push({ name: s === 180 ? "apple-touch-icon.png" : `icon-${s}.png`, data: png });
      if (s <= 48) small.push({ size: s, png });
    }
    files.push({ name: "favicon.ico", data: ico(small) });
    download(zip(files), `${baseName()}-icons.zip`);
  });

  // Batch
  on("batch-input", "change", async () => {
    const files = [...($("batch-input").files ?? [])];
    if (!files.length) return;
    const out: { name: string; data: string }[] = [];
    const failed: string[] = [];
    for (const [i, file] of files.entries()) {
      host.status(`Batch ${i + 1} of ${files.length}: ${file.name}`);
      let name = file.name.replace(/\.[^.]+$/, "") + ".svg";
      if (out.some((f) => f.name === name)) name = `${i + 1}-${name}`;
      try {
        out.push({ name, data: await host.traceFile(file) });
      } catch {
        failed.push(file.name);
      }
    }
    $("batch-input").value = "";
    if (out.length) download(zip(out), "svgforge-batch.zip");
    host.status(`Batch done: ${out.length} converted${failed.length ? `, failed: ${failed.join(", ")}` : ""}.`);
  });

  // Compare several results
  let compareRun = 0;
  on("btn-compare-results", "click", async () => {
    const file = host.file();
    if (!file) throw new Error("Open an image first.");
    const dialog = $<HTMLDialogElement>("compare-dialog");
    const grid = $<HTMLDivElement>("compare-grid");
    grid.replaceChildren();
    dialog.showModal();
    const run = ++compareRun;
    for (const colors of [3, 6, 12, 0]) {
      let svg: string;
      try {
        svg = await host.traceFile(file, colors);
      } catch (err) {
        grid.textContent = `Could not compare: ${err instanceof Error ? err.message : String(err)}`;
        return;
      }
      if (!dialog.open || run !== compareRun) return;
      const card = document.createElement("button");
      const img = document.createElement("img");
      img.src = (await rasterize(svg, 320)).toDataURL();
      img.alt = `Preview with ${colors || "automatic"} colors`;
      const paths = svg.match(/<path\b/g)?.length ?? 0;
      card.append(img, `${colors || "Auto"} colors · ${paths} paths · ${(svg.length / 1024).toFixed(1)} KB`);
      card.addEventListener("click", () => {
        dialog.close();
        host.restore({ "colors-range": String(colors) });
        paint.reset();
        host.retrace();
      });
      grid.appendChild(card);
    }
  });
  on("compare-close", "click", () => $<HTMLDialogElement>("compare-dialog").close());

  // One click: clean, cut out and trim
  on("btn-auto-cutout", "click", async () => {
    const file = host.file();
    if (!file) throw new Error("Open an image first.");
    const detected = $("auto-result").textContent ?? "";
    paint.reset();
    host.restore({
      "colors-range": detected.includes("photo") ? "12" : detected.includes("sketch") ? "2" : "6",
      "remove-bg-check": true,
      "clean-check": true,
      "bd-trim-check": true,
    });
    await host.retrace();
  });

  // Projects
  on("btn-save-project", "click", async () => {
    const file = host.file();
    if (!file) throw new Error("Open an image first.");
    const image = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(file);
    });
    const project = {
      app: "svgforge",
      version: 1,
      name: file.name,
      image,
      backdropImage,
      settings: host.settings(),
      regions: host.regions,
      edits: editor.collectEdits(),
      layers: editor.collectLayers(),
      palette: { fixed: paint.fixed, hidden: [...paint.hidden], locked: [...paint.locked] },
    };
    download(new Blob([JSON.stringify(project)], { type: "application/json" }), `${baseName()}.svgforge`);
  });
  on("project-input", "change", async () => {
    const source = $("project-input").files?.[0];
    $("project-input").value = "";
    if (!source) return;
    const p = JSON.parse(await source.text());
    if (p.app !== "svgforge" || !String(p.image).startsWith("data:image/")) throw new Error("Not an SVGForge project.");
    const blob = await (await fetch(p.image)).blob();
    const image = new File([blob], p.name, { type: blob.type });
    await host.open(image);
    if (host.file() !== image) return;
    host.restore(p.settings);
    backdropImage = p.backdropImage;
    host.regions.splice(0, host.regions.length, ...p.regions);
    paint.fixed = p.palette.fixed;
    paint.hidden = new Set(p.palette.hidden);
    paint.locked = new Set(p.palette.locked);
    editor.forgetEdits();
    await host.retrace();
    editor.restoreStructure((p.layers as LayerRecord[] | undefined) ?? null);
    editor.applyEdits(p.edits as Edit[]);
    host.status(`Opened project ${p.name}.`);
  });

  return {
    backdropImage: () => backdropImage,
    preview,
    /** Share of the picture each color covers, in percent. */
    async areas(colors: string[]): Promise<Map<string, number>> {
      const result = new Map<string, number>();
      if (!editor.svg || !colors.length || colors.length > 64) return result;
      const canvas = await rasterize(editor.serialize(), 160);
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      const palette = colors.map(fromHex);
      const counts = colors.map(() => 0);
      let total = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        counts[nearest(palette, data[i], data[i + 1], data[i + 2])]++;
        total++;
      }
      colors.forEach((c, i) => result.set(c, total ? Math.round((counts[i] / total) * 100) : 0));
      return result;
    },
    composed: (svg: string) => compose(svg, backdrop(backdropImage), editor.svg ? contentBox(editor) : null),
  };
}
