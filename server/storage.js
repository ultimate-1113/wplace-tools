import { parseTemplate } from "../template.js";
import { digest, hash, HttpError } from "./http.js";

export function validId(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{16}$/.test(id);
}

function storageError() {
  throw new HttpError(503, "テンプレートの保存先に接続できません");
}

export function pageNumber(value, min, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new HttpError(400, "ページの指定を確認してください");
  return value;
}

export async function catalog(db, { q = "", official = false, limit = 50, offset = 0, ids } = {}) {
  limit = pageNumber(limit, 1, 100);
  offset = pageNumber(offset, 0);
  if (typeof q !== "string" || q.length > 256 || q.includes("\0") ||
      ![true, false, 1, 0, "1", "0", "true", "false"].includes(official))
    throw new HttpError(400, "検索条件を確認してください");
  const where = ["state='active'", "(official=1 OR listed=1)"];
  const values = [];
  if ([true, 1, "1", "true"].includes(official)) where.push("official=1");
  if (q) {
    where.push("instr(lower(name),lower(?))>0");
    values.push(q);
  }
  if (ids !== undefined) {
    if (!Array.isArray(ids) || ids.length > 50 || !ids.every(validId))
      throw new HttpError(400, "テンプレートIDは50件以内で指定してください");
    if (!ids.length) return [];
    where.push(`id IN (${ids.map(() => "?").join(",")})`);
    values.push(...ids);
  }
  const { results } = await db.prepare(`SELECT id,name,official FROM templates
    WHERE ${where.join(" AND ")} ORDER BY official DESC,name,id LIMIT ? OFFSET ?`)
    .bind(...values, limit, offset).all().catch(storageError);
  return results.map(row => ({ ...row, official: !!row.official }));
}

export async function getTemplate(db, id) {
  if (!validId(id)) throw new HttpError(404, "テンプレートが見つかりません");
  const row = await db
    .prepare("SELECT source,official FROM templates WHERE id=? AND state='active'")
    .bind(id)
    .first()
    .catch(storageError);
  if (!row) throw new HttpError(404, "テンプレートが見つかりません");
  return row;
}

export async function get(db, id) {
  return (await getTemplate(db, id)).source;
}

export async function share(db, source, key, listed = false, ownerId = null) {
  if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{16,128}$/.test(key))
    throw new HttpError(400, "再送キーを指定してください");
  let t;
  try {
    t = parseTemplate(source);
  } catch (error) {
    throw new HttpError(400, error instanceof SyntaxError ? ".wplace 形式を確認してください" : error.message);
  }
  if (t.name.length > 256) throw new HttpError(400, "名前は256文字以内で指定してください");
  const id = (await hash((listed ? "listed:" : "unlisted:") + source)).slice(0, 16);
  const retry = await digest(key);
  // Reserve the key and create the body in one transaction;
  // a duplicate (even an anonymous or official one) never acquires a new owner.
  const [, inserted] = await db.batch([
    db.prepare(`INSERT INTO template_retries(key_hash,template_id,expires_at)
      SELECT ?,?,unixepoch()+86400
      WHERE NOT EXISTS(SELECT 1 FROM template_requests WHERE request_key=?)
        AND NOT EXISTS(SELECT 1 FROM templates WHERE request_key=?)
        AND NOT EXISTS(SELECT 1 FROM templates WHERE id=? AND state!='active')
      ON CONFLICT(key_hash) DO UPDATE SET template_id=excluded.template_id,expires_at=excluded.expires_at
      WHERE expires_at<=unixepoch()`).bind(retry, id, key, key, id),
    db.prepare(`INSERT INTO templates(id,request_key,name,source,listed,owner_id)
      SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM template_retries
        WHERE key_hash=? AND template_id=? AND expires_at>unixepoch())
      ON CONFLICT(id) DO NOTHING RETURNING id`)
      .bind(id, ":" + id, t.name, source, Number(listed), ownerId, retry, id),
  ]).catch(storageError);
  // A fresh insert already proves the bytes and visibility. Only collisions,
  // retries and legacy keys need a second, byte-for-byte comparison.
  if (inserted.results.length) return inserted.results[0].id;
  const saved = await db.prepare(`SELECT id,(source=? AND listed=?) AS matches FROM templates
    WHERE state='active' AND id=COALESCE(
      (SELECT template_id FROM template_requests WHERE request_key=?),
      (SELECT id FROM templates WHERE request_key=?),
      (SELECT template_id FROM template_retries WHERE key_hash=? AND expires_at>unixepoch()))`)
    .bind(source, Number(listed), key, key, retry).first().catch(storageError);
  if (!saved?.matches)
    throw new HttpError(409, "共有IDまたは再送キーを使用できません");
  return saved.id;
}
