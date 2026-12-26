import "./i18n.js";
import "./pwa.js";
const button = document.getElementById("menuBtn");
const panel = document.getElementById("menuPanel");
function toggle(open) {
  button.setAttribute("aria-expanded", String(open));
  panel.hidden = !open;
}
toggle(false);
for (const a of panel.querySelectorAll("a")) {
  if (a.pathname === location.pathname) a.setAttribute("aria-current", "page");
}
button.addEventListener("click", () => toggle(panel.hidden));
panel.addEventListener("click", () => toggle(false));
function closeOutside(event) {
  if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target))
    toggle(false);
}
document.addEventListener("click", closeOutside);
document.addEventListener("focusin", closeOutside);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !panel.hidden) {
    toggle(false);
    button.focus();
  }
});
