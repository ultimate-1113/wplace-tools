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
function shortOfSpacing({ c, s }, dx, dy, spacing) {
  return dy * c - dx * s < spacing * Math.max(Math.abs(c), Math.abs(s));
}

function normalOffset(dir, d) {
  const { c, s } = dir;
  const spacing = 2 * Math.abs(d);
  let dx = Math.round(-spacing * s), dy = Math.round(spacing * c);
  if (shortOfSpacing(dir, dx, dy, spacing)) {
    if (Math.abs(c) >= Math.abs(s)) dy += Math.sign(c);
    else dx -= Math.sign(s);
  }
  return { x: Math.sign(d) * dx / 2, y: Math.sign(d) * dy / 2 };
}

// At a sharp join the two offsets meet on the bisector. Only widen a
// rounded pair along a shared minor axis, never across a turn or reversal.
function sharpPair(a, b, offset) {
  const vertical = Math.abs(a.s) > Math.abs(a.c);
  if (vertical !== (Math.abs(b.s) > Math.abs(b.c)) ||
      (vertical ? a.s * b.s : a.c * b.c) <= 0) return;
  const scale = offset / (1 + a.c * b.c + a.s * b.s);
  const x = -(a.s + b.s) * scale, y = (a.c + b.c) * scale;
  let dx = Math.round(x) - Math.round(-x), dy = Math.round(y) - Math.round(-y);
  if (shortOfSpacing(a, dx, dy, 2 * offset) || shortOfSpacing(b, dx, dy, 2 * offset)) {
    if (vertical) dx += Math.sign(x);
    else dy += Math.sign(y);
  }
  return { x: dx / 2, y: dy / 2 };
}

// A densely sampled bend can visit two rows of the same column (or vice
// versa). Keep only the outer one; stroke.paint adds diagonal overlap on
// that side too. Group across tangent points, including zero-length straights.
function parallelBend(draw, d) {
  let x, y, axis, lastSide, lastX, lastY;
  let prevX, prevY, prevAxis, run = 0;
  function flush(final = false) {
    if (axis === undefined) return;
    // The stroke interpolates an axis-aligned run exactly. Defer only its
    // last point, stopping at direction/axis changes and the segment limit.
    const aligned = axis === prevAxis && (axis ? x === prevX : y === prevY);
    const step = aligned ? (axis ? y - prevY : x - prevX) : 0;
    if (run && (step !== Math.sign(run) || Math.abs(run) === MAX_LENGTH)) {
      draw(prevX, prevY, prevAxis);
      run = 0;
    }
    if (final || Math.abs(step) !== 1) draw(x, y, axis);
    else run += step;
    prevX = x;
    prevY = y;
    prevAxis = axis;
  }
  function sample(px, py, vertical, side) {
    // Opposite traversal can land a few ulps either side of a half pixel.
    const u = Math.round(px + 1e-9), v = Math.round(py + 1e-9);
    // Opposite normals cannot share an outermost sample on reversal.
    if (axis === vertical && lastSide * side > 0 && (vertical ? y === v : x === u)) {
      if (side * (vertical ? u - x : v - y) <= 0) return;
    } else flush();
    x = u;
    y = v;
    axis = vertical;
    lastSide = side;
  }
  function add(px, py, c, s, originalX = px, originalY = py) {
    const vertical = Math.abs(s) > Math.abs(c) + 1e-12;
    const side = vertical ? -d * s : d * c;
    // Sample every integer row/column on the unrounded straight, including
    // those in the same cells as the tangent points. Bends already have
    // subpixel steps, so never extrapolate their tangents across the curve.
    const from = vertical ? lastY : lastX, to = vertical ? originalY : originalX;
    if (from !== undefined && Math.abs(to - from) > 1) {
      const sign = Math.sign(to - from);
      for (let i = Math.ceil(sign * from); i <= sign * to; i++) {
        const t = i * sign;
        if (vertical) sample(lastX + (t - lastY) * c / s, t, true, side);
        else sample(t, lastY + (t - lastX) * s / c, false, side);
      }
    }
    lastX = originalX;
    lastY = originalY;
    // Snap only across the road; snapping along it too can extend a cap.
    sample(vertical ? px : originalX, vertical ? originalY : py, vertical, side);
  }
  return { add, flush: () => flush(true) };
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
    if (angle < 1e-9 && !strict) {
      // Even collinear segments of different lengths can normalize a few
      // ulps apart. Use both sides of the vertex on a spacing tie.
      if (!radius && offset)
        bends[i].pair = normalOffset({ c: (a.c + b.c) / 2, s: (a.s + b.s) / 2 }, offset);
      continue;
    }
    const tan = Math.tan(angle / 2);
    if (!radius) {
      bends[i] = {
        turn, setback: Math.sign(turn) * offset * tan,
        pair: offset && sharpPair(a, b, offset),
      };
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

  const curved = offset && bends.some(b => b.r);
  for (const d of offset ? [-offset, offset] : [0]) {
    const draw = begin(d, curved);
    const bend = curved ? parallelBend(draw, d) : null;
    const add = bend ? bend.add : draw;
    function shifted(p, dir, along = 0) {
      if (d && !along) {
        const delta = normalOffset(dir, d);
        add(p.x + delta.x, p.y + delta.y, dir.c, dir.s, p.x - d * dir.s, p.y + d * dir.c);
        return;
      }
      add(p.x + along * dir.c - d * dir.s, p.y + along * dir.s + d * dir.c, dir.c, dir.s);
    }
    shifted(points[0], segments[0]);
    for (let i = 1; i < segments.length; i++) {
      const vertex = points[i], a = segments[i - 1];
      const { turn, r, curve, setback, pair } = bends[i];
      if (!r) {
        if (pair) draw(vertex.x + Math.sign(d) * pair.x, vertex.y + Math.sign(d) * pair.y);
        else shifted(vertex, a, -Math.sign(d) * setback);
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
          const px = x + u * a.c - v * a.s, py = y + u * a.s + v * a.c;
          if (bend) {
            const c = Math.cos(h), s = Math.sin(h);
            add(px, py, a.c * c - a.s * s, a.s * c + a.c * s);
          } else draw(px, py);
        }
        shifted(vertex, segments[i], setback * scale);
      } else {
        const R = r * scale;
        const visit = bend
          ? (px, py, angle) => add(px, py, -sign * Math.sin(angle), sign * Math.cos(angle))
          : draw;
        arcTo(visit, x - sign * R * a.s, y + sign * R * a.c,
          R - sign * d, Math.atan2(a.s, a.c) - sign * Math.PI / 2, turn);
      }
    }
    shifted(points.at(-1), segments.at(-1));
    bend?.flush();
  }
}
