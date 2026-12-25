# Walkthrough: from a book cover to editable vector art

[Project README](../README.md) · [Usage guide](../docs/guides/USAGE.md)

| File | What it is |
| --- | --- |
| [image.webp](image.webp) | The source picture, 500 × 565: an engraved rider under a red title block |
| [output.svg](output.svg) | A finished export: background removed, trimmed, flat gray tones |

The goal is to lift the rider off the cover and finish it as vector art, using the picture itself as the reference. The screenshots show one way to do it, so their shapes differ from `output.svg`.

Start the app with `make run` and open http://localhost:5173.

## 1. Open the image

Press **Choose file**, or drop or paste the picture into the window.

![Empty app](01-start.webp)

## 2. Trace it

Under **Trace**, set **Preset** to **Photo**. It keeps the gray tones of the engraving. The title block is traced too.

![Traced cover](02-traced.webp)

## 3. Remove the background

In the **Background** tab, turn on **AI background removal**. The title and the white page go, but so does the horse's neck on the right.

![Rider cut out](03-cutout.webp)

## 4. Bring back what was lost

Choose **Keep**, set a small **Size**, and paint over the horse. Check against the original with **Side by side**. A large brush brings back the white page as well; **Undo area** takes the last stroke back.

![Horse restored, compared with the original](04-keep.webp)

## 5. Draw over the reference

In the **Layers** tab, press **New layer**, then choose the **Pencil** (`D`). Raise **Photo** to see the original under your drawing, and trace the rope. The lines stay on their own layer.

![Tracing the rope over the photo](05-draw.webp)

## 6. Edit a shape

Choose **Select** (`V`) and click a shape to change its fill, line, opacity, order, layer or path data.

![The rope loop selected](06-edit.webp)

## 7. Auto layout

Press **Auto layout** for outlines of every shape on a new **Line art** layer. Move, remove or redraw them until you are happy.

![Review the outlines](07-layout.webp)

## 8. Color

Press **Approve**, then **Photo colors** to paint every shape at once, or pick a swatch and click inside a shape. Press **Done** to finish, and **Download SVG** to save.

![Painted line art](08-color.webp)

## Tips for engravings

- Fine hatching becomes many small shapes. For a calmer result raise **Ignore specks** or use fewer colors.
- To export without the empty margin, turn on trimming under **Backdrop and effects**.
