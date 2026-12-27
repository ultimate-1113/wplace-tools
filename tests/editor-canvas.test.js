import test from "node:test";
import assert from "node:assert/strict";
import { createView } from "../editor-canvas.js";

const red = 0xe53030ff, blue = 0x2828ffff;

function setup(t, size, mode = "pen") {
  const frame = { x: 0, y: 0, width: 100, height: 100, pixels: new Uint32Array(10000) };
  const config = { mode, color: mode === "erase" ? 0 : red };
  const commits = [], picks = [], captured = new Set(), handlers = new Map(), pending = new Map();
  const controller = new AbortController();
  let serial = 0, screen, scale, hovered;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = fn => { pending.set(++serial, fn); return serial; };
  globalThis.cancelAnimationFrame = id => pending.delete(id);
  t.after(() => {
    controller.abort();
    delete globalThis.ResizeObserver;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const ctx = {
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData(image) { screen = new DataView(image.data.buffer); },
    strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
  };
  const canvas = {
    width: size, height: size,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 3, top: 7, width: size, height: size }),
    addEventListener: (name, fn) => handlers.set(name, fn),
    setPointerCapture: id => captured.add(id),
    hasPointerCapture: id => captured.has(id),
    releasePointerCapture: id => captured.delete(id),
  };
  const view = createView(canvas, controller.signal, {
    tool: () => config,
    pick: at => picks.push(at),
    commit: (_, patch) => commits.push(patch),
    hover: at => { hovered = at; },
    zoomed: value => { scale = value; },
  });
  view.show(frame);
  function paint() {
    for (const [id, fn] of pending) {
      pending.delete(id);
      fn();
    }
  }
  function pointer(action, x, y, id, type = id ? "touch" : "mouse") {
    handlers.get("pointer" + action)({
      pointerType: type, pointerId: id ?? 1, button: 0, clientX: x + 3, clientY: y + 7,
    });
    if (action === "up" || action === "cancel") captured.delete(id ?? 1);
  }
  function wheel(x, y) {
    let prevented = false;
    handlers.get("wheel")({
      ctrlKey: true, deltaY: -1, clientX: x + 3, clientY: y + 7,
      preventDefault() { prevented = true; },
    });
    assert.ok(prevented);
  }
  return {
    view, frame, config, picks, commits, captured, paint, pointer, wheel,
    pixel: (x, y) => screen.getUint32(4 * (y * size + x)),
    get scale() { return scale; },
    get hovered() { return hovered; },
  };
}

test("at 0.25x hover, pick and erase use the visible cell, only once per click", t => {
  const c = setup(t, 33, "pick");
  const back = 8 * 100 + 12, front = 10 * 100 + 15;
  c.frame.pixels[back] = red;
  c.frame.pixels[front] = blue;
  c.paint();
  assert.equal(c.scale, .25);
  assert.equal(c.pixel(7, 6), blue);
  c.pointer("move", 7, 6);
  assert.deepEqual(c.hovered, { x: 15, y: 10 });
  c.pointer("down", 7, 6);
  c.pointer("up", 7, 6);
  assert.deepEqual(c.picks, [{ x: 15, y: 10 }]);
  Object.assign(c.config, { mode: "erase", color: 0 });
  c.pointer("down", 7, 6);
  c.paint();
  assert.equal(c.pixel(7, 6), red);
  c.pointer("up", 7.2, 6.1);
  assert.equal(c.frame.pixels[back], red);
  assert.deepEqual(c.commits[0].changes, Uint32Array.of(front, blue));
  c.pointer("down", 7.8, 6.9);
  c.pointer("up", 7.8, 6.9);
  c.paint();
  assert.equal(c.pixel(7, 6), 0);
  assert.equal(c.commits.length, 2);
});

test("0.7x to 1x keeps the visible source under an off-center cursor", t => {
  const c = setup(t, 78);
  c.frame.pixels[81 * 100 + 10] = blue;
  c.paint();
  assert.equal(c.scale, .7);
  assert.equal(c.pixel(11, 60), blue);
  c.wheel(11, 60);
  c.paint();
  assert.equal(c.scale, 1);
  assert.equal(c.pixel(11, 60), blue);
  c.pointer("move", 11, 60);
  assert.deepEqual(c.hovered, { x: 10, y: 81 });
});

test("successive Ctrl+wheel events retain the projected cell even before repaint", t => {
  const c = setup(t, 33);
  c.frame.pixels[11 * 100 + 15] = blue;
  c.paint();
  assert.equal(c.pixel(7, 6), blue);
  c.wheel(7, 6);
  c.wheel(7, 6);
  c.paint();
  assert.equal(c.scale, 1);
  assert.equal(c.pixel(7, 6), blue);
});

test("two touches pinch without drawing; the remaining finger cannot start a stroke", t => {
  const c = setup(t, 108);
  c.pointer("down", 39, 54, 1);
  assert.ok(!c.frame.pixels.some(Boolean));
  c.pointer("down", 69, 54, 2);
  c.pointer("move", 24, 54, 1);
  c.pointer("move", 84, 54, 2);
  assert.equal(c.scale, 2);
  c.pointer("up", 84, 54, 2);
  c.pointer("move", 42, 55, 1);
  c.pointer("up", 42, 55, 1);
  assert.ok(!c.frame.pixels.some(Boolean));
  assert.equal(c.commits.length, 0);
  assert.equal(c.captured.size, 0);
  c.pointer("down", 54, 54, 3);
  c.pointer("up", 54, 54, 3);
  assert.equal(c.frame.pixels[50 * 100 + 50], red);
  assert.equal(c.commits.length, 1);
});

test("a second touch rolls back an in-progress eraser, even on pointer cancellation", t => {
  const c = setup(t, 108, "erase");
  c.frame.pixels.fill(blue);
  c.pointer("down", 4, 4, 1);
  c.pointer("move", 18, 4, 1);
  assert.equal(c.frame.pixels[0], 0);
  c.pointer("down", 95, 4, 2);
  assert.ok(c.frame.pixels.every(p => p === blue));
  c.pointer("cancel", 18, 4, 1);
  c.pointer("up", 95, 4, 2);
  assert.equal(c.commits.length, 0);
  assert.equal(c.captured.size, 0);
});

test("a touch line starts at contact, previews, and resets on cancellation", t => {
  const c = setup(t, 108, "line");
  c.pointer("down", 14, 24, 1);
  c.pointer("move", 15, 25, 1);
  assert.ok(!c.frame.pixels.some(Boolean));
  c.pointer("move", 24, 24, 1);
  assert.equal(c.frame.pixels[2010], red);
  assert.equal(c.frame.pixels[2020], red);
  c.pointer("move", 14, 34, 1);
  assert.equal(c.frame.pixels[2020], 0);
  assert.equal(c.frame.pixels[3010], red);
  c.view.cancel();
  c.pointer("up", 14, 34, 1);
  assert.equal(c.captured.size, 0);
  assert.ok(!c.frame.pixels.some(Boolean));
  assert.equal(c.commits.length, 0);
});

test("touch anchors wait for release and ignore pinches starting outside the image", t => {
  const c = setup(t, 108, "anchor");
  c.pointer("down", 2, 54, 1);
  c.pointer("down", 54, 54, 2);
  c.pointer("up", 2, 54, 1);
  c.pointer("up", 54, 54, 2);
  c.pointer("down", 15, 16, 3);
  assert.deepEqual(c.picks, []);
  c.pointer("up", 15, 16, 3);
  assert.deepEqual(c.picks, [{ x: 11, y: 12 }]);
});

// Run against the source modules with EDITOR_BROWSER=1, without a server or build.
if (process.env.EDITOR_BROWSER === "1") test("Chrome touch pinch cancels an eraser and allows a new tap", async t => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 640 } });
  await page.route("**/*", route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: `
      <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <body style="margin:0"><canvas width="308" height="308" style="touch-action:none"></canvas>` });
    if (/^\/(editor-canvas|editor-core|utils)\.js$/.test(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    return route.abort();
  });
  await page.goto("http://127.0.0.1/");
  await page.evaluate(async () => {
    const { createView } = await import("/editor-canvas.js");
    const pixels = new Uint32Array(300 * 300).fill(255);
    window.edits = 0;
    window.erased = () => pixels.filter(p => !p).length;
    const view = createView(document.querySelector("canvas"), new AbortController().signal, {
      tool: () => ({ mode: "erase", color: 0 }),
      commit: () => window.edits++,
      zoomed: scale => { window.scale = scale; },
    });
    view.show({ x: 0, y: 0, width: 300, height: 300, pixels });
  });
  const session = await page.context().newCDPSession(page);
  const touch = (type, ...xs) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: xs.map((x, id) => ({ x, y: 154, id })),
  });
  await touch("touchStart", 104);
  await touch("touchMove", 114);
  await touch("touchStart", 114, 194);
  await touch("touchMove", 74, 234);
  await touch("touchEnd");
  assert.deepEqual(await page.evaluate(() => [window.scale, window.edits, window.erased()]), [2, 0, 0]);
  await page.touchscreen.tap(154, 154);
  assert.deepEqual(await page.evaluate(() => [window.edits, window.erased()]), [1, 1]);
});
