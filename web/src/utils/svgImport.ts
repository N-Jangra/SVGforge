/**
 * Turns any SVG into the flat form the editor works on: one <path> per shape
 * with absolute M L C Z data and its own paint. The result is built from
 * scratch, so scripts, handlers, styles and links never reach the page.
 */

const NS = "http://www.w3.org/2000/svg";
const INHERITED = ["fill", "stroke", "stroke-width", "stroke-linejoin", "stroke-linecap", "stroke-dasharray",
  "fill-rule", "fill-opacity", "stroke-opacity", "color", "visibility"];
const PROPERTIES = [...INHERITED, "opacity", "display", "stop-color", "stop-opacity"];
const SHAPES = ["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"];
const GROUPS = ["svg", "g", "a", "switch"];
const GRADIENTS = ["linearGradient", "radialGradient"];
const GRADIENT_ATTRS = ["x1", "y1", "x2", "y2", "cx", "cy", "r", "fx", "fy", "gradientUnits", "gradientTransform", "spreadMethod"];

type Style = Record<string, string>;
/** The layer the shapes of a source group go to. */
interface Layer {
  name: string;
  hidden: boolean;
  locked: boolean;
}
type Point = [number, number];
/** A command letter followed by its absolute points. */
type Segment = { c: "M" | "L" | "C" | "Z"; p: Point[] };

export interface Imported {
  svg: string;
  width: number;
  height: number;
  shapes: number;
  /** Element names that could not be carried over. */
  skipped: string[];
}

export const isSvgFile = (file: File) => file.type === "image/svg+xml" || /\.svg$/i.test(file.name);

export function importSvg(source: string): Imported {
  const doc = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = doc.documentElement;
  if (doc.querySelector("parsererror") || root.localName !== "svg") throw new Error("That is not a valid SVG file.");

  const box = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
  const size = (name: string) => {
    const value = root.getAttribute(name) ?? "";
    return value.includes("%") ? 0 : parseFloat(value) || 0;
  };
  const [x0, y0, width, height] =
    box.length === 4 && box[2] > 0 && box[3] > 0 ? box : [0, 0, size("width") || 512, size("height") || 512];

  const css = stylesheet(root);
  const ids = new Map([...root.querySelectorAll("[id]")].map((el) => [el.id, el]));
  const color = colorReader();
  const skipped = new Set<string>();
  const out = document.implementation.createDocument(NS, "svg");
  const svg = out.documentElement;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const defs = out.createElementNS(NS, "defs");
  const gradients = new Map<string, string>();
  let shapes = 0;

  const loose: Layer = { name: "", hidden: false, locked: false };
  const layers: { of: Layer; el: Element }[] = [];
  const used = new Set<string>();
  let unnamed = 0;

  /**
   * Layers are one level deep and paint in order, so a group that continues
   * after a child group gets a second layer.
   */
  const layerFor = (of: Layer): Element => {
    const last = layers[layers.length - 1];
    if (last?.of === of) return last.el;
    const base = of.name || "Layer";
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base} (${n})`;
    used.add(name);
    const g = out.createElementNS(NS, "g");
    g.setAttribute("data-layer", `imp-${layers.length + 1}`);
    g.setAttribute("data-name", name);
    if (of.hidden) g.setAttribute("display", "none");
    if (of.locked) g.setAttribute("data-locked", "");
    svg.appendChild(g);
    layers.push({ of, el: g });
    return g;
  };

  /** A named group, or one of several siblings, is a layer; a lone wrapper is not. */
  const groupLayer = (el: Element, parent: Layer, hidden: boolean): Layer => {
    const given = (
      el.getAttributeNS("http://www.inkscape.org/namespaces/inkscape", "label") ||
      el.getAttribute("data-name") ||
      el.id
    ).trim();
    const siblings = [...(el.parentElement?.children ?? [])].filter(
      (s) => s.namespaceURI === NS && [...GROUPS, ...SHAPES, "use"].includes(s.localName)
    );
    const locked = el.getAttributeNS("http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd", "insensitive") === "true";
    if (!given && siblings.length < 2 && !hidden && !locked) return parent;
    const name = given || `Group ${++unnamed}`;
    return {
      name: parent.name ? `${parent.name} / ${name}` : name,
      hidden: parent.hidden || hidden,
      locked: parent.locked || locked,
    };
  };

  const styleOf = (el: Element, parent: Style): Style => {
    const style: Style = {};
    for (const name of INHERITED) if (name in parent) style[name] = parent[name];
    const rules = css.filter((r) => matches(el, r.selectorText));
    const inline = (el as SVGElement).style;
    for (const name of PROPERTIES) {
      let value = el.getAttribute(name);
      for (const r of rules) value = r.style.getPropertyValue(name) || value;
      value = inline?.getPropertyValue(name) || value;
      if (value !== null && value !== "inherit") style[name] = value.trim();
    }
    style.opacity = String(number(parent.opacity, 1) * number(style.opacity, 1));
    return style;
  };

  /** A gradient that is used, copied with only known attributes. */
  const gradient = (id: string): string | null => {
    const done = gradients.get(id);
    if (done) return done;
    let el = ids.get(id);
    if (!el || !GRADIENTS.includes(el.localName)) return null;
    const copy = out.createElementNS(NS, el.localName);
    const name = `imp-${gradients.size + 1}`;
    copy.setAttribute("id", name);
    gradients.set(id, name);
    let stops: Element[] = [];
    // A gradient may borrow attributes and stops from another.
    for (let seen = new Set<Element>(); el && !seen.has(el); ) {
      seen.add(el);
      for (const a of GRADIENT_ATTRS)
        if (el.hasAttribute(a) && !copy.hasAttribute(a)) copy.setAttribute(a, el.getAttribute(a)!);
      if (!stops.length) stops = [...el.children].filter((c) => c.localName === "stop");
      const href: string | null = el.getAttribute("href") ?? el.getAttribute("xlink:href");
      el = href?.startsWith("#") ? ids.get(href.slice(1)) : undefined;
    }
    for (const stop of stops) {
      const style = styleOf(stop, {});
      const s = out.createElementNS(NS, "stop");
      s.setAttribute("offset", stop.getAttribute("offset") ?? "0");
      s.setAttribute("stop-color", color(style["stop-color"] ?? "#000000") ?? "#000000");
      if (style["stop-opacity"]) s.setAttribute("stop-opacity", String(number(style["stop-opacity"], 1)));
      copy.appendChild(s);
    }
    defs.appendChild(copy);
    return name;
  };

  const paint = (value: string, style: Style): string => {
    const url = /^url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(value);
    if (url) {
      const id = gradient(url[1]);
      if (id) return `url(#${id})`;
      skipped.add("pattern");
      return "none";
    }
    if (value === "none" || value === "transparent") return "none";
    return color(value === "currentColor" ? style.color ?? "#000000" : value) ?? "#000000";
  };

  const emit = (el: Element, style: Style, matrix: DOMMatrix, layer: Layer) => {
    const segments = geometry(el, width, height);
    if (!segments.length || style.visibility === "hidden") return;
    const path = out.createElementNS(NS, "path");
    path.setAttribute("d", write(segments, matrix));
    const fill = paint(style.fill ?? "#000000", style);
    path.setAttribute("fill", fill);
    const stroke = paint(style.stroke ?? "none", style);
    if (stroke !== "none") {
      const scale = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));
      path.setAttribute("stroke", stroke);
      path.setAttribute("stroke-width", String(round(number(style["stroke-width"], 1) * scale)));
      for (const name of ["stroke-linejoin", "stroke-linecap", "stroke-opacity"])
        if (style[name]) path.setAttribute(name, style[name]);
      const dashes = style["stroke-dasharray"];
      if (dashes && dashes !== "none")
        path.setAttribute("stroke-dasharray", dashes.split(/[\s,]+/).map((n) => round(parseFloat(n) * scale)).join(" "));
    }
    if (style["fill-rule"] === "evenodd") path.setAttribute("fill-rule", "evenodd");
    if (style["fill-opacity"]) path.setAttribute("fill-opacity", style["fill-opacity"]);
    if (number(style.opacity, 1) < 1) path.setAttribute("opacity", String(round(number(style.opacity, 1))));
    layerFor(layer).appendChild(path);
    shapes++;
  };

  const walk = (el: Element, parent: Style, matrix: DOMMatrix, seen: Set<Element>, layer: Layer) => {
    const tag = el.localName;
    if (el.namespaceURI !== NS || ["defs", "style", "title", "desc", "metadata", "symbol", "marker", ...GRADIENTS].includes(tag)) return;
    const style = styleOf(el, parent);
    // A hidden group is kept as a hidden layer; other hidden things are dropped.
    const group = el !== root && GROUPS.includes(tag);
    if (style.display === "none" && !group) return;
    for (const effect of ["clip-path", "mask", "filter"])
      if ((el.getAttribute(effect) ?? "none") !== "none") skipped.add(effect);
    let m = matrix;
    const transform = (el as SVGGraphicsElement).transform?.baseVal.consolidate()?.matrix;
    if (transform) m = m.multiply(new DOMMatrix([transform.a, transform.b, transform.c, transform.d, transform.e, transform.f]));
    if (el !== root && (tag === "svg" || tag === "use"))
      m = m.translate(number(el.getAttribute("x"), 0), number(el.getAttribute("y"), 0));

    if (SHAPES.includes(tag)) emit(el, style, m, layer);
    else if (GROUPS.includes(tag)) {
      // Inside <use> a copy of a group is not a layer of its own.
      const own = group && !seen.size ? groupLayer(el, layer, style.display === "none") : layer;
      for (const child of el.children) walk(child, style, m, seen, own);
    }
    else if (tag === "use") {
      const href: string | null = el.getAttribute("href") ?? el.getAttribute("xlink:href");
      const target = href?.startsWith("#") ? ids.get(href.slice(1)) : undefined;
      if (!target || seen.has(target)) return;
      const inside = new Set(seen).add(target);
      if (target.localName === "symbol") for (const child of target.children) walk(child, styleOf(target, style), m, inside, layer);
      else walk(target, style, m, inside, layer);
    } else if (!["clipPath", "mask", "filter", "pattern"].includes(tag)) skipped.add(tag);
    // A runaway chain of <use> would otherwise hang the page.
    if (shapes > 100_000) throw new Error("That SVG has too many shapes to edit.");
  };

  walk(root, {}, new DOMMatrix().translate(-x0, -y0), new Set(), loose);
  if (!shapes) throw new Error("That SVG has no shapes to edit.");
  if (layers.length === 1 && !layers[0].of.name) layers[0].el.setAttribute("data-name", "Traced");
  if (defs.children.length) svg.prepend(defs);
  return { svg: new XMLSerializer().serializeToString(out), width, height, shapes, skipped: [...skipped] };
}

const number = (value: string | null | undefined, fallback: number) => {
  const n = parseFloat(value ?? "");
  if (!Number.isFinite(n)) return fallback;
  return value!.trim().endsWith("%") ? n / 100 : n;
};
const round = (n: number) => Math.round(n * 1000) / 1000;

function stylesheet(root: Element): CSSStyleRule[] {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync([...root.querySelectorAll("style")].map((s) => s.textContent).join("\n"));
  return [...sheet.cssRules].filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);
}

function matches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

/** Any CSS color as #rrggbb; alpha is dropped. */
function colorReader(): (value: string) => string | null {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  return (value) => {
    if (!CSS.supports("color", value)) return null;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return "#" + [r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();
  };
}

function geometry(el: Element, width: number, height: number): Segment[] {
  const len = (name: string, whole: number) => {
    const value = el.getAttribute(name);
    const n = number(value, 0);
    return value?.trim().endsWith("%") ? n * whole : n;
  };
  const diagonal = Math.hypot(width, height) / Math.SQRT2;
  switch (el.localName) {
    case "path":
      return parsePath(el.getAttribute("d") ?? "");
    case "line":
      return parsePath(`M${len("x1", width)} ${len("y1", height)}L${len("x2", width)} ${len("y2", height)}`);
    case "polyline":
    case "polygon": {
      const n = (el.getAttribute("points") ?? "").match(/[-+]?(\d*\.\d+|\d+\.?)([eE][-+]?\d+)?/g) ?? [];
      if (n.length < 4) return [];
      const pairs = n.slice(0, n.length - (n.length % 2)).join(" ");
      return parsePath(`M${pairs}${el.localName === "polygon" ? "Z" : ""}`);
    }
    case "circle":
    case "ellipse": {
      const circle = el.localName === "circle";
      const rx = circle ? len("r", diagonal) : len("rx", width);
      const ry = circle ? rx : len("ry", height);
      if (rx <= 0 || ry <= 0) return [];
      const cx = len("cx", width), cy = len("cy", height);
      return parsePath(`M${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}Z`);
    }
    default: {
      const x = len("x", width), y = len("y", height), w = len("width", width), h = len("height", height);
      if (w <= 0 || h <= 0) return [];
      let rx = el.hasAttribute("rx") ? len("rx", width) : len("ry", height);
      let ry = el.hasAttribute("ry") ? len("ry", height) : rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (rx <= 0 || ry <= 0) return parsePath(`M${x} ${y}H${x + w}V${y + h}H${x}Z`);
      const arc = (ex: number, ey: number) => `A${rx} ${ry} 0 0 1 ${ex} ${ey}`;
      return parsePath(
        `M${x + rx} ${y}H${x + w - rx}${arc(x + w, y + ry)}V${y + h - ry}${arc(x + w - rx, y + h)}` +
          `H${x + rx}${arc(x, y + h - ry)}V${y + ry}${arc(x + rx, y)}Z`
      );
    }
  }
}

/** Reads all path commands, returning only absolute M L C Z. */
export function parsePath(d: string): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  const skip = () => {
    while (/[\s,]/.test(d[i] ?? "")) i++;
  };
  const read = (pattern: RegExp): number => {
    skip();
    pattern.lastIndex = i;
    const match = pattern.exec(d);
    if (!match) return NaN;
    i = pattern.lastIndex;
    return Number(match[0]);
  };
  const num = () => read(/[-+]?(\d*\.\d+|\d+\.?)([eE][-+]?\d+)?/y);
  const flag = () => read(/[01]/y);
  let at: Point = [0, 0];
  let start: Point = [0, 0];
  let cubic: Point | null = null; // Last control point, for S.
  let quad: Point | null = null; // Last control point, for T.
  let command = "";

  for (;;) {
    skip();
    if (i >= d.length) break;
    if (/[a-z]/i.test(d[i])) command = d[i++];
    else if (!command || command.toUpperCase() === "Z") break;
    const up = command.toUpperCase();
    const rel = command !== up;
    const point = (): Point => {
      const x = num(), y = num();
      return rel ? [at[0] + x, at[1] + y] : [x, y];
    };
    let segment: Segment;
    let nextCubic: Point | null = null;
    let nextQuad: Point | null = null;

    if (up === "Z") {
      segment = { c: "Z", p: [] };
      at = start;
    } else if (up === "M" || up === "L") {
      const p = point();
      segment = { c: up, p: [p] };
      at = p;
      if (up === "M") {
        start = p;
        command = rel ? "l" : "L"; // Further pairs are line points.
      }
    } else if (up === "H" || up === "V") {
      const n = num();
      const p: Point = up === "H" ? [rel ? at[0] + n : n, at[1]] : [at[0], rel ? at[1] + n : n];
      segment = { c: "L", p: [p] };
      at = p;
    } else if (up === "C" || up === "S") {
      const a: Point = up === "C" ? point() : cubic ? [2 * at[0] - cubic[0], 2 * at[1] - cubic[1]] : at;
      const b = point(), p = point();
      segment = { c: "C", p: [a, b, p] };
      nextCubic = b;
      at = p;
    } else if (up === "Q" || up === "T") {
      const q: Point = up === "Q" ? point() : quad ? [2 * at[0] - quad[0], 2 * at[1] - quad[1]] : at;
      const p = point();
      const toward = (from: Point): Point => [from[0] + (2 / 3) * (q[0] - from[0]), from[1] + (2 / 3) * (q[1] - from[1])];
      segment = { c: "C", p: [toward(at), toward(p), p] };
      nextQuad = q;
      at = p;
    } else if (up === "A") {
      const rx = num(), ry = num(), angle = num(), large = flag(), sweep = flag(), p = point();
      if (![rx, ry, angle, large, sweep, ...p].every(Number.isFinite)) break;
      out.push(...arcToCubics(at, p, rx, ry, angle, large, sweep));
      at = p;
      cubic = quad = null;
      continue;
    } else break;

    if (!segment.p.flat().every(Number.isFinite)) break;
    out.push(segment);
    cubic = nextCubic;
    quad = nextQuad;
  }
  return out[0]?.c === "M" ? out : [];
}

/** The center form of an elliptical arc, cut into quarter turns or less. */
function arcToCubics([x1, y1]: Point, [x2, y2]: Point, rx: number, ry: number, angle: number, large: number, sweep: number): Segment[] {
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (!rx || !ry) return [{ c: "L", p: [[x2, y2]] }];
  if (x1 === x2 && y1 === y2) return [];
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x = cos * dx + sin * dy, y = -sin * dx + cos * dy;
  const grow = Math.sqrt((x * x) / (rx * rx) + (y * y) / (ry * ry));
  if (grow > 1) {
    rx *= grow;
    ry *= grow;
  }
  const den = rx * rx * y * y + ry * ry * x * x;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
  const cxp = (k * rx * y) / ry, cyp = (-k * ry * x) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const from = Math.atan2((y - cyp) / ry, (x - cxp) / rx);
  let span = Math.atan2((-y - cyp) / ry, (-x - cxp) / rx) - from;
  if (!sweep && span > 0) span -= 2 * Math.PI;
  if (sweep && span < 0) span += 2 * Math.PI;
  const steps = Math.ceil(Math.abs(span) / (Math.PI / 2) - 1e-6) || 1;
  const step = span / steps;
  const t = (4 / 3) * Math.tan(step / 4);
  const at = (u: number, v: number): Point => [cx + cos * rx * u - sin * ry * v, cy + sin * rx * u + cos * ry * v];
  return Array.from({ length: steps }, (_, n) => {
    const a = from + n * step, b = a + step;
    return {
      c: "C",
      p: [
        at(Math.cos(a) - t * Math.sin(a), Math.sin(a) + t * Math.cos(a)),
        at(Math.cos(b) + t * Math.sin(b), Math.sin(b) - t * Math.cos(b)),
        n === steps - 1 ? [x2, y2] : at(Math.cos(b), Math.sin(b)),
      ],
    };
  });
}

function write(segments: Segment[], m: DOMMatrix): string {
  return segments
    .map(({ c, p }) => c + p.map(([x, y]) => `${round(m.a * x + m.c * y + m.e)} ${round(m.b * x + m.d * y + m.f)}`).join(" "))
    .join("");
}
