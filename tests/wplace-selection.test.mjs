import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { worldPixelFromURL } from "../world.js";

// Captured from Wplace's select=1 map and its pixel lookup, 2026-12-30.
// Do not replace with algebraic expectations: rounding differs at exact edges.
const selected = [
  // latitude, longitude, tile X/Y, local pixel X/Y
  [0, -178.58056640635, 8, 1024, 74, 0],
  [0, -178.58056640625, 8, 1024, 74, 0],
  [0, -178.58056640615, 8, 1024, 75, 0],
  [0, -89.9912109375, 512, 1024, 50, 0],
  [0, 1.41943359375, 1032, 1024, 75, 0],
  [0, 61.171875, 1372, 1024, 0, 0],
  [0, -179.9999999999, 0, 1024, 0, 0],
  [0, 179.9999999999, 2047, 1024, 999, 0],
  [66.50975743172296, 61.171962559277304, 1372, 512, 0, 50],
  [25.164059683920357, 61.171962559277304, 1372, 876, 0, 7],
  [-63.860035895395306, 61.171962559277304, 1372, 1500, 0, 0],
];
const link = (lat, lng) => `https://wplace.live/?lat=${lat}&lng=${lng}&zoom=15&select=1`;

test("coordinate conversion follows the pixels selected by Wplace", () => {
  for (const [lat, lng, ...expected] of selected) {
    const url = link(lat, lng);
    const p = worldPixelFromURL(url);
    assert.deepEqual([p.tileX, p.tileY, p.tLocalX, p.tLocalY], expected, url);
  }
});

// Explicit opt-in only. Use a fresh, signed-out browser and never paint.
if (process.env.WPLACE_LIVE === "1") test("compare fixtures with the live Wplace map", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: "en-US" });
  page.setDefaultTimeout(15000);
  for (const [lat, lng, ...expected] of selected) {
    const url = link(lat, lng);
    const [response] = await Promise.all([
      page.waitForResponse(r => {
        const { hostname, pathname } = new URL(r.url());
        return /(^|\.)wplace\.live$/.test(hostname) && /\/pixel\/\d+\/\d+$/.test(pathname);
      }),
      page.goto(url, { waitUntil: "domcontentloaded" }),
    ]);
    assert.equal(response.status(), 200, url);
    const { pathname, searchParams } = new URL(response.url());
    assert.ok(searchParams.has("x") && searchParams.has("y"), url);
    const tile = pathname.split("/").slice(-2).map(Number);
    assert.deepEqual([...tile, Number(searchParams.get("x")), Number(searchParams.get("y"))], expected, url);
    const p = worldPixelFromURL(url);
    await page.getByText(p.cLocalX + ", " + p.cLocalY, { exact: true }).first().waitFor();
  }
});
