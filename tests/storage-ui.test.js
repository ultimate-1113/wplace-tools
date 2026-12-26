import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

// Opt in on machines with Chrome. All requests, including api.js, are intercepted.
test("standalone sharing, explicit challenges, reports and untrusted names", {
  skip: process.env.STORAGE_BROWSER !== "1" && "Set STORAGE_BROWSER=1 to run headless Chrome",
}, async t => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  const origin = "https://roads.example";
  const id = "1234567890abcdef";
  const errors = [], sent = [];
  const config = { user: null, oauth: false, siteKey: null };
  const name = "<img src=x onerror=alert(1)>" + "x".repeat(200);
  const csp = readFileSync("_headers", "utf8").match(/Content-Security-Policy: (.+)/)[1];
  let loads = 0;
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.href === "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit") {
      loads++;
      return route.fulfill({ contentType: "text/javascript", body: `
        window.turnstile = {
          ready(cb) { cb() },
          render(el, options) {
            const solve = document.createElement("button");
            solve.textContent = options.action;
            solve.onclick = () => options.callback("solved-" + options.action);
            el.append(solve);
            return "widget";
          },
          remove() { window.removed = (window.removed || 0) + 1 }
        };
      ` });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": csp, "Referrer-Policy": "no-referrer" },
        body: `<!doctype html><meta charset="utf-8">
          <link rel="stylesheet" href="/tools.css"><link rel="stylesheet" href="/moderation.css">
          <main class="container templates"><div id="moderation"></div></main>`,
      });
    if (["/moderation.js", "/moderation.css", "/tools.css", "/style.css"].includes(url.pathname))
      return route.fulfill({ path: url.pathname.slice(1) });
    if (url.pathname === "/api/auth/session") return route.fulfill({ json: config });
    if (url.pathname !== "/api/moderation") return route.abort();
    if (req.method() === "POST") {
      sent.push({ data: req.postDataJSON(), headers: req.headers() });
      return route.fulfill({ json: { ok: true } });
    }
    if (url.searchParams.has("view"))
      return route.fulfill({ json: { items: [{ name, id, listed: 1 }], more: false } });
    return route.fulfill({ json: { report: true, manage: false } });
  });
  await page.goto(origin);
  await page.evaluate(async () => { window.ui = await import("/moderation.js"); });
  assert.deepEqual(await page.evaluate(() => window.ui.submissionHeaders(false)), {});
  const mount = id => page.evaluate(id =>
    window.ui.mountModeration(document.querySelector("#moderation"), id), id);
  await mount(null);
  assert.equal(await page.locator(".moderation").isVisible(), false);
  assert.equal(loads, 0);

  config.siteKey = "public-key";
  config.user = { login: "viewer", csrf: "session", admin: false };
  config.oauth = true;
  const button = name => page.getByRole("button", { name, exact: true });
  const share = page.evaluate(() => window.ui.submissionHeaders(false));
  await button("share").click();
  assert.deepEqual(await share, { "X-CSRF-Token": "session", "X-Turnstile-Token": "solved-share" });
  const cancelled = page.evaluate(() => window.ui.submissionHeaders(true).catch(e => e.message));
  await button("publish").waitFor();
  await button("キャンセル").click();
  assert.match(await cancelled, /キャンセル/);
  await mount(id);
  assert.equal(await button("通報一覧").count(), 0);
  await button("自分の投稿").click();
  await page.locator(".moderation a").waitFor();
  assert.equal(await page.locator(".moderation a").textContent(), name);
  assert.equal(await page.locator(".moderation img").count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator(".moderation select").selectOption("rights");
  page.once("dialog", dialog => dialog.accept());
  await button("この投稿を通報").click();
  await button("report").click();
  await page.getByText("通報を受け付けました").waitFor();
  assert.deepEqual(sent[0].data, { id, action: "report", reason: "rights" });
  assert.equal(sent[0].headers.origin, origin);
  assert.equal(sent[0].headers["x-csrf-token"], "session");
  assert.equal(sent[0].headers["x-turnstile-token"], "solved-report");
  assert.equal(loads, 1);
  assert.equal(await page.evaluate(() => window.removed), 3);
  assert.equal(await page.locator("dialog").count(), 0);
  assert.deepEqual(errors, []);
});
