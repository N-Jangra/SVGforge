# Requirements

## Functional

| ID | Requirement |
| --- | --- |
| F1 | Accept SVG (edited without tracing), PNG, JPG and WebP by file picker, drag and drop, or paste |
| F2 | Trace to SVG with presets and adjustable parameters |
| F3 | Pre-process the image: resize, crop, deskew, color filters, noise cleanup |
| F4 | Control the palette: color count, recolor, transparency, pick from image |
| F5 | Remove a plain or softly glowing background |
| F6 | Edit shapes: erase, brush, box delete, delete by color, undo and redo |
| F7 | Compare the original and the vector |
| F8 | Export SVG and high-resolution PNG, and copy SVG markup |
| F9 | Convert files and folders from the command line |
| F10 | Keep manual edits across re-traces |
| F11 | Mark areas to keep, remove or fill; add backdrops and outlines |
| F12 | Batch convert, save projects, and export PDF, DXF, color layers and icon sets |
| F13 | Draw with a pen and pencil, join lines, and add, move or delete points |
| F14 | Manage layers, overlap order and the properties and path data of shapes |
| F15 | Sketch outlines automatically, then approve and color them |
| F16 | Choose a trace style: fill, cutout, solid, outline or inverse |
| F17 | Discard changes, clear the image or open another |

## Non-functional

| ID | Requirement |
| --- | --- |
| N1 | Images stay on the device; no backend |
| N2 | Tracing does not block the interface |
| N3 | A production build works offline after the first load |
| N4 | Exported SVG keeps a `viewBox` |
| N5 | The same input and settings give the same output |

## Runtime

A current browser with WebAssembly, Web Workers, `OffscreenCanvas` and `createImageBitmap`. Automated tests run in Chrome only.

## Limits

- Gradients are optional fitted linear gradients; PDF, DXF and color layers stay flat.
- AI removes backgrounds only; there is no upscaling.
- No desktop app and no text recognition.
- Very noisy images are slow: random noise at 1600 px took about 30 s.
- Above about 8,000 paths the editor warns that it may be slow.
- Exports have not been checked in Figma or Inkscape.

See the [plan](../project/PLAN.md) for open items.

---
[Documentation index](../README.md) · [Project README](../../README.md)
