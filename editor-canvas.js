import { beginStroke, inside, pixelAt } from "./editor-core.js";

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// A nearest-neighbor sample can miss an entire one-cell road at fit zoom.
// Project occupied cells instead, scanning only the visible part of each image.
function paintSmall(buffer, frame, diff, marks, ox, oy, scale, first, end) {
  const { width, height, data } = buffer;
  first = clamp(first, 0, height);
  end = clamp(end, 0, height);
  data.fill(0, first * width * 4, end * width * 4);
  const out = new DataView(data.buffer);
  function project(image, removed) {
    const dx = image.x - frame.x, dy = image.y - frame.y;
    const left = Math.max(0, Math.ceil(-ox / scale) - dx);
    const right = Math.min(image.width, Math.ceil((width - ox) / scale) - dx);
    const top = Math.max(0, Math.floor((first - oy) / scale) - dy);
    const bottom = Math.min(image.height, Math.floor((end - oy) / scale) + 1 - dy);
    for (let y = top; y < bottom; y++) {
      const row = Math.floor(oy + (y + dy) * scale) * width;
      if (row < first * width || row >= end * width) continue;
      for (let x = left; x < right; x++) {
        const i = y * image.width + x;
        let c = image.pixels[i];
        const marked = marks?.[i];
        if (!c && !marked) continue;
        const col = Math.floor(ox + (x + dx) * scale);
        if (col < 0 || col >= width) continue;
        const dest = (row + col) * 4;
        if (removed) {
          if (pixelAt(frame, x + dx, y + dy)) continue;
          c = 0xf14360ff;
        } else if (diff) {
          const old = pixelAt(diff, x + frame.x - diff.x, y + frame.y - diff.y);
          if (old === c && data[dest + 3]) continue;
          c = old === c ? (c & 0xffffff00) | 65 : old ? 0xffa813ff : 0x06b6a4ff;
        } else if (marked) c = 0xff2762ff;
        else if (marks && out.getUint32(dest) === 0xff2762ff) continue;
        out.setUint32(dest, c);
      }
    }
  }
  project(frame, false);
  if (diff) project(diff, true);
}

export function createView(canvas, signal, { tool, pick, hover, commit, zoomed }) {
  const ctx = canvas.getContext("2d");
  const on = (event, handler) => canvas.addEventListener(event, handler, { signal });
  let frame, diff, marks, anchor, drag, buffer, animation, firstRow, endRow;
  let cx, cy, scale, fitScale, fitted = true;
  const left = () => Math.round(canvas.width / 2 - cx * scale);
  const top = () => Math.round(canvas.height / 2 - cy * scale);

  function position(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * canvas.width / rect.width,
      y: (e.clientY - rect.top) * canvas.height / rect.height,
    };
  }

  function cell(p) {
    return { x: Math.floor((p.x - left()) / scale), y: Math.floor((p.y - top()) / scale) };
  }

  function paint() {
    animation = 0;
    if (!frame || !canvas.width || !canvas.height) return;
    const { width: w, height: h } = canvas;
    const ox = left(), oy = top();
    const dx = diff ? frame.x - diff.x : 0, dy = diff ? frame.y - diff.y : 0;
    // Render the viewport only. No world-sized or zoom-sized Canvas allocations.
    buffer ??= ctx.createImageData(w, h);
    const bytes = buffer.data;
    if (scale < 1) paintSmall(buffer, frame, diff, marks, ox, oy, scale, firstRow, endRow);
    else for (let py = 0, i = 0; py < h; py++) {
      const y = Math.floor((py - oy) / scale);
      for (let px = 0; px < w; px++, i += 4) {
        const x = Math.floor((px - ox) / scale);
        let c = pixelAt(frame, x, y);
        if (diff) {
          const old = pixelAt(diff, x + dx, y + dy);
          if (old !== c) c = !old ? 0x06b6a4ff : !c ? 0xf14360ff : 0xffa813ff;
          else if (c) c = (c & 0xffffff00) | 65;
        } else if (marks && x >= 0 && x < frame.width && marks[y * frame.width + x]) {
          c = 0xff2762ff;
        }
        bytes[i] = c >>> 24;
        bytes[i + 1] = (c >>> 16) & 255;
        bytes[i + 2] = (c >>> 8) & 255;
        bytes[i + 3] = c & 255;
      }
    }
    ctx.putImageData(buffer, 0, 0);
    const right = ox + frame.width * scale, bottom = oy + frame.height * scale;
    ctx.strokeStyle = "#34554a88";
    ctx.strokeRect(ox - .5, oy - .5, right - ox + 1, bottom - oy + 1);
    if (scale >= 10) {
      ctx.beginPath();
      for (let x = ox < 0 ? (ox % scale) + scale : ox; x < Math.min(right, w); x += scale) {
        ctx.moveTo(x + .5, oy);
        ctx.lineTo(x + .5, bottom);
      }
      for (let y = oy < 0 ? (oy % scale) + scale : oy; y < Math.min(bottom, h); y += scale) {
        ctx.moveTo(ox, y + .5);
        ctx.lineTo(right, y + .5);
      }
      ctx.strokeStyle = "#52696255";
      ctx.stroke();
    }
    if (anchor && inside(frame, anchor)) {
      ctx.beginPath();
      ctx.arc(ox + (anchor.x + .5) * scale, oy + (anchor.y + .5) * scale,
        Math.max(6, scale * .65), 0, 2 * Math.PI);
      ctx.lineWidth = 4;
      ctx.strokeStyle = "white";
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#c71654";
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  }

  function render(first = 0, end = canvas.height) {
    firstRow = animation ? Math.min(firstRow, first) : first;
    endRow = animation ? Math.max(endRow, end) : end;
    if (!animation) animation = requestAnimationFrame(paint);
  }

  function update(fit) {
    if (!frame || !canvas.width || !canvas.height) return;
    const x = diff ? Math.min(frame.x, diff.x) - frame.x : 0;
    const y = diff ? Math.min(frame.y, diff.y) - frame.y : 0;
    const w = Math.max(frame.width, diff ? diff.x - frame.x + diff.width : 0) - x;
    const h = Math.max(frame.height, diff ? diff.y - frame.y + diff.height : 0) - y;
    fitScale = Math.min((canvas.width - 8) / w, (canvas.height - 8) / h, 48);
    if (fitScale >= 1) fitScale = Math.floor(fitScale);
    if (fit) {
      cx = x + w / 2;
      cy = y + h / 2;
      scale = fitScale;
    }
    fitted = fit;
    cx = clamp(cx, x, x + w);
    cy = clamp(cy, y, y + h);
    zoomed?.(scale);
    render();
  }

  function zoom(factor, point) {
    if (!frame || drag || !scale) return;
    if (!factor) return update(true);
    const next = clamp(scale * factor, fitScale, 64);
    if (point) {
      cx += (point.x - canvas.width / 2) * (1 / scale - 1 / next);
      cy += (point.y - canvas.height / 2) * (1 / scale - 1 / next);
    }
    scale = next >= 1 ? Math.round(next) : next;
    update(scale <= fitScale);
  }

  function move(e) {
    if (!frame || !scale) return;
    const point = position(e), at = cell(point);
    hover?.(inside(frame, at) ? at : null);
    if (!drag || drag.id !== e.pointerId) return;
    if (drag.mode === "pan") {
      cx += (drag.last.x - point.x) / scale;
      cy += (drag.last.y - point.y) / scale;
      drag.last = point;
      update(false);
      return;
    }
    at.x = clamp(at.x, 0, frame.width - 1);
    at.y = clamp(at.y, 0, frame.height - 1);
    if (drag.last && drag.last.x === at.x && drag.last.y === at.y) return;
    const line = drag.mode === "line";
    if (line && drag.last) drag.stroke.reset();
    const from = line ? drag.start : drag.last || at;
    drag.stroke.draw(from, at);
    // Reproject complete display rows: erasing a road can reveal another
    // cell in the same screen pixel. Include the previous line preview.
    let min = Math.min(from.y, at.y, drag.last?.y ?? at.y);
    let max = Math.max(from.y, at.y, drag.last?.y ?? at.y);
    if (drag.mirrorY) {
      min = Math.min(min, frame.height - 1 - max);
      max = frame.height - 1 - min;
    }
    drag.last = at;
    const oy = top();
    render(Math.floor(oy + min * scale), Math.floor(oy + max * scale) + 1);
  }

  function release() {
    const id = drag.id;
    drag = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function cancel() {
    if (!drag) return;
    drag.stroke?.reset();
    release();
    render();
  }

  on("pointerdown", e => {
    if (!frame || drag || e.button !== 0 || !scale) return;
    const config = tool();
    if (!config) return;
    const point = position(e), at = cell(point);
    if (config.mode === "pan") {
      drag = { id: e.pointerId, mode: "pan", last: point };
    } else {
      if (!inside(frame, at)) return;
      if (config.mode === "pick" || config.mode === "anchor") return pick(at);
      drag = { mode: config.mode, start: at, id: e.pointerId,
        mirrorY: ["y", "both", "point"].includes(config.symmetry),
        stroke: beginStroke(frame, config.color, config.symmetry) };
    }
    canvas.setPointerCapture(e.pointerId);
    move(e);
  });
  on("pointermove", move);
  on("pointerleave", () => hover?.(null));
  on("pointerup", e => {
    if (drag?.id !== e.pointerId) return;
    move(e);
    const { stroke } = drag;
    release();
    const patch = stroke?.finish();
    if (patch) commit(stroke, patch);
  });
  for (const event of ["pointercancel", "lostpointercapture"])
    on(event, e => { if (e.pointerId === drag?.id) cancel(); });
  on("wheel", e => {
    if (!e.ctrlKey || !frame) return;
    e.preventDefault();
    zoom(e.deltaY > 0 ? .5 : 2, position(e));
  });

  const observer = new ResizeObserver(() => {
    if (canvas.clientWidth <= 8 || canvas.clientHeight <= 8) return;
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    buffer = null;
    update(fitted);
  });
  observer.observe(canvas);
  signal.addEventListener("abort", () => {
    observer.disconnect();
    cancel();
    cancelAnimationFrame(animation);
    canvas.width = canvas.height = 0;
    frame = diff = marks = buffer = null;
  });
  return {
    zoom, cancel,
    show(next, options = {}) {
      cancel();
      frame = next;
      ({ diff, marks, anchor } = options);
      if (frame) update(options.fit ?? fitted);
    },
    focus(at) {
      cx = at.x + .5;
      cy = at.y + .5;
      scale = Math.max(scale, 12);
      update(false);
    },
  };
}
