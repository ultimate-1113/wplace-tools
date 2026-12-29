import { MOD_CHUNK, checkWorld, toLocal } from "./world.js";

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

export { SLOPE_SET, chooseSlopes, planPolylineWorld, slopeToFraction, formatSlopeSigned, buildDebugText };
