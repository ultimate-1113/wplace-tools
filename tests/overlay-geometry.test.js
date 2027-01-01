import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { histogram, resizeFrame, boundsOf } from "../editor-core.js";
import { splitFiles } from "../editor-io.js";
import { readFrame } from "../editor-png.js";
import { overlayFrame } from "../overlay-colors.js";
import { overlayInfo, overlayRect } from "../overlay-geometry.js";
import { placeTemplate } from "../placement.js";
import { parseTemplate } from "../template.js";
import { SCALE, toPixelCenterURL } from "../world.js";

function fixture(name) {
  return parseTemplate(readFileSync(new URL("./fixtures/overlay/" + name + ".wplace", import.meta.url), "utf8"));
}

// Synthetic inputs evaluated with Wplace's file reader, projection, resizing
// and palette conversion. null means the projected dimensions were rejected.
const results = [
  ["01-width-4096", 1023999, 1023999, 4096, 3, 12284],
  ["01-width-4097", 1023999, 1023999, 4097, 3, null],
  ["02-unplaced", 1000, 10000, 15, 3, 41],
  ["03-scaled-2x", 995, 9997, 30, 6, 164],
  ["04-palette-replace", 10998, 25000, 2, 1, 2, "787878ff d2d2d2ff"],
  ["05-palette-origin", 10998, 25000, 2, 1, 2, "d2d2d2ff d2d2d2ff"],
  ["08-polar-edge", 1023999, 3354, 51, 2, 100],
  ["09-half-edge", 1798073, 905203, 98, 98, 1446],
  ["15-alpha-15-16", 10998, 25000, 5, 1, 4, "000000ff 00000000 000000ff 000000ff 000000ff"],
  ["16-gray-alpha-16bit", 10000, 10000, 8, 1, 3, "00000000 00000000 00000000 00000000 00000000 000000ff 000000ff 000000ff"],
  ["18-dither-tile", 10998, 25000, 3, 1, 3, "787878ff 787878ff aaaaaaff"],
];

for (const [name, x, y, width, height, total, rgba] of results) {
  test("Wplace overlay: " + name, async () => {
    const template = fixture(name);
    const info = overlayInfo(template);
    assert.deepEqual([info.x, info.y, info.width, info.height], [x, y, width, height]);
    assert.equal(info.tooLarge, total === null);
    if (info.tooLarge) return;
    const visible = overlayFrame(resizeFrame(await readFrame(template), info), template);
    assert.equal(histogram(visible).total, total);
    if (rgba) assert.equal([...visible.pixels].map(n => n.toString(16).padStart(8, "0")).join(" "), rgba);
  });
}

test("placement preserves scale and PNG, even when the source was unplaced", () => {
  const original = { ...fixture("03-scaled-2x"), hasPlaced: false };
  const moved = placeTemplate(original, toPixelCenterURL(1798150, 905259)).template;
  assert.deepEqual(overlayRect(moved), { x: 1798135, y: 905256, width: 30, height: 6 });
  assert.equal(moved.image, original.image);
  assert.equal(moved.hasPlaced, true);
  assert.equal(original.hasPlaced, false);
  assert.throws(() => placeTemplate(original, toPixelCenterURL(10, 905259)), /範囲/);
});

test("a projected edge at +180 is distinct from a URL at the date line", () => {
  const template = fixture("03-scaled-2x");
  const rect = { x: SCALE - 30, y: SCALE - 6, width: 30, height: 6 };
  const edge = { ...template, bounds: boundsOf(rect) };
  assert.deepEqual(overlayRect(edge), rect);
  assert.equal(overlayInfo(edge).clipped, true);
  assert.equal(overlayInfo(edge).height, 1);
  for (const [y, height] of [[1000, 1], [3353, 1], [3354, 2], [3355, 3],
    [2044644, 3], [2044645, 2], [2044646, 1], [2046999, 1]]) {
    const bounds = boundsOf({ x: 10000, y: y - 1, width: 51, height: 3 });
    const info = overlayInfo({ ...template, bounds });
    assert.equal(info.height, height);
    assert.equal(info.clipped, height < 3);
  }
});

test("resampling checks both dimensions before allocating pixels", () => {
  const huge = { width: 4096, height: 1025, x: 0, y: 0 };
  const small = { width: 1, height: 1, x: 0, y: 0 };
  assert.throws(() => resizeFrame(huge, small), /4,194,304/);
  assert.throws(() => resizeFrame(small, huge), /4,194,304/);
  const template = fixture("03-scaled-2x");
  const info = overlayInfo({ ...template, image: { width: 16385, height: 1 } });
  assert.ok(info.sourceTooLarge && !info.tooLarge);
});

async function split(name, mode, mod = 1000) {
  const t = fixture(name);
  const files = await splitFiles(t, await readFrame(t), mod, new AbortController().signal, () => {}, false, mode);
  return files.map(f => ({ count: f.count, template: parseTemplate(new TextDecoder().decode(f.bytes)) }));
}

test("map-size splits cover four tiles and keep raw-size export available", async () => {
  const counts = async mode => (await split("03-scaled-2x", mode)).map(f => f.count);
  assert.deepEqual(await counts("source"), [13, 28]);
  assert.deepEqual(await counts("map"), [11, 71, 11, 71]);
  const long = await split("01-width-4097", "map", 4000);
  assert.equal(long.length, 6);
  assert.equal(long.reduce((sum, f) => sum + f.count, 0), 12287);
  assert.ok(long.every(f => !overlayInfo(f.template).tooLarge));
});

test("converting before splitting preserves color diffusion across the seam", async () => {
  const parts = await split("18-dither-tile", "overlay");
  assert.equal(parts.length, 2);
  const pixels = [];
  for (const { template } of parts) {
    assert.equal(template.dithering, false);
    pixels.push(...overlayFrame(await readFrame(template), template).pixels);
  }
  assert.deepEqual(pixels, [0x787878ff, 0x787878ff, 0xaaaaaaff]);
});
