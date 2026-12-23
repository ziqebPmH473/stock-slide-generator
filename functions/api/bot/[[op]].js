/**
 * dot（ChatGPT）の入口：まず「つながるか」を確かめるための最小限（2026-12-03）
 *
 *   GET  /api/bot/whoami               … dot として通ったか（保存先の名前と、日本時間の今日）
 *   GET  /api/bot/day?date=D           … dot の保存の D の様子（版 rev・更新時刻・欄ごとの字数。本文は返さない）
 *   GET  /api/bot/field?date=D&name=X  … 欄 X の本文（書き戻したあとの確認用）
 *   PUT  /api/bot/field?date=D         … 欄に書き戻す。本文は JSON { name, text, baseRev, requestId }
 *                                        ・baseRev は直前に day で見た rev（まだ無い日は 0）。違えば 409 で止める（上書きしない）
 *                                        ・requestId は1回の書き戻しごとの印（英数字・-_ の 8〜64 字）。同じ印のやり直しは書かずに前の結果を返す
 *   GET  /api/bot/sample-image         … 画像（PNG）の受け渡しを確かめるための見本
 *   POST /api/bot/press?date=D         … 画面のボタンを押す（2026-12-03）。本文は JSON { button, group?, text?, noIssues?, baseRev, requestId }
 *                                        button は画面のボタンの名前（例：① データ取得・📋 ChatGPT分析プロンプト）。処理は functions/_shared/bot-ops.js、
 *                                        プロンプトの組み立ては画面と同じ assets/ssg-core.js。権限（管理画面の「使う」・上限）はボタンの名前で効く。
 *                                        button が「米国版 」で始まるものは米国版（2026-12-12）：date は米国の対象日（取引が終わっている直近の米国の取引日）、
 *                                        処理は functions/_shared/bot-ops-us.js、組み立ては assets/us-core.js、保存は dot の us/<日付>/state.json。
 *                                        「米国版 ① データ取得」は fx・btc（"close"＝米国の取引終了時点（省略時）／"latest"＝取った時点の最新）でドル円・ビットコインの値を選べる。
 *   GET  /api/bot/us-day[?date=D]      … 米国版の dot の保存の D の様子（date が無ければ直近の米国の取引日。版 rev・進み具合・場面ごとの台本）
 *
 *   GET  /api/bot/prompt?date=D[&market=us] … 書き戻し待ちのプロンプトの全文をもう一度返す（2026-12-23）。押したときの記録（bot/req）を読むだけで、版・回数・待ち状態は変えない。
 *                                        途中で止まって、作業環境やチャットを新しくしたときに続きから始めるため（書き戻し待ちの間は押し直せない）
 *
 * ・認証は functions/_shared/bot.js（Access のサービストークン）。人のログインでは使えない。
 * ・書けるのは dot の保存先（u/chatgpt-dot/）の、日本時間の今日の日、決まった欄だけ。ほかのアカウント・前の日には書かない。
 * ・保存は画面の保存と同じ処理（state.js の putManifest）を通すので、版・前の版（5世代）・中身が減る保存の止め方も同じ。
 *   人は画面の ⚙設定 → サーバー保存の一覧 → chatgpt-dot → 「読み込む」で引き継ぎ、そのあとは自分の保存として続ける。
 * ・呼び出しはすべて管理画面の「操作の記録」に残す（成功・失敗・断った理由。本文と秘密は残さない）。
 */
import { botAuth, botLog, botAllowed, botCount, json, BOT_OWNER } from "../../_shared/bot.js";
import { scoped } from "../../_shared/store.js";
import { jstDate } from "../../_shared/acl.js";
import { putManifest } from "../state.js";
import { press as pressButton, flowSummary, scenesOf, Stop } from "../../_shared/bot-ops.js";
import { usPress, isUsButton, usToday, readUsDay, usFlowSummary, usScenesOf } from "../../_shared/bot-ops-us.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REQ_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_TEXT = 200000;
const PREFIX = "ssg_";
const DBS = ["ssg-images", "kessan-viz-audio", "ssg-bgm"];   // 画面の SSG_STATE_DBS と同じ
// 書き戻してよい欄（画面の欄の id → 名前）。つながりの確認では ② のレポート欄だけ
const WRITABLE = { autoFcReport: "② ファクトチェックのレポート" };

async function hex(s) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}
async function readDay(bucket, date) {
  const mo = await bucket.get(`m/${date}.json`);
  if (!mo) return { man: null, ls: {} };
  const man = await mo.json();
  const lo = await bucket.get(`p/${date}/${man.ls}`);
  return { man, ls: lo ? JSON.parse(await lo.text()) : {} };
}

// 押したときの記録（bot/req/<日付>/<印>.json。応答がプロンプトごと入っている）から、書き戻し待ちのプロンプトを探す。
// 待っている間はほかのボタンを押せないので、新しいほうの数件の中にある（東証と米国版が同じ日付に入るので、next＝待っているもの・組で見分ける）
async function awaitingPrompt(env, date, awaiting, group) {
  const objs = []; let cursor;
  do {
    const r = await env.STATE.list({ prefix: `bot/req/${date}/`, cursor });
    objs.push(...r.objects); cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  objs.sort((a, b) => new Date(b.uploaded) - new Date(a.uploaded));
  for (const o of objs.slice(0, 20)) {
    const f = await env.STATE.get(o.key); if (!f) continue;
    const b = (await f.json()).body;
    if (b && b.prompt && b.next === awaiting && (!group || !b.group || b.group === group)) return b;
  }
  return null;
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const op = (Array.isArray(params.op) ? params.op : [params.op]).filter(Boolean).join("/");
  const url = new URL(request.url);
  const date = url.searchParams.get("date") || "";
  const t0 = Date.now();
  const base = { button: `dot ${request.method} ${op || "-"}`, path: url.pathname, method: request.method, date };
  let press = "";
  const done = (body, status = 200, extra = {}) => {
    if (body.ok && status === 200) botCount(context, base.button, press);
    botLog(context, { ...base, status, result: body.ok ? (body.duplicate ? "成功（同じ印のやり直し）" : "成功") : "失敗・止めた", note: body.ok ? "" : body.error || "", ms: Date.now() - t0, ...extra });
    return json(body, status);
  };

  const auth = await botAuth(context);
  if (!auth.ok) {
    botLog(context, { ...base, status: auth.status, result: "断った", note: auth.error });
    return json({ ok: false, error: auth.error }, auth.status);
  }
  if (!env.STATE) return done({ ok: false, error: "R2（STATE）が紐づいていません" }, 503);
  // 管理画面のアカウントごとの設定（時間帯・使わせない・1日の上限）。書き戻しは requestId を押した1回として数える
  let pressBody = null;
  if (request.method === "PUT" || request.method === "POST") {
    try { pressBody = await request.clone().json(); press = String((pressBody && pressBody.requestId) || "").replace(/[^0-9a-z]/gi, "").slice(0, 24); } catch (e) {}
  }
  // ボタンを押す呼び出しは、画面のボタンと同じ名前で数え・止める（Muse と同じ権限がそのまま効く）
  if (op === "press" && pressBody && typeof pressBody.button === "string") base.button = pressBody.button.slice(0, 40);
  const stop = await botAllowed(env, base.button, press);
  if (stop) return done({ ok: false, error: stop.error, limited: true }, stop.status);
  const bucket = scoped(env.STATE, BOT_OWNER);
  const today = jstDate();

  try {
    if (op === "whoami" && request.method === "GET") {
      const us = await usToday({ env, origin: url.origin }).catch(() => null);
      return done({ ok: true, owner: BOT_OWNER, today, usDate: us ? us.date : null, writable: WRITABLE });
    }
    // 米国版の様子（2026-12-12）。date が無ければ、取引が終わっている直近の米国の取引日
    if (op === "us-day" && request.method === "GET") {
      const us = await usToday({ env, origin: url.origin });
      const d = date || us.date;
      if (!DATE_RE.test(d)) return done({ ok: false, error: "date=YYYY-MM-DD を付けてください" }, 400);
      const r = await readUsDay(bucket, d);
      if (!r.doc) return done({ ok: true, market: "us", date: d, usDate: us.date, exists: false, rev: 0 });
      const st = r.doc.state || {}, data = st.data || {};
      return done({ ok: true, market: "us", date: d, usDate: us.date, exists: true, rev: r.rev, updatedAt: r.updatedAt, fetchedAt: data.fetchedAt || null, targetDate: data.targetDate || null,
        chars: { report: (st.report || "").length, script: (st.script || "").length, snsThumb: (st.snsThumb || "").length, snsX: (st.snsX || "").length },
        script: st.script || "", snsThumb: st.snsThumb || "", snsX: st.snsX || "",
        headline: (r.doc.video && r.doc.video.data && r.doc.video.data.headline) || "", scenes: usScenesOf(r.doc.video), flow: usFlowSummary(r.doc) });
    }
    if (op === "sample-image" && request.method === "GET") {
      if (!env.ASSETS) return done({ ok: false, error: "画像を読めません" }, 500);
      const r = await env.ASSETS.fetch(new URL("/preview_p2.png", url.origin));
      botLog(context, { ...base, status: r.status, result: r.ok ? "成功" : "失敗", ms: Date.now() - t0 });
      if (r.ok) botCount(context, base.button, "");
      return new Response(r.body, { status: r.status, headers: { "content-type": "image/png", "cache-control": "no-store", "content-disposition": 'attachment; filename="ssg-sample.png"' } });
    }

    if (!DATE_RE.test(date)) return done({ ok: false, error: "date=YYYY-MM-DD を付けてください" }, 400);

    if (op === "day" && request.method === "GET") {
      const { man, ls } = await readDay(bucket, date);
      if (!man) return done({ ok: true, date, exists: false, rev: 0 });
      const fields = {};
      for (const [k, v] of Object.entries(ls)) if (k.startsWith(PREFIX) && typeof v === "string") fields[k.slice(PREFIX.length)] = v.length;
      let video = null; try { video = JSON.parse(ls[PREFIX + "video"] || "null"); } catch (e) {}
      let ast = {}; try { ast = JSON.parse(ls[PREFIX + "autostate"] || "{}") || {}; } catch (e) {}
      const times = (ast.sources || []).map((x) => ({ label: x.label, ok: !!x.ok, date: x.asOf ? x.asOf.date : null, time: x.asOf ? x.asOf.time : null }));
      return done({ ok: true, date, exists: true, times, fetchedAt: ast.fetchedAt || null, scenes: scenesOf(video), rev: man.rev, updatedAt: man.updatedAt, baseDate: man.baseDate, step: man.step, amount: man.amount, fields, flow: flowSummary(ls) });
    }

    if (op === "prompt" && request.method === "GET") {
      let flow, rev;
      if (url.searchParams.get("market") === "us") {
        const r = await readUsDay(bucket, date);
        flow = r.doc ? usFlowSummary(r.doc) : {}; rev = r.rev;
      } else {
        const { man, ls } = await readDay(bucket, date);
        flow = man ? flowSummary(ls) : {}; rev = man ? man.rev : 0;
      }
      if (!flow.awaiting) return done({ ok: true, date, rev, awaiting: null });
      const b = await awaitingPrompt(env, date, flow.awaiting, flow.awaitingGroup);
      if (!b) return done({ ok: false, error: `書き戻し待ち（${flow.awaiting}）のプロンプトの記録が見つかりません` }, 404);
      return done(Object.assign({}, b, { rev, awaiting: flow.awaiting, awaitingGroup: flow.awaitingGroup || undefined }));
    }

    if (op === "field" && request.method === "GET") {
      const name = url.searchParams.get("name") || "";
      if (!/^[A-Za-z0-9_]{1,40}$/.test(name)) return done({ ok: false, error: "name を付けてください" }, 400);
      const { man, ls } = await readDay(bucket, date);
      if (!man) return done({ ok: false, error: "その日の保存はありません" }, 404);
      const v = ls[PREFIX + name];
      return done({ ok: true, date, rev: man.rev, name, text: typeof v === "string" ? v : "", exists: typeof v === "string" });
    }

    if (op === "field" && request.method === "PUT") {
      // 書けるのは日本時間の今日だけ（前の日の作業を書き換えない）
      if (date !== today && !(env.BOT_DEV_LOCAL === "1" && auth.client === "local-dev")) {
        return done({ ok: false, error: `書けるのは今日（${today}）の作業だけです` }, 403);
      }
      let b;
      try { b = await request.json(); } catch (e) { return done({ ok: false, error: "内容を読み取れませんでした" }, 400); }
      const name = String((b && b.name) || "");
      const text = b && b.text;
      const baseRev = Number(b && b.baseRev);
      const reqId = String((b && b.requestId) || "");
      if (!Object.hasOwn(WRITABLE, name)) return done({ ok: false, error: `この欄には書けません（書ける欄：${Object.keys(WRITABLE).join("・")}）` }, 403, { field: name });
      if (typeof text !== "string" || !text.trim() || text.length > MAX_TEXT) return done({ ok: false, error: "text が空か長すぎます" }, 400, { field: name });
      if (!Number.isInteger(baseRev) || baseRev < 0) return done({ ok: false, error: "baseRev（直前に見た版）を付けてください" }, 400, { field: name });
      if (!REQ_RE.test(reqId)) return done({ ok: false, error: "requestId（英数字・-_ の 8〜64 字）を付けてください" }, 400, { field: name });

      // 同じ印のやり直しなら書かない（二重の書き込みを防ぐ）
      const textHash = await hex("t\n" + text);
      const reqKey = `bot/req/${date}/${reqId}.json`;
      const prev = await env.STATE.get(reqKey);
      if (prev) {
        const p = await prev.json();
        if (p.field === name && p.textHash === textHash) return done({ ok: true, duplicate: true, date, rev: p.rev, name }, 200, { field: name, rev: p.rev });
        return done({ ok: false, error: "同じ requestId で別の内容が送られました（書いていません）" }, 409, { field: name });
      }

      const { man, ls } = await readDay(bucket, date);
      const have = man ? Number(man.rev) || 0 : 0;
      if (have !== baseRev) return done({ ok: false, conflict: true, rev: have, updatedAt: man && man.updatedAt, error: `版が変わっています（いま ${have}、送られたのは ${baseRev}）。上書きせずに止めました` }, 409, { field: name });

      // 画面と同じ形（ssg_<欄> を名前順に並べた JSON、名前は "ls\n"+本文 の SHA-256 先頭40字）で中身を置く
      const next = Object.assign({}, ls, { [PREFIX + name]: text });
      const sorted = {};
      for (const k of Object.keys(next).sort()) sorted[k] = next[k];
      const lsText = JSON.stringify(sorted);
      const lsName = await hex("ls\n" + lsText);
      await bucket.put(`p/${date}/${lsName}`, lsText, { httpMetadata: { contentType: "application/json" } });
      const idb = man ? man.idb : Object.fromEntries(DBS.map((n) => [n, []]));
      const r = await putManifest(bucket, date, { ls: lsName, idb, baseRev, baseDate: (man && man.baseDate) || date, step: (man && man.step) || "2", mark: "" });
      if (r.status !== 200) return done(Object.assign({ error: "保存できませんでした" }, r.body), r.status, { field: name });
      await env.STATE.put(reqKey, JSON.stringify({ field: name, textHash, rev: r.body.rev, at: new Date().toISOString() }), { httpMetadata: { contentType: "application/json" } });
      return done({ ok: true, date, rev: r.body.rev, updatedAt: r.body.updatedAt, name, chars: text.length }, 200, { field: name, rev: r.body.rev, chars: text.length });
    }

    if (op === "press" && request.method === "POST") {
      const b = pressBody || {};
      const us = isUsButton(b.button);
      // 書けるのは日本時間の今日だけ（前の日の作業を書き換えない）。米国版は米国の対象日（bot-ops-us.js で確かめる）
      if (!us && date !== today && !(env.BOT_DEV_LOCAL === "1" && auth.client === "local-dev")) return done({ ok: false, error: `押せるのは今日（${today}）の作業だけです` }, 403);
      const reqId = String(b.requestId || "");
      if (typeof b.button !== "string" || !b.button) return done({ ok: false, error: "button（画面のボタンの名前）を付けてください" }, 400);
      if (!Number.isInteger(b.baseRev) || b.baseRev < 0) return done({ ok: false, error: "baseRev（直前に見た版）を付けてください" }, 400);
      if (!REQ_RE.test(reqId)) return done({ ok: false, error: "requestId（英数字・-_ の 8〜64 字）を付けてください" }, 400);
      // 同じ印のやり直しは押し直さず、前の結果（プロンプトも）を返す（二重の生成・書き込みを防ぐ）
      const sig = await hex(JSON.stringify([b.button, b.group || "", b.text || "", b.noIssues === true, b.baseRev].concat(b.image ? [await hex(String(b.image)), b.imageName || ""] : []).concat(b.fx || b.btc ? [b.fx || "", b.btc || ""] : [])));
      const reqKey = `bot/req/${date}/${reqId}.json`;
      const prev = await env.STATE.get(reqKey);
      if (prev) {
        const p = await prev.json();
        if (p.sig === sig) return done(Object.assign({}, p.body, { duplicate: true }), 200, { rev: p.body.rev });
        return done({ ok: false, error: "同じ requestId で別の内容が送られました（押していません）" }, 409);
      }
      let r;
      try {
        const dev = env.BOT_DEV_LOCAL === "1" && auth.client === "local-dev";
        r = us
          ? await usPress({ env, origin: url.origin, bucket, date, dev }, { button: b.button, text: b.text, noIssues: b.noIssues, baseRev: b.baseRev, fx: b.fx, btc: b.btc })
          : await pressButton({ env, origin: url.origin, bucket, date, today: dev ? date : today }, { button: b.button, group: b.group, text: b.text, noIssues: b.noIssues, baseRev: b.baseRev, image: b.image, imageName: b.imageName });
      } catch (e) {
        if (e instanceof Stop) return done(Object.assign({ ok: false, error: e.message }, e.extra), e.status);
        throw e;
      }
      if (r.status === 200) await env.STATE.put(reqKey, JSON.stringify({ sig, body: r.body, at: new Date().toISOString() }), { httpMetadata: { contentType: "application/json" } });
      return done(r.body, r.status, { rev: r.body.rev, chars: (b.text || "").length || undefined });
    }

    return done({ ok: false, error: "その操作はありません" }, 404);
  } catch (e) {
    return done({ ok: false, error: String(e && e.message ? e.message : e) }, 500);
  }
}
