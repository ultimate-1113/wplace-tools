import { overlayInfo } from "./overlay-geometry.js";
import { checkedSource, prepareTemplate } from "./template.js";

export async function checkOutput(template) {
  const notes = [];
  function note(text) {
    const p = document.createElement("p");
    p.textContent = text;
    notes.push(p);
  }
  const info = overlayInfo(template);
  if (info.tooLarge || info.sourceTooLarge)
    note("本家の配置上限を超えています。編集・集計から mod4000 で分割してください。");
  if (info.clipped)
    note("本家では緯度 ±85° を超えた部分が縮みます。設置地点を調整してください。");
  if (info.scaled || info.clipped) note("本家の表示サイズ: " + info.width + " × " + info.height + " px");
  if (template.hasPlaced === false) note("未設置です。設置地点を指定すると位置が保存されます。");
  let replacement;
  if (!template.name.trim() || typeof template.id !== "string" || !template.id ||
      (typeof template.opacity === "number" && (template.opacity < 0 || template.opacity > 1))) {
    try {
      replacement = checkedSource(JSON.stringify(await prepareTemplate(template)));
      note("保存用に不足した ID・名前を補いました。");
    } catch (error) {
      note(error.message);
      note("原本のみ保存できます。");
    }
  }
  return { notes, replacement };
}
