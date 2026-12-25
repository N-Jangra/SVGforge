<h1 align="center">
  <a href="web/public/icon.svg"><img src="web/public/icon.svg" width="88" height="88" alt="SVGForge icon"></a>
  <br>SVGForge
</h1>

<p align="center">Turn PNG, JPG and WebP images into SVG, or open an SVG you already have, then draw, color and layer it. Everything runs on your own machine.</p>

<p align="center">
  <a href="example/README.md"><b>Walkthrough</b></a> ·
  <a href="docs/guides/USAGE.md"><b>Usage</b></a> ·
  <a href="docs/README.md"><b>Documentation</b></a>
</p>

## Example

| Input: [WebP](example/image.webp) | Output: [SVG](example/output.svg) |
| :---: | :---: |
| <img src="example/image.webp" width="400" alt="Book cover with an engraved rider under a red title"> | <img src="example/output.svg" width="400" alt="The rider cut out and traced to flat gray vector shapes"> |

The screenshots below follow the same picture through the app. [The walkthrough](example/README.md) explains each step.

### 1. Open an image

![Empty app with a drop area](example/01-start.webp)

### 2. Trace it

![The traced cover with the Photo preset](example/02-traced.webp)

### 3. Remove the background

![The rider cut out by AI background removal](example/03-cutout.webp)

### 4. Bring back what was lost

![The horse restored with the Keep brush, beside the original](example/04-keep.webp)

### 5. Draw over the reference

![Tracing the rope with the pencil over the photo](example/05-draw.webp)

### 6. Edit any shape

![The rope loop selected, with its path data](example/06-edit.webp)

### 7. Sketch the outlines with Auto layout

![Outline paths waiting for approval](example/07-layout.webp)

### 8. Approve and add colors

![The approved outlines painted with colors from the photo](example/08-color.webp)

## About

SVGForge traces a raster image into vector shapes and gives you the tools to finish it in the same window. The tracing engine is Rust ([`vtracer`](https://github.com/visioncortex/vtracer)) compiled to WebAssembly. There is no backend and images are never uploaded.

It suits logos, icons, stickers, cutting files and flat illustrations. Photos and richly shaded art trace into thousands of shapes: the hatching in the example above is the kind of detail that gets smoothed or split into many small shapes.

## Features

**Trace**

- Six presets, or automatic detection of the image type
- Fill, cutout, solid fill, outline and inverse styles
- Choose the number of colors, recolor them or make any color transparent
- 18 line-art filters

**Draw and edit**

- Open your own SVG and edit it
- Pen for points, curves, lines, rectangles and ellipses; pencil that joins lines
- Select, move, flip, resize and reorder shapes, and edit their path data
- Add, move and delete points
- Erase by shape, brush, box or color, or rub out part of a shape or line
- Manual edits survive re-tracing

**Layers and color**

- Rename, hide, lock, reorder and merge layers, or split them by color
- Auto layout: sketch the outlines, approve them, then paint

**Background and export**

- One-click cutout and local AI background removal, only when you ask for it
- Backdrops, sticker outlines and shadows
- SVG (optimized with SVGO), PNG, PDF, DXF, one SVG per layer or color, and icon sets
- Project files, batch conversion, offline use and a command-line converter

## Quick start

Install the [prerequisites](docs/guides/PREREQUISITES.md), then:

```bash
make run      # web app at http://localhost:5173
make build    # binary in bin/, web app in dist/web/
make help     # all targets
```

## Documentation

Start at the [documentation index](README.md).

- **Use it:** [web app](docs/guides/USAGE.md) · [command line](docs/guides/CLI.md) · [troubleshooting](docs/guides/TROUBLESHOOTING.md)
- **Understand it:** [requirements](docs/design/REQUIREMENTS.md) · [architecture](docs/design/ARCHITECTURE.md) · [tech stack](docs/design/TECHSTACK.md)
- **Work on it:** [prerequisites](docs/guides/PREREQUISITES.md) · [development](docs/development/DEVELOPMENT.md) · [deployment](docs/development/DEPLOYMENT.md)
- **Status:** [plan](docs/project/PLAN.md) · [sprint checklist](docs/project/sprint.md)

## License

[MIT](LICENSE). See [third-party components](THIRD_PARTY.md).
