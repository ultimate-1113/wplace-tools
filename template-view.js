import { attachEditor, resetEditor, positionEditor, pauseEditor, saveDraft } from "./studio.js";
let source, objectUrl, key, pending;
let busy = false, invalid = false;
const el = (id) => document.getElementById(id);
const share = el("share"), shared = el("shared"), placement = el("placement");
function syncLinks() {
  const ready = objectUrl && !busy && !invalid;
  if (ready) el("download").href = objectUrl;
  else el("download").removeAttribute("href");
  if (placement) placement.disabled = busy;
  shared.hidden = !ready;
  share.disabled = !ready || pending === key;
}
export function invalidPlacement(value) {
  invalid = value;
  pauseEditor(value);
  syncLinks();
}
export function message(value) {
  el("message").textContent = value;
}
export function invalidate() {
  resetEditor();
  busy = invalid = false;
  resetLinks();
}
function resetLinks() {
  key = source = pending = undefined;
  URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
  shared.removeAttribute("href");
  shared.textContent = "";
  share.textContent = "共有リンクを発行";
  syncLinks();
}
export function show(text, template, updateImage = true, paintedPx) {
  if (!updateImage && positionEditor(template)) {
    resetLinks();
    render(text, template, false);
    saveDraft(text);
    return;
  }
  invalidate();
  render(text, template, updateImage, paintedPx);
  if (el("road") || !updateImage) saveDraft(text);
  attachEditor(template, (next, stats) => {
    const updated = JSON.stringify(next);
    resetLinks();
    render(updated, next, true, stats.total);
    saveDraft(updated);
    el("output").dispatchEvent(new CustomEvent("edited", { detail: { text: updated, template: next } }));
  }, value => {
    busy = value;
    syncLinks();
  });
}
function render(text, template, updateImage, paintedPx) {
  source = text;
  key = crypto.randomUUID();
  objectUrl = URL.createObjectURL(
    new Blob([text], { type: "application/json" }),
  );
  if (updateImage) el("preview").src = template.image.dataUrl;
  const count = el("painted");
  if (count) {
    count.hidden = paintedPx == null;
    count.value = paintedPx == null ? "" : paintedPx.toLocaleString() + " px";
  }
  el("output").hidden = false;
  syncLinks();
  message("");
}
export async function submitTemplate(source, current, listed = false) {
  const { submissionHeaders } = await import("./moderation.js");
  const headers = await submissionHeaders(listed);
  const r = await fetch(listed ? "/api/templates?listed=1" : "/api/templates", {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": current },
    body: source,
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data.url;
}
share.onclick = async () => {
  const current = key;
  if (!current || share.disabled) return;
  if (shared.href) {
    try {
      await navigator.clipboard.writeText(shared.href);
      if (current === key) message("共有URLをコピーしました。");
    } catch {
      if (current !== key) return;
      const range = document.createRange();
      range.selectNodeContents(shared);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      shared.focus();
    }
    return;
  }
  pending = key;
  syncLinks();
  try {
    const url = await submitTemplate(source, current);
    if (current !== key) return;
    shared.href = url;
    shared.textContent = shared.href;
    share.textContent = "共有URLをコピー";
  } catch (e) {
    if (current === key) message(e.message);
  } finally {
    if (current === key) {
      pending = undefined;
      syncLinks();
    }
  }
};
