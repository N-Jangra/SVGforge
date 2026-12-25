/** Geometric clean-up of traced paths. */
import type { CleanSvgEditor } from "../editor/cleanSvgEditor";
import { AttributeCommand } from "../editor/history";
import { parsePath, writePath, type Segment } from "./formats";

/** Curves whose control points sit on the chord become straight lines. */
export function straighten(segments: Segment[], tolerance = 1.2): Segment[] {
  let x = 0, y = 0;
  return segments.map((seg) => {
    const [px, py] = [x, y];
    if (seg.p.length) [x, y] = seg.p.slice(-2);
    if (seg.cmd !== "C") return seg;
    const length = Math.hypot(x - px, y - py);
    const off = (cx: number, cy: number) =>
      length === 0 ? Math.hypot(cx - px, cy - py) : Math.abs((x - px) * (py - cy) - (px - cx) * (y - py)) / length;
    return off(seg.p[0], seg.p[1]) < tolerance && off(seg.p[2], seg.p[3]) < tolerance
      ? { cmd: "L", p: [x, y] }
      : seg;
  });
}

/** An exact circle for a single outline that is already nearly round. */
export function asCircle(path: SVGPathElement): string | null {
  const d = path.getAttribute("d") ?? "";
  if ((d.match(/M/g)?.length ?? 0) !== 1) return null;
  const length = path.getTotalLength();
  if (length < 20) return null;
  const points = Array.from({ length: 48 }, (_, i) => path.getPointAtLength((length * i) / 48));
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const radii = points.map((p) => Math.hypot(p.x - cx, p.y - cy));
  const r = radii.reduce((s, v) => s + v, 0) / radii.length;
  const spread = Math.max(...radii.map((v) => Math.abs(v - r)));
  if (spread > r * 0.05 || Math.abs(length - 2 * Math.PI * r) > r * 0.6) return null;
  const k = r * 0.5523;
  return writePath(
    parsePath(
      `M${cx + r} ${cy} C${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r}` +
        ` C${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy} C${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r}` +
        ` C${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} Z`
    )
  );
}

export function cleanShapes(editor: CleanSvgEditor): { circles: number; straightened: number } {
  let circles = 0, straightened = 0;
  const changes: { el: SVGElement; name: string; value: string }[] = [];
  for (const el of editor.editable()) {
    const d = el.getAttribute("d");
    if (!d) continue;
    const circle = asCircle(el as SVGPathElement);
    if (circle) {
      circles++;
      changes.push({ el, name: "d", value: circle });
      continue;
    }
    const segments = parsePath(d);
    const straight = straighten(segments);
    if (straight.some((s, i) => s !== segments[i])) {
      straightened++;
      changes.push({ el, name: "d", value: writePath(straight) });
    }
  }
  editor.run(new AttributeCommand(changes));
  return { circles, straightened };
}
