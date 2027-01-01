import './menu.js';
import { setupCalculator } from './form-tools.js';
import { MOD_TILE, worldPixelFromURL, summarizePointDetailed, toPixelCenterURL } from './map-tools.js';
const form = document.getElementById("coord-form");

setupCalculator(form, "URL解析エラー: ", () => {
  const url = document.getElementById("urlInput").value.trim();

  const pxInfo = worldPixelFromURL(url);
  const worldX = Math.floor(pxInfo.worldX);
  const worldY = Math.floor(pxInfo.worldY);

  document.getElementById("worldCoord").textContent =
    `(${worldX}, ${worldY})`;

  document.getElementById("chunkCoord").textContent =
    `[${pxInfo.chunkX}, ${pxInfo.chunkY}] (${pxInfo.cLocalX}, ${pxInfo.cLocalY})`;

  document.getElementById("tileCoord").textContent =
    `[${pxInfo.tileX}, ${pxInfo.tileY}] (${pxInfo.tLocalX}, ${pxInfo.tLocalY})`;

  // Only exact tile edges can differ from Wplace's pixel lookup, not every local 0.
  const edge = pxInfo.worldX % MOD_TILE === 0 || pxInfo.worldY % MOD_TILE === 0;
  document.getElementById("tileBoundary").hidden = !edge;
  if (edge) document.getElementById("centerLink").href = toPixelCenterURL(worldX, worldY) + "&select=1";

  document.getElementById("debug").textContent =
    [
      `URL = ${url}`,
      `raw worldX = ${pxInfo.worldX}`,
      `raw worldY = ${pxInfo.worldY}`,
      summarizePointDetailed("入力URL", pxInfo)
    ].join("\n\n");
});
