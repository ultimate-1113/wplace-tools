import { MOD_TILE, MOD_CHUNK, SCALE, worldToLatLng } from "./world.js";
import { overlayRect } from "./overlay-geometry.js";

export const MAX_PIXELS = 4194304;
export const MAX_CACHED_COLORS = 4096;

export function checkSize(width, height) {
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= SCALE) ||
      width * height > MAX_PIXELS)
    throw Error("編集範囲は 4,194,304 画素までです。合成位置や画像サイズを確認してください。");
}

export function boundsOf({ x, y, width, height }) {
  checkSize(width, height);
  if (![x, y].every(Number.isInteger) || x < 0 || y < 0 ||
      x + width > SCALE || y + height > SCALE)
    throw Error("画像が地図の範囲を超えます。設置位置を調整してください。");
  const nw = worldToLatLng(x, y), se = worldToLatLng(x + width, y + height);
  return { north: nw.lat, west: nw.lng, south: se.lat, east: se.lng };
}

// Native PNG dimensions must be used for decoding, not its map footprint.
export function rectOf(template) {
  const { width, height } = template.image;
  checkSize(width, height);
  const { x, y } = overlayRect(template);
  return { x, y, width, height };
}

export function resizeFrame(frame, { x, y, width, height }) {
  checkSize(frame.width, frame.height);
  checkSize(width, height);
  if (width === frame.width && height === frame.height)
    return x === frame.x && y === frame.y ? frame : { ...frame, x, y };
  const pixels = new Uint32Array(width * height);
  for (let row = 0; row < height; row++) {
    const start = Math.floor(row * frame.height / height) * frame.width;
    for (let col = 0; col < width; col++)
      pixels[row * width + col] = frame.pixels[start + Math.floor(col * frame.width / width)];
  }
  return { x, y, width, height, pixels };
}

export function sameRect(a, b) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// Cache frequent RGBA lookups without assuming a fixed palette. A collision
// only costs another lookup: always compare the full color, including alpha.
export function cachedColorIndex(lookup) {
  const keys = new Uint32Array(256), values = new Uint16Array(256);
  return color => {
    const slot = Math.imul(color, 0x9e3779b1) >>> 24;
    if (keys[slot] !== color) {
      keys[slot] = color;
      values[slot] = lookup(color);
    }
    return values[slot];
  };
}

// Straight RGBA, most significant byte first. All fully transparent pixels are zero.
export function histogram({ pixels }) {
  const ids = new Map(), counts = new Uint32Array(Math.min(pixels.length, MAX_CACHED_COLORS));
  const index = cachedColorIndex(color => {
    if (!ids.has(color)) ids.set(color, ids.size);
    return ids.get(color);
  });
  for (let i = 0; i < pixels.length;) {
    const start = i, color = pixels[i++];
    while (i < pixels.length && pixels[i] === color) i++;
    if (!color) continue;
    const id = index(color);
    // Bound Map overhead for photographic inputs with many distinct RGBA values.
    if (id >= MAX_CACHED_COLORS) return sortedHistogram(pixels);
    counts[id] += i - start;
  }
  return colorStats(ids.keys(), color => counts[ids.get(color)]);
}

function colorStats(keys, count) {
  const colors = Uint32Array.from(keys).sort();
  const counts = new Uint32Array(colors.length);
  let total = 0, partial = 0;
  for (let i = 0; i < colors.length; i++) {
    counts[i] = count(colors[i]);
    total += counts[i];
    if ((colors[i] & 255) !== 255) partial += counts[i];
  }
  return { total, partial, colors, counts };
}

export function strokeStats(frame, stats, changes) {
  if (!changes || !stats || stats.colors.length > MAX_CACHED_COLORS) return histogram(frame);
  const counts = new Map();
  for (let i = 0; i < stats.colors.length; i++) counts.set(stats.colors[i], stats.counts[i]);
  for (let i = 0; i < changes.length; i += 2) {
    const from = changes[i + 1], to = frame.pixels[changes[i]];
    if (from) {
      const left = counts.get(from) - 1;
      if (left) counts.set(from, left);
      else counts.delete(from);
    }
    if (to) counts.set(to, (counts.get(to) || 0) + 1);
  }
  return colorStats(counts.keys(), color => counts.get(color));
}

function sortedHistogram(pixels) {
  const sorted = pixels.slice().sort();
  let total = 0, size = 0, partial = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (!sorted[i]) continue;
    if (sorted[i] !== sorted[i - 1]) size++;
    if ((sorted[i] & 255) !== 255) partial++;
    total++;
  }
  const colors = new Uint32Array(size), counts = new Uint32Array(size);
  let index = -1;
  for (let i = pixels.length - total; i < sorted.length; i++) {
    if (sorted[i] !== sorted[i - 1]) colors[++index] = sorted[i];
    counts[index]++;
  }
  return { total, partial, colors, counts };
}

export function turnedRect({ x, y, width, height }) {
  const dx = Math.floor(width / 2) - Math.floor(height / 2);
  return { x: x + dx, y: y - dx, width: height, height: width };
}

export function transform(frame, op, footprint) {
  const { x, y, width: w, height: h, pixels } = frame;
  const turn = op === "cw" || op === "ccw";
  const rect = turn ? footprint || turnedRect(frame) : { x, y, width: w, height: h };
  if (turn && (w !== h || footprint)) boundsOf(rect);
  const output = new Uint32Array(pixels.length);
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      let dest;
      switch (op) {
        case "cw": dest = col * h + h - 1 - row; break;
        case "ccw": dest = (w - 1 - col) * h + row; break;
        case "flipX": dest = row * w + w - 1 - col; break;
        case "flipY": dest = (h - 1 - row) * w + col; break;
        default: throw Error("変換を選択してください");
      }
      output[dest] = pixels[row * w + col];
    }
  }
  return { ...rect, width: turn ? h : w, height: turn ? w : h, pixels: output };
}

export function replaceColor(frame, from, to) {
  if (from === to || !frame.pixels.includes(from)) return frame;
  const pixels = frame.pixels.slice();
  for (let i = 0; i < pixels.length; i++)
    if (pixels[i] === from) pixels[i] = to;
  return { ...frame, pixels };
}

export function inside({ width, height }, { x, y }) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
}

// Only the in-progress stroke is mutable. Interpolate skipped pointer samples.
export function drawLine(frame, start, end, color, symmetry, record, { wplaceLine = false } = {}) {
  if (!inside(frame, start) || !inside(frame, end)) return false;
  const { width, height, pixels } = frame;
  const dx = end.x - start.x, dy = end.y - start.y;
  let changed = false;
  function put(x, y) {
    const i = y * width + x;
    if (pixels[i] === color) return;
    record?.(i, pixels[i]);
    changed = true;
    pixels[i] = color;
  }
  function stamp(x, y) {
    const rx = width - 1 - x, ry = height - 1 - y;
    put(x, y);
    if (symmetry === "x" || symmetry === "both") put(rx, y);
    if (symmetry === "y" || symmetry === "both") put(x, ry);
    if (symmetry === "point" || symmetry === "both") put(rx, ry);
  }
  if (wplaceLine) {
    // Studio's inclusive Bresenham ties step toward the end, even when moving left or up.
    const ax = Math.abs(dx), ay = Math.abs(dy);
    const sx = Math.sign(dx), sy = Math.sign(dy);
    let { x, y } = start, error = ax - ay;
    for (;;) {
      stamp(x, y);
      if (x === end.x && y === end.y) break;
      const twice = 2 * error;
      if (twice >= -ay) { error -= ay; x += sx; }
      if (twice <= ax) { error += ax; y += sy; }
    }
  } else {
    const steps = Math.max(1, Math.abs(dx), Math.abs(dy));
    for (let i = 0; i <= steps; i++)
      stamp(start.x + Math.round(dx * i / steps), start.y + Math.round(dy * i / steps));
  }
  return changed;
}

// A stroke paints one color, so revisiting a cell never records it twice.
// Swap the old and new values to reuse the same patch for undo and redo.
function swapPixels(pixels, changes) {
  for (let i = 0; i < changes.length; i += 2) {
    const index = changes[i], old = pixels[index];
    pixels[index] = changes[i + 1];
    changes[i + 1] = old;
  }
}

export function beginStroke(frame, color, symmetry, options) {
  const { pixels } = frame;
  let data = new Uint32Array(32), used = 0, snapshot;
  function record(index, old) {
    if (snapshot) return;
    if (used === data.length) {
      // Switch to a full before-image rather than growing a patch indefinitely.
      if (used >= Math.min(pixels.length, 131072)) {
        snapshot = { ...frame, pixels: pixels.slice() };
        swapPixels(snapshot.pixels, data);
        return;
      }
      const larger = new Uint32Array(used * 2);
      larger.set(data);
      data = larger;
    }
    data[used++] = index;
    data[used++] = old;
  }
  return {
    draw(from, to) { drawLine(frame, from, to, color, symmetry, record, options); },
    reset() {
      if (snapshot) pixels.set(snapshot.pixels);
      else swapPixels(pixels, data.subarray(0, used));
      snapshot = undefined;
      used = 0;
    },
    finish() {
      if (snapshot) return { snapshot };
      if (used) return { changes: data.slice(0, used) };
    },
  };
}

export function offsetFor(base, layer, mode, a, b) {
  if (mode === "bounds") return { x: layer.x - base.x, y: layer.y - base.y };
  if (mode === "relative" && [a.x, a.y].every(Number.isSafeInteger)) return a;
  if (mode === "anchor" && inside(base, a) && inside(layer, b))
    return { x: a.x - b.x, y: a.y - b.y };
  throw Error("整数で指定してください。接続点は各画像の範囲内に置いてください。");
}

export function mergeRect(base, layer, { x, y }) {
  const left = Math.min(x, 0), top = Math.min(y, 0);
  const rect = {
    x: base.x + left, y: base.y + top,
    width: Math.max(base.width, x + layer.width) - left,
    height: Math.max(base.height, y + layer.height) - top,
  };
  boundsOf(rect);
  return rect;
}

export function merge(base, layer, offset, behind = false, { studioAlpha = false } = {}) {
  const rect = mergeRect(base, layer, offset);
  const pixels = new Uint32Array(rect.width * rect.height);
  const dx = base.x - rect.x, dy = base.y - rect.y;
  // Studio imports each layer with binary alpha before stacking, not after.
  function studioPixel(color) {
    return (color & 255) < 128 ? 0 : color | 255;
  }
  for (let y = 0; y < base.height; y++) {
    const start = y * base.width;
    const dest = (dy + y) * rect.width + dx;
    if (studioAlpha) {
      for (let x = 0; x < base.width; x++) pixels[dest + x] = studioPixel(base.pixels[start + x]);
    } else pixels.set(base.pixels.subarray(start, start + base.width), dest);
  }
  // Overlay by cell, not alpha blending: never invent a non-palette color.
  for (let y = 0; y < layer.height; y++) {
    let dest = (dy + offset.y + y) * rect.width + dx + offset.x;
    for (let x = 0; x < layer.width; x++, dest++) {
      const raw = layer.pixels[y * layer.width + x];
      const color = studioAlpha ? studioPixel(raw) : raw;
      if (color && (!behind || !pixels[dest])) pixels[dest] = color;
    }
  }
  return { ...rect, pixels };
}

export function pixelAt(frame, x, y) {
  if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) return 0;
  return frame.pixels[y * frame.width + x];
}

export function differences(before, after) {
  const dx = after.x - before.x, dy = after.y - before.y;
  let added = 0, removed = 0, changed = 0;
  for (let y = 0; y < after.height; y++) {
    for (let x = 0; x < after.width; x++) {
      const next = after.pixels[y * after.width + x];
      if (!next) continue;
      const prev = pixelAt(before, x + dx, y + dy);
      if (!prev) added++;
      else if (next !== prev) changed++;
    }
  }
  // Check the old footprint separately: rotation or a comparison file may lie outside the new one.
  for (let y = 0; y < before.height; y++)
    for (let x = 0; x < before.width; x++)
      if (before.pixels[y * before.width + x] && !pixelAt(after, x - dx, y - dy)) removed++;
  return { added, removed, changed };
}

// Opposite painted neighbors separated by one empty cell. Ignore bends that
// already connect through the surrounding 8 cells.
export function isGap(frame, x, y, target = 0) {
  const hit = (dx, dy) => {
    const c = pixelAt(frame, x + dx, y + dy);
    return target ? c === target : !!c;
  };
  if (hit(0, 0)) return false;
  const n = hit(0, -1), s = hit(0, 1), e = hit(1, 0), w = hit(-1, 0);
  if ((n && s && !e && !w) || (e && w && !n && !s)) return true;
  return !n && !s && !e && !w &&
    ((hit(-1, -1) && hit(1, 1)) || (hit(-1, 1) && hit(1, -1)));
}

export function gaps(frame, target = 0) {
  const { width, pixels } = frame;
  const marks = new Uint8Array(pixels.length);
  let count = 0;
  for (let i = 0; i < pixels.length; i++) {
    if (target ? pixels[i] === target : pixels[i]) continue;
    // Every opposite pair has a painted pixel to the left or in the row above.
    // Row wrap can only add candidates; isGap still checks the actual bounds.
    const above = i - width;
    if (above > 0 && !(pixels[i - 1] | pixels[above - 1] | pixels[above] | pixels[above + 1])) continue;
    if (isGap(frame, i % width, Math.floor(i / width), target)) {
      marks[i] = 1;
      count++;
    }
  }
  return { marks, count };
}

// Flag a one-cell notch or bump only if the edge runs straight on both sides.
export function unevenEdges({ width, height, pixels }, target = 0) {
  const marks = new Uint8Array(pixels.length);
  const hit = i => target ? pixels[i] === target : !!pixels[i];
  let count = 0;
  function inspect(length, depth, along, across) {
    for (let line = 0; line < depth; line++) {
      for (let pos = 2; pos + 2 < length; pos++) {
        const i = line * across + pos * along;
        const expected = hit(i - along);
        if (expected === hit(i) || marks[i] || hit(i + along) !== expected ||
            hit(i - 2 * along) !== expected || hit(i + 2 * along) !== expected) continue;
        // The reference line must separate painted pixels from the background.
        const before = line > 0 && hit(i - across - along);
        const after = line + 1 < depth && hit(i + across - along);
        if (before === after) continue;
        const inner = before ? i - across : i + across;
        if (!hit(inner) || !hit(inner + along) || !hit(inner - 2 * along) || !hit(inner + 2 * along)) continue;
        marks[i] = 1;
        count++;
      }
    }
  }
  inspect(width, height, 1, width);
  inspect(height, width, width, 1);
  return { marks, count };
}

export function splitRects(frame, mod) {
  if (mod !== MOD_TILE && mod !== MOD_CHUNK) throw Error("分割単位を確認してください");
  boundsOf(frame);
  const right = frame.x + frame.width, bottom = frame.y + frame.height;
  const parts = [];
  for (let y = frame.y; y < bottom; y += mod - y % mod) {
    for (let x = frame.x; x < right; x += mod - x % mod) {
      const width = Math.min(right - x, mod - x % mod);
      const height = Math.min(bottom - y, mod - y % mod);
      parts.push({ x, y, width, height });
    }
  }
  return parts;
}

export function crop(frame, rect) {
  const { width, height } = rect;
  const pixels = new Uint32Array(width * height);
  const start = (rect.y - frame.y) * frame.width + rect.x - frame.x;
  for (let row = 0; row < height; row++) {
    const from = start + row * frame.width;
    pixels.set(frame.pixels.subarray(from, from + width), row * width);
  }
  return { ...rect, pixels };
}

export function history(initial) {
  const past = [], future = [];
  let current = initial;
  const cost = ({ entry, changes, move }) => move ? 0 : (changes || entry.frame.pixels).byteLength +
    entry.template.image.dataUrl.length * 2 + (entry.stats?.colors.byteLength || 0) * 2;
  function save(changes, snapshot, move) {
    // A move keeps the live pixels. Holding a reference here would resurrect a
    // later paint operation if its undo restored a full, independent snapshot.
    if (move) return { entry: { ...current, frame: { ...current.frame, pixels: undefined } }, move };
    // Patches always apply to the live buffer, even across a full snapshot.
    const entry = changes || snapshot ? { ...current, frame: snapshot } : current;
    return { entry, changes };
  }
  function travel(from, to) {
    if (!from.length) return;
    const { entry, changes, move } = from.pop();
    to.push(save(changes, undefined, move));
    if (move) entry.frame.pixels = current.frame.pixels;
    if (changes) {
      entry.frame = current.frame;
      swapPixels(entry.frame.pixels, changes);
    }
    current = entry;
    return { move: !!move };
  }
  return {
    get current() { return current; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    push(entry, { changes, snapshot } = {}) {
      future.length = 0;
      const move = !changes && !snapshot && current.frame.pixels === entry.frame.pixels;
      past.push(save(changes, snapshot, move));
      current = entry;
      let bytes = past.reduce((sum, item) => sum + cost(item), 0);
      while (past.length > 32 || bytes > 40 * 1024 * 1024) bytes -= cost(past.shift());
    },
    undo() { return travel(past, future); },
    redo() { return travel(future, past); },
  };
}
