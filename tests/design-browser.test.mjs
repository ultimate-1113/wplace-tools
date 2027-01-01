// Exercise delayed modules and old storage formats without a server or a database.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { prepareDrawing } from "../server/road-spec.js";
import { toPixelCenterURL } from "../utils.js";
import { generateRoadWithStats } from "../road.js";
import { prepareTemplate } from "../template.js";
import { identifyDrawing } from "../template-id.js";

const url = x => toPixelCenterURL(1024000 + x, 1024000);
const points = Array.from({ length: 128 }, (_, i) => url(i));
const ready = ".design-settings button:first-child";
const key = "rc:roadParams";
const circle = { kind: "circle", center: url(400), radius: 53 };
const { template, paintedPx } = generateRoadWithStats(circle);
// The worker identifies finished drawings before posting them to the page.
await identifyDrawing(template);
const draft = JSON.stringify(template);
const draftKey = "rc:roadDraft";
const restore = ".draft-actions button:first-of-type";
const remove = ".draft-actions button:last-child";
const status = ".draft-actions [role=status]";
const submit = "#road [type=submit]";
let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome" }); });
after(async () => browser?.close());

async function open(t, delay, options = {}) {
  const context = await browser.newContext({ baseURL: "https://local.test", serviceWorkers: "block", ...options });
  t.after(() => context.close());
  context.setDefaultTimeout(4500);
  const gate = Promise.withResolvers();
  const requested = Promise.withResolvers();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  t.after(() => assert.deepEqual(errors, []));
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://local.test") return route.abort();
    const file = url.pathname.slice(1);
    if (file === "start") return route.fulfill({ contentType: "text/html", body: "local" });
    if (["tools.css", "style.css", "studio.css", "editor.css", "road-extra.css"].includes(file))
      return route.fulfill({ path: file });
    if (file === "roadDesign") {
      const header = await readFile("layout/header.html", "utf8");
      const body = (await readFile("roadDesign.html", "utf8")).replace(/<h1>.*?<\/h1>/, header)
        .replace("</head>", '<link rel="stylesheet" href="./studio.css"><link rel="stylesheet" href="./road-extra.css">' +
          '<link id="editor-style" href="./editor.css"></head>');
      return route.fulfill({ contentType: "text/html", body });
    }
    // The unbundled worker cannot resolve the bare package import.
    if (file === "fflate.js")
      return route.fulfill({ contentType: "text/javascript", path: "node_modules/fflate/esm/browser.js" });
    if (!/^(?:server\/)?[\w-]+\.js$/.test(file)) return route.abort();
    if (file === delay && route.request().frame().page() === page) {
      requested.resolve();
      await gate.promise;
    }
    let body = ["analytics.js", "pwa.js"].includes(file) ? "" : await readFile(file, "utf8");
    if (file === "road.js") body = body.replace('"fflate"', '"./fflate.js"');
    return route.fulfill({ contentType: "text/javascript", body });
  });
  await page.goto("/start");
  return { page, release: gate.resolve, requested: requested.promise };
}
async function visit(page, hash = "") {
  await page.goto("/roadDesign" + hash);
  await page.waitForSelector(ready);
}
const form = page => page.locator("#road").evaluate(f => Object.fromEntries(new FormData(f)));
const store = (page, name, value) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [name, value]);
const load = (page, name) => page.evaluate(k => localStorage.getItem(k), name);
const currentHash = page => page.evaluate(() => location.hash);
const startRestore = page => page.locator(restore).evaluate(button => {
  window.restoreDone = button.onclick();
});
const waitRestore = page => page.evaluate(() => window.restoreDone);
async function anotherTab(page) {
  const other = await page.context().newPage();
  await other.goto("/start");
  return other;
}

async function checkDraft(page, other, expected) {
  // Only propagation to a separate document is asynchronous.
  assert.equal(await load(page, draftKey), expected);
  await other.waitForFunction(([key, value]) => localStorage.getItem(key) === value, [draftKey, expected]);
}

test("all eight legacy settings survive migration and a second load", async t => {
  const { page } = await open(t);
  const line = { start: url(-20), end: url(20) };
  const junction = { center: url(100), armLength: 75, rotation: 45 };
  const lost = [];
  for (const shape of [
    circle, { ...circle, kind: "arc", startAngle: 37, endAngle: 274 },
    { kind: "line", ...line }, { kind: "clothoid", ...line, intersection: url(0), length: 8 },
    { kind: "polyline", points: points.join("\n"), corner: "clothoid", length: 15 },
    { kind: "roundabout", ...junction, arms: 5 },
    { kind: "cloverleaf", ...junction }, { kind: "trumpet", ...junction },
  ]) {
    await store(page, key, new URLSearchParams(shape).toString());
    await visit(page);
    const first = await form(page);
    await visit(page);
    const second = await form(page);
    for (const [k, value] of Object.entries(shape)) {
      if (first[k] !== String(value) || second[k] !== String(value)) lost.push(shape.kind + ":" + k);
    }
  }
  assert.deepEqual(lost, []);
});

test("switching shapes keeps the opened share separate from the local route", async t => {
  const { page } = await open(t);
  const local = new URLSearchParams({ kind: "polyline", points: points.slice(0, 3).join("\n") }).toString();
  await store(page, key + ":polyline", local);
  const { spec } = prepareDrawing({ kind: "polyline", points, corner: "sharp" });
  await visit(page, "#road=" + spec);
  const shared = await form(page);
  assert.equal(shared.points.split("\n").length, 128);
  await page.selectOption("#kind", "line");
  await page.selectOption("#kind", "polyline");
  assert.deepEqual(await form(page), shared);
  assert.equal(await load(page, key + ":polyline"), local);
  assert.equal(await currentHash(page), "#road=" + spec);
  await page.reload();
  await page.waitForSelector(ready);
  assert.deepEqual(await form(page), shared);
  assert.equal(await load(page, key + ":polyline"), local);
  await page.fill("#width", "7");
  assert.equal(await currentHash(page), "");
  await visit(page);
  assert.equal((await form(page)).points, shared.points);
  assert.equal((await form(page)).width, "7");
});

for (const source of ["saved", "legacy", "shared"]) {
  test("early edits override just one field of the " + source + " settings", async t => {
    const { page, requested, release } = await open(t, "design-settings.js");
    const params = { ...circle, radius: 83, width: 9 };
    const saved = new URLSearchParams(params).toString();
    if (source === "legacy") await store(page, key, saved);
    else if (source === "saved") {
      await store(page, key, "circle");
      await store(page, key + ":circle", saved);
    }
    const hash = source === "shared" ? "#road=" + prepareDrawing(params).spec : "";
    await page.goto("/roadDesign" + hash, { waitUntil: "domcontentloaded" });
    await requested;
    await page.fill("#radius", "17");
    release();
    await page.waitForSelector(ready);
    for (const values of [await form(page), Object.fromEntries(new URLSearchParams(await load(page, key + ":circle")))]) {
      assert.equal(values.radius, "17");
      assert.equal(values.center, circle.center);
      assert.equal(values.width, "9");
    }
    assert.equal(await currentHash(page), "");
  });
}

test("early shape changes merge only the edits made to each shape", async t => {
  const { page, requested, release } = await open(t, "design-settings.js");
  const line = { kind: "line", start: url(-20), end: url(20), width: 11 };
  await store(page, key, "circle");
  await store(page, key + ":circle", new URLSearchParams(circle).toString());
  await store(page, key + ":line", new URLSearchParams(line).toString());
  await page.goto("/roadDesign", { waitUntil: "domcontentloaded" });
  await requested;
  await page.fill("#width", "7");
  await page.selectOption("#kind", "line");
  await page.fill("#end", url(40));
  release();
  await page.waitForSelector(ready);
  const result = await form(page);
  assert.equal(result.start, line.start);
  assert.equal(result.end, url(40));
  assert.equal(result.width, "11");
  await page.selectOption("#kind", "circle");
  assert.equal((await form(page)).center, circle.center);
  assert.equal((await form(page)).width, "7");
});

for (const savedCircle of [true, false]) {
  test("early circle edits never land on the last opened line, saved circle: " + savedCircle, async t => {
    const { page, requested, release } = await open(t, "design-settings.js");
    const line = new URLSearchParams({ kind: "line", start: url(1), end: url(20), width: 13 }).toString();
    await store(page, key, "line");
    await store(page, key + ":line", line);
    if (savedCircle) await store(page, key + ":circle", new URLSearchParams({ ...circle, width: 9 }).toString());
    await page.goto("/roadDesign", { waitUntil: "domcontentloaded" });
    await requested;
    await page.fill("#center", url(0));
    await page.fill("#radius", "17");
    if (savedCircle) await page.fill("#width", "7");
    release();
    await page.waitForSelector(ready);
    assert.equal(await load(page, key + ":line"), line);
    const result = await form(page);
    assert.equal(result.kind, "circle");
    assert.equal(result.radius, "17");
    assert.equal(result.center, url(0));
    assert.equal(result.width, savedCircle ? "7" : "5");
    await visit(page);
    assert.deepEqual(await form(page), result);
  });
}

test("early drawing remains available after the rest of the settings load", async t => {
  const { page, requested, release } = await open(t, "design-settings.js");
  await store(page, key, new URLSearchParams({ ...circle, width: 9, spacing: 6 }).toString());
  await page.goto("/roadDesign", { waitUntil: "domcontentloaded" });
  await requested;
  await page.fill("#center", url(0));
  await page.fill("#radius", "21");
  const submitted = await form(page);
  await page.click(submit);
  await page.waitForSelector("#download[href]");
  const download = await page.getAttribute("#download", "href");
  release();
  await page.waitForSelector(ready);
  assert.equal(await page.getAttribute("#download", "href"), download);
  assert.deepEqual(await form(page), submitted);
  await page.click(ready);
  assert.ok(await page.isVisible(".design-settings input"));
  await visit(page);
  assert.deepEqual(await form(page), submitted);
  assert.equal((await form(page)).radius, "21");
  assert.equal((await form(page)).center, url(0));
});

test("a pending drawing cannot validate a different set of parameters", async t => {
  const { page } = await open(t);
  await visit(page);
  await page.fill("#center", url(0));
  await page.evaluate(() => {
    const Worker = window.Worker;
    window.Worker = class extends Worker {
      postMessage(request) {
        if (request.validationOnly) return super.postMessage(request);
        window.finish = () => super.postMessage(request);
      }
    };
  });
  await page.click(submit);
  // Hydration can change the controls without firing an input event.
  await page.evaluate(() => { document.querySelector("#spacing").value = "4"; });
  await page.click(ready);
  await page.evaluate(() => window.finish());
  await page.waitForSelector(ready + ":enabled");
  assert.ok(await page.isHidden(".design-settings input"));
  assert.match(await page.textContent("#message"), /並行間隔/);
});

test("late shared settings survive storage refusal, but not an explicit reset", async t => {
  const { page, requested, release } = await open(t, "design-settings.js");
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw Error("denied"); } });
  });
  const { spec } = prepareDrawing({ kind: "polyline", points, corner: "sharp" });
  await page.goto("/roadDesign#road=" + spec, { waitUntil: "domcontentloaded" });
  await requested;
  await page.fill("#width", "7");
  release();
  await page.waitForSelector(ready);
  assert.equal((await form(page)).points, points.join("\n"));
  assert.equal((await form(page)).width, "7");
  await visit(page, "#road=" + spec);
  await page.selectOption("#kind", "circle");
  await page.click(".design-settings button:last-of-type");
  await page.selectOption("#kind", "polyline");
  assert.equal(await currentHash(page), "");
  assert.equal((await form(page)).points, "");
});

for (const action of ["invalid", "restore"]) {
  test("late settings preserve the saved form after " + action, async t => {
    const { page, requested, release } = await open(t, "design-settings.js");
    await store(page, key, new URLSearchParams(circle).toString());
    await store(page, "rc:roadDraft", draft);
    await page.goto("/roadDesign", { waitUntil: "domcontentloaded" });
    await requested;
    if (action === "restore") {
      await page.click(".draft-actions button:first-of-type");
      await page.waitForSelector("#download[href]");
    } else await page.click("#road [type=submit]");
    release();
    await page.waitForSelector(ready);
    assert.equal((await form(page)).radius, "53");
    if (action === "restore") {
      assert.ok(await page.isVisible("#download[href]"));
      assert.equal(await page.locator("#painted").evaluate(e => e.value), paintedPx.toLocaleString() + " px");
    }
    await visit(page);
    assert.equal((await form(page)).center, circle.center);
  });
}

test("a delayed restore cannot replace a different tab's newer road draft", async t => {
  const { page, requested, release } = await open(t, "template.js");
  await store(page, "rc:roadDraft", draft);
  await visit(page);
  const other = await page.context().newPage();
  await other.goto("/start");
  await page.click(".draft-actions button:first-of-type");
  await requested;
  const newer = JSON.stringify(generateRoadWithStats({ ...circle, radius: 90 }).template);
  await store(other, "rc:roadDraft", newer);
  await page.waitForSelector(".draft-actions button:disabled");
  release();
  await page.waitForLoadState("networkidle");
  assert.equal(await load(other, "rc:roadDraft"), newer);
  assert.ok(await page.isDisabled(".draft-actions button:last-child"));
});

for (const action of ["finish", "interrupt", "fail"]) {
  test("an unseen draft stays protected during restore: " + action, async t => {
    const { page, requested, release } = await open(t, "editor-png.js");
    await visit(page);
    const other = await anotherTab(page);
    await store(other, draftKey, action === "fail" ? "broken" : draft);
    await page.waitForSelector(remove + ":disabled");
    await startRestore(page);
    await requested;
    const protectedWhileLoading = await page.isDisabled(remove);
    if (action === "interrupt") await page.fill("#radius", "44");
    release();
    await waitRestore(page);
    assert.equal(await page.isVisible("#download[href]"), action === "finish");
    assert.equal(await page.isDisabled(remove), action !== "finish");
    assert.ok(protectedWhileLoading);
    await page.locator(remove).evaluate(button => button.click());
    await checkDraft(page, other, action === "finish" ? null : action === "fail" ? "broken" : draft);
  });
}

test("repeated restore clicks inflate a draft once, and a stale error cannot replace a newer status", async t => {
  const { page } = await open(t);
  await store(page, draftKey, draft);
  await visit(page);
  const other = await anotherTab(page);
  await page.evaluate(() => {
    const gate = Promise.withResolvers();
    window.finishRead = gate.resolve;
    window.inflations = 0;
    const pipe = ReadableStream.prototype.pipeThrough;
    ReadableStream.prototype.pipeThrough = function(transform, options) {
      const stream = pipe.call(this, transform, options);
      if (!(transform instanceof DecompressionStream)) return stream;
      window.inflations++;
      return pipe.call(stream, new TransformStream({
        async transform() {
          await gate.promise;
          throw Error("stale");
        },
      }));
    };
  });
  await startRestore(page);
  await page.waitForFunction(() => window.inflations > 0);
  await page.locator(restore).evaluate(button => {
    button.click();
    button.click();
  });
  await store(other, draftKey, JSON.stringify({ ...template, name: "other" }));
  await page.waitForSelector(remove + ":disabled");
  // The cancelled operation must release its buffer even if no more data arrives.
  await page.evaluate(() => { window.restoreDone.then(() => { window.cancelled = true; }); });
  await page.waitForFunction(() => window.cancelled);
  await page.evaluate(() => window.finishRead());
  await waitRestore(page);
  assert.equal(await page.evaluate(() => window.inflations), 1);
  assert.match(await page.textContent(status), /別のタブ/);
  assert.ok(await page.isDisabled(remove));
});

test("a later save from another tab wins only over an already started drawing", async t => {
  const { page } = await open(t);
  await visit(page);
  const other = await anotherTab(page);
  await page.evaluate(data => {
    window.Worker = class {
      postMessage() { window.finishDrawing = (result = data) => this.onmessage({ data: result }); }
      terminate() {}
    };
  }, { template, text: draft, paintedPx });
  await page.fill("#center", circle.center);
  await page.click(submit);
  const newer = JSON.stringify({ ...template, name: "other" });
  await store(other, draftKey, newer);
  await page.waitForSelector(remove + ":disabled");
  await page.bringToFront();
  await page.evaluate(() => window.finishDrawing());
  assert.ok(await page.isVisible("#download[href]"));
  assert.equal(await load(page, draftKey), newer);
  assert.equal(await load(other, draftKey), newer);
  assert.ok(await page.isDisabled(remove));
  await page.click(submit);
  await page.evaluate(() => window.finishDrawing());
  await checkDraft(page, other, draft);
  assert.ok(await page.isEnabled(remove));
  // A stale copy of the first drawing must not satisfy the post-deletion check.
  const next = generateRoadWithStats({ ...circle, radius: 54 });
  const text = JSON.stringify(next.template);
  await page.fill("#radius", "54");
  await page.click(submit);
  await page.click(remove);
  assert.equal(await load(page, draftKey), null);
  await page.evaluate(data => window.finishDrawing(data), { ...next, text });
  await checkDraft(page, other, text);
});

test("mobile emulation: rotation during touch erasing cancels only the pending stroke", async t => {
  const { page } = await open(t, undefined, { isMobile: true, hasTouch: true });
  const device = await page.context().newCDPSession(page);
  const rotate = landscape => device.send("Emulation.setDeviceMetricsOverride", {
    mobile: true, deviceScaleFactor: 2,
    width: landscape ? 844 : 390, height: landscape ? 390 : 844,
    screenOrientation: landscape ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 },
  });
  await rotate(false);
  const line = generateRoadWithStats({ kind: "line", start: url(-495), end: url(495), width: 99 }).template;
  const original = JSON.stringify(line);
  await store(page, draftKey, original);
  await visit(page);
  await page.click(restore);
  await page.click(".studio summary");
  await page.selectOption("[data-id=tool]", "erase");
  const canvas = page.locator("[data-id=canvas]");
  const undo = page.locator("[data-id=undo]");
  const center = () => canvas.evaluate(el => {
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  for (const landscape of [true, false]) {
    await page.waitForFunction(() => {
      const el = document.querySelector("[data-id=canvas]");
      return el.width === el.clientWidth && el.height === el.clientHeight;
    });
    const before = await canvas.evaluate(el => el.width);
    const point = await center();
    await canvas.evaluate(el => {
      window.pressed = false;
      el.addEventListener("pointerdown", e => { window.pressed = e.pointerType === "touch"; }, { once: true });
    });
    await device.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.waitForFunction(() => window.pressed);
    await rotate(landscape);
    await page.waitForFunction(w => {
      const el = document.querySelector("[data-id=canvas]");
      return el.width !== w && el.width === el.clientWidth;
    }, before);
    await device.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForSelector(".wp-editor fieldset:enabled");
    assert.equal(await load(page, draftKey), original);
    assert.ok(await undo.isDisabled());
    const at = await center();
    await page.touchscreen.tap(at.x, at.y);
    await page.waitForSelector("[data-id=undo]:enabled");
    assert.notEqual(await load(page, draftKey), original);
    await undo.click();
    assert.equal(await load(page, draftKey), original);
  }
});

test("a stroke protects the other tab's save from pointer down, not only on release", async t => {
  const { page } = await open(t);
  await store(page, draftKey, draft);
  await visit(page);
  const other = await anotherTab(page);
  await page.bringToFront();
  await page.click(restore);
  await page.click(".studio summary");
  await page.selectOption("[data-id=tool]", "pen");
  await page.locator("[data-id=canvas]").hover();
  await page.mouse.down();
  const newer = JSON.stringify({ ...template, name: "second tab" });
  await store(other, draftKey, newer);
  await page.waitForSelector(remove + ":disabled");
  await page.mouse.up();
  await page.waitForSelector("[data-id=undo]:enabled");
  assert.equal(await load(page, draftKey), newer);
  assert.ok(await page.isVisible("#download[href]"));
  const saved = await page.locator("#download").evaluate(async a => (await fetch(a.href)).json());
  assert.notEqual(saved.image.dataUrl, template.image.dataUrl);
});

test("a rotation must not overwrite a draft saved elsewhere during conversion", async t => {
  const { page } = await open(t);
  const original = generateRoadWithStats({ kind: "line", start: url(-15), end: url(15) }).template;
  await store(page, draftKey, JSON.stringify(original));
  await visit(page);
  const other = await anotherTab(page);
  await page.bringToFront();
  await page.click(restore);
  await page.click(".studio summary");
  await page.waitForSelector("[data-id=cw]:enabled");
  await page.evaluate(() => {
    // Hold the editor's yield before it starts the asynchronous conversion.
    const schedule = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => {
      if (delay !== 0) return schedule(fn, delay, ...args);
      window.setTimeout = schedule;
      window.resumeEdit = () => fn(...args);
    };
    document.querySelector("[data-id=cw]").click();
  });
  await store(other, draftKey, draft);
  await page.waitForSelector(remove + ":disabled");
  await page.evaluate(() => window.resumeEdit());
  await page.waitForSelector("[data-id=undo]:enabled");
  assert.equal(await load(page, draftKey), draft);
  assert.ok(await page.isVisible("#download[href]"));
  assert.match(await page.textContent(status), /別のタブ/);
  await page.click("[data-id=undo]");
  assert.deepEqual(JSON.parse(await load(page, draftKey)), original);
});

test("invalid conditions do not discard a restored drawing or its undo history", t => preserveHistory(t, false));
test("a failed drawing does not discard a restored drawing or its undo history", t => preserveHistory(t, true));

async function checkLegacyDownload(page, original) {
  await page.waitForSelector("#download[href]");
  const read = selector => page.locator(selector).evaluate(async a => (await fetch(a.href)).json());
  assert.deepEqual(await read("#download"), await prepareTemplate(original));
  assert.deepEqual(await read('a[download="original.wplace"]'), original);
}

async function preserveHistory(t, draw) {
  const { page } = await open(t);
  const original = generateRoadWithStats({ kind: "line", start: url(-15), end: url(15) }).template;
  await store(page, draftKey, JSON.stringify(original));
  await visit(page);
  if (draw) {
    await page.fill("#center", url(0));
    await page.fill("#spacing", "4");
  }
  await page.click(restore);
  await page.click(".studio summary");
  await page.click("[data-id=cw]");
  await page.waitForSelector("[data-id=undo]:enabled");
  await page.click(".studio summary");
  const download = await page.getAttribute("#download", "href");
  if (draw) {
    await page.click(submit);
    await page.waitForSelector(submit + ":enabled");
    assert.match(await page.textContent("#message"), /並行間隔/);
  } else await page.click(ready);
  assert.equal(await page.getAttribute("#download", "href"), download);
  assert.ok(await page.isEnabled("#share"));
  await page.click(".studio summary");
  await page.click("[data-id=undo]");
  await checkLegacyDownload(page, original);
}

test("removing and replacing a draft in another tab updates the available actions", async t => {
  const { page } = await open(t);
  await store(page, draftKey, draft);
  await visit(page);
  const other = await anotherTab(page);
  await other.evaluate(k => localStorage.removeItem(k), draftKey);
  await page.waitForSelector(remove + ":disabled");
  assert.ok(await page.isDisabled(restore));
  await store(other, draftKey, draft);
  await page.waitForSelector(remove + ":enabled");
  assert.ok(await page.isEnabled(restore));
  assert.equal(await page.textContent(status), "");
});

test("leaving a shared route clears its state even with no local settings", async t => {
  const { page } = await open(t);
  await visit(page);
  const hash = "#road=" + prepareDrawing(circle).spec;
  await page.evaluate(h => { location.hash = h; }, hash);
  await page.waitForFunction(() => document.querySelector("#radius").value === "53");
  await page.click(submit);
  await page.waitForSelector("#download[href]");
  await page.click(ready);
  await page.waitForSelector(".design-settings input:visible");
  await page.evaluate(() => new Promise(resolve => {
    addEventListener("hashchange", () => resolve(), { once: true });
    history.back();
  }));
  assert.equal(await currentHash(page), "");
  assert.equal(await page.inputValue("#center"), "");
  assert.ok(await page.isHidden(".design-settings input"));
  assert.ok(await page.isHidden("#output"));
  await page.selectOption("#kind", "line");
  await page.selectOption("#kind", "circle");
  assert.equal(await currentHash(page), "");
});

test("leaving a shared route with an edited draft keeps its undo history", async t => {
  const { page } = await open(t);
  await store(page, draftKey, draft);
  await visit(page, "#road=" + prepareDrawing(circle).spec);
  await page.click(restore);
  await page.click(".studio summary");
  await page.click("[data-id=cw]");
  await page.waitForSelector("[data-id=undo]:enabled");
  await page.evaluate(() => new Promise(resolve => {
    addEventListener("hashchange", () => resolve(), { once: true });
    location.hash = "";
  }));
  assert.equal(await page.inputValue("#center"), "");
  assert.ok(await page.isVisible("[data-id=undo]:enabled"));
});

for (const retry of ["manual", "online"]) {
  test("a failed settings download preserves the drawing on retry: " + retry, async t => {
    const { page } = await open(t);
    await page.route("**/design-settings.js", route => route.fulfill({ status: 503 }), { times: 1 });
    await page.goto("/roadDesign");
    const button = "#road .retry-settings";
    await page.waitForSelector(button);
    await page.fill("#center", url(20));
    await page.fill("#radius", "19");
    await page.click(submit);
    await page.waitForSelector("#download[href]");
    const download = await page.getAttribute("#download", "href");
    if (retry === "manual") await page.click(button);
    else await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.waitForSelector(ready);
    assert.equal(await page.locator(button).count(), 0);
    assert.equal(await page.getAttribute("#download", "href"), download);
    assert.equal(await load(page, key), "circle");
    await visit(page);
    assert.equal((await form(page)).center, url(20));
    assert.equal((await form(page)).radius, "19");
  });
}

test("reopening the editor retries missing CSS before enabling touch edits", async t => {
  const { page } = await open(t);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route("**/editor.css", route => route.fulfill({ status: 503 }), { times: 1 });
  await store(page, draftKey, draft);
  await visit(page);
  await page.click(restore);
  await page.click(".studio summary");
  await page.waitForFunction(() => document.querySelector(".studio div").textContent.length > 0);
  assert.equal(await page.locator(".wp-editor canvas").count(), 0);
  assert.ok(await page.isVisible("#download[href]"));
  await page.click(".studio summary");
  await page.click(".studio summary");
  await page.waitForSelector(".wp-editor fieldset:enabled");
  const canvas = page.locator(".wp-editor canvas").first();
  assert.equal(await canvas.evaluate(el => getComputedStyle(el).touchAction), "none");
});

test("the old download cannot be used while replacing a drawing or restoring a draft", async t => {
  const { page, requested, release } = await open(t, "editor-png.js");
  await visit(page);
  await page.fill("#center", url(0));
  await page.click(submit);
  await page.waitForSelector("#download[href]");
  await store(page, draftKey, draft);
  await page.evaluate(() => { window.Worker = class { postMessage() {} terminate() {} }; });
  await page.click(submit);
  assert.equal(await page.getAttribute("#download", "href"), null);
  await startRestore(page);
  await requested;
  assert.equal(await page.getAttribute("#download", "href"), null);
  assert.ok(await page.isDisabled("#share"));
  release();
  await waitRestore(page);
  assert.deepEqual(await page.locator("#download").evaluate(async a => (await fetch(a.href)).json()), template);
});

test("an invalid hash is removed without discarding the current drawing", async t => {
  const { page } = await open(t);
  await store(page, draftKey, draft);
  await visit(page);
  await page.click(restore);
  await page.waitForSelector("#download[href]");
  const download = await page.getAttribute("#download", "href");
  await page.evaluate(() => { location.hash = "road=v1.missing"; });
  await page.waitForFunction(() => document.querySelector("#message").textContent.includes("作図条件"));
  assert.equal(await currentHash(page), "");
  assert.equal(await page.getAttribute("#download", "href"), download);
  assert.ok(await page.isEnabled("#share"));
});

test("queued hash events cannot reset the work after a broken link is rolled back", async t => {
  const { page } = await open(t);
  await store(page, draftKey, draft);
  const hash = "#road=" + prepareDrawing(circle).spec;
  await visit(page, hash);
  await page.click(restore);
  await page.waitForSelector("#download[href]");
  const download = await page.getAttribute("#download", "href");
  await page.evaluate(() => new Promise(resolve => {
    let events = 0;
    window.addEventListener("hashchange", () => { if (++events === 2) resolve(); });
    location.hash = "road=v1.bad";
    location.hash = "road=v1.missing";
  }));
  assert.equal(await currentHash(page), hash);
  assert.equal(await page.getAttribute("#download", "href"), download);
  assert.match(await page.textContent("#message"), /作図条件/);
});
