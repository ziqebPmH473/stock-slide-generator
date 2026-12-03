// ============================================================
// dot の「ボタンを押す」（POST /api/bot/press。2026-12-03）
// 画面のボタンと同じ名前・同じ処理（assets/ssg-core.js）で、dot の保存（chatgpt-dot）のその日の作業を進める。
// ・プロンプトのボタンは、いまの保存の中身から組み立てた全文を返す（画面のコピーと同じ文）。
// ・貼付のボタンは、その欄に書いて保存する。
// ・順番：プロンプトを出したら、その結果を書き戻すまで次のプロンプトは出さない（ssg_botFlow の awaiting）。
//   CK・FCCK の結果は画面に欄が無いので「📝 記録（CKの結果）」「📝 記録（FCCKの結果）」で残す（ssg_botFlow の log）。
// ・保存は画面と同じ形（ssg_<欄の id>）。人は画面の「読み込む」でそのまま続きから使える。
// ============================================================
import core from "../../assets/ssg-core.js";
import { onRequest as fetchSourcesApi } from "../api/fetch-sources.js";
import { putManifest } from "../api/state.js";

const PREFIX = "ssg_";
const DBS = ["ssg-images", "kessan-viz-audio", "ssg-bgm"];
const FLOW = PREFIX + "botFlow";
const MAX_TEXT = 200000;

export const BUTTONS = {
  FETCH: "① データ取得",
  ANALYSIS: "📋 ChatGPT分析プロンプト",
  PASTE_FC: "📋 貼付（ファクトチェックのレポート）",
  CK: "✅ CK",
  REC_CK: "📝 記録（CKの結果）",
  FCCK: "🔍 FCCK",
  REC_FCCK: "📝 記録（FCCKの結果）",
  FIX: "🔧 修正",
};
const B = BUTTONS;

async function hex(s) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

export async function readDay(bucket, date) {
  const mo = await bucket.get(`m/${date}.json`);
  if (!mo) return { man: null, ls: {} };
  const man = await mo.json();
  const lo = await bucket.get(`p/${date}/${man.ls}`);
  return { man, ls: lo ? JSON.parse(await lo.text()) : {} };
}

// ls（ssg_* の欄）を画面と同じ形で置き、目録を進める
export async function saveDay(bucket, date, man, ls, opts = {}) {
  const sorted = {};
  for (const k of Object.keys(ls).sort()) sorted[k] = ls[k];
  const lsText = JSON.stringify(sorted);
  const lsName = await hex("ls\n" + lsText);
  await bucket.put(`p/${date}/${lsName}`, lsText, { httpMetadata: { contentType: "application/json" } });
  const idb = man ? man.idb : Object.fromEntries(DBS.map((n) => [n, []]));
  return putManifest(bucket, date, {
    ls: lsName, idb, baseRev: man ? Number(man.rev) || 0 : 0, baseDate: (man && man.baseDate) || date,
    step: opts.step || (man && man.step) || "1", mark: opts.mark || "", allowShrink: !!opts.allowShrink,
  });
}

// 銘柄一覧：サーバーに取り込んだもの（全アカウント共通）があればそれ、無ければ同梱の meigara-dict.js（画面と同じ順）
let dictCache = null;
async function loadDict(env, origin) {
  if (dictCache && Date.now() - dictCache.at < 10 * 60 * 1000) return dictCache.dict;
  let dict = null;
  try {
    const o = await env.STATE.get("common/meigara-dict.json");
    if (o) dict = (JSON.parse(await o.text()) || {}).dict || null;
  } catch (e) {}
  if (!dict && env.ASSETS) {
    const t = await (await env.ASSETS.fetch(new URL("/meigara-dict.js", origin))).text();
    const m = t.match(/window\.MEIGARA_DICT\s*=\s*(\{[\s\S]*?\});/);
    if (m) dict = JSON.parse(m[1]);
  }
  if (!dict) throw new Error("銘柄一覧を読めませんでした");
  dictCache = { at: Date.now(), dict };
  return dict;
}
const lookupOf = (d) => (code) => {
  if (d[code] !== undefined) return d[code];
  const up = String(code).toUpperCase();
  return d[up] !== undefined ? d[up] : null;
};

function flowOf(ls) {
  try { return Object.assign({ awaiting: null, log: [], ck: 0, fcck: 0, fix: 0 }, JSON.parse(ls[FLOW] || "{}")); }
  catch (e) { return { awaiting: null, log: [], ck: 0, fcck: 0, fix: 0 }; }
}
const lastOf = (flow, buttons) => [...flow.log].reverse().find((x) => buttons.includes(x.button));
function promptVars(date, ls) {
  const d = core.ssgDatesOf(date);
  const v = core.ssgPromptVars(d.today, d.prevBizDay);
  v.textbox = ls[PREFIX + "autoRankOut"] || "";
  return v;
}
function autostateOf(ls) { try { return JSON.parse(ls[PREFIX + "autostate"] || "null") || {}; } catch (e) { return {}; } }

class Stop extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra || {}; } }

// ボタンを1つ押す。戻り値 { body, status }（body.ok が true なら保存まで済んでいる）
// ctx = { env, origin, bucket, date, today, nowMs }、req = { button, text, noIssues, baseRev }
export async function press(ctx, req) {
  const { bucket, date } = ctx;
  const { man, ls } = await readDay(bucket, date);
  const have = man ? Number(man.rev) || 0 : 0;
  if (Number(req.baseRev) !== have) throw new Stop(409, `版が変わっています（いま ${have}、送られたのは ${req.baseRev}）。上書きせずに止めました`, { conflict: true, rev: have });
  const flow = flowOf(ls);
  const now = new Date(ctx.nowMs || Date.now()).toISOString();
  const text = typeof req.text === "string" ? req.text : "";
  const needText = () => { if (!text.trim() || text.length > MAX_TEXT) throw new Stop(400, "text（書き戻す内容）が空か長すぎます"); };
  const notAwaiting = () => {
    if (flow.awaiting) throw new Stop(409, `先に「${flow.awaiting}」で、出したプロンプトの結果を書き戻してください`, { awaiting: flow.awaiting });
  };
  const expect = (b) => {
    if (flow.awaiting !== b) throw new Stop(409, flow.awaiting ? `いま書き戻すのは「${flow.awaiting}」です` : `「${b}」の前に、そのプロンプトを出すボタンを押してください`, { awaiting: flow.awaiting });
  };
  const st = autostateOf(ls);
  let out = {}, mark = "", step = "";
  const log = (o) => flow.log.push(Object.assign({ at: now, button: req.button }, o));

  switch (req.button) {
    case B.FETCH: {
      // 開始の決まり：休場日は何もしない／基準日（今日）がまだ取引の前なら取らない／取れたデータの日が今日でなければ使わない
      const local = new Date(ctx.today + "T00:00:00");
      if (!core.apIsBusinessDay(local)) throw new Stop(409, `${ctx.today} は休場日です（何もしません）`, { holiday: true });
      const eff = core.ssgEffDayOf(ctx.today);
      if (eff !== ctx.today) throw new Stop(409, `いまは ${ctx.today} の取引の前なので、取れるのは ${eff} のデータです（取得しません）`, { notYet: true });
      if (flow.awaiting) throw new Stop(409, `プロンプトの結果の書き戻し（${flow.awaiting}）の途中なので、取り直しません`, { awaiting: flow.awaiting });
      const data = await (await fetchSourcesApi({})).json();
      const okN = (data.sources || []).filter((s) => s.ok).length;
      if (!okN) throw new Stop(502, "データを1つも取れませんでした（保存していません）", { sources: (data.sources || []).map((s) => ({ key: s.key, ok: s.ok, reason: s.reason || s.error || "" })) });
      const dd = core.autoDataDay(data.sources, data.fetchedAt);
      if (dd && dd.by === "page" && dd.day !== ctx.today) throw new Stop(409, `取れたのは ${dd.day} のデータ（ページの表示 ${dd.time}）で、今日 ${ctx.today} と違うので使いません`, { dataDay: dd });
      const dict = await loadDict(ctx.env, ctx.origin);
      const lookup = lookupOf(dict);
      const rank = core.ssgGenAnalysisRank(data.sources);
      const nameRank = core.ssgGenNameRank(data.sources, lookup);
      let table = "", rows = [];
      if (nameRank) { const c = core.ssgConvertNames(nameRank, lookup); rows = c.rows; table = rows.length ? core.ssgMeigaraTable(rows) : ""; }
      if (rank) ls[PREFIX + "autoRankOut"] = rank;
      if (nameRank) ls[PREFIX + "autoMeigaraIn"] = nameRank;
      if (table) ls[PREFIX + "autoMeigaraOut"] = table;
      ls[PREFIX + "autostate"] = JSON.stringify({ sources: data.sources, fetchedAt: data.fetchedAt, meigaraTable: table || st.meigaraTable || "", meigaraRows: rows.length ? rows : (st.meigaraRows || []), slideText: st.slideText || "" });
      mark = "fetch"; step = "1";
      const errs = (data.sources || []).filter((s) => !s.ok).map((s) => ({ key: s.key, label: s.label, reason: s.reason || s.error || "" }));
      log({ ok: okN, err: errs.length });
      out = { fetchedAt: data.fetchedAt, ok: okN, total: (data.sources || []).length, errors: errs, dataDay: dd, rankChars: rank.length, meigara: rows.length };
      break;
    }
    case B.ANALYSIS: {
      notAwaiting();
      if (!st.sources) throw new Stop(409, "先に「① データ取得」をしてください");
      out = { prompt: core.ssgReasonPrompt(promptVars(date, ls)), next: B.PASTE_FC };
      flow.awaiting = B.PASTE_FC; step = "2";
      log({ kind: "prompt" });
      break;
    }
    case B.PASTE_FC: {
      expect(B.PASTE_FC); needText();
      ls[PREFIX + "autoFcReport"] = text;
      flow.awaiting = null; step = "2";
      log({ kind: "result", chars: text.length });
      out = { chars: text.length, next: B.CK };
      break;
    }
    case B.CK: {
      notAwaiting();
      const report = String(ls[PREFIX + "autoFcReport"] || "").trim();
      if (!report) throw new Stop(409, "② のレポート欄が空です（先に「📋 ChatGPT分析プロンプト」→「📋 貼付（ファクトチェックのレポート）」）");
      flow.ck += 1;
      out = { prompt: core.ssgCkPrompt(promptVars(date, ls), report), next: B.REC_CK, round: flow.ck };
      flow.awaiting = B.REC_CK; step = "2";
      log({ kind: "prompt", round: flow.ck });
      break;
    }
    case B.REC_CK: case B.REC_FCCK: {
      expect(req.button); needText();
      const isCk = req.button === B.REC_CK;
      if (!isCk) flow.fcck += 1;
      log({ kind: "result", round: flow.ck, noIssues: req.noIssues === true, text: text.slice(0, 20000), chars: text.length });
      flow.awaiting = null; step = "2";
      out = { round: flow.ck, noIssues: req.noIssues === true, next: isCk ? B.FCCK : (req.noIssues === true ? "（指摘ゼロ：最終照合へ）" : B.FIX) };
      break;
    }
    case B.FCCK: {
      notAwaiting();
      const last = lastOf(flow, [B.REC_CK, B.REC_FCCK, B.PASTE_FC]);
      if (!last || last.button === B.PASTE_FC) throw new Stop(409, "先に「✅ CK」を出して、その結果を「📝 記録（CKの結果）」で書き戻してください");
      out = { prompt: core.AP_VERIFY_PROMPT, next: B.REC_FCCK, round: flow.ck };
      flow.awaiting = B.REC_FCCK; step = "2";
      log({ kind: "prompt", round: flow.ck });
      break;
    }
    case B.FIX: {
      notAwaiting();
      const last = lastOf(flow, [B.REC_CK, B.REC_FCCK, B.PASTE_FC]);
      if (!last || last.button !== B.REC_FCCK) throw new Stop(409, "修正は FCCK を通してから（「🔍 FCCK」→「📝 記録（FCCKの結果）」のあと）にしてください");
      flow.fix += 1;
      out = { prompt: core.AP_FIX_PROMPT, next: B.PASTE_FC, round: flow.ck };
      flow.awaiting = B.PASTE_FC; step = "2";
      log({ kind: "prompt", round: flow.ck });
      break;
    }
    default:
      throw new Stop(404, `「${req.button}」は dot の入口ではまだ押せません`);
  }

  ls[FLOW] = JSON.stringify(flow);
  const r = await saveDay(bucket, date, man, ls, { mark, step, allowShrink: req.button === B.FETCH });
  if (r.status !== 200) return { status: r.status, body: Object.assign({ error: "保存できませんでした" }, r.body) };
  return { status: 200, body: Object.assign({ ok: true, date, button: req.button, rev: r.body.rev, updatedAt: r.body.updatedAt, awaiting: flow.awaiting, counts: { ck: flow.ck, fcck: flow.fcck, fix: flow.fix } }, out) };
}

// 進み具合（途中から続けるため）
export function flowSummary(ls) {
  const f = flowOf(ls);
  const last = f.log[f.log.length - 1] || null;
  return { awaiting: f.awaiting, counts: { ck: f.ck, fcck: f.fcck, fix: f.fix }, last: last && { at: last.at, button: last.button, round: last.round, noIssues: last.noIssues }, steps: f.log.length };
}

export { Stop };
