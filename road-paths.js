import { MAX_LENGTH, arcTo, number, point, spiral } from "./road-geometry.js";

function routePoints(p) {
  if (p.kind === "line") return [point(p.start), point(p.end)];
  if (p.kind === "clothoid")
    return [point(p.start), point(p.intersection), point(p.end)];
  if (!Array.isArray(p.points) || p.points.length < 2 || p.points.length > 128)
    throw Error("地点URLを2～128件指定してください");
  return Array.from(p.points, (url, i) => {
    try {
      return point(url);
    } catch (err) {
      throw Error(`${i + 1}番目の地点: ${err.message}`);
    }
  });
}

// Snap the separation once, not each half independently: +3.49 and -3.49
// must not turn a seven-pixel spacing into six. At a shared column (row)
// the separation is the normal projection divided by |c| (|s|).
function normalOffset({ c, s }, d) {
  const spacing = 2 * Math.abs(d);
  let dx = Math.round(-spacing * s), dy = Math.round(spacing * c);
  if (dy * c - dx * s < spacing * Math.max(Math.abs(c), Math.abs(s))) {
    if (Math.abs(c) >= Math.abs(s)) dy += Math.sign(c);
    else dx -= Math.sign(s);
  }
  return { x: Math.sign(d) * dx / 2, y: Math.sign(d) * dy / 2 };
}

export function route(p, offset, begin) {
  const points = routePoints(p);
  const strict = p.kind === "clothoid";
  const corner = strict ? "clothoid" : p.kind === "line" ? "sharp" : (p.corner ?? "arc");
  if (!["sharp", "arc", "clothoid"].includes(corner))
    throw Error("折れ点の形を選択してください");
  const radius = corner === "sharp"
    ? 0
    : number(strict ? p.radius : (p.radius ?? 50), 1, MAX_LENGTH, "半径");
  const length = corner === "clothoid"
    ? number(strict ? p.length : (p.length ?? 20), 0.5, MAX_LENGTH, "緩和区間長")
    : 0;
  const segments = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    const len = Math.hypot(dx, dy);
    if (!len) throw Error(`${i}番目と${i + 1}番目の地点が同じ画素です`);
    total += len;
    if (total > MAX_LENGTH) throw Error("作図区間を短くしてください");
    segments.push({ c: dx / len, s: dy / len, len });
  }

  const bends = points.map(() => ({ setback: 0 }));
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i - 1], b = segments[i];
    const turn = Math.atan2(a.c * b.s - a.s * b.c, a.c * b.c + a.s * b.s);
    const angle = Math.abs(turn);
    if (angle > Math.PI - 1e-6) throw Error("折り返す地点を調整してください");
    if (angle < 1e-9 && !strict) continue;
    const tan = Math.tan(angle / 2);
    if (!radius) {
      bends[i] = { turn, setback: Math.sign(turn) * offset * tan };
      continue;
    }
    // Limit integration work by the available tangents, even for a huge requested radius.
    const r = strict ? radius : Math.min(radius, Math.min(a.len, b.len) / tan);
    const curve = length
      ? spiral(turn, r, strict ? length : Math.min(length, r * angle))
      : null;
    bends[i] = { turn, r, curve, setback: curve ? curve.setback : r * tan };
  }

  // Neighbouring bends share a straight. Scale each bend on BOTH sides so
  // its tangents still match, including when the straight vanishes entirely.
  const fit = segments.map(({ len }, i) => {
    // Sharp miters shorten one offset and extend the other. Opposite
    // turns cancel on the shared segment; check the shorter of the pair.
    const used = Math.abs(bends[i].setback + bends[i + 1].setback);
    if (used <= len) return 1;
    if (strict) throw Error("半径か緩和区間長を小さくしてください");
    if (!radius) throw Error("並行道路の間隔を小さくしてください");
    return len / used;
  });

  for (const d of offset ? [-offset, offset] : [0]) {
    const draw = begin(d);
    function shifted(p, dir, along = 0) {
      if (d && !along) {
        const delta = normalOffset(dir, d);
        draw(p.x + delta.x, p.y + delta.y);
        return;
      }
      draw(p.x + along * dir.c - d * dir.s, p.y + along * dir.s + d * dir.c);
    }
    shifted(points[0], segments[0]);
    for (let i = 1; i < segments.length; i++) {
      const vertex = points[i], a = segments[i - 1];
      const { turn, r, curve, setback } = bends[i];
      if (!r) {
        shifted(vertex, a, -Math.sign(d) * setback);
        continue;
      }
      const scale = Math.min(fit[i - 1], fit[i]);
      if (r * scale <= offset)
        throw Error("並行道路の間隔を小さくするか、折れ点を離してください");
      const sign = Math.sign(turn);
      const x = vertex.x - setback * scale * a.c;
      const y = vertex.y - setback * scale * a.s;
      if (curve) {
        const { local, steps, total, headingAt } = curve;
        for (let j = 0; j < steps; j++) {
          const h = d ? sign * headingAt((j * total) / steps) : 0;
          const u = scale * local[2 * j] - d * Math.sin(h);
          const v = scale * local[2 * j + 1] + d * Math.cos(h);
          draw(x + u * a.c - v * a.s, y + u * a.s + v * a.c);
        }
        shifted(vertex, segments[i], setback * scale);
      } else {
        const R = r * scale;
        arcTo(draw, x - sign * R * a.s, y + sign * R * a.c,
          R - sign * d, Math.atan2(a.s, a.c) - sign * Math.PI / 2, turn);
      }
    }
    shifted(points.at(-1), segments.at(-1));
  }
}
