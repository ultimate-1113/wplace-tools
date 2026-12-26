import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { generateRoad } from "../road.js";
import { parseTemplate, LIMIT } from "../template.js";
import { SCALE, toWplaceURL } from "../utils.js";
import { importPng } from "../editor.js";
import { readFrame, toTemplate } from "../editor-png.js";
import { loadPublic, templateId, splitFiles } from "../editor-io.js";
import {
  boundsOf, checkSize, crop, differences, drawLine, gaps, histogram, history,
  merge, offsetFor, rectOf, replaceColor, splitRects, transform, unevenEdges,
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

test("PNG filters, packed samples, transparency key, 16-bit and Adam7 scan order", async () => {
  const pixels = async file => [...(await readFrame(await importPng(file))).pixels];
  const rgba = v => v * 0x1010100 + 255;
  assert.deepEqual(await pixels(png(2, 5, 8, 0, 0, [
    0, 2, 4, 1, 3, 2, 2, 1, 1, 3, 3, 2, 4, 1, 1,
  ])), [2, 4, 3, 5, 4, 6, 5, 7, 6, 8].map(rgba));
  assert.deepEqual(await pixels(png(3, 1, 1, 0, 0, [0, 0b10100000],
    [chunk("tRNS", [0, 0])])), [0xffffffff, 0, 0xffffffff]);
  assert.deepEqual(await pixels(png(1, 1, 16, 4, 0, [0, 255, 255, 128, 0])), [0xffffff80]);
  assert.deepEqual(await pixels(png(2, 1, 16, 4, 0, [0, 0, 0, 0, 1, 0, 0, 255, 254])), [1, 254]);
  assert.deepEqual(await pixels(png(3, 3, 8, 0, 1, [
    0, 1, 0, 3, 0, 7, 9, 0, 2, 0, 8, 0, 4, 5, 6,
  ])), [1, 2, 3, 4, 5, 6, 7, 8, 9].map(rgba));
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
    if (/^\/(editor(-[a-z]+)?|palette|template|utils)\.js$|^\/(tools|style|studio|editor)\.css$/.test(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    return route.abort();
  });
  await page.goto("http://127.0.0.1/");
  await page.locator("summary").click();
  await page.evaluate(async template => {
    const { mountEditor } = await import("/editor.js");
    window.changes = [];
    const host = document.querySelector("#host");
    const setup = () => mountEditor(host, template, next => window.changes.push(next));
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
  await canvas.click();
  await ready();
  assert.equal(await changes(), 1);
  assert.match(await el("total").innerText(), /3 色・合計 2,073/);
  const painted = await readFrame(await page.evaluate(() => window.changes[0]));
  assert.equal(painted.pixels[48 * 97 + 48], 255);
  await el("undo").click();
  assert.deepEqual(await page.evaluate(() => window.changes.at(-1)), official);
  await el("redo").click();
  await el("cw").click();
  await ready();
  assert.equal(await changes(), 4);
  await page.locator(".wp-editor summary").evaluateAll(items => items.forEach(el => el.parentElement.open = true));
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
  const thin = image(3000, Array(15000).fill(0));
  thin.pixels.fill(255, 3000, 6000);
  await page.evaluate(async template => {
    const { mountEditor } = await import("/editor.js");
    window.cleanup = mountEditor(document.querySelector("#host"), template, next => window.changes.push(next));
  }, await toTemplate(road, thin, histogram(thin)));
  await ready();
  await page.waitForFunction(() => {
    const c = document.querySelector("canvas");
    const pixels = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    return pixels.some((v, i) => i % 4 === 3 && v === 255);
  });
  await page.evaluate(() => {
    document.querySelector('[data-id="cw"]').click();
    window.cleanup();
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await changes(), 5);
  assert.equal(await page.locator("#host > *").count(), 0);
  assert.deepEqual(errors, []);
});
