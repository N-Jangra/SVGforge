# Architecture

## Layout

```text
crates/
  tracer-core/   vtracer wrapper, config, native presets
  tracer-wasm/   WebAssembly bindings
  tracer-cli/    native command line
web/
  src/main.ts    wires the interface to everything below
  src/ui/        window chrome, option helpers, layers panel
  src/features/  pen, auto layout, area and node tools, eraser, backgrounds, projects, formats
  src/editor/    SVG canvas, selection, layers and undo history
  src/workers/   tracing, SVGO and AI workers
  src/utils/     decoding, pixel filters, palette, presets
  e2e/           Playwright tests
```

## Data flow

```mermaid
flowchart LR
  F[Image file] --> G[imagePrep: decode, crop, resize, deskew]
  G -->|RGBA buffer| W
  subgraph W[tracer worker]
    P[pipeline: filters, background removal, palette] --> V[tracer-wasm / vtracer]
  end
  V -->|SVG + palette| E[CleanSvgEditor]
  E --> O[optimizer worker: SVGO]
  O --> X[SVG download / clipboard]
  E --> N[PNG export]
  C[tracer-cli] --> R[tracer-core]
  V --> R
```

## Decisions

| Decision | Reason |
| --- | --- |
| Layers are `<g>` groups in the SVG | Order, visibility and locking reach the exports as they look |
| Hand-drawn shapes are kept by their attributes | They survive re-tracing, and a project file cannot inject handlers |
| An opened SVG is rebuilt as flat paths | The editor tools need absolute paths, and nothing executable from the file reaches the page |
| One Rust core for web and CLI | The tracer is written once |
| Pixel work and tracing in a worker | The interface stays responsive |
| A new trace terminates the running worker | WebAssembly cannot be interrupted otherwise |
| SVGO in its own worker | Aborting a trace must not cancel an export |
| Undo stores removed DOM nodes and old fills | Much cheaper than SVG snapshots; 100 steps |
| Palette is applied to pixels before tracing | Transparent colors leave no shapes behind |
| Box delete needs full enclosure | An overlap test also deleted the background |
| Edits stored by shape position, size and fill | A new trace has new elements |
| Keep, remove and fill areas applied to pixels | Results are truly transparent, with no masks |
| Gradients added as a style over the flat fill | Color tools keep working |
| AI model and runtime cached on first use | About 19 MB is too large to precache |
| Service worker generated at build time | Precaches the other built files |

## Two preset definitions

The web presets ([presets.ts](../../web/src/utils/presets.ts)) and native presets ([presets.rs](../../crates/tracer-core/src/presets.rs)) are maintained separately and can differ. Change both when a preset should behave alike.

See [Tech stack](TECHSTACK.md) and [Development](../development/DEVELOPMENT.md).

---
[Documentation index](../README.md) · [Project README](../../README.md)
