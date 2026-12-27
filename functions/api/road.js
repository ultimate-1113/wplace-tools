import { generateRoadWithStats } from "../../road.js";
import { identifyDrawing } from "../../template-id.js";
import { readDrawing } from "../../server/road-spec.js";
import { pngResponse } from "../../server/http.js";
export async function onRequestGet({ request }) {
  try {
    const q = new URL(request.url).searchParams;
    const { template: file } = generateRoadWithStats(readDrawing(q.get("spec")));
    if (q.get("format") === "png") return pngResponse(file.image.dataUrl);
    return Response.json(await identifyDrawing(file), {
      headers: { "Content-Disposition": 'attachment; filename="road.wplace"' },
    });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}
