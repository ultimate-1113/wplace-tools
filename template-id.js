export async function contentUUID(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const hex = Array.from(new Uint8Array(bytes, 0, 16), n => n.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16),
    "a" + hex.slice(17, 20), hex.slice(20)].join("-");
}

// The exported overlay includes its placement, not the original URL or its metadata.
export async function identifyDrawing(template) {
  template.id = await contentUUID(JSON.stringify({ ...template, id: "" }));
  return template;
}
