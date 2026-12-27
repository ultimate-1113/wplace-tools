import { generateRoadWithStats } from "./road.js";
import { identifyDrawing } from "./template-id.js";

self.onmessage = async ({ data }) => {
  try {
    const { template, paintedPx } = generateRoadWithStats(data.params);
    if (data.validationOnly) return self.postMessage({ valid: true });
    await identifyDrawing(template);
    self.postMessage({ text: JSON.stringify(template), template, paintedPx });
  } catch (err) {
    self.postMessage({ error: err.message || "作図できませんでした" });
  }
};
