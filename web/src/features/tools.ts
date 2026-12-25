/** Pointer tools that need more than a click: lasso, brushes and node editing. */
import type { CleanSvgEditor } from "../editor/cleanSvgEditor";
import { AttributeCommand } from "../editor/history";
import type { Region } from "../utils/regions";
import { parsePath, writePath, type Segment } from "./formats";
import { erase } from "./eraser";
import { addPoint, removePoint } from "./paths";

export interface ToolHost {
  editor: CleanSvgEditor;
  root: HTMLElement;
  addRegion(region: Region): void;
  lassoAction(): "delete" | "recolor" | "remove" | "fill";
  ink(): string;
  brushSize(): number;
  status(text: string): void;
}

export function initTools(host: ToolHost) {
  const { editor, root } = host;
  const ink = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  ink.classList.add("region-ink");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  line.setAttribute("fill", "rgba(232,132,60,.18)");
  line.setAttribute("stroke", "#e8843c");
  ink.appendChild(line);
  root.appendChild(ink);

  let tool = "erase";
  let trail: [number, number][] | null = null;

  /** Client point as a fraction of the artboard. */
  const toImage = (x: number, y: number): [number, number] => {
    const r = editor.svg!.getBoundingClientRect();
    return [(x - r.left) / r.width, (y - r.top) / r.height];
  };
  const draw = () => {
    const r = root.getBoundingClientRect();
    line.setAttribute("points", (trail ?? []).map(([x, y]) => `${x - r.left},${y - r.top}`).join(" "));
  };

  root.addEventListener("pointerdown", (e) => {
    if (!editor.svg || e.button !== 0 || root.classList.contains("is-space-pan")) return;
    if (tool !== "lasso" && tool !== "keep" && tool !== "eraseBg" && tool !== "eraser") return;
    trail = [[e.clientX, e.clientY]];
    const brush = tool !== "lasso";
    line.setAttribute("fill", brush ? "none" : "rgba(232,132,60,.18)");
    const scale = editor.svg.getBoundingClientRect().width / editor.svg.viewBox.baseVal.width;
    line.setAttribute("stroke-width", brush ? String(Math.max(2, host.brushSize() * 2 * scale)) : "1.5");
    line.setAttribute("stroke-opacity", brush ? "0.5" : "1");
    line.setAttribute("stroke-linecap", "round");
    draw();
    e.preventDefault();
  });
  window.addEventListener("pointermove", (e) => {
    if (!trail) return;
    trail.push([e.clientX, e.clientY]);
    draw();
  });
  window.addEventListener("pointerup", () => {
    if (!trail || !editor.svg) return;
    const points = trail;
    trail = null;
    draw();
    const moved = points.some(([x, y]) => Math.hypot(x - points[0][0], y - points[0][1]) > 4);
    const relative = points.map(([x, y]) => toImage(x, y));

    if (tool === "eraser") {
      const vb = editor.svg.viewBox.baseVal;
      const stroke = relative.map(([x, y]): [number, number] => [x * vb.width, y * vb.height]);
      const { cut, failed } = erase(editor, stroke, host.brushSize());
      host.status(
        failed ? `Erased from ${cut} shapes; ${failed} could not be cut.`
          : cut ? `Erased from ${cut} shapes.`
          : "Nothing to erase there. Locked and hidden layers are skipped."
      );
      return;
    }

    if (tool === "keep" || tool === "eraseBg") {
      const action = tool === "keep" ? "keep" : "remove";
      // A click takes the whole similarly colored area; a drag paints.
      host.addRegion(
        moved
          ? { action, shape: "stroke", points: relative, radius: host.brushSize() / editor.svg.viewBox.baseVal.width }
          : { action, shape: "seed", points: [relative[0]] }
      );
      return;
    }
    if (!moved || points.length < 3) return;

    const action = host.lassoAction();
    if (action === "remove") return host.addRegion({ action: "remove", shape: "polygon", points: relative });
    if (action === "fill") return host.addRegion({ action: "fill", shape: "polygon", points: relative, color: host.ink() });

    const path = new Path2D();
    points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    const ctx = document.createElement("canvas").getContext("2d")!;
    const inside = editor.editable().filter((el) => {
      const r = el.getBoundingClientRect();
      return ctx.isPointInPath(path, r.left + r.width / 2, r.top + r.height / 2);
    });
    if (action === "delete") editor.removeShapes(inside);
    else editor.setFills(inside.map((el) => [el, host.ink()]));
    host.status(`${action === "delete" ? "Deleted" : "Recolored"} ${inside.length} shapes.`);
  });

  // Node editing
  let selected: SVGElement | null = null;
  const handles: HTMLElement[] = [];
  const clearHandles = () => handles.splice(0).forEach((h) => h.remove());

  function showHandles() {
    clearHandles();
    if (!selected?.isConnected || !editor.svg || tool !== "nodes") return;
    const segments = parsePath(selected.getAttribute("d") ?? "");
    if (segments.length > 400) {
      host.status("That shape has too many nodes to edit; simplify it first.");
      return;
    }
    const matrix = (selected as SVGGraphicsElement).getScreenCTM()!;
    const base = root.getBoundingClientRect();
    segments.forEach((seg, s) => {
      for (let k = 0; k < seg.p.length; k += 2) {
        const at = new DOMPoint(seg.p[k], seg.p[k + 1]).matrixTransform(matrix);
        const handle = document.createElement("div");
        handle.className = seg.cmd === "C" && k < 4 ? "node-handle control" : "node-handle";
        handle.style.left = `${at.x - base.left}px`;
        handle.style.top = `${at.y - base.top}px`;
        handle.addEventListener("pointerdown", (e) => {
          if (nodeMode() !== "delete") return drag(e, segments, s, k);
          e.stopPropagation();
          e.preventDefault();
          if (k === seg.p.length - 2) deletePoint(s);
        });
        root.appendChild(handle);
        handles.push(handle);
      }
    });
  }

  const nodeMode = () => (document.getElementById("node-mode") as HTMLSelectElement).value;

  function deletePoint(index: number) {
    const element = selected!;
    const next = removePoint(element.getAttribute("d")!, index);
    if (next) editor.run(new AttributeCommand([{ el: element, name: "d", value: next }]));
    else editor.removeShapes([element]);
    showHandles();
  }

  function insertPoint(e: MouseEvent) {
    if (!selected?.isConnected) return;
    const matrix = (selected as SVGGraphicsElement).getScreenCTM()!;
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    const next = addPoint(selected.getAttribute("d")!, [at.x, at.y], 12 / matrix.a);
    if (!next) return host.status("Click on the outline to add a point there.");
    editor.run(new AttributeCommand([{ el: selected, name: "d", value: next }]));
    showHandles();
    host.status("Point added.");
  }

  function drag(start: PointerEvent, segments: Segment[], s: number, k: number) {
    start.stopPropagation();
    start.preventDefault();
    const element = selected!;
    const before = element.getAttribute("d")!;
    const inverse = (element as SVGGraphicsElement).getScreenCTM()!.inverse();
    const handle = start.target as HTMLElement;
    const original = segments.map((seg) => [...seg.p]);

    const move = (e: PointerEvent) => {
      const to = new DOMPoint(e.clientX, e.clientY).matrixTransform(inverse);
      const dx = to.x - original[s][k], dy = to.y - original[s][k + 1];
      const shift = (i: number, j: number) => {
        if (!segments[i] || segments[i].p.length <= j + 1) return;
        segments[i].p[j] = original[i][j] + dx;
        segments[i].p[j + 1] = original[i][j + 1] + dy;
      };
      shift(s, k);
      // An anchor carries its control points with it.
      const anchor = k === segments[s].p.length - 2;
      if (anchor) {
        if (segments[s].cmd === "C") shift(s, 2);
        if (segments[s + 1]?.cmd === "C") shift(s + 1, 0);
      }
      element.setAttribute("d", writePath(segments));
      const base = root.getBoundingClientRect();
      handle.style.left = `${e.clientX - base.left}px`;
      handle.style.top = `${e.clientY - base.top}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const after = element.getAttribute("d")!;
      if (after === before) return;
      element.setAttribute("d", before); // so that undo records the old path
      editor.run(new AttributeCommand([{ el: element, name: "d", value: after }]));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  root.addEventListener("pointerdown", (e) => {
    if (tool !== "nodes" || e.button !== 0 || !(e.target instanceof SVGPathElement)) return;
    if (!editor.svg?.contains(e.target)) return;
    const again = selected === e.target;
    selected = e.target;
    if (nodeMode() === "add" && again) insertPoint(e);
    else showHandles();
  });
  root.addEventListener("dblclick", (e) => {
    if (tool === "nodes" && nodeMode() === "move" && e.target instanceof SVGPathElement) insertPoint(e);
  });
  // Handles are positioned in screen space, so follow pans and zooms.
  const stage = root.querySelector(".clean-svg-stage")!;
  new MutationObserver(() => showHandles()).observe(stage, { attributes: true, attributeFilter: ["style"] });

  return {
    setTool(next: string) {
      if (next === tool) return;
      tool = next;
      if (tool !== "nodes") selected = null;
      showHandles();
    },
    refresh: showHandles,
  };
}
