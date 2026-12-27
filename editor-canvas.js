import { beginStroke, inside, pixelAt } from "./editor-core.js";

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// A nearest-neighbor sample can miss an entire one-cell road at fit zoom.
// Project occupied cells instead, scanning only the visible part of each image.
function paintSmall(buffer, sources, frame, diff, marks, ox, oy, scale, first, end) {
  const { width, height, data } = buffer;
  first = clamp(first, 0, height);
  end = clamp(end, 0, height);
  data.fill(0, first * width * 4, end * width * 4);
  sources.fill(0, first * width, end * width);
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
        // The last visible contributor wins. Zero means no source in this frame.
        sources[row + col] = removed ? 0 : i + 1;
      }
    }
  }
  project(frame, false);
  if (diff) project(diff, true);
}

export function createView(canvas, signal, { tool, pick, hover, commit, zoomed }) {
  const ctx = canvas.getContext("2d");
  const on = (event, handler) => canvas.addEventListener(event, handler, { signal });
  const touches = new Map();
  let pinch;
  let frame, diff, marks, anchor, drag, buffer, sources, animation, firstRow, endRow;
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
    if (scale < 1) {
      const px = Math.floor(p.x), py = Math.floor(p.y);
      // A click can arrive before the first repaint after a zoom or a stroke.
      if (!drag && animation && py >= firstRow && py < endRow) {
        cancelAnimationFrame(animation);
        paint();
      }
      const i = px >= 0 && px < canvas.width ? sources?.[py * canvas.width + px] : 0;
      if (i) return { x: (i - 1) % frame.width, y: Math.floor((i - 1) / frame.width) };
      // For a blank pixel choose a cell that actually projects into it.
      return { x: Math.ceil((px - left()) / scale), y: Math.ceil((py - top()) / scale) };
    }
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
    if (scale < 1) {
      sources ??= new Uint32Array(w * h);
      paintSmall(buffer, sources, frame, diff, marks, ox, oy, scale, firstRow, endRow);
    } else for (let py = 0, i = 0; py < h; py++) {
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

  function zoomOrigin(point) {
    if (scale < 1) {
      const at = cell(point);
      return { x: at.x + .5, y: at.y + .5 };
    }
    return { x: (point.x - left()) / scale, y: (point.y - top()) / scale };
  }

  function zoomTo(value, point, origin) {
    const next = clamp(value, fitScale, 64);
    scale = next >= 1 ? Math.round(next) : next;
    if (point) {
      function center(size, cursor, source) {
        // Below 1x, match paintSmall's projection of the cell's top-left corner.
        const offset = scale < 1
          ? Math.floor(cursor) - Math.floor(Math.floor(source) * scale)
          : cursor - source * scale;
        return (size / 2 - offset) / scale;
      }
      cx = center(canvas.width, point.x, origin.x);
      cy = center(canvas.height, point.y, origin.y);
    }
    update(scale <= fitScale);
  }

  function zoom(factor, point) {
    if (!frame || drag || touches.size || !scale) return;
    if (!factor) return update(true);
    zoomTo(scale * factor, point, point && zoomOrigin(point));
  }

  function fingers() {
    const [a, b] = touches.values();
    return {
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  }

  function startPinch() {
    const { center, distance } = fingers();
    pinch = { origin: zoomOrigin(center), distance, scale };
  }

  function move(e, ending = false) {
    if (!frame || !scale) return;
    const point = position(e);
    if (touches.has(e.pointerId)) {
      touches.set(e.pointerId, point);
      if (touches.size === 2) {
        const { center, distance } = fingers();
        zoomTo(pinch.scale * distance / pinch.distance, center, pinch.origin);
      }
      if (!drag) return;
    }
    let at = cell(point);
    hover?.(inside(frame, at) ? at : null);
    if (!drag || drag.id !== e.pointerId) return;
    if (drag.mode === "pan") {
      cx += (drag.last.x - point.x) / scale;
      cy += (drag.last.y - point.y) / scale;
      drag.last = point;
      update(false);
      return;
    }
    if (!drag.stroke) return;
    if (drag.pending) {
      if (Math.hypot(point.x - drag.pending.x, point.y - drag.pending.y) < 4) {
        if (!ending) return;
        at = drag.start;
      }
      drag.pending = null;
    }
    // A repaint can expose a different cell under a stationary eraser.
    if (scale < 1 && drag.lastPoint && Math.floor(point.x) === Math.floor(drag.lastPoint.x) &&
        Math.floor(point.y) === Math.floor(drag.lastPoint.y)) return;
    drag.lastPoint = point;
    at.x = clamp(at.x, 0, frame.width - 1);
    at.y = clamp(at.y, 0, frame.height - 1);
    if (drag.last && drag.last.x === at.x && drag.last.y === at.y) return;
    const line = drag.mode === "line";
    if (line && drag.last) drag.stroke.reset();
    const from = line || !drag.last ? drag.start : drag.last;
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

  function release(id) {
    if (touches.delete(id)) {
      pinch = null;
      if (touches.size === 2) startPinch();
    }
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function discardStroke() {
    if (drag?.stroke && drag.last) {
      drag.stroke.reset();
      render();
    }
    drag = null;
  }

  function cancel() {
    const id = drag?.id;
    discardStroke();
    if (id !== undefined) release(id);
    for (const touch of touches.keys()) release(touch);
  }

  on("pointerdown", e => {
    if (!frame || e.button !== 0 || !scale) return;
    const touch = e.pointerType === "touch";
    if (touches.size ? !touch : drag) return;
    const config = tool();
    if (!config) return;
    const point = position(e);
    if (touch) {
      touches.set(e.pointerId, point);
      canvas.setPointerCapture(e.pointerId);
      if (touches.size > 1) {
        // Keep both captures, but never commit a preview from the first finger.
        discardStroke();
        if (touches.size === 2) startPinch();
        return;
      }
    }
    if (config.mode === "pan") {
      drag = { id: e.pointerId, mode: "pan", last: point };
    } else {
      const at = cell(point);
      if (!inside(frame, at)) return;
      if (config.mode === "pick" || config.mode === "anchor") {
        if (!touch) return pick(at);
        drag = { id: e.pointerId, mode: config.mode, start: at };
        return;
      }
      drag = { mode: config.mode, start: at, id: e.pointerId,
        pending: touch ? point : null,
        mirrorY: ["y", "both", "point"].includes(config.symmetry),
        stroke: beginStroke(frame, config.color, config.symmetry) };
    }
    if (!touch) canvas.setPointerCapture(e.pointerId);
    move(e);
  });
  on("pointermove", move);
  on("pointerleave", () => hover?.(null));
  on("pointerup", e => {
    if (drag?.id !== e.pointerId) {
      if (touches.has(e.pointerId)) release(e.pointerId);
      return;
    }
    move(e, true);
    const { stroke, mode, start } = drag;
    drag = null;
    release(e.pointerId);
    if (mode === "pick" || mode === "anchor") return pick(start);
    const patch = stroke?.finish();
    if (patch) commit(stroke, patch);
  });
  for (const event of ["pointercancel", "lostpointercapture"])
    on(event, e => {
      if (e.pointerId === drag?.id) cancel();
      else if (touches.has(e.pointerId)) release(e.pointerId);
    });
  on("wheel", e => {
    if (!e.ctrlKey || !frame) return;
    e.preventDefault();
    zoom(e.deltaY > 0 ? .5 : 2, position(e));
  });

  const observer = new ResizeObserver(() => {
    if (canvas.clientWidth <= 8 || canvas.clientHeight <= 8) return;
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    buffer = sources = null;
    update(fitted);
  });
  observer.observe(canvas);
  signal.addEventListener("abort", () => {
    observer.disconnect();
    cancel();
    cancelAnimationFrame(animation);
    canvas.width = canvas.height = 0;
    frame = diff = marks = buffer = sources = null;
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
