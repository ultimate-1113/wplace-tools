import { finishLogin, logout, oauthEnabled, session, startLogin } from "../../../server/auth.js";
import { checkOrigin, errorResponse, HttpError } from "../../../server/http.js";
import { turnstileKey } from "../../../server/submission.js";
import { itemPermissions } from "../../../server/moderation.js";
import { validId } from "../../../server/storage.js";

export async function onRequest({ request, params, env }) {
  try {
    const { action } = params;
    const oauth = oauthEnabled(request, env);
    if (action === "session" && request.method === "GET") {
      checkOrigin(request);
      const user = await session(request, env);
      const id = request.headers.get("X-Template-ID");
      return Response.json({
        oauth,
        siteKey: turnstileKey(env),
        user: user && { id: user.id, login: user.login, admin: user.admin, csrf: user.csrf },
        access: user && validId(id) ? await itemPermissions(env.DB, id, user) : undefined,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    if (!oauth) throw new HttpError(403, "ログインは無効です");
    if (action === "login" && request.method === "POST") return await startLogin(request, env);
    if (action === "callback" && request.method === "GET") return await finishLogin(request, env);
    if (action === "logout" && request.method === "POST") return await logout(request, env);
    return new Response(null, { status: 405 });
  } catch (error) {
    return errorResponse(error);
  }
}
