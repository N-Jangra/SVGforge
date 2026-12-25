/** Paint-style eraser: cuts the brushed area out of the shapes under it. */
import clip, { type Geom, type MultiPolygon, type Ring } from "polygon-clipping";
import type { CleanSvgEditor } from "../editor/cleanSvgEditor";
import { AttributeCommand, CompositeCommand, RemoveNodesCommand } from "../editor/history";
import { parsePath, writePath } from "./formats";
import { cutLine } from "./paths";
import { simplify } from "./pen";

type Point = [number, number];

const round = (n: number) => Math.round(n * 100) / 100;

/** Closed outlines of a path, with curves sampled about every 1.5 units. */
function rings(d: string, tx: number, ty: number): Ring[] {
  const out: Ring[] = [];
  let ring: Point[] = [];
  const add = (x: number, y: number) => ring.push([round(x + tx), round(y + ty)]);
  const flush = () => {
    if (ring.length > 2) out.push(ring);
    ring = [];
  };
  let x = 0, y = 0;
  for (const { cmd, p } of parsePath(d)) {
    if (cmd === "Z") {
      flush();
      continue;
    }
    if (cmd === "M") flush();
    if (cmd === "C") {
      const length = Math.hypot(p[0] - x, p[1] - y) + Math.hypot(p[2] - p[0], p[3] - p[1]) + Math.hypot(p[4] - p[2], p[5] - p[3]);
      const steps = Math.min(48, Math.max(2, Math.ceil(length / 1.5)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        add(
          u * u * u * x + 3 * u * u * t * p[0] + 3 * u * t * t * p[2] + t * t * t * p[4],
          u * u * u * y + 3 * u * u * t * p[1] + 3 * u * t * t * p[3] + t * t * t * p[5]
        );
      }
    } else add(p[0], p[1]);
    [x, y] = p.slice(-2);
  }
  flush();
  return out;
}

/** The area swept by a round brush: one capsule per step of the stroke. */
function sweep(points: Point[], radius: number): MultiPolygon {
  // Skip points too close to matter, which keeps the union small.
  const path = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.5);
  const capsule = (a: Point, b: Point): Geom => {
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const arc = (c: Point, from: number): Point[] =>
      Array.from({ length: 13 }, (_, i) => {
        const t = from + (Math.PI * i) / 12;
        return [round(c[0] + radius * Math.cos(t)), round(c[1] + radius * Math.sin(t))];
      });
    return [[...arc(b, angle - Math.PI / 2), ...arc(a, angle + Math.PI / 2)]];
  };
  const parts = path.length === 1 ? [capsule(path[0], path[0])] : path.slice(1).map((p, i) => capsule(path[i], p));
  return clip.union(parts[0], ...parts.slice(1));
}

/** Removes the stroke from every shape it touches, as one undo step. */
export function erase(editor: CleanSvgEditor, points: Point[], radius: number): { cut: number; failed: number } {
  const cutter = sweep(points, radius);
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const [left, top, right, bottom] = [Math.min(...xs) - radius, Math.min(...ys) - radius, Math.max(...xs) + radius, Math.max(...ys) + radius];

  const changes: { el: SVGElement; name: string; value: string }[] = [];
  const gone: SVGElement[] = [];
  let failed = 0;
  for (const el of editor.editable()) {
    const d = el.getAttribute("d");
    if (!d) continue;
    const shape = el as SVGGraphicsElement;
    const t = shape.transform.baseVal.consolidate()?.matrix;
    const tx = t?.e ?? 0, ty = t?.f ?? 0;
    const box = shape.getBBox();
    if (box.x + tx > right || box.x + box.width + tx < left || box.y + ty > bottom || box.y + box.height + ty < top) continue;
    if (el.getAttribute("fill") === "none") {
      // Lines have no area: split them where the eraser passed.
      const width = Number(el.getAttribute("stroke-width") ?? 1);
      const pieces = cutLine(d, points.map(([x, y]) => [x - tx, y - ty]), radius + width / 2);
      if (!pieces) continue;
      if (!pieces.length) gone.push(el);
      else
        changes.push({
          el,
          name: "d",
          value: pieces
            .map((piece) => writePath(simplify(piece, 0.3).map((p, i) => ({ cmd: i ? "L" : "M", p }))))
            .join(""),
        });
      continue;
    }
    const attempt = (brush: MultiPolygon) => {
      const [first, ...rest] = rings(d, tx, ty).map((r): Geom => [r]);
      if (!first) return;
      // Even-odd union of the outlines keeps holes as holes.
      const area = clip.xor(first, ...rest);
      if (clip.intersection(area, brush).length === 0) return;
      const left_ = clip.difference(area, brush);
      if (left_.length === 0) {
        gone.push(el);
        return;
      }
      const next = left_
        .flat()
        // The library repeats the first point at the end; Z already closes.
        .map((r) => "M" + r.slice(0, -1).map(([x, y]) => `${round(x - tx)} ${round(y - ty)}`).join(" L") + " Z")
        .join(" ");
      changes.push({ el, name: "d", value: next + " " });
    };
    try {
      attempt(cutter);
    } catch {
      try {
        // Edges that exactly coincide can defeat the clipper; a slightly wider brush does not.
        attempt(sweep(points.map(([x, y]) => [x + 0.013, y + 0.007]), radius * 1.003));
      } catch {
        failed++;
      }
    }
  }
  editor.run(new CompositeCommand([new AttributeCommand(changes), new RemoveNodesCommand(gone)].filter((c) => c.count > 0)));
  return { cut: changes.length + gone.length, failed };
}
