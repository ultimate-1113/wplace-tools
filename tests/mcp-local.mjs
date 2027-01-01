import assert from "node:assert/strict";
import { LIMIT } from "../template.js";
import { toPixelCenterURL } from "../world.js";
import { roadUrlToWplaceUrl } from "../map-tools.js";
const host = process.env.TEST_ORIGIN || "http://127.0.0.1:8788";
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(host).hostname));
async function rpc(method, params) {
  const r = await fetch(host + "/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await r.text(),
    message = JSON.parse(
      body.startsWith("event:") ? body.split("data: ")[1].split("\n")[0] : body,
    );
  assert.ok(message.result, JSON.stringify(message.error));
  return message.result;
}
async function call(name, args) {
  const r = await rpc("tools/call", { name, arguments: args });
  assert.ok(!r.isError, JSON.stringify(r.content));
  return r.structuredContent;
}
const url = "https://wplace.live/?lat=0&lng=0";
const mapUrl = "https://wplace.live/?lat=25.1662077952603&lng=137.17010709052732";
for (const zoom of [0, 17.5, 22]) {
  const result = await call("convert_map_url", { url: mapUrl, cellCenter: true, zoom });
  assert.deepEqual(result.urls, [roadUrlToWplaceUrl(mapUrl, zoom, true)]);
}
for (const zoom of [-1, 22.1]) {
  const result = await rpc("tools/call", { name: "convert_map_url", arguments: { url: mapUrl, zoom } });
  assert.ok(result.isError);
}
for (const dx of [4093, 4094]) {
  const line = await call("generate_road", { kind: "line", start: url,
    end: toPixelCenterURL(1024000 + dx, 1024000), width: 3, edge: 1 });
  assert.equal(line.overlay.width, dx + 3);
  assert.equal(line.overlay.tooLarge, dx === 4094);
}
assert.ok((await rpc("tools/list", {})).tools.length >= 9);
assert.equal((await call("url_to_coordinates", { url })).worldX, 1024000);
const start = "https://wplace.live/?lat=25.163980434496008&lng=61.171962559277304&zoom=15&select=1";
const end = "https://wplace.live/?lat=25.163940359951788&lng=61.17200683593751&zoom=15&select=1";
const p = await call("url_to_coordinates", { url: end });
assert.deepEqual([p.worldX, p.worldY, p.tLocalX, p.tLocalY], [1372000, 876007, 0, 7]);
assert.equal((await call("calculate_paint", { start, end })).requiredPx, 0);
const junction = await call("generate_road", { kind: "roundabout", center: end, radius: 35, arms: 5 });
assert.ok(junction.width > 70);
assert.deepEqual((await call("generate_road", { kind: "roundabout", center: start, radius: 35, arms: 5 })).bounds,
  junction.bounds);
assert.equal(
  (await call("plan_polyline", { start: url, end: url })).bend,
  null,
);
assert.equal((await call("calculate_paint", { start: url, end: url })).dx, 0);
assert.equal(
  (
    await call("estimate_finish", {
      date1: "2026-04-01T12:00",
      date2: "2026-04-01T13:00",
      remaining1: 120,
      remaining2: 60,
    })
  ).finishDate,
  "2026-04-01T05:00:00.000Z",
);
assert.equal(
  (
    await call("convert_map_url", {
      url: "https://wplace.live/?lat=25&lng=137.8",
    })
  ).urls.length,
  1,
);
const road = await call("generate_road", {
  kind: "circle",
  center: url,
  radius: 20,
});
const png = await rpc("resources/read", { uri: road.resources[0] });
assert.equal(png.contents[0].mimeType, "image/png");
const source = await (await fetch(road.download)).text();
const args = { requestKey: crypto.randomUUID(), source };
const first = await call("share_template", args);
assert.deepEqual(first.overlay, road.overlay);
assert.match(first.id, /^[A-Za-z0-9_-]{16}$/);
assert.deepEqual(await call("share_template", { ...args, requestKey: crypto.randomUUID() }), first);
assert.deepEqual(await call("share_template", args), first);
assert.equal((await call("get_template", { id: first.id })).source, source);
assert.ok(
  !(await call("list_templates", {})).templates.some((t) => t.id === first.id),
);
const padded = source + " ".repeat(LIMIT - Buffer.byteLength(source));
const published = await call("upload_template", { source, requestKey: crypto.randomUUID() });
assert.deepEqual(published.overlay, road.overlay);
assert.notEqual(published.id, first.id);
const posted = await fetch(host + "/api/templates?listed=1", {
  method: "POST", body: source, headers: { "Idempotency-Key": crypto.randomUUID() },
});
assert.equal((await posted.json()).id, published.id);
const entry = (await call("list_templates", {})).templates.find(t => t.id === published.id);
assert.equal(entry.official, false);
const official = (await call("list_templates", {})).templates.find(t => t.official && t.name === "ラウンドアバウト");
assert.equal(official.id, "irJkh26b4BwCLtlQ");
assert.equal((await fetch(host + "/api/templates/official-roundabout")).status, 404);
const saved = await call("get_template", { id: official.id });
assert.equal(saved.overlay.width, 97);
const attachment = await fetch(saved.download);
assert.match(attachment.headers.get("content-disposition"), /^attachment;.*\.wplace/i);
assert.equal(await attachment.text(), saved.source);
assert.equal((await fetch(host + "/api/templates/" + official.id)).headers.get("content-disposition"), null);
const filtered = await call("list_templates", { q: "ラウンド", official: true, limit: 1 });
assert.deepEqual(filtered.templates, [official]);
const head = await call("list_templates", { limit: 1 });
assert.equal(head.templates[0].id, official.id);
assert.ok(head.nextCursor);
assert.deepEqual(await call("list_templates", { limit: 1, cursor: head.nextCursor }),
  await call("list_templates", { limit: 1, offset: 1 }));
const placed = await (await fetch(junction.download)).text();
const neutral = await call("upload_template", {
  source: placed, requestKey: crypto.randomUUID(), hideLocation: true,
});
const original = JSON.parse(placed);
const moved = JSON.parse((await call("get_template", { id: neutral.id })).source);
assert.deepEqual(moved.image, original.image);
assert.notDeepEqual(moved.bounds, original.bounds);
assert.ok(Math.abs(moved.bounds.north) < 0.05 && Math.abs(moved.bounds.west) < 0.05);
assert.equal((await call("upload_template", { source: saved.source, requestKey: crypto.randomUUID() })).id, official.id);
for (const [body, status] of [
  [padded, 200],
  [padded + " ", 413],
]) {
  const r = await fetch(host + "/api/templates", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body,
  });
  assert.equal(r.status, status, await r.text());
}
console.log(
  "MCP tools, resource retrieval, D1 idempotency, visibility and upload boundaries passed.",
);
