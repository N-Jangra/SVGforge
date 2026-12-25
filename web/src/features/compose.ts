/** Background studio: trim, padding, backdrop, outline and shadow on export. */
export interface Backdrop {
  fill: "none" | "solid" | "gradient" | "image";
  color: string;
  color2: string;
  image: string | null;
  frame: "none" | "circle" | "rounded";
  padding: number;
  trim: boolean;
  outline: number;
  outlineColor: string;
  shadow: boolean;
}

export const isPlain = (b: Backdrop) =>
  b.fill === "none" && b.frame === "none" && !b.padding && !b.trim && !b.outline && !b.shadow;

export function compose(
  svg: string,
  b: Backdrop,
  content: { x: number; y: number; width: number; height: number } | null
): string {
  if (isPlain(b)) return svg;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  const make = (tag: string, attrs: Record<string, string | number>) => {
    const el = doc.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };

  let [x, y, w, h] = root.getAttribute("viewBox")!.split(/[\s,]+/).map(Number);
  if (b.trim && content) ({ x, y, width: w, height: h } = content);
  const pad = (Math.max(w, h) * b.padding) / 100 + b.outline + (b.shadow ? Math.max(w, h) * 0.04 : 0);
  [x, y, w, h] = [x - pad, y - pad, w + 2 * pad, h + 2 * pad];
  if (b.frame !== "none") {
    // App-icon framing: a square canvas with the art centered.
    const side = Math.max(w, h) * (b.frame === "circle" ? 1.2 : 1);
    [x, y, w, h] = [x - (side - w) / 2, y - (side - h) / 2, side, side];
  }
  root.setAttribute("viewBox", [x, y, w, h].map((n) => +n.toFixed(2)).join(" "));

  const defs = make("defs", {});
  const art = make("g", {});
  [...root.childNodes].forEach((n) => (n.nodeName === "defs" ? defs.append(...n.childNodes) : art.appendChild(n)));
  root.replaceChildren(defs);

  const fill = b.fill !== "none" ? b.fill : b.frame !== "none" ? "solid" : "none";
  if (fill !== "none") {
    let paint = b.color;
    if (fill === "gradient") {
      const g = make("linearGradient", { id: "sfg-bg", x1: 0, y1: 0, x2: 1, y2: 1 });
      g.append(make("stop", { offset: 0, "stop-color": b.color }), make("stop", { offset: 1, "stop-color": b.color2 }));
      defs.appendChild(g);
      paint = "url(#sfg-bg)";
    }
    const shape =
      b.frame === "circle"
        ? make("circle", { cx: x + w / 2, cy: y + h / 2, r: w / 2 })
        : make("rect", { x, y, width: w, height: h, rx: b.frame === "rounded" ? w * 0.22 : 0 });
    if (fill === "image" && b.image) {
      const clip = make("clipPath", { id: "sfg-frame" });
      clip.appendChild(shape);
      defs.appendChild(clip);
      root.appendChild(
        make("image", { href: b.image, x, y, width: w, height: h, preserveAspectRatio: "xMidYMid slice", "clip-path": "url(#sfg-frame)" })
      );
    } else {
      shape.setAttribute("fill", paint);
      root.appendChild(shape);
    }
  }

  const group = make("g", {});
  if (b.shadow) {
    const size = Math.max(w, h);
    const filter = make("filter", { id: "sfg-shadow", x: "-20%", y: "-20%", width: "140%", height: "140%" });
    filter.appendChild(make("feDropShadow", { dx: 0, dy: size * 0.012, stdDeviation: size * 0.015, "flood-opacity": 0.4 }));
    defs.appendChild(filter);
    group.setAttribute("filter", "url(#sfg-shadow)");
  }
  if (b.outline) {
    const under = art.cloneNode(true) as Element;
    under.querySelectorAll("path,rect,circle,ellipse,polygon").forEach((el) => {
      el.removeAttribute("style");
      el.setAttribute("fill", b.outlineColor);
      el.setAttribute("stroke", b.outlineColor);
      el.setAttribute("stroke-width", String(b.outline * 2));
      el.setAttribute("stroke-linejoin", "round");
    });
    group.appendChild(under);
  }
  group.appendChild(art);
  root.appendChild(group);
  return new XMLSerializer().serializeToString(doc);
}
