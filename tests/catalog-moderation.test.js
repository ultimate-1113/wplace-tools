import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as settled } from "node:timers/promises";
import { mountModeration } from "../moderation.js";

const ids = Array.from({ length: 50 }, (_, i) => String(i + 1).padStart(16, "0"));
const session = { user: { login: "owner", csrf: "token" } };

class Element extends EventTarget {
  children = [];
  dataset = {};
  value = "";
  get childElementCount() { return this.children.length; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  setAttribute(key, value) { this[key] = value; }
  getAttribute(key) { return this[key] ?? null; }
  removeAttribute(key) { delete this[key]; }
  querySelectorAll() { return []; }
  querySelector() { return this.children.map(row => row.children?.[0]).find(link => link?.["aria-current"]); }
}

let instance = 0;
async function setup(t, respond, selected = ids[0]) {
  const elements = {};
  const el = id => elements[id] ??= new Element();
  el("scope").value = "all";
  const document = Object.assign(new EventTarget(), { getElementById: el, createElement: () => new Element() });
  const storage = new Map();
  const globals = {
    document, window: new EventTarget(), Option: Element, confirm: () => true,
    location: { search: "?id=" + selected }, history: { replaceState() {} },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    fetch: async (path, options) => {
      const data = await respond(new URL(path, "https://roads.example"), options);
      return data instanceof Response ? data : Response.json(data);
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const { initCatalog, loadCatalog } = await import("../catalog.js?test=" + ++instance);
  const local = () => document.dispatchEvent(new Event("template-local"));
  const mount = opened => mountModeration(el("moderation"), selected, opened);
  return { el, storage, initCatalog, loadCatalog, local, mount };
}

test("recent: a concurrent eviction refetches once and pages only the newly saved IDs", async t => {
  const calls = [];
  const { el, storage, initCatalog } = await setup(t, url => {
    const requested = url.searchParams.get("ids").split(",");
    calls.push(requested);
    return requested.toReversed().map(id => ({ id, name: id }));
  }, ids[1]);
  const extra = "0000000000000051";
  el("scope").value = "recent";
  storage.set("rc:recent", JSON.stringify(ids));
  const work = Promise.withResolvers();
  initCatalog(work.promise);
  await settled();
  assert.deepEqual(calls, [ids]);
  storage.set("rc:recent", JSON.stringify([extra, ...ids.slice(0, -1)]));
  work.resolve({ image: "data", listed: true });
  await settled();
  const expected = [ids[1], extra, ids[0], ...ids.slice(2, -1)];
  assert.deepEqual(JSON.parse(storage.get("rc:recent")), expected);
  const displayed = [];
  for (let i = 0; i < 5; i++) {
    if (i) await el("next").onclick();
    displayed.push(...el("catalog").children.map(row => row.children[0].dataset.id));
  }
  assert.deepEqual(displayed, expected);
  assert.deepEqual(calls, [ids, expected]);
});

for (const listed of [true, false, undefined]) {
  test("recent: changing scope during the open preserves public-only promotion (" + listed + ")", async t => {
    const { el, storage, initCatalog } = await setup(t, url =>
      url.searchParams.has("ids") ? ids.map(id => ({ id, name: id })) : [{ id: ids[3], name: "Other" }]);
    el("scope").value = "recent";
    const order = [ids[1], ids[0]];
    storage.set("rc:recent", JSON.stringify(order));
    const work = Promise.withResolvers();
    initCatalog(work.promise);
    await settled();
    el("scope").value = "all";
    el("scope").onchange();
    await settled();
    work.resolve({ image: "data", listed });
    await settled();
    assert.deepEqual(JSON.parse(storage.get("rc:recent")), listed === false ? order : order.toReversed());
    assert.equal(el("catalog").children[0].children[0].dataset.id, ids[3]);
  });
}

test("public list retries the failed cursor only, not a successful tab return", async t => {
  const cursors = [];
  const { el, loadCatalog } = await setup(t, url => {
    cursors.push(url.searchParams.get("cursor"));
    if (cursors.length === 1)
      return Response.json([{ id: ids[0], name: "first" }], { headers: { "X-Next-Cursor": "second" } });
    if (cursors.length === 2) return new Response(null, { status: 503 });
    return [{ id: ids[1], name: "second" }];
  });
  await loadCatalog();
  await el("next").onclick();
  assert.equal(el("catalog").textContent, "一覧を取得できません");
  for (let i = 0; i < 2; i++) {
    document.dispatchEvent(new Event("visibilitychange"));
    await settled();
  }
  assert.deepEqual(cursors, [null, "second", "second"]);
  assert.equal(el("pageNo").value, 2);
});

for (const scope of ["favorites", "recent"]) {
  test(scope + ": retry a failed tab refresh on the next return, keeping the page", async t => {
    let calls = 0;
    const { el, storage, loadCatalog } = await setup(t, () => {
      if (++calls === 2) return new Response(null, { status: 503 });
      return ids.slice(0, calls === 1 ? 13 : 14).map(id => ({ id, name: id }));
    });
    el("scope").value = scope;
    storage.set("rc:" + scope, JSON.stringify(ids.slice(0, 14)));
    await loadCatalog();
    await el("next").onclick();
    assert.equal(el("pageNo").value, 2);
    const visibility = async hidden => {
      document.hidden = hidden;
      document.dispatchEvent(new Event("visibilitychange"));
      await settled();
    };
    await visibility(true);
    await visibility(false);
    assert.equal(calls, 2);
    assert.equal(el("catalog").textContent, "一覧を取得できません");
    await visibility(true);
    assert.equal(calls, 2);
    await visibility(false);
    assert.equal(calls, 3);
    assert.equal(el("pageNo").value, 2);
    assert.equal(el("pager").hidden, false);
    assert.deepEqual(el("catalog").children.map(row => row.children[0].dataset.id), ids.slice(12, 14));
  });

  test(scope + ": reuse one ordered list for paging, revalidate on edits and redisplay", async t => {
    const calls = [];
    let limit = 50;
    const { el, storage, loadCatalog } = await setup(t, url => {
      const params = url.searchParams;
      calls.push(params);
      return params.get("ids").split(",").slice(0, limit).reverse().map(id => ({ id, name: id }));
    });
    el("scope").value = scope;
    const key = "rc:" + scope;
    const order = ids.toReversed();
    storage.set(key, JSON.stringify(order));
    const visible = () => el("catalog").children.map(row => row.children[0].dataset.id);
    await loadCatalog();
    for (let i = 1; i <= 4; i++) {
      await el("next").onclick();
      assert.deepEqual(visible(), order.slice(12 * i, 12 * (i + 1)));
    }
    assert.ok(el("next").disabled);
    await el("prev").onclick();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].get("limit"), "50");
    storage.set(key, JSON.stringify(order.slice(1)));
    await el("prev").onclick();
    assert.equal(calls.length, 2);
    assert.equal(visible()[0], order[25]);
    limit = 13;
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await settled();
    assert.equal(calls.length, 3);
    assert.deepEqual(visible(), [order[13]]);
    limit = 12;
    document.dispatchEvent(new Event("visibilitychange"));
    await settled();
    assert.equal(el("pageNo").value, 1);
    assert.ok(el("pager").hidden);
    assert.equal(calls.length, 4);
    await loadCatalog();
    assert.equal(calls.length, 5);
    el("officialOnly").checked = true;
    el("officialOnly").onchange();
    await settled();
    assert.equal(calls[5].get("official"), "1");
  });
}

test("adding favorite 51 unmarks the evicted row without fetching the catalog", async t => {
  const extra = "0000000000000051";
  let calls = 0;
  const { el, storage, loadCatalog } = await setup(t, () => {
    calls++;
    return [ids[48], ids[49], extra].map(id => ({ id, name: id }));
  });
  storage.set("rc:favorites", JSON.stringify(ids));
  await loadCatalog();
  const stars = el("catalog").children.map(row => row.children[1]);
  const check = expected => {
    assert.deepEqual(stars.map(s => s["aria-pressed"]), expected.map(String));
    assert.deepEqual(stars.map(s => s.textContent), expected.map(active => active ? "★" : "☆"));
  };
  check([true, true, false]);
  stars[2].onclick();
  assert.deepEqual(JSON.parse(storage.get("rc:favorites")), [extra, ...ids.slice(0, 49)]);
  check([true, false, true]);
  stars[1].onclick();
  assert.deepEqual(JSON.parse(storage.get("rc:favorites")), [ids[49], extra, ...ids.slice(0, 48)]);
  check([false, true, true]);
  assert.equal(calls, 1);
});

test("other tabs update visible stars without refetching or reversing the displayed action", async t => {
  let calls = 0;
  const { el, storage, loadCatalog } = await setup(t, () => {
    calls++;
    return [{ id: ids[0], name: "Road" }];
  });
  await loadCatalog();
  const star = el("catalog").children[0].children[1];
  const key = "rc:favorites";
  storage.set(key, JSON.stringify([ids[0]]));
  window.dispatchEvent(Object.assign(new Event("storage"), { key }));
  assert.equal(star["aria-pressed"], "true");
  assert.equal(star.textContent, "★");
  storage.delete(key);
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(star["aria-pressed"], "false");
  assert.equal(star.textContent, "☆");
  storage.set(key, JSON.stringify([ids[0]]));
  star.onclick();
  assert.deepEqual(JSON.parse(storage.get(key)), [ids[0]]);
  window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
  assert.equal(star["aria-pressed"], "true");
  assert.equal(calls, 1);
});

test("IME cancels pending search and commits once, with or without a final input", async t => {
  const calls = [];
  const { el, loadCatalog } = await setup(t, url => {
    calls.push(url.searchParams.get("q"));
    return [];
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const search = el("search");
  search.value = "d";
  search.oninput({});
  search.dispatchEvent(new Event("compositionstart"));
  search.value = "どう";
  search.oninput({ isComposing: true });
  search.oninput({});
  t.mock.timers.tick(500);
  assert.deepEqual(calls, []);
  await loadCatalog();
  assert.deepEqual(calls, [""]);
  search.value = "道路";
  search.dispatchEvent(new Event("compositionend"));
  search.oninput({});
  t.mock.timers.tick(500);
  assert.deepEqual(calls, ["", "道路"]);
  search.value = "次";
  search.oninput({ isComposing: true });
  t.mock.timers.tick(500);
  assert.equal(calls.length, 2);
  search.dispatchEvent(new Event("compositionend"));
  t.mock.timers.tick(500);
  assert.deepEqual(calls, ["", "道路", "次"]);
});

for (const stage of ["before mount", "session", "permissions", "failed permissions", "anonymous work", "rendered"]) {
  test("template-local clears current controls: " + stage, async t => {
    const gate = Promise.withResolvers();
    const anonymous = stage === "anonymous work";
    let checks = 0;
    const { el, local, mount } = await setup(t, async url => {
      if (url.pathname === "/api/auth/session") {
        if (stage === "session") await gate.promise;
        return anonymous ? {} : session;
      }
      checks++;
      if (stage.endsWith("permissions")) await gate.promise;
      if (stage === "failed permissions") throw Error("offline");
      return { manage: true, report: true };
    });
    if (stage === "before mount") local();
    const ready = mount(gate.promise);
    await settled();
    const panel = el("moderation").children[0];
    const [account, current, status] = panel.children;
    if (stage === "rendered") assert.equal(current.childElementCount, 4);
    local();
    assert.equal(current.childElementCount, 0);
    gate.resolve({ official: false });
    await ready;
    assert.equal(checks, stage.endsWith("permissions") || stage === "rendered" ? 1 : 0);
    assert.equal(current.childElementCount, 0);
    assert.equal(status.textContent, "");
    assert.equal(panel.hidden, anonymous);
    if (!anonymous) assert.equal(account.children[1].textContent, "自分の投稿");
  });
}

test("a signed-in template view uses permissions from its session without a second request", async t => {
  const calls = [];
  const { el, mount } = await setup(t, (url, options) => {
    calls.push([url.pathname, new Headers(options.headers).get("X-Template-ID")]);
    return { ...session, access: { manage: true, report: false, hidden: false } };
  });
  await mount();
  assert.deepEqual(calls, [["/api/auth/session", ids[0]]]);
  assert.equal(el("moderation").children[0].children[1].childElementCount, 2);
});

test("a late hide refreshes favorites without navigating away from a local work", async t => {
  const gate = Promise.withResolvers();
  let hidden = false;
  const { el, storage, loadCatalog, local, mount } = await setup(t, async (url, options) => {
    if (url.pathname === "/api/auth/session") return session;
    if (url.pathname === "/api/templates")
      return ids.slice(hidden ? 1 : 0, 14).map(id => ({ id, name: id }));
    if (options.method !== "POST") return { manage: true };
    await gate.promise;
    hidden = true;
    return {};
  });
  el("scope").value = "favorites";
  storage.set("rc:favorites", JSON.stringify(ids));
  await loadCatalog();
  await mount();
  const panel = el("moderation").children[0];
  const hide = panel.children[1].children[0];
  const sent = hide.onclick();
  assert.ok(el("catalog").querySelector("[aria-current]"));
  local();
  assert.equal(el("catalog").querySelector("[aria-current]"), undefined);
  gate.resolve();
  await sent;
  await settled();
  assert.equal(el("catalog").children[0].children[0].dataset.id, ids[1]);
  assert.equal(panel.children[1].childElementCount, 0);
});

for (const action of ["hide", "delete"]) {
  test("a late " + action + " refreshes the open management page after switching to a local work", async t => {
    const gate = Promise.withResolvers();
    const offsets = [];
    let done = false;
    const { el, local, mount } = await setup(t, async (url, options) => {
      if (url.pathname === "/api/auth/session") return session;
      if (url.pathname === "/api/templates") return [];
      if (options.method === "POST") {
        await gate.promise;
        done = JSON.parse(options.body).action === action;
        return {};
      }
      if (url.searchParams.get("view") !== "mine") return { manage: true };
      const offset = Number(url.searchParams.get("offset"));
      offsets.push(offset);
      if (!offset) return { items: ids.slice(1, 21).map(id => ({ id, name: id })), more: true };
      const item = { id: ids[0], name: "Road", listed: 1, state: done ? "hidden" : "active" };
      return { items: done && action === "delete" ? [] : [item] };
    });
    await mount();
    const [account, current, , list] = el("moderation").children[0].children;
    await account.children[1].onclick();
    await list.children.at(-1).children[0].onclick();
    assert.equal(list.children[1].children[1].textContent, "公開");
    const sent = current.children[action === "hide" ? 0 : 1].onclick();
    local();
    gate.resolve();
    await sent;
    await settled();
    assert.deepEqual(offsets, [0, 20, 20]);
    assert.equal(current.childElementCount, 0);
    if (action === "hide") {
      assert.equal(list.children[1].children[0].href, undefined);
      assert.equal(list.children[1].children[1].textContent, "非公開");
      assert.equal(list.children[1].children[2].textContent, "削除する");
    } else {
      assert.equal(list.children[1].textContent, "該当する投稿はありません");
    }
  });
}

test("a pending report list cannot restore stale controls after a late hide", async t => {
  const stale = Promise.withResolvers();
  const gate = Promise.withResolvers();
  let requests = 0;
  const { el, local, mount } = await setup(t, async (url, options) => {
    if (url.pathname === "/api/auth/session") return { user: { ...session.user, admin: true } };
    if (url.pathname === "/api/templates") return [];
    if (options.method === "POST") return gate.promise;
    if (url.searchParams.get("view") !== "reports") return { manage: true };
    if (++requests === 1) return stale.promise;
    return { items: [] };
  });
  await mount();
  const [account, current, , list] = el("moderation").children[0].children;
  const pending = account.children[2].onclick();
  const sent = current.children[0].onclick();
  local();
  gate.resolve({});
  await sent;
  stale.resolve({ items: [{ name: "Road", id: ids[0], reason: "spam", hits: 1 }] });
  await pending;
  await settled();
  assert.equal(requests, 2);
  assert.equal(list.children[0].textContent, "通報一覧");
  assert.equal(list.children[1].textContent, "該当する投稿はありません");
});
