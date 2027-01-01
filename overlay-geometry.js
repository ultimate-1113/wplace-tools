import { llzToWorldPixel, SCALE } from "./world.js";

// Overlay edges are rounded independently. Unlike a selected cell, an east
// edge at +180 degrees denotes the end of the last column, not column zero.
export function overlayRect({ bounds, image }) {
  if (!Number.isFinite(bounds?.north)) return { x: 0, y: 0, width: image.width, height: image.height };
  const nw = llzToWorldPixel(bounds.north, bounds.west);
  const se = llzToWorldPixel(bounds.south, bounds.east);
  const x = Math.round(nw.worldX), y = Math.round(nw.worldY);
  const right = bounds.east === 180 ? SCALE : Math.round(se.worldX);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, Math.round(se.worldY) - y) };
}

// Wplace clamps only overlays, not map links or the source file. The values
// are the rounded world Y of +85 and -85 degrees at the current world scale.
const north = 3354, south = SCALE - north;
const clamp = y => Math.max(north, Math.min(south, y));

export function overlayInfo(template) {
  const rect = overlayRect(template), { image } = template;
  const { x, width } = rect, y = clamp(rect.y);
  const height = Math.max(1, clamp(rect.y + rect.height) - y);
  return {
    x, y, width, height,
    scaled: width !== image.width || rect.height !== image.height,
    clipped: y !== rect.y || rect.y + rect.height > south,
    sourceTooLarge: image.width > 16384 || image.height > 16384 || image.width * image.height > 40000000,
    tooLarge: width > 4096 || height > 4096,
  };
}
