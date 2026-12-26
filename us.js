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
// 画面と dot で同じもの（数字の表し方・候補の選び方・プロンプト・動画のデータの組み立て）は assets/us-core.js（2026-12-12）
const USC = UsCore.make({ state: () => US, settings: () => usSettings(), names: () => US_NAMES, dict: () => window.MEIGARA_DICT, core: globalThis });
const { usApplyNewsEdit, US_DEFAULT_SET, US_TAG_OTHERS, US_TAG_ASSETS, US_SCRIPT_TAGS, US_TAG_ALIAS, US_TAG_RE, US_SCENE_LABEL, US_EARN_PER_PAGE, usFut, usN, usFmt, usPct, usSign, usCls, usRev, usCap, usDateJa, US_W_ICON, usW, US_TIMING, usHourJa, usJa, usNoClass, usWeather, usSaneActual, usEarnRows, usPickedEarn, usShownEarn, usDroppedEarn, usEarnMove, usEarnRank, usNewsCandidates, usMaxEarn, usDow, usAddDays, usLocal, usOsakaDay, usNyDay, usFixed, usFetchedJst, usDataText, US_COLLECT_PROMPT, usParseReport, usStockItems, usReportText, usResources, usScriptPrompt, US_SNS_PROMPT, usStripBlank, usFixedTags, usScriptBody, usScriptChars, usScriptSections, usVideoData, US_NAR_MAP, US_READINGS, usReading, usNarration, usOrderByMention, usTseData, US_SCREEN_PROMPT, usSummaryFallback, usCollectPrompt, usFactCheckPrompt, usSnsFromAnswer, usScreenResources, usParseScreenText, usVidNext, usApplyScreen, usNyCloseMin, usUnent, usUnentAmp, usUnentDeep } = USC;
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
  usSettingsPush();
  if(US.data) usRenderAll();   // 天気の幅・載せる銘柄の決まりを変えたら描き直す
}
// ⚙設定をサーバーにも置く（dot の米国版が人の設定で動くように。2026-12-12 すみぽん「APIだと既定値になってない？設定の方を呼んでくれないと困る」）。
// 前に送ったものと同じなら送らない
async function usSettingsPush(){
  if(typeof SSG_NOSYNC!=='undefined' && SSG_NOSYNC) return;
  const body = JSON.stringify({ settings: usSettings() });
  if(localStorage.getItem('ssgus_settings_sent') === body) return;
  try{
    const r = await (await fetch('/api/us-state?settings=1', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body })).json();
    if(r.ok) localStorage.setItem('ssgus_settings_sent', body);
  }catch(e){}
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
  // dot の保存を読み込んだとき：dot が取った日本語の社名を、この端末の社名の控えにも入れる（2026-12-12）
  if(US.names && typeof US.names === 'object'){ Object.assign(US_NAMES, US.names); delete US.names; try{ localStorage.setItem(US_NAMES_KEY, JSON.stringify(US_NAMES)); }catch(e){} }
  for(const k of ['script', 'snsThumb', 'snsX']) if(/&(?:amp|lt|gt|quot|#\d+);/i.test(US[k] || '')) US[k] = usUnent(US[k]);   // 前に作った台本に入った &amp; も戻す
  if(/&amp;/i.test(US.report || '')) US.report = usUnentAmp(US.report);   // dot で貼ったレポートに入った &amp; も戻す（2026-12-18）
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
  if(k === 's' && typeof ssgDotTimer !== 'undefined'){ if(ssgDotTimer) ssgDotRefresh(); else ssgAclRefresh(); }
  // ③動画・④SNS（書き出しのボタンは部品が置く）を開いたら、前に作った動画のデータがあれば読み込む（AI・読み上げは呼ばない）
  if(k === 'n' && typeof snsImgFoldApply === 'function') snsImgFoldApply('us');
  if((k === 'v' || k === 'n') && typeof usVidOpen === 'function'){ try{ usVidOpen(); }catch(e){ console.warn(e); } }
  usPersist();
}
function usStatus(id, msg, cls){
  const el = document.getElementById(id); if(!el) return;
  el.textContent = msg || '';
  el.style.color = cls === 'error' ? '#f87171' : cls === 'ok' ? '#4ade80' : 'var(--muted)';
}

// ---------- 日本語の社名（株探の米国株から取る。2026-11-14 すみぽん「日本語表記にしてくれないとわからない」）----------
// 一度取った名前はブラウザに残す（ssgus_names）。取れなかった銘柄は AI の nameJa、それも無ければ英語名
const US_NAMES_KEY = 'ssgus_names';
let US_NAMES = (() => { try{ return JSON.parse(localStorage.getItem(US_NAMES_KEY) || '{}') || {}; }catch(e){ return {}; } })();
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
  if(!(usNyDay(d) && t.min >= usNyCloseMin(d))) d = usAddDays(d, -1);   // 16:00（短縮取引の日は 13:00。ニューヨーク）の引けの前は、前の日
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

// ---------- 書き出したあとの確認（2026-12-12 すみぽん「誤作動防止。その日の動画を一回でも書き出したら、データ取得・貼付など元データが変わる操作は確認を出し、OK しないとやらない」）----------
// 書き出しのボタン（③・④の横動画・縦動画）を押したら、その日の動画のデータ（ssgus_video）に exportedAt を残す（サーバーにも保存される）
function usExportedAt(){ const o = usVidLoad() || {}; return o.exportedAt && o.exportedFor === usSyncDate() ? o.exportedAt : ''; }
function usExportMark(){
  const o = usVidLoad(); if(!o || !o.data) return;
  o.exportedAt = new Date().toISOString(); o.exportedFor = o.data.date; usVidSave(o);
}
// OK なら true。書き出していなければ聞かずに true
function usGuardExported(what){
  const at = usExportedAt(); if(!at) return true;
  return confirm(`${usDateJa(usSyncDate())} の動画は、もう書き出しています（${usSyncHm(at)}）。\n${what}と、書き出した動画と中身が変わります。続けますか？\nOK：続ける\nキャンセル：やめる`);
}
// 欄を手で直すとき：書き出したあとは、最初の1回だけ聞く（その欄をこの画面で開いているあいだ）。キャンセルなら元に戻す
const usGuardFields = {};
function usGuardField(id, what, restore){
  const at = usExportedAt(); if(!at) return true;
  if(usGuardFields[id] === at) return true;
  if(usGuardExported(what)){ usGuardFields[id] = at; return true; }
  const el = document.getElementById(id); if(el) el.value = restore;
  return false;
}

// ---------- ① 取得 ----------
// ドル円・ビットコインを「取った時点の最新の値」にするか（データ取得の横の選択。初期値は米国の取引終了の時点。2026-12-12 すみぽん）
function usLatestKeys(s){ s = s || usSettings(); return [s.fxBasis === 'latest' && 'usdjpy', s.btcBasis === 'latest' && 'btc'].filter(Boolean); }
// 取得の前に確かめること（2026-11-16）：
// ・対象日（欄が空なら直近の日。休場日を入れたらその前の取引日）をサーバーに聞いてから、その日を指定して取る
// ・対象日が直近の日と違うときは確かめる（値上がり・値下がりの一覧と時間外の値動きは、今の値しか取れないため）。閉じた・キャンセルなら取らない
// ・対象日がこの端末の作業の日と違うときは、先に日を切り替える（usSwitchDay）
// ・取れたデータの対象日が違えば使わない
async function usFetch(btn){
  const s = usSettings();
  const date = (document.getElementById('usDate') || {}).value || '';
  // 同じ日を取り直すときだけ（別の日に切り替えるときは、書き出した日の作業はその日の保存に残る）
  if(btn && (date || usLatest || usSyncDate()) === usSyncDate() && !usGuardExported('データを取り直す')) return;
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
      get({ part: 'markets', latest: usLatestKeys(s).join(',') }),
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

// いつの値か（2026-12-12 すみぽん「データ取得の後の一覧に、いつのデータかを全部」）。日本時間の「12/12 6:00」と、何の時点か
// その日の米国の取引終了（ニューヨーク 16:00。短縮取引の日は 13:00）を日本時間で
function usNyCloseJst(date){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return '';
  const m = usNyCloseMin(date);
  for(const h of [m / 60 + 4, m / 60 + 5]){
    const ms = Date.parse(`${date}T${String(h).padStart(2, '0')}:00:00Z`);
    if(usLocal(ms, 'America/New_York').min === m){ const t = new Date(ms + 9 * 3600e3); return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${t.getUTCHours()}:00`; }
  }
  return '';
}
// その場所の date の hh:mm を日本時間の「12/12 9:00」に
function usZonedJst(date, hm, tz){
  const [h, m] = hm.split(':').map(Number), want = h * 60 + m;
  let ms = Date.parse(`${date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  for(let i = 0; i < 2; i++){ const l = usLocal(ms, tz); let diff = l.min - want; if(l.date > date) diff += 1440; if(l.date < date) diff -= 1440; ms -= diff * 60000; }
  const t = new Date(ms + 9 * 3600e3);
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}
// 日足の終値のだいたいの時刻（2026-12-12。Yahoo の日足に時刻は無いので、日足の区切りから）：ビットコイン＝世界標準時の0時、ドル円＝ロンドンの0時、
// 金・原油＝清算値（金はニューヨーク 13:30、原油は 14:30）と思われる
function usDailyAbout(r){
  if(!r.date) return '';
  if(r.key === 'btc') return usZonedJst(usAddDays(r.date, 1), '00:00', 'UTC');
  if(r.key === 'usdjpy') return usZonedJst(usAddDays(r.date, 1), '00:00', 'Europe/London');
  if(r.key === 'gold') return usZonedJst(r.date, '13:30', 'America/New_York');
  if(r.key === 'wti') return usZonedJst(r.date, '14:30', 'America/New_York');
  return '';
}
function usNoWrapTail(t){ const m = String(t || '').match(/^(\S+ \S+) (.+)$/); return m ? `${autoEsc(m[1])} <span style="white-space:nowrap">${autoEsc(m[2])}</span>` : autoEsc(t); }
function usWhen(r){
  const d = US.data || {};
  if(r.asOf === 'latest') return { at: `${r.time || ''} 最新`, base: `${r.prevTime || usNyCloseJst(d.prevDate)} 米国の引け` };
  // 引けちょうどの5分足が無く前後の足を使ったときは、その時刻（2026-12-14。スライドではカードの左下に出る）
  if(r.asOf === 'close') return { at: r.shifted ? `${r.time} 引け（${r.closeTime || ''}）の足が無いため` : `${r.time || usNyCloseJst(r.date)} 米国の引け`,
    base: r.prevShifted ? `${r.prevTime}（引け ${r.prevCloseTime || ''} の足が無いため）` : (r.prevTime || usNyCloseJst(d.prevDate)) };
  if(r.source === '日経') return { at: `${r.time || ''} 取った時点`, base: '' };
  if(['dji', 'spx', 'ixic', 'sox', 'rut', 'vix', 'us10y'].includes(r.key) && r.date) return { at: `${usNyCloseJst(r.date)} 米国の引け`, base: r.date === d.targetDate ? usNyCloseJst(d.prevDate) : '前の取引日の引け' };
  const about = usDailyAbout(r);
  return { at: r.date ? `日足（${about ? `${about}ごろ` : r.date}）` : '', base: '前の日の日足' };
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
      rows.push(`<tr><td>日経先物<br><span class="mut">${usFixed('futures') ? '確定' : '取引中'}・${autoEsc(f.source)}${f.note ? '・' + autoEsc(f.note) : ''}</span></td><td class="num">${usFmt(f.value, 0)}</td><td class="num us-chg ${usCls(usFut(f).chg)}">${usSign(usFut(f).chg, 0)}<wbr>（${usPct(usFut(f).pct)}）</td><td>${autoEsc(f.time || '')}${f.source !== 'CME' && / 6:00$/.test(f.time || '') ? ' <span style="white-space:nowrap">夜間の終値</span>' : ' 取った時点'}<br><span class="mut">比べた値 ${f.source !== 'CME' && /^\d+\/\d+/.test(f.nk225Time || '') ? autoEsc(f.nk225Time.split(' ')[0]) + ' 15:45 日中の終値' : autoEsc(usFut(f).label)} ${usFmt(usFut(f).base, 0)}円</span></td></tr>`);
    }
    for(const r of m.markets.filter(x => sc === 3 ? (x.scene === 3 || x.scene === 4) : x.scene === sc)){
      const chg = r.key === 'us10y' && r.changeBp !== undefined ? `${usSign(r.changeBp, 1)}bp` : usSign(r.change);
      rows.push(`<tr><td>${autoEsc(r.name)}${r.error ? '' : `<br><span class="mut">${usFixed(r.key) ? '確定' : '取引中'}・${autoEsc(r.source || '')}${r.note ? '・' + autoEsc(r.note) : ''}</span>`}</td><td class="num">${r.error ? '－' : usFmt(r.value, r.key === 'usdjpy' || r.key === 'us10y' ? 3 : 2)}${r.unit === '%' ? '%' : ''}</td><td class="num us-chg ${usCls(r.pct)}">${r.error ? autoEsc(r.error) : chg + '<wbr>（' + usPct(r.pct) + '）'}</td><td>${r.error ? '' : (w => `${usNoWrapTail(w.at)}${w.base ? `<br><span class="mut">比べた値 ${autoEsc(w.base)}</span>` : ''}`)(usWhen(r))}</td></tr>`);
    }
  }
  const c = US.cal;
  const calNote = c ? `休みのカレンダー：${autoEsc(c.until || '')} まで（米国＝${autoEsc((c.sources || {}).usHolidays || '')}・日本＝${autoEsc((c.sources || {}).jpHolidays || '')}・祝日取引＝${autoEsc((c.sources || {}).holidayTrading || '')}）${(c.errors || []).length ? '　⚠ ' + autoEsc(c.errors.join(' / ')) : ''}` : '⚠ 休みのカレンダーが取れていません（土日だけで判定しています）';
  el.innerHTML = `<div class="us-scroll"><table class="us-tbl us-mk"><tr><th>名前</th><th>値</th><th>前日比</th><th>いつの値</th></tr>${rows.join('')}</table></div><div class="mut" style="margin-top:4px;">「いつの値」は日本時間。「米国の引け」＝米国の取引終了（ニューヨーク 16:00）、「比べた値」＝前日比で比べた時点。「確定」＝取った時点で取引が止まっている値（台本で数字を読んでよい）。「取引中」＝動いている可能性がある値（台本では方向と％だけ）。${calNote}</div>`;
}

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
      <td><b>${autoEsc(r.symbol)}</b>${r.must ? ' <span class="us-must">必ず</span>' : ''}<br>${autoEsc(usNoClass(r.nameJa || r.name))}</td>
      <td class="num">${usCap(r.mcap)}</td>
      <td>${usHourJa(r)}<br><span class="mut">${autoEsc(r.reportDate || '')}</span><br><span class="mut" title="決算日をどこで確かめたか">${r.needCheck ? (r.reportedDate ? `AI：${autoEsc(r.reportedDate)} ${autoEsc(r.reportedTiming)}${r.checkOk ? '' : '（違う）'}` : '未確認（予定）') : autoEsc(r.dateFrom || '')}</span></td>
      <td class="num ${usCls(r.dayPct)}">${usPct(r.dayPct)}</td>
      <td class="num ${usCls(r.afterPct)}">${usPct(r.afterPct)}${r.afterTime ? `<br><span class="mut">${autoEsc(r.afterTime)}時点</span>` : ''}</td>
      <td>${usFmt(r.eps.estimate)} → ${usFmt(r.eps.actual)}${fill('EPS')}<br>${usW(r.eps.weather)}${r.eps.diffPct !== null && r.eps.diffPct !== undefined ? `（${usPct(r.eps.diffPct)}）` : ''}</td>
      <td>${usRev(r.revenue.estimate)} → ${usRev(r.revenue.actual)}${fill('売上')}<br>${usW(r.revenue.weather)}${r.revenue.diffPct !== null && r.revenue.diffPct !== undefined ? `（${usPct(r.revenue.diffPct)}）` : ''}</td>
      <td>${usW(r.guidance)}</td>
      <td class="us-cmt">${autoEsc(r.comment)}</td></tr>`;
  }).join('');
  const picked = rows.filter(r => r.picked).length;
  const s = usSettings();
  const note = [`決算 ${e.totalReports || 0} 件のうち、候補 ${rows.length} 件（時価総額 ${Math.round(s.mcap * 10)}億ドル以上と、必ず載せる銘柄）。載せるのは ${picked} 件（最大 ${usMaxEarn()} 件）：必ず載せる銘柄 → 時価総額 ${Math.round(s.bigCap * 10)}億ドル以上か値動き ±${s.earnMove}%以上（引け後は時間外）のもの（値動きの大きい順）→ ほかの銘柄（時価総額の大きい順）。決算日は実際に発表した日（SEC の決算発表の届け出 → Yahoo → Nasdaq → Finnhub の実績）。予定日しか無い銘柄は AI が発表日を確かめます。実績か発表日を AI も埋められなかった銘柄は、動画・スライドから外します。予想が無い銘柄は天気を「－」にして、コメントに決算の結果を書かせます（⚙設定で変えられます）`];
  if(!e.finnhub) note.push('⚠ Finnhub が使えないため、売上と EPS の実績・寄り前／引け後が入っていません');
  if((e.excludedJpAdr || []).length) note.push(`日本株の ADR は外しています（${e.excludedJpAdr.map(autoEsc).join('・')}）。載せるときは ⚙設定の「必ず載せる銘柄」に入れてください`);
  el.innerHTML = `<div class="mut" style="margin:4px 0;">${note.join('<br>')}</div><div class="us-scroll"><table class="us-tbl">${head}${body}</table></div>`;
}

function usRenderMovers(){
  const el = document.getElementById('usMovers'); if(!el) return;
  const v = US.data && US.data.movers;
  if(!v){ el.innerHTML = ''; return; }
  const list = (k, t) => `<div><b>${t}</b>${(v[k] || []).slice(0, 15).map(q => `<div class="us-mv"><span>${autoEsc(q.symbol)}</span><span class="mut">${autoEsc((usJa(q.symbol) || usNoClass(q.name) || '').slice(0, 22))}</span><span class="num ${usCls(q.pct)}">${usPct(q.pct)}</span></div>`).join('')}</div>`;
  el.innerHTML = `<div class="mut" style="margin:4px 0;">時価総額 ${Math.round((v.minCap || 0) / 1e8)}億ドル以上・${autoEsc(v.asOf || '')}時点（場面には出さず、AI が個別株を選ぶ材料にする）</div><div class="us-mvs">${list('gainers', '値上がり')}${list('losers', '値下がり')}${list('actives', '売買が多い')}</div>`;
}

// カレンダーを取る（サーバーが保管している。期限が近ければサーバーが取り直す）。取れなければ前のものを使う
async function usFetchCalendar(){
  try{
    const r = await fetch('/api/market-calendar', { cache: 'no-store' }); const c = await r.json();
    if(c && c.ok && c.jp && c.us){ US.cal = { fetchedAt: c.fetchedAt, until: c.until, jp: c.jp, us: c.us, sources: c.sources, errors: c.errors || [] }; usPersist(); }
  }catch(e){ console.warn('カレンダーを取れませんでした', e); }
}
function usCollectPromptText(){
  if(!US.data){ alert('先に「データ取得」を押してください'); return ''; }
  return usCollectPrompt();   // assets/us-core.js
}
function usCopyCollect(btn){ const t = usCollectPromptText(); if(t){ autoClip(t, btn); usStep('2'); } }

function usReportChanged(){
  if(!usGuardField('usReport', 'レポートを変える', US.report || '')) return;
  US.report = ((document.getElementById('usReport') || {}).value || '').replace(/&(?:amp;)+/gi, '&');   // 貼った回答の &amp; も戻す（JSON なので &quot; などは触らない）
  US.parsed = US.report.trim() ? usParseReport(US.report) : null;
  usPersist(); usRenderReport(); usRenderEarnings();
}
async function usPasteReport(btn){
  if(!usGuardExported('レポートを貼り直す')) return;
  usGuardFields.usReport = usExportedAt();   // いま聞いたので、続く欄の変更では聞かない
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
  const rows = usShownEarn(), dropped = usDroppedEarn();
  const ai = rows.filter(r => r.aiFilled.length);
  const miss = rows.filter(r => r.eps.actual === null && r.revenue.actual === null);
  // AI の答えのうち、ツールが選んだ銘柄に無いもの（使わない）と、コメントが無い銘柄を知らせる
  const pickedSet = new Set([...rows, ...dropped].map(r => r.symbol));
  const extraE = p.earnings.map(a => String((a && a.symbol) || '').toUpperCase().trim()).filter(x => x && !pickedSet.has(x));
  const noCmt = rows.filter(r => !r.comment).map(r => r.symbol);
  const cands = new Set(usNewsCandidates().map(c => c.symbol));
  const extraN = p.stockNews.map(n => String((n && n.symbol) || '').toUpperCase().trim()).filter(x => x && !cands.has(x));
  const notes = [];
  if(noCmt.length) notes.push(`コメントが無い決算銘柄：${noCmt.join('・')}`);
  if(extraE.length) notes.push(`決算一覧に無いので使わない銘柄（決算）：${extraE.join('・')}`);
  if(extraN.length) notes.push(`個別株ニュースの候補に無いので使わない銘柄：${extraN.join('・')}`);
  if(p.stockNews.length > 5) notes.push(`個別株が ${p.stockNews.length} 件あります（先頭の5件を使います）`);
  if(ai.length) notes.push('AI が補った実績：' + ai.map(r => `${r.symbol}（${r.aiFilled.join('・')}${r.actualSource ? `・<a href="${autoEsc(r.actualSource)}" target="_blank" rel="noopener">出典</a>` : ''}）`).join('、'));
  if(miss.length) notes.push('実績が無い銘柄（天気は「－」）：' + miss.map(r => r.symbol).join('、'));
  if(dropped.length) notes.push('決算一覧から外した銘柄：' + dropped.map(r => `${r.symbol}（${r.why}）`).join('、') + '（AI が会社の決算発表から実績・発表日を拾えれば載ります）');
  el.innerHTML = `<div class="us-rep">
    ${notes.length ? `<div class="us-warn">${notes.join('<br>')}</div>` : ''}
    <div><b>市場全体のニュース（${p.marketNews.length}本）</b><ol>${mn}</ol></div>
    <div style="margin-top:6px;"><b>動画に使う個別株ニュース（${usStockItems().length}銘柄）</b>${usStockItems().length ? '' : '<span class="mut">　なし（個別株ニュースの場面は出しません）</span>'}</div>
    ${usStockItems().length ? `<div class="us-scroll"><table class="us-tbl"><tr><th>順</th><th>銘柄</th><th>変動率</th><th>ニュース</th></tr>${usStockItems().map((it, i) => usStockRowHtml(it, i, p.stockNews.find(n => String((n && n.symbol) || "").toUpperCase().trim() === it.symbol))).join('')}</table></div>` : ''}
    <div style="margin-top:6px;"><b>動画に使う決算銘柄（${rows.length}銘柄${rows.length > US_EARN_PER_PAGE ? '・2ページ' : ''}）</b>${rows.length ? '' : '<span class="mut">　なし（決算一覧の場面は出しません）</span>'}</div>
    ${rows.length ? `<div class="us-scroll"><table class="us-tbl"><tr><th>順</th><th>銘柄</th><th>発表</th><th>変動率</th><th>売上</th><th>利益</th><th>見通し</th><th>コメント</th></tr>${rows.map(usEarnRowHtml).join('')}</table></div>` : ''}
    <div class="mut">売上・利益の天気はツールの計算、見通しとコメントは AI です（AI が補った実績には「AI」の印）。候補の全部は ①の決算一覧にあります。</div></div>`;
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
    <td><b>${autoEsc(usNoClass(r.nameJa || r.name))}</b><br><span class="mut">${autoEsc(r.symbol)}</span></td>
    <td>${usHourJa(r)}</td>
    <td class="num ${usCls(mv)}">${usPct(mv)}${after ? '<br><span class="mut">（アフター）</span>' : ''}</td>
    <td>${usW(r.revenue.weather)}${fill('売上')}${diff(r.revenue)}</td>
    <td>${usW(r.eps.weather)}${fill('EPS')}${diff(r.eps)}</td>
    <td>${usW(r.guidance)}${src}</td>
    <td class="us-cmt">${autoEsc(r.comment)}</td></tr>`;
}
function usCopyFactCheck(btn){
  if(!usCollectPromptText()) return;
  autoClip(usFactCheckPrompt((document.getElementById('usReport') || {}).value || ''), btn);   // assets/us-core.js
}

async function usAi(prompt, resources, cls){
  const res = await aiFetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, resources, temperature: 0.3, models: autoModelChain(cls || 'high') }) });
  const d = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if(!d.ok) throw new Error(d.error || `HTTP ${res.status}`);
  return { text: usUnent(d.text).trim(), model: d.model || '' };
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
  const { thumb, x, q } = usSnsFromAnswer(r.text);   // assets/us-core.js（締めの問いも）
  US.snsThumb = thumb; US.snsX = x;
  { const o = usVidLoad() || {}; if(o.thumbPick){ delete o.thumbPick; usVidSave(o); } }   // サムネ案を作り直したら、選ぶ案はおすすめに戻す
  usPersist(); usRenderAll(); usThumbPickRender();
  usStatus('usSnsStatus', `✅ サムネ案・X投稿文（${r.model}）${q ? '' : '（締めの問いが見つかりません）'}`, 'ok');
}
async function usRunAll(btn){
  if(!US.data){ alert('先に①データ取得をしてください'); return; }
  if(!usGuardExported('台本・動画のデータ・サムネ案・X投稿文・一言とまとめを作り直す')) return;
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
  if(!usGuardExported(kind === 'script' ? '台本を作り直す' : 'サムネ案・X投稿文を作り直す')) return;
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
function usScriptChanged(){ if(!usGuardField('usScript', '台本を変える', US.script || '')) return; US.script = (document.getElementById('usScript') || {}).value || ''; usPersist(); usStatus('usScriptStatus', `${usScriptChars()}文字（約${Math.round(usScriptChars() / 7)}秒）`); usRenderVideo(); }
function usSnsChanged(){ US.snsThumb = (document.getElementById('usSnsThumb') || {}).value || ''; US.snsX = (document.getElementById('usSnsX') || {}).value || ''; usPersist(); usThumbPickRender(); }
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
let usLastCheck = 0;
function usInit(){
  // 2回目からは、開くたびにサーバーの別の版を確かめる（30秒に1回まで。知らせはこのタブの中に出る）
  if(_usReady && Date.now() - usLastCheck > 30000 && !(typeof ssgExportingNow === 'function' && ssgExportingNow())){ usLastCheck = Date.now(); usSyncCheckRemote().catch(() => {}); }
  if(!_usReady){
    usLastCheck = Date.now();
    _usReady = true;
    usRestore(); usFillSettings(); usModelInit(); usRenderAll();
    usStep(US.step || '1');
    usSyncBoot().then(() => usSyncList());
    // 書き出しの前に、サーバーにこの端末と違う版が無いか確かめる（2026-12-14。東証版と同じ）
    let usExportPass = false;
    document.addEventListener('click', (e) => {
      if(usExportPass) return;
      const btn = e.target && e.target.closest && e.target.closest('#usVidExport button, #usVidExportV button');
      if(!btn || btn.disabled || !/横動画|縦動画/.test(btn.textContent || '')) return;   // 書き出しのボタンだけ（中止は聞かない）
      e.preventDefault(); e.stopImmediatePropagation();
      const slot = btn.closest('#usVidExport, #usVidExportV'), idx = [...slot.querySelectorAll('button')].indexOf(btn);
      usSyncBeforeExport().then(go => {
        if(!go) return;
        const b = slot.querySelectorAll('button')[idx]; if(!b) return;
        usExportPass = true; try{ b.click(); }finally{ usExportPass = false; }
      });
    }, true);
    for(const id of ['usVidExport', 'usVidExportV']){ const el = document.getElementById(id); if(el) el.addEventListener('click', (e) => { if(e.target && e.target.closest && e.target.closest('button')) usExportMark(); }, true); }
    if(US.script) usStatus('usScriptStatus', `${usScriptChars()}文字（約${Math.round(usScriptChars() / 7)}秒）`);
    if(!US.cal) usFetchCalendar().then(() => usDateRefresh(false));   // 休みのカレンダーがまだ無い端末（直近の日の計算に使う）
    // ブラウザのタブに戻ってきたとき（開いたまま日が変わっていないか）
    document.addEventListener('visibilitychange', () => {
      const tab = document.getElementById('tabUs');
      if(document.visibilityState === 'visible' && tab && tab.classList.contains('active')){
        usDateRefresh(false);
        // 別の端末から戻ってきたとき、サーバーに違う版があれば知らせる。書き出しの最中は読みにいかない（2026-12-14。東証版と同じ）
        if(!(typeof ssgExportingNow === 'function' && ssgExportingNow())) usSyncCheckRemote().catch(() => {});
      }
    });
  }
  usDateRefresh(true);
}

// ---------- ③ 動画：動画の部品（KessanViz.tse）で米国の場面を描く（2026-11-14）----------
// 東証の部品（プレビュー・場面ごとの読み上げ・MP4 の書き出し・BGM）をそのまま使い、データに market:"us" を付けて米国の場面の並びにする。
// 保存は ssgus_video（東証の ssg_video とは別）。音声は部品の IndexedDB に namespace「us-日付」で置く。
const US_VID_KEY = 'ssgus_video';
let usVidHandle = null;
function usVidLoad(){ try{ return usUnentDeep(JSON.parse(localStorage.getItem(US_VID_KEY) || 'null')); }catch(e){ return null; } }   // dot で作った場面の台本に入った &amp; も戻す（2026-12-18）
function usVidSave(o){ try{ localStorage.setItem(US_VID_KEY, JSON.stringify(o)); }catch(e){ console.warn('米国版の動画の保存に失敗', e); } if(typeof usSyncKick === 'function') usSyncKick(); }
// ✂ 読み上げの頭・尻の雑音を消す（2026-12-22 すみぽん「米国版にも日本版と同様に」）。仕組みは東証版と同じ（index.html の vidAudioStore・vidRenderEdgeRows）。
// 決めた長さ（edges）と、読み上げを作ったときの1本ごとの文（calls）は ssgus_video に日付つきで持つ（サーバーにも保存され、別の端末でも同じになる。音声そのものは元のまま）
const US_EDGE = {
  id: 'us', box: 'usVidEdgeRows',
  order: [['cover', 'オープニング'], ['index', '米国3指数'], ['usOthers', US_TAG_OTHERS], ['usAssets', US_TAG_ASSETS], ['news', 'ニュース'], ['usStocks', '個別株'], ['usEarnings1', '決算'], ['summary', 'まとめ'], ['note', 'noteのご案内']],
  date: () => { const o = usVidLoad(); return (o && o.data && o.data.date) || ''; },
  ns: () => { const d = US_EDGE.date(); return d ? `tse/us-${d}` : ''; },
  read: () => { const o = usVidLoad() || {}, d = (o.data && o.data.date) || '', e = o.voiceEdge; return e && e.date === d ? e : { date: d, edges: {}, calls: [] }; },
  write: (patch) => { const o = usVidLoad(); if(!o || !o.data) return; o.voiceEdge = Object.assign({}, US_EDGE.read(), patch); usVidSave(o); },
  getEdges: () => US_EDGE.read().edges || {},
  setEdges: (edges) => US_EDGE.write({ edges }),
  getCalls: () => US_EDGE.read().calls || [],
  record: (t) => { const b = vidCallBody(t); US_EDGE.write({ calls: US_EDGE.getCalls().filter(x => x !== b).concat(b).slice(-20) }); },
  groups: (ids) => [ids],   // 米国版は1回で全部作る（voiceCalls: 1）ので、覚えた1本が無ければ全部で1本
  remount: () => { if(usVidHandle) usVidMount(true).catch(e => usVidStatus('❌ ' + e.message, 'error')); },
};
function usVidStatus(msg, cls){ usStatus('usVidStatus', msg, cls); }

async function usScreenText(){
  const resources = usScreenResources();
  const res = await aiFetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: US_SCREEN_PROMPT, resources, temperature: 0.3, models: ssgScreenModelChain((document.getElementById('vidScreenModel') || {}).value || '', (document.getElementById('autoModelOverride') || {}).value || ''), json: true }) });   // ⚙設定「一言・まとめのモデル」
  const d = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if(!d.ok) throw new Error(d.error || '画面の文を作れませんでした');
  return usUnentDeep(usParseScreenText(d.text));   // assets/us-core.js（&amp; なども戻す）
}

// 動画のデータを作る（AI は呼ばない）。台本のその区切りが前と同じなら、前の文と音声の長さを引き継ぐ（東証版の vidBuild と同じ）
async function usVidBuild(btn, quiet){
  if(!US.data){ usVidStatus('先に①データ取得をしてください', 'error'); return false; }
  if(btn && !usGuardExported('動画のデータを作り直す')) return false;
  if(btn) btn.disabled = true;
  try{
    const saved = usVidNext(usVidLoad(), new Date().toISOString());   // assets/us-core.js
    const data = saved.data;
    usVidSave(saved);
    await usVidMount(true);
    if(!quiet) usVidStatus('✅ 動画のデータを作りました' + (data.summary && !data.summary.auto ? '' : data.summary ? '（まとめの画面は仮のもの（冒頭の一言だけ）です。「一言・まとめを AI で作る」で注目点を入れられます）' : '（まとめはまだありません。「一言・まとめを AI で作る」で作れます）'), 'ok');
    return true;
  }catch(e){ usVidStatus('❌ ' + e.message, 'error'); return false; }
  finally{ if(btn) btn.disabled = false; }
}
async function usVidScreenAi(btn){
  if(btn && !usGuardExported('冒頭の一言とまとめを作り直す')) return;
  const o = usVidLoad();
  if(!o || !o.data){ if(!(await usVidBuild(null, true))) return; }
  if(btn) btn.disabled = true;
  try{
    usVidStatus('冒頭の一言とまとめを作成中…（AI）');
    const sc = await usScreenText();
    usVidSave(usApplyScreen(usVidLoad(), sc));   // AI の答えが空（feature も points も無い）でも、まとめの場面は出す（assets/us-core.js）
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
// 2026-12-15 すみぽん「サムネの初期設定で改行が入っていない」：「は」「の」が無いときも、助詞（が・で・に・を・と…）や読点、それも無ければ字の種類の変わり目（英数字⇔日本語・カタカナ⇔漢字）で切る。
// 強調の記号（* # %）で挟んだ言葉の中・文の最後・前後が1文字だけになる位置では切らない。欄で直せば、直した改行のまま
function usVThumbBreak(text){
  const t = String(text || ''); if(!t || t.includes('\n')) return t;
  const plain = t.replace(/[*#%]/g, '').length;
  if(plain < 5) return t;   // 短い文は1行のまま
  // 切れる位置（i の字のあとで切る）を、強いもの（は・の）→ 助詞・読点 → 字の種類の変わり目 の順に探し、それぞれまん中に近いほう
  const tiers = [[], [], []];
  let open = '', seen = 0;
  for(let i = 0; i < t.length; i++){
    const c = t[i];
    if('*#%'.includes(c)){ open = open === c ? '' : (open || c); continue; }
    seen++;
    if(seen < 2 || plain - seen < 2) continue;
    // 強調の言葉の中では切らない。ただし、ちょうど閉じる直前（*NYダウは*）なら閉じた後ろで切る
    const closes = open && t[i + 1] === open;
    if(open && !closes) continue;
    const at = closes ? i + 1 : i;
    const next = t.slice(at + 1).replace(/^[*#%]+/, '')[0] || '';
    const gap = Math.abs(seen - plain / 2);
    if(c === 'は' || c === 'の') tiers[0].push({ at, gap });
    else if('がでにをともへ、，'.includes(c) && !/[ぁ-ゖ]/.test(next)) tiers[1].push({ at, gap });
    else if(/[A-Za-z0-9０-９Ａ-Ｚａ-ｚ]/.test(c) !== /[A-Za-z0-9０-９Ａ-Ｚａ-ｚ]/.test(next) || (/[ァ-ヶー]/.test(c) && /[一-龠]/.test(next)) || (/[一-龠]/.test(c) && /[ァ-ヶー]/.test(next)) || (/[ぁ-ゖ]/.test(c) && /[一-龠ァ-ヶ]/.test(next))) tiers[2].push({ at, gap });
  }
  const pick = tiers.map(a => a.sort((x, y) => x.gap - y.gap)[0]).find(Boolean);
  return pick ? t.slice(0, pick.at + 1) + '\n' + t.slice(pick.at + 1) : t;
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
// 縦サムネのラベル「〇秒で米国株振り返り」（2026-12-18 すみぽん。東証版と同じく、3:4 の中の左上に丸いラベル、同じ段の右に日付）。
// 秒数は動画の長さ（動画の部品の計算。プレビューと同じく仮のまとめも入れて数える）を、東証版の vThumbDurText と同じ決まりで表す
function usVThumbPill(){
  const KV = window.KessanViz, o = usVidLoad();
  let sec = 0;
  if(KV && KV.tse && typeof KV.tse.seconds === 'function' && o && o.data){ try{ sec = KV.tse.seconds(usSummaryFallback(Object.assign({}, o.data)), ntForSeconds(o.settings || null, 'us')) || 0; }catch(e){} }
  const t = typeof vThumbDurText === 'function' ? vThumbDurText(sec) : '';
  return (t || '動画') + 'で米国株振り返り';
}
let usVThumbPillUsed = '', usVThumbPillTimer = null;
// 縦サムネ（9:16・2段構成）を 1080×1920 の画像に。東証版の縦型サムネの描き方（slideVThumb）を、米国版の文言・日付で使う
async function usVThumbImage(texts, date){
  if(!texts.some(Boolean) || typeof slideVThumb !== 'function') return null;
  const box = document.getElementById('renderTarget'); if(!box) return null;
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  usVThumbPillUsed = usVThumbPill();
  box.innerHTML = slideVThumb('916', { n: 2, texts, date: m ? `${+m[1]}.${+m[2]}.${+m[3]}` : '', pill: usVThumbPillUsed });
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

// ---------- ニュースの文言（2026-12-24 すみぽん「文言の修正はできるようにして。間違えて国旗に変換された場合に修正できないと困る」）----------
// ニュースのスライドの見出し・国旗のあり／なし・本文を、③動画で直す。直した分は ssgus_video の newsEdit（サーバーにも保存）。②のレポートと台本は変えない
function usNewsAuto(src){ const f = window.KessanViz && KessanViz.tse && KessanViz.tse.stripUs; return f ? f(src) : null; }   // 国旗にするときの残りの文。しないなら null
function usNewsNow(n){ const a = usNewsAuto(n.src ?? n.title); return n.flag === undefined ? { flag: a !== null, title: a ?? n.title } : { flag: n.flag, title: n.title }; }
function usNewsRender(){
  const box = document.getElementById('usNewsEdit'); if(!box) return;
  const o = usVidLoad() || {}, news = ((o.data && o.data.news) || []).slice(0, 5);
  const sig = JSON.stringify(news.map(n => n.src ?? n.title));
  if(box.dataset.sig !== sig){
    box.dataset.sig = sig;
    box.innerHTML = !news.length ? '' : `<div class="auto-row"><strong>ニュースの文言</strong><span class="mut">ニュースのスライドの見出しと本文を直せます（動画と画像投稿に反映。台本・読み上げは変わりません）。「🇺🇸 国旗」を外すと、先頭が「米」の文字に戻ります。</span></div>`
      + news.map((n, i) => `<div class="auto-row" style="align-items:flex-start;">
        <label style="white-space:nowrap;min-height:32px;display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" id="usNewsF${i}" onchange="usNewsChanged(${i}, 'flag')"> 国旗</label>
        <div style="flex:1;min-width:220px;"><input id="usNewsT${i}" type="text" aria-label="見出し" onchange="usNewsChanged(${i}, 'title')" style="width:100%;box-sizing:border-box;">
        <textarea id="usNewsB${i}" rows="2" aria-label="本文" onchange="usNewsChanged(${i}, 'body')" style="width:100%;box-sizing:border-box;min-height:44px;margin-top:4px;"></textarea></div>
        <button class="btn-mini" onclick="usNewsReset(${i})" title="直した見出し・国旗・本文を捨てて、元に戻す">↺ 元に戻す</button></div>`).join('');
  }
  // 書いている途中の欄は触らない
  const set = (id, v) => { const el = document.getElementById(id); if(el && el !== document.activeElement) el.value = v; };
  news.forEach((n, i) => { const c = usNewsNow(n), f = document.getElementById('usNewsF' + i); if(f) f.checked = c.flag; set('usNewsT' + i, c.title); set('usNewsB' + i, n.body || ''); });
}
function usNewsSave(i, patch){
  const o = usVidLoad(), n = o && o.data && (o.data.news || [])[i]; if(!n) return;
  const src = n.src ?? n.title, all = Object.assign({}, o.newsEdit);
  const e = patch ? Object.assign({}, all[src], patch) : {};
  for(const k of Object.keys(e)) if(e[k] === undefined) delete e[k];
  if(Object.keys(e).length) all[src] = e; else delete all[src];
  o.newsEdit = all; o.data.news = usApplyNewsEdit(o.data.news, all);
  usVidSave(o); usNewsRender();
  usVidMount(true).catch(err => usVidStatus('❌ ' + err.message, 'error'));
}
function usNewsChanged(i, what){
  const o = usVidLoad(), n = o && o.data && (o.data.news || [])[i]; if(!n) return;
  const T = document.getElementById('usNewsT' + i), B = document.getElementById('usNewsB' + i), F = document.getElementById('usNewsF' + i);
  if(!usGuardField('usNews', 'ニュースの文言を直す', '')){ const c = usNewsNow(n); T.value = c.title; B.value = n.body || ''; F.checked = c.flag; return; }
  const src = n.src ?? n.title, srcBody = n.srcBody ?? n.body, auto = usNewsAuto(src);
  if(what === 'body'){ const b = B.value.trim(); B.value = b || srcBody; usNewsSave(i, { body: b && b !== srcBody ? b : undefined }); return; }
  const flag = F.checked; let t = T.value.trim();
  if(what === 'flag' && t){
    if(flag) t = t === src ? (auto ?? t) : (usNewsAuto(t) ?? t);              // 付ける：先頭の「米」を外す（米中などはそのまま）
    else if(t === auto) t = src;                                              // 外す：元の見出しに戻す
    else if(/^米/.test(src) && !/^米/.test(t)) t = '米' + t;                  // 直した見出しなら「米」を付け直す
  }
  if(!t) t = flag ? (auto ?? src) : src;   // 空にしたら元の見出し
  T.value = t;
  const same = flag === (auto !== null) && t === (auto ?? src);               // 自動と同じなら、直した印は残さない
  usNewsSave(i, same ? { title: undefined, flag: undefined } : { title: t, flag });
}
function usNewsReset(i){ if(usGuardField('usNews', 'ニュースの文言を直す', '')) usNewsSave(i, null); }

// 東証版の vidMount と同じ順番待ち（サムネを画像にする renderTarget を同時に使わない）を通して描く
function usVidMount(force){ return (typeof vidQueue === 'function' ? vidQueue : (fn => fn()))(() => usVidMountNow(force)); }
async function usVidMountNow(force){
  const saved = usVidLoad();
  const el = document.getElementById('usThumbText');
  if(el && saved && saved.thumbEdited && saved.thumbText != null && !el.value) el.value = saved.thumbText;
  if(saved && saved.vthumbEdited && Array.isArray(saved.vthumb)) [1, 2].forEach((i) => { const v = document.getElementById('usVThumb' + i); if(v && !v.value) v.value = saved.vthumb[i - 1] || ''; });
  vidEdgeRowsSoon(US_EDGE);   // ✂ 1本ずつの行
  if(!saved || !saved.data){ usNewsRender(); return; }
  if(usVidHandle && !force) return;
  const KV = await vidLoadLib();
  usNewsRender();   // ニュースの文言の欄（国旗の判定に部品を使うので、読み込んだあと）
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
    data, settings: await ntApplyTse(saved.settings || null, 'us'), namespace: 'us-' + data.date,   // 最後の note の案内（index.html の ntApplyTse）
    controlsEl: document.getElementById('usVidControls'),
    onShowScene: () => { usStep('n'); document.getElementById('usVidPreview').scrollIntoView(); },   // プレビューは ④SNS にある
    tts: (t) => { US_EDGE.record(t); return KV.tse.fetchTts('/api/tts', voice(), model())(ssgTtsText(t)); },   // 送る文だけ、読み間違える数を漢数字に（assets/ssg-core.js）。   // どの場面が同じ1本か覚える（✂ を1本ずつ入れるため）
    audioStore: vidAudioStore('tse/us-' + data.date, US_EDGE),   // ✂ 頭・尻の雑音：保存してある音声に、読むときに入れる（毎回新しく渡して読み直させる）
    transcribe: async (blob) => {
      const res = await fetch('/api/transcribe?lang=ja', { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/wav' }, body: blob });
      let d = {}; try{ d = await res.json(); }catch(e){}
      if(!res.ok || !d.ok) throw new Error(d.error || ('文字起こしに失敗しました（HTTP ' + res.status + '）'));
      return { words: d.words || [] };
    },
    onChange: (st) => {
      const o = usVidLoad() || {}; o.settings = st; usVidSave(o); vidEdgeRowsSoon(US_EDGE);
      // 読み上げを作り直して動画の長さが変わり、縦サムネのラベルの秒数が変わったら、サムネを作り直す（書き出す縦サムネも新しい秒数に）
      clearTimeout(usVThumbPillTimer);
      usVThumbPillTimer = setTimeout(() => { if(usVidHandle && usVThumbPill() !== usVThumbPillUsed) usVidMount(true).catch(() => {}); }, 1500);
    },
    importBgm: typeof ssgBgmImport === 'function' ? ssgBgmImport : null,
    voiceCalls: 1,   // 読み上げは1回でまとめて作る（2026-12-12 すみぽん「米国版は一回で全部つくって。そんなに長い音声にならん」。前は2回に分けていた）
    exportEl: document.getElementById('usVidExport'),
    exportElPortrait: document.getElementById('usVidExportV'),
    exportButton: { className: 'btn-sm', labels: ['🎬 横動画', '🎬 縦動画'] },
    fileName: `usmarket_${data.date.replace(/-/g, '')}.mp4`,
  };
  document.getElementById('usVidControls').style.display = '';
  const hint = document.getElementById('usVidExportHint'); if(hint) hint.style.display = 'none';
  if(usVidHandle){ usVidHandle.update(props); usVidPlace(); return; }
  usVidHandle = KV.tse.mount(document.getElementById('usVidPreview'), props);
  usVidPlace();
}
// 声・音声モデルと ✂ の欄を、動画の部品の「音声生成」の横（台本の表の下）へ移す（東証版の vidPlaceInPanel と同じ）
function usVidPlace(tries){
  const slot = document.querySelector('#usVidControls #tsePanelVoiceSlot'), v = document.getElementById('usVoiceBox');
  if(!slot){ if((tries || 0) < 40) requestAnimationFrame(() => usVidPlace((tries || 0) + 1)); return; }
  if(v && v.parentNode !== slot) slot.appendChild(v);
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
    const { doc, blobs } = await usSyncDoc(date);
    const audio = doc.audio;
    // 前に送ったものと同じなら送らない（2026-12-14。東証版と同じく、定期的に確かめても新しい版を作らない）
    const docSig = await ssgHexStr(JSON.stringify(doc));
    if(!force && sync.date === date && sync.sig === docSig) return true;
    for(const [key, v] of Object.entries(blobs)){
      const sig = audio[key];
      if(prevAudio[key] === sig) continue;
      usSyncStatus('☁ 音声を保存中…');
      const res = await fetch(`/api/us-state?date=${date}&audio=${encodeURIComponent(key)}`, { method: 'PUT', headers: { 'Content-Type': v.blob.type || 'audio/wav', 'X-Text': encodeURIComponent(String(v.text || '').slice(0, 600)), 'X-Seconds': String(v.seconds ?? ''), 'X-Speed': String(v.speed || '') }, body: v.blob });
      if(!res.ok) throw new Error(`音声の保存に失敗（HTTP ${res.status}）`);
    }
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
    if(res.status === 409){
      // 別の端末が先に保存していた（2026-12-14。東証版と同じく聞く）。中身が同じなら聞かずに番号だけ合わせる
      if(await usSyncSameAsServer(date)){ usSyncStatus(`☁ ${date} の保存と同じ内容です（${usSyncHm(d.updatedAt)}）`, 'ok'); return true; }
      if(confirm(`米国版：別の端末で、${date} の作業が新しく保存されています（${usSyncHm(d.updatedAt)}）。\nOK：そちらの内容に置き換えて読み込み直す\nキャンセル：この端末の内容でサーバーを上書きする`)){
        usSyncBusy = false;
        try{ await usSyncOpen(date, false); }catch(e){ usSyncStatus('❌ ' + e.message, 'error'); }
        return false;
      }
      usSyncBusy = false; return await usSyncPush(true);
    }
    if(res.status === 403 || res.status === 503){ usSyncOff = d.error || `HTTP ${res.status}`; usSyncStatus('☁ サーバー保存は使えません（' + usSyncOff + '）'); return false; }
    if(!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);
    usSyncSet({ date, rev: d.rev, audio, sig: docSig });
    ssgMineSaved('us', date, d.rev, d.updatedAt);
    usSyncFetchMark = false;
    usSyncStatus(`☁ ${usSyncHm(d.updatedAt)} にサーバーへ保存しました（${date}）`, 'ok');
    return true;
  }catch(e){ usSyncStatus('☁ 保存できませんでした：' + e.message, 'error'); return false; }
  finally{ usSyncBusy = false; if(usSyncAgain){ usSyncAgain = false; usSyncKick(); } }
}
// 送る作業の中身（音声は text・seconds・速さ・大きさの目印だけ。blobs は送るときに使う音声）
async function usSyncDoc(date){
  const audio = {}, blobs = {};
  for(const r of await usAudioRows(date).catch(() => [])){
    const v = r.value || {}; if(!(v.blob instanceof Blob)) continue;
    audio[r.key] = `${v.text || ''}|${v.seconds ?? ''}|${v.speed || ''}|${v.blob.size}`;
    blobs[r.key] = v;
  }
  return { doc: { state: JSON.parse(localStorage.getItem(US_STATE_KEY) || 'null'), video: JSON.parse(localStorage.getItem('ssgus_video') || 'null'), audio }, blobs };
}
// 版の番号が違っても、サーバーの中身がこの端末と同じなら「別の版」とは扱わない（2026-12-14。東証版の ssgSyncSameAsServer と同じ）。
// 同じなら、サーバーの版の番号をこの端末に写して true
async function usSyncSameAsServer(date){
  try{
    const r = await (await fetch(`/api/us-state?date=${date}`, { cache: 'no-store' })).json();
    if(!r.ok || !r.doc) return false;
    const { doc } = await usSyncDoc(date);
    const mine = JSON.stringify(doc);
    if(JSON.stringify(r.doc) !== mine) return false;
    usSyncSet({ date, rev: r.rev, audio: doc.audio, sig: await ssgHexStr(mine) });
    return true;
  }catch(e){ return false; }
}
// 知らせ（画面の上。読み込むかは人が決める。東証版の ssgSyncNotice と同じ形）
// 米国版のタブの中に出す（index.html の syncBannerShow。ほかのタブを開いているあいだは、米国版のボタンに ☁ の印だけ）
function usSyncNotice(msg, date){
  syncBannerShow('usSyncNotice', `<span>${autoEsc(msg)}</span><button class="btn-mini" onclick="usSyncNoticeHide();usSyncOpenBtn('${autoEsc(date)}')">読み込む</button><button class="btn-mini" onclick="usSyncNoticeHide()">このまま続ける</button>`);
}
function usSyncNoticeHide(){ syncBannerHide('usSyncNotice'); }
// 開いたとき・戻ってきたとき：サーバーにこの端末と違う版があれば知らせる（読み込みは手動）。違う版があれば true
async function usSyncCheckRemote(){
  const cur = usSyncDate(); if(!cur || usSyncOff || usSyncBusy) return false;
  const r = await (await fetch('/api/us-state', { cache: 'no-store' })).json();
  if(!r.ok) return false;
  const same = (r.days || []).find(d => d.date === cur); if(!same) return false;
  const sync = usSyncGet();
  if(same.rev === (sync.date === cur ? (sync.rev || 0) : 0) || await usSyncSameAsServer(cur)){ usSyncNoticeHide(); ssgMinePaint('us'); return false; }
  usSyncStatus(`☁ 自分のサーバー保存に ${cur} の別の版があります（${usSyncHm(same.updatedAt)}）。読み込むときは ⚙設定の一覧の「開く」`, 'error');
  usSyncNotice(`☁ 米国版：自分のサーバー保存に ${usDateJa(cur)} の作業があります（${usSyncHm(same.updatedAt)} 保存）。この端末の内容とは違います。`, cur);
  return true;
}
// 書き出しの前に、サーバーにこの端末と違う版が無いか確かめる（2026-12-14。東証版の ssgSyncBeforeExport と同じ）。
// OK＝読み込む（書き出しはしない）→ false。キャンセル・確かめられない＝このまま書き出す → true
async function usSyncBeforeExport(){
  const cur = usSyncDate(); if(!cur || usSyncOff || usSyncBusy) return true;
  let same = null;
  try{
    const r = await Promise.race([fetch('/api/us-state', { cache: 'no-store' }).then(x => x.json()), new Promise(res => setTimeout(() => res(null), 5000))]);
    if(!r || !r.ok) return true;
    same = (r.days || []).find(d => d.date === cur);
  }catch(e){ return true; }
  const sync = usSyncGet();
  if(!same || same.rev === (sync.date === cur ? (sync.rev || 0) : 0) || await usSyncSameAsServer(cur)) return true;
  if(!confirm(`米国版：サーバーに ${usDateJa(cur)} の別の版があります（${usSyncHm(same.updatedAt)} 保存）。この端末の内容とは違います。\nOK：そちらを読み込む（書き出しはしません。読み込んだあと、もう一度書き出してください）\nキャンセル：この端末の内容のまま書き出す`)) return true;
  usSyncNoticeHide();
  try{ await usSyncOpen(cur, false); }catch(e){ usSyncStatus('❌ ' + e.message, 'error'); }
  return false;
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
  ssgMineRefresh();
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
let usSyncTimersOn = false;
async function usSyncBoot(){
  // 20秒ごと・画面を裏に回したときにも保存する（変わっていなければ送らない。2026-12-14。東証版と同じ）
  if(!usSyncTimersOn && !(typeof SSG_NOSYNC!=='undefined' && SSG_NOSYNC)){
    usSyncTimersOn = true;
    setInterval(() => { if(document.visibilityState === 'visible' && usSyncDate() && !usSyncOff) usSyncPush(false); }, 20000);
    document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden' && usSyncDate() && !usSyncOff) usSyncPush(false); });
  }
  // URL に ?nosync を付けて開くと、サーバー保存を止める（東証版と同じ。この端末の内容をそのまま残す）
  if(typeof SSG_NOSYNC!=='undefined' && SSG_NOSYNC){ usSyncOff = '止めています（URL の ?nosync）'; usSyncStatus('☁ サーバー保存を止めています（URL の ?nosync）'); return; }
  try{
    const r = await (await fetch('/api/us-state', { cache: 'no-store' })).json();
    if(!r.ok){ usSyncOff = r.error || 'サーバー保存は使えません'; return; }
    usSettingsPush();   // まだサーバーに無い・変わった ⚙設定を送る
    const days = r.days || [];
    const cur = usSyncDate(), sync = usSyncGet();
    // 読み込みは手動（2026-11-16 すみぽん「手動で読み込むように」）。知らせるだけ
    if(!cur && days[0]) return usSyncStatus(`☁ 自分のサーバー保存に ${days[0].date} の作業があります。続きから作業するときは ⚙設定の一覧の「開く」`);
    const same = days.find(d => d.date === cur);
    if(same && await usSyncCheckRemote()) return;   // 違う版があれば知らせる（2026-12-14。東証版と同じ）
    if(cur && !same) usSyncKick();   // サーバーにまだ無い回は送っておく
  }catch(e){}
}

// ---------- ④SNS の画像投稿（2026-12-15 すみぽん「米国版にも画像投稿がほしい。東証版と同じイメージ」）----------
// 東証版の ④SNS の画像投稿（index.html の snsImgMake）と同じ作り：
// ・大きさは 4:5（1080×1350。初期値）か 3:4（1080×1440）。東証版と同じ選択（index.html の snsImgRatio）
// ・1枚目は縦サムネ（③動画の縦サムネの文言。左上に丸いラベル、右上に日付、下は「スワイプで詳細をみる」）
// ・そのあとに③動画のデータから、動画に入る場面（表紙は除く。動画の設定で外した場面も除く）を、描き終わった状態の画像（1080×1440）にする。
//   決算一覧が2ページのときは、1ページずつ別の画像にする。個別株ニュースと決算一覧が1枚に収まる量なら1枚にまとめる
// ・投稿文は場面ごとの台本（③で手で直した場面はその文）に見出しを付けてつなぐ（AI は使わない）。ハッシュタグは取り上げた銘柄で5つまで
let usImgOut = null;   // { date, files:[{name,blob,url,title}], caption, ttTitle }
const US_IMG_HEAD = { cover: '', index: '📊 米国主要株価指数', usOthers: '📈 その他の株価指数', usAssets: '💱 為替・国債・コモディティ', news: '📰 市場のニュース', usStocks: '🔎 個別株ニュース', usEarnings1: '📑 決算', summary: '📝 まとめ' };
function usImgStatus(msg, cls){ usStatus('usImgStatus', msg, cls); }
function usImgScenes(KV, saved, data, height){
  const st = KV.tse.ensureSettings(saved.settings || null, 'us'), u = data.us || {};
  const has = {
    index: () => (data.charts || []).length + (data.others || []).length > 0,
    usOthers: () => (u.others || []).length > 0, usJapan: () => (u.japan || []).length > 0,
    usAssets: () => (u.assets || []).length > 0, usStocks: () => (u.stocks || []).length > 0,
    usEarnings1: () => ((u.earnings || [])[0] || []).length > 0,
    news: () => (data.news || []).length > 0,
    summary: () => !!data.summary && (!!data.summary.feature || (data.summary.points || []).length > 0),
  };
  const out = [];
  for(const s of (st.scenes || [])){
    if(s.enabled === false || !has[s.id] || !has[s.id]()) continue;
    if(s.id === 'usEarnings1'){
      const pages = (u.earnings || []).filter(p => (p || []).length);
      pages.forEach((p, i) => out.push({ id: s.id, title: s.title + (pages.length > 1 ? `（${i + 1}/${pages.length}）` : ''), data: Object.assign({}, data, { us: Object.assign({}, u, { earnings: [p] }) }) }));
    } else out.push({ id: s.id, title: s.title, data });
  }
  // 個別株ニュースと決算一覧が1枚に収まる量なら、1枚にまとめる（2026-12-15 すみぽん。画像投稿だけ。動画は別の場面のまま）。
  // 収まるかは部品が決める（KessanViz.tse.usComboFits。決算が2ページのときはまとめない）
  const iS = out.findIndex(x => x.id === 'usStocks'), iE = out.findIndex(x => x.id === 'usEarnings1');
  if(iS >= 0 && iE >= 0 && out.filter(x => x.id === 'usEarnings1').length === 1 && KV.tse.usComboFits && KV.tse.usComboFits(data, { height })){
    out[iS] = { id: 'usStocks', title: '個別株・決算', data, spec: { kind: 'usCombo', data, title: '個別株・決算' } };
    out.splice(iE, 1);
  }
  return out;
}
function usImgStockTags(data, ids){
  const u = data.us || {}, on = id => !ids || ids.includes(id);
  const list = [...(on('usStocks') ? (u.stocks || []) : []), ...(on('usEarnings1') ? (u.earnings || []).flat() : [])];
  const tagName = typeof wkTagName === 'function' ? wkTagName : (n => String(n || '').replace(/[\s#&'.,()（）・]/g, ''));
  const seen = new Set(), out = [];
  for(const x of list){ const k = x && (x.symbol || x.name); const t = x && tagName(usJa(x.symbol) || usNoClass(x.name)); if(!t || seen.has(k)) continue; seen.add(k); out.push('#' + t); }
  return out;
}
function usImgCaption(data, saved, ids){
  const nar = (saved.settings && saved.settings.narration) || {};
  const [y, m, d] = data.date.split('-').map(Number);
  const wd = '日月火水木金土'[new Date(data.date + 'T00:00:00').getDay()];
  const L = [`📊 ${m}月${d}日（${wd}）米国マーケット振り返り`];
  for(const id of Object.keys(US_IMG_HEAD)){
    const n = nar[id]; if(!n) continue;
    const src = String(n.src || '').trim(), txt = String(n.text || '').trim();
    const edited = txt && src && txt !== usReading(src).trim() && txt !== src;   // ③で手で直した
    const t = (edited ? txt : (src || txt)).trim(); if(!t) continue;
    if(id !== 'cover') L.push('');
    if(US_IMG_HEAD[id]) L.push(US_IMG_HEAD[id]);
    L.push(t);
  }
  // ハッシュタグ：X投稿文の最後の行（# で始まる）。無ければ定型＋⚙設定のハッシュタグ
  const last = String(US.snsX || '').trim().split('\n').pop() || '';
  const base = last.trim().startsWith('#') ? last.trim() : usFixedTags('#米国株 #NYダウ #ナスダック #SP500 #株式投資');
  // 取り上げた銘柄（個別株・決算一覧。画像に入れた場面の分）を先に並べ、全部で5つまで（2026-12-15 すみぽん「銘柄名がほしい」「上限5。超えた分は書かない」）。
  // 銘柄が5つに足りないときだけ、X投稿文の最後の行のタグ（無ければ定型）で埋める（index.html の snsImgTags5）
  const tags = snsImgTags5(usImgStockTags(data, ids), base.split(/\s+/).filter(t => t.startsWith('#')), '');
  const half = typeof ssgHalfWidth === 'function' ? ssgHalfWidth : (x => x);
  const polish = typeof snsImgPolish === 'function' ? snsImgPolish : half;
  return usUnent(polish(L.join('\n'))) + '\n\n' + half(tags);
}
async function usImgThumb(date, key){
  const texts = usVThumbTexts(); if(!texts.some(Boolean)) return null;
  key = key || '34';
  const sz = VTHUMB_SIZES[key], [y, m, d] = date.split('-').map(Number);
  const box = document.getElementById('renderTarget'); if(!box) return null;
  box.innerHTML = slideVThumb(key, { n: 2, texts, pill: '画像で米国株振り返り', foot: 'スワイプで詳細をみる', date: `${y}.${m}.${d}` });
  await new Promise(r => setTimeout(r, 200));
  try{
    const c = await html2canvas(box.querySelector('.slide'), { width: sz.w, height: sz.h, scale: 1, useCORS: true, allowTaint: true, backgroundColor: '#000000', logging: false });
    try{ return await canvasPng(c); } finally{ c.width = c.height = 0; }
  }finally{ box.innerHTML = ''; }
}
async function usImgMake(btn){
  const saved = usVidLoad();
  if(!saved || !saved.data || !/^\d{4}-\d{2}-\d{2}$/.test(saved.data.date || '')){ usImgStatus('先に ③動画 で動画のデータを作ってください', 'error'); return; }
  btn.disabled = true;
  try{
    usImgStatus('動画の部品を読み込んでいます…');
    const KV = await vidLoadLib();
    const data = usSummaryFallback(Object.assign({}, saved.data, { thumbnail: null, thumbnail_portrait: null }));
    const key = typeof snsImgRatio === 'function' ? snsImgRatio() : '34', sz = VTHUMB_SIZES[key];   // 4:5（初期値）か 3:4。東証版の画像投稿と同じ選択
    const scenes = usImgScenes(KV, saved, data, sz.h);
    if(!scenes.length){ usImgStatus('画像にできる場面がありません', 'error'); return; }
    const promo = await ntImgScene(KV, saved, 'us'); if(promo) scenes.push(promo);   // 最後の「noteのご案内」（index.html）
    usImgStatus('サムネを作っています…');
    const run = typeof vidQueue === 'function' ? vidQueue : (fn => fn());
    const thumb = await run(() => usImgThumb(data.date, key));   // renderTarget を動画のサムネ作りと同時に使わない
    const blobs = await KV.tse.stills(scenes.map(s => s.spec || ({ kind: 'scene', scene: s.id, data: s.data })), { width: sz.w, height: sz.h, onProgress: (n, all) => usImgStatus(`画像を作っています… ${n}/${all}`) });
    const list = scenes.map((s, i) => ({ title: s.title, blob: blobs[i] }));
    if(thumb) list.unshift({ title: 'サムネ', blob: thumb });
    if(usImgOut) usImgOut.files.forEach(f => URL.revokeObjectURL(f.url));
    const ymd = data.date.replace(/-/g, ''), md = data.date.split('-').map(Number);
    usImgOut = { date: data.date,
      files: list.map((x, i) => ({ title: x.title, name: `usmarket_${ymd}_${String(i + 1).padStart(2, '0')}.png`, blob: x.blob, url: URL.createObjectURL(x.blob) })),
      caption: promo ? ntImgCaption(usImgCaption(data, saved, scenes.map(s => s.id)), 'us') : usImgCaption(data, saved, scenes.map(s => s.id)),
      ttTitle: `米国マーケット振り返り｜${data.headline ? data.headline + `（${md[1]}/${md[2]}）` : `${md[1]}/${md[2]}`}` };
    usImgRender();
    usImgStatus(`✅ ${list.length}枚できました（${key === '34' ? '3:4' : '4:5'}）` + (thumb ? '' : '（縦サムネの文言が空なので、サムネは入れていません）'), thumb ? 'ok' : '');
  }catch(e){ usImgStatus('❌ ' + e.message, 'error'); }
  finally{ btn.disabled = false; }
}
function usImgRender(){
  const el = document.getElementById('usImgResult'); if(!el || !usImgOut) return;
  const o = usImgOut, canShare = !!(navigator.canShare && window.File);
  el.innerHTML = `
    <div class="auto-row" style="margin-top:6px;"><span class="mut">${o.files.length}枚</span>
      <button class="btn-sm" onclick="usImgSave(this)" title="画像を1枚ずつのファイルで続けて保存（${autoEsc(o.files[0].name)} から）">⬇ まとめて保存</button>
      ${canShare ? `<button class="btn-mini" onclick="usImgShare(this)" title="画像を、ほかのアプリ（各 SNS）に渡す。投稿文はクリップボードにコピーしておくので、投稿画面に貼り付けてください">📤 共有</button>` : ''}
      <button class="btn-mini" onclick="usImgZip(this)" title="画像と投稿文を、1つの ZIP にまとめて保存">📦 ZIP</button>
    </div>
    <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;">${o.files.map(f => `<a href="${f.url}" target="_blank" title="${autoEsc(f.name)}（${autoEsc(f.title)}）" style="flex:none;"><img src="${f.url}" alt="${autoEsc(f.title)}" style="height:200px;border-radius:6px;border:1px solid var(--border);"></a>`).join('')}</div>
    <div class="auto-row" style="margin-top:4px;"><span class="mut">投稿文（Instagram・TikTok の説明文など）</span><span id="usImgCapN" class="mut">${o.caption.length}文字</span><button class="btn-mini" onclick="usCopy('usImgCap', this)">📋 コピー</button></div>
    <textarea id="usImgCap" oninput="document.getElementById('usImgCapN').textContent=this.value.length+'文字'" rows="6" style="resize:vertical;font-size:12px;margin-top:2px;">${autoEsc(o.caption)}</textarea>
    <div class="auto-row" style="margin-top:6px;"><span class="mut">TikTok タイトル</span><button class="btn-mini" onclick="usCopy('usImgTt', this)">📋 コピー</button></div>
    <input id="usImgTt" value="${autoEsc(o.ttTitle).replace(/"/g, '&quot;')}" style="width:100%;font-size:12px;background:var(--bg);border:1px solid var(--border);color:var(--text);padding:4px 6px;border-radius:5px;">`;
}
const usImgCapText = () => (document.getElementById('usImgCap') || {}).value ?? (usImgOut && usImgOut.caption) ?? '';
async function usImgSave(btn){
  if(!usImgOut) return;
  for(const f of usImgOut.files){ const a = document.createElement('a'); a.href = f.url; a.download = f.name; a.click(); await new Promise(r => setTimeout(r, 400)); }
  if(typeof autoFlash === 'function') autoFlash(btn);
}
async function usImgShare(btn){
  if(!usImgOut) return;
  const files = usImgOut.files.map(f => new File([f.blob], f.name, { type: 'image/png' }));
  try{ await navigator.clipboard.writeText(usImgCapText()); }catch(e){}
  try{
    if(!navigator.canShare({ files })) throw new Error('この端末では画像を共有できません（⬇ まとめて保存を使ってください）');
    await navigator.share({ files });
  }catch(e){ if(e.name !== 'AbortError') usImgStatus('❌ ' + e.message, 'error'); }
}
async function usImgZip(btn){
  if(!usImgOut) return;
  btn.disabled = true;
  try{
    const zip = new JSZip();
    for(const f of usImgOut.files) zip.file(f.name, f.blob);
    zip.file('投稿文.txt', usImgCapText());
    zip.file('TikTok.txt', `【タイトル】\n${(document.getElementById('usImgTt') || {}).value ?? usImgOut.ttTitle}\n\n【説明文】\n${usImgCapText()}\n`);
    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `usmarket_${usImgOut.date.replace(/-/g, '')}_images.zip`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }catch(e){ usImgStatus('❌ ' + e.message, 'error'); }
  finally{ btn.disabled = false; }
}

// 米国版のタブをまだ開いていないとき（2026-12-15 すみぽん「そもそも米国版も読み込み必要では？」）：
// 開いたときに少しして、この端末の米国版の回（対象日）がサーバーで別の版になっていないかだけ確かめ、米国版のボタンに ☁ の印を付ける。
// 案内（読み込む・このまま続ける）は、米国版のタブを開いたときに出す（usSyncBoot → usSyncCheckRemote）
async function usSyncPeek(){
  if(_usReady || (typeof SSG_NOSYNC !== 'undefined' && SSG_NOSYNC)) return;
  let date = '';
  try{ const o = JSON.parse(localStorage.getItem(US_STATE_KEY) || 'null'); date = (o && o.data && o.data.targetDate) || ''; }catch(e){}
  if(!date) return;
  try{
    const r = await (await fetch('/api/us-state', { cache: 'no-store' })).json();
    if(!r.ok || _usReady) return;
    const same = (r.days || []).find(d => d.date === date); if(!same) return;
    const sync = usSyncGet();
    if(same.rev === (sync.date === date ? (sync.rev || 0) : 0)) return;
    const btn = document.getElementById('tabBtnUs');
    if(btn && !btn.querySelector('.sync-mark')) btn.insertAdjacentHTML('beforeend', '<span class="sync-mark" title="米国版：サーバー保存にこの端末と違う版があります（米国版のタブを開くと案内が出ます）" style="margin-left:3px;">☁</span>');
  }catch(e){}
}
setTimeout(() => { usSyncPeek(); }, 6000);
