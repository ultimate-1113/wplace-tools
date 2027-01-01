import test from "node:test";
import assert from "node:assert/strict";
import {
  MAP_TOP_LEFT, MAP_BOTTOM_RIGHT, MAP_SCALE, ORIGIN, SCALE, worldPixelFromURL,
  isWithinRoadMapBounds, roadUrlToWplaceUrl, wplaceUrlToRoadUrls,
  toWplaceURL, toPixelCenterURL,
} from "../utils.js";

const url = ({ lat, lng }) => `https://wplace.live/?lat=${lat}&lng=${lng}`;
const cell = input => {
  const { worldX, worldY } = worldPixelFromURL(input);
  return [Math.floor(worldX), Math.floor(worldY)];
};
const [west, north] = cell(url(MAP_TOP_LEFT));
const [east, south] = cell(url(MAP_BOTTOM_RIGHT));

test("road map cell-center mode matches a Wplace re-share without changing legacy precision", () => {
  const original = "https://wplace.live/?lat=25.1662077952603&lng=137.17010709052732&zoom=15&select=1";
  const shared = "https://wplace.live/?lat=25.166207495364816&lng=137.17010742187497&zoom=15";
  assert.deepEqual(cell(original), cell(shared));
  assert.deepEqual(cell(roadUrlToWplaceUrl(original)), [1372153, 8153]);
  assert.deepEqual(cell(roadUrlToWplaceUrl(shared)), [1372154, 8154]);
  const centered = roadUrlToWplaceUrl(original, 17.5, true);
  assert.equal(centered, roadUrlToWplaceUrl(shared, 17.5, true));
  assert.equal(centered, toPixelCenterURL(1372154, 8154, 17.5));
  const legacy = wplaceUrlToRoadUrls(centered);
  assert.deepEqual(cell(roadUrlToWplaceUrl(legacy[1])), [1372153, 8153]);
  const maps = wplaceUrlToRoadUrls(centered, 17.5, true);
  assert.deepEqual(maps, [toPixelCenterURL(west + MAP_SCALE, north, 17.5), toPixelCenterURL(west, north, 17.5)]);
  for (const map of maps) assert.equal(roadUrlToWplaceUrl(map, 17.5, true), centered);
});

test("center mode keeps road corners, the origin and both India candidates stable", () => {
  for (const x of [west, Math.floor(ORIGIN.worldX) - 1, Math.floor(ORIGIN.worldX), east]) {
    for (const y of [north, south]) {
      const map = toPixelCenterURL(x, y, 0);
      const site = roadUrlToWplaceUrl(map, 0, true);
      for (const fraction of [0.00001, 0.99999]) {
        assert.equal(roadUrlToWplaceUrl(toWplaceURL(x + fraction, y + fraction), 0, true), site);
      }
      const back = wplaceUrlToRoadUrls(site, 0, true);
      assert.ok(back.includes(map));
      for (const candidate of back) assert.equal(roadUrlToWplaceUrl(candidate, 0, true), site);
    }
  }
  assert.throws(() => roadUrlToWplaceUrl(toPixelCenterURL(west - 1, north), 15, true), /範囲外/);
});

test("output zoom accepts decimals in 0..22 without validating input URL zoom", () => {
  const map = url(MAP_TOP_LEFT) + "&zoom=24&select=1";
  const site = url({ lat: 0, lng: 70 }) + "&zoom=25";
  for (const center of [false, true]) {
    for (const zoom of [0, 0.5, 14.5, 17.5, 21.875, 22]) {
      const links = [roadUrlToWplaceUrl(map, zoom, center), ...wplaceUrlToRoadUrls(site, zoom, center)];
      assert.equal(links.length, 3);
      for (const link of links) {
        assert.equal(new URL(link).searchParams.get("zoom"), String(zoom));
        assert.equal(new URL(link).searchParams.has("select"), false);
      }
    }
    for (const zoom of [-1, -0.1, 22.1, 24, 25, NaN, Infinity]) {
      assert.throws(() => roadUrlToWplaceUrl(map, zoom, center), RangeError);
      assert.throws(() => wplaceUrlToRoadUrls(site, zoom, center), RangeError);
    }
  }
});

test("every one of the 7176 bottom-row cells is reachable in both directions", () => {
  assert.equal(east - west + 1, 7176);
  for (let x = west; x <= east; x++) {
    const map = toPixelCenterURL(x, south);
    const candidates = wplaceUrlToRoadUrls(roadUrlToWplaceUrl(map));
    assert.ok(candidates.some(candidate => cell(candidate)[0] === x), map);
    for (const candidate of candidates) {
      assert.equal(cell(candidate)[1], south);
      assert.ok(isWithinRoadMapBounds(candidate));
      assert.doesNotThrow(() => roadUrlToWplaceUrl(candidate));
    }
  }
});

test("road map boundaries include the corner cells but not their outside neighbors", () => {
  for (const x of [west, east]) for (const y of [north, south]) {
    for (const fraction of [0.00001, 0.5, 0.99999]) {
      const map = toWplaceURL(x + fraction, y + fraction);
      assert.ok(isWithinRoadMapBounds(map));
      const returned = wplaceUrlToRoadUrls(roadUrlToWplaceUrl(map)).map(cell);
      assert.ok(returned.some(([rx, ry]) => rx === x && ry === y), map);
    }
  }
  for (const [x, y] of [[west - 1, north], [east + 1, north], [west, north - 1], [east, south + 1]]) {
    const map = toPixelCenterURL(x, y);
    assert.equal(isWithinRoadMapBounds(map), false);
    assert.throws(() => roadUrlToWplaceUrl(map), /範囲外/);
  }
  for (const y of [north - 1, south + 1]) {
    const row = y - Math.floor(ORIGIN.worldY);
    assert.throws(() => wplaceUrlToRoadUrls(toWplaceURL(SCALE / 2, (row + 0.5) * SCALE / MAP_SCALE)), /対応しません/);
  }
});

test("India overlap uses actual map columns, returns right then left, and preserves zoom zero", () => {
  for (const [lng, count] of [
    [61.171874, 1], [61.171875, 2], [61.1719, 2], [70, 2],
    [89.296874, 2], [89.296875, 1], [89.2969, 1], [89.29696255927732, 1],
  ]) {
    const maps = wplaceUrlToRoadUrls(url({ lat: 0, lng }), 0);
    assert.equal(maps.length, count, String(lng));
    if (count === 2) assert.equal(cell(maps[0])[0] - cell(maps[1])[0], MAP_SCALE);
    for (const map of maps) {
      assert.ok(isWithinRoadMapBounds(map));
      const site = roadUrlToWplaceUrl(map, 0);
      for (const link of [map, site]) assert.equal(new URL(link).searchParams.get("zoom"), "0");
      assert.ok(wplaceUrlToRoadUrls(site, 0).includes(map));
    }
  }
});

test("road map conversion preserves the selected cell at Wplace boundaries", () => {
  for (const x of [8075, 512050, 1032075, 1372000]) {
    const site = url({ lat: 0, lng: x * 360 / SCALE - 180 });
    const maps = wplaceUrlToRoadUrls(site);
    assert.equal(cell(maps[0])[0], Math.floor(ORIGIN.worldX) + Math.floor(x * MAP_SCALE / SCALE));
    for (const map of maps) assert.ok(wplaceUrlToRoadUrls(roadUrlToWplaceUrl(map)).includes(map));
  }
  for (let x = Math.ceil(west / 25) * 25; x <= east; x += 25) {
    const map = toPixelCenterURL(x, south);
    assert.deepEqual(cell(map), [x, south]);
    const back = wplaceUrlToRoadUrls(roadUrlToWplaceUrl(map));
    assert.ok(back.some(candidate => cell(candidate)[0] === x), map);
  }
});

test("both dateline spellings map to the same column and adjacent cells stay distinct", () => {
  const maps = lng => wplaceUrlToRoadUrls(url({ lat: 0, lng }));
  assert.deepEqual(maps(180), maps(-180));
  assert.equal(cell(maps(-180)[0])[0], Math.floor(ORIGIN.worldX));
  assert.equal(cell(maps(179.999999)[0])[0], Math.floor(ORIGIN.worldX) - 1);
});
