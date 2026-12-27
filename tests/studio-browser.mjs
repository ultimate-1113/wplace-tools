import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { toPixelCenterURL } from "../utils.js";
import { generateRoad } from "../road.js";
import { point } from "../road-geometry.js";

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
    if (params.get("q") === "道路" && params.get("official") === "1") {
      const work = { id: official, name: "道路 31", official: true };
      if (params.has("ids")) return route.fulfill({ json: params.get("ids") === official ? [work] : [] });
      const keys = [null, "road-2", "road-3"];
      const index = keys.indexOf(cursor);
      const json = Array.from({ length: 12 }, (_, i) => {
        const n = index * 12 + i + 1;
        return n === 31 ? work : { id: String(n).padStart(16, "0"), name: "道路 " + n, official: true };
      });
      const next = keys[index + 1];
      return route.fulfill({ json, headers: next ? { "X-Next-Cursor": next } : {} });
    }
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
  const image = await png;
  assert.equal(image.headers()["content-type"], "image/png");
  await p.waitForFunction(() => document.querySelector("#catalog img")?.naturalWidth === 97);
  const body = await image.body();
  await p.route("**/api/templates/*?format=png", route => route.fulfill({ body, contentType: "image/png" }));
  const view = () => p.evaluate(() => {
    const el = id => document.getElementById(id);
    return [el("search").value, el("scope").value, el("officialOnly").checked,
      el("thumbnails").checked, el("pageNo").value, el("catalog").scrollTop];
  });
  const result = n => p.locator("#catalog").getByText("道路 " + n, { exact: true });
  await p.fill("#search", "道路");
  await result(1).waitFor();
  await p.click("#next");
  await result(13).waitFor();
  await p.click("#next");
  await result(31).evaluate(el => el.scrollIntoView({ block: "center" }));
  const before = await view();
  assert.deepEqual(before.slice(0, 5), ["道路", "all", true, true, "3"]);
  assert.ok(before[5] > 0);
  await result(31).click();
  await p.waitForSelector("#catalog a[aria-current=page]");
  await p.waitForSelector("#preview");
  assert.equal(p.url(), host + "/junctionTemplates?id=" + official);
  assert.deepEqual(await view(), before);
  await p.click("#prev");
  await result(13).waitFor();
  assert.deepEqual(await view(), ["道路", "all", true, true, "2", 0]);
  await p.locator("#catalog").evaluate(el => { el.scrollTop = 115; });
  await p.goBack();
  await result(25).waitFor();
  assert.deepEqual(await view(), before);
  await p.goForward();
  await result(13).waitFor();
  assert.deepEqual(await view(), ["道路", "all", true, true, "2", 115]);

  await p.uncheck("#thumbnails");
  await p.selectOption("#scope", "recent");
  await result(31).waitFor();
  const recent = ["道路", "recent", true, false, "1", 0];
  assert.deepEqual(await view(), recent);
  await p.goBack();
  await result(25).waitFor();
  assert.equal(p.url(), host + "/junctionTemplates");
  assert.deepEqual(await view(), before);
  await p.goForward();
  await p.waitForSelector("#catalog a[aria-current=page]");
  assert.deepEqual(await view(), recent);

  await p.goto("about:blank");
  await p.goto(host + "/junctionTemplates?id=" + official);
  await p.waitForSelector("#catalog a[aria-current=page]");
  assert.deepEqual(await view(), ["", "all", false, false, "1", 0]);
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
  assert.match(new URL(link).hash, /^#road=v1\./);
  await page.goto(host + "/");
  await page.goto(link);
  await page.waitForFunction(() => document.querySelector("#kind").value === "polyline");
  await page.click("#road [type=submit]");
  await page.waitForSelector("#preview");
  assert.deepEqual((await file()).image, generated.image);
  const points = Array.from({ length: 128 }, (_, i) => cell(i * 4, 0) + "&select=1&name=道路");
  await page.fill("#points", "");
  assert.equal(await page.getAttribute("#download", "href"), null);
  await page.selectOption("#corner", "sharp");
  await page.fill("#points", points.join("\n"));
  await page.click(".design-settings button:first-of-type");
  await page.waitForSelector(".design-settings input:visible");
  const longRoute = await page.inputValue(".design-settings input");
  assert.ok(Buffer.byteLength(longRoute) < 2048);
  assert.equal(new URL(longRoute).search, "");
  assert.equal(await page.inputValue("#points"), points.join("\n"));
  const legacy = new URLSearchParams({ kind: "circle", center: cell(33, 44), radius: 26 });
  await page.goto(host + "/roadDesign#road=" + legacy);
  await page.waitForFunction(() => document.querySelector("#radius").value === "26");
  assert.equal(await page.inputValue("#center"), cell(33, 44));
  await page.goto(host + "/roadDesign#road=v1.bad.0");
  await page.getByText("作図条件を確認してください", { exact: true }).waitFor();
  assert.equal(await page.inputValue("#radius"), "26");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.ok(await page.evaluate(async () => (await caches.keys()).length));
  await page.context().setOffline(true);
  await page.goto(host + "/");
  await page.goto(longRoute);
  await page.waitForFunction(() => document.querySelector("#points").value.split("\n").length === 128);
  const urls = (await page.inputValue("#points")).split("\n");
  assert.deepEqual(urls.map(point), points.map(point));
  assert.ok(urls.every(url => !new URL(url).searchParams.has("name")));
  assert.equal(await page.inputValue("#corner"), "sharp");
  await page.click("#road [type=submit]");
  await page.waitForSelector("#preview");
  const restored = await file(), expected = generateRoad({ kind: "polyline", corner: "sharp", points });
  assert.deepEqual(restored.image, expected.image);
  assert.deepEqual(restored.bounds, expected.bounds);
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
