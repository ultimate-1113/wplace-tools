import { generateRoad } from "../../road.js";
import { readDrawing } from "../../server/road-spec.js";
import { pngResponse } from "../../server/http.js";
export function onRequestGet({ request }) {
  try {
    const q = new URL(request.url).searchParams;
    const file = generateRoad(readDrawing(q.get("spec")));
    if (q.get("format") === "png") return pngResponse(file.image.dataUrl);
    return Response.json(file, {
      headers: { "Content-Disposition": 'attachment; filename="road.wplace"' },
    });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}
