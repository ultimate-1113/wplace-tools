import { prepareDrawing, readDrawing } from "./server/road-spec.js";
import { toPixelCenterURL } from "./world.js";

export function sharedRoadFields(spec) {
  // Older site links contain URLSearchParams, not an HTTP/MCP JSON spec.
  if (!spec.startsWith("v1.")) return new URLSearchParams(spec);
  const params = readDrawing(spec);
  const url = ({ x, y }) => toPixelCenterURL(x, y);
  if (params.points) params.points = params.points.map(url).join("\n");
  for (const key of ["center", "start", "intersection", "end"])
    if (params[key]) params[key] = url(params[key]);
  return new URLSearchParams(params);
}

export function setupDesign(form, { readRoadParams, validate, fields, earlyEdits, clear }) {
  const key = "rc:roadParams";
  const controls = [...form.querySelectorAll("input[name],textarea[name],select[name]")];
  const message = document.getElementById("message");
  const panel = document.createElement("div");
  panel.className = "actions design-settings";
  const link = document.createElement("input");
  link.type = "url";
  link.readOnly = link.hidden = true;
  link.setAttribute("aria-label", "作図条件の共有URL");
  const share = document.createElement("button");
  share.type = "button";
  share.textContent = "作図条件を共有";
  const reset = document.createElement("button");
  reset.type = "button";
  reset.textContent = "入力をリセット";
  panel.append(share, reset, link);
  form.append(panel);
  let token = 0, sharedForm;
  const clearLink = (hash = "") => {
    token++;
    link.hidden = true;
    if (hash || location.hash.startsWith("#road="))
      history.replaceState(history.state, "", location.pathname + location.search + hash);
  };
  const kind = form.elements.kind;
  const draftKey = value => key + ":" + value;
  function apply(params, reset) {
    const values = new Map();
    if (!params.has("kind")) throw Error();
    for (const control of controls) {
      const value = params.get(control.name);
      if (value === null) continue;
      if (control instanceof HTMLSelectElement &&
          !Array.from(control.options).some(option => option.value === value)) throw Error();
      values.set(control, value);
    }
    if (reset) form.reset();
    for (const [control, value] of values) control.value = value;
  }
  // Keep independent settings for each shape. Save only the active fields,
  // especially when a long list of waypoints is present in a hidden textarea.
  const openedShare = () => sharedForm?.params.get("kind") === kind.value;
  function loadKind() {
    try {
      if (openedShare()) return apply(sharedForm.params, false);
      const old = localStorage.getItem(draftKey(kind.value));
      if (old) apply(new URLSearchParams(old), false);
    } catch { /* Invalid or unavailable local storage. */ }
  }
  kind.addEventListener("input", loadKind);
  const save = switched => {
    // Switching away and back is not an edit to the local copy.
    if (switched && openedShare()) return clearLink(sharedForm.hash);
    clearLink();
    if (openedShare()) sharedForm = undefined;
    try {
      localStorage.setItem(draftKey(kind.value), new URLSearchParams(new FormData(form)).toString());
      if (localStorage.getItem(key) !== kind.value) localStorage.setItem(key, kind.value);
    } catch { /* optional */ }
  };
  reset.onclick = () => {
    sharedForm = undefined;
    form.reset();
    fields();
    clear();
    clearLink();
    try {
      localStorage.removeItem(key);
      for (const option of kind.options) localStorage.removeItem(draftKey(option.value));
    } catch { /* optional */ }
  };
  share.onclick = async () => {
    if (!form.reportValidity()) return;
    const request = ++token;
    share.disabled = true;
    link.hidden = true;
    link.value = "";
    try {
      const params = readRoadParams();
      const { spec } = prepareDrawing(params);
      if (!await validate(params) || token !== request) return;
      link.value = location.origin + location.pathname + "#road=" + spec;
      link.hidden = false;
      link.select();
    } catch (err) {
      message.textContent = err.message;
    } finally {
      share.disabled = false;
    }
  };
  function restore(initial) {
    const shared = location.hash.startsWith("#road=");
    if (!initial && !shared && !sharedForm) return;
    token++;
    try {
      // Local drafts keep the exact input, including incomplete URLs.
      const saved = shared ? "" : localStorage.getItem(key) || "";
      // Older versions stored the entire active form under the root key.
      const params = shared ? sharedRoadFields(location.hash.slice(6))
        : new URLSearchParams(saved.includes("=") ? saved : localStorage.getItem(draftKey(saved)) || "");
      apply(params, !initial);
      fields();
      sharedForm = shared ? { params: new URLSearchParams(new FormData(form)), hash: location.hash } : undefined;
      if (saved.includes("=")) save();
    } catch {
      if (shared) {
        clearLink(openedShare() ? sharedForm.hash : "");
        message.textContent = "作図条件を確認してください";
        return;
      }
      // Leaving a share must also work with missing, invalid or denied storage.
      sharedForm = undefined;
      if (initial) return;
      form.reset();
      fields();
    }
    link.hidden = true;
    if (!initial) clear(true);
  }
  // Replay each shape once, ending on the last selection.
  if (earlyEdits.size) form.reset();
  restore(true);
  for (const [shape, edits] of earlyEdits) {
    if (shape) {
      if (kind.value !== shape) form.reset();
      kind.value = shape;
      loadKind();
    }
    for (const [control, value] of edits) control.value = value;
    fields();
    save(!edits.size);
  }
  form.addEventListener("input", event => save(event.target === kind));
  window.addEventListener("hashchange", event => {
    if (event.newURL === location.href) restore(false);
  });
}
