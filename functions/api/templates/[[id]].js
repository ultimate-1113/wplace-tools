import { catalog, getTemplate, share } from "../../../server/storage.js";
import { errorResponse, readText } from "../../../server/http.js";
import { mutationUser } from "../../../server/auth.js";
import { guardSubmission } from "../../../server/submission.js";
import { LIMIT } from "../../../template.js";
export async function onRequest({ request, params, env }) {
  try {
    const id = [params.id].flat().filter(Boolean).join("/");
    const query = new URL(request.url).searchParams;
    if (request.method === "GET") {
      if (!id) {
        const options = Object.fromEntries(query);
        if (query.has("ids")) options.ids = options.ids === "" ? [] : options.ids.split(",");
        return Response.json(await catalog(env.DB, options));
      }
      const { source, official } = await getTemplate(env.DB, id);
      return new Response(source, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "X-Template-Official": String(official),
        },
      });
    }
    if (request.method !== "POST" || id)
      return new Response(null, { status: 405 });
    const listed = query.get("listed") === "1";
    const user = await mutationUser(request, env, true);
    if (Number(request.headers.get("content-length")) > LIMIT)
      return Response.json({ error: "アップロード上限は1.5 MBです" }, { status: 413 });
    await guardSubmission(request, env, listed);
    const saved = await share(
      env.DB,
      await readText(request, LIMIT, "アップロード上限は1.5 MBです"),
      request.headers.get("Idempotency-Key"),
      listed,
      user?.id,
    );
    return Response.json({ id: saved, url: "/junctionTemplates?id=" + saved });
  } catch (e) {
    return errorResponse(e);
  }
}
