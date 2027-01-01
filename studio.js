const road = document.getElementById("road");
const output = document.getElementById("output");
const panel = document.createElement("details");
panel.className = "details studio";
const summary = document.createElement("summary");
summary.textContent = "編集・集計";
const body = document.createElement("div");
panel.append(summary, body);
output.append(panel);
let current, editor, generation = 0;

export function resetEditor() {
  generation++;
  editor?.();
  current = editor = undefined;
  panel.inert = false;
  panel.open = false;
  panel.hidden = true;
  body.replaceChildren();
}

export function attachEditor(template, apply, setBusy) {
  let stroke, before;
  current = {
    template, moves: [],
    // A stroke begins before the conversion job. Undo/redo is synchronous.
    onStroke(active) { stroke = active ? draftSnapshot() : undefined; },
    setBusy(active) {
      before = active ? stroke ?? draftSnapshot() : undefined;
      setBusy(active);
    },
    apply(next, stats) { apply(next, stats, before); },
  };
  panel.hidden = false;
}

export function positionEditor(template) {
  if (editor) return editor.move(template);
  if (!current) return false;
  // Keep placement undoable even before the lazy editor is opened. Moves
  // share the PNG; replay them against a single decoded buffer.
  if (current.moves.length === 32) current.template = current.moves.shift();
  current.moves.push(template);
  return true;
}

export function pauseEditor(paused) {
  panel.inert = paused;
}

let stylesReady;
function loadStyles() {
  if (!stylesReady) stylesReady = new Promise((resolve, reject) => {
    // A failed stylesheet needs a new link to trigger another load.
    const previous = document.getElementById("editor-style");
    const link = previous.cloneNode(false);
    link.rel = "stylesheet";
    link.media = "all";
    link.onload = resolve;
    link.onerror = () => {
      stylesReady = undefined;
      reject(Error("編集画面を読み込めません。閉じてもう一度開いてください。"));
    };
    previous.replaceWith(link);
  });
  return stylesReady;
}

panel.ontoggle = async () => {
  if (!current) return;
  if (!panel.open) {
    summary.scrollIntoView({ block: "nearest" });
    return;
  }
  if (editor) {
    output.scrollIntoView({ block: "start" });
    return;
  }
  const token = ++generation;
  try {
    const [{ mountEditor }] = await Promise.all([import("./editor.js"), loadStyles()]);
    if (generation !== token) return;
    body.replaceChildren();
    editor = mountEditor(body, current.template, current.apply, current.setBusy, current.onStroke, current.moves);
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
let knownDraft, restoring, localWrites = 0;
try {
  knownDraft = localStorage.getItem(key);
  drafts.hidden = !knownDraft;
} catch { /* Local storage is optional. */ }
function cancelRestore() {
  restoring?.controller.abort();
  restoring = undefined;
}
function changedElsewhere(text) {
  if (restoring?.text !== text) cancelRestore();
  drafts.hidden = false;
  restore.disabled = !text;
  remove.disabled = true;
  status.textContent = text ? "別のタブで下書きが更新されました" : "別のタブで下書きが削除されました";
}
window.addEventListener("storage", event => {
  if (event.key !== key && event.key !== null) return;
  try {
    const text = localStorage.getItem(key);
    if (text !== knownDraft) changedElsewhere(text);
    else if (remove.disabled && !restoring) {
      drafts.hidden = !text;
      restore.disabled = remove.disabled = false;
      status.textContent = "";
    }
  } catch { /* Storage may have become unavailable. */ }
});
remove.onclick = () => {
  try {
    const text = localStorage.getItem(key);
    if (text !== knownDraft) return changedElsewhere(text);
    localStorage.removeItem(key);
    localWrites++;
    cancelRestore();
    knownDraft = null;
    drafts.hidden = true;
  } catch { status.textContent = "下書きを削除できません"; }
};

export function draftSnapshot() {
  try { return { text: localStorage.getItem(key), localWrites }; }
  catch { return undefined; }
}

export function saveDraft(text, before) {
  drafts.hidden = false;
  cancelRestore();
  try {
    if (before) {
      // A local save or deletion during the job is not a cross-tab conflict.
      const expected = before.localWrites === localWrites ? before.text : knownDraft;
      const current = localStorage.getItem(key);
      if (current !== expected) return changedElsewhere(current);
    }
    localStorage.setItem(key, text);
    localWrites++;
    knownDraft = text;
    restore.disabled = remove.disabled = false;
    status.textContent = "この端末に自動保存しました";
  } catch { status.textContent = "下書きを保存できません"; }
}

export function onRestore(callback) {
  restore.onclick = async () => {
    let request;
    try {
      const text = localStorage.getItem(key);
      if (!text) return changedElsewhere(null);
      if (restoring?.text === text) return;
      cancelRestore();
      request = restoring = { text, controller: new AbortController() };
      if (text !== knownDraft) remove.disabled = true;
      const isCurrent = () => restoring === request && localStorage.getItem(key) === text;
      const shown = await callback(text, isCurrent, request.controller.signal);
      if (shown !== true || !isCurrent()) return;
      knownDraft = text;
      remove.disabled = false;
      status.textContent = "";
      output.scrollIntoView({ block: "nearest" });
    } catch (err) {
      if (!request || (restoring === request && draftSnapshot()?.text === request.text))
        status.textContent = err.message;
    } finally {
      if (restoring === request) restoring = undefined;
    }
  };
  return cancelRestore;
}
