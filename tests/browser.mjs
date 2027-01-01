// Run against "wrangler pages dev" with the local D1 migration applied.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:8788";
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname));
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({timezoneId:"Asia/Tokyo"});
  async function tool(name,args){
    const r=await fetch(origin+"/mcp",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})});
    const text=await r.text(), rpc=JSON.parse(text.startsWith("event:")?text.split("data: ")[1].split("\n")[0]:text);
    assert.ok(!rpc.result.isError);return rpc.result.structuredContent;
  }
  await page.route(/^https:\/\//, (route) => route.abort());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (/Content Security Policy/i.test(msg.text())) errors.push(msg.text());
  });
  const coordinates = "https://wplace.live/?lat=0&lng=0";
  for (const suffix of ["js", "css"]) {
    const missing = await fetch(origin + "/assets/missing-ABC12345." + suffix);
    assert.equal(missing.status, 404);
    assert.doesNotMatch(missing.headers.get("cache-control") || "", /immutable/);
  }
  for (const [width, colorScheme] of [
    [360, "light"],
    [360, "dark"],
    [1024, "light"],
    [1024, "dark"],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme });
    for (const path of [
      "/",
      "/ConvertUrl",
      "/urlCoordinates",
      "/planPolyline",
      "/paintCalc",
      "/finishPaint",
      "/roadDesign",
      "/junctionTemplates",
    ]) {
      const response = await page.goto(origin + path);
      assert.match(response.headers()["content-security-policy"], /frame-ancestors 'none'/);
      assert.equal(response.headers()["referrer-policy"], "no-referrer");
      if (path === "/" && width === 360 && colorScheme === "light") {
        const css = await page.locator('link[rel="stylesheet"]').getAttribute("href");
        assert.match(css, /^\.\/assets\/home-[A-Z0-9]{8}\.css$/);
        assert.match((await fetch(new URL(css, origin))).headers.get("cache-control"), /immutable/);
      }
      if (width === 360 && colorScheme === "light" && !["/roadDesign","/junctionTemplates"].includes(path)) {
        const filename=(path.slice(1)||"index")+".html";
        const original=execFileSync("git",["show","575bf68:"+filename],{encoding:"utf8"});
        const [before,after]=await page.evaluate(html=>{
          function strings(doc){
            const body=doc.body.cloneNode(true);
            body.querySelectorAll("script,#langBtn,.form-tools,[data-site-extra]").forEach(node=>node.remove());
            body.querySelectorAll('a[href="./roadDesign"],a[href="./junctionTemplates"]').forEach(node=>(node.closest("li,.tool-item")||node).remove());
            return [doc.title,body.textContent.replace(/\s+/g," ").trim(),...Array.from(body.querySelectorAll("input"),node=>node.placeholder)];
          }
          return [strings(new DOMParser().parseFromString(html,"text/html")),strings(document)];
        },original);
        assert.deepEqual(after,before,filename);
      }
      await page.click("#menuBtn");
      assert.ok(await page.isVisible("#menuPanel"));
      await page.keyboard.press("Escape");
      assert.equal(await page.isVisible("#menuPanel"), false);
      await page.click("#menuBtn");
      await page.click("h1");
      assert.equal(await page.isVisible("#menuPanel"), false);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await page.goto(origin + "/urlCoordinates");
    await page.fill("#urlInput", coordinates);
    await page.click("[type=submit]");
    assert.equal(await page.textContent("#worldCoord"), "(1024000, 1024000)");
    await page.goto(origin + "/planPolyline");
    await page.fill("#startUrlInput", coordinates);
    await page.fill("#endUrlInput", coordinates);
    await page.click("[type=submit]");
    assert.equal(await page.textContent("#bendLocal"), "—");
    assert.equal(await page.isVisible("#bendLink"), false);
  }
  await page.goto(origin+"/urlCoordinates");
  const observed="https://wplace.live/?lat=25.163940359951788&lng=61.17200683593751&zoom=15&select=1";
  await page.fill("#urlInput",observed);
  await page.click("[type=submit]");
  assert.equal(await page.textContent("#worldCoord"),"(1372000, 876007)");
  assert.equal(await page.textContent("#tileCoord"),"[1372, 876] (0, 7)");
  assert.equal(await page.textContent("#chunkCoord"),"[343, 219] (0, 7)");
  await page.goto(origin+"/ConvertUrl");
  const india="https://wplace.live/?lat=0&lng=70";
  await page.selectOption("#modeSelect","reverse");await page.fill("#urlInput",india);await page.click("[type=submit]");
  const {urls}=await tool("convert_map_url",{url:india,mode:"reverse"});
  assert.equal(urls.length,2);
  for(let i=0;i<2;i++)assert.equal(await page.getAttribute("#outputLink"+(i+1),"href"),urls[i]);
  // Native number inputs default to integer steps. Exercise actual validity, not just valueAsNumber.
  await page.selectOption("#modeSelect", "reverse-center");
  await page.fill("#urlInput", india + "&zoom=24");
  await page.fill("#zoomInput", "17.5");
  await page.click("[type=submit]");
  const centered = await tool("convert_map_url", { url: india, mode: "reverse", zoom: 17.5, cellCenter: true });
  assert.notEqual(new URL(centered.urls[0]).searchParams.get("lng"), new URL(urls[0]).searchParams.get("lng"));
  for (const [i, link] of centered.urls.entries()) {
    assert.equal(await page.getAttribute("#outputLink" + (i + 1), "href"), link);
    assert.equal(new URL(link).searchParams.get("zoom"), "17.5");
  }
  for (const invalid of ["-0.5", "22.5"]) {
    await page.fill("#zoomInput", invalid);
    await page.click("[type=submit]");
    assert.equal(await page.isVisible("#result"), false);
    assert.equal(await page.getAttribute("#zoomInput", "aria-invalid"), "true");
  }
  await page.goto(origin+"/paintCalc");
  const start="https://wplace.live/?lat=2&lng=179",end="https://wplace.live/?lat=0&lng=-179";
  await page.fill("#startUrlInput",start);await page.fill("#endUrlInput",end);
  for(const wrap of [true,false]){
    page.once("dialog",d=>wrap?d.accept():d.dismiss());
    await page.click("[type=submit]");
    const calc=await tool("calculate_paint",{start,end,crossDateline:wrap});
    assert.equal(await page.textContent("#requiredPx"),calc.requiredPx+" px");
  }
  await page.goto(origin+"/finishPaint");
  const dates={date1:"2026-04-01T13:00",date2:"2026-04-01T12:00",remaining1:60,remaining2:120};
  await page.fill("#dt1",dates.date1);await page.fill("#dt2",dates.date2);await page.fill("#rem1","60");await page.fill("#rem2","120");await page.click("[type=submit]");
  const finish=await tool("estimate_finish",dates);
  assert.equal(finish.finishDate,"2026-04-01T05:00:00.000Z");assert.equal(await page.textContent("#outFinish"),"2026/04/01 14:00");
  await page.goto(origin + "/roadDesign");
  await page.fill("#center", coordinates);
  await page.click("#road [type=submit]");
  await page.locator("#preview").waitFor();
  assert.ok(
    await page.locator("#preview").evaluate(async (img) => {
      await img.decode();
      return img.naturalWidth === 105;
    }),
  );
  await page.click("#share");
  await page.waitForSelector("#shared[href]");
  const link = await page.getAttribute("#shared", "href");
  await page.goto(new URL(link, origin).href);
  await page.locator("#preview").waitFor();
  await page.locator('#catalog[aria-busy="false"]').waitFor();
  assert.equal(await page.locator('script[src^="https:"]').count(), 0);
  await page.fill("#placement", "https://wplace.live/?lat=12&lng=140");
  const placed = await page.getAttribute("#download", "href");
  assert.match(placed, /^blob:/);
  await page.fill("#placement", "https://wplace.live/?lat=12&lng=140&zoom=19");
  assert.equal(await page.getAttribute("#download", "href"), placed);
  await page.fill("#placement", "https://wplace.live/");
  assert.ok(await page.locator("#share").isDisabled());
  assert.equal(await page.getAttribute("#download", "href"), null);
  await page.fill("#placement", "");
  assert.ok(await page.locator("#share").isEnabled());
  const privateId = new URL(link, origin).searchParams.get("id");
  assert.equal(await page.locator(`#catalog a[href="?id=${privateId}"]`).count(), 0);
  assert.ok(await page.locator("#publish").isDisabled());
  assert.equal(await page.locator("#output #publish").count(), 0);
  const file = await fetch(origin + "/api/templates/" + privateId);
  assert.match(file.headers.get("cache-control"), /no-store/);
  assert.equal(file.headers.get("x-content-type-options"), "nosniff");
  const bytes = await file.arrayBuffer();
  await page.setInputFiles("#upload", { name: "road.wplace", mimeType: "application/json", buffer: Buffer.from(bytes) });
  await page.click("#publish");
  await page.waitForSelector("#published[href]");
  const publicId = new URL(await page.getAttribute("#published", "href"), origin).searchParams.get("id");
  await page.locator(`#catalog a[href="?id=${publicId}"]`).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Eight routes, light/mobile and dark/desktop, menu, coordinates, polyline, native PNG, D1 share and retrieval passed.",
  );
} finally {
  await browser.close();
}
