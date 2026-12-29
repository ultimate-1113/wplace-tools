import { attachEditor, resetEditor, positionEditor, pauseEditor, saveDraft } from "./studio.js";
let source, objectUrl, key, pending, copied;
let busy = false, invalid = false, reading = false, selection = 0;
const el = (id) => document.getElementById(id);
const share = el("share"), shared = el("shared"), placement = el("placement");
function syncLinks() {
  const ready = objectUrl && !busy && !invalid && !reading;
  if (ready) el("download").href = objectUrl;
  else el("download").removeAttribute("href");
  if (placement) placement.disabled = busy || reading;
  shared.hidden = !ready;
  share.disabled = !ready || pending === key;
}
export function readingTemplate(value) {
  if (value) selection++;
  reading = value;
  pauseEditor(reading || invalid);
  syncLinks();
}
export function invalidPlacement(value) {
  invalid = value;
  pauseEditor(reading || invalid);
  syncLinks();
}
export function message(value) {
  copied = undefined;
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
  clearShared();
  syncLinks();
}
function clearShared() {
  shared.removeAttribute("href");
  shared.textContent = "";
  share.textContent = "共有リンクを発行";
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
  if (!updateImage) saveDraft(text);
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
const revoked = new Set();
document.addEventListener("template-moderated", ({ detail }) => {
  if (detail?.action !== "hide" && detail?.action !== "delete") return;
  revoked.add(detail.id);
  if (shared.href && new URL(shared.href).searchParams.get("id") === detail.id) {
    if (copied === shared.href) message("");
    clearShared();
  }
  for (const result of document.querySelectorAll("[data-submission-id]")) {
    if (result.dataset.submissionId === detail.id) result.remove();
  }
});

// A completed POST belongs to its original work, never to the new copy button.
function previousResult(text, url, error) {
  const result = document.createElement("p");
  result.setAttribute("role", "status");
  const name = document.createElement("bdi");
  name.translate = false;
  name.textContent = JSON.parse(text).name;
  result.append(name, " ");
  if (url) {
    const link = document.createElement("a");
    link.href = url;
    link.textContent = link.href;
    result.dataset.submissionId = new URL(link.href).searchParams.get("id");
    result.append(link);
  } else result.append(error);
  el("message").after(result);
}

export async function submitTemplate(source, current, listed, isCurrent) {
  const { submissionHeaders } = await import("./moderation.js");
  if (!isCurrent()) return;
  const headers = await submissionHeaders(listed);
  if (!isCurrent()) return;
  try {
    const r = await fetch(listed ? "/api/templates?listed=1" : "/api/templates", {
      method: "POST",
      headers: { ...headers, "Idempotency-Key": current },
      body: source,
    });
    const data = await r.json();
    if (!r.ok) throw Error(data.error);
    if (revoked.has(data.id ?? new URL(data.url, location.href).searchParams.get("id")))
      throw Error("共有IDまたは再送キーを使用できません");
    if (!isCurrent()) previousResult(source, data.url);
    return data.url;
  } catch (err) {
    if (!isCurrent()) previousResult(source, null, err.message);
    else throw err;
  }
}
share.onclick = async () => {
  const current = key;
  if (!current || share.disabled) return;
  const token = selection;
  const isCurrent = () => current === key && token === selection && !reading && !busy && !invalid;
  if (shared.href) {
    const url = shared.href;
    try {
      await navigator.clipboard.writeText(url);
      if (isCurrent() && shared.href === url) {
        message("共有URLをコピーしました。");
        copied = url;
      }
    } catch {
      if (!isCurrent() || shared.href !== url) return;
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
    const url = await submitTemplate(source, current, false, isCurrent);
    if (!url || !isCurrent()) return;
    shared.href = url;
    shared.textContent = shared.href;
    share.textContent = "共有URLをコピー";
  } catch (e) {
    if (isCurrent()) message(e.message);
  } finally {
    if (current === key) {
      pending = undefined;
      syncLinks();
    }
  }
};
