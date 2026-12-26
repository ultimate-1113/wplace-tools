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
  const files = {};
  for (const file of [...pages, ...extras, ...assets.sort()]) {
    const bytes = await readFile("dist/" + file);
    files[file] = "sha256-" + createHash("sha256").update(bytes).digest("base64");
  }
  const worker = await readFile("sw.js", "utf8");
  const manifest = JSON.stringify(files);
  const version = createHash("sha256")
    .update(manifest)
    .update(worker)
    .update(await readFile("dist/_headers"))
    .digest("hex");
  await writeFile(
    "dist/sw.js",
    `const VERSION = "${version}";\nconst FILES = ${manifest};\n${worker}`,
  );
}
