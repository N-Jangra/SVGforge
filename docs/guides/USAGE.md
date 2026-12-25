# Using the web app

For a tour with screenshots, see the [walkthrough](../../example/README.md).

Start it with `make run` and open http://localhost:5173.

## Basic flow

1. **Open image**, or drop or paste one into the window.
2. Adjust the settings on the right. The image is re-traced as you change them.
3. Clean up stray shapes with the tools on the left.
4. **Download SVG**, or use **Copy SVG**, **PNG 2×** or **PNG 4×**.

## Cleaning up a logo

1. Under **Colors**, pick a count such as 4 or 6.
2. Turn on **Remove background**. Raise **Removal strength** if a glow remains; lower it if artwork disappears.
3. Turn off **Also clear enclosed areas** if background-colored patches inside shapes should stay.
4. Turn on **Flatten glows and effects**.

## Settings

| Section | Contents |
| --- | --- |
| Colors | Color count, background removal, swatches, suggested palettes |
| Image type | Auto, Logo, Photo, Sketch, Silhouette; preset; quality |
| Trace style | Fill, cutout, solid, outline, inverse |
| Refine | Speckle filter, color precision, detail, corners, smoothing |
| Image adjustments | Contrast, brightness, color filter, sharpen, deskew and more |
| Size and crop | Maximum edge, width, height, crop |
| Line art | 18 outline and artistic filters |
| Export | SVGO precision, DPI, registration marks, size statistics |

## Editing tools

| Tool | Key | Action |
| --- | --- | --- |
| Select | `V` | Click, Shift-click or drag a box; drag to move, arrows to nudge, `Delete`, `Ctrl+D` to duplicate, `[` `]` to change overlap |
| Pen | `P` | Trace a path over the photo; see below |
| Pencil | `D` | Draw freehand |
| Eraser | `R` | Rub out only what you brush over; set the size above the canvas |
| Erase shape | `E` | Click a shape to delete all of it |
| Brush | `B` | Drag over shapes; shapes covering over half the canvas are skipped |
| Box | `M` | Delete shapes fully inside the box |
| Color | `C` | Delete every shape with the clicked color (also right-click) |
| Pan | `H`, or hold `Space` | Move the canvas |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` or `Ctrl+Shift+Z` | |
| Fit | `0` | Frame the artwork |

Scroll to zoom. **Split**, **Side by side**, **Vector** and **Original** change the view.

| Fill | `F` | Give one shape the fill color |
| Lasso | `L` | Delete, recolor, clear or fill an area |
| Keep / Cut | `K` / `X` | Click a region or paint to restore or remove it |
| Nodes | `N` | Click a shape, then drag its points |

Manual edits are kept when the image is re-traced. An edit whose shape disappears is applied again if the shape returns.

## Editing your own SVG

Open an `.svg` file the same way as an image: the file picker, drag and drop, or paste. It is not traced. Select, erase, draw, color, layer and Auto layout work on its shapes, and saved projects keep your changes. The trace, background and Keep/Remove settings do not apply.

The file is converted on opening, so the download is not identical in structure to the original:

- Every shape becomes a path, and group transforms and CSS styles are written onto the paths.
- Groups become layers, named from the Inkscape label, `data-name` or `id`. Layers are one level deep, so a nested group is named `Parent / Child`, and a group that continues after a child group gets a second layer, such as `Parent (2)`. Hidden and locked groups stay hidden or locked; hidden layers are left out of exports. IDs on single shapes are not kept.
- Linear and radial gradients are kept. Text, images, patterns, clip paths, masks and filters are left out, and the status bar says which. Convert text to paths in your design tool first.
- Scripts, event handlers, animations and links are removed.

## Auto layout

**Auto layout** sketches the shapes in the photo as outline paths on a new **Line art** layer and hides the traced art.

1. Review the sketch. Choose the detail level, move or delete shapes, edit their points, or draw more with the pen. **Cancel** removes the sketch.
2. Choose **Approve and color**, pick a color and click inside a shape. **Use photo colors** paints them all at once, and **Outlines on/off** toggles the lines of painted shapes.
3. Choose **Done**. Your art stays through re-tracing, exports and project files.

Changing the detail level replaces the sketch, including edits made to it.

## Tracing by hand

With the **Pen**, click for corners and drag for curves. Click the first point to close the path, press `Enter` or double-click to end an open one, `Backspace` removes the last point and `Esc` cancels. **Freehand** mode draws a smoothed path as you drag. **Photo overlay** shows the original over the artwork while you trace.

With **Join lines** on, an open, unfilled line that starts or ends on another one becomes part of it, and closes when its ends meet. The pen also draws straight lines, rectangles and ellipses; hold `Shift` for equal sides or a level line. The eraser splits lines as well as cutting filled shapes.

With the **Nodes** tool, double-click an outline to add a point, or choose **Add points** or **Delete points**.

## Trace style

**Fill** stacks shapes, **Cutout** removes the overlap, **Solid fill** makes one flat shape of the subject and **Outline only** draws lines. **Inverse fill / cutout** paints around the shapes and leaves them empty.

Background removal is off for every new photo until you turn it on.

## Selected shapes and layers

The **Layers** tab edits the selection: fill, line, opacity, overlap order, layer and path data (absolute `M`, `L`, `C` and `Z` commands). It also lists the layers, topmost first. You can rename, hide, lock, reorder, merge and delete them, set their opacity, or use **Split by color**, which keeps the picture unchanged and so can make more than one layer for a color.

Hidden layers are left out of exports. With more than one layer, the SVG keeps a named group for each. **Export each layer** downloads one SVG per layer. Layers and drawn paths are kept when the image is re-traced and are saved in project files.

## Starting over

- **New** opens another photo.
- **Discard** removes manual edits, drawn paths, layers and marked areas, then traces again. Settings are kept.
- **Clear** removes the photo.

Each asks first when there is work to lose.

## Colors

Drag one swatch onto another to merge them. Hover to highlight its shapes, lock it to keep it when the color count changes, or apply a theme or saved palette.

## Cutout and background

- **Auto cutout** picks a color count, removes the background, flattens effects and trims.
- **Compare results** shows four color counts side by side.
- **Background studio** adds a backdrop, frame, padding, sticker outline or shadow. These appear in the preview and exports, not on the editing canvas.
- **AI background removal** (under **Shapes and AI**) is slower to load the first time and can miss small details.

## Files

PDF, DXF, one SVG per color, an icon set, batch conversion to a ZIP, and `.svgforge` project files are under **Files and batch**. Batch uses the current settings; manual areas and fixed palettes are not applied to other images.

See also [Troubleshooting](TROUBLESHOOTING.md).

---
[Documentation index](../README.md) · [Project README](../../README.md)
