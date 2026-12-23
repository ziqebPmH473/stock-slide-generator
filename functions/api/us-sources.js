// ============================================================
// CF Pages Function: /api/us-sources?part=markets|earnings|movers （米国版の取得。2026-11-14）
// 米国市場の振り返り（全自動版）の数字をツールが取る。AI は使わない（取得＋計算のみ）。
// 方針は docs/design/2026-11-13_米国版（全自動）の方針.md
//
// part=markets  … 指数・先物・為替・金・ビットコイン・原油・米10年債（Yahoo の日足。取れなければ日経の API）
//                  ＋大阪の日経先物（日経の API。取れなければ CME を Yahoo から）＋3指数のチャート用の日足
// part=earnings … 決算の一覧（Finnhub の予想・実績＋Nasdaq の時価総額・発表の時間）。
//                  銘柄ごとに Yahoo の5分足（時間外つき）から当日の値動きと時間外の値動きを出し、天気を計算する
// part=movers   … 変動率の高い銘柄（Yahoo のスクリーナー：値上がり・値下がり・売買の多い）。場面には出さない
// part を付けなければ3つとも返す（Cloudflare の外への取得の回数の上限があるので、画面からは part ごとに呼ぶ）
//
// 共通の引数：date=YYYY-MM-DD（対象日＝米国の営業日。無ければ「直近で取引が終わった日」）
// earnings の引数：must=AAPL,MSFT（必ず載せる銘柄）、mcap=10（時価総額の下限・十億ドル）、max=16（載せる数）
//                  eu=3&ed=-1&su=1&sd=-0.5（天気の幅：EPS の晴れ／雨、売上の晴れ／雨。％）
// movers の引数：mcap=2（時価総額の下限・十億ドル）
// ============================================================

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36";
const YH = "https://query1.finance.yahoo.com";

// 場面1〜4に出すもの。nk は日経の API での種類とコード（Yahoo が取れないときの予備）
export const MARKETS = [
  { key: "dji",    name: "NYダウ",        symbol: "^DJI",    scene: 1, chart: true, nk: ["indexes", "DJI"] },
  { key: "spx",    name: "S&P500",        symbol: "^GSPC",   scene: 1, chart: true, nk: ["indexes", "SPX"] },
  { key: "ixic",   name: "ナスダック",    symbol: "^IXIC",   scene: 1, chart: true, nk: ["indexes", "IXIC"] },
  { key: "sox",    name: "SOX指数",       symbol: "^SOX",    scene: 2, nk: ["indexes", "SOX"] },
  { key: "rut",    name: "ラッセル2000",  symbol: "^RUT",    scene: 2 },
  { key: "vix",    name: "VIX指数",       symbol: "^VIX",    scene: 2, nk: ["indexes", "VIX"] },
  { key: "usdjpy", name: "ドル円",        symbol: "JPY=X",   scene: 3, nk: ["currencies", "USDJPY"] },
  { key: "us10y",  name: "米10年債利回り", symbol: "^TNX",   scene: 4, unit: "%", nk: ["financial_bonds_market", "US10YT"] },
  { key: "gold",   name: "金",            symbol: "GC=F",    scene: 4, unit: "ドル" },
  { key: "btc",    name: "ビットコイン",  symbol: "BTC-USD", scene: 4, unit: "ドル" },
  { key: "wti",    name: "原油（WTI）",   symbol: "CL=F",    scene: 4, unit: "ドル", nk: ["commodities_futures", "CLC1"] },
];

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
  });
}
const errMsg = (e) => String(e && e.message ? e.message : e);
const num = (v) => (v === null || v === undefined || v === "" || !isFinite(Number(v)) ? null : Number(v));
const round = (v, d = 2) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

async function getJson(url, headers = {}) {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json,*/*", ...headers }, cf: { cacheTtl: 0 } });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${url.replace(/token=[^&]+/, "token=***")}`);
  return await r.json();
}

// 秒 → その取引所の日付（YYYY-MM-DD。夏時間も含めて正しく出す）
const tzDate = (sec, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz || "America/New_York" }).format(new Date(sec * 1000));
// 秒 → 日本時間の「11/14 6:55」
function jstLabel(sec) {
  const d = new Date((sec + 9 * 3600) * 1000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
// 年つき（2026/12/15 6:10）。スライドのカードに出す（2026-12-14）
function jstFull(sec) { return `${new Date((sec + 9 * 3600) * 1000).getUTCFullYear()}/${jstLabel(sec)}`; }

// ---------- Yahoo の日足 ----------
async function yahooDaily(symbol, range = "6mo") {
  const d = await getJson(`${YH}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`);
  const r = d && d.chart && d.chart.result && d.chart.result[0];
  if (!r || !r.timestamp) throw new Error(`Yahoo に ${symbol} の日足がありません`);
  const meta = r.meta, q = r.indicators.quote[0];
  const bars = [], empty = [];
  r.timestamp.forEach((t, i) => {
    const c = num(q.close[i]), date = tzDate(t, meta.exchangeTimezoneName);
    if (c !== null) bars.push({ date, t, close: c });
    // 終値が空の足：その足が始まったあとに取引があったものだけ「取引のあった日」とみなす（まだ始まっていない日・休みの日の空の足は数えない）
    else if (num(meta.regularMarketTime) !== null && meta.regularMarketTime >= t) empty.push(date);
  });
  // 同じ日付が2本あるとき（取引中の最新値が別に付く）は後のほうを使う
  const byDate = new Map();
  for (const b of bars) byDate.set(b.date, b);
  // holes：取引はあったのに、Yahoo の日足に終値が無い日（2026-12-24。12/22 の終値が空で、対象日が 12/21 のまま・前日比が2日分になった件）
  const holes = [...new Set(empty)].filter((d) => !byDate.has(d));
  return { meta, bars: [...byDate.values()], holes };
}
// 取引のあった日（終値が空の日も含む）
const tradeDates = (d) => [...new Set([...d.bars.map((b) => b.date), ...d.holes])].sort();

// 日足に終値が無い日を補う（2026-12-24）。days は補いたい日、dates は取引日の一覧（S&P500 の日足から）。
// ① 直近の日とその前の日は Yahoo が出している直近の値と前日比から（正式な終値）→ ② ほかは、その日の5分足の最後の値（正式な終値と少し違うことがある）。
// 補えなければそのまま（pickDay が null を返し、違う日と比べた前日比は出さない）。返りは5分足で補った日
async function fillCloses(d, symbol, days, dates) {
  const has = new Set(d.bars.map((b) => b.date));
  let miss = days.filter((x) => x && !has.has(x));
  if (!miss.length) return [];
  const { meta } = d, tz = meta.exchangeTimezoneName, add = [];
  const price = num(meta.regularMarketPrice), pct = num(meta.regularMarketChangePercent);
  const last = num(meta.regularMarketTime) === null ? "" : tzDate(meta.regularMarketTime, tz);
  const before = dates[dates.indexOf(last) - 1];
  if (price !== null && miss.includes(last)) add.push({ date: last, close: price });
  if (price !== null && before && miss.includes(before)) {
    // 前日比（値幅）は時間外を含む値のことがあるので、通常取引の値と同じときだけ使う。違えば率から
    const ch = num(meta.fulldayPrice) === price ? num(meta.fulldayChange) : null;
    if (ch !== null) add.push({ date: before, close: price - ch });
    else if (pct !== null) add.push({ date: before, close: price / (1 + pct / 100) });
  }
  miss = miss.filter((x) => !add.some((b) => b.date === x));
  const by5m = [];
  if (miss.length) {
    const sorted = [...miss].sort(), from = Date.parse(sorted[0] + "T00:00:00Z") / 1000, to = Date.parse(sorted[sorted.length - 1] + "T00:00:00Z") / 1000 + 36 * 3600;
    const m5 = await yahooIntraday(symbol, from, Math.min(to, Date.now() / 1000)).catch(() => []);
    const lastOf = new Map(m5.map((b) => [tzDate(b.t, tz), b.close]));
    for (const x of miss) if (lastOf.has(x)) { add.push({ date: x, close: lastOf.get(x) }); by5m.push(x); }
  }
  d.bars = [...d.bars, ...add].sort((a, b) => (a.date < b.date ? -1 : 1));
  return by5m;
}

// 対象日（米国の営業日）を決める。S&P500 の日足のうち、取引が終わった最後の日
function decideTargetDate(spx, wanted) {
  const { meta } = spx;
  const dates = tradeDates(spx);   // 終値が空の日も取引日として数える
  if (wanted) {
    const i = dates.lastIndexOf(dates.filter((d) => d <= wanted).pop());
    if (i < 0) throw new Error(`${wanted} 以前の取引日がありません`);
    return { target: dates[i], prev: dates[i - 1] || null, inSession: false };
  }
  const now = Date.now() / 1000;
  const reg = meta.currentTradingPeriod && meta.currentTradingPeriod.regular;
  let i = dates.length - 1;
  // 取引中（寄り付き〜引け）なら、最後の1本はまだ終わっていないので1つ前の日にする
  const inSession = !!(reg && now >= reg.start && now < reg.end && dates[i] === tzDate(reg.start, meta.exchangeTimezoneName));
  if (inSession) i -= 1;
  return { target: dates[i], prev: dates[i - 1] || null, inSession };
}

// ---------- Yahoo の5分足（2026-12-12 すみぽん「取得時間を合わせる」）----------
// ドル円・金・ビットコイン・原油は、日足の区切りが米国の取引終了と違う（ビットコイン・ドル円は世界標準時の0時）ので、
// 5分足から「米国の取引終了（ニューヨーク 16:00）の時点の値」を取り、前の取引日の同じ時刻と比べる。
// ビットコイン・ドル円は、データ取得のときに「取った時点の最新の値」も選べる（latest=usdjpy,btc。比べるのは同じく前の取引日の 16:00）
export const INTRA_KEYS = ["usdjpy", "gold", "btc", "wti"];
export const LATEST_OK = ["usdjpy", "btc"];
// その日のニューヨーク 16:00 の秒（夏時間は 20:00 UTC、冬は 21:00 UTC）。短縮取引の日（early）は 13:00（2026-12-13 すみぽん）
function nyCloseSec(date, early = []) {
  const ny = early.includes(date) ? 13 : 16;
  for (const h of [ny + 4, ny + 5]) {
    const sec = Date.parse(`${date}T${String(h).padStart(2, "0")}:00:00Z`) / 1000;
    if (+new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(sec * 1000)) === ny) return sec;
  }
  return Date.parse(`${date}T${ny + 5}:00:00Z`) / 1000;
}
// 米国の短縮取引の日：市場のカレンダー（/api/market-calendar が R2 の cal/market-calendar.json に置く。Finnhub の休場日の tradingHour）。
// 無ければ決まりから（7/3・感謝祭の翌日・12/24。その日が平日で、休みでないとき）
function earlyRule(date) {
  const [y, m, d] = date.split("-").map(Number);
  const dow = (mm, dd) => new Date(Date.UTC(y, mm - 1, dd)).getUTCDay();
  if (dow(m, d) === 0 || dow(m, d) === 6) return false;
  if (m === 7 && d === 3) return dow(7, 4) !== 6;
  if (m === 12 && d === 24) return dow(12, 25) !== 6;
  if (m === 11) { const first = dow(11, 1), thanks = 1 + ((4 - first + 7) % 7) + 21; return d === thanks + 1; }
  return false;
}
async function earlyDays(env, dates) {
  let early = null;
  try { const o = env && env.STATE ? await env.STATE.get("cal/market-calendar.json") : null; const c = o ? await o.json() : null; if (c && c.us && Array.isArray(c.us.early)) early = c.us.early; } catch (e) {}
  return dates.filter((d) => d && (early ? early.includes(d) : earlyRule(d)));
}
async function yahooIntraday(symbol, fromSec, toSec) {
  const d = await getJson(`${YH}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${Math.floor(fromSec)}&period2=${Math.floor(toSec)}&interval=5m`);
  const r = d && d.chart && d.chart.result && d.chart.result[0];
  if (!r || !r.timestamp) throw new Error(`Yahoo に ${symbol} の5分足がありません`);
  const q = r.indicators.quote[0];
  return r.timestamp.map((t, i) => ({ t, close: num(q.close[i]) })).filter((b) => b.close !== null);
}
// その時刻の値（2026-12-14 すみぽん「6時なら6時に合わせる」「前より後ろの方が良い」）：
// ① その時刻ちょうどに終わる5分足 → ② 無ければ、その時刻より後で一番近く終わる足（1時間以内）→ ③ それも無ければ、前で一番近く終わる足（1時間以内）。
// どれも無ければ null（その日はカードを出さない）。返りは { close, end（足の終わりの秒）}
const NEAR_SEC = 3600;
function valueAt(bars, sec) {
  const ends = bars.map((b) => ({ close: b.close, end: b.t + 300 }));
  const exact = ends.find((b) => b.end === sec);
  if (exact) return exact;
  const after = ends.filter((b) => b.end > sec && b.end - sec <= NEAR_SEC).sort((a, b) => a.end - b.end)[0];
  if (after) return after;
  return ends.filter((b) => b.end < sec && sec - b.end <= NEAR_SEC).sort((a, b) => b.end - a.end)[0] || null;
}

// 日足から対象日の値と前日比。対象日か前の取引日の終値が無ければ null（違う日と比べない）
function pickDay(bars, target, prevDate) {
  const cur = bars.find((b) => b.date === target), prev = bars.find((b) => b.date === prevDate);
  if (!cur || !prev) return null;
  return { date: cur.date, value: cur.close, prevClose: prev.close, prevDate: prev.date, change: cur.close - prev.close, pct: ((cur.close - prev.close) / prev.close) * 100 };
}

// ---------- 日経の API ----------
async function nikkeiValues(pairs) {
  const groups = {};
  for (const [kind, code] of pairs) (groups[kind] = groups[kind] || []).push(code);
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.join(",")]))).toString();
  const d = await getJson(`https://www.nikkei.com/marketdata/api/global-overview/indicatorValue/?${qs}`);
  // 返りは quickapi のコード（N101/T など）なので、indicator_code に戻す
  const back = Object.fromEntries(Object.entries(NK_QUOTE).map(([k, v]) => [v, k]));
  const out = {};
  for (const kind of Object.keys(groups)) for (const row of d[kind] || []) if (back[row.code]) out[back[row.code]] = row;
  return out;
}
// 日経の indicator_code → 返りの code（日経の「世界の市況」ページに埋め込まれている対応。2026-11-14 に確認）
const NK_QUOTE = {
  NK225: "N101/T", JNICN: "G101.555/O_D", DJI: "@@INDU/DJI_D", SPX: "@@CSPX/SPI", IXIC: "@@CCO/NDI_D",
  SOX: "@@SOXX/NDI_D", VIX: "@@VIX/SPI", USDJPY: "XJPY/7", US10YT: "BUSG.10Y/TLTL", CLC1: "FCL.1/NMXE_D",
};
// "60,830"・"-320"・"159.66-159.68"（為替は売り買いの幅）→ 数。幅は前の値を使う
const nkNum = (s) => { const m = String(s || "").replace(/,/g, "").match(/^[+-]?\d+(\.\d+)?/); return m ? num(m[0]) : null; };

// ---------- part=markets ----------
async function partMarkets(wanted, months, latestKeys = [], env = null) {
  const errors = [];
  const nkPairs = [["indexes", "NK225"], ["commodities_futures", "JNICN"], ...MARKETS.filter((m) => m.nk).map((m) => m.nk)];
  const [daily, nk, cme] = await Promise.all([
    Promise.all(MARKETS.map((m) => yahooDaily(m.symbol).catch((e) => ({ error: errMsg(e) })))),
    nikkeiValues(nkPairs).catch((e) => ({ __error: errMsg(e) })),
    yahooDaily("NIY=F", "1mo").catch((e) => ({ error: errMsg(e) })),
  ]);
  if (nk.__error) errors.push(`日経の API：${nk.__error}`);

  const spxIdx = MARKETS.findIndex((m) => m.key === "spx");
  const spx = daily[spxIdx];
  const base = spx && !spx.error ? spx : daily.find((d) => !d.error && d.meta && d.meta.instrumentType === "INDEX");
  if (!base) return { ok: false, error: "Yahoo から米国の指数が取れませんでした", errors: [...errors, ...daily.map((d) => d.error).filter(Boolean)] };
  const td = decideTargetDate(base, wanted);

  const since = new Date(td.target + "T00:00:00Z");
  since.setUTCMonth(since.getUTCMonth() - months);
  const sinceStr = since.toISOString().slice(0, 10);

  // 日足に終値が無い日を補う：対象日・前の取引日と、チャートに出す直近30日（5分足で補うもの以外は外への取得なし）
  const dates = tradeDates(base), recent = new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10);
  const by5m = await Promise.all(MARKETS.map((m, i) => (daily[i].error || INTRA_KEYS.includes(m.key) ? []
    : fillCloses(daily[i], m.symbol, dates.filter((x) => x === td.target || x === td.prev || (m.chart && x >= recent && x < td.target)), dates))));

  const markets = MARKETS.map((m, i) => {
    const d = daily[i];
    const row = { key: m.key, name: m.name, symbol: m.symbol, scene: m.scene, unit: m.unit || "" };
    if (d && !d.error) {
      if (INTRA_KEYS.includes(m.key)) return row;   // 値は下で5分足から入れる
      const p = pickDay(d.bars, td.target, td.prev);
      if (!p) {
        const lack = [td.target, td.prev].filter((x) => !d.bars.some((b) => b.date === x));
        row.error = `${lack.join("・") || "前の取引日"} の終値が Yahoo にありません（この日は出しません）`;
        errors.push(`${m.name}：${row.error}`);
        return row;
      }
      {
        Object.assign(row, { source: "Yahoo", date: p.date, value: round(p.value, 4), change: round(p.change, 4), pct: round(p.pct, 2) });
        if (m.key === "us10y") row.changeBp = round(p.change * 100, 1);   // 金利は bp でも出す
        const sub = by5m[i].filter((x) => x === td.target || x === td.prev);
        if (sub.length) row.note = `${sub.join("・")} の終値が日足に無いので、5分足の最後の値`;
        // 米国の指数・米10年債の日足の終値は、米国の取引終了の値（ドル円・金・ビットコイン・原油は下で5分足から入れる）
        row.asOf = "close";
        if (m.chart) row.history = d.bars.filter((b) => b.date >= sinceStr && b.date <= td.target).map((b) => ({ date: b.date, close: round(b.close, 2) }));
        return row;
      }
    }
    // 予備：日経の API（その時点の値。チャートは無し）
    const n = m.nk && !nk.__error ? nk[m.nk[1]] : null;
    if (n && nkNum(n.value) !== null) {
      Object.assign(row, { source: "日経", time: n.time, value: nkNum(n.value), change: nkNum(n.diff), pct: num(n.diffPercent), note: "Yahoo が取れず日経の値（取った時点の値）" });
      if (m.key === "us10y") row.changeBp = round(nkNum(n.diff) * 100, 1);
    } else {
      row.error = (d && d.error) || "値が取れませんでした";
      errors.push(`${m.name}：${row.error}`);
    }
    return row;
  });

  // ドル円・金・ビットコイン・原油：5分足で米国の取引終了の時点（または最新）の値にそろえる（2026-12-14 すみぽん）。
  // 引けちょうどの足が無ければ後ろ→前の1時間以内で一番近い足（その時刻を time・shifted で返し、スライドのカードに年月日時刻を出す）。
  // それも無ければ日足では代わりにせず（日足の区切りが引けと違うため）、その行は error にする（カードを出さない。取得は止めない）
  const early = await earlyDays(env, [td.target, td.prev]);
  const closeT = nyCloseSec(td.target, early), prevT = td.prev ? nyCloseSec(td.prev, early) : null;
  const nowSec = Date.now() / 1000;
  const intra = prevT ? await Promise.all(INTRA_KEYS.map((k) => yahooIntraday(MARKETS.find((m) => m.key === k).symbol, prevT - 3 * 3600, Math.min(nowSec, closeT + 2 * 86400) + 600).catch((e) => ({ error: errMsg(e) })))) : INTRA_KEYS.map(() => ({ error: "前の取引日が分かりません" }));
  INTRA_KEYS.forEach((k, i) => {
    const row = markets.find((r) => r.key === k), bars = intra[i];
    const latest = LATEST_OK.includes(k) && latestKeys.includes(k);
    const last = bars.error || !bars.length ? null : bars[bars.length - 1];
    const cur = bars.error ? null : latest ? (last && { close: last.close, end: Math.min(nowSec, last.t + 300) }) : valueAt(bars, closeT);
    const base = bars.error ? null : valueAt(bars, prevT);
    for (let j = errors.length - 1; j >= 0; j--) if (errors[j].startsWith(row.name + "：")) errors.splice(j, 1);
    for (const x of ["error", "note", "time", "value", "change", "pct", "date", "source", "asOf"]) delete row[x];
    if (!cur || !base) {
      const why = bars.error || (!cur ? `${jstLabel(closeT)} の前後1時間に5分足がありません` : `前の取引日 ${jstLabel(prevT)} の前後1時間に5分足がありません`);
      row.error = `${why}（この日は出しません）`;
      errors.push(`${row.name}：${row.error}`);
      return;
    }
    Object.assign(row, { source: "Yahoo", date: td.target, value: round(cur.close, 4), change: round(cur.close - base.close, 4), pct: round((cur.close / base.close - 1) * 100, 2),
      asOf: latest ? "latest" : "close", time: jstLabel(cur.end), timeFull: jstFull(cur.end), prevTime: jstLabel(base.end), prevTimeFull: jstFull(base.end), closeTime: jstLabel(closeT), prevCloseTime: jstLabel(prevT) });
    // 引けちょうどでない足を使ったとき（最新を選んだときは比べる側だけ見る）
    if (!latest && cur.end !== closeT) row.shifted = true;
    if (base.end !== prevT) row.prevShifted = true;
  });

  // 日経先物：大阪の夜間を主に、取れなければ CME
  let futures = null;
  const nk225 = !nk.__error ? nk.NK225 : null;
  const nk225Close = nk225 ? nkNum(nk225.value) : null;
  const osaka = !nk.__error ? nk.JNICN : null;
  if (osaka && nkNum(osaka.value) !== null) {
    const v = nkNum(osaka.value);
    // 日経の前日比は、前日の日中取引の終値（大引け 15:45）と比べた値（2026-12-12 確認：夜間 58,580・前日比 +820 → 日中終値 57,760）
    const ch = nkNum(osaka.diff);
    futures = { source: "大阪（夜間）", time: osaka.time, value: v, change: ch, pct: num(osaka.diffPercent), prevClose: ch === null ? null : round(v - ch, 2), prevLabel: "前日の日中取引の終値" };
  } else if (cme && !cme.error && cme.bars.length) {
    const last = cme.bars[cme.bars.length - 1];
    const pb = cme.bars.length >= 2 ? cme.bars[cme.bars.length - 2] : null;
    const prev = pb && !cme.holes.some((x) => x > pb.date && x < last.date) ? pb.close : null;   // 間に終値の無い日があれば前日比を出さない
    futures = { source: "CME", time: jstLabel(cme.meta.regularMarketTime || last.t), value: last.close, note: "大阪の値が取れず CME（シカゴ）の値",
      ...(prev ? { change: round(last.close - prev, 2), pct: round((last.close / prev - 1) * 100, 2), prevClose: round(prev, 2), prevLabel: "CME の前日の終値" } : {}) };
  } else {
    errors.push("日経先物：大阪・CME ともに取れませんでした");
  }
  if (futures) {
    futures.nk225Close = nk225Close;
    futures.nk225Time = nk225 ? nk225.time : "";
    if (nk225Close !== null) futures.vsNk225 = round(futures.value - nk225Close, 2);   // 日経平均の前日終値より○円高い／安い
  }

  return { ok: true, targetDate: td.target, prevDate: td.prev, inSession: td.inSession, markets, nikkeiFutures: futures, errors };
}

// ---------- 天気 ----------
export const DEFAULT_TH = { eu: 3, ed: -1, su: 1, sd: -0.5, small: 0.1 };
// 晴れ／曇り／雨。比べられなければ null（画面では「－」）
export function weatherOf(act, est, kind, th = DEFAULT_TH) {
  if (act === null || est === null) return { weather: null, diffPct: null };
  // 予想が赤字やゼロに近い EPS は、％ではなく向きだけで決める
  if (kind === "eps" && Math.abs(est) < th.small) {
    const w = act > est ? "晴れ" : act < est ? "雨" : "曇り";
    return { weather: w, diffPct: null, bySign: true };
  }
  if (est === 0) return { weather: null, diffPct: null };
  const p = ((act - est) / Math.abs(est)) * 100;
  const [up, down] = kind === "eps" ? [th.eu, th.ed] : [th.su, th.sd];
  return { weather: p >= up ? "晴れ" : p < down ? "雨" : "曇り", diffPct: round(p, 2) };
}

// ---------- 決算 ----------
// 日本株の ADR は決算一覧に載せない（2026-12-12 すみぽん）。国は Finnhub の会社情報（profile2 の country）で見る。
// 国は変わらないので R2 の common/us-country.json に控え、控えに無い銘柄だけ取る（Cloudflare の外への取得の回数に上限があるので、1回に COUNTRY_NEW まで）
const COUNTRY_KEY = "common/us-country.json", COUNTRY_NEW = 12;
async function countriesOf(symbols, env, key, errors) {
  let cache = {};
  try { const o = env && env.STATE ? await env.STATE.get(COUNTRY_KEY) : null; if (o) cache = (await o.json()) || {}; } catch (e) {}
  const need = symbols.filter((s) => !(s in cache)).slice(0, COUNTRY_NEW);
  if (key && need.length) {
    const got = await Promise.all(need.map((s) => getJson(`https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(s)}&token=${encodeURIComponent(key)}`).then((d) => (d && typeof d === "object" ? String(d.country || "") : null)).catch(() => null)));
    let changed = false;
    need.forEach((s, i) => { if (got[i] !== null) { cache[s] = got[i]; changed = true; } });
    if (changed && env && env.STATE) await env.STATE.put(COUNTRY_KEY, JSON.stringify(cache), { httpMetadata: { contentType: "application/json" } }).catch(() => {});
  }
  const unknown = symbols.filter((s) => !(s in cache));
  if (unknown.length && key) errors.push(`国が分からない決算の銘柄があります（${unknown.slice(0, 5).join("・")}${unknown.length > 5 ? " ほか" : ""}。日本株の ADR か確かめられないので、そのまま載せています。次の取得で確かめます）`);
  return cache;
}

async function nasdaqDay(date) {
  // 2026-12-18：Cloudflare から HTTP 520 で取れなくなった（ブラウザからは取れる）。ブラウザに近い見出しを付けて1回だけやり直す。
  // それでも取れないときは、時価総額を Finnhub の会社情報で補う（partEarnings の mcapFallback）
  const url = `https://api.nasdaq.com/api/calendar/earnings?date=${date}`;
  const hd = { Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" };
  const d = await getJson(url, hd).catch(async () => { await new Promise((r) => setTimeout(r, 800)); return getJson(url, hd); });
  const rows = (d && d.data && d.data.rows) || [];
  const tmap = { "time-pre-market": "bmo", "time-after-hours": "amc" };
  return rows.map((r) => ({
    symbol: String(r.symbol || "").toUpperCase(),
    name: noShareClass(r.name),
    hour: tmap[r.time] || "",
    mcap: num(String(r.marketCap || "").replace(/[$,]/g, "")),
    epsEstimate: (() => { const s = String(r.epsForecast || ""); const v = num(s.replace(/[$,()]/g, "")); return v === null ? null : /\(/.test(s) ? -v : v; })(),
    date,
  }));
}

async function finnhubRange(from, to, key) {
  const d = await getJson(`https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&token=${encodeURIComponent(key)}`);
  return ((d && d.earningsCalendar) || []).map((r) => ({
    symbol: String(r.symbol || "").toUpperCase(), date: r.date, hour: r.hour || "",
    epsEstimate: num(r.epsEstimate), epsActual: num(r.epsActual),
    revenueEstimate: num(r.revenueEstimate), revenueActual: num(r.revenueActual),
    quarter: r.quarter, year: r.year,
  }));
}

// Nasdaq が取れなかった日の決算に、時価総額・社名を Finnhub の会社情報（profile2）で入れる（2026-12-18 すみぽん「マイクロンの引け後の決算が入ってない」。
// Nasdaq が HTTP 520 で取れず、時価総額が無いので全部が「時価総額の下限」で外れていた）。
// 取った値は R2 に7日とっておく（外への取得の回数の上限があるので、1回の呼び出しで新しく取るのは MCAP_NEW 件まで。売上の予想が大きい順）
const MCAP_KEY = "common/us-mcap.json", MCAP_NEW = 20, MCAP_DAYS = 7;
async function mcapFallback(rows, env, key, errors, nqFailed) {
  if (!rows.length) return;
  let cache = {}, country = null;
  try { const o = env && env.STATE ? await env.STATE.get(MCAP_KEY) : null; if (o) cache = (await o.json()) || {}; } catch (e) {}
  const now = Date.now(), fresh = (s) => cache[s] && now - (cache[s].at || 0) < MCAP_DAYS * 864e5;
  const need = rows.filter((r) => !fresh(r.symbol))
    .sort((a, b) => (b.must - a.must) || ((b.revenueEstimate || 0) - (a.revenueEstimate || 0)))
    .slice(0, key ? MCAP_NEW : 0).map((r) => r.symbol);
  if (need.length) {
    const got = await Promise.all(need.map((s) => getJson(`https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(s)}&token=${encodeURIComponent(key)}`).catch(() => null)));
    let changed = false;
    need.forEach((s, i) => {
      const d = got[i];
      if (!d || typeof d !== "object") return;
      const m = num(d.marketCapitalization);   // 百万ドル
      cache[s] = { mcap: m === null ? null : m * 1e6, name: String(d.name || ""), at: now };
      if (d.country !== undefined) (country = country || {})[s] = String(d.country || "");
      changed = true;
    });
    if (changed && env && env.STATE) await env.STATE.put(MCAP_KEY, JSON.stringify(cache), { httpMetadata: { contentType: "application/json" } }).catch(() => {});
    // 国も分かったので、国の控え（日本株の ADR を外す用）にも入れて、countriesOf で取り直さない
    if (country && env && env.STATE) {
      try { const o = await env.STATE.get(COUNTRY_KEY); const cc = (o && (await o.json())) || {}; Object.assign(cc, country); await env.STATE.put(COUNTRY_KEY, JSON.stringify(cc), { httpMetadata: { contentType: "application/json" } }); } catch (e) {}
    }
  }
  let unknown = 0;
  for (const r of rows) {
    const c = cache[r.symbol];
    if (c && c.mcap !== null && c.mcap !== undefined) { r.mcap = c.mcap; if (!r.name && c.name) r.name = c.name; } else unknown++;
  }
  if (nqFailed || unknown) errors.push(`${nqFailed ? "Nasdaq が取れなかったので、" : ""}時価総額の無い決算は Finnhub の会社情報で代わりに入れました${unknown ? `（${unknown} 件は分からず、時価総額の条件で外れています。もう一度取得すると増えます）` : ""}`);
}

// 秒 → ニューヨークの日付
const nyDate = (sec) => tzDate(sec, "America/New_York");
// SEC（EDGAR の全文検索）から、その日に提出された決算発表の 8-K（Item 2.02）の会社を取る（2026-12-19 すみぽん「決算日は予定じゃなく、
// 発表された日で付けるべき」「SEC→Finnhub と Yahoo で不足を埋める」）。返すのは { ティッカー: { date: 提出日, name } }。
// ・SEC は名乗り（「名前 メール」）の無い自動の取得を断ることがある。Cloudflare のシークレット SEC_UA があればそれで名乗る（決算ツールと同じ。
//   メールはコードに書かない。手順は docs/setup/2026-12-19_SEC への名乗り（SEC_UA）.md）
// ・1ページ100件（1つの提出に本文と添付があり、同じ提出が何件か並ぶ）。外への取得の回数の上限があるので1日 SEC_PAGES ページまで。
// ・前日の分は日が変わったあと増えないので、R2 の common/sec-earn/<日付>.json にとっておく
const SEC_PAGES = 6;
async function secEarnDay(date, ua, env, errors) {
  const ck = `common/sec-earn/${date}.json`;
  try { const o = env && env.STATE ? await env.STATE.get(ck) : null; if (o) return (await o.json()) || {}; } catch (e) {}
  const out = {};
  let total = 0, pages = 0, complete = false;
  for (let from = 0; pages < SEC_PAGES; from += 100) {
    const d = await getJson(`https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent('"Item 2.02"')}&forms=8-K&dateRange=custom&startdt=${date}&enddt=${date}&from=${from}`, { "User-Agent": ua });
    pages++;
    const h = (d && d.hits) || {};
    total = Number((h.total && h.total.value) ?? h.total ?? 0);
    for (const x of h.hits || []) {
      const v = x._source || {};
      if (v.file_date !== date || !(v.items || []).some((i) => String(i).trim() === "2.02")) continue;
      // display_names：「NIKE, Inc.  (NKE)  (CIK 0000320187)」。ティッカーが複数なら最初のもの
      for (const dn of v.display_names || []) {
        const m = String(dn).match(/^(.*?)\s*\(([A-Z0-9.\-]+)(?:,\s*[A-Z0-9.\-]+)*\)\s*\(CIK/);
        if (m) { out[m[2].replace(/\./g, "-")] = { date, name: m[1].trim() }; break; }
      }
    }
    if (from + 100 >= total || !(h.hits || []).length) { complete = true; break; }
  }
  if (!complete) errors.push(`SEC（${date}）：決算発表の 8-K が多く、${SEC_PAGES * 100} 件までしか見ていません`);
  if (complete && env && env.STATE && date < nyDate(Date.now() / 1000)) await env.STATE.put(ck, JSON.stringify(out), { httpMetadata: { contentType: "application/json" } }).catch(() => {});
  return out;
}
async function secEarnDays(prev, target, env, errors) {
  const ua = (env && env.SEC_UA) || "";
  if (!ua) errors.push("SEC_UA が未設定です（SEC への名乗り。無いと SEC に断られることがあります。手順は docs/setup の「SEC への名乗り」）");
  const days = [prev, target].filter(Boolean);
  const got = await Promise.all(days.map((d) => secEarnDay(d, ua || UA, env, errors).catch((e) => { errors.push(`SEC（${d}）：${errMsg(e)}`); return {}; })));
  return Object.assign({}, ...got);
}

// 決算日時（秒）→ { earnDate: 米国東部時間の日付, earnHour: bmo|amc|dmh }
function earnWhen(sec) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(sec * 1000));
  const g = (t) => Number((p.find((x) => x.type === t) || {}).value || 0), m = g("hour") * 60 + g("minute");
  return { earnDate: nyDate(sec), earnHour: m < 9 * 60 + 30 ? "bmo" : m >= 16 * 60 ? "amc" : "dmh" };
}
// YYYY-MM-DD に日数を足す
const addDays = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

// 値上がり・値下がりの上位（Yahoo）の決算日時（earningsTimestamp）で、決算日と寄り前／引け後を直す（2026-12-18 すみぽん
// 「前日引け後の決算が要因と書いてるナイキが決算一覧ではなく個別ニュースに出る」。Finnhub はナイキの決算日を 12/16 と間違えていて
// （本当は 12/17 の引け後）、正しい日付の Nasdaq は HTTP 520 で取れず、対象日 12/18 の決算の候補に入っていなかった）。
// 返すのは { ティッカー: { date, hour: bmo|amc|dmh, mcap, name } }（決算日時が前日か当日のものだけ）
async function yahooEarnTimes(prev, target, errors) {
  const out = {};
  const res = await Promise.all(["day_gainers", "day_losers"].map((id) =>
    getJson(`${YH}/v1/finance/screener/predefined/saved?scrIds=${id}&count=100`).catch((e) => { errors.push(`Yahoo の決算日時（${id}）：${errMsg(e)}`); return null; })));
  for (const d of res) {
    const qs = (d && d.finance && d.finance.result && d.finance.result[0] && d.finance.result[0].quotes) || [];
    for (const q of qs) {
      const t = num(q.earningsTimestamp);
      if (!q.symbol || t === null || q.quoteType !== "EQUITY") continue;
      const w = earnWhen(t);
      if (w.earnDate !== prev && w.earnDate !== target) continue;
      out[String(q.symbol).toUpperCase()] = { date: w.earnDate, hour: w.earnHour, mcap: num(q.marketCap), name: q.longName || q.shortName || "" };
    }
  }
  return out;
}

// 公式の終値（日足）を20銘柄ずつまとめて取る（Yahoo の spark）。{ CSCO: [{date, close}], ... }
// need（対象日・前の取引日）の終値が日足に無い銘柄は、5分足の最後の値で補う（2026-12-24）
async function yahooSparkDaily(symbols, need) {
  const out = await yahooSpark(symbols, "1mo", "1d");
  const lack = (s) => need.filter((x) => x && !(out[s] || []).some((b) => b.date === x));
  const list = symbols.filter((s) => lack(s).length);
  if (!list.length) return out;
  const m5 = await yahooSpark(list, "5d", "5m").catch(() => ({}));
  for (const s of list) {
    const lastOf = new Map((m5[s] || []).map((b) => [b.date, b.close]));
    out[s] = [...(out[s] || []), ...lack(s).filter((x) => lastOf.has(x)).map((x) => ({ date: x, close: lastOf.get(x) }))].sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  return out;
}
async function yahooSpark(symbols, range, interval) {
  const out = {};
  const chunks = [];
  for (let i = 0; i < symbols.length; i += 20) chunks.push(symbols.slice(i, i + 20));
  await Promise.all(chunks.map(async (c) => {
    const d = await getJson(`${YH}/v8/finance/spark?symbols=${c.map(encodeURIComponent).join(",")}&range=${range}&interval=${interval}`);
    for (const s of c) {
      const r = d && d[s];
      if (!r || !r.timestamp) continue;
      const bars = [];
      r.timestamp.forEach((t, i) => { const v = num(r.close[i]); if (v !== null) bars.push({ date: nyDate(t), close: v }); });
      out[s] = bars;
    }
  }));
  return out;
}

// 5分足（時間外つき）から、対象日の引け後の最後の値と時刻
async function yahooAfterHours(symbol, target) {
  const d = await getJson(`${YH}/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=5m&includePrePost=true`);
  const r = d && d.chart && d.chart.result && d.chart.result[0];
  if (!r || !r.timestamp) throw new Error("5分足がありません");
  const meta = r.meta, q = r.indicators.quote[0], ts = r.timestamp;
  const posts = ((meta.tradingPeriods || {}).post || []).map((x) => (Array.isArray(x) ? x[0] : x)).filter(Boolean);
  const post = posts.find((p) => nyDate(p.start) === target);
  if (!post) return null;
  let v = null, t = null;
  ts.forEach((s, i) => { const c = num(q.close[i]); if (c !== null && s >= post.start && s < post.end) { v = c; t = s; } });
  return v === null ? null : { price: v, time: jstLabel(t) };
}

async function partEarnings({ target, prev, env, must, minCap, max, th }) {
  const errors = [];
  const key = env.FINNHUB_API_KEY || "";
  const nqFailed = new Set();   // Nasdaq が取れなかった日（時価総額を Finnhub で補う）
  const [nqT, nqP, fh, yh, sec] = await Promise.all([
    nasdaqDay(target).catch((e) => { errors.push(`Nasdaq（${target}）：${errMsg(e)}`); nqFailed.add(target); return []; }),
    prev ? nasdaqDay(prev).catch((e) => { errors.push(`Nasdaq（${prev}）：${errMsg(e)}`); nqFailed.add(prev); return []; }) : [],
    // Finnhub の決算日が数日ずれていることがあるので、前後4日を取って Yahoo の決算日時で直す（yahooEarnTimes）
    key ? finnhubRange(addDays(prev || target, -4), addDays(target, 4), key).catch((e) => { errors.push(`Finnhub：${errMsg(e)}`); return null; }) : null,
    yahooEarnTimes(prev, target, errors).catch(() => ({})),
    secEarnDays(prev, target, env, errors).catch((e) => { errors.push(`SEC：${errMsg(e)}`); return {}; }),
  ]);
  if (!key) errors.push("FINNHUB_API_KEY が未設定です（売上の予想・実績と EPS の実績が入りません。EPS の予想は Nasdaq の値）");

  // 決算日は「実際に発表した日」で決める（2026-12-19 すみぽん「決算日は予定じゃなく、発表された日で付けるべき」）。
  //   1. SEC：前日・当日に出た決算発表の 8-K（Item 2.02）の提出日（secEarnDays）
  //   2. 足りない分を Yahoo の決算日時（値上がり・値下がり上位）→ Nasdaq の決算カレンダー → Finnhub の実績のある行で埋める
  //   3. どれにも無く Finnhub の予定日しか無いもの（海外の会社の 6-K など）は「予定」（needCheck）。AI が会社の発表から実際の発表日と数字を埋め、
  //      埋まらなければ決算一覧から外す（画面の usShownEarn）
  //   寄り前／引け後は、同じ日の Yahoo → Finnhub → Nasdaq。どれも同じ日でなければ Finnhub のいつもの時間を使い、AI に確かめさせる
  const nqBy = new Map([...nqP, ...nqT].map((r) => [r.symbol, r]));
  const fhBy = new Map();
  for (const r of fh || []) { if (!r.symbol) continue; if (!fhBy.has(r.symbol)) fhBy.set(r.symbol, []); fhBy.get(r.symbol).push(r); }
  const inWin = (d) => d === prev || d === target;
  const syms = new Set([...Object.keys(sec), ...Object.keys(yh || {}), ...nqBy.keys()]);
  for (const [sym, a] of fhBy) if (a.some((r) => inWin(r.date))) syms.add(sym);
  const dayDiff = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
  const rows = new Map(), fixed = [], byFrom = {};
  for (const sym of syms) {
    const y = yh && yh[sym], n = nqBy.get(sym), fhs = fhBy.get(sym) || [];
    const fhIn = fhs.filter((r) => inWin(r.date));
    let date = "", from = "";
    if (sec[sym]) { date = sec[sym].date; from = "SEC"; }
    else if (y) { date = y.date; from = "Yahoo"; }
    else if (n) { date = n.date; from = "Nasdaq"; }
    else if (fhIn.some((r) => r.epsActual !== null || r.revenueActual !== null)) { date = fhIn.find((r) => r.epsActual !== null || r.revenueActual !== null).date; from = "Finnhub"; }
    else if (fhIn.length) { date = fhIn[0].date; from = "予定"; }
    if (!date) continue;
    // 予想・実績は Finnhub の、決算日にいちばん近い行（前後4日まで。同じ期の決算）
    const f = fhs.filter((r) => dayDiff(r.date, date) <= 4).sort((a, b) => dayDiff(a.date, date) - dayDiff(b.date, date))[0] || null;
    if (f && f.date !== date && from !== "予定") fixed.push(`${sym}（${f.date} → ${date}）`);
    const sameHour = [y && y.date === date && y.hour, f && f.date === date && f.hour, n && n.date === date && n.hour].find(Boolean) || "";
    const hour = sameHour || (f && f.hour) || (n && n.hour) || "";
    const row = {
      symbol: sym, date, hour, dateFrom: from,
      name: (n && n.name) || (y && y.name) || (sec[sym] && sec[sym].name) || "",
      mcap: (n && n.mcap !== null && n.mcap !== undefined) ? n.mcap : (y && y.mcap !== null && y.mcap !== undefined ? y.mcap : null),
      epsEstimate: f && f.epsEstimate !== null ? f.epsEstimate : (n ? n.epsEstimate : null), epsActual: f ? f.epsActual : null,
      revenueEstimate: f ? f.revenueEstimate : null, revenueActual: f ? f.revenueActual : null,
      dateConfirmed: from !== "予定", hourConfirmed: !!sameHour,
    };
    // 予想が無い銘柄も入れる（2026-12-19 すみぽん「予想値が無くて、決算発表の実績の数字だけある銘柄は載せる。説明欄に決算の結果を書く」。
    // 天気は「－」。載せるかは時価総額の条件（下）と、AI のあとの usShownEarn で決まる）
    byFrom[from] = (byFrom[from] || 0) + 1;
    rows.set(sym, row);
  }
  if (fixed.length) errors.push(`Finnhub の予定日と違う日に発表していた決算：${fixed.slice(0, 12).join("・")}${fixed.length > 12 ? " ほか" : ""}（発表した日に直しました）`);
  const timing = (r) => {
    if (r.date === prev && r.hour === "amc") return "reacted";          // 前日の引け後 → 当日の値動き
    if (r.date === prev && !r.hour) return "reacted";                   // 前日で時間が分からない → 当日の値動きとして入れ、AI に確かめさせる
    if (r.date === target && r.hour === "amc") return "afterhours";     // 当日の引け後 → 時間外
    if (r.date === target) return "reacted";                            // 当日の寄り前・場中・不明
    return null;                                                         // 前日の寄り前などは対象外
  };
  const mustSet = new Set(must);
  let list = [...rows.values()].map((r) => ({ ...r, session: timing(r), must: mustSet.has(r.symbol) })).filter((r) => r.session);
  const total = list.length;
  // 時価総額が無い決算（Nasdaq が取れなかった日や、Nasdaq の予定日と違う日に発表したもの）は、Finnhub の会社情報で補う
  await mcapFallback(list.filter((r) => r.mcap === null || r.mcap === undefined), env, key, errors, nqFailed.size > 0);
  list = list.filter((r) => r.must || (r.mcap !== null && r.mcap !== undefined && r.mcap >= minCap));
  list.sort((a, b) => (b.must - a.must) || ((b.mcap || 0) - (a.mcap || 0)));
  // 日本株の ADR を外す（必ず載せる銘柄に入れたものは残す）
  const cc = await countriesOf(list.filter((r) => !r.must).slice(0, 60).map((r) => r.symbol), env, key, errors);
  const jpAdr = list.filter((r) => !r.must && cc[r.symbol] === "JP").map((r) => r.symbol);
  if (jpAdr.length) list = list.filter((r) => !jpAdr.includes(r.symbol));
  // Cloudflare の外への取得の回数に上限（無料は1回の呼び出しで50）があるので、
  // 値動きは時価総額の大きい順に60銘柄まで（日足は20銘柄ずつまとめて取る）、時間外の5分足は当日の引け後の25銘柄まで
  const PRICE_LIMIT = 60, AH_LIMIT = 25;
  const priced = list.slice(0, PRICE_LIMIT);
  if (list.length > PRICE_LIMIT) errors.push(`時価総額の条件に合う決算が ${list.length} 件あり、値動きは大きい順に ${PRICE_LIMIT} 件だけ取りました`);
  const ahTargets = priced.filter((r) => r.session === "afterhours").slice(0, AH_LIMIT).map((r) => r.symbol);
  const [daily, ahList] = await Promise.all([
    yahooSparkDaily(priced.map((r) => r.symbol), [target, prev]).catch((e) => { errors.push(`Yahoo の日足：${errMsg(e)}`); return {}; }),
    Promise.all(ahTargets.map((s) => yahooAfterHours(s, target).catch(() => null))),
  ]);
  const ah = Object.fromEntries(ahTargets.map((s, i) => [s, ahList[i]]));
  const prices = priced.map((r) => {
    const p = daily[r.symbol] ? pickDay(daily[r.symbol], target, prev) : null;
    const o = {};
    if (!p) o.error = "対象日か前の取引日の終値が取れませんでした";
    else {
      o.dayPct = round(p.pct, 2);
      const a = ah[r.symbol];
      if (a) { o.afterPct = round(((a.price - p.value) / p.value) * 100, 2); o.afterTime = a.time; }
    }
    return o;
  });

  const out = priced.map((r, i) => {
    const p = prices[i];
    const eps = weatherOf(num(r.epsActual), num(r.epsEstimate), "eps", th);
    const rev = weatherOf(num(r.revenueActual), num(r.revenueEstimate), "rev", th);
    const row = {
      symbol: r.symbol, name: noShareClass(r.name || p.name), mcap: r.mcap ?? null, reportDate: r.date, hour: r.hour || "",
      session: r.session, hourUnknown: !r.hour, must: r.must,
      dateFrom: r.dateFrom, dateConfirmed: r.dateConfirmed, hourConfirmed: r.hourConfirmed,
      needCheck: !r.dateConfirmed || !r.hourConfirmed,   // 発表した日か寄り前／引け後が確かめられていない → AI が会社の発表から確かめる   // hourUnknown：寄り前か引け後か分からない（Finnhub が無いとき）
      eps: { estimate: num(r.epsEstimate), actual: num(r.epsActual), ...eps },
      revenue: { estimate: num(r.revenueEstimate), actual: num(r.revenueActual), ...rev },
      guidance: null,   // AI がニュースから判定する（方針どおり）
      dayPct: p.dayPct ?? null, afterPct: p.afterPct ?? null, afterTime: p.afterTime || "",
      actualFrom: num(r.epsActual) !== null || num(r.revenueActual) !== null ? "Finnhub" : "",
    };
    if (p.error) row.priceError = p.error;
    // 選ぶときの値動き：当日の引け後に出たものは時間外、それ以外は当日
    row.move = row.session === "afterhours" ? row.afterPct : row.dayPct;
    return row;
  });

  // 載せる銘柄：必ず載せる銘柄 → 値動きの大きい順で max 件まで
  const pickOrder = [...out].sort((a, b) => (b.must - a.must) || (Math.abs(b.move ?? 0) - Math.abs(a.move ?? 0)));
  const picked = new Set(pickOrder.slice(0, max).map((r) => r.symbol));
  for (const r of out) r.picked = picked.has(r.symbol);
  out.sort((a, b) => (b.picked - a.picked) || (b.must - a.must) || (Math.abs(b.move ?? 0) - Math.abs(a.move ?? 0)));

  return {
    ok: true, targetDate: target, prevDate: prev, finnhub: !!fh, thresholds: th, minCap, totalReports: total,
    rows: out, missingActual: out.filter((r) => r.picked && r.eps.actual === null).map((r) => r.symbol), excludedJpAdr: jpAdr, errors,
  };
}

// ---------- 変動率の高い銘柄 ----------
async function partMovers(minCap) {
  const errors = [];
  const ids = { gainers: "day_gainers", losers: "day_losers", actives: "most_actives" };
  const res = await Promise.all(Object.values(ids).map((id) =>
    getJson(`${YH}/v1/finance/screener/predefined/saved?scrIds=${id}&count=50`).catch((e) => { errors.push(`${id}：${errMsg(e)}`); return null; })));
  const out = {};
  let asOf = 0;
  Object.keys(ids).forEach((k, i) => {
    const r = res[i] && res[i].finance && res[i].finance.result && res[i].finance.result[0];
    out[k] = ((r && r.quotes) || [])
      .filter((q) => (q.marketCap || 0) >= minCap && q.quoteType === "EQUITY")
      .slice(0, 25)
      .map((q) => {
        asOf = Math.max(asOf, q.regularMarketTime || 0);
        return {
          symbol: q.symbol, name: noShareClass(q.longName || q.shortName), pct: round(num(q.regularMarketChangePercent), 2),
          price: num(q.regularMarketPrice), mcap: num(q.marketCap), volume: num(q.regularMarketVolume),
          earnings: q.earningsTimestamp ? jstLabel(q.earningsTimestamp) : "",
          // 決算日（米国東部時間）と寄り前／引け後。決算が材料の銘柄を個別株ニュースの候補から外すのに使う（2026-12-19）
          ...(num(q.earningsTimestamp) !== null ? earnWhen(num(q.earningsTimestamp)) : {}),
        };
      });
  });
  return { ok: Object.values(out).some((a) => a.length), asOf: asOf ? jstLabel(asOf) : "", minCap, ...out, errors };
}

// 種類株の印（クラスA・B など）は社名に書かない（2026-12-17 すみぽん）。assets/us-core.js の usNoClass と同じ
function noShareClass(name) {
  return String(name || "")
    .replace(/\s*[（(]?\s*クラス\s*[A-CＡ-Ｃ]\s*(?:株)?\s*[）)]?/g, "")
    .replace(/([ァ-ヶー・])\s*[A-CＡ-Ｃ]\s*株?$/, "$1")
    .replace(/\s*[-,]?\s*\(?\bClass\s+[A-C]\b\)?(?:\s+(?:Common|Ordinary|Capital|Subordinate|Voting)?\s*(?:Stock|Shares?))?/gi, "")
    .replace(/\s+Cl\.?\s+[A-C]\b/g, "")
    .trim();
}

// ---------- 日本語の社名（part=names&symbols=CSCO,NBIS…）----------
// 株探（米国株）の銘柄ページの og:title「シスコ・システムズ (Cisco Systems, Inc.)【CSCO】」から読む。1回の呼び出しで40銘柄まで
async function partNames(symbols) {
  const list = [...new Set(symbols)].slice(0, 40);
  const names = {};
  await Promise.all(list.map(async (sym) => {
    try {
      const r = await fetch(`https://us.kabutan.jp/stocks/${encodeURIComponent(sym.replace(/-/g, "."))}`, { headers: { "User-Agent": UA, "Accept-Language": "ja" } });
      if (!r.ok) return;
      const m = (await r.text()).match(/property=['"]og:title['"]\s+content=["']([^"']+?)\s*[（(][^【]*【/);
      const ja = m ? noShareClass(m[1].replace(/&amp;/g, "&")) : "";
      if (ja) names[sym] = ja;
    } catch (e) {}
  }));
  return { ok: true, names, missing: list.filter((s) => !names[s]) };
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const sp = url.searchParams;
  const part = sp.get("part") || "all";
  if (part === "names") {
    const symbols = (sp.get("symbols") || "").split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9.\-]{1,10}$/.test(s));
    return json({ part, ...(await partNames(symbols)) });
  }
  const wanted = /^\d{4}-\d{2}-\d{2}$/.test(sp.get("date") || "") ? sp.get("date") : "";
  const fnum = (k, d) => (sp.get(k) !== null && isFinite(parseFloat(sp.get(k))) ? parseFloat(sp.get(k)) : d);
  const out = { fetchedAt: new Date().toISOString(), part };
  try {
    // 対象日はどの part でも S&P500 の日足から決める
    const spx = await yahooDaily("^GSPC", "1mo");
    const td = decideTargetDate(spx, wanted);
    // latestDate：日付の指定に関係なく、いま取引が終わっている直近の日（画面が「対象日と直近の日のずれ」を確かめるのに使う。2026-11-16）
    Object.assign(out, { targetDate: td.target, prevDate: td.prev, inSession: td.inSession, latestDate: decideTargetDate(spx, "").target });
    // part=target：対象日だけ返す（米国版のタブを開いたとき・データ取得の前に確かめる用。指数などは取らない）
    if (part === "target") return json({ ...out, ok: true });

    const jobs = {};
    if (part === "all" || part === "markets") jobs.markets = partMarkets(td.target, Math.min(12, Math.max(1, fnum("months", 3))), (sp.get("latest") || "").split(",").filter((k) => LATEST_OK.includes(k)), env);
    if (part === "all" || part === "earnings") {
      const must = (sp.get("must") || "").split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
      const th = { eu: fnum("eu", DEFAULT_TH.eu), ed: fnum("ed", DEFAULT_TH.ed), su: fnum("su", DEFAULT_TH.su), sd: fnum("sd", DEFAULT_TH.sd), small: fnum("small", DEFAULT_TH.small) };
      jobs.earnings = partEarnings({ target: td.target, prev: td.prev, env, must, minCap: fnum("mcap", 10) * 1e9, max: Math.max(1, Math.min(16, fnum("max", 16))), th });
    }
    if (part === "all" || part === "movers") jobs.movers = partMovers(fnum("mcap", 2) * 1e9);
    if (!Object.keys(jobs).length) return json({ ok: false, error: `part=${part} は使えません（markets・earnings・movers）` }, 400);
    const keys = Object.keys(jobs);
    const vals = await Promise.all(keys.map((k) => jobs[k].catch((e) => ({ ok: false, error: errMsg(e) }))));
    keys.forEach((k, i) => (out[k] = vals[i]));
    out.ok = vals.every((v) => v.ok);
    if (!out.ok) out.error = keys.filter((k, i) => !vals[i].ok).map((k) => `${k}：${out[k].error || "取得できませんでした"}`).join(" / ");
    return json(out);
  } catch (e) {
    return json({ ...out, ok: false, error: errMsg(e) });
  }
}
