// ===== 定数 =====
const MOD_CHUNK = 4000;   // チャンク（mod4000）
const MOD_TILE  = 1000;   // タイル（mod1000）
const ZOOM_BASE = 9;      // 内部座標系固定ズーム（wplace仕様）
const SCALE     = MOD_CHUNK * Math.pow(2, ZOOM_BASE); // = 4000 * 2^9 = 2048000
const HALF_WORLD_METERS = Math.PI * 6378137;
const METERS_PER_PIXEL = 2 * HALF_WORLD_METERS / SCALE;
// template.js と同じく、外周を小数8桁に丸めた座標も受け付ける。
const MAX_LAT = /* @__PURE__ */ Number(worldToLatLng(0, 0).lat.toFixed(8));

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
  // Match Wplace's meter projection before flooring. Algebraically equivalent
  // formulas can select the adjacent cell at an exact edge (see the live checks).
  const east = lng / 180 * HALF_WORLD_METERS;
  const north = Math.log(Math.tan((90 + lat) * Math.PI / 360)) / (Math.PI / 180) * HALF_WORLD_METERS / 180;
  const worldX = lng === 180 ? 0 : inside((HALF_WORLD_METERS + east) / METERS_PER_PIXEL);
  const worldY = inside((HALF_WORLD_METERS - north) / METERS_PER_PIXEL);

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
  if (!Number.isFinite(zoom) || zoom < 0 || zoom > 22) {
    throw new RangeError("ズーム値は0～22で指定してください");
  }
  const { lat, lng } = worldToLatLng(worldX, worldY);
  return `https://wplace.live/?lat=${lat}&lng=${lng}&zoom=${zoom}`;
}

// マスへのリンクだけ中心を使い、境界の逆投影誤差で隣のマスに飛ぶのを避ける。
export function toPixelCenterURL(worldX, worldY, zoom = 18) {
  checkWorld(worldX, worldY);
  return toWplaceURL(Math.floor(worldX) + 0.5, Math.floor(worldY) + 0.5, zoom);
}

export { MOD_CHUNK, MOD_TILE, ZOOM_BASE, SCALE, checkWorld, parseWplaceURL, worldToLatLng, llzToWorldPixel, toLocal, toWplaceURL };
