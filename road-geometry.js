import { parseWplaceURL, llzToWorldPixel, SCALE } from "./world.js";

export const TAU = 2 * Math.PI;
export const MAX_LENGTH = 32000;

export function number(v, min, max, label) {
  if (!Number.isFinite(v) || v < min || v > max)
    throw Error(label + "の範囲を確認してください");
  return v;
}

export function point(url) {
  if (url !== null && typeof url === "object" && !(url instanceof URL)) {
    const { x, y } = url;
    if (!Number.isInteger(x) || !Number.isInteger(y))
      throw Error("画素座標は整数で指定してください");
    return {
      x: number(x, 0, SCALE - 1, "経度"),
      y: number(y, 0, SCALE - 1, "緯度"),
    };
  }
  const { lat, lng } = parseWplaceURL(url);
  number(lat, -90, 90, "緯度");
  const { worldX, worldY } = llzToWorldPixel(lat, lng);
  return {
    x: number(Math.floor(worldX), 0, SCALE - 1, "経度"),
    y: number(Math.floor(worldY), 0, SCALE - 1, "緯度"),
  };
}

export function arcTo(draw, x, y, radius, start, sweep) {
  const steps = Math.ceil(2 * radius * Math.abs(sweep));
  if (steps > 2 * MAX_LENGTH) throw Error("曲線を短くしてください");
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps;
    draw(x + radius * Math.cos(a), y + radius * Math.sin(a), a);
  }
}

// The exit mirrors the entry. The chord bisects the change in heading, so
// both tangent points are the same distance from the intersection.
export function spiral(turn, r, L) {
  const angle = Math.abs(turn),
    sign = Math.sign(turn);
  const arc = r * angle - L;
  if (arc < 0 || angle > Math.PI - 1e-6)
    throw Error("緩和区間長を短くするか、交点の位置を調整してください");
  const total = 2 * L + arc,
    steps = Math.ceil(total * 2);
  if (total > MAX_LENGTH) throw Error("曲線を短くしてください");
  function headingAt(s) {
    return s < L
      ? (s * s) / (2 * r * L)
      : s <= L + arc
        ? (s - L / 2) / r
        : angle - (total - s) ** 2 / (2 * r * L);
  }
  // Integrate the tangent at each half step; curvature increases linearly, then mirrors on exit.
  let x = 0,
    y = 0;
  const local = new Float64Array(2 * steps);
  for (let i = 0; i < steps; i++) {
    local[2 * i] = x;
    local[2 * i + 1] = y;
    const heading = headingAt(((i + 0.5) * total) / steps);
    x += (Math.cos(heading) * total) / steps;
    y += (Math.sin(sign * heading) * total) / steps;
  }
  const setback = Math.hypot(x, y) / (2 * Math.cos(angle / 2));
  return { local, x, y, steps, setback, total, headingAt };
}
