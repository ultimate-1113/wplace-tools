import { HttpError } from "./http.js";
import { pageNumber, validId } from "./storage.js";

const missing = () => new HttpError(404, "操作できるテンプレートが見つかりません");
const pageSize = 20;

export async function itemPermissions(db, id, user) {
  if (!validId(id)) throw missing();
  const item = await db.prepare(`SELECT owner_id,state FROM templates
    WHERE id=? AND official=0 AND state!='deleted'`).bind(id).first();
  const manage = !!(item && user && (user.admin || item.owner_id === user.id));
  return { report: item?.state === "active", manage, hidden: manage && item.state === "hidden" };
}

export async function managementPage(db, view, user, offset) {
  if (!user) throw new HttpError(401, "ログインが必要です");
  offset = pageNumber(offset, 0);
  let query;
  if (view === "mine") {
    query = db.prepare(`SELECT id,name,state,listed FROM templates
      WHERE owner_id=? AND official=0 AND state!='deleted' ORDER BY id LIMIT ? OFFSET ?`)
      .bind(user.id, pageSize + 1, offset);
  } else if (view === "reports" && user.admin) {
    query = db.prepare(`SELECT t.id,t.name,t.state,t.listed,r.reason,r.hits
      FROM template_reports r JOIN templates t ON t.id=r.template_id
      WHERE t.official=0 AND t.state='active'
      ORDER BY r.updated_at DESC,r.template_id DESC,r.reason DESC LIMIT ? OFFSET ?`)
      .bind(pageSize + 1, offset);
  } else {
    throw new HttpError(403, "この一覧は表示できません");
  }
  const { results } = await query.all();
  return { items: results.slice(0, pageSize), more: results.length > pageSize };
}

export async function report(db, id, reason) {
  if (!validId(id) || !["spam", "abuse", "rights", "other"].includes(reason))
    throw new HttpError(400, "通報内容を確認してください");
  const row = await db.prepare(`INSERT INTO template_reports(template_id,reason,updated_at)
    SELECT id,?,unixepoch() FROM templates WHERE id=? AND official=0 AND state='active'
    ON CONFLICT(template_id,reason) DO UPDATE SET hits=hits+1,updated_at=excluded.updated_at
    RETURNING hits`).bind(reason, id).first();
  if (!row) throw missing();
}

export async function moderate(db, id, action, user) {
  if (!user) throw new HttpError(401, "ログインが必要です");
  if (!validId(id)) throw missing();
  if (action === "dismiss" && user.admin) {
    const result = await db.prepare(`DELETE FROM template_reports WHERE template_id=?
      AND EXISTS(SELECT 1 FROM templates WHERE id=? AND official=0)`).bind(id, id).run();
    if (!result.meta.changes) throw missing();
    return;
  }
  if (action !== "hide" && action !== "delete")
    throw new HttpError(403, "この操作はできません");

  // Check ownership and official status on the write, not just when rendering the UI.
  const change = action === "hide" ? "state='hidden'" :
    "state='deleted',source='',name='',listed=0,owner_id=NULL";
  const [result] = await db.batch([
    db.prepare(`UPDATE templates SET ${change}
      WHERE id=? AND official=0 AND state!='deleted' AND (?=1 OR owner_id=?) RETURNING id`)
      .bind(id, Number(user.admin), user.id),
    db.prepare(`DELETE FROM template_reports WHERE template_id=?
      AND EXISTS(SELECT 1 FROM templates WHERE id=? AND official=0 AND state!='active')`)
      .bind(id, id),
  ]);
  if (!result.results.length) throw missing();
}
