A sprint plan to build a fast, local-first **Image-to-SVG + Clean SVG Editor** using a shared **Rust (`vtracer`) → WebAssembly** core and a zero-backend web UI. Structuring the tracer as a standalone Rust crate also lets you compile a native CLI or Tauri desktop app later without rewriting the engine.

---

## Architecture & Workspace Layout

```text
svgforge/
├── crates/
│   ├── tracer-core/      # Pure Rust wrapper around vtracer + preset configs
│   ├── tracer-wasm/      # wasm-bindgen exports for the browser Web Worker
│   └── tracer-cli/       # (Optional) Native CLI binary for batch conversion
└── web/
    ├── src/
    │   ├── workers/      # Web Worker hosting tracer-wasm + SVGO
    │   ├── editor/       # Interactive Clean-SVG canvas (erase, marquee, pan/zoom, undo)
    │   ├── components/   # Upload dropzone, preset controls, before/after slider
    │   └── utils/        # ImageData decoding, downscaling, Blob export
    └── package.json

```

---

## Status (2026-12-25)

`[x]` done, `[ ]` not done or only partly done (see the note).

| Sprint | State |
| --- | --- |
| 1: Rust core and WASM pipeline | Done |
| 2: Pre-processing and presets | Done |
| 3: Clean SVG editor | Built; 15-second exit target not timed |
| 4: SVGO, export and polish | Built; Figma / Inkscape check open |
| 5: Hardening, tests, CLI | Done except deployment |
| 6: Result views and stats | Done |
| 7: Palette and image type | Done |
| 8: Input pre-processing | Done except AI enhance |
| 9: Line-art filters | Done (18 filters) |
| 10: Editing and projects | Done |
| 11: Area tools and backgrounds | Done |
| 12: Cutout, batch and formats | Done |
| 13: Refinement and bigger bets | Partly done: no upscaling, desktop app or text detection |

---

## Sprint Breakdown

### Sprint 1: Rust Core & WASM Tracing Pipeline

**Goal:** Convert a PNG/JPG/WebP into a raw SVG string inside a browser Web Worker without freezing the UI.

- [x] **Rust Core (`tracer-core`):** Wrap `vtracer` with a clean config struct (`ColorMode`, `Hierarchical`, `filter_speckle`, `color_precision`, `corner_threshold`, `length_threshold`, `splice_threshold`, `path_precision`).
- [x] **WASM Bridge (`tracer-wasm`):** Expose `trace_rgba(pixels: &[u8], width: u32, height: u32, config_json: &str) -> Result<String, JsValue>` via `wasm-bindgen` and compile with `wasm-pack --target web`.
- [x] **Web Worker:** Load the WASM module inside a dedicated worker, accept transferred `ArrayBuffer` RGBA bytes from the main thread, and return the SVG string + timing/path-count telemetry.
- [x] **Exit Criteria:** Dropping a 1024×1024 PNG in a barebones test page outputs a valid, rendered `<svg>` in under 1–2 seconds with zero main-thread jank. — _simple 1024px image about 0.1 s, real 1024px image 0.2 s; longest main-thread gap during a trace 29 ms_

---

### Sprint 2: Image Pre-Processing & Tracing Presets

**Goal:** Match and exceed PicSVG's "Filters" (Invert, Ready, Detail, B&W, Color) so messy inputs produce clean vectors.

- [x] **Offscreen Canvas Pre-Processor:** Decode uploads via `createImageBitmap()`, auto-cap oversized images (e.g., max 2048px on the longest edge with a user override), and apply optional pre-filters (grayscale, contrast boost, brightness, alpha-background flattening, and invert) before sending pixels to the worker.
- [x] **Preset Profiles:** Ship 5–6 tuned presets: — _6 presets_
  - [x] *Logo / Flat Color* (high speckle filter, low color count, sharp corners)
  - [x] *B&W Line Art / Stencil* (binary mode, high contrast threshold)
  - [x] *Detailed Illustration* (stacked color layers, higher path precision)
  - [x] *Sketch / Scan* (adaptive threshold + aggressive speckle cleanup)

- [x] **Live Parameter Drawer:** Sliders for Speckle Filter, Color Precision, Corner Threshold, and Path Precision with debounced re-tracing and worker cancellation (abort stale trace jobs when the user drags a slider). — _a running trace is aborted by restarting the worker_
- [x] **Exit Criteria:** Users can switch presets or tweak sliders and see live before/after split-screen comparisons between the original raster and the traced SVG. — _`Compare` button and divider slider_

---

### Sprint 3: The "Clean SVG" Interactive Editor

**Goal:** Build the `clean-svg.php` experience—fast, tactile cleanup of stray vector shapes.

- [x] **SVG Mounting & Normalization:** Parse the traced SVG via `DOMParser`, assign stable `data-id` attributes to every leaf shape (`path`, `polygon`, `rect`, `circle`, `ellipse`), and strip inline fixed `width`/`height` in favor of a clean `viewBox`.
- [x] **Hover & Click-to-Erase:** Delegated `pointerover` / `pointerdown` handlers on the `<svg>` root. Highlight hovered paths with a high-contrast outline (`stroke`/`filter`) and delete on click.
- [x] **Drag-to-Erase (Brush) & Box/Marquee Selection:**
  - [x] *Box Select:* Drag a translucent selection rectangle; on release, test intersection against each shape's `getBoundingClientRect()` to batch-remove stray clusters. — _deletes only shapes fully inside the box, because an intersection test also deleted the background_
  - [x] *Color-Group Delete:* Right-click (or toggle mode) to select and delete all paths sharing the same `fill` color (huge time-saver for removing solid backgrounds). — _right-click, or toggle mode (`C`)_

- [x] **Pan, Zoom & Background Toggles:** Smooth wheel-zoom + spacebar-drag pan, zoom-to-fit button, and canvas background switcher (checkerboard transparent, white, dark).
- [x] **Command-Pattern Undo / Redo:** Store lightweight DOM deltas (`{ nodes: Array<{ el, parent, nextSibling }> }`) instead of full SVG string snapshots so `Ctrl+Z` / `Ctrl+Y` stays instant even on 5,000+ path SVGs. — _last 100 steps kept; one undo on 16,000 paths took under 1 ms_
- [ ] **Exit Criteria:** You can remove a complex background and stray speckles from a traced logo in under 15 seconds with instant undo/redo. — _needs a person to time it on a real traced logo. Right-click the background, then brush the speckles (`B`); the brush skips shapes covering over half the canvas_

---

### Sprint 4: SVGO Optimization, Export & Polish

**Goal:** Produce production-ready, lightweight SVGs and a polished UX.

- [x] **In-Browser SVGO Pass:** Run `svgo` inside the Web Worker on export (and optionally post-trace) with configurable precision, `removeViewBox: false`, and path merging. Show live **Original vs. Cleaned vs. Optimized** file size and path count badges. — _live preview is skipped above 20,000 paths; export still optimizes_
- [x] **Export Options:**
  - [x] Download `.svg` (serialized via `XMLSerializer`)
  - [x] Copy clean `<svg>` markup to clipboard
  - [x] Export as high-DPI `.png` (rasterize the cleaned SVG at 2x/4x)

- [x] **Keyboard Shortcuts & Accessibility:** `E` (Erase), `M` (Marquee), `C` (Color Delete), `H` (Pan), `Ctrl+Z` / `Ctrl+Shift+Z` (Undo/Redo), `0` (Reset Zoom). — _also `B` for brush; focus outlines, ARIA labels, keyboard-openable dropzone; no screen-reader audit_
- [x] **PWA / Offline Support:** Add a Web App Manifest and Service Worker so the WASM bundle caches locally and works completely offline. — _service worker in production builds; offline reload tested_
- [ ] **Exit Criteria:** Exported SVGs open cleanly in Figma, Inkscape, and browsers with minimal node counts and no broken `viewBox` attributes. — _opens in Chrome with `viewBox` intact; **not opened in Figma or Inkscape** (neither is available here)_

---

### Sprint 5: Hardening, Performance & Optional CLI/Desktop Target

**Goal:** Handle edge cases gracefully and optionally ship the native binary.

- [x] **Stress Testing & Guardrails:** Test with huge photos (4K+), transparent PNGs, and noisy JPEGs. Add a warning banner when path count exceeds ~8,000 (where SVG DOM rendering slows down) with a one-click "Simplify / Increase Speckle Filter" action. — _4096px noisy JPEG, 3840×2160 image and transparent PNG all traced. Pure noise is slow: about 27 s at 1536px_
- [x] **Automated Tests:**
  - [x] Rust unit tests in `tracer-core` verifying deterministic SVG output across presets.
  - [x] Playwright E2E tests for upload → trace → click-erase → undo → export. — _`make e2e`, 25 tests_

- [x] **Optional Native CLI (`tracer-cli`):** Wire `clap` + `rayon` to `tracer-core` for multi-threaded folder batch conversion (`svgforge ./icons/ -o ./out/ --preset logo`). — _`svgforge <file|folder> [-o out] [-p preset]`; no max-edge downscaling_
- [ ] **Deployment:** Static build deployed to Cloudflare Pages / Vercel with `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` headers if you later enable WASM SIMD/threads. — _**not deployed**: needs your Cloudflare or Vercel account. Header config is ready (`web/public/_headers`, `web/vercel.json`)_

---

### Sprint 6: Result Views & Stats

**Goal:** Inspect a trace the way mature converters do.

- [x] View modes: Split, Side by side, Vector, Original
- [x] Zoom out / zoom level / zoom in / Fit controls
- [x] Stats bar: palette swatches, colors, paths, curves, SVG size, original size, dimensions, time

---

### Sprint 7: Palette & Image Type

**Goal:** Control the output colors directly.

- [x] Image type cards: Photograph, Logo / Clip art (auto-detected), Sketch / B&W, Silhouette — _plus `Auto`, the default_
- [x] Quality: High / Medium / Low
- [x] Color count slider (quantized palette)
- [x] One-click color counts, background removal and glow / effect flattening
- [x] Suggested palettes: 2, 3, 4, 6, 8, 12, 16 colors
- [x] Recolor a palette entry (picker or hex code)
- [x] Hide / remove a palette color (becomes transparent) and restore it
- [x] Add a palette color by clicking the image
- [x] Sliders: Detail, Noise smoothing, Simplify curves, Smoothness — _Smoothness is the existing `Corner Threshold` slider_
- [x] Smooth gradients (gradient fills for blends and glows) — _added in Sprint 13_
- [x] Redesigned interface: top bar, tool rail, settings panel, empty state, drop anywhere, paste from clipboard
- [x] Registration marks for layered vinyl cutting — _four corner squares added on download and copy; no separate file per color layer_

---

### Sprint 8: Input Pre-Processing

**Goal:** Fix up the raster before tracing.

- [x] Change size (width / height)
- [x] Crop pixels from top, bottom, left, right
- [x] Color filter: grayscale, black and white, sepia, invert, posterize
- [x] Enhance, Sharpen, Antialias, Despeckle, Equalize, Normalize
- [x] Deskew
- [x] Black-and-white threshold and speckle threshold — _speckle threshold is the existing `Speckle Filter` slider_
- [x] DPI (physical size of the exported SVG) — _sets the size of the downloaded or copied SVG in inches_
- [ ] Enhance with AI (local upscaling / cleanup model) — _partly: AI background removal added in Sprint 13; no upscaling_

---

### Sprint 9: Line-Art Filters

**Goal:** Turn photos and icons into outlines and stylised line art.

- [x] Edge detection: Edge 1–6
- [x] Internal details: Internal 1–5
- [x] Smooth & clean: Smooth 1–2, Clean 1
- [x] Sharp & detail: Sharp 1, Detail 1
- [x] Artistic: Artistic 1–2
- [x] Details strength (Light / Medium / Strong) and line color

---

### Sprint 10: Reliable Editing & Projects

- [x] Keep manual edits when re-tracing — _shapes are matched by position and size; an edit waits if its shape is missing_
- [x] Color organizer: merge by dragging, merge similar shades, area per color, highlight on hover
- [x] Color organizer: lock colors, save palettes, color themes
- [x] Save and open projects

---

### Sprint 11: Area Tools & Background Studio

- [x] Fill a single shape
- [x] Eraser: rub out only the brushed part of a shape
- [x] Lasso: delete, recolor, remove area or fill area
- [x] Keep and remove brushes, and click-to-keep
- [x] Background: solid, gradient or image; padding; trim; circle or rounded square
- [x] Sticker outline and shadow

---

### Sprint 12: Auto Cutout, Batch & Formats

- [x] One-click auto cutout
- [x] Non-overlapping layers switch
- [x] Cut-ready check for small or thin pieces
- [x] Compare several results and pick one
- [x] Batch mode with zip download
- [x] Export PDF, DXF, one SVG per color, favicon and app-icon set — _flat fills; DXF curves are exported as polylines_

---

### Sprint 13: Refinement & Bigger Bets

- [x] Smooth gradients — _fitted linear gradients; PDF, DXF and color layers stay flat_
- [x] Node editing — _moves points; does not add or delete them_
- [x] Shape clean-up: circles, straight edges, symmetry mirror — _mirror re-traces from one half_
- [x] AI background removal (local model) — _U-2-Netp; can drop small details, which the Keep brush restores_
- [ ] AI upscaling (local model) — _**not done**: needs a much larger model_
- [ ] Desktop app (Tauri) — _**not done**: needs the `webkit2gtk` system libraries, which are not installed here_
- [ ] Text detection and font replacement — _**not done**: needs OCR and font matching, neither started_

---

## Key Technical Gotchas to Plan Around

* **SVG DOM Bottleneck:** Browsers handle 1,000–3,000 `<path>` elements effortlessly, but 15,000+ paths from a noisy photo will lag hover/zoom. Always default to a sensible `filter_speckle` and auto-downscale massive inputs before tracing.
* **Worker Job Cancellation:** Tracing a detailed image can take 1–3 seconds. Track a monotonic `jobId` in your worker bridge so if the user moves a slider mid-trace, older results are discarded instead of overwriting newer ones.
* **Hit-Testing Thin Paths:** Very thin strokes or tiny speckles can be frustrating to click. Add a transparent hit-padding or rely on the Marquee Box Select tool for tiny fragments.

---
[Plan](PLAN.md) · [Documentation index](../README.md) · [Project README](../../README.md)
