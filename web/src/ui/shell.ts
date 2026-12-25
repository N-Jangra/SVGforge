/** Window chrome: tabs, file menu, tool options, busy and empty states. */
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const all = <T extends HTMLElement = HTMLElement>(selector: string) =>
  [...document.querySelectorAll<T>(selector)];

const TOOLS: Record<string, [string, string]> = {
  select: ["Select", "Click or drag a box. Drag to move; arrows nudge."],
  pen: ["Pen", "Click for corners, drag for curves. Enter ends, Esc cancels."],
  pencil: ["Pencil", "Draw freehand. Start or end on a line to join it."],
  pan: ["Pan", "Drag to move the canvas. Scroll to zoom."],
  erase: ["Erase shape", "Click a shape to delete all of it."],
  eraser: ["Eraser", "Drag to rub out only what you brush over."],
  brush: ["Brush erase", "Drag across shapes to delete them."],
  marquee: ["Box erase", "Drag a box around whole shapes."],
  colorDelete: ["Erase by color", "Click to delete every shape of that color."],
  fill: ["Fill", "Click a shape to color it."],
  lasso: ["Lasso", "Draw around an area."],
  keep: ["Keep area", "Click a region or paint to bring it back."],
  eraseBg: ["Remove area", "Click a region or paint to make it transparent."],
  nodes: ["Edit nodes", "Click a shape, then drag its points. Double-click adds one."],
};

/** Actions that need an open image. */
const NEEDS_IMAGE = [
  "[data-tool-btn]", "[data-view]", "#btn-zoom-in", "#btn-zoom-out", "#btn-fit",
  "#btn-auto-cutout", "#btn-auto-layout", "#btn-compare-results", "#btn-save-project", "#btn-pick",
  "#btn-merge-similar", "#btn-save-palette", "#theme-select", "#btn-clean-shapes",
  "#btn-cut-check", "#btn-discard", "#btn-clear", "#btn-add-layer", "#btn-split-layers",
  "#btn-export-layers", "#btn-pdf", "#btn-dxf", "#btn-layers", "#btn-icons",
].join();

export function setTool(tool: string): void {
  const [name, hint] = TOOLS[tool] ?? [tool, ""];
  $("tool-name").textContent = name;
  $("tool-hint").textContent = hint;
  for (const el of all("#tool-options [data-for]")) el.hidden = !el.dataset.for!.split(" ").includes(tool);
}

export function setHasImage(has: boolean): void {
  document.body.toggleAttribute("data-empty", !has);
  for (const el of all<HTMLButtonElement>(NEEDS_IMAGE)) {
    el.disabled = !has;
    if (!has) el.dataset.hint ??= el.title;
    el.title = has ? (el.dataset.hint ?? el.title) : "Open an image first";
  }
}

export function setBusy(busy: boolean): void {
  $("busy").hidden = !busy;
  $("svg-editor-root").setAttribute("aria-busy", String(busy));
  document.body.classList.toggle("busy", busy);
}

/** Controls that only matter for a particular choice. */
export function syncDependencies(): void {
  const value = (id: string) => $<HTMLSelectElement>(id).value;
  $<HTMLInputElement>("bw-threshold").disabled = value("color-filter") !== "bw";
  $<HTMLSelectElement>("line-strength").disabled = !value("line-filter");
  const fill = value("bd-fill");
  $<HTMLInputElement>("bd-color2").disabled = fill !== "gradient";
}

export function initShell(): void {
  const tabs = all<HTMLButtonElement>('[role="tab"]');
  const select = (tab: HTMLButtonElement) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")!).hidden = !on;
    }
    if (tab.id === "tab-background") $("backdrop-section").dispatchEvent(new Event("toggle"));
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      const next = tabs[(i + step + tabs.length) % tabs.length];
      select(next);
      next.focus();
    });
  });

  // Real buttons open the hidden file inputs, so the keyboard can reach them.
  for (const button of all("[data-open]"))
    button.addEventListener("click", () => $<HTMLInputElement>(button.dataset.open!).click());

  const menu = $<HTMLDetailsElement>("file-menu");
  menu.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("button")) menu.open = false;
  });
  document.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target as Node)) menu.open = false;
  });
  menu.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    menu.open = false;
    menu.querySelector("summary")!.focus();
  });

  // Toggle buttons show state with a class; mirror it for screen readers.
  const toggles = all("[data-view],[data-tool-btn],[data-bg-btn],[data-quality],[data-count],[data-sketch-tool]");
  const mirror = (el: HTMLElement) => el.setAttribute("aria-pressed", String(el.classList.contains("active")));
  const observer = new MutationObserver((records) => records.forEach((r) => mirror(r.target as HTMLElement)));
  for (const el of toggles) {
    mirror(el);
    observer.observe(el, { attributes: true, attributeFilter: ["class"] });
  }

  document.querySelector(".inspector")!.addEventListener("change", syncDependencies);
  syncDependencies();
  setTool("erase");
  setHasImage(false);
}
