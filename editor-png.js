import { LIMIT, parseTemplate } from "./template.js";
import { SCALE } from "./utils.js";
import { boundsOf, cachedColorIndex, checkSize, rectOf, sameRect } from "./editor-core.js";

const prefix = "data:image/png;base64,";
const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const importedPixels = new WeakMap();
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});

function crc32(bytes) {
  let n = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) n = crcTable[(n ^ bytes[i]) & 255] ^ (n >>> 8);
  return ~n >>> 0;
}

function dataUrl(parts) {
  if (Uint8Array.prototype.toBase64) {
    if (parts.length === 1) return prefix + parts[0].toBase64();
    const png = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let pos = 0;
    for (const part of parts) {
      png.set(part, pos);
      pos += part.length;
    }
    return prefix + png.toBase64();
  }
  let binary = "";
  for (const bytes of parts)
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return prefix + btoa(binary);
}

function chunk(name, bytes) {
  const result = new Uint8Array(bytes.length + 12);
  const view = new DataView(result.buffer);
  view.setUint32(0, bytes.length);
  result.set(new TextEncoder().encode(name), 4);
  result.set(bytes, 8);
  view.setUint32(bytes.length + 8, crc32(result.subarray(4, -4)));
  return result;
}

function indexedRows({ width, height, pixels }, ids, depth) {
  const stride = 1 + Math.ceil(width * depth / 8);
  const rows = new Uint8Array(stride * height);
  // Transparent pixels, when present, always have index zero.
  const index = cachedColorIndex(color => ids.get(color));
  let last = 0, id = 0;
  for (let y = 0, i = 0; y < height; y++) {
    const row = y * stride + 1, start = i, end = start + width;
    while (i < end) {
      const color = pixels[i++];
      if (!color) continue;
      if (color !== last) {
        last = color;
        id = index(color);
      }
      const bit = (i - start - 1) * depth;
      rows[row + (bit >>> 3)] |= id << (8 - depth - (bit & 7));
    }
  }
  return rows;
}

async function deflate(rows, limit) {
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const [buffer] = await Promise.all([
    new Response(stream.readable).arrayBuffer(), writer.write(rows), writer.close(),
  ]);
  return buffer.byteLength <= limit ? new Uint8Array(buffer) : null;
}

function subFilter(rows, width) {
  const stride = width * 4 + 1;
  for (let start = 0; start < rows.length; start += stride) {
    rows[start] = 1;
    // Work backwards so the left RGBA sample is still unfiltered.
    for (let i = start + stride - 1; i > start + 4; i--) rows[i] -= rows[i - 4];
  }
}

// Avoid Canvas's premultiplied-alpha round trip, even for nearly invisible colors.
async function encode(frame, stats, maxBytes) {
  const { width, height, pixels } = frame;
  const transparent = stats?.total !== pixels.length;
  const size = stats ? stats.colors.length + Number(transparent) : Infinity;
  const indexed = size <= 256;
  const depth = size <= 2 ? 1 : size <= 4 ? 2 : size <= 16 ? 4 : 8;
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([depth, indexed ? 3 : 6], 8);
  const parts = [signature, chunk("IHDR", header)];
  let rows;
  if (indexed) {
    const rgb = [], alpha = [], ids = new Map();
    const colors = transparent ? [0, ...stats.colors] : stats.colors;
    for (const c of colors) {
      ids.set(c, ids.size);
      rgb.push(c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255);
      alpha.push(c & 255);
    }
    parts.push(chunk("PLTE", Uint8Array.from(rgb)));
    if (alpha.some(a => a !== 255)) parts.push(chunk("tRNS", Uint8Array.from(alpha)));
    rows = indexedRows(frame, ids, depth);
  } else {
    const stride = width * 4 + 1;
    rows = new Uint8Array(stride * height);
    const out = new DataView(rows.buffer);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) out.setUint32(y * stride + 1 + x * 4, pixels[y * width + x]);
  }
  // IDAT and IEND each need 12 bytes in addition to the compressed payload.
  const limit = maxBytes - parts.reduce((sum, part) => sum + part.length, 0) - 24;
  let compressed = await deflate(rows, limit);
  if (!compressed && !indexed) {
    subFilter(rows, width);
    compressed = await deflate(rows, limit);
  }
  if (!compressed) throw Error("編集後の .wplace が 1.5 MB を超えます");
  return dataUrl([...parts, chunk("IDAT", compressed), chunk("IEND", new Uint8Array())]);
}

export async function toTemplate(template, frame, stats, partName, merged = false) {
  const { width, height } = frame;
  const preserve = !merged && !partName && sameRect(frame, rectOf(template));
  const bounds = preserve ? template.bounds : boundsOf(frame);
  const image = { ...template.image, width, height, dataUrl: prefix };
  const next = { ...template, image, bounds };
  if (partName) {
    next.id = crypto.randomUUID();
    next.name = partName;
  }
  // Only the Base64 payload is missing. Each four available bytes fit three PNG bytes.
  const remaining = LIMIT - new TextEncoder().encode(JSON.stringify(next)).length;
  image.dataUrl = await encode(frame, stats, Math.floor(remaining / 4) * 3);
  parseTemplate(JSON.stringify(next));
  return next;
}

function paeth(a, b, c) {
  const da = Math.abs(b - c), db = Math.abs(a - c), dc = Math.abs(a + b - c - c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
}

function unfilter(row, prev, filter, step) {
  if (filter === 0) return;
  if (filter > 4) throw Error("PNG のフィルターが不正です");
  for (let i = 0; i < row.length; i++) {
    const left = row[i - step] || 0, up = prev[i] || 0;
    row[i] += filter === 1 ? left : filter === 2 ? up :
      filter === 3 ? (left + up) >>> 1 : paeth(left, up, prev[i - step] || 0);
  }
}

async function inflate(parts, size) {
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate"));
  const output = new Uint8Array(size);
  let pos = 0;
  const reader = stream.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (pos + value.length > size) throw Error();
      output.set(value, pos);
      pos += value.length;
    }
    if (pos !== size) throw Error();
  } catch {
    await reader.cancel().catch(() => {});
    throw Error("PNG の展開に失敗しました");
  }
  return output;
}

// parseTemplate has checked the PNG structure, dimensions and legal color/depth pairs.
async function decode(bytes, rect, signal) {
  const view = new DataView(bytes.buffer);
  const depth = bytes[24], type = bytes[25], channels = [1, 0, 3, 1, 2, 0, 4][type];
  const bits = channels * depth, max = 2 ** depth - 1;
  const parts = [];
  let palette, alpha = new Uint8Array();
  for (let i = 8; i < bytes.length;) {
    const end = i + 8 + view.getUint32(i);
    if (crc32(bytes.subarray(i + 4, end)) !== view.getUint32(end))
      throw Error("PNG のデータが破損しています");
    const name = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    const data = bytes.subarray(i + 8, end);
    if (name === "PLTE") palette = data;
    if (name === "tRNS") alpha = data;
    if (name === "IDAT") parts.push(data);
    if (name === "acTL") throw Error("アニメーション PNG は編集できません");
    i = end + 4;
  }
  const key = [];
  if (alpha.length && type !== 3) {
    if ((type !== 0 && type !== 2) || alpha.length !== channels * 2)
      throw Error("PNG の透過色が不正です");
    for (let i = 0; i < alpha.length; i += 2) key.push(alpha[i] * 256 + alpha[i + 1]);
  }

  // Each Adam7 pass starts with an empty previous scanline.
  const passes = bytes[28] ? [
    [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
    [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
  ] : [[0, 0, 1, 1]];
  const { width, height } = rect;
  const size = passes.reduce((sum, [x, y, dx, dy]) =>
    x >= width || y >= height ? sum :
      sum + Math.ceil((height - y) / dy) * (1 + Math.ceil(Math.ceil((width - x) / dx) * bits / 8)), 0);
  const rows = await inflate(parts, size);
  signal?.throwIfAborted();
  const pixels = new Uint32Array(width * height);
  const scale = n => depth === 8 ? n : Math.round(n * 255 / max);
  let pos = 0;
  for (const [x0, y0, dx, dy] of passes) {
    if (x0 >= width) continue;
    const length = Math.ceil(Math.ceil((width - x0) / dx) * bits / 8);
    let prev = [];
    for (let y = y0; y < height; y += dy) {
      const filter = rows[pos++];
      const row = rows.subarray(pos, pos + length);
      pos += length;
      unfilter(row, prev, filter, Math.ceil(bits / 8));
      prev = row;
      let offset = 0;
      function sample() {
        const bit = offset;
        offset += depth;
        const i = bit >>> 3;
        if (depth === 8) return row[i];
        if (depth === 16) return row[i] * 256 + row[i + 1];
        return (row[i] >>> (8 - depth - bit % 8)) & max;
      }
      for (let x = x0; x < width; x += dx) {
        let r, g, b, a;
        if (type === 3) {
          const index = sample();
          if (index * 3 >= palette.length) throw Error("PNG の色番号が不正です");
          r = palette[index * 3];
          g = palette[index * 3 + 1];
          b = palette[index * 3 + 2];
          a = alpha[index] ?? 255;
        } else {
          const gray = type === 0 || type === 4;
          const first = sample(), second = gray ? first : sample(), third = gray ? first : sample();
          const transparent = key[0] === first && (gray || (key[1] === second && key[2] === third));
          const opacity = type >= 4 ? sample() : transparent ? 0 : max;
          // Preserve the transparent/partial/opaque classes when reducing 16-bit samples.
          a = opacity === 0 ? 0 : opacity === max ? 255 : Math.max(1, Math.min(254, scale(opacity)));
          r = scale(first);
          g = scale(second);
          b = scale(third);
        }
        if (a) pixels[y * width + x] = ((r * 256 + g) * 256 + b) * 256 + a;
      }
    }
  }
  return { ...rect, pixels };
}

export async function readFrame(template, signal) {
  signal?.throwIfAborted();
  const rect = rectOf(template);
  const { image } = template;
  const cached = importedPixels.get(image);
  if (cached) {
    // Hand off the mutable buffer only once; diff needs an independent baseline.
    importedPixels.delete(image);
    const pixels = cached.pixels.deref();
    if (pixels && cached.dataUrl === image.dataUrl && cached.width === rect.width && cached.height === rect.height)
      return { ...rect, pixels };
  }
  const binary = atob(image.dataUrl.slice(prefix.length));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return decode(bytes, rect, signal);
}

export async function importPng(file) {
  if (!file || file.size > LIMIT) throw Error("PNG を含む .wplace の上限は 1.5 MB です");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 33 || !signature.every((n, i) => bytes[i] === n))
    throw Error("PNG ファイルを選択してください");
  const view = new DataView(bytes.buffer);
  const width = view.getUint32(16), height = view.getUint32(20);
  checkSize(width, height);
  const rect = { x: SCALE / 2 - Math.floor(width / 2), y: SCALE / 2 - Math.floor(height / 2), width, height };
  const template = parseTemplate(JSON.stringify({
    id: crypto.randomUUID(), schemaVersion: "1", name: file.name.replace(/\.png$/i, "") || "PNG",
    image: { width, height, dataUrl: dataUrl([bytes]) }, bounds: boundsOf(rect),
    opacity: 1, colorMetric: "lab", dithering: false, useLegacyColors: false,
    colorPaletteMode: "all", order: 0, locked: false, hasPlaced: true, visible: true,
  }));
  const { pixels } = await decode(bytes, rect);
  // Import validates the whole PNG even if the editor is never opened. Do not pin up to 16 MiB.
  if (typeof WeakRef === "function")
    importedPixels.set(template.image, { ...template.image, pixels: new WeakRef(pixels) });
  return template;
}
