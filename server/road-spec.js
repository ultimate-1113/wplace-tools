import { point } from "../road-geometry.js";
import { SCALE } from "../utils.js";
import { decodeJSON, encodeJSON } from "./encoding.js";

const options = [
  "kind", "radius", "corner", "spacing", "arms", "rotation", "armLength",
  "length", "startAngle", "endAngle", "width", "edge", "overlap", "color", "edgeColor",
];

function fields(kind) {
  if (kind === "line") return ["start", "end"];
  if (kind === "clothoid") return ["start", "intersection", "end"];
  if (kind === "polyline") return null;
  return ["center"];
}

function settings(input) {
  const out = {};
  for (const key of options) {
    if (Object.hasOwn(input, key)) out[key] = input[key];
  }
  return out;
}

function withLocations(params, points) {
  const keys = fields(params.kind);
  if (keys) {
    if (points.length !== keys.length) throw Error();
    for (let i = 0; i < keys.length; i++) params[keys[i]] = points[i];
  } else {
    if (points.length < 2 || points.length > 128) throw Error();
    params.points = points;
  }
  return params;
}

// Project once. Only the chosen cells, not the source URLs or their extra
// query parameters, are needed to reproduce the drawing.
export function prepareDrawing(input) {
  const keys = fields(input.kind);
  const urls = keys ? keys.map(key => input[key]) : input.points;
  if (!keys && (!Array.isArray(urls) || urls.length < 2 || urls.length > 128))
    throw Error("地点URLを2～128件指定してください");
  const cells = urls.map((url, i) => {
    try {
      return point(url);
    } catch (error) {
      if (keys) throw error;
      throw Error(`${i + 1}番目の地点: ${error.message}`);
    }
  });
  const params = settings(input);
  // SCALE squared fits exactly in 42 bits, at most nine base-36 characters.
  const ids = cells.map(({ x, y }) => (y * SCALE + x).toString(36));
  const spec = ["v1", encodeJSON(params), ...ids].join(".");
  return { spec, params: withLocations(params, cells) };
}

export function readDrawing(spec) {
  try {
    if (typeof spec !== "string") throw Error();
    if (!spec.startsWith("v1.")) {
      // Legacy HTTP and MCP links can arrive either decoded or URI-encoded.
      return JSON.parse(spec.startsWith("{") ? spec : decodeURIComponent(spec));
    }
    if (spec.length > 4096) throw Error();
    const [, token, ...ids] = spec.split(".");
    if (ids.length > 128) throw Error();
    const params = settings(decodeJSON(token));
    const points = ids.map(id => {
      if (!/^[0-9a-z]{1,9}$/.test(id)) throw Error();
      const n = parseInt(id, 36);
      if (n >= SCALE * SCALE) throw Error();
      return { x: n % SCALE, y: Math.floor(n / SCALE) };
    });
    return withLocations(params, points);
  } catch {
    throw Error("作図条件を確認してください");
  }
}
