// =====================
// wplace Utility Module
// =====================

// ===== 定数 =====
const MOD_CHUNK = 4000;   // チャンク（mod4000）
const MOD_TILE  = 1000;   // タイル（mod1000）
const ZOOM_BASE = 9;      // 内部座標系固定ズーム（wplace仕様）
const SCALE     = MOD_CHUNK * Math.pow(2, ZOOM_BASE); // = 4000 * 2^9 = 2048000

const MAP_CHUNK = 13;                 // 道路地図の1チャンク単位
const MAP_SCALE = MAP_CHUNK * (2 ** ZOOM_BASE); // = 6656 map幅を world(px) に換算
const ORIGIN = llzToWorldPixel(25.170344214459675, 137.55629849677734); // 左上原点
const MAP_TOP_LEFT = { lat: 25.1662077952603, lng: 137.17010709052732 };
const MAP_BOTTOM_RIGHT = { lat: 24.34669656479751, lng: 138.43133755927732 };
const WEST_INDIA_X = llzToWorldPixel(0, 61.171962559277304).worldX; //https://wplace.live/?lat=25.163980434496008&lng=61.171962559277304&zoom=15
const EAST_INDIA_X = llzToWorldPixel(0, 89.29696255927732).worldX; //https://wplace.live/?lat=21.81883150101222&lng=89.29696255927732&zoom=15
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
  if (Math.abs(lat) >= 90 || Math.abs(lng) > 180 || Math.abs(Math.sin(lat * Math.PI / 180)) === 1) {
    throw new Error('緯度・経度を含む wplace URL を入力してください');
  }
  return { lat, lng };
}

// ===== world(px) → 緯度経度 =====
function worldToLatLng(worldX, worldY) {
  let lng = (worldX / SCALE) * 360 - 180;
  const n = Math.PI - 2 * Math.PI * (worldY / SCALE);
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));

  // 経度の範囲を -180〜180 に正規化
  if (lng > 180) lng -= 360;
  else if (lng < -180) lng += 360;

  return { lat, lng };
}

// ===== 緯度経度 → world(px) + チャンク/タイル座標 =====
function llzToWorldPixel(lat, lng) {
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const worldX = ((lng + 180) / 360) * SCALE;
  const worldY =
    (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * SCALE;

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

  let x0 = roundToInt ? Math.floor(start.x) : start.x;
  const y0 = roundToInt ? Math.floor(start.y) : start.y;
  let x1 = roundToInt ? Math.floor(end.x) : end.x;
  const y1 = roundToInt ? Math.floor(end.y) : end.y;

  let flippedX = false;
  if (x1 < x0) { x0 = -x0; x1 = -x1; flippedX = true; }

  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  if (dx === 0 || dy === 0) {
    const s = { x: (flippedX ? -x0 : x0), y: y0 };
    const e = { x: (flippedX ? -x1 : x1), y: y1 };
    return {
      a: dx === 0 ? null : 0, b: null, Na: dx, Nb: 0, bend: null,
      plannedEnd: e,
      polylineWorld: [s, e],
      polylineLocal: [toLocal(s.x, s.y, MOD_CHUNK), toLocal(e.x, e.y, MOD_CHUNK)],
      errorPx: { dx: 0, dy: 0 },
    };
  }

  const m = dy / dx;
  let [a, b] = chooseSlopes(m, slopeSet);

  let Nb = (Math.abs(b - a) < 1e-9) ? 0 : Math.round((dy - a * dx) / (b - a));
  Nb = Math.max(0, Math.min(dx, Nb));
  const Na = dx - Nb;

  const sgnY = (y1 >= y0) ? 1 : -1;
  const sx = flippedX ? -1 : 1;
  const startW = { x: (flippedX ? -x0 : x0), y: y0 };

  const candA = {
    bend: { x: startW.x + sx * Na,        y: y0 + sgnY * (a * Na) },
    end:  { x: startW.x + sx * (Na + Nb), y: y0 + sgnY * (a * Na + b * Nb) }
  };
  const candB = {
    bend: { x: startW.x + sx * Nb,        y: y0 + sgnY * (b * Nb) },
    end:  { x: startW.x + sx * (Na + Nb), y: y0 + sgnY * (b * Nb + a * Na) }
  };

  let chosen;
  if (order === 'a-first') chosen = candA;
  else if (order === 'b-first') chosen = candB;
  else {
    const tx = (flippedX ? -x1 : x1), ty = y1;
    const errA = Math.hypot(candA.end.x - tx, candA.end.y - ty);
    const errB = Math.hypot(candB.end.x - tx, candB.end.y - ty);
    chosen = (errA <= errB) ? candA : candB;
  }

  return {
    a, b, Na, Nb,
    bend: chosen.bend,
    bendLocal: toLocal(chosen.bend.x, chosen.bend.y, MOD_CHUNK),
    plannedEnd: chosen.end,
    polylineWorld: [startW, chosen.bend, chosen.end],
    polylineLocal: [
      toLocal(startW.x, startW.y, MOD_CHUNK),
      toLocal(chosen.bend.x, chosen.bend.y, MOD_CHUNK),
      toLocal(chosen.end.x, chosen.end.y, MOD_CHUNK)
    ],
    errorPx: { dx: chosen.end.x - (flippedX ? -x1 : x1), dy: chosen.end.y - y1 },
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
  const slope = (a, b) => !a || !b || a.x === b.x
    ? null : formatSlopeSigned((b.y - a.y) / (b.x - a.x));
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
  // --- 入力検証 ---
  const { lat, lng } = parseWplaceURL(roadUrl);
  if (!isWithinRoadMapBounds(roadUrl)) {
    throw new Error("入力URLは道路地図範囲外です。");
  }

  // --- 道路地図の世界座標を取得 ---
  const { worldX: mapWorldX, worldY: mapWorldY } = llzToWorldPixel(lat, lng);

  // --- 日付変更線の左側（西側）なら +MAP_SCALE シフト ---
  let shiftedX = mapWorldX;
  if (mapWorldX < ORIGIN.worldX) shiftedX += MAP_SCALE;

  // --- ピクセル中心補正付きスケーリング（正方） ---
  const ratio = SCALE / MAP_SCALE;          // ≈307.6923076923
  const dx = (shiftedX - ORIGIN.worldX + 0.5) * ratio;
  const dy = (mapWorldY - ORIGIN.worldY + 0.5) * ratio;

  // --- world座標に変換（原点は web メルカトルの左上） ---
  const worldX_out = dx;
  const worldY_out = dy;

  // --- 緯度経度へ変換 ---
  const { lat: outLat, lng: outLng } = worldToLatLng(worldX_out, worldY_out);

  // --- URLとして返す ---
  return `https://wplace.live/?lat=${outLat}&lng=${outLng}&zoom=${outZoom}`;
}

// ===== 入力が道路地図範囲内か確認 =====
function isWithinRoadMapBounds(urlStr) {
  const { lat, lng } = parseWplaceURL(urlStr);
  const withinLat = lat <= MAP_TOP_LEFT.lat && lat >= MAP_BOTTOM_RIGHT.lat;
  const withinLng = lng >= MAP_TOP_LEFT.lng && lng <= MAP_BOTTOM_RIGHT.lng;
  return withinLat && withinLng;
}

// ===== wplace世界URL → 道路地図URL（逆変換） =====
function wplaceUrlToRoadUrls(urlStr, outZoom = 15) {
  const { lat, lng } = parseWplaceURL(urlStr);
  const { worldX: W, worldY: Z } = llzToWorldPixel(lat, lng);

  // wplace → map 相似縮小
  const bx = Math.floor(W * MAP_SCALE / SCALE);
  const by = Math.floor(Z * MAP_SCALE / SCALE);

  // インド区間の分岐ロジック
  const candidates =
    (W < WEST_INDIA_X)  ? [bx] :
    (W < EAST_INDIA_X)  ? [bx, bx - MAP_SCALE] :
                          [bx - MAP_SCALE];

  const results = [];

  for (const cx of candidates) {
    // 地図上の world(px)
    const rWorldX = ORIGIN.worldX + cx;
    const rWorldY = ORIGIN.worldY + by;

    const { lat: rLat, lng: rLng } = worldToLatLng(rWorldX, rWorldY);

    // 地図に存在する緯度であることを確認
    if (rLat > MAP_TOP_LEFT.lat || rLat < MAP_BOTTOM_RIGHT.lat) continue;

    results.push(`https://wplace.live/?lat=${rLat}&lng=${rLng}&zoom=${outZoom}`);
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

/* =====================================================
 * Finish date calculator (two points)
 * 追加：日付1/残り1 + 日付2/残り2 → 完成予定日/速度/人数換算
 * カレンダー入力(datetime-local)対応 + どちらが古くても自動並び替え
 * ===================================================== */

function pad2(n) {
  return String(n).padStart(2, "0");
}

/** yyyy/mm/dd hh:mm 形式で出力 */
function formatDateTimeYMDHM(d) {
  const Y = d.getFullYear();
  const M = pad2(d.getMonth() + 1);
  const D = pad2(d.getDate());
  const H = pad2(d.getHours());
  const Mi = pad2(d.getMinutes());
  return `${Y}/${M}/${D} ${H}:${Mi}`;
}

/**
 * datetime-local の value ("YYYY-MM-DDTHH:MM") を Date にする（ローカル時刻）
 * 例: "2026-02-10T23:15"
 */
function parseDateTimeLocalInput(value) {
  const s = String(value).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) {
    throw new Error("日付が未入力、または形式が不正です");
  }
  const Y = Number(m[1]);
  const Mo = Number(m[2]);
  const D = Number(m[3]);
  const H = Number(m[4]);
  const Mi = Number(m[5]);

  const dt = new Date(Y, Mo - 1, D, H, Mi, 0, 0);

  // 2/31などを弾く
  if (dt.getFullYear() !== Y || (dt.getMonth() + 1) !== Mo || dt.getDate() !== D) {
    throw new Error("存在しない日付です");
  }
  return dt;
}

/** 分差（t2 - t1）を分で返す（小数） */
function diffMinutes(t1, t2) {
  return (t2.getTime() - t1.getTime()) / 60000;
}

/**
 * 2点観測から完成予定日等を推定（入力順はどちらが古くてもOK）
 *
 * @param {string} dt1Val - datetime-local value
 * @param {number} rem1 - 残りペイント数1（>=0）
 * @param {string} dt2Val - datetime-local value
 * @param {number} rem2 - 残りペイント数2（>=0）
 */
function calcFinishFromTwoPoints(dt1Val, rem1, dt2Val, rem2) {
  if (!Number.isFinite(rem1) || rem1 < 0) throw new Error("残りペイント数1が不正です");
  if (!Number.isFinite(rem2) || rem2 < 0) throw new Error("残りペイント数2が不正です");

  const tA = dt1Val instanceof Date ? dt1Val : parseDateTimeLocalInput(dt1Val);
  const tB = dt2Val instanceof Date ? dt2Val : parseDateTimeLocalInput(dt2Val);

  // 入力順に依存しないように、時刻が古い方を t1、新しい方を t2 に揃える
  // 残りも対応して入れ替える（＝同じ観測点のペアとして扱う）
  let t1 = tA, t2 = tB;
  let r1 = rem1, r2 = rem2;

  if (tB.getTime() < tA.getTime()) {
    t1 = tB; t2 = tA;
    r1 = rem2; r2 = rem1;
  }

  const minutes = diffMinutes(t1, t2);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    throw new Error("2つの日付が同一です（差が0分）");
  }

  // 「残り」は通常、時間が進むほど減る想定。減った分が正。
  const deltaRemaining = r1 - r2;
  if (deltaRemaining < 0) {
    throw new Error("残りが増えています（後の観測の残りが多い）。入力を確認してください");
  }
  if (deltaRemaining === 0) {
    throw new Error("進捗が0です（残りが変わっていません）");
  }

  const ratePerMin = deltaRemaining / minutes; // paint/min

  // 完成時刻: t2 時点の残り r2 を、推定速度で消化
  const minutesToFinish = r2 / ratePerMin;
  const finishDate = new Date(t2.getTime() + minutesToFinish * 60000);

  // 人数換算（1人 100/42 paint/min）
  const onePersonRate = 100 / 42;
  const people = ratePerMin / onePersonRate;

  return {
    t1, t2,
    rem1: r1, rem2: r2,
    minutes,
    deltaRemaining,
    ratePerMin,
    onePersonRate,
    people,
    finishDate
  };
}


function readIntLike(str) {
  // "350,000" や "350000" を許容
  const v = String(str).replace(/,/g, "").trim();
  if (!/^\d+$/.test(v)) return NaN;
  return Number(v);
}

export function pixelDistance(a, b) {
  return Math.abs(Math.floor(b) - Math.floor(a));
}

function paintAmount(p1, p2, width, overlap, wrap) {
  const raw = pixelDistance(p1.worldX, p2.worldX);
  if (raw > SCALE / 2 && typeof wrap !== 'boolean') throw new Error('日付変更線を跨ぐか指定してください');
  const dx = raw > SCALE / 2 && wrap ? SCALE - raw : raw;
  const dy = pixelDistance(p1.worldY, p2.worldY);
  const requiredPx = Math.max(0, Math.max(dx, dy) - 1) * width + Math.min(dx, dy) * overlap;
  return { dx, dy, requiredPx };
}

export { MOD_CHUNK, MOD_TILE, ZOOM_BASE, SCALE, MAP_CHUNK, MAP_SCALE, ORIGIN, MAP_TOP_LEFT, MAP_BOTTOM_RIGHT, WEST_INDIA_X, EAST_INDIA_X, parseWplaceURL, worldToLatLng, llzToWorldPixel, toLocal, toWplaceURL, SLOPE_SET, chooseSlopes, planPolylineWorld, slopeToFraction, formatSlopeSigned, buildDebugText, roadUrlToWplaceUrl, isWithinRoadMapBounds, wplaceUrlToRoadUrls, summarizeMap, summarizePointDetailed, pad2, formatDateTimeYMDHM, parseDateTimeLocalInput, diffMinutes, calcFinishFromTwoPoints, readIntLike, paintAmount };
