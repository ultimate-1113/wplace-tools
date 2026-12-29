import "./menu.js";
import { palette } from "./palette.js";
import { show, message, invalidate } from "./template-view.js";
import { draftSnapshot, onRestore, saveDraft } from "./studio.js";
const form = document.getElementById("road");
const submit = form.querySelector('button[type="submit"]');
const output = document.getElementById("output");
let active, validated;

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
  active = undefined;
  submit.disabled = false;
}

function clear(status = "") {
  cancelRestore();
  validated = undefined;
  stop();
  invalidate();
  output.hidden = true;
  document.getElementById("preview").removeAttribute("src");
  message(status);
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
  const [{ parseTemplate }, { countPainted }] = await Promise.all([
    import("./template.js"), import("./editor-png.js"),
  ]);
  if (!isCurrent()) return false;
  const template = parseTemplate(text);
  const paintedPx = await countPainted(template, signal);
  if (!isCurrent()) return false;
  show(text, template, true, paintedPx);
  return true;
});

// Validation runs off the main thread and never replaces an edited preview.
function generate(params, validationOnly) {
  const signature = JSON.stringify(params);
  if (validationOnly && signature === validated) return true;
  if (active) return active.done;
  if (!validationOnly) clear();
  const before = validationOnly ? undefined : draftSnapshot();
  message("作図中…");
  submit.disabled = true;
  const failed = "作図できませんでした。ページを再読み込みしてください。";
  const job = active = {};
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
      submit.disabled = false;
      let error = data?.error;
      if (!error) {
        try {
          if (!validationOnly) {
            show(data.text, data.template, true, data.paintedPx);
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
// Until the settings module arrives, retain only explicit edits, not the
// placeholder defaults. An empty shape means the initially opened settings.
const earlyEdits = new Map();
let earlyKind = "";
function remember({ target }) {
  if (target === form.elements.kind) earlyKind = target.value;
  const edits = earlyEdits.get(earlyKind) || new Map();
  earlyEdits.delete(earlyKind);
  earlyEdits.set(earlyKind, edits);
  if (target !== form.elements.kind) edits.set(target, target.value);
}
form.addEventListener("input", remember);
import("./design-settings.js").then(({ setupDesign }) => {
  form.removeEventListener("input", remember);
  setupDesign(form, readRoadParams, params => generate(params, true), fields, earlyEdits);
  earlyEdits.clear();
  form.addEventListener("reset", () => queueMicrotask(refresh));
});

form.onsubmit = (event) => {
  event.preventDefault();
  generate(readRoadParams(), false);
};
