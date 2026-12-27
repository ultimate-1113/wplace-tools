import "./menu.js";
import { show, message, submitTemplate, invalidate, invalidPlacement } from "./template-view.js";
import { LIMIT, parseTemplate } from "./template.js";
import { placeTemplate } from "./placement.js";
import { initCatalog, loadCatalog } from "./catalog.js";
import { onRestore, saveDraft } from "./studio.js";
const placement = document.getElementById("placement");
const note = document.getElementById("publishNote");
let original, position;
function openTemplate(text, template = parseTemplate(text)) {
  show(text, template);
  original = { text, template };
  position = "";
  placement.value = "";
  return template;
}
placement.oninput = () => {
  const url = placement.value.trim();
  note.hidden = !selected || (!url && selected.text === original.text);
  try {
    if (!url) {
      invalidPlacement(false);
      if (position) show(original.text, original.template, false);
      else message("");
      position = "";
      return;
    }
    const { template, x, y } = placeTemplate(original.template, url);
    invalidPlacement(false);
    if (position !== x + "," + y) show(JSON.stringify(template), template, false);
    position = x + "," + y;
    message(`設置地点（中心）: (${x}, ${y})`);
  } catch (err) {
    invalidPlacement(true);
    message(err.message);
  }
};
const el = id => document.getElementById(id);
const upload = el("upload"), png = el("pngInput");
const publish = el("publish"), published = el("published");
const id = new URLSearchParams(location.search).get("id");
let selected, version = 0;

el("output").addEventListener("edited", event => {
  original = event.detail;
  note.hidden = !selected || selected.text === original.text;
  placement.value = "";
  position = "";
});
function resetSelection() {
  version++;
  document.dispatchEvent(new Event("template-local"));
  selected = null;
  note.hidden = true;
  original = null;
  publish.disabled = true;
  published.removeAttribute("href");
  published.textContent = "";
  invalidate();
  el("output").hidden = true;
  message("");
}
onRestore(text => {
  resetSelection();
  upload.value = png.value = "";
  openTemplate(text);
});
upload.onchange = png.onchange = async event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  resetSelection();
  const token = version;
  (input === upload ? png : upload).value = "";
  try {
    if (input === png) {
      const { importPng } = await import("./editor.js");
      const template = await importPng(file);
      if (token !== version) return;
      const text = JSON.stringify(template);
      openTemplate(text, template);
      saveDraft(text);
      return;
    }
    if (file.size > LIMIT) throw Error("アップロード上限は1.5 MBです");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    if (token !== version) return;
    openTemplate(text);
    selected = { text, key: crypto.randomUUID() };
    publish.disabled = false;
  } catch (err) {
    if (token === version) message(err.message);
  }
};
el("neutral").onchange = () => {
  if (!selected) return;
  selected = { text: selected.text, key: crypto.randomUUID() };
  published.removeAttribute("href");
  published.textContent = "";
  publish.disabled = false;
};
publish.onclick = async () => {
  const entry = selected;
  if (!entry) return;
  publish.disabled = true;
  el("neutral").disabled = true;
  try {
    let text = entry.text;
    if (el("neutral").checked) {
      const { neutralSource } = await import("./neutral.js");
      text = await neutralSource(text);
    }
    if (selected !== entry) return;
    const url = await submitTemplate(text, entry.key, true);
    if (selected === entry) {
      published.href = url;
      published.textContent = "公開したテンプレート";
    }
    await loadCatalog();
  } catch (err) {
    if (entry === selected) {
      publish.disabled = false;
      message(err.message);
    }
  } finally {
    el("neutral").disabled = false;
  }
};

async function loadTemplate() {
  if (!id) return;
  if (!/^[A-Za-z0-9_-]{16}$/.test(id)) throw Error("テンプレートが見つかりません");
  const response = await fetch("/api/templates/" + id);
  if (!response.ok) throw Error("テンプレートが見つかりません");
  const flag = response.headers.get("X-Template-Official");
  const text = await response.text();
  const image = version === 0 ? openTemplate(text).image.dataUrl : null;
  return { image, official: flag === "1" ? true : flag === "0" ? false : undefined };
}
const opened = loadTemplate().catch(err => { if (!version) message(err.message); });
initCatalog(opened);
import("./moderation.js")
  .then(({ mountModeration }) => mountModeration(el("moderation"), id, opened))
  .catch(() => { el("moderation").textContent = "投稿管理を読み込めません"; });
