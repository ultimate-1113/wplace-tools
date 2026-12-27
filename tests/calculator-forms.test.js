import test from "node:test";
import assert from "node:assert/strict";

// Exercise the page entry points without a browser, build, network or real storage.
function page(t, id, inputs, extra = {}) {
  const nodes = new Map();
  const events = {};
  const scrolls = [];
  const element = () => ({
    children: [], validity: { valid: true },
    get valueAsNumber() { return this.value === "" ? NaN : Number(this.value); },
    cloneNode: () => ({}),
    addEventListener(name, handler) { this[name] = handler; },
    setAttribute() {}, removeAttribute() {}, focus() {},
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.append(child); },
    replaceChildren() { this.children = []; },
    querySelectorAll: () => [],
  });
  function get(key) {
    if (!nodes.has(key)) nodes.set(key, Object.assign(element(), { id: key }));
    return nodes.get(key);
  }
  const form = get(id);
  form.querySelectorAll = () => Object.keys(inputs).map(get);
  const location = new URL("https://example.test/");
  location.hash = new URLSearchParams({ calc: id, ...inputs, ...extra, run: "1" });
  const window = {
    mobile: true, innerHeight: 800, visualViewport: { height: 500, offsetTop: 0 },
    matchMedia: () => ({ matches: window.mobile }),
    scrollBy: options => scrolls.push(options.top),
    addEventListener(name, handler) { events[name] = handler; },
  };
  const document = {
    getElementById: get, createElement: element, addEventListener() {},
    querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 64 }) }),
  };
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: () => null, setItem() {} },
  });
  Object.assign(globalThis, { document, window, location });
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.location;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  get("result").getBoundingClientRect = () => ({ top: 550 });
  get("result").querySelector = selector => ({
    getBoundingClientRect: () => selector === "pre" ? { top: 570, bottom: 590 } : { top: 640, bottom: 690 },
  });
  return { get, window, events, scrolls, submit: () => form.submit({ preventDefault() {} }) };
}

test("converter keeps zoom zero in both directions and scrolls only for manual, off-screen mobile results", async t => {
  const { get, window, events, scrolls, submit } = page(t, "convert-form", {
    modeSelect: "reverse", urlInput: "https://wplace.live/?lat=0&lng=70", zoomInput: "0",
  });
  await import("../ConvertUrl.js");
  const zoom = link => new URL(link.href).searchParams.get("zoom");
  assert.equal(get("result").hidden, false);
  assert.equal(zoom(get("outputLink1")), "0");
  assert.equal(zoom(get("outputLink2")), "0");
  events.hashchange();
  assert.deepEqual(scrolls, []);
  get("urlInput").value = get("outputLink1").href;
  get("modeSelect").value = "forward";
  submit();
  assert.equal(zoom(get("outputLinks").children[0]), "0");
  assert.deepEqual(scrolls, [550 - 64]);
  window.visualViewport.height = 800;
  get("zoomInput").value = "";
  submit();
  assert.equal(zoom(get("outputLinks").children[0]), "20");
  window.visualViewport.height = 500;
  window.mobile = false;
  submit();
  window.mobile = true;
  get("urlInput").value = "https://wplace.live/?lat=89&lng=0";
  submit();
  assert.equal(get("result").hidden, true);
  assert.deepEqual(scrolls, [550 - 64]);
});

test("finish form replays a repeated hour and changes only an edited observation", async t => {
  const previous = process.env.TZ;
  process.env.TZ = "America/New_York";
  t.after(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
  const { get, scrolls, submit } = page(t, "finish-form", {
    dt1: "2026-11-01T05:30", rem1: "120", dt2: "2026-11-01T06:30", rem2: "60",
  }, { dt1Utc: "2026-11-01T05:30:00.000Z", dt2Utc: "2026-11-01T06:30:00.000Z" });
  get("dt1").type = get("dt2").type = "datetime-local";
  await import("../finishPaint.js");
  assert.equal(get("dt1").value, get("dt2").value);
  assert.equal(get("outRate").textContent, "1.000 paint/min");
  assert.equal(get("outFinish").textContent, "2026/11/01 02:30");
  assert.deepEqual(scrolls, []);
  location.hash = "";
  get("dt1").value = "2026-11-01T00:30";
  get("finish-form").input({ target: get("dt1") });
  submit();
  assert.equal(get("outRate").textContent, "0.500 paint/min");
  assert.equal(get("outFinish").textContent, "2026/11/01 03:30");
  assert.equal(scrolls.length, 1);
});
