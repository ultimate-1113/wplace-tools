import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

test("mobile selection reveals the result once; opening a file or draft clears remote actions", async t => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 650 }, serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  const origin = "https://roads.example";
  const url = origin + "/junctionTemplates";
  const items = Array.from({ length: 12 }, (_, i) => ({ id: String(i).padStart(16, "0"), name: "Road " + i }));
  const id = items[9].id;
  const sql = readFileSync("migrations/0002_official_roundabout.sql", "utf8");
  const source = sql.slice(sql.indexOf("{"), sql.lastIndexOf("}") + 1);
  const local = JSON.stringify({ ...JSON.parse(source), name: "Draft" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const scroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) {
      if (this.id === "output") sessionStorage.calls = Number(sessionStorage.calls || 0) + 1;
      scroll.call(this, options);
    };
  });
  await page.route("**/*", route => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    if (pathname === "/junctionTemplates")
      return route.fulfill({ path: "junctionTemplates.html", contentType: "text/html" });
    if (["/junctionTemplates.js", "/catalog.js", "/moderation.js", "/template-view.js", "/template.js",
      "/placement.js", "/studio.js", "/utils.js", "/tools.css", "/style.css"].includes(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    if (pathname === "/menu.js") return route.fulfill({ contentType: "text/javascript", body: "" });
    if (pathname === "/api/templates") return route.fulfill({ json: items });
    if (pathname.startsWith("/api/templates/")) return route.fulfill({ body: source });
    if (pathname === "/api/auth/session") return route.fulfill({ json: { user: { login: "owner" } } });
    if (pathname === "/api/moderation") return route.fulfill({ json: { manage: true } });
    return route.abort();
  });
  async function check(selected, calls) {
    await page.waitForFunction(expected => document.querySelector('#catalog[aria-busy="false"]') &&
      (document.querySelector("#catalog [aria-current]")?.dataset.id ?? null) === expected &&
      document.getElementById("output").hidden === !expected, selected);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => Number(sessionStorage.calls || 0)), calls);
  }
  const link = page.locator('#catalog a[data-id="' + id + '"]');
  await page.goto(url);
  await check(null, 0);
  await link.scrollIntoViewIfNeeded();
  const top = () => page.locator("#catalog").evaluate(node => node.scrollTop);
  const position = await top();
  assert.ok(position > 0);
  await link.click();
  await check(id, 1);
  assert.ok((await page.locator("#output").boundingBox()).y < 120);
  assert.equal(await top(), position);
  await page.goBack();
  await check(null, 1);
  assert.equal(await top(), position);
  await page.goForward();
  await check(id, 1);
  await link.click();
  await check(id, 2);
  await page.reload();
  await check(id, 2);
  await page.goto(url + "?id=" + items[0].id);
  await check(items[0].id, 2);
  await page.setViewportSize({ width: 1100, height: 850 });
  await link.click();
  await check(id, 2);

  const remove = page.getByRole("button", { name: "削除する", exact: true });
  await remove.waitFor();
  await page.setInputFiles("#upload", { name: "draft.wplace", mimeType: "application/json", buffer: Buffer.from(local) });
  await page.waitForSelector("#publish:enabled");
  assert.equal(await remove.count(), 0);
  assert.equal(await page.locator("#catalog [aria-current]").count(), 0);
  await page.evaluate(text => localStorage.setItem("rc:templateDraft", text), local);
  await page.reload();
  await remove.waitFor();
  await page.getByRole("button", { name: "下書きを復元" }).click();
  assert.equal(await page.locator("#moderation .destructive").count(), 0);
  assert.equal(await page.getByRole("button", { name: "非公開にする" }).count(), 0);
  assert.ok(await page.getByRole("button", { name: "自分の投稿" }).isVisible());
  assert.deepEqual(errors, []);
});
