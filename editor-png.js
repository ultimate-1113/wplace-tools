import { LIMIT, parseTemplate } from "./template.js";
import { SCALE } from "./world.js";
import { MAX_PIXELS, boundsOf, cachedColorIndex, checkSize, rectOf, sameRect } from "./editor-core.js";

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

const blockSize = 64 * 1024;

function* indexedRows({ width, height, pixels }, ids, depth, filter = 0) {
  const stride = 1 + Math.ceil(width * depth / 8);
  const size = stride * height;
  // Transparent pixels, when present, always have index zero.
  const index = cachedColorIndex(color => ids.get(color));
  let last = 0, id = 0;
  for (let offset = 0, i = 0; offset < size; offset += blockSize) {
    const rows = new Uint8Array(Math.min(blockSize, size - offset));
    let pos = 0;
    while (pos < rows.length) {
      // A block can start partway through a row. Only real row starts need a filter byte.
      if ((offset + pos) % stride === 0) rows[pos++] = filter;
      const count = Math.min(width - i % width, (rows.length - pos) * (8 / depth));
      const start = i, end = i + count;
      // At eight bits each byte is a palette index. Sub resets at rows, not blocks.
      if (filter === 1) {
        let left = i % width ? index(pixels[i - 1]) : 0;
        for (; i < end; i++) {
          const current = index(pixels[i]);
          rows[pos++] = current - left;
          left = current;
        }
        continue;
      }
      if (filter === 2) {
        for (; i < end; i++)
          rows[pos++] = index(pixels[i]) - (i >= width ? index(pixels[i - width]) : 0);
        continue;
      }
      while (i < end) {
        const color = pixels[i++];
        if (!color) continue;
        if (color !== last) {
          last = color;
          id = index(color);
        }
        const bit = (i - start - 1) * depth;
        rows[pos + (bit >>> 3)] |= id << (8 - depth - (bit & 7));
      }
      pos += Math.ceil(count * depth / 8);
    }
    yield rows;
  }
}

function* rgbaRows({ width, pixels }, filter) {
  // Use original pixels for Sub/Up, including across block boundaries.
  const batch = blockSize / 4;
  for (let start = 0; start < pixels.length; start += batch) {
    const count = Math.min(batch, pixels.length - start);
    const rows = new Uint8Array(count * 4 + Math.ceil(count / width));
    const view = new DataView(rows.buffer);
    let pos = 0;
    for (let i = start; i < start + count; i++) {
      const first = i % width === 0;
      if (first) rows[pos++] = filter;
      const pixel = pixels[i];
      const prev = filter === 1 && !first ? pixels[i - 1] : filter === 2 && i >= width ? pixels[i - width] : 0;
      if (!prev) view.setUint32(pos, pixel);
      else {
        rows[pos] = (pixel >>> 24) - (prev >>> 24);
        rows[pos + 1] = (pixel >>> 16) - (prev >>> 16);
        rows[pos + 2] = (pixel >>> 8) - (prev >>> 8);
        rows[pos + 3] = pixel - prev;
      }
      pos += 4;
    }
    yield rows.subarray(0, pos);
  }
}

async function deflate(blocks, limit) {
  if (limit <= 0) return null;
  const input = new ReadableStream({
    pull(controller) {
      const { value, done } = blocks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
  });
  const reader = input.pipeThrough(new CompressionStream("deflate")).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0];
  const result = new Uint8Array(size);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return result;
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
  let ids;
  if (indexed) {
    const rgb = [], alpha = [];
    ids = new Map();
    const colors = transparent ? [0, ...stats.colors] : stats.colors;
    for (const c of colors) {
      ids.set(c, ids.size);
      rgb.push(c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255);
      alpha.push(c & 255);
    }
    parts.push(chunk("PLTE", Uint8Array.from(rgb)));
    if (alpha.some(a => a !== 255)) parts.push(chunk("tRNS", Uint8Array.from(alpha)));
  }
  // IDAT and IEND each need 12 bytes in addition to the compressed payload.
  const limit = maxBytes - parts.reduce((sum, part) => sum + part.length, 0) - 24;
  let compressed;
  if (indexed) {
    // Packing can hide repeated sequences from DEFLATE when rows shift by a pixel.
    for (let bits = depth; bits <= 8; bits *= 2) {
      compressed = await deflate(indexedRows(frame, ids, bits), limit);
      if (!compressed && bits === 8 && height > 1)
        compressed = await deflate(indexedRows(frame, ids, bits, 2), limit);
      if (!compressed && bits === 8 && width > 1)
        compressed = await deflate(indexedRows(frame, ids, bits, 1), limit);
      if (compressed) {
        if (bits !== depth) {
          header[8] = bits;
          parts[1] = chunk("IHDR", header);
        }
        break;
      }
    }
  } else {
    for (const filter of [0, 1, 2]) {
      compressed = await deflate(rgbaRows(frame, filter), limit);
      if (compressed) break;
    }
  }
  if (!compressed) throw Error("編集後の .wplace が 1.5 MB を超えます");
  return dataUrl([...parts, chunk("IDAT", compressed), chunk("IEND", new Uint8Array())]);
}

export async function toTemplate(template, frame, stats, partName, merged = false, footprint) {
  const { width, height } = frame;
  const preserve = !merged && !partName && sameRect(frame, rectOf(template));
  const bounds = footprint ? boundsOf(footprint) : preserve ? template.bounds : boundsOf(frame);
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

async function inflate(parts, size, signal) {
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate"));
  const output = new Uint8Array(size);
  let pos = 0;
  const reader = stream.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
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
    signal?.throwIfAborted();
    await cancel();
    throw Error("PNG の展開に失敗しました");
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
  return output;
}

function pngBytes(dataUrl) {
  const encoded = dataUrl.slice(prefix.length);
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// parseTemplate has already checked chunk boundaries.
function checkChunks(bytes, visit) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 8; i < bytes.length;) {
    const end = i + 8 + view.getUint32(i);
    if (crc32(bytes.subarray(i + 4, end)) !== view.getUint32(end))
      throw Error("PNG のデータが破損しています");
    visit(String.fromCharCode(...bytes.subarray(i + 4, i + 8)), bytes.subarray(i + 8, end));
    i = end + 4;
  }
}

function rasterInfo(bytes, { upload = false, metadataOnly = false } = {}) {
  const depth = bytes[24], type = bytes[25], channels = [1, 0, 3, 1, 2, 0, 4][type];
  const bits = channels * depth, max = 2 ** depth - 1;
  const parts = [];
  let palette, alpha = new Uint8Array(), seenData = false;
  checkChunks(bytes, (name, data) => {
    if (name === "PLTE") {
      if (upload && alpha.length) throw Error("PNG の透過色が不正です");
      palette = data;
    }
    if (name === "tRNS") {
      // Older saved templates may contain ambiguous chunks. Reject only new submissions.
      if (upload && (alpha.length || seenData || !data.length ||
          (type === 3 && (!palette || data.length > palette.length / 3))))
        throw Error("PNG の透過色が不正です");
      alpha = data;
    }
    if (name === "IDAT") {
      seenData = true;
      if (!metadataOnly) parts.push(data);
    }
    if (!metadataOnly && name === "acTL") throw Error("アニメーション PNG は編集できません");
  });
  const key = [];
  if (alpha.length && type !== 3) {
    if ((type !== 0 && type !== 2) || alpha.length !== channels * 2)
      throw Error("PNG の透過色が不正です");
    for (let i = 0; i < alpha.length; i += 2) key.push(alpha[i] * 256 + alpha[i + 1]);
    if (upload && key.some(value => value > max)) throw Error("PNG の透過色が不正です");
  }

  // Each Adam7 pass starts with an empty previous scanline.
  const passes = bytes[28] ? [
    [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
    [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
  ] : [[0, 0, 1, 1]];
  return { depth, type, bits, max, parts, palette, alpha, key, passes };
}

function invalidIndexBytes(depth, colors) {
  const invalid = new Uint8Array(256);
  const mask = (1 << depth) - 1;
  for (let byte = 0; byte < 256; byte++)
    for (let shift = 0; shift < 8; shift += depth)
      if (((byte >>> shift) & mask) >= colors) invalid[byte] = 1;
  return invalid;
}

// Only new uploads in the editor's size range need scanline validation.
// Larger overlays remain shareable without unbounded server-side inflation.
export async function checkUploadPng({ dataUrl, width, height }) {
  const bytes = pngBytes(dataUrl);
  const metadataOnly = width * height > MAX_PIXELS;
  const { depth, type, bits, max, parts, palette, passes } = rasterInfo(bytes, { upload: true, metadataOnly });
  if (metadataOnly) return;
  const colors = type === 3 ? palette.length / 3 : 0;
  const invalid = colors && colors <= max && invalidIndexBytes(depth, colors);
  const reader = new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  let block = new Uint8Array(), pos = 0;
  try {
    for (const [x, y, dx, dy] of passes) {
      if (x >= width || y >= height) continue;
      const count = Math.ceil((width - x) / dx);
      const length = Math.ceil(count * bits / 8);
      const lastMask = 255 << (length * 8 - count * bits);
      // Only incomplete palettes need unfiltering. Keep at most two index rows.
      let row = invalid && new Uint8Array(length);
      let prev = invalid && new Uint8Array(length);
      for (let line = y; line < height; line += dy) {
        let filter, offset = -1;
        while (offset < length) {
          if (pos === block.length) {
            const { done, value } = await reader.read();
            if (done) throw Error();
            block = value;
            pos = 0;
            if (!block.length) continue;
          }
          if (offset < 0) {
            filter = block[pos++];
            if (filter > 4) throw Error();
            offset = 0;
          }
          const n = Math.min(length - offset, block.length - pos);
          if (invalid) row.set(block.subarray(pos, pos + n), offset);
          offset += n;
          pos += n;
        }
        if (invalid) {
          unfilter(row, prev, filter, 1);
          for (let i = 0; i < length - 1; i++)
            if (invalid[row[i]]) throw Error();
          // Padding isn't an index, but the next row's filter needs the unmasked byte.
          if (invalid[row[length - 1] & lastMask]) throw Error();
          [prev, row] = [row, prev];
        }
      }
    }
    if (pos !== block.length || !(await reader.read()).done) throw Error();
  } catch {
    await reader.cancel().catch(() => {});
    throw Error("PNG の展開に失敗しました");
  }
}

async function decode(bytes, rect, signal) {
  const { depth, type, bits, max, parts, palette, alpha, key, passes } = rasterInfo(bytes);
  const { width, height } = rect;
  const size = passes.reduce((sum, [x, y, dx, dy]) =>
    x >= width || y >= height ? sum :
      sum + Math.ceil((height - y) / dy) * (1 + Math.ceil(Math.ceil((width - x) / dx) * bits / 8)), 0);
  const rows = await inflate(parts, size, signal);
  signal?.throwIfAborted();
  const pixels = new Uint32Array(width * height);
  // Match Wplace's PNG decoder, but compare tRNS keys at full precision first.
  const scale = n => depth === 16 ? n >>> 8 : depth === 8 ? n : Math.round(n * 255 / max);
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
          a = scale(opacity);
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
  return decode(pngBytes(image.dataUrl), rect, signal);
}

function handOff(image, pixels) {
  // The editor may never open. Do not pin up to 16 MiB until it does.
  if (typeof WeakRef === "function")
    importedPixels.set(image, { dataUrl: image.dataUrl, width: image.width, height: image.height,
      pixels: new WeakRef(pixels) });
}

export async function countPainted(template, signal) {
  const { pixels } = await readFrame(template, signal);
  let total = 0;
  for (let i = 0; i < pixels.length; i++) if (pixels[i]) total++;
  handOff(template.image, pixels);
  return total;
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
  const name = file.name.replace(/\.png$/i, "");
  const template = parseTemplate(JSON.stringify({
    id: crypto.randomUUID(), schemaVersion: "1", name: name.trim() ? name : "PNG",
    image: { width, height, dataUrl: dataUrl([bytes]) }, bounds: boundsOf(rect),
    opacity: 1, colorMetric: "lab", dithering: false, useLegacyColors: false,
    colorPaletteMode: "all", order: 0, locked: false, hasPlaced: true, visible: true,
  }));
  const { pixels } = await decode(bytes, rect);
  handOff(template.image, pixels);
  return template;
}
