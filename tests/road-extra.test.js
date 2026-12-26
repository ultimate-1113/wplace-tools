import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { generateRoad } from "../road.js";
import { point } from "../road-geometry.js";
import { parseTemplate } from "../template.js";
import { SCALE, llzToWorldPixel, toWplaceURL, worldToLatLng } from "../utils.js";

const origin = SCALE / 2;
const at = (x, y) => toWplaceURL(origin + x + 0.75, origin + y + 0.75);
const center = at(0, 0);
const thin = { width: 1, edge: 0 };

function picture(params) {
  const template = generateRoad(params);
  const { image, bounds } = parseTemplate(JSON.stringify(template));
  const { width, height, dataUrl } = image;
  const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
  const idat = bytes.indexOf("IDAT");
  const rows = inflateSync(bytes.subarray(idat + 4, idat + 4 + bytes.readUInt32BE(idat - 4)));
  const stride = width + 1;
  assert.equal(rows.length, stride * height);
  for (let y = 0; y < height; y++) assert.equal(rows[y * stride], 0);
  const { worldX, worldY } = llzToWorldPixel(bounds.north, bounds.west);
  const left = Math.round(worldX) - origin, top = Math.round(worldY) - origin;
  function pixel(x, y) {
    if (x < left || x >= left + width || y < top || y >= top + height) return 0;
    return rows[(y - top) * stride + 1 + x - left];
  }

  // A filter byte separates consecutive rows, so +/-1 cannot wrap around.
  function components(roadOnly = false) {
    const pending = rows.map((v) => roadOnly ? Number(v === 1) : v);
    let count = 0;
    for (let i = 0; i < pending.length; i++) {
      if (!pending[i]) continue;
      count++;
      const stack = [i];
      while (stack.length) {
        const p = stack.pop();
        if (!pending[p]) continue;
        pending[p] = 0;
        stack.push(p - 1, p + 1, p - stride, p + stride);
      }
    }
    return count;
  }
  return { pixel, components, bounds, rows, image };
}

test("point copies validated world pixels and still floors URL coordinates", () => {
  for (const p of [{ x: 0, y: SCALE - 1 }, { x: SCALE - 1, y: 0 }]) {
    const copy = point(p);
    assert.deepEqual(copy, p);
    assert.notEqual(copy, p);
  }
  for (const v of [-1, SCALE, 1.5, NaN, Infinity, "5", null, undefined]) {
    assert.throws(() => point({ x: v, y: 0 }));
    assert.throws(() => point({ x: 0, y: v }));
  }
  const start = at(-19, 3), end = at(7, -11);
  assert.deepEqual(point(start), { x: origin - 19, y: origin + 3 });
  const p = { kind: "line", start, end, width: 6, spacing: 13 };
  const url = generateRoad(p);
  const pixels = generateRoad({ ...p, start: point(start), end: point(end) });
  assert.deepEqual(pixels.image, url.image);
  assert.deepEqual(pixels.bounds, url.bounds);
});

test("line floors URL coordinates and includes both endpoints in either direction", () => {
  const p = { kind: "line", start: at(-5, 2), end: at(10, 2), ...thin };
  const { image, bounds, pixel } = picture(p);
  assert.equal(image.width, 16);
  assert.equal(image.height, 1);
  for (let x = -5; x <= 10; x++) assert.equal(pixel(x, 2), 1);
  const nw = worldToLatLng(origin - 5, origin + 2);
  const se = worldToLatLng(origin + 11, origin + 3);
  assert.deepEqual(bounds, { north: nw.lat, south: se.lat, west: nw.lng, east: se.lng });
  assert.deepEqual(generateRoad({ ...p, start: p.end, end: p.start }).image, image);
  const diagonal = { ...p, start: center, end: at(-8, 8) };
  assert.equal(picture(diagonal).components(), 1);
  assert.equal(picture({ ...diagonal, overlap: 0 }).rows.filter(Boolean).length, 9);
});

test("parallel lines use centre spacing and keep even widths and borders", () => {
  const p = { kind: "line", start: center, end: at(0, 20), width: 4, spacing: 9 };
  const { pixel, image, components } = picture(p);
  assert.equal(image.width, 13);
  assert.deepEqual(Array.from({ length: 13 }, (_, i) => pixel(i - 6, 10)),
    [2, 1, 1, 2, 0, 0, 0, 0, 0, 2, 1, 1, 2]);
  assert.equal(components(), 2);
  assert.ok(!picture({ ...p, edge: 2 }).rows.includes(1));
});

test("diagonal cross-sections have exactly width + overlap pixels", () => {
  for (const width of [1, 2, 3, 4, 5, 6]) {
    for (const overlap of [0, 1]) {
      for (const sign of [-1, 1]) {
        const { pixel } = picture({
          kind: "line", start: center, end: at(20, sign * 20), width, edge: 0, overlap,
        });
        const section = Array.from({ length: 21 }, (_, y) => pixel(10, sign * y));
        assert.equal(section.filter(Boolean).length, width + overlap);
      }
    }
  }
});

test("a right angle keeps exact Manhattan borders across row bands", () => {
  const points = [at(-140, 0), center, at(0, 160)];
  for (const [width, edge] of [[2, 1], [5, 0], [66, 33], [127, 3], [128, 4]]) {
    const { image, rows } = picture({ kind: "polyline", points, corner: "sharp", width, edge });
    assert.equal(image.width, 140 + width);
    assert.equal(image.height, 160 + width);
    const half = Math.floor(width / 2), reach = Math.floor((width - 1) / 2);
    const extra = width % 2 === 0 ? 1 : 0;
    for (let j = 0; j < image.height; j++) {
      const y = j - half;
      const expected = Buffer.alloc(image.width);
      for (let i = 0; i < image.width; i++) {
        const x = i - half - 140;
        // Distance to the union of the horizontal and vertical seed strips.
        const horizontal = Math.max(-140 - x, 0, x) + Math.max(-extra - y, 0, y);
        const vertical = Math.max(-extra - x, 0, x) + Math.max(-y, 0, y - 160);
        const d = Math.min(horizontal, vertical);
        expected[i] = d > reach ? 0 : d > reach - edge ? 2 : 1;
      }
      const start = j * (image.width + 1) + 1;
      assert.deepEqual(rows.subarray(start, start + image.width), expected, `width ${width}, y ${y}`);
    }
  }
});

test("the last world row is valid after flooring but the stroke cannot cross it", () => {
  const p = { kind: "line", start: at(0, origin - 1), end: at(4, origin - 1) };
  const { image, bounds } = picture({ ...p, ...thin });
  assert.equal(image.height, 1);
  assert.equal(bounds.south, worldToLatLng(0, SCALE).lat);
  assert.throws(() => generateRoad(p), /世界/);
  assert.throws(() => generateRoad({ ...p, start: at(0, origin) }), /緯度/);
});

test("neighbouring bends fit a shared tangent, with sharp, circular or spiral joins", () => {
  const points = [at(-30, 0), center, at(0, 18), at(30, 18)];
  const p = { kind: "polyline", points, radius: 80, ...thin };
  const sharp = picture({ ...p, corner: "sharp" });
  const rounded = picture(p);
  const eased = picture({ ...p, corner: "clothoid", length: 60 });
  for (const result of [sharp, rounded, eased]) {
    assert.equal(result.components(), 1);
    assert.equal(result.pixel(-30, 0), 1);
    assert.equal(result.pixel(30, 18), 1);
  }
  assert.equal(sharp.pixel(0, 0), 1);
  assert.equal(rounded.pixel(0, 0), 0);
  assert.equal(eased.pixel(0, 0), 0);
  assert.deepEqual(rounded.image, picture({ ...p, radius: 9 }).image);
  assert.notDeepEqual(rounded.image, eased.image);
});

test("parallel paths follow the normals on straights and around corners", () => {
  const points = [at(-60, 0), center, at(0, 60)];
  const p = { radius: 25, length: 12, width: 3, spacing: 12 };
  for (const corner of ["sharp", "arc", "clothoid"]) {
    const { components, pixel } = picture({ ...p, kind: "polyline", points, corner });
    assert.equal(components(), 2);
    assert.equal(components(true), 2);
    for (const d of [-6, 6]) {
      assert.equal(pixel(-50, d), 1);
      assert.equal(pixel(d, 50), 1);
    }
  }
  assert.equal(picture({ ...p, kind: "clothoid", start: points[0],
    intersection: center, end: points[2] }).components(), 2);
  for (const kind of ["circle", "arc"]) {
    const { pixel } = picture({ ...p, kind, center, startAngle: 270, endAngle: 90 });
    assert.equal(pixel(0, -19), 1);
    assert.equal(pixel(0, -25), 0);
    assert.equal(pixel(0, -31), 1);
  }
});

test("roundabout has an open centre, adjustable arms and clockwise rotation", () => {
  const p = { kind: "roundabout", center, radius: 20, armLength: 12, width: 3 };
  const ring = picture(p);
  assert.equal(ring.components(true), 1);
  assert.equal(ring.pixel(0, 0), 0);
  assert.equal(ring.pixel(0, 32), 1);
  assert.equal(ring.pixel(-32, 0), 1);
  assert.equal(ring.image.width, 67);
  const three = picture({ ...p, arms: 3, rotation: 90 });
  assert.equal(three.components(true), 1);
  assert.equal(three.pixel(32, 0), 1);
  assert.equal(three.pixel(0, 32), 0);
  assert.equal(three.pixel(-16, -28), 1);
});

test("cloverleaf and trumpet ramps join the main roads without crossing borders", () => {
  const p = { center, radius: 12, armLength: 15, width: 3 };
  const clover = picture({ ...p, kind: "cloverleaf" });
  assert.equal(clover.components(true), 1);
  assert.equal(clover.pixel(0, 0), 1);
  for (const x of [-12, 12]) for (const y of [-12, 12]) {
    assert.equal(clover.pixel(x, y), 0);
    assert.equal(clover.pixel(x, 2 * y), 1);
  }
  const trumpet = picture({ ...p, kind: "trumpet" });
  assert.equal(trumpet.components(true), 1);
  assert.equal(trumpet.pixel(12, -12), 0);
  assert.equal(trumpet.pixel(12, -24), 1);
  assert.equal(trumpet.pixel(0, 63), 1);
  assert.equal(trumpet.pixel(0, -63), 0);
  const rotated = picture({ ...p, kind: "trumpet", rotation: 90 });
  assert.equal(rotated.image.width, trumpet.image.height);
  assert.equal(rotated.pixel(-63, 0), 1);
});

test("reject invalid points, spacing, junction dimensions and oversized output", () => {
  const line = { kind: "line", start: center, end: at(10, 0) };
  const path = { kind: "polyline", points: [center, line.end, at(10, 10)] };
  const ring = { kind: "roundabout", center, radius: 10 };
  for (const points of [null, [center], Array(129).fill(center), [center, "bad"],
    [center, center], [center, line.end, center]])
    assert.throws(() => generateRoad({ ...path, points }));
  for (const spacing of [-1, 1, 5, 8.5, Infinity])
    assert.throws(() => generateRoad({ ...line, spacing }), /間隔/);
  assert.throws(() => generateRoad({ ...path, radius: 3, spacing: 10 }), /間隔/);
  assert.throws(() => generateRoad({ ...path, corner: "unknown" }), /折れ点/);
  assert.throws(() => generateRoad({ ...path, corner: "clothoid", length: 0 }), /緩和/);
  for (const invalid of [{ arms: 2 }, { arms: 3.5 }, { arms: 9 }, { rotation: -1 },
    { radius: 2 }, { armLength: 0 }, { spacing: 10 }])
    assert.throws(() => generateRoad({ ...ring, ...invalid }));
  assert.throws(() => generateRoad({ ...line, end: at(32001, 0) }), /作図区間/);
  assert.throws(() => generateRoad({ ...line, end: at(2100, 2100) }), /範囲/);
  assert.throws(() => generateRoad({ ...ring, center: at(2 - origin, 0) }), /世界/);
});

test("worker posts matching text and template, then only an error on failure", async (t) => {
  const messages = [];
  globalThis.self = { postMessage: (value) => messages.push(value) };
  t.after(() => { delete globalThis.self; });
  await import("../road-worker.js");
  self.onmessage({ data: { kind: "line", start: center, end: at(5, 0) } });
  self.onmessage({ data: { kind: "polyline", points: [] } });
  assert.equal(messages.length, 2);
  assert.deepEqual(parseTemplate(messages[0].text), messages[0].template);
  assert.deepEqual(Object.keys(messages[1]), ["error"]);
  assert.match(messages[1].error, /地点URL/);
});
