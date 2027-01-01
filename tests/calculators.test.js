import test from "node:test";
import assert from "node:assert/strict";
import {
  SCALE, ORIGIN, MOD_CHUNK, MOD_TILE,
  parseWplaceURL, llzToWorldPixel, toLocal, toWplaceURL, toPixelCenterURL,
  worldToLatLng, summarizePointDetailed, summarizeMap, wplaceUrlToRoadUrls, roadUrlToWplaceUrl,
  planPolylineWorld, polylineSlopes, buildDebugText, paintAmount, pixelDistance,
} from "../utils.js";
import { calcFinishFromTwoPoints, readIntLike, formatDateTimeYMDHM } from "../finish-time.js";
import { placeTemplate } from "../placement.js";
import { rectOf } from "../editor-core.js";
import { formConditions, restoreConditions } from "../form-tools.js";
import { dateTimeValue, finishConditions } from "../finish-conditions.js";

function point(url) {
  const { lat, lng } = parseWplaceURL(url);
  return llzToWorldPixel(lat, lng);
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7,
  `${actual} is not near ${expected}`);

test("missing, partial or non-projectable coordinates fail instead of producing invalid cells", () => {
  const base = "https://wplace.live/?";
  for (const query of ["lat=&lng=1", "lat=1", "lat=12abc&lng=0", "lat=1&lng=2.3.4",
    "lat=90&lng=0", "lat=-90&lng=0", "lat=89.99999999&lng=0", "lat=0&lng=181"]) {
    assert.throws(() => parseWplaceURL(base + query), /URL/);
  }
  assert.deepEqual(parseWplaceURL(base + "lat=-1.25e-7&lng=180"), { lat: -1.25e-7, lng: 180 });
});

test("projection and general URLs preserve raw coordinates and map origin", () => {
  near(ORIGIN.worldX, 1806542.498115);
  near(ORIGIN.worldY, 875967.498115163);
  assert.deepEqual(parseWplaceURL(toWplaceURL(1000, 1000)), worldToLatLng(1000, 1000));
  assert.equal(worldToLatLng(0, 0).lng, -180);
  assert.equal(worldToLatLng(SCALE, SCALE).lng, 180);
  const india = wplaceUrlToRoadUrls("https://wplace.live/?lat=0&lng=70");
  assert.equal(india.length, 2);
  for (const url of india) {
    const p = point(url);
    near(p.worldX % 1, ORIGIN.worldX % 1);
    near(p.worldY % 1, ORIGIN.worldY % 1);
  }
});

test("map display uses the cell while reverse projection retains subpixel position", () => {
  const roadColumns = url => wplaceUrlToRoadUrls(url).map(u => Math.floor(point(u).worldX));
  for (const [lng, columns] of [
    [0.10815, [1809871]], [0.1082, [1809872]], [70, [1811164, 1804508]],
    [-180, [1806542]], [180, [1806542]],
  ]) {
    const url = "https://wplace.live/?lat=0&lng=" + lng;
    if (lng === 0.10815 || lng === 0.1082) {
      assert.equal(Math.floor(point(url).worldX), 1024615);
      assert.equal(summarizeMap(point(url)), "(1.999, 0.000)");
    }
    assert.deepEqual(roadColumns(url), columns);
    for (const road of wplaceUrlToRoadUrls(url)) {
      assert.deepEqual(roadColumns(roadUrlToWplaceUrl(road)), columns);
    }
  }
});

test("Mercator edges stay in real cells and only the exact dateline wraps", () => {
  const limit = worldToLatLng(0, 0).lat;
  for (const [lat, y] of [[limit, 0], [-limit, SCALE - 1], [85.05112878, 0], [-85.05112878, SCALE - 1]]) {
    for (const [lng, x] of [[-180, 0], [180, 0], [179.99999999999997, SCALE - 1]]) {
      const url = `https://wplace.live/?lng=${lng}&lat=${lat}&zoom=0&select=1`;
      const p = point(url);
      assert.deepEqual([Math.floor(p.worldX), Math.floor(p.worldY)], [x, y]);
      assert.deepEqual([p.tileX * MOD_TILE + p.tLocalX, p.tileY * MOD_TILE + p.tLocalY], [x, y]);
      assert.deepEqual([p.chunkX * MOD_CHUNK + p.cLocalX, p.chunkY * MOD_CHUNK + p.cLocalY], [x, y]);
      const placed = placeTemplate({ image: { width: 1, height: 1 } }, url);
      assert.deepEqual([placed.x, placed.y], [x, y]);
    }
  }
  assert.equal(paintAmount(llzToWorldPixel(0, -180), llzToWorldPixel(0, 180), 5, 1).dx, 0);
});

test("non-projectable URLs and invalid world cells never produce tiles, plans or paint totals", () => {
  for (const [lat, lng] of [[85.05112879, 0], [-85.05112879, 0], [-86, 0], [0, -181], [0, Infinity], [NaN, 0]]) {
    assert.throws(() => parseWplaceURL(`https://wplace.live/?lat=${lat}&lng=${lng}`), /URL/);
    assert.throws(() => llzToWorldPixel(lat, lng));
  }
  for (const bad of [-0.001, SCALE, SCALE + 1, NaN, Infinity]) {
    for (const [x, y] of [[bad, 5], [5, bad]]) {
      const p = { worldX: x, worldY: y };
      assert.throws(() => toPixelCenterURL(x, y));
      assert.throws(() => planPolylineWorld({ x, y }, { x: 1, y: 1 }));
      assert.throws(() => paintAmount(llzToWorldPixel(0, 0), p, 5, 1, true));
      assert.throws(() => summarizePointDetailed("test", p));
      if (bad !== SCALE) assert.throws(() => worldToLatLng(x, y));
    }
  }
});

for (const fraction of [0.498115, 0.5, 0.75, 1 - 1e-6, 1 + 1e-6]) {
  test(`URL, placement, details and plan agree at offset ${fraction}`, () => {
    const url = toWplaceURL(1799999 + fraction, 907999 + fraction);
    const p = point(url);
    near(p.worldX, 1799999 + fraction);
    near(p.worldY, 907999 + fraction);
    const x = 1799999 + Math.floor(fraction), y = 907999 + Math.floor(fraction);
    const { chunkX, chunkY, cLocalX, cLocalY, tileX, tileY, tLocalX, tLocalY } = p;
    assert.deepEqual([chunkX * MOD_CHUNK + cLocalX, chunkY * MOD_CHUNK + cLocalY], [x, y]);
    assert.deepEqual([tileX * MOD_TILE + tLocalX, tileY * MOD_TILE + tLocalY], [x, y]);
    const details = summarizePointDetailed("test", p);
    assert.ok(details.includes(`world(px): (${x}, ${y})`));
    assert.ok(details.includes(`チャンク: [${chunkX}, ${chunkY}] (${cLocalX}, ${cLocalY})`));
    assert.ok(details.includes(`タイル:   [${tileX}, ${tileY}] (${tLocalX}, ${tLocalY})`));
    assert.ok(details.includes(`map座標: ${summarizeMap(p)}`));
    const placed = placeTemplate({ image: { width: 3, height: 3 } }, url);
    assert.deepEqual([placed.x, placed.y], [x, y]);
    const xy = { x: p.worldX, y: p.worldY };
    const plan = planPolylineWorld(xy, xy);
    assert.deepEqual(plan.polylineWorld, [{ x, y }, { x, y }]);
    assert.equal(plan.bend, null);
    assert.deepEqual(plan.errorPx, { dx: 0, dy: 0 });
    assert.deepEqual(paintAmount(p, point(toPixelCenterURL(x, y)), 5, 1),
      { dx: 0, dy: 0, requiredPx: 0 });
  });
}

test("Wplace selects tile 1372,876 pixel 0,7 at both observed offsets", () => {
  const a = point("https://wplace.live/?lat=25.163980434496008&lng=61.171962559277304&zoom=15&select=1");
  const b = point("https://wplace.live/?lat=25.163940359951788&lng=61.17200683593751&zoom=15&select=1");
  for (const p of [a, b]) {
    assert.deepEqual([Math.floor(p.worldX), Math.floor(p.worldY)], [1372000, 876007]);
    assert.deepEqual([p.tileX, p.tileY, p.tLocalX, p.tLocalY], [1372, 876, 0, 7]);
    assert.deepEqual([p.cLocalX, p.cLocalY], [0, 7]);
  }
  assert.throws(() => placeTemplate({ image: { width: 1, height: 1 } },
    "https://wplace.live/?lat=0x20&lng=0"), /URL/);
  assert.equal(paintAmount(a, b, 5, 1, false).requiredPx, 0);
});

test("a representable value immediately below a boundary stays in the previous cell", () => {
  assert.deepEqual(toLocal(3999.9999999999995, 4000, MOD_CHUNK),
    { chunkX: 0, chunkY: 1, x: 3999, y: 0 });
  assert.deepEqual(toLocal(-0.00000000000001, 999.9999999999999, MOD_TILE),
    { chunkX: -1, chunkY: 0, x: 999, y: 999 });
});

test("either side of a longitude edge and the center still select the intended cell", () => {
  for (let x = 0; x < SCALE; x += 25) {
    const lng = (x / 25 - 40960) * 9 / 2048;
    if (x) assert.equal(Math.floor(llzToWorldPixel(0, lng - 1e-12).worldX), x - 1);
    assert.equal(Math.floor(llzToWorldPixel(0, lng + 1e-12).worldX), x);
    const center = worldToLatLng(x + 0.5, SCALE / 2);
    assert.equal(Math.floor(llzToWorldPixel(0, center.lng).worldX), x);
  }
});

test("Wplace selections, adjacent doubles, center links and placed bounds agree on cells", () => {
  for (const [lng, x] of [
    [-178.58056640625003, 8074], [-178.58056640625, 8074], [-178.58056640624997, 8075],
    [-89.99121093750001, 512049], [-89.9912109375, 512050], [1.41943359375, 1032075],
  ]) {
    const url = "https://wplace.live/?lat=0&lng=" + lng;
    const p = point(url);
    assert.equal(p.tileX * MOD_TILE + p.tLocalX, x);
    assert.equal(p.chunkX * MOD_CHUNK + p.cLocalX, x);
    const center = point(toPixelCenterURL(p.worldX, p.worldY));
    near(center.worldX, x + 0.5);
    assert.equal(paintAmount(p, center, 5, 1).dx, 0);
    const placed = placeTemplate({ image: { width: 1, height: 1 } }, url);
    assert.equal(placed.x, x);
    assert.equal(rectOf(placed.template).x, x);
    assert.equal(Math.floor(point(toPixelCenterURL(x, SCALE / 2)).worldX), x);
  }
});

test("center links round-trip even where projecting a cell edge loses precision", () => {
  for (const value of [0, 1, 1000, 3999.99, 4000, SCALE - 0.25]) {
    const url = toPixelCenterURL(value, value, 17);
    assert.equal(new URL(url).searchParams.get("zoom"), "17");
    const p = point(url);
    near(p.worldX, Math.floor(value) + 0.5);
    near(p.worldY, Math.floor(value) + 0.5);
  }
});

test("the plan retains fractional geometry, while links and debug use the containing cells", () => {
  const start = { x: 3.75, y: 5.75 }, end = { x: 30.75, y: 8.75 };
  const slopes = [0.1, 0.25];
  const plan = planPolylineWorld(start, end, slopes, { order: "a-first" });
  assert.deepEqual([plan.Na, plan.Nb], [25, 2]);
  assert.deepEqual(plan.bend, { x: 28, y: 7.5 });
  assert.deepEqual(plan.plannedEnd, { x: 30, y: 8 });
  assert.match(buildDebugText(plan), /世界座標: \(28, 7\)/);
  plan.polylineWorld.forEach(({ x, y }, i) => {
    const p = point(toPixelCenterURL(x, y));
    assert.deepEqual(toLocal(p.worldX, p.worldY, MOD_CHUNK), plan.polylineLocal[i]);
  });
  const raw = planPolylineWorld(start, end, slopes, { roundToInt: false });
  assert.deepEqual(raw.polylineWorld[0], start);
  assert.deepEqual(raw.plannedEnd, end);
  assert.deepEqual(raw.bend, { x: 28.75, y: 8.25 });
});

test("horizontal and vertical endpoints in the same row or column do not drift", () => {
  const start = { x: 4020.75, y: 99.25 };
  const horizontal = planPolylineWorld(start, { x: 3900.1, y: 99.9 });
  assert.equal(horizontal.bend, null);
  assert.deepEqual(horizontal.plannedEnd, { x: 3900, y: 99 });
  assert.deepEqual(polylineSlopes(horizontal), { start: "0", end: null });
  const vertical = planPolylineWorld(start, { x: 4020.1, y: 100.9 });
  assert.equal(vertical.bend, null);
  assert.deepEqual(vertical.plannedEnd, { x: 4020, y: 100 });
  assert.deepEqual(vertical.errorPx, { dx: 0, dy: 0 });
});

test("shallow and steep plans reach the target cell in either order and all directions", () => {
  const start = { x: 1798150, y: 905259 };
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const at = (x, y) => ({ x: start.x + sx * x, y: start.y + sy * y });
    const sign = sx === sy ? "" : "-";
    for (const [dx, dy, ax, ay, a, b] of [
      [1, 1000, 1, 20, sign + "20", "垂直"],
      [1000, 1, 980, 0, "0", sign + "1/20"],
      [40, 801, 40, 800, sign + "20", "垂直"],
      [801, 40, 1, 0, "0", sign + "1/20"],
      [27, 10, 21, 7, sign + "1/3", sign + "1/2"],
    ]) for (const order of ["auto", "a-first", "b-first"]) {
      const end = at(dx, dy), second = order === "b-first";
      const plan = planPolylineWorld(start, end, undefined, { order });
      assert.deepEqual(plan.plannedEnd, end);
      assert.deepEqual(plan.bend, second ? at(dx - ax, dy - ay) : at(ax, ay));
      assert.deepEqual(polylineSlopes(plan), second ? { start: b, end: a } : { start: a, end: b });
      assert.deepEqual(plan.errorPx, { dx: 0, dy: 0 });
      assert.equal(plan.Na + plan.Nb, dx);
      assert.deepEqual(plan.bendLocal, toLocal(plan.bend.x, plan.bend.y, MOD_CHUNK));
    }
  }
});

test("an exact grid slope has no zero-length first or last leg", () => {
  const start = { x: 10, y: 10 };
  for (const [x, y] of [[11, 30], [30, 11], [90, 50], [11, 11]]) {
    for (const order of ["a-first", "b-first"]) {
      const plan = planPolylineWorld(start, { x, y }, undefined, { order });
      assert.equal(plan.bend, null);
      assert.deepEqual(plan.polylineWorld, [start, { x, y }]);
      assert.equal(polylineSlopes(plan).end, null);
    }
  }
});

test("paint uses the difference of cells, not the rounded difference of raw coordinates", () => {
  const a = { worldX: 3999.99, worldY: 999.99 };
  const b = { worldX: 4002.01, worldY: 1000.01 };
  assert.deepEqual(paintAmount(a, b, 5, 1), { dx: 3, dy: 1, requiredPx: 11 });
  assert.deepEqual(paintAmount(b, a, 5, 0), { dx: 3, dy: 1, requiredPx: 10 });
  const same = { worldX: 3999.01, worldY: 999.01 };
  assert.deepEqual(paintAmount(a, same, 5, 1), { dx: 0, dy: 0, requiredPx: 0 });
  assert.equal(paintAmount(a, a, 5, 0).requiredPx, 0);
});

test("dateline selection and both routes use the same whole-cell threshold", () => {
  const a = { worldX: 0.1, worldY: 10.75 };
  const b = { worldX: SCALE / 2 + 0.9, worldY: 10.25 };
  assert.equal(pixelDistance(a.worldX, b.worldX), SCALE / 2);
  assert.equal(paintAmount(a, b, 5, 1).dx, SCALE / 2);
  const c = { worldX: SCALE - 1.1, worldY: 11.1 };
  assert.throws(() => paintAmount(a, c, 5, 1), /日付変更線/);
  assert.deepEqual(paintAmount(a, c, 5, 1, true), { dx: 2, dy: 1, requiredPx: 6 });
  assert.equal(paintAmount(c, a, 5, 1, false).dx, SCALE - 2);
});

test("paint estimates exclude both endpoints of a straight one-pixel road", () => {
  const start = { worldX: 10, worldY: 10 };
  for (const distance of [1, 2]) {
    const end = { worldX: 10 + distance, worldY: 10 };
    assert.equal(paintAmount(start, end, 1, 0).requiredPx, distance - 1);
    assert.equal(paintAmount(end, start, 1, 0).requiredPx, distance - 1);
  }
});

test("remaining paint accepts plain digits or consistent three-digit groups", () => {
  assert.equal(readIntLike("0"), 0);
  assert.equal(readIntLike(" 0010020 "), 10020);
  assert.equal(readIntLike("9,007,199,254,740,991"), Number.MAX_SAFE_INTEGER);
  for (const sep of [",", ".", " ", "\u00a0", "\u202f"]) {
    assert.equal(readIntLike("10" + sep + "020"), 10020);
    assert.equal(readIntLike(["1", "234", "567"].join(sep)), 1234567);
  }
  for (const input of [
    "", " ", "1,25", "1,00", "1.25", "0.125", ",123", "123,", "1,,000", "1234,567",
    "1,234.567", "1 234\u202f567", "1  000", "1\t000", "1,000.50", "-1", "1e3",
    "9,007,199,254,740,992", "9007199254740993",
  ]) assert.ok(Number.isNaN(readIntLike(input)), JSON.stringify(input));
});

test("the painter estimate uses 100 px per 42 minutes without changing the observed rate or finish", () => {
  const r = calcFinishFromTwoPoints("2026-12-30T10:00", 40, "2026-12-30T10:10", 20);
  assert.equal(r.ratePerMin, 2);
  assert.equal(r.onePersonRate, 100 / 42);
  assert.equal(r.people, 0.84);
  assert.equal(formatDateTimeYMDHM(r.finishDate), "2026/12/30 10:20");
});

test("finish estimates preserve reversed date/count pairs and reject stalled progress", () => {
  const early = "2026-04-01T12:00", late = "2026-04-01T13:00";
  const r = calcFinishFromTwoPoints(late, 600, early, readIntLike("1,200"));
  assert.equal(formatDateTimeYMDHM(r.finishDate), "2026/04/01 14:00");
  assert.throws(() => calcFinishFromTwoPoints(early, 600, late, 600), /進捗が0/);
  assert.throws(() => calcFinishFromTwoPoints(early, 600, late, 700), /残りが増えて/);
});

function clocks(dt1, dt2) {
  return [dt1, dt2].map((value, i) => ({
    id: "dt" + (i + 1), value, type: "datetime-local", cloneNode: () => ({}),
  }));
}

test("finish predictions reject invalid dates beyond the Date limit, including reversed inputs", () => {
  const first = new Date("2026-01-01T00:00Z");
  const valid = calcFinishFromTwoPoints(first, 1000001, new Date("2026-04-10T00:00Z"), 1000000);
  assert.ok(Number.isFinite(+valid.finishDate));
  const last = new Date("2026-04-11T00:00Z");
  assert.throws(() => calcFinishFromTwoPoints(first, 1000001, last, 1000000), /完成予定日.*範囲/);
  assert.throws(() => calcFinishFromTwoPoints(last, 1000000, first, 1000001), /完成予定日.*範囲/);
});

function setZone(t, zone) {
  const previous = process.env.TZ;
  const original = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = zone;
  t.after(() => {
    process.env.TZ = previous ?? original;
    if (previous === undefined) delete process.env.TZ;
  });
}

test("spring transition shares each original instant in input order and restores in the reader's zone", t => {
  setZone(t, "America/New_York");
  const source = clocks("2026-03-08T03:30", "2026-03-08T01:30");
  const params = finishConditions.save("finish-form", source);
  assert.equal(params.get("dt1"), source[0].value);
  assert.equal(params.get("dt1Utc"), "2026-03-08T07:30:00.000Z");
  assert.equal(params.get("dt2Utc"), "2026-03-08T06:30:00.000Z");
  const finish = ([a, b]) => calcFinishFromTwoPoints(dateTimeValue(a), 60, dateTimeValue(b), 120);
  const expected = finish(source);
  assert.equal(expected.minutes, 60);
  assert.equal(expected.finishDate.toISOString(), "2026-03-08T08:30:00.000Z");
  assert.throws(() => dateTimeValue(clocks("2026-03-08T02:30")[0]), /存在しない時刻/);
  process.env.TZ = "Asia/Tokyo";
  const target = clocks("", "");
  assert.ok(finishConditions.load("finish-form", target, new URLSearchParams(params.toString())));
  assert.deepEqual(target.map(f => f.value), ["2026-03-08T16:30", "2026-03-08T15:30"]);
  assert.deepEqual(finish(target), expected);
  assert.equal(formatDateTimeYMDHM(finish(target).finishDate), "2026/03/08 17:30");
});

test("repeated fall-back hour still distinguishes both instants on replay and re-sharing", t => {
  setZone(t, "UTC");
  const params = finishConditions.save("finish-form", clocks("2026-11-01T05:30", "2026-11-01T06:30"));
  process.env.TZ = "America/New_York";
  const fields = clocks("", "");
  assert.ok(finishConditions.load("finish-form", fields, params));
  assert.deepEqual(fields.map(f => f.value), ["2026-11-01T01:30", "2026-11-01T01:30"]);
  const [early, late] = fields.map(dateTimeValue);
  assert.equal(calcFinishFromTwoPoints(early, 120, late, 60).minutes, 60);
  const shared = finishConditions.save("finish-form", fields);
  for (const key of ["dt1Utc", "dt2Utc"]) assert.equal(shared.get(key), params.get(key));
  fields[1].value = "2026-11-01T02:30";
  assert.equal(dateTimeValue(fields[1]).toISOString(), "2026-11-01T07:30:00.000Z");
  const legacy = new URLSearchParams({ calc: "finish-form", dt1: fields[0].value, dt2: fields[0].value });
  assert.ok(finishConditions.load("finish-form", fields, legacy));
  assert.equal(+dateTimeValue(fields[1]), +early);
});

test("fall-back edits handle half-hour transitions without forcing an invalid offset", t => {
  setZone(t, "UTC");
  const params = finishConditions.save("finish-form", clocks("2026-04-04T14:45", "2026-04-04T15:15"));
  process.env.TZ = "Australia/Lord_Howe";
  const fields = clocks("", "");
  assert.ok(finishConditions.load("finish-form", fields, params));
  for (const field of fields) field.value = "2026-04-05T01:46";
  assert.equal(dateTimeValue(fields[0]).toISOString(), "2026-04-04T14:46:00.000Z");
  assert.equal(dateTimeValue(fields[1]).toISOString(), "2026-04-04T15:16:00.000Z");
  fields[1].value = "2026-04-05T01:10";
  assert.equal(dateTimeValue(fields[1]).toISOString(), "2026-04-04T14:10:00.000Z");
  fields[1].value = "2026-10-04T02:15";
  assert.throws(() => dateTimeValue(fields[1]), /存在しない時刻/);
  fields[1].value = "2026-04-05T01:45";
  finishConditions.forget(fields[1]);
  assert.equal(dateTimeValue(fields[1]).toISOString(), "2026-04-04T14:45:00.000Z");
});

test("invalid instant metadata never partially replaces an existing draft", () => {
  const source = clocks("2026-01-01T10:00", "2026-01-01T11:00");
  const fields = clocks("2025-01-01T10:00", "2025-01-01T11:00");
  for (const corrupt of [
    p => p.set("dt2Utc", "invalid"),
    p => p.set("dt1Utc", "2026-02-31T10:00:00.000Z"),
    p => p.delete("dt2Utc"),
    p => p.append("dt1Utc", p.get("dt1Utc")),
  ]) {
    const params = finishConditions.save("finish-form", source);
    corrupt(params);
    assert.equal(finishConditions.load("finish-form", fields, params), false);
    assert.deepEqual(fields.map(f => f.value), ["2025-01-01T10:00", "2025-01-01T11:00"]);
  }
});

test("share fragments round-trip nested URLs, empty inputs and dates without mixing forms", () => {
  const field = (id, value) => ({ id, value, cloneNode: () => ({}) });
  const fields = [
    field("urlInput", "https://wplace.live/?lat=1&lng=2&name=+%26#here"),
    field("zoomInput", ""), field("dt1", "2026-04-01T12:00"), field("rem1", "1,000"),
  ];
  const url = new URL("https://example.org/tool");
  url.hash = formConditions("test", fields);
  assert.equal(url.search, "");
  const params = new URLSearchParams(url.hash.slice(1));
  const target = fields.map(({ id }) => field(id, "old"));
  assert.equal(restoreConditions("other", target, params), false);
  assert.equal(restoreConditions("test", target, params), true);
  assert.deepEqual(target.map(f => f.value), fields.map(f => f.value));
  params.set("urlInput", "unexpected");
  params.append("dt1", "duplicate");
  assert.equal(restoreConditions("test", target, params), false);
  params.delete("dt1");
  assert.equal(restoreConditions("test", target, params), false);
  assert.equal(target[0].value, fields[0].value);
});
