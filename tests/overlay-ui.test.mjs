import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { boundsOf } from "../editor-core.js";
import { readFrame } from "../editor-png.js";
import { toPixelCenterURL } from "../world.js";

const origin = "https://roads.example";
const address = toPixelCenterURL(1798150, 905259);
const fixture = name => readFileSync("tests/fixtures/overlay/" + name + ".wplace", "utf8");
const download = "#download[href]";
const backup = 'a[download="original.wplace"][href]';
const notice = "#output > [role=status]";
let browser;

test.before(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
test.after(() => browser?.close());

async function catalog(t) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const errors = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/*", route => {
    const request = route.request();
    const { origin: host, pathname } = new URL(request.url());
    if (request.method() !== "GET") errors.push(request.method() + " " + pathname);
    if (host !== origin || request.method() !== "GET") return route.abort();
    if (pathname === "/junctionTemplates") {
      // The build normally adds the stylesheet links and the menu markup.
      const body = readFileSync("junctionTemplates.html", "utf8").replace("</head>",
        '<link rel="stylesheet" href="./studio.css"><link id="editor-style" href="./editor.css"></head>');
      return route.fulfill({ body, contentType: "text/html" });
    }
    if (pathname === "/menu.js" || pathname === "/analytics.js")
      return route.fulfill({ body: "", contentType: "text/javascript" });
    if (/^\/[\w-]+\.(js|css)$/.test(pathname)) return route.fulfill({ path: pathname.slice(1) });
    if (pathname === "/api/templates") return route.fulfill({ json: [] });
    if (pathname === "/api/auth/session") return route.fulfill({ json: { user: null } });
    return route.abort();
  });
  await page.goto(origin + "/junctionTemplates");
  await page.waitForSelector('#catalog[aria-busy="false"]');
  return page;
}

async function upload(page, text) {
  await page.setInputFiles("#upload", {
    name: "overlay.wplace", mimeType: "application/json", buffer: Buffer.from(text),
  });
  await page.waitForSelector("#publish:enabled");
}

async function edit(page) {
  await page.click(".studio summary");
  await page.waitForSelector(".wp-editor fieldset:enabled");
}

async function textOf(page, selector = download) {
  return page.locator(selector).evaluate(async a => (await fetch(a.href)).text());
}

async function checkSaved(page, expected) {
  const text = await textOf(page);
  assert.deepEqual(JSON.parse(text), expected);
  assert.equal(await page.evaluate(() => localStorage.getItem("rc:templateDraft")), text);
}

test("02: placement, undo, redo and clearing input preserve the unplaced original", async t => {
  const page = await catalog(t);
  const text = fixture("02-unplaced"), original = JSON.parse(text);
  const moved = { ...original, hasPlaced: true,
    bounds: boundsOf({ x: 1798143, y: 905258, width: 15, height: 3 }) };
  await upload(page, text);
  await page.locator(notice).filter({ hasText: "未設置" }).waitFor();
  assert.equal(await textOf(page), text);
  await edit(page);
  await page.fill("#placement", address);
  await checkSaved(page, moved);
  await page.click("[data-id=undo]");
  await checkSaved(page, original);
  assert.equal(await textOf(page), text);
  assert.equal(await page.inputValue("#placement"), "");
  await page.click("[data-id=redo]");
  await checkSaved(page, moved);

  // History navigation clears the field. Start a new placement from the unplaced state.
  await page.click("[data-id=undo]");
  await page.fill("#placement", address);
  await checkSaved(page, moved);
  await page.fill("#placement", "");
  await checkSaved(page, original);
  await page.locator(notice).filter({ hasText: "未設置" }).waitFor();
});

test("02: opening the editor after placing still allows undo to the unplaced file", async t => {
  const page = await catalog(t);
  const text = fixture("02-unplaced");
  await upload(page, text);
  await page.fill("#placement", address);
  assert.equal(JSON.parse(await textOf(page)).hasPlaced, true);
  await edit(page);
  await page.click("[data-id=undo]");
  assert.equal(await textOf(page), text);
  await page.click("[data-id=redo]");
  assert.equal(JSON.parse(await textOf(page)).hasPlaced, true);
});

test("03: moving a 2x overlay preserves its PNG and footprint; map counts and split use 30x6", async t => {
  const page = await catalog(t);
  const text = fixture("03-scaled-2x"), original = JSON.parse(text);
  await upload(page, text);
  await edit(page);
  assert.equal(await page.textContent("[data-id=size]"), "15 × 3 px");
  assert.match(await page.textContent("[data-id=total]"), /合計 41 px/);
  await page.fill("#placement", address);
  await checkSaved(page, { ...original,
    bounds: boundsOf({ x: 1798135, y: 905256, width: 30, height: 6 }) });
  await page.click("[data-id=inspectOverlay]");
  await page.waitForSelector("[data-id=description]");
  assert.match(await page.textContent("[data-id=description]"), /30 × 6 px \/ 164 px/);
  await page.click("[data-id=back]");
  await page.click("[data-id=undo]");
  assert.equal(await textOf(page), text);

  // The original footprint straddles both the X=1000 and Y=10000 tile edges.
  await page.locator(".wp-editor details").filter({ has: page.locator("[data-id=split]") })
    .locator("summary").click();
  assert.equal(await page.inputValue("[data-id=splitMode]"), "map");
  await page.selectOption("[data-id=mod]", "1000");
  await page.click("[data-id=split]");
  await page.waitForSelector(".wp-editor fieldset:enabled");
  const links = page.locator('[data-id=parts] a[download$=".wplace"]');
  assert.deepEqual(await links.allTextContents(),
    ["0_9 (11 px)", "1_9 (71 px)", "0_10 (11 px)", "1_10 (71 px)"]);
  const parts = await links.evaluateAll(nodes => Promise.all(nodes.map(async a => (await fetch(a.href)).json())));
  const actual = [];
  for (const part of parts) {
    const { x, y, width, height, pixels } = await readFrame(part);
    assert.deepEqual(part.bounds, boundsOf({ x, y, width, height }));
    actual.push([x, y, width, height, pixels.filter(Boolean).length]);
  }
  assert.deepEqual(actual, [
    [995, 9997, 5, 3, 11], [1000, 9997, 25, 3, 71],
    [995, 10000, 5, 3, 11], [1000, 10000, 25, 3, 71],
  ]);
  assert.equal(await textOf(page), text);

  await page.click("[data-id=cw]");
  await page.waitForSelector(".wp-editor fieldset:enabled");
  const turned = JSON.parse(await textOf(page));
  assert.deepEqual([turned.image.width, turned.image.height], [3, 15]);
  assert.deepEqual(turned.bounds, boundsOf({ x: 1007, y: 9985, width: 6, height: 30 }));
  await page.click("[data-id=undo]");
  assert.equal(await textOf(page), text);

  // Only explicit conversion should replace the editor's 15x3 source.
  await page.click("[data-id=resize]");
  await page.waitForSelector(".wp-editor fieldset:enabled");
  assert.match(await page.textContent("[data-id=total]"), /合計 164 px/);
  const resized = JSON.parse(await textOf(page));
  assert.deepEqual([resized.image.width, resized.image.height], [30, 6]);
  assert.deepEqual(resized.bounds, original.bounds);
  await page.click("[data-id=undo]");
  assert.equal(await textOf(page), text);
});

test("06: keep the download unavailable while repairing missing IDs and retain the exact original", async t => {
  const page = await catalog(t);
  const legacy = JSON.parse(fixture("02-unplaced"));
  delete legacy.id;
  const text = JSON.stringify(legacy, null, 2) + "\n";
  const gate = Promise.withResolvers();
  await page.route("**/overlay-notice.js", async route => {
    await gate.promise;
    await route.fulfill({ path: "overlay-notice.js" });
  }, { times: 1 });
  try {
    await Promise.all([page.waitForRequest("**/overlay-notice.js"), upload(page, text)]);
    await page.waitForSelector("#preview");
    assert.equal(await page.locator(download).count(), 0);
  } finally {
    gate.resolve();
  }
  await page.waitForSelector(backup);
  assert.equal(await textOf(page, backup), text);
  const repaired = JSON.parse(await textOf(page));
  assert.match(repaired.id, /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-a[\da-f]{3}-[\da-f]{12}$/);
  assert.deepEqual(repaired, { ...legacy, id: repaired.id });
  await upload(page, fixture("03-scaled-2x"));
  assert.equal(await page.locator(backup).count(), 0);
});

test("06: invalid opacity allows original recovery but rejects new editor output", async t => {
  const page = await catalog(t);
  for (const opacity of [-0.1, 1.1]) {
    const text = JSON.stringify({ ...JSON.parse(fixture("02-unplaced")), opacity }, null, 2);
    await upload(page, text);
    await page.locator(notice).filter({ hasText: /opacity.*0.*1/ }).waitFor();
    assert.match(await page.textContent(notice), /原本のみ/);
    await edit(page);
    await page.click("[data-id=cw]");
    await page.waitForSelector(".we-status.we-error");
    assert.match(await page.textContent(".we-status"), /opacity/);
    assert.ok(await page.isDisabled("[data-id=undo]"));
    assert.equal(await textOf(page, '#output a[download$=".wplace"][href]'), text);
    assert.equal(await page.evaluate(() => localStorage.getItem("rc:templateDraft")), null);
  }
});

test("01/08: warn about 4097px but not 4096px, and show the reduced polar footprint", async t => {
  const page = await catalog(t);
  const large = fixture("01-width-4097");
  await upload(page, large);
  await page.locator(notice).filter({ hasText: /配置上限.*mod4000/ }).waitFor();
  assert.equal(await textOf(page), large);
  await edit(page);
  await page.click("[data-id=inspectOverlay]");
  await page.waitForSelector(".we-status.we-error");
  assert.match(await page.textContent(".we-status"), /配置上限/);
  await upload(page, fixture("01-width-4096"));
  await edit(page);
  await page.click("[data-id=inspectOverlay]");
  await page.waitForSelector("[data-id=description]");
  assert.match(await page.textContent("[data-id=description]"), /4096 × 3 px/);
  assert.doesNotMatch(await page.textContent(notice), /配置上限/);
  const polar = fixture("08-polar-edge");
  await upload(page, polar);
  await page.locator(notice).filter({ hasText: /緯度.*85°/ }).waitFor();
  assert.match(await page.textContent(notice), /51 × 2 px/);
  assert.equal(await textOf(page), polar);
  await edit(page);
  await page.click("[data-id=inspectOverlay]");
  await page.waitForSelector("[data-id=description]");
  assert.match(await page.textContent("[data-id=description]"), /51 × 2 px/);
  assert.ok(await page.isHidden("[data-id=applyOverlay]"));
});
