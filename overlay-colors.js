import { palette } from "./palette.js";

// The overlay gallery uses a lower threshold than a direct Studio layer import.
const MIN_ALPHA = 16;
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});

function labComponent(x) {
  return x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116;
}

function toLab(rgb) {
  const r = linear[rgb >>> 16], g = linear[(rgb >>> 8) & 255], b = linear[rgb & 255];
  const x = labComponent((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = labComponent(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = labComponent((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  const a = 500 * (x - y), blue = 200 * (y - z);
  return { l: 116 * y - 16, a, b: blue, chroma: Math.sqrt(a * a + blue * blue) };
}

// Indices start at 1: transparent and opaque black have different IDs.
const all = Object.values(palette).map((hex, i) => {
  const rgb = parseInt(hex.slice(1), 16);
  return { index: i + 1, rgb, lab: toLab(rgb) };
});
const free = all.slice(0, 31);

function candidates({ colorPaletteMode: mode, templateColorIdxs }) {
  if (mode === "free") return free;
  if (mode === "template" && Array.isArray(templateColorIdxs)) {
    const ids = new Uint8Array(all.length + 1);
    let specified = false;
    for (const id of templateColorIdxs) {
      if (!Number.isInteger(id) || id <= 0) continue;
      specified = true;
      if (id <= all.length) ids[id] = 1;
    }
    if (specified) return all.filter(color => ids[color.index]);
  }
  return all;
}

function compuphase(rgb, color) {
  const redSum = (rgb >>> 16) + (color.rgb >>> 16);
  const dr = (rgb >>> 16) - (color.rgb >>> 16);
  const dg = ((rgb >>> 8) & 255) - ((color.rgb >>> 8) & 255);
  const db = (rgb & 255) - (color.rgb & 255);
  return (1024 + redSum) * dr * dr + 2048 * dg * dg + (1534 - redSum) * db * db;
}

// Wplace's "lab" uses CIE94 with the source pixel as the reference.
function cie94(source, { lab }) {
  const dc = source.chroma - lab.chroma;
  const dh2 = (source.a - lab.a) ** 2 + (source.b - lab.b) ** 2 - dc * dc;
  return (source.l - lab.l) ** 2 + (dc / (1 + 0.045 * source.chroma)) ** 2 +
    Math.max(0, dh2) / (1 + 0.015 * source.chroma) ** 2;
}

const degree = Math.PI / 180;
function hue(a, b) {
  const angle = Math.atan2(b, a) / degree;
  return angle < 0 ? angle + 360 : angle;
}

function chromaFactor(c) {
  const power = (c / 25) ** 7;
  return Math.sqrt(power / (1 + power));
}

// Squared CIEDE2000 distance. Hue wraps at 360 degrees; achromatic pairs
// use the non-neutral hue for the mean and contribute no hue difference.
function ciede2000(source, { lab }, minimum) {
  const offset = ((source.l + lab.l) / 2 - 50) ** 2;
  const lightness = (lab.l - source.l) / (1 + 0.015 * offset / Math.sqrt(20 + offset));
  // The combined chroma/hue term is nonnegative. Avoid trigonometry for
  // candidates that cannot win even with an exact chroma and hue match.
  if (lightness * lightness >= minimum) return Infinity;
  const scale = 1.5 - chromaFactor((source.chroma + lab.chroma) / 2) / 2;
  const a1 = source.a * scale, a2 = lab.a * scale;
  const c1 = Math.sqrt(a1 * a1 + source.b ** 2), c2 = Math.sqrt(a2 * a2 + lab.b ** 2);
  const h1 = hue(a1, source.b), h2 = hue(a2, lab.b);
  let dh = 0, meanHue = h1 + h2;
  if (c1 && c2) {
    dh = h2 - h1;
    if (Math.abs(dh) > 180) {
      dh -= Math.sign(dh) * 360;
      meanHue += meanHue < 360 ? 360 : -360;
    }
    meanHue /= 2;
  }
  const h = meanHue * degree, c = (c1 + c2) / 2;
  const t = 1 - 0.17 * Math.cos(h - 30 * degree) + 0.24 * Math.cos(2 * h) +
    0.32 * Math.cos(3 * h + 6 * degree) - 0.20 * Math.cos(4 * h - 63 * degree);
  const hueOffset = (meanHue - 275) / 25;
  const rotation = -2 * chromaFactor(c) * Math.sin(60 * degree * Math.exp(-hueOffset * hueOffset));
  const chroma = (c2 - c1) / (1 + 0.045 * c);
  const hueDiff = 2 * Math.sqrt(c1 * c2) * Math.sin(dh * degree / 2) / (1 + 0.015 * c * t);
  return lightness ** 2 + chroma ** 2 + hueDiff ** 2 + rotation * chroma * hueDiff;
}

function matcher(colors, metric) {
  // A list containing only out-of-range positive IDs reaches Wplace's black
  // fallback, unlike an absent or empty list, which resolves to all colors.
  if (!colors.length) return () => all[0];
  const distance = metric === "compuphase" ? compuphase : metric === "ciede2000" ? ciede2000 : cie94;
  const cache = new Map(colors.map(color => [color.rgb, color]));
  return rgb => {
    const exact = cache.get(rgb);
    if (exact) return exact;
    const input = distance === compuphase ? rgb : toLab(rgb);
    let best, minimum = Infinity;
    // Candidates are in ID order, so ties keep the lower palette number.
    for (const color of colors) {
      const score = distance(input, color, minimum);
      if (score < minimum) {
        minimum = score;
        best = color;
      }
    }
    if (cache.size < 65536) cache.set(rgb, best);
    return best;
  };
}

// Like Studio's saved color list, these IDs describe the source before
// restrictions or dithering, not the colors already substituted by the guide.
export function paletteStatus({ pixels }, template = {}) {
  const mode = template.colorPaletteMode ?? "all";
  const unknown = mode !== "all" && mode !== "free" && mode !== "template";
  const match = matcher(all, template.colorMetric);
  const used = new Set();
  for (const pixel of pixels) {
    if ((pixel & 255) < MIN_ALPHA) continue;
    used.add(match(pixel >>> 8));
    if (used.size === all.length) break;
  }
  const allowed = candidates(template);
  const indices = Array.from(used, color => color.index);
  const restricted = allowed !== all && [...used].some(color => !allowed.includes(color));
  return { restricted, unknown, indices };
}

// One padded cell on each side absorbs Floyd-Steinberg errors outside the row.
function diffuse(row, next, i, value, actual) {
  const error = (value - actual) / 16;
  row[i + 3] += 7 * error;
  next[i - 3] += 3 * error;
  next[i] += 5 * error;
  next[i + 3] += error;
}

function adjusted(value, error) {
  return Math.max(0, Math.min(255, Math.round(value + error)));
}

// Convert the full display-size raster before cropping. Overlay opacity
// affects only the guide's visibility, not the colors or progress totals.
function* convert(frame, template) {
  const { width, height } = frame;
  const pixels = new Uint32Array(frame.pixels.length);
  const match = matcher(candidates(template), template.colorMetric);
  if (template.dithering !== true) {
    for (let i = 0; i < pixels.length; i++) {
      if (i && !(i % 1024)) yield;
      const pixel = frame.pixels[i];
      if ((pixel & 255) >= MIN_ALPHA) pixels[i] = match(pixel >>> 8).rgb * 256 + 255;
    }
  } else {
    let row = new Float32Array((width + 2) * 3), next = new Float32Array(row.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x, pixel = frame.pixels[i];
        if (i && !(i % 1024)) yield;
        if ((pixel & 255) < MIN_ALPHA) continue;
        const j = (x + 1) * 3;
        const r = adjusted(pixel >>> 24, row[j]);
        const g = adjusted((pixel >>> 16) & 255, row[j + 1]);
        const b = adjusted((pixel >>> 8) & 255, row[j + 2]);
        const { rgb } = match((r << 16) | (g << 8) | b);
        pixels[i] = rgb * 256 + 255;
        diffuse(row, next, j, r, rgb >>> 16);
        diffuse(row, next, j + 1, g, (rgb >>> 8) & 255);
        diffuse(row, next, j + 2, b, rgb & 255);
      }
      [row, next] = [next, row];
      next.fill(0);
    }
  }
  return { ...frame, pixels };
}

export function overlayFrame(frame, template = {}) {
  const job = convert(frame, template);
  let step;
  do step = job.next(); while (!step.done);
  return step.value;
}

// Keep diffusion state across yields. High-color CIEDE2000 conversions can
// otherwise block the page for seconds, even at the editor's pixel limit.
export async function renderOverlay(frame, template, signal) {
  signal?.throwIfAborted();
  if (frame.pixels.length <= 1024) return overlayFrame(frame, template);
  const job = convert(frame, template);
  let start = performance.now();
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
    if (performance.now() - start < 12) continue;
    if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    else await new Promise(resolve => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    start = performance.now();
  }
}
