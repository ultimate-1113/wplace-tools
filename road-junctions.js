import { MAX_LENGTH, TAU, arcTo, number, point } from "./road-geometry.js";

const quarter = TAU / 4;

export function junction(p, width, begin) {
  const center = point(p.center);
  const r = number(p.radius, 1, MAX_LENGTH, "半径");
  const arm = number(p.armLength ?? 50, 1, MAX_LENGTH, "接続道路長");
  const rotation = number(p.rotation ?? 0, 0, 360, "回転角") * TAU / 360;
  if (2 * r <= width) throw Error("道路幅に対して半径が小さすぎます");

  function path(angle = 0) {
    const c = Math.cos(rotation + angle), s = Math.sin(rotation + angle);
    const draw = begin();
    return (x, y) => draw(center.x + c * x - s * y, center.y + s * x + c * y);
  }
  function line(x, y, u, v) {
    const draw = path();
    draw(x, y);
    draw(u, v);
  }

  if (p.kind === "roundabout") {
    const arms = number(p.arms ?? 4, 3, 8, "分岐数");
    if (!Number.isInteger(arms)) throw Error("分岐数は整数で指定してください");
    // The full ring has no orientation. Keep its sampling phase fixed.
    arcTo(begin(), center.x, center.y, r, 0, TAU);
    for (let i = 0; i < arms; i++) {
      const draw = path(i * TAU / arms);
      draw(0, -r);
      draw(0, -r - arm);
    }
  } else if (p.kind === "cloverleaf") {
    // The inner loop and the outer bypass are tangent to both axes.
    // Leave at least one road width between them on the diagonal.
    const bypass = ((1 + Math.SQRT2) * r + width + 2) / (Math.SQRT2 - 1);
    const end = bypass + arm;
    line(-end, 0, end, 0);
    line(0, -end, 0, end);
    for (let i = 0; i < 4; i++) {
      arcTo(path(i * quarter), r, r, r, -quarter, 3 * quarter);
      arcTo(path(i * quarter), bypass, bypass, bypass, Math.PI, quarter);
    }
    return (rows, w, h, left, top, edge) =>
      sealMerges(rows, w, h, center.x - left, center.y - top, rotation, r, width, edge, bypass);
  } else if (p.kind === "trumpet") {
    // Through road, stem, two direct ramps, one loop and its return ramp.
    const span = 4 * r;
    line(-span - arm, 0, span + arm, 0);
    line(0, -r, 0, span + arm);
    arcTo(path(), span, span, span, Math.PI, quarter);
    arcTo(path(), -span, span, span, -quarter, quarter);
    arcTo(path(), r, -r, r, Math.PI, 3 * quarter);
    const draw = path();
    const steps = Math.ceil(8 * r);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      draw(-span + 3 * r * t, -2 * r * t * t * (3 - 2 * t));
    }
    arcTo(draw, -r, -r, r, -quarter, quarter);
    return (rows, w, h, left, top, edge) =>
      sealMerges(rows, w, h, center.x - left, center.y - top, rotation, r, width, edge);
  } else {
    throw Error("図形を指定してください");
  }
}

// Separately rounded ramps can separate and rejoin for a few pixels.
// Look only along the arms, never in the tight loops of a compact junction.
function sealMerges(rows, w, h, cx, cy, angle, r, width, edge, bypass = 0) {
  if (r <= width) return;
  const c = Math.cos(angle), s = Math.sin(angle), stride = w + 1;
  function onMerge(x, y) {
    const u = (x - cx) * c + (y - cy) * s;
    const v = (y - cy) * c - (x - cx) * s;
    if (bypass) {
      // Only isolated pixels near both the outer bypass and a main road,
      // well beyond the inner loops, are unambiguous cloverleaf gaps.
      const along = Math.max(Math.abs(u), Math.abs(v));
      const across = Math.min(Math.abs(u), Math.abs(v));
      return along > 2 * r + width + 1 && along < bypass && across <= width &&
        Math.abs(Math.hypot(bypass - along, bypass - across) - bypass) <= width;
    }
    // Keep the half-pixel margin of the central ramps out of the merge.
    // On a compact trumpet a whole loop can be just one rounded pixel.
    return Math.abs(u) > r + 0.5 && Math.abs(v) <= width ||
      v > r + 0.5 && Math.abs(u) <= width;
  }
  const pending = new Int32Array(bypass ? 1 : width);
  // Only bound the search origins. A gap reaching past the merge area
  // must still be able to escape into the rest of the image.
  const reach = Math.ceil(bypass || 4 * r) + 2 * width + 2;
  const right = Math.min(w - 2, cx + reach), bottom = Math.min(h - 2, cy + reach);
  for (let y = Math.max(1, cy - reach); y <= bottom; y++) {
    for (let x = Math.max(1, cx - reach); x <= right; x++) {
      const i = y * stride + x + 1;
      // Only the first pixel of a possible enclosed gap needs a search.
      if (rows[i] || !rows[i - 1] || !rows[i - stride]) continue;
      if (!onMerge(x, y)) continue;

      // Restore the temporary marks if any part of the gap leaves the arm,
      // opens to the outside or belongs to a larger space.
      let count = 1, fill = edge ? 2 : 1;
      pending[0] = i;
      rows[i] = 3;
      search: for (let j = 0; j < count; j++) {
        const p = pending[j];
        for (let dy = -stride; dy <= stride; dy += stride) {
          for (let k = p + dy - 1; k <= p + dy + 1; k++) {
            if (rows[k]) continue;
            if (k < i || count === pending.length || k % stride === 1 || k % stride === w ||
                k >= (h - 1) * stride || !onMerge(k % stride - 1, Math.floor(k / stride))) {
              fill = 0;
              break search;
            }
            pending[count++] = k;
            rows[k] = 3;
          }
        }
      }
      for (let j = 0; j < count; j++) rows[pending[j]] = fill;
    }
  }
}
