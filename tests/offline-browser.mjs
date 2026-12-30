// Run against local Pages after a build, or use --traffic for isolated HTTP measurements.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import { buildOffline } from "../offline-build.js";

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  if (process.argv.includes("--traffic")) await measureTraffic();
  else await checkOffline(new URL(process.env.TEST_ORIGIN || "http://127.0.0.1:8788"));
} finally {
  await browser.close();
}

async function checkOffline(origin, checkEdge = false) {
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname));
  const context = await browser.newContext({ baseURL: origin.origin });
  await context.route(/^https:\/\//, (route) => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  if (checkEdge) {
    const online = await page.goto("/");
    assert.ok(online.fromServiceWorker());
    assert.match(await online.text(), /<!-- edge injection -->/);
  }
  await context.setOffline(true);

  for (const path of [
    "/", "/ConvertUrl", "/urlCoordinates", "/planPolyline", "/paintCalc", "/finishPaint",
    "/junctionTemplates", "/junctionTemplates?id=irJkh26b4BwCLtlQ", "/roadDesign",
  ]) {
    const response = await page.goto(path);
    assert.ok(response.ok() && response.fromServiceWorker(), path);
    if (checkEdge && path === "/") assert.doesNotMatch(await response.text(), /<!-- edge injection -->/);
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
}

async function measureTraffic() {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), "wplace-traffic-"));
  const types = { js: "text/javascript", mjs: "text/javascript", css: "text/css",
    svg: "image/svg+xml", webmanifest: "application/manifest+json", html: "text/html" };
  const requests = [];
  const server = createServer(async (req, res) => {
    const file = req.url === "/" ? "index.html" : req.url.slice(1);
    if (!/^(?:assets\/(?:[\w-]+\/)*)?[\w.-]+\.(?:m?js|css|svg|webmanifest|html)$/.test(file))
      return res.writeHead(404).end();
    const data = await readFile("dist/" + file).catch(() => null);
    if (!data) return res.writeHead(404).end();
    const body = gzipSync(file === "index.html" ? data + "<!-- edge injection -->" : data);
    requests.push({ file, bytes: body.length });
    res.writeHead(200, {
      "Content-Type": types[file.split(".").pop()],
      "Content-Encoding": "gzip",
      "Cache-Control": file.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    }).end(body);
  });
  function report(label) {
    const all = requests.splice(0);
    const assets = all.filter(r => r.file !== "sw.js" && !r.file.endsWith(".html"));
    const bytes = list => list.reduce((sum, r) => sum + r.bytes, 0);
    console.log(`${label}: assets ${assets.length} / ${bytes(assets)} B, total ${all.length} / ${bytes(all)} B gzip`);
    return assets.map(r => r.file);
  }
  try {
    for (const file of ["dist", "sw.js", "manifest.webmanifest", "icon.svg"])
      await cp(file, join(dir, file), { recursive: true });
    process.chdir(dir);
    await buildOffline();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = new URL("http://127.0.0.1:" + server.address().port);
    // Playwright routing disables the HTTP cache. A fragment suppresses analytics instead.
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(origin.href + "#local");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const first = report("cold home + install");
    // Losing one lazy asset should not require a new version of the site.
    const style = first.find(path => /^assets\/editor-.*\.css$/.test(path));
    assert.ok(style);
    const repaired = await page.evaluate(async path => {
      const [name] = await caches.keys();
      const cache = await caches.open(name);
      if (!await cache.delete(path)) throw Error("No cached editor stylesheet");
      const response = await fetch(path);
      return [await response.text(), await (await cache.match(path))?.text()];
    }, style);
    assert.equal(repaired[0], await readFile("dist/" + style, "utf8"));
    assert.equal(repaired[1], repaired[0]);
    await page.context().setOffline(true);
    assert.equal(await page.evaluate(async path => (await fetch(path)).text(), style), repaired[0]);
    await page.context().setOffline(false);
    assert.ok(report("single bundle repair").every(path => path === style));
    const update = async label => {
      await buildOffline();
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        const previous = reg.waiting;
        await reg.update();
        const next = reg.installing || reg.waiting;
        if (!next || next === previous) throw Error("No new worker");
        while (next.state === "installing")
          await new Promise(resolve => next.addEventListener("statechange", resolve, { once: true }));
        if (next.state !== "installed") throw Error("Unexpected state: " + next.state);
      });
      return report(label);
    };
    await writeFile("dist/index.html", (await readFile("dist/index.html", "utf8")) + "<!-- next -->");
    const html = await update("HTML update");
    await writeFile("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const icon = await update("icon update");
    assert.equal(first.length, new Set(first).size, "duplicate asset transfers");
    assert.deepEqual(html, []);
    assert.deepEqual(icon, ["icon.svg"]);
    const middle = {};
    for (const file of await readdir("dist/assets")) {
      const match = /^(road-worker|chunk|editor|neutral|moderation)-([\w-]{43})-[A-Z0-9]{8}\.(js|css)$/.exec(file);
      if (!match) continue;
      const [, name, hash, ext] = match;
      const source = await readFile("dist/assets/" + file, "utf8");
      const digest = body => createHash("sha256").update(body).digest("base64url");
      assert.equal(digest(source), hash, file);
      const key = name === "chunk" ? /\bas (enableEnglish|countPainted|mountEditor)\b/.exec(source)?.[1] : name;
      if (!key) continue;
      const body = source + "\n/* intermediate build */";
      middle[key] = "assets/" + name + "-" + digest(body) + "-TEST2026." + ext;
      await writeFile("dist/" + middle[key], body);
    }
    assert.deepEqual(Object.keys(middle).sort(), [
      "countPainted", "editor", "enableEnglish", "moderation", "mountEditor", "neutral", "road-worker",
    ]);
    assert.deepEqual((await update("intermediate update")).sort(), Object.values(middle).sort());
    for (const path of Object.values(middle)) await rm("dist/" + path);
    await writeFile("dist/index.html", (await readFile("dist/index.html", "utf8")) + "<!-- third -->");
    assert.deepEqual(await update("superseding update"), []);
    await page.context().setOffline(true);
    const result = await page.evaluate(path => new Promise((resolve, reject) => {
      const worker = new Worker(path, { type: "module" });
      worker.onerror = () => reject(Error("New worker not cached"));
      worker.onmessage = e => {
        worker.terminate();
        resolve(e.data);
      };
      worker.postMessage({ params: { kind: "circle", center: "https://wplace.live/?lat=0&lng=0", radius: 8 } });
    }), middle["road-worker"]);
    assert.equal(result.template.image.width, 21);
    const lazy = await page.evaluate(async ({ files, template }) => {
      const style = document.createElement("link");
      style.rel = "stylesheet";
      style.href = files.editor;
      await new Promise((resolve, reject) => {
        style.onload = resolve;
        style.onerror = () => reject(Error("Missing editor style"));
        document.head.append(style);
      });
      const load = key => import(new URL(files[key], location.href).href);
      const { countPainted } = await load("countPainted");
      return [typeof (await load("enableEnglish")).enableEnglish, typeof (await load("mountEditor")).mountEditor,
        typeof (await load("neutral")).neutralSource, typeof (await load("moderation")).mountModeration,
        style.sheet.cssRules.length > 0, await countPainted(template)];
    }, { files: middle, template: result.template });
    assert.deepEqual(lazy, ["function", "function", "function", "function", true, result.paintedPx]);
    await page.context().setOffline(false);
    await page.close();
    await checkOffline(origin, true);
  } finally {
    server.close();
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  }
}
