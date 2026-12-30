/*
 * 米国版の「画面と dot の入口（/api/bot）で同じものを使う」部分（2026-12-12 に us.js から移した。中身は変えていない）
 * ・数字の表し方、確定／取引中の決まり、決算一覧・個別株ニュースの候補の選び方、AI 収集プロンプト・ファクトチェック・台本・サムネ案/X投稿文・
 *   一言とまとめのプロンプト、台本の区切り、動画のデータ（場面・読み上げ）の組み立て。
 * ・画面：index.html が <script src="assets/us-core.js"> で読み、us.js が UsCore.make(...) で作って、ここの名前をそのまま使う。
 * ・サーバー：functions/_shared/bot-ops-us.js が import する（下の module.exports）。
 * ・ここを直すと、画面と dot が同時に変わる（別々に直さない）。DOM・localStorage には触らない。
 * ・make(E) の E：state()＝作業（画面の US）、settings()＝⚙設定、names()＝日本語の社名、dict()＝東証の銘柄名の辞書、core＝assets/ssg-core.js
 *   ここの関数を呼ぶたびに、state()・names() を読み直す（画面は作業を丸ごと入れ替えることがあるため）。
 */
(function (root) {
function make(E){
const C = E.core || root;
const { AP_CODEBLOCK_NOTE, AP_COMMON, autoStripCodeFence, autoStripBlankLines, snsCloseQuestion, snsJoinQuestion, ssgHeadlineFallback } = C;
const snsShortHoldings = (text) => C.ssgShortHoldings(text, E.dict ? E.dict() : undefined);
const usSettings = () => E.settings();
let US = null, US_NAMES = {};

const US_DEFAULT_SET = {
  must: 'AAPL MSFT GOOGL AMZN NVDA META TSLA',   // 必ず載せる銘柄（Mag7）
  mcap: 10,        // 決算一覧に載せる時価総額の下限（十億ドル）
  moversCap: 2,    // 変動率の高い銘柄の時価総額の下限（十億ドル）
  max: 16,         // 決算一覧に載せる数（1ページ8銘柄×2）
  // 載せる銘柄の決まり（2026-11-14 すみぽん）。決算一覧：大型（時価総額）か、値動きが大きい。個別株ニュース：時価総額と値動きの両方
  bigCap: 100,     // 決算一覧：この時価総額（十億ドル）以上か、
  earnMove: 5,     // 値動き（引け後の銘柄は時間外）が ±この％以上なら、先に載せる（残りは時価総額の大きい順で埋める）
  newsCap: 10,     // 個別株ニュース：候補にする時価総額の下限（十億ドル）
  newsMove: 5,     // 個別株ニュース：候補にする値動きの下限（±％）
  eu: 3, ed: -1, su: 1, sd: -0.5,   // 天気の幅（％）：EPS の晴れ／雨、売上の晴れ／雨（たたき台）
  hashtags: '#米国株',
  // ドル円・ビットコインの値（2026-12-12 すみぽん）：close＝米国の取引終了（ニューヨーク 16:00）の時点、latest＝データを取った時点の最新。
  // どちらも前の取引日の 16:00 と比べる。金・原油はいつも close（データ取得の横で選ぶ）
  fxBasis: 'close', btcBasis: 'close',
};
// 場面と台本の区切り（2026-12-12 すみぽん）：日経平均先物は「その他の株価指数」へ移し、ドル円・金利・資産は「為替・国債・コモディティ」にまとめた
const US_TAG_OTHERS = 'その他の株価指数';
const US_TAG_ASSETS = '為替・国債・コモディティ';
const US_SCRIPT_TAGS = ['オープニング', '米国指数', US_TAG_OTHERS, US_TAG_ASSETS, 'ニュース', '個別株', '決算', 'まとめ'];
// 前の区切りの名前（保存してある台本を読めるように）
const US_TAG_ALIAS = { 'その他の指数': US_TAG_OTHERS, '日本への影響・金利・資産': US_TAG_ASSETS, 'その他の値動き': US_TAG_ASSETS };
const US_TAG_RE = () => new RegExp('^\\s*[\\[［【]\\s*(' + US_SCRIPT_TAGS.concat(Object.keys(US_TAG_ALIAS)).join('|') + ')\\s*[\\]］】]\\s*$');
const US_SCENE_LABEL = { 1: '米国3指数', 2: US_TAG_OTHERS, 3: US_TAG_ASSETS };
const US_EARN_PER_PAGE = 8;
// 日経平均先物は、前日の先物の終値（大阪は日中取引の終値）と比べる（2026-12-12 すみぽん「前日の日経平均の終値ではなく、前日の引け時の先物と比べる」）
function usFut(f){
  if(!f) return null;
  const chg = usN(f.change);
  return { chg, pct: usN(f.pct), base: usN(f.prevClose) !== null ? usN(f.prevClose) : (chg !== null ? f.value - chg : null), label: f.prevLabel || (f.source === 'CME' ? 'CME の前日の終値' : '前日の日中取引の終値') };
}

// ---------- 数字の表し方 ----------
const usN = (v) => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? null : Number(v);
function usFmt(v, d = 2){ v = usN(v); return v === null ? '－' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
function usPct(v){ v = usN(v); return v === null ? '－' : (v > 0 ? '+' : '') + v.toFixed(2) + '%'; }
function usSign(v, d = 2){ v = usN(v); return v === null ? '－' : (v > 0 ? '+' : '') + usFmt(v, d); }
function usCls(v){ v = usN(v); return v === null || v === 0 ? '' : v > 0 ? 'pos' : 'neg'; }
// 売上（ドル）→「185.2億ドル」
function usRev(v){ v = usN(v); if(v === null) return '－'; const oku = v / 1e8; return (oku >= 100 ? Math.round(oku).toLocaleString('en-US') : oku.toFixed(1)) + '億ドル'; }
function usCap(v){ v = usN(v); if(v === null) return '－'; const cho = v / 1e12; return cho >= 1 ? cho.toFixed(2) + '兆ドル' : Math.round(v / 1e8).toLocaleString('en-US') + '億ドル'; }
function usDateJa(iso){ const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); if(!m) return iso || ''; const d = new Date(iso + 'T12:00:00Z'); return `${+m[2]}月${+m[3]}日（${'日月火水木金土'[d.getUTCDay()]}）`; }
const US_W_ICON = { '晴れ': '☀️', '曇り': '☁️', '雨': '☔' };
const usW = (w) => w ? (US_W_ICON[w] || '') + w : '－';
const US_TIMING = { reacted: '当日の値動き', afterhours: '引け後（時間外）' };
function usHourJa(r){
  if(r.hourUnknown) return '時間不明';
  if(r.session === 'afterhours') return '当日引け後';
  if(r.hour === 'amc') return '前日引け後';
  if(r.hour === 'bmo') return '寄り前';
  return '場中';
}

// 種類株の印（クラスA・B など）は社名に書かない（2026-12-17 すみぽん）。株探の「アルファベットA株」「バークシャー・ハサウェイB」、
// 英語名の「Alphabet Inc. Class A」「… Cl A」などから外す。functions/api/us-sources.js の noShareClass と同じ
function usNoClass(name){
  return String(name || '')
    .replace(/\s*[（(]?\s*クラス\s*[A-CＡ-Ｃ]\s*(?:株)?\s*[）)]?/g, '')
    .replace(/([ァ-ヶー・])\s*[A-CＡ-Ｃ]\s*株?$/, '$1')
    .replace(/\s*[-,]?\s*\(?\bClass\s+[A-C]\b\)?(?:\s+(?:Common|Ordinary|Capital|Subordinate|Voting)?\s*(?:Stock|Shares?))?/gi, '')
    .replace(/\s+Cl\.?\s+[A-C]\b/g, '')
    .trim();
}
function usJa(sym, fallback){ return usNoClass(US_NAMES[String(sym || '').toUpperCase()] || fallback || ''); }
// ---------- 天気（サーバーの weatherOf と同じ決め方。AI が補った実績でも同じ計算をする）----------
function usWeather(act, est, kind, th){
  act = usN(act); est = usN(est);
  if(act === null || est === null) return { weather: null, diffPct: null };
  if(kind === 'eps' && Math.abs(est) < 0.1) return { weather: act > est ? '晴れ' : act < est ? '雨' : '曇り', diffPct: null, bySign: true };
  if(est === 0) return { weather: null, diffPct: null };
  const p = (act - est) / Math.abs(est) * 100;
  const [up, down] = kind === 'eps' ? [th.eu, th.ed] : [th.su, th.sd];
  return { weather: p >= up ? '晴れ' : p < down ? '雨' : '曇り', diffPct: Math.round(p * 100) / 100 };
}
// AI が補った実績が予想と桁違いでないか（単位の取り違えを使わない）
function usSaneActual(act, est, kind){
  act = usN(act); est = usN(est);
  if(act === null) return false;
  if(est === null || est === 0) return kind === 'eps' ? Math.abs(act) < 100 : act > 1e6;
  const r = act / est;
  return kind === 'rev' ? (r > 0.5 && r < 2) : Math.abs(act - est) <= Math.max(1, Math.abs(est) * 2);
}

// 決算の行に、AI が補った実績と天気・ガイダンス・コメントを重ねる
// useAi=false：ツールが取った値だけ（AI 収集プロンプト・ファクトチェックの指示には、AI の答えを混ぜない）
function usEarnRows(useAi = true){
  const e = US.data && US.data.earnings; if(!e || !e.rows) return [];
  const th = usSettings();
  const ai = {};
  // 決算一覧に載せる銘柄はツールが決まりで選ぶ（usEarnRank。2026-11-14 すみぽん。AI に選ばせると候補をほぼ全部入れていた）。AI はコメントと見通しの数字だけ
  const rank = usEarnRank();
  if(useAi){
    for(const a of ((US.parsed && US.parsed.earnings) || [])){
      const sym = a && a.symbol ? String(a.symbol).toUpperCase().trim() : '';
      if(sym && !ai[sym]) ai[sym] = a;
    }
  }
  return e.rows.map(r => {
    const a = ai[r.symbol] || {};
    const eps = Object.assign({}, r.eps), rev = Object.assign({}, r.revenue);
    const filled = [];
    if(eps.actual === null && usSaneActual(a.epsActual, eps.estimate, 'eps')){ eps.actual = usN(a.epsActual); filled.push('EPS'); }
    if(rev.actual === null && usSaneActual(a.revenueActual, rev.estimate, 'rev')){ rev.actual = usN(a.revenueActual); filled.push('売上'); }
    Object.assign(eps, usWeather(eps.actual, eps.estimate, 'eps', th));
    Object.assign(rev, usWeather(rev.actual, rev.estimate, 'rev', th));
    // 見通し：会社が今回出した次の期の見通しを、同じ期間の市場予想と比べる（基準は1つ。2026-11-14 すみぽん）。
    // AI は数字（見通しの中央値と市場予想）を拾うだけで、天気は売上・利益と同じ幅でツールが計算する。数字が無い・桁が合わなければ「－」
    const gm = /EPS/i.test(String(a.guidanceMetric || '')) ? 'eps' : 'rev';
    const gv = usN(a.guidanceValue), gc = usN(a.guidanceConsensus);
    const gOk = gv !== null && gc !== null && usSaneActual(gv, gc, gm);
    const gw = gOk ? usWeather(gv, gc, gm, th) : { weather: null, diffPct: null };
    // 発表した日か寄り前／引け後が確かめられていない決算（needCheck。Finnhub の予定日しか無いものなど）は、AI が会社の発表から書いた
    // 発表日（reportedDate）と時間（reportedTiming）で、ツールが入れた場面（当日の値動き／時間外）と同じか確かめる。違う・書いていなければ載せない
    let checkOk = !r.needCheck;
    if(r.needCheck && useAi){
      const d = String(a.reportedDate || '').trim(), t = String(a.reportedTiming || '');
      const amc = /引け後|after/i.test(t), d0 = US.data.prevDate, d1 = US.data.targetDate;
      const sess = d === d0 && amc ? 'reacted' : d === d1 && amc ? 'afterhours' : d === d1 && t ? 'reacted' : null;
      checkOk = !!sess && sess === r.session;
    }
    return Object.assign({}, r, {
      checkOk, reportedDate: r.needCheck ? String(a.reportedDate || '') : '', reportedTiming: r.needCheck ? String(a.reportedTiming || '') : '',
      eps, revenue: rev, nameJa: usJa(r.symbol, a.nameJa || ''), comment: a.comment || '',
      guidance: gw.weather, guidanceDiff: gw.diffPct, guidanceInfo: gOk ? { period: a.guidancePeriod || '', metric: gm === 'eps' ? 'EPS' : '売上', value: gv, consensus: gc } : null,
      guidanceSource: a.guidanceSource || '',
      aiFilled: filled, actualSource: filled.length ? (a.actualSource || '') : '', epsBasis: a.epsBasis || '',
      picked: rank[r.symbol] !== undefined, aiRank: rank[r.symbol] ?? null,
    });
  });
}
// 決算一覧に載せる銘柄（ツールの決まりで選んだもの）を、載せる順に
function usPickedEarn(){ return usEarnRows().filter(r => r.picked).sort((a, b) => a.aiRank - b.aiRank); }
// 動画・スライド・②に出す決算銘柄（2026-12-19 すみぽん「取れなかったらスライドに載せれなくないか」）：
// usPickedEarn のうち、AI の答えを重ねたあとで、売上か利益の天気（実績と予想）が1つも出せない銘柄と、
// 発表日・時間が確かめられない銘柄（needCheck で AI が書かなかった・違った）は外す（必ず載せる銘柄は残す）。
// AI 収集プロンプトに出す銘柄は usPickedEarn のまま（実績・発表日が無い銘柄は AI に会社の発表から拾ってもらう）
// 予想が無い銘柄（天気を出せない）も、実績の数字があって、コメント（説明欄）に決算の結果が書いてあれば載せる（2026-12-19 すみぽん）。天気は「－」
const usHasWeather = (r) => !!((r.eps && r.eps.weather) || (r.revenue && r.revenue.weather));
const usHasActual = (r) => usN(r.eps && r.eps.actual) !== null || usN(r.revenue && r.revenue.actual) !== null;
const usEarnOk = (r) => r.must || (r.checkOk && (usHasWeather(r) || (usHasActual(r) && !!String(r.comment || '').trim())));
function usShownEarn(){ return usPickedEarn().filter(usEarnOk); }
// 外した銘柄（②の知らせ用）。why：外した理由
function usDroppedEarn(){ return usPickedEarn().filter(r => !usEarnOk(r)).map(r => Object.assign(r, { why: !r.checkOk ? '発表日を確かめられない' : !usHasActual(r) ? '実績が取れない' : '予想が無く、コメントに決算の結果が無い' })); }
// 売上も利益も予想が無い（天気が出ない）
const usNoEst = (r) => usN(r.eps && r.eps.estimate) === null && usN(r.revenue && r.revenue.estimate) === null;
// 値動き：当日の引け後に決算を出した銘柄は時間外、それ以外は当日
function usEarnMove(r){ return r.session === 'afterhours' && r.afterPct !== null && r.afterPct !== undefined ? r.afterPct : r.dayPct; }
// 決算一覧に載せる銘柄の決まり（⚙設定で変えられる。2026-12-18 すみぽん「値動きに関わらず、できるだけ多く載せる（2ページになってもよい）。
// 決算の数字のあるもので、株価が大きく動いたもの・時価総額が大きいもので判断」）：
//   候補（時価総額が「決算の候補」以上と、必ず載せる銘柄）を、次の順で「載せる数」（1ページ8銘柄×2まで）になるまで埋める
//   1. 必ず載せる銘柄
//   2. 時価総額が「大型」以上か値動きが ±「決算の値動き」％以上 … 値動きの大きい順
//   3. ほかの銘柄 … 時価総額の大きい順
//   ここでは実績の有無で外さない。実績（と、確かめられていない発表日）は AI が会社の発表から埋め、埋まらなければ動画・スライドから外す
//   （usShownEarn。2026-12-19 すみぽん「AI も埋めなかったら候補から外す」。前は Finnhub に実績が無い銘柄をここで外していて、
//   Finnhub が決算日を間違えて実績が空のナイキが外れていた）
//   値動き・時価総額はツールが取った値で見る（AI の答えで載せる銘柄が変わらないように）
// 返すのは { ティッカー: 載せる順 }
function usEarnRank(){
  const e = US.data && US.data.earnings; if(!e || !e.rows) return {};
  const s = usSettings();
  const mv = (r) => Math.abs(usN(usEarnMove(r)) ?? 0), cap = (r) => usN(r.mcap) ?? 0;
  const big = (r) => cap(r) >= s.bigCap * 1e9 || mv(r) >= s.earnMove;
  const tier = (r) => r.must ? 0 : big(r) ? 1 : 2;
  const ok = e.rows.slice().sort((a, b) => (tier(a) - tier(b)) || (big(a) && big(b) ? mv(b) - mv(a) : cap(b) - cap(a)));
  const out = {}; ok.slice(0, usMaxEarn()).forEach((r, i) => { out[r.symbol] = i; });
  return out;
}
// 個別株ニュースの候補（ツールが決まりで絞る）：値上がり・値下がり・売買が多い銘柄と決算の候補のうち、
// 時価総額が「個別株の時価総額」以上で、値動きが ±「個別株の値動き」％以上のもの。値動きの大きい順
// 決算が材料の銘柄（前日の引け後・当日の寄り前・当日の引け後に決算を出したもの）は、決算一覧に載らなくても入れない
// （2026-12-19 すみぽん。決算一覧の候補の銘柄と、Yahoo の決算日時がその範囲の銘柄。前は決算一覧から外れた決算銘柄がここに回っていた）
function usEarnWindow(date, hour){
  const d = US.data || {};
  return !!date && ((date === d.prevDate && hour === 'amc') || date === d.targetDate);
}
function usNewsCandidates(){
  const d = US.data; if(!d) return [];
  const s = usSettings();
  const inEarn = new Set(((d.earnings && d.earnings.rows) || []).map(r => r.symbol));
  const seen = new Map();
  const v = d.movers || {};
  for(const q of [...(v.gainers || []), ...(v.losers || []), ...(v.actives || [])]) if(q && q.symbol && !seen.has(q.symbol) && !usEarnWindow(q.earnDate, q.earnHour)) seen.set(q.symbol, { symbol: q.symbol, name: q.name, mcap: q.mcap, pct: q.pct, after: false, from: '値動き' });
  return [...seen.values()].filter(c => !inEarn.has(c.symbol) && (usN(c.mcap) ?? 0) >= s.newsCap * 1e9 && Math.abs(usN(c.pct) ?? 0) >= s.newsMove)
    .sort((a, b) => Math.abs(usN(b.pct) ?? 0) - Math.abs(usN(a.pct) ?? 0));
}
// 決算一覧に載せる数（⚙設定の「載せる数」。1ページ8銘柄×2まで）
function usMaxEarn(){ return Math.max(1, Math.min(US_EARN_PER_PAGE * 2, Math.round(usSettings().max) || US_EARN_PER_PAGE * 2)); }

// ---------- 数字を読んでよいか（確定／取引中）の決まり（2026-11-14 すみぽん）----------
// 台本で細かい数字まで読んでよいのは、データを取った時点で取引が止まっていて、動画を見るときも変わらない値だけ。
//   米国の指数（ダウ・S&P500・ナスダック・SOX・ラッセル2000・VIX）… 対象日の終値なので、いつでも確定
//   日経平均先物（大阪）… 取引しているのは、取引のある日の 8:45〜15:45 と、その日の 17:00〜翌朝 6:00（日本時間）。それ以外は確定。
//       取引のある日＝平日。ただし日本の祝日と 12/31〜1/3 は、JPX の「祝日取引」を実施する日だけ
//   米10年債・金・原油 … 取引しているのは、米国の取引のある日の 17:00 まで（ニューヨーク時間）と、翌日が取引のある日の 17:00 から（17:00〜18:00 の毎日の休み時間は、すぐ再開するので止まっている扱いにしない）。それ以外は確定
//       取引のある日＝平日で、米国の休場日（NYSE）でない日。休場日は金・原油の電子取引が動いていることがあるが、止まっている扱いにする
//   ドル円 … 週末（ニューヨークの金曜 17:00〜日曜 17:00）と、元日・クリスマス（1/1・12/25）は確定。米国の休場日でも為替は動くので取引中
//   ビットコイン … 週末も休日も動くので、いつでも取引中
//   時間外の株価 … 取った時点の値。米国の20時（日本時間 朝9時か10時）まで動くので取引中
// 2026-12-12 から：ドル円・金・ビットコイン・原油は5分足で米国の取引終了（ニューヨーク 16:00）の時点の値にそろえるので確定（asOf: 'close'）。
//   下の時刻の決まりを使うのは、ドル円・ビットコインで「取った時点の最新」を選んだとき（asOf: 'latest'）と、5分足が取れず日足のときだけ
// 休みの日は /api/market-calendar（サーバーに保管したカレンダー。US.cal）で見る。カレンダーが無いときは土日だけで判定する
function usDow(isoDate){ return new Date(isoDate + 'T12:00:00Z').getUTCDay(); }
function usAddDays(isoDate, n){ return new Date(Date.parse(isoDate + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
// その場所の日付と、0時からの分
function usLocal(at, tz){
  const p = {}; for(const x of new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, min: (+p.hour % 24) * 60 + +p.minute };
}
// 大阪の先物の取引がある日か
function usOsakaDay(d){
  const w = usDow(d); if(w === 0 || w === 6) return false;
  const jp = (US.cal && US.cal.jp) || {};
  const closed = (jp.holidays || []).includes(d) || /-(12-31|01-01|01-02|01-03)$/.test(d);
  return closed ? (jp.holidayTrading || {})[d] === true : true;
}
// 米国の取引がある日か（NYSE）
// 米国の取引が終わる時刻（ニューヨークの分。ふつうは 16:00＝960、短縮取引の日は 13:00＝780。短縮の日は市場のカレンダー US.cal.us.early。2026-12-13 すみぽん）
function usNyCloseMin(d){ return ((((US.cal && US.cal.us) || {}).early) || []).includes(d) ? 780 : 960; }
function usNyCloseHm(d){ const m = usNyCloseMin(d); return `${m / 60}:00`; }
function usNyDay(d){
  const w = usDow(d); if(w === 0 || w === 6) return false;
  return !(((US.cal && US.cal.us) || {}).holidays || []).includes(d);
}
function usFixed(key, at){
  if(['dji', 'spx', 'ixic', 'sox', 'rut', 'vix'].includes(key)) return true;
  // 米国の取引終了の時点の値（5分足・日足の終値）は、いつ見ても変わらないので確定（2026-12-12）。最新の値・日足の予備は下の決まり
  const row = (((US.data || {}).markets || {}).markets || []).find(r => r.key === key);
  if(row && row.asOf === 'close') return true;
  if(key === 'btc') return false;
  const when = at || (US.data && US.data.fetchedAt) || Date.now();
  if(key === 'futures'){
    const t = usLocal(when, 'Asia/Tokyo');
    const open = (usOsakaDay(t.date) && ((t.min >= 525 && t.min < 945) || t.min >= 1020)) || (t.min < 360 && usOsakaDay(usAddDays(t.date, -1)));
    return !open;
  }
  const t = usLocal(when, 'America/New_York');
  if(key === 'usdjpy'){
    const fxDay = (d) => { const w = usDow(d); return w !== 0 && w !== 6 && !/-(01-01|12-25)$/.test(d); };
    return !((fxDay(t.date) && t.min < 1020) || (t.min >= 1020 && fxDay(usAddDays(t.date, 1))));
  }
  // us10y・gold・wti。17:00〜18:00 の毎日の休み時間は、すぐ再開するので止まっている扱いにしない
  return !((usNyDay(t.date) && t.min < 1020) || (t.min >= 1020 && usNyDay(usAddDays(t.date, 1))));
}
// 取った時刻（日本時間）「11/14 7:02」
function usFetchedJst(){
  const t = new Date(new Date((US.data && US.data.fetchedAt) || Date.now()).getTime() + 9 * 3600 * 1000);
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}

// ---------- AI に渡すデータ（文）----------
function usDataText(opt = {}){
  const d = US.data; if(!d) return '';
  const L = [];
  L.push(`対象日：${d.targetDate}（米国東部時間の営業日）。前営業日：${d.prevDate || '－'}`);
  const m = d.markets;
  if(m && m.markets){
    L.push('\n【指数・為替・金利・商品（対象日の終値と前日比）】');
    for(const r of m.markets){
      if(r.error) continue;
      const chg = r.key === 'us10y' ? `${usSign(r.changeBp, 1)}bp（${usPct(r.pct)}）` : `${usSign(r.change)}（${usPct(r.pct)}）`;
      // 台本用（withAi）には、数字を読んでよいか（確定／取引中）の印を付ける
      const mark = opt.withAi ? (usFixed(r.key) ? '【確定】' : '【取引中】') : '';
      L.push(`${r.name}：${usFmt(r.value, r.key === 'us10y' ? 3 : 2)}${r.key === 'us10y' ? '%' : ''} ${chg}${r.source === '日経' ? `（${r.time}時点）` : ''}${!opt.withAi && r.asOf === 'latest' ? `（日本時間 ${r.time} 時点の最新の値。前日比は前の取引日の米国の取引終了時点と比べた値）` : ''}${!opt.withAi && r.asOf === 'close' && r.prevTime ? (r.shifted || r.prevShifted ? `（日本時間 ${r.time} 時点の値。前日比は日本時間 ${r.prevTime} の値と比べた値。米国の取引終了ちょうどの値が無かったため）` : '（米国の取引終了時点の値。前日比は前の取引日の同じ時刻と比べた値）') : ''}${mark}`);
    }
    const f = m.nikkeiFutures;
    if(f) L.push(`日経平均先物${opt.withAi ? '' : `（${f.source}）`}：${usFmt(f.value, 0)}円${opt.withAi ? '' : `（${f.time}時点）`}。${usFut(f).label} ${usFmt(usFut(f).base, 0)}円より ${usSign(usFut(f).chg, 0)}円（${usPct(usFut(f).pct)}）${opt.withAi ? (usFixed('futures') ? '【確定】' : '【取引中】') : ''}`);
  }
  // 決算はツールが決まりで選んだ銘柄だけ（収集プロンプトでは AI の答えを混ぜない）
  const rows = opt.withAi ? usShownEarn() : usEarnRows(false).filter(r => r.picked).sort((a, b) => a.aiRank - b.aiRank);
  if(rows.length){
    L.push('\n【決算一覧に載せる銘柄】（ツールが選んだ。載せる順。値動きは％、EPS はドル、売上はドル）');
    for(const r of rows){
      const eps = `EPS 予想 ${usFmt(r.eps.estimate)}・実績 ${r.eps.actual === null ? '実績なし' : usFmt(r.eps.actual)}${r.eps.weather ? '（' + r.eps.weather + '）' : ''}`;
      const rev = `売上 予想 ${r.revenue.estimate === null ? '－' : Math.round(r.revenue.estimate)}・実績 ${r.revenue.actual === null ? '実績なし' : Math.round(r.revenue.actual)}${r.revenue.weather ? '（' + r.revenue.weather + '）' : ''}`;
      // 台本用には時刻を渡さない（台本に時刻を入れさせない。時刻は画面の注記に出す）。時間外は取引中の値
      const mv = r.session === 'afterhours' ? `当日 ${usPct(r.dayPct)}${opt.withAi ? '【確定】' : ''}・時間外 ${usPct(r.afterPct)}${opt.withAi ? '【取引中】' : (r.afterTime ? '（日本時間 ' + r.afterTime + '時点）' : '')}` : `当日 ${usPct(r.dayPct)}${opt.withAi ? '【確定】' : ''}`;
      L.push(`${r.symbol}（${r.nameJa ? usNoClass(r.nameJa) + '／' : ''}${usNoClass(r.name)}、時価総額 ${usCap(r.mcap)}）：${usHourJa(r)}の決算（${r.reportDate}${r.needCheck && !opt.withAi ? '。発表日・時間は未確認の予定' : ''}）${usNoEst(r) && !opt.withAi ? '【予想なし】' : ''}。${mv}。${eps}。${rev}${opt.withAi && r.guidance ? `。見通し ${r.guidance}${r.guidanceInfo ? `（${r.guidanceInfo.period}の${r.guidanceInfo.metric} 会社の見通し ${r.guidanceInfo.value}・市場予想 ${r.guidanceInfo.consensus}）` : ''}` : ''}${opt.withAi && r.comment ? `。コメント：${r.comment}` : ''}`);
    }
  }
  if(!opt.noMovers){
    const s = usSettings(), c = usNewsCandidates();
    L.push(`\n【個別株ニュースの候補】（ツールが絞った。時価総額 ${Math.round(s.newsCap * 10)}億ドル以上・値動き ±${s.newsMove}%以上・決算を出した銘柄を除く。値動きの大きい順）`);
    L.push(c.length ? c.map(q => `${q.symbol}（${usJa(q.symbol) ? usJa(q.symbol) + '／' : ''}${usNoClass(q.name)}、時価総額 ${usCap(q.mcap)}）${usPct(q.pct)}${q.after ? '（時間外）' : ''}`).join('\n') : 'なし');
  }
  return L.join('\n');
}

// ---------- AI 収集プロンプト（ChatGPT などのウェブ検索で調べさせる）----------
const US_COLLECT_PROMPT = `{{date}}（米国東部時間）の米国株式市場について、以下の１〜４を調べ、最後の形式の JSON で出力してください。
・数字（指数・株価の値動き・決算の予想と実績）は、下の【ツールが取得したデータ】を正しいものとして扱い、調べた数字で書き換えないでください。
・ニュースは英語・日本語どちらのソースでも構いません。出力は日本語にしてください。

１．市場全体のニュース（marketNews：3〜5本）
・{{date}}の米国株式市場全体に影響したニュース（経済指標、FRB・金利、政策、地政学、主要企業の動きなど）。
・指数や個別株の値動きは書かず、ニュースの中身に字数を使う。指数の値動きのまとめ（「ダウが上昇」など）は載せない。
・個別株の決算は載せない。ただし、複数の銘柄に影響した決算は載せてよい。
・{{prev}}の米国の取引終了（米国東部時間 {{prevClose}}）から、{{date}}の取引終了（米国東部時間 {{dateClose}}）までに出たものに限る。
・1社（または当事者の数社）だけの材料は、ここではなく「２．個別株の材料」に書く。
・他社・業界の出来事が複数の銘柄に波及した話は、ここに書く。
・title は全角30文字以内、detail は全角90文字以内。date にそのニュースが出た日（米国東部時間、YYYY-MM-DD）。

２．個別株の材料（stockNews：最大5銘柄）
・【個別株ニュースの候補】の中から選ぶ（候補に無い銘柄は選ばない。候補はツールが時価総額と値動きで絞ってあり、決算を出した銘柄は入っていない。決算が材料の銘柄は個別株の材料に書かない）。
・選ぶのは、値動きの理由になった材料が具体的に確認できた銘柄だけ（プレスリリース、決算発表、投資判断や目標株価の変更、M&A、受注、規制・訴訟など）。理由が確認できない銘柄は載せない。除外した銘柄には一切触れない。
・材料は、{{prev}}の取引終了（米国東部時間 {{prevClose}}）から{{date}}の取引終了（米国東部時間 {{dateClose}}）までに出たものに限る（（時間外）と付いた銘柄は、引け後に出た材料でよい）。それより前に出た材料（前の日にすでに株価が反応した決算など）は、その日の値動きの理由にしない。そうした材料しか確認できない銘柄は載せない。
・理由にするのは、その銘柄自身が当事者になった出来事だけ。当事者が複数社いる出来事は、当事者の各社に書いてよい。
・他社・業界・市場全体の出来事が波及しただけの銘柄（親会社・子会社の出来事、業界全体への投資判断の変更を含む）は載せない。こうした波及の話は「１．市場全体のニュース」に書く。
・同じ出来事を、当事者でない複数の銘柄の材料にしない。
・候補の中では、値動きの大きい銘柄（±10%以上）を優先する。5銘柄に満たなければ、ある分だけでよい（候補が無い・材料が確認できない日は空 [] でよい）。
・「市場全体の調整」「理由は不明」などのあいまいな記載は禁止。
・「１．市場全体のニュース」と内容を重ねない。その銘柄自身の話は個別株の材料に、ほかの銘柄への波及は市場全体のニュースに書き分ける。
・headline は全角20文字以内で、何があったか（材料）を書く。detail は全角40文字以内で、その材料の中身と、なぜ株価が動いたかを書く。date に材料が出た日（米国東部時間、YYYY-MM-DD）。

３．決算一覧の銘柄のコメントと見通し（earnings：【決算一覧に載せる銘柄】のすべて）
・載せる銘柄はツールが選んである。【決算一覧に載せる銘柄】のすべてについて、同じ順で書く（選び直さない・足さない・減らさない）。
・comment（全角30文字以内）：その日の株価の動きにつながった理由と結果を、具体的に書く。
  - 売上・利益が予想を上回ったか下回ったかは、動画の表に天気で出ている。comment で「EPS予想超え」「売上予想未達」とくり返さない。
  - 何が（事業名・製品名・地域など）・どれだけ（伸び率・過去最高・利益率など）・どうなったか、を書く。株価が大きく動いた銘柄は、その原因になった点を書く。
  - 例：×「EPS・売上とも予想超え、通期見通しを上方修正」→ ○「クラウド事業が前年比30%増、営業利益は過去最高」「AI向け受注が倍増し、通期見通しを引き上げ」「中国向け売上が2割減、粗利率も低下」
  - 見通しを引き上げた・引き下げた場合は、comment で触れる。
・見通し（会社が今回出した、次の期の業績見通し）：天気はツールが計算するので、数字を拾う。
  - 比べるのは「会社の見通し」と「同じ期間の市場予想（コンセンサス）」の1つだけ。前回の見通しからの引き上げ・引き下げでは決めない。
  - guidancePeriod：見通しの期間（"次の四半期" または "通期"）。両方あれば次の四半期を使う。
  - guidanceMetric："売上" か "EPS"（両方あれば売上）。guidanceValue：会社の見通し（幅があれば中央値）。guidanceConsensus：同じ期間・同じ項目の市場予想。売上はドル単位の数値、EPS はドル。
  - 見通しの数字は、会社の決算発表・IR を優先して拾う。見通しを出していない・市場予想が分からない場合は、guidanceValue・guidanceConsensus を null にする（推測で埋めない）。
・【決算一覧に載せる銘柄】で「実績なし」と書いた銘柄だけ、会社の決算発表（プレスリリース・SEC の 8-K・IR ページ）から実績を拾う。ニュース記事やまとめサイトの数字は使わない。
  - EPS は調整後（Non-GAAP）を使う。会社が調整後を出していなければ GAAP を使い、epsBasis に "GAAP" と書く。
  - 売上はドル単位の数値で書く（例：185億2000万ドルなら 18520000000）。
  - 拾えなければ null のまま（推測で埋めない）。拾えなかった銘柄は、動画の決算一覧から外れる。
・【決算一覧に載せる銘柄】で「予想なし」と書いた銘柄は、市場予想が無く天気を出せない。comment に、決算の結果（売上・利益の実績の数字、前年比・過去最高など）を必ず書く（上の comment の決まりより、結果の数字を優先する）。実績を拾えない、または comment が空の銘柄は、動画の決算一覧から外れる。
・【決算一覧に載せる銘柄】で「発表日・時間は未確認の予定」と書いた銘柄だけ、会社の決算発表から、実際に発表した日（米国東部時間、YYYY-MM-DD）を reportedDate に、
  発表した時間（"寄り前"・"場中"・"引け後" のどれか）を reportedTiming に書く。まだ発表していない・確認できなければ null（推測で埋めない）。null の銘柄は動画の決算一覧から外れる。
  - 実績が入っている銘柄は epsActual・revenueActual を null のままにする。

４．銘柄名
・nameJa には、【ツールが取得したデータ】に日本語の社名（「／」の前）があればそのまま書く。種類株の印（「A株」「B」「クラスA」など）は付けない。無い銘柄だけ、日本で一般的なカタカナの社名を書く（例：エヌビディア、アップル）。

【出力】次の形の JSON だけを出力してください。
{
  "marketNews": [ { "title": "", "detail": "", "date": "YYYY-MM-DD" } ],
  "stockNews": [ { "symbol": "ティッカー", "nameJa": "", "headline": "", "detail": "", "date": "YYYY-MM-DD" } ],
  "earnings": [ { "symbol": "ティッカー", "nameJa": "", "comment": "", "guidancePeriod": "次の四半期|通期", "guidanceMetric": "売上|EPS", "guidanceValue": null, "guidanceConsensus": null, "epsActual": null, "revenueActual": null, "epsBasis": "調整後|GAAP", "reportedDate": null, "reportedTiming": null } ]
}

【ツールが取得したデータ】
{{data}}`;

// ---------- ② レポート ----------
function usParseReport(text){
  const t = (typeof autoStripCodeFence === 'function' ? autoStripCodeFence(text).text : String(text || '')).trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if(a < 0 || b <= a) return null;
  try{
    const o = JSON.parse(t.slice(a, b + 1));
    return { marketNews: Array.isArray(o.marketNews) ? o.marketNews : [], stockNews: Array.isArray(o.stockNews) ? o.stockNews : [], earnings: Array.isArray(o.earnings) ? o.earnings : [] };
  }catch(e){ return null; }
}
// 動画に使う個別株ニュース（最大5銘柄）。変動率はツールが取った値：決算の候補にあればその値動き（当日の引け後に出した銘柄は時間外）、
// 無ければ変動率の高い銘柄の一覧の値。どちらにも無ければ空（AI に数字は書かせない）
function usStockItems(){
  const d = US.data, p = US.parsed; if(!d || !p) return [];
  // 使うのは、ツールが絞った候補にある銘柄だけ（決算を出した銘柄を入れない・値動きの小さい銘柄を入れない）。変動率も候補の値
  const cand = new Map(usNewsCandidates().map(c => [c.symbol, c]));
  return p.stockNews.map(n => ({ n, sym: String((n && n.symbol) || '').toUpperCase().trim() })).filter(x => cand.has(x.sym)).slice(0, 5).map(({ n, sym }) => {
    const c = cand.get(sym);
    return { symbol: sym, name: usJa(sym, n.nameJa) || sym, after: !!c.after, pct: c.pct, headline: n.headline || '', detail: n.detail || '' };
  });
}
// ---------- 台本・サムネ案・X投稿文（AI）----------
function usReportText(){
  const p = US.parsed; if(!p) return '';
  const L = ['【市場全体のニュース】'];
  p.marketNews.forEach((n, i) => L.push(`${i + 1}. ${n.title}：${n.detail}`));
  L.push('\n【個別株の材料】');
  usStockItems().forEach(n => L.push(`${n.name}（${n.symbol}）${usPct(n.pct)}${n.after ? "【取引中・時間外】" : "【確定】"}：${n.headline}。${n.detail}`));
  return L.join('\n');
}
function usResources(){
  return [
    { label: 'ツールが取得したデータ（指数・決算など）', text: usDataText({ withAi: true, noMovers: true }) },
    { label: 'ニュースと個別株の材料（ファクトチェック済み）', text: usReportText() },
  ];
}
// 台本の【基本ルール】は東証の全自動版の台本と同じ文（2026-12-13 すみぽん「東証に寄せる」。前は2人の会話の音声用の共通の基本ルールで、「話し手と聞き手」などが入っていた）。
// 東証の「銘柄名一覧表」の行は東証用なので入れない（米国版は【動画の読み上げとして】の「カタカナの社名」）
const US_SCRIPT_BASIC = `
【基本ルール】
・この音声では、元の資料やソース、レポート、出典などの存在に一切触れず、内容のみを自然な解説としてまとめてください。
・日付は「今日」「昨日」という表現を使わず、必ず「8月5日」のように月日で書いてください。年は入れず、月日だけにすること。特定の日付に続く「前日」などの表現は問題ありません。
・数字はそのまま音声になるため、金額などの大きな数値は必ず「兆・億・万」の単位を付けた読み方で書くこと。（例：「15000億円」ではなく「1兆5000億円」、「12000万円」ではなく「1億2000万円」、「1500000円」ではなく「150万円」）
・数値に「,」（カンマ）は入れないこと。（例：「58,753円」ではなく「58753円」）
・無理に1人称を使用しなくても問題ありませんが、使用する場合には1人称は「わたし」にしてください。
・社名・銘柄名の前に「米」などの国名を付けない。国を言う必要があるときは「アメリカ」と書く。
・選別、まだら模様などの表現は禁止(市場はそういうもので当たり前のこと、全銘柄が一方向に動くものではないため)
`;
function usScriptPrompt(){
  const C = (typeof AP_COMMON === 'object' && AP_COMMON) || {};
  return `${usDateJa(US.data.targetDate)}の米国株式市場を振り返る動画の台本を、1分半以内（750文字を超えない。短いぶんにはかまいません）で、以下の構成で作成してください。
・日本の個人投資家が、日本時間の朝に見る動画です。
・個人的な感想は添えず、事実を伝えることに専念してください。
・見出しも含めて、メタ情報は記述しないようにしてください。
・【構成】の順番どおりに話してください。資料に無い項目（決算が無い日など）は飛ばしてください。
・資料（指数・ニュース・個別株・決算）を全部読む台本ではありません。資料の中身は動画の画面に一覧で出ます。台本では、その日の相場を知るうえで重要なものだけを選び、短く解説してください。選ばなかったものには触れません（「ほかにも〜」とまとめて言うこともしない）。
・取り上げる数を減らしたぶん、1つあたりの説明を長くしないでください。文字数を埋めるために、背景・補足・言い換えを足さないでください。ニュース・個別株・決算は、1つにつき1文（全角50文字以内）で「何が・なぜ・どうなったか」だけを言います。
・機械的な話し方ではなく、人間らしい自然な話し方にしてください。
【構成】
0.オープニング（その日の米国市場の特徴・注目点を1文でさらっと話し、本題につなげる。結論的なことを言ってしまっても大丈夫です。もったいぶると視聴者は離れます）
1.米国指数（ダウ・S&P500・ナスダック）
2.その他の株価指数（SOX指数・ラッセル2000・VIX指数・日経平均先物。日経平均先物は、前日の先物の終値（日中取引の終値）より何円高い／安いかを伝えて今日の東京市場の目安にする。SOX・ラッセル・VIX は動きの大きかったもの・その日の相場に関わったものだけ。合わせて1〜2文）
3.為替・国債・コモディティ（ドル円・米10年債利回り・金・ビットコイン・原油。画面には全部出るので、全部を読む必要はない。動きの大きかったもの・その日の相場に関わったものだけに触れる。市場全体のニュースの中に、ここの値動きの理由になるもの（金利の上昇・原油高・円安・金やビットコインの動きの理由など）があれば、ここで値動きと一緒に短く説明する。例：「トランプ氏がイランとの交渉を拒否したことで、原油のWTIは2.55％高となりました」）
4.ニュース（市場全体のニュース。3.で値動きと一緒に説明したニュースは、ここではくり返さない。残りのうち、相場への影響が大きかった1〜2本だけを、1本につき1文（全角50文字以内）で説明する。全部は読まない）
5.個別株（材料のあった銘柄のうち、値動きが大きい・材料が相場全体に関わる1〜2銘柄だけ。1銘柄につき1文（全角50文字以内）で「何が理由で・どうなったか」を言う。全部は読まない）
6.決算（注目の2銘柄まで。1銘柄につき1文（全角50文字以内）。売上・利益・見通しを全部は言わず、株価が動いた理由になった1点だけを言う。売上・利益・ガイダンスの天気がずれている銘柄（例：売上・利益は予想を上回ったのにガイダンスが弱く売られた）を優先する。米国の決算はガイダンスが弱いと売られやすいことに触れてよい）
7.まとめ（1〜2文。その日の相場の特徴と、それを受けた投資家心理、市場の注目ポイントを言って締める。日本市場への影響に触れてよい。数え上げや呼びかけはしない。本文で言った数字はくり返さない）
【文の書き方（迷ったらこの物差しで決める）】
・視聴者は、この日の米国株式市場で何が起きたかを短い時間で知りたい人です。どの文も「その日に起きたこと」を伝える文にしてください。
・物差し1「日付や銘柄名を入れ替えても、そのまま使える文か」。使えるなら、その日の情報が入っていない文です。その日ならではの具体（どの銘柄が・何が理由で・どうなったか）に書き換えるか、削ってください。
  例：×「決算では、見通しの強弱によって株価の明暗が分かれました」（どの日にも言える）→ ○「見通しを引き上げた〇〇は買われ、見通しが予想に届かなかった△△は急落しました」（〇〇・△△は資料の銘柄名）
・物差し2「その文を削っても、視聴者が知ることは減らないか」。減らないなら削ってください。次に何を話すかの予告や、区切りと区切りをつなぐための文（例：「順に見ていきます」）がこれに当たります。区切りは、前置きなしでその区切りの中身から始め、中身を言い終えたらそこで終えてください。
・物差し3「この動画の前提を言い直していないか」。この動画は米国の株式市場だけを扱い、視聴者もそれを知っています。前提は言わず、対象そのもの（指数名・銘柄名・業種名）を主語にしてください。
  例：×「株式が幅広く売られました」→ ○「〇〇株を中心に幅広く売られました」（〇〇は資料から分かる業種や銘柄）
・オープニングは1文だけにしてください。
・まとめは、どの日にも言える一般論で終えず、その日の具体（銘柄名・材料）を入れてください。
・書き終えたら、すべての文を物差し1〜3で読み直し、当てはまる文を直してから出力してください。全体が750文字を超えていたら、重要度の低いニュース・銘柄から削って収めてください。ニュース・個別株・決算に全角50文字を超える文があれば、理由と結果だけを残して短くしてください。
【動画の読み上げとして】
・指数や決算の数字は動画の画面に出ます。各区切りの最初の文を「〜では」「〜には」のような、何の話かを示す言い方で始めず、指数名や銘柄名から始めてください。
・数字は全部を読まず、要点になるものだけにしてください。1つの指数・商品につき、言う数字は1つ（率か水準のどちらか）を基本にし、率と値幅と終値を並べて言わないでください。
・ひとつの区切りの中で、同じ内容を、言い換えても同じ言葉でも、くり返し言わないでください。
・オープニングとまとめで日付を言うときは、米国の日付を月日で言ってください（「昨夜」「本日」は使わない）。
・オープニングでは、個別の指数の値動きは言わないでください。
・銘柄名はカタカナの社名で言い、ティッカー（英字の略号）は読まないでください。社名に種類株の印（「A株」「B」「クラスA」など）は付けないでください（「アルファベットA株」ではなく「アルファベット」）。
・ドルの金額は「1.25ドル」「185億ドル」のように読める形で書いてください。
・時刻は台本に入れないでください（「日本時間8時55分時点」「午前7時時点」などは言わない。時刻は動画の画面に出します）。時間外の値動きは「時間外では4％高」のように、時刻を付けずに言ってください。
【数字の言い方（項目ごと。2026-12-19 すみぽん「ポイントを言われてもピンとこない。米国株は上昇幅は見ていない」）】
・指数（米国3指数・SOX指数・ラッセル2000・VIX指数）：上昇率・下落率（％）を中心に言ってください。値幅（ポイント・円・ドルの上げ下げ幅）は言わないでください。終値の水準（「4万9574ドル」など）も、史上最高値の更新や大台の回復・割れのように節目になるときだけ言ってください。
・ドル円・米10年債利回り・ビットコイン：変動率より、水準（数字）を言ってください（例：「ドル円は157円台」「米10年債利回りは4.2％台」「ビットコインは9万ドル台」）。端数までは読まず、おおまかな水準で言い、変動率（％・bp）は言わなくてかまいません。前日からの動きは「上昇」「下落」などの方向だけで足ります。
・金・原油：上昇率・下落率（％）で言ってください。価格は言わないでください。
【数字の読み方】
・資料の各行の末尾に【確定】か【取引中】を付けてあります。
・【確定】（決まった時点の値で、動画を見るときも変わらない値。米国の指数の終値や、米国の取引終了時点の為替・金・原油・ビットコインなど）は、数字を読んでかまいません。ただし何を読むかは【数字の言い方（項目ごと）】に従ってください（値幅は読まない）。
・【取引中】（取った時点の値で、動画を見るときには動いている可能性がある値。時間外の株価や、取った時点の最新の値など）は、細かい数字（価格・値幅・bp）は読まず、「大きく上がった」「下げた」などの方向と大きさだけにしてください。前日比の％は言ってかまいません。ドル円・ビットコインなどの水準は、「157円台」「9万ドル台」のようにおおまかに言ってかまいません。
${C.VoiceNote_Principle || ''}${US_SCRIPT_BASIC}${C.VoiceNote_tatoe || ''}
【出力の形】
・動画の場面に合わせるため、台本の各部分の前に、次のうち当てはまる区切りを1行で書いてください。この行は読み上げません。
${US_SCRIPT_TAGS.map(t => '[' + t + ']').join(' ')}`;
}
const US_SNS_PROMPT = `あなたはYouTube「米国株マーケット振り返り」動画の担当です。資料を基に、サムネ案とX投稿文を作成してください。

【サムネ案（3本＋最有力）】
・サムネは3段です。上段は、ツールが指数の値動きから決まった形で入れます（例：ナスダックは大幅安）。作るのは中段と下段だけです。指数の値動きは中段・下段に書かないでください。
・スラッシュ区切りの1行（中段／下段）。中段＝その日の相場を動かした注目点（材料・テーマ。全角6〜9文字）／下段＝抽象的な問いかけ（全角8〜10文字）。
・サムネは、その日の米国市場全体の話にしてください。個別銘柄の話を中心にしないでください。
・個別銘柄を出すなら、どちらか1段だけにし、その1段の中で「どの銘柄が・どうなったか（何が起きたか）」を言い切ってください（例：エヌビディアに後継不安）。中段と下段の両方を使って1つの銘柄のことを書かないでください。もう1段は、市場全体の材料・テーマにします。
・「え、なんで？」と思わせるギャップ（例：好材料なのに売られた、同じ材料で明暗）を優先。順当な結論は禁止。
・強調：下段は、目を引きたい言葉を2か所、記号で挟んで色を付ける。前のほうの言葉を #言葉#（水色）、後ろのほうの言葉を %言葉%（黄色）で挟む（例：#利下げ観測#で%主役交代%）。中段は白地に出るので、記号を付けない。
・禁止：！ ？ 数値 株価の方向性（上昇/下落の明示） スペース 引用符。強調の記号（# %）は文字数に数えない。
・銘柄名はカタカナの社名にする（ティッカーは使わない）。

【X投稿文】
・その日の市場環境（相場全体を動かした出来事）と、それを受けてどういう銘柄が動いたか、日本市場への影響（日経平均先物・ドル円）の方向を書く。銘柄名は、注目すべきものに絞る。
・ランキングや変動率、決算などの数値を細かく記述する必要はない。
・絵文字を交え、ハッシュタグも含めて全角120文字程度。銘柄名を入れて興味を引く。煽り・断定は避ける。
・見る人が検索しそうな・見たくなる銘柄名やキーワード（出来事・企業・製品・テーマの名前など）が出てきたら、その直前に「#」を付けてハッシュタグ化する。「#」と銘柄名の間は空けず、「#銘柄名」の前と後ろに半角スペースを入れる。
・ハッシュタグが5個に満たないときだけ、同様のルールで選定したハッシュタグを末尾に足し、合わせて5個までにする。本文中のハッシュタグと同じものは書かない。
・上記以外の、汎用的な用語（米国株、株式投資 など）のハッシュタグは不要。
・社名・銘柄名の前に「米」などの国名を付けない。国を言う必要があるときは「米国」と書く。

【締めの問い】
・まず、その日の市場で注目すべき点について短くまとめてください。
・その文章を、問いかけの形式に変換し、全角25文字程度にまとめてください。
　例：AはBである→AがBになったのはなぜか。　Bは～でAが広がったと思いますか。　など（あくまでも例で形式は問わない）
・問いは、注目点を受けて市場で起きたことについて問う形にする。
・問いは「〜でしょうか」か「〜と思いますか」で終える文章とする。

出力は必ず次の形式（区切り「===」を厳守）:
🎨サムネ案
①中段／下段
②中段／下段
③中段／下段
最有力：①〜③のいずれか（理由）
===
🕊️X投稿文
（本文・絵文字あり。末尾のハッシュタグは、足すときだけ書く）
===
■注目点
（注目すべき点の短いまとめ）
■締めの問い
（問いかけの1文）`;

// AI の答えに混じる HTML の書き方（&amp; など）を元の字に戻す（2026-12-15 すみぽん「台本に & が入ると amp みたいな邪魔な文字が入る」。
// AI が「S&P500」「M&A」を「S&amp;P500」と返すことがある。そのまま読み上げ・字幕・投稿文に出ていた。
// 2026-12-18 画面だけで戻していて、dot（/api/bot）で作った台本・投稿文・レポートに残っていたので、ここに移して両方で使う）
function usUnent(t){
  return String(t == null ? '' : t)
    .replace(/&(?:amp;)+(?=(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-f]+);)/gi, '&')   // &amp;amp; のような二重のものも
    .replace(/&(lt|gt|quot|apos|nbsp|amp);/gi, (_, k) => ({ lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', amp: '&' })[k.toLowerCase()])
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
// レポート（JSON）は &amp; だけ戻す（&quot; を " にすると JSON が壊れる）
function usUnentAmp(t){ return String(t == null ? '' : t).replace(/&(?:amp;)+/gi, '&'); }
// 動画のデータなど、入れ子の中の文字をまとめて戻す（前に作って保存してあるものも直す）
function usUnentDeep(o){
  if(typeof o === 'string') return /&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-f]+);/i.test(o) ? usUnent(o) : o;
  if(Array.isArray(o)) return o.map(usUnentDeep);
  if(o && typeof o === 'object'){ const r = {}; for(const [k, v] of Object.entries(o)) r[k] = usUnentDeep(v); return r; }
  return o;
}
function usStripBlank(t){ return typeof autoStripBlankLines === 'function' ? autoStripBlankLines(t) : String(t || '').replace(/\n{2,}/g, '\n').trim(); }
function usFixedTags(text){
  const raw = String(usSettings().hashtags || '').trim(); if(!raw) return text;
  const tags = raw.split(/[\s　]+/).filter(Boolean).map(t => t.startsWith('#') ? t : '#' + t);
  const have = new Set(text.match(/#[^\s#　]+/g) || []);
  const add = tags.filter(t => !have.has(t));
  return add.length ? (text.replace(/\s+$/, '') + ' ' + add.join(' ')).trim() : text;
}
function usScriptBody(){ const re = US_TAG_RE(); return String(US.script || '').split('\n').filter(l => !re.test(l)).join('\n').trim(); }
function usScriptChars(){ return usScriptBody().replace(/\s/g, '').length; }
// 台本を区切りごとに分ける { '米国指数': '…', … }
function usScriptSections(){
  const out = {}; let cur = '';
  const re = US_TAG_RE();
  for(const l of String(US.script || '').split('\n')){
    const m = l.match(re);
    if(m){ cur = US_TAG_ALIAS[m[1]] || m[1]; out[cur] = out[cur] || ''; continue; }
    if(cur && l.trim()) out[cur] += (out[cur] ? '\n' : '') + l.trim();
  }
  return out;
}

// ---------- ③ 動画：場面のデータ ----------
// 動画の部品（kessan-visualizer）に米国の場面を足すときに渡す形。週間まとめでも使えるよう、場面ごとに分けて持つ
function usVideoData(){
  const d = US.data; if(!d) return null;
  const m = (d.markets && d.markets.markets) || [];
  // 値が取れなかった行（error）は場面に出さない（2026-12-14 すみぽん「枠を消す」。カードの並びは部品が数に合わせる）
  const pick = (keys) => keys.map(k => m.find(r => r.key === k)).filter(r => r && !r.error && r.value != null).map(r => ({ key: r.key, name: r.name, value: r.value, change: r.change, pct: r.pct, changeBp: r.changeBp, unit: r.unit, source: r.source, history: r.history, when: usCardWhen(r) }));
  const sec = usScriptSections();
  const p = US.parsed || { marketNews: [], stockNews: [] };
  // 決算一覧・個別株・ニュースは、台本で話す順に並べる（話さないものは後ろ。決算はそのあとでページに分ける）
  const earn = usOrderByMention(usShownEarn().map(r => ({
    symbol: r.symbol, name: usNoClass(r.nameJa || r.name), timing: usHourJa(r), session: r.session,
    dayPct: r.dayPct, afterPct: r.afterPct, afterTime: r.afterTime,
    revenue: r.revenue.weather, eps: r.eps.weather, guidance: r.guidance, comment: r.comment,
    numbers: { epsEstimate: r.eps.estimate, epsActual: r.eps.actual, revenueEstimate: r.revenue.estimate, revenueActual: r.revenue.actual, aiFilled: r.aiFilled },
  })), sec['決算'], e => [e.name], false);
  const pages = [];
  // 2ページになるとき（9銘柄以上）は、2ページに均等に分ける（10銘柄なら 5・5、11銘柄なら 6・5。2026-11-16 すみぽん。前は 8 と残りで、2ページ目が1〜2銘柄だけになっていた）
  const per = earn.length > US_EARN_PER_PAGE ? Math.min(US_EARN_PER_PAGE, Math.ceil(earn.length / 2)) : US_EARN_PER_PAGE;
  for(let i = 0; i < earn.length && pages.length < 2; i += per) pages.push(earn.slice(i, i + per));
  return {
    market: 'us', date: d.targetDate, prevDate: d.prevDate,
    scenes: {
      indices: { items: pick(['dji', 'spx', 'ixic']), narration: sec['米国指数'] || '' },
      otherIndices: { items: pick(['sox', 'rut', 'vix']), narration: sec[US_TAG_OTHERS] || '' },
      // 動画では日経平均先物を「その他の株価指数」（usOthers）に、ドル円と金利・資産を「為替・国債・コモディティ」（usAssets）に出す。読み上げは otherIndices と assets に持つ
      japan: { futures: d.markets && d.markets.nikkeiFutures, items: pick(['usdjpy']), narration: '' },
      assets: { items: pick(['us10y', 'gold', 'btc', 'wti']), narration: sec[US_TAG_ASSETS] || '' },
      news: { items: usOrderByMention(p.marketNews.slice(0, 5).map(n => ({ title: n.title, detail: n.detail })), sec['ニュース'], n => [n.title, n.detail], true), narration: sec['ニュース'] || '' },
      stocks: { items: usOrderByMention(usStockItems(), sec['個別株'], i => [i.name], false), narration: sec['個別株'] || '' },
      earnings: { pages, narration: sec['決算'] || '' },
    },
    opening: sec['オープニング'] || '', summary: sec['まとめ'] || '',
  };
}
// 台本の区切り → 動画の場面
const US_NAR_MAP = { cover: 'オープニング', index: '米国指数', usOthers: US_TAG_OTHERS, usAssets: US_TAG_ASSETS, news: 'ニュース', usStocks: '個別株', usEarnings1: '決算', summary: 'まとめ' };
// 読み上げで読み違える言葉は、ツールが読みがなに置き換えてから場面ごとの台本に入れる（2026-11-16 すみぽん「NYダウ・ラッセル2000・VIX の読みが変。ツール側で制御」）。
// AI への指示には頼らない。台本の欄（全体）は元の表記のまま、③動画の場面ごとの台本（＝読み上げに渡す文）だけ読みがなにする。足すときはここに並べる
const US_READINGS = [
  [/[NＮ][YＹ]\s*ダウ/g, 'ニューヨークダウ'],
  [/ラッセル\s*(?:2,?000|２[,，]?０００)/g, 'ラッセルにせん'],
  [/[VＶ][IＩ][XＸ]/g, 'ビックス'],
];
// 読み間違える数（61060 など）も、ここで漢数字にする（2026-12-30。前は読み上げに送るときに裏で直していた。assets/ssg-core.js）
function usReading(text){ let t = String(text || ''); for(const [re, to] of US_READINGS) t = t.replace(re, to); return C.ssgNumToKanji(t); }
function usNarration(){
  const sec = usScriptSections(), out = {};
  for(const [id, tag] of Object.entries(US_NAR_MAP)){ const v = sec[tag]; if(v) out[id] = { text: usReading(v), seconds: null, src: v }; }
  return out;
}

// ---------- 画面の一覧を、台本で話す順に並べる（2026-11-16 すみぽん。東証版の vidOrderNews と同じ考え方）----------
// 話していないものは後ろ（元の順のまま）。keys(item) は探す言葉の並び（先のものから試す）。
// slide=true（ニュースの見出し）：4文字ずつずらして探す。
// false（銘柄名）：まず名前そのもの。無ければ名前の最初の語（「ネビウス・グループ」→「ネビウス」）・先頭4文字・先頭3文字で探すが、
//   ほかの銘柄の名前そのものが当たった範囲の中なら使わない（「ゴールドX2マイニング」の「ゴールド」が「コンタンゴ・シルバー＆ゴールド」に当たらないように）
function usOrderByMention(items, text, keys, slide){
  const norm = x => String(x || '').normalize('NFKC').replace(/[\s、。・,，.:：「」『』（）()]/g, '');
  const t = norm(text);
  if(!t || !items || items.length < 2) return items;
  const INF = Infinity;
  let pos;
  if(slide){
    const hit = (src) => { const w = norm(src); let best = INF; for(let i = 0; i + 4 <= w.length; i++){ const k = t.indexOf(w.slice(i, i + 4)); if(k >= 0 && k < best) best = k; } return best; };
    pos = items.map(it => { for(const k of keys(it)){ const p = hit(k); if(p < INF) return p; } return INF; });
  }else{
    const full = items.map(it => { for(const k of keys(it)){ const w = norm(k); const p = w.length >= 2 ? t.indexOf(w) : -1; if(p >= 0) return [p, p + w.length]; } return null; });
    pos = items.map((it, i) => {
      if(full[i]) return full[i][0];
      for(const k of keys(it)){
        const head = String(k || '').normalize('NFKC').split(/[\s・&]/)[0];
        // 最初の語 → 先頭4文字 → 先頭3文字（「シスコシステムズ」を台本が「シスコ」と言うとき）の順に試す
        const nk = norm(k), nh = norm(head);
        for(const w of [nh.length >= 3 && nh.length < nk.length ? nh : '', nk.slice(0, 4), nk.slice(0, 3)]){
          if(w.length < 3) continue;
          for(let p = t.indexOf(w); p >= 0; p = t.indexOf(w, p + 1)) if(!full.some(f => f && p >= f[0] && p < f[1])) return p;
        }
      }
      return INF;
    });
  }
  return items.map((it, i) => ({ it, i, p: pos[i] })).sort((a, b) => a.p - b.p || a.i - b.i).map(x => x.it);
}

// 場面のデータ（usVideoData）→ 動画の部品の TseData
function usTseData(){
  const v = usVideoData(); if(!v) return null;
  const s = v.scenes;
  const chart = (r) => ({ name: r.name, close: r.value, change: r.change || 0, pct: r.pct || 0, points: (r.history || []).map(p => ({ date: p.date, close: p.close })) });
  const q = (r, o = {}) => r ? Object.assign({ name: r.name, value: r.value, change: r.change, pct: r.pct, decimals: 2 }, r.when ? { note: r.when } : {}, o) : null;
  const by = (arr, key) => arr.find(r => r.key === key);
  const f = s.japan.futures;
  const futures = [];
  if(f && f.value != null){
    const u = usFut(f);
    futures.push({ name: f.source === 'CME' ? '日経平均先物（CME）' : '日経平均先物', value: f.value, unit: '円', decimals: 0,
      change: u.chg === null ? null : Math.round(u.chg), pct: u.pct,
      note: u.base === null ? undefined : `${u.label} ${usFmt(u.base, 0)}円` });
  }
  const jpy = by(s.japan.items, 'usdjpy');
  const t10 = by(s.assets.items, 'us10y');
  const assets = [
    jpy && q(jpy, { unit: '円', decimals: 2 }),
    t10 && q(t10, { unit: '%', decimals: 3, changeText: `${usSign(t10.changeBp, 1)}bp` }),
    q(by(s.assets.items, 'gold'), { unit: 'ドル', decimals: 1 }),
    q(by(s.assets.items, 'btc'), { unit: 'ドル', decimals: 0 }),
    q(by(s.assets.items, 'wti'), { unit: 'ドル', decimals: 2 }),
  ].filter(Boolean);
  const after = usShownEarn().filter(r => r.afterTime).map(r => r.afterTime)[0] || null;
  return {
    market: 'us', brand: '米国マーケット振り返り', date: v.date, headline: '',
    // 時刻は台本で読まず、画面の下の注記に出す（2026-11-14 すみぽん）
    notes: { usOthers: futures.length && f.time ? `日経平均先物は日本時間 ${f.time} 時点` : '', usAssets: usAssetsNote(), usStocks: after && s.stocks.items.some(i => i.after) ? `時間外の値動きは日本時間 ${after} 時点` : '' },
    charts: s.indices.items.map(chart), others: [],
    contrib: { plus: [], minus: [] }, sectors: { up: [], down: [] }, rise: [], fall: [], trading: [],
    news: s.news.items.map(n => ({ title: n.title, body: n.detail })), news_image: null, summary: null, thumbnail: null,
    us: {
      others: [...s.otherIndices.items.map(r => q(r)), ...futures], japan: [], assets,   // 日経平均先物は「その他の株価指数」（usOthers）、ドル円と金利・資産は「為替・国債・コモディティ」（usAssets）に出す（2026-12-12 すみぽん）
      stocks: s.stocks.items.map(i => ({ symbol: i.symbol, name: i.name, pct: i.pct, after: i.after, headline: i.headline, detail: i.detail })),
      earnings: s.earnings.pages.map(p => p.map(e => ({ symbol: e.symbol, name: e.name, timing: e.timing, dayPct: e.dayPct, afterPct: e.session === 'afterhours' ? e.afterPct : null, revenue: e.revenue || null, eps: e.eps || null, guidance: e.guidance || null, comment: e.comment || '' }))),
      afterAsOf: after,
    },
  };
}

// 米国の引けちょうどの5分足が無く、前後の足を使った指標だけ、カードの左下に年月日時刻を出す（2026-12-14 すみぽん）
function usCardWhen(r){
  if(!r || r.asOf !== 'close') return '';
  if(r.shifted) return `${r.timeFull || r.time} 時点${r.prevShifted ? `（前日比は ${r.prevTime} と比べた値）` : ''}`;
  if(r.prevShifted) return `前日比は ${r.prevTimeFull || r.prevTime} と比べた値`;
  return '';
}

// 「為替・国債・コモディティ」の画面の下の注記（2026-12-12）：米国の取引終了の時点にそろえた値と、最新の値・日足の予備の時刻
function usAssetsNote(){
  const ms = ((US.data && US.data.markets && US.data.markets.markets) || []).filter(r => ['usdjpy', 'us10y', 'gold', 'btc', 'wti'].includes(r.key) && !r.error);
  if(!ms.length) return '';
  const hm = (t) => String(t || '').split(' ').pop();
  const close = ms.filter(r => r.asOf === 'close'), latest = ms.filter(r => r.asOf === 'latest'), other = ms.filter(r => !r.asOf);
  if(!close.length && !latest.length) return `日本時間 ${usFetchedJst()} 時点`;   // 前の取り方の取得データ（そろえる前）
  // 引けの時刻（closeTime）。前後の足を使った指標の時刻はカードに出すので、ここは引けの時刻だけ（2026-12-14）
  const closeAt = (close.find(r => r.closeTime) || close.find(r => r.time && !r.shifted) || {}).closeTime || (close.find(r => r.time && !r.shifted) || {}).time;
  const parts = [];
  if(latest.length) parts.push(`${latest.map(r => r.name).join('・')}は日本時間 ${hm(latest[0].time)} 時点`);
  if(other.length) parts.push(`${other.map(r => r.name).join('・')}は日本時間 ${usFetchedJst()} 時点`);
  if(!close.length) return parts.join('、');
  const c = `米国の取引終了時点${closeAt ? `（日本時間 ${hm(closeAt)}）` : ''}`;
  return parts.length ? `${parts.join('、')}、ほかは${c}` : c;
}

// 画面の文（冒頭の一言・まとめ）。東証版の VID_SCREEN_PROMPT と同じ決まり（銘柄の添え物は無し）
const US_SCREEN_PROMPT = `以下の資料と台本をもとに、この日の米国株式市場を振り返る動画の画面に出す文を作ってください。
・headline：動画の最初に大きく出す文。この日のマーケット全体の特徴が一文でわかるように、20文字以内でまとめてください。どの日にも書けるような言葉は付けないでください。
・feature：最後の「まとめ」に出す、この日のマーケットの特長がわかる1文。40文字以内。日付や銘柄名を入れ替えても使える文（どの日にも言える一般論）にせず、その日ならではの具体を書いてください。
・points：まとめに出す注目点を3つ。title は何が起きたかがわかる見出しで15文字以内、body は40文字以内。title は個別銘柄の上げ下げそのものではなく、相場を動かした出来事やテーマを書き、数字は body に書いてください。全ての情報を書かず、注目点だけを選んでください（日本市場への影響を1つ入れてよい）。
・closing：まとめの図の最後に出す、この日の相場の流れをひと言で表す1文。30文字以内。これも、どの日にも言える文（例：「見通しの強弱で明暗が分かれた」）にしないでください。
・数字と銘柄名は資料と台本のとおりに書いてください。銘柄名はカタカナの社名にしてください。
・次の形の JSON だけを出力してください。
{"headline":"","feature":"","points":[{"title":"","body":""}],"closing":""}`;
// まとめの場面を必ず出す（2026-11-17 すみぽん「最後のまとめスライドが作成されない」）。
// 部品はまとめのデータ（feature か points）が無いと場面ごと出さない。AI のまとめがまだ無い・作れなかった・中身が空のときは、
// 仮のまとめ（冒頭の一言。無ければ台本のまとめ・オープニングの最初の文）を入れる。「一言・まとめを AI で作る」で AI のまとめに入れ替わる
function usSummaryFallback(data){
  const sm = data.summary;
  if(sm && (String(sm.feature || '').trim() || (sm.points || []).length)) return data;
  const sec = usScriptSections();
  const first = (t) => String(t || '').split(/[。\n]/).map(x => x.trim()).find(Boolean) || '';
  const feature = String(data.headline || '').trim() || first(sec['まとめ']) || first(sec['オープニング']) || `${usDateJa(data.date)}の米国市場`;
  data.summary = { feature, closing: (sm && sm.closing) || null, points: [], auto: true };
  return data;
}

// ---------- 画面と dot で同じ組み立て（2026-12-12。前は us.js の各ボタンの中にあった）----------
// AI 収集プロンプト（取得データが無ければ空）
function usCollectPrompt(){
  if(!US.data) return '';
  return US_COLLECT_PROMPT.replace(/\{\{date\}\}/g, usDateJa(US.data.targetDate)).replace(/\{\{prev\}\}/g, US.data.prevDate ? usDateJa(US.data.prevDate) : '前営業日').replace(/\{\{prevClose\}\}/g, usNyCloseHm(US.data.prevDate)).replace(/\{\{dateClose\}\}/g, usNyCloseHm(US.data.targetDate)).replace(/\{\{max\}\}/g, usMaxEarn()).replace('{{data}}', usDataText()) + (typeof AP_CODEBLOCK_NOTE === 'string' ? AP_CODEBLOCK_NOTE : '');
}
// ✅ CK（レポートのファクトチェック）のプロンプト
function usFactCheckPrompt(report){
  const base = usCollectPrompt().replace(typeof AP_CODEBLOCK_NOTE === 'string' ? AP_CODEBLOCK_NOTE : '', '');
  if(!base) return '';
  return `以下のレポートは、以下の指示でAIが生成したものです。\nレポートのファクトチェックを行い、誤っている個所と指示に沿っていない箇所のみを指摘してください。\n指摘は件数が多くても構わないので、すべて指摘してください。\n指摘がある場合には、指摘箇所、指摘内容、修正後内容を記載してください。\nレイアウトや出力形式に関する指摘は不要です。\n出典の URL は確認しなくてよいです（使わないため）。URL の誤り・不足は指摘しないでください。\n\n--指示--\n${base}\n\n--レポート--\n\n${String(report || '').trim()}`;
}
// サムネ案・X投稿文の AI の答え → { thumb, x, q }（q は締めの問い。2026-11-21 すみぽん。本文の後ろ・末尾のハッシュタグの前につなげる）
function usSnsFromAnswer(text){
  const parts = String(text || '').trim().split(/\n?===+\n?/);
  const thumb = usStripBlank((parts[0] || '').replace(/^🎨\s*サムネ案\s*/, ''));
  const q = snsCloseQuestion(parts[2]);
  const x = C.ssgCleanHashtags(C.ssgHalfWidth(usFixedTags(snsShortHoldings(snsJoinQuestion(usStripBlank((parts[1] || '').replace(/^🕊️?\s*X投稿文\s*/, '')), q)))));   // 英数字・空白は半角に（2026-12-14）
  return { thumb, x, q };
}
// 冒頭の一言・まとめ（画面の文）の資料と、AI の答えの読み取り
function usScreenResources(){ return usResources().concat([{ label: '台本', text: usScriptBody() }]); }
function usParseScreenText(text){
  const m = String(text || '').match(/\{[\s\S]*\}/); if(!m) throw new Error('画面の文の形が読めませんでした');
  const o = JSON.parse(m[0].replace(/,\s*([}\]])/g, '$1'));
  return { headline: String(o.headline || '').trim(), summary: { feature: String(o.feature || '').trim(), closing: String(o.closing || '').trim() || null, points: (Array.isArray(o.points) ? o.points : []).slice(0, 3).map(x => ({ title: String(x.title || '').trim(), body: String(x.body || '').trim() })).filter(x => x.title) } };
}
// 動画のデータ（ssgus_video に置く形）を作る。AI は呼ばない。台本のその区切りが前と同じなら、前の文と音声の長さを引き継ぐ（東証版の vidBuild と同じ）
// ③動画の「ニュースの文言」で手で直した分（2026-12-24 すみぽん「間違えて国旗に変換された場合に修正できないと困る」）を、ニュースの場面に入れる。
// edits は { レポートの見出し: { title, flag, body } }（直した項目だけ）。見出しで覚えるので、動画のデータを作り直しても残り、別のニュースには付かない。
// src・srcBody は元の見出し・本文（↺ で戻す用）。title があるときは flag も必ずあり、部品はそのとおりに出す（自動で国旗にしない）
function usApplyNewsEdit(news, edits){
  return (news || []).map(n => {
    const src = n.src ?? n.title, srcBody = n.srcBody ?? n.body, e = Object.prototype.hasOwnProperty.call(edits || {}, src) ? edits[src] : {};
    const out = { title: e.title ?? src, body: e.body ?? srcBody, src, srcBody };
    if(e.title != null) out.flag = !!e.flag;
    return out;
  });
}
function usVidNext(prev, builtAt){
  prev = prev || {};
  const data = usTseData();
  data.news = usApplyNewsEdit(data.news, prev.newsEdit);
  if(prev.data && prev.data.date === data.date){ data.headline = prev.data.headline || ''; data.summary = prev.data.summary || null; }
  if(!data.headline) data.headline = ssgHeadlineFallback(data);   // 台本の1文目は使わない（2026-12-10。assets/ssg-core.js）
  if(data.summary && data.summary.auto) data.summary = null;   // 仮のまとめは、いまの台本から作り直す
  usSummaryFallback(data);
  let narration = usNarration();
  const prevNar = (prev.settings && prev.settings.narration) || {};
  if(!Object.keys(narration).length && Object.keys(prevNar).length) narration = prevNar;
  for(const [id, v] of Object.entries(narration)){
    const p0 = prevNar[id]; if(!p0) continue;
    if(String(p0.src || '').trim() !== String(v.src || '').trim()) continue;
    // 前の文が元の台本のまま（手で直していない）で、読みがなに置き換える言葉があるときは、読みがなにした文に入れ替える（音声は作り直しが要る）
    const stale = usReading(p0.text).trim() === String(v.text || '').trim();
    narration[id] = { text: stale ? v.text : p0.text, seconds: p0.seconds ?? null, src: v.src };
  }
  const settings = Object.assign({}, prev.settings || {}, { narration });
  return Object.assign({}, prev, { data, settings, builtAt });
}
// AI の冒頭の一言・まとめを動画のデータに入れる（AI の答えが空でも、まとめの場面は出す）
function usApplyScreen(cur, sc){
  if(sc.headline) cur.data.headline = sc.headline;
  cur.data.summary = sc.summary;
  usSummaryFallback(cur.data);
  return cur;
}

const api = { usApplyNewsEdit, usAssetsNote, usCardWhen, usNyCloseMin, usNyCloseHm, US_DEFAULT_SET, US_TAG_OTHERS, US_TAG_ASSETS, US_SCRIPT_TAGS, US_TAG_ALIAS, US_TAG_RE, US_SCENE_LABEL, US_EARN_PER_PAGE, usFut, usN, usFmt, usPct, usSign, usCls, usRev, usCap, usDateJa, US_W_ICON, usW, US_TIMING, usHourJa, usJa, usNoClass, usWeather, usSaneActual, usEarnRows, usPickedEarn, usShownEarn, usDroppedEarn, usEarnMove, usEarnRank, usNewsCandidates, usMaxEarn, usDow, usAddDays, usLocal, usOsakaDay, usNyDay, usFixed, usFetchedJst, usDataText, US_COLLECT_PROMPT, usParseReport, usStockItems, usReportText, usResources, usScriptPrompt, US_SNS_PROMPT, usStripBlank, usFixedTags, usScriptBody, usScriptChars, usScriptSections, usVideoData, US_NAR_MAP, US_READINGS, usReading, usNarration, usOrderByMention, usTseData, US_SCREEN_PROMPT, usSummaryFallback, usCollectPrompt, usFactCheckPrompt, usSnsFromAnswer, usScreenResources, usParseScreenText, usVidNext, usApplyScreen, usUnent, usUnentAmp, usUnentDeep };
const out = {};
for(const [k, v] of Object.entries(api)) out[k] = typeof v === 'function' ? function(){ US = E.state(); US_NAMES = E.names() || {}; return v.apply(this, arguments); } : v;
return out;
}
const UsCore = { make };
if (typeof module === 'object' && module && module.exports) module.exports = UsCore;
else root.UsCore = UsCore;
})(typeof globalThis !== 'undefined' ? globalThis : this);
