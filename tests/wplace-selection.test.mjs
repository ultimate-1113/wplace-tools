import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { toPixelCenterURL, worldPixelFromURL } from "../world.js";

// Captured from Wplace's select=1 map and its pixel lookup, 2026-12-30.
// Do not replace with algebraic expectations: rounding differs at exact edges.
const selected = [
  // latitude, longitude, [tile X/Y, pixel X/Y] for display/share, lookup if different
  [0, -178.58056640635, [8, 1024, 74, 0]],
  [0, -178.58056640625, [8, 1024, 74, 0]],
  [0, -178.58056640615, [8, 1024, 75, 0]],
  [0, -89.9912109375, [512, 1024, 50, 0]],
  [0, 1.41943359375, [1032, 1024, 75, 0]],
  [0, 61.171875, [1372, 1024, 0, 0]],
  [0, -179.9999999999, [0, 1024, 0, 0]],
  [0, 179.9999999999, [2047, 1024, 999, 0]],
  [66.50975743172296, 61.171962559277304, [1372, 512, 0, 50]],
  [25.164059683920357, 61.171962559277304, [1372, 876, 0, 7]],
  [-63.860035895395306, 61.171962559277304, [1372, 1500, 0, 0]],
  [0, 89.9999999999, [1535, 1024, 999, 0]],
  [0, 90, [1536, 1024, 0, 0], [1535, 1024, 0, 0]],
  [0, 90.0000000001, [1536, 1024, 0, 0]],
  [4.2149431413906635, 0, [1024, 1000, 0, 0], [1024, 999, 0, 0]],
  [4.2149431413906635, 90, [1536, 1000, 0, 0], [1535, 999, 0, 0]],
];
const link = (lat, lng) => `https://wplace.live/?lat=${lat}&lng=${lng}&zoom=15&select=1`;
function tilePixel(url) {
  const p = worldPixelFromURL(url);
  return [p.tileX, p.tileY, p.tLocalX, p.tLocalY];
}

test("coordinate conversion follows Wplace display/share even when pixel info uses a different tile", () => {
  for (const [lat, lng, shared] of selected) {
    const url = link(lat, lng);
    assert.deepEqual(tilePixel(url), shared, url);
  }
});

test("the shared center of (0, 90) and generated center links stay on the displayed side", () => {
  const shared = "https://wplace.live/?lat=-0.00008789062499726125&lng=90.00008789062498&zoom=15";
  assert.deepEqual(tilePixel(shared), [1536, 1024, 0, 0]);
  for (const [lat, lng, display, lookup] of selected) {
    if (!lookup) continue;
    const { worldX, worldY } = worldPixelFromURL(link(lat, lng));
    const center = toPixelCenterURL(worldX, worldY);
    assert.deepEqual(tilePixel(center), display);
    assert.notDeepEqual(tilePixel(center), lookup);
  }
});

// Explicit opt-in only. Use a fresh, signed-out browser and never paint.
if (process.env.WPLACE_LIVE === "1") test("compare fixtures with the live Wplace map", async t => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: "en-US" });
  page.setDefaultTimeout(15000);
  for (const [lat, lng, shared, lookup = shared] of selected) {
    // Each navigation also requests a pixel lookup. Space out the opt-in
    // comparisons so they don't burst through Wplace's public request limit.
    if (page.url() !== "about:blank") await new Promise(resolve => setTimeout(resolve, 5000));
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
    assert.deepEqual([...tile, Number(searchParams.get("x")), Number(searchParams.get("y"))], lookup, url);
    const p = worldPixelFromURL(url);
    await page.getByText(p.cLocalX + ", " + p.cLocalY, { exact: true }).first().waitFor();
    if (lookup !== shared) {
      await page.getByRole("button", { name: "Share", exact: true }).click();
      const sharedUrl = await page.locator("input[readonly]:visible").first().inputValue();
      assert.deepEqual(tilePixel(sharedUrl), shared, url);
    }
  }
});
