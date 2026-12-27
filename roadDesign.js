import "./menu.js";
import { palette } from "./palette.js";
import { show, message, invalidate } from "./template-view.js";
const form = document.getElementById("road");
const submit = form.querySelector('button[type="submit"]');
const output = document.getElementById("output");
let active;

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
  active?.terminate();
  active = undefined;
  submit.disabled = false;
}

function clear(status = "") {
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
form.addEventListener("invalid", () => clear(), true);
form.addEventListener("reset", () => queueMicrotask(refresh));

import("./design-settings.js").then(({ setupDesign }) => setupDesign(form, readRoadParams));

form.onsubmit = (event) => {
  event.preventDefault();
  clear("作図中…");
  submit.disabled = true;
  const failed = "作図できませんでした。ページを再読み込みしてください。";
  try {
    const worker = new Worker(new URL('./road-worker.js', import.meta.url), {type:'module'});
    active = worker;
    worker.onerror = worker.onmessageerror = () => {
      if (active === worker) clear(failed);
    };
    worker.onmessage = ({ data }) => {
      if (active !== worker) return;
      if (data?.error) return clear(data.error);
      stop();
      try {
        const { text, template } = data;
        show(text, template);
        if (matchMedia("(max-width: 54rem)").matches)
          output.scrollIntoView({ block: "nearest" });
      } catch {
        clear(failed);
      }
    };
    worker.postMessage(readRoadParams());
  } catch {
    clear(failed);
  }
};
