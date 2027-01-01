import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { generateRoad } from "../road.js";
import { palette } from "../palette.js";
import { overlayFrame } from "../overlay-colors.js";
import { parseTemplate, LIMIT } from "../template.js";
import { SCALE, toWplaceURL } from "../utils.js";
import { importPng } from "../editor.js";
import { checkUploadPng, countPainted, readFrame, toTemplate } from "../editor-png.js";
import { loadPublic, templateId, splitFiles } from "../editor-io.js";
import {
  beginStroke, boundsOf, checkSize, crop, differences, drawLine, gaps, histogram, history, isGap,
  merge, offsetFor, rectOf, replaceColor, splitRects, strokeStats, transform, unevenEdges,
} from "../editor-core.js";

const sql = readFileSync(new URL("../migrations/0002_official_roundabout.sql", import.meta.url), "utf8");
const official = parseTemplate(sql.slice(sql.indexOf("{"), sql.lastIndexOf("}") + 1));
const road = generateRoad({
  kind: "arc", center: toWplaceURL(10000.5, 10000.5), radius: 20, startAngle: 0, endAngle: 180,
});
const image = (width, data, x = 100, y = 200) => ({
  width, height: data.length / width, x, y, pixels: Uint32Array.from(data),
});
const bytes = template => Buffer.from(template.image.dataUrl.split(",")[1], "base64");

test("edge check finds isolated changes on straight borders without modifying the image", () => {
  const sample = image(5, [0,0,1,0,0, 1,1,1,1,1, 1,1,0,1,1]);
  const before = sample.pixels.slice();
  const result = unevenEdges(sample);
  assert.equal(result.count, 2);
  assert.equal(result.marks[2] + result.marks[12], 2);
  assert.deepEqual(sample.pixels, before);
  assert.equal(unevenEdges(transform(sample, "cw")).count, 2);
  assert.equal(unevenEdges(sample, 2).count, 0);
  assert.equal(unevenEdges(image(5, [0,0,1,1,1, 1,1,1,1,1])).count, 0);
  assert.equal(unevenEdges(image(5, [0,0,1,0,0])).count, 0);
});

test("official RGBA and generated indexed overlays preserve metadata and exact counts", async () => {
  const original = await readFrame(official), stats = histogram(original);
  assert.equal(stats.total, 2073);
  assert.deepEqual([...stats.counts], [754, 1319]);
  assert.deepEqual(rectOf(official), { x: 1023952, y: 1023952, width: 97, height: 97 });
  for (const template of [official, road]) {
    const frame = await readFrame(template);
    const next = await toTemplate(template, frame, histogram(frame));
    assert.deepEqual(await readFrame(parseTemplate(JSON.stringify(next))), frame);
    assert.equal(next.id, template.id);
    assert.deepEqual(next.bounds, template.bounds);
    assert.notEqual(next.image, template.image);
    assert.equal(next.colorMetric, template.colorMetric);
  }
});

test("only merging snaps the official half-cell bounds when the footprint is unchanged", async () => {
  const base = await readFrame(official);
  const layer = image(1, [0x123456ff], base.x, base.y);
  const merged = merge(base, layer, offsetFor(base, layer, "bounds"));
  const stats = histogram(merged);
  const edited = await toTemplate(official, merged, stats);
  assert.deepEqual(edited.bounds, official.bounds);
  const output = await toTemplate(official, merged, stats, undefined, true);
  assert.notDeepEqual(output.bounds, official.bounds);
  assert.deepEqual(output.bounds, boundsOf({ x: 1023952, y: 1023952, width: 97, height: 97 }));
  assert.deepEqual(await readFrame(output), merged);
  assert.equal(output.id, official.id);
  assert.equal(output.name, official.name);
});

test("transparent pixels, black, off-palette colors and partial alpha are distinct", async () => {
  const f = image(3, [0, 255, 0x12345601, 0x123456ff, 0x12345601, 0xffffffff]);
  const stats = histogram(f);
  assert.equal(stats.total, 5);
  assert.equal(stats.partial, 2);
  assert.deepEqual([...stats.colors], [255, 0x12345601, 0x123456ff, 0xffffffff]);
  assert.deepEqual([...stats.counts], [1, 2, 1, 1]);
  assert.deepEqual([...replaceColor(f, 0x12345601, 0).pixels], [0, 255, 0, 0x123456ff, 0, 0xffffffff]);
  assert.equal(replaceColor(f, 12, 0), f);
  for (const encoding of [stats, undefined]) {
    const t = await toTemplate(road, f, encoding);
    assert.deepEqual(await readFrame(t), f);
    const placed = await importPng(new File([bytes(t)], "半透明.PNG"));
    assert.equal(placed.name, "半透明");
    assert.equal(placed.schemaVersion, "1");
    assert.deepEqual(await readFrame(placed), { ...f, x: SCALE / 2 - 1, y: SCALE / 2 - 1 });
  }
});

test("indexed PNG packs odd rows MSB first at every palette cutoff, then falls back to RGBA", async () => {
  for (const [n, depth] of [[0, 1], [1, 1], [2, 2], [3, 2], [4, 4], [15, 4], [16, 8],
    [255, 8], [256, 8], [4097, 8]]) {
    const colors = Array.from({ length: n }, (_, i) => 0x81234500 + 256 * i + (i % 2 ? 255 : 1));
    const palette = [0, ...colors], width = 17;
    const data = Array.from({ length: width * (Math.ceil(n / width) + 2) },
      (_, i) => palette[i % palette.length]);
    const frame = image(width, data), stats = histogram(frame);
    assert.deepEqual([...stats.colors], colors);
    assert.equal(stats.total, data.filter(Boolean).length);
    assert.equal(stats.partial, data.filter(c => (c & 255) === 1).length);
    const output = await toTemplate(road, frame, stats);
    const png = bytes(output);
    assert.equal(png[24], depth);
    assert.equal(png[25], n < 256 ? 3 : 6);
    assert.deepEqual(await readFrame(output), frame);
    if (n >= 256) continue;
    const idat = png.indexOf("IDAT");
    const rows = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    const stride = Math.ceil(width * depth / 8) + 1;
    assert.equal(rows.length, stride * frame.height);
    for (let y = 0; y < frame.height; y++) {
      assert.equal(rows[y * stride], 0);
      const bits = [...rows.subarray(y * stride + 1, (y + 1) * stride)]
        .map(b => b.toString(2).padStart(8, "0")).join("");
      const expected = data.slice(y * width, (y + 1) * width)
        .map(c => palette.indexOf(c).toString(2).padStart(depth, "0")).join("");
      assert.equal(bits, expected.padEnd(bits.length, "0"));
    }
  }
});

test("opaque palettes use index zero for a color and fit all 256 entries", async () => {
  for (const [n, depth] of [[2, 1], [4, 2], [16, 4], [256, 8], [257, 8]]) {
    const colors = Array.from({ length: n }, (_, i) => i * 256 + 255);
    const frame = image(n, [...colors, ...colors.reverse()]);
    const output = await toTemplate(road, frame, histogram(frame));
    const data = bytes(output);
    assert.equal(data[24], depth);
    assert.equal(data[25], n <= 256 ? 3 : 6);
    if (n <= 256) {
      assert.equal(data.readUInt32BE(data.indexOf("PLTE") - 4), n * 3);
      assert.equal(data.indexOf("tRNS"), -1);
    }
    assert.deepEqual(await readFrame(output), frame);
  }
  const frame = image(256, Array.from({ length: 256 }, (_, i) => i * 256 + (i ? 255 : 1)));
  const output = await toTemplate(road, frame, histogram(frame));
  assert.equal(bytes(output)[25], 3);
  assert.deepEqual(await readFrame(output), frame);
});

function chunk(name, data) {
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length);
  result.write(name, 4);
  result.set(data, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}

function png(width, height, depth, type, interlaced, rows, extra = []) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([depth, type, 0, 0, interlaced], 8);
  return new File([
    bytes(road).subarray(0, 8), chunk("IHDR", header), ...extra,
    chunk("IDAT", deflateSync(Uint8Array.from(rows))), chunk("IEND", []),
  ], "test.png");
}

function randomSamples() {
  let seed = 1;
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
}

test("a one-pixel edit of a staggered 1536px opaque 16-color PNG can retry at 8 bits", async () => {
  const width = 1536, height = 1536, stride = width + 1;
  const rows = Buffer.alloc(stride * height);
  const colors = Buffer.from(Object.values(palette).slice(0, 16).map(c => c.slice(1)).join(""), "hex");
  const random = randomSamples();
  // A one-pixel shift preserves byte matches at depth 8, but not at depth 4.
  for (let y = 0; y < height; y += 2) {
    const start = y * stride + 1;
    for (let x = 0; x < width; x++) {
      rows[start + x] = rows[start + stride + (x + 1) % width] = random() >>> 28;
    }
  }
  const template = await importPng(png(width, height, 8, 3, 0, rows, [chunk("PLTE", colors)]));
  const frame = await readFrame(template);
  const point = { x: 0, y: 0 };
  assert.ok(drawLine(frame, point, point, 0x000000ff, "none"));
  const stats = histogram(frame);
  assert.equal(stats.colors.length, 16);
  assert.equal(stats.total, width * height);
  const output = await toTemplate(template, frame, stats);
  assert.deepEqual([...bytes(output).subarray(24, 26)], [8, 3]);
  assert.ok(Buffer.byteLength(JSON.stringify(output)) <= LIMIT);
  assert.deepEqual(await readFrame(output), frame);
});

test("a horizontal 256-color walk fits after a one-pixel edit and mod4000 split using Sub", async () => {
  const width = 1280, height = 1024, stride = width + 1;
  const rows = Buffer.alloc(stride * height), random = randomSamples();
  const palette = Buffer.alloc(3 * 256);
  for (let i = 0; i < 256; i++) palette.fill(i, 3 * i, 3 * i + 3);
  for (let y = 0; y < height; y++) {
    const start = y * stride;
    rows[start] = 1;
    rows[start + 1] = random() >>> 24;
    for (let x = 2; x <= width; x++) rows[start + x] = (random() >>> 27) - 16;
  }
  const template = await importPng(png(width, height, 8, 3, 0, rows, [chunk("PLTE", palette)]));
  const frame = await readFrame(template);
  frame.x = frame.y = 4000;
  const parts = await splitFiles(template, frame, 4000, new AbortController().signal, () => {});
  assert.equal(parts.length, 1);
  assert.deepEqual(await readFrame(parseTemplate(new TextDecoder().decode(parts[0].bytes))), frame);
  frame.pixels[0] = 255;
  const output = await toTemplate(template, frame, histogram(frame));
  const data = bytes(output), idat = data.indexOf("IDAT");
  assert.deepEqual([...data.subarray(24, 26)], [8, 3]);
  assert.equal(inflateSync(data.subarray(idat + 4, idat + 4 + data.readUInt32BE(idat - 4)))[0], 1);
  assert.ok(Buffer.byteLength(JSON.stringify(output)) <= LIMIT);
  assert.deepEqual(await readFrame(output), frame);
});

test("a 256-color vertical fade survives editing and chunk export without changing pixels", async () => {
  const width = 4096, height = 1024, stride = width + 1;
  const rows = Buffer.alloc(stride * height), random = randomSamples();
  const palette = Buffer.alloc(3 * 256);
  for (let i = 0; i < 256; i++) palette[3 * i] = i;
  for (let x = 1; x <= width; x++) rows[x] = random() >>> 24;
  for (let y = 1; y < height; y++) {
    rows[y * stride] = 2;
    for (let x = 1; x <= width; x++)
      rows[y * stride + x] = Math.floor(rows[x] * (height - 1 - y) / (height - 1)) -
        Math.floor(rows[x] * (height - y) / (height - 1));
  }
  const template = await importPng(png(width, height, 8, 3, 0, rows, [chunk("PLTE", palette)]));
  const frame = await readFrame(template);
  frame.pixels[0] = 255;
  frame.x = frame.y = 4000;
  const output = await toTemplate(template, frame, histogram(frame));
  assert.deepEqual(await readFrame(output), frame);
  const parts = await splitFiles(output, frame, 4000, new AbortController().signal, () => {});
  assert.equal(parts.length, 2);
  for (const [i, part] of parts.entries()) {
    const saved = parseTemplate(new TextDecoder().decode(part.bytes));
    assert.deepEqual(await readFrame(saved), crop(frame, splitRects(frame, 4000)[i]));
  }
});

test("a vertical fade with unrelated columns fits after a one-pixel edit using Up", async () => {
  const width = 2048, height = 2048, stride = width * 4 + 1;
  const rows = Buffer.alloc(stride * height), random = randomSamples();
  for (let x = 0; x < width; x++) rows.writeUInt32BE(((random() & 0xffffff00) | 255) >>> 0, 1 + x * 4);
  for (let y = 1; y < height; y++) {
    rows[y * stride] = 2;
    for (let i = 1; i < stride; i++) {
      if (i % 4 === 0) continue;
      const value = rows[i];
      rows[y * stride + i] = Math.floor(value * (height - 1 - y) / (height - 1)) -
        Math.floor(value * (height - y) / (height - 1));
    }
  }
  const template = await importPng(png(width, height, 8, 6, 0, rows));
  const frame = await readFrame(template);
  const point = { x: 0, y: 0 };
  assert.ok(drawLine(frame, point, point, 0x000000ff, "none"));
  const output = await toTemplate(template, frame, histogram(frame));
  const data = bytes(output), idat = data.indexOf("IDAT");
  const encoded = inflateSync(data.subarray(idat + 4, idat + 4 + data.readUInt32BE(idat - 4)));
  assert.equal(encoded[stride], 2);
  assert.ok(Buffer.byteLength(JSON.stringify(output)) <= LIMIT);
  assert.deepEqual(await readFrame(output), frame);
});

test("over-budget compression stops before sending the entire raster", async t => {
  const width = 1024, height = 1024;
  const frame = { x: 0, y: 0, width, height, pixels: new Uint32Array(width * height).fill(255) };
  // A pass-through compressor deterministically exceeds the budget on every attempt.
  const attempts = [];
  t.mock.method(globalThis, "CompressionStream", function () {
    const attempt = { bytes: 0 };
    attempts.push(attempt);
    return new TransformStream({
      transform(block, controller) {
        attempt.bytes += block.byteLength;
        controller.enqueue(block);
      },
    });
  });
  await assert.rejects(toTemplate(road, frame, undefined), /1.5 MB/);
  assert.ok(attempts.length > 0);
  for (const { bytes } of attempts) {
    assert.ok(bytes > 0 && bytes < (width * 4 + 1) * height, "compressed " + bytes + " bytes");
  }
  // A single row may itself exceed the upload budget.
  attempts.length = 0;
  const wide = { x: 0, y: 0, width: 2000000, height: 1, pixels: new Uint32Array(2000000) };
  for (let i = 0; i < wide.width; i++) wide.pixels[i] = (i % 256) * 256 + 255;
  await assert.rejects(toTemplate(road, wide, histogram(wide)), /1.5 MB/);
  assert.equal(attempts.length, 2); // Unfiltered, then Sub; Up cannot help a single row.
  for (const { bytes } of attempts) assert.ok(bytes > 0 && bytes < wide.width + 1);
});

test("PNG import hands pixels to the first edit only, respecting placement and aborts", async t => {
  const inflate = t.mock.method(globalThis, "DecompressionStream");
  const template = await importPng(png(2, 1, 8, 0, 0, [0, 0, 255]));
  assert.equal(inflate.mock.callCount(), 1);
  const expected = image(2, [255, 0xffffffff]);
  const placed = { ...template, bounds: boundsOf(expected) };
  await assert.rejects(readFrame(placed, AbortSignal.abort()), { name: "AbortError" });
  const working = await readFrame(placed);
  assert.equal(inflate.mock.callCount(), 1);
  assert.deepEqual(working, expected);
  working.pixels[0] = 0;
  assert.deepEqual(await readFrame(placed), expected);
  assert.equal(inflate.mock.callCount(), 2);
});

test("draft count hands pixels to the editor, never the difference baseline", async t => {
  const inflate = t.mock.method(globalThis, "DecompressionStream");
  const draft = structuredClone(official);
  const total = await countPainted(draft);
  const edited = await readFrame(draft);
  assert.equal(inflate.mock.callCount(), 1);
  assert.ok(total > 0 && total < edited.pixels.length);
  edited.pixels.fill(0);
  assert.equal(histogram(await readFrame(draft)).total, total);
  assert.equal(inflate.mock.callCount(), 2);
});

test("replacing the imported image data cannot reuse stale pixels", async () => {
  const template = await importPng(png(1, 1, 8, 0, 0, [0, 0]));
  const replacement = await importPng(png(1, 1, 8, 0, 0, [0, 255]));
  template.image.dataUrl = replacement.image.dataUrl;
  assert.deepEqual([...(await readFrame(template)).pixels], [0xffffffff]);
});

test("a one-pixel edit of a 1,440,000-pixel gradient retries full-color PNG with Sub", async () => {
  const width = 1200, height = 1200, stride = width * 4 + 1;
  const rows = Buffer.alloc(stride * height);
  // Up-filtered input: green increments by one per row, red and blue vary horizontally.
  const up = Buffer.from([0, 1, 0, 0]);
  for (let x = 0; x < width; x++) rows.set([x, 0, x >>> 2, 255], 1 + x * 4);
  for (let y = 1; y < height; y++) {
    rows[y * stride] = 2;
    rows.fill(up, y * stride + 1, (y + 1) * stride);
  }
  const template = await importPng(png(width, height, 8, 6, 0, rows));
  const frame = await readFrame(template);
  assert.equal(frame.pixels[width * 17 + 8], 0x081102ff);
  const point = { x: 600, y: 600 };
  assert.ok(drawLine(frame, point, point, 0x12345601, "none"));
  const output = await toTemplate(template, frame, histogram(frame));
  const data = bytes(output), idat = data.indexOf("IDAT");
  assert.equal(data[25], 6);
  const encoded = inflateSync(data.subarray(idat + 4, idat + 4 + data.readUInt32BE(idat - 4)));
  for (let y = 0; y < height; y++) assert.equal(encoded[y * stride], 1);
  assert.ok(Buffer.byteLength(JSON.stringify(output)) <= LIMIT);
  assert.deepEqual(await readFrame(output), frame);
});

test("Sub retry accounts for UTF-8 metadata and the exact Base64 size of the whole template", async () => {
  const frame = image(512, Array.from({ length: 512 }, (_, i) => i * 256 + 255));
  const stats = histogram(frame);
  const template = await toTemplate({ ...road, note: "" }, frame, stats);
  const room = LIMIT - Buffer.byteLength(JSON.stringify(template));
  template.note = "あ".repeat(Math.floor(room / 3)) + "x".repeat(room % 3);
  assert.deepEqual(await toTemplate(template, frame, stats), template);
  template.note += "x";
  const output = await toTemplate(template, frame, stats);
  assert.equal(output.note, template.note);
  assert.ok(bytes(output).length < bytes(template).length);
  assert.deepEqual(await readFrame(output), frame);
  template.note += "x".repeat(4096);
  await assert.rejects(toTemplate(template, frame, stats), /1.5 MB/);
});

test("PNG filters, packed samples, transparency key, 16-bit and Adam7 scan order", async () => {
  const pixels = async file => {
    const template = await importPng(file);
    await checkUploadPng(template.image);
    return [...(await readFrame(template)).pixels];
  };
  const rgba = v => v * 0x1010100 + 255;
  assert.deepEqual(await pixels(png(2, 5, 8, 0, 0, [
    0, 2, 4, 1, 3, 2, 2, 1, 1, 3, 3, 2, 4, 1, 1,
  ])), [2, 4, 3, 5, 4, 6, 5, 7, 6, 8].map(rgba));
  assert.deepEqual(await pixels(png(3, 1, 1, 0, 0, [0, 0b10100000],
    [chunk("tRNS", [0, 0])])), [0xffffffff, 0, 0xffffffff]);
  // Padding bits are not palette indices; Up reconstructs the next packed byte.
  assert.deepEqual(await pixels(png(3, 2, 2, 3, 0, [0, 0b00011011, 2, 0],
    [chunk("PLTE", [0,0,0, 1,1,1, 2,2,2])])), [0, 1, 2, 0, 1, 2].map(rgba));
  assert.deepEqual(await pixels(png(1, 1, 16, 4, 0, [0, 255, 255, 128, 0])), [0xffffff80]);
  assert.deepEqual(await pixels(png(2, 1, 16, 4, 0, [0, 0, 0, 0, 1, 0, 0, 255, 254])), [0, 255]);
  assert.deepEqual(await pixels(png(3, 3, 8, 0, 1, [
    0, 1, 0, 3, 0, 7, 9, 0, 2, 0, 8, 0, 4, 5, 6,
  ])), [1, 2, 3, 4, 5, 6, 7, 8, 9].map(rgba));
});

test("16-bit imports keep the original PNG and high-byte alpha through two saved flips", async () => {
  const rows = Buffer.alloc(256 * (1 + 256 * 4));
  for (let alpha = 0; alpha < 65536; alpha++)
    rows.writeUInt16BE(alpha, 4 * alpha + (alpha >>> 8) + 3);
  const file = png(256, 256, 16, 4, 0, rows);
  let template = await importPng(file);
  assert.deepEqual(bytes(template), Buffer.from(await file.arrayBuffer()));
  let frame = await readFrame(template);
  assert.equal(frame.pixels[4000], 15);
  assert.equal(frame.pixels[4095], 15);
  assert.equal(frame.pixels[4096], 16);
  const original = frame.pixels.slice();
  for (let i = 0; i < 2; i++) {
    assert.equal(histogram(overlayFrame(frame, template)).total, 61440);
    const next = transform(frame, "flipX");
    template = await toTemplate(template, next, histogram(next));
    frame = await readFrame(template);
  }
  assert.deepEqual(frame.pixels, original);
  assert.equal(histogram(overlayFrame(frame, template)).total, 61440);
});

test("16-bit RGB uses high bytes but transparency keys compare the full samples", async () => {
  const key = [0, 255, 1, 255, 254, 0];
  const file = png(2, 1, 16, 2, 0, [0, ...key, 0, 254, 1, 255, 254, 0], [chunk("tRNS", key)]);
  const frame = await readFrame(await importPng(file));
  assert.deepEqual([...frame.pixels], [0, 0x0001feff]);
});

test("only blank PNG stems use the fallback template name", async () => {
  const file = png(1, 1, 8, 0, 0, [0, 255]);
  for (const name of [".png", "   .PNG", "\u3000.png"])
    assert.equal((await importPng(new File([file], name))).name, "PNG");
  assert.equal((await importPng(new File([file], " old name .png"))).name, " old name ");
});

async function checkPng(file) {
  const data = Buffer.from(await file.arrayBuffer());
  await checkUploadPng({
    dataUrl: "data:image/png;base64," + data.toString("base64"),
    width: data.readUInt32BE(16), height: data.readUInt32BE(20),
  });
}

test("upload transparency respects color type, sample depth and optional truecolor palette", async () => {
  const palette = chunk("PLTE", [1, 2, 3]), key = chunk("tRNS", [0, 1, 0, 2, 0, 3]);
  await checkPng(png(1, 1, 8, 2, 0, [0, 1, 2, 3], [palette, key]));
  await checkPng(png(1, 1, 16, 0, 0, [0, 1, 0], [chunk("tRNS", [1, 0])]));
  for (const file of [
    png(1, 1, 8, 2, 0, [0, 1, 2, 3], [key, palette]),
    png(1, 1, 8, 2, 0, [0, 1, 2, 3], [key, key]),
    png(1, 1, 8, 0, 0, [0, 1], [chunk("tRNS", [1])]),
    png(1, 1, 1, 0, 0, [0, 0], [chunk("tRNS", [0, 2])]),
    png(1, 1, 8, 6, 0, [0, 1, 2, 3, 255], [key]),
  ]) await assert.rejects(checkPng(file), /透過色/);
});

test("indexed uploads validate every packed sample but ignore each pass's padding", async () => {
  for (const depth of [1, 2, 4, 8]) {
    const palette = chunk("PLTE", Buffer.alloc(3 * (2 ** depth - 1)));
    const count = 8 / depth;
    for (let tail = 1; tail <= count; tail++) {
      const padding = (1 << (8 - tail * depth)) - 1;
      const check = (a, b) => checkPng(png(count + tail, 1, depth, 3, 0, [0, a, b], [palette]));
      await check(0, padding);
      await assert.rejects(check(2 ** depth - 1, padding), /展開/);
      await assert.rejects(check(0, (1 << (8 - (tail - 1) * depth)) - 1), /展開/);
    }
  }
  const check = delta => checkPng(png(3, 3, 2, 3, 1, [
    0, 0x3f, 0, 0x7f, 0, 0x1f, 2, 0x3f, 2, delta, 0, 0x1b,
  ], [chunk("PLTE", Buffer.alloc(9))]));
  await check(0x41);
  // Up adds the previous row's padding too: 0x3f + 0x81 = 0xc0 (index 3).
  await assert.rejects(check(0x81), /展開/);
});

test("reject bad PNG signatures, oversized input, invalid chunks and excessive decompression", async () => {
  const bad = bytes(road);
  bad[bad.indexOf("IDAT") + 4] ^= 1;
  await assert.rejects(importPng(new File([bad], "bad.png")), /破損/);
  await assert.rejects(importPng(new File(["jpeg"], "not.png")), /PNG/);
  await assert.rejects(importPng({ size: LIMIT + 1 }), /1.5 MB/);
  await assert.rejects(importPng(png(1, 1, 8, 0, 0, [0, 0, 0])), /展開/);
  await assert.rejects(importPng(png(4096, 1025, 8, 0, 0, [])), /4,194,304/);
  checkSize(4096, 1024);
  assert.throws(() => boundsOf({ x: SCALE - 1, y: 0, width: 2, height: 1 }), /地図/);
});

test("turns retain center pixel, flips are reversible and the input is untouched", () => {
  const f = image(3, [1, 2, 3, 4, 5, 6]);
  const rotated = transform(f, "cw");
  assert.deepEqual(rotated, image(2, [4, 1, 5, 2, 6, 3]));
  assert.deepEqual(transform(rotated, "ccw"), f);
  assert.deepEqual(transform(f, "flipX"), image(3, [3, 2, 1, 6, 5, 4]));
  assert.deepEqual(transform(f, "flipY"), image(3, [4, 5, 6, 1, 2, 3]));
  const even = image(4, [1, 2, 3, 4]);
  assert.deepEqual(transform(even, "cw"), image(1, [1, 2, 3, 4], 102, 198));
  assert.throws(() => transform({ ...even, y: 1 }, "cw"), /地図/);
});

test("mirrored drawing interpolates, respects center axes, erases and ignores out-of-bounds input", () => {
  const f = image(5, Array(25).fill(0));
  const start = { x: 0, y: 0 }, mid = { x: 2, y: 2 };
  assert.equal(drawLine(f, start, mid, 255, "both"), true);
  assert.equal(histogram(f).total, 9);
  assert.equal(drawLine(f, mid, start, 255, "point"), false);
  drawLine(f, start, mid, 0, "x");
  assert.equal(histogram(f).total, 4);
  drawLine(f, start, { x: 4, y: 0 }, 255, "y");
  assert.equal(histogram(f).total, 12);
  assert.equal(drawLine(f, start, { x: 5, y: 1 }, 255), false);
});

test("bounds, relative and connection alignment merge negative offsets, clipping nothing", () => {
  const base = image(2, [1, 2, 0, 4]);
  const layer = image(2, [5, 6, 7, 0], 99, 200);
  const delta = { x: -1, y: 0 };
  assert.deepEqual(offsetFor(base, layer, "bounds"), delta);
  assert.deepEqual(offsetFor(base, layer, "relative", delta), delta);
  assert.deepEqual(offsetFor(base, layer, "anchor", { x: 0, y: 1 }, { x: 1, y: 1 }), delta);
  assert.deepEqual(merge(base, layer, delta), image(3, [5, 6, 2, 7, 0, 4], 99, 200));
  assert.deepEqual(merge(base, layer, delta, true), image(3, [5, 1, 2, 7, 0, 4], 99, 200));
  assert.throws(() => offsetFor(base, layer, "anchor", delta, delta), /接続点/);
  assert.throws(() => merge(base, layer, { x: 10000, y: -1000 }));
  assert.throws(() => merge(base, layer, { x: 10000, y: 10000 }), /画素/);
});

test("diff covers removed cells outside the current image; gap checks distinguish diagonals and bends", () => {
  assert.deepEqual(differences(image(3, [1, 2, 3]), image(3, [2, 4, 5], 101)),
    { added: 1, removed: 1, changed: 1 });
  assert.equal(gaps(image(3, [1, 0, 1])).count, 1);
  assert.equal(gaps(image(1, [1, 0, 1])).count, 1);
  assert.equal(gaps(image(3, [1, 2, 1]), 1).count, 1);
  assert.equal(gaps(image(3, [1, 2, 1])).count, 0);
  assert.equal(gaps(image(3, [1, 0, 0, 0, 0, 0, 0, 0, 1])).marks[4], 1);
  assert.equal(gaps(image(2, [1, 1, 1, 0])).count, 0);
});

test("gaps matches isGap at every cell for all colors and a single color, including edges", () => {
  const ink = 0xffffffff, other = 0x12345601;
  for (const [width, height] of [[1, 5], [5, 1], [2, 4], [4, 2], [3, 3]]) {
    const length = width * height;
    for (let mask = 0; mask < 1 << length; mask++) {
      for (const target of [0, ink]) {
        const f = image(width, Array.from({ length }, (_, i) => {
          if (mask & (1 << i)) return target || (i % 2 ? ink : other);
          return target && i % 2 ? other : 0;
        }));
        const marks = new Uint8Array(length);
        let count = 0;
        for (let i = 0; i < length; i++) {
          marks[i] = isGap(f, i % width, Math.floor(i / width), target);
          count += marks[i];
        }
        assert.deepEqual(gaps(f, target), { marks, count });
      }
    }
  }
});

test("undo/redo keeps snapshots bounded and drops the old branch on edit", () => {
  const entry = n => ({ frame: image(1, [n]), template: road });
  const h = history(entry(1));
  for (let i = 2; i <= 50; i++) h.push(entry(i));
  for (let i = 0; i < 40; i++) h.undo();
  assert.equal(h.canUndo, false);
  assert.equal(h.current.frame.pixels[0], 18);
  h.redo();
  assert.equal(h.current.frame.pixels[0], 19);
  h.push(entry(99));
  assert.equal(h.canRedo, false);
});

test("stroke rollback, palette deltas, flips, merges and full snapshots share reversible history", async () => {
  const base = image(64, Array.from({ length: 64 }, (_, i) => [0, 0x12345601, 0x123456ff, 255][i % 4]));
  const entry = async (frame, stats = histogram(frame)) =>
    ({ frame, stats, template: await toTemplate(road, frame, stats) });
  const h = history(await entry(base)), expected = [base.pixels.slice()];
  const at = x => ({ x, y: 0 });
  const preview = beginStroke(base, 0xff000080, "both");
  preview.draw(at(0), at(40));
  preview.reset();
  assert.deepEqual(base.pixels, expected[0]);
  preview.draw(at(1), at(2));
  preview.reset();
  assert.deepEqual(base.pixels, expected[0]);
  assert.equal(preview.finish(), undefined);

  async function paint(x, end, color) {
    const { frame, stats } = h.current;
    const stroke = beginStroke(frame, color, "x");
    stroke.draw(at(x), at(end));
    stroke.draw(at(end), at(x));
    const patch = stroke.finish();
    const next = strokeStats(frame, stats, patch.changes);
    assert.deepEqual(next, histogram(frame));
    h.push(await entry(frame, next), patch);
    expected.push(frame.pixels.slice());
    return patch;
  }
  async function bulk(frame) {
    h.push(await entry(frame));
    expected.push(frame.pixels.slice());
  }
  assert.equal((await paint(1, 1, 0)).changes.length, 4);
  await bulk(transform(h.current.frame, "flipX"));
  await paint(0, 2, 0xfedcba03);
  assert.ok((await paint(0, 63, 0xffffffff)).snapshot);
  await paint(2, 5, 0);
  await bulk(merge(h.current.frame, image(2, [0, 0x12345601]), { x: -1, y: 0 }));
  await paint(0, 1, 255);
  async function check(i) {
    const { frame, stats, template } = h.current;
    assert.deepEqual(frame.pixels, expected[i]);
    assert.deepEqual(stats, histogram(frame));
    assert.deepEqual(await readFrame(template), frame);
  }
  for (let i = expected.length - 2; i >= 0; i--) {
    h.undo();
    await check(i);
  }
  for (let i = 1; i < expected.length; i++) {
    h.redo();
    await check(i);
  }
  h.undo();
  await paint(0, 1, 0x12345601);
  assert.equal(h.canRedo, false);
});

test("undoing a move after a snapshot stroke cannot resurrect the painted buffer", () => {
  const frame = image(32, new Array(32).fill(0));
  const entry = frame => ({ frame, template: road });
  const h = history(entry(frame));
  const moved = { ...frame, x: frame.x + 100 };
  h.push(entry(moved));
  const stroke = beginStroke(moved, 255);
  stroke.draw({ x: 0, y: 0 }, { x: 31, y: 0 });
  const patch = stroke.finish();
  assert.ok(patch.snapshot);
  h.push(entry(moved), patch);
  for (let i = 0; i < 2; i++) {
    h.undo();
    assert.equal(h.current.frame.x, moved.x);
    assert.ok(h.current.frame.pixels.every(p => !p));
    h.undo();
    assert.equal(h.current.frame.x, frame.x);
    assert.ok(h.current.frame.pixels.every(p => !p));
    h.redo();
    assert.ok(h.current.frame.pixels.every(p => !p));
    h.redo();
    assert.equal(h.current.frame.x, moved.x);
    assert.ok(h.current.frame.pixels.every(p => p === 255));
  }
});

test("32 placement edits share one large buffer without evicting earlier positions", () => {
  const frame = { width: 2005, height: 2005, x: 0, y: 0, pixels: new Uint32Array(2005 * 2005) };
  const h = history({ frame, template: road });
  for (let x = 1; x <= 32; x++) h.push({ frame: { ...frame, x }, template: road });
  for (let x = 31; x >= 0; x--) {
    h.undo();
    assert.equal(h.current.frame.x, x);
    assert.equal(h.current.frame.pixels, frame.pixels);
  }
});

test("32 single-cell edits on a large image reuse one pixel buffer within the history budget", () => {
  const pixels = new Uint32Array(2005 * 2005);
  const frame = { width: 2005, height: 2005, x: 0, y: 0, pixels };
  const h = history({ frame, template: road });
  for (let x = 0; x < 32; x++) {
    const stroke = beginStroke(frame, 0xabcdef01);
    stroke.draw({ x, y: 0 }, { x, y: 0 });
    const patch = stroke.finish();
    assert.equal(patch.changes.byteLength, 8);
    h.push({ frame, template: road }, patch);
  }
  for (let x = 31; x >= 0; x--) {
    assert.ok(h.canUndo);
    h.undo();
    assert.equal(h.current.frame.pixels, pixels);
    assert.equal(pixels[x], 0);
  }
  assert.equal(h.canUndo, false);
});

test("mod1000 and mod4000 split both axes into parseable distinct overlays with no missing cells", async () => {
  const f = image(3, [1, 2, 0, 4, 5, 6, 7, 8, 9], 3999, 3998);
  for (const mod of [1000, 4000]) {
    const parts = splitRects(f, mod);
    assert.equal(parts.length, 4);
    assert.deepEqual(crop(f, parts[0]), image(1, [1, 4], 3999, 3998));
    const files = await splitFiles(road, f, mod, new AbortController().signal, () => {});
    const ids = new Set();
    let result;
    for (const { name, bytes } of files) {
      assert.ok(name.endsWith(".wplace"));
      const t = parseTemplate(new TextDecoder().decode(bytes));
      ids.add(t.id);
      const part = await readFrame(t);
      result = result ? merge(result, part, offsetFor(result, part, "bounds")) : part;
    }
    assert.equal(ids.size, 4);
    assert.deepEqual(result, f);
    assert.equal(files.reduce((n, p) => n + p.count, 0), 8);
  }
  assert.equal(splitRects({ ...f, x: 1000, y: 999, width: 1000, height: 1 }, 1000).length, 1);
  assert.equal(splitRects({ ...f, x: 999, y: 999 }, 4000).length, 1);
  assert.throws(() => splitRects(f, 0));
});

test("split keeps empty parts by default and can skip them without dropping partial alpha", async () => {
  const signal = new AbortController().signal;
  for (const mod of [1000, 4000]) {
    const f = image(3, [0, 0x12345601, 0, 255, 0, 0], 3999, 3999);
    const all = await splitFiles(road, f, mod, signal, () => {});
    assert.deepEqual(all.map(file => file.count), [0, 1, 1, 0]);
    const progress = [];
    const files = await splitFiles(road, f, mod, signal, (i, n) => progress.push([i, n]), true);
    assert.deepEqual(progress, [[1, 4], [2, 4], [3, 4], [4, 4]]);
    assert.deepEqual(files.map(file => file.name), [all[1].name, all[2].name]);
    const rects = splitRects(f, mod);
    for (const [i, file] of files.entries()) {
      const part = parseTemplate(new TextDecoder().decode(file.bytes));
      assert.deepEqual(await readFrame(part), crop(f, rects[i + 1]));
    }
    f.pixels.fill(0);
    assert.deepEqual(await splitFiles(road, f, mod, signal, () => {}, true), []);
  }
});

test("the split limit counts output files, not skipped rectangles", async () => {
  const f = image(64001, new Uint32Array(64001), 1000, 1000);
  const split = skip => splitFiles(road, f, 1000, new AbortController().signal, () => {}, skip);
  f.pixels[64000] = 255;
  await assert.rejects(split(false), /64/);
  assert.equal((await split(true)).length, 1);
  f.pixels.fill(255);
  await assert.rejects(split(true), /64/);
});

test("only the validated 16-character ID is requested locally, without following redirects", async t => {
  const id = "aB1_-23456789xyz";
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(road)));
  for (const input of ["", id + "0", "123", "../" + id, "javascript:" + id,
    "/junctionTemplates?id=" + id + "%2F", "?id=" + id + "&id=another", "/api/templates/" + id + "/x"])
    await assert.rejects(loadPublic(input), /16/);
  assert.equal(fetchMock.mock.callCount(), 0);
  for (const input of [id, "/junctionTemplates?id=" + id, "?id=" + id, "/api/templates/" + id])
    assert.equal(templateId(input), id);
  const signal = new AbortController().signal;
  assert.deepEqual(await loadPublic("https://example.test/junctionTemplates?id=" + id + "#part", signal), road);
  assert.deepEqual(fetchMock.mock.calls[0].arguments,
    ["/api/templates/" + id, { signal, mode: "same-origin", redirect: "error" }]);
  fetchMock.mock.mockImplementation(async () => new Response("a".repeat(LIMIT + 1)));
  await assert.rejects(loadPublic(id), /1.5 MB/);
});

// Opt in with EDITOR_BROWSER=1. No server, build, D1, or external traffic.
if (process.env.EDITOR_BROWSER === "1") test("lazy details host, canvas, merge, export and cleanup in Chrome", async t => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, colorScheme: "dark" });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", msg => { if (/content security policy/i.test(msg.text())) errors.push(msg.text()); });
  const id = "aB1_-23456789xyz", requests = [];
  await page.route("**/*", async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: `
      <!DOCTYPE html><html lang="ja"><meta charset="utf-8">
      <script type="importmap">{"imports":{"fflate":"/fflate.js"}}</script>
      <meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data:">
      <link rel="stylesheet" href="/tools.css"><link rel="stylesheet" href="/studio.css">
      <link rel="stylesheet" href="/editor.css">
      <main class="container templates"><div class="card" id="output">
        <details class="details studio"><summary>編集・集計</summary><div id="host"></div></details>
      </div></main></html>` });
    if (pathname === "/api/templates/" + id) {
      requests.push(pathname);
      return route.fulfill({ json: official });
    }
    if (pathname === "/fflate.js") return route.fulfill({ path: "node_modules/fflate/esm/browser.js" });
    if (/^\/(editor(-[a-z]+)?|overlay-(colors|geometry)|palette|template(-id)?|utils|world)\.js$|^\/(tools|style|studio|editor)\.css$/.test(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    return route.abort();
  });
  await page.goto("http://127.0.0.1/");
  await page.locator("summary").click();
  await page.evaluate(async template => {
    const { mountEditor } = await import("/editor.js");
    window.changes = [];
    const host = document.querySelector("#host");
    const setup = () => mountEditor(host, template, next => {
      if (host.querySelector('[data-id="png"]').href !== next.image.dataUrl)
        throw Error("download not ready at onChange");
      window.changes.push(next);
    });
    const old = setup();
    window.cleanup = setup();
    old();
  }, official);
  const el = key => page.locator('[data-id="' + key + '"]');
  const ready = () => page.locator(".wp-editor[aria-busy=false] fieldset:enabled").waitFor();
  const changes = () => page.evaluate(() => window.changes.length);
  await ready();
  assert.match(await el("total").innerText(), /2,073/);
  await el("color").selectOption(String(255));
  const canvas = el("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await canvas.press("Escape");
  await page.mouse.up();
  assert.equal(await changes(), 0);
  await page.evaluate(() => {
    window.originalCompression = window.CompressionStream;
    window.CompressionStream = class { constructor() { throw Error("compression failed"); } };
  });
  await canvas.click();
  await ready();
  assert.match(await page.locator(".we-status").innerText(), /compression failed/);
  assert.equal(await changes(), 0);
  assert.equal(await el("png").getAttribute("href"), official.image.dataUrl);
  assert.ok(await el("undo").isDisabled());
  await page.evaluate(() => { window.CompressionStream = window.originalCompression; });
  await canvas.click();
  await ready();
  assert.equal(await changes(), 1);
  assert.match(await el("total").innerText(), /3 色・合計 2,073/);
  const painted = await readFrame(await page.evaluate(() => window.changes[0]));
  assert.equal(painted.pixels[48 * 97 + 48], 255);
  await page.locator(".wp-editor summary").evaluateAll(items => items.forEach(el => el.parentElement.open = true));
  await el("diff").click();
  await ready();
  assert.match(await el("description").innerText(), /色変更（橙）1 px/);
  await el("back").click();
  await el("undo").click();
  assert.deepEqual(await page.evaluate(() => window.changes.at(-1)), official);
  await el("redo").click();
  await el("cw").click();
  await ready();
  assert.equal(await changes(), 4);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.ok(await fits());
  await el("diff").click();
  await ready();
  assert.match(await el("description").innerText(), /追加/);
  await el("back").click();
  await el("id").fill("https://example.test/junctionTemplates?id=" + id);
  await el("fetch").click();
  await ready();
  assert.deepEqual(requests, ["/api/templates/" + id]);
  await el("align").selectOption("anchor");
  await el("choose").click();
  await canvas.click();
  await el("small").click();
  await el("bx").fill("47");
  await el("preview").click();
  assert.equal(await changes(), 4);
  await el("confirm").click();
  await ready();
  assert.equal(await changes(), 5);
  assert.equal(await page.evaluate(() => window.changes.at(-1).image.width), 98);
  await el("split").click();
  await ready();
  assert.equal(await el("parts").locator("a").count(), 4);
  await el("parts").locator("button").click();
  await ready();
  assert.equal(await el("parts").locator("a").count(), 5);
  await el("file").setInputFiles({
    name: "road.wplace", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(road)),
  });
  await ready();
  assert.ok(await el("preview").isDisabled());
  await el("align").selectOption("relative");
  assert.ok(await el("preview").isEnabled());
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.emulateMedia({ colorScheme: "light" });
  assert.ok(await fits());
  async function mount(frame) {
    await page.evaluate(async template => {
      const { mountEditor } = await import("/editor.js");
      window.cleanup = mountEditor(document.querySelector("#host"), template, next => window.changes.push(next));
    }, await toTemplate(road, frame, histogram(frame)));
    await ready();
  }
  const thin = image(3000, new Uint32Array(3000 * 201));
  thin.pixels.fill(255, 3000 * 100, 3000 * 101);
  await mount(thin);
  await page.waitForFunction(() => {
    const c = document.querySelector("canvas");
    const pixels = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    return pixels.some((v, i) => i % 4 === 3 && v === 255);
  });
  const rendered = () => canvas.evaluate(c => new Promise(resolve =>
    requestAnimationFrame(() => resolve(c.toDataURL()))));
  const before = await rendered();
  await el("symmetry").selectOption("y");
  const view = await canvas.boundingBox();
  await canvas.click({ position: { x: view.width / 2, y: view.height / 2 - 8 } });
  await ready();
  const partial = await rendered();
  assert.notEqual(partial, before);
  await el("fit").click();
  assert.equal(await rendered(), partial);
  await el("undo").click();
  assert.equal(await rendered(), before);
  assert.equal(await changes(), 7);
  await page.evaluate(() => {
    document.querySelector('[data-id="cw"]').click();
    window.cleanup();
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await changes(), 7);
  assert.equal(await page.locator("#host > *").count(), 0);

  const photo = image(4097, Array.from({ length: 4097 }, (_, i) => i * 256 + 255));
  await mount(photo);
  await el("next").evaluate(button => { button.closest("details").open = true; });
  await el("next").click();
  assert.ok(await el("prev").isEnabled());
  photo.x++;
  assert.ok(await page.evaluate(next => window.cleanup.move(next), await toTemplate(road, photo, histogram(photo))));
  assert.ok(await el("prev").isEnabled(), "placement retains the current palette and page");

  const parts = el("parts"), skip = el("skipEmpty");
  async function split() {
    await el("split").click();
    await ready();
  }
  const sparse = image(2, [0, 1, 255, 0], 999, 999);
  await mount(sparse);
  await el("split").evaluate(button => { button.closest("details").open = true; });
  assert.equal(await skip.isChecked(), false);
  await split();
  assert.equal(await parts.locator("a").count(), 4);
  await skip.check();
  assert.equal(await parts.innerText(), "");
  await split();
  assert.deepEqual(await parts.locator("a").allTextContents(), ["1_0 (1 px)", "0_1 (1 px)"]);
  await parts.locator("button").click();
  await ready();
  async function download(link) {
    const pending = page.waitForEvent("download");
    await link.click();
    return readFileSync(await (await pending).path());
  }
  const { unzipSync } = await import("fflate");
  const zipped = unzipSync(await download(parts.locator('a[download$=".zip"]')));
  assert.equal(Object.keys(zipped).length, 2);
  for (const link of await parts.locator('a[download$=".wplace"]').all()) {
    const name = await link.getAttribute("download");
    assert.deepEqual(Buffer.from(zipped[name]), await download(link));
  }
  await el("mod").selectOption("4000");
  await split();
  assert.equal(await parts.locator("a").count(), 1);
  assert.equal(await parts.locator("button").count(), 0);
  sparse.pixels.fill(0);
  await mount(sparse);
  await el("split").evaluate(button => { button.closest("details").open = true; });
  await skip.check();
  await split();
  assert.equal(await parts.innerText(), "すべて透明です");
  assert.equal(await parts.locator("a, button").count(), 0);
  await skip.uncheck();
  assert.equal(await parts.innerText(), "");
  await page.evaluate(() => window.cleanup());
  assert.deepEqual(errors, []);
});
