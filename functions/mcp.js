import {
  McpServer,
  createMcpHandler,
  ResourceNotFoundError,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import * as core from "../utils.js";
import { calcFinishFromTwoPoints } from "../finish-time.js";
import { generateRoadWithStats } from "../road.js";
import { identifyDrawing } from "../template-id.js";
import { prepareDrawing, readDrawing } from "../server/road-spec.js";
import { palette } from "../palette.js";
import { catalogPage, get, share } from "../server/storage.js";
import { HttpError } from "../server/http.js";
import { LIMIT, checkedSource } from "../template.js";
import { guardSubmission } from "../server/submission.js";
import { neutralSource } from "../neutral.js";
import { overlayInfo } from "../overlay-geometry.js";
const point = core.worldPixelFromURL;
function submissionSource(source) {
  // Match REST's UTF-8 decoder: count the BOM toward the limit, then remove just one.
  return source.startsWith("\uFEFF") ? checkedSource(source).slice(1) : source;
}

function instant(s) {
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?$/.test(
      s,
    )
  )
    throw Error("日時形式を確認してください");
  const calendar = new Date(s.slice(0, 16) + "Z");
  if (
    !Number.isFinite(+calendar) ||
    calendar.toISOString().slice(0, 16) !== s.slice(0, 16)
  )
    throw Error("存在しない日時です");
  const date = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(s) ? s : s + "+09:00");
  if (!Number.isFinite(+date)) throw Error("日時形式を確認してください");
  return date;
}
export function server(db, origin, guard) {
  const m = new McpServer({ name: "wplace-road-tools", version: "1.0.0" });
  function tool(name, description, schema, run, readOnly = true) {
    m.registerTool(
      name,
      {
        description,
        inputSchema: z.object(schema),
        annotations: { readOnlyHint: readOnly },
      },
      async (input) => {
        try {
          const data = await run(input);
          return {
            structuredContent: data,
            content: [{ type: "text", text: JSON.stringify(data) }],
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text", text: e.message }],
          };
        }
      },
    );
  }
  const url = z.string().url(),
    pair = { start: url, end: url };
  tool(
    "convert_map_url",
    "地図URL変換ツール",
    {
      url,
      mode: z.enum(["forward", "reverse"]).default("forward"),
      zoom: z.number().min(0).max(22).default(20),
      cellCenter: z.boolean().default(false).describe("本家で再共有する場合はマス中心を基準に変換"),
    },
    (p) => ({
      urls:
        p.mode === "forward"
          ? [core.roadUrlToWplaceUrl(p.url, p.zoom, p.cellCenter)]
          : core.wplaceUrlToRoadUrls(p.url, p.zoom, p.cellCenter),
    }),
  );
  tool("url_to_coordinates", "URL座標変換ツール", { url }, (p) => {
    const v = point(p.url);
    return {
      ...v,
      worldX: Math.floor(v.worldX),
      worldY: Math.floor(v.worldY),
      raw: { x: v.worldX, y: v.worldY },
    };
  });
  tool(
    "plan_polyline",
    "折れ線プランナー",
    { ...pair, order: z.enum(["auto", "a-first", "b-first"]).default("auto") },
    (p) => {
      const xy = (url) => {
        const v = point(url);
        return { x: v.worldX, y: v.worldY };
      };
      const plan = core.planPolylineWorld(
        xy(p.start),
        xy(p.end),
        core.SLOPE_SET,
        { order: p.order },
      );
      return {
        ...plan,
        slopes: core.polylineSlopes(plan),
        links: plan.polylineWorld.map((v) => core.toPixelCenterURL(v.x, v.y, 18)),
        details: core.buildDebugText(plan),
      };
    },
  );
  tool(
    "calculate_paint",
    "ペイント量計算ツール（requiredPx は両端を除く区間の見積もり。塗り済み分は未反映）",
    {
      ...pair,
      width: z.number().int().positive().default(5),
      overlap: z.union([z.literal(0), z.literal(1)]).default(1),
      crossDateline: z.boolean().describe("日付変更線の経路を選ぶ場合は true で短い方、false で長い方（経度 +180° の端点を含む）").optional(),
    },
    (p) => {
      const segment = core.paintSegment(p.start, p.end);
      return {
        ...segment.amount(p.width, p.overlap, p.crossDateline),
        map: [segment.p1, segment.p2].map(core.summarizeMap),
      };
    },
  );
  tool(
    "estimate_finish",
    "完成予定日計算（人数は1人あたり100px/42分で換算）",
    {
      date1: z.string(),
      remaining1: z.number().int().nonnegative(),
      date2: z.string(),
      remaining2: z.number().int().nonnegative(),
    },
    (p) =>
      JSON.parse(
        JSON.stringify(
          calcFinishFromTwoPoints(
            instant(p.date1),
            p.remaining1,
            instant(p.date2),
            p.remaining2,
          ),
        ),
      ),
  );
  const swatch = z.enum(Object.values(palette));
  const road = {
    kind: z.enum(["circle", "arc", "clothoid", "line", "polyline", "roundabout", "cloverleaf", "trumpet"]),
    radius: z.number().optional(),
    points: z.array(url).min(2).max(128).optional(),
    corner: z.enum(["sharp", "arc", "clothoid"]).optional(),
    spacing: z.number().optional(),
    arms: z.number().int().min(3).max(8).optional(),
    rotation: z.number().optional(),
    armLength: z.number().optional(),
    center: url.optional(),
    start: url.optional(),
    intersection: url.optional(),
    end: url.optional(),
    length: z.number().optional(),
    startAngle: z.number().optional(),
    endAngle: z.number().optional(),
    width: z.number().int().min(1).max(128).optional(),
    edge: z.number().int().min(0).max(64).describe("道路幅の半分以下。省略時は幅1なら0、それ以外は1").optional(),
    overlap: z.union([z.literal(0), z.literal(1)]).optional(),
    color: swatch.optional(),
    edgeColor: swatch.optional(),
  };
  tool("generate_road", "道路作図・プレビュー・ダウンロード（paintedPx は非透明画素数。overlay.tooLarge は要分割、clipped は緯度範囲外）", road, (p) => {
    const { spec, params } = prepareDrawing(p);
    const { template: file, paintedPx } = generateRoadWithStats(params),
      base = origin + "/api/road?spec=" + spec;
    return {
      width: file.image.width,
      height: file.image.height,
      paintedPx,
      overlay: overlayInfo(file),
      bounds: file.bounds,
      preview: base + "&format=png",
      download: base,
      resources: ["png", "file"].map((f) => "road://drawing/" + f + "/" + spec),
    };
  });
  m.registerResource(
    "drawing",
    new ResourceTemplate("road://drawing/{format}/{spec}", { list: undefined }),
    {},
    async (uri, { format, spec }) => {
      const { template: t } = generateRoadWithStats(readDrawing(spec));
      return {
        contents: [
          format === "png"
            ? {
                uri: uri.href,
                mimeType: "image/png",
                blob: t.image.dataUrl.split(",")[1],
              }
            : {
                uri: uri.href,
                mimeType: "application/json",
                text: JSON.stringify(await identifyDrawing(t)),
              },
        ],
      };
    },
  );
  tool("list_templates", "公開テンプレート一覧（official は公式マーク）", {
    q: z.string().max(256).optional(),
    official: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(2304).optional().describe("前の応答の nextCursor。検索条件は同じまま offset なしで指定"),
    offset: z.number().int().nonnegative().default(0),
  }, p => catalogPage(db, p));
  m.registerResource(
    "shared-template",
    new ResourceTemplate("road://shared/{id}/{format}", { list: undefined }),
    {},
    async (uri, { id, format }) => {
      const source = await get(db, id).catch(error => {
        if (error instanceof HttpError && error.status === 404)
          throw new ResourceNotFoundError(uri.href);
        throw error;
      });
      return {
        contents: [
          format === "png"
            ? {
                uri: uri.href,
                mimeType: "image/png",
                blob: JSON.parse(source).image.dataUrl.split(",")[1],
              }
            : { uri: uri.href, mimeType: "application/json", text: source },
        ],
      };
    },
  );
  tool(
    "get_template",
    "テンプレート取得",
    { id: z.string().regex(/^[a-zA-Z0-9_-]{16}$/) },
    async (p) => {
      const source = await get(db, p.id);
      return {
        source,
        overlay: overlayInfo(JSON.parse(source)),
        download: origin + "/api/templates/" + p.id + "?download=1",
        resources: ["png", "file"].map((f) => "road://shared/" + p.id + "/" + f),
      };
    },
  );
  const submission = {
    source: z.string().max(LIMIT),
    requestKey: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
    turnstileToken: z.string().max(2048).optional(),
  };
  tool(
    "upload_template",
    ".wplace を一覧に公開（UTF-8 で1,500,000バイトまで）",
    { ...submission, hideLocation: z.boolean().default(false) },
    async (p) => {
      await guard(true, p.turnstileToken);
      const original = submissionSource(p.source);
      const source = p.hideLocation ? await neutralSource(original) : original;
      const id = await share(db, source, p.requestKey, true);
      return { id, url: origin + "/junctionTemplates?id=" + id, overlay: overlayInfo(JSON.parse(source)) };
    },
    false,
  );
  tool(
    "share_template",
    "共有リンクを発行",
    submission,
    async (p) => {
      await guard(false, p.turnstileToken);
      const source = submissionSource(p.source);
      const id = await share(db, source, p.requestKey);
      return { id, url: origin + "/junctionTemplates?id=" + id, overlay: overlayInfo(JSON.parse(source)) };
    },
    false,
  );
  return m;
}
export function onRequest({ request, env }) {
  const origin = new URL(request.url).origin;
  if (request.headers.has("Origin") && request.headers.get("Origin") !== origin)
    return new Response(null, { status: 403 });
  return createMcpHandler(() => server(env.DB, origin,
    (listed, token) => guardSubmission(request, env, listed, token))).fetch(request);
}
