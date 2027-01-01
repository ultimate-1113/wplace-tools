import { LIMIT, parseTemplate, prepareTemplate } from "./template.js";
import { crop, histogram, resizeFrame, splitRects } from "./editor-core.js";
import { toTemplate } from "./editor-png.js";
import { overlayRect } from "./overlay-geometry.js";
import { renderOverlay } from "./overlay-colors.js";

export function templateId(input) {
  const value = input.trim(), valid = /^[A-Za-z0-9_-]{16}$/;
  if (valid.test(value)) return value;
  const url = URL.parse(value, "https://local.invalid/junctionTemplates");
  if (url && ["http:", "https:"].includes(url.protocol)) {
    if (/^\/junctionTemplates(?:\.html)?\/?$/.test(url.pathname)) {
      const ids = url.searchParams.getAll("id");
      if (ids.length === 1 && valid.test(ids[0])) return ids[0];
    }
    const match = /^\/api\/templates\/([A-Za-z0-9_-]{16})$/.exec(url.pathname);
    if (match) return match[1];
  }
  throw Error("共有 URL または 16 文字のテンプレート ID を入力してください");
}

export async function loadPublic(input, signal) {
  const id = templateId(input);
  const response = await fetch("/api/templates/" + id, { signal, mode: "same-origin", redirect: "error" });
  if (!response.ok || !response.body) throw Error("テンプレートを取得できません。ID を確認してください。");
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > LIMIT) {
      await reader.cancel();
      throw Error("テンプレートが 1.5 MB を超えます");
    }
    text += decoder.decode(value, { stream: true });
  }
  return parseTemplate(text + decoder.decode());
}

export async function loadFile(file) {
  if (file.size > LIMIT) throw Error(".wplace の上限は 1.5 MB です");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  return parseTemplate(text);
}

export function fileStem(template) {
  return template.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim().slice(0, 60) || "template";
}

export async function splitFiles(template, frame, mod, signal, progress, skipEmpty = false, mode = "source") {
  signal.throwIfAborted();
  if (mode !== "source") frame = resizeFrame(frame, overlayRect(template));
  if (mode === "overlay") {
    // Error diffusion must not restart at tile boundaries.
    frame = await renderOverlay(frame, template, signal);
    template = { ...template, dithering: false };
  }
  const rects = splitRects(frame, mod);
  const tooMany = "一度の分割は 64 ファイルまでです。分割単位を大きくしてください。";
  if (!skipEmpty && rects.length > 64) throw Error(tooMany);
  const files = [];
  let size = 0;
  for (const [index, rect] of rects.entries()) {
    signal.throwIfAborted();
    progress(index + 1, rects.length);
    const part = crop(frame, rect);
    const stats = histogram(part);
    if (skipEmpty && !stats.total) continue;
    if (files.length >= 64) throw Error(tooMany);
    const tile = Math.floor(rect.x / mod) + "_" + Math.floor(rect.y / mod);
    const name = fileStem(template) + "_mod" + mod + "_" + tile;
    const next = await prepareTemplate(await toTemplate(template, part, stats, name));
    const bytes = new TextEncoder().encode(JSON.stringify(next));
    size += bytes.length;
    if (size > 12000000) throw Error("分割ファイルの合計が 12 MB を超えます");
    files.push({ name: name + ".wplace", bytes, tile, count: stats.total });
  }
  return files;
}
