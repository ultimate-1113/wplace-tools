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
  removeAttribute(key) { delete this[key]; }
  querySelectorAll() { return []; }
  querySelector() { return this.children.map(row => row.children?.[0]).find(link => link?.["aria-current"]); }
}

let instance = 0;
async function setup(t, respond) {
  const elements = {};
  const el = id => elements[id] ??= new Element();
  el("scope").value = "all";
  const document = Object.assign(new EventTarget(), { getElementById: el, createElement: () => new Element() });
  const storage = new Map();
  const globals = {
    document, window: new EventTarget(), Option: Element, confirm: () => true,
    location: { search: "?id=" + ids[0] }, history: { replaceState() {} },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    fetch: async (path, options) => {
      const data = await respond(new URL(path, "https://roads.example"), options);
      return Response.json(data);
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
  const { loadCatalog } = await import("../catalog.js?test=" + ++instance);
  const local = () => document.dispatchEvent(new Event("template-local"));
  const mount = opened => mountModeration(el("moderation"), ids[0], opened);
  return { el, storage, loadCatalog, local, mount };
}

for (const scope of ["favorites", "recent"]) {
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
