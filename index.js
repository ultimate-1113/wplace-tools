import './menu.js';
for (const item of document.querySelectorAll(".tool-item")) {
  const a = item.querySelector("a");
  a.setAttribute("aria-label", item.querySelector("h3").textContent + "を開く");
}
