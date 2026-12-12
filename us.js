// ============================================================
// 米国版（全自動）の画面（2026-11-14）
// 方針：docs/design/2026-11-13_米国版（全自動）の方針.md
// ・東証版とは別のタブ（#tabUs）・別の保存（localStorage の ssgus_〜）。東証版の欄・状態には触らない。
// ・① 取得（/api/us-sources）→ AI 収集プロンプト（ChatGPT などで調べさせる）→ ② 貼付・ファクトチェック
//   → 「ファクトチェック完了」で台本・サムネ案・X投稿文を AI で作る → ③ 動画（場面のデータと台本）→ ④ SNS
// ・数字（指数・値動き・決算の予想と実績・天気）はツールが出す。AI にはプロンプトで渡し、書き換えさせない。
// ・index.html の共通の道具（aiFetch・autoModelChain・autoClip・autoStripCodeFence・AP_COMMON など）を使う。
// ============================================================

const US_STATE_KEY = 'ssgus_state';
const US_SET_KEY = 'ssgus_settings';
const US_DEFAULT_SET = {
  must: 'AAPL MSFT GOOGL AMZN NVDA META TSLA',   // 必ず載せる銘柄（Mag7）
  mcap: 10,        // 決算一覧に載せる時価総額の下限（十億ドル）
  moversCap: 2,    // 変動率の高い銘柄の時価総額の下限（十億ドル）
  max: 16,         // 決算一覧に載せる数（1ページ8銘柄×2）
  // 載せる銘柄の決まり（2026-11-14 すみぽん）。決算一覧：大型（時価総額）か、値動きが大きい。個別株ニュース：時価総額と値動きの両方
  bigCap: 100,     // 決算一覧：この時価総額（十億ドル）以上なら値動きに関係なく載せる
  earnMove: 5,     // 決算一覧：値動き（引け後の銘柄は時間外）が ±この％以上なら載せる
  newsCap: 10,     // 個別株ニュース：候補にする時価総額の下限（十億ドル）
  newsMove: 5,     // 個別株ニュース：候補にする値動きの下限（±％）
  eu: 3, ed: -1, su: 1, sd: -0.5,   // 天気の幅（％）：EPS の晴れ／雨、売上の晴れ／雨（たたき台）
  hashtags: '#米国株',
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

let US = { data: null, report: '', parsed: null, script: '', snsThumb: '', snsX: '', step: '1' };

// ---------- 保存 ----------
function usSettings(){
  let s = {};
  try{ s = JSON.parse(localStorage.getItem(US_SET_KEY) || '{}') || {}; }catch(e){}
  return Object.assign({}, US_DEFAULT_SET, s);
}
function usSaveSettings(){
  const s = {};
  for(const k of Object.keys(US_DEFAULT_SET)){
    const el = document.getElementById('usSet_' + k); if(!el) continue;
    s[k] = typeof US_DEFAULT_SET[k] === 'number' ? (isFinite(parseFloat(el.value)) ? parseFloat(el.value) : US_DEFAULT_SET[k]) : el.value;
  }
  try{ localStorage.setItem(US_SET_KEY, JSON.stringify(s)); }catch(e){}
  if(US.data) usRenderAll();   // 天気の幅・載せる銘柄の決まりを変えたら描き直す
}
function usFillSettings(){
  const s = usSettings();
  for(const k of Object.keys(US_DEFAULT_SET)){ const el = document.getElementById('usSet_' + k); if(el) el.value = s[k]; }
}
function usPersist(){
  const o = { data: US.data, report: US.report, script: US.script, snsThumb: US.snsThumb, snsX: US.snsX, step: US.step, cal: US.cal || null };
  try{ localStorage.setItem(US_STATE_KEY, JSON.stringify(o)); }catch(e){ console.warn('米国版の保存に失敗', e); }
  if(typeof usSyncKick === 'function' && US.data) usSyncKick();   // サーバーにも送る（少し待ってまとめて）
}
function usRestore(){
  try{ const o = JSON.parse(localStorage.getItem(US_STATE_KEY) || 'null'); if(o) Object.assign(US, o); }catch(e){}
  US.parsed = US.report ? usParseReport(US.report) : null;
}
function usReset(){
  if(!confirm('米国版の作業（取得データ・レポート・台本・投稿文）を消して最初からにします。よろしいですか？')) return;
  US = { data: null, report: '', parsed: null, script: '', snsThumb: '', snsX: '', step: '1' };
  try{ localStorage.removeItem('ssgus_video'); }catch(e){}
  usPersist(); usRenderAll(); usStep('1');
}

// ---------- 工程 ----------
function usStep(k){
  US.step = k;
  document.querySelectorAll('#tabUs .us-step').forEach(c => c.classList.toggle('current', c.dataset.step === k));
  document.querySelectorAll('#usPills .astep-pill').forEach(p => p.classList.toggle('active', p.dataset.k === k));
  window.scrollTo(0, 0);
  if(k === 'v') usRenderVideo();
  // ③動画・④SNS（書き出しのボタンは部品が置く）を開いたら、前に作った動画のデータがあれば読み込む（AI・読み上げは呼ばない）
  if((k === 'v' || k === 'n') && typeof usVidOpen === 'function'){ try{ usVidOpen(); }catch(e){ console.warn(e); } }
  usPersist();
}
function usStatus(id, msg, cls){
  const el = document.getElementById(id); if(!el) return;
  el.textContent = msg || '';
  el.style.color = cls === 'error' ? '#f87171' : cls === 'ok' ? '#4ade80' : 'var(--muted)';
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

// ---------- 日本語の社名（株探の米国株から取る。2026-11-14 すみぽん「日本語表記にしてくれないとわからない」）----------
// 一度取った名前はブラウザに残す（ssgus_names）。取れなかった銘柄は AI の nameJa、それも無ければ英語名
const US_NAMES_KEY = 'ssgus_names';
let US_NAMES = (() => { try{ return JSON.parse(localStorage.getItem(US_NAMES_KEY) || '{}') || {}; }catch(e){ return {}; } })();
function usJa(sym, fallback){ return US_NAMES[String(sym || '').toUpperCase()] || fallback || ''; }
async function usFetchNames(){
  const d = US.data; if(!d) return;
  const v = d.movers || {};
  const all = [...((d.earnings && d.earnings.rows) || []).map(r => r.symbol), ...(v.gainers || []).slice(0, 15).map(q => q.symbol), ...(v.losers || []).slice(0, 15).map(q => q.symbol), ...(v.actives || []).slice(0, 15).map(q => q.symbol)];
  const need = [...new Set(all.map(s => String(s || '').toUpperCase()))].filter(s => s && !US_NAMES[s]);
  if(!need.length) return;
  const chunks = []; for(let i = 0; i < need.length; i += 40) chunks.push(need.slice(i, i + 40));
  const res = await Promise.all(chunks.map(c => fetch('/api/us-sources?part=names&symbols=' + encodeURIComponent(c.join(',')), { cache: 'no-store' }).then(r => r.json()).catch(() => ({}))));
  for(const r of res) Object.assign(US_NAMES, (r && r.names) || {});
  try{ localStorage.setItem(US_NAMES_KEY, JSON.stringify(US_NAMES)); }catch(e){}
}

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

// ---------- 対象日（2026-11-16 すみぽん「対象日はタブを開いた瞬間に更新して」「対象日と当日の日付ずれチェックを米国版にも」）----------
// ・直近の日＝いま取引が終わっている最後の米国の取引日。米国版のタブを開くたびに、対象日の欄をこの日にする。
//   まずこの端末で計算してすぐ入れ（休みのカレンダー US.cal。無ければ土日だけ）、サーバー（/api/us-sources?part=target。S&P500 の日足）の答えで直す。
// ・ブラウザのタブに戻ってきたときは、直近の日が変わっていたとき（開いたまま日が変わった）か、欄を手で変えていないときだけ入れ直す。
// ・この端末の作業の日（US.data.targetDate＝保存先の日）と直近の日・欄の日が違えば、欄の下に知らせる（usDateNote）。
let usLatest = '';     // いま分かっている直近の日
let usDateAuto = '';   // 欄に自動で入れた日（手で変えたかどうかの見分け）
function usNowTarget(at){
  const t = usLocal(at || Date.now(), 'America/New_York');
  let d = t.date;
  if(!(usNyDay(d) && t.min >= 960)) d = usAddDays(d, -1);   // 16:00（ニューヨーク）の引けの前は、前の日
  for(let i = 0; i < 10 && !usNyDay(d); i++) d = usAddDays(d, -1);
  return d;
}
// サーバーに対象日を聞く。wanted が空なら直近の日。戻り値 { targetDate, latestDate, inSession }
async function usTarget(wanted){
  const r = await fetch('/api/us-sources?part=target' + (wanted ? '&date=' + encodeURIComponent(wanted) : ''), { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if(!j.targetDate) throw new Error(j.error || `対象日を確かめられませんでした（HTTP ${r.status}）`);
  return j;
}
let usDateSeq = 0;
async function usDateRefresh(always){
  const el = document.getElementById('usDate'); if(!el) return;
  const seq = ++usDateSeq;
  const apply = (d) => {
    if(!d || seq !== usDateSeq) return;
    const manual = el.value && el.value !== usDateAuto;
    if(always || !manual || d !== usLatest){ el.value = d; usDateAuto = d; }
    usLatest = d; usDateNote();
  };
  try{ apply(usNowTarget()); }catch(e){ console.warn(e); }
  try{ apply((await usTarget('')).latestDate); }catch(e){ console.warn('対象日を確かめられませんでした', e); }
}
// 欄の下の知らせ：この端末の作業の日・欄の日・直近の日のずれ
function usDateNote(){
  const el = document.getElementById('usDateWarn'); if(!el) return;
  const want = (document.getElementById('usDate') || {}).value || '', work = usSyncDate(), L = [];
  if(usLatest && want && want !== usLatest) L.push(`⚠ 対象日の欄（${usDateJa(want)}）が、取引が終わっている直近の日（${usDateJa(usLatest)}）と違います。`);
  const to = want || usLatest;
  if(work && to && work !== to) L.push(`⚠ この端末の作業は ${usDateJa(work)} の回です。「データ取得」を押すと、${usDateJa(work)} の作業を保存してから ${usDateJa(to)} の回に切り替えます（${usDateJa(to)} の保存があれば開き、無ければ新しく始めます）。${usDateJa(work)} の続きをするなら、データ取得は押さずにそのまま作業してください。`);
  el.textContent = L.join('\n');
  el.style.display = L.length ? '' : 'none';
}

// ---------- 日の切り替え（2026-11-16。東証版の「基準日を変えたとき」と同じ考え方）----------
// データ取得で対象日が、この端末の作業の日と違うとき：
//   1. 前の日の作業を、前の日の自分の保存に送る（送れなければ、聞かずにファイルに出力してから進む）
//   2. 変えたあとの日の保存があれば開く（自分の保存 → ほかのアカウント・共有の保存。中身の対象日が違うものは使わない）
//   3. 無ければ、その日を新しく始める（レポート・台本・投稿文・動画のデータを空にする。前の日の保存は消さない）
// こうしないと、新しい日の取得データに前の日のレポート・台本が付いたまま、新しい日の名前で保存されてしまう。
// 戻り値：'opened'（保存を開いた）・'new'（新しく始めた）・'stay'（読み込みを取りやめた。前の日のまま）
const usSleep = (ms) => new Promise(r => setTimeout(r, ms));
function usHasWork(){ return !!(US.report || US.script || US.snsThumb || US.snsX || localStorage.getItem('ssgus_video')); }
function usExportFile(date){
  const out = { app: 'stock-slide-generator', kind: 'us', exportedAt: new Date().toISOString(), date, state: JSON.parse(localStorage.getItem(US_STATE_KEY) || 'null'), video: JSON.parse(localStorage.getItem('ssgus_video') || 'null') };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
  a.download = `ssgus_state_${String(date).replace(/-/g, '')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function usSyncFindDay(day){
  let owners = [];
  try{ const r = await (await fetch('/api/us-state?owners=1', { cache: 'no-store' })).json(); if(r.ok) owners = r.owners || []; }catch(e){}
  const cands = [];
  for(const o of owners){ const d = (o.days || []).find(x => x.date === day); if(d) cands.push({ from: o.me ? '' : o.owner, me: !!o.me, at: d.updatedAt || '' }); }
  cands.sort((a, b) => (b.me - a.me) || String(b.at).localeCompare(String(a.at)));
  for(const c of cands){
    try{
      const r = await (await fetch(`/api/us-state?date=${day}${c.from ? `&from=${encodeURIComponent(c.from)}` : ''}`, { cache: 'no-store' })).json();
      const td = r.ok && r.doc && r.doc.state && r.doc.state.data && r.doc.state.data.targetDate;
      if(!r.ok) continue;
      if(td && td !== day){ console.warn('中身の対象日が違うので開きません', day, c.from || '自分', td); continue; }
      return c;
    }catch(e){}
  }
  return null;
}
async function usSwitchDay(nd, od){
  const nosync = typeof SSG_NOSYNC !== 'undefined' && SSG_NOSYNC;
  // 1. 前の日を保存（テスト用（?nosync）はサーバーに保存しないので、そのまま進む）
  if(!nosync && (US.data || usHasWork())){
    usStatus('usFetchStatus', `📅 ${usDateJa(od)} の作業を保存しています…`);
    clearTimeout(usSyncTimer);
    for(let i = 0; i < 150 && usSyncBusy; i++) await usSleep(200);
    usSyncAgain = false;
    const saved = usSyncOff ? false : await usSyncPush(false);
    if(saved !== true && saved !== 'empty'){
      try{ usExportFile(od); }catch(e){ console.warn('出力できませんでした', e); }
      usSyncStatus(`☁ ${od} の作業をサーバーに保存できなかったので、ファイルに出力してから ${nd} に切り替えます`, 'error');
    }
  }
  // 2. 変えたあとの日の保存があれば開く
  if(!nosync && !usSyncOff){
    const src = await usSyncFindDay(nd);
    if(src){
      await usSyncOpen(nd, true, src.from || undefined);
      if(usSyncDate() !== nd) return 'stay';
      usSyncStatus(`☁ ${nd} の保存を開きました${src.from ? `（${src.from === '_shared' ? '前の共有の保存' : src.from}から。開いたあとは自分の ${nd} に保存）` : ''}`, 'ok');
      return 'opened';
    }
  }
  // 3. 新しく始める
  clearTimeout(usSyncTimer);
  const cal = US.cal || null;
  US = { data: null, report: '', parsed: null, script: '', snsThumb: '', snsX: '', step: '1', cal };
  try{ localStorage.removeItem('ssgus_video'); }catch(e){}
  if(typeof usVidHandle !== 'undefined' && usVidHandle){ try{ usVidHandle.unmount(); }catch(e){} usVidHandle = null; }
  usSyncSet({});
  usPersist(); usRenderAll(); usStep('1');
  return 'new';
}

// ---------- ① 取得 ----------
// 取得の前に確かめること（2026-11-16）：
// ・対象日（欄が空なら直近の日。休場日を入れたらその前の取引日）をサーバーに聞いてから、その日を指定して取る
// ・対象日が直近の日と違うときは確かめる（値上がり・値下がりの一覧と時間外の値動きは、今の値しか取れないため）。閉じた・キャンセルなら取らない
// ・対象日がこの端末の作業の日と違うときは、先に日を切り替える（usSwitchDay）
// ・取れたデータの対象日が違えば使わない
async function usFetch(btn){
  const s = usSettings();
  const date = (document.getElementById('usDate') || {}).value || '';
  const must = String(s.must || '').split(/[\s,、]+/).filter(Boolean).join(',');
  if(btn) btn.disabled = true;
  usStatus('usFetchStatus', '対象日を確かめています…');
  try{
    const tg = await usTarget(date);
    const td = tg.targetDate, latest = tg.latestDate || td;
    usLatest = latest; usDateNote();
    if(td !== latest){
      if(!confirm(`対象日 ${usDateJa(td)} は、取引が終わっている直近の日（${usDateJa(latest)}）と違います。\n指数と決算は ${usDateJa(td)} のものを取りますが、値上がり・値下がりの一覧と時間外の値動きは「今」の値になります。\nOK：${usDateJa(td)} で取得する\nキャンセル：取得しない`)){
        usStatus('usFetchStatus', `❌ 対象日（${usDateJa(td)}）が直近の日（${usDateJa(latest)}）と違うので、取得しませんでした。対象日の欄を直してください`, 'error');
        return;
      }
    }
    const od = usSyncDate();
    let switched = '';
    if(od && od !== td){
      switched = await usSwitchDay(td, od);
      if(switched === 'opened'){ usStatus('usFetchStatus', `📅 この端末の作業は ${usDateJa(od)} の回だったので、${usDateJa(td)} の保存を開きました（${usDateJa(od)} の作業は ${usDateJa(od)} の保存に残っています）。データを取り直すときは、もう一度データ取得を押してください`, 'ok'); return; }
      if(switched === 'stay'){ usStatus('usFetchStatus', `📅 ${usDateJa(td)} の読み込みを取りやめたので、取得していません（この端末の作業は ${usDateJa(od)} の回のまま）`); return; }
    }
    usStatus('usFetchStatus', '取得中…（指数・決算・変動率の高い銘柄）');
    const q = (o) => new URLSearchParams(Object.assign({ date: td }, o)).toString();
    const get = async (o) => { const r = await fetch('/api/us-sources?' + q(o), { cache: 'no-store' }); const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` })); if(!r.ok && !j.error) j.error = `HTTP ${r.status}`; return j; };
    const calP = usFetchCalendar();   // 休みのカレンダー（確定／取引中の判定に使う）
    const [m, e, v] = await Promise.all([
      get({ part: 'markets' }),
      get({ part: 'earnings', must, mcap: s.mcap, max: s.max, eu: s.eu, ed: s.ed, su: s.su, sd: s.sd }),
      get({ part: 'movers', mcap: s.moversCap }),
    ]);
    const err = [m, e, v].filter(x => !x.ok).map(x => x.error).filter(Boolean);
    if(!m.markets && !e.earnings) throw new Error(err.join(' / ') || '取得できませんでした');
    // 取れたデータの対象日が違えば使わない（いまの取得データはそのまま）
    const got = [...new Set([m.markets && m.targetDate, e.earnings && e.targetDate].filter(Boolean))];
    if(got.length !== 1 || got[0] !== td) throw new Error(`取れたのは ${got.map(usDateJa).join('・') || '日付不明'} のデータで、対象日 ${usDateJa(td)} と違うので使いません。もう一度データ取得を押してください`);
    US.data = { fetchedAt: new Date().toISOString(), targetDate: td, prevDate: m.prevDate || e.prevDate, markets: m.markets || null, earnings: e.earnings || null, movers: v.movers || null };
    await calP;
    usPersist(); usRenderAll();
    usSyncFetchMark = true;   // 次の保存を「データ取得の直後の版」として送る（取得の前の版と分けて残す。2026-11-16）
    usStatus('usFetchStatus', '日本語の社名を取得中…（株探）');
    await usFetchNames().catch(() => {});
    usRenderAll();
    // 対象日の値が無く、前の日の値になっている指数など
    const stale = (((m.markets || {}).markets) || []).filter(r => r.date && r.date !== td).map(r => `${r.name}は ${usDateJa(r.date)} の値`);
    const warn = [...err, ...stale, ...((m.markets || {}).errors || []), ...((e.earnings || {}).errors || []), ...((v.movers || {}).errors || [])];
    usStatus('usFetchStatus', (warn.length ? '⚠ ' + warn.join(' / ') : '✅ 取得しました') + `（対象日 ${usDateJa(td)}${switched === 'new' ? `。${usDateJa(od)} の作業は ${usDateJa(od)} の保存に残し、${usDateJa(td)} を新しく始めました` : ''}）`, warn.length ? '' : 'ok');
  }catch(err){
    usStatus('usFetchStatus', '❌ ' + err.message, 'error');
  }finally{ if(btn) btn.disabled = false; usDateNote(); }
}

function usRenderAll(){
  usRenderMarkets(); usRenderEarnings(); usRenderMovers(); usRenderReport();
  const sc = document.getElementById('usScript'); if(sc) sc.value = US.script || '';
  const st = document.getElementById('usSnsThumb'); if(st) st.value = US.snsThumb || '';
  const sx = document.getElementById('usSnsX'); if(sx) sx.value = US.snsX || '';
  const fc = document.getElementById('usReport'); if(fc && fc.value !== US.report) fc.value = US.report || '';
  const info = document.getElementById('usDateInfo');
  if(info) info.textContent = US.data ? `対象日：${usDateJa(US.data.targetDate)}（米国）・取得 ${new Date(US.data.fetchedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '';
  usDateNote();
}

function usRenderMarkets(){
  const el = document.getElementById('usMarkets'); if(!el) return;
  const m = US.data && US.data.markets;
  if(!m || !m.markets){ el.innerHTML = ''; return; }
  const rows = [];
  for(const sc of [1, 2, 3]){
    rows.push(`<tr><th colspan="4" class="us-sec">${sc}. ${US_SCENE_LABEL[sc]}</th></tr>`);
    if(sc === 2 && m.nikkeiFutures){
      const f = m.nikkeiFutures;
      rows.push(`<tr><td>日経先物（${autoEsc(f.source)}）</td><td class="num">${usFmt(f.value, 0)}</td><td class="num ${usCls(usFut(f).chg)}">前日比 ${usSign(usFut(f).chg, 0)}（${usPct(usFut(f).pct)}）</td><td class="mut">${usFixed('futures') ? '確定' : '取引中'}・${autoEsc(f.time || '')}${f.note ? '・' + autoEsc(f.note) : ''}</td></tr>`);
    }
    for(const r of m.markets.filter(x => sc === 3 ? (x.scene === 3 || x.scene === 4) : x.scene === sc)){
      const chg = r.key === 'us10y' && r.changeBp !== undefined ? `${usSign(r.changeBp, 1)}bp` : usSign(r.change);
      rows.push(`<tr><td>${autoEsc(r.name)}</td><td class="num">${r.error ? '－' : usFmt(r.value, r.key === 'usdjpy' || r.key === 'us10y' ? 3 : 2)}${r.unit === '%' ? '%' : ''}</td><td class="num ${usCls(r.pct)}">${r.error ? autoEsc(r.error) : chg + '（' + usPct(r.pct) + '）'}</td><td class="mut">${r.error ? '' : (usFixed(r.key) ? '確定・' : '取引中・')}${autoEsc(r.source || '')}${r.note ? '・' + autoEsc(r.note) : ''}</td></tr>`);
    }
  }
  const c = US.cal;
  const calNote = c ? `休みのカレンダー：${autoEsc(c.until || '')} まで（米国＝${autoEsc((c.sources || {}).usHolidays || '')}・日本＝${autoEsc((c.sources || {}).jpHolidays || '')}・祝日取引＝${autoEsc((c.sources || {}).holidayTrading || '')}）${(c.errors || []).length ? '　⚠ ' + autoEsc(c.errors.join(' / ')) : ''}` : '⚠ 休みのカレンダーが取れていません（土日だけで判定しています）';
  el.innerHTML = `<table class="us-tbl">${rows.join('')}</table><div class="mut" style="margin-top:4px;">「確定」＝取った時点で取引が止まっている値（台本で数字を読んでよい）。「取引中」＝動いている可能性がある値（台本では方向と％だけ）。${calNote}</div>`;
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
    return Object.assign({}, r, {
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
// 値動き：当日の引け後に決算を出した銘柄は時間外、それ以外は当日
function usEarnMove(r){ return r.session === 'afterhours' && r.afterPct !== null && r.afterPct !== undefined ? r.afterPct : r.dayPct; }
// 決算一覧に載せる銘柄の決まり（⚙設定で変えられる）：
//   必ず載せる銘柄／時価総額が「大型」以上／値動きが ±「決算の値動き」％以上（時価総額は候補の下限以上）。値動きの大きい順に、載せる数まで
// 返すのは { ティッカー: 載せる順 }
function usEarnRank(){
  const e = US.data && US.data.earnings; if(!e || !e.rows) return {};
  const s = usSettings();
  const ok = e.rows.filter(r => {
    const mv = Math.abs(usN(usEarnMove(r)) ?? 0);
    return r.must || (usN(r.mcap) ?? 0) >= s.bigCap * 1e9 || mv >= s.earnMove;
  });
  ok.sort((a, b) => (b.must - a.must) || (Math.abs(usN(usEarnMove(b)) ?? 0) - Math.abs(usN(usEarnMove(a)) ?? 0)));
  const out = {}; ok.slice(0, usMaxEarn()).forEach((r, i) => { out[r.symbol] = i; });
  return out;
}
// 個別株ニュースの候補（ツールが決まりで絞る）：値上がり・値下がり・売買が多い銘柄と決算の候補のうち、
// 時価総額が「個別株の時価総額」以上で、値動きが ±「個別株の値動き」％以上、決算一覧に載せる銘柄ではないもの。値動きの大きい順
function usNewsCandidates(){
  const d = US.data; if(!d) return [];
  const s = usSettings();
  const inEarn = new Set(Object.keys(usEarnRank()));
  const seen = new Map();
  const v = d.movers || {};
  for(const q of [...(v.gainers || []), ...(v.losers || []), ...(v.actives || [])]) if(q && q.symbol && !seen.has(q.symbol)) seen.set(q.symbol, { symbol: q.symbol, name: q.name, mcap: q.mcap, pct: q.pct, after: false, from: '値動き' });
  for(const r of ((d.earnings && d.earnings.rows) || [])) if(!seen.has(r.symbol)){ const mv = usEarnMove(r); seen.set(r.symbol, { symbol: r.symbol, name: r.name, mcap: r.mcap, pct: mv, after: mv === r.afterPct && r.session === 'afterhours', from: '決算' }); }
  return [...seen.values()].filter(c => !inEarn.has(c.symbol) && (usN(c.mcap) ?? 0) >= s.newsCap * 1e9 && Math.abs(usN(c.pct) ?? 0) >= s.newsMove)
    .sort((a, b) => Math.abs(usN(b.pct) ?? 0) - Math.abs(usN(a.pct) ?? 0));
}
// 決算一覧に載せる数（⚙設定の「載せる数」。1ページ8銘柄×2まで）
function usMaxEarn(){ return Math.max(1, Math.min(US_EARN_PER_PAGE * 2, Math.round(usSettings().max) || US_EARN_PER_PAGE * 2)); }

function usRenderEarnings(){
  const el = document.getElementById('usEarnings'); if(!el) return;
  const e = US.data && US.data.earnings;
  if(!e){ el.innerHTML = ''; return; }
  const rows = usEarnRows().sort((a, b) => (a.picked === b.picked ? (a.aiRank ?? 0) - (b.aiRank ?? 0) : a.picked ? -1 : 1));
  const head = `<tr><th title="ツールが決まりで選んだ順">載せる</th><th>銘柄</th><th>時価総額</th><th>発表</th><th>当日</th><th>時間外</th><th>EPS（予想→実績）</th><th>売上（予想→実績）</th><th>ガイダンス</th><th>コメント（AI）</th></tr>`;
  const body = rows.map(r => {
    const fill = (k) => r.aiFilled.includes(k) ? '<span class="us-ai" title="AI が決算発表から補った実績">AI</span>' : '';
    return `<tr class="${r.picked ? '' : 'us-off'}">
      <td class="num">${r.picked ? (r.aiRank + 1) : '－'}</td>
      <td><b>${autoEsc(r.symbol)}</b>${r.must ? ' <span class="us-must">必ず</span>' : ''}<br>${autoEsc(r.nameJa || r.name)}</td>
      <td class="num">${usCap(r.mcap)}</td>
      <td>${usHourJa(r)}<br><span class="mut">${autoEsc(r.reportDate || '')}</span></td>
      <td class="num ${usCls(r.dayPct)}">${usPct(r.dayPct)}</td>
      <td class="num ${usCls(r.afterPct)}">${usPct(r.afterPct)}${r.afterTime ? `<br><span class="mut">${autoEsc(r.afterTime)}時点</span>` : ''}</td>
      <td>${usFmt(r.eps.estimate)} → ${usFmt(r.eps.actual)}${fill('EPS')}<br>${usW(r.eps.weather)}${r.eps.diffPct !== null && r.eps.diffPct !== undefined ? `（${usPct(r.eps.diffPct)}）` : ''}</td>
      <td>${usRev(r.revenue.estimate)} → ${usRev(r.revenue.actual)}${fill('売上')}<br>${usW(r.revenue.weather)}${r.revenue.diffPct !== null && r.revenue.diffPct !== undefined ? `（${usPct(r.revenue.diffPct)}）` : ''}</td>
      <td>${usW(r.guidance)}</td>
      <td class="us-cmt">${autoEsc(r.comment)}</td></tr>`;
  }).join('');
  const picked = rows.filter(r => r.picked).length;
  const s = usSettings();
  const note = [`決算 ${e.totalReports || 0} 件のうち、候補 ${rows.length} 件（時価総額 ${Math.round(s.mcap * 10)}億ドル以上と、必ず載せる銘柄）。載せるのは ${picked} 件：必ず載せる銘柄・時価総額 ${Math.round(s.bigCap * 10)}億ドル以上・値動き ±${s.earnMove}%以上（引け後は時間外）を、値動きの大きい順に最大 ${usMaxEarn()} 件（⚙設定で変えられます）`];
  if(!e.finnhub) note.push('⚠ Finnhub が使えないため、売上と EPS の実績・寄り前／引け後が入っていません');
  el.innerHTML = `<div class="mut" style="margin:4px 0;">${note.join('<br>')}</div><div class="us-scroll"><table class="us-tbl">${head}${body}</table></div>`;
}

function usRenderMovers(){
  const el = document.getElementById('usMovers'); if(!el) return;
  const v = US.data && US.data.movers;
  if(!v){ el.innerHTML = ''; return; }
  const list = (k, t) => `<div><b>${t}</b>${(v[k] || []).slice(0, 15).map(q => `<div class="us-mv"><span>${autoEsc(q.symbol)}</span><span class="mut">${autoEsc((usJa(q.symbol) || q.name || '').slice(0, 22))}</span><span class="num ${usCls(q.pct)}">${usPct(q.pct)}</span></div>`).join('')}</div>`;
  el.innerHTML = `<div class="mut" style="margin:4px 0;">時価総額 ${Math.round((v.minCap || 0) / 1e8)}億ドル以上・${autoEsc(v.asOf || '')}時点（場面には出さず、AI が個別株を選ぶ材料にする）</div><div class="us-mvs">${list('gainers', '値上がり')}${list('losers', '値下がり')}${list('actives', '売買が多い')}</div>`;
}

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
function usNyDay(d){
  const w = usDow(d); if(w === 0 || w === 6) return false;
  return !(((US.cal && US.cal.us) || {}).holidays || []).includes(d);
}
function usFixed(key, at){
  if(['dji', 'spx', 'ixic', 'sox', 'rut', 'vix'].includes(key)) return true;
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
// カレンダーを取る（サーバーが保管している。期限が近ければサーバーが取り直す）。取れなければ前のものを使う
async function usFetchCalendar(){
  try{
    const r = await fetch('/api/market-calendar', { cache: 'no-store' }); const c = await r.json();
    if(c && c.ok && c.jp && c.us){ US.cal = { fetchedAt: c.fetchedAt, until: c.until, jp: c.jp, us: c.us, sources: c.sources, errors: c.errors || [] }; usPersist(); }
  }catch(e){ console.warn('カレンダーを取れませんでした', e); }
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
      L.push(`${r.name}：${usFmt(r.value, r.key === 'us10y' ? 3 : 2)}${r.key === 'us10y' ? '%' : ''} ${chg}${r.source === '日経' ? `（${r.time}時点）` : ''}${mark}`);
    }
    const f = m.nikkeiFutures;
    if(f) L.push(`日経平均先物（${f.source}）：${usFmt(f.value, 0)}円${opt.withAi ? '' : `（${f.time}時点）`}。${usFut(f).label} ${usFmt(usFut(f).base, 0)}円より ${usSign(usFut(f).chg, 0)}円（${usPct(usFut(f).pct)}）${opt.withAi ? (usFixed('futures') ? '【確定】' : '【取引中】') : ''}`);
  }
  // 決算はツールが決まりで選んだ銘柄だけ（収集プロンプトでは AI の答えを混ぜない）
  const rows = opt.withAi ? usPickedEarn() : usEarnRows(false).filter(r => r.picked).sort((a, b) => a.aiRank - b.aiRank);
  if(rows.length){
    L.push('\n【決算一覧に載せる銘柄】（ツールが選んだ。載せる順。値動きは％、EPS はドル、売上はドル）');
    for(const r of rows){
      const eps = `EPS 予想 ${usFmt(r.eps.estimate)}・実績 ${r.eps.actual === null ? '実績なし' : usFmt(r.eps.actual)}${r.eps.weather ? '（' + r.eps.weather + '）' : ''}`;
      const rev = `売上 予想 ${r.revenue.estimate === null ? '－' : Math.round(r.revenue.estimate)}・実績 ${r.revenue.actual === null ? '実績なし' : Math.round(r.revenue.actual)}${r.revenue.weather ? '（' + r.revenue.weather + '）' : ''}`;
      // 台本用には時刻を渡さない（台本に時刻を入れさせない。時刻は画面の注記に出す）。時間外は取引中の値
      const mv = r.session === 'afterhours' ? `当日 ${usPct(r.dayPct)}${opt.withAi ? '【確定】' : ''}・時間外 ${usPct(r.afterPct)}${opt.withAi ? '【取引中】' : (r.afterTime ? '（日本時間 ' + r.afterTime + '時点）' : '')}` : `当日 ${usPct(r.dayPct)}${opt.withAi ? '【確定】' : ''}`;
      L.push(`${r.symbol}（${r.nameJa ? r.nameJa + '／' : ''}${r.name}、時価総額 ${usCap(r.mcap)}）：${usHourJa(r)}の決算（${r.reportDate}）。${mv}。${eps}。${rev}${opt.withAi && r.guidance ? `。見通し ${r.guidance}${r.guidanceInfo ? `（${r.guidanceInfo.period}の${r.guidanceInfo.metric} 会社の見通し ${r.guidanceInfo.value}・市場予想 ${r.guidanceInfo.consensus}）` : ''}` : ''}${opt.withAi && r.comment ? `。コメント：${r.comment}` : ''}`);
    }
  }
  if(!opt.noMovers){
    const s = usSettings(), c = usNewsCandidates();
    L.push(`\n【個別株ニュースの候補】（ツールが絞った。時価総額 ${Math.round(s.newsCap * 10)}億ドル以上・値動き ±${s.newsMove}%以上・決算一覧の銘柄を除く。値動きの大きい順）`);
    L.push(c.length ? c.map(q => `${q.symbol}（${usJa(q.symbol) ? usJa(q.symbol) + '／' : ''}${q.name}、時価総額 ${usCap(q.mcap)}）${usPct(q.pct)}${q.after ? '（時間外）' : ''}`).join('\n') : 'なし');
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
・{{prev}}の米国の取引終了（米国東部時間 16:00）から、{{date}}の取引終了（米国東部時間 16:00）までに出たものに限る。
・1社（または当事者の数社）だけの材料は、ここではなく「２．個別株の材料」に書く。
・他社・業界の出来事が複数の銘柄に波及した話は、ここに書く。
・title は全角30文字以内、detail は全角90文字以内。date にそのニュースが出た日（米国東部時間、YYYY-MM-DD）。source に出典の URL。

２．個別株の材料（stockNews：最大5銘柄）
・【個別株ニュースの候補】の中から選ぶ（候補に無い銘柄は選ばない。候補はツールが時価総額と値動きで絞ってあり、決算一覧の銘柄は入っていない）。
・選ぶのは、値動きの理由になった材料が具体的に確認できた銘柄だけ（プレスリリース、決算発表、投資判断や目標株価の変更、M&A、受注、規制・訴訟など）。理由が確認できない銘柄は載せない。除外した銘柄には一切触れない。
・材料は、{{prev}}の取引終了（米国東部時間 16:00）から{{date}}の取引終了（米国東部時間 16:00）までに出たものに限る（（時間外）と付いた銘柄は、引け後に出た材料でよい）。それより前に出た材料（前の日にすでに株価が反応した決算など）は、その日の値動きの理由にしない。そうした材料しか確認できない銘柄は載せない。
・理由にするのは、その銘柄自身が当事者になった出来事だけ。当事者が複数社いる出来事は、当事者の各社に書いてよい。
・他社・業界・市場全体の出来事が波及しただけの銘柄（親会社・子会社の出来事、業界全体への投資判断の変更を含む）は載せない。こうした波及の話は「１．市場全体のニュース」に書く。
・同じ出来事を、当事者でない複数の銘柄の材料にしない。
・候補の中では、値動きの大きい銘柄（±10%以上）を優先する。5銘柄に満たなければ、ある分だけでよい（候補が無い・材料が確認できない日は空 [] でよい）。
・「市場全体の調整」「理由は不明」などのあいまいな記載は禁止。
・「１．市場全体のニュース」と内容を重ねない。その銘柄自身の話は個別株の材料に、ほかの銘柄への波及は市場全体のニュースに書き分ける。
・headline は全角20文字以内で、何があったか（材料）を書く。detail は全角40文字以内で、その材料の中身と、なぜ株価が動いたかを書く。date に材料が出た日（米国東部時間、YYYY-MM-DD）。source に出典の URL。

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
  - guidanceSource：見通しの数字の出典 URL（会社の決算発表・IR を優先）。見通しを出していない・市場予想が分からない場合は、guidanceValue・guidanceConsensus を null にする（推測で埋めない）。
・【決算一覧に載せる銘柄】で「実績なし」と書いた銘柄だけ、会社の決算発表（プレスリリース・SEC の 8-K・IR ページ）から実績を拾う。ニュース記事やまとめサイトの数字は使わない。
  - EPS は調整後（Non-GAAP）を使う。会社が調整後を出していなければ GAAP を使い、epsBasis に "GAAP" と書く。
  - 売上はドル単位の数値で書く（例：185億2000万ドルなら 18520000000）。
  - actualSource に出典の URL を必ず付ける。拾えなければ null のまま（推測で埋めない）。
  - 実績が入っている銘柄は epsActual・revenueActual を null のままにする。

４．銘柄名
・nameJa には、【ツールが取得したデータ】に日本語の社名（「／」の前）があればそのまま書く。無い銘柄だけ、日本で一般的なカタカナの社名を書く（例：エヌビディア、アップル）。

【出力】次の形の JSON だけを出力してください。
{
  "marketNews": [ { "title": "", "detail": "", "date": "YYYY-MM-DD", "source": "URL" } ],
  "stockNews": [ { "symbol": "ティッカー", "nameJa": "", "headline": "", "detail": "", "date": "YYYY-MM-DD", "source": "URL" } ],
  "earnings": [ { "symbol": "ティッカー", "nameJa": "", "comment": "", "guidancePeriod": "次の四半期|通期", "guidanceMetric": "売上|EPS", "guidanceValue": null, "guidanceConsensus": null, "guidanceSource": "URL", "epsActual": null, "revenueActual": null, "epsBasis": "調整後|GAAP", "actualSource": "URL" } ]
}

【ツールが取得したデータ】
{{data}}`;

function usCollectPromptText(){
  if(!US.data){ alert('先に「データ取得」を押してください'); return ''; }
  return US_COLLECT_PROMPT.replace(/\{\{date\}\}/g, usDateJa(US.data.targetDate)).replace(/\{\{prev\}\}/g, US.data.prevDate ? usDateJa(US.data.prevDate) : '前営業日').replace(/\{\{max\}\}/g, usMaxEarn()).replace('{{data}}', usDataText()) + (typeof AP_CODEBLOCK_NOTE === 'string' ? AP_CODEBLOCK_NOTE : '');
}
function usCopyCollect(btn){ const t = usCollectPromptText(); if(t){ autoClip(t, btn); usStep('2'); } }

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
function usReportChanged(){
  US.report = (document.getElementById('usReport') || {}).value || '';
  US.parsed = US.report.trim() ? usParseReport(US.report) : null;
  usPersist(); usRenderReport(); usRenderEarnings();
}
async function usPasteReport(btn){
  const el = document.getElementById('usReport');
  try{ el.value = await navigator.clipboard.readText(); }
  catch(e){ el.focus(); alert('クリップボードを読み取れませんでした。Ctrl+V で貼り付けてください。'); return; }
  usReportChanged();
  if(US.parsed) usCopyFactCheck(btn);   // 東証版と同じく、貼ったらファクトチェックのプロンプトもコピーする
}
function usRenderReport(){
  const el = document.getElementById('usReportView'); if(!el) return;
  if(!US.report.trim()){ el.innerHTML = ''; return; }
  const p = US.parsed;
  if(!p){ el.innerHTML = '<div class="us-err">❌ JSON として読めません。AI の回答の JSON 部分をそのまま貼ってください。</div>'; return; }
  const link = (u) => /^https?:\/\//.test(String(u || '')) ? ` <a href="${autoEsc(u)}" target="_blank" rel="noopener" class="mut">出典</a>` : '';
  const mn = p.marketNews.map(n => `<li><b>${autoEsc(n.title)}</b>${n.date ? ` <span class="mut">${autoEsc(n.date)}</span>` : ''}${link(n.source)}<br><span class="mut">${autoEsc(n.detail)}</span></li>`).join('');
  const rows = usPickedEarn();
  const ai = rows.filter(r => r.aiFilled.length);
  const miss = rows.filter(r => r.eps.actual === null && r.revenue.actual === null);
  // AI の答えのうち、ツールが選んだ銘柄に無いもの（使わない）と、コメントが無い銘柄を知らせる
  const pickedSet = new Set(rows.map(r => r.symbol));
  const extraE = p.earnings.map(a => String((a && a.symbol) || '').toUpperCase().trim()).filter(x => x && !pickedSet.has(x));
  const noCmt = rows.filter(r => !r.comment).map(r => r.symbol);
  const cands = new Set(usNewsCandidates().map(c => c.symbol));
  const extraN = p.stockNews.map(n => String((n && n.symbol) || '').toUpperCase().trim()).filter(x => x && !cands.has(x));
  const notes = [];
  if(noCmt.length) notes.push(`コメントが無い決算銘柄：${noCmt.join('・')}`);
  if(extraE.length) notes.push(`決算一覧に無いので使わない銘柄（決算）：${extraE.join('・')}`);
  if(extraN.length) notes.push(`個別株ニュースの候補に無いので使わない銘柄：${extraN.join('・')}`);
  if(p.stockNews.length > 5) notes.push(`個別株が ${p.stockNews.length} 件あります（先頭の5件を使います）`);
  if(ai.length) notes.push('AI が補った実績：' + ai.map(r => `${r.symbol}（${r.aiFilled.join('・')}・${r.actualSource ? `<a href="${autoEsc(r.actualSource)}" target="_blank" rel="noopener">出典</a>` : '出典なし'}）`).join('、'));
  if(miss.length) notes.push('実績が無い銘柄（天気は「－」）：' + miss.map(r => r.symbol).join('、'));
  el.innerHTML = `<div class="us-rep">
    ${notes.length ? `<div class="us-warn">${notes.join('<br>')}</div>` : ''}
    <div><b>市場全体のニュース（${p.marketNews.length}本）</b><ol>${mn}</ol></div>
    <div style="margin-top:6px;"><b>動画に使う個別株ニュース（${usStockItems().length}銘柄）</b>${usStockItems().length ? '' : '<span class="mut">　なし（個別株ニュースの場面は出しません）</span>'}</div>
    ${usStockItems().length ? `<div class="us-scroll"><table class="us-tbl"><tr><th>順</th><th>銘柄</th><th>変動率</th><th>ニュース</th></tr>${usStockItems().map((it, i) => usStockRowHtml(it, i, p.stockNews.find(n => String((n && n.symbol) || "").toUpperCase().trim() === it.symbol))).join('')}</table></div>` : ''}
    <div style="margin-top:6px;"><b>動画に使う決算銘柄（${rows.length}銘柄${rows.length > US_EARN_PER_PAGE ? '・2ページ' : ''}）</b>${rows.length ? '' : '<span class="mut">　なし（決算一覧の場面は出しません）</span>'}</div>
    ${rows.length ? `<div class="us-scroll"><table class="us-tbl"><tr><th>順</th><th>銘柄</th><th>発表</th><th>変動率</th><th>売上</th><th>利益</th><th>見通し</th><th>コメント</th></tr>${rows.map(usEarnRowHtml).join('')}</table></div>` : ''}
    <div class="mut">売上・利益の天気はツールの計算、見通しとコメントは AI です（AI が補った実績には「AI」の印）。候補の全部は ①の決算一覧にあります。</div></div>`;
}
// 動画に使う個別株ニュース（最大5銘柄）。変動率はツールが取った値：決算の候補にあればその値動き（当日の引け後に出した銘柄は時間外）、
// 無ければ変動率の高い銘柄の一覧の値。どちらにも無ければ空（AI に数字は書かせない）
function usStockItems(){
  const d = US.data, p = US.parsed; if(!d || !p) return [];
  // 使うのは、ツールが絞った候補にある銘柄だけ（決算一覧と重ねない・値動きの小さい銘柄を入れない）。変動率も候補の値
  const cand = new Map(usNewsCandidates().map(c => [c.symbol, c]));
  return p.stockNews.map(n => ({ n, sym: String((n && n.symbol) || '').toUpperCase().trim() })).filter(x => cand.has(x.sym)).slice(0, 5).map(({ n, sym }) => {
    const c = cand.get(sym);
    return { symbol: sym, name: usJa(sym, n.nameJa) || sym, after: !!c.after, pct: c.pct, headline: n.headline || '', detail: n.detail || '' };
  });
}
// ②に出す、動画に使う個別株ニュースの1行（動画と同じ「銘柄・変動率・ニュース」）
function usStockRowHtml(it, i, n){
  const src = n && /^https?:\/\//.test(String(n.source || '')) ? ` <a href="${autoEsc(n.source)}" target="_blank" rel="noopener" class="mut">出典</a>` : '';
  return `<tr><td class="num">${i + 1}</td>
    <td><b>${autoEsc(it.name)}</b><br><span class="mut">${autoEsc(it.symbol)}</span></td>
    <td class="num ${usCls(it.pct)}">${usPct(it.pct)}${it.after ? '<br><span class="mut">（アフター）</span>' : ''}</td>
    <td><b>${autoEsc(it.headline)}</b>${n && n.date ? ` <span class="mut">${autoEsc(n.date)}</span>` : ''}${src}<br><span class="mut">${autoEsc(it.detail)}</span></td></tr>`;
}
// ②に出す、動画に使う決算銘柄の1行。変動率は動画と同じく1つ（当日の引け後に出した銘柄は時間外＝アフター）
function usEarnRowHtml(r){
  const after = r.session === 'afterhours' && r.afterPct !== null && r.afterPct !== undefined;
  const mv = after ? r.afterPct : r.dayPct;
  const fill = (k) => r.aiFilled.includes(k) ? '<span class="us-ai" title="AI が決算発表から補った実績">AI</span>' : '';
  const diff = (x) => (x.diffPct !== null && x.diffPct !== undefined ? `<br><span class="mut">予想比 ${usPct(x.diffPct)}</span>` : '');
  const src = /^https?:\/\//.test(String(r.guidanceSource || '')) ? ` <a href="${autoEsc(r.guidanceSource)}" target="_blank" rel="noopener" class="mut">出典</a>` : '';
  return `<tr><td class="num">${r.aiRank + 1}</td>
    <td><b>${autoEsc(r.nameJa || r.name)}</b><br><span class="mut">${autoEsc(r.symbol)}</span></td>
    <td>${usHourJa(r)}</td>
    <td class="num ${usCls(mv)}">${usPct(mv)}${after ? '<br><span class="mut">（アフター）</span>' : ''}</td>
    <td>${usW(r.revenue.weather)}${fill('売上')}${diff(r.revenue)}</td>
    <td>${usW(r.eps.weather)}${fill('EPS')}${diff(r.eps)}</td>
    <td>${usW(r.guidance)}${src}</td>
    <td class="us-cmt">${autoEsc(r.comment)}</td></tr>`;
}
function usCopyFactCheck(btn){
  const base = usCollectPromptText().replace(typeof AP_CODEBLOCK_NOTE === 'string' ? AP_CODEBLOCK_NOTE : '', '');
  if(!base) return;
  const report = ((document.getElementById('usReport') || {}).value || '').trim();
  autoClip(`以下のレポートは、以下の指示でAIが生成したものです。\nレポートのファクトチェックを行い、誤っている個所と指示に沿っていない箇所のみを指摘してください。\n指摘は件数が多くても構わないので、すべて指摘してください。\n指摘がある場合には、指摘箇所、指摘内容、修正後内容を記載してください。\nレイアウトや出力形式に関する指摘は不要です。\n\n--指示--\n${base}\n\n--レポート--\n\n${report}`, btn);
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
0.オープニング（その日の米国市場で何が起きたかを、1文で言い切る）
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
・社名・銘柄名の前に「米」を付けない。
・オープニングは1文だけにし、その日に何が起きたかを言い切って終えてください（その1文がそのまま結論になるように）。
・まとめは、どの日にも言える一般論で終えず、その日の具体（銘柄名・材料）を入れてください。
・書き終えたら、すべての文を物差し1〜3で読み直し、当てはまる文を直してから出力してください。全体が750文字を超えていたら、重要度の低いニュース・銘柄から削って収めてください。ニュース・個別株・決算に全角50文字を超える文があれば、理由と結果だけを残して短くしてください。
【動画の読み上げとして】
・指数や決算の数字は動画の画面に出ます。各区切りの最初の文を「〜では」「〜には」のような、何の話かを示す言い方で始めず、指数名や銘柄名から始めてください。
・数字は全部を読まず、要点になるものだけにしてください。
・ひとつの区切りの中で、同じ内容をくり返し言わないでください。
・オープニングとまとめで日付を言うときは、米国の日付を月日で言ってください（「昨夜」「本日」は使わない）。
・オープニングでは、個別の指数の値動きは言わないでください。
・銘柄名はカタカナの社名で言い、ティッカー（英字の略号）は読まないでください。
・ドルの金額は「1.25ドル」「185億ドル」のように読める形で書いてください。
・時刻は台本に入れないでください（「日本時間8時55分時点」「午前7時時点」などは言わない。時刻は動画の画面に出します）。時間外の値動きは「時間外では4％高」のように、時刻を付けずに言ってください。
【数字の読み方】
・資料の各行の末尾に【確定】か【取引中】を付けてあります。
・【確定】（取引が終わっていて、動画を見るときも変わらない値。米国の指数など）は、終値や値幅などの数字を読んでかまいません。
・【取引中】（動画を見るときには動いている可能性がある値。為替・金利・金・原油・ビットコイン・時間外の株価など）は、細かい数字（価格・値幅・bp）は読まず、「大きく上がった」「下げた」などの方向と大きさだけにしてください。前日比の％は言ってかまいません。
${C.VoiceNote_Principle || ''}${C.VoiceNote_Basic || ''}${C.VoiceNote_tatoe || ''}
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

async function usAi(prompt, resources, cls){
  const res = await aiFetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, resources, temperature: 0.3, models: autoModelChain(cls || 'high') }) });
  const d = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if(!d.ok) throw new Error(d.error || `HTTP ${res.status}`);
  return { text: String(d.text || '').trim(), model: d.model || '' };
}
function usStripBlank(t){ return typeof autoStripBlankLines === 'function' ? autoStripBlankLines(t) : String(t || '').replace(/\n{2,}/g, '\n').trim(); }
function usFixedTags(text){
  const raw = String(usSettings().hashtags || '').trim(); if(!raw) return text;
  const tags = raw.split(/[\s　]+/).filter(Boolean).map(t => t.startsWith('#') ? t : '#' + t);
  const have = new Set(text.match(/#[^\s#　]+/g) || []);
  const add = tags.filter(t => !have.has(t));
  return add.length ? (text.replace(/\s+$/, '') + ' ' + add.join(' ')).trim() : text;
}
async function usGenScript(btn){
  if(!US.data || !US.parsed) throw new Error('先に①データ取得と②レポートの貼付をしてください');
  usStatus('usScriptStatus', `台本を生成中…（${typeof aiName === 'function' ? aiName() : 'AI'}）`);
  const r = await usAi(usScriptPrompt(), usResources(), 'high');
  US.script = usStripBlank(r.text); usPersist();
  const el = document.getElementById('usScript'); if(el) el.value = US.script;
  usStatus('usScriptStatus', `✅ 台本（${usScriptChars()}文字・${r.model}）`, 'ok');
}
async function usGenSns(btn){
  if(!US.data || !US.parsed) throw new Error('先に①データ取得と②レポートの貼付をしてください');
  usStatus('usSnsStatus', 'サムネ案・X投稿文を生成中…');
  const r = await usAi(US_SNS_PROMPT, usResources(), 'high');
  const parts = r.text.split(/\n?===+\n?/);
  US.snsThumb = usStripBlank((parts[0] || '').replace(/^🎨\s*サムネ案\s*/, ''));
  const q = snsCloseQuestion(parts[2]);   // 締めの問い（2026-11-21 すみぽん）。本文の後ろ・末尾のハッシュタグの前につなげる
  US.snsX = usFixedTags(snsShortHoldings(snsJoinQuestion(usStripBlank((parts[1] || '').replace(/^🕊️?\s*X投稿文\s*/, '')), q)));
  { const o = usVidLoad() || {}; if(o.thumbPick){ delete o.thumbPick; usVidSave(o); } }   // サムネ案を作り直したら、選ぶ案はおすすめに戻す
  usPersist(); usRenderAll(); usThumbPickRender();
  usStatus('usSnsStatus', `✅ サムネ案・X投稿文（${r.model}）${q ? '' : '（締めの問いが見つかりません）'}`, 'ok');
}
async function usRunAll(btn){
  if(!US.data){ alert('先に①データ取得をしてください'); return; }
  if(!US.parsed){ alert('②に AI のレポート（JSON）を貼ってください'); return; }
  const o = btn.textContent; btn.disabled = true;
  usStep('v');
  // 進み具合は③動画の上に出す（押したボタンは②にあり、③に移ると見えないため）
  const step = (msg) => { btn.textContent = msg; usVidStatus(msg); };
  const errs = [];
  try{
    step('台本を作成中…（1/4）'); await usGenScript();
    // 台本ができたら、すぐ「動画のデータを作る」（2026-11-17 すみぽん。前は最後にしていて、途中のサムネ案などで失敗すると作られなかった）
    step('動画のデータを作成中…（2/4）');
    if(!(await usVidBuild(null, true))) errs.push('動画のデータ');
    // ここから先は失敗しても止めない（動画のデータは作ってある）
    step('サムネ案・X投稿文を作成中…（3/4）');
    try{ await usGenSns(); }catch(e){ errs.push('サムネ案・X投稿文：' + e.message); usStatus('usSnsStatus', '❌ ' + e.message, 'error'); }
    usRenderVideo();
    step('冒頭の一言とまとめを作成中…（4/4）');
    await usVidBuild(null, true);   // サムネ案ができたら、サムネの文言を入れ直す
    await usVidScreenAi(null);
    if(/^❌/.test((document.getElementById('usVidStatus') || {}).textContent || '')) errs.push('一言・まとめ');
    btn.textContent = errs.length ? '⚠ 一部失敗' : '✅ 完了';
    usVidStatus(errs.length ? `⚠ 動画のデータは作りました。うまくいかなかったもの：${errs.join(' ／ ')}（③・④の各ボタンで作り直せます）` : '✅ 台本・動画のデータ・サムネ案・X投稿文・一言とまとめを作りました', errs.length ? 'error' : 'ok');
  }catch(e){ btn.textContent = '❌ ' + e.message; usStatus('usScriptStatus', '❌ ' + e.message, 'error'); usVidStatus('❌ 台本を作れませんでした：' + e.message, 'error'); }
  finally{ btn.disabled = false; setTimeout(() => { btn.textContent = o; }, 2500); }
}
async function usRegen(kind, btn){
  btn.disabled = true;
  try{
    if(kind === 'script'){
      await usGenScript(btn); await usScriptApply();
      // 台本を作り直したら、画面に出す冒頭の一言とまとめ（AI）も新しい台本に合わせて作り直す（動画のデータがあるときだけ）
      if(typeof usVidLoad === 'function' && (usVidLoad() || {}).data) await usVidScreenAi(null);
    } else await usGenSns(btn);
    usRenderVideo();
  }
  catch(e){ usStatus(kind === 'script' ? 'usScriptStatus' : 'usSnsStatus', '❌ ' + e.message, 'error'); }
  finally{ btn.disabled = false; }
}
// 台本（全体）を直した・作り直したら、③動画の場面ごとの台本にも入れ直す（動画のデータがあるときだけ。AI は呼ばない）。
// 文が変わった場面は、前の音声が「台本と違う音声」になる（合わせるなら音声を作り直す）。変わっていない場面は、文も音声もそのまま
async function usScriptApply(){
  if(typeof usVidLoad !== 'function' || !(usVidLoad() || {}).data) return;
  if(await usVidBuild(null, true)) usVidStatus('✅ 場面ごとの台本に反映しました（文が変わった場面は、音声を作り直してください）', 'ok');
}
function usScriptBody(){ const re = US_TAG_RE(); return String(US.script || '').split('\n').filter(l => !re.test(l)).join('\n').trim(); }
function usScriptChars(){ return usScriptBody().replace(/\s/g, '').length; }
function usScriptChanged(){ US.script = (document.getElementById('usScript') || {}).value || ''; usPersist(); usStatus('usScriptStatus', `${usScriptChars()}文字（約${Math.round(usScriptChars() / 7)}秒）`); usRenderVideo(); }
function usSnsChanged(){ US.snsThumb = (document.getElementById('usSnsThumb') || {}).value || ''; US.snsX = (document.getElementById('usSnsX') || {}).value || ''; usPersist(); usThumbPickRender(); }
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
  const pick = (keys) => keys.map(k => m.find(r => r.key === k)).filter(Boolean).map(r => ({ key: r.key, name: r.name, value: r.value, change: r.change, pct: r.pct, changeBp: r.changeBp, unit: r.unit, source: r.source, history: r.history }));
  const sec = usScriptSections();
  const p = US.parsed || { marketNews: [], stockNews: [] };
  // 決算一覧・個別株・ニュースは、台本で話す順に並べる（話さないものは後ろ。決算はそのあとでページに分ける）
  const earn = usOrderByMention(usPickedEarn().map(r => ({
    symbol: r.symbol, name: r.nameJa || r.name, timing: usHourJa(r), session: r.session,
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
function usRenderVideo(){
  const el = document.getElementById('usVideoData'); if(!el) return;
  const v = usVideoData();
  if(!v){ el.innerHTML = '<div class="mut">①データ取得のあとに出ます。</div>'; return; }
  const s = v.scenes;
  const missing = US_SCRIPT_TAGS.filter(t => US.script && !(t in usScriptSections()));
  const line = (t, n, extra) => `<tr><td>${t}</td><td>${extra}</td><td class="mut">${n ? autoEsc(n.slice(0, 60)) + (n.length > 60 ? '…' : '') : '（台本なし）'}</td></tr>`;
  const mv = (items) => items.map(i => `${autoEsc(i.name)} ${usPct(i.pct)}`).join('・');
  el.innerHTML = `${missing.length && US.script ? `<div class="us-warn">台本に無い区切り：${missing.join('・')}</div>` : ''}
  <table class="us-tbl"><tr><th>場面</th><th>画面に出すもの</th><th>読み上げ（台本の頭）</th></tr>
  ${line('0. サムネ・表紙', v.opening, '（東証版と同じ）')}
  ${line('1. 米国3指数', s.indices.narration, mv(s.indices.items) + '＋チャート')}
  ${line('2. ' + US_TAG_OTHERS, s.otherIndices.narration, mv(s.otherIndices.items) + (s.japan.futures ? `・日経先物 ${usFmt(s.japan.futures.value, 0)}（前日比 ${usSign(usFut(s.japan.futures).chg, 0)}）` : ''))}
  ${line('3. ' + US_TAG_ASSETS, s.assets.narration, mv([...s.japan.items, ...s.assets.items]))}
  ${line('4. ニュース', s.news.narration, s.news.items.length + '本')}
  ${line('5. 個別株', s.stocks.narration, s.stocks.items.map(i => autoEsc(i.name)).join('・') || 'なし')}
  ${line('6. 決算一覧', s.earnings.narration, s.earnings.pages.length ? s.earnings.pages.map((p, i) => `${i + 1}ページ目 ${p.length}銘柄`).join('・') : 'なし（場面ごと出さない）')}
  ${line('7. まとめ', v.summary, '')}
  </table>`;
}
function usCopyVideoData(btn){ const v = usVideoData(); if(!v){ alert('先に①データ取得をしてください'); return; } autoClip(JSON.stringify(v, null, 2), btn); }
function usCopy(id, btn){ autoClip((document.getElementById(id) || {}).value || '', btn); }

// ---------- テキストモデル（米国版の⚙設定。中身は東証版の⚙設定の「テキストモデル」と同じ1つの設定）----------
// 選択肢は東証版の欄（autoModelOverride）から写し、どちらで変えても両方に反映する（保存は東証版の仕組みのまま）
// 読み上げの声・音声モデル（③動画・⚙設定）も同じ作り（2026-11-16 すみぽん「米国版の音声モデルを選択する箇所がない」）。
// 米国版の読み上げは前から東証版の欄（autoTtsVoice・autoTtsModel）の値で作っていたが、米国版の画面に欄が無かった
function usModelInit(){
  usMirror('autoModelOverride', 'usModel');
  for(const id of ['usTtsVoice', 'usTtsVoice2']) usMirror('autoTtsVoice', id);
  for(const id of ['usTtsModel', 'usTtsModel2']) usMirror('autoTtsModel', id);
}
function usMirror(srcId, dstId){
  const src = document.getElementById(srcId), dst = document.getElementById(dstId);
  if(!src || !dst) return;
  dst.innerHTML = src.innerHTML; dst.value = src.value;
  dst.addEventListener('change', () => { src.value = dst.value; src.dispatchEvent(new Event('change', { bubbles: true })); src.dispatchEvent(new Event('input', { bubbles: true })); });
  src.addEventListener('change', () => { dst.value = src.value; });
}

// ---------- 起動 ----------
let _usReady = false;
// 米国版のタブを開くたびに呼ばれる（index.html の switchTab）。準備は最初の1回だけ、対象日の欄は開くたびに直近の日にする（2026-11-16）
function usInit(){
  if(!_usReady){
    _usReady = true;
    usRestore(); usFillSettings(); usModelInit(); usRenderAll();
    usStep(US.step || '1');
    usSyncBoot().then(() => usSyncList());
    if(US.script) usStatus('usScriptStatus', `${usScriptChars()}文字（約${Math.round(usScriptChars() / 7)}秒）`);
    if(!US.cal) usFetchCalendar().then(() => usDateRefresh(false));   // 休みのカレンダーがまだ無い端末（直近の日の計算に使う）
    // ブラウザのタブに戻ってきたとき（開いたまま日が変わっていないか）
    document.addEventListener('visibilitychange', () => {
      const tab = document.getElementById('tabUs');
      if(document.visibilityState === 'visible' && tab && tab.classList.contains('active')) usDateRefresh(false);
    });
  }
  usDateRefresh(true);
}

// ---------- ③ 動画：動画の部品（KessanViz.tse）で米国の場面を描く（2026-11-14）----------
// 東証の部品（プレビュー・場面ごとの読み上げ・MP4 の書き出し・BGM）をそのまま使い、データに market:"us" を付けて米国の場面の並びにする。
// 保存は ssgus_video（東証の ssg_video とは別）。音声は部品の IndexedDB に namespace「us-日付」で置く。
const US_VID_KEY = 'ssgus_video';
let usVidHandle = null;
function usVidLoad(){ try{ return JSON.parse(localStorage.getItem(US_VID_KEY) || 'null'); }catch(e){ return null; } }
function usVidSave(o){ try{ localStorage.setItem(US_VID_KEY, JSON.stringify(o)); }catch(e){ console.warn('米国版の動画の保存に失敗', e); } if(typeof usSyncKick === 'function') usSyncKick(); }
function usVidStatus(msg, cls){ usStatus('usVidStatus', msg, cls); }

// 台本の区切り → 動画の場面
const US_NAR_MAP = { cover: 'オープニング', index: '米国指数', usOthers: US_TAG_OTHERS, usAssets: US_TAG_ASSETS, news: 'ニュース', usStocks: '個別株', usEarnings1: '決算', summary: 'まとめ' };
// 読み上げで読み違える言葉は、ツールが読みがなに置き換えてから場面ごとの台本に入れる（2026-11-16 すみぽん「NYダウ・ラッセル2000・VIX の読みが変。ツール側で制御」）。
// AI への指示には頼らない。台本の欄（全体）は元の表記のまま、③動画の場面ごとの台本（＝読み上げに渡す文）だけ読みがなにする。足すときはここに並べる
const US_READINGS = [
  [/[NＮ][YＹ]\s*ダウ/g, 'ニューヨークダウ'],
  [/ラッセル\s*(?:2,?000|２[,，]?０００)/g, 'ラッセルにせん'],
  [/[VＶ][IＩ][XＸ]/g, 'ビックス'],
];
function usReading(text){ let t = String(text || ''); for(const [re, to] of US_READINGS) t = t.replace(re, to); return t; }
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
  const q = (r, o = {}) => r ? Object.assign({ name: r.name, value: r.value, change: r.change, pct: r.pct, decimals: 2 }, o) : null;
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
  const after = usPickedEarn().filter(r => r.afterTime).map(r => r.afterTime)[0] || null;
  return {
    market: 'us', brand: '米国マーケット振り返り', date: v.date, headline: '',
    // 時刻は台本で読まず、画面の下の注記に出す（2026-11-14 すみぽん）
    notes: { usOthers: futures.length && f.time ? `日経平均先物は日本時間 ${f.time} 時点` : '', usAssets: `日本時間 ${usFetchedJst()} 時点`, usStocks: after && s.stocks.items.some(i => i.after) ? `時間外の値動きは日本時間 ${after} 時点` : '' },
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

// 画面の文（冒頭の一言・まとめ）。東証版の VID_SCREEN_PROMPT と同じ決まり（銘柄の添え物は無し）
const US_SCREEN_PROMPT = `以下の資料と台本をもとに、この日の米国株式市場を振り返る動画の画面に出す文を作ってください。
・headline：動画の最初に大きく出す文。この日のマーケット全体の特徴が一文でわかるように、20文字以内でまとめてください。どの日にも書けるような言葉は付けないでください。
・feature：最後の「まとめ」に出す、この日のマーケットの特長がわかる1文。40文字以内。日付や銘柄名を入れ替えても使える文（どの日にも言える一般論）にせず、その日ならではの具体を書いてください。
・points：まとめに出す注目点を3つ。title は何が起きたかがわかる見出しで15文字以内、body は40文字以内。全ての情報を書かず、注目点だけを選んでください（日本市場への影響を1つ入れてよい）。
・closing：まとめの図の最後に出す、この日の相場の流れをひと言で表す1文。30文字以内。これも、どの日にも言える文（例：「見通しの強弱で明暗が分かれた」）にしないでください。
・数字と銘柄名は資料と台本のとおりに書いてください。銘柄名はカタカナの社名にしてください。
・次の形の JSON だけを出力してください。
{"headline":"","feature":"","points":[{"title":"","body":""}],"closing":""}`;
async function usScreenText(){
  const resources = usResources().concat([{ label: '台本', text: usScriptBody() }]);
  const res = await aiFetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: US_SCREEN_PROMPT, resources, temperature: 0.3, models: ssgScreenModelChain((document.getElementById('vidScreenModel') || {}).value || '', (document.getElementById('autoModelOverride') || {}).value || ''), json: true }) });   // ⚙設定「一言・まとめのモデル」
  const d = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if(!d.ok) throw new Error(d.error || '画面の文を作れませんでした');
  const m = String(d.text || '').match(/\{[\s\S]*\}/); if(!m) throw new Error('画面の文の形が読めませんでした');
  const o = JSON.parse(m[0].replace(/,\s*([}\]])/g, '$1'));
  return { headline: String(o.headline || '').trim(), summary: { feature: String(o.feature || '').trim(), closing: String(o.closing || '').trim() || null, points: (Array.isArray(o.points) ? o.points : []).slice(0, 3).map(x => ({ title: String(x.title || '').trim(), body: String(x.body || '').trim() })).filter(x => x.title) } };
}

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
// 動画のデータを作る（AI は呼ばない）。台本のその区切りが前と同じなら、前の文と音声の長さを引き継ぐ（東証版の vidBuild と同じ）
async function usVidBuild(btn, quiet){
  if(!US.data){ usVidStatus('先に①データ取得をしてください', 'error'); return false; }
  if(btn) btn.disabled = true;
  try{
    const data = usTseData();
    const prev = usVidLoad() || {};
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
      const stale = String(p0.text || '').trim() === String(v.src || '').trim() && v.text !== v.src;
      narration[id] = { text: stale ? v.text : p0.text, seconds: p0.seconds ?? null, src: v.src };
    }
    const settings = Object.assign({}, prev.settings || {}, { narration });
    usVidSave(Object.assign({}, prev, { data, settings, builtAt: new Date().toISOString() }));
    await usVidMount(true);
    if(!quiet) usVidStatus('✅ 動画のデータを作りました' + (data.summary && !data.summary.auto ? '' : data.summary ? '（まとめの画面は仮のもの（冒頭の一言だけ）です。「一言・まとめを AI で作る」で注目点を入れられます）' : '（まとめはまだありません。「一言・まとめを AI で作る」で作れます）'), 'ok');
    return true;
  }catch(e){ usVidStatus('❌ ' + e.message, 'error'); return false; }
  finally{ if(btn) btn.disabled = false; }
}
async function usVidScreenAi(btn){
  const o = usVidLoad();
  if(!o || !o.data){ if(!(await usVidBuild(null, true))) return; }
  if(btn) btn.disabled = true;
  try{
    usVidStatus('冒頭の一言とまとめを作成中…（AI）');
    const sc = await usScreenText();
    const cur = usVidLoad();
    if(sc.headline) cur.data.headline = sc.headline;
    cur.data.summary = sc.summary;
    usSummaryFallback(cur.data);   // AI の答えが空（feature も points も無い）でも、まとめの場面は出す
    usVidSave(cur);
    await usVidMount(true);
    usVidStatus('✅ 一言・まとめを作りました', 'ok');
  }catch(e){ usVidStatus('❌ ' + e.message, 'error'); }
  finally{ if(btn) btn.disabled = false; }
}

// サムネの文言（2026-11-16 すみぽん「強調の文字がない。全部の文字が変わる必要はない。東証と同様に上段は指数の話にし、それ以外を可変に。縦の2段構成も」）
// ・上段：ツールが NYダウ の値動きから決める（東証版の「日経平均は*大幅高*」と同じ決まり。thumbMoveWord：2％超＝大幅、0.5％未満＝小幅、0.1％未満＝ほぼ横ばい、前日と逆向きなら反発・反落）
// ・中段・下段：④のサムネ案の「最有力」の行（中段／下段。下段は #水色# %黄色% の強調つき）
// ・縦（2段構成）：1段目＝上段、2段目＝中段（東証版の縦型サムネの2段構成と同じ分け方）。縦動画の書き出しで、別の画像として一緒に保存する
// 上段の指数（2026-12-12 すみぽん「ダウより S&P500 やナスダックのほうが気になる」）：選べる。初期値は S&P500 とナスダックのうち、動きの大きいほう
const US_THUMB_IDX = { dji: 'NYダウ', spx: 'S&P500', ixic: 'ナスダック' };
function usThumbIdxKey(){
  const o = usVidLoad() || {};
  if(US_THUMB_IDX[o.thumbIdx]) return o.thumbIdx;
  const ms = ((US.data || {}).markets || {}).markets || [];
  const a = Math.abs(usN((ms.find(x => x.key === 'spx') || {}).pct) || 0), b = Math.abs(usN((ms.find(x => x.key === 'ixic') || {}).pct) || 0);
  return b > a ? 'ixic' : 'spx';
}
// サムネ案（④の①〜③）。{ no: '①', text: '中段／下段' }。best は「最有力」
function usThumbIdeas(){
  const t = String(US.snsThumb || '');
  const ideas = t.split(/\r?\n/).map(l => l.trim().match(/^([①②③])\s*(.+)$/)).filter(Boolean).map(m => ({ no: m[1], text: m[2].trim() }));
  const best = (t.match(/最有力[：:]\s*([①②③])/) || [])[1] || (ideas[0] || {}).no || '①';
  return { ideas, best };
}
function usThumbPickNo(){
  const { ideas, best } = usThumbIdeas(), o = usVidLoad() || {};
  return ideas.some(x => x.no === o.thumbPick) ? o.thumbPick : best;
}
// サムネの案・上段の指数の選択肢を描く
function usThumbPickRender(){
  const sel = document.getElementById('usThumbPick'), idx = document.getElementById('usThumbIdx');
  if(sel){
    const { ideas, best } = usThumbIdeas(), cur = usThumbPickNo();
    const html = ideas.length ? ideas.map(x => `<option value="${x.no}">${x.no} ${autoEsc(x.text.replace(/[#%*]/g, ''))}${x.no === best ? '（おすすめ）' : ''}</option>`).join('') : '<option value="">（④のサムネ案がまだありません）</option>';
    if(sel.innerHTML !== html) sel.innerHTML = html;
    sel.value = ideas.length ? cur : '';
  }
  if(idx){
    const ms = ((US.data || {}).markets || {}).markets || [];
    const html = Object.entries(US_THUMB_IDX).map(([k, n]) => { const m = ms.find(x => x.key === k); return `<option value="${k}">${n}${m && usN(m.pct) !== null ? ' ' + usPct(m.pct) : ''}</option>`; }).join('');
    if(idx.innerHTML !== html) idx.innerHTML = html;
    idx.value = usThumbIdxKey();
  }
}
// 案・指数を選んだら、手で直した文言を捨てて、選んだものを入れる
function usThumbPickChanged(){
  const o = usVidLoad() || {};
  const sel = document.getElementById('usThumbPick'), idx = document.getElementById('usThumbIdx');
  if(sel && sel.value) o.thumbPick = sel.value;
  if(idx && idx.value) o.thumbIdx = idx.value;
  delete o.thumbText; delete o.thumbEdited; delete o.vthumb; delete o.vthumbEdited;
  usVidSave(o);
  for(const id of ['usThumbText', 'usVThumb1', 'usVThumb2']){ const el = document.getElementById(id); if(el) el.value = ''; }
  if(usVidHandle) usVidMount(true).catch(e => usVidStatus('❌ ' + e.message, 'error'));
  else usThumbPreview();
}
function usThumbTop(){
  const key = usThumbIdxKey();
  const r = (((US.data || {}).markets || {}).markets || []).find(x => x.key === key);
  if(!r || usN(r.pct) === null) return '';
  const h = r.history || [], n = h.length;
  const prevPct = n >= 3 && h[n - 3].close ? (h[n - 2].close / h[n - 3].close - 1) * 100 : NaN;
  const word = typeof thumbMoveWord === 'function' ? thumbMoveWord(r.pct, prevPct) : (r.pct > 0 ? '上昇' : '下落');
  return `${US_THUMB_IDX[key]}は*${word}*`;
}
function usThumbDefault(){
  const pick = usThumbPickNo();
  const line = (usThumbIdeas().ideas.find(x => x.no === pick) || {}).text || '';
  // 前の形（上段／中段／下段）のサムネ案でも、後ろの2つ（中段・下段）だけ使う
  const rest = line.split(/[／/]/).map(x => x.trim()).filter(Boolean).slice(-2);
  if(!rest.length) return '';
  return [usThumbTop(), ...rest].filter(Boolean).join('：');
}
// 手で直していないあいだは、サムネ案・取得データが変わるたびに初期値を入れ直す
function usThumbText(){
  const el = document.getElementById('usThumbText');
  const o = usVidLoad() || {};
  usThumbPickRender();
  if(el && !o.thumbEdited){ const d = usThumbDefault(); if(d && el.value !== d) el.value = d; }
  return el ? el.value.trim() : '';
}
// 縦サムネの初期値の改行（2026-11-16 すみぽん「〜は・〜の で改行。初期値なので必ずそこで改行でなくてよい」）：
// 「は」「の」のあとで1回だけ改行する（「NYダウは／*小幅反発*」「金利上昇の／震源」）。2つ以上あれば、まん中に近いほう。
// 強調の記号（* # %）で挟んだ言葉の中・文の最後・前後が1文字だけになる位置では切らない。欄で直せば、直した改行のまま
function usVThumbBreak(text){
  const t = String(text || ''); if(!t || t.includes('\n')) return t;
  const plain = t.replace(/[*#%]/g, '').length;
  let open = '', seen = 0, best = -1, bestGap = Infinity;
  for(let i = 0; i < t.length; i++){
    const c = t[i];
    if('*#%'.includes(c)){ open = open === c ? '' : (open || c); continue; }
    seen++;
    if((c === 'は' || c === 'の') && !open && seen >= 2 && plain - seen >= 2){
      const gap = Math.abs(seen - plain / 2);
      if(gap < bestGap){ bestGap = gap; best = i; }
    }
  }
  return best < 0 ? t : t.slice(0, best + 1) + '\n' + t.slice(best + 1);
}
// 縦サムネの1段目・2段目。手で直していないあいだは、横のサムネの文言の上段・中段（「は」「の」のあとで改行）
function usVThumbTexts(){
  const o = usVidLoad() || {};
  const els = [1, 2].map(i => document.getElementById('usVThumb' + i));
  if(!o.vthumbEdited){
    const parts = usThumbText().split(/[：:]/).map(x => usVThumbBreak(x.trim()));
    els.forEach((el, i) => { if(el && el.value !== (parts[i] || '')) el.value = parts[i] || ''; });
  }
  return els.map(el => (el && el.value || '').trim());
}
function usThumbChanged(){
  const o = usVidLoad() || {};
  o.thumbText = (document.getElementById('usThumbText') || {}).value || ''; o.thumbEdited = true;
  usVidSave(o);
  if(usVidHandle) usVidMount(true).catch(e => usVidStatus('❌ ' + e.message, 'error'));
  else usThumbPreview();
}
function usVThumbChanged(){
  const o = usVidLoad() || {};
  o.vthumb = [1, 2].map(i => (document.getElementById('usVThumb' + i) || {}).value || ''); o.vthumbEdited = true;
  usVidSave(o);
  if(usVidHandle) usVidMount(true).catch(e => usVidStatus('❌ ' + e.message, 'error'));
  else usThumbPreview();
}
// 手で直した文言を捨てて、初期値（上段＝選んだ指数の値動き、中段・下段＝選んだサムネ案）に戻す
function usThumbReset(){
  const o = usVidLoad() || {};
  delete o.thumbText; delete o.thumbEdited; delete o.vthumb; delete o.vthumbEdited;
  usVidSave(o);
  for(const id of ['usThumbText', 'usVThumb1', 'usVThumb2']){ const el = document.getElementById(id); if(el) el.value = ''; }
  if(usVidHandle) usVidMount(true).catch(e => usVidStatus('❌ ' + e.message, 'error'));
  else usThumbPreview();
}
// 縦サムネ（9:16・2段構成）を 1080×1920 の画像に。東証版の縦型サムネの描き方（slideVThumb）を、米国版の文言・日付で使う
async function usVThumbImage(texts, date){
  if(!texts.some(Boolean) || typeof slideVThumb !== 'function') return null;
  const box = document.getElementById('renderTarget'); if(!box) return null;
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  box.innerHTML = slideVThumb('916', { n: 2, texts, date: m ? `${+m[1]}.${+m[2]}.${+m[3]}` : '', label: '米国マーケット速報' });
  await new Promise(r => setTimeout(r, 200));
  try{
    const c = await html2canvas(box.querySelector('.slide'), { width: 1080, height: 1920, scale: 1, useCORS: true, allowTaint: true, backgroundColor: '#000000', logging: false });
    return c.toDataURL('image/jpeg', 0.9);
  }catch(e){ console.warn('米国版の縦サムネの画像化に失敗', e); return null; }
  finally{ box.innerHTML = ''; }
}
// サムネの見本（横・縦）を③動画に出す。imgs を渡さなければ作る（動画のデータがまだ無いとき）
async function usThumbPreview(imgs){
  const box = document.getElementById('usThumbPreview'); if(!box) return;
  if(!imgs){
    const run = typeof vidQueue === 'function' ? vidQueue : (fn => fn());
    imgs = await run(async () => ({ h: await usThumbImage(usThumbText()), v: await usVThumbImage(usVThumbTexts(), usSyncDate()) }));
  }
  box.innerHTML = [imgs.h && `<img src="${imgs.h}" alt="横のサムネ" title="横のサムネ（横動画の最初に入る）" style="height:150px;border-radius:6px;border:1px solid var(--border);">`, imgs.v && `<img src="${imgs.v}" alt="縦のサムネ" title="縦のサムネ（縦動画の書き出しで、別の画像として一緒に保存）" style="height:150px;border-radius:6px;border:1px solid var(--border);">`].filter(Boolean).join('');
}
async function usThumbImage(text){
  if(!text || typeof slideThumb !== 'function') return null;
  const box = document.getElementById('renderTarget'); if(!box) return null;
  box.innerHTML = slideThumb(text);
  await new Promise(r => setTimeout(r, 200));
  try{
    const c = await html2canvas(box.querySelector('.slide'), { width: SLIDE_W, height: SLIDE_H, scale: 1920 / SLIDE_W, useCORS: true, allowTaint: true, backgroundColor: '#ffffff', logging: false });
    return c.toDataURL('image/jpeg', 0.9);
  }catch(e){ console.warn('米国版のサムネの画像化に失敗', e); return null; }
  finally{ box.innerHTML = ''; }
}

// 東証版の vidMount と同じ順番待ち（サムネを画像にする renderTarget を同時に使わない）を通して描く
function usVidMount(force){ return (typeof vidQueue === 'function' ? vidQueue : (fn => fn()))(() => usVidMountNow(force)); }
async function usVidMountNow(force){
  const saved = usVidLoad();
  const el = document.getElementById('usThumbText');
  if(el && saved && saved.thumbEdited && saved.thumbText != null && !el.value) el.value = saved.thumbText;
  if(saved && saved.vthumbEdited && Array.isArray(saved.vthumb)) [1, 2].forEach((i) => { const v = document.getElementById('usVThumb' + i); if(v && !v.value) v.value = saved.vthumb[i - 1] || ''; });
  if(!saved || !saved.data) return;
  if(usVidHandle && !force) return;
  const KV = await vidLoadLib();
  const thumbs = { h: await usThumbImage(usThumbText()), v: await usVThumbImage(usVThumbTexts(), saved.data.date) };
  usThumbPreview(thumbs);
  const data = usSummaryFallback(Object.assign({}, saved.data, { thumbnail: thumbs.h, thumbnail_portrait: thumbs.v }));   // 前に作った動画のデータでも、まとめの場面を出す
  // プレビューの初期値は縦（2026-11-16 すみぽん）。その回で最初に開いたときだけ縦にし、あとはプレビューの「横・縦」で選んだほうを覚える
  if(!saved.orientInit){
    saved.settings = Object.assign({}, saved.settings || {}, { width: 1080, height: 1920 });
    saved.orientInit = true;
    usVidSave(saved);
  }
  const voice = () => (document.getElementById('autoTtsVoice') || {}).value || 'Erinome';
  const model = () => (document.getElementById('autoTtsModel') || {}).value || undefined;
  const props = {
    data, settings: saved.settings || null, namespace: 'us-' + data.date,
    controlsEl: document.getElementById('usVidControls'),
    tts: (t) => KV.tse.fetchTts('/api/tts', voice(), model())(t),
    transcribe: async (blob) => {
      const res = await fetch('/api/transcribe?lang=ja', { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/wav' }, body: blob });
      let d = {}; try{ d = await res.json(); }catch(e){}
      if(!res.ok || !d.ok) throw new Error(d.error || ('文字起こしに失敗しました（HTTP ' + res.status + '）'));
      return { words: d.words || [] };
    },
    onChange: (st) => { const o = usVidLoad() || {}; o.settings = st; usVidSave(o); },
    importBgm: typeof ssgBgmImport === 'function' ? ssgBgmImport : null,
    voiceCalls: 2,   // 読み上げは2回に分けて作る（2026-11-16 すみぽん「台本は2分割で生成」。前は1回でまとめて作っていた。台本が1分ぶんより短いときは1回）
    exportEl: document.getElementById('usVidExport'),
    exportElPortrait: document.getElementById('usVidExportV'),
    exportButton: { className: 'btn-sm', labels: ['🎬 横動画', '🎬 縦動画'] },
    fileName: `usmarket_${data.date.replace(/-/g, '')}.mp4`,
  };
  document.getElementById('usVidControls').style.display = '';
  const hint = document.getElementById('usVidExportHint'); if(hint) hint.style.display = 'none';
  if(usVidHandle){ usVidHandle.update(props); return; }
  usVidHandle = KV.tse.mount(document.getElementById('usVidPreview'), props);
}
function usVidOpen(){ usVidMount(!!usVidHandle).catch(e => usVidStatus('❌ ' + e.message, 'error')); }

// ---------- サーバー保存（2026-11-14 すみぽん「ブラウザの中だけはだめ。サーバーに保存して」）----------
// ・米国の対象日ごとに1つ（/api/us-state。R2 の us/<日付>/）。東証版の保存とは別。
// ・入るもの：取得データ・レポート・台本・投稿文・開いている工程（ssgus_state）、動画のデータと場面ごとの台本・設定（ssgus_video）、
//   動画の読み上げの音声（部品の IndexedDB の tse/us-<日付>/nar:<場面>。音声は別に置き、作業には text・seconds の一覧だけ持つ）。
// ・変わったら数秒待ってから送る。別の端末が先に送っていたら上書きせず知らせる（「開く」で取り込むか、⚙設定から上書き）。
// ・開いたとき：この端末に作業が無い、またはサーバーのほうが新しい（rev が進んでいる）なら、サーバーの作業を開く。
const US_SYNC_KEY = 'ssgus_sync';   // { date, rev }：この端末が最後に送った／開いた回
let usSyncTimer = null, usSyncBusy = false, usSyncAgain = false, usSyncOff = '', usSyncFetchMark = false;
function usSyncGet(){ try{ return JSON.parse(localStorage.getItem(US_SYNC_KEY) || 'null') || {}; }catch(e){ return {}; } }
function usSyncSet(o){ try{ localStorage.setItem(US_SYNC_KEY, JSON.stringify(o || {})); }catch(e){} }
function usSyncStatus(msg, cls){ usStatus('usSyncStatus', msg, cls); }
function usSyncDate(){ return (US.data && US.data.targetDate) || ''; }
const US_AUDIO_DB = 'kessan-viz-audio';
function usAudioDb(){ return new Promise((res, rej) => { const r = indexedDB.open(US_AUDIO_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function usAudioRows(date){
  const db = await usAudioDb();
  try{
    return await new Promise((res, rej) => {
      const out = [], pre = `tse/us-${date}/`;
      const c = db.transaction('kv', 'readonly').objectStore('kv').openCursor();
      c.onsuccess = () => { const cur = c.result; if(!cur){ res(out); return; } if(String(cur.key).startsWith(pre)) out.push({ key: String(cur.key).slice(pre.length), value: cur.value }); cur.continue(); };
      c.onerror = () => rej(c.error);
    });
  } finally { db.close(); }
}
async function usAudioPut(date, key, value){
  const db = await usAudioDb();
  try{ await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(value, `tse/us-${date}/${key}`); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  finally { db.close(); }
}
// 送る（変わったときに呼ぶ）。音声は、前に送ったものと text・seconds・大きさが違うものだけ送る
// 戻り値：true（保存した）・'empty'（中身が無いので保存しなかった）・false（保存していない）
function usSyncKick(){ clearTimeout(usSyncTimer); usSyncTimer = setTimeout(() => usSyncPush(false), 4000); }
async function usSyncPush(force, allowShrink){
  const date = usSyncDate(); if(!date || usSyncOff) return false;
  if(usSyncBusy){ usSyncAgain = true; return false; }
  usSyncBusy = true;
  try{
    const sync = usSyncGet();
    const prevAudio = (sync.date === date && sync.audio) || {};
    const audio = {};
    for(const r of await usAudioRows(date).catch(() => [])){
      const v = r.value || {}; if(!(v.blob instanceof Blob)) continue;
      const sig = `${v.text || ''}|${v.seconds ?? ''}|${v.speed || ''}|${v.blob.size}`;
      audio[r.key] = sig;
      if(prevAudio[r.key] === sig) continue;
      usSyncStatus('☁ 音声を保存中…');
      const res = await fetch(`/api/us-state?date=${date}&audio=${encodeURIComponent(r.key)}`, { method: 'PUT', headers: { 'Content-Type': v.blob.type || 'audio/wav', 'X-Text': encodeURIComponent(String(v.text || '').slice(0, 600)), 'X-Seconds': String(v.seconds ?? ''), 'X-Speed': String(v.speed || '') }, body: v.blob });
      if(!res.ok) throw new Error(`音声の保存に失敗（HTTP ${res.status}）`);
    }
    const doc = { state: JSON.parse(localStorage.getItem(US_STATE_KEY) || 'null'), video: JSON.parse(localStorage.getItem('ssgus_video') || 'null'), audio };
    // 中身が何も無いときは保存しない（2026-11-14。数え方はサーバーの functions/api/us-state.js の amount と同じ）
    { let n = 0; for(const v of Object.values(doc.state || {})){ const t = typeof v === 'string' ? v : JSON.stringify(v ?? ''); if(t && t.trim().length >= 50) n++; } if(doc.video) n++; n += Object.keys(audio).length;
      if(n === 0){ usSyncStatus(`☁ ${date} はまだ中身が無いので、保存していません`); return 'empty'; } }
    const res = await fetch(`/api/us-state?date=${date}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc, baseRev: sync.date === date ? (sync.rev || 0) : await usSyncRemoteRev(date), force: !!force, allowShrink: !!allowShrink, mark: usSyncFetchMark ? 'fetch' : '' }) });
    const d = await res.json().catch(() => ({}));
    if(res.status === 409 && d.shrink){
      // サーバーの作業より中身が大きく減る（空から始めた・読み込み中に操作したなど）。上書きせず、サーバーの作業を残す（2026-11-14）
      // 確認を閉じた・キャンセルしたときは上書きしない（AI が操作するブラウザは確認を自動で閉じることがあるため）
      usSyncStatus(`☁ サーバーの ${date} の作業のほうが中身が多いので、上書きしていません`, 'error');
      const ok = confirm(`米国版：サーバーの ${date} の作業（${d.curAmount}項目）より、この端末の作業（${d.newAmount}項目）がかなり少ないので、上書きしていません。\nOK：この端末の作業でサーバーを上書きする（サーバーの作業は消えます）\nキャンセル：上書きしない（サーバーの作業はそのまま。読み込むときは ⚙設定の一覧の「開く」）`);
      if(ok){ usSyncBusy = false; return await usSyncPush(true, true); }   // この回の保存は終わり。上書きで送り直して、その結果を返す
      else usSyncStatus(`☁ サーバーの ${date} の作業のほうが中身が多いので、上書きしていません（読み込むときは ⚙設定の一覧の「開く」）`, 'error');
      return false;
    }
    if(res.status === 409){ usSyncStatus(`⚠ 別の端末が ${usSyncHm(d.updatedAt)} に保存しています。上書きしていません（⚙設定の「サーバー保存」で開くか上書きを選んでください）`, 'error'); return false; }
    if(res.status === 403 || res.status === 503){ usSyncOff = d.error || `HTTP ${res.status}`; usSyncStatus('☁ サーバー保存は使えません（' + usSyncOff + '）'); return false; }
    if(!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);
    usSyncSet({ date, rev: d.rev, audio });
    usSyncFetchMark = false;
    usSyncStatus(`☁ ${usSyncHm(d.updatedAt)} にサーバーへ保存しました（${date}）`, 'ok');
    return true;
  }catch(e){ usSyncStatus('☁ 保存できませんでした：' + e.message, 'error'); return false; }
  finally{ usSyncBusy = false; if(usSyncAgain){ usSyncAgain = false; usSyncKick(); } }
}
function usSyncHm(iso){ const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
async function usSyncRemoteRev(date){ try{ const r = await (await fetch('/api/us-state', { cache: 'no-store' })).json(); const x = (r.days || []).find(d => d.date === date); return x ? x.rev : 0; }catch(e){ return 0; } }
// サーバーの作業を開く（いまの作業は置き換える）
// 読み込み中は操作できなくする（東証版と同じ表示。2026-11-14）。キャンセルされたら、この端末の作業は置き換えない
// from：ほかのアカウント・分ける前の共有の保存から読むとき（2026-11-16）。読んだ内容は自分の保存先に送る
async function usSyncOpen(date, quiet, from){
  const fq = from ? `&from=${encodeURIComponent(from)}` : '';
  if(typeof ssgLoadingShow === 'function'){ ssgLoadCancelled = false; ssgLoadingShow(`☁ 米国版 ${date} の作業を読み込んでいます…`, true); }
  try{
  const r = await (await fetch(`/api/us-state?date=${date}${fq}`, { cache: 'no-store' })).json();
  if(!r.ok) throw new Error(r.error || '開けませんでした');
  const doc = r.doc || {};
  // 音声は先に全部取ってから、まとめて書き込む（途中でキャンセルされても、この端末の作業を半端に置き換えない）
  const audios = [];
  for(const k of Object.keys(doc.audio || {})){
    if(typeof ssgLoadCancelled !== 'undefined' && ssgLoadCancelled) break;
    const res = await fetch(`/api/us-state?date=${date}&audio=${encodeURIComponent(k)}${fq}`, { cache: 'no-store' });
    if(!res.ok) continue;
    const blob = await res.blob();
    let text = ''; try{ text = decodeURIComponent(res.headers.get('x-text') || ''); }catch(e){}
    const sec = parseFloat(res.headers.get('x-seconds') || '');
    audios.push([k, { blob, text, seconds: isFinite(sec) ? sec : undefined, speed: res.headers.get('x-speed') || undefined }]);
  }
  if(typeof ssgLoadCancelled !== 'undefined' && ssgLoadCancelled){
    usSyncStatus(`☁ ${date} の読み込みを取りやめました。この端末の作業のまま続けます（サーバーの作業はそのまま。⚙設定の一覧から開けます）`);
    return;
  }
  for(const [k, v] of audios) await usAudioPut(date, k, v).catch(() => {});
  if(doc.state) localStorage.setItem(US_STATE_KEY, JSON.stringify(doc.state)); else localStorage.removeItem(US_STATE_KEY);
  if(doc.video) localStorage.setItem('ssgus_video', JSON.stringify(doc.video)); else localStorage.removeItem('ssgus_video');
  if(from){ usSyncSet({ date, rev: await usSyncRemoteRev(date), audio: {} }); setTimeout(() => usSyncPush(true), 500); }   // 自分の保存先に写す
  else usSyncSet({ date, rev: r.rev, audio: doc.audio || {} });
  US = Object.assign({ data: null, report: '', parsed: null, script: '', snsThumb: '', snsX: '', step: '1' }, {});
  usRestore(); usRenderAll(); usStep(US.step || '1');
  if(typeof usVidHandle !== 'undefined' && usVidHandle){ try{ usVidHandle.unmount(); }catch(e){} usVidHandle = null; }
  if(US.step === 'v' || US.step === 'n') usVidOpen();
  if(!quiet) usSyncStatus(`☁ サーバーの ${date} の作業を開きました`, 'ok');
  } finally { if(typeof ssgLoadingHide === 'function') ssgLoadingHide(); }
}
// 一覧（⚙設定）
async function usSyncList(){
  if(typeof SSG_NOSYNC!=='undefined' && SSG_NOSYNC) return;   // ?nosync のときは、保存の一覧も取らない（サーバーとのやりとりをしない）
  const box = document.getElementById('usSyncList'); if(!box) return;
  try{
    // 自分の保存（開く）と、ほかのアカウント・前の共有の保存（読み込む。読むだけ）（2026-11-16）
    const r = await (await fetch('/api/us-state?owners=1', { cache: 'no-store' })).json();
    if(!r.ok){ box.innerHTML = `<span class="mut">${autoEsc(r.error || '')}</span>`; return; }
    const cur = usSyncDate();
    box.innerHTML = (r.owners || []).map(o => {
      const rows = (o.days || []).slice(0, 10).map(d => `<div class="auto-row"><span>${autoEsc(usDateJa(d.date))}</span><span class="mut">${autoEsc(usSyncHm(d.updatedAt))} 保存</span>${o.me && d.date === cur ? '<span class="mut">（いま開いている回）</span>' : ''}<button class="btn-mini" onclick="usSyncOpenBtn('${d.date}'${o.me ? '' : `,'${autoEsc(o.owner)}'`})">${o.me ? '開く' : '読み込む'}</button>${o.me ? `<button class="btn-mini" onclick="usSyncShowGens('${d.date}')" title="上書きされる前の版の一覧">前の版</button>` : ''}</div>${o.me ? `<div id="usGens-${d.date}" class="mut" style="margin:0 0 4px 14px;"></div>` : ''}`).join('');
      if(o.me) return rows || '<span class="mut">自分の保存はまだありません</span>';
      return `<div class="mut" style="margin-top:6px;">${autoEsc(o.shared ? '共有（11/16 にアカウントごとに分ける前の保存）' : o.owner)}（読み込むだけ。読み込んだ内容は自分の保存先に入ります）</div>` + rows;
    }).join('');
  }catch(e){ box.innerHTML = '<span class="mut">一覧を取れませんでした</span>'; }
}
// 前の版（2026-11-16。東証版と同じ）：サーバーは上書きの前の版を1日ごとに5世代（30分ごとに1世代）＋データ取得の直後などの版を別に残す
const US_GEN_REASON = { fetch: 'データ取得の直後', beforeFetch: 'データ取得の前', time: '30分ごと', first: '最初の版', day: '日が変わる前', force: '別の端末で上書きされる前', shrink: '中身が減る前', restore: '前の版に戻す前' };
async function usSyncShowGens(date){
  const el = document.getElementById('usGens-' + date); if(!el) return;
  if(el.dataset.open === '1'){ el.dataset.open = ''; el.innerHTML = ''; return; }
  el.dataset.open = '1'; el.textContent = '読み込み中…';
  try{
    const r = await (await fetch(`/api/us-state?date=${date}&history=1`, { cache: 'no-store' })).json();
    if(!r.ok) throw new Error(r.error || '一覧を取れませんでした');
    el.innerHTML = (r.history || []).length
      ? r.history.map(g => `<div class="auto-row"><span>${autoEsc(usSyncHm(g.updatedAt))} の版</span><span class="mut">${Number(g.amount) || 0}項目・${autoEsc(US_GEN_REASON[g.reason] || g.reason || '')}</span><button class="btn-mini" onclick="usSyncRestoreGen('${date}',${Number(g.rev)},'${autoEsc(usSyncHm(g.updatedAt))}')">この版に戻す</button></div>`).join('')
      : '前の版はまだありません（2026-11-16 から残し始めました）';
  }catch(e){ el.textContent = '❌ ' + e.message; }
}
async function usSyncRestoreGen(date, rev, label){
  if(!confirm(`サーバーの ${usDateJa(date)} の作業を、${label} の版に戻します。
（いまの ${usDateJa(date)} の作業も「前の版」として残るので、あとから戻せます）
戻したあと、その作業をこの端末に読み込みます（いまこの端末にある米国版の作業は置き換わります）。よろしいですか？`)) return;
  try{
    clearTimeout(usSyncTimer);
    await usSyncPush(false);   // この端末の未送信の変更を先に送る（今の版として残る）
    const res = await fetch(`/api/us-state?date=${date}&restore=${rev}`, { method: 'PUT' });
    const r = await res.json().catch(() => ({}));
    if(!res.ok || !r.ok) throw new Error(r.error || `HTTP ${res.status}`);
    await usSyncOpen(date, true);
    usSyncStatus(`☁ ${date} を ${label} の版に戻しました`, 'ok');
    usSyncList();
  }catch(e){ usSyncStatus('☁ 戻せませんでした：' + e.message, 'error'); }
}
async function usSyncOpenBtn(date, from){
  if(!confirm(`${from ? (from === '_shared' ? '前の共有の保存' : from + ' の保存') : '自分のサーバー保存'}の ${usDateJa(date)} の作業を開きます。いまこの端末にある米国版の作業は置き換わります。よろしいですか？`)) return;
  try{ await usSyncOpen(date, false, from); }catch(e){ usSyncStatus('❌ ' + e.message, 'error'); }
}
async function usSyncForce(){
  if(!confirm('この端末の米国版の作業で、サーバーの保存を上書きします。よろしいですか？')) return;
  await usSyncPush(true);
}
// 開いたとき：自分のサーバー保存を確かめて知らせるだけ（読み込みは ⚙設定の一覧から手動。2026-11-16）
async function usSyncBoot(){
  // URL に ?nosync を付けて開くと、サーバー保存を止める（東証版と同じ。この端末の内容をそのまま残す）
  if(typeof SSG_NOSYNC!=='undefined' && SSG_NOSYNC){ usSyncOff = '止めています（URL の ?nosync）'; usSyncStatus('☁ サーバー保存を止めています（URL の ?nosync）'); return; }
  try{
    const r = await (await fetch('/api/us-state', { cache: 'no-store' })).json();
    if(!r.ok){ usSyncOff = r.error || 'サーバー保存は使えません'; return; }
    const days = r.days || [];
    const cur = usSyncDate(), sync = usSyncGet();
    // 読み込みは手動（2026-11-16 すみぽん「手動で読み込むように」）。知らせるだけ
    if(!cur && days[0]) return usSyncStatus(`☁ 自分のサーバー保存に ${days[0].date} の作業があります。続きから作業するときは ⚙設定の一覧の「開く」`);
    const same = days.find(d => d.date === cur);
    if(same && same.rev > (sync.date === cur ? (sync.rev || 0) : 0)) return usSyncStatus(`☁ 自分のサーバー保存に、この端末より新しい ${cur} の作業があります（${usSyncHm(same.updatedAt)}）。読み込むときは ⚙設定の一覧の「開く」`, 'error');
    if(cur && !same) usSyncKick();   // サーバーにまだ無い回は送っておく
  }catch(e){}
}
