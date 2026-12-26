const el = id => document.getElementById(id);
const catalog = el("catalog");
const current = new URLSearchParams(location.search).get("id");
const pageSize = 12;
let page = 0, pending, observer, timer, opened;
const starts = [null];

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
  link.onclick = () => remember(item.id);
  if (item.id === current) {
    link.setAttribute("aria-current", "page");
    remember(item.id);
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
  loadCatalog();
}

export async function loadCatalog(targetPage = page) {
  pending?.abort();
  observer?.disconnect();
  pending = new AbortController();
  const { signal } = pending;
  catalog.setAttribute("aria-busy", "true");
  el("prev").disabled = el("next").disabled = true;
  const scope = el("scope").value;
  const ids = scope === "all" ? null : readList(scope);
  const params = new URLSearchParams({
    q: el("search").value.trim(), limit: ids ? 50 : pageSize,
  });
  if (el("officialOnly").checked) params.set("official", "1");
  if (ids) params.set("ids", ids.join(","));
  else if (starts[targetPage]) params.set("cursor", starts[targetPage]);
  try {
    let items = [], nextCursor;
    if (!ids || ids.length) {
      const response = await fetch("/api/templates?" + params, { signal });
      if (!response.ok) throw Error();
      nextCursor = response.headers.get("X-Next-Cursor");
      items = await response.json();
    }
    if (signal.aborted) return;
    page = targetPage;
    if (ids) {
      items = items.sort((a,b) => ids.indexOf(a.id) - ids.indexOf(b.id)).slice(page * pageSize);
    } else {
      starts.length = page + 1;
      if (nextCursor) starts.push(nextCursor);
    }
    const more = ids ? items.length > pageSize : !!nextCursor;
    const favorites = readList("favorites");
    const rows = items.slice(0, pageSize).map(item => createRow(item, favorites));
    catalog.replaceChildren(...(rows.length ? rows : ["登録されているテンプレートはありません。"]));
    catalog.scrollTop = 0;
    updateImages();
    el("prev").disabled = !page;
    el("next").disabled = !more;
    el("pageNo").value = page + 1;
    el("pager").hidden = !page && !more;
  } catch {
    if (!signal.aborted) {
      catalog.textContent = "一覧を取得できません";
      el("pager").hidden = true;
    }
  } finally {
    if (!signal.aborted) catalog.setAttribute("aria-busy", "false");
  }
}

function reload() {
  clearTimeout(timer);
  page = 0;
  starts.length = 1;
  loadCatalog();
}
el("search").oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(reload, 200);
};
el("scope").onchange = el("officialOnly").onchange = reload;
el("thumbnails").onchange = updateImages;
el("prev").onclick = () => loadCatalog(page - 1);
el("next").onclick = () => loadCatalog(page + 1);
