// ============================================================
// dot の「ボタンを押す」（POST /api/bot/press。2026-12-03）
// 画面のボタンと同じ名前・同じ処理（assets/ssg-core.js）で、dot の保存（chatgpt-dot）のその日の作業を進める。
// ・プロンプトのボタンは、いまの保存の中身から組み立てた全文を返す（画面のコピーと同じ文）。
// ・貼付のボタンは、その欄に書いて保存する。
// ・組（group）：fc＝② ファクトチェック、script＝①台本、rest＝②サムネ/X・③スライド文章。①台本は ② の FC が終わってから（指摘ゼロの FCCK か、修正の貼付。2026-12-05）、②③ は ①台本のあと、ChatGPT完了は3つとも終わってから。
// ・順番：プロンプトを出したら、その結果を書き戻すまで次のプロンプトは出さない（ssg_botFlow の awaiting）。
//   CK・FCCK の結果は画面に欄が無いので「📝 記録（CKの結果）」「📝 記録（FCCKの結果）」で残す（ssg_botFlow の log）。
// ・保存は画面と同じ形（ssg_<欄の id>）。人は画面の「読み込む」でそのまま続きから使える。
// ============================================================
import core from "../../assets/ssg-core.js";
import { onRequest as fetchSourcesApi } from "../api/fetch-sources.js";
import { putManifest } from "../api/state.js";
import { onRequestPost as analyzeApi } from "../api/analyze.js";
import { onRequestGet as indexHistoryApi } from "../api/index-history.js";
import { scoped, ownerList } from "./store.js";
import { BOT_ACCOUNTS } from "./acl.js";

const PREFIX = "ssg_";
const DBS = ["ssg-images", "kessan-viz-audio", "ssg-bgm"];
const FLOW = PREFIX + "botFlow";
const MAX_TEXT = 200000;

export const BUTTONS = {
  FETCH: "① データ取得",
  ANALYSIS: "📋 ChatGPT分析プロンプト",
  PASTE_FC: "📋 貼付（ファクトチェックのレポート）",
  MAKE: "📋 作成",                       // ChatGPTで手動 の ①台本・②③（group で分ける）
  PASTE_SCRIPT: "📥 貼付（①台本）",
  PASTE_REST: "📥 貼付（②③）",
  CK: "✅ CK",
  REC_CK: "📝 記録（CKの結果）",
  FCCK: "🔍 FCCK",
  REC_FCCK: "📝 記録（FCCKの結果）",
  FIX: "🔧 修正",
  CANCEL_FC: "↩ FC を取り消す",          // 終わった FC のあとに始めた CK・FCCK・修正を取り消し、終わった時点に戻す（2026-12-14 すみぽん）
  FINISH: "② ChatGPT完了（次へ）",
  NEWS_IMG: "📋 ニュース画像",
  READINGS_SAVE: "🔤 読み替えの登録",          // 表に足すだけ（台本は変えない。2026-12-07 すみぽん）
  READINGS: "🔤 読み替え（台本）",             // 登録してある表を台本に当てる（表は変えない）
  SCREEN_AI: "一言・まとめを AI で作る",
  NEWS_IMG_PUT: "🖼 ニュース画像を添付",
};
const B = BUTTONS;
// 往復の組：fc＝② ファクトチェック、script＝①台本、rest＝②サムネ/X・③スライド文章（画面の「ChatGPTで手動」）
export const GROUPS = { fc: "② ファクトチェック", script: "①台本", rest: "②サムネ/X・③スライド文章" };
const PASTE_OF = { fc: B.PASTE_FC, script: B.PASTE_SCRIPT, rest: B.PASTE_REST };
const GROUP_OF_PASTE = { [B.PASTE_FC]: "fc", [B.PASTE_SCRIPT]: "script", [B.PASTE_REST]: "rest" };
// ⚙設定の欄（画面では日をまたいで残る）。dot の新しい日は、前の日の dot の保存から引き継ぐ
const SETTING_IDS = ["autoFixedHashtags", "autoReadings", "vThumbFrom2", "autoModelOverride", "vidScreenModel", "autoTtsVoice", "autoTtsModel", "autoTtsClarity", "autoTtsGap", "autoTtsFormat"];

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
export async function loadDict(env, origin) {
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

const emptyCounts = () => ({ ck: 0, fcck: 0, fix: 0 });
function flowOf(ls) {
  let f = {};
  try { f = JSON.parse(ls[FLOW] || "{}") || {}; } catch (e) { f = {}; }
  const counts = f.counts || {};
  // 前の形（回数が上に直接ある＝② だけ）からの引き継ぎ
  if (!f.counts && (f.ck || f.fcck || f.fix)) counts.fc = { ck: f.ck || 0, fcck: f.fcck || 0, fix: f.fix || 0 };
  for (const g of Object.keys(GROUPS)) counts[g] = Object.assign(emptyCounts(), counts[g] || {});
  return { awaiting: f.awaiting || null, group: f.group || null, log: Array.isArray(f.log) ? f.log : [], counts, finished: f.finished || null };
}
// その組の記録。「↩ FC を取り消す」より前の、取り消した分（keep より後ろ）は入れない（記録そのものは消さずに残す。2026-12-14）
const inGroup = (flow, g) => {
  let eff = [];
  for (const x of flow.log) {
    if ((x.group || "fc") !== g) continue;
    if (x.button === B.CANCEL_FC) eff = eff.slice(0, x.keep); else eff.push(x);
  }
  return eff;
};
const lastOf = (flow, g, buttons) => [...inGroup(flow, g)].reverse().find((x) => buttons.includes(x.button));
// その組の FC が終わっているか。次のどちらか（最後の記録で見る）
// ・指摘ゼロの FCCK の記録
// ・「🔧 修正」の結果の貼付（2026-12-05 すみぽん：修正のあと FC をもう1回するかは、FC を繰り返す側＝dot が決める）
function groupDone(flow, g) { return doneOf(inGroup(flow, g), g); }
function doneOf(log, g) {
  const i = log.map((x) => x.button).lastIndexOf(PASTE_OF[g]);
  const last = [...log].reverse().find((x) => [B.REC_CK, B.REC_FCCK, PASTE_OF[g]].includes(x.button));
  if (!last) return false;
  if (last.button === B.REC_FCCK) return last.noIssues === true;
  // 貼付の直前に出したプロンプトが「🔧 修正」なら、修正の貼付（作成・分析の貼付は FC 前なので終わりではない）
  return last.button === PASTE_OF[g] && i > 0 && log[i - 1].button === B.FIX;
}
function promptVars(date, ls) {
  const v = plainVars(date);
  v.textbox = ls[PREFIX + "autoRankOut"] || "";
  return v;
}
function plainVars(date) { const d = core.ssgDatesOf(date); return core.ssgPromptVars(d.today, d.prevBizDay); }
const slashDate = (date) => date.replace(/-/g, "/");   // 画面の autoTodayStr と同じ形（2026/12/03）
function autostateOf(ls) { try { return JSON.parse(ls[PREFIX + "autostate"] || "null") || {}; } catch (e) { return {}; } }
function videoOf(ls) { try { return JSON.parse(ls[PREFIX + "video"] || "null"); } catch (e) { return null; } }

// 動画のタブの場面ごとの台本（読み上げの文）
const SCENE_NAMES = { cover: "オープニング", index: "指数", contrib: "寄与度", sectors: "業種", rise: "値上がり率", fall: "値下がり率", trading: "売買代金", news: "ニュース", summary: "まとめ" };
export function scenesOf(video) {
  const n = (video && video.settings && video.settings.narration) || {};
  return Object.keys(SCENE_NAMES).filter((k) => n[k]).map((k) => ({ scene: SCENE_NAMES[k], text: n[k].text }));
}

class Stop extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra || {}; } }

// データを取った時刻の確かめ（2026-12-03 すみぽん「基準日が当日であること、データ取得が 15:30 以降であること」）
function fetchCheck(st, date, today) {
  const j = st.fetchedAt ? core.autoJst(st.fetchedAt) : null;
  const dd = st.sources ? core.autoDataDay(st.sources, st.fetchedAt) : null;
  const c = {
    baseDate: date, today, baseIsToday: date === today,
    fetchedAt: j ? `${j.date} ${j.hm}` : null, fetchedToday: !!j && j.date === date, after1530: !!j && j.hm >= core.AUTO_CLOSE_HM,
    dataDay: dd ? dd.day : null, dataTime: dd ? dd.time : null, dataIsToday: !!dd && dd.day === date,
  };
  c.ok = c.baseIsToday && c.fetchedToday && c.after1530 && c.dataIsToday;
  return c;
}
function needFresh(st, date, today) {
  if (!st.sources) throw new Stop(409, "先に「① データ取得」をしてください");
  const c = fetchCheck(st, date, today);
  if (!c.ok) {
    const why = !c.baseIsToday ? `基準日 ${date} が今日 ${today} ではありません`
      : !c.fetchedToday ? `データを取ったのが今日ではありません（${c.fetchedAt}）`
      : !c.after1530 ? `データを取ったのが ${core.AUTO_CLOSE_HM} より前です（${c.fetchedAt}）。${core.AUTO_CLOSE_HM} 以降にもう一度「① データ取得」をしてください`
      : `取れたデータの日（${c.dataDay} ${c.dataTime || ""}）が今日ではありません`;
    throw new Stop(409, why, { check: c });
  }
  return c;
}

// 新しい日を始めるとき、前の日の dot の保存から ⚙設定 の欄を引き継ぐ（画面で日をまたいで残るのと同じ）
async function carrySettings(bucket, date, ls) {
  const r = await bucket.list({ prefix: "m/" });
  const days = (r.objects || []).map((o) => (o.key.match(/^m\/(\d{4}-\d{2}-\d{2})\.json$/) || [])[1]).filter((d) => d && d < date).sort();
  const prev = days.pop();
  if (!prev) return;
  const { ls: pls } = await readDay(bucket, prev);
  for (const id of SETTING_IDS) if (typeof pls[PREFIX + id] === "string" && !(PREFIX + id in ls)) ls[PREFIX + id] = pls[PREFIX + id];
}

const mergeReadings = core.ssgMergeReadings;   // 同じ「元」は新しいほう（assets/ssg-core.js）

// 人が画面の ⚙設定 で選んで保存したもの（2026-12-11 すみぽん「API の完了のモデルが保存済みのモデルを見ていない」「API で読み方登録したのに登録されていない」）。
// dot の保存（u/chatgpt-dot/）とは別のアカウントの保存にあるので、人のアカウントの中でいちばん新しく保存された日の ls から取る。見つからなければ null
export async function humanSettings(env) {
  if (!env || !env.STATE) return null;
  let best = null;
  for (const owner of await ownerList(env.STATE)) {
    if (BOT_ACCOUNTS.includes(owner)) continue;
    const b = scoped(env.STATE, owner);
    const r = await b.list({ prefix: "m/" });
    for (const o of r.objects || []) {
      const d = (o.key.match(/^m\/(\d{4}-\d{2}-\d{2})\.json$/) || [])[1];
      if (d && (!best || o.uploaded > best.uploaded)) best = { b, date: d, uploaded: o.uploaded };
    }
  }
  if (!best) return null;
  const { ls } = await readDay(best.b, best.date);
  const out = {};
  for (const id of SETTING_IDS) if (typeof ls[PREFIX + id] === "string") out[id] = ls[PREFIX + id];
  return out;
}

async function callIndexHistory(ctx, until) {
  const req = new Request(new URL(`/api/index-history?months=${core.VID_HIST_MONTHS}&until=${until}`, ctx.origin));
  const res = await indexHistoryApi({ request: req, env: ctx.env });
  const hist = await res.json();
  if (!hist.ok) throw new Stop(502, hist.error || "指数の推移を取得できませんでした");
  return hist;
}
async function callAnalyze(ctx, body) {
  const req = new Request(new URL("/api/analyze", ctx.origin), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const res = await analyzeApi({ request: req, env: ctx.env });
  return res.json();
}

// dot が送る画像（data URL か base64）。PNG・JPEG・WebP だけ、10MB まで
const MAX_IMAGE = 10 * 1024 * 1024;
function parseImage(v) {
  const s = String(v || "").trim();
  if (!s) throw new Stop(400, "image（画像の base64 か data URL）を付けてください");
  const m = s.match(/^data:([^;,]+);base64,(.*)$/s);
  const b64 = (m ? m[2] : s).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(b64)) throw new Stop(400, "image が base64 になっていません");
  let bin;
  try { bin = atob(b64); } catch (e) { throw new Stop(400, "image を読めませんでした（base64）"); }
  if (bin.length > MAX_IMAGE) throw new Stop(413, `画像が大きすぎます（${Math.round(bin.length / 1048576)}MB。10MB まで）`);
  const head = bin.slice(0, 12);
  const type = head.startsWith("\x89PNG") ? "image/png" : head.startsWith("\xff\xd8\xff") ? "image/jpeg" : (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") ? "image/webp" : "";
  if (!type) throw new Stop(400, "画像は PNG・JPEG・WebP にしてください");
  return { type, ext: type.split("/")[1].replace("jpeg", "jpg"), bytes: bin.length, url: `data:${type};base64,${b64}` };
}

// ボタンを1つ押す。戻り値 { body, status }（body.ok が true なら保存まで済んでいる）
// ctx = { env, origin, bucket, date, today, nowMs }、req = { button, group, text, noIssues, baseRev }
export async function press(ctx, req) {
  const { bucket, date } = ctx;
  const { man, ls } = await readDay(bucket, date);
  const have = man ? Number(man.rev) || 0 : 0;
  if (Number(req.baseRev) !== have) throw new Stop(409, `版が変わっています（いま ${have}、送られたのは ${req.baseRev}）。上書きせずに止めました`, { conflict: true, rev: have });
  if (!man) await carrySettings(bucket, date, ls);
  // ⚙設定は、人が画面で保存したものに合わせる（2026-12-11 モデル。2026-12-12 すみぽん「設定タブの内容とかって、APIだと既定値になってない？設定の方を呼んでくれないと困る」で全部）。
  // 台本の読み替えの表（autoReadings）は ⚙設定ではなく（③動画）、アカウントごとなので合わせない（2026-12-11）
  const hs = await humanSettings(ctx.env).catch(() => null);
  if (hs) for (const id of SETTING_IDS) if (id !== "autoReadings" && id in hs) ls[PREFIX + id] = hs[id];
  const flow = flowOf(ls);
  const now = new Date(ctx.nowMs || Date.now()).toISOString();
  const text = typeof req.text === "string" ? req.text : "";
  const needText = () => { if (!text.trim() || text.length > MAX_TEXT) throw new Stop(400, "text（書き戻す内容）が空か長すぎます"); };
  const notAwaiting = () => {
    if (flow.awaiting) throw new Stop(409, `先に「${flow.awaiting}」${flow.group ? `（${GROUPS[flow.group]}）` : ""}で、出したプロンプトの結果を書き戻してください`, { awaiting: flow.awaiting, group: flow.group });
  };
  const expect = (b, g) => {
    if (flow.awaiting !== b || (flow.group || "fc") !== g) throw new Stop(409, flow.awaiting ? `いま書き戻すのは「${flow.awaiting}」（${GROUPS[flow.group || "fc"]}）です` : `「${b}」（${GROUPS[g]}）の前に、そのプロンプトを出すボタンを押してください`, { awaiting: flow.awaiting, group: flow.group });
  };
  const wait = (b, g) => { flow.awaiting = b; flow.group = g; };
  const st = autostateOf(ls);
  let out = {}, mark = "", step = "";
  const g0 = String(req.group || "");
  // 押したボタンの組。CK・FCCK・修正・記録は group（fc／script／rest）で分ける。無ければ ②（fc）
  const NO_GROUP = [B.FETCH, B.FINISH, B.NEWS_IMG, B.READINGS_SAVE, B.READINGS, B.SCREEN_AI, B.NEWS_IMG_PUT];
  const group = GROUP_OF_PASTE[req.button] || (req.button === B.ANALYSIS ? "fc" : (g0 || "fc"));
  if (!GROUPS[group]) throw new Stop(400, `group は ${Object.keys(GROUPS).join("・")} のどれかです`);
  const log = (o) => flow.log.push(Object.assign({ at: now, button: req.button }, NO_GROUP.includes(req.button) ? {} : { group }, o));
  const cnt = flow.counts[group];
  const val = (id) => String(ls[PREFIX + id] || "").trim();
  let lookup = null;
  const getLookup = async () => (lookup = lookup || lookupOf(await loadDict(ctx.env, ctx.origin)));
  const resOf = (fcReport) => (opts) => core.ssgBuildResources(st.sources, opts, { meigaraTable: st.meigaraTable || "", fcReport, lookup });
  // ①台本・②③ の作成のプロンプト（出力形式の指定なし。CK の「指示」にも使う）
  const manualBase = async (k) => { await getLookup(); return core.ssgManualBase(k, true, plainVars(date), slashDate(date), resOf(ls[PREFIX + "autoFcReport"] || "")); };
  const scriptFull = () => core.autoStripScriptTags(core.ssgScriptJoin(ls[PREFIX + "autoScriptOut"], ls[PREFIX + "autoScriptOut2"])).trim();
  // 冒頭の一言・まとめ（ツールの AI。画面の「一言・まとめを AI で作る」と同じ）。
  // AI の答えが JSON の形で読めなかったときは、もう一度だけ頼み直す（2026-12-03。1回目で崩れることがあったため）
  const screenAi = async (saved) => {
    await getLookup();
    const resources = resOf(ls[PREFIX + "autoFcReport"] || "")().concat([{ label: "台本", text: scriptFull() }, { label: "スライド文章", text: ls[PREFIX + "mainInput"] || "" }]);
    const models = core.ssgScreenModelChain(ls[PREFIX + "vidScreenModel"] || "", ls[PREFIX + "autoModelOverride"] || "");
    let aiError = null, tries = 0;
    for (let i = 0; i < 2; i++) {
      tries = i + 1;
      try {
        const d = await callAnalyze(ctx, { prompt: core.VID_SCREEN_PROMPT, resources, temperature: 0.3, models, json: true });
        if (!d.ok) throw Object.assign(new Error(d.error || "画面の文を作れませんでした"), { noRetry: true });
        const sc = core.ssgParseScreenText(d.text);
        if (sc.headline) saved.data.headline = sc.headline;
        saved.data.summary = sc.summary;
        return { ai: { model: d.model, fellBack: !!d.fellBack, firstModel: models[0], claudeError: d.claudeError || undefined, tries }, aiError: null };
      } catch (e) { aiError = String(e.message || e); if (e.noRetry) break; }
    }
    return { ai: null, aiError, aiTries: tries };
  };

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
      const lk = await getLookup();
      const rank = core.ssgGenAnalysisRank(data.sources);
      const nameRank = core.ssgGenNameRank(data.sources, lk);
      let table = "", rows = [];
      if (nameRank) { const c = core.ssgConvertNames(nameRank, lk); rows = c.rows; table = rows.length ? core.ssgMeigaraTable(rows) : ""; }
      if (rank) ls[PREFIX + "autoRankOut"] = rank;
      if (nameRank) ls[PREFIX + "autoMeigaraIn"] = nameRank;
      if (table) ls[PREFIX + "autoMeigaraOut"] = table;
      const ns = { sources: data.sources, fetchedAt: data.fetchedAt, meigaraTable: table || st.meigaraTable || "", meigaraRows: rows.length ? rows : (st.meigaraRows || []), slideText: st.slideText || "" };
      ls[PREFIX + "autostate"] = JSON.stringify(ns);
      mark = "fetch"; step = "1";
      const errs = (data.sources || []).filter((s) => !s.ok).map((s) => ({ key: s.key, label: s.label, reason: s.reason || s.error || "" }));
      const check = fetchCheck(ns, date, ctx.today);
      log({ ok: okN, err: errs.length, checkOk: check.ok });
      // 画面の取得結果の「📅 12/03 15:52」（各ページに出ていた日時）
      const times = (data.sources || []).map((x) => ({ label: x.label, ok: !!x.ok, date: x.asOf ? x.asOf.date : null, time: x.asOf ? x.asOf.time : null }));
      out = { times, fetchedAt: data.fetchedAt, ok: okN, total: (data.sources || []).length, errors: errs, dataDay: dd, rankChars: rank.length, meigara: rows.length, check,
        next: check.ok ? B.ANALYSIS : `（止める：${!check.after1530 ? `${core.AUTO_CLOSE_HM} より前の取得` : "基準日・データの日が今日ではない"}）` };
      break;
    }
    case B.ANALYSIS: {
      notAwaiting();
      const check = needFresh(st, date, ctx.today);
      out = { prompt: core.ssgReasonPrompt(promptVars(date, ls)), next: B.PASTE_FC, check };
      wait(B.PASTE_FC, "fc"); step = "2";
      log({ kind: "prompt" });
      break;
    }
    case B.MAKE: {
      notAwaiting();
      if (group === "fc") throw new Stop(400, `「${B.MAKE}」は group に script（①台本）か rest（②③）を付けてください`);
      needFresh(st, date, ctx.today);
      const before = group === "script" ? "fc" : "script";
      if (!groupDone(flow, before)) throw new Stop(409, `先に ${GROUPS[before]} の FC を終えてください（指摘ゼロの「${B.REC_FCCK}」か、「${B.FIX}」の結果の貼付）`, { need: before });
      out = { prompt: (await manualBase(group)) + core.AP_CODEBLOCK_NOTE, next: PASTE_OF[group] };
      wait(PASTE_OF[group], group); step = "2";
      log({ kind: "prompt" });
      break;
    }
    case B.PASTE_FC: {
      expect(B.PASTE_FC, "fc"); needText();
      ls[PREFIX + "autoFcReport"] = text;
      flow.awaiting = null; flow.group = null; step = "2";
      log({ kind: "result", chars: text.length });
      out = { chars: text.length, next: B.CK };
      break;
    }
    case B.PASTE_SCRIPT: case B.PASTE_REST: {
      expect(req.button, group); needText();
      // 画面の 📥 貼付 と同じ：コードブロックを外し、同じ後処理を通す
      const { text: t, blocks } = core.autoStripCodeFence(text);
      if (!t.trim()) throw new Stop(400, "回答が空です");
      if (group === "script") {
        const [a, b] = core.ssgScriptFromAnswer(t);
        ls[PREFIX + "autoScriptOut"] = a; ls[PREFIX + "autoScriptOut2"] = b;
        out = { chars: (a + b).length, parts: [a.length, b.length] };
      } else {
        let p;
        try { p = core.autoManualSplitRest(t); } catch (e) { throw new Stop(400, e.message); }
        const dict = await loadDict(ctx.env, ctx.origin);
        const sns = core.ssgSnsFromAnswer(p.sns, [], dict, ls[PREFIX + "autoFixedHashtags"] || "");
        const slide = core.autoApplyRankAbbrev(p.slide);   // ランキングの銘柄名をＨＤ/ＦＧ/Ｇへ確実に変換（APIと同じ）
        ls[PREFIX + "autoSnsThumb"] = sns.thumb; ls[PREFIX + "autoSnsX"] = sns.x;
        ls[PREFIX + "autoSlideText"] = slide; ls[PREFIX + "mainInput"] = slide;
        ls[PREFIX + "autostate"] = JSON.stringify(Object.assign({}, st, { slideText: slide }));
        out = { thumbChars: sns.thumb.length, xChars: sns.x.length, slideChars: slide.length, warning: sns.q ? undefined : "締めの問いが見つかりません" };
      }
      void blocks;
      flow.awaiting = null; flow.group = null; step = "2";
      log({ kind: "result", chars: text.length });
      out.next = B.CK;
      break;
    }
    case B.CK: {
      notAwaiting();
      let prompt;
      if (group === "fc") {
        const report = val("autoFcReport");
        if (!report) throw new Stop(409, "② のレポート欄が空です（先に「📋 ChatGPT分析プロンプト」→「📋 貼付（ファクトチェックのレポート）」）");
        prompt = core.ssgCkPrompt(promptVars(date, ls), report);
      } else {
        const report = group === "script" ? core.ssgScriptJoin(ls[PREFIX + "autoScriptOut"], ls[PREFIX + "autoScriptOut2"]) : core.ssgManualRestReport(val("autoSnsThumb"), val("autoSnsX"), val("autoSlideText"));
        if (group === "script" ? !report : !(val("autoSnsThumb") || val("autoSnsX") || val("autoSlideText"))) throw new Stop(409, `先に ${GROUPS[group]} の回答を「${PASTE_OF[group]}」で書き戻してください`);
        if (!lastOf(flow, group, [PASTE_OF[group]])) throw new Stop(409, `先に ${GROUPS[group]} の回答を「${PASTE_OF[group]}」で書き戻してください`);
        prompt = core.ssgManualCkPrompt(await manualBase(group), String(report).trim());
      }
      cnt.ck += 1;
      out = { prompt, next: B.REC_CK, round: cnt.ck };
      wait(B.REC_CK, group); step = "2";
      log({ kind: "prompt", round: cnt.ck });
      break;
    }
    case B.REC_CK: case B.REC_FCCK: {
      expect(req.button, group); needText();
      const isCk = req.button === B.REC_CK;
      if (!isCk) cnt.fcck += 1;
      log({ kind: "result", round: cnt.ck, noIssues: req.noIssues === true, text: text.slice(0, 20000), chars: text.length });
      flow.awaiting = null; flow.group = null; step = "2";
      const after = group === "fc" ? `${B.MAKE}（script）` : group === "script" ? `${B.MAKE}（rest）` : B.FINISH;
      out = { round: cnt.ck, noIssues: req.noIssues === true, next: isCk ? B.FCCK : (req.noIssues === true ? after : B.FIX) };
      break;
    }
    case B.FCCK: {
      notAwaiting();
      const last = lastOf(flow, group, [B.REC_CK, B.REC_FCCK, PASTE_OF[group]]);
      if (!last || last.button === PASTE_OF[group]) throw new Stop(409, `先に「✅ CK」（${GROUPS[group]}）を出して、その結果を「📝 記録（CKの結果）」で書き戻してください`);
      out = { prompt: core.AP_VERIFY_PROMPT, next: B.REC_FCCK, round: cnt.ck };
      wait(B.REC_FCCK, group); step = "2";
      log({ kind: "prompt", round: cnt.ck });
      break;
    }
    case B.FIX: {
      notAwaiting();
      const last = lastOf(flow, group, [B.REC_CK, B.REC_FCCK, PASTE_OF[group]]);
      if (!last || last.button !== B.REC_FCCK) throw new Stop(409, `修正は FCCK を通してから（「🔍 FCCK」→「📝 記録（FCCKの結果）」のあと）にしてください（${GROUPS[group]}）`);
      cnt.fix += 1;
      out = { prompt: core.AP_FIX_PROMPT, next: PASTE_OF[group], round: cnt.ck };
      wait(PASTE_OF[group], group); step = "2";
      log({ kind: "prompt", round: cnt.ck });
      break;
    }
    case B.CANCEL_FC: {
      // 終わった FC（指摘ゼロの FCCK か、修正の貼付）のあとに始めた CK・FCCK・修正を取り消して、終わった時点に戻す（2026-12-14 すみぽん）。
      // そのあとに貼付が無いとき（＝素材が変わっていないとき）だけ。取り消した記録は消さずに残し、回数もそのまま
      if (flow.awaiting && (flow.group || "fc") !== group) throw new Stop(409, `いまは「${flow.awaiting}」（${GROUPS[flow.group || "fc"]}）の書き戻し待ちです。取り消すのは ${GROUPS[group]} でよいですか（group を確かめてください）`, { awaiting: flow.awaiting, group: flow.group });
      const eff = inGroup(flow, group);
      if (!flow.awaiting && doneOf(eff, group)) throw new Stop(409, `${GROUPS[group]} の FC は終わっています（取り消すものがありません）`, { done: true });
      let keep = -1;
      // 戻る先＝FC が終わった記録（指摘ゼロの FCCK の記録か、修正の貼付）そのものの直後
      for (let k = eff.length; k > 0; k--) if ([B.REC_FCCK, PASTE_OF[group]].includes(eff[k - 1].button) && doneOf(eff.slice(0, k), group)) { keep = k; break; }
      if (keep < 0) throw new Stop(409, `${GROUPS[group]} で、前に FC が終わった記録がありません（取り消して戻る先がありません）`);
      const after = eff.slice(keep);
      if (after.some((x) => x.button === PASTE_OF[group])) throw new Stop(409, `${GROUPS[group]} の FC が終わったあとに「${PASTE_OF[group]}」で素材を書き換えているので、取り消せません`);
      const back = eff[keep - 1];
      const dropped = after.filter((x) => [B.CK, B.REC_CK, B.FCCK, B.REC_FCCK, B.FIX].includes(x.button));
      flow.awaiting = null; flow.group = null; step = "2";
      log({ kind: "cancel", keep, dropped: dropped.length, back: back.at });
      const next = group === "fc" ? `${B.MAKE}（script）` : group === "script" ? `${B.MAKE}（rest）` : B.FINISH;
      out = { back: { at: back.at, button: back.button, noIssues: back.noIssues }, dropped: dropped.map((x) => ({ at: x.at, button: x.button })), done: true, next };
      break;
    }
    case B.FINISH: {
      notAwaiting();
      const missing = [];
      if (!scriptFull()) missing.push("①台本");
      if (!val("autoSnsThumb")) missing.push("②サムネ/X");
      if (!val("autoSlideText")) missing.push("③スライド文章");
      if (missing.length) throw new Stop(409, "まだ書き戻していません：" + missing.join("・"));
      const notDone = Object.keys(GROUPS).filter((g) => !groupDone(flow, g));
      if (notDone.length) throw new Stop(409, `FC が終わっていません（指摘ゼロの FCCK か、修正の貼付が最後でない）：${notDone.map((g) => GROUPS[g]).join("・")}`, { notDone });
      // 全自動版の ChatGPT完了：🎬 動画のデータを作る → 冒頭の一言・まとめ（AI）。画面の autoManualFinish と同じ
      const textS = ls[PREFIX + "mainInput"] || "";
      if (!/\[指数\]/.test(textS)) throw new Stop(409, "スライド文章に [指数] がありません（動画のデータを作れません）");
      const prev = videoOf(ls) || {};
      const months = prev.months || "3";
      const pd = core.parseInput(textS).date;
      const m = String(pd || "").match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
      const vdate = m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : date;
      const histFull = await callIndexHistory(ctx, vdate);
      const raw = core.ssgScriptJoin(ls[PREFIX + "autoScriptOut"], ls[PREFIX + "autoScriptOut2"]);
      const vb = core.ssgVidBuild({ text: textS, months, date: vdate, histFull, raw, prev, builtAt: now });
      const saved = vb.saved;
      const { ai, aiError } = await screenAi(saved);
      ls[PREFIX + "video"] = JSON.stringify(saved);
      flow.finished = { at: now, model: ai && ai.model };
      step = "v";
      log({ kind: "finish", model: ai && ai.model, aiError });
      out = { scenes: scenesOf(saved), video: { date: saved.data.date, noScript: vb.noScript, headline: saved.data.headline, summary: !!saved.data.summary },
        ai, aiError, next: aiError ? `${B.SCREEN_AI}（一言・まとめだけやり直す）→ ${B.NEWS_IMG} → ${B.NEWS_IMG_PUT} → ${B.READINGS_SAVE} → ${B.READINGS}` : `${B.NEWS_IMG} → ${B.NEWS_IMG_PUT} → ${B.READINGS_SAVE} → ${B.READINGS}` };
      break;
    }
    case B.NEWS_IMG: {
      // 画像は dot が自分で作る（ツールには書き戻さない）。プロンプトだけ返す
      const news = val("autoFcReport");
      out = { prompt: core.ssgNewsImagePrompt(ls[PREFIX + "autoFcReport"] || ""), next: B.NEWS_IMG_PUT, warning: news ? undefined : "② のレポート欄が空です（材料なしのプロンプトになります）" };
      log({ kind: "prompt" });
      break;
    }
    case B.SCREEN_AI: {
      // 一言・まとめだけ作り直す（ChatGPT完了で aiError になったとき用。動画のデータはそのまま）
      notAwaiting();
      const saved = videoOf(ls);
      if (!saved || !saved.data) throw new Stop(409, `先に「${B.FINISH}」で動画のデータを作ってください`);
      const { ai, aiError } = await screenAi(saved);
      if (ai) ls[PREFIX + "video"] = JSON.stringify(saved);
      step = "v";
      log({ kind: "screenAi", model: ai && ai.model, aiError });
      out = { ai, aiError, scenes: ai ? scenesOf(saved) : undefined, video: { headline: saved.data.headline, summary: !!saved.data.summary } };
      break;
    }
    case B.NEWS_IMG_PUT: {
      // dot が作ったニュース画像を、dot の保存のニュース画像の欄に入れる（画面の「ニュース画像」の「ファイルを選択」と同じ。2026-12-03 すみぽん）
      // 保存の形は画面と同じ（ssg-images の "news" に { url:data URL, name, date }）。人が「読み込む」と画面のニュース画像に入る
      notAwaiting();
      if (!man) throw new Stop(409, "まだこの日の作業がありません（先に「① データ取得」）");
      const img = parseImage(req.image);
      const name = String(req.imageName || "news_image." + img.ext).replace(/[\\/\u0000-\u001f]/g, "").slice(0, 80) || "news_image." + img.ext;
      const value = { url: img.url, name, date };
      // 中身の名前は画面と同じ作り（"ssg-images\n"+キー+"\n"+中身の目印。目印に date は入れない）
      const part = await hex("ssg-images\n" + JSON.stringify("news") + "\n" + JSON.stringify({ name, url: img.url }));
      await bucket.put(`p/${date}/${part}`, JSON.stringify(value), { httpMetadata: { contentType: "application/json" } });
      const idb = Object.assign(Object.fromEntries(DBS.map((n) => [n, []])), man.idb || {});
      idb["ssg-images"] = (idb["ssg-images"] || []).filter((r) => r && r.key !== "news").concat([{ key: "news", part }]);
      man.idb = idb;
      log({ kind: "image", type: img.type, bytes: img.bytes, name });
      out = { image: { type: img.type, bytes: img.bytes, name }, next: `${B.READINGS_SAVE} → ${B.READINGS}` };
      break;
    }
    case B.READINGS_SAVE: {
      // 読み替えの表に足すだけ。台本（音声①・②と場面ごとの台本）は変えない（2026-12-07 すみぽん「登録と変換の実行は分ける」）
      notAwaiting(); needText();
      const parsed = core.ssgParseReadings(text);
      if (!parsed.rules.length) throw new Stop(400, "読み替えの行を読めませんでした（1行に1つ「元 → 読み」）", { bad: parsed.bad });
      ls[PREFIX + "autoReadings"] = mergeReadings(ls[PREFIX + "autoReadings"], text);
      const table = core.ssgParseReadings(ls[PREFIX + "autoReadings"]).rules;
      log({ kind: "readingsSave", added: parsed.rules.map((x) => ({ from: x.from, to: x.to })) });
      out = { added: parsed.rules.map((x) => ({ from: x.from, to: x.to })), bad: parsed.bad, readings: ls[PREFIX + "autoReadings"], count: table.length, next: B.READINGS };
      break;
    }
    case B.READINGS: {
      // 登録してある表（画面の「台本の読み替え」の表と同じ欄）を台本に当てる。表は変えない。登録は「🔤 読み替えの登録」で
      notAwaiting();
      if (text.trim()) throw new Stop(400, `表を足すのは「${B.READINGS_SAVE}」です（「${B.READINGS}」は登録してある表を台本に当てるだけで、text は受け取りません）`);
      if (!scriptFull()) throw new Stop(409, "台本がまだありません");
      const rules = ls[PREFIX + "autoReadings"] || "";
      if (!core.ssgParseReadings(rules).rules.length) throw new Stop(409, `読み替えの表が空です（先に「${B.READINGS_SAVE}」）`);
      const r = core.ssgReadingsApplyAll({ a: ls[PREFIX + "autoScriptOut"] || "", b: ls[PREFIX + "autoScriptOut2"] || "", video: videoOf(ls), rules });
      ls[PREFIX + "autoScriptOut"] = r.a; ls[PREFIX + "autoScriptOut2"] = r.b;
      if (r.video) ls[PREFIX + "video"] = JSON.stringify(r.video);
      log({ kind: "readings", changes: r.changes });
      out = { changes: r.changes, bad: r.bad, scenes: r.video ? scenesOf(r.video) : undefined };
      break;
    }
    default:
      throw new Stop(404, `「${req.button}」は dot の入口ではまだ押せません`);
  }

  ls[FLOW] = JSON.stringify(flow);
  const r = await saveDay(bucket, date, man, ls, { mark, step, allowShrink: req.button === B.FETCH });
  if (r.status !== 200) return { status: r.status, body: Object.assign({ error: "保存できませんでした" }, r.body) };
  return { status: 200, body: Object.assign({ ok: true, date, button: req.button, group: NO_GROUP.includes(req.button) ? undefined : group, rev: r.body.rev, updatedAt: r.body.updatedAt, awaiting: flow.awaiting, awaitingGroup: flow.group, counts: flow.counts }, out) };
}

// 進み具合（途中から続けるため）
export function flowSummary(ls) {
  const f = flowOf(ls);
  const last = f.log[f.log.length - 1] || null;
  const done = Object.fromEntries(Object.keys(GROUPS).map((g) => [g, groupDone(f, g)]));
  const readings = f.log.filter((x) => x.kind === "readings").map((x) => ({ at: x.at, changes: x.changes }));
  return { awaiting: f.awaiting, awaitingGroup: f.group, counts: f.counts, done, finished: f.finished, readings,
    last: last && { at: last.at, button: last.button, group: last.group, round: last.round, noIssues: last.noIssues }, steps: f.log.length };
}

export { Stop };
