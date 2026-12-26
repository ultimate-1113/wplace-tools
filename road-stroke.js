import { MAX_LENGTH } from "./road-geometry.js";

// Each call to begin starts an independent centreline (no bridge between ramps).
export function createStroke(include, overlap, width) {
  const cells = [];
  const even = width % 2 === 0;
  let remaining = 4 * MAX_LENGTH;
  // A 2x2 seed would make a 45-degree stroke one pixel too wide. Add
  // the even pixel only along the minor axis, as in the original strokes.
  function add(x, y, vertical) {
    cells.push(x, y);
    if (even) {
      if (vertical) cells.push(x - 1, y);
      else cells.push(x, y - 1);
    }
  }
  function begin() {
    let x, y, lastVertical;
    return (px, py) => {
      const u = Math.round(px), v = Math.round(py);
      if (x === u && y === v) return;
      include(u, v);
      if (x === undefined) {
        x = u;
        y = v;
        return;
      }
      const a = x, b = y, dx = u - x, dy = v - y;
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      remaining -= steps;
      if (steps > MAX_LENGTH || remaining < 0)
        throw Error("作図区間を短くしてください");
      const vertical = Math.abs(dy) > Math.abs(dx);
      if (lastVertical === undefined || (even && lastVertical !== vertical))
        add(x, y, vertical);
      lastVertical = vertical;
      for (let i = 1; i <= steps; i++) {
        const nx = Math.round(a + dx * i / steps);
        const ny = Math.round(b + dy * i / steps);
        if (overlap && x !== nx && y !== ny) {
          if (x < nx) add(nx, y, vertical);
          else add(x, ny, vertical);
        }
        add(nx, ny, vertical);
        x = nx;
        y = ny;
      }
    };
  }

  function paint(rows, w, h, left, top, edge) {
    // Use the PNG buffer itself for a Manhattan distance transform. Taking
    // the minimum across all paths keeps borders out of joins and crossings.
    const stride = w + 1;
    const reach = Math.floor((width - 1) / 2);
    rows.fill(255);
    for (let i = 0; i < cells.length; i += 2) {
      const at = (cells[i + 1] - top) * stride + 1 + cells[i] - left;
      rows[at] = 0;
    }
    for (let i = 0; i < rows.length; i++) {
      if (i % stride === 0) continue; // PNG filter byte doubles as a sentinel.
      const up = i < stride ? 255 : rows[i - stride];
      rows[i] = Math.min(rows[i], rows[i - 1] + 1, up + 1);
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      if (i % stride === 0) continue;
      const down = i + stride >= rows.length ? 255 : rows[i + stride];
      const right = i + 1 === rows.length ? 255 : rows[i + 1];
      rows[i] = Math.min(rows[i], right + 1, down + 1);
    }
    for (let y = 0; y < h; y++) {
      const start = y * stride;
      rows[start] = 0;
      for (let i = start + 1; i <= start + w; i++)
        rows[i] = rows[i] > reach ? 0 : rows[i] > reach - edge ? 2 : 1;
    }
  }
  return { begin, paint };
}
