export function setupDesign(form) {
  const key = "rc:roadParams";
  const controls = [...form.querySelectorAll("input[name],textarea[name],select[name]")];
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
    link.value = location.origin + location.pathname + "#road=" + snapshot();
    link.hidden = false;
    link.select();
  };
  function restore() {
    let saved = location.hash.startsWith("#road=") ? location.hash.slice(6) : "";
    try { saved ||= localStorage.getItem(key); } catch { /* optional */ }
    if (!saved) return;
    const params = new URLSearchParams(saved);
    if (!params.has("kind")) return;
    form.reset();
    for (const control of controls) {
      if (!params.has(control.name)) continue;
      const value = params.get(control.name);
      if (control instanceof HTMLSelectElement &&
          !Array.from(control.options).some(option => option.value === value)) continue;
      control.value = value;
    }
    form.dispatchEvent(new Event("change"));
    link.hidden = true;
  }
  restore();
  form.addEventListener("input", save);
  window.addEventListener("hashchange", restore);
}
