import { MOD_CHUNK, MOD_TILE, ZOOM_BASE, SCALE, checkWorld, parseWplaceURL, worldToLatLng, llzToWorldPixel, toLocal, toWplaceURL, toPixelCenterURL, worldPixelFromURL } from "./world.js";
export { worldPixelFromURL, toPixelCenterURL };

const MAP_CHUNK = 13;                 // 道路地図の1チャンク単位
const MAP_SCALE = MAP_CHUNK * (2 ** ZOOM_BASE); // = 6656 map幅を world(px) に換算
const ORIGIN = /* @__PURE__ */ llzToWorldPixel(25.170344214459675, 137.55629849677734); // 左上原点
const MAP_TOP_LEFT = { lat: 25.1662077952603, lng: 137.17010709052732 };
const MAP_BOTTOM_RIGHT = { lat: 24.34669656479751, lng: 138.43133755927732 };
const MAP_FIRST = /* @__PURE__ */ llzToWorldPixel(MAP_TOP_LEFT.lat, MAP_TOP_LEFT.lng);
const MAP_LAST = /* @__PURE__ */ llzToWorldPixel(MAP_BOTTOM_RIGHT.lat, MAP_BOTTOM_RIGHT.lng);
const WEST_INDIA_X = /* @__PURE__ */ llzToWorldPixel(0, 61.171962559277304).worldX; //https://wplace.live/?lat=25.163980434496008&lng=61.171962559277304&zoom=15
const EAST_INDIA_X = /* @__PURE__ */ llzToWorldPixel(0, 89.29696255927732).worldX; //https://wplace.live/?lat=21.81883150101222&lng=89.29696255927732&zoom=15

// ===== 道路地図URL → wplace世界URL =====
function roadUrlToWplaceUrl(roadUrl, outZoom = 15, cellCenter = false) {
  const { worldX, worldY } = worldPixelFromURL(roadUrl);
  if (!isRoadCell(worldX, worldY)) {
    throw new Error("入力URLは道路地図範囲外です。");
  }

  // 原点の小数部を残す。中心補正で隣のマスに出ないよう、現地の半画素分を確保する。
  const ratio = SCALE / MAP_SCALE;
  const margin = 0.5 / ratio;
  function offset(value, origin) {
    // 本家で共有し直しても同じ現地を指すよう、中心モードだけマス内の位置を固定する。
    if (cellCenter) value = Math.floor(value) + 0.5;
    const cell = Math.floor(value) - Math.floor(origin);
    return Math.max(cell + margin, Math.min(value - origin + 0.5, cell + 1 - margin));
  }
  const dx = offset(worldX, ORIGIN.worldX);
  const dy = offset(worldY, ORIGIN.worldY);
  const link = cellCenter ? toPixelCenterURL : toWplaceURL;
  return link((dx < 0 ? dx + MAP_SCALE : dx) * ratio, dy * ratio, outZoom);
}

// 隅の URL は境界線ではなくマスを指す。緯度への逆投影誤差に依存しない。
function isRoadCell(worldX, worldY) {
  const x = Math.floor(worldX), y = Math.floor(worldY);
  return x >= Math.floor(MAP_FIRST.worldX) && x <= Math.floor(MAP_LAST.worldX) &&
         y >= Math.floor(MAP_FIRST.worldY) && y <= Math.floor(MAP_LAST.worldY);
}

function isWithinRoadMapBounds(urlStr) {
  const { worldX, worldY } = worldPixelFromURL(urlStr);
  return isRoadCell(worldX, worldY);
}

// ===== wplace世界URL → 道路地図URL（逆変換） =====
function wplaceUrlToRoadUrls(urlStr, outZoom = 15, cellCenter = false) {
  const { worldX: W, worldY: Z } = worldPixelFromURL(urlStr);

  // wplace → map 相似縮小
  const bx = Math.floor(W * MAP_SCALE / SCALE);
  const by = Math.floor(Z * MAP_SCALE / SCALE);

  // インドの重複区間は右・左の順で、順変換もできる列だけを返す。
  const results = [];
  const link = cellCenter ? toPixelCenterURL : toWplaceURL;
  for (const cx of [bx, bx - MAP_SCALE]) {
    const rWorldX = ORIGIN.worldX + cx;
    const rWorldY = ORIGIN.worldY + by;
    if (isRoadCell(rWorldX, rWorldY)) results.push(link(rWorldX, rWorldY, outZoom));
  }

  if (!results.length) {
    throw new Error("入力座標は道路地図に対応しません。");
  }

  return results;
}

/* -----------------------------------------------------
 * map座標（標準表示）3桁固定
 * ----------------------------------------------------- */
function summarizeMap(pxInfo) {
  checkWorld(pxInfo.worldX, pxInfo.worldY);
  const c4 = toLocal(pxInfo.worldX, pxInfo.worldY, MOD_CHUNK);
  const mapX = (c4.x * MAP_CHUNK / MOD_CHUNK).toFixed(3);
  const mapY = (c4.y * MAP_CHUNK / MOD_CHUNK).toFixed(3);
  return `(${mapX}, ${mapY})`;
}

/* -----------------------------------------------------
 * 詳細表示（世界座標整数版）
 * ----------------------------------------------------- */
function summarizePointDetailed(label, pxInfo) {
  const x = Math.floor(pxInfo.worldX), y = Math.floor(pxInfo.worldY);
  const c4 = toLocal(x, y, MOD_CHUNK);
  const t1 = toLocal(x, y, MOD_TILE);
  return [
    `＜${label}＞`,
    `world(px): (${x}, ${y})`,
    `チャンク: [${c4.chunkX}, ${c4.chunkY}] (${c4.x}, ${c4.y})`,
    `タイル:   [${t1.chunkX}, ${t1.chunkY}] (${t1.x}, ${t1.y})`,
    `map座標: ${summarizeMap(pxInfo)}`
  ].join("\n");
}

export function pixelDistance(a, b) {
  return Math.abs(Math.floor(b) - Math.floor(a));
}

// Keep the spelling of +180 for route selection only, never for the projected column.
export function paintSegment(start, end) {
  const a = parseWplaceURL(start), b = parseWplaceURL(end);
  const eastEdge = (a.lng === 180) !== (b.lng === 180);
  return measurePaint(llzToWorldPixel(a.lat, a.lng), llzToWorldPixel(b.lat, b.lng), eastEdge);
}

function measurePaint(p1, p2, eastEdge = false) {
  checkWorld(p1.worldX, p1.worldY);
  checkWorld(p2.worldX, p2.worldY);
  const raw = pixelDistance(p1.worldX, p2.worldX);
  const dy = pixelDistance(p1.worldY, p2.worldY);
  const short = Math.min(raw, SCALE - raw);
  const requiresChoice = raw > SCALE / 2;
  const legacyChoice = eastEdge && raw < SCALE / 2;
  const canChoose = requiresChoice || (legacyChoice && raw > 0);
  return {
    p1, p2, requiresChoice, legacyChoice, canChoose, eastEdge,
    amount(width, overlap, wrap) {
      if (requiresChoice && typeof wrap !== 'boolean') throw new Error('日付変更線を跨ぐか指定してください');
      const dx = canChoose && wrap === false ? SCALE - short : short;
      const requiredPx = Math.max(0, Math.max(dx, dy) - 1) * width + Math.min(dx, dy) * overlap;
      return { dx, dy, requiredPx };
    },
  };
}

function paintAmount(p1, p2, width, overlap, wrap) {
  return measurePaint(p1, p2).amount(width, overlap, wrap);
}

export { MOD_CHUNK, MOD_TILE, ZOOM_BASE, SCALE, MAP_CHUNK, MAP_SCALE, ORIGIN, MAP_TOP_LEFT, MAP_BOTTOM_RIGHT, WEST_INDIA_X, EAST_INDIA_X, parseWplaceURL, worldToLatLng, llzToWorldPixel, toLocal, toWplaceURL, roadUrlToWplaceUrl, isWithinRoadMapBounds, wplaceUrlToRoadUrls, summarizeMap, summarizePointDetailed, paintAmount };
