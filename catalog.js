const el = id => document.getElementById(id);
const catalog = el("catalog");
const search = el("search");
const selectedId = () => new URLSearchParams(location.search).get("id");
const current = selectedId();
const nav = window.navigation;
const pageSize = 12;
const stacked = () => !matchMedia("(min-width: 54rem)").matches;
let page = 0, pending, observer, timer, scrollTimer, opened, snapshot;
let starts = [null];
let local = false, composing = false, query = search.value;

document.addEventListener("template-local", () => {
  local = true;
  // The dynamic import of moderation.js may not have finished yet.
  el("moderation").dataset.templateLocal = "1";
  catalog.querySelector("[aria-current]")?.removeAttribute("aria-current");
});

function saveView() {
  if (selectedId() !== current) return;
  // A pending search must not reuse cursors from the previous query.
  const index = timer ? 0 : page;
  const view = {
    id: current, search: timer ? search.value : query, scope: el("scope").value,
    officialOnly: el("officialOnly").checked, thumbnails: el("thumbnails").checked,
    page: index, starts: starts.slice(0, index + 1), scrollTop: timer ? 0 : catalog.scrollTop,
  };
  try {
    const entry = nav?.currentEntry;
    if (entry) nav.updateCurrentEntry({ state: { ...entry.getState(), catalog: view } });
    else history.replaceState({ ...history.state, catalog: view }, "");
    return view;
  } catch { /* Leave normal links usable if history writes are blocked. */ }
}

function select(event, id) {
  remember(id);
  if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey ||
      event.shiftKey || event.altKey) return;
  const view = saveView();
  if (!view) return;
  // Give each entry its own view, then let the normal page boot load the work.
  const revealTemplate = stacked() ? id : null;
  try {
    if (id !== current)
      history.pushState({ catalog: { ...view, id }, revealTemplate }, "", event.currentTarget.href);
    else if (revealTemplate)
      history.replaceState({ ...history.state, catalog: view, revealTemplate }, "");
  } catch { return; }
  event.preventDefault();
  location.reload();
}

catalog.onscroll = () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(saveView, 300);
};
// Flush pending scroll before traversal. By pagehide the browser may have committed it.
nav?.addEventListener("navigate", event => {
  if (event.navigationType === "traverse") saveView();
});
window.addEventListener("pagehide", saveView);
window.addEventListener("popstate", () => {
  if (selectedId() !== current) location.reload();
});
function refreshList() {
  if (snapshot && !document.hidden) loadCatalog(page, catalog.scrollTop);
}
window.addEventListener("pageshow", event => {
  if (event.persisted) refreshList();
});
document.addEventListener("visibilitychange", refreshList);
document.addEventListener("template-moderated", () => loadCatalog(page, catalog.scrollTop));

function readList(key) {
  try {
    return JSON.parse(localStorage.getItem("rc:" + key) || "[]")
      .filter(id => /^[\w-]{16}$/.test(id)).slice(0, 50);
  } catch {
    return [];
  }
}

function save(key, ids) {
  try {
    localStorage.setItem("rc:" + key, JSON.stringify(ids.slice(0, 50)));
    return true;
  } catch {
    return false;
  }
}

function remember(id) {
  save("recent", [id, ...readList("recent").filter(item => item !== id)]);
}

function createRow(item, favorites) {
  const row = document.createElement("div");
  row.className = "catalog-row";
  const link = document.createElement("a");
  link.href = "?id=" + item.id;
  link.onclick = event => select(event, item.id);
  if (!local && item.id === current) {
    link.setAttribute("aria-current", "page");
    if (el("scope").value !== "recent") remember(item.id);
  }
  link.dataset.id = item.id;
  const title = document.createElement("bdi");
  title.translate = false;
  title.textContent = item.name.trim() || item.id;
  link.append(title);
  if (item.official) {
    const badge = document.createElement("strong");
    badge.className = "official-badge";
    badge.textContent = "公式";
    link.append(badge);
  }
  const star = document.createElement("button");
  star.type = "button";
  star.setAttribute("aria-label", "お気に入り");
  function mark(active) {
    star.setAttribute("aria-pressed", String(active));
    star.textContent = active ? "★" : "☆";
  }
  mark(favorites.includes(item.id));
  star.onclick = () => {
    const ids = readList("favorites");
    const remove = ids.includes(item.id);
    if (!save("favorites", remove ? ids.filter(id => id !== item.id) : [item.id, ...ids])) {
      el("message").textContent = "お気に入りを保存できません";
      return;
    }
    mark(!remove);
    if (el("scope").value === "favorites") reload();
  };
  row.append(link, star);
  return row;
}

async function thumbnail(id, signal) {
  if (id === current) {
    const image = (await opened)?.image;
    if (image) return image;
  }
  if (!signal.aborted) return "/api/templates/" + id + "?format=png";
}

function updateImages() {
  const show = el("thumbnails").checked;
  const { signal } = pending;
  observer?.disconnect();
  if (show) observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || signal.aborted || target.hidden || target.dataset.loading) continue;
      observer.unobserve(target);
      target.dataset.loading = "1";
      thumbnail(target.parentElement.dataset.id, signal)
        .then(src => {
          if (!signal.aborted && src) target.src = src;
        }).catch(() => { /* Names stay usable without thumbnails. */ })
        .finally(() => { delete target.dataset.loading; });
    }
  }, { root: catalog });
  for (const link of catalog.querySelectorAll("a[data-id]")) {
    let img = link.querySelector("img");
    if (!img && show) {
      img = new Image(40, 40);
      img.alt = "";
      link.prepend(img);
    }
    if (!img) continue;
    img.hidden = !show;
    if (show && !img.hasAttribute("src")) observer.observe(img);
  }
}

export function initCatalog(initial) {
  opened = initial;
  const view = nav?.currentEntry?.getState()?.catalog ?? history.state?.catalog;
  const restore = view?.id === current;
  if (restore) {
    query = search.value = view.search;
    el("scope").value = view.scope;
    el("officialOnly").checked = view.officialOnly;
    el("thumbnails").checked = view.thumbnails;
    starts = view.starts.slice();
    page = view.page;
  }
  const loaded = loadCatalog(page, restore ? view.scrollTop : 0);
  // Consume the click before awaiting either request, even if the user goes back.
  if (!current || history.state?.revealTemplate !== current) return;
  try {
    history.replaceState({ ...history.state, revealTemplate: null }, "");
  } catch { return; }
  Promise.all([initial, loaded]).then(([work]) => {
    if (!work?.image) return;
    requestAnimationFrame(() => {
      const output = el("output");
      if (!local && selectedId() === current && !output.hidden && stacked())
        output.scrollIntoView({ block: "start" });
    });
  });
}

export async function loadCatalog(targetPage = page, scrollTop = 0) {
  pending?.abort();
  observer?.disconnect();
  pending = new AbortController();
  const { signal } = pending;
  catalog.setAttribute("aria-busy", "true");
  el("prev").disabled = el("next").disabled = true;
  const scope = el("scope").value;
  const ids = scope === "all" ? null : readList(scope);
  const params = new URLSearchParams({
    q: query.trim(), limit: ids ? 50 : pageSize,
  });
  if (el("officialOnly").checked) params.set("official", "1");
  if (ids) params.set("ids", ids.join(","));
  else if (starts[targetPage]) params.set("cursor", starts[targetPage]);
  // Only paging can reuse a private list. An explicit load always revalidates it.
  const key = ids && scope + ":" + params;
  const cached = targetPage !== page && snapshot?.key === key ? snapshot.items : null;
  snapshot = undefined;
  try {
    let items = cached ?? [], nextCursor;
    if (!cached && (!ids || ids.length)) {
      const response = await fetch("/api/templates?" + params, { signal });
      if (!response.ok) throw Error();
      nextCursor = response.headers.get("X-Next-Cursor");
      items = await response.json();
    }
    if (signal.aborted) return;
    page = targetPage;
    if (ids) {
      if (!cached) items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      snapshot = { key, items };
      page = Math.min(page, Math.max(0, Math.ceil(items.length / pageSize) - 1));
      items = items.slice(page * pageSize);
    } else {
      starts.length = page + 1;
      if (nextCursor) starts.push(nextCursor);
    }
    const more = ids ? items.length > pageSize : !!nextCursor;
    const favorites = readList("favorites");
    const rows = items.slice(0, pageSize).map(item => createRow(item, favorites));
    catalog.replaceChildren(...(rows.length ? rows : ["登録されているテンプレートはありません。"]));
    updateImages();
    catalog.scrollTop = scrollTop;
    el("prev").disabled = !page;
    el("next").disabled = !more;
    el("pageNo").value = page + 1;
    el("pager").hidden = !page && !more;
    saveView();
  } catch {
    if (!signal.aborted) {
      catalog.textContent = "一覧を取得できません";
      el("pager").hidden = true;
    }
  } finally {
    if (!signal.aborted) catalog.setAttribute("aria-busy", "false");
  }
}

function cancelSearch() {
  clearTimeout(timer);
  timer = undefined;
}
function reload() {
  cancelSearch();
  if (!composing) query = search.value;
  page = 0;
  starts.length = 1;
  loadCatalog();
}
search.addEventListener("compositionstart", () => {
  composing = true;
  cancelSearch();
});
function scheduleSearch(event) {
  cancelSearch();
  if (composing || event.isComposing) return;
  timer = setTimeout(reload, 200);
}
search.addEventListener("compositionend", event => {
  composing = false;
  scheduleSearch(event);
});
search.oninput = scheduleSearch;
el("scope").onchange = el("officialOnly").onchange = reload;
el("thumbnails").onchange = () => {
  updateImages();
  saveView();
};
el("prev").onclick = () => loadCatalog(page - 1);
el("next").onclick = () => loadCatalog(page + 1);
