import { checkedSource, parseTemplate, prepareTemplate } from "./template.js";
import { overlayInfo, overlayRect } from "./overlay-geometry.js";
import { renderOverlay, paletteStatus } from "./overlay-colors.js";
import {
  MAX_CACHED_COLORS, differences, gaps, histogram, history, merge, mergeRect, offsetFor, pixelAt,
  rectOf, replaceColor, resizeFrame, sameRect, strokeStats, transform, turnedRect, unevenEdges,
} from "./editor-core.js";
import { readFrame, toTemplate } from "./editor-png.js";
import { fileStem, loadFile, loadPublic, splitFiles } from "./editor-io.js";
import { panel, colorPanel, format } from "./editor-panel.js";
import { createView } from "./editor-canvas.js";

export { importPng } from "./editor-png.js";

const mounts = new WeakMap();

function historyEntry(frame, template, stats) {
  // Cache small palettes for undo/redo, not two large arrays for every photo.
  return { frame, template, stats: stats.colors.length <= MAX_CACHED_COLORS ? stats : undefined };
}

export function mountEditor(container, template, onChange, setBusy = () => {}, onStroke = () => {}, moves = []) {
  mounts.get(container)?.();
  const controller = new AbortController(), { signal } = controller;
  const ui = panel(container), colors = colorPanel(ui);
  const urls = [];
  let historyState, initial, layer, layerRect, preview, findings, busy = false;
  let mode = "edit";
  const frame = () => historyState.current.frame;
  const currentTemplate = () => historyState.current.template;
  const point = (x, y) => ({ x: x.valueAsNumber, y: y.valueAsNumber });
  const basePoint = () => point(ui.ax, ui.ay);
  const layerPoint = () => point(ui.bx, ui.by);
  const anchored = () => layer && ui.align.value === "anchor";
  const scroll = () => ui.canvas.scrollIntoView({ block: "center" });

  function status(text, error = false) {
    ui.status.textContent = text;
    ui.status.classList.toggle("we-error", error);
  }

  async function run(message, action, immediate = false) {
    if (busy || signal.aborted) return;
    busy = true;
    const focused = document.activeElement;
    main.cancel();
    small.cancel();
    setBusy(true);
    ui.png.removeAttribute("href");
    ui.parts.inert = true;
    ui.field.disabled = true;
    ui.root.setAttribute("aria-busy", "true");
    status(message);
    try {
      if (!immediate) await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      const result = await action();
      if (!signal.aborted) status(result || "");
    } catch (err) {
      if (!signal.aborted) {
        status(err instanceof SyntaxError ? ".wplace の形式を確認してください" : err.message, true);
        ui.status.scrollIntoView({ block: "nearest" });
      }
    } finally {
      busy = false;
      ui.field.disabled = !historyState;
      ui.root.setAttribute("aria-busy", "false");
      if (!signal.aborted) {
        setBusy(false);
        ui.parts.inert = false;
        if (historyState) ui.png.href = historyState.current.template.image.dataUrl;
        if (document.activeElement === document.body && ui.field.contains(focused))
          (focused.matches(":disabled") || focused.hidden ? ui.canvas : focused).focus({ preventScroll: true });
      }
    }
  }

  function tool() {
    if (busy) return null;
    if (mode === "anchor") return { mode: "anchor" };
    if (mode !== "edit") return { mode: "pan" };
    return {
      mode: ui.tool.value, symmetry: ui.symmetry.value, wplaceLine: ui.wplaceLine.checked,
      color: ui.tool.value === "erase" ? 0 : Number(ui.color.value),
    };
  }

  const main = createView(ui.canvas, signal, {
    tool, onStroke,
    pick(at) {
      if (mode === "anchor") {
        ui.ax.value = at.x;
        ui.ay.value = at.y;
        edit();
        layout();
        ui.points.scrollIntoView({ block: "nearest" });
      } else {
        colors.pick(pixelAt(frame(), at.x, at.y));
        ui.tool.value = "pen";
      }
    },
    commit: (stroke, patch) => commit(null, { stroke, patch }),
    hover(at) {
      ui.coordinates.textContent = at ? "X " + at.x + " / Y " + at.y : "左上 (0, 0)";
    },
    zoomed(scale) { ui.scale.textContent = Number(scale.toPrecision(3)) + " 倍"; },
  });
  const small = createView(ui.small, signal, {
    tool: () => busy ? null : { mode: anchored() && !ui.pan.checked ? "anchor" : "pan" },
    pick(at) {
      ui.bx.value = at.x;
      ui.by.value = at.y;
      layout();
    },
  });
  ui.minus.onclick = () => main.zoom(.5);
  ui.plus.onclick = () => main.zoom(2);
  ui.fit.onclick = () => main.zoom(0);
  ui.out.onclick = () => small.zoom(.5);
  ui.in.onclick = () => small.zoom(2);
  ui.all.onclick = () => small.zoom(0);

  function display(next, description = "") {
    mode = next;
    ui.mode.hidden = mode === "edit";
    ui.description.textContent = description;
    ui.confirm.hidden = mode !== "preview";
    ui.applyOverlay.hidden = mode !== "overlay" || overlayInfo(currentTemplate()).clipped;
    ui.findings.hidden = mode !== "gaps";
    ui.tool.disabled = ui.symmetry.disabled = mode !== "edit";
    for (const key of ["ccw", "cw", "flipX", "flipY", "replace", "allowColors", "resize"])
      ui[key].disabled = mode !== "edit" || (key === "replace" && !colors.source);
    if (mode !== "preview" && mode !== "overlay") preview = null;
    if (mode !== "gaps") findings = null;
  }

  function edit(fit) {
    const reset = mode === "preview" || mode === "diff" || mode === "overlay";
    display("edit");
    main.show(frame(), { fit: fit ?? (reset ? true : undefined), anchor: anchored() && basePoint() });
  }
  ui.back.onclick = () => edit();

  function clearFiles() {
    ui.parts.replaceChildren();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.length = 0;
  }

  function refreshOptions(current, stats) {
    const info = overlayInfo(current);
    ui.resize.hidden = !info.scaled;
    ui.scaleHint.textContent = info.scaled ? "原寸で編集中です。配置サイズに変換すると元の PNG が置き換わります。" : "";
    ui.ditherHint.hidden = current.dithering !== true;
    const limited = current.colorPaletteMode && current.colorPaletteMode !== "all";
    const check = limited ? paletteStatus({ pixels: stats.colors }, current) : {};
    ui.paletteWarning.textContent = check.unknown ? "解放済みの色は取得できないため、全色で試算します。" :
      check.restricted ? "使用色に候補外の色があります。本家では別の色に変換されます。" : "";
    ui.allowColors.hidden = !check.restricted || current.colorPaletteMode !== "template";
  }

  function refresh(stats, fit, painted = false) {
    const { template: current, frame: image } = historyState.current;
    clearFiles();
    ui.undo.disabled = !historyState.canUndo;
    ui.redo.disabled = !historyState.canRedo;
    ui.size.textContent = image.width + " × " + image.height + " px";
    ui.png.href = current.image.dataUrl;
    ui.png.download = fileStem(current) + ".png";
    colors.update(stats);
    refreshOptions(current, stats);
    if (painted) return;
    edit(fit);
    if (layer) layout();
  }

  function commit(create, { merged, stroke, patch, converted, footprint } = {}) {
    return run("編集を反映中…", async () => {
      const before = frame(), next = stroke ? before : create(before);
      if (!stroke && next === before) return "変更はありません";
      let stats, output;
      try {
        stats = strokeStats(next, historyState.current.stats, patch?.changes);
        const source = currentTemplate();
        const options = converted ? { ...source, dithering: false } : source;
        output = await prepareTemplate(await toTemplate(options, next, stats, undefined, merged, footprint));
        signal.throwIfAborted();
      } catch (err) {
        if (stroke && !signal.aborted) {
          stroke.reset();
          edit();
        }
        throw err;
      }
      historyState.push(historyEntry(next, output, stats), patch);
      if (merged) removeLayer();
      refresh(stats, !sameRect(before, next) || merged ? true : undefined, !!stroke);
      onChange(output, stats);
    }, !!stroke);
  }

  function travel(direction) {
    if (!historyState || busy || (direction === "undo" ? !historyState.canUndo : !historyState.canRedo)) return;
    main.cancel();
    const before = frame();
    // Pixel patches also reuse the live buffer; only moves preserve its colors.
    const { move } = historyState[direction]();
    const stats = move ? colors.stats : historyState.current.stats || histogram(frame());
    refresh(stats, !sameRect(before, frame()) ? true : undefined);
    status("");
    onChange(historyState.current.template, stats);
  }
  ui.undo.onclick = () => travel("undo");
  ui.redo.onclick = () => travel("redo");
  ui.root.addEventListener("keydown", e => {
    if (busy || e.target.matches("input, select")) return;
    const key = e.key.toLowerCase();
    if (key === "escape") {
      main.cancel();
      small.cancel();
      edit();
    } else if ((e.ctrlKey || e.metaKey) && (key === "z" || key === "y")) {
      e.preventDefault();
      travel(key === "y" || e.shiftKey ? "redo" : "undo");
    }
  }, { signal });
  for (const op of ["ccw", "cw", "flipX", "flipY"]) {
    ui[op].onclick = () => {
      // Rotate around the center on the map, not the center of the source PNG.
      const turn = op === "ccw" || op === "cw";
      const footprint = turn && overlayInfo(currentTemplate()).scaled ? turnedRect(overlayRect(currentTemplate())) : undefined;
      commit(image => transform(image, op, footprint), { footprint });
    };
  }
  ui.replace.onclick = () => {
    if (mode === "edit") commit(image => replaceColor(image, colors.source, Number(ui.color.value)));
  };
  ui.resize.onclick = () => commit(image => resizeFrame(image, overlayRect(currentTemplate())));
  ui.allowColors.onclick = () => run("編集を反映中…", async () => {
    const source = currentTemplate(), stats = colors.stats;
    const { indices } = paletteStatus({ pixels: stats.colors }, source);
    const ids = new Set(source.templateColorIdxs.filter(n => Number.isInteger(n) && n >= 1 && n <= 63));
    for (const n of indices) ids.add(n);
    const output = await prepareTemplate({ ...source, templateColorIdxs: [...ids] });
    checkedSource(JSON.stringify(output));
    signal.throwIfAborted();
    historyState.push(historyEntry(frame(), output, stats));
    refresh(stats, false);
    onChange(output, stats);
  });
  ui.inspectOverlay.onclick = () => run("検査中…", async () => {
    const current = currentTemplate(), info = overlayInfo(current);
    if (info.tooLarge || info.sourceTooLarge)
      throw Error("本家の配置上限を超えています。編集・集計から mod4000 で分割してください。");
    const rendered = await renderOverlay(resizeFrame(frame(), info), current, signal);
    signal.throwIfAborted();
    preview = rendered;
    const stats = histogram(preview), holes = gaps(preview);
    display("overlay", "本家の表示: " + info.width + " × " + info.height + " px / " +
      format(stats.total) + " px / 途切れ候補 " + format(holes.count) + " px");
    main.show(preview, { marks: holes.marks, fit: true });
    scroll();
  });
  ui.applyOverlay.onclick = () => commit(() => preview, { converted: true });

  function offset() {
    return offsetFor(frame(), layer, ui.align.value === "source" ? "bounds" : ui.align.value,
      anchored() ? basePoint() : point(ui.dx, ui.dy), layerPoint());
  }

  function layout(fit) {
    edit();
    ui.points.hidden = ui.panLabel.hidden = !anchored();
    ui.relative.hidden = ui.align.value !== "relative";
    small.show(layer, { anchor: anchored() && layerPoint(), fit });
    try {
      const pos = offset();
      const project = ui.align.value === "bounds";
      const rect = mergeRect(project ? overlayRect(currentTemplate()) : frame(), project ? layerRect : layer, pos);
      ui.extent.textContent = "相対位置 (" + pos.x + ", " + pos.y + ") / 合成後 " +
        rect.width + " × " + rect.height + " px";
      ui.preview.disabled = false;
    } catch (err) {
      ui.extent.textContent = err.message;
      ui.preview.disabled = true;
    }
  }
  function removeLayer() {
    layer = null;
    small.show(null);
    ui.layer.hidden = true;
    edit();
  }
  ui.discard.onclick = removeLayer;
  for (const key of ["align", "order", "studioAlpha", "ax", "ay", "bx", "by", "dx", "dy"])
    ui[key].oninput = () => layout();
  ui.choose.onclick = () => {
    display("anchor", "元画像の接続点を押してください");
    main.show(frame(), { anchor: basePoint() });
    scroll();
  };
  function addLayer(load) {
    run("追加画像を読込中…", async () => {
      removeLayer();
      const next = await load();
      signal.throwIfAborted();
      const image = await readFrame(next, signal);
      signal.throwIfAborted();
      layer = image;
      layerRect = overlayRect(next);
      ui.layerName.textContent = next.name + " (" + image.width + " × " + image.height + " px)";
      ui.layer.hidden = false;
      ui.align.value = "bounds";
      ui.pan.checked = false;
      ui.ax.value = Math.floor(frame().width / 2);
      ui.ay.value = Math.floor(frame().height / 2);
      ui.bx.value = Math.floor(image.width / 2);
      ui.by.value = Math.floor(image.height / 2);
      ui.dx.value = ui.dy.value = 0;
      layout(true);
    });
  }
  ui.file.onchange = () => {
    const file = ui.file.files[0];
    ui.file.value = "";
    if (file) addLayer(() => loadFile(file));
  };
  ui.fetch.onclick = () => addLayer(() => loadPublic(ui.id.value, signal));
  ui.id.onkeydown = e => {
    if (e.key === "Enter") {
      e.preventDefault();
      ui.fetch.click();
    }
  };
  ui.preview.onclick = () => run("検査中…", () => {
    const project = ui.align.value === "bounds";
    const base = project ? resizeFrame(frame(), overlayRect(currentTemplate())) : frame();
    const added = project ? resizeFrame(layer, layerRect) : layer;
    preview = merge(base, added, offset(), ui.order.value === "below", { studioAlpha: ui.studioAlpha.checked });
    display("preview", "合成プレビュー（未確定）");
    main.show(preview, { fit: true });
    scroll();
  });
  ui.confirm.onclick = () => commit(() => preview, { merged: true });

  ui.diff.onclick = () => run("差分を計算中…", async () => {
    // The working buffer is mutable. Only decode a separate baseline on demand.
    initial ??= await readFrame(template, signal);
    signal.throwIfAborted();
    const { added, removed, changed } = differences(initial, frame());
    display("diff", "追加（青緑）" + format(added) + " / 削除（赤）" + format(removed) +
      " / 色変更（橙）" + format(changed) + " px");
    main.show(frame(), { diff: initial, fit: true });
    scroll();
  });
  const inspect = (check, name) => run("検査中…", () => {
    if (ui.specific.checked && !colors.source) throw Error("置換元の色を選んでください");
    findings = check(frame(), ui.specific.checked ? colors.source : 0);
    findings.name = name;
    findings.index = -1;
    const label = name + "（赤）" + format(findings.count) + " px";
    display("gaps", label);
    ui.found.textContent = label;
    ui.jump.disabled = !findings.count;
    main.show(frame(), { marks: findings.marks });
    scroll();
  });
  ui.gaps.onclick = () => inspect(gaps, "途切れ候補");
  ui.edges.onclick = () => inspect(unevenEdges, "幅・段差の候補");
  ui.jump.onclick = () => {
    const { marks, index } = findings;
    const next = marks.indexOf(1, index + 1);
    findings.index = next < 0 ? marks.indexOf(1) : next;
    const at = { x: findings.index % frame().width, y: Math.floor(findings.index / frame().width) };
    ui.description.textContent = findings.name + " (" + at.x + ", " + at.y + ")";
    main.show(frame(), { marks, anchor: at });
    main.focus(at);
    scroll();
  };

  function download(name, blob, label) {
    const link = document.createElement("a");
    link.download = name;
    link.href = URL.createObjectURL(blob);
    link.textContent = label;
    urls.push(link.href);
    ui.parts.append(link);
  }
  ui.mod.onchange = ui.skipEmpty.onchange = ui.splitMode.onchange = clearFiles;
  ui.split.onclick = () => run("分割中…", async () => {
    clearFiles();
    const current = historyState.current.template;
    const files = await splitFiles(current, frame(), Number(ui.mod.value), signal,
      (i, total) => status("分割中… " + i + " / " + total), ui.skipEmpty.checked, ui.splitMode.value);
    signal.throwIfAborted();
    if (!files.length) {
      ui.parts.textContent = "すべて透明です";
      return;
    }
    for (const { name, bytes, tile, count } of files)
      download(name, new Blob([bytes], { type: "application/json" }), tile + " (" + format(count) + " px)");
    if (files.length > 1) {
      const zip = document.createElement("button");
      zip.type = "button";
      zip.textContent = "一括 ZIP を作成";
      zip.onclick = () => run("ZIP を作成中…", async () => {
        const { zipSync } = await import("fflate");
        signal.throwIfAborted();
        const bytes = zipSync(Object.fromEntries(files.map(file => [file.name, file.bytes])), { level: 0 });
        download(fileStem(current) + ".zip", new Blob([bytes], { type: "application/zip" }), "ZIP を保存");
        zip.remove();
      });
      ui.parts.prepend(zip);
    }
  });

  function cleanup() {
    if (signal.aborted) return;
    controller.abort();
    clearFiles();
    ui.root.remove();
    historyState = initial = layer = preview = findings = null;
    mounts.delete(container);
  }
  mounts.set(container, cleanup);
  function move(next, stats) {
    const moved = { ...frame(), ...rectOf(next) };
    historyState.push(historyEntry(moved, next, stats));
  }
  run("編集画像を読込中…", async () => {
    parseTemplate(JSON.stringify(template));
    const image = await readFrame(template, signal);
    signal.throwIfAborted();
    const stats = histogram(image);
    historyState = history(historyEntry(image, template, stats));
    for (const next of moves) move(next, stats);
    moves.length = 0;
    ui.field.hidden = false;
    refresh(stats, true);
  });
  cleanup.move = next => {
    if (busy || !historyState) return false;
    main.cancel();
    // Moving changes only the bounds. The panel already holds the full palette.
    const stats = colors.stats;
    move(next, stats);
    refresh(stats, false);
    return true;
  };
  return cleanup;
}
