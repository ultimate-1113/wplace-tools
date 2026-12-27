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
  } else {
    throw Error("図形を指定してください");
  }
}
