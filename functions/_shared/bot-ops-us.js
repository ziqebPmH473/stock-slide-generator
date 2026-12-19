// ============================================================
// dot の「ボタンを押す」の米国版（POST /api/bot/press。button が「米国版 」で始まるもの。2026-12-12 すみぽん「dot で米国版も動くようにして」）
// 画面の米国版のボタンと同じ名前・同じ処理（assets/us-core.js）で、dot の保存（chatgpt-dot）の米国版の作業（us/<日付>/state.json）を進める。
// ・日付は米国の対象日（取引が終わっている直近の米国の取引日）。押せるのはその日だけ（前の日の作業は書き換えない）。
// ・順番は東証版の dot と同じ：① データ取得 → 📋 AI収集プロンプト → 📋 貼付（AIのレポート）→ ✅ CK → 📝 記録（CKの結果）
//   → 🔍 FCCK → 📝 記録（FCCKの結果）→（指摘があれば 🔧 修正 → 📋 貼付（AIのレポート）→ ✅ CK …）
//   → ② ファクトチェック完了（台本・動画のデータ）→ サムネ案の再生成（サムネ案・X投稿文）→ 一言・まとめを AI で作る。
//   AI 収集・CK・FCCK・修正は dot が自分で調べて答える（画面で ChatGPT に貼るのと同じ）。台本・サムネ案・一言とまとめはツールの AI（画面と同じ）。
//   ② の完了を3つに分けたのは、AI を続けて3回呼ぶと1回の呼び出しが長くなる（dot の待ち時間を超える）ため。
// ・プロンプトを出したら、その結果を書き戻すまで次のプロンプトは出さない（作業の botFlow の awaiting）。
// ・保存は画面と同じ形（doc = { state, video, audio }）。人は米国版の ⚙設定 → サーバー保存の一覧 → chatgpt-dot →「読み込む」で続きから使える。
//   ⚙設定（載せる銘柄の決まり・天気の幅・固定のハッシュタグ・ドル円とビットコインの取り方）は、人が画面で保存したもの（us/settings.json。humanUsSettings）。無ければ初期値。
//   テキストモデル・一言とまとめのモデルは、人が東証版の ⚙設定で保存したもの（humanSettings）に合わせる。
// ============================================================
import ssg from "../../assets/ssg-core.js";
import UsCore from "../../assets/us-core.js";
import { onRequestGet as usSourcesApi } from "../api/us-sources.js";
import { onRequestGet as calendarApi } from "../api/market-calendar.js";
import { onRequestPost as analyzeApi } from "../api/analyze.js";
import { putUsState } from "../api/us-state.js";
import { humanSettings, loadDict, Stop } from "./bot-ops.js";
import { scoped, ownerList } from "./store.js";
import { BOT_ACCOUNTS } from "./acl.js";

const MAX_TEXT = 200000;
export const US_BUTTONS = {
  FETCH: "米国版 ① データ取得",
  COLLECT: "米国版 📋 AI収集プロンプト",
  PASTE: "米国版 📋 貼付（AIのレポート）",
  CK: "米国版 ✅ CK",
  REC_CK: "米国版 📝 記録（CKの結果）",
  FCCK: "米国版 🔍 FCCK",
  REC_FCCK: "米国版 📝 記録（FCCKの結果）",
  FIX: "米国版 🔧 修正",
  CANCEL_FC: "米国版 ↩ FC を取り消す",   // 終わった FC のあとに始めた CK・FCCK・修正を取り消し、終わった時点に戻す（2026-12-14 すみぽん）
  FINISH: "米国版 ② ファクトチェック完了",
  SNS: "米国版 サムネ案の再生成",
  SCREEN: "米国版 一言・まとめを AI で作る",
  SCRIPT_PUT: "米国版 📥 台本の書き戻し",   // dot が直した台本を置く（2026-12-13 すみぽん。ChatGPT の確認「修正した本文を保存する入口がない」）
};
const B = US_BUTTONS;
export const isUsButton = (name) => /^米国版 /.test(String(name || ""));

// assets/us-core.js をサーバーで使う（作業はこの呼び出しの state、⚙設定は人が米国版の ⚙設定で保存したもの（無ければ初期値）、社名は作業に入れた names）
function coreOf(doc, dict, set) {
  const C = UsCore.make({ state: () => doc.state, settings: () => Object.assign({}, C.US_DEFAULT_SET, set || {}), names: () => doc.state.names || {}, dict: () => dict, core: ssg });
  return C;
}

// 人が米国版の ⚙設定で保存したもの（/api/us-state?settings=1 の us/settings.json）。人のアカウントの中でいちばん新しいもの。無ければ null
// （2026-12-12 すみぽん「設定タブの内容とかって、APIだと既定値になってない？設定の方を呼んでくれないと困る」）
export async function humanUsSettings(env) {
  if (!env || !env.STATE) return null;
  let best = null;
  for (const owner of await ownerList(env.STATE)) {
    if (BOT_ACCOUNTS.includes(owner)) continue;
    const o = await scoped(env.STATE, owner).get("us/settings.json");
    if (!o) continue;
    const s = await o.json().catch(() => null);
    if (s && s.settings && (!best || String(s.updatedAt || "") > String(best.updatedAt || ""))) best = s;
  }
  return best ? best.settings : null;
}

export async function readUsDay(bucket, date) {
  const o = await bucket.get(`us/${date}/state.json`);
  if (!o) return { rev: 0, doc: null, updatedAt: null };
  const s = await o.json();
  return { rev: Number(s.rev) || 0, doc: s.doc || null, updatedAt: s.updatedAt || null };
}

async function apiJson(fn, ctx, path) {
  const res = await fn({ request: new Request(new URL(path, ctx.origin)), env: ctx.env });
  return res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
}
async function calendar(ctx) {
  const c = await apiJson(calendarApi, ctx, "/api/market-calendar");
  return c && c.ok && c.jp && c.us ? { fetchedAt: c.fetchedAt, until: c.until, jp: c.jp, us: c.us, sources: c.sources, errors: c.errors || [] } : null;
}
// いま取引が終わっている直近の米国の取引日（画面の usNowTarget と同じ決め方。16:00（ニューヨーク）の引けの前は前の日）
export function usLatestDay(cal, nowMs) {
  const C = UsCore.make({ state: () => ({ cal }), settings: () => ({}), names: () => ({}), core: ssg });
  const t = C.usLocal(nowMs || Date.now(), "America/New_York");
  let d = t.date;
  if (!(C.usNyDay(d) && t.min >= C.usNyCloseMin(d))) d = C.usAddDays(d, -1);   // 短縮取引の日は 13:00
  for (let i = 0; i < 10 && !C.usNyDay(d); i++) d = C.usAddDays(d, -1);
  return d;
}
export async function usToday(ctx) {
  const cal = await calendar(ctx);
  return { date: usLatestDay(cal, ctx.nowMs), cal };
}
async function callAnalyze(ctx, body) {
  const req = new Request(new URL("/api/analyze", ctx.origin), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const res = await analyzeApi({ request: req, env: ctx.env });
  const d = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!d.ok) throw new Stop(502, `AI で作れませんでした：${d.error || `HTTP ${res.status}`}`);
  return d;
}

function flowOf(doc) {
  const f = (doc && doc.botFlow) || {};
  return { awaiting: f.awaiting || null, log: Array.isArray(f.log) ? f.log : [], counts: Object.assign({ ck: 0, fcck: 0, fix: 0 }, f.counts || {}), finished: f.finished || null };
}
// 記録のうち、「↩ FC を取り消す」で取り消した分（keep より後ろ）を除いたもの（記録そのものは消さずに残す。2026-12-14）
function effLog(flow) {
  let eff = [];
  for (const x of flow.log) { if (x.button === B.CANCEL_FC) eff = eff.slice(0, x.keep); else eff.push(x); }
  return eff;
}
const lastOf = (flow, buttons) => [...effLog(flow)].reverse().find((x) => buttons.includes(x.button));
// FC が終わっているか（東証版の dot と同じ）：最後の記録が「指摘ゼロの FCCK」か、「🔧 修正」の結果の貼付
function fcDone(flow) { return doneOf(effLog(flow)); }
function doneOf(log) {
  const last = [...log].reverse().find((x) => [B.REC_CK, B.REC_FCCK, B.PASTE].includes(x.button));
  if (!last) return false;
  if (last.button === B.REC_FCCK) return last.noIssues === true;
  const i = log.lastIndexOf(last);
  return last.button === B.PASTE && i > 0 && log[i - 1].button === B.FIX;
}
export function usFlowSummary(doc) {
  const f = flowOf(doc);
  const last = f.log[f.log.length - 1] || null;
  const st = (doc && doc.state) || {}, v = (doc && doc.video) || null;
  return { awaiting: f.awaiting, counts: f.counts, fcDone: fcDone(f), finished: f.finished,
    has: { data: !!st.data, report: !!st.report, script: !!st.script, sns: !!st.snsThumb, video: !!(v && v.data), screen: !!(v && v.data && v.data.summary && !v.data.summary.auto) },
    last: last && { at: last.at, button: last.button, round: last.round, noIssues: last.noIssues }, steps: f.log.length };
}
// 動画の場面ごとの台本（読み上げの文）
const SCENE_NAMES = { cover: "オープニング", index: "米国指数", usOthers: "その他の株価指数", usAssets: "為替・国債・コモディティ", news: "ニュース", usStocks: "個別株", usEarnings1: "決算", summary: "まとめ" };
export function usScenesOf(video) {
  const n = (video && video.settings && video.settings.narration) || {};
  return Object.keys(SCENE_NAMES).filter((k) => n[k]).map((k) => ({ scene: SCENE_NAMES[k], text: n[k].text }));
}

// ボタンを1つ押す。ctx = { env, origin, bucket, date, nowMs, dev }、req = { button, text, noIssues, baseRev, fx, btc }。戻り値 { status, body }
// fx・btc は「米国版 ① データ取得」だけ：ドル円・ビットコインを "close"（米国の取引終了時点。省略時）か "latest"（取った時点の最新）
export async function usPress(ctx, req) {
  const { bucket, date } = ctx;
  const cur = await readUsDay(bucket, date);
  if (Number(req.baseRev) !== cur.rev) throw new Stop(409, `版が変わっています（いま ${cur.rev}、送られたのは ${req.baseRev}）。上書きせずに止めました`, { conflict: true, rev: cur.rev });
  // 押せるのは、取引が終わっている直近の米国の取引日の作業だけ
  const today = await usToday(ctx);
  if (date !== today.date && !ctx.dev) throw new Stop(403, `米国版で押せるのは、取引が終わっている直近の米国の取引日（${today.date}）の作業だけです`, { usDate: today.date });
  const doc = Object.assign({ state: null, video: null, audio: {} }, cur.doc || {});
  doc.state = Object.assign({ data: null, report: "", script: "", snsThumb: "", snsX: "", step: "1" }, doc.state || {});
  const flow = flowOf(doc);
  const now = new Date(ctx.nowMs || Date.now()).toISOString();
  const text = typeof req.text === "string" ? req.text : "";
  const needText = () => { if (!text.trim() || text.length > MAX_TEXT) throw new Stop(400, "text（書き戻す内容）が空か長すぎます"); };
  const notAwaiting = () => { if (flow.awaiting) throw new Stop(409, `先に「${flow.awaiting}」で、出したプロンプトの結果を書き戻してください`, { awaiting: flow.awaiting }); };
  const expect = (b) => { if (flow.awaiting !== b) throw new Stop(409, flow.awaiting ? `いま書き戻すのは「${flow.awaiting}」です` : `「${b}」の前に、そのプロンプトを出すボタンを押してください`, { awaiting: flow.awaiting }); };
  const needData = () => { if (!doc.state.data) throw new Stop(409, `先に「${B.FETCH}」をしてください`); };
  const log = (o) => flow.log.push(Object.assign({ at: now, button: req.button }, o));
  const dict = await loadDict(ctx.env, ctx.origin).catch(() => undefined);
  const us = await humanUsSettings(ctx.env).catch(() => null) || {};
  const C = coreOf(doc, dict, us);
  // 読み取ったレポート（画面の US.parsed と同じ。保存はしない。画面も開いたときに読み直す）
  const setReport = (t) => { t = C.usUnentAmp(t); doc.state.report = t; doc.state.parsed = String(t || "").trim() ? C.usParseReport(t) : null; };
  setReport(doc.state.report);
  const parsed = () => doc.state.parsed;
  const hs = await humanSettings(ctx.env).catch(() => null) || {};
  const textModels = () => ssg.ssgModelChain("high", hs.autoModelOverride || "");
  let out = {}, mark = "", allowShrink = false;

  switch (req.button) {
    case B.FETCH: {
      if (flow.awaiting) throw new Stop(409, `プロンプトの結果の書き戻し（${flow.awaiting}）の途中なので、取り直しません`, { awaiting: flow.awaiting });
      // 対象日をサーバー（S&P500 の日足）に確かめる。直近の日と違えば取らない（値上がり・値下がりの一覧と時間外は「今」の値しか取れないため）
      const tg = await apiJson(usSourcesApi, ctx, `/api/us-sources?part=target&date=${date}`);
      if (!tg.targetDate) throw new Stop(502, tg.error || "対象日を確かめられませんでした");
      if (tg.targetDate !== date || (tg.latestDate || tg.targetDate) !== date) throw new Stop(409, `取れる対象日は ${tg.latestDate || tg.targetDate} で、${date} ではありません（取得しません）`, { targetDate: tg.targetDate, latestDate: tg.latestDate });
      // ドル円・ビットコインの値（2026-12-12 すみぽん「dot の API では引数で」）：fx・btc に "close"（米国の取引終了時点）か "latest"（取った時点の最新）。省略すると人の ⚙設定
      for (const k of ["fx", "btc"]) if (req[k] !== undefined && !["close", "latest"].includes(req[k])) throw new Stop(400, `${k} は "close"（米国の取引終了時点）か "latest"（取った時点の最新）です`);
      // 省略したときは、人が ⚙設定（① の下の選択）で選んだもの
      const s = Object.assign({}, C.US_DEFAULT_SET, us, req.fx ? { fxBasis: req.fx } : {}, req.btc ? { btcBasis: req.btc } : {});
      const latest = [s.fxBasis === "latest" && "usdjpy", s.btcBasis === "latest" && "btc"].filter(Boolean);
      const must = String(s.must || "").split(/[\s,、]+/).filter(Boolean).join(",");
      const q = (o) => new URLSearchParams(Object.assign({ date }, o)).toString();
      const [m, e, v] = await Promise.all([
        apiJson(usSourcesApi, ctx, "/api/us-sources?" + q({ part: "markets", latest: latest.join(",") })),
        apiJson(usSourcesApi, ctx, "/api/us-sources?" + q({ part: "earnings", must, mcap: s.mcap, max: s.max, eu: s.eu, ed: s.ed, su: s.su, sd: s.sd })),
        apiJson(usSourcesApi, ctx, "/api/us-sources?" + q({ part: "movers", mcap: s.moversCap })),
      ]);
      const err = [m, e, v].filter((x) => !x.ok).map((x) => x.error).filter(Boolean);
      if (!m.markets && !e.earnings) throw new Stop(502, err.join(" / ") || "取得できませんでした（保存していません）");
      const got = [...new Set([m.markets && m.targetDate, e.earnings && e.targetDate].filter(Boolean))];
      if (got.length !== 1 || got[0] !== date) throw new Stop(409, `取れたのは ${got.join("・") || "日付不明"} のデータで、対象日 ${date} と違うので使いません（保存していません）`);
      doc.state.data = { fetchedAt: now, targetDate: date, prevDate: m.prevDate || e.prevDate, markets: m.markets || null, earnings: e.earnings || null, movers: v.movers || null };
      if (today.cal) doc.state.cal = today.cal;
      // 日本語の社名（株探の米国株。画面の usFetchNames と同じ銘柄）。人が読み込むと画面の社名の控えにも入る
      const d = doc.state.data, mv = d.movers || {};
      const all = [...((d.earnings && d.earnings.rows) || []).map((r) => r.symbol), ...(mv.gainers || []).slice(0, 15).map((x) => x.symbol), ...(mv.losers || []).slice(0, 15).map((x) => x.symbol), ...(mv.actives || []).slice(0, 15).map((x) => x.symbol)];
      const need = [...new Set(all.map((x) => String(x || "").toUpperCase()))].filter(Boolean);
      const names = Object.assign({}, doc.state.names || {});
      for (let i = 0; i < need.length; i += 40) {
        const r = await apiJson(usSourcesApi, ctx, "/api/us-sources?part=names&symbols=" + encodeURIComponent(need.slice(i, i + 40).join(","))).catch(() => ({}));
        Object.assign(names, (r && r.names) || {});
      }
      doc.state.names = names;
      doc.state.step = "1";
      mark = "fetch"; allowShrink = true;
      const stale = ((m.markets || {}).markets || []).filter((r) => r.date && r.date !== date).map((r) => `${r.name}は ${r.date} の値`);
      const warnings = [...err, ...stale, ...((m.markets || {}).errors || []), ...((e.earnings || {}).errors || []), ...((v.movers || {}).errors || [])];
      log({ kind: "fetch", warnings: warnings.length });
      const fut = d.markets && d.markets.nikkeiFutures;
      out = {
        targetDate: date, prevDate: d.prevDate, fetchedAt: now, warnings,
        basis: { fx: s.fxBasis, btc: s.btcBasis },
        // time・prevTime は実際に使った5分足の終わりの時刻（日本時間）。shifted／prevShifted は引け（closeTime・prevCloseTime）ちょうどの足が無く、前後1時間の一番近い足を使った印（スライドではそのカードの左下に年月日時刻）。
        // 前後1時間にも足が無い指標は error で、スライドに出さない（shown: false。取得は止めない。2026-12-14）
        markets: ((d.markets || {}).markets || []).map((r) => ({ name: r.name, value: r.value, pct: r.pct, fixed: r.error ? undefined : C.usFixed(r.key), asOf: r.asOf || undefined, time: r.time || undefined,
          prevTime: r.prevTime || undefined, closeTime: r.closeTime || undefined, prevCloseTime: r.prevCloseTime || undefined, shifted: r.shifted || undefined, prevShifted: r.prevShifted || undefined,
          source: r.source || undefined, note: r.note || undefined, shown: !r.error, error: r.error || undefined })),
        futures: fut ? { source: fut.source, value: fut.value, change: C.usFut(fut).chg, pct: C.usFut(fut).pct, base: C.usFut(fut).base, baseLabel: C.usFut(fut).label, time: fut.time, fixed: C.usFixed("futures") } : null,
        earnings: C.usPickedEarn().map((r) => ({ symbol: r.symbol, name: C.usNoClass(r.nameJa || r.name), timing: C.usHourJa(r), dayPct: r.dayPct, afterPct: r.afterPct })),
        newsCandidates: C.usNewsCandidates().map((x) => ({ symbol: x.symbol, name: C.usJa(x.symbol, x.name), pct: x.pct, after: x.after })),
        next: B.COLLECT,
      };
      break;
    }
    case B.COLLECT: {
      notAwaiting(); needData();
      out = { prompt: C.usCollectPrompt(), next: B.PASTE };
      flow.awaiting = B.PASTE; doc.state.step = "2";
      log({ kind: "prompt" });
      break;
    }
    case B.PASTE: {
      expect(B.PASTE); needText(); needData();
      const p = C.usParseReport(text);
      if (!p) throw new Stop(400, "JSON として読めません。AI 収集プロンプトの【出力】の形の JSON をそのまま送ってください（保存していません）");
      setReport(text);
      flow.awaiting = null; doc.state.step = "2";
      // 画面の ② に出す知らせと同じ（使わない銘柄・コメントが無い決算銘柄など）
      const rows = C.usShownEarn(), dropped = C.usDroppedEarn();
      const picked = new Set([...rows, ...dropped].map((r) => r.symbol));
      const cands = new Set(C.usNewsCandidates().map((c) => c.symbol));
      const up = (x) => String((x && x.symbol) || "").toUpperCase().trim();
      const notes = [];
      const noCmt = rows.filter((r) => !r.comment).map((r) => r.symbol);
      const extraE = p.earnings.map(up).filter((x) => x && !picked.has(x));
      const extraN = p.stockNews.map(up).filter((x) => x && !cands.has(x));
      if (noCmt.length) notes.push(`コメントが無い決算銘柄：${noCmt.join("・")}`);
      if (extraE.length) notes.push(`決算一覧に無いので使わない銘柄（決算）：${extraE.join("・")}`);
      if (extraN.length) notes.push(`個別株ニュースの候補に無いので使わない銘柄：${extraN.join("・")}`);
      if (p.stockNews.length > 5) notes.push(`個別株が ${p.stockNews.length} 件あります（先頭の5件を使います）`);
      log({ kind: "result", chars: text.length });
      out = { chars: text.length, marketNews: p.marketNews.length, stocks: C.usStockItems().map((x) => x.symbol), earnings: rows.map((r) => r.symbol), notes, next: B.CK };
      break;
    }
    case B.CK: {
      notAwaiting(); needData();
      if (!String(doc.state.report || "").trim()) throw new Stop(409, `レポートがまだありません（先に「${B.COLLECT}」→「${B.PASTE}」）`);
      flow.counts.ck += 1;
      out = { prompt: C.usFactCheckPrompt(doc.state.report), next: B.REC_CK, round: flow.counts.ck };
      flow.awaiting = B.REC_CK;
      log({ kind: "prompt", round: flow.counts.ck });
      break;
    }
    case B.REC_CK: case B.REC_FCCK: {
      expect(req.button); needText();
      const isCk = req.button === B.REC_CK;
      if (!isCk) flow.counts.fcck += 1;
      log({ kind: "result", round: flow.counts.ck, noIssues: req.noIssues === true, text: text.slice(0, 20000), chars: text.length });
      flow.awaiting = null;
      out = { round: flow.counts.ck, noIssues: req.noIssues === true, next: isCk ? B.FCCK : (req.noIssues === true ? B.FINISH : B.FIX) };
      break;
    }
    case B.FCCK: {
      notAwaiting();
      const last = lastOf(flow, [B.REC_CK, B.REC_FCCK, B.PASTE]);
      if (!last || last.button === B.PASTE) throw new Stop(409, `先に「${B.CK}」を出して、その結果を「${B.REC_CK}」で書き戻してください`);
      out = { prompt: ssg.AP_VERIFY_PROMPT, next: B.REC_FCCK, round: flow.counts.ck };
      flow.awaiting = B.REC_FCCK;
      log({ kind: "prompt", round: flow.counts.ck });
      break;
    }
    case B.FIX: {
      notAwaiting();
      const last = lastOf(flow, [B.REC_CK, B.REC_FCCK, B.PASTE]);
      if (!last || last.button !== B.REC_FCCK) throw new Stop(409, `修正は FCCK を通してから（「${B.FCCK}」→「${B.REC_FCCK}」のあと）にしてください`);
      flow.counts.fix += 1;
      out = { prompt: ssg.AP_FIX_PROMPT, next: B.PASTE, round: flow.counts.ck, note: "修正したレポートは、AI 収集プロンプトの【出力】の形の JSON 全体で書き戻してください" };
      flow.awaiting = B.PASTE;
      log({ kind: "prompt", round: flow.counts.ck });
      break;
    }
    case B.CANCEL_FC: {
      // 終わった FC（指摘ゼロの FCCK か、修正の貼付）のあとに始めた CK・FCCK・修正を取り消して、終わった時点に戻す（2026-12-14 すみぽん）。
      // そのあとにレポートの貼付が無いとき（＝素材が変わっていないとき）だけ。取り消した記録は消さずに残し、回数もそのまま
      const eff = effLog(flow);
      if (!flow.awaiting && doneOf(eff)) throw new Stop(409, "FC は終わっています（取り消すものがありません）", { done: true });
      let keep = -1;
      for (let k = eff.length; k > 0; k--) if ([B.REC_FCCK, B.PASTE].includes(eff[k - 1].button) && doneOf(eff.slice(0, k))) { keep = k; break; }
      if (keep < 0) throw new Stop(409, "前に FC が終わった記録がありません（取り消して戻る先がありません）");
      const after = eff.slice(keep);
      if (after.some((x) => x.button === B.PASTE)) throw new Stop(409, `FC が終わったあとに「${B.PASTE}」でレポートを書き換えているので、取り消せません`);
      const back = eff[keep - 1];
      const dropped = after.filter((x) => [B.CK, B.REC_CK, B.FCCK, B.REC_FCCK, B.FIX].includes(x.button));
      flow.awaiting = null;
      log({ kind: "cancel", keep, dropped: dropped.length, back: back.at });
      out = { back: { at: back.at, button: back.button, noIssues: back.noIssues }, dropped: dropped.map((x) => ({ at: x.at, button: x.button })), done: true, next: B.FINISH };
      break;
    }
    case B.FINISH: {
      // 画面の「② ファクトチェック完了」の 1/4・2/4：台本（ツールの AI）→ 動画のデータ。サムネ案・X投稿文と一言・まとめは次の2つのボタンで
      notAwaiting(); needData();
      if (!parsed()) throw new Stop(409, `レポート（JSON）がまだありません（先に「${B.PASTE}」）`);
      if (!fcDone(flow)) throw new Stop(409, `FC が終わっていません（指摘ゼロの「${B.REC_FCCK}」か、「${B.FIX}」の結果の貼付が最後でない）`);
      const d = await callAnalyze(ctx, { prompt: C.usScriptPrompt(), resources: C.usResources(), temperature: 0.3, models: textModels() });
      doc.state.script = C.usStripBlank(C.usUnent(d.text).trim());
      doc.video = C.usVidNext(doc.video, now);
      doc.state.step = "v";
      flow.finished = { at: now, model: d.model };
      log({ kind: "finish", model: d.model });
      out = { script: doc.state.script, chars: C.usScriptChars(), model: d.model, fellBack: !!d.fellBack, scenes: usScenesOf(doc.video), next: `${B.SNS} → ${B.SCREEN}` };
      break;
    }
    case B.SNS: {
      notAwaiting(); needData();
      if (!parsed()) throw new Stop(409, `レポート（JSON）がまだありません（先に「${B.PASTE}」）`);
      const d = await callAnalyze(ctx, { prompt: C.US_SNS_PROMPT, resources: C.usResources(), temperature: 0.3, models: textModels() });
      const r = C.usSnsFromAnswer(C.usUnent(d.text));
      doc.state.snsThumb = r.thumb; doc.state.snsX = r.x;
      // サムネ案を作り直したら、選ぶ案はおすすめに戻す（画面と同じ）
      if (doc.video && doc.video.thumbPick) { doc.video = Object.assign({}, doc.video); delete doc.video.thumbPick; }
      log({ kind: "sns", model: d.model });
      out = { thumb: r.thumb, x: r.x, model: d.model, fellBack: !!d.fellBack, warning: r.q ? undefined : "締めの問いが見つかりません", next: B.SCREEN };
      break;
    }
    case B.SCREEN: {
      notAwaiting(); needData();
      if (!doc.state.script) throw new Stop(409, `先に「${B.FINISH}」で台本と動画のデータを作ってください`);
      if (!doc.video || !doc.video.data) doc.video = C.usVidNext(doc.video, now);
      const models = ssg.ssgScreenModelChain(hs.vidScreenModel || "", hs.autoModelOverride || "");
      // AI の答えが JSON の形で読めなかったときは、もう一度だけ頼み直す（東証版の dot と同じ）
      let sc = null, aiError = null, model = "";
      for (let i = 0; i < 2 && !sc; i++) {
        const d = await callAnalyze(ctx, { prompt: C.US_SCREEN_PROMPT, resources: C.usScreenResources(), temperature: 0.3, models, json: true });
        try { sc = C.usUnentDeep(C.usParseScreenText(d.text)); model = d.model; aiError = null; } catch (e) { aiError = String(e.message || e); }
      }
      if (!sc) throw new Stop(502, `一言・まとめを作れませんでした：${aiError}`);
      doc.video = C.usApplyScreen(doc.video, sc);
      log({ kind: "screen", model });
      out = { headline: doc.video.data.headline, summary: doc.video.data.summary, model, next: "（ここまで。読み上げの音声・動画の書き出しは人が画面で）" };
      break;
    }
    case B.SCRIPT_PUT: {
      // 直した台本の全文（区切りの行 [オープニング] などを含む）を置き、動画の場面ごとの台本を作り直す（画面で台本を書き換えたのと同じ。
      // 文が変わった場面は音声の作り直しが要る。一言・まとめは変えないので、合わなくなったら「一言・まとめを AI で作る」を押し直す）
      notAwaiting(); needData(); needText();
      if (!doc.state.script) throw new Stop(409, `先に「${B.FINISH}」で台本を作ってください`);
      const before = C.usScriptSections();
      const next = C.usStripBlank(C.usUnent(text).trim());
      doc.state.script = next;
      const after = C.usScriptSections();
      if (!Object.keys(after).length) throw new Stop(400, "台本の区切りの行（[オープニング] など）が見つかりません。区切りの行も含めた全文で書き戻してください（保存していません）");
      const missing = Object.keys(before).filter((k) => !(k in after));
      const changed = Object.keys(after).filter((k) => before[k] !== after[k]);
      doc.video = C.usVidNext(doc.video, now);
      log({ kind: "script", changed });
      out = { chars: C.usScriptChars(), changed, missing: missing.length ? missing : undefined, warning: missing.length ? `前の台本にあった区切りが無くなっています：${missing.join("・")}` : undefined, scenes: usScenesOf(doc.video), next: `（必要なら）${B.SCREEN}` };
      break;
    }
    default:
      throw new Stop(404, `「${req.button}」は dot の入口ではまだ押せません`);
  }

  doc.botFlow = flow;
  delete doc.state.parsed;
  const r = await putUsState(bucket, date, { doc, baseRev: cur.rev, mark, allowShrink });
  if (r.status !== 200) return { status: r.status, body: Object.assign({ error: "保存できませんでした" }, r.body) };
  return { status: 200, body: Object.assign({ ok: true, market: "us", date, button: req.button, rev: r.body.rev, updatedAt: r.body.updatedAt, awaiting: flow.awaiting, counts: flow.counts }, out) };
}
