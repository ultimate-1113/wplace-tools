export class HttpError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export function errorResponse(error) {
  const known = error instanceof HttpError;
  return Response.json(
    { error: known ? error.message : "処理に失敗しました。時間をおいて再試行してください" },
    {
      status: known ? error.status : 503,
      headers: known && error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {},
    },
  );
}

export function checkOrigin(request, required = false) {
  const origin = request.headers.get("Origin");
  if ((required || origin !== null) && origin !== new URL(request.url).origin)
    throw new HttpError(403, "送信元を確認できません");
}

export async function readText(request, limit, overflowMessage) {
  const overflow = new HttpError(413, overflowMessage);
  if (Number(request.headers.get("Content-Length")) > limit) throw overflow;
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "送信内容を指定してください");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw overflow;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error === overflow) throw error;
    throw new HttpError(400, "UTF-8 の送信内容を確認してください");
  }
}

export function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function pngResponse(dataUrl) {
  const encoded = dataUrl.slice("data:image/png;base64,".length);
  let bytes;
  if (Uint8Array.fromBase64) {
    bytes = Uint8Array.fromBase64(encoded);
  } else {
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  return new Response(bytes, {
    headers: { "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" },
  });
}

export async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export async function hash(text) {
  return base64url(await digest(text));
}

// Never follow redirects with credentials or expose the provider's error body.
export async function providerJson(url, options, failure) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {
      ...options,
      redirect: "error",
      signal: controller.signal,
    });
    if (response.ok) return await response.json();
  } catch {
    // The same public error covers timeouts and invalid replies.
  } finally {
    clearTimeout(timeout);
  }
  throw new HttpError(503, failure);
}
