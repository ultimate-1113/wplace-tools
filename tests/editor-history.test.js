import test from "node:test";
import assert from "node:assert/strict";
import { beginStroke, history } from "../editor-core.js";

test("history distinguishes moves from patches and snapshot strokes in both directions", () => {
  const template = { image: { dataUrl: "" } };
  const frame = { x: 0, y: 0, width: 32, height: 1, pixels: new Uint32Array(32) };
  const h = history({ frame, template });
  function paint(end, color) {
    const image = h.current.frame;
    const stroke = beginStroke(image, color);
    stroke.draw({ x: 0, y: 0 }, { x: end, y: 0 });
    h.push({ frame: image, template }, stroke.finish());
  }
  paint(0, 255);
  h.push({ frame: { ...frame, x: 1 }, template });
  paint(31, 0xffffffff);
  for (const direction of ["undo", "redo"]) {
    assert.equal(h[direction]().move, false);
    assert.equal(h.current.frame.pixels[0], 255);
    assert.equal(h[direction]().move, true);
    assert.equal(h.current.frame.x, direction === "undo" ? 0 : 1);
    assert.equal(h.current.frame.pixels[0], 255);
    assert.equal(h[direction]().move, false);
    assert.ok(h.current.frame.pixels.every(p => p === (direction === "undo" ? 0 : 0xffffffff)));
  }
});

if (process.env.EDITOR_BROWSER === "1") test("Chrome keeps the palette on moves but recounts after strokes", async t => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.route("**/*", route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: `
      <!doctype html><style>canvas { display:block; width:408px; height:408px }</style>
      <div id="host"></div>` });
    if (/^\/(editor(-[a-z]+)?|overlay-(colors|geometry)|palette|template(-id)?|utils|world)\.js$/.test(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    return route.abort();
  });
  await page.goto("http://127.0.0.1/");
  await page.evaluate(async () => {
    const { importPng, mountEditor } = await import("/editor.js");
    const { boundsOf, rectOf } = await import("/editor-core.js");
    const source = new OffscreenCanvas(1000, 100);
    const ctx = source.getContext("2d");
    const image = ctx.createImageData(1000, 100);
    const bytes = new DataView(image.data.buffer);
    for (let i = 0; i < 100000; i++) bytes.setUint32(i * 4, i * 256 + 255);
    ctx.putImageData(image, 0, 0);
    const template = await importPng(new File([await source.convertToBlob()], "colors.png"));
    window.events = [];
    window.stats = [];
    const editor = mountEditor(document.querySelector("#host"), template, (next, stats) => {
      window.events.push(stats.total);
      window.stats.push(stats);
    }, busy => window.events.push("busy:" + busy), active => window.events.push("stroke:" + active));
    window.moveImage = () => editor.move({ ...template, bounds: boundsOf({ ...rectOf(template), x: 10 }) });
  });
  const el = key => page.locator('[data-id="' + key + '"]');
  const ready = () => page.locator(".wp-editor[aria-busy=false] fieldset:enabled").waitFor();
  const events = () => page.evaluate(() => window.events.splice(0));
  await ready();
  await events();
  await el("tool").selectOption("erase");
  await el("plus").click();
  const canvas = el("canvas");
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + 100, box.y + 203);
  await page.mouse.down();
  await canvas.evaluate(c => { c.style.width = "1008px"; });
  await page.waitForFunction(() => document.querySelector("canvas").width === 1008);
  await page.mouse.up();
  assert.deepEqual(await events(), ["stroke:true", "stroke:false"]);
  assert.ok(await el("undo").isDisabled());

  await page.locator(".wp-editor summary").first().click();
  await el("next").click();
  assert.ok(await page.evaluate(() => window.moveImage()));
  await el("undo").click();
  await el("redo").click();
  assert.deepEqual(await events(), [100000, 100000]);
  assert.equal(await el("page").textContent(), "2 / 6250");
  assert.ok(await page.evaluate(() => window.stats[0] === window.stats[1]));

  await canvas.click();
  await ready();
  assert.deepEqual(await events(), ["stroke:true", "busy:true", "stroke:false", 99999, "busy:false"]);
  await el("undo").click();
  await el("next").click();
  await el("undo").click();
  await el("redo").click();
  assert.equal(await el("page").textContent(), "2 / 6250");
  await el("redo").click();
  assert.deepEqual(await events(), [100000, 100000, 100000, 99999]);
});
