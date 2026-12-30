// Share only the calculator fields, not the page's query or unrelated controls.
export function formConditions(id, fields) {
  const params = new URLSearchParams({ calc: id });
  for (const field of fields) params.set(field.id, field.value);
  return params;
}

export function restoreConditions(id, fields, params) {
  if (params.get("calc") !== id || params.getAll("calc").length !== 1) return false;
  // Validate the whole snapshot before replacing any part of the current draft.
  for (const field of fields) {
    const values = params.getAll(field.id);
    if (values.length !== 1) return false;
    const copy = field.cloneNode(true);
    copy.value = values[0];
    if (copy.value !== values[0] || copy.selectedIndex === -1) return false;
  }
  for (const field of fields) field.value = params.get(field.id);
  return true;
}

function revealResult(result) {
  if (!window.matchMedia("(max-width: 54rem)").matches) return;
  const view = window.visualViewport;
  const top = Math.max(view?.offsetTop ?? 0, document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0);
  const bottom = view ? view.offsetTop + view.height : window.innerHeight;
  // The first row can be the input coordinates, not the answer.
  const answer = result.querySelector(
    "#requiredPx, #bendLocal, #tileCoord, #outFinish, .box:not([hidden]) > [id^=outputCoord]",
  ).getBoundingClientRect();
  if (answer.top < top || answer.bottom > bottom) {
    const start = result.getBoundingClientRect().top - top;
    window.scrollBy({ top: Math.max(start, answer.bottom - bottom) });
  }
}

export function setupCalculator(form, prefix, calculate, conditions = {}) {
  const { save = formConditions, load = restoreConditions, forget } = conditions;
  const fields = [...form.querySelectorAll(".field input[id], .field select[id]")];
  const key = "wplace:calculator:" + form.id;
  const result = document.getElementById("result");
  const actions = document.createElement("div");
  actions.className = "form-tools";
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const error = document.createElement("p");
  error.setAttribute("role", "alert");
  error.id = "form-error";
  error.tabIndex = -1;
  const link = document.createElement("input");
  link.readOnly = true;
  link.hidden = true;
  link.setAttribute("aria-label", "共有URL");
  const snapshot = (draft, changed) => save(form.id, fields, draft, changed);
  const hasShareHash = () => location.hash.startsWith("#calc=");
  let calculated;
  // A broken share still needs a draft restore when history leaves it.
  let onShare = false;
  let activeShare;

  function button(label, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = label;
    btn.addEventListener("click", onClick);
    actions.append(btn);
  }

  button("共有URLをコピー", async () => {
    const url = new URL(location.href);
    url.search = "";
    try {
      url.hash = calculated ?? snapshot();
    } catch (err) {
      error.textContent = prefix + err.message;
      error.focus();
      return;
    }
    link.value = url.href;
    link.hidden = false;
    try {
      await navigator.clipboard.writeText(url.href);
      if (link.value === url.href) status.textContent = "共有URLをコピーしました。";
    } catch {
      if (link.value !== url.href) return;
      status.textContent = "下の共有URLを選択してコピーしてください。";
      link.focus();
      link.select();
    }
  });

  function resetInputs() {
    form.reset();
    for (const field of fields) forget?.(field);
    invalidate();
  }

  button("入力をクリア", () => {
    resetInputs();
    detachShare();
    try {
      localStorage.removeItem(key);
    } catch {
      status.textContent = "この端末の保存内容を削除できませんでした。";
    }
    fields[0].focus();
  });
  actions.append(error, status, link);

  function invalidate() {
    result.hidden = true;
    if (calculated) {
      for (const output of result.querySelectorAll("pre")) output.textContent = "";
      for (const anchor of result.querySelectorAll("a[href]")) anchor.removeAttribute("href");
    }
    calculated = null;
    status.textContent = error.textContent = link.value = "";
    link.hidden = true;
    for (const field of fields) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-errormessage");
    }
    if (!actions.isConnected) form.append(actions);
  }

  function detachShare() {
    onShare = false;
    activeShare = null;
    if (hasShareHash()) {
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  }

  function edit(event) {
    if (!fields.includes(event.target)) return;
    invalidate();
    detachShare();
    try {
      const changed = event.type === "change" ? event.target : null;
      const draft = snapshot(true, changed);
      localStorage.setItem(key, draft.toString());
    } catch {
      status.textContent = "この端末では入力内容を保存できません。";
    }
  }

  function syncShare(extra) {
    // Only replace a replayed calculation when a choice outside the fields changed.
    if (!extra || activeShare?.hash !== location.hash) return;
    const { params, lastRun } = activeShare;
    if (params.get("run") !== "1" || fields.some(field => field.value !== params.get(field.id))) return;
    if (Object.keys(extra).every(name => lastRun?.get(name) === calculated.get(name))) return;
    const url = new URL(location.href);
    url.hash = calculated;
    history.replaceState(history.state, "", url.href);
    activeShare = { hash: url.hash, params: calculated, lastRun: calculated };
  }

  function run(replay) {
    invalidate();
    const invalid = fields.find(field => !field.validity.valid);
    if (invalid) {
      error.textContent = invalid.labels[0].textContent + ": " + invalid.validationMessage;
      invalid.setAttribute("aria-invalid", "true");
      invalid.setAttribute("aria-errormessage", error.id);
      if (!replay) invalid.focus();
      return;
    }
    try {
      const extra = calculate(replay);
      calculated = snapshot();
      calculated.set("run", "1");
      for (const [name, value] of Object.entries(extra ?? {})) calculated.set(name, value);
      if (!replay) syncShare(extra);
      result.hidden = false;
    } catch (err) {
      error.textContent = prefix + err.message;
      if (!replay) error.focus();
      return;
    }
    if (!replay) revealResult(result);
  }

  function restore(targets = fields) {
    const shared = hasShareHash();
    const wasOnShare = onShare;
    const hadSharedInputs = !!activeShare;
    onShare = shared;
    activeShare = null;
    let params;
    if (shared) {
      params = new URLSearchParams(location.hash.slice(1));
    } else {
      try {
        params = new URLSearchParams(localStorage.getItem(key) ?? "");
      } catch {
        params = null;
      }
    }
    const loaded = params && load(form.id, targets, params);
    if (targets.some((field, i) => field !== fields[i])) {
      invalidate();
      detachShare();
      return;
    }
    if (!loaded) {
      if (hadSharedInputs) resetInputs();
      else if (shared || wasOnShare) invalidate();
      if (shared) error.textContent = "共有URLの計算条件を復元できませんでした。";
      return;
    }
    if (shared && params.get("run") === "1") run(params);
    else invalidate();
    if (shared) activeShare = { hash: location.hash, params, lastRun: calculated };
    if (!error.textContent) status.textContent = shared
      ? "共有URLから計算条件を復元しました。"
      : "この端末に保存した入力内容を復元しました。";
  }

  form.noValidate = true;
  form.addEventListener("input", edit);
  form.addEventListener("change", edit);
  form.addEventListener("submit", event => {
    event.preventDefault();
    run();
  });
  window.addEventListener("hashchange", () => {
    if (onShare || hasShareHash()) restore();
  });
  // Validate the full snapshot, but restore into a stand-in for any field
  // edited before the module loaded. Never replay a mixed set of inputs.
  restore(fields.map(field => {
    const initial = field.options
      ? ([...field.options].find(option => option.defaultSelected) ?? field.options[0]).value
      : field.defaultValue;
    return field.validity.badInput || field.value !== initial ? field.cloneNode(true) : field;
  }));
}
