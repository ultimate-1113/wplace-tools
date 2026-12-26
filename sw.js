// Static files, fallback documents and their headers come from offline-build.js.
const scope = self.registration.scope;
const prefix = "wplace-road-tools:" + scope + ":";
const cacheName = prefix + VERSION;
const sharedPage = new URL("junctionTemplates", scope).href;
const pages = new Map();
const assets = new Map();
const mediaTypes = {
  js: /^(?:text|application)\/javascript$/,
  css: /^text\/css$/,
  svg: /^image\/svg\+xml$/,
  webmanifest: /^application\/(?:manifest\+)?json$/,
};
for (const file of Object.keys(SHELLS)) {
  const path = new URL(file, scope);
  const url = file === "index.html" ? scope : path.href.slice(0, -5);
  pages.set(path.pathname, url);
  pages.set(new URL(url).pathname, url);
}
const entries = new Map();
for (const [file, integrity] of Object.entries(FILES)) {
  const url = new URL(file, scope).href;
  const extension = file.split(".").pop();
  assets.set(url, mediaTypes[extension === "mjs" ? "js" : extension]);
  entries.set(url, integrity);
}

function isVersionCache(name) {
  return name.startsWith(prefix) && /^[a-f0-9]{64}$/.test(name.slice(prefix.length));
}

function validate(url, response) {
  const headers = response.headers;
  const type = headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (
    response.status !== 200 || response.type !== "basic" || response.redirected ||
    response.url !== url || !assets.get(url)?.test(type) ||
    /\b(?:private|no-store)\b/i.test(headers.get("Cache-Control")) ||
    /\*|\b(?:cookie|authorization)\b/i.test(headers.get("Vary"))
  ) throw Error("Not a public static response: " + url);
  return response;
}

async function download(url, integrity, cache) {
  return validate(url, await fetch(url, {
    mode: "same-origin",
    credentials: "omit",
    redirect: "error",
    cache,
    referrerPolicy: "no-referrer",
    integrity,
  }));
}

async function asset(url, integrity, previous) {
  if (previous) {
    try {
      const response = await caches.match(url, { cacheName: previous });
      if (response) {
        // Cache Storage is writable by the page. Never trust a URL or a cache name alone.
        validate(url, response);
        const hash = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
        if ("sha256-" + btoa(String.fromCharCode(...new Uint8Array(hash))) === integrity)
          return response;
      }
    } catch {
      // An unreadable or invalid entry is a miss, not a reason to modify the old cache.
    }
  }
  // The opening page may have already fetched this file. Fetch enforces SRI
  // even on HTTP cache hits; a miss or stale digest gets one clean network fetch.
  return download(url, integrity, "only-if-cached")
    .catch(() => download(url, integrity, "no-store"));
}

async function install() {
  const names = await caches.keys();
  const previous = names.reverse().find(isVersionCache);
  const responses = await Promise.all(
    Array.from(entries, async ([url, integrity]) => [url, await asset(url, integrity, previous)]),
  );
  for (const [file, body] of Object.entries(SHELLS)) {
    const url = pages.get(new URL(file, scope).pathname);
    responses.push([url, new Response(body, { headers: DOCUMENT_HEADERS })]);
  }
  const existing = names.includes(cacheName);
  const cache = await caches.open(cacheName);
  try {
    await Promise.all(responses.map(([url, response]) => cache.put(url, response)));
  } catch (error) {
    if (!existing) await caches.delete(cacheName);
    throw error;
  }
}

self.addEventListener("install", (event) => event.waitUntil(install()));

async function activate() {
  // No skipWaiting: keep old chunks available until the last old tab closes.
  await self.clients.claim();
  for (const name of await caches.keys()) {
    if (name !== cacheName && isVersionCache(name)) await caches.delete(name);
  }
}

self.addEventListener("activate", (event) => event.waitUntil(activate()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("Range") || request.headers.has("Authorization"))
    return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  let key;
  if (request.mode === "navigate") {
    key = pages.get(url.pathname);
    // A share ID lives only in the address bar. Its data is always network-only.
    if (url.search && !(key === sharedPage && /^\?id=[\w-]{16}$/.test(url.search))) return;
  } else if (assets.has(url.href)) {
    key = url.href;
  }
  if (!key) return;
  const cached = () => caches.match(key, { cacheName }).catch(() => undefined);
  // Preserve online edge responses, including redirects and access checks.
  // Only a network failure may use a document compiled into this release.
  event.respondWith(request.mode === "navigate"
    ? fetch(request).catch(async error => {
        const shell = await cached();
        if (!shell) throw error;
        return shell;
      })
    : cached().then(response => response || fetch(request)));
});
