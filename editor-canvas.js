import { beginStroke, inside, pixelAt } from "./editor-core.js";

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const samePoint = (a, b) => a.x === b.x && a.y === b.y;

function queueSegment(pending, at) {
  const { last, path } = pending;
  if (samePoint(last, at)) return;
  pending.last = at;
  // A single-color stroke need only replay each edge once, in either direction.
  if (path.some(([a, b]) => (samePoint(a, last) && samePoint(b, at)) ||
      (samePoint(b, last) && samePoint(a, at)))) return;
  const previous = path.at(-1);
  if (previous && samePoint(previous[1], last)) {
    // Merge collinear steps only when they continue in the same direction.
    const dx = last.x - previous[0].x, dy = last.y - previous[0].y;
    const x = at.x - last.x, y = at.y - last.y;
    if (dx * y === dy * x && dx * x + dy * y > 0) {
      previous[1] = at;
      return;
    }
  }
  // Keep both endpoints so even overflow can't join unrelated corners.
  if (path.length === 32) path.pop();
  path.push([last, at]);
}

// Intersect the segment's parameter range with each axis before rounding.
// Both samples can be outside even when the stroke crosses the entire image.
function clipSegment({ width, height }, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  // Keep exact ratios until projection so a half-cell rounds the same both ways.
  let first = 0, firstSpan = 1, last = 1, lastSpan = 1;
  function intersect(start, delta, size) {
    if (!delta) return start >= 0 && start < size;
    const span = Math.abs(delta);
    const lo = delta > 0 ? -start : start - (size - 1);
    const hi = lo + size - 1;
    if (lo * firstSpan > first * span) {
      first = lo;
      firstSpan = span;
    }
    if (hi * lastSpan < last * span) {
      last = hi;
      lastSpan = span;
    }
    return first * lastSpan <= last * firstSpan;
  }
  if (!intersect(a.x, dx, width) || !intersect(a.y, dy, height)) return;
  const at = (n, d) => ({ x: a.x + Math.round(dx * n / d), y: a.y + Math.round(dy * n / d) });
  return [at(first, firstSpan), at(last, lastSpan)];
}

// Division and projection can round to opposite sides of a pixel boundary.
function blankCell(pixel, origin, scale) {
  const cell = Math.ceil((pixel - origin) / scale);
  const projected = Math.floor(origin + cell * scale);
  return cell + (pixel - projected);
}

// A nearest-neighbor sample can miss an entire one-cell road at fit zoom.
// Project occupied cells instead, scanning only the visible part of each image.
function paintSmall(buffer, sources, frame, diff, marks, ox, oy, scale, first, end) {
  const { width, height, data } = buffer;
  first = clamp(first, 0, height);
  end = clamp(end, 0, height);
  data.fill(0, first * width * 4, end * width * 4);
  sources?.fill(0, first * width, end * width);
  const out = new DataView(data.buffer);
  function project(image, removed) {
    const dx = image.x - frame.x, dy = image.y - frame.y;
    const left = Math.max(0, Math.floor(-ox / scale) - dx);
    const right = Math.min(image.width, Math.floor((width - ox) / scale) + 1 - dx);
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
        // One-based indices: positive for the frame, negative for removals.
        if (sources) sources[row + col] = removed ? -i - 1 : i + 1;
      }
    }
  }
  project(frame, false);
  if (diff) project(diff, true);
}

export function createView(canvas, signal, { tool, pick, hover, commit, zoomed, onStroke }) {
  const ctx = canvas.getContext("2d");
  const on = (event, handler) => canvas.addEventListener(event, handler, { signal });
  const touches = new Map();
  let pinch;
  let frame, diff, marks, anchor, drag, buffer, sources, animation, firstRow, endRow;
  let cx, cy, scale, fitScale, fitted = true;
  const left = () => Math.round(canvas.width / 2 - cx * scale);
  const top = () => Math.round(canvas.height / 2 - cy * scale);

  function position(e, rect = canvas.getBoundingClientRect()) {
    return {
      x: (e.clientX - rect.left) * canvas.width / rect.width,
      y: (e.clientY - rect.top) * canvas.height / rect.height,
    };
  }

  function cell(p, syncAll = false) {
    if (scale < 1) {
      const px = Math.floor(p.x), py = Math.floor(p.y);
      // A click can arrive before the first repaint after a zoom or a stroke.
      if ((!drag || !sources) && animation && (syncAll || (py >= firstRow && py < endRow))) {
        cancelAnimationFrame(animation);
        paint();
      }
      const i = px >= 0 && px < canvas.width ? sources?.[py * canvas.width + px] : 0;
      if (i > 0) return { x: (i - 1) % frame.width, y: Math.floor((i - 1) / frame.width) };
      if (i < 0 && diff) {
        const index = -i - 1;
        return {
          x: index % diff.width + diff.x - frame.x,
          y: Math.floor(index / diff.width) + diff.y - frame.y,
        };
      }
      // For a blank pixel choose a cell that actually projects into it.
      return { x: blankCell(px, left(), scale), y: blankCell(py, top(), scale) };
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
      sources ??= new Int32Array(w * h);
      // Freeze hit targets, not the preview. Reproject these rows on release.
      if (drag?.stroke) {
        drag.firstRow = Math.min(drag.firstRow ?? h, firstRow);
        drag.endRow = Math.max(drag.endRow ?? 0, endRow);
      }
      paintSmall(buffer, drag?.stroke ? null : sources, frame, diff, marks, ox, oy, scale, firstRow, endRow);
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
    // Apply a higher minimum on resize, not on the next zoom-out gesture.
    if (!scale || scale < fitScale) fit = true;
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
    const rect = canvas.getBoundingClientRect();
    // Input can arrive after layout but before ResizeObserver has run.
    if (drag?.stroke && (rect.width !== drag.rect.width || rect.height !== drag.rect.height)) {
      cancel();
      return;
    }
    const point = position(e, rect);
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
      if (samePoint(drag.last, point)) return;
      cx += (drag.last.x - point.x) / scale;
      cy += (drag.last.y - point.y) / scale;
      drag.last = point;
      update(false);
      return;
    }
    if (!drag.stroke) return;
    if (drag.pending) {
      const { x, y, path } = drag.pending;
      if (Math.hypot(point.x - x, point.y - y) < 4) {
        if (!ending) {
          if (drag.mode !== "line") queueSegment(drag.pending, at);
          return;
        }
        at = drag.start;
      } else if (path.length) {
        for (const [from, to] of path) drawSegment(from, to);
        drag.last = drag.pending.last;
      }
      drag.pending = null;
    }
    drawTo(at);
  }

  function drawTo(at) {
    const line = drag.mode === "line";
    if (line) {
      at.x = clamp(at.x, 0, frame.width - 1);
      at.y = clamp(at.y, 0, frame.height - 1);
    }
    const previous = drag.last;
    if (previous && samePoint(previous, at)) return;
    // Keep the actual pointer sample, even for an entirely invisible segment.
    drag.last = at;
    if (line && previous) drag.stroke.reset();
    drawSegment(line || !previous ? drag.start : previous, at, line ? previous : undefined);
  }

  function drawSegment(from, at, preview) {
    if (!inside(frame, from) || !inside(frame, at)) {
      const clipped = clipSegment(frame, from, at);
      if (!clipped) return;
      [from, at] = clipped;
    }
    drag.stroke.draw(from, at);
    renderStroke(from, at, preview);
  }

  function renderStroke(from, at, previous = at) {
    // Reproject complete display rows: erasing a road can reveal another
    // cell in the same screen pixel. Include the previous line preview.
    let min = Math.min(from.y, at.y, previous.y);
    let max = Math.max(from.y, at.y, previous.y);
    if (drag.mirrorY) {
      min = Math.min(min, frame.height - 1 - max);
      max = frame.height - 1 - min;
    }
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
    const stroke = drag?.stroke;
    if (stroke && drag.last) {
      stroke.reset();
      render();
    }
    drag = null;
    if (stroke) onStroke?.(false);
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
    const rect = canvas.getBoundingClientRect();
    const point = position(e, rect);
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
      // Any new stroke can reach a row still frozen by the previous stroke.
      const selecting = config.mode === "pick" || config.mode === "anchor";
      const at = cell(point, !selecting);
      if (!inside(frame, at)) return;
      if (selecting) {
        if (!touch) return pick(at);
        drag = { id: e.pointerId, mode: config.mode, start: at };
        return;
      }
      drag = { mode: config.mode, start: at, id: e.pointerId, rect,
        pending: touch ? { ...point, last: at, path: [] } : null,
        mirrorY: ["y", "both", "point"].includes(config.symmetry),
        stroke: beginStroke(frame, config.color, config.symmetry, { wplaceLine: config.wplaceLine }) };
      onStroke?.(true);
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
    if (!drag) return;
    const { stroke, mode, start } = drag;
    if (drag.firstRow !== undefined) render(drag.firstRow, drag.endRow);
    drag = null;
    release(e.pointerId);
    if (mode === "pick" || mode === "anchor") return pick(start);
    if (!stroke) return;
    try {
      const patch = stroke.finish();
      if (patch) commit(stroke, patch);
    } finally {
      // Let commit take over the draft snapshot before ending the gesture.
      onStroke?.(false);
    }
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
    const { clientWidth, clientHeight } = canvas;
    if (canvas.width === clientWidth && canvas.height === clientHeight) return;
    cancel();
    if (clientWidth <= 8 || clientHeight <= 8) return;
    canvas.width = clientWidth;
    canvas.height = clientHeight;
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
