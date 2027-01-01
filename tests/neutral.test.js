import test from "node:test";
import assert from "node:assert/strict";
import { neutralSource } from "../neutral.js";
import { overlayRect } from "../overlay-geometry.js";
import { generateRoad } from "../road.js";
import { LIMIT, parseTemplate } from "../template.js";
import { SCALE, worldToLatLng } from "../world.js";

const road = generateRoad({
  kind: "line", start: { x: 1001, y: 10001 }, end: { x: 1013, y: 10001 }, width: 3,
});
const templateColorIdxs = Array.from({ length: 31 }, (_, i) => i + 1);

test("neutral export preserves the pre-clip footprint and palette, not location metadata", async () => {
  const nw = worldToLatLng(995, 1000), se = worldToLatLng(1025, 1006);
  const input = {
    ...road, bounds: { north: nw.lat, west: nw.lng, south: se.lat, east: se.lng },
    image: { ...road.image, location: "private" },
    colorPaletteMode: "template", templateColorIdxs: [...templateColorIdxs, 1, 0, "private", { location: "private" }],
    tags: ["private"], tagColorIdxs: [7], extra: "private", hasPlaced: false,
  };
  const source = await neutralSource(JSON.stringify(input));
  const output = parseTemplate(source);
  assert.deepEqual(overlayRect(output), { x: SCALE / 2 - 15, y: SCALE / 2 - 3, width: 30, height: 6 });
  assert.deepEqual(output.image, road.image);
  assert.equal(output.colorPaletteMode, "template");
  assert.deepEqual(output.templateColorIdxs, templateColorIdxs);
  assert.equal(output.hasPlaced, true);
  assert.notEqual(output.id, input.id);
  assert.equal(output.tagColorIdxs, undefined);
  assert.doesNotMatch(source, /private/);
  assert.equal(await neutralSource(source), source);
});

test("neutral export validates opacity and rechecks UTF-8 bytes including palette metadata", async () => {
  const input = {
    schemaVersion: "1", image: road.image, bounds: road.bounds, name: "道路",
    colorPaletteMode: "template", templateColorIdxs, colorMetric: "",
  };
  await assert.rejects(neutralSource(JSON.stringify({ ...input, opacity: -1 })), /opacity/);
  const initial = await neutralSource(JSON.stringify(input));
  input.colorMetric = "x".repeat(LIMIT - Buffer.byteLength(initial));
  assert.equal(Buffer.byteLength(await neutralSource(JSON.stringify(input))), LIMIT);
  input.colorMetric += "x";
  assert.ok(Buffer.byteLength(JSON.stringify(input)) <= LIMIT);
  await assert.rejects(neutralSource(JSON.stringify(input)), /1\.5 MB/);
});
