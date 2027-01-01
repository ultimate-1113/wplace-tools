import { palette } from "./palette.js";

export const format = n => n.toLocaleString("ja-JP");
const names = new Map(Object.entries(palette).map(([name, hex]) => [parseInt(hex.slice(1), 16), name]));
const hex = c => "#" + c.toString(16).padStart(8, "0").toUpperCase();

function label(c) {
  if (!c) return "透明";
  const color = names.get(c >>> 8) || "パレット外";
  return color + " " + ((c & 255) === 255 ? hex(c).slice(0, 7) : hex(c));
}

export function panel(container) {
  const root = document.createElement("div");
  root.className = "wp-editor";
  root.innerHTML = `
    <p class="we-status" role="status"></p>
    <fieldset disabled hidden aria-label="テンプレート編集">
      <div class="we-row">
        <strong data-id="size"></strong>
        <strong data-id="total"></strong>
      </div>
      <p data-id="notice"></p>
      <p data-id="paletteWarning" class="we-error" role="status"></p>
      <button type="button" data-id="allowColors" hidden>使用色をテンプレートの候補に追加</button>
      <div class="we-row">
        <button type="button" data-id="inspectOverlay">本家の表示を確認</button>
        <button type="button" data-id="resize" hidden>配置サイズで編集</button>
      </div>
      <p data-id="scaleHint"></p>
      <div class="we-row">
        <select data-id="tool" aria-label="作図ツール">
          <option value="pen">ペン</option><option value="line">直線</option>
          <option value="erase">消しゴム</option><option value="pick">スポイト</option>
          <option value="pan">表示を移動</option>
        </select>
        <select data-id="symmetry" aria-label="対称作図">
          <option value="">対称なし</option><option value="x">左右対称</option>
          <option value="y">上下対称</option><option value="both">四方向</option>
          <option value="point">点対称</option>
        </select>
      </div>
      <label class="we-row">描画・置換先 <select data-id="color"></select></label>
      <label><input type="checkbox" data-id="wplaceLine">本家と同じ方向で線を補間</label>
      <div class="we-row">
        <button type="button" data-id="undo">元に戻す</button>
        <button type="button" data-id="redo">やり直す</button>
        <div class="we-zoom">
          <button type="button" data-id="minus" aria-label="縮小">−</button>
          <button type="button" data-id="fit">全体</button>
          <button type="button" data-id="plus" aria-label="拡大">＋</button>
        </div>
      </div>
      <div data-id="mode" class="we-row we-mode" hidden>
        <span data-id="description"></span>
        <button type="button" data-id="confirm" hidden>合成を確定</button>
        <button type="button" data-id="applyOverlay" hidden>表示どおりに変換</button>
        <button type="button" data-id="back">編集に戻る</button>
      </div>
      <canvas data-id="canvas" aria-label="編集キャンバス" tabindex="0"></canvas>
      <div class="we-row we-readout">
        <span data-id="coordinates">左上 (0, 0)</span><span data-id="scale"></span>
      </div>
      <div class="we-row we-transforms">
        <button type="button" data-id="ccw">左90°</button>
        <button type="button" data-id="cw">右90°</button>
        <button type="button" data-id="flipX">左右反転</button>
        <button type="button" data-id="flipY">上下反転</button>
      </div>
      <details>
        <summary>使用色・色置換</summary>
        <p>透明を除き、半透明も 1 px として集計します。色を押すと置換元に指定できます。16 bit PNG は編集時に各成分を 8 bit に変換します。</p>
        <div class="we-row">
          <span data-id="source"></span>
          <button type="button" data-id="replace">描画色に置換</button>
        </div>
        <div data-id="counts" class="we-counts"></div>
        <div class="we-row" data-id="pager" hidden>
          <button type="button" data-id="prev">前へ</button>
          <span data-id="page"></span>
          <button type="button" data-id="next">次へ</button>
        </div>
      </details>
      <details>
        <summary>合成・接続点の整列</summary>
        <label>追加する .wplace<input type="file" accept=".wplace,application/json" data-id="file"></label>
        <label>または公開テンプレートの URL / ID
          <span class="we-row">
            <input data-id="id" placeholder="共有 URL または 16 文字の ID" autocomplete="off" spellcheck="false">
            <button type="button" data-id="fetch">取得</button>
          </span>
        </label>
        <div data-id="layer" hidden>
          <strong data-id="layerName"></strong>
          <div class="we-row">
            <select data-id="align" aria-label="合成位置">
              <option value="bounds">bounds で配置</option>
              <option value="source">原寸で配置</option>
              <option value="relative">左上から相対配置</option>
              <option value="anchor">接続点を重ねる</option>
            </select>
            <select data-id="order" aria-label="重なり順">
              <option value="above">追加画像を優先</option>
              <option value="below">元画像を優先</option>
            </select>
          </div>
          <label><input type="checkbox" data-id="studioAlpha">Studio の透明度判定で合成（α128 以上）</label>
          <div data-id="relative" class="we-row" hidden>
            <label>右へ X <input type="number" data-id="dx" value="0"></label>
            <label>下へ Y <input type="number" data-id="dy" value="0"></label>
          </div>
          <div data-id="points" hidden>
            <p>各画像の左上が (0, 0) です。座標を入力するか、画像を押して選びます。</p>
            <div class="we-row">
              <label>元 X<input type="number" data-id="ax" value="0"></label>
              <label>元 Y<input type="number" data-id="ay" value="0"></label>
              <button type="button" data-id="choose">元画像から選ぶ</button>
            </div>
            <div class="we-row">
              <label>追加 X<input type="number" data-id="bx" value="0"></label>
              <label>追加 Y<input type="number" data-id="by" value="0"></label>
            </div>
          </div>
          <canvas data-id="small" aria-label="追加画像のプレビューと接続点選択"></canvas>
          <div class="we-row">
            <label data-id="panLabel" hidden><input type="checkbox" data-id="pan">移動</label>
            <div class="we-zoom">
              <button type="button" data-id="out" aria-label="追加画像を縮小">−</button>
              <button type="button" data-id="all">全体</button>
              <button type="button" data-id="in" aria-label="追加画像を拡大">＋</button>
            </div>
          </div>
          <p data-id="extent"></p>
          <div class="we-row">
            <button type="button" data-id="preview">合成プレビュー</button>
            <button type="button" data-id="discard">追加画像を外す</button>
          </div>
        </div>
        <p>bounds で配置すると両方の画像を地図上のサイズに合わせます。その他の合成は原寸です。透明は透過し、半透明は混色しません。確定後に次の画像を追加できます。</p>
      </details>
      <details>
        <summary>差分・線の途切れ・幅の検査</summary>
        <div class="we-row">
          <button type="button" data-id="diff">読込時との差分</button>
          <button type="button" data-id="gaps">途切れを検査</button>
          <button type="button" data-id="edges">幅・段差を検査</button>
        </div>
        <label><input type="checkbox" data-id="specific">検査を置換元の色に限定</label>
        <p>縦・横・斜めの 1 px の抜けを探します。破線なども候補になるため、画像上で確認してください。</p>
        <p>幅・段差の検査は、縦・横の直線の縁にある 1 px の凹凸が対象です。</p>
        <div class="we-row" data-id="findings" hidden>
          <span data-id="found"></span>
          <button type="button" data-id="jump">次の候補へ</button>
        </div>
      </details>
      <details>
        <summary>PNG 保存・境界で分割</summary>
        <label>分割する画像
          <select data-id="splitMode">
            <option value="map">配置サイズ（元の色）</option>
            <option value="overlay">配置サイズ（本家の色に変換後）</option>
            <option value="source">原寸（元の色）</option>
          </select>
        </label>
        <p data-id="ditherHint" hidden>ディザリングによる色の変化を避けるには、全体を本家の色に変換してから分割してください。</p>
        <div class="we-row">
          <a data-id="png" download>PNG を保存</a>
          <select data-id="mod" aria-label="分割単位">
            <option value="1000">mod1000</option><option value="4000">mod4000</option>
          </select>
          <button type="button" data-id="split">分割する</button>
        </div>
        <label><input type="checkbox" data-id="skipEmpty">完全透明の区画を除外</label>
        <div data-id="parts" class="we-parts"></div>
        <p>世界座標の境界ごとに .wplace を作成します。最大 64 個、合計 12 MB までです。</p>
      </details>
      <p>上限 4,194,304 画素・.wplace 1.5 MB。履歴は最大 32 操作（40 MiB）です。</p>
    </fieldset>`;
  container.replaceChildren(root);
  const ui = Object.fromEntries([...root.querySelectorAll("[data-id]")].map(el => [el.dataset.id, el]));
  return { ...ui, root, field: root.querySelector("fieldset"), status: root.querySelector(".we-status") };
}

export function colorPanel(ui) {
  let source, stats, page = 0;
  const perPage = 16;
  function option(color) {
    const item = new Option(label(color), String(color));
    ui.color.add(item);
    return item;
  }
  for (const rgb of names.keys()) option(rgb * 256 + 255);
  option(0);
  ui.color.value = String(parseInt(palette.Yellow.slice(1) + "ff", 16));
  function swatch(el, color) {
    el.style.setProperty("--we-color", hex(color));
  }
  function drawColor() {
    swatch(ui.color, Number(ui.color.value));
  }
  ui.color.onchange = drawColor;
  drawColor();

  function showPage() {
    ui.counts.replaceChildren();
    ui.source.textContent = source ? "置換元: " + label(source) : "置換元なし";
    ui.replace.disabled = !source;
    const size = stats.colors.length;
    ui.pager.hidden = size <= perPage;
    ui.prev.disabled = !page;
    ui.next.disabled = (page + 1) * perPage >= size;
    ui.page.textContent = (page + 1) + " / " + Math.ceil(size / perPage);
    for (let i = page * perPage; i < Math.min(size, (page + 1) * perPage); i++) {
      const c = stats.colors[i], button = document.createElement("button");
      button.type = "button";
      swatch(button, c);
      button.setAttribute("aria-pressed", String(c === source));
      const count = document.createElement("b");
      count.textContent = format(stats.counts[i]) + " px";
      button.append(label(c), count);
      button.onclick = () => { source = c; showPage(); };
      ui.counts.append(button);
    }
  }
  ui.prev.onclick = () => { page--; showPage(); };
  ui.next.onclick = () => { page++; showPage(); };
  let custom;
  return {
    get stats() { return stats; },
    get source() { return source; },
    pick(c) {
      if (c) {
        source = c;
        page = Math.floor(stats.colors.indexOf(c) / perPage);
      }
      custom?.remove();
      if (c && (!names.has(c >>> 8) || (c & 255) !== 255)) custom = option(c);
      ui.color.value = String(c);
      drawColor();
      showPage();
    },
    update(next) {
      if (stats === next) return;
      stats = next;
      if (!stats.colors.includes(source)) source = stats.colors[0];
      page = 0;
      let other = 0;
      for (let i = 0; i < stats.colors.length; i++)
        if (!names.has(stats.colors[i] >>> 8)) other += stats.counts[i];
      const notes = [];
      if (other) notes.push("パレット外 " + format(other) + " px");
      if (stats.partial) notes.push("半透明 " + format(stats.partial) + " px");
      ui.notice.textContent = notes.length ? notes.join(" / ") + "（自動変換なし）" : "";
      ui.total.textContent = format(stats.colors.length) + " 色・合計 " + format(stats.total) + " px";
      showPage();
    },
  };
}
