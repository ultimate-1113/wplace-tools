import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { toPixelCenterURL } from "../utils.js";
import { generateRoad } from "../road.js";

const host = process.env.TEST_ORIGIN || "http://127.0.0.1:8788";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(host).hostname));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1120, height: 840 } });
page.setDefaultTimeout(6500);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.route(/^https:/, route => route.abort());
const cell = (x, y) => toPixelCenterURL(1024000 + x, 1024000 + y);
const action = id => page.locator('[data-id="' + id + '"]');
const file = () => page.locator("#download").evaluate(async a => (await fetch(a.href)).json());
const official = "irJkh26b4BwCLtlQ";
async function checkPagination() {
  const p = await browser.newPage({ serviceWorkers: "block" });
  p.setDefaultTimeout(6000);
  await p.route(/^https:/, route => route.abort());
  const seen = [];
  await p.route("**/api/templates?*", async route => {
    const params = new URL(route.request().url()).searchParams;
    const cursor = params.get("cursor");
    seen.push([params.get("limit"), params.has("offset"), cursor, params.get("official")]);
    const second = !!cursor;
    const json = second ? [{ id: "0123456789abcdef", name: "Page two" }]
      : [{ id: official, name: "Page one", official: true }];
    await route.fulfill({ json, headers: second || params.has("official") ? {} : { "X-Next-Cursor": "next-key" } });
  });
  await p.goto(host + "/junctionTemplates");
  await p.click("#next");
  await p.locator("#catalog").getByText("Page two").waitFor();
  assert.ok(await p.isDisabled("#next"));
  await p.click("#prev");
  await p.locator("#catalog").getByText("Page one").waitFor();
  await p.click("#next");
  await p.locator("#catalog").getByText("Page two").waitFor();
  await p.check("#officialOnly");
  await p.locator("#catalog").getByText("Page one").waitFor();
  assert.ok(await p.isHidden("#pager"));
  assert.deepEqual(seen, [
    ["12", false, null, null], ["12", false, "next-key", null],
    ["12", false, null, null], ["12", false, "next-key", null], ["12", false, null, "1"],
  ]);
  const png = p.waitForResponse(r => r.url().endsWith(official + "?format=png"));
  await p.check("#thumbnails");
  assert.equal((await png).headers()["content-type"], "image/png");
  await p.waitForFunction(() => document.querySelector("#catalog img")?.naturalWidth === 97);
  await p.close();
}
try {
  await checkPagination();
  const requests = [];
  page.on("request", r => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/api/")) requests.push(path);
  });
  await page.goto(host + "/junctionTemplates?id=" + official);
  await page.locator("#catalog .official-badge").first().waitFor();
  await page.waitForSelector("#preview");
  await page.check("#thumbnails");
  await page.waitForFunction(() => document.querySelector("#catalog img")?.naturalWidth === 97);
  await page.uncheck("#thumbnails");
  await page.check("#thumbnails");
  assert.equal(requests.filter(p => p === "/api/templates").length, 1);
  assert.equal(requests.filter(p => p === "/api/templates/" + official).length, 1);
  assert.equal(requests.includes("/api/moderation"), false);
  await page.fill("#search", "ラウンドアバウト");
  await page.check("#officialOnly");
  await page.waitForFunction(() => document.querySelector("#catalog img")?.naturalWidth === 97);
  await page.locator(".catalog-row button").first().click();
  await page.selectOption("#scope", "favorites");
  await page.locator("#catalog [aria-pressed=true]").first().waitFor();
  await page.click(".studio summary");
  await action("canvas").waitFor();
  assert.equal(await page.isVisible("#preview"), false);
  const original = await file();
  await action("cw").click();
  await page.waitForSelector("[data-id=undo]:enabled");
  await action("undo").click();
  await page.waitForSelector("[data-id=redo]:enabled");
  assert.deepEqual((await file()).bounds, original.bounds);
  await page.setViewportSize({ width: 360, height: 800 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.click(".studio > summary");
  assert.equal(await page.isVisible("#preview"), true);
  const sample = generateRoad({ kind: "line", start: cell(-18, 0), end: cell(18, 0) });
  await page.setInputFiles("#pngInput", {
    name: "line.png", mimeType: "image/png",
    buffer: Buffer.from(sample.image.dataUrl.split(",")[1], "base64"),
  });
  await page.waitForFunction(() => document.querySelector("#preview").naturalWidth === 41);
  assert.equal((await file()).image.width, 41);
  await page.reload();
  await page.waitForSelector("#preview");
  await page.click(".draft-actions button:first-of-type");
  await page.waitForFunction(() => document.querySelector("#preview").naturalWidth === 41);
  await page.goto(host + "/roadDesign");
  await page.selectOption("#kind", "polyline");
  await page.fill("#points", [cell(-120,0),cell(0,0),cell(0,120)].join("\n"));
  await page.click("#road [type=submit]");
  await page.waitForSelector("#preview");
  const generated = await file();
  await page.click(".design-settings button:first-of-type");
  const link = await page.inputValue(".design-settings input");
  await page.goto(host + "/");
  await page.goto(link);
  await page.waitForFunction(() => document.querySelector("#kind").value === "polyline");
  await page.click("#road [type=submit]");
  await page.waitForSelector("#preview");
  assert.deepEqual((await file()).image, generated.image);
  await page.fill("#points", "");
  assert.equal(await page.getAttribute("#download", "href"), null);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.ok(await page.evaluate(async () => (await caches.keys()).length));
  await page.context().setOffline(true);
  await page.goto(host + "/roadDesign");
  await page.selectOption("#kind", "cloverleaf");
  await page.fill("#center", cell(0,0));
  await page.click("#road [type=submit]");
  await page.waitForSelector("#preview");
  assert.ok((await file()).image.width > 1);
  await page.setViewportSize({ width: 1120, height: 840 });
  await page.click(".studio > summary");
  await page.waitForSelector(".wp-editor fieldset:enabled");
  assert.ok((await action("canvas").boundingBox()).width > 900);
  await page.waitForFunction(() => {
    const canvas = document.querySelector("[data-id=canvas]");
    return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.includes(255);
  });
  await page.click("#menuBtn");
  await page.click("#langBtn");
  await page.waitForSelector("html[lang=en]");
  assert.deepEqual(errors, []);
  console.log("Catalog, image editing, draft, road conditions, offline drawing and English passed.");
} catch (err) {
  console.error(page.url(), errors, await page.locator("#message,.we-status").allTextContents());
  throw err;
} finally {
  await browser.close();
}
