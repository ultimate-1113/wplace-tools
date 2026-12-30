import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { generateRoad } from "../road.js";
import { point } from "../road-geometry.js";
import { route } from "../road-paths.js";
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
  assert.deepEqual([...bytes.subarray(24, 26)], [2, 3]);
  const packed = inflateSync(bytes.subarray(idat + 4, idat + 4 + bytes.readUInt32BE(idat - 4)));
  const packedStride = 1 + Math.ceil(width / 4);
  assert.equal(packed.length, packedStride * height);
  const stride = width + 1;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    assert.equal(packed[y * packedStride], 0);
    for (let x = 0; x < width; x++) {
      const byte = packed[y * packedStride + 1 + (x >> 2)];
      rows[y * stride + 1 + x] = (byte >> (6 - 2 * (x % 4))) & 3;
    }
  }
  const { worldX, worldY } = llzToWorldPixel(bounds.north, bounds.west);
  const left = Math.round(worldX) - origin, top = Math.round(worldY) - origin;
  function pixel(x, y) {
    if (x < left || x >= left + width || y < top || y >= top + height) return 0;
    return rows[(y - top) * stride + 1 + x - left];
  }

  // A filter byte separates consecutive rows, so +/-1 cannot wrap around.
  function componentSizes(roadOnly = false, diagonal = false) {
    const pending = rows.map((v) => roadOnly ? Number(v === 1) : v);
    const sizes = [];
    for (let i = 0; i < pending.length; i++) {
      if (!pending[i]) continue;
      let size = 0;
      const stack = [i];
      while (stack.length) {
        const p = stack.pop();
        if (!pending[p]) continue;
        pending[p] = 0;
        size++;
        stack.push(p - 1, p + 1, p - stride, p + stride);
        if (diagonal) stack.push(p - stride - 1, p - stride + 1, p + stride - 1, p + stride + 1);
      }
      sizes.push(size);
    }
    return sizes;
  }
  const components = (roadOnly) => componentSizes(roadOnly).length;
  return { pixel, components, componentSizes, bounds, rows, image };
}

// Trace the background with four neighbours for thin rings, eight for ramps.
function enclosedSpaces({ rows, image: { width, height } }, diagonal = true) {
  const stride = width + 1;
  const seen = Buffer.from(rows);
  const sizes = [];
  const steps = [-1, 1, -stride, stride];
  if (diagonal) steps.push(-stride - 1, -stride + 1, stride - 1, stride + 1);
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] || i % stride === 0) continue;
    const stack = [i];
    seen[i] = 1;
    let enclosed = true, size = 0;
    while (stack.length) {
      const j = stack.pop();
      size++;
      const x = j % stride;
      if (x === 1 || x === width || j < stride || j >= (height - 1) * stride)
        enclosed = false;
      for (const step of steps) {
        const k = j + step;
        if (seen[k] !== 0 || k % stride === 0) continue;
        seen[k] = 1;
        stack.push(k);
      }
    }
    if (enclosed) sizes.push(size);
  }
  return sizes.sort((a, b) => a - b);
}

test("thin full turns close at every axis, including half-integer parallel radii", () => {
  for (const [radius, spacing] of [[50.5, 0], [8.501, 0], [50, 3], [50.4999, 0], [201.5001, 0]]) {
    for (const overlap of [0, 1]) {
      const p = { kind: "circle", center, radius, spacing, overlap, ...thin };
      const ring = picture(p);
      const r = Math.round(radius + spacing / 2);
      assert.equal(ring.image.width, 2 * r + 1);
      assert.equal(ring.image.height, 2 * r + 1);
      assert.equal(ring.componentSizes(false, true).length, spacing ? 2 : 1);
      assert.equal(enclosedSpaces(ring, false).length, spacing ? 2 : 1);
      for (const d of [-r, r]) {
        assert.equal(ring.pixel(d, 0), 1);
        assert.equal(ring.pixel(0, d), 1);
      }
      const arc = generateRoad({ ...p, kind: "arc", startAngle: 17, endAngle: 17 });
      assert.deepEqual(arc.image, ring.image);
      assert.deepEqual(arc.bounds, ring.bounds);
    }
  }
});

test("thin arcs keep the reflected axis and connect both sides without a full-circle crop", () => {
  for (const [angle, dx, dy] of [[0, 0, -1], [90, 1, 0], [180, 0, 1], [270, -1, 0]]) {
    for (const overlap of [0, 1]) for (const radius of [5.5, 50, 50.5, 50.501]) {
      const p = { kind: "arc", center, radius, overlap, ...thin,
        startAngle: (angle + 315) % 360, endAngle: angle + 45 };
      const arc = picture(p);
      const r = Math.round(radius);
      assert.equal(arc.pixel(dx * r, dy * r), 1);
      assert.equal(arc.componentSizes(false, !overlap).length, 1);
      assert.equal(dx ? arc.image.width : arc.image.height, r - Math.round(radius / Math.SQRT2) + 1);
    }
  }
  const pair = picture({ kind: "arc", center, radius: 50, spacing: 5, ...thin,
    startAngle: 315, endAngle: 45 });
  assert.equal(pair.components(), 2);
  assert.equal(pair.pixel(0, -48), 1);
  assert.equal(pair.pixel(0, -53), 1);
});

test("parallel circles retain centre spacing even when the overlapping borders touch", () => {
  for (const overlap of [0, 1]) {
    const ring = picture({ kind: "circle", center, radius: 50, width: 6, spacing: 7, edge: 1, overlap });
    assert.equal(ring.components(), overlap ? 1 : 2);
    assert.equal(ring.components(true), 2);
  }
});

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

test("a slight tilt keeps a clear gap between minimum-spaced parallel roads", () => {
  for (const vertical of [false, true]) {
    for (const tilt of [-1, 1]) {
      const end = vertical ? at(tilt, 100) : at(100, tilt);
      const p = { kind: "line", start: center, end, width: 6, spacing: 7 };
      const { pixel, components, image, bounds } = picture(p);
      for (let i = 0; i <= 100; i++) {
        const section = Array.from({ length: 21 }, (_, j) =>
          vertical ? pixel(j - 10, i) : pixel(i, j - 10)).join("");
        assert.match(section, /^0*21{4,5}20+21{4,5}20*$/, `section ${i}`);
      }
      assert.equal(components(), 2);
      const reversed = generateRoad({ ...p, start: end, end: center });
      assert.deepEqual(reversed.image, image);
      assert.deepEqual(reversed.bounds, bounds);
      assert.deepEqual(picture({ ...p, kind: "polyline", points: [center, end] }).image, image);
    }
  }
});

test("rounding a diagonal normal cannot reduce the projected spacing below the minimum", () => {
  // The nearest integer normal (-2, 5) spans only 5 + 2 * 22 / 50 rows.
  const p = { kind: "line", start: center, end: at(50, 22), width: 5, spacing: 6 };
  for (const overlap of [0, 1]) assert.equal(picture({ ...p, overlap }).components(), 2);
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

test("shallow sharp miters keep the pair separated through short and opposite turns", () => {
  for (const vertical of [false, true]) for (const sign of [-1, 1]) {
    const pt = (x, y) => vertical ? at(sign * y, x) : at(x, sign * y);
    for (const tail of [[pt(30, 1)], [pt(1, 0), pt(31, 2)], [pt(10, 1), pt(40, 3)]]) {
      const points = [pt(-30, -2), center, ...tail];
      for (const overlap of [0, 1]) for (const edge of [0, 1]) {
        const p = { kind: "polyline", corner: "sharp", points, width: 6, spacing: 7, edge, overlap };
        const { componentSizes, pixel, image, bounds } = picture(p);
        const sizes = componentSizes();
        assert.equal(sizes.length, 2);
        if (tail.length === 1 && !overlap) assert.deepEqual(sizes, [378, 378]);
        const slice = Array.from({ length: 13 }, (_, i) => vertical ? pixel(i - 6, 0) : pixel(0, i - 6));
        assert.equal(slice.join(""), edge ? "2111120211112" : "1111110111111");
        const reverse = generateRoad({ ...p, points: [...points].reverse() });
        assert.deepEqual(reverse.image, image);
        assert.deepEqual(reverse.bounds, bounds);
      }
    }
  }
});

test("collinear sharp segments of unequal length agree on a normal spacing tie", () => {
  const points = [at(-21, -7), center, at(9, 3), at(40, 24)];
  const p = { kind: "polyline", corner: "sharp", points, width: 9, spacing: 10, edge: 0 };
  const forward = picture(p);
  assert.equal(forward.components(), 2);
  const reversed = generateRoad({ ...p, points: [...points].reverse() });
  assert.deepEqual(reversed.image, forward.image);
  assert.deepEqual(reversed.bounds, forward.bounds);
});

test("opposite sharp turns share a short straight without adding their setbacks", () => {
  const points = [at(-50, 0), center, at(0, 8), at(50, 8)];
  const p = { kind: "polyline", corner: "sharp", points, spacing: 12, width: 3 };
  const { pixel, components, image } = picture(p);
  assert.equal(components(), 2);
  for (const d of [-6, 6]) {
    assert.equal(pixel(-40, d), 1);
    assert.equal(pixel(40, 8 + d), 1);
    for (let y = d; y <= 8 + d; y++) assert.equal(pixel(-d, y), 1);
  }
  assert.deepEqual(picture({ ...p, points: [...points].reverse() }).image, image);
  assert.throws(() => generateRoad({ ...p, points: [...points.slice(0, 3), at(-50, 8)] }), /間隔/);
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

test("short parallel bends keep the gap through both endpoints in either direction", () => {
  const params = {
    kind: "polyline", width: 6, spacing: 7, edge: 1, radius: 50, length: 20,
  };
  const contacts = [];
  for (const corner of ["arc", "clothoid"]) {
    for (const overlap of [0, 1]) {
      for (let x = 5; x <= 24; x++) {
        for (let y = -6; y <= 3; y++) {
          const points = [at(-10, 10), center, at(x, y)];
          const p = { ...params, corner, overlap, points };
          const label = `${corner}, overlap=${overlap}, end=(${x},${y})`;
          const { image, bounds, components, pixel } = picture(p);
          const reverse = generateRoad({ ...p, points: [...points].reverse() });
          assert.deepEqual(reverse.bounds, bounds, label);
          assert.deepEqual(reverse.image, image, label);
          assert.equal(components(true), 2, label);
          if (components() !== 2) contacts.push(label);
          if (x === 9 && y === -1) {
            assert.equal(pixel(x, y), 0, label);
            assert.equal(pixel(x, y - 1), 2, label);
            assert.equal(pixel(x, y + 1), 2, label);
            // The tangent ends on column 9. Only the two-pixel cap extends past it.
            assert.equal(pixel(11, 3), 2, label);
            assert.equal(pixel(12, 3), 0, label);
          }
        }
      }
    }
  }
  assert.deepEqual(contacts, []);
});

test("long parallel bends emit only the ends of straight runs and preserve the step", () => {
  for (const vertical of [false, true]) for (const corner of ["arc", "clothoid"]) {
    const pt = (x, y) => vertical ? at(y, x) : at(x, y);
    const points = [pt(-15000, 0), center, pt(15000, 1)];
    const p = { kind: "polyline", points, corner, radius: 50, width: 5, spacing: 8 };
    for (const order of [points, [...points].reverse()]) {
      const paths = [];
      route({ ...p, points: order }, p.spacing / 2, () => {
        const path = [];
        paths.push(path);
        return (x, y, axis) => {
          assert.equal(axis, vertical);
          path.push(vertical ? [y - origin, x - origin] : [x - origin, y - origin]);
        };
      });
      if (order !== points) paths.reverse().forEach(path => path.reverse());
      const [lo, hi] = vertical ? [1, 0] : [0, 1];
      assert.deepEqual(paths[lo], [[-15000, -4], [7500, -4], [7501, -3], [15000, -3]]);
      assert.deepEqual(paths[hi], [[-15000, 4], [7499, 4], [7500, 5], [15000, 5]]);
    }
    assert.throws(() => generateRoad({ ...p, points: [pt(-16000, 0), center, pt(16000, 1)] }), /作図区間/);
  }
});

test("parallel arcs interpolate only straight tangents when changing major axis", () => {
  const points = [at(-39, -12), center, at(12, -25)];
  for (const overlap of [0, 1]) {
    const p = { kind: "polyline", corner: "arc", radius: 50, width: 7, spacing: 8, overlap, points };
    const forward = picture(p);
    const reverse = picture({ ...p, points: [...points].reverse() });
    assert.equal(forward.components(), 2);
    assert.deepEqual(reverse.bounds, forward.bounds);
    assert.deepEqual(reverse.rows, forward.rows);
  }
});

test("tight parallel arcs paint a one-point inner path without bridging the gap", () => {
  for (const [width, u, v, h, y, inner, outer] of [
    [5, 2, 4, 7, -8, 13, [83, 93]],
    [4, 2, 3, 5, -6, 8, [50, 55]],
  ]) {
    const points = [at(-u, -h), center, at(v, -h)];
    for (const overlap of [0, 1]) {
      const p = { kind: "polyline", corner: "arc", points, radius: 50, width,
        spacing: width + 1, edge: 1, overlap };
      const { componentSizes, pixel, image, bounds } = picture(p);
      assert.deepEqual(componentSizes(), [inner, outer[overlap]]);
      assert.equal(pixel(1, y), 1);
      assert.equal(pixel(1, y - Math.floor((width - 1) / 2)), 2);
      assert.equal(pixel(1 - Math.floor(width / 2), y), 2);
      assert.equal(pixel(1 + Math.floor((width - 1) / 2), y), 2);
      assert.equal(pixel(-width, 1 - h), 1);
      assert.equal(pixel(2 * v - 1, 1 - h), 1);
      const reverse = generateRoad({ ...p, points: [...points].reverse() });
      assert.deepEqual(reverse.image, image);
      assert.deepEqual(reverse.bounds, bounds);
    }
  }
});

test("parallel bends changing outer side keep every pixel on reversal", () => {
  const points = [at(-21, -26), at(-10, -24), center, at(5, -21)];
  for (const overlap of [0, 1]) {
    const p = { kind: "polyline", corner: "arc", points, radius: 15, width: 10,
      spacing: 12, edge: 1, overlap };
    const forward = picture(p);
    const reverse = picture({ ...p, points: [...points].reverse() });
    assert.equal(forward.components(), 2);
    assert.deepEqual(reverse.bounds, forward.bounds);
    assert.deepEqual(reverse.rows, forward.rows);
  }
});

test("steep parallel curves preserve the gap on the long exit tangent", () => {
  const points = [at(5, 33), center, at(4, -34)];
  const p = {
    kind: "polyline", corner: "arc", points, radius: 45, width: 6, spacing: 7, edge: 0, overlap: 1,
  };
  const forward = picture(p);
  assert.equal(forward.components(), 2);
  assert.deepEqual(forward.image, picture({ ...p, points: [...points].reverse() }).image);
});

test("parallel strokes include the last integer row or column up to tangency", () => {
  for (const [corner, width, radius, a, b] of [
    ["arc", 4, 25, [2, -15], [-3, 24]],
    ["clothoid", 2, 25, [47, 6], [-32, 6]],
    ["arc", 2, 71, [-29, 4], [9, 20]],
    ["clothoid", 10, 71, [2, -27], [-2, 28]],
    ["arc", 4, 33, [-43, -5], [60, 7]],
    ["clothoid", 4, 63, [11, 13], [-34, 4]],
  ]) {
    const points = [at(...a), center, at(...b)];
    const p = {
      kind: "polyline", points, corner, radius, length: 8, width, spacing: width + 1, edge: 0, overlap: 1,
    };
    const forward = picture(p);
    assert.equal(forward.components(), 2, `${corner} from ${a} to ${b}`);
    assert.deepEqual(forward.image, picture({ ...p, points: [...points].reverse() }).image);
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

test("rotation moves only the arms of a roundabout", () => {
  const p = { kind: "roundabout", center, radius: 50, arms: 4 };
  const base = picture(p);
  for (const rotation of [90, 180, 270, 360]) {
    const rotated = picture({ ...p, rotation });
    assert.deepEqual(rotated.bounds, base.bounds);
    assert.deepEqual(rotated.image, base.image);
  }
  const diagonal = picture({ ...p, rotation: 45 });
  assert.equal(diagonal.pixel(0, -90), 0);
  assert.equal(diagonal.pixel(60, -60), 1);
  for (let y = -53; y <= 53; y++) {
    for (let x = -53; x <= 53; x++) {
      if (Math.min(Math.abs(x), Math.abs(y), Math.abs(Math.abs(x) - Math.abs(y))) > 5)
        assert.equal(diagonal.pixel(x, y), base.pixel(x, y), `ring at ${x},${y}`);
    }
  }
});

test("clothoids reach the exact final row or column at tile and world boundaries", () => {
  for (const last of [1000, 0, 1, 999, 1001, 4000, origin, SCALE - 1]) {
    for (const swap of [false, true]) {
      const pt = (x, y) => swap ? { x: y, y: x } : { x, y };
      const first = last + (last > origin ? -731 : 731);
      const a = pt(first, origin + 8), b = pt(last, origin);
      for (const [start, end] of [[a, b], [b, a]]) {
        const { pixel, image } = picture({
          kind: "clothoid", start, intersection: pt(first, origin), end, radius: 3, length: 2, ...thin,
        });
        assert.equal(swap ? image.height : image.width, 732);
        for (const { x, y } of [a, b]) assert.equal(pixel(x - origin, y - origin), 1);
      }
    }
  }
});

test("exact diagonal clothoid tangents keep their width, borders and caps on reversal and translation", () => {
  for (const sign of [1, -1]) for (const width of [5, 6]) for (const overlap of [0, 1]) {
    const p = { kind: "clothoid", start: at(-25, -25 * sign), intersection: center,
      end: at(10, 40 * sign), radius: 10, length: 2, width, edge: 1, overlap };
    const { pixel, image, rows } = picture(p);
    if (width === 6 && sign === 1 && !overlap) assert.equal(rows.filter(Boolean).length, 411);
    assert.equal(pixel(-25, -25 * sign), 1);
    assert.equal(pixel(10, 40 * sign), 1);
    for (let x = -20; x <= -10; x++) {
      const section = Array.from({ length: 13 }, (_, j) => pixel(x, sign * x + j - 6)).join("");
      const first = 6 - Math.floor(width / 2) - (sign > 0 ? overlap : 0);
      assert.equal(section, ("0".repeat(first) + "2" + "1".repeat(width - 2 + overlap) + "2").padEnd(13, "0"));
    }
    for (const o of [1000, origin, 2 ** 20]) {
      const start = { x: o - 25, y: o - 25 * sign }, end = { x: o + 10, y: o + 40 * sign };
      const moved = { ...p, start, intersection: { x: o, y: o }, end };
      const forward = generateRoad(moved);
      const reverse = generateRoad({ ...moved, start: end, end: start });
      assert.deepEqual(forward.image, image);
      assert.deepEqual(reverse.image, image);
      assert.deepEqual(reverse.bounds, forward.bounds);
    }
  }
});

test("a diagonal tangent cannot change width on translation even when both directions agree", () => {
  for (const [ax, ay, bx, by] of [[25, -25, -24, 40], [-34, 34, 10, -40]]) {
    for (const width of [2, 4, 6, 8]) {
      const params = o => ({
        kind: "clothoid", radius: 10, length: 2, width, edge: 1, overlap: 0,
        start: { x: o + ax, y: o + ay }, intersection: { x: o, y: o },
        end: { x: o + bx, y: o + by },
      });
      const expected = generateRoad(params(origin)).image;
      const moved = params(4096);
      assert.deepEqual(generateRoad(moved).image, expected);
      assert.deepEqual(generateRoad({ ...moved, start: moved.end, end: moved.start }).image, expected);
    }
  }
});

test("clothoids use the steep tangent for diagonal steps of even widths", () => {
  for (const sign of [1, -1]) for (const width of [6, 5]) for (const overlap of [1, 0]) {
    const p = { kind: "clothoid", start: at(-40, 0), intersection: center, end: at(30, sign * 40),
      radius: 10, length: 2, width, edge: 1, overlap };
    const { pixel, image } = picture(p);
    for (let y = 18; y <= 30; y++) {
      const section = Array.from({ length: 32 }, (_, x) => pixel(x, y * sign)).join("");
      assert.match(section, new RegExp(`^0*21{${width - 2},${width - 2 + overlap}}20*$`), `y=${y * sign}`);
      if (width === 6 && y === 20) assert.equal(section.replaceAll("0", "").length, width + overlap);
    }
    assert.deepEqual(generateRoad({ ...p, start: p.end, end: p.start }).image, image);
  }
  const p = { kind: "clothoid", start: at(-40, -2), intersection: center, end: at(34, 40),
    radius: 10, length: 0.5, width: 6, edge: 1 };
  assert.deepEqual(generateRoad(p).image, generateRoad({ ...p, start: p.end, end: p.start }).image);
});

test("a single clothoid keeps its full width and both edges along sloping tangents", () => {
  const p = {
    kind: "clothoid", start: at(-200, 50), intersection: center, end: at(50, 200),
    radius: 50, length: 20, width: 5, edge: 1, overlap: 1,
  };
  for (const reverse of [false, true]) {
    const { pixel } = picture(reverse ? { ...p, start: p.end, end: p.start } : p);
    for (let i = 80; i < 180; i++) {
      for (const section of [
        Array.from({ length: 60 }, (_, x) => pixel(x, i)),
        Array.from({ length: 60 }, (_, y) => pixel(-i, y)),
      ]) {
        assert.match(section.join(""), /^0*21{3,4}20*$/, `tangent at ${i}`);
      }
    }
  }
});

test("a single clothoid crossing 45 degrees keeps both edges and reverses exactly", () => {
  for (const sign of [-1, 1]) {
    for (const overlap of [0, 1]) {
      const p = {
        kind: "clothoid", start: at(-30, -29 * sign), intersection: center,
        end: at(29, 30 * sign), radius: 100, length: 2, width: 6, edge: 1, overlap,
      };
      const { image, bounds, pixel } = picture(p);
      for (let x = -2; x <= 2; x++) {
        const section = Array.from({ length: 17 }, (_, i) => pixel(x, i - 8)).join("");
        assert.match(section, overlap ? /^0*21111120*$/ : /^0*2111120*$/, `column ${x}`);
      }
      const reverse = generateRoad({ ...p, start: p.end, end: p.start });
      assert.deepEqual(reverse.bounds, bounds);
      assert.deepEqual(reverse.image, image);
    }
  }
});

test("a broad shallow clothoid does not duplicate edge pixels along a diagonal", () => {
  for (const overlap of [0, 1]) {
    const p = {
      kind: "clothoid", start: at(-200, -199), intersection: center, end: at(199, 200),
      radius: 10000, length: 10, width: 12, edge: 1, overlap,
    };
    const { pixel, image } = picture(p);
    for (let x = -2; x <= 2; x++) {
      const section = Array.from({ length: 31 }, (_, i) => pixel(x, i - 15)).join("");
      assert.equal(section.replace(/^0+|0+$/g, ""), "2" + "1".repeat(10 + overlap) + "2");
    }
    assert.deepEqual(image, picture({ ...p, start: p.end, end: p.start }).image);
  }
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

test("even a single transparent pixel can be an intended trumpet loop", () => {
  const { pixel } = picture({
    kind: "trumpet", center, radius: 4, armLength: 50, width: 5, edge: 1, overlap: 1, rotation: 2,
  });
  for (const x of [-3, 3]) {
    assert.equal(pixel(x, 3), 0);
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1])
      if (dx || dy) assert.notEqual(pixel(x + dx, 3 + dy), 0);
  }
});

test("compact trumpet loops are not sealed from an adjacent arm", () => {
  for (const rotation of [5, 96, 97, 98, 99, 100, 155, 175, 265, 275]) {
    const result = picture({ kind: "trumpet", center, radius: 3, width: 2, edge: 0, armLength: 50, rotation });
    assert.equal(enclosedSpaces(result).length, 4, `rotation ${rotation}`);
    if (rotation === 97) assert.equal(result.rows.filter(Boolean).length, 493);
  }
});

test("tiny trumpets protect single-pixel central spaces but still seal outer merges", () => {
  const p = { kind: "trumpet", center, radius: 2.5, width: 2, edge: 0, armLength: 50 };
  for (const rotation of [11, 71, 72, 73, 74, 100, 101, 123, 169, 170, 199, 200, 201,
    202, 203, 204, 205, 206, 289, 290, 291, 292, 293, 294, 295, 296]) {
    const result = picture({ ...p, rotation });
    assert.equal(enclosedSpaces(result).length, 4, `rotation ${rotation}`);
    if (rotation === 100) {
      assert.equal(result.pixel(-1, -3), 0);
      assert.equal(result.rows.filter(Boolean).length, 460);
    }
  }
  for (const [rotation, x, y] of [[76, -1, -7], [162, 0, -4]])
    assert.equal(picture({ ...p, rotation }).pixel(x, y), 1);
});

test("rotated cloverleaf seals isolated bypass pixels without changing the eight loops", () => {
  const result = picture({ kind: "cloverleaf", center, radius: 25, width: 5, edge: 1,
    armLength: 50, rotation: 30 });
  for (const [x, y] of [[63, -104], [-104, -63], [105, 63], [-63, 105]])
    assert.equal(result.pixel(x, y), 2);
  assert.deepEqual(enclosedSpaces(result), [1700, 1708, 1711, 1718, 2312, 2337, 2353, 2378]);
  assert.equal(result.rows.filter(Boolean).length, 9966);
  const straight = picture({ kind: "cloverleaf", center, radius: 25, width: 5, edge: 1,
    armLength: 50, rotation: 0 });
  assert.deepEqual(enclosedSpaces(straight), [1704, 1704, 1710, 1710, 2325, 2325, 2352, 2352]);
  assert.equal(straight.rows.filter(Boolean).length, 10015);
});

test("long rotated trumpet arms keep their caps and original painted area", () => {
  const { image, rows, pixel } = picture({ kind: "trumpet", center, radius: 12, width: 5,
    armLength: 1350, rotation: 45 });
  assert.deepEqual([image.width, image.height], [1983, 1983]);
  assert.equal(rows.filter(Boolean).length, 18837);
  for (const [x, y] of [[-989, -989], [989, 989], [-989, 989]]) assert.equal(pixel(x, y), 1);
  assert.equal(pixel(989, -989), 0);
});

test("rotated trumpet merges leave only the four intended enclosed spaces", () => {
  for (const rotation of [0, 2, 15, 29, 30, 90]) {
    const result = picture({
      kind: "trumpet", center, radius: 50, armLength: 50, width: 5, edge: 1, overlap: 1, rotation,
    });
    assert.equal(enclosedSpaces(result).length, 4, `rotation ${rotation}`);
    assert.equal(result.components(true), 1);
    if (rotation === 2) {
      assert.equal(result.rows.filter(Boolean).length, 8664);
      for (let x = -155; x <= -153; x++) assert.equal(result.pixel(x, -3), 2);
    }
  }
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
  const params = { kind: "line", start: center, end: at(5, 0), width: 1 };
  await self.onmessage({ data: { params } });
  await self.onmessage({ data: { params: { kind: "polyline", points: [] } } });
  assert.equal(messages.length, 2);
  assert.deepEqual(parseTemplate(messages[0].text), messages[0].template);
  assert.ok(messages[0].template.id);
  assert.equal(messages[0].paintedPx, 6);
  assert.deepEqual(Object.keys(messages[1]), ["error"]);
  assert.match(messages[1].error, /地点URL/);
});
