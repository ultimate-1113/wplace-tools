import { zlibSync } from "fflate";
import { worldToLatLng, SCALE } from "./world.js";
import { palette } from "./palette.js";
import { MAX_LENGTH, TAU, number, point, spiral } from "./road-geometry.js";
import { route } from "./road-paths.js";
import { junction } from "./road-junctions.js";
import { createStroke } from "./road-stroke.js";

function lineSteps(a, b) {
  const steps = Math.ceil(2 * Math.hypot(b.x - a.x, b.y - a.y));
  if (steps > 2 * MAX_LENGTH) throw Error("作図区間を短くしてください");
  return steps;
}

// Keep one crossing per integer column (row for a steep tangent). Rounding
// every subpixel sample would turn a diagonal into alternating axis steps.
function crossingSampler(draw, entryVertical) {
  let x, y;
  return (u, v, straightAxis) => {
    if (x === undefined) draw(u, v, entryVertical);
    else {
      const dx = u - x, dy = v - y;
      // Subtracting nearby world coordinates can break a 45-degree tie.
      const vertical = straightAxis ?? (Math.abs(dy) > Math.abs(dx));
      const a = vertical ? y : x, b = vertical ? v : u;
      const t = Math.ceil(Math.min(a, b));
      if (a !== b && t <= Math.max(a, b)) {
        const f = (t - a) / (b - a);
        draw(x + f * dx + 1e-9, y + f * dy + 1e-9, vertical);
      }
    }
    x = u;
    y = v;
  };
}

function transition(params, r, include, width, overlap) {
  const [a, p, b] = [params.start, params.intersection, params.end].map(point);
  const dx = p.x - a.x, dy = p.y - a.y, ux = b.x - p.x, uy = b.y - p.y;
  const entryVertical = Math.abs(dy) > Math.abs(dx);
  const exitVertical = Math.abs(uy) > Math.abs(ux);
  const incoming = Math.atan2(dy, dx), outgoing = Math.atan2(uy, ux);
  const turn = Math.atan2(
    Math.sin(outgoing - incoming),
    Math.cos(outgoing - incoming),
  );
  const L = number(params.length, 0.5, MAX_LENGTH, "緩和区間長");
  const { local, x, y, steps, setback, headingAt, total } = spiral(turn, r, L);
  if (
    setback >
    Math.min(Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(b.x - p.x, b.y - p.y))
  )
    throw Error("半径か緩和区間長を小さくしてください");
  const c = Math.cos(incoming),
    s = Math.sin(incoming);
  const start = { x: p.x - setback * c, y: p.y - setback * s };
  const end = {
    x: start.x + x * c - y * s,
    y: start.y + x * s + y * c,
  };
  const entrySteps = lineSteps(a, start),
    exitSteps = lineSteps(end, b);
  // Across a diagonal, switching between horizontal and vertical sections
  // leaves a wedge on the outside. Sweep the connected centreline instead.
  // Keep the original section caps where the curve doubles back on an axis.
  const sweep = entryVertical !== exitVertical && dx * ux >= 0 && dy * uy >= 0;
  const stroke = sweep ? createStroke(include, overlap, width) : null;
  const draw = sweep ? crossingSampler(stroke.begin(0, width % 2 === 0), entryVertical) : null;
  const cells = sweep ? null : new Int32Array(3 * (entrySteps + steps + exitSteps + 2));
  let used = 0;
  function add(px, py, vertical, straight = false) {
    if (draw) return draw(px, py, straight ? vertical : undefined);
    const x = Math.round(px),
      y = Math.round(py);
    if (used && cells[used - 3] === x && cells[used - 2] === y) return;
    cells[used++] = x;
    cells[used++] = y;
    cells[used++] = vertical;
    include(x, y);
  }
  function line(from, to, count, vertical) {
    // The interval ending at the exit tangent still belongs to the curve.
    add(from.x, from.y, vertical);
    for (let i = 1; i < count; i++)
      add(
        from.x + ((to.x - from.x) * i) / count,
        from.y + ((to.y - from.y) * i) / count,
        vertical, true,
      );
    // Interpolation can stop a fraction short of the final integer crossing.
    if (count) add(to.x, to.y, vertical, true);
  }
  line(a, start, entrySteps, entryVertical);
  for (let i = 0; i < steps; i++) {
    const heading = incoming + Math.sign(turn) * headingAt((i * total) / steps);
    add(
      start.x + local[2 * i] * c - local[2 * i + 1] * s,
      start.y + local[2 * i] * s + local[2 * i + 1] * c,
      Math.abs(Math.sin(heading)) > Math.SQRT1_2,
    );
  }
  line(end, b, exitSteps, exitVertical);
  return { stroke, cells: cells?.subarray(0, used) };
}
function circularPath(p, r, include) {
  const center = point(p.center);
  const start =
    p.kind === "circle" ? 0 : number(p.startAngle, 0, 360, "開始角");
  const end = p.kind === "circle" ? 360 : number(p.endAngle, 0, 360, "終了角");
  // Keep the clipping grid, but recover tiny sweeps lost when adding 360
  // before treating coincident angles as a full turn.
  const direct = end - (start % 360);
  const sweep = (end - start + 360) % 360 || (direct > 0 ? direct : 360);
  const radians = (sweep * TAU) / 360;
  const length = r * radians;
  const steps = Math.max(1, Math.ceil(length * 2));
  if (steps > 2 * MAX_LENGTH) throw Error("半径を小さくしてください");
  // Between cardinal directions both coordinates are monotone. Use the
  // original sample grid, not the exact extrema, before rounding to pixels.
  function sample(i, visit) {
    const angle = (start * TAU) / 360 + (radians * i) / steps;
    visit(
      Math.round(center.x + r * Math.sin(angle)),
      Math.round(center.y - r * Math.cos(angle)),
    );
  }
  sample(0, include);
  sample(steps, include);
  for (let a = Math.ceil(start / 90) * 90; a < start + sweep; a += 90) {
    const i = ((a - start) * steps) / sweep;
    sample(Math.floor(i), include);
    sample(Math.ceil(i), include);
  }
  return { center, start, sweep, r, length, steps, sample };
}
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let j = 0; j < 8; j++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
function chunk(type, data) {
  const bytes = new Uint8Array(12 + data.length),
    view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (const v of bytes.subarray(4, -4))
    crc = crcTable[(crc ^ v) & 255] ^ (crc >>> 8);
  view.setUint32(bytes.length - 4, ~crc);
  return bytes;
}
function png(rows, w, h, colors) {
  const header = new Uint8Array(13),
    view = new DataView(header.buffer);
  view.setUint32(0, w);
  view.setUint32(4, h);
  header.set([2, 3], 8);
  // Pack the finished raster in place. Each output byte follows the read
  // of its last source pixel, even for images only one pixel wide.
  let used = 0, paintedPx = 0;
  for (let y = 0; y < h; y++) {
    rows[used++] = 0;
    const start = y * (w + 1) + 1;
    for (let x = 0; x < w; x += 4) {
      let byte = 0;
      for (let i = 0; i < 4 && x + i < w; i++) {
        const index = rows[start + x + i];
        if (index) paintedPx++;
        byte |= index << (6 - 2 * i);
      }
      rows[used++] = byte;
    }
  }
  const rgb = colors.flatMap((hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)),
  );
  const parts = [
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk("IHDR", header),
    chunk("PLTE", Uint8Array.from([0, 0, 0, ...rgb])),
    chunk("tRNS", Uint8Array.of(0)),
    chunk("IDAT", zlibSync(rows.subarray(0, used))),
    chunk("IEND", new Uint8Array()),
  ];
  let binary = "";
  for (const part of parts)
    for (let i = 0; i < part.length; i += 8192)
      binary += String.fromCharCode(...part.subarray(i, i + 8192));
  return { dataUrl: "data:image/png;base64," + btoa(binary), paintedPx };
}
export function generateRoad(p) {
  const { template } = generateRoadWithStats(p);
  template.id = crypto.randomUUID();
  return template;
}

// The caller assigns template.id before exporting. paintedPx counts the
// final non-transparent pixels, including borders, not drawing operations.
export function generateRoadWithStats(p) {
  const width = number(p.width ?? 5, 1, 128, "道路幅"),
    edge = number(p.edge ?? (width === 1 ? 0 : 1), 0, Math.floor(width / 2), "縁幅");
  const overlap = p.overlap ?? 1;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(edge) ||
    ![0, 1].includes(overlap)
  )
    throw Error("道幅・重ね幅は整数で指定してください");
  const colors = [p.color ?? palette.Yellow, p.edgeColor ?? palette.Gold];
  if (colors.some((c) => !Object.values(palette).includes(c)))
    throw Error("道路色を選択してください");
  const spacing = number(p.spacing ?? 0, 0, MAX_LENGTH, "並行間隔");
  if (!Number.isInteger(spacing) || (spacing && spacing <= width))
    throw Error("並行間隔は0か道路幅より大きい整数で指定してください");
  const offset = spacing / 2;
  const half = Math.floor(width / 2);
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  function include(x, y) {
    left = Math.min(left, x - half);
    top = Math.min(top, y - half);
    right = Math.max(right, x + width - 1 - half);
    bottom = Math.max(bottom, y + width - 1 - half);
  }
  let cells, stroke, circles, finishJunction;
  if (p.kind === "circle" || p.kind === "arc") {
    const r = number(p.radius, 1, MAX_LENGTH, "半径");
    if (r - offset < 1 || r + offset > MAX_LENGTH)
      throw Error("並行間隔と半径を確認してください");
    circles = (offset ? [r - offset, r + offset] : [r]).map((radius) =>
      circularPath(p, radius, include),
    );
    const outer = circles.at(-1);
    if (width === 1) {
      // Reflection rounds before applying the sign. Include a missing axis
      // only if both neighbouring samples survive angular clipping; tiny
      // arcs must keep their original rounded endpoints and crop.
      const { center, r, start, sweep } = outer;
      const axis = Math.round(r);
      const neighbour = Math.round(Math.sqrt(r * r - 1));
      const margin = Math.atan2(1, neighbour) * 360 / TAU;
      for (const [angle, dx, dy] of [[0, 0, -axis], [90, axis, 0], [180, 0, axis], [270, -axis, 0]]) {
        const delta = (angle - start + 360) % 360;
        if (sweep === 360 || (delta >= margin && sweep - delta >= margin))
          include(center.x + dx, center.y + dy);
      }
    }
  } else if (p.kind === "clothoid" && !offset) {
    ({ cells, stroke } = transition(p, number(p.radius, 1, MAX_LENGTH, "半径"), include, width, overlap));
  } else {
    stroke = createStroke(include, overlap, width);
    if (["line", "polyline", "clothoid"].includes(p.kind)) {
      route(p, offset, stroke.begin);
    } else if (["roundabout", "cloverleaf", "trumpet"].includes(p.kind)) {
      if (spacing) throw Error("ジャンクションに並行間隔は指定できません");
      finishJunction = junction(p, width, stroke.begin);
    } else throw Error("図形を指定してください");
  }
  const w = right - left + 1,
    h = bottom - top + 1;
  if (
    w * h > 4194304 ||
    left < 0 ||
    right >= SCALE ||
    top < 0 ||
    bottom >= SCALE
  )
    throw Error("範囲を小さくするか、世界の端から離してください");
  const rows = new Uint8Array((w + 1) * h);
  // Reflect one octant to keep stair steps and both road edges symmetric.
  function circularStroke({ center, start, sweep, r, length, steps, sample }) {
    const cx = center.x - left,
      cy = center.y - top;
    let painted = false;
    function plot(dx, dy, index) {
      const x = cx + dx,
        y = cy + dy;
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      if (sweep < 360) {
        const angle = ((Math.atan2(dx, -dy) * 360) / TAU - start + 720) % 360;
        if (angle > sweep) return;
      }
      rows[y * (w + 1) + 1 + x] = index;
      painted = true;
    }
    // u = min(|dx|, |dy|). Skip octant samples outside the image even
    // after reflection, but use the preceding sample for the first overlap.
    const first = Math.min(
      Math.max(0, -cx, cx - w + 1),
      Math.max(0, -cy, cy - h + 1),
    );
    const limit = Math.min(
      Math.ceil(r),
      Math.ceil(r / Math.SQRT2) + width + 1,
      Math.max(cx, w - 1 - cx),
      Math.max(cy, h - 1 - cy),
    );
    const ordinate = (u) => Math.round(Math.sqrt(Math.max(0, r * r - u * u)));
    let previous = first ? ordinate(first - 1) : Math.round(r);
    for (let u = first; u <= limit; u++) {
      const v = ordinate(u);
      const extra = overlap && v !== previous ? 1 : 0;
      previous = v;
      const lo = v - half,
        hi = lo + width - 1 + extra;
      // Each reflected pixel has a unique sorted pair of absolute offsets.
      for (let t = Math.max(u, lo); t <= hi; t++) {
        const index =
          width > 2 * edge && t >= lo + edge && t <= hi - edge ? 1 : 2;
        plot(u, t, index);
        plot(t, u, index);
        plot(-u, t, index);
        plot(-t, u, index);
        plot(u, -t, index);
        plot(t, -u, index);
        plot(-u, -t, index);
        plot(-t, -u, index);
      }
    }
    // Angle clipping can reject every pixel center, even on just one of
    // two parallel arcs. Only then rebuild the full width from the samples.
    if (!painted) {
      function section(x, y) {
        const stride =
          Math.abs(x - center.x) > Math.abs(y - center.y) ? 1 : w + 1;
        let pos = (y - top) * (w + 1) + 1 + x - left - half * stride;
        for (let i = 0; i < width; i++, pos += stride) {
          if (i >= edge && i < width - edge) rows[pos] = 1;
          else rows[pos] ||= 2;
        }
      }
      for (let i = 0; i <= steps; i++) sample(i, section);
    } else if (length <= 2 + 1e-9) {
      // Allow for angle roundoff at two pixels; never replace existing ink.
      function endpoint(x, y) {
        rows[(y - top) * (w + 1) + 1 + x - left] ||= width > 2 * edge ? 1 : 2;
      }
      sample(0, endpoint);
      sample(steps, endpoint);
    }
  }
  function clothoidStroke(inset, index) {
    for (let i = 0; i < cells.length; i += 3) {
      const x = cells[i],
        y = cells[i + 1],
        vertical = cells[i + 2],
        prev = Math.max(0, i - 3);
      const dx = x - cells[prev],
        dy = y - cells[prev + 1];
      let lo = -half + inset,
        hi = width - 1 - half - inset;
      if (overlap && dx && dy) {
        if ((vertical ? dx : dy) > 0) lo--;
        else hi++;
      }
      const offset = vertical ? x - left : y - top;
      lo = Math.max(lo, -offset);
      hi = Math.min(hi, (vertical ? w : h) - 1 - offset);
      const stride = vertical ? 1 : w + 1;
      let pos = (y - top) * (w + 1) + 1 + x - left + lo * stride;
      for (let t = lo; t <= hi; t++, pos += stride) rows[pos] = index;
    }
  }
  if (circles) {
    for (const circle of circles) circularStroke(circle);
  } else if (stroke) {
    stroke.paint(rows, w, h, left, top, edge);
    finishJunction?.(rows, w, h, left, top, edge);
  } else {
    // At bends the interior of one cross-section can cover another's edge.
    if (edge) clothoidStroke(0, 2);
    if (width > 2 * edge) clothoidStroke(edge, 1);
  }
  const nw = worldToLatLng(left, top),
    se = worldToLatLng(right + 1, bottom + 1);
  const { dataUrl, paintedPx } = png(rows, w, h, colors);
  const template = {
    id: "",
    schemaVersion: "1",
    name: p.name || "道路作図",
    image: { dataUrl, width: w, height: h },
    bounds: { north: nw.lat, west: nw.lng, south: se.lat, east: se.lng },
    opacity: 1,
    colorMetric: "lab",
    dithering: false,
    useLegacyColors: false,
    colorPaletteMode: "all",
    order: 0,
    locked: false,
    hasPlaced: true,
    visible: true,
  };
  return { template, paintedPx };
}
