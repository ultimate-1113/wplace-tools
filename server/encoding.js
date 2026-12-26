import { base64url } from "./http.js";

export function encodeJSON(value) {
  return base64url(new TextEncoder().encode(JSON.stringify(value)));
}

export function decodeJSON(token) {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) throw Error("Invalid token");
  const binary = atob(token.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
