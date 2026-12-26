import { SCALE, worldToLatLng } from "./utils.js";
import { parseTemplate } from "./template.js";

// .wplace requires bounds. Build a fresh overlay, omitting placement metadata.
export async function neutralSource(source) {
  const { name, image, opacity, colorMetric, dithering, useLegacyColors, colorPaletteMode } = parseTemplate(source);
  const { width, height, dataUrl } = image;
  const x = SCALE / 2 - Math.floor(width / 2);
  const y = SCALE / 2 - Math.floor(height / 2);
  const nw = worldToLatLng(x, y), se = worldToLatLng(x + width, y + height);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(dataUrl));
  const hex = Array.from(new Uint8Array(bytes, 0, 16), n => n.toString(16).padStart(2, "0")).join("");
  const id = [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16),
    "a" + hex.slice(17, 20), hex.slice(20)].join("-");
  return JSON.stringify({
    id, schemaVersion: "1", name, image: { width, height, dataUrl },
    bounds: { north: nw.lat, west: nw.lng, south: se.lat, east: se.lng },
    opacity: typeof opacity === "number" ? opacity : 1,
    colorMetric: typeof colorMetric === "string" ? colorMetric : "lab",
    dithering: dithering === true, useLegacyColors: useLegacyColors === true,
    colorPaletteMode: typeof colorPaletteMode === "string" ? colorPaletteMode : "all",
    order: 0, locked: false, hasPlaced: true, visible: true,
  });
}
