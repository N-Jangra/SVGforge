/** Editing operations on parsed path data. */
import { parsePath, writePath, type Segment } from "./formats";

export type Point = [number, number];

const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const end = (s: Segment): Point => [s.p[s.p.length - 2], s.p[s.p.length - 1]];
const bezier = (a: Point, b: Point, c: Point, d: Point, t: number): Point =>
  mix(mix(mix(a, b, t), mix(b, c, t), t), mix(mix(b, c, t), mix(c, d, t), t), t);

/** Visits every drawn stretch, including the line a Z closes with. */
function walk(segments: Segment[], visit: (i: number, from: Point, at: (t: number) => Point) => void): void {
  let here: Point = [0, 0];
  let start: Point = [0, 0];
  segments.forEach((s, i) => {
    const from = here;
    if (s.cmd === "M") here = start = end(s);
    else if (s.cmd === "Z") {
      visit(i, from, (t) => mix(from, start, t));
      here = start;
    } else {
      const to = end(s);
      visit(i, from, s.cmd === "L" ? (t) => mix(from, to, t)
        : (t) => bezier(from, [s.p[0], s.p[1]], [s.p[2], s.p[3]], to, t));
      here = to;
    }
  });
}

/** Adds a point on the outline nearest to `target`, keeping the shape. */
export function addPoint(d: string, target: Point, reach: number): string | null {
  const segments = parsePath(d);
  let best = { distance: reach, i: -1, t: 0, from: [0, 0] as Point };
  walk(segments, (i, from, at) => {
    for (let n = 1; n < 40; n++) {
      const [x, y] = at(n / 40);
      const distance = Math.hypot(x - target[0], y - target[1]);
      if (distance < best.distance) best = { distance, i, t: n / 40, from };
    }
  });
  if (best.i < 0) return null;
  const { i, t, from } = best;
  const s = segments[i];
  if (s.cmd === "C") {
    // De Casteljau: two curves that together trace the old one.
    const p1: Point = [s.p[0], s.p[1]], p2: Point = [s.p[2], s.p[3]], p3 = end(s);
    const a = mix(from, p1, t), b = mix(p1, p2, t), c = mix(p2, p3, t);
    const ab = mix(a, b, t), bc = mix(b, c, t), m = mix(ab, bc, t);
    segments.splice(i, 1, { cmd: "C", p: [...a, ...ab, ...m] }, { cmd: "C", p: [...bc, ...c, ...p3] });
  } else {
    let to: Point;
    if (s.cmd === "Z") {
      let j = i;
      while (j > 0 && segments[j].cmd !== "M") j--;
      to = end(segments[j]);
    } else to = end(s);
    segments.splice(i, 0, { cmd: "L", p: mix(from, to, t) });
  }
  return writePath(segments);
}

/** Removes the point that segment `i` ends on; null if nothing is left to draw. */
export function removePoint(d: string, i: number): string | null {
  const segments = parsePath(d);
  const gone = segments[i];
  segments.splice(i, 1);
  const next = segments[i];
  // The following point takes over as the start of the outline.
  if (gone.cmd === "M" && next && next.cmd !== "Z" && next.cmd !== "M") segments[i] = { cmd: "M", p: end(next) };
  const kept = segments.filter((s, k) => !(s.cmd === "M" && (!segments[k + 1] || "MZ".includes(segments[k + 1].cmd)))
    && !(s.cmd === "Z" && (k === 0 || segments[k - 1].cmd === "Z")));
  return kept.some((s) => s.cmd === "L" || s.cmd === "C") ? writePath(kept) : null;
}

/** Every point moved through `map`. */
export const mapPath = (segments: Segment[], map: (p: Point) => Point): Segment[] =>
  segments.map((s) => ({
    cmd: s.cmd,
    p: s.p.flatMap((_, k) => (k % 2 ? [] : map([s.p[k], s.p[k + 1]]))),
  }));

/** A single open line, which is what can be joined to another. */
export const isOpen = (segments: Segment[]) =>
  segments.length > 1 && segments.every((s, i) => s.cmd !== "Z" && (s.cmd === "M") === (i === 0));

export function reverse(segments: Segment[]): Segment[] {
  const out: Segment[] = [{ cmd: "M", p: end(segments[segments.length - 1]) }];
  for (let i = segments.length - 1; i > 0; i--) {
    const to = end(segments[i - 1]);
    const s = segments[i];
    out.push(s.cmd === "C" ? { cmd: "C", p: [s.p[2], s.p[3], s.p[0], s.p[1], ...to] } : { cmd: "L", p: to });
  }
  return out;
}

/** `a` and `b` as one line if two of their ends are within `reach`. */
export function join(a: Segment[], b: Segment[], reach: number): Segment[] | null {
  const near = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= reach;
  for (const first of [a, reverse(a)])
    for (const second of [b, reverse(b)]) {
      if (!near(end(first[first.length - 1]), end(second[0]))) continue;
      // Bridge any small gap with a straight piece.
      const bridge: Segment = { cmd: "L", p: end(second[0]) };
      return [...first, bridge, ...second.slice(1)];
    }
  return null;
}

/** Closes a line whose ends meet. */
export function closeIfMeeting(segments: Segment[], reach: number): Segment[] {
  const [x0, y0] = end(segments[0]), [x1, y1] = end(segments[segments.length - 1]);
  return segments.length > 2 && Math.hypot(x1 - x0, y1 - y0) <= reach ? [...segments, { cmd: "Z", p: [] }] : segments;
}

/** The parts of an outline farther than `radius` from the eraser stroke. */
export function cutLine(d: string, stroke: Point[], radius: number): Point[][] | null {
  const segments = parsePath(d);
  const distance = ([x, y]: Point) => {
    let best = Infinity;
    for (let i = 0; i < Math.max(1, stroke.length - 1); i++) {
      const [ax, ay] = stroke[i], [bx, by] = stroke[Math.min(i + 1, stroke.length - 1)];
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return best;
  };

  const lines: Point[][] = [];
  walk(segments, (i, from, at) => {
    if (i === 0 || segments[i - 1].cmd === "Z" || segments[i - 1].cmd === "M" || !lines.length) lines.push([from]);
    let length = 0, last = from;
    for (let n = 1; n <= 8; n++) {
      const p = at(n / 8);
      length += Math.hypot(p[0] - last[0], p[1] - last[1]);
      last = p;
    }
    const steps = Math.min(400, Math.max(1, Math.ceil(length / Math.max(0.5, radius / 3))));
    for (let n = 1; n <= steps; n++) lines[lines.length - 1].push(at(n / steps));
  });

  let touched = false;
  const pieces: Point[][] = [];
  for (const line of lines) {
    const runs: Point[][] = [[]];
    for (const p of line) {
      if (distance(p) <= radius) {
        touched = true;
        runs.push([]);
      } else runs[runs.length - 1].push(p);
    }
    const [first, last] = [runs[0], runs[runs.length - 1]];
    const closed = Math.hypot(line[0][0] - line[line.length - 1][0], line[0][1] - line[line.length - 1][1]) < 0.5;
    // A closed outline is one piece across its starting point.
    if (closed && runs.length > 1 && first.length && last.length) runs[0] = [...runs.pop()!, ...first.slice(1)];
    pieces.push(...runs.filter((r) => r.length > 1));
  }
  return touched ? pieces : null;
}
