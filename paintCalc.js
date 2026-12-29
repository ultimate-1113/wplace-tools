import './menu.js';
import { restoreConditions, setupCalculator } from './form-tools.js';
import { paintSegment, summarizeMap, summarizePointDetailed } from './map-tools.js';
/* -----------------------------------------------------
 * メイン処理
 * ----------------------------------------------------- */
const form = document.getElementById("paint-form");
const longRouteId = "paint-form-v2";

function loadPaint(id, fields, params) {
  const sourceId = params.get("calc") === longRouteId ? longRouteId : id;
  return restoreConditions(sourceId, fields, params);
}

function savedRoute(params, segment) {
  const versions = params.getAll("routeVersion");
  const routes = params.getAll("crossDateline");
  const legacy = versions.length === 0 && params.get("calc") !== longRouteId;
  if (legacy && !routes.length && !segment.requiresChoice) {
    // Links made after normalization but before versioning used the short route here.
    return segment.canChoose ? true : undefined;
  }
  if (routes.length === 1 && (legacy || (versions.length === 1 && versions[0] === "2"))) {
    if (routes[0] === "true") return true;
    // Older links treated +180 as the far edge. Ask before changing a saved long route.
    if (routes[0] === "false" && !(legacy && segment.legacyChoice)) return false;
  }
  throw new Error("「計算する」を押して日付変更線の経路を選び直してください");
}

setupCalculator(form, "URL解析エラー: ", (replay) => {
  const url1 = document.getElementById("startUrlInput").value.trim();
  const url2 = document.getElementById("endUrlInput").value.trim();
  const roadWidth = document.getElementById("roadWidth").valueAsNumber;
  const overlapWidth = Number(document.getElementById("overlapWidth").value);

  const segment = paintSegment(url1, url2);
  const { p1, p2 } = segment;
  let wrap;

  if (replay) {
    wrap = savedRoute(replay, segment);
  } else if (segment.canChoose) {
    wrap = confirm(
      "2地点が日付変更線(±180°)を跨いでいる可能性があります。\n" +
      "OK: 日付変更線を跨ぐ（短い方）\n" +
      "キャンセル: 跨がない（長い方）"
    );
  }

  const { dx, dy, requiredPx } = segment.amount(roadWidth, overlapWidth, wrap);

  // ===== 標準表示 =====
  document.getElementById("deltaXY").textContent =
    `dx = ${dx} px\ndy = ${dy} px`;

  document.getElementById("requiredPx").textContent =
    `${requiredPx} px`;

  document.getElementById("mapBoth").textContent =
    `地点1 map座標: ${summarizeMap(p1)}\n` +
    `地点2 map座標: ${summarizeMap(p2)}`;

  // ===== 詳細 =====
  document.getElementById("debug").textContent =
    summarizePointDetailed("地点1", p1) + "\n\n" +
    summarizePointDetailed("地点2", p2) + "\n\n" +
    `道路幅 = ${roadWidth}\n重ね幅 = ${overlapWidth}`;
  if (wrap === undefined) return;
  const route = { crossDateline: wrap, routeVersion: 2 };
  // Old readers ignore route flags when the projected cells are close together.
  if (!wrap && segment.canChoose && !segment.requiresChoice) route.calc = longRouteId;
  return route;
}, { load: loadPaint });
