import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { crc32, deflateSync } from "node:zlib";
import { generateRoad } from "../road.js";
import { catalog, catalogPage, get, share } from "../server/storage.js";
import { guardSubmission } from "../server/submission.js";
import { onRequest as templates } from "../functions/api/templates/[[id]].js";
import { onRequest as auth } from "../functions/api/auth/[action].js";
import { onRequest as moderation } from "../functions/api/moderation.js";
import { onRequest as mcp } from "../functions/mcp.js";
import { submissionHeaders } from "../moderation.js";
import { LIMIT, parseTemplate } from "../template.js";

const origin = "https://roads.example";
const migrations = new URL("../migrations/", import.meta.url);
const official = "irJkh26b4BwCLtlQ";
const uuid = () => crypto.randomUUID();

// Run the real migrations and SQL, wrapping node:sqlite with D1's result shapes.
function setup(t, beforeUpgrade, beforeCompact) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync(migrations).filter(f => f.endsWith(".sql")).sort()) {
    if (file.startsWith("0007")) beforeUpgrade?.(sql);
    if (file.startsWith("0008") && beforeCompact?.(sql) === false) break;
    sql.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const DB = {
    prepare(query) {
      const stmt = sql.prepare(query);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        execute() { return { results: stmt.all(...args).map(row => ({ ...row })) }; },
        async all() { return this.execute(); },
        async first() { return stmt.get(...args) ?? null; },
        async run() { return { meta: stmt.run(...args) }; },
      };
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const results = statements.map(stmt => stmt.execute());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = { DB };
  const original = sql.prepare("SELECT source FROM templates WHERE official=1").get().source;
  const source = name => JSON.stringify({ ...JSON.parse(original), name });
  function call(path, options = {}) {
    const request = new Request(origin + "/api/" + path, options);
    const [route, param] = path.split("?")[0].split("/");
    const handler = { templates, auth, moderation }[route];
    return handler({ env, request, params: { id: param, action: param } });
  }
  const submit = (body, headers, listed = true) => call("templates" + (listed ? "?listed=1" : ""), {
    method: "POST", body, headers: { "Idempotency-Key": uuid(), ...headers },
  });
  const act = (action, id, headers, reason = "spam") => call("moderation", {
    method: "POST", body: JSON.stringify({ id, action, reason }),
    headers: { Origin: origin, "Content-Type": "application/json", ...headers },
  });
  return { sql, env, DB, source, original, call, submit, act };
}

test("catalog: literal search, official first, pagination, ids are a public-only intersection", async t => {
  const { DB, source, call } = setup(t);
  const first = await share(DB, source("A%_Road"), uuid(), true);
  const second = await share(DB, source("B road"), uuid(), true);
  const link = await share(DB, source("A%_Road"), uuid());
  const rows = await catalog(DB);
  assert.deepEqual(rows, [
    { id: official, name: "ラウンドアバウト", official: true },
    { id: first, name: "A%_Road", official: false },
    { id: second, name: "B road", official: false },
  ]);
  assert.deepEqual(await catalog(DB, { q: "rOad", limit: 1, offset: 1 }), [rows[2]]);
  assert.deepEqual(await catalog(DB, { q: "%_", ids: [second, first, link, first] }), [rows[1]]);
  assert.deepEqual(await catalog(DB, { q: "' OR 1=1 --" }), []);
  assert.deepEqual(await catalog(DB, { ids: [] }), []);
  assert.deepEqual(await catalog(DB, { ids: [link] }), []);
  assert.deepEqual(await catalog(DB, { ids: [first], official: true }), []);
  assert.deepEqual(await catalog(DB, { ids: Array(50).fill(first), limit: 100 }), [rows[1]]);
  const list = async query => (await call("templates?" + query)).json();
  assert.deepEqual(await list("ids="), []);
  assert.deepEqual(await list("official=1&q=アバ&ids=" + [first, official]), [rows[0]]);
  assert.deepEqual(await list("official=false&limit=1&offset=2"), [rows[2]]);
  assert.deepEqual(await list("ids=" + [link, second]), [rows[2]]);
  for (const query of ["official=x", "limit=101", "limit=0", "offset=-1", "offset=1.2",
    "ids=bad", "ids=" + Array(51).fill(first), "q=" + "a".repeat(257)])
    assert.equal((await call("templates?" + query)).status, 400, query);
});

test("catalog cursor crosses official boundary, duplicate names and removed rows", async t => {
  const { DB, sql, call, source } = setup(t);
  const name = "合流 %_ &/+- 道路";
  for (let i = 0; i < 9; i++) {
    const id = await share(DB, source(name) + " ".repeat(i), uuid(), true);
    if (i < 3) sql.prepare("UPDATE templates SET official=1 WHERE id=?").run(id);
    if (i === 4) sql.prepare("UPDATE templates SET state='hidden' WHERE id=?").run(id);
  }
  await share(DB, source(name), uuid(), false);
  const q = "%_";
  const expected = await catalog(DB, { q });
  assert.equal(expected.length, 8);
  const page = async (cursor, only = false) => {
    const params = new URLSearchParams({ limit: 2, q, official: only });
    if (cursor) params.set("cursor", cursor);
    const r = await call("templates?" + params);
    assert.equal(r.status, 200);
    return { items: await r.json(), next: r.headers.get("X-Next-Cursor") };
  };
  const first = await page();
  const second = await page(first.next);
  const third = await page(second.next);
  const fourth = await page(third.next);
  assert.equal(fourth.next, null);
  assert.deepEqual([...first.items, ...second.items, ...third.items, ...fourth.items], expected);
  assert.deepEqual(await page(first.next, true), { items: [expected[2]], next: null });
  assert.deepEqual((await catalogPage(DB, { q, offset: 2, limit: 2 })).nextCursor, second.next);
  sql.prepare("UPDATE templates SET state='hidden' WHERE id=?").run(second.items.at(-1).id);
  assert.deepEqual(await page(second.next), third);
  for (const invalid of ["", "!", "e30", "a".repeat(2305), second.next + "&offset=1",
    second.next + "&ids=" + official, second.next + "&official=1"]) {
    assert.equal((await call("templates?cursor=" + invalid)).status, 400);
  }
});

test("PNG requests contain image bytes only and preserve the original download", async t => {
  const { call, original } = setup(t);
  const r = await call("templates/" + official + "?format=png");
  assert.equal(r.headers.get("Content-Type"), "image/png");
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),
    Buffer.from(JSON.parse(original).image.dataUrl.split(",")[1], "base64"));
  assert.equal(await (await call("templates/" + official)).text(), original);
});

test("PNG checksums gate REST and MCP submissions, not existing template reads", async t => {
  const { DB, sql, submit, env, call } = setup(t);
  const road = generateRoad({
    kind: "line", start: { x: 100, y: 100 }, end: { x: 104, y: 100 }, width: 1, edge: 0,
  });
  const prefix = "data:image/png;base64,";
  const png = Buffer.from(road.image.dataUrl.slice(prefix.length), "base64");
  const source = bytes => JSON.stringify({
    ...road, image: { ...road.image, dataUrl: prefix + bytes.toString("base64").replace(/=+$/, "") },
  });
  const broken = Buffer.from(png);
  broken[broken.indexOf("IDAT") + 4] ^= 1;
  const body = source(broken);
  assert.equal(parseTemplate(body).id, road.id);
  const response = await submit(body);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /PNG/);
  const result = await rpc(env, body);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /PNG/);
  for (const name of ["PLTE", "tRNS"]) {
    const damaged = Buffer.from(png);
    damaged[damaged.indexOf(name) + 4] ^= 1;
    await assert.rejects(share(DB, source(damaged), uuid()), { status: 400 }, name);
  }
  assert.equal(sql.prepare("SELECT count(*) AS n FROM template_retries").get().n, 0);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM templates").get().n, 1);

  const id = await share(DB, source(png), uuid());
  sql.prepare("UPDATE templates SET source=? WHERE id=?").run(body, id);
  assert.equal(await (await call("templates/" + id)).text(), body);
  const preview = await call("templates/" + id + "?format=png");
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), broken);
});

function chunk(name, bytes) {
  const out = Buffer.alloc(12 + bytes.length);
  out.writeUInt32BE(bytes.length);
  out.write(name, 4);
  out.set(bytes, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}

function indexedBody(original, rows, width = 2, height = 1, {
  beforePalette = [], beforeData = [], afterData = [],
} = {}) {
  const template = JSON.parse(original);
  const prefix = "data:image/png;base64,";
  const signature = Buffer.from(template.image.dataUrl.slice(prefix.length), "base64").subarray(0, 8);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 3], 8);
  const data = Buffer.concat([signature, chunk("IHDR", header), ...beforePalette,
    chunk("PLTE", [0,0,0, 1,2,3]), ...beforeData,
    chunk("IDAT", deflateSync(Buffer.from(rows))), ...afterData, chunk("IEND", [])]);
  template.image = { width, height, dataUrl: prefix + data.toString("base64") };
  return JSON.stringify(template);
}

test("REST and MCP reject ambiguous transparency only on new uploads", async t => {
  const { submit, env, sql, original, call } = setup(t);
  const clear = chunk("tRNS", [0]), reversed = chunk("tRNS", [255, 0]);
  const body = chunks => indexedBody(original, [0, 0, 1], 2, 1, chunks);
  const duplicate = body({ beforeData: [clear, reversed] });
  for (const source of [
    duplicate, body({ beforePalette: [clear] }), body({ afterData: [clear] }),
    body({ beforeData: [chunk("tRNS", [])] }), body({ beforeData: [chunk("tRNS", [0, 1, 2])] }),
    indexedBody(original, Buffer.alloc(2049 * 2049), 2048, 2049, { beforeData: [clear, reversed] }),
  ]) {
    const response = await submit(source);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /透過色/);
    const result = await rpc(env, source);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /透過色/);
  }
  assert.equal(sql.prepare("SELECT count(*) AS n FROM template_retries").get().n, 0);
  const partial = body({ beforeData: [chunk("tRNS", [127])] });
  const { id } = await (await submit(partial)).json();
  assert.equal(await (await call("templates/" + id)).text(), partial);
  assert.ok((await rpc(env, partial)).structuredContent.id);
  sql.prepare("UPDATE templates SET source=? WHERE id=?").run(duplicate, id);
  assert.equal(await (await call("templates/" + id)).text(), duplicate);
  const preview = await call("templates/" + id + "?format=png");
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()),
    Buffer.from(parseTemplate(duplicate).image.dataUrl.split(",")[1], "base64"));
});

test("REST and MCP reject invalid scanlines even when all checksums match", async t => {
  const { submit, env, sql, original } = setup(t);
  const body = (...args) => indexedBody(original, ...args);
  for (const rows of [[0, 0], [0, 0, 0, 0], [5, 1, 0], [1, 1, 1]]) {
    const source = body(rows);
    assert.equal(parseTemplate(source).image.width, 2);
    assert.equal((await submit(source)).status, 400);
    assert.match((await rpc(env, source)).content[0].text, /PNG/);
  }
  assert.equal(sql.prepare("SELECT count(*) AS n FROM template_retries").get().n, 0);
  assert.equal((await submit(body([1, 1, 255]))).status, 200);
  assert.equal((await submit(body(Buffer.alloc(2049 * 2049), 2048, 2049))).status, 200);
});

test("PNG uploads check each IDAT checksum including split and empty chunks", async t => {
  const { DB, original } = setup(t);
  const template = JSON.parse(original);
  const prefix = "data:image/png;base64,";
  const png = Buffer.from(template.image.dataUrl.slice(prefix.length), "base64");
  const start = png.indexOf("IDAT") - 4;
  const end = start + 8 + png.readUInt32BE(start);
  function idat(data) {
    const chunk = Buffer.alloc(12 + data.length);
    chunk.writeUInt32BE(data.length);
    chunk.write("IDAT", 4);
    chunk.set(data, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    return chunk;
  }
  const empty = idat([]), tail = idat(png.subarray(start + 10, end));
  function source() {
    const bytes = Buffer.concat([png.subarray(0, start), idat(png.subarray(start + 8, start + 10)),
      empty, tail, png.subarray(end + 4)]);
    template.image.dataUrl = prefix + bytes.toString("base64").replace(/=+$/, "");
    return JSON.stringify(template);
  }
  const valid = source();
  assert.equal(await get(DB, await share(DB, valid, uuid())), valid);
  for (const chunk of [empty, tail]) {
    chunk[chunk.length - 1] ^= 1;
    await assert.rejects(share(DB, source(), uuid()), { status: 400 });
    chunk[chunk.length - 1] ^= 1;
  }
});

test("0008 preserves live limits and single-use tokens, and bounds each cleanup", async t => {
  const { sql } = setup(t, null, db => {
    db.exec(`INSERT INTO submission_limits VALUES
      ('previous',20,unixepoch()+55), ('token:active',1,unixepoch()+260), ('expired',1,1)`);
  });
  assert.equal(sql.prepare("SELECT hits FROM submission_limits WHERE bucket='previous'").get().hits, 20);
  assert.equal(sql.prepare("SELECT count(*) n FROM submission_limits").get().n, 2);
  assert.equal(sql.prepare(`INSERT INTO submission_limits VALUES('token:active',1,unixepoch()+300)
    ON CONFLICT DO NOTHING`).run().changes, 0);
  assert.equal(sql.prepare("SELECT name FROM sqlite_schema WHERE name='templates_catalog'").get(), undefined);
  assert.ok(sql.prepare("SELECT name FROM sqlite_schema WHERE name='templates_public_catalog'").get());
  sql.exec(`WITH RECURSIVE seq(i) AS (
      VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<40
    ) INSERT INTO submission_limits SELECT 'old-'||i,1,unixepoch()+120 FROM seq;
    UPDATE submission_limits SET expires_at=1 WHERE bucket LIKE 'old-%';`);
  const count = () => sql.prepare("SELECT count(*) n FROM submission_limits WHERE expires_at=1").get().n;
  sql.exec("INSERT INTO submission_limits VALUES ('new',1,unixepoch()+45)");
  assert.equal(count(), 8);
  sql.exec("UPDATE submission_limits SET hits=2 WHERE bucket='new'");
  assert.equal(count(), 8);
  sql.exec("INSERT INTO submission_limits VALUES ('another',1,unixepoch()+45)");
  assert.equal(count(), 0);
});

test("new code supports 0007 during rollout without restarting a rate window", async t => {
  const { sql, source, submit } = setup(t, null, () => false);
  const now = Math.floor(Date.now() / 60000) * 60 + 5;
  t.mock.method(Date, "now", () => now * 1000);
  sql.function("unixepoch", () => Math.floor(Date.now() / 1000));
  const body = source("rollout");
  const headers = { "Idempotency-Key": uuid() };
  const { id } = await (await submit(body, headers)).json();
  assert.ok(id);
  sql.exec(readFileSync(new URL("0008_compact_writes.sql", migrations), "utf8"));
  assert.equal((await (await submit(body, headers)).json()).id, id);
  assert.equal(sql.prepare("SELECT hits FROM submission_limits").get().hits, 2);
  assert.equal((await submit(source("changed"), headers)).status, 409);
});

test("legacy IDs survive migration; retries are bounded, atomic and never reassign ownership", async t => {
  const old = uuid(), legacy = "legacy1234567890";
  const { DB, sql, original, source } = setup(t, db => {
    db.prepare(`INSERT INTO templates(id,request_key,name,source)
      SELECT ?,?,name,source FROM templates WHERE official=1`).run(legacy, old);
    db.prepare("INSERT INTO template_requests VALUES(?,?)").run(old, legacy);
  });
  assert.equal(await share(DB, original, old), legacy);
  await assert.rejects(share(DB, original, old, true), { status: 409 });
  assert.equal(await share(DB, original, uuid(), true, "42"), official);
  const key = uuid(), body = source("abc");
  const id = await share(DB, body, key, true, "42");
  assert.equal(await share(DB, body, key, true), id);
  assert.equal(await share(DB, body, uuid(), true, "51"), id);
  await assert.rejects(share(DB, body, key), { status: 409 });
  await assert.rejects(share(DB, source("other"), key, true), { status: 409 });
  assert.equal(sql.prepare("SELECT owner_id FROM templates WHERE id=?").get(id).owner_id, "42");
  assert.equal(sql.prepare("SELECT count(*) AS n FROM templates").get().n, 3);
  assert.equal(sql.prepare("SELECT owner_id FROM templates WHERE official=1").get().owner_id, null);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM template_retries WHERE length(key_hash)=32").get().n, 3);
  assert.equal(sql.prepare("SELECT * FROM template_requests WHERE request_key=?").get(key), undefined);
  sql.exec("UPDATE template_retries SET expires_at=1");
  const link = await share(DB, body, key);
  assert.notEqual(link, id);
  assert.equal(await share(DB, original, old), legacy);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM template_retries WHERE expires_at=1").get().n, 0);
  const race = uuid();
  const results = await Promise.allSettled(["x", "y"].map(s => share(DB, source(s), race)));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.find(r => r.status === "rejected").reason.status, 409);
});

test("REST preserves UTF-8 byte limits, anonymous flows and direct reads without settings", async t => {
  const { source, submit, call, act, env } = setup(t);
  const text = source("道");
  const exact = text + " ".repeat(LIMIT - Buffer.byteLength(text));
  const response = await submit(exact, {}, false);
  assert.equal(response.status, 200);
  const { id } = await response.json();
  assert.equal(await (await call("templates/" + id)).text(), exact);
  assert.equal((await call("templates/" + id)).headers.get("X-Template-Official"), "0");
  assert.equal((await call("templates/" + id)).headers.get("X-Template-Listed"), "0");
  const publicId = (await (await submit(text)).json()).id;
  assert.equal((await call("templates/" + publicId)).headers.get("X-Template-Listed"), "1");
  assert.equal((await call("templates/" + official)).headers.get("X-Template-Listed"), "1");
  assert.equal((await call("templates/" + official)).headers.get("X-Template-Official"), "1");
  assert.equal((await submit(exact + " ")).status, 413);
  assert.equal((await submit(text, { "Content-Length": LIMIT + 1 })).status, 413);
  assert.equal((await submit(new Uint8Array([0xff]))).status, 400);
  assert.equal((await submit(text, { Origin: "https://bad.example" })).status, 403);
  assert.equal((await submit(text, { "Idempotency-Key": "bad" })).status, 400);
  assert.equal((await submit(text, { "X-CSRF-Token": "stale" })).status, 401);
  assert.equal((await act("report", id)).status, 200);
  assert.equal((await act("report", id, { Origin: "null" })).status, 403);
  assert.equal((await act("report", id, {}, "invalid")).status, 400);
  assert.equal((await act("delete", id, { Cookie: "admin=1", "X-Admin": "true" })).status, 401);
  assert.equal((await call("moderation?view=reports")).status, 401);
  env.GITHUB_ADMIN_IDS = "1";
  env.GITHUB_CLIENT_ID = "partial";
  assert.equal((await call("auth/login", { method: "POST" })).status, 403);
  assert.equal((await call("auth/callback?code=bad")).status, 403);
  assert.deepEqual(await (await call("auth/session")).json(), { oauth: false, siteKey: null, user: null });
  t.mock.method(globalThis, "fetch", url => {
    assert.equal(url, "/api/auth/session");
    return call("auth/session");
  });
  assert.deepEqual(await submissionHeaders(false), {});
});

async function mcpRequest(env, method, params, headers) {
  const request = new Request(origin + "/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await (await mcp({ request, env })).text();
  return JSON.parse(body.startsWith("event:") ? body.split("data: ")[1].split("\n")[0] : body);
}

async function rpc(env, source, headers, { name = "share_template", ...extra } = {}) {
  const params = { name, arguments: { requestKey: uuid(), source, ...extra } };
  return (await mcpRequest(env, "tools/call", params, headers)).result;
}

test("REST and MCP publish the same repaired file and reuse its ID on retries", async t => {
  const { DB, original, env, submit, call } = setup(t);
  const input = JSON.parse(original);
  delete input.id;
  input.name = "\u3000";
  input.image.dataUrl = input.image.dataUrl.split(",")[1];
  const body = JSON.stringify(input), key = uuid();
  const r = await submit(body, { "Idempotency-Key": key });
  assert.equal(r.status, 200);
  const { id } = await r.json();
  const stored = await get(DB, id), file = JSON.parse(stored);
  assert.ok(file.id && file.name.trim());
  assert.equal(file.image.dataUrl, "data:image/png;base64," + input.image.dataUrl);
  assert.equal((await rpc(env, body, {}, { name: "upload_template", requestKey: key })).structuredContent.id, id);
  assert.equal((await rpc(env, stored, {}, { name: "upload_template" })).structuredContent.id, id);
  const link = (await rpc(env, body)).structuredContent.id;
  assert.notEqual(link, id);
  assert.equal(await get(DB, link), stored);
  const png = await call("templates/" + link + "?format=png");
  assert.deepEqual(Buffer.from(await png.arrayBuffer()), Buffer.from(input.image.dataUrl, "base64"));
});

test("new shares reject invalid opacity, but legacy GET and MCP downloads preserve original bytes", async t => {
  const { sql, env, submit, original, call } = setup(t);
  const body = JSON.stringify({ ...JSON.parse(original), id: "", opacity: 1.1 }, null, 2);
  const response = await submit(body);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /opacity/);
  for (const options of [{}, { name: "upload_template", hideLocation: true }]) {
    const result = await rpc(env, body, {}, options);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /opacity/);
  }
  assert.equal(sql.prepare("SELECT count(*) AS n FROM template_retries").get().n, 0);
  sql.prepare("UPDATE templates SET source=? WHERE id=?").run(body, official);
  const { result } = await mcpRequest(env, "tools/call", { name: "get_template", arguments: { id: official } });
  assert.equal(result.structuredContent.source, body);
  const path = "templates/" + official;
  assert.equal(result.structuredContent.download, origin + "/api/" + path + "?download=1");
  for (const suffix of ["", "?download=0", "?download=1"]) {
    const file = await call(path + suffix);
    assert.equal(file.headers.get("Content-Disposition"),
      suffix === "?download=1" ? 'attachment; filename="template.wplace"' : null);
    assert.equal(await file.text(), body);
  }
  const preview = await call(path + "?download=1&format=png");
  assert.equal(preview.headers.get("Content-Type"), "image/png");
  assert.equal(preview.headers.get("Content-Disposition"), null);
});

test("ID repair cannot push a new REST or MCP share past the UTF-8 limit", async t => {
  const { env, submit, original, DB } = setup(t);
  const input = { ...JSON.parse(original), id: "", extra: "" };
  input.extra = "x".repeat(LIMIT - 36 - Buffer.byteLength(JSON.stringify(input)));
  const body = JSON.stringify(input);
  const { id } = await (await submit(body, {}, false)).json();
  assert.equal(Buffer.byteLength(await get(DB, id)), LIMIT);
  assert.equal((await rpc(env, body)).structuredContent.id, id);
  input.extra += "x";
  const overflow = JSON.stringify(input);
  assert.ok(Buffer.byteLength(overflow) < LIMIT);
  const response = await submit(overflow);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /1\.5 MB/);
  const result = await rpc(env, overflow);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /1\.5 MB/);
});

test("MCP resource reads distinguish hidden and deleted templates from DB errors in both protocols", async t => {
  const { DB, env, sql, source } = setup(t);
  const body = source("shared"), id = await share(DB, body, uuid());
  const read = (uri, modern) => {
    const version = "2026-07-28", method = "resources/read";
    if (!modern) return mcpRequest(env, method, { uri });
    return mcpRequest(env, method, { uri, _meta: {
      "io.modelcontextprotocol/protocolVersion": version,
      "io.modelcontextprotocol/clientCapabilities": {},
      "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    } }, { "MCP-Protocol-Version": version, "Mcp-Method": method, "Mcp-Name": uri });
  };
  for (const state of ["active", "hidden", "deleted", "unavailable"]) {
    if (state === "unavailable") {
      t.mock.method(DB, "prepare", () => ({
        bind() { return this; },
        async first() { throw Error("database down"); },
      }));
    } else sql.prepare("UPDATE templates SET state=? WHERE id=?").run(state, id);
    for (const format of ["png", "file"]) {
      const uri = "road://shared/" + id + "/" + format;
      for (const modern of [false, true]) {
        const { result, error } = await read(uri, modern);
        if (state === "active") {
          const item = result.contents[0];
          assert.equal(item.uri, uri);
          if (format === "png") assert.equal(item.blob, JSON.parse(body).image.dataUrl.split(",")[1]);
          else assert.equal(item.text, body);
        } else if (state === "unavailable") {
          assert.equal(error.code, -32603);
          assert.doesNotMatch(error.message, /database down/);
        } else {
          assert.equal(error.code, -32602);
          assert.equal(error.data.uri, uri);
        }
      }
    }
  }
});

test("MCP strips one leading BOM like REST, after counting bytes and before hiding location", async t => {
  const { env, original, submit, DB } = setup(t);
  const upload = (source, hideLocation = false) =>
    rpc(env, source, {}, { name: "upload_template", hideLocation });
  const bom = "\uFEFF";
  assert.equal((await upload(bom + original)).structuredContent.id, official);
  assert.equal((await upload(bom + original, true)).structuredContent.id,
    (await upload(original, true)).structuredContent.id);
  const text = " \n" + original + "\t ";
  const exact = bom + text + " ".repeat(LIMIT - Buffer.byteLength(bom + text));
  const { id } = await (await submit(exact, {}, false)).json();
  assert.equal((await rpc(env, exact)).structuredContent.id, id);
  assert.equal(await get(DB, id), exact.slice(1));
  for (const invalid of [bom + bom + original, " " + bom + original, exact + " "]) {
    assert.equal((await rpc(env, invalid)).isError, true);
    assert.equal((await upload(invalid, true)).isError, true);
  }
});

test("MCP and REST share an atomic D1 budget independent of X-Forwarded-For", async t => {
  const { env, sql, source, submit, act } = setup(t);
  t.mock.method(Date, "now", () => 1800000000100);
  sql.function("unixepoch", () => Math.floor(Date.now() / 1000));
  const headers = { "CF-Connecting-IP": "192.0.2.1" };
  const body = source("road");
  const result = await rpc(env, body, headers);
  assert.ok(result.structuredContent.id);
  const request = new Request(origin, { headers });
  for (let i = 1; i < 20; i++) await guardSubmission(request, env, i % 2 === 0);
  const denied = await submit(body, { ...headers, "X-Forwarded-For": "192.0.2.2" });
  assert.equal(denied.status, 429);
  assert.equal(denied.headers.get("Retry-After"), "60");
  assert.equal((await rpc(env, body, headers)).isError, true);
  assert.equal((await submit(body, { "CF-Connecting-IP": "192.0.2.2" })).status, 200);
  for (let i = 0; i < 6; i++)
    assert.equal((await act("report", result.structuredContent.id, headers)).status, i < 5 ? 200 : 429);
  const counters = sql.prepare("SELECT * FROM submission_limits").all();
  assert.equal(counters.length, 3);
  assert.doesNotMatch(JSON.stringify(counters), /192\.0\.2/);
  Date.now.mock.mockImplementation(() => 1800000060100);
  await guardSubmission(request, env);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM submission_limits").get().n, 1);
});

test("Turnstile is fail-closed, checks hostname and action, and fences concurrent redemption", async t => {
  const { env, call, source, submit, act } = setup(t);
  const body = source("road");
  env.TURNSTILE_SECRET_KEY = "test-secret";
  assert.equal((await submit(body)).status, 503);
  env.TURNSTILE_SITE_KEY = "site";
  assert.doesNotMatch(await (await call("auth/session")).text(), /test-secret/);
  const token = value => ({ "X-Turnstile-Token": value });
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const data = JSON.parse(opts.body);
    seen.push([url, opts.redirect, data.secret, data.response]);
    if (data.response === "timeout") throw Error(data.secret);
    return Response.json({
      success: data.response !== "invalid",
      hostname: data.response === "foreign" ? "elsewhere.example" : "roads.example",
      action: data.response === "link" ? "share" : data.response === "abuse" ? "report" : "publish",
    });
  });
  assert.equal((await submit(body)).status, 403);
  assert.equal((await submit(body, token("a".repeat(2049)))).status, 403);
  assert.equal(seen.length, 0);
  for (const value of ["invalid", "foreign", "link"])
    assert.equal((await submit(body, token(value))).status, 403);
  assert.deepEqual(seen[0], [
    "https://challenges.cloudflare.com/turnstile/v0/siteverify", "error", "test-secret", "invalid",
  ]);
  const unavailable = await submit(body, token("timeout"));
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch(await unavailable.text(), /test-secret/);
  const pair = await Promise.all([submit(body, token("publish")), submit(body, token("publish"))]);
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 403]);
  const { id } = await pair.find(r => r.ok).json();
  assert.equal((await act("report", id, token("other"))).status, 403);
  assert.equal((await act("report", id, token("abuse"))).status, 200);
  assert.ok((await rpc(env, body, {}, { turnstileToken: "link" })).structuredContent.id);
  assert.equal((await rpc(env, body)).isError, true);
});

function github(t, ctx) {
  const { env, call } = ctx;
  Object.assign(env, {
    APP_ORIGIN: origin, GITHUB_CLIENT_ID: "client", GITHUB_CLIENT_SECRET: "client-secret",
    GITHUB_ADMIN_IDS: "42, 128",
  });
  const requests = [];
  let userId;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    if (url === "https://github.com/login/oauth/access_token")
      return Response.json({ access_token: "provider-token" });
    if (url === "https://api.github.com/user")
      return Response.json({ id: userId, login: "untrusted-login", site_admin: true });
    throw Error("unexpected provider");
  });
  const headers = { Origin: origin, "X-Requested-With": "moderation" };
  async function begin() {
    const start = await call("auth/login", { method: "POST", headers });
    assert.equal(start.status, 200);
    const url = new URL((await start.json()).url);
    const flow = start.headers.get("Set-Cookie");
    assert.match(flow, /^__Host-wp-flow=.+; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/);
    const cookie = flow.split(";")[0];
    const callback = "auth/callback?code=temporary&state=" + url.searchParams.get("state");
    return { cookie, url, callback };
  }
  async function login(id, initial) {
    userId = id;
    const { cookie, callback } = initial ?? await begin();
    const response = await call(callback, { headers: { Cookie: cookie } });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("Location"), origin + "/junctionTemplates");
    const cookies = response.headers.getSetCookie();
    assert.ok(cookies.some(value => value.startsWith("__Host-wp-flow=;") && value.includes("Max-Age=0")));
    const session = cookies.find(value => value.startsWith("__Host-wp-session="));
    assert.match(session, /; Path=\/; Max-Age=28800; Secure; HttpOnly; SameSite=Lax$/);
    const Cookie = session.split(";")[0];
    const info = await (await call("auth/session", { headers: { Cookie } })).json();
    assert.equal(info.user.login, "untrusted-login");
    assert.equal(info.user.admin, id === 42 || id === 128);
    assert.match(info.user.csrf, /^[\w-]{43}$/);
    assert.doesNotMatch(JSON.stringify(info), /client-secret|provider-token|token_hash|user_id/);
    assert.ok(!JSON.stringify(info).includes(Cookie.split("=")[1]));
    return { Cookie, Origin: origin, "X-CSRF-Token": info.user.csrf };
  }
  return { login, begin, requests, headers };
}

test("OAuth pins HTTPS origin, binds one-use state to a PKCE cookie, and revokes sessions", async t => {
  const ctx = setup(t);
  const { env, sql, call, submit, source } = ctx;
  const { begin, login, requests, headers } = github(t, ctx);
  env.APP_ORIGIN = "https://attacker.example";
  assert.equal((await call("auth/login", { method: "POST", headers })).status, 403);
  env.APP_ORIGIN = origin;
  assert.equal((await call("auth/login", { method: "POST", headers: { Origin: origin } })).status, 403);
  assert.equal((await call("auth/login", { method: "POST",
    headers: { ...headers, Origin: "https://other.example" } })).status, 403);
  const { cookie, callback, url } = await begin();
  assert.equal(url.origin + url.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(url.searchParams.get("scope"), "");
  assert.equal(url.searchParams.get("redirect_uri"), origin + "/api/auth/callback");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  const verifier = cookie.split("=")[1];
  assert.equal(url.searchParams.get("code_challenge"), Buffer.from(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(verifier))).toString("base64url"));
  assert.ok(!url.href.includes(verifier));
  assert.equal((await call(callback)).status, 403);
  assert.equal((await call(callback + "&state=other", { headers: { Cookie: cookie } })).status, 403);
  assert.equal((await call(callback, { headers: { Cookie: (await begin()).cookie } })).status, 403);
  assert.equal(requests.length, 0);
  const user = await login(4, { cookie, callback });
  assert.equal((await call(callback, { headers: { Cookie: cookie } })).status, 403);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(r => r.options.redirect === "error"));
  assert.equal(requests[0].options.body.get("code_verifier"), verifier);
  assert.equal(requests[0].options.body.get("client_secret"), "client-secret");
  assert.equal(requests[1].options.headers.Authorization, "Bearer provider-token");
  const stored = JSON.stringify(sql.prepare("SELECT * FROM login_sessions").all());
  assert.ok(!stored.includes(user.Cookie.split("=")[1]));
  assert.doesNotMatch(stored, /provider-token|client-secret/);
  assert.equal((await submit(source("denied"), { Cookie: user.Cookie })).status, 403);
  assert.equal((await submit(source("denied"), { ...user, "X-CSRF-Token": "wrong" })).status, 403);
  const logout = headers => call("auth/logout", { method: "POST", headers });
  assert.equal((await logout({ ...user, Origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await logout({ Cookie: user.Cookie, Origin: origin })).status, 403);
  const result = await logout(user);
  assert.match(result.headers.get("Set-Cookie"), /Max-Age=0/);
  assert.equal((await logout(user)).status, 401);
  const admin = await login(42);
  sql.exec("UPDATE login_sessions SET expires_at=0");
  assert.equal((await call("moderation?view=reports", { headers: admin })).status, 401);
  const expired = await begin();
  sql.exec("UPDATE login_states SET expires_at=0");
  assert.equal((await call(expired.callback, { headers: { Cookie: expired.cookie } })).status, 403);
});

test("only authenticated item views include permissions in the uncached session", async t => {
  const ctx = setup(t);
  const { call, source, submit } = ctx;
  const { login } = github(t, ctx);
  const owner = await login(4);
  const { id } = await (await submit(source("session"), owner)).json();
  const read = async (headers, target = id) => {
    const r = await call("auth/session", { headers: { ...headers, "X-Template-ID": target } });
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    return r.json();
  };
  const session = await read(owner);
  assert.equal(session.user.id, "4");
  assert.deepEqual(session.access, { manage: true, hidden: false, report: true });
  assert.deepEqual((await read(await login(7))).access, { manage: false, hidden: false, report: true });
  assert.deepEqual((await read(owner, official)).access, { manage: false, hidden: false, report: false });
  assert.equal((await read({})).access, undefined);
  assert.equal((await read(owner, "invalid")).access, undefined);
});

test("partial challenge configuration blocks submissions, not secure account management", async t => {
  const ctx = setup(t);
  const { call, env, submit, source, act } = ctx;
  const { login, requests } = github(t, ctx);
  const owner = await login(4);
  const { id } = await (await submit(source("account"), owner)).json();
  env.TURNSTILE_SITE_KEY = "partial";
  const foreign = { ...owner, Origin: "https://bad.example" };
  for (const path of ["auth/session", "moderation?view=mine", "moderation?id=" + id])
    assert.equal((await call(path, { headers: foreign })).status, 403);
  const config = await (await call("auth/session", { headers: owner })).json();
  assert.equal(config.siteKey, false);
  assert.equal(config.user.csrf, owner["X-CSRF-Token"]);
  assert.equal((await submit(source("denied"), owner)).status, 503);
  assert.equal((await act("report", id, owner)).status, 503);
  assert.equal((await act("hide", id, owner)).status, 200);
  assert.equal((await call("auth/logout", { method: "POST", headers: owner })).status, 200);
  assert.equal(requests.length, 2);
});

test("provider failures do not disclose secrets or mint a login session", async t => {
  const ctx = setup(t);
  const { begin } = github(t, ctx);
  const { callback, cookie } = await begin();
  globalThis.fetch.mock.mockImplementation(async () => Response.json(
    { error: "client-secret", access_token: "provider-token" }, { status: 502 },
  ));
  const response = await ctx.call(callback, { headers: { Cookie: cookie } });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /client-secret|provider-token/);
  assert.equal(ctx.sql.prepare("SELECT count(*) AS n FROM login_sessions").get().n, 0);
  assert.equal((await ctx.call(callback, { headers: { Cookie: cookie } })).status, 403);
});

test("reports, owner/admin checks, official protection and tombstones apply to all reads and retries", async t => {
  const ctx = setup(t);
  const { call, env, sql, source, submit, act, DB, original } = ctx;
  const { login } = github(t, ctx);
  const owner = await login(4), other = await login(7), admin = await login(128);
  const body = source("mine"), key = uuid();
  const { id } = await (await submit(body, { ...owner, "Idempotency-Key": key })).json();
  const { id: link } = await (await submit(body, owner, false)).json();
  assert.equal((await (await submit(body, other)).json()).id, id);
  const anonymous = await share(DB, source("anonymous"), uuid(), true);
  await submit(source("anonymous"), other);
  const page = (view, headers) => call("moderation?view=" + view, { headers });
  const items = async (view, headers) => (await (await page(view, headers)).json()).items;
  assert.deepEqual((await items("mine", owner)).map(i => i.id).sort(), [id, link].sort());
  assert.deepEqual(await items("mine", other), []);
  assert.equal((await page("reports", other)).status, 403);
  assert.equal((await act("delete", anonymous, other)).status, 404);
  assert.equal((await act("hide", id, { ...owner, "X-CSRF-Token": other["X-CSRF-Token"] })).status, 403);
  assert.equal((await act("hide", id, { ...owner, Origin: "null" })).status, 403);
  assert.equal((await act("hide", id, other)).status, 404);
  for (const action of ["hide", "delete", "report"])
    assert.equal((await act(action, official, admin)).status, 404);
  assert.equal(await get(DB, official), original);
  assert.equal((await act("report", id)).status, 200);
  assert.equal((await act("report", id, other)).status, 200);
  assert.deepEqual(await items("reports", admin), [
    { id, name: "mine", state: "active", listed: 1, reason: "spam", hits: 2 },
  ]);
  assert.equal((await act("dismiss", id, owner)).status, 403);
  assert.equal((await act("dismiss", id, admin)).status, 200);
  assert.deepEqual(await items("reports", admin), []);
  assert.equal((await act("report", id)).status, 200);
  assert.equal((await act("hide", id, owner)).status, 200);
  assert.deepEqual(await items("reports", admin), []);
  assert.deepEqual(await catalog(DB, { ids: [id] }), []);
  assert.equal((await call("templates/" + id)).status, 404);
  assert.equal((await call("templates/" + id + "?format=png")).status, 404);
  await assert.rejects(get(DB, id), { status: 404 });
  assert.equal((await act("report", id)).status, 404);
  assert.equal((await submit(body, { "Idempotency-Key": key })).status, 409);
  assert.equal((await submit(body)).status, 409);
  const access = async headers => (await call("moderation?id=" + id, { headers })).json();
  assert.deepEqual(await access(owner), { manage: true, report: false, hidden: true });
  assert.deepEqual(await access(other), { manage: false, report: false, hidden: false });
  assert.equal((await act("delete", id, owner)).status, 200);
  const removed = sql.prepare("SELECT * FROM templates WHERE id=?").get(id);
  assert.equal(removed.source + removed.name, "");
  assert.equal(removed.owner_id, null);
  assert.equal(removed.state, "deleted");
  assert.equal((await submit(body)).status, 409);
  assert.equal(await get(DB, link), body);
  assert.equal((await act("hide", anonymous, admin)).status, 200);
  assert.equal((await act("delete", link, admin)).status, 200);
  env.GITHUB_ADMIN_IDS = "1280";
  assert.equal((await act("delete", anonymous, admin)).status, 404);
  env.GITHUB_CLIENT_SECRET = "";
  assert.equal((await act("delete", anonymous, admin)).status, 401);
  assert.equal((await page("mine", owner)).status, 401);
});
