import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildOffline } from "../offline-build.js";

const scope = "https://tools.example/";
const pages = [
  "", "ConvertUrl", "urlCoordinates", "planPolyline", "paintCalc", "finishPaint",
  "roadDesign", "junctionTemplates",
];
const bundles = [
  "assets/home-12345678.css", "assets/index-ABCDEFGH.js",
  "assets/road.worker-A1B2C3D4.js", "assets/chunks/chunk-5678ABCD.js",
];

async function fixture(t) {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), "wplace-offline-"));
  t.after(async () => {
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  await mkdir("dist/assets/chunks", { recursive: true });
  for (const file of ["sw.js", "manifest.webmanifest", "icon.svg"])
    await copyFile(join(cwd, file), file);
  for (const page of pages)
    await writeFile("dist/" + (page || "index") + ".html", "shell:" + page);
  for (const file of [
    ...bundles, "_headers", "login.html", "mcp-guide.html", "mcp-tools.json",
    "assets/user.js", "assets/chunk-12345678.js.map",
  ])
    await writeFile("dist/" + file, file);
}

async function generate() {
  await buildOffline();
  return readFile("dist/sw.js", "utf8");
}

function worker(script, storage, failure = {}) {
  const handlers = {};
  const self = {
    registration: { scope },
    location: new URL("sw.js", scope),
    clients: { claim: async () => {} },
    addEventListener(name, handler) { handlers[name] = handler; },
  };
  const caches = {
    has: async (name) => storage.has(name),
    keys: async () => [...storage.keys()],
    delete: async (name) => storage.delete(name),
    match: async (url, { cacheName }) => storage.get(cacheName)?.get(url),
    async open(name) {
      if (!storage.has(name)) storage.set(name, new Map());
      const cache = storage.get(name);
      return {
        async put(url, response) {
          if (failure.quota && cache.size === 2) throw Error("Quota exceeded");
          cache.set(url, response);
        },
      };
    },
  };
  async function fetch(url, options) {
    if (!options) return "network";
    assert.equal(options.mode, "same-origin");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.referrerPolicy, "no-referrer");
    const path = url.slice(scope.length);
    const file = pages.includes(path) ? (path || "index") + ".html" : path;
    const body = await readFile("dist/" + file, "utf8");
    const digest = createHash("sha256").update(body).digest("base64");
    if (options.integrity !== "sha256-" + digest) throw Error("Integrity mismatch");
    const types = {
      html: "text/html; charset=UTF-8", js: "text/javascript", css: "text/css",
      webmanifest: "application/manifest+json", svg: "image/svg+xml",
    };
    const headers = new Headers({ "Content-Type": types[file.split(".").pop()] });
    return { url, body, headers, type: "basic", status: 200, ...failure.response };
  }
  runInNewContext(script, { self, URL, caches, fetch });
  return {
    lifecycle(name) {
      let result;
      handlers[name]({ waitUntil(promise) { result = promise; } });
      return result;
    },
    request(path, mode = "navigate", method = "GET", headers = {}) {
      let result;
      handlers.fetch({
        request: { url: new URL(path, scope).href, mode, method, headers: new Headers(headers) },
        respondWith(promise) { result = promise; },
      });
      return result;
    },
  };
}

test("only the eight public shells, manifest, icon and hashed bundles are reusable", async (t) => {
  await fixture(t);
  const storage = new Map();
  const sw = worker(await generate(), storage);
  await sw.lifecycle("install");
  await sw.lifecycle("activate");
  const [cache] = storage.values();
  const paths = [...pages, ...bundles, "manifest.webmanifest", "icon.svg"];
  assert.deepEqual([...cache.keys()].sort(), paths.map((path) => scope + path).sort());
  for (const page of pages) {
    assert.equal((await sw.request(page)).body, "shell:" + page);
    assert.equal((await sw.request((page || "index") + ".html")).body, "shell:" + page);
  }
  for (const path of bundles) assert.equal((await sw.request(path, "cors")).body, path);
  const shared = await sw.request("junctionTemplates?id=irJkh26b4BwCLtlQ");
  assert.equal(shared.url, scope + "junctionTemplates");
  assert.equal((await sw.request("roadDesign#road=local")).url, scope + "roadDesign");

  for (const path of [
    "api/templates", "api/road", "mcp", "mcp/", "login", "login.html", "unknown",
    "mcp-guide", "mcp-guide.html", "mcp-tools.json",
    "https://remote.example/roadDesign", "https://remote.example/" + bundles[0],
    "junctionTemplates?id=irJkh26b4BwCLtlQ&token=secret", "?token=abc", "roadDesign?user=1",
    bundles[0] + "?v=me", "assets/user.js", "assets/notBuilt-12345678.js",
  ]) {
    assert.equal(sw.request(path), undefined, path);
    assert.equal(sw.request(path, "cors"), undefined, path);
  }
  assert.equal(sw.request("roadDesign", "cors"), undefined);
  assert.equal(sw.request("", "navigate", "POST"), undefined);
  assert.equal(sw.request("", "navigate", "GET", { Authorization: "test" }), undefined);
  assert.equal(sw.request(bundles[0], "cors", "GET", { Range: "bytes=0-1" }), undefined);
  assert.equal(cache.size, paths.length);
  cache.delete(scope);
  assert.equal(await sw.request(""), "network");
  assert.equal(cache.has(scope), false);
});

test("version tracks static assets, headers and worker code, not MCP output", async (t) => {
  await fixture(t);
  const version = async () => (await generate()).match(/const VERSION = "([a-f0-9]{64})"/)[1];
  let previous = await version();
  await writeFile("dist/mcp-guide.html", "changed guide");
  await writeFile("dist/mcp-tools.json", "[]");
  assert.equal(await version(), previous);
  for (const file of ["dist/" + bundles[2], "dist/_headers", "icon.svg", "sw.js"]) {
    await writeFile(file, (await readFile(file, "utf8")) + "\n");
    const current = await version();
    assert.notEqual(current, previous, file);
    previous = current;
  }
});

test("failed updates never replace the active version; activation cleans only our old cache", async (t) => {
  await fixture(t);
  const storage = new Map([["another-app", new Map()]]);
  const script = await generate();
  assert.equal(await generate(), script);
  const old = worker(script, storage);
  await old.lifecycle("install");
  await old.lifecycle("activate");
  const before = [...storage.keys()];

  await writeFile("dist/index.html", "new");
  const next = await generate();
  assert.notEqual(script, next);
  for (const response of [
    { status: 503 }, { redirected: true }, { url: scope + "login" },
    { headers: new Headers({ "Content-Type": "text/html", "Cache-Control": "private, no-store" }) },
  ]) {
    await assert.rejects(worker(next, storage, { response }).lifecycle("install"), /Not a public/);
  }
  await assert.rejects(worker(next, storage, { quota: true }).lifecycle("install"), /Quota/);
  await writeFile("dist/index.html", "unexpected login page");
  await assert.rejects(worker(next, storage).lifecycle("install"), /Integrity/);
  assert.deepEqual([...storage.keys()], before);
  assert.equal((await old.request("")).body, "shell:");

  await writeFile("dist/index.html", "new");
  const current = worker(next, storage);
  await current.lifecycle("install");
  assert.equal((await old.request("")).body, "shell:");
  await current.lifecycle("activate");
  assert.equal((await current.request("")).body, "new");
  assert.ok(storage.has("another-app"));
  assert.equal(storage.has(before[1]), false);
  assert.equal(storage.size, 2);
});
