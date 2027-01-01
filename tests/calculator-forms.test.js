import test from "node:test";
import assert from "node:assert/strict";
import { restoreConditions } from "../form-tools.js";
import { toPixelCenterURL } from "../world.js";

// Exercise the page entry points without a browser, build, network or real storage.
function page(t, id, inputs, extra = {}) {
  const nodes = new Map();
  const events = {};
  const scrolls = [];
  const element = () => ({
    children: [], validity: { valid: true },
    get valueAsNumber() { return this.value === "" ? NaN : Number(this.value); },
    cloneNode() { return { ...this }; },
    addEventListener(name, handler) { this[name] = handler; },
    setAttribute() {}, removeAttribute() {}, focus() {}, select() {},
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.append(child); },
    replaceChildren() { this.children = []; },
    querySelectorAll: () => [],
  });
  function get(key) {
    if (!nodes.has(key)) nodes.set(key, Object.assign(element(), { id: key }));
    return nodes.get(key);
  }
  const form = get(id);
  form.querySelectorAll = () => Object.keys(inputs).map(get);
  form.reset = () => {
    for (const field of form.querySelectorAll()) field.value = field.defaultValue ?? "";
  };
  const location = new URL("https://example.test/");
  location.hash = new URLSearchParams({ calc: id, ...inputs, ...extra, run: "1" });
  const replacements = [];
  const history = {
    state: { page: 1 },
    replaceState(state, unused, url) {
      assert.equal(state, this.state);
      location.href = new URL(url, location);
      replacements.push(location.href);
    },
  };
  const window = {
    mobile: true, innerHeight: 800, visualViewport: { height: 500, offsetTop: 0 },
    matchMedia: () => ({ matches: window.mobile }),
    scrollBy: options => scrolls.push(options.top),
    addEventListener(name, handler) { events[name] = handler; },
  };
  const document = {
    getElementById: get, createElement: element, addEventListener() {},
    querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 64 }) }),
  };
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let draft;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: () => draft, setItem(key, value) { draft = value; } },
  });
  Object.assign(globalThis, { document, window, location, history });
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.location;
    delete globalThis.history;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  get("result").getBoundingClientRect = () => ({ top: 550 });
  get("result").querySelector = selector => ({
    getBoundingClientRect: () => selector === "pre" ? { top: 570, bottom: 590 } : { top: 640, bottom: 690 },
  });
  const controls = () => form.children[0].children;
  return {
    get, window, events, scrolls, replacements, submit: () => form.submit({ preventDefault() {} }),
    link: () => controls().find(node => node.readOnly),
    error: () => controls().find(node => node.id === "form-error").textContent,
    async share() {
      await controls().find(node => node.textContent === "共有URLをコピー").click();
      return new URL(controls().find(node => node.readOnly).value).hash;
    },
  };
}

for (const source of ["draft", "share"]) {
  test(`typing a location before setup wins over a late ${source} without replaying it`, async t => {
    const urlInput = "https://wplace.live/?lat=35&lng=140";
    const typed = "https://wplace.live/?lat=10&lng=100";
    const { get, events, submit, share } = page(t, "coord-form", { urlInput });
    const shared = location.hash;
    if (source === "draft") {
      localStorage.setItem("wplace:calculator:coord-form", new URLSearchParams({ calc: "coord-form", urlInput }));
      location.hash = "";
    }
    Object.assign(get("urlInput"), { defaultValue: "", value: typed });
    await import("../urlCoordinates.js?early=" + source);
    assert.equal(get("urlInput").value, typed);
    assert.equal(get("result").hidden, true);
    assert.equal(location.hash, "");
    const pending = new URLSearchParams((await share()).slice(1));
    assert.equal(pending.get("urlInput"), typed);
    assert.equal(pending.has("run"), false);
    submit();
    assert.match(get("debug").textContent, /lat=10&lng=100/);
    location.hash = shared;
    events.hashchange();
    assert.equal(get("urlInput").value, urlInput);
    assert.match(get("debug").textContent, /lat=35&lng=140/);
  });
}

test("setup merges only untouched controls and never submits a partially edited share", async t => {
  const inputs = { ...paintInputs(10, 20), roadWidth: "8" };
  const { get, share } = page(t, "paint-form", inputs);
  Object.assign(get("startUrlInput"), { defaultValue: "", value: "https://wplace.live/?lat=4" });
  Object.assign(get("endUrlInput"), { defaultValue: "", value: "" });
  Object.assign(get("roadWidth"), { defaultValue: "5", value: "5" });
  Object.assign(get("overlapWidth"), {
    value: "0", options: [{ value: "0" }, { value: "1", defaultSelected: true }],
  });
  await import("../paintCalc.js?early");
  assert.deepEqual(Object.fromEntries(new URLSearchParams((await share()).slice(1))), {
    calc: "paint-form", ...inputs, startUrlInput: "https://wplace.live/?lat=4", overlapWidth: "0",
  });
  assert.equal(get("result").hidden, true);
});

test("converter keeps zoom zero in both directions and scrolls only for manual, off-screen mobile results", async t => {
  const { get, window, events, scrolls, submit } = page(t, "convert-form", {
    modeSelect: "reverse", urlInput: "https://wplace.live/?lat=0&lng=70", zoomInput: "0",
  });
  await import("../ConvertUrl.js");
  const zoom = link => new URL(link.href).searchParams.get("zoom");
  assert.equal(get("result").hidden, false);
  assert.equal(zoom(get("outputLink1")), "0");
  assert.equal(zoom(get("outputLink2")), "0");
  events.hashchange();
  assert.deepEqual(scrolls, []);
  get("urlInput").value = get("outputLink1").href;
  get("modeSelect").value = "forward";
  submit();
  assert.equal(zoom(get("outputLinks").children[0]), "0");
  assert.deepEqual(scrolls, [550 - 64]);
  window.visualViewport.height = 800;
  get("zoomInput").value = "";
  submit();
  assert.equal(zoom(get("outputLinks").children[0]), "20");
  window.visualViewport.height = 500;
  window.mobile = false;
  submit();
  window.mobile = true;
  get("urlInput").value = "https://wplace.live/?lat=89&lng=0";
  submit();
  assert.equal(get("result").hidden, true);
  assert.deepEqual(scrolls, [550 - 64]);
});

test("map converter shares the center choice and still replays the old mode without it", async t => {
  const urlInput = "https://wplace.live/?lat=25.1662077952603&lng=137.17010709052732&zoom=24";
  const { get, events, share, submit } = page(t, "convert-form", {
    modeSelect: "forward", urlInput, zoomInput: "17.5",
  });
  const original = location.hash;
  await import("../ConvertUrl.js?center");
  const result = () => get("outputLinks").children[0].href;
  const legacy = result();
  const centered = toPixelCenterURL(1372154, 8154, 17.5);
  assert.notEqual(legacy, centered);
  get("modeSelect").value = "forward-center";
  submit();
  assert.equal(result(), centered);
  const saved = await share();
  assert.equal(new URLSearchParams(saved.slice(1)).get("modeSelect"), "forward-center");
  get("modeSelect").value = "reverse-center";
  get("urlInput").value = centered;
  submit();
  assert.equal(get("outputLink2").href, toPixelCenterURL(1804345, 875993, 17.5));
  for (const [hash, expected] of [[original, legacy], [saved, centered]]) {
    location.hash = hash;
    events.hashchange();
    assert.equal(result(), expected);
    assert.equal(get("urlInput").value, urlInput);
  }
});

test("coordinate results distinguish an exact tile edge from nearby pixels with local index zero", async t => {
  const { get, submit } = page(t, "coord-form", {
    urlInput: "https://wplace.live/?lat=4.2149431413906635&lng=90",
  });
  await import("../urlCoordinates.js?boundary");
  assert.equal(get("tileCoord").textContent, "[1536, 1000] (0, 0)");
  assert.equal(get("tileBoundary").hidden, false);
  assert.equal(get("centerLink").href, toPixelCenterURL(1536000, 1000000) + "&select=1");
  for (const [lat, lng, show] of [
    [0, 90, true], [0, 90.0000000001, false],
    [4.2149431413906635, 0, true], [4.21494314129, 0, false],
  ]) {
    get("urlInput").value = `https://wplace.live/?lat=${lat}&lng=${lng}`;
    submit();
    assert.equal(get("tileBoundary").hidden, !show);
  }
});

function setZone(t, zone) {
  const previous = process.env.TZ;
  const original = Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = zone;
  t.after(() => {
    // On Windows deleting TZ alone can leave the previous test's zone active.
    process.env.TZ = previous ?? original;
    if (previous === undefined) delete process.env.TZ;
  });
}

test("finish form replays localized counts but does not calculate or share malformed groups as a result", async t => {
  const { get, submit, share, error } = page(t, "finish-form", {
    dt1: "2026-12-30T10:00", rem1: "10.020", dt2: "2026-12-30T10:10", rem2: "10\u202f000",
  });
  await import("../finishPaint.js?grouped-counts");
  assert.equal(get("outRate").textContent, "2.000 paint/min");
  assert.equal(get("outPeople").textContent, "0.8 人");
  const params = new URLSearchParams((await share()).slice(1));
  assert.equal(params.get("rem1"), "10.020");
  assert.equal(params.get("rem2"), "10\u202f000");
  assert.equal(params.get("run"), "1");

  get("rem1").value = "1,25";
  get("rem2").value = "1,00";
  submit();
  assert.equal(get("result").hidden, true);
  assert.match(error(), /残りペイント数1が不正/);
  assert.equal(new URLSearchParams((await share()).slice(1)).has("run"), false);
  get("rem1").value = "125";
  submit();
  assert.match(error(), /残りペイント数2が不正/);
});

test("finish form replays a repeated hour and changes only an edited observation", async t => {
  setZone(t, "America/New_York");
  const { get, scrolls, submit } = page(t, "finish-form", {
    dt1: "2026-11-01T05:30", rem1: "120", dt2: "2026-11-01T06:30", rem2: "60",
  }, { dt1Utc: "2026-11-01T05:30:00.000Z", dt2Utc: "2026-11-01T06:30:00.000Z" });
  get("dt1").type = get("dt2").type = "datetime-local";
  await import("../finishPaint.js");
  assert.equal(get("dt1").value, get("dt2").value);
  assert.equal(get("outRate").textContent, "1.000 paint/min");
  assert.equal(get("outFinish").textContent, "2026/11/01 02:30");
  assert.deepEqual(scrolls, []);
  location.hash = "";
  get("dt1").value = "2026-11-01T00:30";
  get("finish-form").input({ target: get("dt1") });
  submit();
  assert.equal(get("outRate").textContent, "0.500 paint/min");
  assert.equal(get("outFinish").textContent, "2026/11/01 03:30");
  assert.equal(scrolls.length, 1);
});

const paintInputs = (from, to) => ({
  startUrlInput: "https://wplace.live/?lat=0&lng=" + from,
  endUrlInput: "https://wplace.live/?lat=0&lng=" + to,
  roadWidth: "5", overlapWidth: "1",
});

test("only long routes that the old paint form would silently shorten use a new calculator ID", async t => {
  const { get, events, submit, share, error } = page(t, "paint-form", paintInputs(-179.999, 180));
  t.after(() => { delete globalThis.confirm; });
  await import("../paintCalc.js?compatibility");
  for (const [from, to, short, px, compatible] of [
    [-179.999, 180, false, 10239970, false], [180, -179.999, false, 10239970, false],
    [-179.999, 180, true, 20, true], [180, -179.999, true, 20, true],
    [179.999, 180, false, 10239965, false], [180, 179.999, false, 10239965, false],
    [179.999, 180, true, 25, true], [180, 179.999, true, 25, true],
    [179.999, -180, false, 10239965, true], [-180, 180, undefined, 0, true],
    [-179.999, -180, undefined, 20, true],
  ]) {
    const inputs = paintInputs(from, to);
    location.hash = new URLSearchParams({ calc: "paint-form", ...inputs, run: "1" });
    events.hashchange();
    globalThis.confirm = () => short;
    submit();
    assert.equal(get("requiredPx").textContent, px + " px");
    const hash = await share();
    const params = new URLSearchParams(hash.slice(1));
    // Old readers validate the form ID, but ignore routeVersion.
    const fields = Object.keys(inputs).map(id => ({ id, cloneNode: () => ({}) }));
    assert.equal(restoreConditions("paint-form", fields, params), compatible);
    assert.equal(params.get("calc"), compatible ? "paint-form" : "paint-form-v2");
    location.hash = hash;
    events.hashchange();
    assert.equal(error(), "");
    assert.equal(get("requiredPx").textContent, px + " px");
    assert.equal(await share(), hash);
    if (!compatible) {
      for (const name of ["routeVersion", "crossDateline", "calc"]) {
        const broken = new URLSearchParams(params);
        if (name === "calc") broken.append(name, "paint-form");
        else broken.delete(name);
        location.hash = broken;
        events.hashchange();
        assert.equal(get("result").hidden, true);
        assert.ok(error());
      }
    }
  }
});

test("reselecting a shared route replaces only that history entry on success", async t => {
  const { get, events, submit, share, replacements } = page(t, "paint-form", paintInputs(-179.999, 180));
  location.search = "?lang=en";
  let short = true;
  globalThis.confirm = () => short;
  t.after(() => { delete globalThis.confirm; });
  await import("../paintCalc.js?route-history");
  submit(); // The implicit short route has not changed.
  assert.equal(replacements.length, 0);
  for (const choice of [false, true]) {
    short = choice;
    submit();
    const expected = choice ? "20 px" : "10239970 px";
    assert.equal(get("requiredPx").textContent, expected);
    assert.equal(location.hash, await share());
    assert.equal(location.search, "?lang=en");
    events.hashchange();
    assert.equal(get("requiredPx").textContent, expected);
    submit();
  }
  assert.equal(replacements.length, 2);
  get("endUrlInput").value = "unparseable";
  submit();
  assert.equal(get("result").hidden, true);
  assert.equal(replacements.length, 2);
  get("endUrlInput").value = paintInputs(-179.999, 180).endUrlInput;
  get("paint-form").input({ target: get("endUrlInput") });
  short = false;
  submit();
  assert.equal(get("result").hidden, false);
  assert.equal(location.hash, "");
  assert.equal(replacements.length, 3); // Only detachShare.
});

test("old +180 route conflicts require a manual choice; both new routes replay without prompts", async t => {
  const { get, events, submit, error, share } = page(t, "paint-form", paintInputs(-179.999, 180),
    { crossDateline: "false" });
  let calls = 0, short;
  globalThis.confirm = () => { calls++; return short; };
  t.after(() => { delete globalThis.confirm; });
  await import("../paintCalc.js");
  for (const [from, to, extra, near, far] of [
    [-179.999, 180, { crossDateline: "false" }, 20, 10239970],
    [180, -179.999, { crossDateline: "false" }, 20, 10239970],
    [179.999, 180, {}, 25, 10239965],
  ]) {
    location.hash = new URLSearchParams({ calc: "paint-form", ...paintInputs(from, to), ...extra, run: "1" });
    events.hashchange();
    assert.equal(get("result").hidden, true);
    assert.match(error(), /経路.*選び直/);
    assert.equal(calls, 0);
    for (const [choice, expected] of [[true, near], [false, far]]) {
      short = choice;
      submit();
      assert.equal(calls, 1);
      assert.equal(get("requiredPx").textContent, expected + " px");
      calls = 0;
      location.hash = await share();
      events.hashchange();
      assert.equal(calls, 0);
      assert.equal(get("result").hidden, false);
      assert.equal(get("requiredPx").textContent, expected + " px");
    }
  }
  for (const [from, to, extra, px] of [
    [-179.999, 180, {}, 20], [-179.999, 180, { crossDateline: "true" }, 20],
    [179.999, 180, { crossDateline: "false" }, 10239965], [-180, 180, {}, 0],
    [180, 179.999, { routeVersion: "2", crossDateline: "false" }, 10239965],
    [179.999, -180, { crossDateline: "true" }, 25],
  ]) {
    location.hash = new URLSearchParams({ calc: "paint-form", ...paintInputs(from, to), ...extra, run: "1" });
    events.hashchange();
    assert.equal(get("result").hidden, false);
    assert.equal(get("requiredPx").textContent, px + " px");
    assert.equal(calls, 0);
    if (px === 10239965) assert.equal(new URLSearchParams((await share()).slice(1)).get("calc"), "paint-form-v2");
  }
});

test("a new dateline link cannot lose or duplicate its route and silently select the short side", async t => {
  const { get, events, error, share } = page(t, "paint-form", paintInputs(-179.999, 180));
  await import("../paintCalc.js?route-metadata");
  assert.equal(get("requiredPx").textContent, "20 px");
  const link = new URLSearchParams((await share()).slice(1));
  assert.equal(link.get("crossDateline"), "true");
  for (const corrupt of [
    p => p.delete("crossDateline"),
    p => p.set("crossDateline", "invalid"),
    p => p.append("crossDateline", "false"),
  ]) {
    const params = new URLSearchParams(link);
    corrupt(params);
    location.hash = params;
    events.hashchange();
    assert.equal(get("result").hidden, true);
    assert.match(error(), /経路.*選び直/);
  }
});

test("editing the second fall-back occurrence preserves its offset through draft and link replay", async t => {
  setZone(t, "America/New_York");
  const { get, events, submit, share } = page(t, "finish-form", {
    dt1: "2026-11-01T05:30", rem1: "120", dt2: "2026-11-01T06:30", rem2: "60",
  }, { dt1Utc: "2026-11-01T05:30:00.000Z", dt2Utc: "2026-11-01T06:30:00.000Z" });
  get("dt1").type = get("dt2").type = "datetime-local";
  await import("../finishPaint.js?edit-fold");
  const original = location.hash;
  for (const [minute, duration] of [["31", 61], ["30", 60]]) {
    const target = get("dt2");
    target.value = "2026-11-01T01:" + minute;
    get("finish-form").input({ target });
    get("finish-form").change({ target });
    submit();
    assert.equal(get("result").hidden, false);
    assert.ok(get("debug").textContent.includes("2日付間の分数=" + duration));
    const hash = await share();
    const params = new URLSearchParams(hash.slice(1));
    assert.equal(params.get("dt1Utc"), "2026-11-01T05:30:00.000Z");
    assert.equal(params.get("dt2Utc"), "2026-11-01T06:" + minute + ":00.000Z");
    location.hash = original;
    events.hashchange();
    location.hash = "";
    events.hashchange();
    submit();
    assert.equal(await share(), hash);
    location.hash = hash;
    events.hashchange();
    assert.equal(get("result").hidden, false);
    assert.equal(await share(), hash);
  }
});

for (const [zone, date, hour, later, earlyUtc, lateUtc] of [
  ["Asia/Tokyo", "2026-11-01", "01", "02", "2026-10-31T16:30", null],
  ["America/New_York", "2026-11-01", "01", "02", "2026-11-01T05:30", "2026-11-01T06:30"],
  ["Europe/Berlin", "2026-10-25", "02", "03", "2026-10-25T00:30", "2026-10-25T01:30"],
  ["Australia/Lord_Howe", "2026-04-05", "01", "02", "2026-04-04T14:30", "2026-04-04T15:00"],
]) {
  test(`correcting a non-repeated time matches direct input after draft and share replay in ${zone}`, async t => {
    setZone(t, zone);
    const inputs = { dt1: date + "T" + hour + ":30", rem1: "120", dt2: date + "T" + later + ":31", rem2: "60" };
    const { get, events, submit, share } = page(t, "finish-form", inputs);
    get("dt1").type = get("dt2").type = "datetime-local";
    location.hash = "";
    await import("../finishPaint.js?correction=" + zone);
    const edit = (id, value) => {
      const target = get(id);
      target.value = value;
      get("finish-form").input({ target });
    };
    for (const [id, value] of Object.entries(inputs)) edit(id, value);
    submit();
    const original = await share();
    const draft = localStorage.getItem();
    for (const path of ["direct", "share", "draft"]) {
      if (path !== "direct") {
        location.hash = original;
        events.hashchange();
      }
      if (path === "draft") {
        localStorage.setItem("wplace:calculator:finish-form", draft);
        location.hash = "";
        events.hashchange();
      }
      edit("dt2", date + "T" + hour + ":31");
      submit();
      assert.equal(get("outFinish").textContent, date.replaceAll("-", "/") + " " + hour + ":32", path);
      const params = new URLSearchParams((await share()).slice(1));
      assert.equal(params.get("dt2Utc"), new Date(Date.parse(earlyUtc + "Z") + 60000).toISOString(), path);
    }
    if (lateUtc) {
      location.hash = new URLSearchParams({ calc: "finish-form", ...inputs, run: "1",
        dt1Utc: earlyUtc + ":00.000Z", dt2Utc: lateUtc + ":00.000Z" });
      events.hashchange();
      edit("dt2", date + "T" + hour + ":31");
      submit();
      const params = new URLSearchParams((await share()).slice(1));
      assert.equal(params.get("dt2Utc"), new Date(Date.parse(lateUtc + "Z") + 60000).toISOString());

      // Once the observation leaves the repeated interval, the old second
      // occurrence must not come back when correcting the hour again.
      const repeated = "#" + params;
      for (const path of ["calculate", "change", "draft", "share"]) {
        location.hash = repeated;
        events.hashchange();
        edit("dt2", date + "T03:30");
        if (path === "change") get("finish-form").change({ type: "change", target: get("dt2") });
        else submit();
        if (path === "share") {
          location.hash = await share();
          events.hashchange();
        } else if (path === "draft") {
          location.hash = repeated;
          events.hashchange();
          location.hash = "";
          events.hashchange();
        }
        edit("dt2", date + "T" + hour + ":31");
        submit();
        assert.match(get("debug").textContent, /2日付間の分数=1\n/, path);
        const corrected = new URLSearchParams((await share()).slice(1));
        assert.equal(corrected.get("dt2Utc"), new Date(Date.parse(earlyUtc + "Z") + 60000).toISOString(), path);
      }
    }
  });
}

test("leaving a share restores a usable draft or drops shared fields, result, URL and clock metadata", async t => {
  setZone(t, "America/New_York");
  const inputs = { dt1: "2026-11-01T01:30", rem1: "120", dt2: "2026-11-01T01:30", rem2: "60" };
  const { get, events, link, share } = page(t, "finish-form", inputs,
    { dt1Utc: "2026-11-01T05:30:00.000Z", dt2Utc: "2026-11-01T06:30:00.000Z" });
  get("dt1").type = get("dt2").type = "datetime-local";
  const shared = location.hash;
  location.hash = "";
  get("rem1").value = "unsaved";
  await import("../finishPaint.js?leave-share");
  assert.equal(get("rem1").value, "unsaved");
  location.hash = "#details";
  events.hashchange();
  assert.equal(get("rem1").value, "unsaved");
  for (const storage of ["empty", "broken", "denied", "valid"]) {
    location.hash = shared;
    events.hashchange();
    assert.equal(get("result").hidden, false);
    assert.equal(await share(), shared);
    localStorage.getItem = () => {
      if (storage === "denied") throw new Error("denied");
      if (storage === "broken") return "calc=finish-form&dt1=bad";
      if (storage === "valid") return new URLSearchParams({ calc: "finish-form", ...inputs, rem1: "300" }).toString();
      return null;
    };
    location.hash = "";
    events.hashchange();
    assert.equal(get("result").hidden, true, storage);
    assert.equal(link().hidden, true);
    assert.equal(link().value, "");
    assert.equal(get("rem1").value, storage === "valid" ? "300" : "");
    get("dt2").value = inputs.dt2;
    const params = new URLSearchParams((await share()).slice(1));
    assert.equal(params.get("dt2Utc"), "2026-11-01T05:30:00.000Z");
    assert.equal(params.has("run"), false);
  }
});

test("jumping back past a broken share restores the saved points before the next edit", async t => {
  const inputs = { ...paintInputs(10, 20), roadWidth: "8" };
  const { get, events, error } = page(t, "paint-form", paintInputs(30, 40));
  const shared = location.hash;
  const key = "wplace:calculator:paint-form";
  const saved = new URLSearchParams({ calc: "paint-form", ...inputs }).toString();
  localStorage.setItem(key, saved);
  location.hash = "";
  await import("../paintCalc.js?broken-share");
  location.hash = shared;
  events.hashchange();
  assert.equal(get("result").hidden, false);
  location.hash = "#calc=paint-form&roadWidth=7";
  events.hashchange();
  assert.match(error(), /復元/);
  assert.equal(get("result").hidden, true);
  assert.equal(localStorage.getItem(key), saved);
  location.hash = ""; // history.go(-2) fires one hashchange, not two.
  events.hashchange();
  assert.equal(error(), "");
  for (const [id, value] of Object.entries(inputs)) assert.equal(get(id).value, value);
  get("roadWidth").value = "9";
  get("paint-form").input({ target: get("roadWidth") });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(localStorage.getItem(key))),
    { calc: "paint-form", ...inputs, roadWidth: "9" });
});

test("a broken share alone does not clear an unsaved form when storage is blocked", async t => {
  const { get, events, error } = page(t, "paint-form", paintInputs(10, 20));
  location.hash = "";
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, get() { throw new Error("denied"); },
  });
  await import("../paintCalc.js?broken-denied");
  const target = get("startUrlInput");
  target.value = paintInputs(10, 20).startUrlInput;
  get("paint-form").input({ target });
  location.hash = "#calc=paint-form";
  events.hashchange();
  assert.match(error(), /復元/);
  location.hash = "";
  events.hashchange();
  assert.equal(error(), "");
  assert.equal(target.value, paintInputs(10, 20).startUrlInput);
});

test("unrelated hash navigation does not replace unsaved edits with an older draft", async t => {
  const inputs = paintInputs(1, 2);
  const { get, events } = page(t, "paint-form", inputs);
  location.hash = "";
  localStorage.setItem("wplace:calculator:paint-form", new URLSearchParams({ calc: "paint-form", ...inputs }));
  await import("../paintCalc.js?unrelated-hash");
  assert.equal(get("roadWidth").value, "5");
  localStorage.setItem = () => { throw new Error("full"); };
  get("roadWidth").value = "9";
  get("paint-form").input({ target: get("roadWidth") });
  for (const hash of ["#details", ""]) {
    location.hash = hash;
    events.hashchange();
    assert.equal(get("roadWidth").value, "9");
  }
});

test("out-of-range finish predictions are not displayed or shared as successful runs", async t => {
  setZone(t, "Asia/Tokyo");
  const { get, error, share } = page(t, "finish-form", {
    dt1: "2026-01-01T00:00", rem1: "1000001", dt2: "2026-04-11T00:00", rem2: "1000000",
  });
  get("dt1").type = get("dt2").type = "datetime-local";
  await import("../finishPaint.js?overflow");
  assert.equal(get("result").hidden, true);
  assert.match(error(), /完成予定日.*範囲/);
  assert.equal(new URLSearchParams((await share()).slice(1)).has("run"), false);
});
