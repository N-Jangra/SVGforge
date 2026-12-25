/** Writers for ZIP, ICO, PDF and DXF. */
export interface Shape {
  d: string;
  fill: string;
  tx: number;
  ty: number;
  stroke?: string;
  strokeWidth?: number;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const bytes = (size: number, fill: (v: DataView) => void) => {
  const out = new Uint8Array(size);
  fill(new DataView(out.buffer));
  return out;
};

/** Uncompressed ZIP with UTF-8 names. */
export function zip(files: { name: string; data: Uint8Array | string }[]): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = enc.encode(file.name);
    const data = typeof file.data === "string" ? enc.encode(file.data) : file.data;
    const crc = crc32(data);
    const local = bytes(30, (v) => {
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x800, true);
      v.setUint32(14, crc, true); v.setUint32(18, data.length, true); v.setUint32(22, data.length, true);
      v.setUint16(26, name.length, true);
    });
    const entry = bytes(46, (v) => {
      v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x800, true);
      v.setUint32(16, crc, true); v.setUint32(20, data.length, true); v.setUint32(24, data.length, true);
      v.setUint16(28, name.length, true); v.setUint32(42, offset, true);
    });
    parts.push(local, name, data);
    central.push(entry, name);
    offset += local.length + name.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = bytes(22, (v) => {
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true);
    v.setUint32(12, size, true); v.setUint32(16, offset, true);
  });
  return new Blob([...parts, ...central, end] as BlobPart[], { type: "application/zip" });
}

/** ICO wrapping PNG images, up to 256px each. */
export function ico(images: { size: number; png: Uint8Array }[]): Uint8Array {
  let offset = 6 + 16 * images.length;
  const head = bytes(offset, (v) => {
    v.setUint16(2, 1, true);
    v.setUint16(4, images.length, true);
    images.forEach(({ size, png }, i) => {
      const at = 6 + 16 * i;
      v.setUint8(at, size % 256); v.setUint8(at + 1, size % 256);
      v.setUint16(at + 4, 1, true); v.setUint16(at + 6, 32, true);
      v.setUint32(at + 8, png.length, true); v.setUint32(at + 12, offset, true);
      offset += png.length;
    });
  });
  const out = new Uint8Array(offset);
  out.set(head);
  let at = head.length;
  for (const { png } of images) {
    out.set(png, at);
    at += png.length;
  }
  return out;
}

export type Segment = { cmd: "M" | "L" | "C" | "Z"; p: number[] };

/** Parses the absolute M, L, C and Z commands the tracer emits. */
export function parsePath(d: string): Segment[] {
  const out: Segment[] = [];
  for (const [, cmd, args] of d.matchAll(/([MLCZ])([^MLCZ]*)/g)) {
    const nums = args.match(/-?\d*\.?\d+(?:e-?\d+)?/g)?.map(Number) ?? [];
    if (cmd === "Z") out.push({ cmd: "Z", p: [] });
    else {
      const step = cmd === "C" ? 6 : 2;
      for (let i = 0; i + step <= nums.length; i += step)
        out.push({ cmd: cmd === "M" && i > 0 ? "L" : (cmd as Segment["cmd"]), p: nums.slice(i, i + step) });
    }
  }
  return out;
}

export const writePath = (segments: Segment[]) =>
  segments.map((s) => s.cmd + s.p.map((n) => +n.toFixed(2)).join(" ")).join(" ") + " ";

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255 || 0);

/** One-page vector PDF with flat fills; one unit is one pixel. */
export function pdf(shapes: Shape[], width: number, height: number): Uint8Array {
  const f = (n: number) => +n.toFixed(2);
  const content = shapes
    .map((s) => {
      const ops = parsePath(s.d).map((seg) => {
        if (seg.cmd === "Z") return "h";
        const p = seg.p.map((n, i) => f(i % 2 ? height - (n + s.ty) : n + s.tx));
        return p.join(" ") + { M: " m", L: " l", C: " c" }[seg.cmd];
      });
      const color = (hex: string) => rgb(hex).map(f).join(" ");
      const filled = s.fill !== "none";
      const stroked = !!s.stroke && s.stroke !== "none";
      const set = [
        filled ? `${color(s.fill)} rg` : "",
        stroked ? `${color(s.stroke!)} RG ${f(s.strokeWidth ?? 1)} w` : "",
      ].filter(Boolean);
      return [...set, ...ops, filled && stroked ? "B" : stroked ? "S" : filled ? "f" : "n"].join("\n");
    })
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(width)} ${f(height)}] /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let doc = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = doc.length;
    doc += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = doc.length;
  doc += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  doc += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  doc += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(doc);
}

/** R12 DXF outlines: curves become polylines, one layer per color. */
export function dxf(shapes: Shape[], height: number): string {
  const out = ["0", "SECTION", "2", "ENTITIES"];
  for (const shape of shapes) {
    const layer = "C_" + (shape.fill === "none" ? (shape.stroke ?? "#000000") : shape.fill).slice(1);
    let points: [number, number][] = [];
    const flush = (closed: boolean) => {
      if (points.length > 1) {
        out.push("0", "POLYLINE", "8", layer, "66", "1", "70", closed ? "1" : "0");
        for (const [x, y] of points)
          out.push("0", "VERTEX", "8", layer, "10", (x + shape.tx).toFixed(3), "20", (height - y - shape.ty).toFixed(3));
        out.push("0", "SEQEND", "8", layer);
      }
      points = [];
    };
    for (const { cmd, p } of parsePath(shape.d)) {
      if (cmd === "Z") flush(true);
      else if (cmd === "M") {
        flush(false);
        points.push([p[0], p[1]]);
      } else if (cmd === "L") points.push([p[0], p[1]]);
      else {
        const [x0, y0] = points[points.length - 1] ?? [p[0], p[1]];
        for (let i = 1; i <= 8; i++) {
          const t = i / 8, u = 1 - t;
          points.push([0, 1].map((k) =>
            u * u * u * (k ? y0 : x0) + 3 * u * u * t * p[k] + 3 * u * t * t * p[2 + k] + t * t * t * p[4 + k]
          ) as [number, number]);
        }
      }
    }
    flush(false);
  }
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n") + "\n";
}
