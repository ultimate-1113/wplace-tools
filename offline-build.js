import { createHash } from "node:crypto";
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { relative, sep } from "node:path";

// Never discover pages from dist: an old build or a login page may also be there.
const pages = [
  "index.html",
  "ConvertUrl.html",
  "urlCoordinates.html",
  "planPolyline.html",
  "paintCalc.html",
  "finishPaint.html",
  "roadDesign.html",
  "junctionTemplates.html",
];
const extras = ["manifest.webmanifest", "icon.svg"];

export async function buildOffline() {
  const assets = [];
  for (const entry of await readdir("dist/assets", { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const dir = relative("dist", entry.parentPath).split(sep).join("/");
    const file = dir + "/" + entry.name;
    if (/^assets\/(?:[\w-]+\/)*[\w-][\w.-]*-[A-Z0-9]{8}\.(?:m?js|css)$/.test(file))
      assets.push(file);
  }
  if (!assets.length) throw Error("No hashed assets in dist/assets");

  for (const file of extras) await copyFile(file, "dist/" + file);
  // Edge-injected scripts make the HTML on a custom domain vary per request.
  // Only the compiled public shells belong in the offline fallback.
  const shells = {};
  for (const page of pages) shells[page] = await readFile("dist/" + page, "utf8");
  const headers = await readFile("dist/_headers", "utf8");
  const documentHeaders = { "Content-Type": "text/html; charset=utf-8" };
  const globalRules = headers.split(/\r?\n(?=\S)/).find(block => block.startsWith("/*"));
  for (const [, name, value] of globalRules?.matchAll(/^\s+([\w-]+):[ \t]*(.+)$/gm) ?? []) {
    if (/^(Content-Security-Policy|X-Content-Type-Options|Referrer-Policy|Permissions-Policy)$/i.test(name))
      documentHeaders[name.toLowerCase()] = value.trim();
  }
  if (!documentHeaders["content-security-policy"]) throw Error("Missing offline Content-Security-Policy");
  const files = {};
  for (const file of [...extras, ...assets.sort()]) {
    const bytes = await readFile("dist/" + file);
    files[file] = "sha256-" + createHash("sha256").update(bytes).digest("base64");
  }
  const worker = await readFile("sw.js", "utf8");
  const manifest = `const FILES = ${JSON.stringify(files)};\n` +
    `const SHELLS = ${JSON.stringify(shells)};\n` +
    `const DOCUMENT_HEADERS = ${JSON.stringify(documentHeaders)};\n`;
  const version = createHash("sha256")
    .update(manifest)
    .update(worker)
    .update(headers)
    .digest("hex");
  await writeFile(
    "dist/sw.js",
    `const VERSION = "${version}";\n${manifest}${worker}`,
  );
}
