const road = document.getElementById("road");
if (road) {
  // The form module populates its color options and event handlers synchronously.
  queueMicrotask(() => import("./design-settings.js").then(m => m.setupDesign(road)));
}
const output = document.getElementById("output");
const panel = document.createElement("details");
panel.className = "details studio";
const summary = document.createElement("summary");
summary.textContent = "編集・集計";
const body = document.createElement("div");
panel.append(summary, body);
output.append(panel);
let current, dispose, generation = 0;

export function resetEditor() {
  generation++;
  dispose?.();
  current = dispose = undefined;
  panel.open = false;
  panel.hidden = true;
  body.replaceChildren();
}

export function attachEditor(template, apply) {
  current = { template, apply };
  panel.hidden = false;
}

panel.ontoggle = async () => {
  if (!current) return;
  if (!panel.open) {
    summary.scrollIntoView({ block: "nearest" });
    return;
  }
  if (dispose) {
    output.scrollIntoView({ block: "start" });
    return;
  }
  const token = ++generation;
  const styles = document.getElementById("editor-style");
  styles.rel = "stylesheet";
  styles.media = "all";
  try {
    const { mountEditor } = await import("./editor.js");
    if (generation !== token) return;
    dispose = mountEditor(body, current.template, next => {
      if (generation === token) current.apply(next);
    });
    if (panel.open) output.scrollIntoView({ block: "start" });
  } catch (err) {
    if (generation === token) body.textContent = err.message;
  }
};

const key = road ? "rc:roadDraft" : "rc:templateDraft";
const drafts = document.createElement("div");
drafts.className = "draft-actions";
drafts.hidden = true;
const restore = document.createElement("button");
restore.type = "button";
restore.textContent = "下書きを復元";
const remove = document.createElement("button");
remove.type = "button";
remove.textContent = "下書きを削除";
const status = document.createElement("span");
status.setAttribute("role", "status");
drafts.append(status, restore, remove);
document.querySelector(".app-main .container").before(drafts);
try { drafts.hidden = !localStorage.getItem(key); } catch { /* Local storage is optional. */ }
remove.onclick = () => {
  try {
    localStorage.removeItem(key);
    drafts.hidden = true;
  } catch { status.textContent = "下書きを削除できません"; }
};

export function saveDraft(text) {
  drafts.hidden = false;
  try {
    localStorage.setItem(key, text);
    status.textContent = "この端末に自動保存しました";
  } catch { status.textContent = "下書きを保存できません"; }
}

export function onRestore(callback) {
  restore.onclick = async () => {
    try {
      const text = localStorage.getItem(key);
      if (!text) throw Error("下書きが見つかりません");
      await callback(text);
      output.scrollIntoView({ block: "nearest" });
    } catch (err) { status.textContent = err.message; }
  };
}
