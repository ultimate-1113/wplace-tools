// node tests/i18n-browser.js - exercise the source modules without a build or server.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { toPixelCenterURL } from "../utils.js";
import { point as roadPoint } from "../road-geometry.js";

const origin = "https://rc-tools.test/";
const header = await readFile("layout/header.html", "utf8");
const footer = await readFile("layout/footer.html", "utf8");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ serviceWorkers: "block", viewport: { width: 360, height: 800 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  let englishRequests = 0;
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (!url.href.startsWith(origin)) return route.abort();
    const file = url.pathname.slice(1);
    if (file === "api/templates") return route.fulfill({ json: [
      { id: "0123456789abcdef", name: "道路作図", official: true },
    ] });
    if (file === "api/auth/session")
      return route.fulfill({ json: { user: { login: "tester", admin: true } } });
    if (file === "api/moderation" && route.request().method() === "GET")
      return route.fulfill({ json: { items: [
        { id: "0123456789abcdef", name: "公開", listed: true, reason: "spam", hits: 2 },
      ] } });
    if (file === "analytics.js" || file === "pwa.js")
      return route.fulfill({ contentType: "text/javascript", body: "" });
    if (file === "en.js") englishRequests++;
    if (!/^(?:[\w-]+\.(js|html|css)|server\/(road-spec|encoding|http)\.js)$/.test(file)) return route.abort();
    if (file.endsWith(".html")) {
      const html = (await readFile(file, "utf8"))
        .replace(/<h1>.*?<\/h1>/, h => header.replace("{{heading}}", h))
        .replace("<!-- site-footer -->", footer)
        .replace("</head>", '<link id="editor-style" href="./editor.css"></head>');
      return route.fulfill({ contentType: "text/html", body: html });
    }
    if (file.endsWith(".js")) {
      const path = file === "fflate.js" ? "node_modules/fflate/esm/browser.js" : file;
      const body = (await readFile(path, "utf8")).replace(/["']fflate["']/g, '"./fflate.js"');
      return route.fulfill({ contentType: "text/javascript", body });
    }
    return route.fulfill({ path: file });
  });

  async function toggle(lang) {
    await page.click("#menuBtn");
    await page.click("#menuPanel #langBtn");
    await page.waitForSelector("html[lang=" + lang + "]");
    assert.equal(await page.textContent("#langBtn"), lang === "en" ? "日本語" : "English");
  }
  const snapshot = () => page.evaluate(() => {
    const copy = document.documentElement.cloneNode(true);
    copy.querySelector("#langBtn").remove();
    return [copy.textContent, ...Array.from(copy.querySelectorAll("*"), el =>
      ["aria-label", "placeholder", "alt", "title", "content"].map(attr => el.getAttribute(attr)))];
  });
  const submit = () => page.click('form button[type="submit"]');
  const point = "https://wplace.live/?lat=0&lng=";
  const jp = /[ぁ-ヿ一-龯]/;
  const pages = ["index", "ConvertUrl", "urlCoordinates", "planPolyline", "paintCalc",
    "finishPaint", "roadDesign", "junctionTemplates"];
  for (const name of pages) {
    const before = englishRequests;
    await page.goto(origin + name + ".html");
    await page.waitForSelector("#langBtn", { state: "attached" });
    if (name === "junctionTemplates") {
      await page.waitForSelector("#catalog .official-badge");
      await page.waitForSelector("#moderation button");
    }
    assert.equal(englishRequests, before);
    const original = await snapshot();
    await toggle("en");
    assert.equal(englishRequests, before + 1);
    const ui = JSON.stringify(await snapshot()).replace("道路作図Official", "Official");
    assert.deepEqual(ui.match(/[ぁ-ヿ一-龯]+/g), null, name + ": " + ui.match(/[ぁ-ヿ一-龯]+/g));
    if (name === "index") assert.equal((await page.textContent(".welcome h2")).trim(), "Welcome to RC Tools");
    if (name === "junctionTemplates") assert.equal(await page.textContent("#catalog a"), "道路作図Official");
    await toggle("ja");
    assert.deepEqual(await snapshot(), original, name);
  }

  await page.setViewportSize({ width: 1024, height: 900 });
  await toggle("en");
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.getByText("Spam × 2").waitFor();
  assert.equal(await page.textContent("#moderation a"), "公開");
  const confirmation = page.waitForEvent("dialog").then(async d => {
    await d.dismiss();
    return d.message();
  });
  await page.click("#moderation .destructive");
  assert.match(await confirmation, /^0123456789abcdef\nDelete/);
  await page.evaluate(() => {
    const status = document.querySelector("#message");
    status.textContent = "設置地点（中心）: (123, 456)";
    const input = document.createElement("input");
    input.id = "test-input";
    input.value = "道路作図";
    input.placeholder = "道路作図";
    document.body.append(input);
  });
  assert.equal(await page.textContent("#message"), "Placement (center): (123, 456)");
  assert.equal(await page.inputValue("#test-input"), "道路作図");
  assert.equal(await page.getAttribute("#test-input", "placeholder"), "Road designer");
  await page.evaluate(() => {
    document.querySelector("#message").firstChild.data = "テンプレートが見つかりません";
    document.querySelector("#test-input").placeholder = "日付1";
  });
  assert.equal(await page.textContent("#message"), "Template not found.");
  await toggle("ja");
  assert.equal(await page.textContent("#message"), "テンプレートが見つかりません");
  assert.equal(await page.getAttribute("#test-input", "placeholder"), "日付1");

  await toggle("en");
  await page.goto(origin + "roadDesign.html");
  await page.waitForSelector("html[lang=en]");
  await page.fill("#center", point + "0");
  await submit();
  await page.click(".studio summary");
  await page.waitForSelector(".wp-editor fieldset:not([disabled])");
  assert.deepEqual(JSON.stringify(await snapshot()).match(/[ぁ-ヿ一-龯]+/g), null);
  assert.equal(await page.getAttribute('[data-id="png"]', "download"), "道路作図.png");
  await page.evaluate(() => document.querySelector('[data-id="edges"]').click());
  await page.locator('[data-id="description"]').filter({ hasText: "Possible edge issues" }).waitFor();
  await page.evaluate(() => document.querySelector('[data-id="diff"]').click());
  await page.getByText(/Added \(teal\)/).waitFor();
  await toggle("ja");
  assert.match(await page.textContent('[data-id="description"]'), /^追加（青緑）/);
  await toggle("en");
  for (const name of pages.slice(1, 6)) {
    await page.goto(origin + name + ".html");
    await page.waitForSelector("html[lang=en]");
    if (name === "ConvertUrl") {
      await page.selectOption("#modeSelect", "reverse");
      await page.fill("#urlInput", point + "70");
      await submit();
      assert.match(await page.textContent("#outputLink1"), /right/);
      assert.match(await page.textContent("#outputLink2"), /left/);
    } else if (name === "urlCoordinates") {
      await page.fill("#urlInput", "https://wplace.live/");
      await submit();
      assert.match(await page.textContent("#form-error"), /^URL parsing error: .*lat.*lng/);
      assert.doesNotMatch(await page.textContent(".form-tools"), jp);
      const url = point + "0&name=道路作図";
      await page.fill("#urlInput", url);
      await submit();
      assert.ok((await page.textContent("#debug")).includes("URL = " + url));
      assert.equal(await page.inputValue("#urlInput"), url);
    } else if (name === "planPolyline") {
      const target = toPixelCenterURL(1798151, 906259);
      await page.fill("#startUrlInput", toPixelCenterURL(1798150, 905259));
      await page.fill("#endUrlInput", target);
      await submit();
      assert.equal(await page.textContent("#slopeEnd"), "Vertical");
      assert.deepEqual(roadPoint(await page.getAttribute("#endLink", "href")), { x: 1798151, y: 906259 });
      await toggle("ja");
      assert.equal(await page.textContent("#slopeEnd"), "垂直");
      await toggle("en");
    } else if (name === "finishPaint") {
      await submit();
      assert.match(await page.textContent("#form-error"), /^Date 1:/);
      await toggle("ja");
      assert.match(await page.textContent("#form-error"), /^日付1:/);
      await toggle("en");
      await page.fill("#dt1", "2026-04-01T12:00");
      await page.fill("#dt2", "2026-04-01T13:00");
      await page.fill("#rem1", "120");
      await page.fill("#rem2", "60");
      await submit();
      assert.match(await page.textContent("#outPeople"), /painter/);
    } else {
      await page.fill("#startUrlInput", point + "179");
      await page.fill("#endUrlInput", point + "-179");
      if (name === "paintCalc") page.once("dialog", async d => {
        assert.match(d.message(), /International Date Line/);
        await d.accept();
      });
      await submit();
    }
    await page.waitForSelector("#result");
    assert.doesNotMatch((await page.textContent("#result")).replace("name=道路作図", ""), jp);
  }
  await toggle("ja");
  assert.match(await page.textContent("#outPeople"), /人$/);
  await page.evaluate(() => {
    localStorage.setItem("rc-tools-lang", "en");
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await page.waitForSelector("html[lang=en]");
  assert.match(await page.textContent("#outPeople"), /painter/);
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", {
    get() { throw new DOMException("Storage blocked", "SecurityError"); },
  }));
  const before = englishRequests;
  await page.goto(origin + "index.html");
  assert.equal(englishRequests, before);
  await toggle("en");
  await toggle("ja");
  assert.deepEqual(errors, []);
  console.log("Language switch, restoration, persistence and results passed on all eight source pages.");
} finally {
  await browser.close();
}
