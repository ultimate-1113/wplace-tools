const key = "rc-tools-lang";
const button = document.createElement("button");
button.id = "langBtn";
button.type = "button";
button.lang = "en";
button.textContent = "English";
document.getElementById("menuPanel").append(button);

let restore;
async function toggle(save) {
  button.disabled = true;
  try {
    if (restore) {
      restore();
      restore = undefined;
    } else {
      const { enableEnglish } = await import('./en.js');
      restore = enableEnglish();
    }
    const lang = restore ? "en" : "ja";
    document.documentElement.lang = lang;
    button.lang = restore ? "ja" : "en";
    button.textContent = restore ? "日本語" : "English";
    try {
      if (save) localStorage.setItem(key, lang);
    } catch {
      // The switch still works when storage is blocked.
    }
  } catch (error) {
    console.error(error);
  } finally {
    button.disabled = false;
  }
}

function sync() {
  try {
    const english = localStorage.getItem(key) === "en";
    if (!button.disabled && english !== Boolean(restore)) toggle(false);
  } catch {
    // Keep the current language.
  }
}

button.addEventListener("click", () => toggle(true));
window.addEventListener("pageshow", event => {
  if (event.persisted) sync();
});
sync();
