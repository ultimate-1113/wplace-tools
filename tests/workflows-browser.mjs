// Run after npm run build, with local Pages. No uploads or clipboard writes leave the test.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { generateRoad } from "../road.js";
import { toPixelCenterURL } from "../utils.js";

const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:8788";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ baseURL: origin, serviceWorkers: "block" });
context.setDefaultTimeout(6000);
const page = await context.newPage();
const errors = [], posts = [];
context.on("weberror", error => errors.push(error.error().message));
await context.route(/^https:/, r => r.abort());
await context.route("**/api/templates", r => {
  if (r.request().method() !== "POST") return r.continue();
  posts.push(r.request().postDataJSON());
  return r.fulfill({ json: { url: "/junctionTemplates?id=1234567890abcdef" } });
});
await context.addInitScript(() => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText(text) { window.copied = text; } } });
});
const cell = x => toPixelCenterURL(1024000 + x, 1024000);
const ready = ".design-settings button:first-of-type";
const file = (p = page) => p.locator("#download[href]").evaluate(async a => (await fetch(a.href)).json());
const draw = async (p, radius) => {
  await p.fill("#center", cell(0));
  await p.fill("#radius", String(radius));
  await p.click("#road [type=submit]");
  await p.waitForSelector("#download[href]");
  return file(p);
};

try {
  await page.goto("/roadDesign");
  await page.waitForSelector(ready);
  await draw(page, 99);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/assets/*.js", async route => {
    const response = await route.fetch();
    if ((await response.text()).includes("rc:roadParams")) await gate;
    await route.fulfill({ response });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  const result = await draw(page, 23.5);
  release();
  await page.waitForSelector(ready);
  assert.equal(await page.inputValue("#radius"), "23.5");
  assert.deepEqual(await file(), result);
  assert.deepEqual(await draw(page, 23.5), result);
  await page.unroute("**/assets/*.js");

  const other = await context.newPage();
  await other.goto("/roadDesign");
  await other.waitForSelector(ready);
  const newer = await draw(other, 31);
  await page.waitForSelector(".draft-actions button:disabled");
  await page.locator(".draft-actions button:last-child").evaluate(b => b.click());
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("rc:roadDraft"))), newer);
  await other.close();
  await page.evaluate(() => {
    window.Worker = class {
      postMessage() { window.late = () => this.onmessage({ data: { error: "late" } }); }
      terminate() { window.stopped = true; }
    };
  });
  await page.click("#road [type=submit]");
  await page.click(".draft-actions button:first-of-type");
  assert.ok(await page.evaluate(() => { window.late(); return window.stopped; }));
  assert.deepEqual(await file(), newer);
  await page.reload();
  await page.waitForSelector(ready);
  await page.selectOption("#kind", "polyline");
  const points = Array.from({ length: 128 }, (_, i) => cell(i)).join("\n");
  await page.fill("#points", points);
  await page.selectOption("#kind", "roundabout");
  await page.fill("#rotation", "22.5");
  await page.reload();
  await page.waitForSelector(ready);
  assert.equal(await page.inputValue("#rotation"), "22.5");
  await page.selectOption("#kind", "polyline");
  assert.equal(await page.inputValue("#points"), points);
  await page.selectOption("#kind", "circle");
  await page.fill("#spacing", "4");
  await page.click(ready);
  await page.waitForSelector(ready + ":enabled");
  assert.match(await page.innerText("#message"), /並行間隔/);
  assert.equal(await page.inputValue(".design-settings input"), "");

  await page.goto("/junctionTemplates");
  const original = generateRoad({ kind: "line", start: cell(-15), end: cell(15) });
  await page.setInputFiles("#upload", {
    name: "road.wplace", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(original)),
  });
  await page.click(".studio summary");
  await page.waitForSelector(".wp-editor fieldset:enabled");
  const locked = await page.evaluate(() => {
    const button = document.querySelector("[data-id=cw]");
    button.focus();
    button.click();
    const share = document.getElementById("share");
    share.click();
    return share.disabled && !document.querySelector("#download[href], [data-id=png][href]");
  });
  assert.ok(locked);
  await page.waitForSelector("[data-id=undo]:enabled");
  const rotated = await file();
  assert.equal(rotated.image.width, original.image.height);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await file(), original);
  await page.click("[data-id=redo]");
  await page.fill("#placement", "https://wplace.live/");
  assert.ok(await page.isDisabled("#share"));
  await page.fill("#placement", "");
  await page.click("[data-id=undo]");
  assert.deepEqual(await file(), original);
  await page.click("[data-id=redo]");
  await page.fill("#placement", cell(500));
  assert.notDeepEqual((await file()).bounds, rotated.bounds);
  await page.click("[data-id=undo]");
  assert.deepEqual(await file(), rotated);
  await page.click("#share");
  await page.waitForSelector("#shared[href]");
  await page.click("#share");
  assert.equal(await page.evaluate(() => window.copied), origin + "/junctionTemplates?id=1234567890abcdef");
  assert.deepEqual(posts, [rotated]);
  await page.click("[data-id=undo]");
  await page.click("#share");
  await page.waitForSelector("#shared[href]");
  assert.deepEqual(posts, [rotated, original]);
  assert.deepEqual(errors, []);
  console.log("Delayed settings, draft conflicts, validation, undo, placement and sharing passed.");
} finally {
  await browser.close();
}
