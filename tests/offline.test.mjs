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
  await copyFile(join(cwd, "_headers"), "dist/_headers");
  for (const file of ["sw.js", "manifest.webmanifest", "icon.svg"])
    await copyFile(join(cwd, file), file);
  for (const page of pages)
    await writeFile("dist/" + (page || "index") + ".html", "shell:" + page);
  for (const file of [
    ...bundles, "login.html", "mcp-guide.html", "mcp-tools.json",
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
    registration: { scope, waiting: failure.waiting },
    location: new URL("sw.js", scope),
    clients: { claim: async () => {} },
    addEventListener(name, handler) { handlers[name] = handler; },
  };
  const caches = {
    keys: async () => [...storage.keys()],
    delete: async (name) => storage.delete(name),
    match: async (url, { cacheName }) => {
      const response = storage.get(cacheName)?.get(url);
      return response?.clone?.() ?? response;
    },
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
    if (!options) {
      if (failure.online) return failure.online;
      throw new TypeError("Offline");
    }
    assert.equal(options.mode, "same-origin");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.referrerPolicy, "no-referrer");
    const file = url.slice(scope.length);
    assert.ok(!pages.includes(file), "install must not download edge-modified HTML");
    let body;
    if (options.cache === "only-if-cached") {
      body = failure.http?.get(file);
      if (body === undefined) throw new TypeError("HTTP cache miss");
    } else {
      assert.equal(options.cache, "no-store");
      failure.downloads?.push(file);
      body = await readFile("dist/" + file, "utf8");
    }
    const digest = createHash("sha256").update(body).digest("base64");
    if (options.integrity !== "sha256-" + digest) throw Error("Integrity mismatch");
    const types = {
      html: "text/html; charset=UTF-8", js: "text/javascript", css: "text/css",
      webmanifest: "application/manifest+json", svg: "image/svg+xml",
    };
    const headers = new Headers({ "Content-Type": types[file.split(".").pop()] });
    return {
      url, body, headers, type: "basic", status: 200,
      clone() { return { ...this }; },
      async arrayBuffer() { return Buffer.from(this.body); },
      ...failure.response,
    };
  }
  runInNewContext(script, { self, URL, caches, fetch, Response, crypto, btoa, MessageChannel, setTimeout, clearTimeout });
  return {
    postMessage(data, ports) { handlers.message({ data, ports }); },
    lifecycle(name) {
      let result;
      handlers[name]({ waitUntil(promise) { result = promise; } });
      return result;
    },
    request(path, mode = "navigate", method = "GET", headers = {}, destination = "") {
      let result;
      handlers.fetch({
        request: { url: new URL(path, scope).href, mode, method, headers: new Headers(headers), destination },
        respondWith(promise) { result = promise; },
      });
      return result;
    },
  };
}

test("new HTML can use only verified waiting-worker assets while older tabs stay open", async t => {
  await fixture(t);
  const storage = new Map();
  const old = await generate();
  await worker(old, storage).lifecycle("install");
  const file = "assets/road-worker-ABCDEFGH.js";
  await writeFile("dist/" + file, "new worker");
  const waiting = worker(await generate(), storage);
  await waiting.lifecycle("install");
  const active = worker(old, storage, { waiting });
  assert.equal((await active.request(file, "same-origin")).body, "new worker");
  assert.equal((await active.request(bundles[1], "cors")).body, bundles[1]);
  for (const path of [file + "?id=test", "api/templates", "assets/private.js"])
    assert.equal(active.request(path, "cors"), undefined);
  const next = [...storage.values()].at(-1);
  next.get(scope + file).body = "modified";
  await assert.rejects(active.request(file, "cors"), /Offline/);
  await assert.rejects(active.request("assets/notBuilt-12345678.js", "cors"), /Offline/);
});

test("an intermediate tab can still start its exact drawing worker after two updates", async t => {
  await fixture(t);
  const storage = new Map();
  const old = await generate();
  await worker(old, storage).lifecycle("install");
  const content = "intermediate worker";
  const digest = createHash("sha256").update(content).digest("base64url");
  const file = "assets/road-worker-" + digest + "-TEST2026.js";
  await writeFile("dist/" + file, content);
  await worker(await generate(), storage).lifecycle("install");
  const middle = [...storage.values()].at(-1);
  await rm("dist/" + file);
  await writeFile("dist/index.html", "third");
  const waiting = worker(await generate(), storage);
  await waiting.lifecycle("install");
  const active = worker(old, storage, { waiting });
  const start = () => active.request(file, "same-origin", "GET", {}, "worker");
  assert.equal((await start()).body, content);
  await assert.rejects(active.request(file, "cors"), /Offline/);
  storage.set([...storage.keys()][0].replace(scope, scope + "other/"), new Map(middle));
  middle.set(scope + file, { ...middle.get(scope + file), body: "modified" });
  await assert.rejects(start(), /Offline/);
});

test("a superseded tab can load only the pinned bytes of lazy scripts and styles", async t => {
  await fixture(t);
  const storage = new Map();
  const old = await generate();
  await worker(old, storage).lifecycle("install");
  const files = [["chunk", "js", "script"], ["editor", "css", "style"]].map(([name, ext, dest]) => {
    const body = "intermediate " + name;
    const hash = createHash("sha256").update(body).digest("base64url");
    return { file: "assets/" + name + "-" + hash + "-TEST2026." + ext, dest, body };
  });
  for (const { file, body } of files) await writeFile("dist/" + file, body);
  await worker(await generate(), storage).lifecycle("install");
  const middle = [...storage.values()].at(-1);
  for (const { file } of files) await rm("dist/" + file);
  await writeFile("dist/index.html", "third");
  const waiting = worker(await generate(), storage);
  await waiting.lifecycle("install");
  const active = worker(old, storage, { waiting });
  for (const { file, body, dest } of files) {
    const load = () => active.request(file, "cors", "GET", {}, dest);
    assert.equal((await load()).body, body);
    await assert.rejects(active.request(file, "cors", "GET", {}, "worker"), /Offline/);
    assert.equal(active.request(file + "?token=secret", "cors", "GET", {}, dest), undefined);
    middle.get(scope + file).body = "modified";
    await assert.rejects(load(), /Offline/);
  }
});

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
    const response = await sw.request(page);
    assert.match(response.headers.get("Content-Type"), /^text\/html/);
    assert.match(response.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
    assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
    assert.equal(await response.text(), "shell:" + page);
    assert.equal(await (await sw.request((page || "index") + ".html")).text(), "shell:" + page);
  }
  for (const path of bundles) assert.equal((await sw.request(path, "cors")).body, path);
  const shared = await sw.request("junctionTemplates?id=irJkh26b4BwCLtlQ");
  assert.equal(await shared.text(), "shell:junctionTemplates");
  assert.equal(await (await sw.request("roadDesign#road=local")).text(), "shell:roadDesign");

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
  await assert.rejects(sw.request(""), /Offline/);
  assert.equal(cache.has(scope), false);
});

test("online pages retain edge responses; only offline navigation uses the bundled shell", async t => {
  await fixture(t);
  const script = await generate(), storage = new Map();
  const offline = worker(script, storage);
  await offline.lifecycle("install");
  for (const status of [200, 403, 503]) {
    const online = new Response("dynamic HTML", { status });
    assert.equal(await worker(script, storage, { online }).request("roadDesign"), online);
  }
  assert.equal(await (await offline.request("roadDesign")).text(), "shell:roadDesign");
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

test("a missing current bundle is repaired only with its pinned public bytes", async t => {
  await fixture(t);
  const storage = new Map(), downloads = [];
  const script = await generate();
  const sw = worker(script, storage, { downloads });
  await sw.lifecycle("install");
  const [cache] = storage.values();
  const file = bundles[1], url = scope + file;
  cache.delete(url);
  downloads.length = 0;
  assert.equal((await sw.request(file, "cors")).body, file);
  assert.equal(cache.get(url)?.body, file);
  assert.equal((await sw.request(file, "cors")).body, file);
  assert.deepEqual(downloads, [file]);
  cache.delete(url);
  const invalid = worker(script, storage, { response: { redirected: true } });
  await assert.rejects(invalid.request(file, "cors"), /Not a public static response/);
  assert.equal(cache.has(url), false);
  await writeFile("dist/" + file, "different release");
  await assert.rejects(sw.request(file, "cors"), /Integrity mismatch/);
  assert.equal(cache.has(url), false);
});

test("only verified HTTP hits and same-scope cache entries avoid network transfers", async t => {
  await fixture(t);
  const storage = new Map(), downloads = [];
  const http = new Map([[bundles[0], bundles[0]], [bundles[1], "stale"]]);
  const old = worker(await generate(), storage, { downloads, http });
  await old.lifecycle("install");
  assert.deepEqual(downloads.sort(), [...bundles.slice(1), "icon.svg", "manifest.webmanifest"].sort());

  downloads.length = 0;
  await writeFile("dist/index.html", "new HTML");
  const next = await generate();
  await worker(next, storage, { downloads }).lifecycle("install");
  assert.deepEqual(downloads, []);
  assert.equal(await (await old.request("")).text(), "shell:");

  const [name] = storage.keys();
  const cache = storage.get(name);
  const latest = [...storage.values()].at(-1);
  storage.set(name.replace(scope, scope + "other/"), new Map(cache));
  storage.set(name + ":foreign", new Map(cache));
  latest.get(scope + bundles[0]).body = "tampered";
  latest.get(scope + bundles[1]).headers = new Headers({ "Content-Type": "text/javascript", Vary: "Cookie" });
  latest.delete(scope + bundles[2]);
  latest.get(scope + bundles[3]).arrayBuffer = async () => { throw Error("unreadable"); };
  await writeFile("icon.svg", "new icon");
  const current = worker(await generate(), storage, { downloads });
  await current.lifecycle("install");
  assert.deepEqual(downloads.sort(), [...bundles, "icon.svg"].sort());
  assert.equal((await current.request("icon.svg", "cors")).body, "new icon");
  assert.equal((await old.request(bundles[0], "cors")).body, bundles[0]);
  for (const path of bundles) assert.equal((await current.request(path, "cors")).body, path);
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
  await writeFile("dist/" + bundles[0], "new CSS");
  const next = await generate();
  assert.notEqual(script, next);
  for (const response of [
    { status: 503 }, { redirected: true }, { url: scope + "login" },
    { headers: new Headers({ "Content-Type": "text/html", "Cache-Control": "private, no-store" }) },
  ]) {
    await assert.rejects(worker(next, storage, { response }).lifecycle("install"), /Not a public/);
  }
  await assert.rejects(worker(next, storage, { quota: true }).lifecycle("install"), /Quota/);
  await writeFile("dist/" + bundles[0], "unexpected login page");
  await assert.rejects(worker(next, storage).lifecycle("install"), /Integrity/);
  assert.deepEqual([...storage.keys()], before);
  assert.equal(await (await old.request("")).text(), "shell:");

  await writeFile("dist/" + bundles[0], "new CSS");
  const current = worker(next, storage);
  await current.lifecycle("install");
  assert.equal((await old.request(bundles[0], "cors")).body, bundles[0]);
  assert.equal((await current.request(bundles[0], "cors")).body, "new CSS");
  assert.equal(await (await old.request("")).text(), "shell:");
  await current.lifecycle("activate");
  assert.equal(await (await current.request("")).text(), "new");
  assert.ok(storage.has("another-app"));
  assert.equal(storage.has(before[1]), false);
  assert.equal(storage.size, 2);
});
