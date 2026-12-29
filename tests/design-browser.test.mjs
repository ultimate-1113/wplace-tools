// Exercise delayed modules and old storage formats without a server or a database.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { prepareDrawing } from "../server/road-spec.js";
import { toPixelCenterURL } from "../utils.js";
import { generateRoadWithStats } from "../road.js";

const url = x => toPixelCenterURL(1024000 + x, 1024000);
const points = Array.from({ length: 128 }, (_, i) => url(i));
const ready = ".design-settings button:first-child";
const key = "rc:roadParams";
const circle = { kind: "circle", center: url(400), radius: 53 };
const { template, paintedPx } = generateRoadWithStats(circle);
const draft = JSON.stringify(template);
const draftKey = "rc:roadDraft";
const restore = ".draft-actions button:first-of-type";
const remove = ".draft-actions button:last-child";
const status = ".draft-actions [role=status]";
const submit = "#road [type=submit]";
let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome" }); });
after(async () => browser?.close());

async function open(t, delay) {
  const context = await browser.newContext({ baseURL: "https://local.test", serviceWorkers: "block" });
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
    if (file === "roadDesign") {
      const header = await readFile("layout/header.html", "utf8");
      const body = (await readFile("roadDesign.html", "utf8")).replace(/<h1>.*?<\/h1>/, header)
        .replace("</head>", '<link id="editor-style" href="./editor.css"></head>');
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

test("early drawing remains available after the rest of the settings load", async t => {
  const { page, requested, release } = await open(t, "design-settings.js");
  await store(page, key, new URLSearchParams(circle).toString());
  await page.goto("/roadDesign", { waitUntil: "domcontentloaded" });
  await requested;
  await page.fill("#center", url(0));
  await page.fill("#radius", "21");
  await page.click(submit);
  await page.waitForSelector("#download[href]");
  const download = await page.getAttribute("#download", "href");
  release();
  await page.waitForSelector(ready);
  assert.equal(await page.getAttribute("#download", "href"), download);
  assert.equal((await form(page)).radius, "21");
  assert.equal((await form(page)).center, url(0));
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
    assert.equal(await load(other, draftKey), action === "finish" ? null : action === "fail" ? "broken" : draft);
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
      postMessage() { window.finishDrawing = () => this.onmessage({ data }); }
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
  assert.equal(await load(other, draftKey), newer);
  assert.ok(await page.isDisabled(remove));
  await page.click(submit);
  await page.evaluate(() => window.finishDrawing());
  assert.equal(await load(other, draftKey), draft);
  assert.ok(await page.isEnabled(remove));
  await page.click(submit);
  await page.click(remove);
  await page.evaluate(() => window.finishDrawing());
  assert.equal(await load(other, draftKey), draft);
});

test("invalid conditions do not discard a restored drawing or its undo history", async t => {
  const { page } = await open(t);
  const original = generateRoadWithStats({ kind: "line", start: url(-15), end: url(15) }).template;
  await store(page, draftKey, JSON.stringify(original));
  await visit(page);
  await page.click(restore);
  await page.click(".studio summary");
  await page.click("[data-id=cw]");
  await page.waitForSelector("[data-id=undo]:enabled");
  await page.click(".studio summary");
  const download = await page.getAttribute("#download", "href");
  await page.click(ready);
  assert.equal(await page.getAttribute("#download", "href"), download);
  assert.ok(await page.isEnabled("#share"));
  await page.click(".studio summary");
  await page.click("[data-id=undo]");
  await page.waitForSelector("#download[href]");
  assert.deepEqual(await page.locator("#download").evaluate(async a => (await fetch(a.href)).json()), original);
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
