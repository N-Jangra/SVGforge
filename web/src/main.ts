import "./style.css";
import "./editor/cleanSvgEditor.css";
import { OptimizerClient } from "./workers/optimizerClient";
import { TracerClient } from "./workers/tracerClient";
import { prepareImageForTracing, toPngBlob } from "./utils/imagePrep";
import { TRACE_PRESETS, type TracePreset } from "./utils/presets";
import type { PipelineOptions } from "./utils/pipeline";
import type { ColorFilter } from "./utils/filters";
import { LINE_FILTERS, type Strength } from "./utils/lineFilters";
import * as options from "./ui/options";
import * as shell from "./ui/shell";
import type { Region, Mirror } from "./utils/regions";
import { initTools } from "./features/tools";
import { initStudio, download } from "./features/studio";
import { aiMask } from "./features/ai";
import { importSvg, isSvgFile, type Imported } from "./utils/svgImport";
import { initPen } from "./features/pen";
import { initSketch } from "./features/sketch";
import { initLayersPanel } from "./ui/layersPanel";
import {
  CleanSvgEditor,
  type CanvasBackground,
  type EditorTool,
  type ViewMode,
} from "./editor/cleanSvgEditor";

const tracer = new TracerClient();
const optimizer = new OptimizerClient();
const PATH_WARNING = 8000;
// Above this the live SVGO preview costs too much to run after every edit.
const PREVIEW_LIMIT = 20_000;

// DOM elements
const dropzone = document.getElementById("dropzone")!;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const presetSelect = document.getElementById("preset-select") as HTMLSelectElement;
const speckleRange = document.getElementById("speckle-range") as HTMLInputElement;
const speckleVal = document.getElementById("speckle-val")!;
const colorRange = document.getElementById("color-range") as HTMLInputElement;
const colorVal = document.getElementById("color-val")!;
const contrastRange = document.getElementById("contrast-range") as HTMLInputElement;
const contrastVal = document.getElementById("contrast-val")!;
const invertCheck = document.getElementById("invert-check") as HTMLInputElement;
const btnDownload = document.getElementById("btn-download") as HTMLButtonElement;
const btnCopy = document.getElementById("btn-copy") as HTMLButtonElement;
const btnUndo = document.getElementById("btn-undo") as HTMLButtonElement;
const btnRedo = document.getElementById("btn-redo") as HTMLButtonElement;
const btnFit = document.getElementById("btn-fit") as HTMLButtonElement;
const statusText = document.getElementById("status-text")!;
const metricsText = document.getElementById("metrics-text")!;
const editorRoot = document.getElementById("svg-editor-root")!;

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) =>
  document.getElementById(id) as T;
const cornerRange = $("corner-range");
const precisionRange = $("precision-range");
const brightnessRange = $("brightness-range");
const maxEdgeSelect = $<HTMLSelectElement>("max-edge");
const grayscaleCheck = $("grayscale-check");
const flattenCheck = $("flatten-check");
const svgoSelect = $<HTMLSelectElement>("svgo-precision");
const btnPng2 = $<HTMLButtonElement>("btn-png2");
const btnPng4 = $<HTMLButtonElement>("btn-png4");
const btnCompare = $<HTMLButtonElement>("btn-compare");
const compareRange = $("compare-range");
const colorsRange = $("colors-range");
const detailRange = $("detail-range");
const smoothingRange = $("smoothing-range");
const simplifyRange = $("simplify-range");
const lineFilter = $<HTMLSelectElement>("line-filter");
const inkColor = $("ink-color");
const warning = $<HTMLDivElement>("complexity-warning");
const btnSimplify = $<HTMLButtonElement>("btn-simplify");

let currentFile: File | null = null;
let openSeq = 0;
let traceSeq = 0;
let previewUrl: string | null = null;
let statsTimer: number | null = null;
let statsSeq = 0;
let imageType = "auto";
let quality = 1;
let view: ViewMode = "vector";
let picking = false;
let traceInfo = { original: 0, width: 0, height: 0, ms: 0 };
/** Fixed palette, hidden colors and recolors chosen by the user. */
const paint = new options.PaletteState();
const regions: Region[] = [];
let tools: ReturnType<typeof initTools>;
let studio: ReturnType<typeof initStudio>;
let debounceTimer: number | null = null;
let pen: ReturnType<typeof initPen>;
let refreshLayers: () => void = () => {};
let sketch: ReturnType<typeof initSketch> | undefined;

// Populate presets
Object.values(TRACE_PRESETS).forEach((preset) => {
  const opt = document.createElement("option");
  opt.value = preset.id;
  opt.textContent = preset.label;
  presetSelect.appendChild(opt);
});

function describe(svg: string, paths: number): string {
  const bytes = new Blob([svg]).size;
  const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
  return `${size} · ${paths} paths`;
}

async function optimized(svg: string): Promise<string> {
  if (svgoSelect.value === "off") return svg;
  return optimizer.optimize(svg, Number(svgoSelect.value));
}

/** Debounced: serializing and optimizing a large SVG is not free. */
function scheduleStats() {
  if (statsTimer !== null) window.clearTimeout(statsTimer);
  const seq = ++statsSeq;
  $("stat-optimized").textContent = "…";
  statsTimer = window.setTimeout(async () => {
    const svg = editor.serialize();
    if (!svg) return void ($("stat-optimized").textContent = "–");
    $("stat-cleaned").textContent = describe(svg, editor.shapeCount);
    if (editor.shapeCount > PREVIEW_LIMIT) {
      $("stat-optimized").textContent = "on export only";
      return;
    }
    try {
      const out = await optimized(svg);
      if (seq !== statsSeq) return;
      $("stat-optimized").textContent = describe(out, out.match(/<path\b/g)?.length ?? 0);
    } catch (err) {
      $("stat-optimized").textContent = "failed";
      console.error(err);
    }
  }, 250);
}

let lastRevision = -1;

const editor = new CleanSvgEditor(editorRoot, (state) => {
  metricsText.textContent = `Shapes: ${state.shapeCount} | Zoom: ${state.zoom}%`;
  btnUndo.disabled = !state.canUndo;
  btnRedo.disabled = !state.canRedo;
  syncExports(state.shapeCount);
  warning.hidden = state.shapeCount <= PATH_WARNING;
  $("complexity-text").textContent =
    `${state.shapeCount} paths: hover and zoom may be slow.`;
  $("zoom-val").textContent = `${state.zoom}%`;
  tools?.setTool(state.tool);
  pen?.setActive(state.tool === "pen" || state.tool === "pencil", state.tool === "pencil");
  shell.setTool(state.tool);
  if (state.revision !== lastRevision) {
    lastRevision = state.revision;
    scheduleStats();
    // Deferred: the first emit happens inside the editor's constructor.
    queueMicrotask(refreshPalette);
    queueMicrotask(refreshLayers);
    queueMicrotask(() => sketch?.refresh());
  }

  document.querySelectorAll<HTMLButtonElement>("[data-tool-btn]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.toolBtn === state.tool);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-sketch-tool]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.sketchTool === state.tool);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-bg-btn]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.bgBtn === state.background);
  });
});

function getActivePreset(): TracePreset {
  return TRACE_PRESETS[presetSelect.value] ?? TRACE_PRESETS.logo;
}

function syncControlsFromPreset() {
  const p = getActivePreset();
  speckleRange.value = String(p.trace.filterSpeckle);
  speckleVal.textContent = speckleRange.value;
  colorRange.value = String(p.trace.colorPrecision);
  colorVal.textContent = colorRange.value;
  contrastRange.value = String(p.preprocess.contrast);
  contrastVal.textContent = contrastRange.value;
  invertCheck.checked = p.preprocess.invert;
  cornerRange.value = String(p.trace.cornerThreshold);
  precisionRange.value = String(p.trace.pathPrecision ?? 2);
  brightnessRange.value = String(p.preprocess.brightness);
  grayscaleCheck.checked = p.preprocess.grayscale;
  flattenCheck.checked = p.preprocess.flattenBg !== null;
  $("corner-val").textContent = cornerRange.value;
  $("precision-val").textContent = precisionRange.value;
  $("brightness-val").textContent = brightnessRange.value;
  detailRange.value = String(options.detailFromLength(p.trace.lengthThreshold));
  $("detail-val").textContent = detailRange.value;
}

function buildRequest() {
  const base = getActivePreset();
  const maxEdge = maxEdgeSelect.value === "" ? base.preprocess.maxEdge : Number(maxEdgeSelect.value);
  const preprocess = {
    ...base.preprocess,
    contrast: Number(contrastRange.value),
    invert: invertCheck.checked,
    brightness: Number(brightnessRange.value),
    grayscale: grayscaleCheck.checked,
    flattenBg: flattenCheck.checked ? "#ffffff" : null,
    maxEdge: Math.round(maxEdge * quality),
  };
  const simplify = Number(simplifyRange.value);
  const traceConfig = {
    ...base.trace,
    filterSpeckle: Number(speckleRange.value),
    colorPrecision: Number(colorRange.value),
    cornerThreshold: Number(cornerRange.value),
    pathPrecision: Number(precisionRange.value),
    lengthThreshold: options.lengthFromDetail(Number(detailRange.value)),
    spliceThreshold: Math.min(180, base.trace.spliceThreshold + simplify),
  };
  if (simplify > 60) traceConfig.mode = "polygon";

  const colors = Number(colorsRange.value);
  const pipeline: PipelineOptions = {
    preprocess,
    colorFilter: $<HTMLSelectElement>("color-filter").value as ColorFilter,
    bwThreshold: options.numberOr("bw-threshold", 128),
    enhance: options.checked("enhance"),
    sharpen: options.checked("sharpen"),
    despeckle: options.checked("despeckle"),
    equalize: options.checked("equalize"),
    normalize: options.checked("normalize"),
    smoothing: Number(smoothingRange.value),
    colors,
    palette: paint.fixed,
    hidden: [...paint.hidden],
    lineFilter: lineFilter.value,
    removeBg: options.checked("remove-bg")
      ? { strength: Number($("bg-strength-range").value), holes: options.checked("holes") }
      : null,
    tidy: options.checked("clean"),
    strength: $<HTMLSelectElement>("line-strength").value as Strength,
    regions: [...regions],
    mirror: $<HTMLSelectElement>("mirror").value as Mirror,
    locked: [...paint.locked],
    mask: null,
  };
  const style = $<HTMLSelectElement>("trace-style").value;
  const inverse = options.checked("inverse");
  const solid = style === "solid" || inverse;
  if (solid) {
    pipeline.solid = { inverse };
    pipeline.lineFilter = "";
    traceConfig.colorMode = "binary";
  }
  if (style === "cutout" || style === "outline") traceConfig.hierarchical = "cutout";
  const oneInk = solid || lineFilter.value !== "" || imageType === "silhouette";
  if (lineFilter.value) traceConfig.colorMode = "binary";
  if (traceConfig.colorMode === "binary") {
    pipeline.colors = 0;
    pipeline.palette = null;
  } else if (paint.fixed || colors > 0) {
    // The palette already is the color reduction.
    traceConfig.colorPrecision = 8;
    traceConfig.layerDifference = 1;
  }
  const geometry = options.readGeometry(preprocess);
  if (options.checked("cutout")) traceConfig.hierarchical = "cutout";
  const ink = oneInk ? inkColor.value.toUpperCase() : null;
  const outline = style === "outline" ? inkColor.value.toUpperCase() : null;
  return { traceConfig, pipeline, geometry, ink, outline, gradients: !outline && options.checked("gradient") };
}

type Request = ReturnType<typeof buildRequest>;

/** Tracing tools need pixels, so an opened SVG is drawn first. */
async function pixels(file: File): Promise<File> {
  if (!isSvgFile(file)) return file;
  const { svg, width, height } = importSvg(await file.text());
  const scale = Math.min(4, 1600 / Math.max(width, height));
  const sized = svg.replace("<svg", `<svg width="${width * scale}" height="${height * scale}"`);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return new File([await toPngBlob(canvas)], file.name, { type: "image/png" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function trace(client: TracerClient, source: File, request: Request, stale = () => false) {
  const file = await pixels(source);
  const prepared = await prepareImageForTracing(file, request.geometry);
  try {
    if (options.checked("ai")) {
      statusText.textContent = "Finding the subject with the local AI model…";
      request.pipeline.mask = await aiMask(prepared.imageData);
    }
    // Starting a trace cancels the running one, so an outdated request must not start.
    if (stale()) throw new DOMException("Trace superseded.", "AbortError");
    const res = await client.traceImageData(prepared.imageData, request.traceConfig, request.pipeline, request.gradients);
    if (!res.svg) throw new Error("The tracer returned nothing.");
    // The tracer emits only width and height; batch output needs a viewBox too.
    const boxed = res.svg.replace(/(<svg[^>]*?) width="(\d+)" height="(\d+)"/, '$1 width="$2" height="$3" viewBox="0 0 $2 $3"');
    const svg = request.ink ? boxed.replace(/fill="#[0-9a-fA-F]{6}"/g, `fill="${request.ink}"`) : boxed;
    const drawn = request.outline
      ? svg.replace(/fill="#[0-9a-fA-F]{6}"/g, `fill="none" stroke="${request.outline}" stroke-width="2"`)
      : svg;
    return { prepared, res, svg: drawn };
  } catch (err) {
    URL.revokeObjectURL(prepared.previewUrl);
    throw err;
  }
}

/** An SVG is edited as it is: nothing is traced. */
async function loadVector(file: File) {
  const seq = ++traceSeq;
  tracer.abort();
  shell.setBusy(true);
  syncExports();
  try {
    const art: Imported = importSvg(await file.text());
    if (seq !== traceSeq) return;
    traceInfo = { original: file.size, width: art.width, height: art.height, ms: 0 };
    $("stat-original").textContent = describe(art.svg, art.shapes);
    editor.loadSvg(art.svg);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(new Blob([art.svg], { type: "image/svg+xml" }));
    editor.setOriginal(previewUrl);
    const left = art.skipped.length ? ` Not supported and left out: ${art.skipped.join(", ")}.` : "";
    statusText.textContent = `Opened SVG with ${art.shapes} shapes. Trace settings do not apply.${left}`;
  } catch (err) {
    if (seq !== traceSeq) return;
    statusText.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    if (seq === traceSeq) {
      shell.setBusy(false);
      syncExports();
    }
  }
}

async function runTrace() {
  if (!currentFile) return;
  if (isSvgFile(currentFile)) return loadVector(currentFile);
  const request = buildRequest();

  statusText.textContent = "Tracing image in Web Worker...";
  shell.setBusy(true);
  syncExports();
  const seq = ++traceSeq;
  const file = currentFile;
  tracer.abort();

  try {
    const { prepared, res, svg } = await trace(tracer, file, request, () => seq !== traceSeq);
    if (seq !== traceSeq) {
      URL.revokeObjectURL(prepared.previewUrl);
      return;
    }
    $("stat-original").textContent = describe(svg, res.pathCount ?? 0);
    traceInfo = {
      original: file.size,
      width: prepared.width,
      height: prepared.height,
      ms: res.durationMs ?? 0,
    };
    editor.loadSvg(svg);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = prepared.previewUrl;
    editor.setOriginal(previewUrl);
    const scaleNote = prepared.wasDownscaled
      ? ` (scaled to ${prepared.width}×${prepared.height})`
      : "";
    statusText.textContent = `Traced in ${res.durationMs}ms${scaleNote}`;
  } catch (err) {
    if (seq !== traceSeq) return;
    statusText.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    if (seq === traceSeq) {
      shell.setBusy(false);
      syncExports();
    }
  }
}

/** No exporting while the canvas is out of date or empty. */
function syncExports(shapes = editor.shapes().length) {
  const off = document.body.classList.contains("busy") || shapes === 0;
  for (const btn of [btnDownload, btnCopy, btnPng2, btnPng4]) btn.disabled = off;
}

function scheduleTrace() {
  if (!currentFile) return;
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => runTrace(), 180);
}

// File upload & drag-and-drop
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) {
    openFile(file);
  }
  // Lets the same file be picked again.
  fileInput.value = "";
});


// Drop anywhere in the window, or paste from the clipboard.
window.addEventListener("dragover", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  document.body.classList.add("dragging");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) document.body.classList.remove("dragging");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  document.body.classList.remove("dragging");
  const file = e.dataTransfer?.files?.[0];
  if (file) openFile(file);
});
window.addEventListener("paste", (e) => {
  const file = e.clipboardData?.files?.[0];
  if (file) openFile(file);
});

// Preset & slider events
presetSelect.addEventListener("change", () => {
  setType("");
  syncControlsFromPreset();
  runTrace();
});

speckleRange.addEventListener("input", () => {
  speckleVal.textContent = speckleRange.value;
  scheduleTrace();
});

colorRange.addEventListener("input", () => {
  colorVal.textContent = colorRange.value;
  scheduleTrace();
});

contrastRange.addEventListener("input", () => {
  contrastVal.textContent = contrastRange.value;
  scheduleTrace();
});

invertCheck.addEventListener("change", () => runTrace());

// Editor toolbar events
document.querySelectorAll<HTMLButtonElement>("[data-tool-btn]").forEach((btn) => {
  btn.addEventListener("click", () => {
    editor.setTool(btn.dataset.toolBtn as EditorTool);
  });
});

document.querySelectorAll<HTMLButtonElement>("[data-bg-btn]").forEach((btn) => {
  btn.addEventListener("click", () => {
    editor.setBackground(btn.dataset.bgBtn as CanvasBackground);
  });
});

btnUndo.addEventListener("click", () => editor.undo());
btnRedo.addEventListener("click", () => editor.redo());
btnFit.addEventListener("click", () => editor.fitToView());

for (const range of [cornerRange, precisionRange, brightnessRange]) {
  range.addEventListener("input", () => {
    $(range.id.replace("-range", "-val")).textContent = range.value;
    scheduleTrace();
  });
}
for (const control of [maxEdgeSelect, grayscaleCheck, flattenCheck]) {
  control.addEventListener("change", () => runTrace());
}

btnSimplify.addEventListener("click", () => {
  const next = Math.min(Number(speckleRange.max), Number(speckleRange.value) * 2 + 4);
  if (next === Number(speckleRange.value)) {
    colorRange.value = String(Math.max(1, Number(colorRange.value) - 1));
    colorVal.textContent = colorRange.value;
  }
  speckleRange.value = String(next);
  speckleVal.textContent = speckleRange.value;
  runTrace();
});

function setView(next: ViewMode) {
  view = next;
  compareRange.hidden = view !== "split";
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-view]"))
    btn.classList.toggle("active", btn.dataset.view === view);
  editor.setView(view, Number(compareRange.value));
}
for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-view]"))
  btn.addEventListener("click", () => setView(btn.dataset.view as ViewMode));
compareRange.addEventListener("input", () => setView("split"));
$("btn-zoom-in").addEventListener("click", () => editor.zoomBy(1.25));
$("btn-zoom-out").addEventListener("click", () => editor.zoomBy(0.8));

// Image type and quality
function setType(type: string) {
  imageType = type;
  for (const card of document.querySelectorAll<HTMLButtonElement>("[data-type]"))
    card.setAttribute("aria-pressed", String(card.dataset.type === type));
}

function usePreset(type: string) {
  const sketchy = options.checked("silhouette-sketch");
  const ids: Record<string, string> = {
    photo: "photo",
    logo: "logo",
    sketch: "sketch",
    silhouette: sketchy ? "sketch" : "lineArt",
  };
  presetSelect.value = ids[type] ?? "logo";
  syncControlsFromPreset();
}

/** New image: forget the old palette, detect the type, suggest palettes. */
async function openFile(file: File) {
  const vector = isSvgFile(file);
  if (!vector && !file.type.startsWith("image/")) {
    statusText.textContent = "That file is not an image. Use SVG, PNG, JPG or WebP.";
    return;
  }
  const seq = ++openSeq;
  try {
    // A broken file must not replace the work on screen.
    if (vector) importSvg(await file.text());
    else (await createImageBitmap(file)).close();
  } catch (err) {
    console.warn(err);
    if (seq === openSeq) statusText.textContent = `That file could not be read as an image: ${file.name}`;
    return;
  }
  if (seq !== openSeq) return;
  if (file !== currentFile && currentFile && !confirmLoss("Open the new photo?")) return;
  pen.cancel();
  if (file !== currentFile) {
    sketch?.close();
    resetCutout();
  }
  currentFile = file;
  paint.reset();
  paint.locked.clear();
  regions.length = 0;
  editor.forgetEdits();
  dropzone.hidden = true;
  shell.setHasImage(true);
  syncAreaButtons();
  $("cut-result").textContent = "";
  $<HTMLButtonElement>("btn-cut-remove").disabled = true;
  $("file-name").textContent = file.name;
  if (vector) {
    $("auto-result").textContent = "SVG: not traced";
    $("suggested").replaceChildren();
    await loadVector(file);
    return;
  }
  try {
    const info = await options.analyze(file);
    if (file !== currentFile) return;
    $("auto-result").textContent = `Detected: ${info.type}`;
    if (imageType === "auto") usePreset(info.type);
    options.renderSuggested($("suggested"), info.palettes, (palette) => {
      paint.reset();
      paint.fixed = palette;
      colorsRange.value = String(palette.length);
      markCount();
      runTrace();
    });
  } catch (err) {
    console.warn("Image analysis failed", err); // runTrace reports decode errors.
  }
  runTrace();
}

/** Background removal is a per-photo choice; it never carries over. */
function resetCutout() {
  for (const id of ["remove-bg-check", "clean-check", "ai-check", "bd-trim-check"])
    $<HTMLInputElement>(id).checked = false;
  $("bg-options").hidden = true;
}

/** Asks first, but only when there is manual work to lose. */
function confirmLoss(question: string): boolean {
  if (!editor.isDirty() && !regions.length && !paint.hidden.size) return true;
  return window.confirm(`${question} Your manual changes will be lost. Save a project first to keep them.`);
}

function discardChanges() {
  if (!currentFile) return;
  if (!editor.isDirty() && !regions.length && !paint.fixed && !paint.locked.size) {
    statusText.textContent = "There are no changes to discard.";
    return;
  }
  if (!confirmLoss("Discard all changes?")) return;
  pen.cancel();
  sketch?.close();
  paint.reset();
  paint.locked.clear();
  regions.length = 0;
  syncAreaButtons();
  editor.forgetEdits();
  runTrace();
}

function clearPhoto() {
  if (!currentFile || !confirmLoss("Clear the photo?")) return;
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  openSeq++;
  traceSeq++;
  tracer.abort();
  currentFile = null;
  picking = false;
  paint.reset();
  paint.locked.clear();
  regions.length = 0;
  syncAreaButtons();
  pen.cancel();
  sketch?.close();
  setView("vector");
  editor.clear();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  shell.setBusy(false);
  shell.setHasImage(false);
  dropzone.hidden = false;
  warning.hidden = true;
  for (const id of ["file-name", "cut-result"]) $(id).textContent = "";
  for (const id of ["stat-original", "stat-cleaned", "stat-optimized"]) $(id).textContent = "–";
  $("auto-result").textContent = "Detected on upload";
  $("suggested").replaceChildren();
  $("swatches").replaceChildren();
  $<HTMLImageElement>("bd-preview").hidden = true;
  statusText.textContent = "Ready";
}

// Chrome and Edge can pick a color from anywhere on screen.
const Dropper = (window as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
if (!Dropper) $("btn-eyedropper").remove();
else
  $("btn-eyedropper").addEventListener("click", async () => {
    try {
      const color = (await new Dropper().open()).sRGBHex;
      for (const id of ["fill-color", "pen-fill", "pen-stroke"]) {
        $<HTMLInputElement>(id).value = color;
        $(id).dispatchEvent(new Event("input"));
      }
      if (editor.selection.length) editor.setAttributes(editor.selection, { fill: color.toUpperCase(), style: null });
    } catch {
      // Escape cancels the picker.
    }
  });

$("btn-discard").addEventListener("click", discardChanges);
$("btn-clear").addEventListener("click", clearPhoto);

for (const card of document.querySelectorAll<HTMLButtonElement>("[data-type]")) {
  card.addEventListener("click", () => {
    setType(card.dataset.type!);
    if (imageType !== "auto") usePreset(imageType);
    if (currentFile && imageType === "auto") openFile(currentFile);
    else runTrace();
  });
}
for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-quality]")) {
  btn.addEventListener("click", () => {
    quality = Number(btn.dataset.quality);
    document.querySelectorAll("[data-quality]").forEach((b) => b.classList.toggle("active", b === btn));
    runTrace();
  });
}

// Palette
function refreshPalette() {
  const fills = editor.fills();
  $("swatch-empty").hidden = fills.length > 0;
  const render = (areas: Map<string, number>) =>
    options.renderSwatches($("swatches"), fills, paint.hidden, paint.locked, areas, {
      recolor: (from, to) => editor.recolor(from, to),
      toggle(color) {
        // Hiding needs a fixed palette, so freeze the traced colors first.
        const source = paint.hidden.has(color) ? color : editor.sourceFill(color);
        paint.fixed ??= [...new Set([...fills.map((c) => editor.sourceFill(c)), ...paint.hidden])];
        paint.toggle(source);
        runTrace();
      },
      lock(color) {
        if (!paint.locked.delete(color)) paint.locked.add(color);
        refreshPalette();
      },
      hover: (color) => editor.highlight(color),
    });
  render(new Map());
  studio.areas(fills.slice(0, 32)).then((areas) => {
    if (editor.fills().join() === fills.join() && areas.size) render(areas);
  });
  studio.preview();
  tools.refresh();
  renderInfo(fills);
}

function renderInfo(fills: string[]) {
  const svg = editor.serialize();
  if (!svg) return void ($("infobar").innerHTML = "");
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  const chips = fills.slice(0, 16).map((c) => `<i style="background:${c}" title="${c}"></i>`).join(" ");
  const curves = svg.match(/C/g)?.length ?? 0;
  $("infobar").innerHTML =
    `<span>${chips}</span><span><b>${fills.length}</b> colors</span>` +
    `<span><b>${editor.shapeCount}</b> paths</span><span><b>${curves}</b> curves</span>` +
    `<span><b>${kb(new Blob([svg]).size)}</b> SVG</span><span>${kb(traceInfo.original)} original</span>` +
    `<span>${traceInfo.width}×${traceInfo.height}px · ${traceInfo.ms} ms</span>`;
}

function markCount() {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-count]"))
    btn.classList.toggle("active", btn.dataset.count === colorsRange.value);
  $("colors-val").textContent = colorsRange.value === "0" ? "Auto" : colorsRange.value;
}
for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-count]")) {
  btn.addEventListener("click", () => {
    colorsRange.value = btn.dataset.count!;
    markCount();
    paint.reset();
    runTrace();
  });
}
for (const id of ["remove-bg-check", "holes-check", "clean-check"]) {
  $(id).addEventListener("change", () => {
    $("bg-options").hidden = !options.checked("remove-bg");
    paint.reset(); // The removed backdrop should not keep a palette slot.
    markCount();
    runTrace();
  });
}
$("bg-strength-range").addEventListener("input", () => {
  $("bg-strength-val").textContent = $("bg-strength-range").value;
  scheduleTrace();
});

colorsRange.addEventListener("input", () => {
  markCount();
  paint.reset();
  scheduleTrace();
});

$("btn-pick").addEventListener("click", () => {
  if (!currentFile) return;
  picking = true;
  setView("original");
  statusText.textContent = "Click the original image to add that color.";
});
editorRoot.addEventListener(
  "pointerdown",
  (e) => {
    const img = editorRoot.querySelector<HTMLImageElement>(".clean-svg-original");
    if (!picking || !img) return;
    e.stopPropagation();
    const color = options.pickColor(img, e.clientX, e.clientY);
    if (!color) return;
    picking = false;
    paint.fixed = [...new Set([...(paint.fixed ?? editor.fills()), color])];
    paint.hidden.delete(color);
    setView("vector");
    runTrace();
  },
  true
);

// Remaining options
for (const range of [detailRange, smoothingRange, simplifyRange]) {
  range.addEventListener("input", () => {
    $(range.id.replace("-range", "-val")).textContent = range.value;
    scheduleTrace();
  });
}
for (const id of [
  "trace-style", "inverse-check", "color-filter", "line-filter", "line-strength", "ink-color", "silhouette-sketch-check",
  "enhance-check", "sharpen-check", "antialias-check", "despeckle-check", "equalize-check",
  "normalize-check", "deskew-check", "resize-width", "resize-height", "crop-top",
  "crop-bottom", "crop-left", "crop-right", "bw-threshold",
]) {
  $(id).addEventListener("change", () => {
    if (id === "silhouette-sketch-check" && imageType === "silhouette") usePreset(imageType);
    runTrace();
  });
}
for (const [id, filter] of Object.entries(LINE_FILTERS)) {
  let group = lineFilter.querySelector<HTMLOptGroupElement>(`optgroup[label="${filter.group}"]`);
  if (!group) {
    group = document.createElement("optgroup");
    group.label = filter.group;
    lineFilter.appendChild(group);
  }
  group.appendChild(new Option(filter.label, id));
}

// Export actions
svgoSelect.addEventListener("change", scheduleStats);

/** Export-only additions, applied after SVGO so they are not merged away. */
function finish(svg: string): string {
  return options.decorate(studio.composed(svg), {
    marks: options.checked("marks"),
    dpi: options.numberOr("dpi", 0),
  });
}

function baseName(): string {
  return currentFile?.name.replace(/\.[^.]+$/, "") || "cleaned";
}

async function exportPng(factor: number) {
  if (!editor.serialize()) return;
  const source = studio.composed(editor.serialize());
  const svg = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  const [, , w, h] = svg.getAttribute("viewBox")!.split(/[\s,]+/).map(Number);
  svg.setAttribute("width", String(w * factor));
  svg.setAttribute("height", String(h * factor));
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" })
  );
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = w * factor;
    canvas.height = h * factor;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image is too large for PNG export.");
    ctx.drawImage(img, 0, 0);
    download(await toPngBlob(canvas), `${baseName()}@${factor}x.png`);
    statusText.textContent = `Exported ${canvas.width}×${canvas.height} PNG.`;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function withExportErrors(action: () => Promise<void>) {
  try {
    await action();
  } catch (err) {
    statusText.textContent = `Export failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

btnDownload.addEventListener("click", () =>
  withExportErrors(async () => {
    const svg = editor.serialize();
    if (!svg) return;
    download(
      new Blob([finish(await optimized(svg))], { type: "image/svg+xml;charset=utf-8" }),
      `${baseName()}.svg`
    );
  })
);

btnCopy.addEventListener("click", () =>
  withExportErrors(async () => {
    const svg = editor.serialize();
    if (!svg) return;
    await navigator.clipboard.writeText(finish(await optimized(svg)));
    statusText.textContent = "Copied cleaned SVG markup to clipboard.";
  })
);

btnPng2.addEventListener("click", () => withExportErrors(() => exportPng(2)));
btnPng4.addEventListener("click", () => withExportErrors(() => exportPng(4)));

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch((err) => console.error(err));
}

syncControlsFromPreset();
// Keep the artwork framed when the canvas changes size.
new ResizeObserver(() => editor.fitToView()).observe(editorRoot);

// Settings are every control in the inspector, keyed by id.
const controls = () =>
  [...document.querySelectorAll<HTMLInputElement>(".inspector input[id], .inspector select[id], #tool-options input[id], #tool-options select[id]")]
    .filter((c) => c.type !== "file" && c.id !== "theme-select" && !c.closest("#panel-layers"));

function settings(): Record<string, string | boolean> {
  const values = Object.fromEntries(controls().map((c) => [c.id, c.type === "checkbox" ? c.checked : c.value]));
  return { ...values, "image-type": imageType, quality: String(quality) };
}

function restore(values: Record<string, string | boolean>) {
  for (const c of controls()) {
    if (!(c.id in values)) continue;
    if (c.type === "checkbox") c.checked = Boolean(values[c.id]);
    else c.value = String(values[c.id]);
    const label = document.getElementById(c.id.replace("-range", "-val"));
    if (c.type === "range" && label) label.textContent = c.value;
  }
  if (typeof values["image-type"] === "string") setType(values["image-type"]);
  if (typeof values.quality === "string") quality = Number(values.quality);
  $("bg-options").hidden = !options.checked("remove-bg");
  markCount();
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-quality]"))
    b.classList.toggle("active", Number(b.dataset.quality) === quality);
  editor.fillColor = $("fill-color").value.toUpperCase();
  syncAreaButtons();
  shell.syncDependencies();
}

function syncAreaButtons() {
  for (const id of ["btn-undo-area", "btn-clear-areas"])
    $<HTMLButtonElement>(id).disabled = regions.length === 0;
}

shell.initShell();
refreshLayers = initLayersPanel(editor, baseName, (text) => (statusText.textContent = text));
pen = initPen({ editor, root: editorRoot, status: (text) => (statusText.textContent = text) });

/** The photo shows through only while tracing by hand. */
function syncReference() {
  const tool = editorRoot.dataset.tool;
  const tracing = tool === "pen" || tool === "pencil" || tool === "nodes" || sketch?.reviewing();
  editor.setReference(tracing ? Number($("pen-reference").value) / 100 : 0);
}
new MutationObserver(syncReference).observe(editorRoot, { attributes: true, attributeFilter: ["data-tool"] });
$("pen-reference").addEventListener("input", syncReference);

sketch = initSketch({
  editor,
  async trace(colors, speckle) {
    if (!currentFile) throw new Error("Open an image first.");
    const request = buildRequest();
    // Separate flat regions, whatever the current settings draw.
    Object.assign(request.traceConfig, {
      colorMode: "color", hierarchical: "cutout", mode: "spline",
      filterSpeckle: speckle, colorPrecision: 8, layerDifference: 1,
    });
    Object.assign(request.pipeline, { colors, palette: null, hidden: [], lineFilter: "", solid: null });
    const client = new TracerClient();
    try {
      const { prepared, svg } = await trace(client, currentFile, { ...request, ink: null, outline: null, gradients: false });
      URL.revokeObjectURL(prepared.previewUrl);
      return svg;
    } finally {
      client.dispose();
    }
  },
  changed: syncReference,
  status: (text) => (statusText.textContent = text),
});
$("btn-auto-layout").addEventListener("click", async () => {
  const button = $<HTMLButtonElement>("btn-auto-layout");
  button.disabled = true;
  try {
    await sketch!.start();
  } catch (err) {
    statusText.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    button.disabled = !currentFile;
  }
});

studio = initStudio({
  editor,
  paint,
  regions,
  file: () => currentFile,
  open: async (file) => {
    await openFile(file);
  },
  retrace: runTrace,
  async traceFile(file, colors) {
    const request = buildRequest();
    // Manual areas and palettes belong to the open image only.
    if (file !== currentFile) {
      request.pipeline.regions = [];
      request.pipeline.palette = null;
      request.pipeline.hidden = [];
    }
    if (colors !== undefined) {
      request.pipeline.colors = colors;
      request.pipeline.palette = null;
      if (colors > 0) Object.assign(request.traceConfig, { colorPrecision: 8, layerDifference: 1 });
    }
    const client = new TracerClient();
    try {
      const { prepared, svg } = await trace(client, file, request);
      URL.revokeObjectURL(prepared.previewUrl);
      return svg;
    } finally {
      client.dispose();
    }
  },
  settings,
  restore,
  exportSvg: async () => finish(editor.serialize()),
  status: (text) => (statusText.textContent = text),
});

tools = initTools({
  editor,
  root: editorRoot,
  addRegion(region) {
    regions.push(region);
    syncAreaButtons();
    runTrace();
  },
  lassoAction: () => $<HTMLSelectElement>("lasso-action").value as "delete",
  ink: () => $("fill-color").value.toUpperCase(),
  brushSize: () => Number($("brush-size-range").value),
  status: (text) => (statusText.textContent = text),
});

$("fill-color").addEventListener("input", () => (editor.fillColor = $("fill-color").value.toUpperCase()));
editor.fillColor = $("fill-color").value.toUpperCase();
$("brush-size-range").addEventListener("input", () => ($("brush-size-val").textContent = $("brush-size-range").value));
$("btn-undo-area").addEventListener("click", () => {
  if (!regions.pop()) return;
  syncAreaButtons();
  runTrace();
});
$("btn-clear-areas").addEventListener("click", () => {
  regions.length = 0;
  syncAreaButtons();
  runTrace();
});
for (const id of ["cutout-check", "gradient-check", "ai-check", "mirror"])
  $(id).addEventListener("change", () => runTrace());

// One place decides whether a status message is an error.
new MutationObserver(() =>
  statusText.classList.toggle("error", /^(Error|Export failed|That file)/.test(statusText.textContent ?? ""))
).observe(statusText, { childList: true });
