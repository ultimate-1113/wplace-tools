import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { placeTemplate } from "../placement.js";
import { neutralSource } from "../neutral.js";
import { LIMIT } from "../template.js";

async function mockCatalog(t, items) {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 375, height: 650 }, serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const origin = "https://roads.example";
  const url = origin + "/junctionTemplates";
  const sql = readFileSync("migrations/0002_official_roundabout.sql", "utf8");
  const source = sql.slice(sql.indexOf("{"), sql.lastIndexOf("}") + 1);
  const local = JSON.stringify({ ...JSON.parse(source), name: "Draft" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    for (const event of ["storage", "visibilitychange"]) {
      window.addEventListener(event, e => { if (window.suspended) e.stopImmediatePropagation(); }, true);
    }
    const scroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) {
      if (this.id === "output") sessionStorage.calls = Number(sessionStorage.calls || 0) + 1;
      scroll.call(this, options);
    };
  });
  await context.route("**/*", route => {
    const { origin: host, pathname, searchParams } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    if (pathname === "/junctionTemplates") {
      const body = readFileSync("junctionTemplates.html", "utf8")
        .replace("</head>", '<link rel="stylesheet" href="./studio.css"><link id="editor-style" href="./editor.css"></head>');
      return route.fulfill({ body, contentType: "text/html" });
    }
    if (["/junctionTemplates.js", "/catalog.js", "/moderation.js", "/template-view.js", "/template.js",
      "/placement.js", "/studio.js", "/studio.css", "/utils.js", "/world.js", "/tools.css", "/style.css",
      "/neutral.js", "/template-id.js", "/palette.js", "/editor.js", "/editor-core.js", "/editor.css",
      "/editor-io.js", "/editor-panel.js", "/editor-canvas.js", "/editor-png.js",
      "/overlay-geometry.js", "/overlay-colors.js", "/overlay-notice.js"].includes(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    if (pathname === "/menu.js") return route.fulfill({ contentType: "text/javascript", body: "" });
    if (pathname === "/api/templates")
      return route.fulfill({ json: items.slice(0, Number(searchParams.get("limit"))) });
    if (pathname.startsWith("/api/templates/")) return route.fulfill({ body: source });
    if (pathname === "/api/auth/session") return route.fulfill({ json: { user: { login: "owner" } } });
    if (pathname === "/api/moderation") return route.fulfill({ json: { manage: true } });
    return route.abort();
  });
  return { page, url, local, errors };
}

const address = "https://wplace.live/?lat=12.45678&lng=137.55629849677734";
const unlisted = "0123456789abcdef", listed = "abcdef0123456789";

async function upload(page, text, name = "draft.wplace") {
  await page.setInputFiles("#upload", { name, mimeType: "application/json", buffer: Buffer.from(text) });
}

async function localWork(t) {
  const state = await mockCatalog(t, []);
  const { page, url, local } = state;
  const posts = [];
  await page.route("**/api/templates*", route => {
    if (route.request().method() !== "POST") return route.fallback();
    posts.push(route.request());
    const id = route.request().url().includes("listed=1") ? listed : unlisted;
    return route.fulfill({ json: { id, url: "/junctionTemplates?id=" + id } });
  });
  await page.goto(url);
  await page.waitForSelector("#moderation strong");
  await upload(page, local);
  await page.waitForSelector("#publish:enabled");
  return { ...state, posts };
}

test("placement checks final UTF-8 size before moving the editor or replacing the draft", async t => {
  const { page, local, errors } = await localWork(t);
  const template = { ...JSON.parse(local), name: "道路", bounds: { north: 1, south: 0, west: 0, east: 1 }, extra: "" };
  const placed = JSON.stringify(placeTemplate(template, address).template);
  template.extra = "x".repeat(LIMIT - Buffer.byteLength(placed));
  await upload(page, JSON.stringify(template));
  await page.waitForSelector("#publish:enabled");
  await page.fill("#placement", address);
  const size = () => page.evaluate(() => new Blob([localStorage.getItem("rc:templateDraft")]).size);
  assert.equal(await size(), LIMIT);
  template.extra += "x";
  await upload(page, JSON.stringify(template));
  await page.click(".studio summary");
  await page.waitForSelector(".wp-editor fieldset:enabled");
  await page.fill("#placement", address);
  assert.equal(await size(), LIMIT);
  assert.match(await page.textContent("#message"), /1.5 MB/);
  await page.fill("#placement", "");
  assert.equal(await page.isDisabled("[data-id=undo]"), true);
  assert.equal(await page.locator("#download[href]").count(), 1);
  assert.deepEqual(errors, []);
});

test("neutral publication rejects one byte over the limit before POST", async t => {
  const { page, local, posts } = await localWork(t);
  const { image } = JSON.parse(local);
  const template = { schemaVersion: "1", name: "道路", image, bounds: { north: 1, south: 0, west: 0, east: 1 }, colorMetric: "" };
  const neutral = await neutralSource(JSON.stringify(template));
  template.colorMetric = "x".repeat(LIMIT + 1 - Buffer.byteLength(neutral));
  await upload(page, JSON.stringify(template));
  await page.check("#neutral");
  await page.click("#publish");
  await page.waitForSelector("#message:not(:empty), #published[href]");
  assert.equal(posts.length, 0);
  assert.match(await page.textContent("#message"), /1.5 MB/);
  assert.ok(await page.isEnabled("#publish"));
});

test("Tab commits a typed placement before normal focus traversal, once", async t => {
  const { page } = await localWork(t);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    window.writes = 0;
    Storage.prototype.setItem = function (key, value) {
      if (key === "rc:templateDraft") window.writes++;
      set.call(this, key, value);
    };
  });
  const field = page.locator("#placement");
  await field.pressSequentially(address);
  assert.ok(await page.isDisabled("#share"));
  await field.dispatchEvent("keydown", { key: "Tab", isComposing: true });
  assert.equal(await page.evaluate(() => window.writes), 0);
  await field.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.id), "download");
  assert.equal(await page.evaluate(() => window.writes), 1);
});

for (const width of [1300, 390]) {
  test("typed placement: first mouse click and Enter commit once at width " + width, async t => {
    const { page, url, local, posts, errors } = await localWork(t);
    await page.setViewportSize({ width, height: 960 });
    for (const target of ["download", "share", "Enter"]) {
      if (target !== "download") {
        await page.evaluate(() => localStorage.removeItem("rc:templateDraft"));
        await page.goto(url);
        await page.waitForSelector("#moderation strong");
        await upload(page, local);
        await page.waitForSelector("#publish:enabled");
      }
      await page.evaluate(() => {
        window.writes = window.downloads = 0;
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === "rc:templateDraft") window.writes++;
          set.call(this, key, value);
        };
        document.getElementById("download").addEventListener("click", event => {
          event.preventDefault();
          if (event.currentTarget.href) window.downloads++;
        });
      });
      await page.locator("#placement").pressSequentially(address);
      assert.equal(await page.evaluate(() => window.writes), 0);
      if (target === "Enter") await page.press("#placement", "Enter");
      else {
        // Playwright's locator.click waits for enabled, but blur enables these controls.
        const control = page.locator("#" + target);
        await control.scrollIntoViewIfNeeded();
        const { x, y, width, height } = await control.boundingBox();
        await page.mouse.click(x + width / 2, y + height / 2);
        if (target === "download") assert.equal(await page.evaluate(() => window.downloads), 1);
        else await page.waitForSelector("#shared[href]");
      }
      assert.equal(await page.evaluate(() => window.writes), 1);
      assert.ok(await page.isVisible(".draft-actions [role=status]"));
      assert.equal(await page.locator("#download[href]").count(), 1);
    }
    assert.equal(posts.length, 1);
    assert.equal(posts[0].postData(), JSON.stringify(placeTemplate(JSON.parse(local), address).template));
    assert.deepEqual(errors, []);
  });
}

test("failed import and restore keep the preview, undo history and original upload", async t => {
  const { page, local, posts, errors } = await localWork(t);
  await page.click(".studio summary");
  await page.waitForSelector(".wp-editor fieldset:enabled");
  await page.click("[data-id=cw]");
  await page.waitForSelector("[data-id=undo]:enabled");
  const before = await page.getAttribute("#download", "href");
  await upload(page, "{}", "bad.wplace");
  await page.waitForSelector("#message:not(:empty)");
  await page.evaluate(() => localStorage.setItem("rc:templateDraft", "{}"));
  await page.click(".draft-actions button:first-of-type");
  assert.equal(await page.getAttribute("#download", "href"), before);
  assert.equal(await page.locator("#upload").evaluate(node => node.files[0]?.name), "draft.wplace");
  assert.ok(await page.isVisible("[data-id=undo]:enabled"));
  await page.click("#publish");
  await page.waitForSelector("#published[href]");
  assert.equal(posts[0].postData(), local);
  assert.deepEqual(errors, []);
});

for (const action of ["share", "publish"]) {
  test(action + ": replacing the work while checking the session cancels the unsent POST", async t => {
    const { page, local, posts } = await localWork(t);
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    await page.route("**/api/auth/session", async route => {
      started.resolve();
      await gate.promise;
      return route.fallback();
    });
    const pending = page.evaluate(id => document.getElementById(id).onclick(), action);
    await started.promise;
    await upload(page, local, "other.wplace");
    await page.waitForSelector("#publish:enabled");
    gate.resolve();
    await pending;
    assert.equal(posts.length, 0);
    assert.equal(await page.locator("#published[href], #shared[href]").count(), 0);
  });
}

test("account changes cancel submission, refresh controls and require a fresh click", async t => {
  const { page, posts } = await localWork(t);
  let user = { id: "1", login: "other", csrf: "new" };
  await page.route("**/api/auth/session", route => route.fulfill({ json: { user, oauth: true } }));
  const click = id => page.evaluate(id => document.getElementById(id).onclick(), id);
  await click("share");
  assert.equal(posts.length, 0);
  assert.equal(await page.textContent("#moderation strong"), "@other");
  user = { id: "2", login: "other", csrf: "different" };
  await click("share");
  assert.equal(posts.length, 0, "a reused login is not proof of identity");
  user.csrf = "renewed";
  await click("share");
  assert.equal(posts[0].headers()["x-csrf-token"], "renewed");
  user = null;
  await click("publish");
  assert.equal(posts.length, 1);
  assert.equal(await page.locator("#moderation strong").count(), 0);
  await click("publish");
  assert.equal(posts.length, 2);
  assert.equal(posts[1].headers()["x-csrf-token"], undefined);
});

test("a completed POST for an earlier work reports its own link, not the new work's", async t => {
  const { page, local, errors } = await localWork(t);
  const started = Promise.withResolvers(), gate = Promise.withResolvers();
  await page.route("**/api/templates", async route => {
    started.resolve();
    await gate.promise;
    return route.fallback();
  });
  const pending = page.evaluate(() => document.getElementById("share").onclick());
  await started.promise;
  await upload(page, JSON.stringify({ ...JSON.parse(local), name: "Other" }), "other.wplace");
  await page.waitForSelector("#publish:enabled");
  gate.resolve();
  await pending;
  const result = page.locator("[data-submission-id]");
  assert.equal(await result.locator("bdi").textContent(), "Draft");
  assert.equal(await result.locator("a").getAttribute("href"), "/junctionTemplates?id=" + unlisted);
  assert.equal(await page.locator("#shared[href]").count(), 0);
  assert.ok(await page.isEnabled("#share"));
  assert.deepEqual(errors, []);
});

for (const fail of [false, true]) {
  test("late results distinguish same-name submissions with original visibility and placement, failure=" + fail, async t => {
    const { page, local, errors } = await localWork(t);
    const share = Promise.withResolvers(), publish = Promise.withResolvers();
    const sent = Promise.withResolvers();
    const requests = [];
    await page.route("**/api/templates*", async route => {
      if (route.request().method() !== "POST") return route.fallback();
      const publicPost = route.request().url().includes("listed=1");
      requests.push(route.request().postData());
      if (requests.length === 2) sent.resolve();
      await (publicPost ? publish : share).promise;
      if (fail && publicPost) return route.fulfill({ status: 503, json: { error: "offline" } });
      return route.fallback();
    });
    await page.fill("#placement", address);
    await page.check("#neutral");
    const click = id => page.evaluate(id => document.getElementById(id).onclick(), id);
    const shared = click("share"), published = click("publish");
    await sent.promise;
    await upload(page, local, "new.wplace");
    await page.waitForSelector("#publish:enabled");
    await page.uncheck("#neutral");
    if (fail) {
      share.resolve();
      await shared;
      publish.resolve();
    } else {
      publish.resolve();
      await published;
      share.resolve();
    }
    await Promise.all([shared, published]);
    assert.ok(requests.includes(await neutralSource(local)));
    assert.ok(requests.includes(JSON.stringify(placeTemplate(JSON.parse(local), address).template)));
    const results = page.locator("p[role=status]").filter({ hasText: "Draft" });
    const link = results.filter({ hasText: "リンク限定 / 設置地点を維持" });
    assert.equal(await link.locator("a").getAttribute("href"), "/junctionTemplates?id=" + unlisted);
    const catalog = results.filter({ hasText: "公開 / 設置地点を原点に移動" });
    if (fail) assert.match(await catalog.textContent(), /offline/);
    else assert.equal(await catalog.locator("a").getAttribute("href"), "/junctionTemplates?id=" + listed);
    assert.equal(await page.locator("#shared[href], #published[href]").count(), 0);
    assert.deepEqual(errors, []);
  });
}

test("moderation invalidates only the corresponding link, not the local work", async t => {
  const { page, posts, errors } = await localWork(t);
  await page.route("**/api/moderation*", route => route.fulfill({ json: {
    items: [unlisted, listed].map(id => ({ id, name: id, listed: id === listed, reason: "other", hits: 1 })),
  } }));
  page.on("dialog", dialog => dialog.accept());
  const click = id => page.evaluate(id => document.getElementById(id).onclick(), id);
  await click("share");
  await click("publish");
  await page.getByText("自分の投稿").click();
  const act = (id, label) => page.locator("#moderation .actions").filter({ hasText: id })
    .getByRole("button", { name: label }).evaluate(button => button.onclick());
  await act(unlisted, "対応済み");
  assert.equal(await page.locator("#published[href], #shared[href]").count(), 2);
  await act(unlisted, "非公開にする");
  assert.equal(await page.locator("#shared[href]").count(), 0);
  assert.equal(await page.textContent("#share"), "共有リンクを発行");
  assert.equal(await page.locator("#published[href]").count(), 1);
  await page.route("**/api/templates", route => route.fulfill({
    status: 409, json: { error: "共有IDまたは再送キーを使用できません" },
  }));
  await click("share");
  assert.match(await page.textContent("#message"), /使用できません/);
  assert.equal(await page.locator("#shared[href]").count(), 0);
  await act(listed, "削除する");
  assert.equal(await page.locator("#published[href]").count(), 0);
  assert.equal(await page.locator("#download[href]").count(), 1);
  assert.equal(posts.length, 2);
  assert.deepEqual(errors, []);
});

for (const kind of ["wplace", "png", "bad"]) {
  test("hiding the remote work during a pending import preserves " + kind, async t => {
    const { page, url, local, errors } = await mockCatalog(t, []);
    const gate = Promise.withResolvers(), sent = Promise.withResolvers();
    await page.route("**/api/moderation", async route => {
      sent.resolve();
      await gate.promise;
      return route.fulfill({ json: {} });
    });
    await page.goto(url + "?id=" + listed);
    await page.waitForSelector("#preview");
    if (kind === "bad") {
      await page.evaluate(() => { Storage.prototype.setItem = () => { throw Error("full"); }; });
    }
    page.once("dialog", dialog => dialog.accept());
    await page.getByText("非公開にする").click();
    await sent.promise;
    if (kind === "bad") {
      await page.click(".studio summary");
      await page.click("[data-id=cw]");
      await page.waitForSelector("[data-id=undo]:enabled");
      assert.equal(await page.textContent(".draft-actions [role=status]"), "下書きを保存できません");
    }
    const before = await page.getAttribute("#download", "href");
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        await new Promise(resolve => { window.finishRead = resolve; });
        return read.call(this);
      };
    });
    if (kind === "png") {
      const buffer = Buffer.from(JSON.parse(local).image.dataUrl.split(",")[1], "base64");
      await page.setInputFiles("#pngInput", { name: "Imported.png", mimeType: "image/png", buffer });
    } else await upload(page, kind === "bad" ? "{}" : local);
    await page.waitForFunction(() => window.finishRead !== undefined);
    gate.resolve();
    await page.waitForURL(url);
    assert.equal(await page.locator("#moderation .destructive, #download[href]").count(), 0);
    await page.evaluate(() => window.finishRead());
    await page.waitForSelector("#download[href]");
    if (kind === "bad") {
      assert.equal(await page.getAttribute("#download", "href"), before);
      assert.ok(await page.isEnabled("[data-id=undo]"));
      await page.click("[data-id=undo]");
      await page.waitForSelector("[data-id=redo]:enabled");
    } else {
      const work = await page.locator("#download").evaluate(async link => (await fetch(link.href)).json());
      assert.equal(work.name, kind === "png" ? "Imported" : "Draft");
    }
    assert.deepEqual(errors, []);
  });
}

async function manager(page, url) {
  const other = await page.context().newPage();
  other.setDefaultTimeout(5000);
  other.on("dialog", dialog => dialog.accept());
  await other.route("**/api/moderation?view=*", route => route.fulfill({ json: {
    items: [unlisted, listed].map(id => ({ id, name: id, listed: id === listed })),
  } }));
  await other.goto(url);
  await other.getByText("自分の投稿").click();
  return (id, label = "非公開にする") => other.locator("#moderation .actions").filter({ hasText: id })
    .getByRole("button", { name: label }).evaluate(button => button.onclick());
}

test("another tab invalidates only older submissions, including a late POST", async t => {
  const { page, url, errors } = await localWork(t);
  const act = await manager(page, url);
  const click = id => page.evaluate(id => document.getElementById(id).onclick(), id);
  await click("share");
  await click("publish");
  await act(unlisted);
  await page.waitForSelector("#shared[href]", { state: "detached" });
  assert.equal(await page.locator("#published[href]").count(), 1);
  const gate = Promise.withResolvers(), sent = Promise.withResolvers();
  await page.route("**/api/templates", async route => {
    sent.resolve();
    await gate.promise;
    return route.fallback();
  }, { times: 1 });
  const pending = click("share");
  await sent.promise;
  await act(unlisted, "削除する");
  gate.resolve();
  await pending;
  assert.equal(await page.locator("#shared[href]").count(), 0);
  assert.match(await page.textContent("#message"), /使用できません/);
  await click("share");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  assert.equal(await page.locator("#published[href], #shared[href]").count(), 2);
  assert.deepEqual(errors, []);
});

test("resuming without storage events reconciles multiple links before copying", async t => {
  const { page, url, errors } = await localWork(t);
  const act = await manager(page, url);
  await page.evaluate(async () => {
    window.suspended = true;
    window.copies = [];
    navigator.clipboard.writeText = async url => window.copies.push(url);
    await document.getElementById("share").onclick();
    await document.getElementById("publish").onclick();
    await document.getElementById("share").onclick();
  });
  await act(unlisted);
  await act(listed, "削除する");
  const links = page.locator("#published[href], #shared[href]");
  assert.equal(await links.count(), 2);
  let loads = 0;
  await page.route("**/api/templates?*", route => {
    loads++;
    return route.fallback();
  });
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await page.waitForSelector('#catalog[aria-busy="false"]');
  assert.equal(loads, 1);
  assert.equal(await links.count(), 0);
  assert.equal(await page.textContent("#message"), "");
  assert.equal(await page.textContent("#share"), "共有リンクを発行");
  assert.equal(await page.evaluate(() => window.copies.length), 1);
  assert.equal(await page.locator("#download[href]").count(), 1);
  assert.deepEqual(errors, []);
});

test("the road page checks for missed moderation before copying, without a management panel", async t => {
  const { page, url, local, posts, errors } = await localWork(t);
  const act = await manager(page, url);
  await page.route("**/roadDesign", route => route.fulfill({
    contentType: "text/html",
    body: readFileSync("roadDesign.html", "utf8").replace("./roadDesign.js", "./template-view.js"),
  }));
  await page.goto(new URL("/roadDesign", url).href);
  await page.evaluate(async text => {
    const view = await import("./template-view.js");
    view.show(text, JSON.parse(text));
    await document.getElementById("share").onclick();
    window.suspended = true;
    window.copies = 0;
    navigator.clipboard.writeText = async () => window.copies++;
  }, local);
  await act(unlisted);
  assert.equal(await page.locator("#shared[href]").count(), 1);
  await page.evaluate(() => document.getElementById("share").onclick());
  assert.equal(await page.evaluate(() => window.copies), 0);
  assert.equal(await page.locator("#shared[href]").count(), 0);
  assert.equal(posts.length, 1);
  assert.deepEqual(errors, []);
});

test("hiding the last result clears only its URL and restores the previous catalog page", async t => {
  const { page, url, local } = await mockCatalog(t, []);
  let hidden = false;
  const cursors = [];
  await page.route("**/api/templates?*", route => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    cursors.push(cursor);
    const json = cursor ? (hidden ? [] : [{ id: listed, name: "Last" }]) : [{ id: unlisted, name: "First" }];
    return route.fulfill({ json, headers: cursor || hidden ? {} : { "X-Next-Cursor": "second" } });
  });
  await page.goto(url + "?keep=1&id=" + listed + "#here");
  await page.waitForSelector("#preview");
  await page.click("#next");
  await page.waitForSelector("#catalog [aria-current]");
  await upload(page, local);
  await page.waitForSelector("#publish:enabled");
  hidden = true;
  await page.evaluate(id => document.dispatchEvent(new CustomEvent("template-moderated", {
    detail: { id, action: "hide" },
  })), listed);
  await page.waitForSelector('#catalog[aria-busy="false"]');
  assert.deepEqual(cursors.slice(-2), ["second", null]);
  assert.equal(page.url(), url + "?keep=1#here");
  assert.equal(await page.evaluate(() => navigation.currentEntry.getState().catalog.id), null);
  assert.equal(await page.locator("#catalog a").textContent(), "First");
  assert.equal(await page.locator("#download[href]").count(), 1);
});

test("recent records successful direct public opens only, never a favorites refresh", async t => {
  const { page, url, local } = await mockCatalog(t, [{ id: listed, name: "Public" }]);
  await page.route("**/api/templates/*", route => {
    const id = route.request().url().split("/").at(-1);
    const headers = id === listed ? { "X-Template-Listed": "1" }
      : id === unlisted ? { "X-Template-Listed": "0" } : {};
    return route.fulfill({ body: local, headers });
  });
  await page.route("**/api/templates?*", route => {
    const ids = new URL(route.request().url()).searchParams.get("ids");
    return route.fulfill({ json: ids?.includes(listed) ? [{ id: listed, name: "Public" }] : [] });
  });
  const recent = () => page.evaluate(() => JSON.parse(localStorage.getItem("rc:recent") || "[]"));
  await page.goto(url + "?id=" + unlisted);
  await page.waitForSelector("#preview");
  assert.deepEqual(await recent(), []);
  await page.goto(url + "?id=0000000000000002");
  await page.waitForSelector("#preview");
  assert.deepEqual(await recent(), []);
  await page.goto(url + "?id=" + listed);
  await page.waitForSelector("#preview");
  await page.waitForLoadState("networkidle");
  assert.deepEqual(await recent(), [listed]);
  await page.evaluate(id => localStorage.setItem("rc:favorites", JSON.stringify([id])), listed);
  await page.selectOption("#scope", "favorites");
  await page.waitForSelector("#catalog a");
  const order = ["0000000000000001", listed];
  await page.evaluate(ids => {
    localStorage.setItem("rc:recent", JSON.stringify(ids));
    document.dispatchEvent(new Event("visibilitychange"));
  }, order);
  await page.waitForSelector('#catalog[aria-busy="false"]');
  assert.deepEqual(await recent(), order);
});

test("mobile selection reveals the result once; opening a file or draft clears remote actions", async t => {
  const items = Array.from({ length: 12 }, (_, i) => ({ id: String(i).padStart(16, "0"), name: "Road " + i }));
  const id = items[9].id;
  const { page, url, local, errors } = await mockCatalog(t, items);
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

test("recent selection follows the promoted row but back and forward restore independent views", async t => {
  const items = Array.from({ length: 13 }, (_, i) => ({ id: String(i + 1).padStart(16, "0"), name: "Road " + (i + 1) }));
  const { page, url, errors } = await mockCatalog(t, items);
  await page.goto(url);
  await page.evaluate(ids => localStorage.setItem("rc:recent", JSON.stringify(ids)), items.map(item => item.id));
  await page.selectOption("#scope", "recent");
  await page.click("#next");
  const last = page.locator('#catalog a[data-id="' + items[12].id + '"]');
  await last.waitFor();
  const view = async () => {
    await page.waitForSelector('#catalog[aria-busy="false"] a');
    return page.evaluate(() => {
      const catalog = document.getElementById("catalog");
      return [document.getElementById("scope").value, document.getElementById("pageNo").value,
        catalog.scrollTop, catalog.querySelector("a").dataset.id, catalog.querySelector("[aria-current]")?.dataset.id];
    });
  };
  assert.deepEqual(await view(), ["recent", "2", 0, items[12].id, undefined]);
  await last.click();
  await page.waitForSelector("#preview");
  const selected = ["recent", "1", 0, items[12].id, items[12].id];
  assert.deepEqual(await view(), selected);
  await page.goBack();
  assert.deepEqual(await view(), ["recent", "2", 0, items[11].id, undefined]);
  await page.goForward();
  assert.deepEqual(await view(), selected);

  const other = page.locator('#catalog a[data-id="' + items[9].id + '"]');
  await other.scrollIntoViewIfNeeded();
  const before = await view();
  assert.ok(before[2] > 0);
  await other.click();
  await page.waitForSelector('#catalog [aria-current][data-id="' + items[9].id + '"]');
  assert.deepEqual(await view(), ["recent", "1", 0, items[9].id, items[9].id]);
  await page.goBack();
  assert.deepEqual((await view()).slice(0, 3), before.slice(0, 3));
  assert.deepEqual(errors, []);
});

test("reopening the current recent work follows it to page one without adding history", async t => {
  const items = Array.from({ length: 13 }, (_, i) => ({ id: String(i + 1).padStart(16, "0"), name: "Road " + (i + 1) }));
  const { page, url, errors } = await mockCatalog(t, items);
  await page.goto(url + "?id=" + items[12].id);
  await page.evaluate(ids => localStorage.setItem("rc:recent", JSON.stringify(ids)), items.map(item => item.id));
  await page.selectOption("#scope", "recent");
  await page.click("#next");
  const before = await page.evaluate(() => history.length);
  await page.click("#catalog [aria-current]");
  await page.waitForFunction(() => sessionStorage.calls === "1");
  assert.equal(await page.inputValue("#scope"), "recent");
  assert.equal(await page.locator("#pageNo").textContent(), "1");
  assert.equal(await page.locator("#catalog a").first().getAttribute("aria-current"), "page");
  assert.equal(await page.evaluate(() => history.length), before);
  assert.deepEqual(errors, []);
});
