import { adaptiveThreshold, applyPixelFilters } from "./imagePrep";
import type { PreprocessOptions } from "./presets";
import * as f from "./filters";
import { applyLineFilter, type Strength } from "./lineFilters";
import { extractPalette, fromHex, quantize, toHex } from "./palette";
import { applyRegions, mirror, type Mirror, type Region } from "./regions";

export interface PipelineOptions {
  preprocess: PreprocessOptions;
  colorFilter: f.ColorFilter;
  bwThreshold: number;
  enhance: boolean;
  sharpen: boolean;
  despeckle: boolean;
  equalize: boolean;
  normalize: boolean;
  smoothing: number;
  /** 0 leaves colors to the tracer. */
  colors: number;
  /** Fixed palette, overriding `colors`. */
  palette: string[] | null;
  hidden: string[];
  removeBg: { strength: number; holes: boolean } | null;
  /** Flatten glows, gradients and ragged edges. */
  tidy: boolean;
  /** Manual keep, remove and fill areas. */
  regions: Region[];
  mirror: Mirror;
  locked: string[];
  /** Foreground mask from the AI model, one byte per pixel. */
  mask: Uint8Array | null;
  /** One flat shape: the subject, or with `inverse` everything around it. */
  solid?: { inverse: boolean } | null;
  lineFilter: string;
  strength: Strength;
}

/** Filters the pixels in place and returns the palette, if one was applied. */
export function runPipeline(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  o: PipelineOptions
): string[] {
  mirror(d, w, h, o.mirror);
  const original = d.slice();
  if (o.despeckle) f.median(d, w, h);
  if (o.tidy) f.median(d, w, h, 2);
  f.blur(d, w, h, o.smoothing);
  if (o.normalize) f.normalize(d);
  if (o.equalize) f.equalize(d);
  if (o.enhance) f.enhance(d);
  if (o.sharpen) f.sharpen(d, w, h);
  applyPixelFilters(d, o.preprocess);
  if (o.preprocess.adaptive) adaptiveThreshold(d, w, h, o.preprocess.invert);
  f.colorFilter(d, o.colorFilter, o.bwThreshold);

  if (o.removeBg) f.removeBackground(d, w, h, o.removeBg.strength, o.removeBg.holes);
  if (o.mask) for (let p = 0; p < w * h; p++) if (o.mask[p] < 128) d[p * 4 + 3] = 0;
  applyRegions(d, original, w, h, o.regions);

  if (o.solid) {
    const cut = d.slice();
    // An image that is already transparent at the edge needs no detection.
    let clear = false;
    for (let x = 0; x < w; x++) clear ||= cut[x * 4 + 3] < 128 || cut[((h - 1) * w + x) * 4 + 3] < 128;
    if (!o.removeBg && !clear) f.removeBackground(cut, w, h, 40, true);
    for (let i = 0; i < d.length; i += 4) {
      const paint = cut[i + 3] >= 128 !== o.solid.inverse;
      d[i] = d[i + 1] = d[i + 2] = paint ? 0 : 255;
      d[i + 3] = 255;
    }
    return [];
  }

  if (o.lineFilter) {
    applyLineFilter(d, w, h, o.lineFilter, o.strength);
    return [];
  }
  let palette = o.palette?.map(fromHex) ?? [];
  if (!o.palette && o.colors > 0) {
    const locked = o.locked.slice(0, o.colors).map(fromHex);
    palette = [...locked, ...extractPalette(d, o.colors).slice(0, o.colors - locked.length)];
  }
  if (palette.length) quantize(d, palette, new Set(o.hidden), w, o.tidy ? 2 : 0);
  return palette.map(toHex);
}
