// Run against local Pages after a build. Warm only the home page.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = new URL(process.env.TEST_ORIGIN || "http://127.0.0.1:8788");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname));
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const context = await browser.newContext({ baseURL: origin.origin });
  await context.route(/^https:\/\//, (route) => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);

  for (const path of [
    "/", "/ConvertUrl", "/urlCoordinates", "/planPolyline", "/paintCalc", "/finishPaint",
    "/junctionTemplates", "/junctionTemplates?id=irJkh26b4BwCLtlQ", "/roadDesign",
  ]) {
    const response = await page.goto(path);
    assert.ok(response.ok() && response.fromServiceWorker(), path);
    await page.click("#menuBtn");
    assert.ok(await page.isVisible("#menuPanel"), path);
  }
  await page.keyboard.press("Escape");
  await page.fill("#center", "https://wplace.live/?lat=0&lng=0");
  await page.click('#road button[type="submit"]');
  await page.locator("#preview").waitFor();
  await page.locator("#preview").evaluate((img) => img.decode());

  const urls = await page.evaluate(async () => {
    const keys = await Promise.all((await caches.keys()).map(async (name) => (await caches.open(name)).keys()));
    return keys.flat().map((request) => request.url);
  });
  assert.ok(urls.includes(origin.origin + "/junctionTemplates"));
  for (const url of urls) {
    const parsed = new URL(url);
    assert.equal(parsed.origin, origin.origin);
    assert.equal(parsed.search, "");
    assert.doesNotMatch(parsed.pathname, /^\/(?:api|mcp|login)(?:\/|$)/);
  }
  console.log("Offline navigation, road worker and cache isolation passed.");
} finally {
  await browser.close();
}
