const el = id => document.getElementById(id);
const catalog = el("catalog");
const current = new URLSearchParams(location.search).get("id");
const pageSize = 12;
let offset = 0, pending, observer, timer;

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
  if (observer) {
    const img = new Image(40, 40);
    img.alt = "";
    img.dataset.id = item.id;
    link.append(img);
    observer.observe(img);
  }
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

function watchImages(signal) {
  return new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || signal.aborted) continue;
      observer.unobserve(target);
      fetch("/api/templates/" + target.dataset.id, { signal })
        .then(r => r.ok ? r.json() : null)
        .then(file => {
          if (file?.image?.dataUrl?.startsWith("data:image/png;base64,"))
            target.src = file.image.dataUrl;
        }).catch(() => { /* Names stay usable without thumbnails. */ });
    }
  }, { root: catalog });
}

export async function loadCatalog() {
  pending?.abort();
  observer?.disconnect();
  pending = new AbortController();
  const { signal } = pending;
  catalog.setAttribute("aria-busy", "true");
  const scope = el("scope").value;
  const ids = scope === "all" ? null : readList(scope);
  const params = new URLSearchParams({
    q: el("search").value.trim(), limit: ids ? 50 : pageSize + 1, offset: ids ? 0 : offset,
  });
  if (el("officialOnly").checked) params.set("official", "1");
  if (ids) params.set("ids", ids.join(","));
  try {
    let items = [];
    if (!ids || ids.length) {
      const response = await fetch("/api/templates?" + params, { signal });
      if (!response.ok) throw Error();
      items = await response.json();
    }
    if (signal.aborted) return;
    if (ids) items = items.sort((a,b) => ids.indexOf(a.id) - ids.indexOf(b.id)).slice(offset);
    observer = el("thumbnails").checked ? watchImages(signal) : null;
    const favorites = readList("favorites");
    const rows = items.slice(0, pageSize).map(item => createRow(item, favorites));
    catalog.replaceChildren(...(rows.length ? rows : ["登録されているテンプレートはありません。"]));
    catalog.scrollTop = 0;
    el("prev").disabled = !offset;
    el("next").disabled = items.length <= pageSize;
    el("pageNo").value = 1 + offset / pageSize;
    el("pager").hidden = !offset && items.length <= pageSize;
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
  offset = 0;
  loadCatalog();
}
el("search").oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(reload, 200);
};
el("scope").onchange = el("officialOnly").onchange = reload;
el("thumbnails").onchange = loadCatalog;
el("prev").onclick = () => { offset = Math.max(0, offset - pageSize); loadCatalog(); };
el("next").onclick = () => { offset += pageSize; loadCatalog(); };
