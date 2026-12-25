/** Trace paths by hand over the image: click for points, drag for curves. */
import type { CleanSvgEditor } from "../editor/cleanSvgEditor";
import { parsePath, writePath, type Segment } from "./formats";
import { closeIfMeeting, isOpen, join, mapPath } from "./paths";

type Point = [number, number];
/** `in` and `out` are the curve handles; a corner has neither. */
interface Anchor { at: Point; in?: Point; out?: Point }

const NS = "http://www.w3.org/2000/svg";
const CLOSE_PX = 9;

export interface PenHost {
  editor: CleanSvgEditor;
  root: HTMLElement;
  status(text: string): void;
}

/** Drops points that stray less than `tolerance` from the line kept. */
export function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const [ax, ay] = points[0], [bx, by] = points[points.length - 1];
  const length = Math.hypot(bx - ax, by - ay);
  let far = 0, at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const off = length
      ? Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length
      : Math.hypot(x - ax, y - ay);
    if (off > far) [far, at] = [off, i];
  }
  if (far <= tolerance) return [points[0], points[points.length - 1]];
  return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)];
}

/** Handles that make the outline pass smoothly through every point. */
function smooth(points: Point[], closed: boolean): Anchor[] {
  const n = points.length;
  return points.map((at, i) => {
    if (!closed && (i === 0 || i === n - 1)) return { at };
    const a = points[(i - 1 + n) % n], b = points[(i + 1) % n];
    const dx = (b[0] - a[0]) / 6, dy = (b[1] - a[1]) / 6;
    return { at, in: [at[0] - dx, at[1] - dy], out: [at[0] + dx, at[1] + dy] };
  });
}

export function pathData(anchors: Anchor[], closed: boolean): string {
  const segments: Segment[] = [{ cmd: "M", p: [...anchors[0].at] }];
  const join = (a: Anchor, b: Anchor) =>
    segments.push(
      a.out || b.in
        ? { cmd: "C", p: [...(a.out ?? a.at), ...(b.in ?? b.at), ...b.at] }
        : { cmd: "L", p: [...b.at] }
    );
  for (let i = 1; i < anchors.length; i++) join(anchors[i - 1], anchors[i]);
  if (closed) {
    join(anchors[anchors.length - 1], anchors[0]);
    segments.push({ cmd: "Z", p: [] });
  }
  return writePath(segments);
}

export function initPen({ editor, root, status }: PenHost) {
  const input = (id: string) => document.getElementById(id) as HTMLInputElement;
  const overlay = document.createElementNS(NS, "svg");
  overlay.classList.add("region-ink", "pen-ink");
  root.appendChild(overlay);

  let on = false;
  let anchors: Anchor[] = [];
  let hover: Point | null = null;
  let dragging = false;
  let freehand: Point[] | null = null;
  let shape: { kind: string; from: Point; to: Point } | null = null;
  let pencil = false;
  const mode = () => (pencil ? "free" : (document.getElementById("pen-mode") as HTMLSelectElement).value);

  function shapeAnchors({ kind, from: [x0, y0], to: [x1, y1] }: NonNullable<typeof shape>): [Anchor[], boolean] {
    if (kind === "line") return [[{ at: [x0, y0] }, { at: [x1, y1] }], false];
    if (kind === "rect") return [[{ at: [x0, y0] }, { at: [x1, y0] }, { at: [x1, y1] }, { at: [x0, y1] }], true];
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    const kx = rx * 0.5523, ky = ry * 0.5523;
    return [[
      { at: [cx + rx, cy], in: [cx + rx, cy - ky], out: [cx + rx, cy + ky] },
      { at: [cx, cy + ry], in: [cx + kx, cy + ry], out: [cx - kx, cy + ry] },
      { at: [cx - rx, cy], in: [cx - rx, cy + ky], out: [cx - rx, cy - ky] },
      { at: [cx, cy - ry], in: [cx - kx, cy - ry], out: [cx + kx, cy - ry] },
    ], true];
  }

  const toArt = (e: MouseEvent): Point => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(editor.screenMatrix()!.inverse());
    return [p.x, p.y];
  };
  const toView = ([x, y]: Point): Point => {
    const p = new DOMPoint(x, y).matrixTransform(editor.screenMatrix()!);
    const r = root.getBoundingClientRect();
    return [p.x - r.left, p.y - r.top];
  };
  const nearStart = (e: MouseEvent) => {
    if (anchors.length < 3) return false;
    const [x, y] = toView(anchors[0].at);
    const r = root.getBoundingClientRect();
    return Math.hypot(e.clientX - r.left - x, e.clientY - r.top - y) <= CLOSE_PX;
  };

  const add = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    overlay.appendChild(el);
  };

  function draw() {
    overlay.replaceChildren();
    if (!editor.svg) return;
    if (freehand && freehand.length > 1)
      add("polyline", { points: freehand.map((p) => toView(p).join()).join(" "), class: "pen-line" });
    if (shape) {
      const [points, closed] = shapeAnchors(shape);
      const view = points.map((a) => ({ at: toView(a.at), in: a.in && toView(a.in), out: a.out && toView(a.out) }));
      add("path", { d: pathData(view, closed), class: "pen-line" });
    }
    if (!anchors.length) return;
    const shown = hover && !dragging ? [...anchors, { at: hover }] : anchors;
    const view = shown.map((a) => ({ at: toView(a.at), in: a.in && toView(a.in), out: a.out && toView(a.out) }));
    add("path", { d: pathData(view, false), class: "pen-line" });
    anchors.forEach((a, i) => {
      for (const h of [a.in, a.out]) {
        if (!h) continue;
        const [x1, y1] = toView(a.at), [x2, y2] = toView(h);
        add("line", { x1, y1, x2, y2, class: "pen-handle" });
        add("circle", { cx: x2, cy: y2, r: 3, class: "pen-handle" });
      }
      const [x, y] = toView(a.at);
      add("rect", { x: x - 4, y: y - 4, width: 8, height: 8, class: i === 0 ? "pen-anchor first" : "pen-anchor" });
    });
  }

  function cancel() {
    anchors = [];
    hover = null;
    freehand = null;
    shape = null;
    dragging = false;
    draw();
  }

  function commit(points: Anchor[], closed: boolean) {
    const fill = input("pen-fill-check").checked ? input("pen-fill").value.toUpperCase() : "none";
    let width = Math.max(0, Number(input("pen-width").value) || 0);
    if (fill === "none" && !width) width = 2; // Otherwise the path would be invisible.
    const attrs: Record<string, string> = { d: pathData(points, closed), fill };
    if (width)
      Object.assign(attrs, {
        stroke: input("pen-stroke").value.toUpperCase(),
        "stroke-width": String(width),
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      });
    if (fill === "none" && !closed && input("pen-join-check").checked && joinLines(attrs.d)) return;
    const path = editor.addShape(attrs);
    cancel();
    if (!path) return status("Unlock and show the active layer to draw on it.");
    editor.select([path]);
    status(`Added a path with ${points.length} points.`);
  }

  /** Extends the lines that the new one touches, rather than adding another. */
  function joinLines(d: string): boolean {
    const reach = 12 / editor.screenMatrix()!.a;
    const offset = (el: SVGElement): Point => {
      const m = (el as SVGGraphicsElement).transform.baseVal.consolidate()?.matrix;
      return [m?.e ?? 0, m?.f ?? 0];
    };
    let line = parsePath(d);
    const joined: SVGElement[] = [];
    // Once for each end of the new line.
    for (let round = 0; round < 2; round++)
      for (const el of editor.editable()) {
        if (joined.includes(el) || el.getAttribute("fill") !== "none") continue;
        const [tx, ty] = offset(el);
        const other = mapPath(parsePath(el.getAttribute("d") ?? ""), ([x, y]) => [x + tx, y + ty]);
        if (!isOpen(other)) continue;
        const next = join(other, line, reach);
        if (!next) continue;
        line = next;
        joined.push(el);
        break;
      }
    const closed = closeIfMeeting(line, reach);
    if (!joined.length) return false;
    const [keep, ...spare] = joined;
    const [tx, ty] = offset(keep);
    const value = writePath(mapPath(closed, ([x, y]) => [x - tx, y - ty]));
    editor.restructure("Join lines", () => {
      keep.setAttribute("d", value);
      spare.forEach((el) => el.remove());
    }, [keep]);
    cancel();
    editor.select([keep]);
    status(closed.length > line.length ? "Lines joined into a closed shape." : "Lines joined.");
    return true;
  }

  const finish = (closed: boolean) => {
    if (anchors.length < 2) return cancel();
    commit(anchors, closed && anchors.length > 2);
  };

  root.addEventListener("pointerdown", (e) => {
    if (!on || !editor.svg || e.button !== 0 || root.classList.contains("is-space-pan")) return;
    e.preventDefault();
    const at = toArt(e);
    if (mode() === "free") {
      freehand = [at];
      return;
    }
    if (mode() !== "points") {
      shape = { kind: mode(), from: at, to: at };
      return;
    }
    if (nearStart(e)) return finish(true);
    anchors.push({ at });
    dragging = true;
    draw();
  });
  window.addEventListener("pointermove", (e) => {
    if (!on || !editor.svg) return;
    if (freehand) {
      freehand.push(toArt(e));
      return draw();
    }
    if (shape) {
      let [x, y] = toArt(e);
      if (e.shiftKey) {
        // Equal sides, or a horizontal or vertical line.
        const dx = x - shape.from[0], dy = y - shape.from[1];
        if (shape.kind === "line") Math.abs(dx) > Math.abs(dy) ? (y = shape.from[1]) : (x = shape.from[0]);
        else {
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          [x, y] = [shape.from[0] + Math.sign(dx) * side, shape.from[1] + Math.sign(dy) * side];
        }
      }
      shape.to = [x, y];
      return draw();
    }
    if (!anchors.length) return;
    const to = toArt(e);
    if (dragging) {
      const a = anchors[anchors.length - 1];
      if (Math.hypot(to[0] - a.at[0], to[1] - a.at[1]) > 1) {
        a.out = to;
        a.in = [2 * a.at[0] - to[0], 2 * a.at[1] - to[1]];
      }
    } else hover = to;
    draw();
  });
  window.addEventListener("pointerup", () => {
    dragging = false;
    if (shape && editor.svg) {
      const done = shape;
      shape = null;
      const size = Math.hypot(done.to[0] - done.from[0], done.to[1] - done.from[1]);
      if (size * editor.screenMatrix()!.a < 4) return draw();
      return commit(...shapeAnchors(done));
    }
    if (!freehand || !editor.svg) return;
    // Tolerance is in screen pixels, so zooming in keeps more detail.
    const scale = editor.screenMatrix()!.a;
    const points = simplify(freehand, Number(input("pen-smooth").value) / scale);
    freehand = null;
    const closed = input("pen-close-check").checked && points.length > 2;
    if (points.length < 2) return draw();
    commit(smooth(points, closed), closed);
  });
  root.addEventListener("dblclick", () => {
    if (!on || !anchors.length) return;
    anchors.pop(); // The second click of the pair added a duplicate.
    finish(input("pen-close-check").checked);
  });
  window.addEventListener("keydown", (e) => {
    if (!on || !anchors.length) return;
    if ((e.target as HTMLElement).closest?.("input, textarea, select, button")) return;
    if (e.key === "Enter") finish(input("pen-close-check").checked);
    else if (e.key === "Escape") cancel();
    else if (e.key === "Backspace") {
      anchors.pop();
      draw();
    } else return;
    e.preventDefault();
  });
  // Follow pans and zooms.
  new MutationObserver(draw).observe(root.querySelector(".clean-svg-stage")!, { attributes: true, attributeFilter: ["style"] });

  return {
    setActive(active: boolean, freehandOnly = false) {
      if (on === active && pencil === freehandOnly) return;
      if (on && pencil !== freehandOnly) cancel();
      pencil = freehandOnly;
      on = active;
      if (!on) cancel();
    },
    cancel,
  };
}
