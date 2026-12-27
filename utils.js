// =====================
// wplace Utility Module
// =====================

// ===== 定数 =====
const MOD_CHUNK = 4000;   // チャンク（mod4000）
const MOD_TILE  = 1000;   // タイル（mod1000）
const ZOOM_BASE = 9;      // 内部座標系固定ズーム（wplace仕様）
const SCALE     = MOD_CHUNK * Math.pow(2, ZOOM_BASE); // = 4000 * 2^9 = 2048000
// template.js と同じく、外周を小数8桁に丸めた座標も受け付ける。
const MAX_LAT = /* @__PURE__ */ Number(worldToLatLng(0, 0).lat.toFixed(8));

const MAP_CHUNK = 13;                 // 道路地図の1チャンク単位
const MAP_SCALE = MAP_CHUNK * (2 ** ZOOM_BASE); // = 6656 map幅を world(px) に換算
const ORIGIN = /* @__PURE__ */ llzToWorldPixel(25.170344214459675, 137.55629849677734); // 左上原点
const MAP_TOP_LEFT = { lat: 25.1662077952603, lng: 137.17010709052732 };
const MAP_BOTTOM_RIGHT = { lat: 24.34669656479751, lng: 138.43133755927732 };
const MAP_FIRST = /* @__PURE__ */ llzToWorldPixel(MAP_TOP_LEFT.lat, MAP_TOP_LEFT.lng);
const MAP_LAST = /* @__PURE__ */ llzToWorldPixel(MAP_BOTTOM_RIGHT.lat, MAP_BOTTOM_RIGHT.lng);
const WEST_INDIA_X = /* @__PURE__ */ llzToWorldPixel(0, 61.171962559277304).worldX; //https://wplace.live/?lat=25.163980434496008&lng=61.171962559277304&zoom=15
const EAST_INDIA_X = /* @__PURE__ */ llzToWorldPixel(0, 89.29696255927732).worldX; //https://wplace.live/?lat=21.81883150101222&lng=89.29696255927732&zoom=15
// ===== URL → lat/lng 抽出 =====
function parseWplaceURL(urlStr) {
  let url;
  try {
    url = new URL(urlStr);
  } catch {
    throw new Error('URL形式が不正です');
  }
  const coordinate = key => {
    const text = url.searchParams.get(key)?.trim();
    return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
  };
  const lat = coordinate('lat');
  const lng = coordinate('lng');
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error('URLに lat / lng が見つかりません');
  }
  checkLatLng(lat, lng);
  return { lat, lng };
}

function checkLatLng(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > MAX_LAT || Math.abs(lng) > 180) {
    throw new Error('緯度・経度を含む wplace URL を入力してください');
  }
}

// 画像外周だけは右端・下端の SCALE も含む。マスは常に [0, SCALE)。
function checkWorld(x, y, allowEdge = false) {
  const valid = v => Number.isFinite(v) && v >= 0 && (allowEdge ? v <= SCALE : v < SCALE);
  if (!valid(x)) throw new Error("経度の範囲を確認してください");
  if (!valid(y)) throw new Error("緯度の範囲を確認してください");
}

// ===== world(px) → 緯度経度 =====
function worldToLatLng(worldX, worldY) {
  checkWorld(worldX, worldY, true);
  const lng = (worldX / SCALE) * 360 - 180;
  const n = Math.PI - 2 * Math.PI * (worldY / SCALE);
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));

  return { lat, lng };
}

// ===== 緯度経度 → world(px) + チャンク/タイル座標 =====
function llzToWorldPixel(lat, lng) {
  checkLatLng(lat, lng);
  // ±180° は同じ子午線。投影誤差で南北端や東端直前が隣のタイルに出ないようにする。
  const inside = v => v >= SCALE ? SCALE - SCALE * Number.EPSILON : Math.max(0, v);
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const worldX = lng === 180 ? 0 : inside(((lng + 180) / 360) * SCALE);
  const worldY = inside(
    (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * SCALE);

  const chunk = toLocal(worldX, worldY, MOD_CHUNK);
  const tile  = toLocal(worldX, worldY, MOD_TILE);

  return {
    // チャンク (mod4000)
    chunkX: chunk.chunkX,
    chunkY: chunk.chunkY,
    cLocalX: chunk.x,
    cLocalY: chunk.y,

    // タイル (mod1000)
    tileX: tile.chunkX,
    tileY: tile.chunkY,
    tLocalX: tile.x,
    tLocalY: tile.y,

    // ワールド座標
    worldX,
    worldY,
  };
}

export function worldPixelFromURL(url) {
  const { lat, lng } = parseWplaceURL(url);
  return llzToWorldPixel(lat, lng);
}

// ===== world(px) → mod座標（チャンクやタイル） =====
function toLocal(px, py, modSize) {
  // 小数のまま剰余に modSize を足すと、境界直前で次のマスに丸まる。
  const x = Math.floor(px), y = Math.floor(py);
  const chunkX = Math.floor(x / modSize);
  const chunkY = Math.floor(y / modSize);
  return { chunkX, chunkY, x: x - chunkX * modSize, y: y - chunkY * modSize };
}

// ===== wplace URL 生成 =====
function toWplaceURL(worldX, worldY, zoom = 18) {
  const { lat, lng } = worldToLatLng(worldX, worldY);
  return `https://wplace.live/?lat=${lat}&lng=${lng}&zoom=${zoom}`;
}

// マスへのリンクだけ中心を使い、境界の逆投影誤差で隣のマスに飛ぶのを避ける。
export function toPixelCenterURL(worldX, worldY, zoom = 18) {
  checkWorld(worldX, worldY);
  return toWplaceURL(Math.floor(worldX) + 0.5, Math.floor(worldY) + 0.5, zoom);
}

// ===== 傾きセット =====
const SLOPE_SET = [
  1/20, 1/19, 1/18, 1/17, 1/16, 1/15, 1/14, 1/13, 1/12, 1/11, 1/10, 1/9, 1/8, 1/7, 1/6, 1/5, 1/4, 1/3, 1/2,
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20
];

// ===== 2点間ポリライン計画 =====
function chooseSlopes(m, set = SLOPE_SET) {
  let closest = set.reduce((best, s) =>
    Math.abs(s - m) < Math.abs(best - m) ? s : best, set[0]);
  if (Math.abs(closest - m) < 1e-9) return [closest, closest];
  const below = set.filter(s => s <= m);
  const above = set.filter(s => s >= m);
  const a = below.length ? below[below.length - 1] : set[0];
  const b = above.length ? above[0] : set[set.length - 1];
  return a <= b ? [a, b] : [b, a];
}

function planPolylineWorld(start, end, slopeSet = SLOPE_SET, opts = {}) {
  const { order = 'auto', roundToInt = true } = opts;
  checkWorld(start.x, start.y);
  checkWorld(end.x, end.y);

  const x0 = roundToInt ? Math.floor(start.x) : start.x;
  const y0 = roundToInt ? Math.floor(start.y) : start.y;
  const x1 = roundToInt ? Math.floor(end.x) : end.x;
  const y1 = roundToInt ? Math.floor(end.y) : end.y;

  const startW = { x: x0, y: y0 };
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  function straight(a) {
    const e = { x: x1, y: y1 };
    return {
      a, b: null, Na: dx, Nb: 0, bend: null,
      plannedEnd: e,
      polylineWorld: [startW, e],
      polylineLocal: [toLocal(x0, y0, MOD_CHUNK), toLocal(x1, y1, MOD_CHUNK)],
      errorPx: { dx: 0, dy: 0 },
    };
  }
  if (dx === 0 || dy === 0) return straight(dx === 0 ? null : 0);

  const m = dy / dx;
  let [a, b] = chooseSlopes(m, slopeSet);
  const grid = roundToInt && slopeSet === SLOPE_SET;
  if (grid) {
    // Outside 1/20..20, pair the limiting slope with a horizontal or vertical leg.
    if (m < slopeSet[0]) a = 0;
    else if (m > slopeSet.at(-1)) b = null;
    else if (a === b) return straight(a);
  }

  let Nb = (b === null || Math.abs(b - a) < 1e-9) ? 0 : Math.round((dy - a * dx) / (b - a));
  Nb = Math.max(0, Math.min(dx, Nb));
  const Na = dx - Nb;
  // Adjacent built-in slopes meet on integer cells. A vertical leg has zero
  // X distance but must still cover the remaining Y distance.
  const riseA = grid ? Math.round(a * Na) : a * Na;
  const riseB = grid ? dy - riseA : b * Nb;
  const sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
  // Both orders have the same endpoint; auto uses the gentler leg first.
  const bend = order === 'b-first'
    ? { x: x0 + sx * Nb, y: y0 + sy * riseB }
    : { x: x0 + sx * Na, y: y0 + sy * riseA };
  const plannedEnd = { x: x1, y: y0 + sy * (riseA + riseB) };
  checkWorld(bend.x, bend.y);
  checkWorld(plannedEnd.x, plannedEnd.y);
  const local = p => toLocal(p.x, p.y, MOD_CHUNK);
  const bendLocal = local(bend);

  return {
    a, b, Na, Nb, bend, bendLocal, plannedEnd,
    polylineWorld: [startW, bend, plannedEnd],
    polylineLocal: [local(startW), bendLocal, local(plannedEnd)],
    errorPx: { dx: 0, dy: plannedEnd.y - y1 },
  };
}

// ===== 実数傾き → 近似分数 [num, den] =====
function slopeToFraction(m, set = SLOPE_SET) {
  const a = Math.abs(m);
  if (a === 0) return [0, 1];

  let best = set[0];
  let bestErr = Math.abs(a - best);

  for (const s of set) {
    const err = Math.abs(a - s);
    if (err < bestErr) {
      bestErr = err;
      best = s;
    }
  }

  // 分母・分子を復元
  if (best >= 1) {
    return [Math.round(best), 1];
  } else {
    const den = Math.round(1 / best);
    return [1, den];
  }
}

function formatSlopeSigned(m, set = SLOPE_SET) {
  if (!Number.isFinite(m)) return '—';

  const sign = m < 0 ? '-' : '';
  const [n, d] = slopeToFraction(m, set);

  const core = d === 1 ? `${n}` : `${n}/${d}`;
  return sign + core;
}

export function polylineSlopes(plan) {
  const slope = (a, b) => {
    if (!a || !b) return null;
    if (a.x === b.x) return a.y === b.y ? null : "垂直";
    return formatSlopeSigned((b.y - a.y) / (b.x - a.x));
  };
  return { start: slope(plan.polylineWorld[0], plan.bend ?? plan.plannedEnd), end: slope(plan.bend, plan.plannedEnd) };
}

function buildDebugText(plan2) {
  const sPt = plan2.polylineWorld[0];
  const bPt = plan2.bend;
  const ePt = plan2.plannedEnd;

  const c4 = (pt) => toLocal(pt.x, pt.y, 4000);
  const t1 = (pt) => toLocal(pt.x, pt.y, 1000);

  const fmt = (label, pt) => {
    const c = c4(pt), t = t1(pt);
    return [
      `＜${label}＞`,
      `世界座標: (${Math.floor(pt.x)}, ${Math.floor(pt.y)})`,
      `チャンク座標: [${c.chunkX}, ${c.chunkY}] (${c.x}, ${c.y})`,
      `タイル座標:  [${t.chunkX}, ${t.chunkY}] (${t.x}, ${t.y})`
    ].join('\n');
  };

  const dx = Math.floor(ePt.x) - Math.floor(ePt.x - plan2.errorPx.dx);
  const dy = Math.floor(ePt.y) - Math.floor(ePt.y - plan2.errorPx.dy);

  return [
    `傾きaで進むx方向の距離：${plan2.Na}`,
    `傾きbで進むx方向の距離：${plan2.Nb}`,
    '',
    fmt('始点', sPt),
    '',
    bPt ? fmt('折れ点', bPt) : '＜折れ点＞\n—',
    '',
    fmt('終点', ePt),
    '',
    `終点誤差（x方向：${dx} , y方向：${dy}）`
  ].join('\n');
}

// ===== 道路地図URL → wplace世界URL =====
function roadUrlToWplaceUrl(roadUrl, outZoom = 15) {
  const { worldX, worldY } = worldPixelFromURL(roadUrl);
  if (!isRoadCell(worldX, worldY)) {
    throw new Error("入力URLは道路地図範囲外です。");
  }

  // 原点の小数部を残す。中心補正で隣のマスに出ないよう、現地の半画素分を確保する。
  const ratio = SCALE / MAP_SCALE;
  const margin = 0.5 / ratio;
  function offset(value, origin) {
    const cell = Math.floor(value) - Math.floor(origin);
    return Math.max(cell + margin, Math.min(value - origin + 0.5, cell + 1 - margin));
  }
  const dx = offset(worldX, ORIGIN.worldX);
  const dy = offset(worldY, ORIGIN.worldY);
  return toWplaceURL((dx < 0 ? dx + MAP_SCALE : dx) * ratio, dy * ratio, outZoom);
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
function wplaceUrlToRoadUrls(urlStr, outZoom = 15) {
  const { worldX: W, worldY: Z } = worldPixelFromURL(urlStr);

  // wplace → map 相似縮小
  const bx = Math.floor(W * MAP_SCALE / SCALE);
  const by = Math.floor(Z * MAP_SCALE / SCALE);

  // インドの重複区間は右・左の順で、順変換もできる列だけを返す。
  const results = [];
  for (const cx of [bx, bx - MAP_SCALE]) {
    const rWorldX = ORIGIN.worldX + cx;
    const rWorldY = ORIGIN.worldY + by;
    if (isRoadCell(rWorldX, rWorldY)) results.push(toWplaceURL(rWorldX, rWorldY, outZoom));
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

function paintAmount(p1, p2, width, overlap, wrap) {
  checkWorld(p1.worldX, p1.worldY);
  checkWorld(p2.worldX, p2.worldY);
  const raw = pixelDistance(p1.worldX, p2.worldX);
  if (raw > SCALE / 2 && typeof wrap !== 'boolean') throw new Error('日付変更線を跨ぐか指定してください');
  const dx = raw > SCALE / 2 && wrap ? SCALE - raw : raw;
  const dy = pixelDistance(p1.worldY, p2.worldY);
  const requiredPx = Math.max(0, Math.max(dx, dy) - 1) * width + Math.min(dx, dy) * overlap;
  return { dx, dy, requiredPx };
}

export { MOD_CHUNK, MOD_TILE, ZOOM_BASE, SCALE, MAP_CHUNK, MAP_SCALE, ORIGIN, MAP_TOP_LEFT, MAP_BOTTOM_RIGHT, WEST_INDIA_X, EAST_INDIA_X, parseWplaceURL, worldToLatLng, llzToWorldPixel, toLocal, toWplaceURL, SLOPE_SET, chooseSlopes, planPolylineWorld, slopeToFraction, formatSlopeSigned, buildDebugText, roadUrlToWplaceUrl, isWithinRoadMapBounds, wplaceUrlToRoadUrls, summarizeMap, summarizePointDetailed, paintAmount };
