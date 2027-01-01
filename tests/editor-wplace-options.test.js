import test from "node:test";
import assert from "node:assert/strict";
import { beginStroke, drawLine, merge } from "../editor-core.js";

const black = 0x000000ff, red = 0xff0000ff;
const wplace = { wplaceLine: true }, studio = { studioAlpha: true };
const origin = { x: 0, y: 0 };

function frame(width, pixels) {
  return { x: 100, y: 200, width, height: pixels.length / width, pixels: Uint32Array.from(pixels) };
}

test("Wplace strokes choose the other midpoint on reversal, only when enabled", () => {
  const end = { x: 2, y: 1 };
  for (const options of [undefined, { wplaceLine: false }, wplace]) {
    const image = frame(3, [0, 0, 0, 0, 0, 0]);
    const stroke = beginStroke(image, black, "none", options);
    stroke.draw(origin, end);
    assert.deepEqual([...image.pixels], [black, 0, 0, 0, black, black]);
    stroke.draw(end, origin);
    const extra = options?.wplaceLine ? black : 0;
    assert.deepEqual([...image.pixels], [black, extra, 0, 0, black, black]);
    assert.equal(stroke.finish().changes.length, extra ? 8 : 6);
  }
});

test("Wplace interpolation matches the recorded 4,224 single-segment cases", () => {
  const image = frame(65, new Uint32Array(65 * 65));
  const start = { x: 32, y: 32 };
  let differences = 0;
  for (let dx = -32; dx <= 32; dx++) {
    for (let dy = -32; dy <= 32; dy++) {
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      if (!steps) continue;
      const end = { x: start.x + dx, y: start.y + dy };
      const trace = options => {
        const cells = [];
        image.pixels.fill(0);
        drawLine(image, start, end, black, "none", i => cells.push(i), options);
        return cells;
      };
      const actual = trace(wplace), legacy = trace();
      assert.equal(actual.length, steps + 1);
      assert.equal(legacy.length, steps + 1);
      for (let i = 0; i <= steps; i++) {
        // At a half cell, round the distance first, then apply the direction.
        const x = start.x + Math.sign(dx) * Math.round(Math.abs(dx) * i / steps);
        const y = start.y + Math.sign(dy) * Math.round(Math.abs(dy) * i / steps);
        assert.equal(actual[i], y * image.width + x);
      }
      if (actual.some((cell, i) => cell !== legacy[i])) differences++;
    }
  }
  assert.equal(differences, 744);
});

test("Wplace line previews preserve symmetry, eraser, reset and input bounds", () => {
  const image = frame(3, Array(9).fill(black));
  const stroke = beginStroke(image, 0, "x", wplace);
  stroke.draw({ x: 2, y: 1 }, origin);
  assert.deepEqual([...image.pixels], [0, 0, 0, 0, black, 0, black, black, black]);
  stroke.reset();
  assert.deepEqual([...image.pixels], Array(9).fill(black));
  assert.equal(stroke.finish(), undefined);
  stroke.draw({ x: -1, y: 0 }, origin);
  assert.equal(stroke.finish(), undefined);
  stroke.draw(origin, origin);
  assert.deepEqual([...image.pixels], [0, black, 0, black, black, black, black, black, black]);
});

test("Studio alpha skips 15 and 127, makes 128 opaque, and leaves default RGBA untouched", () => {
  const base = frame(4, [black, black, black, black]);
  const layer = frame(4, [0, 0xff00000f, 0xff00007f, 0xff000080]);
  const expected = frame(4, [black, 0xff00000f, 0xff00007f, 0xff000080]);
  assert.deepEqual(merge(base, layer, origin, false, studio), frame(4, [black, black, black, red]));
  assert.deepEqual(merge(base, layer, origin), expected);
  assert.deepEqual(merge(base, layer, origin, false, { studioAlpha: false }), expected);
  assert.deepEqual(layer, frame(4, [0, 0xff00000f, 0xff00007f, 0xff000080]));
  assert.deepEqual(base, frame(4, [black, black, black, black]));
});

test("Studio alpha thresholds both frames before stacking, including non-overlapping cells", () => {
  const base = frame(3, [0x0000007f, 0x00000080, 0x00000001]);
  const layer = frame(3, [0xff000080, red, red]);
  const offset = { x: -1, y: 0 };
  const below = merge(base, layer, offset, true, studio);
  assert.deepEqual(below, { ...frame(4, [red, red, black, 0]), x: 99 });
  assert.deepEqual(merge(base, layer, offset, false, studio),
    { ...frame(4, [red, red, red, 0]), x: 99 });
  assert.deepEqual(merge(base, layer, offset, true),
    { ...frame(4, [0xff000080, 0x0000007f, 0x00000080, 0x00000001]), x: 99 });
});
