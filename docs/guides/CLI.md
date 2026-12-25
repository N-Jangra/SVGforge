# Command line

Build with `make cli`. The binary is `bin/svgforge`.

```text
svgforge [OPTIONS] <INPUT>

<INPUT>                 PNG, JPG or WebP file, or a folder of them
-o, --out <OUT>         output file, or output folder for folder input
-p, --preset <PRESET>   logo (default), lineart, illustration, sketch, photo, pixel
```

## Examples

```bash
bin/svgforge logo.png                          # writes logo.svg
bin/svgforge scan.jpg -o out.svg -p sketch
bin/svgforge ./icons -o ./out -p logo          # folder, converted in parallel
```

Folder conversion is not recursive. If two inputs share a name (`a.png`, `a.jpg`), the second is written as `a.jpg.svg`.

The CLI differs from the web app: it does not downscale large images, and it has no palette, background removal, line-art filters or SVGO pass.

---
[Documentation index](../README.md) · [Project README](../../README.md)
