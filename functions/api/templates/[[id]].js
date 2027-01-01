import { catalogPage, getTemplate, share } from "../../../server/storage.js";
import { errorResponse, pngResponse, readText } from "../../../server/http.js";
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
        const { templates, nextCursor } = await catalogPage(env.DB, options);
        return Response.json(templates, {
          headers: nextCursor ? { "X-Next-Cursor": nextCursor } : {},
        });
      }
      const { source, official, listed } = await getTemplate(env.DB, id);
      if (query.get("format") === "png") return pngResponse(JSON.parse(source).image.dataUrl);
      return new Response(source, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          ...(query.get("download") === "1" && {
            "Content-Disposition": 'attachment; filename="template.wplace"',
          }),
          "X-Content-Type-Options": "nosniff",
          "X-Template-Official": String(official),
          "X-Template-Listed": official || listed ? "1" : "0",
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
