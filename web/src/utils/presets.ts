import type { TraceConfig } from "../workers/tracer.worker";

export interface PreprocessOptions {
  maxEdge: number;
  flattenBg: string | null;
  grayscale: boolean;
  brightness: number;
  contrast: number;
  invert: boolean;
  threshold: number | null;
  adaptive: boolean;
}

export interface TracePreset {
  id: string;
  label: string;
  description: string;
  preprocess: PreprocessOptions;
  trace: TraceConfig;
}

export const DEFAULT_PREPROCESS: PreprocessOptions = {
  maxEdge: 2048,
  flattenBg: null,
  grayscale: false,
  brightness: 0,
  contrast: 0,
  invert: false,
  threshold: null,
  adaptive: false,
};

export const TRACE_PRESETS: Record<string, TracePreset> = {
  logo: {
    id: "logo",
    label: "Logo / Flat Color",
    description: "Sharp edges, minimal nodes, and clean flat fills.",
    preprocess: {
      ...DEFAULT_PREPROCESS,
      maxEdge: 1536,
    },
    trace: {
      colorMode: "color",
      hierarchical: "stacked",
      mode: "spline",
      filterSpeckle: 8,
      colorPrecision: 5,
      layerDifference: 24,
      cornerThreshold: 55,
      lengthThreshold: 4.5,
      maxIterations: 10,
      spliceThreshold: 45,
      pathPrecision: 2,
    },
  },

  lineArt: {
    id: "lineArt",
    label: "B&W Line Art / Stencil",
    description: "High-contrast monochrome trace for ink, icons, and signatures.",
    preprocess: {
      ...DEFAULT_PREPROCESS,
      maxEdge: 2048,
      flattenBg: "#ffffff",
      grayscale: true,
      contrast: 35,
      threshold: 160,
    },
    trace: {
      colorMode: "binary",
      hierarchical: "stacked",
      mode: "spline",
      filterSpeckle: 6,
      colorPrecision: 6,
      layerDifference: 16,
      cornerThreshold: 50,
      lengthThreshold: 3.5,
      maxIterations: 10,
      spliceThreshold: 45,
      pathPrecision: 2,
    },
  },

  illustration: {
    id: "illustration",
    label: "Detailed Illustration",
    description: "Preserves finer color bands and curves for artwork.",
    preprocess: {
      ...DEFAULT_PREPROCESS,
      maxEdge: 2048,
    },
    trace: {
      colorMode: "color",
      hierarchical: "stacked",
      mode: "spline",
      filterSpeckle: 4,
      colorPrecision: 7,
      layerDifference: 12,
      cornerThreshold: 60,
      lengthThreshold: 3.5,
      maxIterations: 10,
      spliceThreshold: 45,
      pathPrecision: 3,
    },
  },

  sketch: {
    id: "sketch",
    label: "Sketch / Paper Scan",
    description: "Cleans paper noise and uneven lighting from scans.",
    preprocess: {
      ...DEFAULT_PREPROCESS,
      maxEdge: 2048,
      flattenBg: "#ffffff",
      grayscale: true,
      brightness: 5,
      contrast: 30,
      adaptive: true,
    },
    trace: {
      colorMode: "binary",
      hierarchical: "stacked",
      mode: "spline",
      filterSpeckle: 12,
      colorPrecision: 6,
      layerDifference: 16,
      cornerThreshold: 65,
      lengthThreshold: 4.0,
      maxIterations: 10,
      spliceThreshold: 45,
      pathPrecision: 2,
    },
  },

  photo: {
    id: "photo",
    label: "Photo / Poster",
    description: "Fewer, smoother regions for photographs.",
    preprocess: { ...DEFAULT_PREPROCESS, maxEdge: 1600 },
    trace: {
      colorMode: "color",
      hierarchical: "stacked",
      mode: "spline",
      filterSpeckle: 10,
      colorPrecision: 6,
      layerDifference: 32,
      cornerThreshold: 90,
      lengthThreshold: 4.0,
      maxIterations: 10,
      spliceThreshold: 45,
      pathPrecision: 2,
    },
  },

  pixel: {
    id: "pixel",
    label: "Pixel Art",
    description: "Keeps hard pixel edges.",
    preprocess: { ...DEFAULT_PREPROCESS, maxEdge: 512 },
    trace: {
      colorMode: "color",
      hierarchical: "stacked",
      mode: "none",
      filterSpeckle: 0,
      colorPrecision: 8,
      layerDifference: 0,
      cornerThreshold: 60,
      lengthThreshold: 4.0,
      maxIterations: 10,
      spliceThreshold: 45,
      pathPrecision: 2,
    },
  },
};
