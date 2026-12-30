import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/mcp.js";

async function call(name, args) {
  const request = new Request("https://example.test/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = await (await onRequest({ request, env: {} })).text();
  const { result, error } = JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body);
  assert.ok(result, JSON.stringify(error));
  return result;
}

test("MCP honors the explicit long route to +180 without changing the dateline cell", async () => {
  const at = lng => "https://wplace.live/?lat=0&lng=" + lng;
  const end = at(180);
  for (const [from, crossDateline, dx, requiredPx] of [
    [-179.999, false, 2047995, 10239970],
    [-179.999, true, 5, 20],
    [-179.999, undefined, 5, 20],
    [179.999, true, 6, 25],
    [179.999, false, 2047994, 10239965],
    [-180, undefined, 0, 0],
  ]) {
    const { structuredContent: paint } = await call("calculate_paint", { start: at(from), end, crossDateline });
    assert.equal(paint.dx, dx);
    assert.equal(paint.requiredPx, requiredPx);
  }
  const { structuredContent: point } = await call("url_to_coordinates", { url: end });
  assert.equal(point.worldX, 0);
});

test("MCP uses the selected Wplace cells even when the longitudes differ by exactly 180 degrees", async () => {
  const a = "https://wplace.live/?lat=0&lng=-178.58056640625";
  const b = "https://wplace.live/?lat=0&lng=1.41943359375";
  for (const [start, end, x] of [[a, b, 8074], [b, a, 1032075]]) {
    const { structuredContent: point } = await call("url_to_coordinates", { url: start });
    assert.equal(point.worldX, x);
    assert.equal((await call("calculate_paint", { start, end })).isError, true);
    for (const [crossDateline, dx] of [[true, 1023999], [false, 1024001]]) {
      const { structuredContent: paint } = await call("calculate_paint", { start, end, crossDateline });
      assert.equal(paint.dx, dx);
      assert.equal(paint.requiredPx, (dx - 1) * 5);
    }
    const { structuredContent: plan } = await call("plan_polyline", { start, end });
    const { structuredContent: center } = await call("url_to_coordinates", { url: plan.links[0] });
    assert.equal(center.worldX, x);
  }
});

test("MCP polyline center links preserve cells, not the original +180 spelling", async () => {
  const { structuredContent: plan } = await call("plan_polyline", {
    start: "https://wplace.live/?lat=0&lng=-179.999", end: "https://wplace.live/?lat=0&lng=180",
  });
  const [start, end] = plan.links;
  assert.deepEqual(plan.polylineWorld.map(p => p.x), [5, 0]);
  for (const crossDateline of [undefined, true, false]) {
    const { structuredContent: paint } = await call("calculate_paint", { start, end, crossDateline });
    assert.equal(paint.dx, 5);
    assert.equal(paint.requiredPx, 20);
  }
});

test("MCP rejects finish overflow instead of returning null and honors repeated-hour offsets", async () => {
  const failed = await call("estimate_finish", {
    date1: "2026-01-01T00:00Z", remaining1: 1000001, date2: "2026-04-11T00:00Z", remaining2: 1000000,
  });
  assert.equal(failed.isError, true);
  assert.match(failed.content[0].text, /完成予定日.*範囲/);
  assert.equal(failed.structuredContent, undefined);
  const { structuredContent: result } = await call("estimate_finish", {
    date1: "2026-11-01T01:30-04:00", remaining1: 120, date2: "2026-11-01T01:31-05:00", remaining2: 60,
  });
  assert.equal(result.minutes, 61);
  assert.equal(result.finishDate, "2026-11-01T07:32:00.000Z");
});
