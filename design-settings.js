import { prepareDrawing, readDrawing } from "./server/road-spec.js";
import { toPixelCenterURL } from "./utils.js";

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

export function setupDesign(form, readRoadParams) {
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
  const clearLink = () => {
    link.hidden = true;
    if (location.hash.startsWith("#road=")) history.replaceState(null, "", location.pathname);
  };
  const snapshot = () => new URLSearchParams(new FormData(form));
  const save = () => {
    clearLink();
    try { localStorage.setItem(key, snapshot().toString()); } catch { /* optional */ }
  };
  reset.onclick = () => {
    form.reset();
    clearLink();
    try { localStorage.removeItem(key); } catch { /* optional */ }
  };
  share.onclick = () => {
    if (!form.reportValidity()) return;
    try {
      const { spec } = prepareDrawing(readRoadParams());
      link.value = location.origin + location.pathname + "#road=" + spec;
      link.hidden = false;
      link.select();
    } catch (err) {
      link.hidden = true;
      message.textContent = err.message;
    }
  };
  function restore() {
    const shared = location.hash.startsWith("#road=");
    const values = new Map();
    try {
      // Local drafts keep the exact input, including incomplete URLs.
      const params = shared ? sharedRoadFields(location.hash.slice(6))
        : new URLSearchParams(localStorage.getItem(key) || "");
      if (!params.has("kind")) throw Error();
      for (const control of controls) {
        const value = params.get(control.name);
        if (value === null) continue;
        if (control instanceof HTMLSelectElement &&
            !Array.from(control.options).some(option => option.value === value)) throw Error();
        values.set(control, value);
      }
    } catch {
      if (shared) {
        link.hidden = true;
        message.textContent = "作図条件を確認してください";
      }
      return;
    }
    form.reset();
    for (const [control, value] of values) control.value = value;
    form.dispatchEvent(new Event("change"));
    link.hidden = true;
  }
  restore();
  form.addEventListener("input", save);
  window.addEventListener("hashchange", restore);
}
