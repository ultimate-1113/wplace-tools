// VERSION and FILES are embedded by offline-build.js.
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
const entries = new Map();
for (const [file, integrity] of Object.entries(FILES)) {
  const path = new URL(file, scope);
  let url = path.href;
  if (file.endsWith(".html")) {
    // Pages redirects .html requests. Fetch only its canonical static route.
    url = file === "index.html" ? scope : url.slice(0, -5);
    pages.set(path.pathname, url);
    pages.set(new URL(url).pathname, url);
  } else {
    const extension = file.split(".").pop();
    assets.set(url, mediaTypes[extension === "mjs" ? "js" : extension]);
  }
  entries.set(url, integrity);
}

async function download(url, integrity) {
  const response = await fetch(url, {
    mode: "same-origin",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    integrity,
  });
  const headers = response.headers;
  const type = headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (
    response.status !== 200 || response.type !== "basic" || response.redirected ||
    response.url !== url || !(assets.get(url) ?? /^text\/html$/).test(type) ||
    /\b(?:private|no-store)\b/i.test(headers.get("Cache-Control")) ||
    /\*|\b(?:cookie|authorization)\b/i.test(headers.get("Vary"))
  ) throw Error("Not a public static response: " + url);
  return response;
}

async function install() {
  // Fetch checks each digest before we write anything, including on mixed deploys.
  const responses = await Promise.all(
    Array.from(entries, async ([url, integrity]) => [url, await download(url, integrity)]),
  );
  const existing = await caches.has(cacheName);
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
    if (name === cacheName || !name.startsWith(prefix)) continue;
    if (/^[a-f0-9]{64}$/.test(name.slice(prefix.length))) await caches.delete(name);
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
  event.respondWith(
    caches.match(key, { cacheName }).catch(() => undefined)
      .then((response) => response || fetch(request)),
  );
});
