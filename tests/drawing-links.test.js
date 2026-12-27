import test from "node:test";
import assert from "node:assert/strict";
import { generateRoad } from "../road.js";
import { toPixelCenterURL, SCALE } from "../utils.js";
import { prepareDrawing, readDrawing } from "../server/road-spec.js";
import { sharedRoadFields } from "../design-settings.js";
import { onRequestGet } from "../functions/api/road.js";
import { onRequest } from "../functions/mcp.js";

const origin = "https://rc-tools.wplaceoki.com";
const at = (x, y) => toPixelCenterURL(1372000 + x, 876007 + y, 15);
const center = at(0, 0);
const start = at(-110, 0), end = at(0, 110);
const get = url => onRequestGet({ request: new Request(url) });
const endpoint = spec => origin + "/api/road?spec=" + spec;
async function rpc(method, params) {
  const request = new Request(origin + "/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await (await onRequest({ request, env: {} })).text();
  const { result, error } = JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body);
  assert.ok(result && !result.isError, JSON.stringify(error || result?.content));
  return result;
}

for (const input of [
  { kind: "circle", center, radius: 33.5, spacing: 12 },
  { kind: "arc", center, radius: 40, startAngle: 325, endAngle: 85 },
  { kind: "clothoid", start, intersection: center, end, radius: 20, length: 10 },
  { kind: "line", start, end, width: 4, edge: 2, overlap: 0 },
  { kind: "polyline", points: [start, center, end], corner: "clothoid", spacing: 10 },
  { kind: "roundabout", center, radius: 20, rotation: 30, arms: 5, armLength: 15 },
  { kind: "cloverleaf", center, radius: 20 },
  { kind: "trumpet", center, radius: 20 },
]) {
  test(input.kind + " renders the original pixels and bounds with compact and legacy links", async () => {
    const original = generateRoad(input);
    const { spec } = prepareDrawing(input);
    const fields = sharedRoadFields(spec);
    const restored = {};
    for (const [key, value] of Object.entries(input)) {
      const text = fields.get(key);
      assert.notEqual(text, null);
      restored[key] = key === "points" ? text.split("\n") : typeof value === "number" ? Number(text) : text;
    }
    const drawn = generateRoad(restored);
    assert.deepEqual(drawn.image, original.image);
    assert.deepEqual(drawn.bounds, original.bounds);
    for (const s of [spec, encodeURIComponent(JSON.stringify(input))]) {
      const response = get(endpoint(s));
      assert.equal(response.status, 200);
      const file = await response.json();
      assert.deepEqual(file.image, original.image);
      assert.deepEqual(file.bounds, original.bounds);
    }
  });
}

test("legacy site links preserve their fields and malformed compact links are rejected", () => {
  const old = new URLSearchParams({ kind: "polyline", points: start + "&name=道路\n" + end, width: "3" });
  assert.deepEqual([...sharedRoadFields(old.toString())], [...old]);
  assert.throws(() => sharedRoadFields("v1.bad.0"), /作図条件/);
  for (const n of [0, 1, 129]) {
    assert.throws(() => prepareDrawing({ kind: "polyline", points: Array(n).fill(start) }), /128/);
  }
});

test("MCP plan links include the vertical leg and end at the requested cell", async () => {
  const { structuredContent: plan } = await rpc("tools/call", {
    name: "plan_polyline", arguments: { start: center, end: at(1, 1000), order: "b-first" },
  });
  assert.deepEqual(plan.errorPx, { dx: 0, dy: 0 });
  assert.deepEqual(plan.slopes, { start: "垂直", end: "20" });
  assert.deepEqual(plan.links, [center, at(0, 980), at(1, 1000)].map(url => url.replace("zoom=15", "zoom=18")));
});

test("128 annotated URLs fit a compact HTTP and MCP link without passing through metadata", async () => {
  const points = Array.from({ length: 128 }, (_, i) => at(i * 4, 0));
  const input = { kind: "polyline", corner: "sharp", points };
  const annotated = { ...input, points: points.map(url => url + "&select=1&name=道路") };
  assert.ok(endpoint(encodeURIComponent(JSON.stringify(annotated))).length > 16384);
  const { structuredContent: result } = await rpc("tools/call", { name: "generate_road", arguments: annotated });
  const expected = generateRoad(input);
  assert.equal(result.download, endpoint(prepareDrawing(input).spec));
  for (const uri of [result.preview, result.download, ...result.resources])
    assert.ok(Buffer.byteLength(uri) < 2048);
  assert.deepEqual((await get(result.download).json()).image, expected.image);
  const png = get(result.preview);
  assert.equal(png.headers.get("Content-Type"), "image/png");
  const bytes = Buffer.from(await png.arrayBuffer());
  for (const uri of [result.resources[0], "road://drawing/png/" + encodeURIComponent(JSON.stringify(input))]) {
    const { contents } = await rpc("resources/read", { uri });
    assert.equal(contents[0].blob, bytes.toString("base64"));
  }
  const { contents } = await rpc("resources/read", { uri: result.resources[1] });
  assert.deepEqual(JSON.parse(contents[0].text).bounds, expected.bounds);
});

test("invalid tokens and out-of-world packed points fail, including wrong point counts", () => {
  const { spec } = prepareDrawing({ kind: "line", start, end });
  const prefix = spec.slice(0, spec.lastIndexOf("."));
  for (const bad of ["v1...", "v1.x.0", prefix, spec + ".0", spec + "!", prefix + ".-1",
    prefix + "." + (SCALE * SCALE).toString(36), spec + "0".repeat(4096)]) {
    assert.throws(() => readDrawing(bad));
    assert.equal(get(endpoint(bad)).status, 400);
  }
});
