const VERSION = 11; // ta sama liczba co w nazwie pamięci w sw.js
// Dziennik treningowy. Dane żyją w telefonie (IndexedDB) i synchronizują się z serwerem, gdy jest dostępny.
// Dwa języki: każdy tekst stoi w kodzie po polsku i po angielsku obok siebie, tr() wybiera jeden
const savedLang = () => { try { return localStorage.getItem('dad-lang'); } catch { return null; } };
const LANG = /^(pl|en)$/.test(savedLang()) ? savedLang() : /^pl/i.test(navigator.language) ? 'pl' : 'en', EN = LANG === 'en';
const tr = (pl, en) => EN ? en : pl;
document.documentElement.lang = LANG;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f = (n, d = 2) => n == null ? '–' : (+(+n).toFixed(d)).toString().replace('.', EN ? '.' : ',');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const iso = (d = new Date()) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const day = s => new Date(s + 'T12:00');
const addDays = (s, n) => { const d = day(s); d.setDate(d.getDate() + n); return iso(d); };
const fmt = (s, o = { day: 'numeric', month: 'short' }) => day(s).toLocaleDateString(EN ? 'en-GB' : 'pl-PL', o);
const mmss = s => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const monday = s => addDays(s, -((day(s).getDay() + 6) % 7));
const clone = o => JSON.parse(JSON.stringify(o));
const link = u => /^https?:\/\//.test(u || '') ? u : null;
const parse = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
// formy: 1, 2–4, 5+, a po angielsku liczba pojedyncza i mnoga
const plural = (n, a, b, c, one, many) => EN ? (n === 1 ? one : many) : n === 1 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c;

/* ---------- dane ---------- */
const docs = new Map();
let idb, since = 0, online = true, refused = '', authed = true, syncing = false, syncTimer;
const connect = () => new Promise((ok, no) => {
  const r = indexedDB.open('treningi', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
  r.onsuccess = () => { idb = r.result; ok(); }; r.onerror = () => no(r.error);
});
const once = (mode, fn) => new Promise((ok, no) => { const t = idb.transaction(['docs', 'meta'], mode); const r = fn(t); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); });
// iOS potrafi zerwać połączenie z bazą, gdy aplikacja leży w tle. Wtedy łączymy się od nowa i zapisujemy jeszcze raz
const tx = (mode, fn) => once(mode, fn).catch(async () => { await connect(); return once(mode, fn); });
async function openDb() {
  await connect();
  for (const d of await tx('readonly', t => t.objectStore('docs').getAll())) docs.set(d.id, d);
  since = await tx('readonly', t => t.objectStore('meta').get('since')) || 0;
}
const keep = d => tx('readwrite', t => t.objectStore('docs').put(d)).catch(() => toast(tr('Brak miejsca w telefonie, wpis może się nie zapisać.', 'Your phone is out of space, this entry may not be saved.')));
function save(id, kind, data, deleted = false) {
  const d = { id, kind, data, deleted, dirty: 1, updated: Math.max(Date.now(), (docs.get(id)?.updated || 0) + 1) };
  docs.set(id, d); keep(d);
  clearTimeout(syncTimer); syncTimer = setTimeout(sync, 1200);
}
const of = kind => [...docs.values()].filter(d => d.kind === kind && !d.deleted);
const get = id => { const d = docs.get(id); return d && !d.deleted ? d.data : null; };
const dirty = () => [...docs.values()].filter(d => d.dirty);
const settings = () => ({ rope: { sets: 4, sec: 45, rest: 45 }, bar: 20, dbStep: 2.5, gymMet: 3.5, week: {}, ...get('settings') });
const setSettings = p => save('settings', 'settings', { ...settings(), ...p });

async function api(path, opt = {}) {
  const r = await fetch('/api/' + path, { ...opt, headers: { 'X-Dziennik': '1', 'X-Lang': LANG, ...(opt.headers || {}) }, signal: AbortSignal.timeout(opt.ms || 8000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.detail || tr('Serwer nie odpowiedział poprawnie.', 'The server sent an unexpected answer.')), { status: r.status });
  return j;
}
const post = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b), headers: { 'Content-Type': 'application/json' } });
async function sync() {
  if (syncing) return; syncing = true;
  let changed = false, more = false;
  try {
    const out = dirty().slice(0, 300);
    const from = since, r = await post('sync', { since, changes: out.map(({ id, kind, updated, deleted, data }) => ({ id, kind, updated, deleted, data })) });
    for (const o of out) { const cur = docs.get(o.id); if (cur.updated === o.updated) { delete cur.dirty; keep(cur); } }
    for (const d of r.docs) { const cur = docs.get(d.id); if (!cur || d.updated > cur.updated) { docs.set(d.id, d); keep(d); changed = true; } }
    // serwer zna mniej niż telefon (nowa baza albo stara kopia): telefon oddaje mu wszystko, co ma
    if (r.rev < from) { for (const d of docs.values()) { d.dirty = 1; keep(d); } since = 0; } else since = r.rev;
    refused = ''; await tx('readwrite', t => { t.objectStore('meta').put(since, 'since'); });
    online = authed = true; more = dirty().length > 0;
  } catch (e) { if (e.status === 401) { authed = false; loginView(); } else if (e.status) refused = e.message; online = !!e.status; }
  syncing = false;
  if (more) sync();
  if (changed && authed && $('#sheet').hidden) render(); else syncLabel();
}
function syncLabel() { const e = $('#sync'); if (!e) return; const n = dirty().length; e.textContent = online ? (n ? refused ? tr(`W telefonie bezpieczne, na komputer nie weszło: ${refused}`, `Safe on your phone, but the computer refused it: ${refused}`) : tr('Zapisuję…', 'Saving…') : tr('Zsynchronizowane', 'Synced')) : n ? tr(`Offline, w telefonie czeka ${n} ${plural(n, 'zmiana', 'zmiany', 'zmian')}`, `Offline, ${n} ${n === 1 ? 'change' : 'changes'} waiting on your phone`) : tr('Offline, wszystko zapisane', 'Offline, everything is saved'); }

/* ---------- logika treningu ---------- */
const key = n => n.toLowerCase().replace(/[^a-z0-9ąćęłńóśźż]+/g, ' ').trim();
const plan = () => get(settings().activePlan);
const weekNo = () => settings().week[settings().activePlan] || 1;
const sessions = () => of('session').map(d => ({ id: d.id, ...d.data }));
const finished = () => sessions().filter(s => s.end).sort((a, b) => a.start - b.start);
const active = () => sessions().find(s => !s.end);
const weights = () => of('weight').map(d => ({ id: d.id, ...d.data })).sort((a, b) => a.date < b.date ? -1 : 1);
const kgOn = date => { const w = weights(); return (w.filter(x => x.date <= date).at(-1) || w[0])?.kg || 80; };
const doneInWeek = () => finished().filter(s => s.planId === settings().activePlan && s.week === weekNo()).map(s => s.wn);
const nextWorkout = () => { const p = plan(), d = doneInWeek(); return p?.workouts.find(w => !d.includes(w.n)) || p?.workouts[0]; };
const weeksOf = p => Math.max(...p.workouts.flatMap(w => w.exercises.map(e => e.weeks.length)));
const wkOf = (e, w) => e.weeks[Math.min(w, e.weeks.length) - 1];
const target = (t, e) => `${t.sets} × ${t.lo === t.hi ? t.lo : `${t.lo}–${t.hi}`}${e.type === 'time' ? ' s' : ''}`;
const STEP = { bb: 2.5, kb: 4, bw: 2.5, other: 2.5 };
// Następny ciężar w górę albo w dół. Hantle trafiają w te, które stoją na stojaku (skok z ustawień)
function bump(w, equip, d) {
  if (equip !== 'db') return Math.max(0, +(w + STEP[equip] * d).toFixed(2));
  const q = settings().dbStep; return Math.max(0, +((d > 0 ? Math.floor(w / q + 1e-6) + 1 : Math.ceil(w / q - 1e-6) - 1) * q).toFixed(2));
}
const UNIT = { bb: tr('kg z gryfem', 'kg with bar'), db: tr('kg na hantel', 'kg per dumbbell'), kb: 'kg', bw: tr('kg dodatkowo', 'kg added'), other: 'kg' };

function logs(name, skipId) {
  const k = key(name), out = [];
  for (const h of of('history')) if (key(h.data.name) === k) out.push({ date: h.data.date, sets: h.data.sets, old: h.data.sheet });
  for (const s of finished()) if (s.id !== skipId) for (const e of s.ex) if (key(e.name) === k) {
    const sets = e.sets.filter(x => x.done); if (sets.length) out.push({ date: s.date, sets, rpe: e.rpe, type: e.type, n: e.t.sets });
  }
  return out.sort((a, b) => a.date < b.date ? -1 : 1);
}
const setTxt = (x, type) => type === 'time' || x.s ? `${x.w ? f(x.w) + ' kg · ' : ''}${x.s || x.r} s` : x.r == null ? `${f(x.w)} kg` : x.w ? `${f(x.w)}×${x.r}` : tr(`${x.r} powt.`, `${x.r} reps`);
function buildEx(e, week, sid) {
  const t = wkOf(e, week), l = logs(e.name, sid).filter(x => !x.old || (Date.now() - day(x.date)) / 864e5 < 200).at(-1);
  const sets = Array.from({ length: t.sets }, (_, i) => {
    const p = l && (l.sets[i] || l.sets.at(-1)), r = p?.r ?? p?.s;
    return { w: p?.w || 0, r: Math.min(t.hi, Math.max(t.lo, r || t.lo)) };
  });
  return { id: e.id, name: e.name, type: e.type, equip: e.equip, note: e.note, url: e.url, t, sets };
}
// Podpowiedź na podstawie ostatniego razu. RPE 9–10 znaczy: zostań przy tym samym
function suggestion(e, sid) {
  const l = logs(e.name, sid).filter(x => !x.old).at(-1);
  if (!l || l.sets.length < l.n || l.rpe > 8) return null;
  const W = l.sets.map(x => x.w || 0), top = Math.max(...W), n = W.filter(w => w === top).length;
  // Lżejsza seria: najwyższy ciężar jeszcze nie jest opanowany, więc cel to jedna seria więcej na nim, a nie dokładanie
  if (e.type !== 'time' && n < W.length) {
    const below = Math.max(...W.filter(w => w < top)), at = W.indexOf(below);
    if (at >= e.sets.length || !l.sets.every(x => x.r >= (x.w === top ? e.t.lo : e.t.hi))) return null;
    return { text: tr(`Ostatnio ${n} z ${W.length} serii przy ${f(top)} kg.`, `Last time ${n} of ${W.length} sets at ${f(top)} kg.`), w: top, at, label: tr(`${f(top)} kg też w serii ${at + 1}`, `${f(top)} kg in set ${at + 1} too`) };
  }
  if (!l.sets.every(x => x.r >= e.t.hi)) return null;
  if (e.type === 'time') return { text: tr(`Ostatnio wszystkie serie po ${e.t.hi} s lub dłużej.`, `Last time every set was ${e.t.hi} s or longer.`), r: 5, label: '+5 s' };
  if (!top) return { text: tr('Ostatnio komplet na górze zakresu.', 'Last time all sets at the top of the range.'), r: 1, label: tr('+1 powt.', '+1 rep') };
  const w = bump(top, e.equip, 1);
  return { text: tr(`Ostatnio komplet ${l.sets.length}×${e.t.hi} przy ${f(top)} kg.`, `Last time all ${l.sets.length}×${e.t.hi} at ${f(top)} kg.`), w, label: tr(`Weź ${f(w)} kg`, `Take ${f(w)} kg`) };
}
// Skakanka: +5 s po dwóch pełnych treningach, a od 60 s dodatkowa runda i powrót do 45 s
function ropeNext() {
  const r = settings().rope, l = finished().filter(s => s.rope?.sets.some(x => x)).slice(-2);
  if (l.length < 2 || !l.every(s => s.rope.t.sets === r.sets && s.rope.t.sec === r.sec && s.rope.sets.filter(x => x >= r.sec).length >= r.sets)) return null;
  return r.sec < 60 ? { ...r, sec: Math.min(60, r.sec + 5) } : { ...r, sets: r.sets + 1, sec: 45 };
}
// Kalorie aktywne = (MET − 1) × masa ciała × godziny. MET: 2024 Adult Compendium of Physical Activities
const ACT = { lekko: [5.3, tr('Technika', 'Technique')], srednio: [7.5, tr('Mieszany', 'Mixed')], mocno: [10.3, tr('Mocne sparingi', 'Hard sparring')] };
const kcal = (met, min, kg) => Math.max(0, Math.round((met - 1) * kg * min / 60));
const ropeSec = s => (s.rope?.sets || []).reduce((a, b) => a + (b || 0), 0);
const kcalSession = (s, min) => ({ kcal: kcal(settings().gymMet, Math.max(0, min - ropeSec(s) / 60), kgOn(s.date)), kcalRope: kcal(11.8, ropeSec(s) / 60, kgOn(s.date)) });
const sumK = s => (s.kcal || 0) + (s.kcalRope || 0);
const allActs = () => of('activity').map(d => ({ id: d.id, ...d.data }));
const acts = () => allActs().filter(a => a.min), running = () => allActs().find(a => !a.min);
const hhmm = t => new Date(t).toTimeString().slice(0, 5);
const NAME = { bjj: 'BJJ', boks: tr('Boks', 'Boxing'), inne: tr('Inne', 'Other') };
// Te nazwy są zapisane w treningach po polsku, więc w danych zostają, a tłumaczy je dopiero ekran
const STORED = { 'Skakanka': 'Jump rope', 'Boks': 'Boxing', 'Interwały': 'Intervals', 'Wiosła': 'Rower', 'na stronę': 'per side' };
const shown = v => EN ? STORED[v] || v : Object.keys(STORED).find(k => STORED[k] === v) || v;
function weekTotals(mon) {
  const end = addDays(mon, 6), inW = x => x.date >= mon && x.date <= end, t = { gym: 0, bjj: 0, rope: 0 };
  finished().filter(inW).forEach(s => { t.gym += s.kcal || 0; t.rope += s.kcalRope || 0; });
  acts().filter(inW).forEach(a => { t.bjj += a.kcal || 0; t.rope += a.kcalRope || 0; });
  return t;
}

/* ---------- widoki ---------- */
let tab = 'dzis', sid = null, step = 0, setI = 0, rest = null, run = null, iv = null, focusEx = null, sheetSave = null, lastDone = 0, choice = null, planW = null, after = null, page = null, sw = null, swTap = 0;
const TABS = { dzis: tr('Dziś', 'Today'), chata: tr('Chata', 'Cabin'), postep: tr('Postępy', 'Progress'), plan: 'Plan' };
// Barwa oznacza rodzaj treningu; LIGHT to te same rodzaje na czarnym tle
const INK = { gym: '#141a15', bjj: '#47573a', boks: '#6d3322', inne: '#5f665a' }, LIGHT = { gym: '#141a15', bjj: '#6f8759', boks: '#a4523a', inne: '#a9b1a4' };
const EYE = '#e59d1c', ON = '#e6e8df', MASS = { bjj: 'moss', boks: 'rust', inne: 'ash' };
// Karb: ukośne nacięcie, znak zrobionej serii, tygodnia i treningu
const karb = (c = 'currentColor') => `<svg class="karb" width="12" height="26" viewBox="0 0 12 26" aria-hidden="true"><path d="M0 0H12V26L0 20Z" fill="${c}"/></svg>`;
const MARK = [['M0 0H200V200H0Z', '#b5b9ad'], ['M112.0 -2.0L200.0 -2.0L200.0 26.0L120.0 26.0Z', '#141a15'], ['M124.0 32.0L200.0 32.0L200.0 60.0L132.0 60.0Z', '#47573a'], ['M115.0 66.0L200.0 66.0L200.0 94.0L123.0 94.0Z', '#141a15'], ['M126.0 100.0L200.0 100.0L200.0 128.0L134.0 128.0Z', '#6d3322'], ['M117.0 134.0L200.0 134.0L200.0 162.0L125.0 162.0Z', '#141a15'], ['M122.0 168.0L200.0 168.0L200.0 196.0L130.0 196.0Z', '#141a15'], ['M91.2 44.1L72.8 44.1L70.1 223.6L93.9 223.6Z', '#b5b9ad'], ['M108.4 54.6L66.2 54.6Q42.4 52.0 21.3 30.9Q0.2 73.1 21.3 118.0Q42.4 96.9 66.2 94.2L108.4 94.2Z', '#b5b9ad'], ['M91.2 44.1L72.8 44.1L70.1 223.6L93.9 223.6Z', '#141a15'], ['M108.4 54.6L66.2 54.6Q42.4 52.0 21.3 30.9Q0.2 73.1 21.3 118.0Q42.4 96.9 66.2 94.2L108.4 94.2Z', '#e59d1c']];
const wnm = n => esc(String(n).replace(/^(workout|trening)(?= ?\d)/i, tr('Trening', 'Workout')));
const nameOf = x => esc(x.iv ? shown(x.iv.name) : NAME[x.type] || NAME.inne);
// Filmy: iPhone dostaje adres youtube://, który otwiera aplikację YouTube, reszta zwykły link
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
const ytId = u => (/^https?:\/\/(?:www\.|m\.)?(?:youtu\.be\/|youtube\.com\/(?:shorts\/|embed\/|live\/|watch\?(?:[^#]*&)?v=))([\w-]{11})/.exec(u || '') || [])[1];
const filmAttr = u => { const id = IOS && ytId(u); return id ? `href="youtube://www.youtube.com/watch?v=${id}" data-film="${esc(u)}"` : `href="${esc(u)}" target="_blank" rel="noopener"`; };
const PLAY = `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 0L12 6L1 12Z" fill="currentColor"/></svg>`;
const film = (u, name) => link(u) ? `<a class="film" ${filmAttr(u)} aria-label="${tr('Film:', 'Video:')} ${esc(name)}"><i>${PLAY}</i></a>` : '';
function render() {
  if (!authed) return;
  if (sw && (sw.sid !== sid || sw.step !== step || sw.set !== setI)) sw = null;
  const s = sid && get(sid), over = !s && !iv && page, done = !s && !iv && !page && after, full = !!s || !!iv || !!over || !!done;
  $('#tabs').hidden = full;
  $('#tabs').innerHTML = Object.entries(TABS).map(([k, v]) => { const on = k === tab || k === 'postep' && tab === 'historia'; return `<button data-a="tab" data-v="${k}" class="${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}>${v}</button>`; }).join('');
  $('#view').className = full ? 'full' : '';
  $('#view').innerHTML = s ? sessionView(s) : iv ? ivView() : over ? (page === 'share' ? shareView() : toolsView()) : done ? (after.show ? newToolView() : doneView()) : { dzis: homeView, chata: cabinView, postep: progressView, historia: historyView, plan: planView }[tab]();
  restBar(); syncLabel(); tick(); drawClock(true); drawSw(); drawPart(); if (over === 'share') drawCard(); if (tab === 'plan' && !full) showVersion();
}
// Zasady na każdy dzień, własne zdania aplikacji
const SAY = EN ? ['Keep your word, including the one you gave yourself.', 'Strength is there to shield someone.', 'Calm is training too.', 'Do the right thing when nobody is watching.', 'A child learns from what you do.', 'Be hard on yourself and gentle with your people.', 'Own the mistake before anyone asks.', 'A forest grows slowly and never stops.', 'Presence first, results second.', 'Say less, deliver more.', 'Rest is part of the road.', 'A small step in the right direction is enough.', 'Stand straight when the wind blows.', 'Come home with patience to spare.'] : ['Dotrzymaj słowa, także tego danego sobie.', 'Siła jest po to, żeby kogoś osłonić.', 'Spokój to też trening.', 'Rób to, co słuszne, gdy nikt nie patrzy.', 'Dziecko uczy się z tego, co robisz.', 'Bądź twardy dla siebie, łagodny dla bliskich.', 'Przyznaj się do błędu, zanim ktoś zapyta.', 'Las rośnie powoli i nie przestaje.', 'Najpierw obecność, potem wynik.', 'Mów mniej, dowoź więcej.', 'Odpoczynek jest częścią drogi.', 'Mały krok we właściwą stronę wystarczy.', 'Stój prosto, gdy wieje.', 'Wróć do domu z zapasem cierpliwości.'];
// Chata: każdy trening (siłownia, BJJ, boks, inne) dokłada jeden z 32 elementów. Przerwa niczego nie zabiera.
const STAGES = EN ? [[4, 'Foundation', 'to the foundation'], [20, 'Walls', 'to full walls'], [24, 'Gable', 'to the gable'], [30, 'Roof', 'to the roof'], [31, 'Door', 'to the door'], [32, 'Chimney', 'to the chimney']]
  : [[4, 'Fundament', 'do fundamentu'], [20, 'Ściany', 'do pełnych ścian'], [24, 'Szczyt', 'do szczytu'], [30, 'Dach', 'do dachu'], [31, 'Drzwi', 'do drzwi'], [32, 'Komin', 'do komina']], LOGS = 32;
const all = () => [...finished().map(s => ({ type: 'gym', date: s.date, start: s.start })), ...acts()].sort((a, b) => a.date === b.date ? (a.start || 0) - (b.start || 0) : a.date < b.date ? -1 : 1);
// ile elementów stoi w bieżącej chacie; pełna chata zostaje na ekranie do następnego treningu
const built = n => n && n % LOGS === 0 ? LOGS : n % LOGS;
const treningow = n => plural(n, 'trening', 'treningi', 'treningów', 'workout', 'workouts');
function goal(n) {
  const b = built(n); if (b === LOGS) return tr('chata stoi', 'cabin complete');
  const st = STAGES.find(x => x[0] > b); return `${st[0] - b} ${st[2]}`;
}
const SHAPES = (() => {
  const E = [], P = (s, t) => [195 + s * (181 * t + 2), 42 + t * 116];
  for (let i = 0; i < 4; i++) E.push([[58 + i * 76, 292], [104 + i * 76, 292], [104 + i * 76, 312], [58 + i * 76, 312]]);
  for (let r = 0; r < 8; r++) { const y = 292 - (r + 1) * 18, o = r % 2 ? 16 : 4; E.push([[56 - o, y], [163, y], [163, y + 16], [60 - o, y + 16]], [[227, y], [330 + o, y], [334 + o, y + 16], [227, y + 16]]); }
  [122, 90, 58, 26].forEach((h, r) => { const y = 128 - r * 18; E.push([[205 - h, y], [185 + h, y], [203 + h, y + 16], [187 - h, y + 16]]); });
  for (let j = 0; j < 3; j++) for (const s of [-1, 1]) { const a = P(s, 1 - j / 3), c = P(s, 1 - (j + 1) / 3), x = a[0] - s * 2.55, y = a[1] - 1.5; E.push([[x, y], c, [c[0], c[1] - 18], [x, y - 18]]); }
  E.push([[168, 152], [222, 152], [222, 292], [168, 292]], [[262, 20], [288, 20], [288, 66], [262, 50]]);
  return E.map(p => 'M' + p.map(q => q.map(v => v.toFixed(1)).join(' ')).join('L') + 'Z');
})();
/* ---------- narzędzia: nagrody za jakość, raz zdobyte zostają na zawsze ---------- */
// Liczone z zapisanych treningów, więc dawne też się zaliczają. Data zdobycia trafia do ustawień (tools).
function stats() {
  const S = finished(), A = acts(), best = new Map(), o = { n: S.length + A.length, full: 0, weeks: 0, mat: A.filter(a => a.type === 'bjj' || a.type === 'boks').length, rec: 0, rope: A.filter(a => a.iv?.rope && a.iv.sets.every(x => x >= a.iv.w)).length, kg: 0, done: 0, plan: 0 };
  const log = [], weeks = new Map();
  for (const h of of('history')) log.push({ k: key(h.data.name), at: h.data.date, start: 0, sets: h.data.sets, old: 1 });
  for (const s of S) {
    if (s.ex.length && s.ex.every(exDone)) o.full++;
    if (s.rope?.sets.length && s.rope.sets.every(x => x >= s.rope.t.sec)) o.rope++;
    const w = s.planId + '|' + s.week; weeks.set(w, (weeks.get(w) || new Set()).add(s.wn));
    for (const e of s.ex) {
      const sets = e.sets.filter(x => x.done), time = e.type === 'time'; o.plan += e.t.sets; o.done += Math.min(sets.length, e.t.sets);
      if (sets.length) log.push({ k: key(e.name), at: s.date, start: s.start, sets, time });
      // „kg na hantel” to ciężar jednej ręki, a pracują dwie
      if (!time) for (const x of sets) o.kg += (x.w || 0) * x.r * (e.equip === 'db' ? 2 : 1);
    }
  }
  for (const [w, set] of weeks) { const p = get(w.slice(0, w.lastIndexOf('|'))); if (p?.workouts.length && p.workouts.every(x => set.has(x.n))) o.weeks++; }
  // rekord: wynik lepszy niż wszystkie wcześniejsze, także te z Excela; pierwszy wynik jest tylko punktem odniesienia
  const loaded = new Set(log.filter(l => !l.time && l.sets.some(x => x.w)).map(l => l.k));
  log.sort((a, b) => a.at === b.at ? a.start - b.start : a.at < b.at ? -1 : 1);
  for (const l of log) { const v = Math.max(...l.sets.map(x => loaded.has(l.k) && !l.time ? x.w || 0 : x.r || x.s || 0)), m = best.get(l.k); if (!l.old && m != null && v > m) o.rec++; best.set(l.k, Math.max(m ?? 0, v)); }
  return o;
}
const TOOLS = [
  { id: 'siekiera', name: tr('Siekiera', 'Axe'), of: 'n', need: 1, how: tr('Pierwszy trening', 'First workout'), left: tr('treningu', 'workout'), gives: tr('Stos drewna', 'Woodpile'), now: tr('Do chaty dochodzi stos drewna.', 'The cabin gets a woodpile.'), d: 'M47 22L56 20L63 97L52 99ZM36 17L90 4L97 50L58 37L38 39Z' },
  { id: 'pila', name: tr('Piła', 'Saw'), of: 'full', need: 10, how: tr('10 treningów z kompletem serii', '10 workouts with every set done'), left: tr('treningów z kompletem serii', 'workouts with every set done'), gives: tr('Okno', 'Window'), now: tr('Do chaty dochodzi okno.', 'The cabin gets a window.'), d: 'M2 40L74 24V62L68 54L62 61L56 53L50 60L44 52L38 58L32 50L26 56L20 48L14 53L2 47ZM77 18L99 15V68L77 70ZM84 32V56L92 55V31Z' },
  { id: 'poziomica', name: tr('Poziomica', 'Level'), of: 'weeks', need: 2, how: tr('2 pełne tygodnie planu', '2 full weeks of the plan'), left: tr('pełnych tygodni planu', 'full weeks of the plan'), gives: tr('Schody', 'Steps'), now: tr('Do chaty dochodzą schody.', 'The cabin gets steps.'), d: 'M1 40L99 34V62L1 68ZM36 46V58L64 56V44ZM47 48L54 47V54L47 55Z' },
  { id: 'lina', name: tr('Lina', 'Rope'), of: 'mat', need: 10, how: tr('10 treningów BJJ lub boksu', '10 BJJ or boxing sessions'), left: tr('treningów BJJ lub boksu', 'BJJ or boxing sessions'), gives: tr('Chorągiewka na szczycie', 'Flag on the gable'), now: tr('Na szczycie staje chorągiewka.', 'A flag goes up on the gable.'), d: 'M30 8L66 4L92 28L94 62L70 88L34 90L8 66L6 30ZM35 22L20 36L21 60L39 76L65 74L80 57L79 35L61 19ZM39 32L57 29L69 40L70 53L61 64L43 66L31 55L30 41ZM42 42L40 51L46 56L56 55L60 49L59 43L54 39ZM66 84L98 92L96 99L58 92Z' },
  { id: 'mlotek', name: tr('Młotek', 'Hammer'), of: 'rec', need: 10, how: tr('10 rekordów', '10 records'), left: tr('rekordów', 'records'), gives: tr('Okiennice', 'Shutters'), now: tr('Do chaty dochodzą okiennice.', 'The cabin gets shutters.'), d: 'M8 14L70 10L96 32L88 38L70 36L58 36.4L61 99L48 99L47 36.7L8 38Z' },
  { id: 'strug', name: tr('Strug', 'Hand plane'), of: 'rope', need: 12, how: tr('12 pełnych skakanek', '12 full jump rope sessions'), left: tr('pełnych skakanek', 'full jump rope sessions'), gives: tr('Ławka', 'Bench'), now: tr('Przed chatą staje ławka.', 'A bench appears in front of the cabin.'), d: 'M2 54H98V78H2ZM42 51L56 14L68 17L58 51ZM12 51L16 32L30 32L33 51ZM74 51L79 26L93 29L90 51Z' },
];
const owned = (s = stats()) => { const kept = settings().tools || {}; return TOOLS.filter(t => kept[t.id] || s[t.of] >= t.need).map(t => t.id); };
function keepTools() { const have = owned(), kept = settings().tools || {}; if (have.some(id => !kept[id])) setSettings({ tools: { ...Object.fromEntries(have.map(id => [id, iso()])), ...kept } }); }
// zapisuje trening i zwraca narzędzia zdobyte właśnie nim
function earn(fn) { const had = owned(); fn(); keepTools(); return owned().filter(id => !had.includes(id)); }
const toolSvg = (t, size, c, line) => `<svg width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true"><path d="${t.d}" fill-rule="evenodd" ${line ? `fill="none" stroke="${c}" stroke-width="${(160 / size).toFixed(1)}"` : `fill="${c}"`}/></svg>`;
// Elementy od narzędzi. at: od ilu bali mają na czym stać; bez tego czekają jako obrys
const EXTRA = {
  siekiera: { at: 0, d: [['M2 312L6 298H17L15 312ZM18 312L20 298H31L29 312ZM10 296L13 283H24L22 296Z', '#141a15']] },
  pila: { at: 16, wait: tr('czeka na ściany', 'waiting for the walls'), line: 'M258 194H304V240H258Z', d: [['M258 194H304V240H258Z', '#b5b9ad'], ['M258 194H304V240H258ZM262 198V215H279V198ZM283 198V215H300V198ZM262 219V236H279V219ZM283 219V236H300V219Z', '#141a15']] },
  poziomica: { at: 4, wait: tr('czekają na fundament', 'waiting for the foundation'), d: [['M172 294H218V299H172ZM166 300H224V305H166ZM160 306H230V312H160Z', '#5f665a']] },
  lina: { at: 24, wait: tr('czeka na szczyt', 'waiting for the gable'), d: [['M193 2H196V42H193ZM196 3L228 9L196 19Z', '#6d3322']] },
  mlotek: { at: 16, on: 'pila', wait: tr('czekają na okno', 'waiting for the window'), d: [['M239 192L255 194V240L239 242ZM307 194L323 192V242L307 240Z', '#47573a']] },
  strug: { at: 0, d: [['M350 286H388V291H350ZM354 292H359V312H354ZM379 292H384V312H379Z', '#6d3322']] },
};
const stands = (id, b, have) => { const x = EXTRA[id]; return have.includes(id) && b >= x.at && (!x.on || have.includes(x.on)); };
// Cała chata jako lista kształtów: tak samo rysuje ją ekran i obrazek do udostępnienia
function cabinParts(list, have, { drop, fresh } = {}) {
  const b = built(list.length), base = list.length - b, o = [], ink = '#141a15';
  SHAPES.forEach((d, i) => { if (i >= b) o.push({ d, line: ink, op: i === b ? .75 : .3 }); });
  SHAPES.forEach((d, i) => { if (i < b) o.push(drop && i === b - 1 ? { d, fill: EYE, cls: 'fall' } : { d, fill: INK[list[base + i].type] || INK.inne }); });
  for (const t of TOOLS) { const x = EXTRA[t.id], wall = t.id === 'pila' || t.id === 'mlotek';
    if (stands(t.id, b, have)) x.d.forEach(([d, c]) => o.push({ d, fill: t.id === fresh && c !== '#b5b9ad' ? EYE : c }));
    else o.push({ d: x.line || x.d[0][0], line: wall && b >= 16 ? ON : ink, op: wall && b >= 16 ? .5 : .35, dash: wall }); }
  o.push({ d: 'M0 312H390V330H0Z', fill: ink }); return o;
}
const cabin = (list, have, opt) => `<svg class="cab" viewBox="0 0 390 330" role="img" aria-label="${tr(`Chata z bali: ${built(list.length)} z ${LOGS} elementów na miejscu`, `Log cabin: ${built(list.length)} of ${LOGS} pieces in place`)}${have.length ? `, ${tr('narzędzia', 'tools')}: ${TOOLS.filter(t => have.includes(t.id)).map(t => t.name).join(', ')}` : ''}">${cabinParts(list, have, opt).map(p => `<path d="${p.d}" fill-rule="evenodd" ${p.cls ? `class="${p.cls}"` : ''} ${p.fill ? `fill="${p.fill}"` : `fill="none" stroke="${p.line}" stroke-opacity="${p.op}" ${p.dash ? 'stroke-dasharray="3 3"' : ''}`}/>`).join('')}</svg>`;
function cabinView() {
  const l = all(), n = l.length, b = built(n), base = n - b, mon = iso().slice(0, 7), m = l.filter(x => x.date.startsWith(mon)).length, whole = Math.floor(n / LOGS), cnt = k => l.filter(x => x.type === k).length;
  const st = STAGES.find(x => x[0] > b), from = st && (STAGES[STAGES.indexOf(st) - 1]?.[0] || 0), S = stats(), have = owned(S), next = TOOLS.filter(t => !have.includes(t.id)).sort((x, y) => S[y.of] / y.need - S[x.of] / x.need)[0];
  return `<div class="pad row chead"><h1 class="x" style="font-size:${n > 99 ? 84 : 112}px">${n}</h1><p><b>${treningow(n)}</b><br>${n ? tr('każdy to jeden bal', 'each one is a log') : tr('pierwszy kładzie kamień', 'the first one lays a stone')}<br><span class="m">${m} ${tr('w tym miesiącu', 'this month')}${whole ? `<br>${plural(whole, 'gotowa chata', 'gotowe chaty', 'gotowych chat', 'finished cabin', 'finished cabins')}: ${whole}` : ''}</span></p></div>${cabin(l, have)}
  <section class="mass pad fill cabm"><div class="li">${st ? `<b class="g">${st[1]}</b><span>${st[0] - from === 1 ? tr(`${base + st[0]}. trening`, `workout ${base + st[0]}`) : tr(`${b - from} z ${st[0] - from}, ${plural(st[0] - b, 'brakuje', 'brakują', 'brakuje')} ${st[0] - b}`, `${b - from} of ${st[0] - from}, ${st[0] - b} to go`)}</span>` : `<p>${tr('Chata stoi. Następny trening zaczyna nową.', 'The cabin is complete. The next workout starts a new one.')}</p>`}</div>
  <button class="ln tools" data-a="page" data-v="tools" aria-label="${tr(`Narzędzia, ${have.length} z ${TOOLS.length}`, `Tools, ${have.length} of ${TOOLS.length}`)}"><span class="row sp"><b>${tr('Narzędzia', 'Tools')}</b><span>${have.length} ${tr('z', 'of')} ${TOOLS.length}</span></span><span class="row sp">${TOOLS.map(t => toolSvg(t, 44, have.includes(t.id) ? ON : '#7d877b', !have.includes(t.id))).join('')}</span><span class="m sm">${next ? `${next.name}: ${S[next.of]} ${tr('z', 'of')} ${next.need} ${next.left}` : tr('Masz komplet.', 'You have them all.')}</span></button>
  ${n ? `<div class="row sp ln" style="min-height:68px"><span class="m">${tr('Obrazek na sociale', 'Picture to share')}</span><button class="btn eye" data-a="page" data-v="share">${tr('Pochwal się', 'Show it off')}</button></div>` : ''}
  <div class="kinds ln">${[['gym', tr('siłownia', 'gym')], ['bjj', 'BJJ'], ['boks', tr('boks', 'boxing')], ['inne', tr('inne', 'other')]].map(([k, t]) => `<div><span class="row"><i style="background:${LIGHT[k]};${k === 'gym' ? 'outline:1px solid #a9b1a4' : ''}"></i><b class="x">${cnt(k)}</b></span><span class="m sm">${t}</span></div>`).join('')}</div>
  <p class="ln m sm" style="padding-top:12px">${tr('Przerwa niczego nie burzy. Chata czeka, aż wrócisz.', 'A break never tears anything down. The cabin waits for you.')}</p></section>`;
}
function toolsView() {
  const S = stats(), have = owned(S), b = built(S.n), list = [...TOOLS].sort((x, y) => have.includes(y.id) - have.includes(x.id));
  return `<div class="top"><div class="row sp pad"><button class="u" data-a="page">${tr('Wstecz', 'Back')}</button><span class="m">${have.length} ${tr('z', 'of')} ${TOOLS.length}</span></div></div><h1 class="x pad" style="font-size:44px;padding-top:6px">${tr('Narzędzia', 'Tools')}</h1><p class="pad" style="padding-top:12px;padding-bottom:18px">${tr('Każde zdobywasz raz i zostaje na zawsze. Każde dokłada coś do chaty.', 'You earn each one once and keep it forever. Each adds something to the cabin.')}</p>
  <section class="mass pad fill" style="padding-top:6px;padding-bottom:calc(env(safe-area-inset-bottom) + 14px)">${list.map((t, i) => { const h = have.includes(t.id); return `<div class="row tl ${i ? 'ln' : ''}">${toolSvg(t, 58, h ? ON : '#7d877b', !h)}<div class="grow"><b>${t.name}</b><br><span class="m">${t.how}</span><br><span class="${h ? '' : 'm'}">${t.gives}${h && !stands(t.id, b, have) ? `, ${EXTRA[t.id].wait}` : ''}</span></div>${h ? `<span class="m sm">${tr('masz', 'yours')}</span>` : `<span><b class="x">${S[t.of]}</b><span class="m"> ${tr('z', 'of')} ${t.need}</span></span>`}</div>`; }).join('')}</section>`;
}
function newToolView() {
  const t = TOOLS.find(x => x.id === after.tools[0]), l = all(), have = owned().filter(id => !after.tools.slice(1).includes(id)), up = stands(t.id, built(l.length), have);
  return `<section class="mass cut newt"><p class="pad">${tr('Nowe narzędzie', 'New tool')}</p>${toolSvg(t, 300, EYE)}</section><h1 class="x" style="font-size:${t.name.length > 7 ? 50 : 60}px;padding:22px 17px 0">${t.name}</h1><p class="pad" style="font-size:16px;line-height:22px;padding-top:10px"><b>${t.how}.</b> ${up ? t.now : `${t.gives} ${EXTRA[t.id].wait}.`}</p>
  <div class="crop ${t.id === 'lina' ? 'hi' : ''}">${cabin(l, have, { fresh: t.id })}</div><div class="mass pad row sp bfoot"><button class="u" data-a="page" data-v="share">${tr('Pochwal się', 'Show it off')}</button><button class="btn eye" data-a="ok">${tr('Gotowe', 'Done')}</button></div>`;
}
/* ---------- obrazek do udostępnienia: powstaje w telefonie, nic nie trafia do sieci ---------- */
const share = { size: 'story', off: new Set(), blob: null };
const tons = kg => kg < 1000 ? `${f(kg, 0)} kg` : `${f(kg / 1000, kg < 1e5 ? 1 : 0)} t`;
function shareStats() {
  const s = stats(); return [['kg', tr('Podniesiony ciężar', 'Weight lifted'), tons(s.kg), tr('podniesione', 'lifted'), s.kg], ['rec', tr('Rekordy', 'Records'), String(s.rec), plural(s.rec, 'rekord', 'rekordy', 'rekordów', 'record', 'records'), s.rec], ['done', tr('Serie zrobione z planu', 'Planned sets done'), s.plan ? `${Math.floor(s.done / s.plan * 100)}%` : '0%', tr('serii z planu', 'of planned sets'), s.done]].filter(x => x[4]);
}
function shareView() {
  const st = shareStats();
  return `<div class="top"><div class="row sp pad"><h1 style="font-size:18px;font-weight:750">${tr('Pochwal się', 'Show it off')}</h1><button class="u" data-a="page">${tr('Anuluj', 'Cancel')}</button></div></div><div class="types" style="margin:0">${[['story', tr('Na relację', 'For a story')], ['post', tr('Na post', 'For a post')]].map(([k, t]) => `<button class="${share.size === k ? 'mass' : ''}" data-a="shsize" data-v="${k}" aria-pressed="${share.size === k}">${t}</button>`).join('')}</div>
  <section class="mass shbox"><canvas id="card" role="img" aria-label="${tr('Podgląd obrazka:', 'Picture preview:')} ${all().length} ${treningow(all().length)}${st.filter(x => !share.off.has(x[0])).map(x => `, ${x[2]} ${x[3]}`).join('')}"></canvas></section>
  <section class="pad" style="padding-top:8px">${st.map((x, i) => { const on = !share.off.has(x[0]); return `<button class="li ${i ? 'ln' : ''}" data-a="shopt" data-v="${x[0]}" aria-pressed="${on}"><span class="g" style="font-weight:600">${x[1]}</span><span class="m">${x[2]}</span>${on ? karb() : `<i class="nok"></i>`}</button>`; }).join('')}<p class="m ${st.length ? 'ln' : ''}" style="padding:12px 0 16px">${tr('Wagi ciała, planu i nazwiska nigdy tu nie ma.', 'Never shows your body weight, plan or name.')}</p></section><button class="slab x eye shgo" data-a="shgo">${tr('Udostępnij obrazek', 'Share picture')}</button>`;
}
let paper;
async function drawCard() {
  const c = $('#card'); if (!c) return; share.blob = null;
  const story = share.size === 'story', W = 390, H = story ? 1920 / 1080 * 390 : 390, l = all(), n = l.length, have = owned(), st = shareStats().filter(x => !share.off.has(x[0]));
  c.width = 1080; c.height = story ? 1920 : 1080; c.className = share.size;
  try { await Promise.all([document.fonts.load('850 40px "Archivo Wide"', 'Dad0ąęłó'), document.fonts.load('700 20px Archivo', 'Dad0ąęłó'), document.fonts.load('450 20px Archivo', 'Dad0ąęłó')]); if (!paper) { const i = new Image(); i.src = '/beton.jpg'; await i.decode(); paper = i; } } catch { }
  if (!c.isConnected) return;
  const x = c.getContext('2d'), ink = '#141a15'; x.setTransform(1080 / 390, 0, 0, 1080 / 390, 0, 0);
  x.fillStyle = '#b5b9ad'; x.fillRect(0, 0, W, H); if (paper) x.drawImage(paper, 0, 0, W, 844);
  const wide = (t, px, y, size, max, col = ink) => { const set = () => { x.font = `850 ${size}px "Archivo Wide",Arial,sans-serif`; try { x.letterSpacing = `${-.025 * size}px`; } catch { } }; set(); while (x.measureText(t).width > max && size > 10) { size--; set(); } x.fillStyle = col; x.fillText(t, px, y); };
  const say = (t, px, y, size, w, col = ink) => { x.font = `${w} ${size}px Archivo,Arial,sans-serif`; try { x.letterSpacing = '0px'; } catch { } x.fillStyle = col; x.fillText(t, px, y); return x.measureText(t).width; };
  const at = (px, y, s, fn) => { x.save(); x.translate(px, y); x.scale(s, s); fn(); x.restore(); };
  const house = () => { for (const p of cabinParts(l, have)) { const d = new Path2D(p.d); if (p.fill) { x.fillStyle = p.fill; x.fill(d, 'evenodd'); } else { x.save(); x.globalAlpha = p.op; x.strokeStyle = p.line; x.setLineDash(p.dash ? [3, 3] : []); x.stroke(d); x.restore(); } } };
  const mark = s => at(20, 20, s / 200, () => { for (const [d, col] of MARK) { x.fillStyle = col; x.fill(new Path2D(d)); } });
  const first = n === 1, whole = Math.floor(n / LOGS), chaty = plural(whole, 'Gotowa chata', 'Gotowe chaty', 'Gotowych chat', 'Finished cabin', 'Finished cabins'), line = first ? tr('Początek chaty.', 'The cabin begins.') : whole ? `${chaty}: ${whole}.` : tr('Każdy to jeden bal.', 'Each one is a log.'), word = treningow(n);
  if (story) { mark(34); wide('BeltOps', 64, 45, 21, 200); at(0, 246, 1, house); wide(String(n), 12, 74 + 131, 176, 366); say(line, 20 + say(`${word}. `, 20, 240, 20, 700) + 1, 240, 20, 450); }
  else { mark(30); wide('BeltOps', 60, 42, 19, 200); at(150, 58, 240 / 390, house); wide(String(n), 13, 148, 88, 128); say(word + ',', 20, 186, 16, 700); (first ? tr(['początek', 'chaty'], ['the cabin', 'begins']) : whole ? [chaty.split(' ')[0].toLowerCase(), `${chaty.split(' ')[1]}: ${whole}`] : tr(['każdy to', 'jeden bal'], ['each one', 'is a log'])).forEach((t, i) => say(t, 20, 207 + i * 21, 16, 450)); }
  const y = story ? 570 : 250; x.fillStyle = ink; x.fillRect(0, y, W, H - y);
  const base = y + (story ? 62 : 54), col = i => st.length === 3 ? [20, 163, 272][i] : 20 + i * 180, max = i => st.length === 3 ? [130, 98, 102][i] : st.length === 2 ? 165 : 350;
  st.forEach((s, i) => { wide(s[2], col(i), base, 29, max(i), ON); say(s[3], col(i), base + 24, 15, 450, '#a9b1a4'); }); if (!st.length) say(tr('Siła, spokój, kierunek.', 'Strength, calm, direction.'), 20, base, 18, 600, ON);
  c.toBlob(b => { share.blob = b; }, 'image/png');
}
// Ekran po treningu: nowy element na chacie, co się poprawiło i co jest do pobicia następnym razem
const best = (sets, time) => { const v = x => time ? x.r || x.s || 0 : (x.w || 0) * 1000 + (x.r || 0); return sets.reduce((a, x) => v(x) > v(a) ? x : a, sets[0]); };
function doneView() {
  const l = all(), n = l.length, d = get(after.id), drop = !after.seen, gym = docs.get(after.id)?.kind === 'session'; after.seen = 1;
  if (!d) { after = null; $('#view').className = ''; $('#tabs').hidden = false; return homeView(); }
  let rows = [];
  if (gym) {
    for (const e of d.ex) {
      const now = e.sets.filter(x => x.done); if (!now.length) continue;
      const time = e.type === 'time', prev = logs(e.name, after.id).filter(x => !x.old && x.date <= d.date).at(-1), p = prev && best(prev.sets, time), q = best(now, time);
      const up = p && (time ? (q.r || 0) > (p.r || p.s || 0) : (q.w || 0) > (p.w || 0) || (q.w || 0) === (p.w || 0) && (q.r || 0) > (p.r || 0));
      rows.push([up ? 0 : 1, e.name, setTxt(q, e.type), up ? setTxt(p, e.type) : '']);
    }
    rows = rows.sort((a, b) => a[0] - b[0]).slice(0, 4);
    if (ropeSec(d)) rows.push([1, shown('Skakanka'), d.rope.sets.filter(x => x).length + ' × ' + Math.max(...d.rope.sets.map(x => x || 0)) + ' s']);
    if (d.sauna?.sec) rows.push([1, 'Sauna', sTxt(d.sauna.sec)]);
  } else rows = [[1, tr('Czas', 'Time'), d.min + ' min'], ...(d.iv ? [[1, tr('Rundy', 'Rounds'), roundsTxt(d.iv)]] : d.kcalRope ? [[1, shown('Skakanka'), mmss(d.ropeSec)]] : [])];
  rows.push([1, tr('Kalorie', 'Calories'), `${tr('ok.', 'about')} ${sumK(d)}`]);
  const w = nextWorkout(), t = w?.exercises.map(e => { const x = logs(e.name).filter(y => !y.old).at(-1); return x && [e, best(x.sets, e.type === 'time')]; }).find(Boolean);
  return `<h1 class="x pad" style="font-size:52px;padding-top:14px">${tr('Zrobione', 'Done')}</h1>${cabin(l, owned().filter(id => !after.tools?.includes(id)), { drop })}
  <section class="mass pad fill" style="padding-top:8px;padding-bottom:calc(env(safe-area-inset-bottom) + 20px)"><p style="font-size:16px;padding-bottom:10px"><b>${tr(`${n}. bal na miejscu.`, `Log ${n} is in place.`)}</b> <span class="m">${built(n) === LOGS ? tr('Chata stoi', 'The cabin is complete') : tr(`Jeszcze ${goal(n)}`, `${goal(n)}`)}</span></p>
  ${rows.map(x => `<div class="li ln"><span class="g">${esc(x[1])}</span>${x[3] ? `<span class="m">${x[3]}</span>` : ''}<b class="x val">${x[2]}</b></div>`).join('')}
  ${after.msg ? `<p class="li ln">${esc(after.msg)}</p>` : ''}
  <div class="row sp ln" style="padding-top:14px"><div class="grow">${w ? `<p class="m sm">${t ? tr('Następnym razem do pobicia', 'To beat next time') : tr('Następny trening z planu', 'Next workout in the plan')}</p><p style="font-weight:650;font-size:16px">${t ? `${esc(t[0].name)}, ${setTxt(t[1], t[0].type)}` : wnm(w.name)}</p>` : ''}</div><button class="btn eye" data-a="ok">${after.tools?.length ? tr('Dalej', 'Next') : tr('Gotowe', 'Done')}</button></div></section>`;
}
const bigName = n => { const m = /^(.*\D)\s*(\d{1,2})$/.exec(wnm(n)); return m ? `<h2 class="x hn">${m[1]}<span>${m[2]}</span></h2>` : `<h2 class="x hn">${wnm(n)}</h2>`; };
function homeView() {
  const today = iso(), a = active(), p = plan(), w = p?.workouts.find(x => x.n === choice) || nextWorkout(), wk = weekNo(), st = settings(), done = doneInWeek(), n = all().length;
  const mine = finished().filter(s => s.planId === st.activePlan), wn = a ? a.wn : w?.n;
  // długi plan: na ekranie cztery tygodnie od bieżącego
  const nw = p ? weeksOf(p) : 0, w0 = nw > 6 ? Math.min(wk - 1, nw - 4) : 0;
  const weeks = p ? `<div class="weeks" role="img" aria-label="${tr(`Tydzień ${wk}, zrobione ${done.length} z ${p.workouts.length}`, `Week ${wk}, ${done.length} of ${p.workouts.length} done`)}">${Array.from({ length: nw }, (_, i) => i < w0 || nw > 6 && i > w0 + 3 ? '' : `<div class="${i + 1 === wk ? 'on' : ''}">${tr('tydz.', 'wk')} ${i + 1}<p${p.workouts.length > 4 ? ' style="gap:4px"' : ''}>${p.workouts.map(x => `<i class="${mine.some(s => s.week === i + 1 && s.wn === x.n) ? 'k' : i + 1 === wk && x.n === wn ? 'now' : ''}"></i>`).join('')}</p></div>`).join('')}</div>` : '';
  const list = e => `<ul class="exs">${e.map(x => `<li>${esc(x.name)}</li>`).join('')}</ul>`;
  const body = a ? `${bigName(a.wname)}${list(a.ex)}<div class="row sp"><p class="m">${tr(`Trening w toku,<br>od ${hhmm(a.start)}`, `Workout running<br>since ${hhmm(a.start)}`)}</p><button class="btn eye" data-a="resume" data-id="${a.id}">${tr('Wróć', 'Resume')}</button></div>`
    : p ? `${bigName(w.name)}${list(w.exercises)}<div class="row sp"><p class="m">${tr('Potem skakanka', 'Then jump rope')}<br>${st.rope.sets} × ${st.rope.sec} s</p><button class="btn eye" data-a="start" data-n="${w.n}">${tr('Zacznij', 'Start')}</button></div>`
      : `<h2 class="x hn">${tr('Brak planu', 'No plan')}</h2><div class="row sp" style="margin-top:20px"><p class="m">${tr('Wgraj Excela<br>od trenera', 'Upload the Excel<br>from your coach')}</p><button class="btn eye" data-a="import">${tr('Wgraj plan', 'Upload plan')}</button></div><button class="u" data-a="template">${tr('Nie mam planu, pobierz szablon', 'No plan yet, get the template')}</button>`;
  const others = p && !a ? `<section class="pad" style="margin-top:12px">${p.workouts.filter(x => x.n !== w.n).map((x, i) => `<button class="li two-l ${i ? 'ln' : ''}" data-a="choose" data-n="${x.n}"><span class="g"><b>${wnm(x.name)}</b><span class="m sm one">${esc(x.exercises.slice(0, 3).map(e => e.name).join(', '))}</span></span><span class="m sm">${done.includes(x.n) ? tr('zrobiony', 'done') : tr('w planie', 'in the plan')}</span></button>`).join('')}</section>` : '';
  // BJJ i inne: bez stałych dni, start o dowolnej porze albo zapis po fakcie
  const go = running();
  const ask = go ? `<section class="${MASS[go.type] || 'ash'} pad row sp" style="margin-top:16px;min-height:76px"><p><b style="font-size:18px">${NAME[go.type]}</b><br>${tr('trwa od', 'running since')} ${hhmm(go.start)}</p><button class="btn eye" data-a="act" data-id="${go.id}">${tr('Zakończ', 'Finish')}</button></section>`
    : `<div class="pad row sp" style="margin-top:6px"><b>${tr('Inny trening', 'Other training')}</b><button class="u" data-a="act">${tr('Zapisz po fakcie', 'Log a past one')}</button></div>`;
  const strip = `<div class="strip">${go ? '' : `<button class="moss" data-a="actgo" data-v="bjj" aria-label="${tr('Zacznij', 'Start')}: BJJ">BJJ</button><button class="rust" data-a="actgo" data-v="boks" aria-label="${tr('Zacznij: Boks', 'Start: Boxing')}">${tr('Boks', 'Boxing')}</button>`}<button class="mass" data-a="ivopen">${tr('Interwały', 'Intervals')}</button>${go ? '' : `<button class="ash" data-a="actgo" data-v="inne" aria-label="${tr('Zacznij: Inne', 'Start: Other')}">${tr('Inne', 'Other')}</button>`}</div>`;
  return `<h1 class="date pad">${fmt(today, { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase())}</h1>
  <div class="hero"><section class="mass pad">${body}${weeks}</section><button class="moss cnt" data-a="tab" data-v="chata" aria-label="${n} ${treningow(n)}, ${tr('zobacz chatę', 'see the cabin')}"><span class="x" style="font-size:${n > 99 ? 42 : 54}px">${n}</span><span class="sm"><b>${treningow(n)}</b><br>${goal(n)}</span></button></div>
  ${others}${ask}${strip}<p class="pad m" style="margin-top:22px">${SAY[Math.floor(day(today) / 864e5) % SAY.length]}</p><p class="pad m sm" id="sync" style="margin-top:4px"></p>`;
}

const exDone = e => e.sets.length > 0 && e.sets.every(x => x.done);
// kolejka: niezrobione ćwiczenia za bieżącym, a po nich pominięte wcześniej; zwraca indeksy w s.ex
const queue = s => { const c = step - 1, left = s.ex.map((e, i) => i).filter(i => i !== c && !exDone(s.ex[i])); return [...left.filter(i => i > c), ...left.filter(i => i < c)]; };
const SWAP = `<svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><path d="M4 0L8 6H5.2V18H2.8V6H0ZM12 18L8 12H10.8V0H13.2V12H16Z" fill="currentColor"/></svg>`;
function queueView(s) {
  const q = queue(s), rope = `${s.rope.t.sets} × ${s.rope.t.sec} s`, ropeDone = s.rope.sets.every(x => x);
  const info = e => { const n = e.sets.filter(x => x.done).length; return n ? tr(`${n} z ${e.sets.length} serii`, `${n} of ${e.sets.length} sets`) : target(e.t, e); };
  const row = (i, k) => { const e = s.ex[i]; return k ? `<button class="li q ln" data-a="qswap" data-id="${esc(e.id)}" aria-label="${esc(e.name)}, ${tr('zrób jako następne', 'do it next')}"><span class="g">${esc(e.name)}</span><span class="m">${info(e)}</span>${SWAP}</button>` : first(i + 1, e.name, info(e)); };
  const first = (i, name, t) => `<button class="li q nx mass" data-a="go" data-i="${i}"><span class="g"><span class="m sm">${tr('Następne', 'Next')}</span><br><b>${esc(name)}</b></span><span class="m">${t}</span></button>`;
  const end = q.length ? `<button class="li q ln" data-a="go" data-i="${s.ex.length + 1}"><span class="g">${tr('Skakanka', 'Jump rope')}</span><span class="m">${ropeDone ? tr('zrobiona', 'done') : rope}</span></button>` : first(s.ex.length + 1, shown('Skakanka'), rope);
  return `<section class="queue"><h2 class="pad">${tr('Kolejka', 'Up next')}</h2>${q.length > 1 ? `<p class="m sm pad">${tr('Dotknij ćwiczenia, a zamieni się miejscem z następnym.', 'Tap an exercise to swap it with the next one.')}</p>` : ''}${q.map(row).join('')}${end}</section>`;
}
function sessionView(s) {
  const n = s.ex.length, ed = !!s.end;
  step = Math.min(step, n + 2);
  const cell = (i, t, done, label) => `<button data-a="go" data-i="${i}" class="${step === i ? 'on' : ''} ${done ? 'k' : ''}" ${step === i ? 'aria-current="step"' : ''} aria-label="${esc(label)}${done ? tr(', zrobione', ', done') : ''}"><span>${t}</span></button>`;
  const cells = [cell(0, tr('rozg.', 'warm'), (s.warm.length || s.boot) && s.warm.every(w => w.done) && (!s.boot || s.boot.sec), tr('Rozruch i rozgrzewka', 'Cardio and warm-up')), ...s.ex.map((e, i) => cell(i + 1, i + 1, exDone(e), e.name)), cell(n + 1, tr('skak.', 'rope'), s.rope.sets.length && s.rope.sets.every(x => x), shown('Skakanka')), cell(n + 2, 'sauna', s.sauna?.sec, 'Sauna')].join('');
  return `<div class="top"><div class="row sp pad"><button class="u" data-a="leave">${tr('Wstecz', 'Back')}</button><span><b>${wnm(s.wname)}</b> <span class="m">${ed ? tr(`tydz. ${s.week}`, `week ${s.week}`) : `<span id="clock"></span>`}</span></span><button class="u" data-a="finish">${ed ? tr('Gotowe', 'Done') : tr('Zakończ', 'Finish')}</button></div><div class="steps" style="grid-template-columns:1.25fr repeat(${n},1fr) 1.25fr 1.3fr">${cells}</div></div>
  ${step === 0 ? warmView(s) : step === n + 1 ? ropeView(s) : step === n + 2 ? saunaView(s) : exView(s, s.ex[step - 1])}`;
}
// Rozruch przed rozgrzewką i sauna po skakance: ten sam stoper odliczający minuty.
// s.boot i s.sauna = { kind, min, from: pierwszy Start, end: koniec odliczania, hold: ile ms zostało po Stop, sec: zrobione sekundy, at }
const PART = {
  boot: { title: tr('Rozruch', 'Cardio'), kinds: ['Wiosła', 'Air bike'], mins: [3, 4, 5], min: 5, least: 10 },
  sauna: { title: 'Sauna', kinds: ['Sauna'], mins: [10, 15, 20], min: 15, least: 60 },
};
const partOf = (s, k) => s[k] || { kind: PART[k].kinds[0], min: PART[k].min, ...settings()[k] };
const partLeft = b => b.hold ?? (b.end ? Math.max(0, b.end - Date.now()) : b.min * 6e4);
const partOn = b => !!b?.end && b.hold == null && !b.sec;
const partDone = (b, sec) => ({ kind: b.kind, min: b.min, ...(b.from ? { from: b.from } : {}), sec, at: Date.now() });
// zapisuje to, co już zrobione, gdy przechodzisz dalej w trakcie odliczania
function partStop(s, k) { const b = s[k]; if (!b || b.sec || !b.end && b.hold == null) return; const sec = Math.round(b.min * 60 - partLeft(b) / 1000); s[k] = sec >= PART[k].least ? partDone(b, sec) : { kind: b.kind, min: b.min }; put(s); }
function partView(s, k) {
  const P = PART[k], b = partOf(s, k), on = partOn(b), held = b.hold != null, h = `<h1 class="x pad ttl">${P.title}</h1>`;
  if (s.end && k === 'boot') return b.sec ? `${h}<p class="pad" style="font-size:16px;padding-top:6px">${esc(shown(b.kind))}, ${sTxt(b.sec)}</p>` : '';
  if (b.sec) return `${h}<section class="mass pad" style="margin-top:14px"><div class="li"><b class="g">${k === 'boot' ? esc(shown(b.kind)) : tr('Zrobiona', 'Done')}</b><span>${sTxt(b.sec)}</span>${karb()}<button class="u" data-a="partredo" data-p="${k}">${tr('Cofnij', 'Undo')}</button></div></section>`;
  const tabs = P.kinds.length > 1 ? `<div class="types" style="margin:12px 0 0">${P.kinds.map(x => `<button class="${b.kind === x ? 'mass' : ''}" data-a="partset" data-p="${k}" data-k="${x}" aria-pressed="${b.kind === x}">${shown(x)}</button>`).join('')}</div>` : '';
  return `${h}${tabs}<section class="mass" ${tabs ? '' : 'style="margin-top:14px"'}><div class="pad row sp swr"><b id="bt" data-p="${k}" class="x" role="timer"></b><div class="seg mins">${P.mins.map(m => `<button class="x" data-a="partset" data-p="${k}" data-m="${m}" aria-pressed="${b.min === m}" aria-label="${m} min">${m}</button>`).join('')}<span class="m sm">${tr('minuty', 'minutes')}</span></div></div><div class="lane"><i id="bl"></i></div></section>
  ${s.end ? '' : `<button class="slab x ${on ? 'stop' : 'eye'}" data-a="partgo" data-p="${k}">${on ? SQ : TRI}${on ? 'Stop' : held ? tr('Wznów', 'Resume') : 'Start'}</button>`}<p class="pad"><button class="u" data-a="partall" data-p="${k}">${on || held ? tr('Wystarczy, zapisz', "That's enough, save") : k === 'boot' ? tr('Zrobione bez stopera', 'Done without the timer') : tr(`Byłem, zapisz ${b.min} min`, `I went, save ${b.min} min`)}</button></p>`;
}
function drawPart() {
  const t = $('#bt'), s = sid && get(sid); if (!t || !s) return; const b = partOf(s, t.dataset.p), l = partLeft(b);
  t.textContent = mmss(Math.ceil(l / 1000)); $('#bl').style.width = 100 - l / (b.min * 600) + '%';
}
function saunaView(s) {
  const b = partOf(s, 'sauna');
  return `${partView(s, 'sauna')}${s.end ? '' : b.sec ? `<button class="slab x eye" data-a="finish">${tr('Zakończ trening', 'Finish workout')}</button>` : `<p class="pad m" style="margin-top:6px">${tr('Możesz zablokować telefon i zostawić go w szatni. Czas leci dalej, tylko sygnału wtedy nie usłyszysz.', "You can lock the phone and leave it in the locker room. The time keeps running, you just won't hear the signal.")}</p>${partOn(b) || b.hold != null ? '' : `<p class="pad" style="margin-top:10px"><button class="btn" data-a="finish">${tr('Zakończ bez sauny', 'Finish without sauna')}</button></p>`}`}<div class="end"></div>`;
}
function warmView(s) {
  let prev = '';
  const boot = partView(s, 'boot');
  return `${boot}${boot ? `<h2 class="x pad" style="font-size:21px;line-height:26px;padding-top:26px">${tr('Rozgrzewka od trenera', "Coach's warm-up")}</h2>` : `<h1 class="x pad ttl">${tr('Rozgrzewka', 'Warm-up')}</h1>`}<section class="mass pad cut" style="margin-top:14px;padding-top:6px;padding-bottom:20px">${s.warm.map((w, i) => { const note = w.note && w.note !== prev ? w.note : ''; prev = w.note; return `<div class="li ${i ? 'ln' : ''}"><button class="g row" style="min-height:48px" data-a="warm" data-i="${i}" aria-pressed="${!!w.done}"><span class="grow"><b>${esc(w.name)}</b>${note ? `<br><span class="m sm">${esc(note)}</span>` : ''}</span>${w.done ? karb() : ''}</button>${film(w.url, w.name)}</div>`; }).join('') || `<p style="padding:14px 0">${tr('Trener nie wpisał rozgrzewki.', "The coach didn't add a warm-up.")}</p>`}
  <button class="btn ${s.end || partOf(s, 'boot').sec ? 'eye' : ''}" style="margin-top:14px" data-a="go" data-i="1">${tr('Do ćwiczeń', 'To the exercises')}</button></section><p class="m pad" style="margin-top:14px">${tr('Dotknij, żeby oznaczyć jako zrobione.', 'Tap to mark as done.')}</p><div class="end"></div>`;
}
// Stoper serii na czas: liczy w górę, sygnał przy celu, Stop zapisuje serię. sw = { sid, step, set, t: początek liczenia, a: pierwsza strona }
const twoSides = e => settings().sides?.[key(e.name)] ?? /copenhagen|side plank|bokiem|boczn/i.test(e.name);
function swView(e, x) {
  const on = sw?.t, two = twoSides(e);
  return `<div class="pad row sp swr"><b id="swn" class="x" role="timer"></b><p id="swl" class="m"></p></div><div class="lane"><i id="swi"></i></div>
  <button class="slab x ${on ? 'stop' : 'eye'}" data-a="swgo">${on ? SQ : TRI}${on ? 'Stop' : 'Start'}</button>
  <div class="pad row wrap" style="gap:0 22px;padding-top:6px"><button class="u" data-a="done">${tr('Zrobiona bez stopera', 'Done without the timer')}</button><button class="u" data-a="sides">${two ? tr('Licz jedną stronę', 'Time one side') : tr('Licz dwie strony', 'Time both sides')}</button></div>`;
}
function drawSw() {
  const n = $('#swn'), s = sid && get(sid), e = s?.ex[step - 1], x = e?.sets[setI]; if (!n || !x) return;
  const ms = sw?.t ? Date.now() - sw.t : null, prep = ms != null && ms < 0, sec = ms > 0 ? Math.floor(ms / 1000) : 0, two = twoSides(e);
  if (ms >= 0 && ms != null && !sw.go) { sw.go = 1; beep(990); }
  if (sec >= x.r && !sw.hit) { sw.hit = 1; beep(660, 2); }
  n.textContent = prep ? Math.ceil(-ms / 1000) : mmss(sec); $('#swi').style.width = Math.min(100, prep || ms == null ? 0 : ms / x.r / 10) + '%';
  $('#swl').innerHTML = prep ? tr('Przygotuj się', 'Get ready') : `${tr('cel', 'target')} ${x.r} s${two ? `<br>${sw?.a != null ? tr(`druga strona, pierwsza ${sw.a} s`, `second side, first ${sw.a} s`) : tr('pierwsza strona', 'first side')}` : ''}`;
}
function exView(s, e) {
  setI = Math.min(setI, e.sets.length - 1);
  const x = e.sets[setI], full = exDone(e), time = e.type === 'time', prev = logs(e.name, sid).at(-1), sg = !s.end && !e.sug && !e.sets.some(y => y.done) && suggestion(e, sid);
  const dist = prev && `${prev.old ? tr(`Z Excela ${prev.old.slice(0, 5)}`, `From Excel ${prev.old.slice(0, 5)}`) : fmt(prev.date)}: ${prev.sets.map(y => setTxt(y, prev.type)).join(', ')}${prev.rpe ? `, RPE ${f(prev.rpe)}` : ''}`;
  const oldW = prev?.old && !x.w && !x.done ? prev.sets[0].w : null, next = s.ex[step], u = time ? 's' : tr('powt.', 'reps'), body = tr('ciało', 'body'), kg = y => y.w ? f(y.w) : e.equip === 'bw' ? body : '0';
  const pm = (k, d, label) => `<button class="pm" data-a="inc" data-k="${k}" data-d="${d}" aria-label="${label}"><i>${d < 0 ? '−' : '+'}</i></button>`, sz = (t, a) => String(t).length > a ? 'l' : '';
  const rows = e.sets.map((y, i) => { const w = kg(y);
    return i !== setI ? `<button class="set ${y.done ? 'done' : ''}" data-a="set" data-i="${i}" aria-label="${tr('Seria', 'Set')} ${i + 1}: ${w}${y.w ? ' kg' : ''}, ${y.r} ${u}${y.done ? tr(', zrobiona', ', done') : ''}"><span>${i + 1}</span><span>${w}${w === body ? '' : ' kg'}</span><span>${y.r} ${u}</span>${y.done ? karb() : ''}</button>`
      : `<div class="cur"><p class="row sp"><b>${tr('Seria', 'Set')} ${i + 1}</b>${y.done ? karb() : ''}</p><div class="row"><div class="wv">${pm('w', -1, tr('Mniej kilogramów', 'Less weight'))}<button class="x v ${w === body ? 'l' : sz(w, 4)}" data-a="type" data-k="w" aria-label="${tr('Wpisz ciężar, teraz', 'Enter weight, now')} ${w}">${w}</button>${pm('w', 1, tr('Więcej kilogramów', 'More weight'))}<span class="sm">${UNIT[e.equip]}</span></div><div class="rv">${pm('r', -1, tr('Mniej', 'Less'))}<button class="x v ${sz(y.r, 2)}" data-a="type" data-k="r" aria-label="${tr(`Wpisz ${time ? 'czas' : 'powtórzenia'}, teraz`, `Enter ${time ? 'time' : 'reps'}, now`)} ${y.r}">${y.r}</button>${pm('r', 1, tr('Więcej', 'More'))}<span class="sm">${time ? tr('sekund', 'seconds') : u}</span></div></div></div>`; }).join('');
  const hint = (t, b) => `<div class="moss pad row sp hint"><span>${t}</span>${b}</div>`;
  return `<div class="pad ttl"><h1 class="x" style="${e.name.length > 16 ? 'font-size:27px' : ''}">${esc(e.name)}</h1><div class="row sp" style="align-items:flex-start"><p class="m" style="padding-top:5px">${target(e.t, e)}${e.t.rpe ? `, RPE ${f(e.t.rpe)}` : ''}, ${tr('przerwa', 'rest')} ${e.t.rest[0] === e.t.rest[1] ? e.t.rest[0] : e.t.rest.join('–')} s${e.note ? `<br>${esc(shown(e.note))}` : ''}</p>${link(e.url) ? `<a class="yt" ${filmAttr(e.url)} aria-label="${tr('Obejrzyj ćwiczenie na YouTube', 'Watch the exercise on YouTube')}"><span>${PLAY}${ytId(e.url) ? 'YouTube' : tr('Film', 'Video')}</span></a>` : ''}</div></div>
  ${sg ? hint(esc(sg.text), `<button class="btn" data-a="sg">${esc(sg.label)}</button>`) : ''}${oldW ? hint(tr('Dawny ciężar, sprawdź najpierw lżej.', 'An old weight, try lighter first.'), `<button class="btn" data-a="oldw" data-w="${oldW}">${tr(`Wpisz ${f(oldW)} kg`, `Use ${f(oldW)} kg`)}</button>`) : ''}
  <section class="mass cut" style="margin-top:14px;padding-bottom:20px"><p class="m sm pad" style="padding-top:12px;padding-bottom:8px">${dist || tr('Pierwszy raz w dzienniku. Dobierz ciężar do RPE.', 'First time in the log. Pick a weight to match the RPE.')}</p>${rows}
  ${e.equip === 'bb' ? `<div class="pad">${plates(x.w)}</div>` : ''}
  ${full ? `<div class="pad" style="padding-top:12px"><p><b>${tr('RPE ostatniej serii', 'RPE of the last set')}</b></p><p class="m sm">${tr('Do 8 podpowiem następnym razem więcej. Przy 9–10 zostajesz przy tym samym.', "Up to 8, I'll suggest more next time. At 9–10 you stay where you are.")}</p><div class="seg">${[6, 7, 8, 9, 10].map(r => `<button class="x" data-a="rpe" data-v="${r}" aria-pressed="${e.rpe === r}">${r}</button>`).join('')}</div></div>` : ''}
  ${time && !x.done && !s.end ? swView(e, x) : `<div class="pad" style="padding-top:16px">${x.done ? `<button class="btn" data-a="undo">${tr('Cofnij serię', 'Undo set')} ${setI + 1}</button>` : `<button class="btn eye" data-a="done">${tr('Seria zrobiona', 'Set done')}</button>`}</div>`}</section>
  <div class="pad row wrap" style="gap:0 22px;margin-top:4px"><button class="u" data-a="addset">${tr('Dodaj serię', 'Add set')}</button>${e.sets.length > 1 && !e.sets.at(-1).done ? `<button class="u" data-a="delset">${tr('Usuń ostatnią', 'Remove last')}</button>` : ''}<button class="u" data-a="swap">${tr('Zamień na inne', 'Swap exercise')}</button></div>
  ${s.end ? `<section class="pad"><button class="li two-l ln" data-a="go" data-i="${step + 1}"><span class="g"><span class="m sm">${tr('Potem', 'Then')}</span><br><b>${next ? esc(next.name) : shown('Skakanka')}</b></span><span class="m">${next ? target(next.t, next) : `${s.rope.t.sets} × ${s.rope.t.sec} s`}</span></button></section>` : queueView(s)}<div class="end"></div>`;
}
const PL = [[25, '#6d3322', 70, 20], [20, '#47573a', 70, 17], [15, '#b9791a', 62, 15], [10, '#5f665a', 52, 13], [5, '#cdd0c5', 40, 10], [2.5, '#a9b1a4', 32, 8], [1.25, '#a9b1a4', 26, 7]];
function plates(w) {
  const bar = settings().bar;
  if (!w || w < bar) return `<p class="m sm" style="padding-top:12px">${tr(`Gryf waży ${f(bar)} kg. Wpisz łączny ciężar, a pokażę talerze.`, `The bar weighs ${f(bar)} kg. Enter the total weight to see the plates.`)}</p>`;
  let r = (w - bar) / 2, x = 92, out = '', names = [];
  for (const [kg, c, h, t] of PL) while (r >= kg - 1e-9) { out += `<path d="M${x} ${35 - h / 2}h${t}v${h}h-${t}Z" fill="${c}"/>`; x += t + 2; r -= kg; names.push(f(kg)); }
  const lbl = names.length ? `${names.join(' + ')} ${shown('na stronę')}${r > .01 ? tr(`, brakuje ${f(r * 2)} kg`, `, ${f(r * 2)} kg short`) : ''}` : tr('sam gryf', 'just the bar');
  return `<svg class="plates" viewBox="0 0 350 70" role="img" aria-label="${tr('Talerze:', 'Plates:')} ${lbl}"><path d="M0 32H350V38H0ZM80 24H88V46H80Z" fill="#8d9387"/>${out}</svg><p class="m sm">${lbl}</p>`;
}

/* ---------- interwały: jeden stoper dla skakanki i innych ---------- */
// run = { sid: trening albo null, w, p, n: praca, przerwa, rundy, i: runda, phase, end: koniec fazy, hold: ile ms zostało po Stop, sets: czasy rund (bez treningu), t0 }
const PRESETS = () => { const r = settings().rope; return [['Skakanka', r.sec, r.rest, r.sets], ['Tabata', 20, 10, 8], ['Boks', 180, 60, 3]]; };
const ivCfg = () => { const [kind, w, p, n] = PRESETS()[0]; return { kind, w, p, n, ...settings().iv }; };
const sTxt = s => s < 60 ? `${s} s` : s % 60 ? mmss(s) : `${s / 60} min`;
const roundsTxt = v => { const d = v.sets.filter(x => x); return `${d.length} × ${sTxt(Math.max(0, ...d))}`; };
const mine = () => run && (run.sid ? run.sid === sid : iv === 'run');
const leftMs = () => run.hold ?? run.end - Date.now();
const keepRun = () => { try { run && !run.sid ? localStorage.setItem('dad-interwaly', JSON.stringify(run)) : localStorage.removeItem('dad-interwaly'); } catch { } };
const roundsOf = () => run.sid ? get(run.sid).rope.sets : run.sets;
function mark(sec) { if (run.sid) { const s = get(run.sid); s.rope.sets[run.i] = sec; s.rope.at = Date.now(); save(run.sid, 'session', s); } else run.sets[run.i] = sec; }
// przejście do następnej fazy; t to chwila, w której skończyła się poprzednia
function advance(t, sec) {
  const to = (phase, len) => { run.phase = phase; run.end = t + len * 1000; run.hold = null; };
  if (run.phase !== 'work') { to('work', run.w); beep(990); return; }
  mark(sec); const n = roundsOf().findIndex(x => !x);
  if (n < 0) { beep(660, 3); if (run.sid) run = null; else { run.phase = 'done'; run.hold = 0; letSleep(); } return; }
  run.i = n; if (run.p) { to('rest', run.p); beep(660, 2); } else { to('work', run.w); beep(990); }
}
function runTick() {
  if (run.sid && !get(run.sid)) { run = null; return; }
  let redraw = false;
  while (run && run.hold == null && Date.now() >= run.end) { advance(run.end, run.w); redraw = true; }
  if (redraw) { keepRun(); if (!run || mine()) render(); }
}
// dane stopera na ekranie: skakanka w treningu albo osobne interwały
function face() {
  const s = sid && get(sid), live = mine(), r = s?.rope, T = live ? run : r ? { w: r.t.sec, p: r.t.rest, n: r.t.sets } : null; if (!T) return null;
  const sets = s ? r.sets : run.sets, full = sets.every(x => x), ph = live ? run.phase : full ? 'done' : 'ready', i = live ? run.i : sets.findIndex(x => !x);
  const len = ph === 'prep' ? 5 : ph === 'rest' ? T.p : T.w, idle = ph === 'ready' || ph === 'done', left = live && ph !== 'ready' ? Math.min(len, Math.max(0, Math.ceil(leftMs() / 1000))) : T.w, held = live && run.hold != null && !idle;
  return { ...T, sets, ph, i, len, left, held, on: live && !held && !idle, n: sets.length };
}
const freshRun = c => ({ sid: null, cfg: c, w: c.w, p: c.p, n: c.n, i: 0, phase: 'prep', end: Date.now() + 5000, hold: null, sets: Array(c.n).fill(null), t0: Date.now() });
const rnd = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
// las: każda sekunda pracy to jeden pień, bieżąca jest bursztynowa
function forest({ ph, len, left, w }) {
  const n = Math.max(1, Math.min(60, ph === 'prep' ? w : len)), el = ph === 'work' || ph === 'rest' ? Math.floor((len - left) / len * n) : ph === 'done' ? n : -1;
  const ws = Array.from({ length: n }, (_, i) => [3.5, 5, 7, 9, 13][Math.floor(rnd(i, 1) * 5)]), g = n > 45 ? 1.5 : 2, k = (390 - g * n) / ws.reduce((a, b) => a + b, 0); let x = 0;
  return ws.map((q, i) => {
    const b = q * k; let h = 200 + rnd(i, 2) * 80, sl = b * (.25 + rnd(i, 3) * .6) * (rnd(i, 4) > .5 ? 1 : -1), c = (ph === 'rest' ? ['#47573a', '#47573a', '#54664a', '#3d4b32'] : ['#141a15', '#141a15', '#232d24', '#47573a'])[Math.floor(rnd(i, 5) * 4)];
    if (i === el) { h = 286; c = EYE; } else if (i > el) { h = 14; sl = 0; c = '#7f867a'; }
    const d = `M${x.toFixed(1)} ${(288 - h + Math.max(0, sl)).toFixed(1)}L${(x + b).toFixed(1)} ${(288 - h + Math.max(0, -sl)).toFixed(1)}V288H${x.toFixed(1)}Z`; x += b + g; return `<path d="${d}" fill="${c}"/>`;
  }).join('');
}
let faceKey = '';
function drawClock(force) {
  const box = $('#num'); if (!box) return; const v = face(); if (!v) return;
  const k = [v.ph, v.left, v.held, v.i].join(); if (!force && k === faceKey) return; faceKey = k;
  const t = v.ph === 'done' ? String(v.n) : v.left >= 60 ? mmss(v.left) : String(v.left), sec = v.sets.reduce((a, b) => a + (b || 0), 0);
  box.textContent = t; box.className = 'x' + (t.length > 4 ? ' l' : t.length > 2 ? ' m2' : '');
  $('#phase').textContent = v.held ? tr('Zatrzymane', 'Paused') : tr({ ready: 'Gotowe do startu', prep: 'Przygotuj się', work: 'Praca', rest: 'Przerwa', done: 'Zrobione' }, { ready: 'Ready to start', prep: 'Get ready', work: 'Work', rest: 'Rest', done: 'Done' })[v.ph];
  $('#sub').textContent = v.ph === 'done' ? `${plural(v.n, 'runda', 'rundy', 'rund', 'round', 'rounds')}, ${sTxt(sec)} ${tr('pracy', 'of work')}` : `${v.ph === 'rest' ? tr('potem ', 'then ') : ''}${tr('runda', 'round')} ${v.i + 1} ${tr('z', 'of')} ${v.n}`;
  $('#forest').innerHTML = forest(v);
}
const TRI = `<svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><path d="M0 0L16 9L0 18Z" fill="currentColor"/></svg>`, SQ = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M0 0H16V16H0Z" fill="currentColor"/></svg>`;
function timer(title, { hint = '', end = '', links = '', edit = false }) {
  const v = face(), done = v.ph === 'done', word = v.on ? 'Stop' : v.held ? tr('Wznów', 'Resume') : v.sets.some(x => x) ? tr('Dalej', 'Continue') : 'Start';
  return `<div class="pad ttl"><h1 class="x">${title}</h1><p style="font-size:16px;padding-top:5px"><b id="phase"></b>, <span id="sub"></span></p></div>${hint}
  <button class="clock" data-a="toggle" ${done ? 'disabled' : ''} aria-label="${word}"><span id="num" class="x" role="timer"></span><svg id="forest" viewBox="0 0 390 288" preserveAspectRatio="none" aria-hidden="true"></svg></button>
  ${done ? end : `<button class="slab x ${v.on ? 'stop' : 'eye'}" data-a="toggle">${v.on ? SQ : TRI}${word}</button>`}
  <div class="mass pad foot"><div class="rounds">${v.sets.map((x, i) => { const c = x ? 'k' : i === v.i && v.ph !== 'ready' && v.ph !== 'rest' && !done ? 'now' : '', t = `<i class="${c}"></i>${v.n > 8 ? '' : `<span>${x ? sTxt(x) : ''}</span>`}`; return edit ? `<button data-a="ropeset" data-i="${i}" aria-label="${tr('Runda', 'Round')} ${i + 1}${x ? `, ${x} s` : ''}, ${tr('popraw', 'edit')}">${t}</button>` : `<div>${t}</div>`; }).join('')}</div><div class="row" style="gap:22px">${links}</div></div>`;
}
function ropeView(s) {
  const r = s.rope, nx = !s.end && !run && !r.sets.some(x => x) && ropeNext(), full = r.sets.every(x => x), some = r.sets.some(x => x), live = mine(), L = (a, t) => `<button class="u" data-a="${a}">${t}</button>`;
  return timer(shown('Skakanka'), {
    edit: true, hint: nx ? `<div class="moss pad row sp hint"><span>${tr('Dwa ostatnie treningi zrobione w całości.', 'The last two sessions were done in full.')}</span><button class="btn" data-a="ropeup">${tr('Podnieś do', 'Go up to')} ${nx.sets} × ${nx.sec} s</button></div>` : '',
    end: s.end ? '' : `<button class="slab x eye" data-a="go" data-i="${s.ex.length + 2}">${tr('Dalej: sauna', 'Next: sauna')}</button>`,
    links: `${live || some ? L('again', tr('Od nowa', 'Start over')) : ''}${live ? L('skip', tr('Pomiń', 'Skip')) : full ? '' : L('ropeall', some ? tr('Reszta zrobiona', 'Mark remaining done') : tr('Zrobione bez stopera', 'Done without the timer'))}<span class="grow"></span>${L('ropecfg', tr('Zmień czasy', 'Change times'))}`,
  });
}
function ivView() {
  if (iv === 'run' && run) {
    const c = run.cfg;
    return `<div class="top"><div class="row sp pad"><button class="u" data-a="ivback">${tr('Zmień czasy', 'Change times')}</button><span class="m">${run.n} × ${mmss(run.w)}, ${tr('przerwa', 'rest')} ${mmss(run.p)}</span><button class="u" data-a="ivend">${tr('Zakończ', 'Finish')}</button></div></div>${timer(esc(shown(c.name)), {
      end: `<button class="slab x eye" data-a="ivsave">${tr('Zapisz trening', 'Save workout')}</button>`, links: `<button class="u" data-a="again">${tr('Od nowa', 'Start over')}</button>${/done|ready/.test(run.phase) ? '' : `<button class="u" data-a="skip">${tr('Pomiń', 'Skip')}</button>`}` })}`;
  }
  const c = ivCfg(), row = (k, label, val) => `<div class="row ivr"><span class="grow">${label}</span><button data-a="ivset" data-k="${k}" data-d="-1" aria-label="${label}: ${tr('mniej', 'less')}">−</button><b class="x">${val}</b><button data-a="ivset" data-k="${k}" data-d="1" aria-label="${label}: ${tr('więcej', 'more')}">+</button></div>`;
  return `<div class="top"><div class="row pad"><button class="u" data-a="ivclose">${tr('Wstecz', 'Back')}</button></div></div><h1 class="x pad" style="font-size:44px;padding-top:6px;padding-bottom:16px">${tr('Interwały', 'Intervals')}</h1>
  <div class="ivp">${PRESETS().map(([k, w, p, n]) => { const on = c.kind === k; return `<button class="${on ? 'mass' : ''}" data-a="ivpick" data-v="${k}" aria-pressed="${on}"><b>${shown(k)}</b><br><span class="sm">${on ? c.n : n} × ${sTxt(on ? c.w : w)}</span></button>`; }).join('')}</div>
  <section class="mass pad ivs">${row('w', tr('Praca', 'Work'), mmss(c.w))}${row('p', tr('Przerwa', 'Rest'), mmss(c.p))}${row('n', tr('Rundy', 'Rounds'), c.n)}<p class="row sp" style="padding:20px 0;font-size:16px"><span>${tr('Razem', 'Total')}</span><b class="x" style="font-size:25px">${mmss(c.n * c.w + (c.n - 1) * c.p)}</b></p></section>
  <button class="slab x eye" data-a="ivgo">${TRI}Start</button><p class="pad" style="padding-top:18px;padding-bottom:calc(env(safe-area-inset-bottom) + 24px);line-height:21px">${tr('Najpierw 5 sekund na przygotowanie. W trakcie wystarczy dotknąć liczby albo lasu, żeby zatrzymać.', 'You get 5 seconds to get ready. While it runs, tap the number or the forest to pause.')}</p>`;
}

function progressView() {
  const seen = new Map(), cur = new Set((plan()?.workouts || []).flatMap(w => w.exercises.map(e => key(e.name))));
  const add = n => { if (!seen.has(key(n))) seen.set(key(n), n); };
  plan()?.workouts.forEach(w => w.exercises.forEach(e => add(e.name)));
  finished().forEach(s => s.ex.forEach(e => e.sets.some(x => x.done) && add(e.name)));
  of('history').forEach(h => add(h.data.name));
  const has = k => logs(seen.get(k)).length;
  const now = [...seen.keys()].filter(k => cur.has(k)), old = [...seen.keys()].filter(k => !cur.has(k)).sort();
  if (!focusEx || !seen.has(focusEx)) focusEx = now.find(has) || now[0] || old[0];
  const opt = k => `<option value="${esc(k)}" ${k === focusEx ? 'selected' : ''}>${esc(seen.get(k))}${has(k) ? '' : tr(' (brak wpisów)', ' (no entries)')}</option>`;
  let ex = `<p class="pad" style="padding-top:20px">${tr('Brak ćwiczeń. Wgraj plan.', 'No exercises. Upload a plan.')}</p>`;
  if (focusEx) {
    const l = logs(seen.get(focusEx)), time = l.some(x => x.type === 'time'), loaded = l.some(x => x.sets.some(y => y.w)), nr = x => x.r || x.s || 0;
    const top = x => loaded && !time ? Math.max(...x.sets.map(y => y.w || 0)) : Math.max(...x.sets.map(nr));
    const u = loaded && !time ? 'kg' : time ? 's' : tr('powt.', 'reps'), pts = l.map(x => ({ x: x.date, y: top(x), old: !!x.old, t: x.sets.map(y => setTxt(y, x.type)).join(', ') }));
    const last = pts.at(-1), rec = pts.length && Math.max(...pts.map(p => p.y)), first = pts.slice(-6)[0], up = pts.length > 1 && last.y - first.y;
    const say = pts.length && (last.y === rec ? `<b>${u}${pts.length > 1 ? tr(', rekord', ', record') : ''}.</b> ${up > 0 ? `${tr(`O ${f(up)} ${u} więcej niż`, `${f(up)} ${u} more than on`)} ${first.old ? tr('ok. ', 'about ') : ''}${fmt(first.x, { day: 'numeric', month: 'long' })}` : pts.length > 1 ? '' : tr('Pierwszy wynik.', 'First result.')}` : `<b>${u}.</b> ${tr('Rekord', 'Record')}: ${f(rec)} ${u}, ${pts.find(p => p.y === rec).old ? tr('ok. ', 'about ') : ''}${fmt(pts.find(p => p.y === rec).x, { day: 'numeric', month: 'short', year: 'numeric' })}`);
    ex = `<select class="x exsel" data-c="focus" aria-label="${tr('Ćwiczenie', 'Exercise')}"><optgroup label="${tr('Obecny plan', 'Current plan')}">${now.map(opt).join('')}</optgroup>${old.length ? `<optgroup label="${tr('Dawniej', 'Earlier')}">${old.map(opt).join('')}</optgroup>` : ''}</select>
    ${pts.length ? `<p class="x huge ${f(last.y).length > 4 ? 'l' : ''}">${f(last.y)}</p><p class="pad" style="padding-bottom:14px">${say}</p>${stepChart(pts.slice(-6), u)}<details class="pad"><summary>${tr('Wszystkie wyniki', 'All results')} (${pts.length})</summary><table>${[...pts].reverse().map(p => `<tr><td style="white-space:nowrap">${p.old ? tr('ok. ', 'about ') : ''}${fmt(p.x, { day: 'numeric', month: 'short', year: '2-digit' })}</td><td>${esc(p.t)}</td></tr>`).join('')}</table>${pts.some(p => p.old) ? `<p class="m sm" style="padding:8px 0 14px">${tr('Daty z „ok.” pochodzą z Excela i są przybliżone.', 'Dates with “about” come from Excel and are approximate.')}</p>` : ''}</details>` : `<p class="pad m" style="padding-top:8px;padding-bottom:20px">${tr('Pierwszy wynik pojawi się po treningu z tym ćwiczeniem.', 'The first result appears after a workout with this exercise.')}</p>`}`;
  }
  const rp = finished().filter(ropeSec).map(s => ({ x: s.date, y: ropeSec(s) }));
  const wp = weights().map(w => ({ x: w.date, y: w.kg })), wm = monday(iso()), wk = Array.from({ length: 8 }, (_, i) => { const m = addDays(wm, -7 * (7 - i)); return { m, ...weekTotals(m) }; });
  const kg = wp.at(-1)?.y, items = historyItems();
  return `${ex}
  <section class="moss row kgs"><b class="grow">${tr('Waga ciała', 'Body weight')}</b><button data-a="kg" data-d="-0.5" aria-label="${tr('Pół kilo mniej', 'Half a kilo less')}">−</button><button class="kgv" data-a="weight" aria-label="${tr('Zapisz wagę', 'Log weight')}">${kg ? `<b class="x">${f(kg, 1)}</b> kg` : tr('wpisz', 'enter')}</button><button data-a="kg" data-d="0.5" aria-label="${tr('Pół kilo więcej', 'Half a kilo more')}">+</button></section>
  <section class="pad" style="margin-top:14px"><div class="row sp"><h2>${tr('Ostatnie treningi', 'Recent workouts')}</h2>${items.length ? `<button class="u" data-a="tab" data-v="historia">${tr('Historia', 'History')}</button>` : ''}</div>${items.slice(0, 5).map(histRow).join('') || tr(`<p class="m">Tu pojawią się zakończone treningi, BJJ i boks.</p>`, '<p class="m">Finished workouts, BJJ and boxing will show up here.</p>')}</section>
  <section class="mass pad chartbox"><h2>${tr('Kalorie z treningów', 'Calories from training')}</h2><p class="m sm">${tr('Szacunek na tydzień, ponad spoczynek', 'Weekly estimate, above resting')}</p>${wk.some(w => w.gym + w.bjj + w.rope) ? `${barChart(wk)}<p class="m sm" style="margin-top:8px">${tr('Ten tydzień, kcal', 'This week, kcal')}</p>${keyRow(wk.at(-1))}` : `<p style="padding-top:8px">${tr('Pojawią się po pierwszym treningu.', 'They appear after your first workout.')}</p>`}</section>
  ${wp.length > 1 ? `<section class="pad" style="margin-top:20px"><h2>${tr('Waga, kg', 'Weight, kg')}</h2>${lineChart(wp, 'kg')}</section>` : ''}
  <section class="pad" style="margin-top:20px"><h2>${tr('Skakanka po treningu', 'Jump rope after training')}</h2>${rp.length ? `<p class="m sm">${tr('Łączny czas pracy na trening', 'Total work time per session')}</p></section>${stepChart(rp.slice(-6), 's')}` : `<p class="m" style="padding-top:4px">${tr(`Cel: ${settings().rope.sets} × ${settings().rope.sec} s. Po dwóch pełnych treningach aplikacja zaproponuje więcej.`, `Target: ${settings().rope.sets} × ${settings().rope.sec} s. After two full sessions the app suggests more.`)}</p></section>`}`;
}
// Schody od zera: wysokość stopnia to wynik, ostatni ma bursztynową krawędź
function stepChart(p, u) {
  const H = 196, w = 390 / p.length, max = Math.max(...p.map(q => q.y)) || 1; let o = '';
  p.forEach((q, i) => { const h = H * q.y / max, x = i * w, y = H + 4 - h, last = i === p.length - 1, inside = h > 44, near = { day: 'numeric', month: 'short' };
    o += `<path d="M${x.toFixed(1)} ${y.toFixed(1)}H${(x + w + .4).toFixed(1)}V${H + 4}H${x.toFixed(1)}Z" fill="#141a15"/>${last ? `<path d="M${x.toFixed(1)} ${y.toFixed(1)}H390V${(y + Math.min(9, h)).toFixed(1)}H${x.toFixed(1)}Z" fill="${EYE}"/>` : ''}<text x="${(x + w / 2).toFixed(1)}" y="${(inside ? y + (last ? 32 : 24) : y - 8).toFixed(1)}" fill="${inside ? ON : '#141a15'}" font-size="15" font-weight="${last ? 800 : 600}">${f(q.y)}</text><text x="${(x + w / 2).toFixed(1)}" y="${H + 23}" fill="#a9b1a4" font-size="12.5">${fmt(q.x, near)}</text>`; });
  return `<svg class="stairs" viewBox="0 -18 390 ${H + 50}" role="img" aria-label="${p.map(q => `${fmt(q.x)}: ${f(q.y)} ${u}`).join(', ')}"><path d="M0 ${H + 3.6}H390V${H + 32}H0Z" fill="#141a15"/>${o}<path d="M0 ${H + 4}H390" stroke="#e6e8df" stroke-opacity=".25"/></svg>`;
}
function lineChart(p, u) {
  const W = 340, H = 180, L = 36, R = 14, T = 24, B = 26, xs = p.map(q => +day(q.x)), a = Math.min(...xs), b = Math.max(...xs);
  let lo = Math.min(...p.map(q => q.y)), hi = Math.max(...p.map(q => q.y)); const raw = Math.max((hi - lo) / 3, hi * .01, .5), mag = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].map(k => k * mag).find(k => k >= raw);
  lo = Math.max(0, Math.floor(lo / st) * st); hi = Math.ceil(hi / st) * st; if (hi === lo) { hi += st; lo = Math.max(0, lo - st); }
  const X = i => b === a ? (L + W - R) / 2 : L + 6 + (xs[i] - a) / (b - a) * (W - L - R - 12), Y = v => H - B - (v - lo) / (hi - lo) * (H - T - B);
  let g = ''; for (let v = lo; v <= hi + 1e-9; v += st) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#141a15" stroke-opacity=".25"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${f(v, 1)}</text>`;
  const o = { month: 'short', year: '2-digit' }, near = b - a < 120 * 864e5 ? { day: 'numeric', month: 'short' } : o;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" data-pts="${esc(JSON.stringify(p.map((q, i) => [X(i), Y(q.y), `${fmt(q.x, { day: 'numeric', month: 'short', year: '2-digit' })}: ${f(q.y, 1)} ${u}`])))}" role="img" aria-label="${tr('Wykres, ostatnia wartość', 'Chart, latest value')} ${f(p.at(-1).y, 1)} ${u}">${g}<polyline points="${p.map((q, i) => `${X(i)},${Y(q.y)}`).join(' ')}" fill="none" stroke="#141a15" stroke-width="3"/>${p.map((q, i) => `<rect x="${X(i) - 4}" y="${Y(q.y) - 4}" width="8" height="8" fill="${i === p.length - 1 ? EYE : '#141a15'}" stroke="#141a15" stroke-width="1.5"/>`).join('')}
  <text x="${L}" y="${H - 6}">${fmt(p[0].x, near)}</text>${p.length > 1 && b > a ? `<text x="${W - R}" y="${H - 6}" text-anchor="end">${fmt(p.at(-1).x, near)}</text>` : ''}<g class="tip"></g></svg>`;
}
const BARS = { gym: ['#e6e8df', tr('Siłownia', 'Gym')], bjj: ['#6f8759', tr('BJJ i inne', 'BJJ and other')], rope: ['#a4523a', shown('Skakanka')] };
const keyRow = t => `<div class="key">${Object.entries(BARS).map(([k, [c, v]]) => `<span><i style="background:${c}"></i>${v} <b>${f(t[k], 0)}</b></span>`).join('')}</div>`;
function barChart(wk) {
  const W = 340, H = 180, B = 26, T = 24, max = Math.max(...wk.map(w => w.gym + w.bjj + w.rope)), bw = 30, gap = W / 8;
  const pts = [];
  const bars = wk.map((w, i) => { const x = gap * i + (gap - bw) / 2; let y = H - B, o = ''; const tot = w.gym + w.bjj + w.rope;
    for (const k in BARS) { const h = w[k] / max * (H - T - B); if (h > 0) { y -= h; o += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(1, h - 2)}" fill="${BARS[k][0]}"/>`; } }
    pts.push([x + bw / 2, tot ? y : H - B, `${tr('od', 'from')} ${fmt(w.m)}: ${tot} kcal`]);
    return o + `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" style="font-size:12px">${EN ? fmt(w.m) : `${day(w.m).getDate()}.${String(day(w.m).getMonth() + 1).padStart(2, '0')}`}</text>`; }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" data-pts="${esc(JSON.stringify(pts))}" role="img" aria-label="${tr('Kalorie w ośmiu ostatnich tygodniach', 'Calories over the last eight weeks')}"><line x1="0" x2="${W}" y1="${H - B}" y2="${H - B}" stroke="#e6e8df" stroke-opacity=".3"/>${bars}<g class="tip"></g></svg>`;
}
const historyItems = () => [...finished().map(s => ({ ...s, k: 's' })), ...acts().map(a => ({ ...a, k: 'a' }))].sort((a, b) => a.date === b.date ? (b.start || 0) - (a.start || 0) : a.date < b.date ? 1 : -1);
const histRow = (x, i) => `<button class="li ${i ? 'ln' : ''}" data-a="${x.k === 's' ? 'detail' : 'act'}" data-id="${x.id}">${karb(x.k === 's' ? INK.gym : INK[x.type])}<span class="g"><b>${x.k === 's' ? wnm(x.wname) : nameOf(x)}</b> <span class="m">${x.date === iso() ? tr('dziś', 'today') : fmt(x.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span></span><span class="m sm">${tr('ok.', 'about')} ${sumK(x)} kcal</span><span style="min-width:52px;text-align:right">${x.min} min</span></button>`;
function historyView() {
  return `<div class="row sp pad" style="padding-top:12px"><h1 class="x" style="font-size:35px">${tr('Historia', 'History')}</h1><button class="u" data-a="tab" data-v="postep">${tr('Wróć', 'Back')}</button></div><section class="pad" style="margin-top:10px">${historyItems().map(histRow).join('') || tr(`<p class="m">Tu pojawią się zakończone treningi, BJJ i boks.</p>`, '<p class="m">Finished workouts, BJJ and boxing will show up here.</p>')}</section>`;
}
function planView() {
  const p = plan(), wk = weekNo(), st = settings(), others = of('plan').filter(d => d.id !== st.activePlan);
  let wi = p ? p.workouts.findIndex(w => w.n === (planW ?? nextWorkout().n)) : 0; if (wi < 0) wi = 0;
  const w = p?.workouts[wi], item = (a, t, i) => `<button class="li ${i ? 'ln' : ''}" style="font-weight:650" data-a="${a}">${t}</button>`;
  return `<h1 class="x pad" style="font-size:35px;padding-top:14px">Plan${p ? ' ' + esc(p.name) : ''}</h1>${p ? `<div class="pad wks" aria-label="${tr('Bieżący tydzień', 'Current week')}">${Array.from({ length: weeksOf(p) }, (_, i) => `<button data-a="week" data-v="${i + 1}" aria-pressed="${wk === i + 1}" aria-label="${tr('Tydzień', 'Week')} ${i + 1}"><span>${weeksOf(p) > 6 ? '' : tr('tydz. ', 'wk ')}${i + 1}</span></button>`).join('')}</div>
  <div class="ptabs">${p.workouts.map((x, i) => `<button class="${i === wi ? 'on' : ''}" data-a="planw" data-n="${x.n}" aria-pressed="${i === wi}" aria-label="${wnm(x.name)}"${p.workouts.length > 4 ? ' style="padding-left:12px"' : ''}>${p.workouts.length > 4 ? wnm(x.name).replace(/^(Trening|Workout) (?=\d)/, '') : wnm(x.name)}</button>`).join('')}</div>
  <section class="mass pad cut" style="padding-top:8px;padding-bottom:16px">${w.warmup.map((x, i) => `<div class="li ${i ? 'ln' : ''}"><span>${esc(x.name)}</span>${film(x.url, x.name)}<span class="g"></span><span class="m">${tr('rozgrzewka', 'warm-up')}</span></div>`).join('')}
  ${w.exercises.map((e, ei) => `<div class="li ${ei || w.warmup.length ? 'ln' : ''}"><button data-a="editex" data-w="${wi}" data-e="${ei}" style="min-height:46px;font-weight:600" aria-label="${tr('Popraw:', 'Edit:')} ${esc(e.name)}">${esc(e.name)}</button>${film(e.url, e.name)}<span class="g"></span><span class="tv">${target(wkOf(e, wk), e)}</span></div>`).join('')}
  <button class="li ln" data-a="ropecfg"><span class="g" style="font-weight:600">${tr('Skakanka', 'Jump rope')}</span><span class="tv">${st.rope.sets} × ${st.rope.sec} s</span></button></section>
  <div class="row sp pad"><span class="m">${tr('Dotknij ćwiczenia, żeby je poprawić', 'Tap an exercise to edit it')}</span><button class="u" data-a="editex" data-w="${wi}" data-e="-1">${tr('Dodaj', 'Add')}</button></div>
  ${p.warnings?.length ? `<details class="pad"><summary>${tr('Uwagi do importu', 'Import notes')} (${p.warnings.length})</summary><ul class="sm">${p.warnings.map(x => `<li style="padding-bottom:6px">${esc(x.replace(/^(Workout|Trening)(?= ?\d)/i, tr('Trening', 'Workout')))}</li>`).join('')}</ul></details>` : ''}` : ''}
  <section class="pad" style="margin-top:8px">${item('import', tr('Wgraj plan z Excela', 'Upload plan from Excel'))}${item('template', tr('Pobierz szablon planu', 'Get the plan template'), 1)}${item('export', tr('Pobierz Excel dla trenera', 'Get Excel for your coach'), 1)}${others.length ? `<label class="ln" style="padding:10px 0;margin:0">${tr('Wcześniejszy plan', 'Earlier plan')}<select data-c="plan"><option value="">${tr('Wybierz, żeby wrócić', 'Choose to go back to it')}</option>${others.map(d => `<option value="${esc(d.id)}">${esc(d.data.name)}</option>`).join('')}</select></label>` : ''}${item('cfg', tr('Gryf i kalorie', 'Bar and calories'), 1)}${item('lang', `<span lang="${EN ? 'pl' : 'en'}">${tr('English version', 'Wersja polska')}</span>`, 1)}${item('pin', tr('Zmień PIN', 'Change PIN'), 1)}${item('backup', tr('Pobierz kopię danych', 'Download a data backup'), 1)}${item('restore', tr('Przywróć z kopii', 'Restore from backup'), 1)}<button class="li ln" style="color:var(--bad);font-weight:650" data-a="logout">${tr('Wyloguj', 'Log out')}</button></section><div class="pad ln" id="ver" style="padding-top:12px"></div>`;
}
// Wersja w telefonie i na komputerze, żeby było widać, która jest stara
async function showVersion() {
  const e = $('#ver'); if (!e) return; e.innerHTML = `<b>${tr('Wersja', 'Version')} ${VERSION}</b>`;
  let v; try { v = (await api('me')).wersja || 0; } catch { e.innerHTML += ` <span class="m">${tr('komputer niedostępny', 'computer not reachable')}</span>`; return; }
  e.innerHTML = `<b>${tr('Wersja', 'Version')} ${VERSION}</b> <span class="m">${v === VERSION ? tr('na telefonie i na komputerze', 'on your phone and on the computer') : v > VERSION ? tr(`· na komputerze jest już ${v}`, `· the computer already has ${v}`) : tr('· na komputerze działa starsza. Przebuduj kontener.', '· the computer runs an older one. Rebuild the container.')}</span>${v > VERSION ? `<br><button class="u" data-a="refresh">${tr('Wczytaj nową wersję', 'Load the new version')}</button>` : ''}`;
}
async function loginView() {
  let me = { setup: false, pin: true }; try { me = await api('me'); } catch { }
  const { setup, pin } = me;
  $('#tabs').hidden = true; $('#rest')?.remove(); $('#sheet').hidden = true;
  $('#view').className = 'full login';
  $('#view').innerHTML = `<svg class="mark" viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${MARK.map(([d, c]) => `<path d="${d}" fill="${c}"/>`).join('')}</svg>
  <div class="who"><h1 class="x">BeltOps</h1><p>${tr('Siła, spokój, kierunek.', 'Strength, calm, direction.')}</p></div>
  <form class="mass pad" id="login"><h2 id="lt">${setup ? tr('Ustaw PIN, 4 cyfry', 'Set a 4-digit PIN') : pin ? tr('Wpisz PIN', 'Enter PIN') : tr('Zaloguj się', 'Log in')}</h2><input name="u" autocomplete="username" value="dad" hidden>
  <div class="${pin ? 'pinbox' : ''}"><input type="password" name="p" required aria-labelledby="lt" ${pin ? 'inputmode="numeric" pattern="[0-9]{4}" maxlength="4"' : ''} autocomplete="${setup ? 'new' : 'current'}-password">${pin ? `<i></i><i></i><i></i><i></i>` : ''}</div><p class="err" role="alert"></p>${pin ? `<p class="m sm">${tr(`Czwarta cyfra ${setup ? 'zatwierdza' : 'loguje'} od razu`, `The fourth digit ${setup ? 'confirms' : 'logs you in'} right away`)}</p>` : `<button class="btn eye mt">${tr('Zaloguj', 'Log in')}</button>`}<div class="row sp" style="margin-top:14px"><span class="m sm">${tr('Wersja', 'Version')} ${VERSION}</span><button type="button" class="u" data-a="lang" lang="${EN ? 'pl' : 'en'}">${tr('English version', 'Wersja polska')}</button></div></form>`;
  const F = $('#login'), I = F.p, title = t => $('#lt').textContent = t; let first = null, busy = false;
  const dots = () => F.querySelectorAll('.pinbox i').forEach((e, i) => { e.className = i < I.value.length ? 'k' : i === I.value.length ? 'now' : ''; });
  const fail = m => { F.querySelector('.err').textContent = m; I.value = ''; dots(); I.focus(); };
  F.onsubmit = async e => {
    e.preventDefault(); if (busy) return; const v = I.value;
    if (setup && first === null) { first = v; title(tr('Powtórz PIN', 'Repeat the PIN')); return fail(''); }
    if (setup && first !== v) { first = null; title(tr('Ustaw PIN, 4 cyfry', 'Set a 4-digit PIN')); return fail(tr('PIN-y są różne. Zacznij od nowa.', "The PINs don't match. Start again.")); }
    busy = true;
    try { await post(setup ? 'setup' : 'login', { password: v }); I.blur(); authed = true; await sync(); render(); }
    catch (x) { fail(x.status ? x.message : tr('Brak połączenia z serwerem. Sprawdź, czy komputer i Tailscale są włączone.', "Can't reach the server. Check that the computer and Tailscale are on.")); if (setup) { first = null; title(tr('Ustaw PIN, 4 cyfry', 'Set a 4-digit PIN')); } }
    busy = false;
  };
  // czwarta cyfra zatwierdza sama
  if (pin) I.oninput = () => { I.value = I.value.replace(/\D/g, ''); dots(); if (I.value.length === 4) F.requestSubmit(); };
  dots(); I.focus();
}

/* ---------- arkusz, komunikaty, dźwięk ---------- */
function sheet(title, html, onSave, btn = tr('Zapisz', 'Save'), foot = '') {
  $('#sheet').innerHTML = `<form role="dialog" aria-modal="true" aria-label="${esc(title)}" class="${foot ? 'big' : ''}"><div class="row sp"><h2>${title}</h2><button type="button" class="u" data-a="close">${tr('Anuluj', 'Cancel')}</button></div>${html}<p class="err" role="alert"></p>${foot ? `<div class="mass sfoot row sp">${foot}<button class="btn eye">${btn}</button></div>` : onSave ? `<p class="mt" style="text-align:right"><button class="btn eye">${btn}</button></p>` : ''}</form>`;
  $('#sheet').hidden = false; sheetSave = onSave; $('#toast').classList.remove('on');
}
const closeSheet = () => { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; $('#sheet').className = ''; fitSheet(); };
// Klawiatura iPhone'a zasłania dół ekranu, a strona o tym nie wie. Arkusz zajmuje więc tylko widoczną część,
// a od pierwszego dotknięcia pola stoi u góry, gdzie klawiatura nie sięga nawet wtedy, gdy telefon nie poda jej wysokości.
const TYPED = 'input:not([type=radio]):not([type=hidden]),textarea';
function fitSheet() {
  const S = $('#sheet'), v = window.visualViewport, up = v && v.scale < 1.05 && innerHeight - v.height > 120 && !S.hidden;
  S.style.top = up ? v.offsetTop + 'px' : ''; S.style.height = up ? v.height + 'px' : '';
  if (up && S.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
}
document.addEventListener('focusin', e => { if (e.target.matches(TYPED) && e.target.closest('#sheet') && matchMedia('(pointer:coarse)').matches) { $('#sheet').className = 'typing'; fitSheet(); } });
for (const x of ['resize', 'scroll']) window.visualViewport?.addEventListener(x, fitSheet);
let toastT; const toast = m => { $('#toast').textContent = m; $('#toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('#toast').classList.remove('on'), 3200); };
let ac; const unlock = () => { try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch { } };
function beep(fr = 880, n = 1) { if (!ac) return; for (let i = 0; i < n; i++) { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * .25; o.frequency.value = fr; o.connect(g); g.connect(ac.destination); g.gain.setValueAtTime(.35, t); g.gain.exponentialRampToValueAtTime(.001, t + .2); o.start(t); o.stop(t + .21); } }
let wake; const stayAwake = async () => { try { if ((iv === 'run' && !/done|ready/.test(run?.phase) || sid && !get(sid)?.end && !partOn(get(sid)?.sauna)) && document.visibilityState === 'visible' && (!wake || wake.released)) wake = await navigator.wakeLock?.request('screen'); } catch { } };
const letSleep = () => { wake?.release?.(); wake = null; };

function restBar() {
  let e = $('#rest');
  if (!rest || !sid || $('#num')) { e?.remove(); return; }
  if (!e) { e = document.createElement('div'); e.id = 'rest'; e.innerHTML = `<div class="lane"><i></i></div><div class="in row"><span>${tr('Przerwa', 'Rest')}</span><b class="x grow"></b><button class="u" data-a="rest15">+15 s</button><button class="u" data-a="restx">${tr('Pomiń', 'Skip')}</button></div>`; document.body.append(e); }
}
function tick() {
  const c = $('#clock'), s = sid && get(sid); if (c && s) c.textContent = mmss(((s.sauna?.from || Date.now()) - s.start) / 1000);
  if (rest) { const l = (rest.end - Date.now()) / 1000; if (l <= 0) { rest = null; restBar(); beep(880, 2); } else if ($('#rest')) { $('#rest b').textContent = mmss(l); $('#rest .lane i').style.width = Math.min(100, l / rest.total * 100) + '%'; } }
  if (run) { runTick(); drawClock(); }
  drawSw();
  let over = false;
  if (s) for (const k in PART) { const b = s[k]; if (partOn(b) && Date.now() >= b.end) { s[k] = { ...partDone(b, b.min * 60), at: b.end }; put(s); beep(660, 3); over = true; } }
  if (over && $('#sheet').hidden) render(); else drawPart();
}
setInterval(tick, 250);
/* ---------- akcje ---------- */
const cur = () => get(sid), ex = () => cur().ex[step - 1];
const put = s => save(sid, 'session', s);
// czas siłowni, bez sauny
const minutes = s => { const last = Math.max(s.start, ...s.ex.flatMap(e => e.sets.map(x => x.done || 0)), s.rope.at || 0, s.boot?.at || 0), b = s.sauna, now = b?.from || (b?.sec ? Math.max(last, b.at - b.sec * 1000) : Date.now()); const end = now - last > 20 * 6e4 ? last + 5 * 6e4 : Math.max(last, now); return Math.max(1, Math.round((end - s.start) / 6e4)); };
function goStep(i) { if (i) partStop(cur(), 'boot'); step = i; const e = cur().ex[i - 1]; setI = e ? Math.max(0, e.sets.findIndex(x => !x.done)) : 0; if (e && exDone(e)) setI = e.sets.length - 1; render(); scrollTo(0, 0); }
function openSession(id) { sid = id; const s = get(id); const half = s.ex.findIndex(e => !exDone(e) && e.sets.some(x => x.done)), i = half < 0 ? s.ex.findIndex(e => !exDone(e)) : half; goStep(s.end ? 1 : s.sauna?.from || s.sauna?.sec ? s.ex.length + 2 : s.ex.some(e => e.sets.some(x => x.done)) ? (i < 0 ? s.ex.length + (s.rope.sets.every(x => x) ? 2 : 1) : i + 1) : 0); stayAwake(); }
const ropeFields = r => `<div class="two"><label>${tr('Rundy', 'Rounds')}<input name="sets" inputmode="numeric" value="${r.sets}"></label><label>${tr('Sekundy pracy', 'Seconds of work')}<input name="sec" inputmode="numeric" value="${r.sec}"></label></div><label>${tr('Przerwa, s', 'Rest, s')}<input name="rest" inputmode="numeric" value="${r.rest}"></label>`;
const int = (v, a, b, n) => { const x = parse(v); if (x == null || x < a || x > b) throw new Error(tr(`${n}: wpisz liczbę od ${a} do ${b}.`, `${n}: enter a number from ${a} to ${b}.`)); return Math.round(x); };
const good = (v, a, b, n) => { const x = parse(v); if (x == null || x < a || x > b) throw new Error(tr(`${n}: wpisz liczbę od ${a} do ${b}.`, `${n}: enter a number from ${a} to ${b}.`)); return x; };
const dateOk = v => { if (!/^\d{4}-\d\d-\d\d$/.test(v) || v > iso()) throw new Error(tr('Wybierz datę dzisiejszą lub wcześniejszą.', 'Choose today or an earlier date.')); return v; };
const setRope = (r, s) => { setSettings({ rope: r }); if (s && !s.end) { const old = s.rope.sets; s.rope.t = r; s.rope.sets = Array.from({ length: r.sets }, (_, i) => old[i] || null); put(s); } };
const A = {
  // po treningu: najpierw wynik, potem każde nowe narzędzie osobno, na końcu Dziś
  ok() { if (after.show) after.tools.shift(); if (after.tools?.length) after.show = 1; else { after = null; tab = 'dzis'; } render(); scrollTo(0, 0); },
  page(d) { page = d.v || null; render(); scrollTo(0, 0); },
  shsize(d) { share.size = d.v; render(); },
  shopt(d) { share.off.has(d.v) ? share.off.delete(d.v) : share.off.add(d.v); render(); },
  async shgo() { if (!share.blob) return toast(tr('Obrazek jeszcze się rysuje, spróbuj za chwilę.', 'The picture is still being drawn, try again in a moment.')); try { await give(share.blob, `beltops-${all().length}-${share.size === 'story' ? tr('relacja', 'story') : 'post'}.png`); } catch (e) { if (e?.name !== 'AbortError') toast(tr('Nie udało się udostępnić obrazka. Spróbuj ponownie.', "Couldn't share the picture. Try again.")); } },
  planw(d) { planW = +d.n; render(); },
  kg(d) { const l = weights().at(-1); if (!l) return A.weight(); const date = iso(), same = weights().find(w => w.date === date); save(same?.id || 'w-' + uid(), 'weight', { date, kg: Math.min(300, Math.max(30, +(l.kg + +d.d).toFixed(1))) }); render(); },
  tab(d) { tab = d.v; render(); scrollTo(0, 0); },
  close: closeSheet,
  start(d) {
    choice = null;
    const p = plan(), w = p.workouts.find(x => x.n === +d.n), wk = weekNo(), r = settings().rope, id = 's-' + uid();
    save(id, 'session', { date: iso(), start: Date.now(), planId: settings().activePlan, planName: p.name, week: wk, wn: w.n, wname: w.name, boot: partOf({}, 'boot'), sauna: partOf({}, 'sauna'), warm: w.warmup.map(x => ({ ...x })), ex: w.exercises.map(e => buildEx(e, wk, id)), rope: { t: r, sets: Array(r.sets).fill(null) } });
    unlock(); openSession(id);
  },
  resume(d) { unlock(); openSession(d.id); },
  choose(d) { choice = +d.n; render(); },
  leave() { if (run) A.ropestop(); sid = null; rest = null; letSleep(); render(); scrollTo(0, 0); },
  go(d) { goStep(+d.i); },
  warm(d) { const s = cur(); s.warm[d.i].done = !s.warm[d.i].done; put(s); render(); },
  set(d) { setI = +d.i; render(); },
  inc(d) { const s = cur(), e = ex(), x = e.sets[setI], q = e.type === 'time' ? 5 : 1; x[d.k] = d.k === 'w' ? bump(x.w || 0, e.equip, +d.d) : Math.max(1, x.r + q * d.d); carry(e, d.k); put(s); render(); },
  type(d, _, then, btn) { const e = ex(), x = e.sets[setI], w = d.k === 'w'; sheet(w ? tr('Ciężar', 'Weight') : e.type === 'time' ? tr('Czas', 'Time') : tr('Powtórzenia', 'Reps'), `<label>${w ? UNIT[e.equip] : e.type === 'time' ? tr('sekundy', 'seconds') : tr('liczba powtórzeń', 'number of reps')}<input name="v" inputmode="${w ? 'decimal' : 'numeric'}" value="${f(x[d.k])}" autofocus></label>`, fd => { const s = cur(), n = w ? good(fd.v, 0, 600, tr('Ciężar', 'Weight')) : int(fd.v, 1, 3600, tr('Wartość', 'Value')); ex().sets[setI][d.k] = n; carry(ex(), d.k); put(s); then?.(); }, btn); const i = $('#sheet input'); i.focus(); i.select(); },
  done() {
    const s = cur(), e = ex(); unlock();
    if (Date.now() - lastDone < 600) return; // podwójne stuknięcie
    if (!e.sets[setI].w && e.equip !== 'bw' && !e.zero) return A.type({ k: 'w' }, null, () => { ex().zero = 1; A.done(); }, tr(`Zapisz serię ${setI + 1}`, `Save set ${setI + 1}`));
    lastDone = Date.now(); e.sets[setI].done = Date.now(); put(s); const n = e.sets.findIndex(x => !x.done); if (n >= 0) setI = n; 
    // po ostatniej serii ćwiczenia przerwa się nie liczy: czas na przejście i nowy sprzęt
    const t = e.t.rest[0] * 1000; rest = s.end || n < 0 ? null : { end: Date.now() + t, total: t / 1000 }; render(); },
  swgo() {
    const now = Date.now(); if (now - swTap < 500) return; swTap = now; unlock(); rest = null;
    if (!sw?.t) sw = { sid, step, set: setI, t: now + 5000, a: sw?.a };
    else if (now < sw.t) sw = sw.a == null ? null : { ...sw, t: 0 };
    else {
      const sec = Math.max(1, Math.floor((now - sw.t) / 1000)), s = cur(), e = ex();
      if (twoSides(e) && sw.a == null) sw = { sid, step, set: setI, t: 0, a: sec };
      else { e.sets[setI].r = Math.min(sec, sw.a ?? sec); sw = null; put(s); return A.done(); }
    }
    stayAwake(); render();
  },
  sides() { const e = ex(), k = key(e.name); setSettings({ sides: { ...settings().sides, [k]: !twoSides(e) } }); sw = null; render(); },
  // zmiana w trakcie odliczania zachowuje to, co już zrobione
  partset(d) {
    const s = cur(), k = d.p, o = partOf(s, k), b = { ...o, kind: d.k || o.kind, min: +d.m || o.min }, add = (b.min - o.min) * 6e4;
    if (o.hold != null) b.hold = Math.max(1, o.hold + add); else if (o.end) b.end = o.end + add;
    s[k] = b; put(s); setSettings({ [k]: { kind: b.kind, min: b.min } }); render();
  },
  partgo(d) {
    unlock(); rest = null; const s = cur(), k = d.p, b = partOf(s, k), l = partLeft(b), from = b.from || Date.now();
    s[k] = partOn(b) ? { ...b, hold: Math.max(1, l) } : { kind: b.kind, min: b.min, from, end: Date.now() + l };
    put(s); if (partOn(s.sauna)) letSleep(); else stayAwake(); render();
  },
  partall(d) { const s = cur(), k = d.p, b = partOf(s, k), started = b.end || b.hold != null; s[k] = partDone(b, started ? Math.max(1, Math.round(b.min * 60 - partLeft(b) / 1000)) : b.min * 60); put(s); render(); },
  partredo(d) { const s = cur(), k = d.p; s[k] = { kind: s[k].kind, min: s[k].min }; put(s); render(); },
  undo() { const s = cur(); delete ex().sets[setI].done; rest = null; put(s); render(); },
  addset() { const s = cur(), l = ex().sets.at(-1); ex().sets.push({ w: l.w, r: l.r }); setI = ex().sets.length - 1; put(s); render(); },
  delset() { const s = cur(); ex().sets.pop(); setI = Math.min(setI, ex().sets.length - 1); put(s); render(); },
  rpe(d) { const s = cur(), first = ex().rpe == null && !s.end; ex().rpe = +d.v; put(s); if (first) goStep((queue(s)[0] ?? s.ex.length) + 1); else render(); },
  sg() { const s = cur(), e = ex(), g = suggestion(e, sid); e.sets.forEach((x, i) => { if (g.at != null) { if (i === g.at) { x.w = g.w; x.r = e.t.lo; } } else if (g.w) { x.w = g.w; x.r = e.t.lo; } else x.r += g.r; }); e.sug = 1; put(s); render(); },
  oldw(d) { const s = cur(); ex().sets.forEach(x => { if (!x.done) x.w = +d.w; }); put(s); render(); },
  // zamiana miejscami tylko w tym treningu; serie, ciężary i RPE wędrują razem z ćwiczeniem
  qswap(d) {
    const s = cur(), a = queue(s)[0], b = s.ex.findIndex(e => String(e.id) === d.id); if (a == null || b < 0 || a === b || b === step - 1) return;
    [s.ex[a], s.ex[b]] = [s.ex[b], s.ex[a]]; put(s); render(); toast(tr(`Następne: ${s.ex[a].name}`, `Next: ${s.ex[a].name}`));
  },
  swap() { const e = ex(); sheet(tr('Zamień na inne', 'Swap exercise'), `<p class="m sm mt">${tr('Tylko w tym treningu. Plan zostaje bez zmian.', 'Only in this workout. The plan stays the same.')}</p><label>${tr('Nazwa', 'Name')}<input name="name" value="${esc(e.name)}" list="names"></label><datalist id="names">${[...new Set((plan()?.workouts || []).flatMap(w => w.exercises.map(x => x.name)))].map(n => `<option>${esc(n)}</option>`).join('')}</datalist>${equipField(e.equip)}`, fd => { const s = cur(), n = fd.name.trim(); if (!n) throw new Error(tr('Wpisz nazwę.', 'Enter a name.')); Object.assign(ex(), { name: n, equip: fd.equip }); { const l = logs(n, sid).filter(x => !x.old).at(-1); ex().url = null; ex().sets.forEach((x, i) => { if (!x.done) x.w = l ? (l.sets[i] || l.sets.at(-1)).w || 0 : 0; }); } put(s); }); },
  rest15() { rest.end += 15000; rest.total += 15; tick(); }, restx() { rest = null; restBar(); },
  // jeden przycisk: Start, Stop i Wznów; działa też dotknięcie liczby i lasu
  toggle() {
    unlock(); rest = null;
    if (!mine()) { const s = cur(), r = s.rope.t, i = s.rope.sets.findIndex(x => !x); if (i < 0) return; run = { sid, w: r.sec, p: r.rest, n: r.sets, i, phase: 'prep', end: Date.now() + 5000, hold: null }; }
    else if (run.phase === 'done') return;
    else if (run.phase === 'ready') run = freshRun(run.cfg);
    else if (run.hold != null) { run.end = Date.now() + run.hold; run.hold = null; }
    else run.hold = Math.max(1, run.end - Date.now());
    keepRun(); stayAwake(); render();
  },
  skip() { if (!mine() || run.phase === 'done' || run.phase === 'ready') return; unlock(); advance(Date.now(), Math.max(1, Math.round(run.w - leftMs() / 1000))); keepRun(); render(); },
  again() { if (run && !run.sid) { run = { ...freshRun(run.cfg), phase: 'ready', hold: 0 }; letSleep(); } else { run = null; const s = cur(); s.rope.sets = s.rope.sets.map(() => null); put(s); } keepRun(); render(); },
  // wyjście ze skakanki w trakcie rundy zapisuje to, co już przeskakane
  ropestop() { if (!run?.sid) return; if (run.phase === 'work') { const d = Math.floor(run.w - leftMs() / 1000); if (d >= 5) mark(Math.min(run.w, d)); } run = null; },
  ivopen() { iv = 'setup'; render(); scrollTo(0, 0); }, ivclose() { iv = null; render(); scrollTo(0, 0); },
  ivpick(d) { const [kind, w, p, n] = PRESETS().find(x => x[0] === d.v); setSettings({ iv: { kind, w, p, n } }); render(); },
  ivset(d) { const c = ivCfg(), k = d.k, up = +d.d > 0, v = c[k], q = k === 'n' ? 1 : v - (up ? 0 : 1) >= 60 ? 15 : 5; c[k] = Math.min(k === 'n' ? 20 : 600, Math.max({ w: 5, p: 0, n: 1 }[k], v + (up ? q : -q))); setSettings({ iv: c }); render(); },
  ivgo() { const c = ivCfg(), same = PRESETS().find(x => x[0] === c.kind); unlock(); c.name = c.kind === 'Tabata' && (c.w !== same[1] || c.p !== same[2] || c.n !== same[3]) ? 'Interwały' : c.kind; run = freshRun(c); iv = 'run'; keepRun(); stayAwake(); render(); scrollTo(0, 0); },
  ivback() { if (run.sets.some(x => x)) return A.ivend(); A.ivdrop(); iv = 'setup'; render(); },
  ivend() {
    if (run.phase === 'done') return A.ivsave(); if (run.phase === 'ready') return A.ivdrop(); if (run.hold == null) A.toggle();
    const n = run.sets.filter(x => x).length, d = run.phase === 'work' ? Math.floor(run.w - run.hold / 1000) : 0; if (!n && d < 5) return A.ivdrop();
    sheet(tr('Zakończyć interwały?', 'Finish the intervals?'), `<p class="mt">${tr(`Zrobione rundy: ${n} z ${run.n}${d >= 5 ? ` i ${d} s kolejnej` : ''}. Liczą się jako trening.`, `Rounds done: ${n} of ${run.n}${d >= 5 ? ` and ${d} s of the next one` : ''}. They count as a workout.`)}</p><button type="button" class="u bad" data-a="ivdrop">${tr('Porzuć bez zapisu', 'Discard without saving')}</button>`, () => { if (d >= 5) run.sets[run.i] = d; A.ivsave(); }, tr('Zapisz trening', 'Save workout'));
  },
  ivdrop() { run = null; iv = null; keepRun(); letSleep(); closeSheet(); render(); scrollTo(0, 0); },
  ivsave() {
    const { cfg: c, sets, w, p, n, t0 } = run, cnt = sets.filter(x => x).length, sec = sets.reduce((a, b) => a + (b || 0), 0), date = iso(new Date(t0)), kg = kgOn(date), rope = c.kind === 'Skakanka', min = Math.max(1, Math.round((sec + p * (cnt - 1)) / 60)), id = 'a-' + uid();
    const tools = earn(() => save(id, 'activity', { type: c.kind === 'Boks' ? 'boks' : 'inne', date, time: hhmm(t0), start: t0, min, how: 'srednio', note: '', iv: { name: c.name, w, p, n, sets, rope }, kcal: rope ? 0 : kcal(ACT.srednio[0], min, kg), ropeSec: rope ? sec : 0, kcalRope: rope ? kcal(11.8, sec / 60, kg) : 0 }));
    run = null; iv = null; keepRun(); letSleep(); after = { id, tools }; render(); scrollTo(0, 0);
  },
  // czyści pamięć aplikacji (nie dane treningów) i wczytuje ją z komputera
  // język wybiera się w tym telefonie; teksty powstają przy starcie, więc aplikacja wczytuje się od nowa
  async lang() { try { localStorage.setItem('dad-lang', EN ? 'pl' : 'en'); if (authed) sessionStorage.setItem('dad-tab', tab); } catch { return toast(tr('Telefon nie pozwala zapamiętać języka.', "The phone won't let the app remember the language.")); } await tx('readonly', t => t.objectStore('meta').get('since')).catch(() => {}); location.reload(); },
  async refresh() { try { for (const r of await navigator.serviceWorker?.getRegistrations() || []) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); } catch { } location.reload(); },
  ropeall() { run = null; const s = cur(); s.rope.sets = s.rope.sets.map(x => x || s.rope.t.sec); s.rope.at = Date.now(); put(s); render(); },
  ropeset(d) { const i = +d.i, s0 = cur(); if (mine() && run.hold == null) return; sheet(`${tr('Runda', 'Round')} ${i + 1}`, `<label>${tr('Sekundy (0 = niezrobiona)', 'Seconds (0 = not done)')}<input name="v" inputmode="numeric" value="${s0.rope.sets[i] || s0.rope.t.sec}"></label>`, fd => { const s = cur(); s.rope.sets[i] = int(fd.v, 0, 1800, tr('Czas', 'Time')) || null; run = null; put(s); }); },
  ropeup() { setRope(ropeNext(), cur()); render(); },
  ropecfg() { if (mine() && run.hold == null) A.toggle(); sheet(tr('Cel skakanki', 'Jump rope target'), ropeFields(sid ? cur().rope.t : settings().rope), fd => { const r = { sets: int(fd.sets, 1, 20, tr('Rundy', 'Rounds')), sec: int(fd.sec, 5, 600, tr('Praca', 'Work')), rest: int(fd.rest, 0, 600, tr('Przerwa', 'Rest')) }; if (sid) run = null; setRope(r, sid && cur()); }); },
  finish() {
    if (run) A.ropestop();
    const s = cur(), m = s.end ? s.min : minutes(s), left = s.ex.filter(e => !exDone(e)).length, id = sid;
    if (!s.end && !s.ex.some(e => e.sets.some(x => x.done)) && !ropeSec(s)) return sheet(tr('Nic jeszcze nie zapisano', 'Nothing saved yet'), `<p class="mt">${tr('Ten trening jest pusty.', 'This workout is empty.')}</p><button type="button" class="u bad" data-a="drop">${tr('Porzuć trening', 'Discard workout')}</button>`);
    const notes = [left && tr(`${left} ${plural(left, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')} bez kompletu serii`, `${left} ${left === 1 ? 'exercise' : 'exercises'} with sets missing`), !ropeSec(s) && tr('skakanka niezrobiona', 'jump rope not done')].filter(Boolean);
    sheet(s.end ? tr('Popraw trening', 'Edit workout') : tr('Zakończ trening', 'Finish workout'), `${notes.length ? `<p class="m mt">${tr(`Zostało: ${notes.join(', ')}. Zapiszą się tylko serie oznaczone jako zrobione.`, `Left: ${notes.join(', ')}. Only sets marked as done will be saved.`)}</p>` : ''}<div class="two"><label>${tr('Data', 'Date')}<input type="date" name="date" value="${s.date}" max="${iso()}"></label><label>${s.sauna?.from || s.sauna?.sec ? tr('Czas bez sauny, min', 'Time without sauna, min') : tr('Czas razem, min', 'Total time, min')}<input name="min" inputmode="numeric" value="${m}"></label></div><label>${tr('Uwagi dla trenera', 'Notes for the coach')}<textarea name="note" rows="3">${esc(s.note || '')}</textarea></label>`, fd => {
      const min = int(fd.min, 1, 400, tr('Czas', 'Time')); Object.assign(s, { date: dateOk(fd.date), min, note: fd.note.trim() }); partStop(s, 'sauna'); const first = !s.end, had = owned(), end = s.end || Date.now(); s.end = end; Object.assign(s, kcalSession(s, min)); save(id, 'session', s); keepTools(); const tools = owned().filter(x => !had.includes(x));
      const p = plan(), st = settings(); let msg = '';
      if (first && s.planId === st.activePlan && s.week === weekNo() && p.workouts.every(w => doneInWeek().includes(w.n))) { if (s.week < weeksOf(p)) { setSettings({ week: { ...st.week, [st.activePlan]: s.week + 1 } }); msg = tr(`Cały tydzień planu zrobiony. Zaczynasz tydzień ${s.week + 1}.`, `The whole week of the plan is done. You're starting week ${s.week + 1}.`); } else msg = tr('To był ostatni trening planu, czas na nowy od trenera.', 'That was the last workout of the plan. Time for a new one from your coach.'); }
      sid = null; rest = null; letSleep(); scrollTo(0, 0); if (first) after = { id, msg, tools }; else toast(tr('Zapisano.', 'Saved.'));
    });
  },
  drop() { save(sid, 'session', cur(), true); sid = null; rest = null; letSleep(); closeSheet(); render(); },
  detail(d) { const s = get(d.id); sheet(wnm(s.wname), `<p class="m mts">${fmt(s.date, { weekday: 'long', day: 'numeric', month: 'long' })}, ${s.min} min, ${tr('ok.', 'about')} ${sumK(s)} kcal</p><table>${s.boot?.sec ? `<tr><td>${tr('Rozruch', 'Cardio')}</td><td>${esc(shown(s.boot.kind))}, ${sTxt(s.boot.sec)}</td></tr>` : ''}${s.ex.map(e => `<tr><td>${esc(e.name)}</td><td>${e.sets.filter(x => x.done).map(x => setTxt(x, e.type)).join(', ') || tr('pominięte', 'skipped')}${e.rpe ? `<br><span class="m">RPE ${e.rpe}</span>` : ''}</td></tr>`).join('')}<tr><td>${tr('Skakanka', 'Jump rope')}</td><td>${s.rope.sets.filter(x => x).map(x => x + ' s').join(', ') || tr('pominięta', 'skipped')}</td></tr>${s.sauna?.sec ? `<tr><td>Sauna</td><td>${sTxt(s.sauna.sec)}</td></tr>` : ''}</table>${s.note ? `<p class="mt">${esc(s.note)}</p>` : ''}<div class="row sp mt"><button type="button" class="u bad" data-a="del" data-id="${d.id}">${tr('Usuń trening', 'Delete workout')}</button><button type="button" class="btn" data-a="edits" data-id="${d.id}">${tr('Popraw', 'Edit')}</button></div>`); },
  edits(d) { closeSheet(); openSession(d.id); },
  del(d, el) { if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = tr('Dotknij ponownie, żeby usunąć', 'Tap again to delete'); return; } const x = docs.get(d.id); save(d.id, x.kind, x.data, true); closeSheet(); render(); toast(tr('Usunięto.', 'Deleted.')); },
  actgo(d) { save('a-' + uid(), 'activity', { type: d.v, date: iso(), time: hhmm(Date.now()), start: Date.now(), how: 'srednio', note: '' }); render(); toast(tr(`${NAME[d.v]}: start ${hhmm(Date.now())}. Po treningu kliknij Zakończ.`, `${NAME[d.v]}: started ${hhmm(Date.now())}. Tap Finish when you're done.`)); },
  act(d) {
    const x0 = d.id ? get(d.id) : { type: 'bjj', date: iso(), time: '', min: 75, how: 'srednio', note: '' }, live = d.id && !x0.min, el = live && Math.round((Date.now() - x0.start) / 6e4);
    const x = live ? { ...x0, min: el > 180 ? 75 : Math.max(5, el) } : x0, id = d.id || 'a-' + uid(), r = settings().rope;
    sheet(live ? `${tr('Zakończ', 'Finish')} ${NAME[x.type]}` : d.id ? tr('Popraw wpis', 'Edit entry') : tr('Zapisz trening', 'Log a workout'), `${live && el > 180 ? `<p class="m mt">${tr('Trening trwa ponad 3 godziny, więc pewnie zapomniałeś go zakończyć. Wpisz prawdziwy czas.', 'This workout has been running for over 3 hours, so you probably forgot to finish it. Enter the real time.')}</p>` : ''}${x.iv ? `<p class="mts">${nameOf(x)}: ${roundsTxt(x.iv)}</p>` : ''}<fieldset class="types">${Object.entries(NAME).map(([k, v]) => `<label class="${MASS[k]}"><input type="radio" name="type" value="${k}" ${k === x.type ? 'checked' : ''}>${v}</label>`).join('')}</fieldset>
    <div class="time"><div class="row"><input class="x" name="min" inputmode="numeric" value="${x.min}" aria-label="${tr('Czas trwania, minuty', 'Duration, minutes')}"><div><b>${tr('minut', 'minutes')}</b><span class="row"><button type="button" data-a="mins" data-d="-5" aria-label="${tr('5 minut krócej', '5 minutes less')}">−</button><button type="button" data-a="mins" data-d="5" aria-label="${tr('5 minut dłużej', '5 minutes more')}">+</button></span></div></div><div class="quick">${[60, 75, 90, 120].map(q => `<button type="button" data-a="mins" data-v="${q}"><span>${q}</span></button>`).join('')}</div></div>
    ${x.iv?.rope ? `<input type="hidden" name="how" value="${x.how}">` : `<fieldset class="mts" aria-label="${tr('Jak było', 'How it went')}">${Object.entries(ACT).map(([k, v], i) => `<label class="lv ${i ? 'ln' : ''}"><input type="radio" name="how" value="${k}" ${k === x.how ? 'checked' : ''}>${v[1]}${karb()}</label>`).join('')}</fieldset>`}
    <div class="two"><label>${tr('Data', 'Date')}<input type="date" name="date" value="${x.date}" max="${iso()}"></label><label>${tr('Początek', 'Start time')}<input type="time" name="time" value="${x.time || ''}"></label></div>
    <div class="two"><label>${tr('Skakanka po treningu', 'Jump rope after')}<select name="rope"><option value="0">${tr('Nie', 'No')}</option><option value="1" ${x.ropeSec ? 'selected' : ''}>${tr('Tak,', 'Yes,')} ${r.sets} × ${r.sec} s</option></select></label><label>${tr('Uwagi', 'Notes')}<input name="note" value="${esc(x.note)}"></label></div>${d.id ? `<button type="button" class="u bad" data-a="del" data-id="${d.id}">${tr('Usuń wpis', 'Delete entry')}</button>` : ''}`, fd => {
      const min = int(fd.min, 1, 400, tr('Czas', 'Time')), date = dateOk(fd.date), kg = kgOn(date), rs = +fd.rope ? x.ropeSec || r.sets * r.sec : 0;
      const tools = earn(() => save(id, 'activity', { type: fd.type, date, time: fd.time, start: x.start, iv: x.iv, min, how: fd.how, note: fd.note.trim(), kcal: x.iv?.rope ? 0 : kcal(ACT[fd.how][0], min, kg), ropeSec: rs, kcalRope: kcal(11.8, rs / 60, kg) })); if (live || !d.id) { after = { id, tools }; scrollTo(0, 0); } else toast(tr('Zapisano.', 'Saved.'));
    }, tr('Zapisz', 'Save'), `<span id="est"></span>`); editIv = x.iv; est();
  },
  mins(d) { const i = $('#sheet form').min; i.value = d.v || Math.min(400, Math.max(5, (parse(i.value) || 0) + +d.d)); est(); },
  weight() { const l = weights().at(-1); sheet(tr('Waga', 'Weight'), `<label>${tr('Kilogramy', 'Kilograms')}<input name="kg" inputmode="decimal" value="${l ? f(l.kg, 1) : ''}"></label><label>${tr('Data', 'Date')}<input type="date" name="date" value="${iso()}" max="${iso()}"></label>${weights().length ? `<details class="mts"><summary>${tr('Wcześniejsze wpisy', 'Earlier entries')}</summary><ul>${weights().reverse().slice(0, 30).map(w => `<li class="li"><span class="g">${fmt(w.date)}: ${f(w.kg, 1)} kg</span><button type="button" class="u bad" data-a="del" data-id="${w.id}">${tr('Usuń', 'Delete')}</button></li>`).join('')}</ul></details>` : ''}`, fd => { const kg = good(fd.kg, 30, 300, tr('Waga', 'Weight')), date = dateOk(fd.date), same = weights().find(w => w.date === date); save(same?.id || 'w-' + uid(), 'weight', { date, kg }); toast(tr('Waga zapisana.', 'Weight saved.')); }); const i = $('#sheet input'); i.focus(); i.select(); },
  week(d) { const s = settings(); setSettings({ week: { ...s.week, [s.activePlan]: +d.v } }); render(); },
  editex(d) {
    const p0 = plan(), w = p0.workouts[d.w], isNew = d.e === '-1', e = isNew ? { name: '', type: 'reps', equip: 'other', note: '', weeks: [{ sets: 3, lo: 8, hi: 12, rest: [60, 90], rpe: 7 }] } : w.exercises[d.e], t = wkOf(e, weekNo());
    sheet(isNew ? tr('Nowe ćwiczenie', 'New exercise') : tr('Popraw ćwiczenie', 'Edit exercise'), `<label>${tr('Nazwa', 'Name')}<input name="name" value="${esc(e.name)}"></label><div class="two"><label>${tr('Serie', 'Sets')}<input name="sets" inputmode="numeric" value="${t.sets}"></label><label>${tr('Przerwa, s', 'Rest, s')}<input name="rest" inputmode="numeric" value="${t.rest[0]}"></label><label>${tr('Od', 'From')}<input name="lo" inputmode="numeric" value="${t.lo}"></label><label>${tr('Do', 'To')}<input name="hi" inputmode="numeric" value="${t.hi}"></label></div><label>${tr('Liczone w', 'Counted in')}<select name="type"><option value="reps">${tr('powtórzeniach', 'reps')}</option><option value="time" ${e.type === 'time' ? 'selected' : ''}>${tr('sekundach', 'seconds')}</option></select></label>${equipField(e.equip)}<label>${tr('Link do filmu', 'Video link')}<input name="url" inputmode="url" value="${esc(e.url || '')}"></label><p class="m sm mt">${tr('Zmiana obejmie wszystkie tygodnie planu.', 'This changes every week of the plan.')}</p>${isNew ? '' : `<button type="button" class="u bad" data-a="rmex" data-w="${d.w}" data-e="${d.e}">${tr('Usuń z planu', 'Remove from plan')}</button>`}`, fd => {
      const p = clone(p0), n = fd.name.trim(), lo = int(fd.lo, 1, 600, tr('Od', 'From')), hi = int(fd.hi, 1, 600, tr('Do', 'To')); if (!n) throw new Error(tr('Wpisz nazwę.', 'Enter a name.')); if (hi < lo) throw new Error(tr('„Do” musi być nie mniejsze niż „Od”.', "“To” can't be lower than “From”.")); if (fd.url && !link(fd.url)) throw new Error(tr('Link musi zaczynać się od https://', 'The link must start with https://'));
      const wks = isNew ? Array(weeksOf(p)).fill(e.weeks[0]) : e.weeks, same = t.rest[0] === int(fd.rest, 0, 900, tr('Przerwa', 'Rest'));
      const ne = { ...e, id: e.id || 'x-' + uid(), name: n, type: fd.type, equip: fd.equip, url: fd.url || null, weeks: wks.map(k => ({ ...k, sets: int(fd.sets, 1, 15, tr('Serie', 'Sets')), lo, hi, rest: same ? k.rest : [+fd.rest, +fd.rest] })) };
      if (isNew) p.workouts[d.w].exercises.push(ne); else p.workouts[d.w].exercises[d.e] = ne; save(settings().activePlan, 'plan', p);
    });
  },
  rmex(d, el) { if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = tr('Dotknij ponownie, żeby usunąć', 'Tap again to delete'); return; } const p = clone(plan()); if (p.workouts[d.w].exercises.length < 2) return toast(tr('W treningu musi zostać choć jedno ćwiczenie.', 'A workout needs at least one exercise.')); p.workouts[d.w].exercises.splice(d.e, 1); save(settings().activePlan, 'plan', p); closeSheet(); render(); },
  cfg() { const s = settings(); sheet(tr('Ustawienia', 'Settings'), `<label>${tr('Waga gryfu, kg', 'Bar weight, kg')}<input name="bar" inputmode="decimal" value="${f(s.bar)}"></label><label>${tr('Co ile kg są hantle na siłowni', 'Dumbbell step at your gym, kg')}<input name="db" inputmode="decimal" value="${f(s.dbStep)}"></label><label>${tr('Intensywność siłowni do kalorii', 'Gym intensity for calories')}<select name="met">${[[3.5, tr('Serie po 8–15 powt., normalne przerwy', 'Sets of 8–15 reps, normal rest')], [5, tr('Ciężkie przysiady i ciągi', 'Heavy squats and deadlifts')], [6, tr('Bardzo intensywnie', 'Very intense')]].map(([v, n]) => `<option value="${v}" ${v === s.gymMet ? 'selected' : ''}>${n}</option>`).join('')}</select></label><p class="m sm mt">${tr('Kalorie liczę z Twojej wagi, czasu i tabel MET. To szacunek ponad spoczynek, nie pomiar.', "Calories come from your weight, the time and MET tables. It's an estimate above resting, not a measurement.")}</p>`, fd => setSettings({ bar: good(fd.bar, 1, 50, tr('Gryf', 'Bar')), dbStep: good(fd.db, .5, 10, tr('Hantle', 'Dumbbells')), gymMet: +fd.met })); },
  pin() {
    sheet(tr('Zmień PIN', 'Change PIN'), `<label>${tr('Obecny PIN lub hasło', 'Current PIN or password')}<input type="password" name="old" autocomplete="current-password"></label><label>${tr('Nowy PIN, 4 cyfry', 'New PIN, 4 digits')}<input type="password" name="new" class="pin" inputmode="numeric" maxlength="4" autocomplete="new-password"></label><p class="m sm mt">${tr('Inne urządzenia trzeba będzie zalogować ponownie.', 'Other devices will have to log in again.')}</p>`, fd => {
      if (!/^[0-9]{4}$/.test(fd.new)) throw new Error(tr('Nowy PIN musi mieć 4 cyfry.', 'The new PIN must have 4 digits.'));
      post('pin', { old: fd.old, new: fd.new }).then(() => toast(tr('PIN zmieniony.', 'PIN changed.')), e => toast(e.status ? e.message : tr('Zmiana PIN-u wymaga połączenia z komputerem.', 'Changing the PIN needs a connection to the computer.')));
    }, tr('Zmień', 'Change'));
  },
  import() {
    pickFile('.xlsx', async file => {
      if (/\.(xls|numbers|csv|ods|pdf)$/i.test(file.name)) return toast(tr('Zapisz plan jako .xlsx i wgraj jeszcze raz.', 'Save the plan as .xlsx and upload it again.'));
      toast(tr('Czytam arkusz…', 'Reading the sheet…')); const b = new FormData(); b.append('file', file);
      let r; try { r = await api('import', { method: 'POST', body: b, ms: 60000 }); } catch (e) { return toast(e.status ? e.message : tr('Do wgrania planu potrzebne jest połączenie z komputerem.', 'Uploading a plan needs a connection to the computer.')); }
      const sh = r.sheets, rest = t => t.rest[0] === t.rest[1] ? t.rest[0] : t.rest.join('–');
      // cały odczytany plan, żeby pomyłkę było widać przed użyciem
      const info = i => `<p class="mt"><b>${sh[i].workouts.length} ${treningow(sh[i].workouts.length)}, ${weeksOf(sh[i])} ${plural(weeksOf(sh[i]), 'tydzień', 'tygodnie', 'tygodni', 'week', 'weeks')}.</b> ${tr('Sprawdź, czy wszystko się zgadza.', 'Check that everything is right.')}</p>${sh[i].warnings.length ? `<div class="warn">${sh[i].warnings.map(w => `<p class="sm">${esc(w)}</p>`).join('')}</div>` : ''}${sh[i].workouts.map(w => `<details><summary>${wnm(w.name)}, ${w.exercises.length} ${plural(w.exercises.length, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń', 'exercise', 'exercises')}</summary><table class="sm">${w.exercises.map(e => { const t = e.weeks[0]; return `<tr><td>${esc(e.name)}</td><td>${target(t, e)}${t.rpe ? `, RPE ${f(t.rpe)}` : ''}<br><span class="m">${tr('przerwa', 'rest')} ${rest(t)} s</span></td></tr>`; }).join('')}</table></details>`).join('')}`;
      sheet(tr('Wgraj plan', 'Upload plan'), `<label>${tr('Arkusz', 'Sheet')}<select name="i" id="shp">${sh.map((s, i) => `<option value="${i}" ${i === sh.length - 1 ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label><div id="shi">${info(sh.length - 1)}</div><p class="m sm mt">${tr('Dotychczasowe wyniki zostają.', 'Your results so far stay.')}</p>`, fd => { const id = 'plan-' + uid(), s = settings(); choice = planW = null; save(id, 'plan', sh[+fd.i]); setSettings({ activePlan: id, week: { ...s.week, [id]: 1 } }); toast(tr(`Plan ${sh[+fd.i].name} gotowy.`, `Plan ${sh[+fd.i].name} is ready.`)); }, tr('Użyj tego planu', 'Use this plan'));
      $('#shp').onchange = e => $('#shi').innerHTML = info(+e.target.value);
    });
  },
  async export() { await sync(); if (!online) return toast(tr('Do pobrania Excela potrzebne jest połączenie z komputerem.', 'Getting the Excel file needs a connection to the computer.')); try { const r = await fetch('/api/export.xlsx', { headers: { 'X-Lang': LANG }, signal: AbortSignal.timeout(60000) }); if (!r.ok) throw 0; await give(await r.blob(), `beltops-${iso()}.xlsx`); } catch (e) { if (e?.name !== 'AbortError') toast(tr('Nie udało się pobrać pliku. Spróbuj ponownie.', "Couldn't download the file. Try again.")); } },
  async template() { try { const r = await fetch(tr('/szablon-planu.xlsx', '/plan-template.xlsx'), { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw 0; await give(await r.blob(), tr('BeltOps-szablon-planu.xlsx', 'BeltOps-plan-template.xlsx')); } catch (e) { if (e?.name !== 'AbortError') toast(tr('Do pobrania szablonu potrzebne jest połączenie z komputerem.', 'Getting the template needs a connection to the computer.')); } },
  async backup() { try { await give(new Blob([JSON.stringify({ app: 'treningi', docs: [...docs.values()].map(({ dirty, ...d }) => d) })], { type: 'application/json' }), `beltops-${tr('kopia', 'backup')}-${iso()}.json`); } catch (e) { if (e?.name !== 'AbortError') toast(tr('Nie udało się zapisać kopii. Spróbuj ponownie.', "Couldn't save the backup. Try again.")); } },
  restore() { pickFile('.json', async file => { let d; try { d = JSON.parse(await file.text()); if (d.app !== 'treningi' || !Array.isArray(d.docs)) throw 0; d.docs = d.docs.filter(x => typeof x?.id === 'string' && x.id && x.id.length <= 80 && KINDS.includes(x.kind) && x.data && typeof x.data === 'object' && !Array.isArray(x.data)); if (!d.docs.length) throw 0; } catch { return toast(tr('To nie jest kopia z tej aplikacji.', 'This is not a backup from this app.')); } sheet(tr('Przywróć z kopii', 'Restore from backup'), `<p class="mt">${tr(`Kopia ma ${d.docs.length} wpisów. Zastąpią one wersje w aplikacji. Wpisy, których nie ma w kopii, zostaną.`, `Entries in the backup: ${d.docs.length}. They replace the versions in the app. Entries that are not in the backup stay.`)}</p>`, () => { for (const x of d.docs) save(x.id, x.kind, x.data, !!x.deleted); toast(tr('Przywrócono.', 'Restored.')); }, tr('Przywróć', 'Restore')); }); },
  async logout(d, el) { await sync(); if (dirty().length && !el.dataset.sure) { el.dataset.sure = 1; el.textContent = tr(`Niewysłane zmiany: ${dirty().length}. Wyloguj i usuń je`, `Unsent changes: ${dirty().length}. Log out and delete them`); return; } try { await post('logout', {}); } catch { return toast(tr('Wylogowanie wymaga połączenia.', 'Logging out needs a connection.')); } await tx('readwrite', t => { t.objectStore('docs').clear(); t.objectStore('meta').clear(); }); location.reload(); },
};
const KINDS = ['plan', 'session', 'activity', 'weight', 'settings', 'history'];
const equipField = v => `<label>${tr('Sprzęt', 'Equipment')}<select name="equip">${Object.entries(tr({ bb: 'Sztanga (pokazuj talerze)', db: 'Hantle', kb: 'Kettlebell', bw: 'Masa ciała', other: 'Maszyna, wyciąg, inne' }, { bb: 'Barbell (show plates)', db: 'Dumbbells', kb: 'Kettlebell', bw: 'Bodyweight', other: 'Machine, cable, other' })).map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
// zmiana w jednej serii przechodzi na kolejne niezrobione
const carry = (e, k) => { if (!e.sets[setI].done) e.sets.forEach((x, i) => { if (i > setI && !x.done) x[k] = e.sets[setI][k]; }); };
function pickFile(accept, fn) { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.style.display = 'none'; document.body.append(i); i.onchange = () => { i.files[0] && fn(i.files[0]); i.remove(); }; i.click(); }
async function give(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (e) {
      // plik powstawał zbyt długo i iPhone chce nowego dotknięcia
      if (e?.name !== 'NotAllowedError') throw e;
      return sheet(tr('Plik gotowy', 'File ready'), `<p class="mt">${esc(name)}</p>`, () => { navigator.share({ files: [file] }).catch(x => x?.name !== 'AbortError' && toast(tr('Nie udało się zapisać pliku. Spróbuj ponownie.', "Couldn't save the file. Try again."))); }, tr('Zapisz albo wyślij', 'Save or send'));
    }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000); }
let editIv = null;
function est() {
  const F = $('#sheet form'); if (!F || !$('#est')) return; const m = parse(F.min.value) || 0, kg = kgOn(F.date.value || iso()), r = settings().rope, rope = +F.rope.value ? kcal(11.8, (editIv?.rope ? editIv.sets.reduce((a, b) => a + (b || 0), 0) : r.sets * r.sec) / 60, kg) : 0;
  $('#est').innerHTML = `<b class="x">${(editIv?.rope ? 0 : kcal(ACT[F.how.value][0], m, kg)) + rope}</b> ${tr('kcal, szacunek', 'kcal, estimate')}`; F.min.className = 'x' + (F.min.value.length > 2 ? ' l' : ''); F.querySelectorAll('.quick button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === F.min.value));
}

// Gdy aplikacji YouTube nie ma w telefonie, po chwili pojawia się zwykły link
function filmHelp(u) { setTimeout(() => { if (document.visibilityState !== 'visible') return; const t = $('#toast'); t.innerHTML = `${tr('Film się nie otworzył?', "Video didn't open?")} <a href="${esc(u)}" target="_blank" rel="noopener">${tr('Otwórz w przeglądarce', 'Open in browser')}</a>`; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 7000); }, 3000); }
document.addEventListener('click', e => {
  const v = e.target.closest('[data-film]'); if (v) { filmHelp(v.dataset.film); return; }
  const b = e.target.closest('[data-a]'); if (b) { A[b.dataset.a](b.dataset, b); return; }
  if (e.target.id === 'sheet') closeSheet();
});
document.addEventListener('submit', e => { if (!e.target.closest('#sheet')) return; e.preventDefault(); if (!sheetSave) return; try { sheetSave(Object.fromEntries(new FormData(e.target))); closeSheet(); render(); } catch (x) { e.target.querySelector('.err').textContent = x.message; } });
document.addEventListener('input', est);
document.addEventListener('change', e => { const c = e.target.dataset.c; if (c === 'focus') { focusEx = e.target.value; render(); } if (c === 'plan' && e.target.value) { setSettings({ activePlan: e.target.value }); render(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
document.addEventListener('pointerdown', tip); document.addEventListener('pointermove', tip);
function tip(e) {
  const c = e.target.closest?.('.chart'); if (!c) return;
  const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 340, p = JSON.parse(c.dataset.pts).reduce((a, b) => Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a);
  c.querySelector('.tip').innerHTML = `<line x1="${p[0]}" x2="${p[0]}" y1="20" y2="154" stroke="currentColor" stroke-dasharray="3 3"/><circle cx="${p[0]}" cy="${p[1]}" r="5" fill="none" stroke="currentColor" stroke-width="2"/><text class="hl" y="13" x="${Math.min(262, Math.max(78, p[0]))}" text-anchor="middle">${esc(p[2])}</text>`;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { sync(); stayAwake(); swReg?.update().catch(() => {}); if ($('#sheet').hidden) render(); } });
addEventListener('online', sync); setInterval(() => document.visibilityState === 'visible' && authed && (dirty().length || !online) && sync(), 30000);

let swReg;
await openDb().catch(() => toast(tr('Pamięć telefonu niedostępna. Wpisy przetrwają tylko, gdy trafią na komputer.', 'Phone storage is unavailable. Entries only survive once they reach the computer.')));
// Pierwszy start zapamiętuje język telefonu, ale kto już miał tu treningi, zostaje przy polskim
if (!savedLang()) { const l = docs.size ? 'pl' : LANG; try { localStorage.setItem('dad-lang', l); } catch { } if (l !== LANG && savedLang() === l) { location.reload(); await new Promise(() => {}); } }
try { const t = sessionStorage.getItem('dad-tab'); sessionStorage.removeItem('dad-tab'); if (t in TABS) tab = t; } catch { }
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) {
  // nowa wersja aplikacji wczytuje się sama, ale nie w trakcie treningu ani wpisywania
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !sid && !run && !iv && !page && !after && $('#sheet').hidden && !$('#login')?.p.value) location.reload(); });
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(r => { swReg = r; }).catch(() => {});
}
// interwały przerwane zamknięciem aplikacji wracają zatrzymane
try { const r = JSON.parse(localStorage.getItem('dad-interwaly')); if (r?.sets) { run = r; iv = 'run'; if (r.phase !== 'done') run.hold ??= Math.max(1000, r.end - Date.now()); } } catch { }
if (docs.size) { const a = active(); render(); if (a && !iv) openSession(a.id); }
await sync();
if (online && authed && docs.size) keepTools(); // dawne treningi też zdobywają narzędzia
if (authed && !docs.size) { if (online) render(); else loginView(); }
