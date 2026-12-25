/** Manual edits described by where a shape is, so they survive a re-trace. */
export interface Signature {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
}

export interface Edit {
  sig: Signature;
  removed?: boolean;
  fill?: string;
  d?: string;
  /** Stroke, opacity and position; null removes the attribute. */
  attrs?: Record<string, string | null>;
}

/** Position and size relative to the artboard, including the translate. */
export function signature(el: SVGElement, width: number, height: number): Signature {
  const shape = el as SVGGraphicsElement;
  const box = shape.getBBox();
  const t = shape.transform.baseVal.consolidate()?.matrix;
  return {
    x: (box.x + (t?.e ?? 0)) / width,
    y: (box.y + (t?.f ?? 0)) / height,
    w: box.width / width,
    h: box.height / height,
    fill: (el.getAttribute("fill") ?? "").toUpperCase(),
  };
}

/** Closest candidate within tolerance, preferring the same fill. */
export function findMatch<T extends { sig: Signature }>(target: Signature, candidates: T[]): T | null {
  let best: T | null = null;
  let bestScore = 0.06;
  for (const c of candidates) {
    const s = c.sig;
    const score =
      Math.abs(s.x - target.x) + Math.abs(s.y - target.y) +
      Math.abs(s.w - target.w) + Math.abs(s.h - target.h) +
      (s.fill === target.fill ? 0 : 0.03);
    if (score < bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}
