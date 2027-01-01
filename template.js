import { SCALE } from "./world.js";
import { identifyDrawing } from "./template-id.js";

export const LIMIT = 1500000;
const PNG_PREFIX = "data:image/png;base64,";
const MAX_LAT = 85.05112878; // Web Mercator world edge, rounded outwards.
const DEPTHS = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

function validBounds({ north, south, west, east }) {
  return (
    [north, south, west, east].every(Number.isFinite) &&
    north <= MAX_LAT &&
    north > south &&
    south >= -MAX_LAT &&
    west >= -180 &&
    west < east &&
    east <= 180
  );
}

function word(bytes, offset = 0) {
  return (
    bytes.charCodeAt(offset) * 0x1000000 +
    bytes.charCodeAt(offset + 1) * 0x10000 +
    bytes.charCodeAt(offset + 2) * 256 +
    bytes.charCodeAt(offset + 3)
  );
}

function validHeaderCrc(header) {
  // Cover the IHDR type and its 13 data bytes, not the length field.
  let crc = 0xffffffff;
  for (let i = 12; i < 29; i++) {
    crc ^= header.charCodeAt(i);
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (~crc >>> 0) === word(header, 29);
}

function validPng({ dataUrl, width, height }) {
  const encoded = dataUrl.slice(PNG_PREFIX.length);
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  const remainder = encoded.length % 4;
  if (
    remainder === 1 ||
    (padding && remainder !== 0) ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
  )
    return false;

  // Read only the Base64 groups covering each header, skipping image payloads.
  const size = Math.floor((encoded.length * 3) / 4) - padding;
  function read(offset, length) {
    const start = Math.floor(offset / 3) * 4;
    const end = Math.ceil((offset + length) / 3) * 4;
    return atob(encoded.slice(start, end)).slice(offset % 3, offset % 3 + length);
  }

  const header = read(0, 33);
  const depth = header.charCodeAt(24);
  const color = header.charCodeAt(25);
  if (
    header.length !== 33 ||
    !header.startsWith("\x89PNG\r\n\x1a\n") ||
    word(header, 8) !== 13 ||
    header.slice(12, 16) !== "IHDR" ||
    word(header, 16) !== width ||
    word(header, 20) !== height ||
    !DEPTHS[color]?.includes(depth) ||
    header.charCodeAt(26) !== 0 ||
    header.charCodeAt(27) !== 0 ||
    header.charCodeAt(28) > 1 ||
    !validHeaderCrc(header)
  )
    return false;

  let palette = false;
  let dataLength; // A zero-length IDAT still starts the consecutive IDAT run.
  let previous;
  for (let offset = header.length; offset + 12 <= size;) {
    const chunk = read(offset, 8);
    const length = word(chunk);
    const type = chunk.slice(4);
    offset += length + 12;
    if (offset > size) return false;
    if (type === "IEND")
      return (
        length === 0 &&
        offset === size &&
        dataLength > 0 &&
        word(read(offset - 4, 4)) === 0xae426082
      );
    if (type === "IDAT") {
      if (color === 3 && !palette) return false;
      if (dataLength !== undefined && previous !== "IDAT") return false;
      dataLength = (dataLength ?? 0) + length;
    } else if (type === "PLTE") {
      if (palette || dataLength !== undefined || color === 0 || color === 4)
        return false;
      const maxEntries = color === 3 ? 2 ** depth : 256;
      if (!length || length % 3 || length > 3 * maxEntries) return false;
      palette = true;
    } else if (!/^[a-z][A-Za-z]{3}$/.test(type)) {
      // Only ancillary chunks (lowercase first letter) can be skipped.
      return false;
    }
    previous = type;
  }
  return false;
}

export function checkedSource(text) {
  // Each UTF-16 code unit contributes at most three UTF-8 bytes.
  if (
    typeof text !== "string" ||
    text.length > LIMIT ||
    (text.length * 3 > LIMIT && new TextEncoder().encode(text).length > LIMIT)
  )
    throw Error("アップロード上限は1.5 MBです");
  return text;
}

function checkedTemplate(t) {
  if (t?.canvas !== undefined || (typeof t?.id === "string" && t.id.startsWith("personal-hq:")))
    throw Error("HQ などの専用キャンバスには対応していません。世界地図用の .wplace を選択してください");
  if (
    t?.schemaVersion !== "1" ||
    (t.name != null && typeof t.name !== "string") ||
    !t.bounds ||
    !validBounds(t.bounds) ||
    typeof t.image?.dataUrl !== "string" ||
    ![t.image.width, t.image.height].every(
      (n) => Number.isInteger(n) && n > 0 && n <= SCALE,
    )
  )
    throw Error(".wplace 形式を確認してください");
  // Legacy files can contain bare PNG Base64. Keep the original text for backup.
  let dataUrl = t.image.dataUrl.trim();
  if (!dataUrl.startsWith(PNG_PREFIX)) {
    if (!dataUrl.startsWith("iVBORw0KGgo"))
      throw Error("このツールは PNG 画像を含む .wplace のみに対応しています");
    dataUrl = PNG_PREFIX + dataUrl;
  }
  if (dataUrl !== t.image.dataUrl) t = { ...t, image: { ...t.image, dataUrl } };
  if (!validPng(t.image)) throw Error("PNG画像を確認してください");
  return t.name == null ? { ...t, name: "" } : t;
}

export function parseTemplate(text) {
  return checkedTemplate(JSON.parse(checkedSource(text)));
}

// Only new exports and submissions need Wplace's stricter metadata checks.
export async function prepareTemplate(template) {
  let t = checkedTemplate(template);
  if (typeof t.opacity === "number" && !(t.opacity >= 0 && t.opacity <= 1))
    throw Error("不透明度（opacity）は 0～1 の範囲で指定してください");
  if (!t.name.trim()) t = { ...t, name: "template" };
  if (typeof t.id !== "string" || !t.id) {
    // Use the same key order for an absent ID and an existing invalid ID.
    t = await identifyDrawing({ id: "", ...t });
  }
  return t;
}
