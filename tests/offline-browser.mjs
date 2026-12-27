// Run against local Pages after a build, or use --traffic for isolated HTTP measurements.
import assert from "node:assert/strict";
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
    const bundle = (await readdir("dist/assets")).find(name => name.startsWith("road-worker-"));
    const newer = "assets/road-worker-TEST2026.js";
    await cp("dist/assets/" + bundle, "dist/" + newer);
    assert.deepEqual(await update("worker update"), [newer]);
    await page.context().setOffline(true);
    const result = await page.evaluate(path => new Promise((resolve, reject) => {
      const worker = new Worker(path, { type: "module" });
      worker.onerror = () => reject(Error("New worker not cached"));
      worker.onmessage = e => {
        worker.terminate();
        resolve(e.data);
      };
      worker.postMessage({ params: { kind: "circle", center: "https://wplace.live/?lat=0&lng=0", radius: 8 } });
    }), newer);
    assert.equal(result.template.image.width, 21);
    await page.context().setOffline(false);
    await page.close();
    await checkOffline(origin, true);
  } finally {
    server.close();
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  }
}
