import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { LIMIT, parseTemplate } from "../template.js";
import { generateRoad } from "../road.js";
import { placeTemplate } from "../placement.js";
import { SCALE, toWplaceURL } from "../utils.js";

const sql = readFileSync(
  new URL("../migrations/0002_official_roundabout.sql", import.meta.url),
  "utf8",
);
const source = sql.slice(sql.indexOf("{"), sql.lastIndexOf("}") + 1);
const official = JSON.parse(source);
const road = generateRoad({
  kind: "arc",
  center: toWplaceURL(10000, 10000),
  radius: 20,
  startAngle: 0,
  endAngle: 180,
});

function withImage(template, changes) {
  return JSON.stringify({ ...template, image: { ...template.image, ...changes } });
}

test("official RGBA template and non-square indexed road round-trip unchanged", () => {
  assert.deepEqual(parseTemplate(source), official);
  assert.notEqual(road.image.width, road.image.height);
  assert.deepEqual(parseTemplate(JSON.stringify(road)), road);
});

test("repositioning the official template can touch either map corner", () => {
  for (const center of [48.5, SCALE - 48.5]) {
    const { template } = placeTemplate(
      parseTemplate(source),
      toWplaceURL(center, center),
    );
    assert.deepEqual(parseTemplate(JSON.stringify(template)), template);
    assert.deepEqual(template.image, official.image);
  }
});

test("legacy unpadded PNG, rounded coordinates and optional fields are preserved", () => {
  const template = {
    ...official,
    image: { ...official.image, dataUrl: official.image.dataUrl.replace(/=+$/, "") },
    bounds: { north: 0.008525, west: -0.008525, south: -0.008525, east: 0.008525 },
    visible: false,
  };
  assert.deepEqual(parseTemplate(JSON.stringify(template)), template);
});

test("the inclusive 1,500,000 byte limit counts UTF-8, not string length", () => {
  assert.equal(LIMIT, 1500000);
  const exact = source + " ".repeat(LIMIT - Buffer.byteLength(source));
  assert.equal(parseTemplate(exact).name, official.name);
  assert.ok(exact.length + 1 < LIMIT);
  assert.throws(() => parseTemplate(exact + " "), /1\.5 MB/);
});

test("bounds must be numeric, within the map and ordered on both axes", () => {
  for (const change of [
    { north: "1" },
    { south: null },
    { north: 86 },
    { south: -86 },
    { west: -181 },
    { east: 181 },
    { north: official.bounds.south },
    { west: official.bounds.east },
    { south: 1 },
    { east: -1 },
  ]) {
    const bounds = { ...official.bounds, ...change };
    const text = JSON.stringify({ ...official, bounds });
    assert.throws(() => parseTemplate(text), /\.wplace/, JSON.stringify(change));
  }
});

test("declared dimensions must be positive integers matching both PNG axes", () => {
  for (const change of [
    { width: 0 },
    { height: 1.5 },
    { width: "97" },
    { width: 96 },
    { height: 98 },
  ]) {
    assert.throws(
      () => parseTemplate(withImage(official, change)),
      /\.wplace|PNG/,
      JSON.stringify(change),
    );
  }
});

test("only PNG data URLs with valid Base64 syntax are accepted", () => {
  const url = official.image.dataUrl;
  for (const dataUrl of [
    null,
    url.replace("image/png", "image/jpeg"),
    url.slice(0, 200) + " " + url.slice(201),
    url.slice(0, -1), // Only one of the two padding characters removed.
  ]) {
    assert.throws(() => parseTemplate(withImage(official, { dataUrl })), /\.wplace|PNG/);
  }
});

const prefix = "data:image/png;base64,";
const png = Buffer.from(road.image.dataUrl.slice(prefix.length), "base64");
const idat = png.indexOf("IDAT") - 4;
const iend = png.length - 12;

function parsePng(bytes) {
  const dataUrl = prefix + bytes.toString("base64");
  return parseTemplate(withImage(road, { dataUrl }));
}

function chunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

test("consecutive IDAT chunks can split the same image stream", () => {
  const data = png.subarray(idat + 8, iend - 4);
  const split = Buffer.concat([
    png.subarray(0, idat),
    chunk("IDAT", data.subarray(0, 5)),
    chunk("IDAT", data.subarray(5)),
    png.subarray(iend),
  ]);
  assert.equal(parsePng(split).image.width, road.image.width);
});

test("PNG signature, IHDR checksum and color format are checked independently", () => {
  const badSignature = Buffer.from(png);
  badSignature[0] = 0;
  assert.throws(() => parsePng(badSignature), /PNG/);
  const badCrc = Buffer.from(png);
  badCrc[29] ^= 1;
  assert.throws(() => parsePng(badCrc), /PNG/);

  // Recompute the CRC so a checksum mismatch cannot mask a format error.
  for (const [offset, value] of [[24, 16], [25, 1], [26, 1], [27, 1], [28, 2]]) {
    const bytes = Buffer.from(png);
    bytes[offset] = value;
    chunk("IHDR", bytes.subarray(16, 29)).copy(bytes, 8);
    assert.throws(() => parsePng(bytes), /PNG/, "IHDR byte " + offset);
  }
});

test("PNG chunk lengths, indexed palette, image data and final chunk are required", () => {
  const badLength = Buffer.from(png);
  badLength.writeUInt32BE(iend - idat, idat);
  const cases = {
    badLength,
    missingPalette: Buffer.concat([png.subarray(0, 33), png.subarray(idat)]),
    missingData: Buffer.concat([png.subarray(0, idat), png.subarray(iend)]),
    missingEnd: png.subarray(0, iend),
    truncated: png.subarray(0, -1),
  };
  for (const [reason, bytes] of Object.entries(cases))
    assert.throws(() => parsePng(bytes), /PNG/, reason);
});
