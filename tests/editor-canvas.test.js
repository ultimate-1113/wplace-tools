import test from "node:test";
import assert from "node:assert/strict";
import { createView } from "../editor-canvas.js";
import { history } from "../editor-core.js";

const red = 0xe53030ff, blue = 0x2828ffff;

function setup(t, size, mode = "pen", width = 100, height = 100) {
  const frame = { x: 0, y: 0, width, height, pixels: new Uint32Array(width * height) };
  const template = { image: { dataUrl: "" } };
  const edits = history({ frame, template });
  const config = { mode, color: mode === "erase" ? 0 : red };
  const events = [], commits = [], picks = [], captured = new Set(), handlers = new Map(), pending = new Map();
  const controller = new AbortController();
  let serial = 0, screen, scale, hovered, resized;
  globalThis.ResizeObserver = class {
    constructor(callback) { resized = callback; }
    observe() {}
    disconnect() {}
  };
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
    width: size, height: size, clientWidth: size, clientHeight: size,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 3, top: 7, width: canvas.clientWidth, height: canvas.clientHeight }),
    addEventListener: (name, fn) => handlers.set(name, fn),
    setPointerCapture: id => captured.add(id),
    hasPointerCapture: id => captured.has(id),
    releasePointerCapture: id => captured.delete(id),
  };
  const view = createView(canvas, controller.signal, {
    tool: () => config,
    pick: at => picks.push(at),
    onStroke: active => events.push(active),
    commit: (_, patch) => {
      events.push("commit");
      commits.push(patch);
      edits.push({ frame: edits.current.frame, template }, patch);
    },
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
  function wheel(x, y, deltaY = -1) {
    let prevented = false;
    handlers.get("wheel")({
      ctrlKey: true, deltaY, clientX: x + 3, clientY: y + 7,
      preventDefault() { prevented = true; },
    });
    assert.ok(prevented);
  }
  return {
    view, config, picks, commits, captured, events, paint, pointer, wheel,
    get frame() { return edits.current.frame; },
    travel(direction) {
      edits[direction]();
      view.show(edits.current.frame);
    },
    resize(width, height, notify = true) {
      canvas.clientWidth = width;
      canvas.clientHeight = height;
      if (notify) resized();
    },
    pixel: (x, y) => screen.getUint32(4 * (y * canvas.width + x)),
    get scale() { return scale; },
    get hovered() { return hovered; },
  };
}

test("only drawing starts a stroke; cancellation, no-op and commit each end it once", t => {
  const c = setup(t, 108);
  c.pointer("down", 1, 1);
  for (const mode of ["pan", "pick", "anchor"]) {
    c.config.mode = mode;
    c.pointer("down", 10, 10);
    c.pointer("up", 10, 10);
  }
  assert.deepEqual(c.events, []);
  c.config.mode = "line";
  c.pointer("down", 10, 10);
  assert.deepEqual(c.events, [true]);
  c.pointer("move", 20, 10);
  c.pointer("cancel", 20, 10);
  c.pointer("up", 20, 10);
  assert.deepEqual(c.events, [true, false]);
  c.pointer("down", 10, 10);
  c.pointer("up", 20, 10);
  c.config.mode = "pen";
  c.pointer("down", 10, 10);
  c.pointer("up", 10, 10);
  assert.deepEqual(c.events, [true, false, true, "commit", false, true, false]);
});

test("a half-cell exit rounds to the same edge pixel on the return trip", t => {
  const c = setup(t, 108, "erase");
  c.frame.pixels.fill(blue);
  c.pointer("down", 88, 39);
  c.pointer("move", 110, 50);
  const outward = c.frame.pixels.slice();
  assert.equal(outward[43 * 100 + 99], 0);
  c.pointer("up", 88, 39);
  assert.deepEqual(c.frame.pixels, outward);
  assert.equal(c.commits[0].changes.length / 2, 16);
  c.travel("undo");
  assert.ok(c.frame.pixels.every(p => p === blue));
  c.travel("redo");
  assert.deepEqual(c.frame.pixels, outward);
});

test("leaving and re-entering above the image erases only the two crossings, in one undo", t => {
  const c = setup(t, 408, "erase", 400, 100);
  c.frame.pixels.fill(blue);
  c.paint();
  c.pointer("down", 54, 157);
  c.pointer("move", 54, 50);
  c.pointer("move", 354, 50);
  c.pointer("up", 354, 157);
  c.paint();
  assert.equal(c.pixel(204, 154), blue);
  assert.equal(c.commits.length, 1);
  assert.equal(c.commits[0].changes.length / 2, 8);
  for (const x of [50, 350]) {
    for (let y = 0; y <= 3; y++) assert.equal(c.frame.pixels[y * 400 + x], 0);
  }
  const erased = c.frame.pixels.slice();
  c.travel("undo");
  assert.ok(c.frame.pixels.every(p => p === blue));
  c.travel("redo");
  assert.deepEqual(c.frame.pixels, erased);
});

test("a mirrored touch pen at 0.25x skips the outside edge but draws a full crossing", t => {
  const c = setup(t, 33);
  c.config.symmetry = "y";
  c.paint();
  c.pointer("down", 7, 6, 1);
  c.pointer("move", 7, 1, 1);
  c.pointer("move", 18, 1, 1);
  c.pointer("up", 18, 32, 1);
  c.paint();
  assert.equal(c.pixel(12, 4), 0);
  assert.equal(c.pixel(12, 28), 0);
  assert.equal(c.commits[0].changes.length / 2, 118);
  for (let y = 0; y < 100; y++) {
    assert.equal(c.frame.pixels[y * 100 + 56], red);
    assert.equal(c.frame.pixels[y * 100 + 12], y <= 8 || y >= 91 ? red : 0);
  }
});

test("an oblique exit follows the segment to the edge, not the clamped cursor", t => {
  const c = setup(t, 108);
  c.pointer("down", 54, 54);
  c.pointer("move", 154, -46);
  c.pointer("up", 154, 54);
  assert.equal(c.frame.pixels[1 * 100 + 99], red);
  assert.equal(c.frame.pixels[99], 0);
  assert.equal(c.commits[0].changes.length / 2, 50);
});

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

test("a blank fractional-zoom pixel never picks or erases the adjacent projected cell", t => {
  const c = setup(t, 412, "pick", 1500, 200);
  const index = 12 * 1500 + 375;
  c.frame.pixels[index] = blue;
  c.paint();
  assert.equal(c.pixel(104, 182), blue);
  assert.equal(c.pixel(105, 182), 0);
  c.pointer("down", 104.5, 182.5);
  c.pointer("down", 105.5, 182.5);
  assert.deepEqual(c.picks, [{ x: 375, y: 12 }, { x: 376, y: 12 }]);
  Object.assign(c.config, { mode: "erase", color: 0 });
  c.pointer("down", 105.5, 182.5);
  c.pointer("up", 105.5, 182.5);
  assert.equal(c.frame.pixels[index], blue);
  assert.equal(c.commits.length, 0);
});

test("fractional zoom with negative origins projects all four viewport edges consistently", t => {
  const c = setup(t, 36, "pick", 1372, 1372);
  // At 56/1372 with origin -10 these cells project to 0 and 35, not 1 and 36.
  const edges = [[0, 245], [35, 1127]];
  for (const [, x] of edges) for (const [, y] of edges) c.frame.pixels[y * 1372 + x] = blue;
  c.view.zoom(2);
  c.paint();
  for (const [px, x] of edges) for (const [py, y] of edges) {
    assert.equal(c.pixel(px, py), blue);
    c.pointer("down", px, py);
    assert.deepEqual(c.picks.at(-1), { x, y });
  }
  for (let i = 0; i < 36; i++) {
    c.pointer("move", i, 35 - i);
    assert.equal(Math.floor(-10 + c.hovered.x * c.scale), i);
    assert.equal(Math.floor(-10 + c.hovered.y * c.scale), 35 - i);
  }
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

test("a pan click keeps auto-fit across resizes and zooming out never increases scale", t => {
  const c = setup(t, 408, "pan", 1000, 100);
  c.resize(408, 300);
  assert.equal(c.scale, .4);
  c.pointer("down", 204, 150);
  c.pointer("up", 204, 150);
  c.resize(808, 300);
  assert.equal(c.scale, .8);
  c.view.zoom(.5);
  assert.equal(c.scale, .8);
  c.resize(300, 808);
  assert.equal(c.scale, .292);
});

test("after a pinch, resize enforces the minimum before the next wheel zoom", t => {
  const c = setup(t, 408, "pan", 1000, 100);
  c.pointer("down", 154, 204, 1);
  c.pointer("down", 254, 204, 2);
  c.pointer("move", 304, 204, 2);
  c.pointer("up", 304, 204, 2);
  c.pointer("up", 154, 204, 1);
  assert.equal(c.scale, .6);
  c.resize(808, 300);
  const before = c.scale;
  c.wheel(404, 150, 1);
  assert.ok(c.scale <= before);
  assert.equal(c.scale, .8);
});

test("a resize below manual zoom keeps the panned image center", t => {
  const c = setup(t, 408, "pan", 1000, 100);
  c.view.zoom(2);
  c.pointer("down", 204, 204);
  c.pointer("up", 124, 204);
  c.resize(608, 300);
  assert.equal(c.scale, .8);
  c.pointer("move", 304, 150);
  assert.deepEqual(c.hovered, { x: 600, y: 50 });
});

for (const zoom of [2, 5]) test(`a resize at ${zoom * .4}x cancels an eraser even without pointermove`, t => {
  const c = setup(t, 408, "erase", 1000, 100);
  c.frame.pixels.fill(blue);
  c.view.zoom(zoom);
  c.pointer("down", 100, 203);
  assert.equal(c.frame.pixels.filter(p => !p).length, 1);
  c.resize(1008, 408);
  assert.equal(c.captured.size, 0);
  c.pointer("up", 100, 203);
  assert.equal(c.scale, Math.max(1, zoom * .4));
  assert.ok(c.frame.pixels.every(p => p === blue));
  assert.equal(c.commits.length, 0);
  assert.deepEqual(c.events, [true, false]);
  c.pointer("down", 100, 203);
  c.resize(1008, 408);
  c.pointer("up", 100, 203);
  assert.equal(c.commits[0].changes.length, 2);
});

test("a pen release before resize notification and hiding a touch preview both roll back", t => {
  const c = setup(t, 108);
  c.pointer("down", 54, 54, 1, "pen");
  c.resize(208, 108, false);
  c.pointer("up", 54, 54, 1, "pen");
  assert.ok(!c.frame.pixels.some(Boolean));
  c.resize(208, 108);
  c.pointer("down", 104, 54, 2);
  c.pointer("move", 115, 54, 2);
  assert.ok(c.frame.pixels.some(Boolean));
  c.resize(0, 0);
  c.resize(108, 208);
  c.pointer("up", 115, 54, 2);
  assert.deepEqual(c.events, [true, false, true, false]);
  assert.equal(c.captured.size, 0);
  assert.ok(!c.frame.pixels.some(Boolean));
});

for (const repaint of [false, true]) {
  for (const mode of ["pen", "erase"]) test(`mirrored ${mode} freezes hit targets with repaint=${repaint}`, t => {
    const c = setup(t, 258, mode, 1000, 1000);
    c.config.symmetry = "x";
    const back = 509 * 1000 + 557;
    if (mode === "erase") {
      c.frame.pixels[511 * 1000 + 440] = c.frame.pixels[511 * 1000 + 559] = red;
      c.frame.pixels[back] = blue;
    }
    c.paint();
    c.pointer("down", 114.5, 131.5);
    if (repaint) c.paint();
    c.pointer("move", 143.5, 131.5);
    if (repaint) c.paint();
    c.pointer("up", 145.5, 133.5);
    if (mode === "pen") {
      assert.equal(c.frame.pixels[back], red);
      return;
    }
    assert.equal(c.frame.pixels[back], blue);
    assert.equal(c.commits[0].changes.length / 2, 2);
    // Another stroke starting before the next repaint must see the revealed cell.
    c.pointer("down", 143.5, 131.5);
    c.pointer("up", 143.5, 131.5);
    assert.deepEqual(c.commits[1].changes, Uint32Array.of(back, blue));
  });

  for (const mode of ["pen", "erase"]) test(`${mode} from another row targets the line with repaint=${repaint}`, t => {
    const c = setup(t, 258, "line", 1000, 1000);
    const back = 408 * 1000 + 424, front = 411 * 1000 + 425;
    c.frame.pixels[back] = blue;
    c.paint();
    c.pointer("down", 107, 106);
    c.pointer("move", 111, 107);
    c.paint();
    assert.equal(c.pixel(110, 106), red);
    c.pointer("up", 111, 107);
    if (repaint) c.paint();
    const color = mode === "erase" ? 0 : 0x00ff00ff;
    Object.assign(c.config, { mode, color });
    c.pointer("down", 110, 105);
    c.pointer("up", 110, 106);
    assert.equal(c.frame.pixels[back], blue);
    assert.equal(c.frame.pixels[front], color);
    c.travel("undo");
    assert.equal(c.frame.pixels[front], red);
    c.travel("redo");
    assert.equal(c.frame.pixels[front], color);
    assert.equal(c.frame.pixels[back], blue);
  });

  test(`0.25x line targets the original cell with intermediate repaint=${repaint}`, t => {
    const c = setup(t, 33, "line");
    c.frame.pixels[824] = blue;
    c.frame.pixels[1020] = 0x00ff00ff;
    const expected = c.frame.pixels.slice();
    expected.fill(red, 812, 825);
    c.paint();
    c.pointer("down", 7, 6);
    c.pointer("move", 13, 7);
    if (repaint) c.paint();
    c.pointer("move", 10, 6);
    c.paint();
    c.pointer("up", 10, 6);
    assert.equal(c.commits.length, 1);
    assert.equal(c.commits[0].changes.length / 2, 13);
    assert.deepEqual(c.frame.pixels, expected);
    // After release, hit testing must include the newly committed line.
    c.config.mode = "pick";
    c.pointer("down", 8, 6);
    assert.deepEqual(c.picks, [{ x: 19, y: 8 }]);
  });
}

test("resizing during a line preserves hit targets outside its preview", t => {
  const c = setup(t, 33, "line");
  c.frame.pixels[5015] = blue;
  c.paint();
  c.pointer("down", 7, 6);
  c.pointer("move", 10, 6);
  c.resize(33, 35);
  assert.equal(c.captured.size, 0);
  c.paint();
  c.pointer("up", 10, 7);
  c.paint();
  assert.equal(c.commits.length, 0);
  assert.equal(c.pixel(7, 7), 0);
  assert.equal(c.pixel(7, 17), blue);
  c.config.mode = "pick";
  c.pointer("down", 7, 17);
  assert.deepEqual(c.picks, [{ x: 15, y: 50 }]);
});

for (const mode of ["erase", "pen"]) {
  test(`a short touch ${mode} follows the corner before the drag threshold`, t => {
    const c = setup(t, 33, mode);
    const onPath = 1412, onDiagonal = 1418;
    c.frame.pixels[onPath] = 0x00ff00ff;
    c.frame.pixels[onDiagonal] = blue;
    c.paint();
    c.pointer("down", 7, 6, 1);
    c.pointer("move", 7, 9, 1);
    assert.equal(c.frame.pixels[onPath], 0x00ff00ff);
    if (mode === "erase") c.pointer("move", 10, 9, 1);
    c.pointer("up", 10, 9, 1);
    assert.equal(c.frame.pixels[onDiagonal], blue);
    assert.equal(c.frame.pixels[onPath], c.config.color);
    assert.equal(c.commits.length, 1);
    if (mode === "erase") assert.deepEqual(c.commits[0].changes, Uint32Array.of(onPath, 0x00ff00ff));
    else assert.equal(c.commits[0].changes.length / 2, 25);
  });
}

for (const count of [30, 31, 32, 33]) {
  test(`a pending touch preserves the first corner after ${count} boundary jitters`, t => {
    const c = setup(t, 258, "erase", 1000, 1000);
    const onPath = 412 * 1000 + 412, offPath = 412 * 1000 + 416;
    c.frame.pixels[onPath] = red;
    c.frame.pixels[offPath] = blue;
    c.paint();
    c.pointer("down", 107.2, 106.2, 1);
    c.pointer("move", 107.2, 108.2, 1);
    for (let i = 0; i < count; i++) c.pointer("move", i % 2 ? 110.01 : 109.99, 108.2, 1);
    c.pointer("move", 109.2, 106.2, 1);
    assert.equal(c.frame.pixels[onPath], red);
    c.pointer("up", 111.3, 106.2, 1);
    assert.equal(c.frame.pixels[offPath], blue);
    assert.equal(c.frame.pixels[onPath], 0);
    assert.deepEqual(c.commits[0].changes, Uint32Array.of(onPath, red));
  });
}

test("straight touch samples do not crowd out turns in a long pending zigzag", t => {
  const c = setup(t, 33);
  c.pointer("down", 16.5, 16.5, 1);
  c.pointer("move", 16.5, 14.5, 1);
  for (let y = 14; y <= 18; y++) {
    for (let i = 0; i < 7; i++) c.pointer("move", y % 2 ? 19.5 - i : 13.5 + i, y + .5, 1);
  }
  assert.ok(!c.frame.pixels.some(Boolean));
  c.pointer("up", 20.5, 18.5, 1);
  for (let y = 40; y <= 56; y += 4) {
    for (let x = 36; x <= 60; x++) assert.equal(c.frame.pixels[100 * y + x], red);
  }
});

test("repeated touch jitter within the threshold stays a single tap", t => {
  const c = setup(t, 33);
  c.paint();
  c.pointer("down", 7, 6, 1);
  for (let i = 0; i < 100; i++) c.pointer("move", 7 + i % 2, 6, 1);
  assert.ok(!c.frame.pixels.some(Boolean));
  c.pointer("up", 8, 6, 1);
  assert.deepEqual(c.commits[0].changes, Uint32Array.of(812, 0));
});

test("a pinch discards both pending touch samples and a replayed corner", t => {
  const c = setup(t, 33, "erase");
  c.frame.pixels[1412] = blue;
  c.paint();
  for (const crossed of [false, true]) {
    c.pointer("down", 7, 6, 1);
    c.pointer("move", 7, 9, 1);
    for (let i = 0; i < 101; i++) c.pointer("move", i % 2 ? 8.99 : 9.01, 9, 1);
    if (crossed) c.pointer("move", 10, 9, 1);
    assert.equal(c.frame.pixels[1412], crossed ? 0 : blue);
    c.pointer("down", 21, 9, 2);
    c.pointer("up", 21, 9, 2);
    c.pointer("up", 10, 9, 1);
    c.paint();
    assert.equal(c.frame.pixels[1412], blue);
    assert.equal(c.commits.length, 0);
    assert.equal(c.captured.size, 0);
  }
});

test("wheel zoom follows a removal over an addition, even with offset diff bounds", t => {
  const c = setup(t, 33, "pan");
  const diff = { x: 8, y: 4, width: 80, height: 90, pixels: new Uint32Array(80 * 90) };
  diff.pixels[7 * 80 + 7] = blue; // (15, 11) in the current frame
  c.frame.pixels[812] = red;
  c.view.show(c.frame, { diff, fit: true });
  c.paint();
  assert.equal(c.pixel(7, 6), 0xf14360ff);
  c.wheel(7, 6);
  c.wheel(7, 6);
  c.paint();
  assert.equal(c.scale, 1);
  assert.equal(c.pixel(7, 6), 0xf14360ff);
  assert.equal(c.pixel(4, 3), 0x06b6a4ff);
  c.pointer("move", 7, 6);
  assert.deepEqual(c.hovered, { x: 15, y: 11 });
});

test("pinch zoom follows a removal outside the current frame", t => {
  const c = setup(t, 35, "pan");
  const diff = { ...c.frame, pixels: new Uint32Array(10000) };
  c.frame.x = c.frame.y = 8;
  diff.pixels[303] = blue;
  c.view.show(c.frame, { diff, fit: true });
  c.paint();
  assert.equal(c.scale, .25);
  assert.equal(c.pixel(4, 4), 0xf14360ff);
  c.pointer("down", 3, 4, 1);
  c.pointer("down", 5, 4, 2);
  c.pointer("move", 0, 4, 1);
  c.pointer("move", 8, 4, 2);
  c.pointer("up", 0, 4, 1);
  c.pointer("up", 8, 4, 2);
  c.paint();
  assert.equal(c.scale, 1);
  assert.equal(c.pixel(4, 4), 0xf14360ff);
});

test("two touches pinch without drawing; the remaining finger cannot start a stroke", t => {
  const c = setup(t, 108);
  c.pointer("down", 39, 54, 1);
  assert.ok(!c.frame.pixels.some(Boolean));
  c.pointer("down", 69, 54, 2);
  assert.deepEqual(c.events, [true, false]);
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
    if (/^\/(editor-canvas|editor-core|overlay-geometry|utils|world)\.js$/.test(pathname))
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
