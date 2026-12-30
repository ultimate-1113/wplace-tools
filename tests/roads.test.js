import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { generateRoad, generateRoadWithStats } from "../road.js";
import { parseTemplate, LIMIT } from "../template.js";
import {
  planPolylineWorld,
  buildDebugText,
  toWplaceURL,
  worldToLatLng,
  SCALE,
} from "../utils.js";
const center = "https://wplace.live/?lat=0&lng=0";
const origin = SCALE / 2;
const at = (x, y) => toWplaceURL(origin + x + 0.5, origin + y + 0.5);

function decode({ dataUrl, width, height }) {
  const b = Buffer.from(dataUrl.split(",")[1], "base64");
  assert.equal(b.readUInt32BE(16), width);
  assert.equal(b.readUInt32BE(20), height);
  assert.deepEqual([...b.subarray(24, 26)], [2, 3]);
  const chunks = new Map();
  for (let i = 8; i < b.length; ) {
    const len = b.readUInt32BE(i);
    const type = b.toString("ascii", i + 4, i + 8);
    chunks.set(type, b.subarray(i + 8, i + 8 + len));
    i += len + 12;
  }
  assert.deepEqual([...chunks.get("tRNS")], [0]);
  const packed = inflateSync(chunks.get("IDAT"));
  const stride = 1 + Math.ceil(width / 4);
  assert.equal(packed.length, stride * height);
  const rows = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    assert.equal(packed[y * stride], 0);
    const start = y * (width + 1) + 1;
    for (let x = 0; x < (stride - 1) * 4; x++) {
      const byte = packed[y * stride + 1 + (x >> 2)];
      const index = (byte >> (6 - 2 * (x % 4))) & 3;
      if (x < width) rows[start + x] = index;
      else assert.equal(index, 0, "nonzero row padding");
    }
  }
  return { rows, palette: chunks.get("PLTE").toString("hex") };
}

// Reference pixels before compression: transparent (.), road (#), edge (+).
function checkPixels(params, x, y, expected) {
  const { image, bounds } = generateRoad(params);
  const { width, height } = image;
  assert.equal(width, expected[0].length);
  assert.equal(height, expected.length);
  const nw = worldToLatLng(origin + x, origin + y);
  const se = worldToLatLng(origin + x + width, origin + y + height);
  assert.deepEqual(bounds, {
    north: nw.lat,
    west: nw.lng,
    south: se.lat,
    east: se.lng,
  });
  const { rows, palette } = decode(image);
  for (let i = 0; i < height; i++) {
    const offset = i * (width + 1);
    assert.equal(rows[offset], 0);
    assert.deepEqual(
      [...rows.subarray(offset + 1, offset + width + 1)],
      [...expected[i]].map((c) => ".#+".indexOf(c)),
      `row ${i}`,
    );
  }
  return palette;
}

test("vertical and identical endpoints", () => {
  for (const y of [12, 0]) {
    const p = planPolylineWorld({ x: 0, y: 0 }, { x: 0, y });
    assert.equal(p.bend, null);
    assert.equal(p.polylineLocal[1].y, y);
    assert.match(buildDebugText(p), /—/);
  }
});
test("native indexed PNG and exact UTF-8 limit", () => {
  const t = generateRoad({ kind: "circle", center, radius: 20 });
  const { rows, palette } = decode(t.image);
  assert.equal(t.image.width, 45);
  assert.equal(palette, "000000f9dd3bf6aa09");
  assert.equal(rows[22 * 46 + 23], 0);
  assert.ok(rows.includes(2));
  for(let y=0;y<45;y++)for(let x=0;x<45;x++){
    assert.equal(rows[y*46+1+x],rows[y*46+45-x]);
    assert.equal(rows[y*46+1+x],rows[x*46+1+y]);
  }
  assert.notEqual(generateRoad({kind:"circle",center,radius:20,overlap:0}).image.dataUrl,t.image.dataUrl);
  const json = JSON.stringify(t),
    text = json + " ".repeat(LIMIT - Buffer.byteLength(json));
  assert.equal(parseTemplate(text).name, t.name);
  assert.throws(() => parseTemplate(text + " "));
});
test("width one defaults to no edge and still rejects an explicit oversized edge", () => {
  const p = { kind: "line", start: center, end: at(4, 0), width: 1 };
  checkPixels(p, 0, 0, ["#####"]);
  assert.deepEqual(generateRoad(p).image, generateRoad({ ...p, edge: 0 }).image);
  assert.throws(() => generateRoad({ ...p, edge: 1 }), /縁幅/);
});

test("road stats count final opaque pixels once and leave identity to the caller", () => {
  for (const p of [
    ...[4, 5, 6, 7].map(width => ({ kind: "line", start: center, end: at(0, 16), width })),
    { kind: "line", start: center, end: at(0, 8), width: 1 },
    { kind: "circle", center, radius: 25, spacing: 9, width: 4, edge: 2 },
    { kind: "arc", center, radius: 15, startAngle: 45, endAngle: 195 },
    { kind: "roundabout", center, radius: 20, arms: 5, rotation: 17 },
    { kind: "clothoid", start: at(-50, 0), intersection: center, end: at(0, 50),
      radius: 10, length: 5, name: "test road" },
  ]) {
    const { template, paintedPx } = generateRoadWithStats(p);
    assert.equal(template.id, "");
    assert.ok(!("paintedPx" in template));
    const { rows } = decode(template.image);
    assert.ok(paintedPx > 0);
    assert.equal(paintedPx, rows.filter(Boolean).length);
    const legacy = generateRoad(p);
    assert.match(legacy.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(legacy.id, generateRoad(p).id);
    assert.deepEqual({ ...legacy, id: "" }, template);
  }
});

test("clothoid placement and impossible radius", () => {
  const p = {
    kind: "clothoid",
    start: toWplaceURL(10000, 10000),
    intersection: toWplaceURL(10200, 10000),
    end: toWplaceURL(10200, 10200),
    radius: 50,
    length: 20,
  };
  assert.ok(generateRoad(p).image.width >= 200);
  assert.throws(() => generateRoad({ ...p, radius: 1000 }));
});

test("fractional circle keeps sampled bounds, even width and custom colors", () => {
  const p = {
    kind: "circle",
    center,
    radius: 4.5,
    width: 4,
    edge: 1,
    overlap: 0,
    color: "#ED1C24",
    edgeColor: "#FFFFFF",
  };
  const palette = checkPixels(p, -6, -6, [
    "......+.....",
    "....++#++...",
    "...+#####+..",
    "..+###+###+.",
    ".+##++.++##+",
    ".+##+...+##+",
    "+##+.....+##",
    ".+##+...+##+",
    ".+##++.++##+",
    "..+###+###+.",
    "...+#####+..",
    "....++#++...",
  ]);
  assert.equal(palette, "000000ed1c24ffffff");
});

test("arc crosses north, includes both diagonals and clips overlap", () => {
  const p = {
    kind: "arc",
    center,
    radius: 7,
    width: 3,
    startAngle: 315,
    endAngle: 45,
  };
  checkPixels(p, -6, -8, [
    "...+++++++...",
    ".++#######++.",
    "+###+++++###+",
    ".#++.....++#.",
    ".............",
  ]);
});

test("subpixel arc keeps both rounded endpoints, road width and edges", () => {
  const p = {
    kind: "arc",
    center,
    radius: 20,
    width: 5,
    startAngle: 1,
    endAngle: 2,
  };
  checkPixels(p, -2, -22, ["..++..", "..##..", "..##..", "..##..", "..++.."]);
  checkPixels({ ...p, width: 4, edge: 2 }, -2, -22, [
    "..++.",
    "..++.",
    "..++.",
    "..++.",
  ]);
  checkPixels({ ...p, width: 3, startAngle: 89, endAngle: 89.99 }, 19, -1, [
    "...",
    "+#+",
    "...",
  ]);
});

test("thin arcs crossing north keep a missing start or end pixel", () => {
  const p = { kind: "arc", center, radius: 20, width: 1, edge: 0, overlap: 0 };
  checkPixels({ ...p, startAngle: 358, endAngle: 1 }, -1, -20, ["##"]);
  checkPixels({ ...p, startAngle: 359, endAngle: 2 }, 0, -20, ["##"]);
  checkPixels({ ...p, radius: 1.5, startAngle: 320, endAngle: 40 }, -1, -1, [
    "###",
  ]);
});

test("a reflected thin arc checks the actual crop against world and area limits", () => {
  const p = { kind: "arc", center, radius: 50.5, width: 1, startAngle: 315, endAngle: 45 };
  assert.equal(generateRoad({ ...p, center: { x: 36, y: 51 } }).image.height, 16);
  assert.throws(() => generateRoad({ ...p, center: { x: 36, y: 50 } }), /世界/);
  assert.throws(() => generateRoad({ ...p, radius: 3180.5 }), /範囲/);
  checkPixels({ ...p, startAngle: 359.9, endAngle: 0.1 }, 0, -50, ["#"]);
});

test("rounding does not turn tiny sweeps into circles or drop a two-pixel endpoint", () => {
  const p = { kind: "arc", center, radius: 10, width: 1, edge: 0, overlap: 0 };
  assert.deepEqual(
    generateRoad({ ...p, startAngle: 1, endAngle: 1 - 1e-14 }).image,
    generateRoad({ ...p, startAngle: 1, endAngle: 1 }).image,
  );
  for (const startAngle of [0, 1, 360])
    checkPixels(
      { ...p, startAngle, endAngle: (startAngle % 360) + 1e-14 },
      0,
      -10,
      ["#"],
    );
  const twoPixels = 360 / (Math.PI * p.radius);
  checkPixels({ ...p, startAngle: 1, endAngle: 1 + twoPixels }, 0, -10, ["###"]);
  checkPixels({ ...p, startAngle: 1, endAngle: 1.01 + twoPixels }, 0, -10, [
    ".##",
  ]);
});

test("parallel arcs recover a missing inner or outer stroke independently", () => {
  const p = {
    kind: "arc",
    center,
    radius: 4,
    width: 1,
    edge: 0,
    overlap: 0,
    startAngle: 44,
    endAngle: 46,
  };
  for (const spacing of [5, 6])
    checkPixels({ ...p, spacing }, 1, -5, [
      "....#",
      ".....",
      ".....",
      ".....",
      "#....",
    ]);
});

test("a short arc with both endpoints already painted keeps its clipped edges", () => {
  checkPixels(
    { kind: "arc", center, radius: 20, width: 5, startAngle: 2, endAngle: 3 },
    -1,
    -22,
    ["..+..", "..#..", "..#..", ".....", "....."],
  );
});

test("short arc at maximum radius keeps the reflected pixels near 45 degrees", () => {
  const p = {
    kind: "arc",
    center,
    radius: 32000,
    width: 3,
    startAngle: 44.995,
    endAngle: 45.005,
  };
  checkPixels(p, 22624, -22630, [
    "...+...",
    "..##+..",
    "..+##+.",
    "...+##+",
    "....+#.",
    ".......",
    ".......",
  ]);
  assert.throws(() => generateRoad({ ...p, radius: 32001 }), /半径/);
});

test("equal arc angles make a full turn; edge can occupy the entire width", () => {
  const p = { center, radius: 18, width: 4, edge: 2 };
  const arc = generateRoad({ ...p, kind: "arc", startAngle: 0, endAngle: 0 });
  assert.deepEqual(arc.image, generateRoad({ ...p, kind: "circle" }).image);
  const { rows } = decode(arc.image);
  assert.ok(rows.includes(2));
  assert.ok(!rows.includes(1));
});

test("left clothoid preserves diagonal overlaps and road over edge priority", () => {
  const p = {
    kind: "clothoid",
    start: at(-9, 4),
    intersection: at(0, 0),
    end: at(-1, -8),
    radius: 4.25,
    length: 2.5,
    width: 4,
  };
  checkPixels(p, -11, -10, [
    ".............",
    ".............",
    "........+##+.",
    "........+##+.",
    "........+##+.",
    "........+##+.",
    "........+###+",
    ".........+##+",
    "........+###+",
    "........+##+.",
    "......++###+.",
    "...+++####...",
    "..+######+...",
    "..#####++....",
    "..##+++......",
    "..++.........",
  ]);
});

test("single-pixel right clothoid with no edge or overlap", () => {
  const p = {
    kind: "clothoid",
    start: at(-5, 0),
    intersection: center,
    end: at(0, 5),
    radius: 2,
    length: 1,
    width: 1,
    edge: 0,
    overlap: 0,
  };
  checkPixels(p, -5, 0, ["#####.", ".....#", ".....#", ".....#", ".....#", ".....#"]);
});

test("road size, world and sampled length limits still apply", () => {
  const p = { kind: "circle", center, radius: 1022, width: 4 };
  assert.equal(generateRoad(p).image.width, 2048);
  assert.throws(() => generateRoad({ ...p, width: 5 }), /範囲/);
  assert.throws(() => generateRoad({ ...p, center: at(1 - origin, 0) }), /世界/);
  assert.throws(() => generateRoad({ ...p, radius: 5100 }), /半径を小さく/);
  assert.throws(() => generateRoad({ ...p, width: 129 }), /道路幅/);
  const long = {
    kind: "clothoid",
    start: at(-32100, 0),
    intersection: center,
    end: at(0, 200),
    radius: 50,
    length: 20,
  };
  assert.throws(() => generateRoad(long), /作図区間/);
  assert.throws(() => generateRoad({ ...long, radius: 25000 }), /曲線を短く/);
});
