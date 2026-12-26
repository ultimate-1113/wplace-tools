import { checkOrigin, hash, HttpError, providerJson } from "./http.js";

const maximum = { submit: 20, report: 5, login: 10 };

// Only trust the Pages edge, never a caller-supplied forwarding chain.
export async function rateLimit(request, env, kind) {
  const now = Math.floor(Date.now() / 1000);
  const expires = now - now % 60 + 60;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const bucket = await hash(JSON.stringify([env.RATE_LIMIT_SECRET, kind, expires, ip]));
  const [, result] = await env.DB.batch([
    env.DB.prepare(`DELETE FROM submission_limits WHERE rowid IN (
      SELECT rowid FROM submission_limits WHERE expires_at<=? ORDER BY expires_at LIMIT 32)`).bind(now),
    env.DB.prepare(`INSERT INTO submission_limits(bucket,hits,expires_at) VALUES(?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<? RETURNING hits`)
      .bind(bucket, expires, maximum[kind]),
  ]).catch(() => { throw new HttpError(503, "送信回数を確認できません"); });
  if (!result.results.length)
    throw new HttpError(429, `送信回数の上限です。${expires - now}秒後に再試行してください`, expires - now);
}

export function turnstileKey(env) {
  if (!env.TURNSTILE_SITE_KEY && !env.TURNSTILE_SECRET_KEY) return null;
  if (!env.TURNSTILE_SITE_KEY?.trim() || !env.TURNSTILE_SECRET_KEY?.trim()) return false;
  return env.TURNSTILE_SITE_KEY;
}

async function verify(request, env, action, token) {
  const key = turnstileKey(env);
  if (key === null) return;
  if (!key) throw new HttpError(503, "送信確認の設定が不完全です");
  const invalid = new HttpError(403, "送信確認に失敗しました。もう一度お試しください");
  if (typeof token !== "string" || !token.trim() || token.length > 2048 || token !== token.trim())
    throw invalid;
  const data = await providerJson("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      secret: env.TURNSTILE_SECRET_KEY,
      response: token,
      remoteip: request.headers.get("CF-Connecting-IP") || undefined,
    }),
  }, "送信確認サービスに接続できません");
  if (data?.success !== true || data.action !== action ||
      data.hostname !== new URL(request.url).hostname) throw invalid;

  // Siteverify replay detection is eventually consistent across data centers.
  const used = await env.DB.prepare(`INSERT INTO submission_limits(bucket,hits,expires_at)
    VALUES(?,1,unixepoch()+300) ON CONFLICT DO NOTHING RETURNING hits`)
    .bind("token:" + await hash(token)).first()
    .catch(() => { throw new HttpError(503, "送信確認を記録できません"); });
  if (!used) throw invalid;
}

export async function guardSubmission(request, env, listed = false,
  token = request.headers.get("X-Turnstile-Token")) {
  checkOrigin(request);
  await rateLimit(request, env, "submit");
  await verify(request, env, listed ? "publish" : "share", token);
}

export async function guardReport(request, env) {
  checkOrigin(request, true);
  await rateLimit(request, env, "report");
  await verify(request, env, "report", request.headers.get("X-Turnstile-Token"));
}
