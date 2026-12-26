import { base64url, checkOrigin, hash, HttpError, providerJson } from "./http.js";
import { rateLimit } from "./submission.js";

const flowCookie = "__Host-wp-flow";
const sessionCookie = "__Host-wp-session";
const lifetime = 8 * 60 * 60;
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const cookie = (name, value, age) =>
  `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;

function readCookie(request, name) {
  const parts = (request.headers.get("Cookie") || "").split(";")
    .map(s => s.trim()).filter(s => s.startsWith(name + "="));
  if (parts.length !== 1) return null;
  const value = parts[0].slice(name.length + 1);
  return /^[a-zA-Z0-9_-]{43}$/.test(value) ? value : null;
}

export function oauthEnabled(request, env) {
  const url = new URL(request.url);
  return url.protocol === "https:" && url.origin === env.APP_ORIGIN &&
    !!env.GITHUB_CLIENT_ID?.trim() && !!env.GITHUB_CLIENT_SECRET?.trim();
}

function fingerprint(env, token) {
  return hash(JSON.stringify([env.APP_ORIGIN, env.GITHUB_CLIENT_ID, token]));
}

export async function session(request, env) {
  if (!oauthEnabled(request, env)) return null;
  const token = readCookie(request, sessionCookie);
  if (!token) return null;
  const key = await fingerprint(env, token);
  const user = await env.DB.prepare(`SELECT user_id,login FROM login_sessions
    WHERE token_hash=? AND expires_at>unixepoch()`).bind(key).first();
  if (!user) return null;
  const admins = (env.GITHUB_ADMIN_IDS || "").split(",").map(id => id.trim());
  return {
    key,
    id: user.user_id,
    login: user.login,
    admin: admins.includes(user.user_id),
    csrf: await hash("csrf:" + token),
  };
}

export async function mutationUser(request, env, optional = false) {
  checkOrigin(request, !optional);
  const user = await session(request, env);
  const csrf = request.headers.get("X-CSRF-Token");
  if (!user && (!optional || csrf !== null))
    throw new HttpError(401, "ログインが必要です。ページを再読み込みしてください");
  if (user) {
    checkOrigin(request, true);
    if (csrf !== user.csrf)
      throw new HttpError(403, "セッションを確認できません。ページを再読み込みしてください");
  }
  return user;
}

const callbackUri = env => env.APP_ORIGIN + "/api/auth/callback";

export async function startLogin(request, env) {
  checkOrigin(request, true);
  if (request.headers.get("X-Requested-With") !== "moderation")
    throw new HttpError(403, "ログインを開始できません");
  await rateLimit(request, env, "login");
  const state = random(), verifier = random();
  const url = new URL("https://github.com/login/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID, redirect_uri: callbackUri(env),
    scope: "", state, code_challenge: await hash(verifier), code_challenge_method: "S256",
  });
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM login_states WHERE rowid IN (
      SELECT rowid FROM login_states WHERE expires_at<=unixepoch() LIMIT 32)`),
    env.DB.prepare("INSERT INTO login_states VALUES (?,unixepoch()+600)")
      .bind(await fingerprint(env, state + ":" + verifier)),
  ]);
  return Response.json({ url: url.href }, {
    headers: { "Set-Cookie": cookie(flowCookie, verifier, 600) },
  });
}

export async function finishLogin(request, env) {
  const params = new URL(request.url).searchParams;
  const state = params.get("state"), code = params.get("code");
  const verifier = readCookie(request, flowCookie);
  const denied = new HttpError(403, "ログインできませんでした。最初からやり直してください");
  if (params.has("error") || !verifier || !code || code.length > 512 ||
      params.getAll("state").length !== 1 || params.getAll("code").length !== 1 ||
      !/^[a-zA-Z0-9_-]{43}$/.test(state)) throw denied;
  const claimed = await env.DB.prepare(`DELETE FROM login_states
    WHERE state_hash=? AND expires_at>unixepoch() RETURNING expires_at`)
    .bind(await fingerprint(env, state + ":" + verifier)).first();
  if (!claimed) throw denied;

  const failure = "GitHubと通信できません。時間をおいて再試行してください";
  const token = await providerJson("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET,
      redirect_uri: callbackUri(env), code, code_verifier: verifier,
    }),
  }, failure);
  if (token?.error || typeof token?.access_token !== "string" || !token.access_token) throw denied;
  const user = await providerJson("https://api.github.com/user", {
    headers: {
      "User-Agent": "wplace-road-tools",
      "X-GitHub-Api-Version": "2026-03-10",
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + token.access_token,
    },
  }, failure);
  if (!Number.isSafeInteger(user?.id) || user.id <= 0 ||
      typeof user.login !== "string" || !user.login || user.login.length > 100) throw denied;

  const sid = random();
  const old = readCookie(request, sessionCookie);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM login_sessions WHERE token_hash=? OR rowid IN (
      SELECT rowid FROM login_sessions WHERE expires_at<=unixepoch() LIMIT 32)`)
      .bind(old ? await fingerprint(env, old) : ""),
    env.DB.prepare("INSERT INTO login_sessions VALUES(?,?,?,unixepoch()+?)")
      .bind(await fingerprint(env, sid), String(user.id), user.login, lifetime),
  ]);
  const headers = new Headers({ Location: env.APP_ORIGIN + "/junctionTemplates" });
  headers.append("Set-Cookie", cookie(flowCookie, "", 0));
  headers.append("Set-Cookie", cookie(sessionCookie, sid, lifetime));
  return new Response(null, { status: 303, headers });
}

export async function logout(request, env) {
  const user = await mutationUser(request, env);
  await env.DB.prepare("DELETE FROM login_sessions WHERE token_hash=?").bind(user.key).run();
  return Response.json({ ok: true }, {
    headers: { "Set-Cookie": cookie(sessionCookie, "", 0) },
  });
}
