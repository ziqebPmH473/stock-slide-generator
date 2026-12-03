// ============================================================
// dot（ChatGPT）の入口の認証と記録（2026-12-03）
// ・人のログイン（Cloudflare Access のメール）とは別に、Access の「サービストークン」で入ってきた呼び出しだけを受け付ける。
//   Access は通した呼び出しに署名つきの札（Cf-Access-Jwt-Assertion）を付ける。ここでその署名・宛先・期限を確かめ、
//   札の common_name（サービストークンの Client ID）が BOT_CLIENT_IDS に入っているときだけ dot として扱う。
//   人のログイン（札に email がある）は、ここでは受け付けない。
// ・dot の保存先は "chatgpt-dot"（R2 の u/chatgpt-dot/ の下。人のアカウントと同じ形なので、画面の一覧から読み込める）。
// ・環境変数（Cloudflare Pages の設定。値はソースにも文書にも書かない）
//     BOT_ACCESS_TEAM   … Zero Trust のチーム名（<チーム>.cloudflareaccess.com）
//     BOT_ACCESS_AUD    … Access のアプリケーションの AUD タグ（カンマ区切りで複数可）
//     BOT_CLIENT_IDS    … 受け付けるサービストークンの Client ID（カンマ区切り。入れ替えのあいだは新旧2つ）
//   どれかが未設定なら、入口はすべて断る（503）。
// ・ローカル確認だけ：localhost で BOT_DEV_LOCAL=1 のとき、ヘッダー X-Bot-Dev: 1 を dot として扱う（本番では効かない）。
// ============================================================
import { isLocal, json, writeLog } from "./acl.js";

export const BOT_OWNER = "chatgpt-dot";
const PROD_HOST = "ssg-9506afd114d7.pages.dev";

const list = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64uJson = (s) => JSON.parse(new TextDecoder().decode(b64u(s)));

let certCache = { at: 0, team: "", keys: [] };
async function accessKeys(team, fetcher) {
  if (certCache.team === team && Date.now() - certCache.at < 10 * 60 * 1000 && certCache.keys.length) return certCache.keys;
  const r = await fetcher(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error(`Access の鍵を取れませんでした（HTTP ${r.status}）`);
  const d = await r.json();
  certCache = { at: Date.now(), team, keys: Array.isArray(d.keys) ? d.keys : [] };
  return certCache.keys;
}

// Access の札を確かめる。だめなら理由の文を投げる。よければ中身（payload）を返す
export async function verifyAccessJwt(token, { team, auds, now = Date.now(), fetcher = fetch }) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("札がありません");
  const head = b64uJson(parts[0]), body = b64uJson(parts[1]);
  if (head.alg !== "RS256") throw new Error("札の形式が違います");
  const keys = await accessKeys(team, fetcher);
  const jwk = keys.find((k) => k.kid === head.kid);
  if (!jwk) throw new Error("札の鍵が見つかりません");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!ok) throw new Error("札の署名が違います");
  if (body.iss !== `https://${team}.cloudflareaccess.com`) throw new Error("札の発行元が違います");
  const aud = Array.isArray(body.aud) ? body.aud : [body.aud];
  if (!aud.some((a) => auds.includes(a))) throw new Error("札の宛先が違います");
  const t = Math.floor(now / 1000);
  if (!body.exp || body.exp < t - 30) throw new Error("札の期限が切れています");
  if (body.nbf && body.nbf > t + 30) throw new Error("札がまだ有効になっていません");
  return body;
}

// 呼び出しが dot か。{ ok:true, owner, client } か { ok:false, status, error }
export async function botAuth(context, fetcher = fetch) {
  const { request, env } = context;
  if (isLocal(request)) {
    if (env.BOT_DEV_LOCAL === "1" && request.headers.get("X-Bot-Dev") === "1") return { ok: true, owner: BOT_OWNER, client: "local-dev" };
    return { ok: false, status: 403, error: "ローカルでは BOT_DEV_LOCAL=1 と X-Bot-Dev: 1 のときだけ使えます" };
  }
  if (new URL(request.url).hostname !== PROD_HOST) return { ok: false, status: 403, error: "このURLでは使えません" };
  const team = String(env.BOT_ACCESS_TEAM || "").trim(), auds = list(env.BOT_ACCESS_AUD), clients = list(env.BOT_CLIENT_IDS);
  if (!team || !auds.length || !clients.length) return { ok: false, status: 503, error: "dot の入口はまだ設定されていません" };
  let p;
  try { p = await verifyAccessJwt(request.headers.get("Cf-Access-Jwt-Assertion"), { team, auds, fetcher }); }
  catch (e) { return { ok: false, status: 403, error: "認証できません：" + (e && e.message ? e.message : e) }; }
  if (p.email) return { ok: false, status: 403, error: "人のログインでは使えません（dot 専用の入口です）" };
  if (!p.common_name || !clients.includes(p.common_name)) return { ok: false, status: 403, error: "このサービストークンは許可されていません" };
  return { ok: true, owner: BOT_OWNER, client: p.common_name };
}

// 管理画面の「操作の記録」に1回ずつ残す（本文や秘密は残さない）
export function botLog(context, entry) {
  if (!context.env.STATE) return;
  context.waitUntil(writeLog(context.env, { user: BOT_OWNER, cat: "bot", ...entry }).catch(() => {}));
}

export { json };
