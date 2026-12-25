/** Auto layout: sketch the outlines, let the user review them, then paint. */
import type { CanvasBackground, CleanSvgEditor, EditorTool } from "../editor/cleanSvgEditor";
import type { Attrs } from "../editor/layers";
import { parsePath, writePath } from "./formats";
import { asCircle, straighten } from "./shapes";

export const DETAIL = {
  simple: { colors: 4, speckle: 32 },
  balanced: { colors: 8, speckle: 12 },
  detailed: { colors: 16, speckle: 4 },
};
export type Detail = keyof typeof DETAIL;

const BASICS = ["#000000", "#FFFFFF", "#E53935", "#FB8C00", "#FDD835", "#43A047", "#1E88E5", "#8E24AA"];
const LINE = { stroke: "#222222", "stroke-width": "2", "stroke-linejoin": "round", "stroke-linecap": "round" };

export interface SketchHost {
  editor: CleanSvgEditor;
  /** Traces the open image into separate, non-overlapping regions. */
  trace(colors: number, speckle: number): Promise<string>;
  /** Called when the review stage starts or ends. */
  changed(): void;
  status(text: string): void;
}

/** Outlines of the traced regions, tidied into paths that are easy to edit. */
export function outlines(svg: string): Attrs[] {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  // Paths are measured while attached, off screen.
  const stage = root.cloneNode(true) as SVGSVGElement;
  stage.style.cssText = "position:absolute;visibility:hidden;left:-99999px";
  document.body.appendChild(stage);
  try {
    return [...stage.querySelectorAll("path")].flatMap((path): Attrs[] => {
      const box = path.getBBox();
      // Slivers along edges.
      if (Math.min(box.width, box.height) < 4) return [];
      const d = asCircle(path) ?? writePath(straighten(parsePath(path.getAttribute("d") ?? "")));
      const transform = path.getAttribute("transform");
      return [{
        d,
        fill: "none",
        ...LINE,
        ...(transform ? { transform } : {}),
        "data-color": (path.getAttribute("fill") ?? "#000000").toUpperCase(),
      }];
    });
  } finally {
    stage.remove();
  }
}

export function initSketch(host: SketchHost) {
  const { editor } = host;
  const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
  const bar = $<HTMLDivElement>("sketch-bar");
  const detail = $<HTMLSelectElement>("sketch-detail");

  let stage: "off" | "review" | "color" = "off";
  let name = "";
  /** Layers that were showing before the sketch hid them. */
  let hid: string[] = [];
  let run = 0;
  /** The canvas color to go back to; dark lines need a light canvas. */
  let canvas: CanvasBackground | null = null;

  const layer = () => editor.layers().find((g) => g.getAttribute("data-name") === name);
  const shapes = () => [...(layer()?.children ?? [])] as SVGElement[];

  function show(next: typeof stage) {
    if (next !== "off" && stage === "off") {
      const active = document.querySelector<HTMLElement>("[data-bg-btn].active");
      canvas = (active?.dataset.bgBtn as CanvasBackground | undefined) ?? "checkerboard";
      editor.setBackground("white");
    } else if (next === "off" && canvas) {
      editor.setBackground(canvas);
      canvas = null;
    }
    stage = next;
    bar.hidden = stage === "off";
    document.body.classList.toggle("sketching", stage !== "off");
    for (const el of bar.querySelectorAll<HTMLElement>("[data-stage]")) el.hidden = el.dataset.stage !== stage;
    if (stage === "color") renderSwatches();
    host.changed();
  }

  function paint(color: string) {
    const input = $<HTMLInputElement>("fill-color");
    input.value = color.toLowerCase();
    input.dispatchEvent(new Event("input"));
    if (editor.selection.length) editor.setAttributes(editor.selection, { fill: color, style: null });
  }

  function renderSwatches() {
    const photo = shapes().flatMap((el) => el.getAttribute("data-color") ?? []);
    $<HTMLSpanElement>("sketch-swatches").replaceChildren(
      ...[...new Set([...photo.slice(0, 200), ...BASICS])].slice(0, 11).map((color) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "paint-chip";
        b.style.background = color;
        b.title = color;
        b.setAttribute("aria-label", `Paint with ${color}`);
        b.addEventListener("click", () => paint(color));
        return b;
      })
    );
  }

  /** Removes the sketch and shows what it had hidden. */
  function remove() {
    const sketch = layer();
    const restore = editor.layers().filter((g) => hid.includes(g.getAttribute("data-name")!));
    editor.restructure("Remove sketch", () => {
      sketch?.remove();
      for (const g of restore) g.removeAttribute("display");
    });
  }

  async function start() {
    const mine = ++run;
    const { colors, speckle } = DETAIL[detail.value as Detail];
    host.status("Sketching the layout…");
    const found = outlines(await host.trace(colors, speckle));
    if (mine !== run || !editor.svg) return;
    if (!found.length) return host.status("No shapes found to sketch. Try more detail.");
    if (stage !== "off") remove();

    const used = new Set(editor.layers().map((g) => g.getAttribute("data-name")));
    name = "Line art";
    for (let n = 2; used.has(name); n++) name = `Line art ${n}`;
    hid = editor.addSketch(name, found);
    show("review");
    editor.setTool("select");
    host.status(`Sketched ${found.length} shapes. Edit them, then approve.`);
  }

  $("sketch-custom").addEventListener("change", () =>
    paint($<HTMLInputElement>("sketch-custom").value.toUpperCase())
  );
  const tool = (id: string, next: EditorTool) => $(id).addEventListener("click", () => editor.setTool(next));
  tool("sketch-select", "select");
  tool("sketch-nodes", "nodes");
  tool("sketch-remove", "erase");
  tool("sketch-pen", "pen");
  tool("sketch-paint", "fill");
  $("sketch-approve").addEventListener("click", () => {
    show("color");
    editor.setTool("fill");
    host.status("Approved. Pick a color, then click inside a shape.");
  });
  $("sketch-cancel").addEventListener("click", () => {
    run++;
    remove();
    show("off");
    host.status("Sketch removed.");
  });
  $("sketch-back").addEventListener("click", () => {
    show("review");
    editor.setTool("select");
  });
  $("sketch-photo-colors").addEventListener("click", () => {
    editor.setEach(shapes().flatMap((el) => {
      const value = el.getAttribute("data-color");
      return value ? [{ el, name: "fill", value }] : [];
    }));
    host.status("Painted every shape with its color from the photo.");
  });
  $("sketch-outlines").addEventListener("click", () => {
    const on = shapes().some((el) => el.getAttribute("stroke"));
    // An unfilled shape with no line would disappear, so it keeps its line.
    const targets = shapes().filter((el) => !on || el.getAttribute("fill") !== "none");
    editor.setAttributes(targets, { stroke: on ? null : LINE.stroke, "stroke-width": on ? null : LINE["stroke-width"] });
    if (on && targets.length < shapes().length) host.status("Unpainted shapes keep their outline.");
  });
  $("sketch-done").addEventListener("click", () => {
    show("off");
    editor.setTool("select");
    host.status("Your art is in the Layers tab.");
  });
  detail.addEventListener("change", () => stage === "review" && $("btn-auto-layout").click());

  return {
    start,
    reviewing: () => stage === "review",
    /** Closes the bar if the sketch is gone (undo, clear or a new image). */
    refresh() {
      if (stage !== "off" && !layer()) show("off");
    },
    close() {
      run++;
      show("off");
    },
  };
}
