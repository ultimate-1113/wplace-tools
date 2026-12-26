import { mutationUser, session } from "../../server/auth.js";
import { checkOrigin, errorResponse, HttpError, readText } from "../../server/http.js";
import { itemPermissions, managementPage, moderate, report } from "../../server/moderation.js";
import { guardReport } from "../../server/submission.js";

export async function onRequest({ request, env }) {
  try {
    if (request.method === "GET") {
      checkOrigin(request);
      const query = new URL(request.url).searchParams;
      const user = await session(request, env);
      if (query.has("id"))
        return Response.json(await itemPermissions(env.DB, query.get("id"), user));
      return Response.json(await managementPage(
        env.DB, query.get("view"), user, query.get("offset") ?? 0,
      ));
    }
    if (request.method !== "POST") return new Response(null, { status: 405 });
    checkOrigin(request, true);
    if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json")
      throw new HttpError(415, "JSON 形式で送信してください");
    const text = await readText(request, 1024, "送信内容が長すぎます");
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new HttpError(400, "JSON 形式を確認してください");
    }
    const { action, id, reason } = data ?? {};
    const user = await mutationUser(request, env, action === "report");
    if (action === "report") {
      await guardReport(request, env);
      await report(env.DB, id, reason);
    } else {
      await moderate(env.DB, id, action, user);
    }
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
