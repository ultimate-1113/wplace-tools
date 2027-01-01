import test from "node:test";
import assert from "node:assert/strict";
import { crop, gaps, histogram, replaceColor } from "../editor-core.js";
import { overlayFrame, paletteStatus, renderOverlay } from "../overlay-colors.js";
import { palette } from "../palette.js";

const frame = (colors, width = colors.length) => ({
  x: 10998, y: 200, width, height: colors.length / width, pixels: Uint32Array.from(colors),
});
const black = 0x000000ff, gray = 0x787878ff, light = 0xd2d2d2ff, medium = 0xaaaaaaff;

test("cooperative conversion retains cross-row error and respects cancellation", async () => {
  const source = frame(Array.from({ length: 321 * 53 }, (_, i) => (i * 437 * 256 + 255) >>> 0), 321);
  const options = { dithering: true, colorMetric: "ciede2000" };
  assert.deepEqual(await renderOverlay(source, options), overlayFrame(source, options));
  await assert.rejects(renderOverlay(source, options, AbortSignal.abort()), { name: "AbortError" });
});

test("replacement outside the template palette is reported before converting the overlay", () => {
  const ids = Array.from({ length: 31 }, (_, i) => i + 1);
  const template = { colorPaletteMode: "template", templateColorIdxs: ids };
  const source = frame([gray, light]);
  assert.deepEqual(paletteStatus(source, template), { restricted: false, unknown: false, indices: [3, 4] });
  const edited = replaceColor(source, gray, medium);
  const status = paletteStatus(edited, template);
  assert.deepEqual(status, { restricted: true, unknown: false, indices: [32, 4] });
  assert.deepEqual(overlayFrame(edited, template), frame([light, light]));
  assert.deepEqual(overlayFrame(edited, { ...template, templateColorIdxs: status.indices }), edited);
  assert.deepEqual(edited, frame([medium, light]));
  assert.equal(ids.length, 31);
});

test("free, empty template and unknown unlocks do not silently change the source", () => {
  const source = frame([0xf8b277ff, medium, 0xcdc59eff, medium]);
  const free = { colorPaletteMode: "free", templateColorIdxs: [32, 63] };
  assert.deepEqual(paletteStatus(source, free), { restricted: true, unknown: false, indices: [31, 32, 63] });
  const limited = overlayFrame(source, free);
  assert.equal(limited.pixels[0], source.pixels[0]);
  assert.equal(limited.pixels[1], light);
  assert.notEqual(limited.pixels[2], source.pixels[2]);
  for (const colorPaletteMode of ["all", "template", "unlocked", "future"]) {
    const template = { colorPaletteMode, templateColorIdxs: [] };
    const unknown = colorPaletteMode === "unlocked" || colorPaletteMode === "future";
    assert.deepEqual(paletteStatus(source, template), { restricted: false, unknown, indices: [31, 32, 63] });
    const output = overlayFrame(source, template);
    assert.deepEqual(output, source);
    assert.notEqual(output.pixels, source.pixels);
  }
});

test("template color matching ignores duplicate IDs and breaks ties by lower ID", () => {
  const template = { colorPaletteMode: "template", colorMetric: "compuphase", templateColorIdxs: [2, 2, 0, 1] };
  assert.deepEqual(overlayFrame(frame([0x1e1e1eff, light]), template), frame([black, 0x3c3c3cff]));
  const source = frame([medium]);
  assert.deepEqual(overlayFrame(source, { ...template, templateColorIdxs: [0, -1, "2"] }), source);
  assert.deepEqual(overlayFrame(source, { ...template, templateColorIdxs: [999] }), frame([black]));
});

test("alpha 15 makes a gap, alpha 16 is opaque, and guide opacity does not affect counts", () => {
  const source = frame([black, 0xed1c240f, black]);
  const template = { opacity: 0, colorPaletteMode: "template", templateColorIdxs: [1] };
  assert.equal(histogram(source).total, 3);
  assert.equal(gaps(source).count, 0);
  assert.deepEqual(paletteStatus(source, template), { restricted: false, unknown: false, indices: [1] });
  const guide = overlayFrame(source, template);
  assert.deepEqual(guide, frame([black, 0, black]));
  assert.equal(histogram(guide).total, 2);
  assert.equal(gaps(guide).count, 1);
  source.pixels[1] = 0xed1c2410;
  assert.deepEqual(paletteStatus(source, template), { restricted: true, unknown: false, indices: [1, 7] });
  assert.deepEqual(overlayFrame(source), frame([black, 0xed1c24ff, black]));
});

test("all 63 swatches retain RGB at all visible alpha levels with each color metric", () => {
  const pixels = [], expected = [];
  for (const hex of Object.values(palette)) {
    const base = parseInt(hex.slice(1), 16) * 256;
    for (let alpha = 0; alpha < 256; alpha++) {
      pixels.push(alpha ? base + alpha : 0);
      expected.push(alpha < 16 ? 0 : base + 255);
    }
  }
  const source = frame(pixels, 256), target = frame(expected, 256);
  assert.equal(histogram(source).total, 16065);
  assert.equal(histogram(target).total, 15120);
  for (const colorMetric of ["lab", "ciede2000", "compuphase"]) {
    for (const dithering of [false, true])
      assert.deepEqual(overlayFrame(source, { colorMetric, dithering }), target);
  }
});

// Independently measured using Wplace's overlay worker on 2026-12-30.
test("the three matchers preserve their distinct off-palette choices and source ID order", () => {
  const source = frame([0x000055ff, 0x00ff00ff, 0x333333ff, 0xabcdef80, 0x033377ff, black, 0xffffffff]);
  const samples = [
    ["lab", [black, 0x87ff5eff, 0x3c3c3cff, 0x7dc7ffff, 0x4a4284ff], [1, 14, 2, 45, 47, 5]],
    ["ciede2000", [0x4a4284ff, 0x87ff5eff, 0x3c3c3cff, 0x7dc7ffff, 0x28509eff], [47, 14, 2, 45, 18, 1, 5]],
    ["compuphase", [0x333941ff, 0x13e67bff, 0x333941ff, 0xb3b9d1ff, 0x28509eff], [58, 13, 60, 18, 1, 5]],
  ];
  for (const [colorMetric, colors, indices] of samples) {
    assert.deepEqual(overlayFrame(source, { colorMetric }), frame([...colors, black, 0xffffffff]));
    assert.deepEqual(paletteStatus(source, { colorMetric }).indices, indices);
  }
  assert.deepEqual(overlayFrame(source, { colorMetric: "other" }), overlayFrame(source, { colorMetric: "lab" }));
});

test("dithering must run on the entire image before splitting at a tile boundary", () => {
  const source = frame([0x888888ff, 0x888888ff, 0x888888ff]);
  const options = { dithering: true };
  assert.deepEqual(paletteStatus(source, options).indices, [3]);
  const converted = overlayFrame(source, options);
  assert.deepEqual(converted, frame([gray, gray, medium]));
  const last = { x: 11000, y: 200, width: 1, height: 1 };
  assert.equal(overlayFrame(crop(source, last), options).pixels[0], gray);
  assert.equal(crop(converted, last).pixels[0], medium);
  assert.deepEqual(overlayFrame(source, { ...options, colorPaletteMode: "free" }), frame([gray, gray, gray]));
});

test("diffusion carries errors between rows and skips transparent pixels", () => {
  const source = frame([
    0xabcdefff, 0xffaaaaff, 0x787876ff, 0xabcdef80,
    0x964030ff, 0xc8ef3410, 0xaaaaaa0f, 0x555555ff,
  ], 4);
  assert.deepEqual(overlayFrame(source, { dithering: true }), frame([
    0x7dc7ffff, 0xfab6a4ff, gray, 0xb3b9d1ff,
    0x9b5249ff, 0xe8d45fff, 0, 0x3c3c3cff,
  ], 4));
});
