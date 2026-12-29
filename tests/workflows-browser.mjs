// Run after npm run build, with local Pages. No uploads or clipboard writes leave the test.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { generateRoad } from "../road.js";
import { toPixelCenterURL } from "../utils.js";

const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:8788";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ baseURL: origin, serviceWorkers: "block", timezoneId: "America/New_York" });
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
  await page.goto("/paintCalc");
  const route = new URLSearchParams({
    calc: "paint-form-v2", startUrlInput: "https://wplace.live/?lat=0&lng=-179.999",
    endUrlInput: "https://wplace.live/?lat=0&lng=180", roadWidth: 5, overlapWidth: 1,
    run: 1, crossDateline: false, routeVersion: 2,
  });
  await page.goto("/paintCalc#" + route);
  await page.waitForSelector("#requiredPx:visible");
  assert.equal(await page.textContent("#requiredPx"), "10239970 px");
  page.once("dialog", dialog => dialog.accept());
  await page.click("#paint-form [type=submit]");
  assert.equal(await page.textContent("#requiredPx"), "20 px");
  await page.click(".form-tools button:first-child");
  assert.equal(await page.evaluate(() => window.copied), page.url());
  await page.reload();
  assert.equal(await page.textContent("#requiredPx"), "20 px");
  await page.goBack();
  await page.waitForSelector("#result", { state: "hidden" });
  assert.equal(await page.inputValue("#startUrlInput"), "");

  // Editing an unambiguous 02:31 into the repeated hour must not inherit standard time.
  await page.goto("/finishPaint");
  for (const [id, value] of Object.entries({
    dt1: "2026-11-01T01:30", rem1: "120", dt2: "2026-11-01T02:31", rem2: "60",
  })) await page.fill("#" + id, value);
  await page.reload();
  await page.fill("#dt2", "2026-11-01T01:31");
  await page.click("#finish-form [type=submit]");
  assert.equal(await page.textContent("#outFinish"), "2026/11/01 01:32");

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
  await page.evaluate(() => {
    window.draftWrites = 0;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "rc:templateDraft") window.draftWrites++;
      return set.call(this, key, value);
    };
  });
  const placement = page.locator("#placement");
  await placement.pressSequentially("https://wplace.live/?lat=12.45678&lng=137.55629849677734&zoom=15");
  assert.ok(await page.isDisabled("#share"));
  assert.equal(await page.locator("#download[href]").count(), 0);
  await placement.press("Enter");
  assert.notDeepEqual((await file()).bounds, rotated.bounds);
  assert.equal(await page.evaluate(() => window.draftWrites), 1);
  await page.click("[data-id=undo]");
  assert.deepEqual(await file(), rotated);
  await placement.pressSequentially(cell(500));
  await placement.blur();
  const moved = await file();
  assert.equal(await page.evaluate(() => window.draftWrites), 3);
  await page.click("[data-id=undo]");
  await page.fill("#placement", cell(500));
  assert.deepEqual(await file(), moved);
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
