/** Layers are <g> groups in the SVG; later groups paint on top. */
import type { EditorCommand } from "./history";
import { findMatch, type Signature } from "./edits";

const NS = "http://www.w3.org/2000/svg";

/** Attributes a hand-made shape keeps across re-traces and projects. */
export const SHAPE_ATTRS = ["d", "fill", "stroke", "stroke-width", "stroke-linejoin", "stroke-linecap", "opacity", "transform",
  "fill-opacity", "stroke-opacity", "stroke-dasharray", "fill-rule",
  // The photo color a sketched outline came from.
  "data-color"];

export type Attrs = Record<string, string>;

export interface LayerRecord {
  name: string;
  hidden: boolean;
  locked: boolean;
  opacity: string | null;
  active: boolean;
  /** The user changed the overlap order, so a new trace must not undo that. */
  arranged: boolean;
  /** Bottom to top: a traced shape by position, or a hand-made one in full. */
  items: ({ sig: Signature } | { drawn: Attrs })[];
}

export interface Traced {
  el: SVGElement;
  sig: Signature;
}

export const layersOf = (svg: SVGSVGElement) =>
  [...svg.children].filter((el): el is SVGGElement => el.tagName === "g" && el.hasAttribute("data-layer"));

let nextId = 0;
export function createLayer(name: string): SVGGElement {
  const g = document.createElementNS(NS, "g");
  g.setAttribute("data-layer", String(++nextId));
  g.setAttribute("data-name", name);
  return g;
}

export const isHidden = (layer: Element) => layer.getAttribute("display") === "none";
export const isLocked = (layer: Element) => layer.hasAttribute("data-locked");

export const shapeAttrs = (el: Element): Attrs =>
  Object.fromEntries(SHAPE_ATTRS.filter((n) => el.hasAttribute(n)).map((n) => [n, el.getAttribute(n)!]));

/** Only known attributes are set, so a project file cannot inject handlers. */
export function createShape(attrs: Attrs): SVGPathElement {
  const path = document.createElementNS(NS, "path");
  for (const name of SHAPE_ATTRS)
    if (typeof attrs[name] === "string") path.setAttribute(name, attrs[name]);
  return path;
}

/**
 * One undo step for any change of order, membership or layer settings: it
 * remembers the children of the root and of every layer, before and after.
 */
export class StructureCommand implements EditorCommand {
  readonly count = 1;
  private before: Snapshot;
  private after: Snapshot | null = null;

  constructor(private svg: SVGSVGElement, private change: () => void, readonly label: string) {
    this.before = capture(svg);
  }

  execute(): void {
    if (this.after) return restore(this.after);
    this.change();
    this.after = capture(this.svg);
  }

  undo(): void {
    restore(this.before);
  }
}

type Snapshot = { el: Element; children: Element[]; attrs: [string, string][] | null }[];

function capture(svg: SVGSVGElement): Snapshot {
  return [svg, ...layersOf(svg)].map((el) => ({
    el,
    children: [...el.children],
    attrs: el === svg ? null : [...el.attributes].map((a) => [a.name, a.value]),
  }));
}

function restore(snapshot: Snapshot): void {
  for (const { el, children, attrs } of snapshot) {
    el.replaceChildren(...children);
    if (!attrs) continue;
    for (const a of [...el.attributes]) el.removeAttribute(a.name);
    for (const [name, value] of attrs) el.setAttribute(name, value);
  }
}

/** Layer members whose traced shape the current trace does not contain. */
const missing = new WeakMap<Element, Signature[]>();

export function recordLayers(svg: SVGSVGElement, baseline: Traced[], active: Element | null): LayerRecord[] {
  const traced = new Map(baseline.map((b) => [b.el, b.sig]));
  const rank = new Map<Element, number>(baseline.map((b, i) => [b.el, i]));
  const arranged = (g: Element) => {
    const order = [...g.children].flatMap((el) => rank.get(el) ?? []);
    return order.some((n, i) => i > 0 && n < order[i - 1]);
  };
  return layersOf(svg).map((g) => ({
    name: g.getAttribute("data-name") ?? "Layer",
    hidden: isHidden(g),
    locked: isLocked(g),
    opacity: g.getAttribute("opacity"),
    active: g === active,
    arranged: arranged(g),
    items: [
      ...[...g.children].map((el) => {
        const sig = traced.get(el as SVGElement);
        return sig ? { sig } : { drawn: shapeAttrs(el) };
      }),
      ...(missing.get(g) ?? []).map((sig) => ({ sig })),
    ],
  }));
}

/**
 * Rebuilds the layers on a fresh trace. `baseline` shapes must still be direct
 * children of the root. New shapes follow the neighbor they are traced after.
 */
export function restoreLayers(svg: SVGSVGElement, baseline: Traced[], records: LayerRecord[]): SVGGElement | null {
  const free = [...baseline];
  const groups = records.map((record) => {
    const g = createLayer(record.name);
    if (record.hidden) g.setAttribute("display", "none");
    if (record.locked) g.setAttribute("data-locked", "");
    if (record.opacity !== null) g.setAttribute("opacity", record.opacity);
    for (const item of record.items) {
      if ("drawn" in item) {
        g.appendChild(createShape(item.drawn));
        continue;
      }
      const match = findMatch(item.sig, free);
      if (!match) {
        missing.set(g, [...(missing.get(g) ?? []), item.sig]);
        continue;
      }
      free.splice(free.indexOf(match), 1);
      g.appendChild(match.el);
    }
    if (!record.arranged) sortAsTraced(g, baseline);
    svg.appendChild(g);
    return g;
  });

  const home = groups[records.findIndex((r) => r.items.some((i) => "sig" in i))] ?? groups[0];
  if (home) {
    const rest = new Set(free.map((f) => f.el));
    let previous: SVGElement | null = null;
    let first: ChildNode | null = home.firstChild;
    for (const { el } of baseline) {
      if (rest.has(el)) {
        if (previous) previous.after(el);
        else home.insertBefore(el, first);
      }
      previous = el;
    }
  }
  return groups[records.findIndex((r) => r.active)] ?? groups[groups.length - 1] ?? null;
}

/** Puts traced members in the new trace's order; hand-made ones keep their place. */
function sortAsTraced(layer: Element, baseline: Traced[]): void {
  const rank = new Map<Element, number>(baseline.map((b, i) => [b.el, i]));
  const children = [...layer.children];
  const sorted = children.filter((el) => rank.has(el)).sort((a, b) => rank.get(a)! - rank.get(b)!);
  let next = 0;
  layer.replaceChildren(...children.map((el) => (rank.has(el) ? sorted[next++] : el)));
}

/**
 * Groups shapes of one color into a layer each without changing the picture:
 * a shape only moves down to its color's layer if nothing above it overlaps.
 */
export function splitByColor(shapes: SVGElement[]): { name: string; members: SVGElement[] }[] {
  type Box = { x0: number; y0: number; x1: number; y1: number };
  const groups: { color: string; members: SVGElement[]; boxes: Box[]; bounds: Box }[] = [];
  const hit = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  for (const el of shapes) {
    const color = (el.getAttribute("fill") ?? "none").toUpperCase();
    const r = el.getBoundingClientRect();
    const box = { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
    let target: (typeof groups)[number] | undefined;
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i];
      if (g.color === color) {
        target = g;
        break;
      }
      if (hit(box, g.bounds) && g.boxes.some((b) => hit(box, b))) break;
    }
    if (!target) {
      target = { color, members: [], boxes: [], bounds: { ...box } };
      groups.push(target);
    }
    target.members.push(el);
    target.boxes.push(box);
    const b = target.bounds;
    target.bounds = { x0: Math.min(b.x0, box.x0), y0: Math.min(b.y0, box.y0), x1: Math.max(b.x1, box.x1), y1: Math.max(b.y1, box.y1) };
  }
  const seen = new Map<string, number>();
  return groups.map(({ color, members }) => {
    const n = (seen.get(color) ?? 0) + 1;
    seen.set(color, n);
    return { name: n > 1 ? `${color} (${n})` : color, members };
  });
}
