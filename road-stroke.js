import { MAX_LENGTH } from "./road-geometry.js";

const bandHeight = 64;

// Each call to begin starts an independent centreline (no bridge between ramps).
export function createStroke(include, overlap, width) {
  const paths = [];
  const even = width % 2 === 0;
  let remaining = 4 * MAX_LENGTH;

  function begin(side = 0) {
    // Keep only rounded vertices until the bounds are known. Interpolate
    // straight sections directly into the PNG instead of storing every seed.
    const path = { points: new Int32Array(32), used: 0, side };
    paths.push(path);
    let x, y;
    return (px, py) => {
      const u = Math.round(px), v = Math.round(py);
      if (x === u && y === v) return;
      include(u, v);
      if (x !== undefined) {
        const steps = Math.max(Math.abs(u - x), Math.abs(v - y));
        remaining -= steps;
        if (steps > MAX_LENGTH || remaining < 0)
          throw Error("作図区間を短くしてください");
      }
      if (path.used === path.points.length) {
        const larger = new Int32Array(path.used * 2);
        larger.set(path.points);
        path.points = larger;
      }
      x = u;
      y = v;
      path.points[path.used++] = x;
      path.points[path.used++] = y;
    };
  }

  function paint(rows, w, h, left, top, edge) {
    const stride = w + 1;
    const reach = Math.floor((width - 1) / 2);
    // Store remaining reach + 1 instead of distance: untouched pixels and
    // PNG filter bytes are already zero. Widths 1 and 2 need only the seeds.
    const value = reach ? reach + 1 : edge ? 2 : 1;
    const bands = Math.ceil(h / bandHeight);
    const lo = new Int32Array(bands).fill(w);
    const hi = new Int32Array(bands);

    function seed(x, y) {
      x -= left;
      y -= top;
      rows[y * stride + 1 + x] = value;
      if (!reach || bands === 1) return;
      // Include the whole square around each seed, so every possible
      // Manhattan propagation path stays inside the scanned row spans.
      // The image bounds already include this margin, even for even widths.
      const first = Math.floor((y - reach) / bandHeight);
      const last = Math.floor((y + reach) / bandHeight);
      for (let b = first; b <= last; b++) {
        lo[b] = Math.min(lo[b], x - reach);
        hi[b] = Math.max(hi[b], x + reach + 1);
      }
    }

    // Add the even pixel only on the minor axis, including at axis changes.
    function add(x, y, vertical) {
      seed(x, y);
      if (even) {
        if (vertical) seed(x - 1, y);
        else seed(x, y - 1);
      }
    }

    for (const { points, used, side } of paths) {
      let x = points[0], y = points[1], lastVertical;
      for (let j = 2; j < used; j += 2) {
        const a = x, b = y, dx = points[j] - x, dy = points[j + 1] - y;
        const steps = Math.max(Math.abs(dx), Math.abs(dy));
        const vertical = Math.abs(dy) > Math.abs(dx);
        if (lastVertical === undefined || (even && lastVertical !== vertical))
          add(x, y, vertical);
        lastVertical = vertical;
        for (let i = 1; i <= steps; i++) {
          const nx = Math.round(a + dx * i / steps);
          const ny = Math.round(b + dy * i / steps);
          if (overlap && x !== nx && y !== ny) {
            // Bridge parallel stair steps on the outside, away from the gap.
            if (side ? side * dx * dy < 0 : x < nx) add(nx, y, vertical);
            else add(x, ny, vertical);
          }
          add(nx, ny, vertical);
          x = nx;
          y = ny;
        }
      }
    }
    if (!reach) return;
    if (bands === 1) {
      lo[0] = 0;
      hi[0] = w;
    }
    spread(rows, stride, h, lo, hi, edge);
  }
  return { begin, paint };
}

// Forward and backward Manhattan passes merge all paths before coloring.
function spread(rows, stride, h, lo, hi, edge) {
  for (let y = 0; y < h; y++) {
    const b = Math.floor(y / bandHeight);
    const start = y * stride + 1;
    const end = start + hi[b];
    const up = y ? stride : 0;
    let prev = 0;
    for (let i = start + lo[b]; i < end; i++) {
      prev = Math.max(rows[i], prev - 1, rows[i - up] - 1);
      rows[i] = prev;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    const b = Math.floor(y / bandHeight);
    const start = y * stride + 1;
    const first = start + lo[b], end = start + hi[b];
    const down = y + 1 < h ? stride : 0;
    let prev = 0;
    for (let i = end - 1; i >= first; i--) {
      prev = Math.max(rows[i], prev - 1, rows[i + down] - 1);
      rows[i] = prev;
    }
  }
  for (let y = 0; y < h; y++) {
    const b = Math.floor(y / bandHeight);
    const start = y * stride + 1;
    const end = start + hi[b];
    for (let i = start + lo[b]; i < end; i++)
      rows[i] = rows[i] === 0 ? 0 : rows[i] <= edge ? 2 : 1;
  }
}
