import {
  AttributeCommand,
  CommandHistory,
  CompositeCommand,
  RemoveNodesCommand,
  type EditorCommand,
} from "./history";
import { findMatch, signature, type Edit, type Signature } from "./edits";
import {
  createLayer, createShape, isHidden, isLocked, layersOf, recordLayers, restoreLayers, shapeAttrs, splitByColor,
  StructureCommand, type Attrs, type LayerRecord,
} from "./layers";

export type EditorTool = "erase" | "brush" | "marquee" | "colorDelete" | "pan"
  | "fill" | "lasso" | "keep" | "eraseBg" | "nodes" | "eraser" | "select" | "pen" | "pencil";
export type ViewMode = "vector" | "split" | "side" | "original";
export type CanvasBackground = "checkerboard" | "white" | "dark";

export interface EditorState {
  tool: EditorTool;
  background: CanvasBackground;
  zoom: number;
  shapeCount: number;
  canUndo: boolean;
  canRedo: boolean;
  /** Changes whenever the document does. */
  revision: number;
}

/** Edited attributes remembered besides fill and d. */
const EXTRA_ATTRS = ["stroke", "stroke-width", "opacity", "transform"];
const SELECTED_CLASS = "clean-svg-selected";
const SHAPE_SELECTOR = "path, polygon, polyline, rect, circle, ellipse";
const SIDE_GAP = 24;
const DOCK_SPACE = 30;
const HOVER_CLASS = "clean-svg-hover";
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 20;
const BRUSH_RADIUS = 6;
const BRUSHED_CLASS = "clean-svg-brushed";

export class CleanSvgEditor {
  private container: HTMLElement;
  private stage: HTMLDivElement;
  private marqueeBox: HTMLDivElement;
  private svgEl: SVGSVGElement | null = null;

  /** Color used by the fill tool. */
  fillColor = "#000000";
  /** Every traced shape as it was loaded, for working out manual edits. */
  private baseline: { el: SVGElement; sig: Signature; d: string | null; extra: Attrs }[] = [];
  private selected = new Set<SVGElement>();
  /** New shapes go into this layer. */
  private active: SVGGElement | null = null;
  private keptLayers: LayerRecord[] | null = null;
  private fresh = false;
  /** The layering as it was loaded, to tell whether the user changed it. */
  private loadedLayers = "";
  private moving: { x: number; y: number; from: [SVGElement, number, number, string | null][] } | null = null;
  onSelect?: () => void;
  /** Edits whose shape the current trace does not contain. */
  private pending: Edit[] = [];
  private history = new CommandHistory(100);
  private revision = 0;
  private tool: EditorTool = "erase";
  private background: CanvasBackground = "checkerboard";

  private scale = 1;
  private tx = 0;
  private ty = 0;

  private hoveredEl: SVGElement | null = null;
  private isPanning = false;
  private isSpaceDown = false;
  private panStart = { x: 0, y: 0, tx: 0, ty: 0 };
  private marqueeStart: { x: number; y: number } | null = null;

  private brushed: Set<SVGElement> | null = null;
  private brushLast = { x: 0, y: 0 };
  private compareImg: HTMLImageElement | null = null;
  private view: ViewMode = "vector";
  private splitAt = 50;
  private reference = 0;

  private onStateChange?: (state: EditorState) => void;

  constructor(
    container: HTMLElement,
    onStateChange?: (state: EditorState) => void
  ) {
    this.container = container;
    this.onStateChange = onStateChange;

    this.container.classList.add("clean-svg-viewport", "bg-checkerboard");
    this.container.setAttribute("data-tool", this.tool);

    this.stage = document.createElement("div");
    this.stage.className = "clean-svg-stage";
    this.container.appendChild(this.stage);

    this.marqueeBox = document.createElement("div");
    this.marqueeBox.className = "clean-svg-marquee";
    this.marqueeBox.hidden = true;
    this.container.appendChild(this.marqueeBox);

    this.bindEvents();
  }

  loadSvg(svgString: string): void {
    const edits = this.collectEdits();
    const layers = this.collectLayers();
    const doc = new DOMParser().parseFromString(svgString, "image/svg+xml");
    const parseError = doc.querySelector("parsererror");
    if (parseError) {
      throw new Error("Invalid SVG markup.");
    }

    const svg = doc.documentElement as unknown as SVGSVGElement;
    if (svg.tagName.toLowerCase() !== "svg") {
      throw new Error("Root element is not <svg>.");
    }

    if (!svg.getAttribute("viewBox")) {
      const w = parseFloat(svg.getAttribute("width") || "512") || 512;
      const h = parseFloat(svg.getAttribute("height") || "512") || 512;
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    }
    svg.removeAttribute("width");
    svg.removeAttribute("height");

    const shapes = svg.querySelectorAll<SVGElement>(SHAPE_SELECTOR);
    shapes.forEach((el, idx) => {
      el.dataset.svgId = String(idx + 1);
    });

    this.stage.replaceChildren(svg);
    this.svgEl = svg;
    this.hoveredEl = null;
    this.revision++;
    this.history.clear();
    this.brushed = null;
    this.marqueeStart = null;
    this.marqueeBox.hidden = true;
    this.compareImg = null;

    this.selected.clear();
    this.moving = null;
    this.fitToView();
    this.snapshot();
    const own = layersOf(svg);
    if (!layers) this.loadedLayers = "";
    if (!layers && own.length) {
      // An imported file brings its own layers.
      this.active = own[own.length - 1];
      this.keptLayers = null;
      this.fresh = false;
    } else this.restoreStructure(layers);
    if (!layers) this.loadedLayers = this.layerKey();
    this.applyEdits(edits);
    this.onSelect?.();
    this.emitState();
  }

  /** Drop all remembered edits, e.g. for a new image. */
  forgetEdits(): void {
    this.baseline = [];
    this.pending = [];
    this.keptLayers = null;
    // The layers on screen belong to the document being replaced.
    this.fresh = true;
  }

  /** Back to an empty canvas. */
  clear(): void {
    this.forgetEdits();
    this.stage.replaceChildren();
    this.svgEl = null;
    this.compareImg = null;
    this.active = null;
    this.hoveredEl = null;
    this.selected.clear();
    this.history.clear();
    this.revision++;
    this.onSelect?.();
    this.emitState();
  }

  /** True when there is work that re-tracing alone would not bring back. */
  isDirty(): boolean {
    if (!this.svgEl) return false;
    return (
      this.history.canUndo ||
      this.collectEdits().length > 0 ||
      this.layerKey() !== this.loadedLayers ||
      this.hasNewShapes()
    );
  }

  private layerKey(): string {
    return JSON.stringify(
      this.layers().map((g) => ["data-name", "display", "data-locked", "opacity"].map((a) => g.getAttribute(a)))
    );
  }

  private hasNewShapes(): boolean {
    const traced = new Set(this.baseline.map((b) => b.el));
    return this.shapes().some((el) => !traced.has(el));
  }

  collectLayers(): LayerRecord[] | null {
    // Before the first trace of a project there is no document to read.
    return !this.fresh && this.svgEl && layersOf(this.svgEl).length
      ? recordLayers(this.svgEl, this.baseline, this.activeLayer)
      : this.keptLayers;
  }

  /** Replaces the layering of the current trace. */
  restoreStructure(records: LayerRecord[] | null): void {
    if (!this.svgEl) {
      this.keptLayers = records;
      return;
    }
    const svg = this.svgEl;
    // Return traced shapes to the root in their traced order.
    layersOf(svg).forEach((g) => g.remove());
    for (const { el } of this.baseline) svg.appendChild(el);
    this.history.clear();
    this.selected.clear();
    if (records?.length) this.active = restoreLayers(svg, this.baseline, records);
    else {
      const layer = createLayer("Traced");
      layer.append(...this.baseline.map((b) => b.el));
      svg.appendChild(layer);
      this.active = layer;
    }
    this.keptLayers = null;
    this.fresh = false;
    this.revision++;
    this.emitState();
  }

  collectEdits(): Edit[] {
    const edits: Edit[] = [...this.pending];
    for (const { el, sig, d, extra } of this.baseline) {
      if (!el.isConnected) edits.push({ sig, removed: true });
      else {
        const fill = (el.getAttribute("fill") ?? "").toUpperCase();
        const path = el.getAttribute("d");
        const now = shapeAttrs(el);
        const attrs: Record<string, string | null> = {};
        for (const name of EXTRA_ATTRS) if (now[name] !== extra[name]) attrs[name] = now[name] ?? null;
        const changed = Object.keys(attrs).length > 0;
        if (fill !== sig.fill || path !== d || changed)
          edits.push({
            sig,
            fill: fill !== sig.fill ? fill : undefined,
            d: path !== d ? path! : undefined,
            attrs: changed ? attrs : undefined,
          });
      }
    }
    return edits;
  }

  /** Replays edits as one undo step; unmatched ones are kept for later. */
  applyEdits(edits: Edit[]): void {
    this.pending = [];
    const free = [...this.baseline];
    const removals: SVGElement[] = [];
    const changes: { el: SVGElement; name: string; value: string | null }[] = [];
    for (const edit of edits) {
      const match = findMatch(edit.sig, free);
      if (!match) {
        this.pending.push(edit);
        continue;
      }
      free.splice(free.indexOf(match), 1);
      if (edit.removed) removals.push(match.el);
      if (edit.fill) changes.push({ el: match.el, name: "fill", value: edit.fill });
      if (edit.d) changes.push({ el: match.el, name: "d", value: edit.d });
      for (const name of EXTRA_ATTRS)
        if (edit.attrs && name in edit.attrs) changes.push({ el: match.el, name, value: edit.attrs[name] });
    }
    removals.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const commands: EditorCommand[] = [new AttributeCommand(changes), new RemoveNodesCommand(removals)];
    this.run(new CompositeCommand(commands.filter((c) => c.count > 0)));
  }

  /** The traced color of the shapes now showing `color`. */
  sourceFill(color: string): string {
    const want = color.toUpperCase();
    const hit = this.baseline.find((b) => b.el.getAttribute("fill")?.toUpperCase() === want);
    return hit?.sig.fill ?? want;
  }

  private snapshot(): void {
    const vb = this.svgEl!.viewBox.baseVal;
    this.baseline = this.shapes().map((el) => ({
      el,
      sig: signature(el, vb.width, vb.height),
      d: el.getAttribute("d"),
      extra: shapeAttrs(el),
    }));
  }

  get svg(): SVGSVGElement | null {
    return this.svgEl;
  }

  shapes(): SVGElement[] {
    return this.svgEl ? [...this.svgEl.querySelectorAll<SVGElement>(SHAPE_SELECTOR)] : [];
  }

  private layerOf(el: Element): SVGGElement | null {
    return el.parentElement?.closest<SVGGElement>("g[data-layer]") ?? null;
  }

  /** Shapes that are shown, whether or not locked. */
  visible(): SVGElement[] {
    return this.shapes().filter((el) => {
      const layer = this.layerOf(el);
      return !layer || !isHidden(layer);
    });
  }

  /** Shapes that tools may change. */
  editable(): SVGElement[] {
    return this.visible().filter((el) => {
      const layer = this.layerOf(el);
      return !layer || !isLocked(layer);
    });
  }

  layers(): SVGGElement[] {
    return this.svgEl ? layersOf(this.svgEl) : [];
  }

  get activeLayer(): SVGGElement | null {
    const layers = this.layers();
    return this.active && layers.includes(this.active) ? this.active : (layers[layers.length - 1] ?? null);
  }

  setActiveLayer(layer: SVGGElement): void {
    this.active = layer;
    this.revision++;
    this.emitState();
  }

  /** Any change of order or layering, as one undo step. */
  restructure(label: string, change: (svg: SVGSVGElement) => void, edited: SVGElement[] = []): void {
    if (!this.svgEl) return;
    const svg = this.svgEl;
    this.clearHover();
    // Path data is not part of the structure, so it gets its own undo record.
    const before = edited.map((el) => el.getAttribute("d")!);
    const command = new StructureCommand(svg, () => change(svg), label);
    let after: string[] = [];
    this.run({
      label,
      count: 1,
      execute: () => {
        command.execute();
        if (after.length) edited.forEach((el, i) => el.setAttribute("d", after[i]));
        else after = edited.map((el) => el.getAttribute("d")!);
      },
      undo: () => {
        command.undo();
        edited.forEach((el, i) => el.setAttribute("d", before[i]));
      },
    });
  }

  addLayer(): void {
    this.restructure("Add layer", (svg) => {
      const used = new Set(this.layers().map((g) => g.getAttribute("data-name")));
      let n = this.layers().length + 1;
      while (used.has(`Layer ${n}`)) n++;
      const layer = createLayer(`Layer ${n}`);
      svg.appendChild(layer);
      this.active = layer;
    });
    this.emitState();
  }

  deleteLayer(layer: SVGGElement): void {
    this.restructure("Delete layer", () => layer.remove());
  }

  /** `step` 1 raises the layer, -1 lowers it. */
  moveLayer(layer: SVGGElement, step: 1 | -1): void {
    const layers = this.layers();
    const other = layers[layers.indexOf(layer) + step];
    if (!other) return;
    this.restructure("Reorder layers", () => (step > 0 ? other.after(layer) : other.before(layer)));
  }

  mergeDown(layer: SVGGElement): void {
    const layers = this.layers();
    const below = layers[layers.indexOf(layer) - 1];
    if (!below) return;
    this.restructure("Merge layers", () => {
      below.append(...layer.children);
      layer.remove();
      this.active = below;
    });
  }

  setLayer(layer: SVGGElement, name: string, value: string | null): void {
    if (layer.getAttribute(name) === value) return;
    this.restructure("Change layer", () =>
      value === null ? layer.removeAttribute(name) : layer.setAttribute(name, value)
    );
    this.pruneSelection();
  }

  splitLayersByColor(): number {
    const shapes = this.editable();
    if (!shapes.length) return 0;
    const groups = splitByColor(shapes);
    this.restructure("Split by color", (svg) => {
      const anchor = this.layerOf(shapes[0]);
      const made = groups.map(({ name, members }) => {
        const layer = createLayer(name);
        layer.append(...members);
        return layer;
      });
      if (anchor) anchor.before(...made);
      else svg.append(...made);
      for (const g of this.layers()) if (!g.children.length) g.remove();
      this.active = made[made.length - 1];
    });
    return groups.length;
  }

  /** Puts a new shape on top of the active layer. */
  addShape(attrs: Attrs): SVGPathElement | null {
    if (!this.svgEl) return null;
    let layer = this.activeLayer;
    if (layer && (isHidden(layer) || isLocked(layer))) return null;
    const path = createShape(attrs);
    path.dataset.svgId = `n${this.revision}`;
    this.restructure("Draw path", (svg) => {
      if (!layer) svg.appendChild((layer = createLayer("Drawing")));
      layer.appendChild(path);
    });
    return path;
  }

  /** Adds outlines as a new layer over hidden art; returns the layers it hid. */
  addSketch(name: string, shapes: Attrs[]): string[] {
    const showing = this.layers().filter((g) => !isHidden(g));
    this.restructure("Auto layout", (svg) => {
      for (const g of showing) g.setAttribute("display", "none");
      const layer = createLayer(name);
      layer.append(...shapes.map(createShape));
      svg.appendChild(layer);
      this.active = layer;
    });
    this.pruneSelection();
    return showing.map((g) => g.getAttribute("data-name")!);
  }

  /** Many single-attribute changes as one undo step. */
  setEach(changes: { el: SVGElement; name: string; value: string }[]): void {
    this.run(new AttributeCommand(changes.filter((c) => c.el.getAttribute(c.name) !== c.value)));
  }

  get selection(): SVGElement[] {
    return this.shapes().filter((el) => this.selected.has(el));
  }

  select(elements: SVGElement[], add = false): void {
    for (const el of this.selected) el.classList.remove(SELECTED_CLASS);
    if (!add) this.selected.clear();
    for (const el of elements) {
      if (add && elements.length === 1 && this.selected.delete(el)) continue;
      this.selected.add(el);
    }
    for (const el of this.selected) el.classList.add(SELECTED_CLASS);
    this.onSelect?.();
  }

  /** Forget shapes that are gone, hidden or locked. */
  private pruneSelection(): void {
    if (!this.selected.size) return;
    const ok = new Set(this.editable());
    let changed = false;
    for (const el of this.selected)
      if (!ok.has(el)) {
        el.classList.remove(SELECTED_CLASS);
        this.selected.delete(el);
        changed = true;
      }
    if (changed) this.onSelect?.();
  }

  setAttributes(elements: SVGElement[], values: Record<string, string | null>): void {
    const changes = elements.flatMap((el) =>
      Object.entries(values)
        .filter(([name, value]) => el.getAttribute(name) !== value)
        .map(([name, value]) => ({ el, name, value }))
    );
    this.run(new AttributeCommand(changes));
    this.onSelect?.();
  }

  /** Changes what paints over what, within each shape's layer. */
  arrange(how: "front" | "forward" | "backward" | "back"): void {
    const picked = this.selection;
    if (!picked.length) return;
    this.restructure("Arrange", () => {
      const forward = how === "forward";
      if (how === "front") picked.forEach((el) => el.parentElement!.appendChild(el));
      else if (how === "back") [...picked].reverse().forEach((el) => el.parentElement!.prepend(el));
      else
        for (const el of forward ? [...picked].reverse() : picked) {
          const other = forward ? el.nextElementSibling : el.previousElementSibling;
          if (other && !this.selected.has(other as SVGElement)) forward ? other.after(el) : other.before(el);
        }
    });
  }

  moveToLayer(layer: SVGGElement | null): void {
    const picked = this.selection;
    if (!picked.length) return;
    this.restructure("Move to layer", (svg) => {
      const target = layer ?? createLayer(`Layer ${this.layers().length + 1}`);
      if (!layer) svg.appendChild(target);
      target.append(...picked);
      this.active = target;
    });
    this.pruneSelection();
  }

  duplicateSelection(): void {
    const picked = this.selection;
    if (!picked.length) return;
    const copies: SVGElement[] = [];
    this.restructure("Duplicate", () => {
      for (const el of picked) {
        const copy = el.cloneNode() as SVGElement;
        copy.classList.remove(SELECTED_CLASS, HOVER_CLASS);
        const [x, y] = offsetOf(el);
        copy.setAttribute("transform", `translate(${x + 8},${y + 8})`);
        el.after(copy);
        copies.push(copy);
      }
    });
    this.select(copies);
  }

  deleteSelection(): void {
    if (this.selected.size) this.removeShapes(this.selection);
  }

  nudge(dx: number, dy: number): void {
    const changes = this.selection.map((el) => {
      const [x, y] = offsetOf(el);
      return { el, name: "transform", value: `translate(${round(x + dx)},${round(y + dy)})` };
    });
    this.run(new AttributeCommand(changes));
  }

  /** Where the artboard is on screen, for overlays. */
  screenMatrix(): DOMMatrix | null {
    return this.svgEl?.getScreenCTM() ?? null;
  }

  /** Shows the source image over the artwork, for tracing by hand. */
  setReference(opacity: number): void {
    this.reference = opacity;
    this.setView(this.view);
  }

  run(command: EditorCommand): void {
    if (command.count === 0) return;
    this.revision++;
    this.history.pushAndExecute(command);
    this.pruneSelection();
    this.emitState();
  }

  removeShapes(shapes: SVGElement[]): void {
    this.clearHover();
    this.run(new RemoveNodesCommand(shapes, "Delete shapes"));
  }

  /** Changes fills (and drops any gradient) as one undo step. */
  setFills(pairs: [SVGElement, string][]): void {
    this.run(
      new AttributeCommand(
        pairs.flatMap(([el, value]) => [
          { el, name: "fill", value },
          { el, name: "style", value: null },
        ])
      )
    );
  }

  /** Shows the shapes of one color; null clears. */
  highlight(color: string | null): void {
    for (const el of this.shapes())
      el.classList.toggle(
        "clean-svg-highlight",
        color !== null && el.getAttribute("fill")?.toUpperCase() === color.toUpperCase()
      );
  }

  setTool(tool: EditorTool): void {
    this.tool = tool;
    this.clearHover();
    if (tool !== "select" && tool !== "nodes") this.select([]);
    this.container.setAttribute("data-tool", tool);
    this.emitState();
  }

  setBackground(bg: CanvasBackground): void {
    this.container.classList.remove("bg-checkerboard", "bg-white", "bg-dark");
    this.container.classList.add(`bg-${bg}`);
    this.background = bg;
    this.emitState();
  }

  undo(): void {
    this.clearHover();
    if (this.history.undo()) {
      this.revision++;
      this.pruneSelection();
      this.onSelect?.();
      this.emitState();
    }
  }

  redo(): void {
    this.clearHover();
    if (this.history.redo()) {
      this.revision++;
      this.pruneSelection();
      this.onSelect?.();
      this.emitState();
    }
  }

  fitToView(padding = 32): void {
    if (!this.svgEl) return;
    const vb = this.svgEl.viewBox.baseVal;
    const svgW = vb && vb.width > 0 ? vb.width : 512;
    const svgH = vb && vb.height > 0 ? vb.height : 512;

    this.svgEl.style.width = `${svgW}px`;
    this.svgEl.style.height = `${svgH}px`;

    const rect = this.container.getBoundingClientRect();
    const availW = Math.max(1, rect.width - padding * 2);
    const availH = Math.max(1, rect.height - padding * 2 - DOCK_SPACE);

    const side = this.view === "side" && this.compareImg;
    const contentW = side ? svgW * 2 + SIDE_GAP : svgW;
    this.scale = Math.min(availW / contentW, availH / svgH, 2);
    this.tx = (rect.width - contentW * this.scale) / 2 + (side ? (svgW + SIDE_GAP) * this.scale : 0);
    this.ty = (rect.height - DOCK_SPACE - svgH * this.scale) / 2;

    this.applyTransform();
    this.emitState();
  }

  zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const rect = this.container.getBoundingClientRect();
    const cx = (clientX ?? rect.left + rect.width / 2) - rect.left;
    const cy = (clientY ?? rect.top + rect.height / 2) - rect.top;

    const nextScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.scale * factor));
    const ratio = nextScale / this.scale;

    this.tx = cx - (cx - this.tx) * ratio;
    this.ty = cy - (cy - this.ty) * ratio;
    this.scale = nextScale;

    this.applyTransform();
    this.emitState();
  }

  serialize(): string {
    if (!this.svgEl) return "";
    const clone = this.svgEl.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute("style");

    clone.querySelectorAll<SVGElement>(SHAPE_SELECTOR).forEach((el) => {
      delete el.dataset.svgId;
      delete el.dataset.color;
      el.classList.remove(HOVER_CLASS, "clean-svg-highlight", SELECTED_CLASS);
      if (el.getAttribute("class") === "") el.removeAttribute("class");
    });

    // Hidden layers stay out of exports; a single plain layer needs no group.
    const layers = layersOf(clone).filter((g) => {
      const keep = !isHidden(g) && g.children.length > 0;
      if (!keep) g.remove();
      return keep;
    });
    const used = new Set<string>();
    for (const g of layers) {
      const name = g.getAttribute("data-name") ?? "Layer";
      for (const attr of ["data-layer", "data-name", "data-locked"]) g.removeAttribute(attr);
      if (layers.length === 1 && name === "Traced" && !g.hasAttribute("opacity")) {
        g.replaceWith(...g.children);
        continue;
      }
      const base = name.replace(/[^\w-]+/g, "_").replace(/^(?![A-Za-z_])/, "layer_");
      let id = base;
      for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
      used.add(id);
      g.id = id;
      // Keeps spaces and other characters an ID cannot hold.
      if (id !== name) g.setAttribute("data-name", name);
    }

    return new XMLSerializer().serializeToString(clone);
  }

  /** Distinct fills, most used first. */
  fills(): string[] {
    const counts = new Map<string, number>();
    this.svgEl?.querySelectorAll(SHAPE_SELECTOR).forEach((el) => {
      const fill = el.getAttribute("fill")?.toUpperCase();
      if (fill?.startsWith("#")) counts.set(fill, (counts.get(fill) ?? 0) + 1);
    });
    return [...counts].sort((a, b) => b[1] - a[1]).map(([fill]) => fill);
  }

  get shapeCount(): number {
    return this.svgEl?.querySelectorAll(SHAPE_SELECTOR).length ?? 0;
  }

  /** Original raster shown left of the divider. Call after loadSvg. */
  setOriginal(url: string): void {
    if (!this.svgEl) return;
    const vb = this.svgEl.viewBox.baseVal;
    const img = document.createElement("img");
    img.className = "clean-svg-original";
    img.src = url;
    img.alt = "Original image";
    img.style.width = `${vb.width}px`;
    img.style.height = `${vb.height}px`;
    this.compareImg?.remove();
    this.compareImg = img;
    this.stage.prepend(img);
    this.setView(this.view);
    // loadSvg fitted before the original existed.
    if (this.view === "side") this.fitToView();
  }

  setView(view: ViewMode, splitAt = this.splitAt): void {
    const refit = (view === "side") !== (this.view === "side");
    this.view = view;
    this.splitAt = splitAt;
    const img = this.compareImg;
    if (!this.svgEl || !img) return;
    const width = this.svgEl.viewBox.baseVal.width;
    const split = view === "split";

    const reference = view === "vector" && this.reference > 0;
    img.hidden = view === "vector" && !reference;
    img.style.opacity = reference ? String(this.reference) : "";
    img.style.zIndex = reference ? "1" : "";
    img.style.left = view === "side" ? `${-(width + SIDE_GAP)}px` : "0px";
    img.style.clipPath = split ? `inset(0 ${100 - splitAt}% 0 0)` : "";
    this.svgEl.style.clipPath = split ? `inset(0 0 0 ${splitAt}%)` : "";
    this.svgEl.style.visibility = view === "original" ? "hidden" : "";
    if (refit) this.fitToView();
  }

  /** Sets every shape of one fill to another, as one undo step. */
  recolor(from: string, to: string): void {
    this.setFills(
      this.editable()
        .filter((el) => el.getAttribute("fill")?.toUpperCase() === from.toUpperCase())
        .map((el) => [el, to])
    );
  }


  dispose(): void {
    this.container.removeEventListener("pointermove", this.handlePointerMove);
    this.container.removeEventListener("pointerdown", this.handlePointerDown);
    this.container.removeEventListener("wheel", this.handleWheel);
    this.container.removeEventListener("contextmenu", this.handleContextMenu);
    window.removeEventListener("pointercancel", this.handlePointerUp);
    window.removeEventListener("pointerup", this.handlePointerUp);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
  }

  private bindEvents(): void {
    this.container.addEventListener("pointermove", this.handlePointerMove);
    this.container.addEventListener("pointerdown", this.handlePointerDown);
    this.container.addEventListener("wheel", this.handleWheel, { passive: false });
    this.container.addEventListener("contextmenu", this.handleContextMenu);
    window.addEventListener("pointercancel", this.handlePointerUp);
    window.addEventListener("pointerup", this.handlePointerUp);
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
  }

  private getEditableTarget(target: EventTarget | null): SVGElement | null {
    if (!this.svgEl || !(target instanceof SVGElement)) return null;
    if (!this.svgEl.contains(target)) return null;
    return target.matches(SHAPE_SELECTOR) ? target : null;
  }

  private clearHover(): void {
    if (this.hoveredEl) {
      this.hoveredEl.classList.remove(HOVER_CLASS);
      this.hoveredEl = null;
    }
  }

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.isPanning) {
      this.tx = this.panStart.tx + (e.clientX - this.panStart.x);
      this.ty = this.panStart.ty + (e.clientY - this.panStart.y);
      this.applyTransform();
      return;
    }

    if (this.moving) {
      this.dragSelection(e.clientX, e.clientY);
      return;
    }

    if (this.marqueeStart) {
      this.updateMarqueeVisual(e.clientX, e.clientY);
      return;
    }

    if (this.brushed) {
      this.brushTo(e.clientX, e.clientY);
      return;
    }

    if (
      !this.isSpaceDown &&
      ["erase", "colorDelete", "fill", "select"].includes(this.tool)
    ) {
      const hit = this.getEditableTarget(e.target);
      if (hit !== this.hoveredEl) {
        this.clearHover();
        if (hit) {
          hit.classList.add(HOVER_CLASS);
          this.hoveredEl = hit;
        }
      }
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.button !== 1) return;

    if (e.button === 1 || this.tool === "pan" || this.isSpaceDown) {
      this.isPanning = true;
      this.panStart = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty };
      this.container.classList.add("is-panning");
      e.preventDefault();
      return;
    }

    if (this.tool === "marquee") {
      this.marqueeStart = { x: e.clientX, y: e.clientY };
      this.marqueeBox.hidden = false;
      this.updateMarqueeVisual(e.clientX, e.clientY);
      e.preventDefault();
      return;
    }

    if (this.tool === "brush") {
      this.brushed = new Set();
      this.brushLast = { x: e.clientX, y: e.clientY };
      this.brushTo(e.clientX, e.clientY);
      e.preventDefault();
      return;
    }

    const hit = this.getEditableTarget(e.target);
    if (this.tool === "select") {
      this.startSelect(hit, e);
      return;
    }
    if (!hit) return;

    if (this.tool === "fill") {
      this.clearHover();
      this.setFills([[hit, this.fillColor]]);
    } else if (this.tool === "erase") {
      this.clearHover();
      this.revision++;
    this.history.pushAndExecute(new RemoveNodesCommand([hit], "Erase shape"));
      this.emitState();
    } else if (this.tool === "colorDelete") {
      this.deleteColorGroup(hit);
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.isPanning) {
      this.isPanning = false;
      this.container.classList.remove("is-panning");
      return;
    }

    if (this.moving) {
      this.finishDrag();
      return;
    }

    if (this.brushed) {
      this.finishBrush();
      return;
    }

    if (this.marqueeStart) {
      if (this.tool === "select") this.finishRubberBand(e.clientX, e.clientY);
      else this.finishMarquee(e.clientX, e.clientY);
      this.marqueeStart = null;
      this.marqueeBox.hidden = true;
    }
  };

  private startSelect(hit: SVGElement | null, e: PointerEvent): void {
    e.preventDefault();
    if (!hit) {
      // Dragging from empty canvas draws a selection box.
      if (!e.shiftKey) this.select([]);
      this.marqueeStart = { x: e.clientX, y: e.clientY };
      this.marqueeBox.hidden = false;
      this.updateMarqueeVisual(e.clientX, e.clientY);
      return;
    }
    if (e.shiftKey) return this.select([hit], true);
    if (!this.selected.has(hit)) this.select([hit]);
    this.moving = {
      x: e.clientX,
      y: e.clientY,
      from: this.selection.map((el) => [el, ...offsetOf(el), el.getAttribute("transform")]),
    };
  }

  private dragSelection(clientX: number, clientY: number): void {
    const { x, y, from } = this.moving!;
    if (Math.hypot(clientX - x, clientY - y) < 3) return;
    for (const [el, ox, oy] of from)
      el.setAttribute("transform", `translate(${round(ox + (clientX - x) / this.scale)},${round(oy + (clientY - y) / this.scale)})`);
  }

  private finishDrag(): void {
    const { from } = this.moving!;
    this.moving = null;
    const changes: { el: SVGElement; name: string; value: string | null }[] = [];
    for (const [el, , , before] of from) {
      const after = el.getAttribute("transform");
      if (after === before) continue;
      // Put the old value back so that undo records it.
      if (before === null) el.removeAttribute("transform");
      else el.setAttribute("transform", before);
      changes.push({ el, name: "transform", value: after });
    }
    this.run(new AttributeCommand(changes));
    this.onSelect?.();
  }

  private finishRubberBand(clientX: number, clientY: number): void {
    const inside = this.enclosed(clientX, clientY);
    if (inside.length) this.select([...this.selection, ...inside]);
  }

  private handleContextMenu = (e: MouseEvent): void => {
    const hit = this.getEditableTarget(e.target);
    if (!hit) return;
    e.preventDefault();
    if (["select", "pen", "pencil", "nodes"].includes(this.tool)) return;
    this.deleteColorGroup(hit);
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    this.zoomBy(factor, e.clientX, e.clientY);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    // Space must still press buttons, tabs and section headers.
    if (e.code === "Space" && (e.target as HTMLElement).closest?.("button, summary, dialog")) return;
    if (e.altKey) return;

    if (e.code === "Space" && !this.isSpaceDown) {
      this.isSpaceDown = true;
      this.clearHover();
      this.container.classList.add("is-space-pan");
      e.preventDefault();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      this.redo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && this.selected.size) {
      e.preventDefault();
      this.duplicateSelection();
    } else if ((e.key === "Delete" || e.key === "Backspace") && this.selected.size) {
      e.preventDefault();
      this.deleteSelection();
    } else if (e.key === "Escape") {
      this.select([]);
    } else if (e.key.startsWith("Arrow") && this.selected.size && !(e.target as HTMLElement).closest?.("[role=tab]")) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]!;
      this.nudge(dx * step, dy * step);
    } else if (!e.ctrlKey && !e.metaKey) {
      switch (e.key.toLowerCase()) {
        case "v": this.setTool("select"); break;
        case "p": this.setTool("pen"); break;
        case "d": this.setTool("pencil"); break;
        case "[": this.arrange("backward"); break;
        case "]": this.arrange("forward"); break;
        case "e": this.setTool("erase"); break;
        case "b": this.setTool("brush"); break;
        case "m": this.setTool("marquee"); break;
        case "c": this.setTool("colorDelete"); break;
        case "f": this.setTool("fill"); break;
        case "l": this.setTool("lasso"); break;
        case "k": this.setTool("keep"); break;
        case "x": this.setTool("eraseBg"); break;
        case "n": this.setTool("nodes"); break;
        case "h": this.setTool("pan"); break;
        case "r": this.setTool("eraser"); break;
        case "0": this.fitToView(); break;
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === "Space") {
      this.isSpaceDown = false;
      this.container.classList.remove("is-space-pan");
    }
  };

  private deleteColorGroup(target: SVGElement): void {
    if (!this.svgEl) return;
    const targetFill = target.getAttribute("fill")?.toUpperCase();
    if (!targetFill || targetFill === "none") return;

    const matches: SVGElement[] = [];
    this.editable().forEach((el) => {
      if (el.getAttribute("fill")?.toUpperCase() === targetFill) {
        matches.push(el);
      }
    });

    this.clearHover();
    this.revision++;
    this.history.pushAndExecute(
      new RemoveNodesCommand(matches, `Delete color (${targetFill})`)
    );
    this.emitState();
  }

  /** Samples the pointer path so fast drags do not skip shapes. */
  private brushTo(clientX: number, clientY: number): void {
    if (!this.brushed || !this.svgEl) return;
    const { x, y } = this.brushLast;
    const steps = Math.max(1, Math.ceil(Math.hypot(clientX - x, clientY - y) / BRUSH_RADIUS));
    const canvas = this.svgEl.getBoundingClientRect();
    const maxArea = canvas.width * canvas.height * 0.5;
    const offsets = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];

    for (let i = 0; i <= steps; i++) {
      for (const [dx, dy] of offsets) {
        const hit = this.getEditableTarget(
          document.elementFromPoint(
            x + ((clientX - x) * i) / steps + dx * BRUSH_RADIUS,
            y + ((clientY - y) * i) / steps + dy * BRUSH_RADIUS
          )
        );
        if (!hit) continue;
        // Backgrounds are left alone: brushing speckles must not remove them.
        const r = hit.getBoundingClientRect();
        if (r.width * r.height > maxArea) continue;
        hit.classList.add(BRUSHED_CLASS);
        this.brushed.add(hit);
      }
    }
    this.brushLast = { x: clientX, y: clientY };
  }

  private finishBrush(): void {
    const hits = [...(this.brushed ?? [])];
    this.brushed = null;
    hits.forEach((el) => el.classList.remove(BRUSHED_CLASS));
    // Undo relies on document order.
    hits.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    if (hits.length === 0) return;
    this.revision++;
    this.history.pushAndExecute(new RemoveNodesCommand(hits, `Brush erase (${hits.length})`));
    this.emitState();
  }

  private updateMarqueeVisual(clientX: number, clientY: number): void {
    if (!this.marqueeStart) return;
    const vp = this.container.getBoundingClientRect();
    const left = Math.min(this.marqueeStart.x, clientX) - vp.left;
    const top = Math.min(this.marqueeStart.y, clientY) - vp.top;
    const width = Math.abs(clientX - this.marqueeStart.x);
    const height = Math.abs(clientY - this.marqueeStart.y);

    this.marqueeBox.style.left = `${left}px`;
    this.marqueeBox.style.top = `${top}px`;
    this.marqueeBox.style.width = `${width}px`;
    this.marqueeBox.style.height = `${height}px`;
  }

  /** Editable shapes wholly inside the dragged box. */
  private enclosed(clientX: number, clientY: number): SVGElement[] {
    if (!this.marqueeStart) return [];
    const minX = Math.min(this.marqueeStart.x, clientX);
    const maxX = Math.max(this.marqueeStart.x, clientX);
    const minY = Math.min(this.marqueeStart.y, clientY);
    const maxY = Math.max(this.marqueeStart.y, clientY);
    if (maxX - minX < 4 && maxY - minY < 4) return [];
    // Only fully enclosed shapes: any box overlaps a background's bounds.
    return this.editable().filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left >= minX && r.right <= maxX && r.top >= minY && r.bottom <= maxY;
    });
  }

  private finishMarquee(clientX: number, clientY: number): void {
    const hits = this.enclosed(clientX, clientY);
    if (hits.length) this.run(new RemoveNodesCommand(hits, `Marquee delete (${hits.length})`));
  }

  private applyTransform(): void {
    this.stage.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`;
  }

  private emitState(): void {
    if (!this.onStateChange) return;
    const shapeCount = this.svgEl
      ? this.svgEl.querySelectorAll(SHAPE_SELECTOR).length
      : 0;

    this.onStateChange({
      tool: this.tool,
      background: this.background,
      zoom: Math.round(this.scale * 100),
      shapeCount,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      revision: this.revision,
    });
  }
}

const round = (n: number) => Math.round(n * 100) / 100;

/** The translate of a shape, which is all the transform the editor writes. */
function offsetOf(el: SVGElement): [number, number] {
  const m = (el as SVGGraphicsElement).transform.baseVal.consolidate()?.matrix;
  return [m?.e ?? 0, m?.f ?? 0];
}
