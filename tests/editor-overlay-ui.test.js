import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFrame } from "../editor-png.js";

async function openEditor(t, browser, name) {
  const original = JSON.parse(readFileSync(new URL(`./fixtures/overlay/${name}.wplace`, import.meta.url), "utf8"));
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: `
      <!doctype html><html lang="ja"><meta charset="utf-8">
      <link rel="stylesheet" href="/tools.css"><link rel="stylesheet" href="/editor.css">
      <main id="host"></main></html>` });
    if (/^\/(editor(-[a-z]+)?|overlay-(colors|geometry)|palette|template(-id)?|utils|world)\.js$|^\/(tools|style|editor)\.css$/.test(pathname))
      return route.fulfill({ path: pathname.slice(1) });
    return route.abort();
  });
  await page.goto("http://127.0.0.1/");
  await page.evaluate(async template => {
    const { mountEditor } = await import("/editor.js");
    window.changes = [];
    mountEditor(document.querySelector("#host"), template, (next, stats) => {
      window.changes.push({ template: structuredClone(next), total: stats.total });
    });
  }, original);
  const el = key => page.locator(`[data-id="${key}"]`);
  const changes = () => page.evaluate(() => window.changes);
  async function ready() {
    await page.locator(".wp-editor[aria-busy=false]").waitFor({ state: "attached" });
    assert.deepEqual(errors, []);
    assert.equal(await page.locator(".we-status").textContent(), "");
    assert.ok(await page.locator(".wp-editor fieldset").isEnabled());
  }
  async function click(key) {
    await el(key).click();
    await ready();
  }
  // Each fixture is a single centered row. Sample cell centers after the
  // editor's scheduled paint so grid lines and the canvas border are excluded.
  const displayed = () => el("canvas").evaluate(async (canvas, width) => {
    await new Promise(requestAnimationFrame);
    const step = parseFloat(document.querySelector('[data-id="scale"]').textContent);
    const ctx = canvas.getContext("2d");
    return Array.from({ length: width }, (_, i) => {
      const x = canvas.width / 2 + (i - (width - 1) / 2) * step;
      const { data } = ctx.getImageData(x, canvas.height / 2, 1, 1);
      return new DataView(data.buffer).getUint32(0);
    });
  }, original.image.width);
  await ready();
  return { page, el, click, changes, original, displayed };
}

if (process.env.EDITOR_BROWSER === "1") test("Chrome overlay editor", async t => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());

  await t.test("04: adding a replaced color to the candidates is independently undoable", async t => {
    const { page, el, click, changes, original, displayed } = await openEditor(t, browser, "04-palette-replace");
    assert.ok(await el("allowColors").isHidden());
    await page.locator("summary").filter({ hasText: "使用色・色置換" }).click();
    await el("counts").getByRole("button", { name: /#787878/ }).click();
    await el("color").selectOption({ label: "Medium Gray #AAAAAA" });
    await click("replace");
    const [{ template: replaced }] = await changes();
    assert.deepEqual([...(await readFrame(replaced)).pixels], [0xaaaaaaff, 0xd2d2d2ff]);
    assert.deepEqual(replaced.templateColorIdxs, original.templateColorIdxs);
    assert.match(await el("paletteWarning").innerText(), /候補外/);
    assert.ok(await el("allowColors").isVisible());
    await click("inspectOverlay");
    assert.deepEqual(await displayed(), [0xd2d2d2ff, 0xd2d2d2ff]);
    await click("back");

    await click("allowColors");
    const allowed = { ...replaced, templateColorIdxs: [...original.templateColorIdxs, 32] };
    assert.deepEqual((await changes()).at(-1), { template: allowed, total: 2 });
    assert.equal(await el("paletteWarning").textContent(), "");
    assert.ok(await el("allowColors").isHidden());
    await click("inspectOverlay");
    assert.deepEqual(await displayed(), [0xaaaaaaff, 0xd2d2d2ff]);
    await click("back");
    await click("undo");
    assert.deepEqual((await changes()).at(-1).template, replaced);
    assert.ok(await el("allowColors").isVisible());
    assert.match(await el("paletteWarning").innerText(), /候補外/);
    await click("undo");
    assert.deepEqual((await changes()).at(-1).template, original);
    assert.ok(await el("allowColors").isHidden());
    assert.ok(await el("undo").isDisabled());
  });

  await t.test("15: preview finds the alpha gap without editing, then conversion and undo restore counts", async t => {
    const { el, click, changes, original, displayed } = await openEditor(t, browser, "15-alpha-15-16");
    assert.match(await el("total").innerText(), /合計 5 px/);
    assert.match(await el("notice").innerText(), /半透明 2 px/);
    await click("inspectOverlay");
    assert.match(await el("description").innerText(), /本家の表示: 5 × 1 px \/ 4 px \/ 途切れ候補 1 px/);
    assert.ok(await el("tool").isDisabled());
    assert.ok(await el("applyOverlay").isVisible());
    const preview = await displayed();
    assert.ok(preview[1] >>> 24, "alpha 15 is highlighted as a gap");
    assert.equal(preview[3], 255, "alpha 16 is shown as opaque black");
    assert.equal(await el("png").getAttribute("href"), original.image.dataUrl);
    assert.ok(await el("undo").isDisabled());
    assert.deepEqual(await changes(), []);

    await click("applyOverlay");
    const [{ template, total }] = await changes();
    assert.equal(total, 4);
    assert.deepEqual([...(await readFrame(template)).pixels], [255, 0, 255, 255, 255]);
    assert.deepEqual(await displayed(), [255, 0, 255, 255, 255]);
    assert.equal(await el("png").getAttribute("href"), template.image.dataUrl);
    assert.match(await el("total").innerText(), /1 色・合計 4 px/);
    assert.equal(await el("notice").textContent(), "");
    assert.ok(await el("mode").isHidden());
    assert.ok(await el("tool").isEnabled());
    await click("undo");
    assert.deepEqual((await changes()).at(-1), { template: original, total: 5 });
    assert.deepEqual(await displayed(), [255, 15, 255, 16, 255]);
    assert.equal(await el("png").getAttribute("href"), original.image.dataUrl);
    assert.match(await el("notice").innerText(), /半透明 2 px/);
    assert.match(await el("total").innerText(), /合計 5 px/);
    assert.ok(await el("undo").isDisabled());
  });

  await t.test("18: converted split keeps diffusion across the tile boundary without changing the source", async t => {
    const { page, el, click, changes, original } = await openEditor(t, browser, "18-dither-tile");
    await page.locator("summary").filter({ hasText: "境界で分割" }).click();
    assert.ok(await el("ditherHint").isVisible());
    await el("mod").selectOption("1000");
    const links = el("parts").locator("a[download$='.wplace']");
    async function split(mode) {
      await el("splitMode").selectOption(mode);
      assert.equal(await links.count(), 0);
      await click("split");
      assert.equal(await links.count(), 2);
      const parts = await links.evaluateAll(items => Promise.all(items.map(async a => (await fetch(a.href)).json())));
      return Promise.all(parts.map(async part => {
        const { x, pixels } = await readFrame(part);
        return { x, pixels: [...pixels], dithering: part.dithering };
      }));
    }
    assert.deepEqual(await split("source"), [
      { x: 10998, pixels: [0x888888ff, 0x888888ff], dithering: true },
      { x: 11000, pixels: [0x888888ff], dithering: true },
    ]);
    assert.deepEqual(await split("overlay"), [
      { x: 10998, pixels: [0x787878ff, 0x787878ff], dithering: false },
      { x: 11000, pixels: [0xaaaaaaff], dithering: false },
    ]);
    assert.deepEqual(await changes(), []);
    assert.ok(await el("undo").isDisabled());
    assert.equal(await el("png").getAttribute("href"), original.image.dataUrl);
  });
});
