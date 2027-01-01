import { SCALE, worldToLatLng } from "./world.js";
import { checkedSource, parseTemplate, prepareTemplate } from "./template.js";
import { contentUUID } from "./template-id.js";
import { overlayRect } from "./overlay-geometry.js";

// .wplace requires bounds. Build a fresh overlay, omitting placement metadata.
export async function neutralSource(source) {
  const template = parseTemplate(source);
  const { name, image, opacity, colorMetric, dithering, useLegacyColors, colorPaletteMode, templateColorIdxs } = template;
  const { width, height } = overlayRect(template);
  const x = SCALE / 2 - Math.floor(width / 2);
  const y = SCALE / 2 - Math.floor(height / 2);
  const nw = worldToLatLng(x, y), se = worldToLatLng(x + width, y + height);
  const id = await contentUUID(image.dataUrl);
  // Only keep the numeric palette entries Wplace uses, not tags or arbitrary metadata.
  const colors = Array.isArray(templateColorIdxs)
    ? [...new Set(templateColorIdxs.filter(n => Number.isInteger(n) && n > 0))]
    : [];
  const output = await prepareTemplate({
    id, schemaVersion: "1", name,
    image: { width: image.width, height: image.height, dataUrl: image.dataUrl },
    bounds: { north: nw.lat, west: nw.lng, south: se.lat, east: se.lng },
    opacity: typeof opacity === "number" ? opacity : 1,
    colorMetric: typeof colorMetric === "string" ? colorMetric : "lab",
    dithering: dithering === true, useLegacyColors: useLegacyColors === true,
    colorPaletteMode: typeof colorPaletteMode === "string" ? colorPaletteMode : "all",
    templateColorIdxs: colors.length ? colors : undefined,
    order: 0, locked: false, hasPlaced: true, visible: true,
  });
  return checkedSource(JSON.stringify(output));
}
