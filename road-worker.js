import { generateRoad } from "./road.js";

self.onmessage = ({ data }) => {
  try {
    const template = generateRoad(data);
    self.postMessage({ text: JSON.stringify(template), template });
  } catch (err) {
    self.postMessage({ error: err.message || "作図できませんでした" });
  }
};
