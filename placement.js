import { parseWplaceURL, llzToWorldPixel, worldToLatLng, SCALE } from "./world.js";

export function placeTemplate(template, input) {
  const url = URL.parse(input);
  if (url?.hostname !== "wplace.live" || !["https:", "http:"].includes(url.protocol))
    throw Error("緯度・経度を含む wplace URL を入力してください");
  const { lat, lng } = parseWplaceURL(url);
  const { worldX, worldY } = llzToWorldPixel(lat, lng);
  const x = Math.floor(worldX), y = Math.floor(worldY);
  const { width, height } = template.image;
  const left = x - Math.floor(width / 2), top = y - Math.floor(height / 2);
  if (left < 0 || top < 0 || left + width > SCALE || top + height > SCALE)
    throw Error("テンプレートが地図の範囲を超えます");
  const nw = worldToLatLng(left, top), se = worldToLatLng(left + width, top + height);
  return { x, y, template: { ...template, bounds: { north: nw.lat, west: nw.lng, south: se.lat, east: se.lng } } };
}
