import "./menu.js";
import { palette } from "./palette.js";
import { show, message, invalidate, readingTemplate } from "./template-view.js";
import { draftSnapshot, onRestore, saveDraft } from "./studio.js";
const form = document.getElementById("road");
const submit = form.querySelector('button[type="submit"]');
const output = document.getElementById("output");
let active, validated;
let independentImage = false;
output.addEventListener("edited", () => { independentImage = true; });

for (const [name, selected] of [
  ["color", "Yellow"],
  ["edgeColor", "Gold"],
]) {
  const select = form.elements[name];
  for (const [label, value] of Object.entries(palette))
    select.add(new Option(label, value, label === selected, label === selected));
}

function fields() {
  const kind = form.elements.kind.value;
  const path = kind === "polyline";
  const corner = form.elements.corner.value;
  const junction = ["roundabout", "cloverleaf", "trumpet"].includes(kind);
  for (const [id, visible] of [
    ["centerFields", junction || kind === "circle" || kind === "arc"],
    ["spiralFields", kind === "clothoid" || kind === "line"],
    ["angles", kind === "arc"],
    ["pathFields", path],
    ["junctionFields", junction],
  ]) {
    const group = document.getElementById(id);
    group.disabled = group.hidden = !visible;
  }
  for (const [id, visible] of [
    ["intersection", kind === "clothoid"],
    ["length", kind === "clothoid" || (path && corner === "clothoid")],
    ["radius", kind !== "line" && !(path && corner === "sharp")],
    ["spacing", !junction],
    ["arms", kind === "roundabout"],
  ]) {
    const input = document.getElementById(id);
    input.closest(".field").hidden = input.disabled = !visible;
  }
  document.getElementById("cornerNote").hidden = corner === "sharp";
  for (const select of [form.elements.color, form.elements.edgeColor])
    select.style.setProperty("--swatch", select.value);
}

export function readRoadParams() {
  const p = Object.fromEntries(new FormData(form));
  for (const k of [
    "radius", "length", "startAngle", "endAngle", "width", "edge",
    "overlap", "spacing", "armLength", "rotation", "arms",
  ])
    if (k in p) p[k] = Number(p[k]);
  if ("points" in p)
    p.points = p.points.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return p;
}

function stop() {
  active?.cancel();
  if (active && !active.validationOnly) readingTemplate(false);
  active = undefined;
  submit.disabled = false;
}

function clear(keepEdits = false) {
  cancelRestore();
  validated = undefined;
  stop();
  message("");
  if (keepEdits && independentImage) return;
  independentImage = false;
  invalidate();
  output.hidden = true;
  document.getElementById("preview").removeAttribute("src");
}

function refresh() {
  fields();
  clear();
}
fields();
form.addEventListener("input", refresh);
form.addEventListener("change", refresh);

const cancelRestore = onRestore(async (text, isCurrent, signal) => {
  stop();
  message("");
  readingTemplate(true);
  const release = () => readingTemplate(false);
  signal.addEventListener("abort", release, { once: true });
  try {
    const [{ parseTemplate }, { countPainted }] = await Promise.all([
      import("./template.js"), import("./editor-png.js"),
    ]);
    if (!isCurrent()) return false;
    const template = parseTemplate(text);
    const paintedPx = await countPainted(template, signal);
    if (!isCurrent()) return false;
    show(text, template, true, paintedPx);
    independentImage = true;
    return true;
  } finally {
    // Aborting releases synchronously; a new job may already hold the lock.
    if (!signal.aborted) release();
  }
});

// Validation runs off the main thread and never replaces an edited preview.
function generate(params, validationOnly) {
  const signature = JSON.stringify(params);
  if (validationOnly && signature === validated) return true;
  if (active) {
    if (active.signature === signature && (validationOnly || !active.validationOnly)) return active.done;
    stop();
  }
  if (!validationOnly) {
    // Keep the current image and its history until a replacement is ready.
    cancelRestore();
    readingTemplate(true);
  }
  const before = validationOnly ? undefined : draftSnapshot();
  message("作図中…");
  submit.disabled = true;
  const failed = "作図できませんでした。ページを再読み込みしてください。";
  const job = active = { signature, validationOnly };
  job.done = new Promise(resolve => {
    let worker;
    job.cancel = () => {
      worker?.terminate();
      resolve(false);
    };
    const finish = (data) => {
      if (active !== job) return;
      worker?.terminate();
      active = undefined;
      if (!validationOnly) readingTemplate(false);
      submit.disabled = false;
      let error = data?.error;
      if (!error) {
        try {
          if (!validationOnly) {
            show(data.text, data.template, true, data.paintedPx);
            independentImage = false;
            saveDraft(data.text, before);
            if (matchMedia("(max-width: 54rem)").matches)
              output.scrollIntoView({ block: "nearest" });
          }
          validated = signature;
        } catch { error = failed; }
      }
      message(error || "");
      resolve(!error);
    };
    try {
      worker = new Worker(new URL('./road-worker.js', import.meta.url), {type:'module'});
      worker.onerror = worker.onmessageerror = () => finish({ error: failed });
      worker.onmessage = ({ data }) => finish(data);
      worker.postMessage({ params, validationOnly });
    } catch { finish({ error: failed }); }
  });
  return job.done;
}
// Only a shared URL can supply the intended shape before settings arrive.
// With no share, edits belong to the visible shape, not the last saved one.
const earlyEdits = new Map();
let earlyKind = location.hash.startsWith("#road=") ? "" : form.elements.kind.value;
function remember({ target }) {
  if (target === form.elements.kind) earlyKind = target.value;
  const edits = earlyEdits.get(earlyKind) || new Map();
  earlyEdits.delete(earlyKind);
  earlyEdits.set(earlyKind, edits);
  if (target !== form.elements.kind) edits.set(target, target.value);
}
function rememberDrawing() {
  // A submitted drawing commits even the untouched defaults in its preview.
  earlyKind = form.elements.kind.value;
  earlyEdits.delete("");
  earlyEdits.delete(earlyKind);
  const edits = new Map();
  for (const field of form.elements)
    if (field.name && field.name !== "kind" && field.matches(":enabled")) edits.set(field, field.value);
  earlyEdits.set(earlyKind, edits);
}
form.addEventListener("input", remember);
form.addEventListener("submit", rememberDrawing);
async function loadSettings() {
  let settings;
  try {
    settings = await import("./design-settings.js");
  } catch {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "retry-settings";
    button.textContent = "作図設定を再読み込み";
    function retry() {
      window.removeEventListener("online", retry);
      button.remove();
      loadSettings();
    }
    button.onclick = retry;
    form.append(button);
    window.addEventListener("online", retry);
    return;
  }
  form.removeEventListener("input", remember);
  form.removeEventListener("submit", rememberDrawing);
  settings.setupDesign(form, {
    readRoadParams, fields, earlyEdits, clear,
    validate: params => generate(params, true),
  });
  earlyEdits.clear();
}
loadSettings();

form.onsubmit = (event) => {
  event.preventDefault();
  generate(readRoadParams(), false);
};
