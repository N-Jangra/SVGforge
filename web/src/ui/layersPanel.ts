/** The Layers tab: the selected shapes, and the stack of layers. */
import type { CleanSvgEditor } from "../editor/cleanSvgEditor";
import { isHidden, isLocked, layersOf } from "../editor/layers";
import { parsePath, writePath, zip } from "../features/formats";
import { mapPath, type Point } from "../features/paths";
import { AttributeCommand } from "../editor/history";
import { download } from "../features/studio";

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const HEX = /^#[0-9a-f]{6}$/i;
const SWATCHES = 6;

const ICONS = {
  show: "M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  hide: "M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM4 4l16 16",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
  unlock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6-1",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  merge: "M12 4v10M7 10l5 5 5-5M5 20h14",
  all: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z",
  remove: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
};

export function initLayersPanel(editor: CleanSvgEditor, name: () => string, status: (text: string) => void) {
  const list = $<HTMLOListElement>("layer-list");
  const panel = $<HTMLDivElement>("selection-panel");
  const data = $<HTMLTextAreaElement>("sel-d");
  const layerName = (g: Element) => g.getAttribute("data-name") ?? "Layer";

  function renderSelection() {
    const picked = editor.selection;
    panel.hidden = picked.length === 0;
    $("selection-empty").hidden = picked.length > 0;
    if (!picked.length) return;
    const [first] = picked;
    $("sel-count").textContent = picked.length === 1 ? "1 shape" : `${picked.length} shapes`;
    for (const kind of ["fill", "stroke"]) {
      const value = first.getAttribute(kind) ?? (kind === "fill" ? "#000000" : "none");
      $(`sel-${kind}-on`).checked = value !== "none";
      if (HEX.test(value)) $(`sel-${kind}`).value = value.toLowerCase();
    }
    $("sel-width").value = first.getAttribute("stroke-width") ?? "1";
    $("sel-opacity").value = String(Math.round(Number(first.getAttribute("opacity") ?? 1) * 100));
    $("sel-opacity-val").textContent = $("sel-opacity").value;
    $("sel-data").hidden = picked.length !== 1;
    if (picked.length === 1) {
      data.value = (first.getAttribute("d") ?? "").trim();
      const nodes = data.value.match(/[MLCQAHVST]/gi)?.length ?? 0;
      const box = (first as SVGGraphicsElement).getBBox();
      $("sel-info").textContent = `${nodes} nodes · ${Math.round(box.width)} × ${Math.round(box.height)} px`;
    }
    const target = $<HTMLSelectElement>("sel-layer");
    target.replaceChildren(
      new Option("Move to layer…", ""),
      ...editor.layers().map((g, i) => new Option(layerName(g), String(i))).reverse(),
      new Option("New layer", "new")
    );
  }

  function button(icon: keyof typeof ICONS, title: string, action: () => void, pressed?: boolean, off = false) {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[icon]}"/></svg>`;
    b.title = title;
    b.setAttribute("aria-label", title);
    if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
    b.disabled = off;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      action();
    });
    return b;
  }

  function renderLayers() {
    const layers = editor.layers();
    const active = editor.activeLayer;
    $("layer-empty").hidden = layers.length > 0;
    list.replaceChildren(
      // Topmost first, as in other drawing programs.
      ...layers.map((g, i) => {
        const row = document.createElement("li");
        row.className = "layer";
        row.classList.toggle("active", g === active);
        row.classList.toggle("off", isHidden(g));
        row.addEventListener("click", (e) => {
          if (!(e.target as HTMLElement).closest("input, button")) editor.setActiveLayer(g);
        });

        const title = document.createElement("input");
        title.type = "text";
        title.value = layerName(g);
        title.setAttribute("aria-label", "Layer name");
        title.addEventListener("focus", () => g !== editor.activeLayer && row.classList.add("active"));
        title.addEventListener("change", () => editor.setLayer(g, "data-name", title.value.trim() || "Layer"));

        const chips = document.createElement("span");
        chips.className = "chips-row";
        const colors = new Set<string>();
        for (const el of g.children) {
          const fill = el.getAttribute("fill");
          if (fill && HEX.test(fill)) colors.add(fill.toUpperCase());
          if (colors.size === SWATCHES) break;
        }
        for (const color of colors) {
          const chip = document.createElement("i");
          chip.style.background = color;
          chips.appendChild(chip);
        }
        const count = document.createElement("small");
        count.textContent = `${g.children.length}`;
        count.title = "Shapes in this layer";

        const tools = document.createElement("div");
        tools.className = "layer-tools";
        tools.append(
          chips,
          count,
          button(isHidden(g) ? "hide" : "show", isHidden(g) ? "Show layer" : "Hide layer",
            () => editor.setLayer(g, "display", isHidden(g) ? null : "none"), !isHidden(g)),
          button(isLocked(g) ? "lock" : "unlock", isLocked(g) ? "Unlock layer" : "Lock layer",
            () => editor.setLayer(g, "data-locked", isLocked(g) ? null : ""), isLocked(g)),
          button("up", "Raise layer", () => editor.moveLayer(g, 1), undefined, i === layers.length - 1),
          button("down", "Lower layer", () => editor.moveLayer(g, -1), undefined, i === 0),
          button("merge", "Merge into the layer below", () => editor.mergeDown(g), undefined, i === 0),
          button("all", "Select every shape in this layer", () => {
            editor.setActiveLayer(g);
            editor.setTool("select");
            if (!isHidden(g) && !isLocked(g)) editor.select([...g.children] as SVGElement[]);
          }),
          button("remove", "Delete layer and its shapes", () => editor.deleteLayer(g))
        );
        row.append(title, tools);
        return row;
      }).reverse()
    );
    const opacity = Math.round(Number(active?.getAttribute("opacity") ?? 1) * 100);
    $("layer-opacity").value = String(opacity);
    $("layer-opacity-val").textContent = String(opacity);
    $("layer-opacity").disabled = !active;
  }

  const apply = (values: Record<string, string | null>) => editor.setAttributes(editor.selection, values);
  const paint = () => {
    const fill = $("sel-fill-on").checked ? $("sel-fill").value.toUpperCase() : "none";
    // A gradient style would hide the new color.
    apply({ fill, style: null });
  };
  const stroke = () => {
    const on = $("sel-stroke-on").checked;
    apply({
      stroke: on ? $("sel-stroke").value.toUpperCase() : null,
      "stroke-width": on ? String(Math.max(0, Number($("sel-width").value) || 1)) : null,
    });
  };
  for (const id of ["sel-fill", "sel-fill-on"]) $(id).addEventListener("change", paint);
  $("sel-stroke").addEventListener("change", () => {
    $("sel-stroke-on").checked = true;
    stroke();
  });
  for (const id of ["sel-stroke-on", "sel-width"]) $(id).addEventListener("change", stroke);
  $("sel-opacity").addEventListener("input", () => ($("sel-opacity-val").textContent = $("sel-opacity").value));
  $("sel-opacity").addEventListener("change", () => {
    const v = Number($("sel-opacity").value);
    apply({ opacity: v === 100 ? null : String(v / 100) });
  });
  $("btn-apply-d").addEventListener("click", () => {
    const d = data.value.trim();
    // Only the commands the editor's node, cut and export tools understand.
    if (!/^M[\d\s.,eE+\-MLCZ]*$/.test(d)) return status("Error: path data must use absolute M, L, C and Z commands.");
    apply({ d: d + " " });
    status("Path updated.");
  });
  $("btn-copy-d").addEventListener("click", async () => {
    await navigator.clipboard.writeText(data.value);
    status("Copied path data.");
  });
  for (const how of ["front", "forward", "backward", "back"] as const)
    $(`btn-${how}`).addEventListener("click", () => editor.arrange(how));
  /** Rewrites each selected path about its own center. */
  const reshape = (map: (p: Point, cx: number, cy: number) => Point) => {
    editor.run(new AttributeCommand(editor.selection.map((el) => {
      const box = (el as SVGGraphicsElement).getBBox();
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      const d = writePath(mapPath(parsePath(el.getAttribute("d") ?? ""), (p) => map(p, cx, cy)));
      return { el, name: "d", value: d };
    })));
    renderSelection();
  };
  const scale = (by: number) => reshape(([x, y], cx, cy) => [cx + (x - cx) * by, cy + (y - cy) * by]);
  $("btn-flip-h").addEventListener("click", () => reshape(([x, y], cx) => [2 * cx - x, y]));
  $("btn-flip-v").addEventListener("click", () => reshape(([x, y], _, cy) => [x, 2 * cy - y]));
  $("btn-smaller").addEventListener("click", () => scale(1 / 1.1));
  $("btn-bigger").addEventListener("click", () => scale(1.1));
  $("btn-duplicate").addEventListener("click", () => editor.duplicateSelection());
  $("btn-delete-shapes").addEventListener("click", () => editor.deleteSelection());
  $("sel-layer").addEventListener("change", () => {
    const value = $<HTMLSelectElement>("sel-layer").value;
    if (value) editor.moveToLayer(value === "new" ? null : editor.layers()[Number(value)]);
  });

  $("btn-add-layer").addEventListener("click", () => editor.addLayer());
  $("btn-split-layers").addEventListener("click", () => {
    const n = editor.splitLayersByColor();
    status(n ? `Split into ${n} layers by color.` : "No editable shapes to split.");
  });
  $("btn-export-layers").addEventListener("click", () => {
    const source = editor.svg;
    if (!source) return;
    const files = layersOf(source).map((g, i) => {
      const copy = source.cloneNode(false) as SVGSVGElement;
      copy.removeAttribute("style");
      const defs = source.querySelector("defs");
      if (defs) copy.appendChild(defs.cloneNode(true));
      const group = g.cloneNode(true) as SVGGElement;
      for (const attr of ["display", "data-layer", "data-name", "data-locked"]) group.removeAttribute(attr);
      for (const el of group.children) {
        el.removeAttribute("data-svg-id");
        el.removeAttribute("class");
        el.removeAttribute("data-color");
      }
      copy.appendChild(group);
      const safe = layerName(g).replace(/[^\w-]+/g, "_");
      return { name: `${i + 1}-${safe}.svg`, data: new XMLSerializer().serializeToString(copy) };
    });
    download(zip(files), `${name()}-layers.zip`);
    status(`Exported ${files.length} layers.`);
  });
  $("layer-opacity").addEventListener("input", () => ($("layer-opacity-val").textContent = $("layer-opacity").value));
  $("layer-opacity").addEventListener("change", () => {
    const v = Number($("layer-opacity").value);
    if (editor.activeLayer) editor.setLayer(editor.activeLayer, "opacity", v === 100 ? null : String(v / 100));
  });

  editor.onSelect = () => {
    renderSelection();
    if (editor.selection.length && $("panel-layers").hidden) $<HTMLButtonElement>("tab-layers").click();
  };

  return () => {
    renderSelection();
    renderLayers();
  };
}
