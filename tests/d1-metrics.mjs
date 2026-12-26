// Run with Wrangler on NODE_PATH. The binding is local and has no persisted data.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readdir, readFile } from "node:fs/promises";
import { share, catalog, catalogPage } from "../server/storage.js";
import { guardSubmission } from "../server/submission.js";
import { LIMIT } from "../template.js";

const { getPlatformProxy } = createRequire(import.meta.url)("wrangler");
const { env: { DB }, dispose } = await getPlatformProxy({
  configPath: "wrangler.local.jsonc", persist: false,
});
try {
  for (const file of (await readdir("migrations")).filter(f => f.endsWith(".sql")).sort()) {
    const sql = await readFile("migrations/" + file, "utf8");
    const statements = sql.replace(/^--.*$/gm, "").split(/;\s*(?:\r?\n|$)(?!\s*END;)/).filter(s => s.trim());
    await DB.batch(statements.map(s => DB.prepare(s)));
  }
  let metrics;
  function record(result) {
    if (process.argv.includes("--detail"))
      console.log(result.meta.rows_read, result.meta.rows_written);
    metrics.read += result.meta.rows_read;
    metrics.written += result.meta.rows_written;
    metrics.queries++;
    return result;
  }
  const db = {
    prepare(query) {
      let stmt = DB.prepare(query);
      return {
        bind(...params) {
          for (const value of params) if (typeof value === "string" && value.length > 1000)
            metrics.bodyBytes += Buffer.byteLength(value);
          stmt = stmt.bind(...params);
          return this;
        },
        get raw() { return stmt; },
        async all() { return record(await stmt.all()); },
        async first() { return (await this.all()).results[0] ?? null; },
        async run() { return record(await stmt.run()); },
      };
    },
    async batch(statements) {
      return (await DB.batch(statements.map(s => s.raw))).map(record);
    },
  };
  const results = {};
  async function measure(name, operation) {
    if (process.argv.includes("--detail")) console.log(name);
    metrics = { queries: 0, read: 0, written: 0, bodyBytes: 0 };
    const result = await operation();
    assert.ok(Number.isFinite(metrics.written), "D1 metrics unavailable");
    results[name] = metrics;
    return result;
  }
  const base = await DB.prepare("SELECT source FROM templates WHERE official=1").first("source");
  const body = JSON.stringify({ ...JSON.parse(base), name: "metrics" });
  const key = crypto.randomUUID();
  const submit = async (key, listed = true, source = body) => {
    await guardSubmission(new Request("https://example.test/"), { DB: db }, listed);
    return share(db, source, key, listed);
  };
  const id = await measure("publish", () => submit(key));
  assert.equal(await measure("retry", () => submit(key)), id);
  assert.equal(await measure("duplicate", () => submit(crypto.randomUUID())), id);
  await measure("unlisted", () => submit(crypto.randomUUID(), false));
  const large = body + " ".repeat(LIMIT - Buffer.byteLength(body));
  await measure("maxSize", () => submit(crypto.randomUUID(), true, large));
  await measure("catalog", () => catalog(db));
  await measure("favorites", () => catalog(db, { ids: [id] }));
  await DB.prepare(`WITH RECURSIVE seq(i) AS (
      VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<2000)
    INSERT INTO submission_limits(bucket,hits,expires_at)
      SELECT 'live-'||i,1,unixepoch()+60 FROM seq`).run();
  await measure("busy", () => submit(key));
  await DB.prepare(`WITH RECURSIVE seq(i) AS (
      VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<40)
    INSERT INTO submission_limits(bucket,hits,expires_at)
      SELECT 'expired-'||i,1,unixepoch()+60 FROM seq`).run();
  await DB.prepare("UPDATE submission_limits SET expires_at=1 WHERE bucket LIKE 'expired-%'").run();
  await measure("cleanup", () => guardSubmission(new Request("https://example.test/", {
    headers: { "CF-Connecting-IP": "192.0.2.1" },
  }), { DB: db }));
  await DB.prepare(`WITH RECURSIVE seq(i) AS (
      VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
    INSERT INTO templates(id,request_key,name,source,listed)
    SELECT printf('%016d',i),printf(':%016d',i),printf('road-%05d',i),'{}',1 FROM seq`).run();
  const { nextCursor } = await catalogPage(DB, { offset: 8988, limit: 12 });
  const byOffset = await measure("offset9000", () => catalogPage(db, { offset: 9000, limit: 12 }));
  const byCursor = await measure("cursor9000", () => catalogPage(db, { cursor: nextCursor, limit: 12 }));
  assert.deepEqual(byCursor, byOffset);
  assert.ok(results.cursor9000.read < 50, "cursor should seek, not scan earlier pages");
  console.table(results);
} finally {
  await dispose();
}
