import { attachEditor, resetEditor, onRestore, saveDraft } from "./studio.js";
let source, objectUrl, key;
const el = (id) => document.getElementById(id);
export function message(value) {
  el("message").textContent = value;
}
export function invalidate() {
  resetEditor();
  resetLinks();
}
function resetLinks() {
  key = source = undefined;
  URL.revokeObjectURL(objectUrl);
  el("download").removeAttribute("href");
  el("share").disabled = true;
  el("shared").removeAttribute("href");
  el("shared").textContent = "";
}
export function show(text, template, updateImage = true) {
  invalidate();
  render(text, template, updateImage);
  if (el("road") || !updateImage) saveDraft(text);
  attachEditor(template, next => {
    const updated = JSON.stringify(next);
    resetLinks();
    render(updated, next, true);
    saveDraft(updated);
    el("output").dispatchEvent(new CustomEvent("edited", { detail: { text: updated, template: next } }));
  });
}
if (el("road")) onRestore(async text => {
  const { parseTemplate } = await import("./template.js");
  show(text, parseTemplate(text));
});
function render(text, template, updateImage) {
  source = text;
  key = crypto.randomUUID();
  objectUrl = URL.createObjectURL(
    new Blob([text], { type: "application/json" }),
  );
  el("download").href = objectUrl;
  if (updateImage) el("preview").src = template.image.dataUrl;
  el("output").hidden = false;
  el("share").disabled = false;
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
el("share").onclick = async () => {
  const current = key;
  el("share").disabled = true;
  try {
    const url = await submitTemplate(source, current);
    if (current !== key) return;
    el("shared").href = url;
    el("shared").textContent = el("shared").href;
  } catch (e) {
    if (current === key) message(e.message);
  } finally {
    if (current === key) el("share").disabled = false;
  }
};
