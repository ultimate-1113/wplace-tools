import "./menu.js";
import { show, message, submitTemplate, invalidPlacement, readingTemplate } from "./template-view.js";
import { placeTemplate } from "./placement.js";
import { initCatalog, loadCatalog } from "./catalog.js";
import { onRestore, saveDraft, draftSnapshot } from "./studio.js";
const placement = document.getElementById("placement");
const note = document.getElementById("publishNote");
let original, position, typing, codec;
function openTemplate(text, template = codec.parseTemplate(text)) {
  show(text, template);
  // Keep restore accessible before opening, then put save feedback below the
  // controls so committing a typed placement on blur can't move the click target.
  const drafts = document.querySelector(".draft-actions");
  if (!el("output").contains(drafts)) el("output").querySelector(".actions").after(drafts);
  original = { text, template };
  position = "";
  typing = false;
  placement.value = "";
  return template;
}
function applyPlacement(event) {
  if (!original) return;
  typing = !!event && (event.isComposing || event.inputType?.startsWith("delete") ||
    (event.inputType === "insertText" && event.data?.length === 1));
  const url = placement.value.trim();
  note.hidden = !selected || (!url && selected.text === original.text);
  try {
    if (!url) {
      typing = false;
      invalidPlacement(false);
      if (position) show(original.text, original.template, false);
      else message("");
      position = "";
      return;
    }
    const { template, x, y } = placeTemplate(original.template, url);
    const next = x + "," + y;
    // A partially typed longitude can already be valid. Commit one move, not one per digit.
    invalidPlacement(typing && position !== next);
    if (!typing && position !== next) {
      show(codec.checkedSource(JSON.stringify(template)), template, false);
      position = next;
    }
    message(`設置地点（中心）: (${x}, ${y})`);
  } catch (err) {
    invalidPlacement(true);
    message(err.message);
  }
}
placement.oninput = applyPlacement;
placement.onblur = () => { if (typing) applyPlacement(); };
placement.onkeydown = event => {
  if (typing && !event.isComposing && (event.key === "Enter" || event.key === "Tab")) applyPlacement();
};
const el = id => document.getElementById(id);
const upload = el("upload"), png = el("pngInput");
const publish = el("publish"), published = el("published");
const id = new URLSearchParams(location.search).get("id");
let selected, accepted, reading = false, version = 0;

el("output").addEventListener("edited", event => {
  original = event.detail;
  note.hidden = !selected || selected.text === original.text;
  placement.value = "";
  position = "";
});
function syncPublish() {
  publish.disabled = reading || !selected || selected.sending || published.hasAttribute("href");
  el("neutral").disabled = reading || !!selected?.sending;
}
function clearPublished() {
  published.removeAttribute("href");
  published.textContent = "";
}
function finishReading() {
  // Restore the last accepted file name as well as the publication target.
  for (const input of [upload, png]) {
    if (accepted?.input !== input) input.value = "";
    else if (input.files !== accepted.files) input.files = accepted.files;
  }
  reading = false;
  readingTemplate(false);
  syncPublish();
}
function openLocal(text, template, input) {
  openTemplate(text, template);
  document.dispatchEvent(new Event("template-local"));
  accepted = input && { input, files: input.files };
  selected = input === upload ? { text, key: crypto.randomUUID() } : null;
  note.hidden = true;
  clearPublished();
}
onRestore(async (text, isCurrent) => {
  const token = ++version;
  try {
    codec ??= await import("./template.js");
    if (token !== version || !isCurrent()) return false;
    const template = codec.parseTemplate(text);
    openLocal(text, template);
    return true;
  } finally {
    if (token === version) finishReading();
  }
});
upload.onchange = png.onchange = async event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  const token = ++version;
  reading = true;
  readingTemplate(true);
  syncPublish();
  try {
    codec ??= await import("./template.js");
    if (token !== version) return;
    if (input === png) {
      const before = draftSnapshot();
      const { importPng } = await import("./editor.js");
      const template = await importPng(file);
      if (token !== version) return;
      const text = JSON.stringify(template);
      openLocal(text, template, input);
      saveDraft(text, before);
      return;
    }
    if (file.size > codec.LIMIT) throw Error("アップロード上限は1.5 MBです");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    if (token !== version) return;
    openLocal(text, codec.parseTemplate(text), input);
  } catch (err) {
    if (token === version) message(err.message);
  } finally {
    if (token === version) finishReading();
  }
};
el("neutral").onchange = () => {
  if (!selected) return;
  selected = { text: selected.text, key: crypto.randomUUID() };
  clearPublished();
  syncPublish();
};
document.addEventListener("template-moderated", ({ detail }) => {
  if (detail?.action !== "hide" && detail?.action !== "delete") return;
  if (!published.href || new URL(published.href).searchParams.get("id") !== detail.id) return;
  clearPublished();
  syncPublish();
});
publish.onclick = async () => {
  const entry = selected;
  if (!entry || publish.disabled) return;
  entry.sending = true;
  syncPublish();
  const token = version;
  const current = () => selected === entry && version === token;
  const neutral = el("neutral").checked;
  try {
    let text = entry.text;
    if (neutral) {
      const { neutralSource } = await import("./neutral.js");
      text = codec.checkedSource(await neutralSource(text));
    }
    if (!current()) return;
    const url = await submitTemplate(text, entry.key, true, current, neutral);
    if (!url) return;
    if (current()) {
      published.href = url;
      published.textContent = "公開したテンプレート";
    }
    await loadCatalog();
  } catch (err) {
    if (current()) message(err.message);
  } finally {
    entry.sending = false;
    syncPublish();
  }
};

async function loadTemplate() {
  if (!id) return;
  if (!/^[A-Za-z0-9_-]{16}$/.test(id)) throw Error("テンプレートが見つかりません");
  const response = await fetch("/api/templates/" + id);
  if (!response.ok) throw Error("テンプレートが見つかりません");
  const flag = response.headers.get("X-Template-Official");
  const listed = response.headers.get("X-Template-Listed");
  const [text, parser] = await Promise.all([response.text(), import("./template.js")]);
  codec = parser;
  const image = version === 0 ? openTemplate(text).image.dataUrl : null;
  return { image, official: flag === "1" ? true : flag === "0" ? false : undefined,
    listed: listed === "1" ? true : listed === "0" ? false : undefined };
}
const opened = loadTemplate().catch(err => { if (!version) message(err.message); });
initCatalog(opened);
import("./moderation.js")
  .then(({ mountModeration }) => mountModeration(el("moderation"), id, opened))
  .catch(() => { el("moderation").textContent = "投稿管理を読み込めません"; });
