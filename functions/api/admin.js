// ============================================================
// /api/admin（2026-11-13）：アカウントの制限の設定と、使った回数・記録を見る（管理画面 admin.html 用）
//   GET  /api/admin                … 自分・管理者・設定・今日の各アカウントの回数・記録のある日付
//   GET  /api/admin?log=YYYY-MM-DD … その日の記録（新しい順、最大500件）
//   GET  /api/admin?me=1           … 自分のこと（誰でも呼べる）：管理画面を開けるか（admin）と、自分にかかっている制限・今日の回数（limits）。
//                                    設定タブの管理画面への入口と、使えないボタンのグレーアウト（index.html の ssgAcl〜）に使う。制限なしの人は limits が null
//   GET  /api/admin?bot=1          … dot（chatgpt-dot）の作業の経緯（2026-12-14 すみぽん「最後になにをしたか・FC の件数・経緯」）：
//                                    東証版・米国版それぞれ直近の数日の進み具合（botFlow）と、dot の入口の直近の呼び出し（失敗・止めた理由も）
//   PUT  /api/admin                … 設定を保存（本文は { users: {メール: {...}}, default: {...} }）
// 開けるのは環境変数 ADMIN_EMAILS に入っている人と、ローカルだけ。
// ============================================================
import {
  CATEGORIES, LIMITABLE, KEEP_LOG_DAYS, json, userOf, adminList, canAdmin, isAdmin, loadConfig, cleanConfig, policyFor, inHours, getUsage,
  jstDate, readLogs, logDates, cleanupOld,
  BOT_ACCOUNTS,
} from "../_shared/acl.js";
import { scoped } from "../_shared/store.js";
import { readDay, flowSummary, GROUPS } from "../_shared/bot-ops.js";
import { readUsDay, usFlowSummary, usToday } from "../_shared/bot-ops-us.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// 経緯の1行（本文は持ってこない。CK・FCCK の結果は頭だけ）
const stepOf = (x) => ({ at: x.at, button: x.button, group: x.group, kind: x.kind, round: x.round, noIssues: x.kind === "result" && typeof x.text === "string" ? x.noIssues === true : undefined,
  chars: x.chars, model: x.model, aiError: x.aiError, head: typeof x.text === "string" ? x.text.slice(0, 400) : undefined,
  added: Array.isArray(x.added) ? x.added.length : undefined, changes: Array.isArray(x.changes) ? x.changes.length : (typeof x.changes === "number" ? x.changes : undefined) });

// dot の作業の経緯（東証版・米国版）と、入口の直近の呼び出し。
// 日は新しい順に BOT_DAYS 日分。today はその版の「今日」（東証版は日本時間の今日、米国版は取引が終わっている直近の米国の取引日）。
// 画面は、今日の作業が始まっていたら昨日以前を閉じて出す（2026-12-14 すみぽん）
const BOT_DAYS = 5;
async function botReport(env, origin) {
  const owner = BOT_ACCOUNTS[0];
  const bucket = scoped(env.STATE, owner);
  const jpDays = ((await bucket.list({ prefix: "m/" })).objects || []).map((o) => (o.key.match(/^m\/(\d{4}-\d{2}-\d{2})\.json$/) || [])[1]).filter(Boolean).sort().reverse();
  const usDays = ((await bucket.list({ prefix: "us/", delimiter: "/" })).delimitedPrefixes || []).map((p) => (p.match(/us\/(\d{4}-\d{2}-\d{2})\/$/) || [])[1]).filter(Boolean).sort().reverse();
  const usNow = await usToday({ env, origin }).catch(() => null);
  const jp = await Promise.all(jpDays.slice(0, BOT_DAYS).map(async (date) => {
    const { man, ls } = await readDay(bucket, date);
    let f = {}; try { f = JSON.parse(ls.ssg_botFlow || "{}") || {}; } catch (e) {}
    return { date, rev: man ? man.rev : 0, updatedAt: man ? man.updatedAt : null, flow: man ? flowSummary(ls) : null, log: (Array.isArray(f.log) ? f.log : []).map(stepOf) };
  }));
  const us = await Promise.all(usDays.slice(0, BOT_DAYS).map(async (date) => {
    const r = await readUsDay(bucket, date);
    const f = (r.doc && r.doc.botFlow) || {};
    return { date, rev: r.rev, updatedAt: r.updatedAt, flow: r.doc ? usFlowSummary(r.doc) : null, log: (Array.isArray(f.log) ? f.log : []).map(stepOf) };
  }));
  const out = { ok: true, owner, groups: GROUPS, jp: { today: jstDate(), days: jp }, us: { today: usNow ? usNow.date : null, days: us }, calls: [], callsDate: null };
  // 入口の呼び出し（操作の記録から。失敗・断ったものも）：記録のある日を新しい順に見て、dot のものがある日の新しい 30 件
  for (const d of (await logDates(env)).slice(0, 7)) {
    const calls = (await readLogs(env, d, 5000)).filter((x) => x.user === owner);
    if (calls.length) { out.calls = calls.slice(0, 30); out.callsDate = d; break; }
  }
  return out;
}

function guard(context) {
  const { request, env } = context;
  const user = userOf(request);
  if (!env.STATE) return { res: json({ ok: false, error: "R2（STATE）が紐づいていません" }, 503) };
  if (!canAdmin(env, user)) {
    const why = adminList(env).length
      ? "このアカウントは管理者ではありません"
      : "管理者が決まっていません（Cloudflare の環境変数 ADMIN_EMAILS に管理者のメールアドレスを入れてください）";
    return { res: json({ ok: false, error: why, me: user }, 403) };
  }
  return { user };
}

export async function onRequestGet(context) {
  if (new URL(context.request.url).searchParams.get("me")) {
    const { request, env } = context;
    const user = userOf(request);
    const out = { ok: true, admin: !!env.STATE && canAdmin(env, user), limits: null };
    // 制限がかかるのは、R2 があって、管理者でない人だけ（/api/_middleware.js と同じ決まり）
    if (env.STATE && !isAdmin(env, user)) {
      const pol = policyFor(await loadConfig(env), user);
      const u = await getUsage(env, user);
      const used = {};
      for (const [name, b] of Object.entries(u.btn || {})) used[name] = (b && b.n) || 0;
      out.limits = { disabled: pol.disabled || [], limits: pol.limits || {}, used, hours: pol.hours || null, inHours: inHours(pol.hours) };
    }
    return json(out);
  }
  const g = guard(context);
  if (g.res) return g.res;
  const { env, request } = context;
  const url = new URL(request.url);
  if (url.searchParams.get("bot")) return json(await botReport(env, url.origin));
  const logDate = url.searchParams.get("log");
  if (logDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(logDate)) return json({ ok: false, error: "日付の形が違います" }, 400);
    return json({ ok: true, date: logDate, logs: await readLogs(env, logDate) });
  }
  context.waitUntil(cleanupOld(env).catch(() => {}));
  const config = await loadConfig(env);
  const today = jstDate();
  // 今日の回数（記録のあるアカウントすべて）
  const usage = {};
  const r = await env.STATE.list({ prefix: `acl/usage/${today}/` });
  await Promise.all(r.objects.map(async (o) => {
    const email = decodeURIComponent(o.key.slice(`acl/usage/${today}/`.length).replace(/\.json$/, ""));
    try { usage[email] = JSON.parse(await (await env.STATE.get(o.key)).text()); } catch (e) {}
  }));
  return json({
    ok: true, me: g.user, admins: adminList(env), config, today, usage,
    dates: await logDates(env), categories: CATEGORIES, limitable: LIMITABLE, keepDays: KEEP_LOG_DAYS,
  });
}

export async function onRequestPut(context) {
  const g = guard(context);
  if (g.res) return g.res;
  let body;
  try { body = await context.request.json(); } catch (e) { return json({ ok: false, error: "本文を読めませんでした" }, 400); }
  const config = cleanConfig(body);
  await context.env.STATE.put("acl/config.json", JSON.stringify(config, null, 2), { httpMetadata: { contentType: "application/json" } });
  return json({ ok: true, config });
}
