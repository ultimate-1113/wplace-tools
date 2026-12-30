import { build } from "esbuild";
import { createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  copyFile,
  writeFile,
  readFile,
  unlink,
} from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { relative, sep } from "node:path";
import { buildOffline } from "./offline-build.js";
import { buildGuide } from "./build-mcp.js";
const pages = (await readdir(".")).filter((n) => n.endsWith(".html"));
await mkdir("dist", { recursive: true });
const entries = [...pages.map((n) => n.replace(".html", ".js")), "analytics.js", "neutral.js", "moderation.js",
  "home.css", "tools.css", "form-tools.css", "studio.css", "road-extra.css", "editor.css", "moderation.css"];
const common = {
  entryNames: "assets/[name]-[hash]",
  metafile: true,
  bundle: true,
  charset: "utf8",
  minify: true,
  outdir: "dist",
  format: "esm",
  target: "es2022",
};
const worker = await build({ ...common, entryPoints: ["road-worker.js"], write: false });
const [[workerOutput, workerInfo]] = Object.entries(worker.metafile.outputs);
const workerBody = worker.outputFiles[0].contents;
// A tab may outlive the waiting service worker that knew its asset manifest.
function pin(path, body) {
  const hash = createHash("sha256").update(body).digest("base64url");
  return path.replace(/-[A-Z0-9]{8}\./, "-" + hash + "$&");
}
const workerPath = pin(workerOutput, workerBody);
const workerFile = workerPath.split("/").at(-1);
await mkdir("dist/assets", { recursive: true });
const { metafile, outputFiles } = await build({
  ...common,
  write: false,
  entryPoints: entries,
  splitting: true,
  chunkNames: "assets/chunk-[hash]",
  plugins: [{
    name: "worker-url",
    setup(builder) {
      builder.onLoad({ filter: /roadDesign\.js$/ }, async ({ path }) => ({
        contents: (await readFile(path, "utf8")).replace("./road-worker.js", "./" + workerFile),
      }));
    },
  }],
});
// Pin the final bytes of lazy modules and their dependencies in the importing
// URL. Resolve children first: rewriting a child URL changes its parent too.
const bundles = new Map(outputFiles.map(file => [relative(".", file.path).split(sep).join("/"), file]));
const names = new Map();
const outputs = { [workerPath]: { ...workerInfo, body: workerBody } };
function emit(path) {
  if (names.has(path)) {
    if (!names.get(path)) throw Error("Cyclic bundle imports: " + path);
    return names.get(path);
  }
  names.set(path, null);
  const info = metafile.outputs[path];
  let body = bundles.get(path).text;
  const imports = info.imports.map(dep => {
    if (dep.external) return dep;
    const name = emit(dep.path);
    body = body.replaceAll("./" + dep.path.split("/").at(-1), "./" + name.split("/").at(-1));
    return { ...dep, path: name };
  });
  const name = path.endsWith(".js") || ["editor.css", "studio.css"].includes(info.entryPoint) ? pin(path, body) : path;
  names.set(path, name);
  outputs[name] = { ...info, imports, body };
  return name;
}
for (const path of bundles.keys()) emit(path);
for (const [name, info] of Object.entries(outputs)) await writeFile(name, info.body);
const assets = new Map(Object.entries(outputs).filter(([,info]) => info.entryPoint)
  .map(([path, info]) => [info.entryPoint, path.slice(5)]));
await copyFile("sitemap.xml", "dist/sitemap.xml");
// A missing bundle must not become an immutable copy of the Pages index fallback.
await writeFile("dist/assets/404.html", "<!doctype html><title>404</title>404");
const headers = (await readFile("_headers", "utf8")).trimEnd();
const immutable = Object.keys(outputs).sort().map(path =>
  path.slice("dist".length) + "\n  Cache-Control: public, max-age=31536000, immutable");
await writeFile("dist/_headers", [headers, ...immutable, ""].join("\n"));
await writeFile(
  "dist/_routes.json",
  JSON.stringify({
    version: 1,
    include: ["/api/*", "/mcp", "/mcp/"],
    exclude: [],
  }),
);
const limits = {
  index: 6000,
  ConvertUrl: 11988,
  finishPaint: 11017,
  paintCalc: 11698,
  planPolyline: 11609,
  urlCoordinates: 10797,
  roadDesign: 18000,
  junctionTemplates: 17500,
};
const size = (content) => gzipSync(content, { level: 9 }).length;
const sizes = new Map();
for (const [path, info] of Object.entries(outputs)) sizes.set(path, size(info.body));
const header = await readFile("layout/header.html", "utf8");
const footer = await readFile("layout/footer.html", "utf8");
for (const page of pages) {
  const name = page.slice(0, -5);
  const max = limits[name];
  if (!max) throw Error("Set a gzip budget for " + page);
  const initial = new Set();
  function include(path) {
    if (initial.has(path)) return;
    initial.add(path);
    for (const dep of outputs[path].imports)
      if (!dep.external && dep.kind === "import-statement") include(dep.path);
  }
  const studio = name === "roadDesign" || name === "junctionTemplates";
  const extra = studio ? ["studio", "moderation", ...(name === "roadDesign" ? ["road-extra"] : [])]
    : name === "index" ? [] : ["form-tools"];
  const html = (await readFile(page, "utf8"))
    .replace(/<h1>.*?<\/h1>/, h => header.replace("{{heading}}", h))
    .replace("<!-- site-footer -->", footer)
    .replace("</head>", '<link rel="manifest" href="./manifest.webmanifest">' +
      extra.map(file => `<link rel="stylesheet" href="./${file}.css">`).join("") +
      (studio ? '<link rel="preload" as="style" media="not all" id="editor-style" href="./editor.css">' : "") +
      "</head>")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\r?\n\s*/g, " ")
    .replace(/(href|src)="\.\/([\w-]+\.(?:css|js))"/g, (_, attr, entry) => {
      if (!assets.has(entry)) throw Error("Unknown asset: " + entry);
      if (entry !== "editor.css") include("dist/" + assets.get(entry));
      return `${attr}="./${assets.get(entry)}"`;
    });
  await writeFile("dist/" + page, html);
  const bytes = [...initial].reduce((n, file) => n + sizes.get(file), size(html));
  console.log(name, bytes, "B gzip");
  if (bytes > max) throw Error(name + " exceeds " + max);
}
// Remove only obsolete generated bundles, including the original unversioned names.
const current = new Set(Object.keys(outputs).map(file => file.slice(5)));
for (const file of await readdir("dist/assets")) {
  if (/^[\w-]+-[A-Z0-9]{8}\.(css|js)$/.test(file) && !current.has("assets/" + file))
    await unlink("dist/assets/" + file);
}
for (const file of await readdir("dist")) {
  if (file === "style.css" || entries.includes(file)) await unlink("dist/" + file);
}
await buildGuide(assets.get("tools.css"));
await buildOffline();
