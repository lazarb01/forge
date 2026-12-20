'use strict';
/* DISCIPLINA (repo: forge) — private, local-first discipline log.
   DATA COMPATIBILITY: the storage key, the {salt,iv,data} envelope, PBKDF2-SHA256 600k -> AES-GCM-256
   and all existing fields are unchanged since v1. New fields are added only through migrate(). */

const APP_VERSION = '2.4.1';
const KEY = 'forge-v1';                   // never rename: existing encrypted records live here
const SAFETY_PREFIX = 'forge-v1-safety-'; // encrypted copies kept before a migration or a restore
const SCHEMA = 3;
const TYPES = ['Gym', 'BJJ', 'Run'];
const TYPE_LABEL = { Gym: 'Strength', BJJ: 'Jiu-jitsu', Run: 'Run' };
const METRICS = ['Mood', 'Energy', 'Sleep', 'Craving', 'Stress'];
const HIGH_IS_BAD = ['Craving', 'Stress'];
const MILESTONES = [1, 3, 7, 14, 30, 60, 90, 180, 365, 500, 730, 1000, 1461, 1826];
const MIN = 60000, HOUR = 3600000, DAY_MS = 86400000, WEEK_MS = 7 * DAY_MS, AUTOLOCK_MS = 5 * MIN, EVENING_HOUR = 22;
const KINDS = ['alcohol', 'smoking'];
const KIND = {
  alcohol: { label: 'Alcohol', free: 'Alcohol-free', event: 'Alcohol recorded', slip: 'Record alcohol use', unit: 'drink' },
  smoking: { label: 'Smoking', free: 'Smoke-free', event: 'Smoking recorded', slip: 'Record smoking', unit: 'cigarette' },
};
const UNITS = {
  blocks: { label: 'Study blocks', hint: '1 block = 90 min', one: 'block', many: 'blocks', chips: [1, 2, 3, 4] },
  tasks: { label: 'Tasks', hint: 'problems, exercises', one: 'task', many: 'tasks', chips: [5, 10, 20, 30] },
  pages: { label: 'Pages', hint: 'from notes or a book', one: 'page', many: 'pages', chips: [5, 10, 20, 50] },
};

/* Health timeline. Population-level findings from public-health sources; wording keeps their limits. */
const HEALTH = {
  smoking: [
    { at: 20 * MIN, when: '20 minutes', you: 'Your heart rate and blood pressure have already dropped.', text: 'Heart rate and blood pressure drop.', src: 'WHO' },
    { at: 12 * HOUR, when: '12 hours', you: 'The carbon monoxide in your blood is back to normal. Smokers carry 4 to 15 times more of it, so your muscles and brain now get that oxygen back.', text: 'Carbon monoxide in the blood falls to a normal level; oxygen rises.', src: 'WHO · Cleveland Clinic' },
    { at: 2 * DAY_MS, when: '2 days', you: 'Your taste and smell are getting sharper. Food can taste better again.', text: 'Taste and smell improve.', src: 'NHS' },
    { at: 3 * DAY_MS, when: '3 days', you: 'Breathing is easier: the airways in your lungs have started to relax and your energy is rising. The hardest withdrawal days are behind you.', text: 'Bronchial tubes relax, breathing gets easier, energy increases. Withdrawal peaks in the first 3 days.', src: 'NHS · US National Cancer Institute' },
    { at: 14 * DAY_MS, when: '2 weeks', you: 'Your circulation is improving and your lungs are working better. Blood reaches your hands, feet and muscles more easily, and it keeps improving up to 12 weeks.', text: 'Between 2 and 12 weeks, circulation improves and lung function increases.', src: 'WHO' },
    { at: 28 * DAY_MS, when: '28 days', you: 'You are past 28 days. People who reach this point are 5 times more likely to stay smoke-free for good.', text: 'Reaching 28 days smoke-free makes quitting for good 5 times more likely.', src: 'NHS' },
    { at: 42 * DAY_MS, when: '6 weeks', you: 'Your "good" HDL cholesterol has gone up. Across dozens of studies it rises soon after quitting, and in a 1-year trial it rose about 5% despite weight gain.', text: 'HDL cholesterol rises soon after quitting.', src: 'Biomarker Research 2013 (meta-analysis) · American Heart Journal 2011' },
    { at: 90 * DAY_MS, when: '3 months', you: 'Coughing, wheezing and breathlessness are fading as your lung function climbs by up to 10%.', text: 'Between 3 and 9 months, lung function increases by up to 10%; cough and wheeze improve.', src: 'NHS · WHO' },
    { at: 365 * DAY_MS, when: '1 year', you: 'Your risk of a heart attack is now about half of what it would be if you still smoked.', text: 'Risk of coronary heart disease is about half that of a smoker.', src: 'WHO' },
    { at: 5 * 365 * DAY_MS, when: '5 years', you: 'Your stroke risk is falling toward that of someone who never smoked.', text: 'Stroke risk falls to that of a non-smoker 5 to 15 years after quitting.', src: 'WHO' },
    { at: 10 * 365 * DAY_MS, when: '10 years', you: 'Your lung cancer risk is about half that of a smoker, and risk of mouth, throat, oesophagus, bladder and pancreas cancer is lower too.', text: 'Lung cancer risk is about half that of a smoker.', src: 'WHO' },
    { at: 15 * 365 * DAY_MS, when: '15 years', you: 'Your heart disease risk is now the same as a non-smoker’s.', text: 'Risk of coronary heart disease is that of a non-smoker.', src: 'WHO' },
  ],
  alcohol: [
    { at: 1 * DAY_MS, when: '1 day', you: 'After long, heavy drinking, withdrawal peaks at 24–48 hours; confusion, hallucinations or seizures need urgent medical care.', text: 'After heavy drinking, withdrawal peaks 24–48 hours after the last drink.', src: 'Harvard Health' },
    { at: 4 * DAY_MS, when: '4 days', you: 'The physical peak is behind you. Mild withdrawal usually lasts no more than 3 days.', text: 'Mild withdrawal usually lasts no more than 3 days after it starts.', src: 'Carlat Report (clinical fact sheet)' },
    { at: 7 * DAY_MS, when: '1 week', min: 14, you: 'Your blood pressure is coming down. In 36 trials, people who drank heavily and cut back lowered their top blood pressure number by up to 5.5 mmHg.', text: 'Cutting heavy drinking lowers systolic blood pressure (up to 5.5 mmHg in those drinking 6+ drinks a day).', src: 'Lancet Public Health 2017 · 36 trials, 2,865 people' },
    { at: 14 * DAY_MS, when: '2 weeks', you: 'If alcohol had put fat in your liver, it should now be back to normal. Two weeks without alcohol is what it takes.', text: 'Alcohol-related fatty liver should return to normal after 2 weeks without alcohol.', src: 'NHS inform' },
    { at: 15 * DAY_MS, when: '2 weeks', you: 'Your brain is rebuilding. MRI scans showed gray matter volume starting to return within the first 14 days without alcohol.', text: 'Brain gray matter volume begins to recover within 14 days of abstinence.', src: 'Alcohol Clin Exp Res 2013 · 49 patients in alcohol treatment' },
    { at: 28 * DAY_MS, when: '4 weeks', you: 'Your liver enzyme GGT, which drinking pushes up, returns to normal within 2–6 weeks. A doctor’s blood test would now show a calmer liver.', text: 'GGT (liver enzyme raised by drinking) returns to normal 2–6 weeks after stopping.', src: 'Clinical biomarker review (PMC)' },
    { at: 30 * DAY_MS, when: '1 month', you: 'In 94 regular drinkers who stopped for a month, insulin resistance fell 26%, blood pressure 6% and weight 1.5%, and two cancer-linked growth factors dropped sharply.', text: 'One month without alcohol lowered insulin resistance (−26%), blood pressure (−6%), weight (−1.5%) and cancer-related growth factors.', src: 'BMJ Open 2018 · 94 regular drinkers' },
    { at: 90 * DAY_MS, when: '3 months', you: 'A liver with alcohol-related fat needs several months off to fully heal its damaged cells. You have given it that time.', text: 'After several months off alcohol, a fatty liver can fully heal its damaged cells.', src: 'British Liver Trust' },
    { at: 180 * DAY_MS, when: '6 months', you: 'Your cells are repairing. After heavy drinking, DNA damage in blood cells falls within months to years of stopping, and you are inside that window.', text: 'After heavy drinking, DNA damage in blood cells decreases within a few months to several years of stopping.', src: 'IARC (WHO cancer agency) 2024' },
    { at: 365 * DAY_MS, when: '1 year', you: 'Stopping alcohol lowers the risk of mouth and oesophageal cancer, and the benefit grows the longer you stay alcohol-free.', text: 'Stopping alcohol lowers the risk of mouth and oesophageal cancer; long-term cessation shows the clearest effect.', src: 'IARC (WHO cancer agency) 2024' },
  ],
};
/* items with min: shown only when the old weekly habit was at least that many beers */
const healthItems = k => HEALTH[k].filter(i => !i.min || (k === 'alcohol' && state.drinks >= i.min));

const $ = s => document.querySelector(s);
const app = $('#app'), nav = $('#nav'), modal = $('#modal'), toastEl = $('#toast');
const enc = new TextEncoder(), dec = new TextDecoder();

let state = null, key = null, salt = null, queue = Promise.resolve();
let view = 'Today', month = new Date(), yearMode = false, period = 30, search = '', trainFilter = 'All', hiddenAt = 0;
let heroKind = null, historyMode = 'calendar';

/* ---------- utilities ---------- */
const pad = n => String(n).padStart(2, '0');
const day = d => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const today = () => day(new Date());
const parse = d => new Date(d + 'T12:00:00');
const shift = (d, n) => { const x = parse(d); x.setDate(x.getDate() + n); return day(x); };
const utc = d => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd); };
const daysBetween = (a, b) => Math.round((utc(a) - utc(b)) / DAY_MS);
const weekStartOf = d => shift(d, -((parse(d).getDay() + 6) % 7));
const weekStart = () => weekStartOf(today());
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, d = 0) => { const n = Number(v); return v !== '' && v !== null && v !== undefined && Number.isFinite(n) ? n : d; };
const nf = n => Math.round(n).toLocaleString('en-GB');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmt = d => parse(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtShort = d => parse(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const fmtLong = d => parse(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtDay = d => parse(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const toLocalInput = iso => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const hours = mins => (mins / 60).toFixed(1).replace(/\.0$/, '');
const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const fmtIn = ms => ms < HOUR ? plural(Math.ceil(ms / MIN), 'minute') : ms < DAY_MS ? plural(Math.ceil(ms / HOUR), 'hour')
  : ms < 120 * DAY_MS ? plural(Math.ceil(ms / DAY_MS), 'day') : ms < 730 * DAY_MS ? plural(Math.round(ms / (30.44 * DAY_MS)), 'month') : plural(Math.round(ms / (365.25 * DAY_MS)), 'year');
const unitWord = (u, n) => n === 1 ? UNITS[u].one : UNITS[u].many;
const n1 = n => Number.isInteger(n) ? String(n) : n.toFixed(1);

const ic = (p, s = 22) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${p}</svg>`;
const I = {
  Today: ic('<path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z"/>'),
  Training: ic('<path d="M6.5 7v10M3.5 9.5v5M17.5 7v10M20.5 9.5v5M6.5 12h11"/>'),
  Study: ic('<path d="M3.5 9 12 5l8.5 4-8.5 4z"/><path d="M7 11v4.5c1.5 1.3 3.2 2 5 2s3.5-.7 5-2V11M20.5 9v5"/>'),
  History: ic('<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>'),
  Insights: ic('<path d="M5 19v-7M12 19V5M19 19v-5"/>'),
  settings: ic('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  lock: ic('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
  close: ic('<path d="M6 6l12 12M18 6 6 18"/>', 20),
  plus: ic('<path d="M12 5v14M5 12h14"/>', 24),
  plusS: ic('<path d="M12 6v12M6 12h12"/>', 18),
  chev: ic('<path d="m9 6 6 6-6 6"/>', 18),
  left: ic('<path d="m15 6-6 6 6 6"/>', 20),
  right: ic('<path d="m9 6 6 6-6 6"/>', 20),
  check: ic('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 18),
};
const MARK = `<svg class="mark" viewBox="0 0 192 192" aria-hidden="true"><rect x="52" y="44" width="26" height="104" fill="currentColor"/><path d="M88 44h20a52 52 0 0 1 0 104H88v-24h20a28 28 0 0 0 0-56H88z" fill="currentColor"/></svg>`;

/* ---------- crypto & storage (format unchanged) ---------- */
const b64 = a => btoa(Array.from(new Uint8Array(a), x => String.fromCharCode(x)).join(''));
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function derive(pass, s) {
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: s, iterations: 600000, hash: 'SHA-256' },
    await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']),
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function openBlob(raw, pass) {
  const x = JSON.parse(raw);
  if (!x || !x.salt || !x.iv || !x.data) throw Error('format');
  const s = un64(x.salt), k = await derive(pass, s);
  const st = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(x.iv) }, k, un64(x.data))));
  return { state: st, key: k, salt: s };
}
function save() {
  const snapshot = JSON.stringify(state), k = key, s = salt;
  queue = queue.catch(() => {}).then(async () => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(snapshot));
    localStorage.setItem(KEY, JSON.stringify({ salt: b64(s), iv: b64(iv), data: b64(cipher) }));
  });
  return queue.catch(e => { alert('Could not save on this device. Keep the app open, then create a backup.'); throw e; });
}
function safetyCopy(tag, overwrite = false) {
  try {
    const raw = localStorage.getItem(KEY), k = SAFETY_PREFIX + tag;
    if (raw && (overwrite || !localStorage.getItem(k))) localStorage.setItem(k, raw);
  } catch { /* storage full: the main record is untouched */ }
}
function fresh(start) {
  return { schemaVersion: SCHEMA, start, drinks: 0, spend: 0, beerCalories: 215, goals: { Gym: 4, BJJ: 3, Run: 0 }, target: 90, training: [], journal: {}, drinking: [], previous: [], lastBackup: null,
    tracks: { alcohol: true, smoking: false }, smoking: { start: null, perDay: 0, packPrice: 0, perPack: 20, target: 90, previous: [], relapses: [] }, exams: [] };
}
const isDateish = s => typeof s === 'string' && !isNaN(new Date(s));
/* Idempotent: running it twice gives the same result. Never deletes records. */
function migrate(s) {
  if (!s || typeof s !== 'object' || typeof s.start !== 'string' || isNaN(new Date(s.start))) throw Error('records');
  const before = JSON.stringify(s);
  // --- schema 2 (v2.3)
  s.drinks = Math.max(0, num(s.drinks));
  s.spend = Math.max(0, num(s.spend));
  s.beerCalories = Math.max(0, num(s.beerCalories, 215));
  s.target = num(s.target) > 0 ? num(s.target) : 90;
  const g = s.goals && typeof s.goals === 'object' ? s.goals : {};
  s.goals = { ...g };
  for (const t of TYPES) s.goals[t] = Math.max(0, num(g[t], { Gym: 4, BJJ: 3, Run: 0 }[t]));
  if (!Array.isArray(s.training)) s.training = [];
  if (!Array.isArray(s.drinking)) s.drinking = [];
  if (!Array.isArray(s.previous)) s.previous = [];
  if (!s.journal || typeof s.journal !== 'object' || Array.isArray(s.journal)) s.journal = {};
  s.training = s.training.map(t => {
    if (!t || typeof t !== 'object') return t;
    const x = { ...t };
    const i = num(x.intensity, NaN);
    x.intensity = i >= 1 && i <= 10 ? i : null;
    if (x.type === 'BJJ') {
      x.style = x.style === 'Gi' || x.style === 'No-Gi' ? x.style : null;
      x.rounds = num(x.rounds, NaN); if (!Number.isFinite(x.rounds)) x.rounds = null;
    } else { x.style = null; x.rounds = null; }
    x.notes = typeof x.notes === 'string' ? x.notes : (x.notes == null ? '' : String(x.notes));
    x.minutes = Math.max(0, num(x.minutes));
    if (!x.id) x.id = crypto.randomUUID();
    return x;
  });
  for (const d of Object.keys(s.journal)) {
    const j = s.journal[d];
    if (!j || typeof j !== 'object') continue;
    for (const m of METRICS) { const v = num(j[m], NaN); j[m] = v >= 1 && v <= 5 ? v : null; }
    j.notes = typeof j.notes === 'string' ? j.notes : '';
    j.tags = typeof j.tags === 'string' ? j.tags : '';
  }
  s.lastBackup = typeof s.lastBackup === 'string' ? s.lastBackup : null;
  // --- schema 3 (v2.4): tracking choice, smoking, exams. Defaults keep v2.3 behaviour.
  const tr = s.tracks && typeof s.tracks === 'object' ? s.tracks : {};
  s.tracks = { ...tr, alcohol: tr.alcohol !== false, smoking: tr.smoking === true };
  const sm = s.smoking && typeof s.smoking === 'object' ? s.smoking : {};
  s.smoking = { ...sm,
    start: isDateish(sm.start) ? sm.start : null,
    perDay: Math.max(0, num(sm.perDay)), packPrice: Math.max(0, num(sm.packPrice)),
    perPack: num(sm.perPack) > 0 ? num(sm.perPack) : 20, target: num(sm.target) > 0 ? num(sm.target) : 90,
    previous: Array.isArray(sm.previous) ? sm.previous : [], relapses: Array.isArray(sm.relapses) ? sm.relapses : [] };
  if (!s.smoking.start) s.tracks.smoking = false;
  if (!Array.isArray(s.exams)) s.exams = [];
  s.exams = s.exams.filter(e => e && typeof e === 'object').map(e => {
    const x = { ...e };
    if (!x.id) x.id = crypto.randomUUID();
    x.name = typeof x.name === 'string' && x.name.trim() ? x.name : 'Exam';
    if (!validDate(x.date)) x.date = today();
    if (!UNITS[x.unit]) x.unit = 'blocks';
    x.total = num(x.total) > 0 ? num(x.total) : null;
    x.baseline = Math.max(0, num(x.baseline));
    x.created = validDate(x.created) ? x.created : today();
    x.archived = x.archived === true;
    x.logs = (Array.isArray(x.logs) ? x.logs : []).filter(l => l && typeof l === 'object').map(l => ({ ...l, id: l.id || crypto.randomUUID(), date: validDate(l.date) ? l.date : x.created, amount: Math.max(0, num(l.amount)) }));
    return x;
  });
  s.schemaVersion = Math.max(SCHEMA, num(s.schemaVersion));
  return JSON.stringify(s) !== before;
}

/* ---------- streaks (alcohol uses the original v1 fields) ---------- */
function K(kind) {
  if (kind === 'smoking') {
    const o = state.smoking;
    return { kind, get start() { return o.start; }, set start(v) { o.start = v; }, get previous() { return o.previous; }, set previous(v) { o.previous = v; },
      get events() { return o.relapses; }, set events(v) { o.relapses = v; }, get target() { return o.target; } };
  }
  return { kind, get start() { return state.start; }, set start(v) { state.start = v; }, get previous() { return state.previous; }, set previous(v) { state.previous = v; },
    get events() { return state.drinking; }, set events(v) { state.drinking = v; }, get target() { return state.target; } };
}
const tracked = () => KINDS.filter(k => state.tracks[k] && (k === 'alcohol' || state.smoking.start));
const elapsedK = k => Math.max(0, Date.now() - new Date(K(k).start));
const daysK = k => Math.floor(elapsedK(k) / DAY_MS);
const periodDays = p => Math.floor((new Date(p.end) - new Date(p.start)) / DAY_MS);
function statusK(k, d) {
  const r = K(k);
  if (!r.start) return '';
  if (r.events.includes(d)) return 'event';
  if (d >= day(r.start) && d <= today()) return 'free';
  return r.previous.some(p => d >= day(p.start) && d < day(p.end)) ? 'free' : '';
}
function dayStatus(d) {
  const s = tracked().map(k => statusK(k, d));
  return s.includes('event') ? 'drink' : s.includes('free') ? 'sober' : '';
}
function milestones(d, target) {
  const all = [...new Set([...MILESTONES, target])].sort((a, b) => a - b);
  return { next: all.find(m => m > d) ?? null, prev: [...all].reverse().find(m => m <= d) ?? 0, reached: MILESTONES.filter(m => m <= d) };
}
function health(k) {
  const el = elapsedK(k), items = healthItems(k);
  const reached = items.filter(i => i.at <= el);
  return { last: reached[reached.length - 1] || null, next: items.find(i => i.at > el) || null, el, reached: reached.length };
}
function factsFor(k) {
  const f = [], el = elapsedK(k);
  if (k === 'alcohol') {
    if (state.spend > 0) f.push(['Saved', nf(el / WEEK_MS * state.spend), 'RSD']);
    if (state.drinks > 0) f.push(['Beers skipped', nf(Math.floor(el / WEEK_MS * state.drinks)), ''], ['Kcal · 7 days', nf(weeklyCalories()), '']);
  } else {
    const s = state.smoking;
    if (s.perDay > 0 && s.packPrice > 0) f.push(['Saved', nf(el / DAY_MS * s.perDay / s.perPack * s.packPrice), 'RSD']);
    if (s.perDay > 0) f.push(['Cigarettes skipped', nf(Math.floor(el / DAY_MS * s.perDay)), '']);
  }
  return f;
}
const beerCalories = () => state.beerCalories ?? 215;
const weeklyCalories = () => Math.round(Math.max(0, state.drinks) * beerCalories() * Math.min(1, elapsedK('alcohol') / WEEK_MS));

/* ---------- training helpers ---------- */
const sessionsIn = (type, a, b) => state.training.filter(t => (!type || t.type === type) && t.date >= a && t.date <= b);
const firstTraining = () => state.training.reduce((m, t) => !m || t.date < m ? t.date : m, null);
const goalTypes = () => TYPES.filter(t => state.goals[t] > 0);
function weekMet(ws) {
  const g = goalTypes(); if (!g.length) return null;
  return g.every(t => sessionsIn(t, ws, shift(ws, 6)).length >= state.goals[t]);
}
function goalRun() {
  if (!goalTypes().length) return 0;
  const first = firstTraining(); if (!first) return 0;
  let ws = weekStart(), n = 0;
  if (weekMet(ws)) n++;
  ws = shift(ws, -7);
  const stop = weekStartOf(first);
  for (let i = 0; i < 520 && ws >= stop && weekMet(ws); i++) { n++; ws = shift(ws, -7); }
  return n;
}
const ratingLine = j => METRICS.filter(m => j && j[m]).map(m => `${m} ${j[m]}`).join(' · ');

/* ---------- exams ---------- */
const upcomingExams = () => state.exams.filter(e => !e.archived && e.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
const pastExams = () => state.exams.filter(e => e.archived || e.date < today()).sort((a, b) => b.date.localeCompare(a.date));
function examStats(e) {
  const logged = e.logs.reduce((s, l) => s + l.amount, 0), done = e.baseline + logged;
  const daysLeft = daysBetween(e.date, today());
  const total = e.total, remaining = total ? Math.max(0, total - done) : null;
  const pct = total ? Math.min(100, done / total * 100) : null;
  const perDay = remaining && daysLeft > 0 ? remaining / daysLeft : null;
  let pace = null, diff = 0;
  if (total && daysLeft >= 0) {
    const span = Math.max(1, daysBetween(e.date, e.created)), since = Math.min(span, Math.max(0, daysBetween(today(), e.created)));
    const expected = e.baseline + (total - e.baseline) * since / span;
    diff = done - expected;
    pace = remaining === 0 ? 'done' : diff >= 0.5 ? 'ahead' : diff <= -0.5 ? 'behind' : 'on';
  }
  return { done, logged, daysLeft, total, remaining, pct, perDay, pace, diff };
}
function paceText(e, s) {
  if (s.daysLeft === 0) return 'Exam today';
  if (s.pace === 'done') return 'Target reached';
  if (!s.total) return `${n1(s.done)} ${unitWord(e.unit, s.done)} done`;
  const per = s.perDay ? `${n1(Math.round(s.perDay * 10) / 10)} ${unitWord(e.unit, 2)}/day needed` : '';
  const p = s.pace === 'ahead' ? `ahead by ${n1(Math.round(s.diff))}` : s.pace === 'behind' ? `behind by ${n1(Math.round(-s.diff))}` : 'on pace';
  return [per, p].filter(Boolean).join(' · ');
}

/* ---------- messages: personal, short, true (computed from your records) ---------- */
function winLine(k) {
  const r = K(k), el = elapsedK(k), d = Math.floor(el / DAY_MS), free = KIND[k].free.toLowerCase();
  const longest = r.previous.length ? Math.max(...r.previous.map(periodDays)) : 0;
  if (d < 1) return `${plural(Math.floor(el / HOUR), 'hour')} ${free}. Every hour counts from here.`;
  if ([...MILESTONES, r.target].includes(d)) return `${d} days ${free}. You made it.`;
  if (r.previous.length && d > longest) return `${d} days ${free}. Your longest run ever.`;
  if (r.previous.length) return `${d} days ${free}. ${longest - d + 1} more and you beat your record of ${longest}.`;
  return `You have done ${d} days ${free}.`;
}
function dayLine() {
  const t = today(), c = [];
  for (const e of upcomingExams()) {
    const s = examStats(e), u = unitWord(e.unit, 2);
    if (s.daysLeft === 0) c.push([0, `${e.name} is today. You prepared ${n1(s.done)} ${unitWord(e.unit, s.done)}. Go do it.`]);
    else if (s.daysLeft === 1) c.push([1, `${e.name} is tomorrow. You have ${n1(s.done)}${s.total ? ' of ' + n1(s.total) : ''} ${u} behind you.`]);
    else if (s.pace === 'behind' && s.daysLeft <= 21) c.push([2, `${e.name} in ${s.daysLeft} days. You are ${n1(Math.round(-s.diff))} ${unitWord(e.unit, Math.round(-s.diff))} behind. ${n1(Math.round(s.perDay * 10) / 10)} a day gets you there.`]);
    else if (s.pace === 'ahead' || s.pace === 'done') c.push([5, `${e.name} in ${s.daysLeft} days. You are ${s.pace === 'done' ? 'at your target' : `${n1(Math.round(s.diff))} ${unitWord(e.unit, Math.round(s.diff))} ahead of plan`}.`]);
  }
  const g = goalTypes();
  if (g.length) {
    const ws = weekStart(), need = g.reduce((n, x) => n + state.goals[x], 0);
    const done = g.reduce((n, x) => n + Math.min(state.goals[x], sessionsIn(x, ws, t).length), 0), run = goalRun();
    if (done >= need) c.push([3, run > 1 ? `Weekly training target done. ${run} weeks in a row.` : 'Weekly training target done. You did what you planned.']);
    else if (need - done <= 2) c.push([4, `${done} of ${need} sessions this week. ${need - done} more and the week is yours.`]);
  }
  if (state.training.some(x => x.date === t)) { const m = sessionsIn(null, t.slice(0, 7) + '-01', t).length; c.push([6, `You trained today. That is ${plural(m, 'session')} this month.`]); }
  const ck = Object.keys(state.journal).filter(d => d >= shift(t, -6) && d <= t).length;
  if (ck >= 5) c.push([7, `You checked in ${ck} of the last 7 days.`]);
  c.sort((a, b) => a[0] - b[0]);
  return c.length ? c[0][1] : '';
}

/* ---------- toast ---------- */
let toastTimer, toastActions = [];
function toast(msg, actions = []) {
  toastActions = actions;
  toastEl.innerHTML = `<span>${esc(msg)}</span>${actions.map((a, i) => `<button type="button" data-act="toast" data-i="${i}">${esc(a.label)}</button>`).join('')}`;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, actions.length ? 6000 : 2600);
}
function hideToast() { toastEl.classList.remove('show'); toastActions = []; }

/* ---------- lock screen ---------- */
function lockScreen() {
  nav.hidden = true;
  const exists = !!localStorage.getItem(KEY);
  app.className = 'locked';
  app.innerHTML = `<div class="lock">
    <div class="lock-brand">${MARK}<div class="wordmark">DISCIPLINA</div><p class="eyebrow">Private · Offline · Encrypted</p></div>
    <form id="unlock" class="lock-form" autocomplete="on">
      <h1>${exists ? 'Unlock' : 'Start your log'}</h1>
      <p class="muted">${exists ? 'Your records are encrypted on this device.' : 'Records are encrypted on this device. No account, no cloud.'}</p>
      <label class="field"><span>Passphrase${exists ? '' : ' · at least 8 characters'}</span><input type="password" name="pass" required minlength="8" autocomplete="${exists ? 'current-password' : 'new-password'}" enterkeyhint="go"></label>
      ${exists ? '' : `<label class="field"><span>Confirm passphrase</span><input type="password" name="confirm" required minlength="8" autocomplete="new-password"></label>
      <label class="field"><span>Alcohol-free since</span><input type="datetime-local" name="start" required value="${today()}T00:00"></label>`}
      <p class="form-error" id="err" role="alert"></p>
      <button class="btn primary block">${exists ? 'Unlock' : 'Create private log'}</button>
    </form>
    <p class="lock-foot">v${APP_VERSION} · ${exists ? 'No password recovery. Keep an encrypted backup.' : 'No recovery if you forget the passphrase.'}</p>
  </div>`;
  $('#unlock').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), btn = e.target.querySelector('button'), err = $('#err');
    btn.disabled = true; btn.textContent = exists ? 'Unlocking…' : 'Creating…'; err.textContent = '';
    try {
      if (exists) {
        let r;
        try { r = await openBlob(localStorage.getItem(KEY), f.get('pass')); }
        catch { throw Error('Unable to unlock. Check your passphrase.'); }
        let changed;
        try { changed = migrate(r.state); } catch { throw Error('Records could not be read. Nothing was changed.'); }
        state = r.state; key = r.key; salt = r.salt;
        if (changed) { safetyCopy('schema' + SCHEMA); await save(); }
      } else {
        if (f.get('pass') !== f.get('confirm')) throw Error('Passphrases do not match.');
        const start = new Date(f.get('start'));
        if (isNaN(start) || start > new Date()) throw Error('Choose a date in the past.');
        salt = crypto.getRandomValues(new Uint8Array(16));
        key = await derive(f.get('pass'), salt);
        state = fresh(start.toISOString());
        await save();
      }
      navigator.storage?.persist?.().catch(() => {});
      view = 'Today'; heroKind = null; render();
    } catch (x) {
      err.textContent = x.message; btn.disabled = false; btn.textContent = exists ? 'Unlock' : 'Create private log';
    }
  };
}
async function lock() {
  await queue.catch(() => {});
  state = key = salt = null;
  if (modal.open) modal.close();
  hideToast(); lockScreen(); window.scrollTo(0, 0);
}

/* ---------- shell ---------- */
const VIEWS = ['Today', 'Training', 'Study', 'History', 'Insights'];
function render() {
  app.className = '';
  nav.hidden = false;
  nav.innerHTML = VIEWS.map(v => `<button class="${view === v ? 'active' : ''}" data-view="${v}" ${view === v ? 'aria-current="page"' : ''}>${I[v]}<span>${v}</span></button>`).join('');
  const views = { Today: home, Training: training, Study: study, History: history, Insights: insights };
  app.innerHTML = `<header class="top">
    <div class="brand">${MARK}<span>DISCIPLINA</span></div>
    <div class="top-actions">
      <button class="icon-btn" data-act="lock" aria-label="Lock">${I.lock}</button>
      <button class="icon-btn" data-act="settings" aria-label="Settings">${I.settings}</button>
    </div></header>${views[view]()}`;
  tick();
}

/* ---------- Today ---------- */
function heroHtml() {
  const kinds = tracked();
  if (!kinds.length) return '';
  if (!kinds.includes(heroKind)) heroKind = kinds[0];
  const k = heroKind, r = K(k), d = daysK(k), ms = milestones(d, r.target);
  const span = ms.next ? ms.next - ms.prev : 1, pct = ms.next ? Math.min(100, (d - ms.prev) / span * 100) : 100;
  const facts = factsFor(k), h = health(k);
  return `<section class="hero" aria-label="${KIND[k].free} streak">
    ${kinds.length > 1 ? `<div class="seg hero-seg" role="tablist">${kinds.map(x => `<button role="tab" aria-selected="${x === k}" class="${x === k ? 'on' : ''}" data-act="hero" data-k="${x}">${KIND[x].free}<em>${daysK(x)}d</em></button>`).join('')}</div>` : `<p class="eyebrow">${KIND[k].free}</p>`}
    <div class="counter"><span class="number" id="counter">${d}</span><span class="unit">${d === 1 ? 'day' : 'days'}</span></div>
    <p class="clock" id="clock"></p>
    <p class="win">${I.check}<span>${esc(winLine(k))}</span></p>
    ${ms.next ? `<div class="track" role="progressbar" aria-valuemin="${ms.prev}" aria-valuemax="${ms.next}" aria-valuenow="${d}" aria-label="Progress to ${ms.next} days"><i style="width:${pct}%"></i></div>
    <p class="goalline">${ms.next === r.target ? 'Your goal' : 'Next goal'}: <b>${ms.next} days</b> · ${plural(ms.next - d, 'day')} to go</p>` : ''}
    ${facts.length ? `<div class="facts f${facts.length}">${facts.map(([l, v, u]) => `<div><small>${l}</small><b>${v}${u ? `<em>${u}</em>` : ''}</b></div>`).join('')}</div>`
      : `<button class="linkrow" data-act="settings"><span>Add your old ${k === 'alcohol' ? 'weekly drinking' : 'daily smoking'} habit to see what you no longer spend</span>${I.chev}</button>`}
  </section>`;
}
function bodyHtml() {
  const k = heroKind;
  if (!k || !tracked().includes(k)) return '';
  const h = health(k);
  if (!h.last && !h.next) return '';
  return `<button class="body-note" data-act="timeline" data-k="${k}">
      <small class="eyebrow">${h.last ? `Right now in your body · ${esc(KIND[k].free.toLowerCase())}` : `First change in ${esc(fmtIn(h.next.at - h.el))}`}</small><p>${esc(h.last ? h.last.you : h.next.text)}</p>
      <small class="src">${esc((h.last || h.next).src)}${h.last && h.next ? ` · next change in ${esc(fmtIn(h.next.at - h.el))}` : ''} ›</small></button>`;
}
function examCard(e, compact = false) {
  const s = examStats(e);
  const quick = e.unit === 'blocks'
    ? `<button class="btn small-btn" data-act="study1" data-id="${esc(e.id)}" aria-label="Add one study block to ${esc(e.name)}">${I.plusS}<span>1 block</span></button>`
    : `<button class="btn small-btn" data-act="studylog" data-id="${esc(e.id)}" aria-label="Log ${esc(UNITS[e.unit].many)} for ${esc(e.name)}">${I.plusS}<span>Log ${esc(UNITS[e.unit].many)}</span></button>`;
  return `<article class="exam ${compact ? 'compact' : ''} ${s.pace || ''}">
    <button class="exam-main" data-act="exam" data-id="${esc(e.id)}" aria-label="Open ${esc(e.name)}">
      <span class="exam-top"><b>${esc(e.name)}</b><small>${esc(fmtDay(e.date))}</small></span>
      <span class="exam-count"><span class="num">${s.daysLeft}</span><span class="lbl">${s.daysLeft === 0 ? 'today' : s.daysLeft === 1 ? 'day left' : 'days left'}</span>
        ${s.total ? `<span class="exam-done">${n1(s.done)} / ${n1(s.total)} ${unitWord(e.unit, s.total)}</span>` : `<span class="exam-done">${n1(s.done)} ${unitWord(e.unit, s.done)}</span>`}</span>
      ${s.total ? `<span class="track" aria-hidden="true"><i style="width:${s.pct}%"></i></span>` : ''}
      <small class="pace">${esc(paceText(e, s))}</small>
    </button>
    ${s.daysLeft >= 0 ? `<div class="exam-actions">${quick}</div>` : ''}
  </article>`;
}
function home() {
  const t = today(), logged = state.training.filter(x => x.date === t), j = state.journal[t];
  const evening = new Date().getHours() >= EVENING_HOUR && !j;
  const line = dayLine();
  const checkin = `<button class="checkin ${j ? 'done' : ''} ${evening ? 'evening' : ''}" data-act="note" data-date="${t}">
      <span class="ci-ico">${j ? I.check : ''}</span>
      <span class="ci-text"><b>${j ? 'Check-in done' : evening ? 'Evening check-in' : 'Daily check-in'}</b>
      <small>${j ? esc(ratingLine(j) || 'Note saved') + ' · Edit' : 'Mood, energy, sleep, craving, stress'}</small></span>${I.chev}</button>`;
  const weekRows = TYPES.filter(x => state.goals[x] > 0 || sessionsIn(x, weekStart(), t).length).map(x => {
    const n = sessionsIn(x, weekStart(), t).length, g = state.goals[x];
    const pips = g && g <= 7
      ? `<span class="pips" aria-hidden="true">${Array.from({ length: g }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`
      : `<span class="bar" aria-hidden="true"><i style="width:${g ? Math.min(100, n / g * 100) : 0}%"></i></span>`;
    return `<div class="goalrow"><span>${TYPE_LABEL[x]}</span>${pips}<b class="${g && n >= g ? 'met' : ''}">${n}${g ? ' / ' + g : ''}</b></div>`;
  }).join('');
  const lb = state.lastBackup ? daysBetween(today(), day(state.lastBackup)) : null;
  const records = state.training.length + Object.keys(state.journal).length + state.exams.length;
  const backupDue = records >= 5 && (lb === null || lb >= 14);
  const ex = upcomingExams();
  const kinds = tracked();
  return `<p class="dateline">${esc(fmtLong(t))}</p>
  ${line ? `<p class="todayline">${esc(line)}</p>` : ''}
  ${heroHtml()}
  ${evening ? checkin : ''}
  <section class="block">
    <div class="row head"><h2>Log training</h2><small>${logged.length ? plural(logged.length, 'session') + ' today' : 'One tap · undo available'}</small></div>
    <div class="quickgrid">${TYPES.map(x => `<button class="quick" data-act="quick" data-type="${x}" aria-label="Log ${TYPE_LABEL[x]} session now"><span>${TYPE_LABEL[x]}</span>${I.plus}</button>`).join('')}</div>
    ${logged.map(x => `<button class="logline" data-act="edittrain" data-id="${esc(x.id)}"><span>${I.check}${esc(TYPE_LABEL[x.type] || x.type)}</span><small>${esc(x.minutes)} min${x.intensity ? ' · RPE ' + esc(x.intensity) : ''}</small>${I.chev}</button>`).join('')}
  </section>
  ${bodyHtml()}
  ${evening ? '' : checkin}
  ${ex.length ? `<section class="block"><div class="row head"><h2>Next exam</h2>${ex.length > 1 ? `<button class="textbtn" data-view="Study">+${ex.length - 1} more ›</button>` : ''}</div>${examCard(ex[0], true)}</section>` : ''}
  <section class="block">
    <div class="row head"><h2>This week</h2>${goalRun() > 1 ? `<small>${goalRun()} weeks on target</small>` : ''}</div>
    ${weekRows || `<button class="linkrow" data-act="settings"><span>Set weekly training targets</span>${I.chev}</button>`}
  </section>
  ${backupDue ? `<button class="linkrow warn" data-act="backup"><span><b>Backup</b> · ${lb === null ? 'none yet on this device' : `last one ${lb} days ago`}</span>${I.chev}</button>` : ''}
  ${kinds.length ? `<details class="quiet"><summary>Record a slip</summary>
    <p class="muted">Recording ends the current streak. Past periods stay in your history and can be corrected in Insights.</p>
    ${kinds.map(k => `<button class="btn danger-outline block" data-act="slip" data-k="${k}">${KIND[k].slip}</button>`).join('')}
  </details>` : ''}`;
}
function tick() {
  if (!state || view !== 'Today' || !heroKind || !tracked().includes(heroKind)) return;
  const x = elapsedK(heroKind), el = $('#counter');
  if (!el) return;
  el.textContent = String(Math.floor(x / DAY_MS));
  $('#clock').textContent = `${pad(Math.floor(x / HOUR) % 24)} h  ${pad(Math.floor(x / MIN) % 60)} min  ${pad(Math.floor(x / 1000) % 60)} s`;
}
setInterval(tick, 1000);

/* ---------- Training ---------- */
function training() {
  const t = today(), y0 = t.slice(0, 4) + '-01-01', m0 = t.slice(0, 7) + '-01';
  const sum = a => a.reduce((s, x) => s + num(x.minutes), 0);
  const cells = [['This week', sessionsIn(null, weekStart(), t)], ['This month', sessionsIn(null, m0, t)], ['This year', sessionsIn(null, y0, t)]];
  const list = [...state.training].filter(x => trainFilter === 'All' || x.type === trainFilter).sort((a, b) => b.date.localeCompare(a.date));
  const groups = {};
  list.forEach(x => (groups[x.date.slice(0, 7)] ||= []).push(x));
  const run = goalRun();
  return `<div class="row title"><h1>Training</h1><button class="btn primary" data-act="train">${I.plus}<span>Log session</span></button></div>
  <section class="panel stats3">${cells.map(([l, a]) => `<div><small>${l}</small><b>${a.length}</b><small>${hours(sum(a))} h</small></div>`).join('')}</section>
  ${goalTypes().length ? `<p class="muted small center">${run ? `Weekly target met ${plural(run, 'week')} in a row` : 'Weekly target not met yet this week'} · all time ${hours(sum(state.training))} h</p>` : ''}
  <div class="seg" role="radiogroup" aria-label="Filter">${['All', ...TYPES].map(x => `<button role="radio" aria-checked="${trainFilter === x}" class="${trainFilter === x ? 'on' : ''}" data-act="tfilter" data-t="${x}">${x === 'All' ? 'All' : TYPE_LABEL[x]}</button>`).join('')}</div>
  ${list.length ? Object.entries(groups).map(([m, a]) => `<section class="group"><div class="row group-head"><h3>${parse(m + '-01').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h3><small>${plural(a.length, 'session')} · ${hours(sum(a))} h</small></div>
    <div class="list">${a.map(x => `<button class="item" data-act="edittrain" data-id="${esc(x.id)}">
      <span class="item-main"><b>${esc(TYPE_LABEL[x.type] || x.type)}</b><small>${esc(x.minutes)} min${x.intensity ? ' · RPE ' + esc(x.intensity) : ''}${x.style ? ' · ' + esc(x.style) : ''}${x.rounds != null && x.type === 'BJJ' ? ' · ' + esc(x.rounds) + ' rounds' : ''}${x.notes ? ' · ' + esc(x.notes.slice(0, 60)) : ''}</small></span>
      <span class="item-date">${esc(fmtShort(x.date))}</span></button>`).join('')}</div></section>`).join('')
    : `<div class="empty"><b>No sessions${trainFilter === 'All' ? '' : ' of this type'} yet</b><p>Use the buttons on Today to log a session in one tap.</p></div>`}`;
}

/* ---------- Study ---------- */
function study() {
  const up = upcomingExams(), past = pastExams();
  const t = today(), wk = state.exams.flatMap(e => e.logs.filter(l => l.date >= shift(t, -6) && l.date <= t).map(l => ({ ...l, unit: e.unit })));
  const sums = Object.keys(UNITS).map(u => [u, wk.filter(l => l.unit === u).reduce((s, l) => s + l.amount, 0)]).filter(([, n]) => n > 0);
  const studyDays = new Set(wk.map(l => l.date)).size;
  return `<div class="row title"><h1>Study</h1><button class="btn primary" data-act="newexam">${I.plus}<span>Add exam</span></button></div>
  ${up.length ? `<section class="panel stats3 slim"><div><small>Exams ahead</small><b>${up.length}</b></div><div><small>Study days · 7d</small><b>${studyDays}</b></div><div><small>Logged · 7d</small><b class="mid">${sums.length ? sums.map(([u, n]) => `${n1(n)} <em>${unitWord(u, n)}</em>`).join('<br>') : '—'}</b></div></section>` : ''}
  ${up.length ? up.map(e => examCard(e)).join('') : `<div class="empty"><b>No exams planned</b><p>Add an exam with its date. Optionally set how many study blocks, tasks or pages you need, and track the pace to the day.</p></div>`}
  ${past.length ? `<details class="quiet"><summary>Past exams · ${past.length}</summary><div class="list">${past.map(e => { const s = examStats(e); return `<button class="item" data-act="exam" data-id="${esc(e.id)}"><span class="item-main"><b>${esc(e.name)}</b><small>${esc(fmt(e.date))} · ${n1(s.done)}${s.total ? ' / ' + n1(s.total) : ''} ${unitWord(e.unit, s.total || s.done)}</small></span>${I.chev}</button>`; }).join('')}</div></details>` : ''}`;
}

/* ---------- History (calendar + journal) ---------- */
function history() {
  return `<div class="row title"><h1>History</h1>
    <div class="seg small" role="tablist" aria-label="History view"><button role="tab" aria-selected="${historyMode === 'calendar'}" class="${historyMode === 'calendar' ? 'on' : ''}" data-act="hmode" data-m="calendar">Calendar</button><button role="tab" aria-selected="${historyMode === 'journal'}" class="${historyMode === 'journal' ? 'on' : ''}" data-act="hmode" data-m="journal">Journal</button></div></div>
  ${historyMode === 'calendar' ? calendar() : journal()}`;
}
function studyOn(d) { return state.exams.flatMap(e => e.logs.filter(l => l.date === d).map(l => ({ e, l }))); }
function monthCells(y, m, mini = false) {
  const offset = (new Date(y, m, 1).getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate(), t = today();
  const examDays = new Set(state.exams.map(e => e.date));
  const blanks = Array.from({ length: offset }, () => mini ? '<i class="blank"></i>' : '<span></span>').join('');
  return blanks + Array.from({ length: n }, (_, i) => {
    const d = day(new Date(y, m, i + 1)), ts = state.training.filter(x => x.date === d), s = dayStatus(d), j = state.journal[d], st = studyOn(d).length;
    if (mini) return `<i class="${s} ${ts.length ? 'trained' : ''}"></i>`;
    const label = `${fmtLong(d)}: ${s === 'sober' ? 'no slips' : s === 'drink' ? 'slip recorded' : 'no streak record'}${ts.length ? ', ' + plural(ts.length, 'session') : ''}${st ? ', study' : ''}${j ? ', check-in' : ''}${examDays.has(d) ? ', exam' : ''}`;
    return `<button class="day ${s} ${d === t ? 'today' : ''} ${d > t ? 'future' : ''} ${examDays.has(d) ? 'exam' : ''}" data-act="day" data-date="${d}" aria-label="${esc(label)}">
      <span>${i + 1}</span><span class="marks">${ts.length ? `<i class="tr${ts.length > 1 ? ' x2' : ''}"></i>` : ''}${st ? '<i class="st"></i>' : ''}${j ? '<i class="nt"></i>' : ''}</span></button>`;
  }).join('');
}
function calendar() {
  const y = month.getFullYear(), m = month.getMonth(), kinds = tracked();
  return `<section class="panel cal">
    <div class="row cal-head"><button class="icon-btn" data-act="prev" aria-label="Previous">${I.left}</button>
      <button class="cal-title" data-act="mode" data-mode="${yearMode ? 'month' : 'year'}" aria-label="Switch to ${yearMode ? 'month' : 'year'} view"><h2>${yearMode ? y : month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h2><small>${yearMode ? 'Year' : 'Month'} ▾</small></button>
      <button class="icon-btn" data-act="next" aria-label="Next">${I.right}</button></div>
    ${yearMode
      ? `<div class="year">${Array.from({ length: 12 }, (_, i) => `<button class="mini" data-act="month" data-month="${i}" aria-label="${new Date(y, i, 1).toLocaleDateString('en-GB', { month: 'long' })}"><small>${new Date(y, i, 1).toLocaleDateString('en-GB', { month: 'short' })}</small><div class="mgrid">${monthCells(y, i, true)}</div></button>`).join('')}</div>`
      : `<div class="grid7 dow">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<small>${d}</small>`).join('')}</div><div class="grid7">${monthCells(y, m)}</div>`}
  </section>
  <div class="legend">${kinds.length ? `<span><i class="lg sober"></i>${kinds.length > 1 ? 'No slips' : KIND[kinds[0]].free}</span><span><i class="lg drink"></i>Slip</span>` : ''}<span><i class="lg tr"></i>Training</span><span><i class="lg st"></i>Study</span><span><i class="lg nt"></i>Check-in</span><span><i class="lg ex"></i>Exam</span></div>`;
}
function dayDetail(d) {
  const ts = state.training.filter(x => x.date === d), j = state.journal[d], past = d <= today();
  const sts = studyOn(d), exams = state.exams.filter(e => e.date === d);
  show({
    title: fmtLong(d),
    body: `${tracked().map(k => { const s = statusK(k, d); return `<p class="status ${s === 'free' ? 'sober' : s === 'event' ? 'drink' : ''}">${s === 'free' ? KIND[k].free : s === 'event' ? KIND[k].event : `${KIND[k].label}: no record`}</p>`; }).join('')}
    ${exams.map(e => `<button type="button" class="item exam-item" data-act="exam" data-id="${esc(e.id)}"><span class="item-main"><b>Exam · ${esc(e.name)}</b></span>${I.chev}</button>`).join('')}
    <h3 class="sub">Training</h3>
    ${ts.length ? `<div class="list">${ts.map(x => `<button type="button" class="item" data-act="edittrain" data-id="${esc(x.id)}"><span class="item-main"><b>${esc(TYPE_LABEL[x.type] || x.type)}</b><small>${esc(x.minutes)} min${x.notes ? ' · ' + esc(x.notes.slice(0, 60)) : ''}</small></span>${I.chev}</button>`).join('')}</div>` : '<p class="muted">No sessions.</p>'}
    ${past ? `<div class="chips">${TYPES.map(x => `<button type="button" class="chip" data-act="train" data-type="${x}" data-date="${d}">+ ${TYPE_LABEL[x]}</button>`).join('')}</div>` : ''}
    ${sts.length ? `<h3 class="sub">Study</h3><div class="list">${sts.map(({ e, l }) => `<button type="button" class="item" data-act="exam" data-id="${esc(e.id)}"><span class="item-main"><b>${esc(e.name)}</b><small>${n1(l.amount)} ${unitWord(e.unit, l.amount)}</small></span>${I.chev}</button>`).join('')}</div>` : ''}
    <h3 class="sub">Check-in</h3>
    ${j ? `<button type="button" class="item" data-act="note" data-date="${d}"><span class="item-main"><b>${esc(ratingLine(j) || 'Note')}</b><small>${esc((j.notes || '').slice(0, 140) || 'No written note')}</small></span>${I.chev}</button>`
      : past ? `<button type="button" class="chip" data-act="note" data-date="${d}">+ Add check-in</button>` : '<p class="muted">Future day.</p>'}`
  });
}
function journalList() {
  const q = search.trim().toLowerCase();
  const entries = Object.entries(state.journal).filter(([d, j]) => j && (!q || `${d} ${fmt(d)} ${j.notes || ''} ${j.tags || ''}`.toLowerCase().includes(q))).sort((a, b) => b[0].localeCompare(a[0]));
  if (!entries.length) return `<div class="empty"><b>${q ? 'No matching entries' : 'No check-ins yet'}</b><p>${q ? 'Try a different word or date.' : 'A check-in takes about ten seconds. Ratings are optional.'}</p></div>`;
  return `<div class="list">${entries.map(([d, j]) => `<button class="item tall" data-act="note" data-date="${d}">
    <span class="item-main"><b>${esc(fmt(d))}</b>${ratingLine(j) ? `<small class="rl">${esc(ratingLine(j))}</small>` : ''}<span class="excerpt">${esc(j.notes || 'No written note')}</span>${j.tags ? `<small>${esc(j.tags)}</small>` : ''}</span>${I.chev}</button>`).join('')}</div>`;
}
function journal() {
  return `<div class="searchrow"><input id="search" class="search" type="search" placeholder="Search notes, tags or dates" value="${esc(search)}" autocomplete="off" enterkeyhint="search" aria-label="Search journal">
    <button class="btn primary" data-act="note" data-date="${today()}" aria-label="New check-in">${I.plus}</button></div>
  <div id="jlist">${journalList()}</div>`;
}

/* ---------- Insights ---------- */
function insights() {
  const end = today(), start = shift(end, 1 - period);
  const js = Object.entries(state.journal).filter(([d, j]) => j && d >= start && d <= end).sort((a, b) => a[0].localeCompare(b[0]));
  const inP = sessionsIn(null, start, end), mins = inP.reduce((s, x) => s + num(x.minutes), 0);
  const trainedDays = new Set(state.training.map(x => x.date));
  const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '—';

  const N = period <= 30 ? 6 : period === 90 ? 13 : 52;
  const weeks = Array.from({ length: N }, (_, i) => shift(weekStart(), (i - N + 1) * 7));
  const counts = weeks.map(w => TYPES.map(t => sessionsIn(t, w, shift(w, 6)).length));
  const goalTotal = goalTypes().reduce((s, t) => s + state.goals[t], 0);
  const max = Math.max(1, goalTotal, ...counts.map(a => a[0] + a[1] + a[2]));
  const W = 300, H = 110, bw = W / N;
  const bars = counts.map((a, i) => { let y = H; return a.map((n, k) => { const h = n / max * (H - 6); y -= h; return n ? `<rect class="b-${TYPES[k].toLowerCase()}" x="${(10 + i * bw + bw * 0.18).toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"/>` : ''; }).join(''); }).join('');
  const goalY = H - goalTotal / max * (H - 6);
  const labelIdx = N <= 6 ? weeks.map((_, i) => i) : [0, Math.floor(N / 2), N - 1];
  const chart = `<svg class="chart" viewBox="0 0 320 132" role="img" aria-label="Sessions per week">
    <line x1="10" x2="310" y1="${H}" y2="${H}" class="axis"/>${goalTotal ? `<line x1="10" x2="310" y1="${goalY.toFixed(1)}" y2="${goalY.toFixed(1)}" class="goal"/><text x="310" y="${(goalY - 4).toFixed(1)}" text-anchor="end" class="lbl">target ${goalTotal}</text>` : ''}
    ${bars}${labelIdx.map(i => `<text x="${(10 + i * bw + bw / 2).toFixed(1)}" y="126" text-anchor="middle" class="lbl">${esc(fmtShort(weeks[i]))}</text>`).join('')}</svg>`;

  let evalW = 0, metW = 0;
  const first = firstTraining();
  if (goalTypes().length && first) {
    for (let w = weekStartOf(start); w <= weekStart(); w = shift(w, 7)) {
      if (w < weekStartOf(first)) continue;
      const met = weekMet(w);
      if (w === weekStart() && !met) continue;
      evalW++; if (met) metW++;
    }
  }

  const withData = METRICS.filter(m => js.some(([, j]) => j[m]));
  const noData = METRICS.filter(m => !withData.includes(m));
  const spark = m => {
    const a = js.filter(([, j]) => j[m]).map(([d, j]) => ({ d, v: j[m] }));
    const X = d => 8 + daysBetween(d, start) / Math.max(1, period - 1) * 304, Y = v => 52 - (v - 1) * 11;
    let path = '';
    a.forEach((p, i) => { const join = i && daysBetween(p.d, a[i - 1].d) === 1; path += `${join ? 'L' : 'M'}${X(p.d).toFixed(1)} ${Y(p.v)}`; });
    return `<svg class="spark" viewBox="0 0 320 60" aria-hidden="true">${[1, 3, 5].map(v => `<line x1="8" x2="312" y1="${Y(v)}" y2="${Y(v)}" class="grid"/>`).join('')}<path d="${path}" class="ln"/>${a.map(p => `<circle cx="${X(p.d).toFixed(1)}" cy="${Y(p.v)}" r="2.4" class="pt"/>`).join('')}</svg>`;
  };
  const metricsHtml = withData.map(m => { const v = js.filter(([, j]) => j[m]).map(([, j]) => j[m]); return `<div class="metric"><div class="row"><b>${m}</b><span><b class="big">${avg(v)}</b><small> / 5 · ${plural(v.length, 'day')}</small></span></div><small class="hint">${HIGH_IS_BAD.includes(m) ? '1 low · 5 high' : '1 poor · 5 great'}</small>${spark(m)}</div>`; }).join('');
  const cmp = withData.map(m => {
    const tr = js.filter(([d, j]) => j[m] && trainedDays.has(d)).map(([, j]) => j[m]);
    const rs = js.filter(([d, j]) => j[m] && !trainedDays.has(d)).map(([, j]) => j[m]);
    return tr.length && rs.length ? `<tr><th>${m}</th><td>${avg(tr)}<small> n=${tr.length}</small></td><td>${avg(rs)}<small> n=${rs.length}</small></td></tr>` : '';
  }).join('');

  const sLogs = state.exams.flatMap(e => e.logs.filter(l => l.date >= start && l.date <= end).map(l => ({ ...l, unit: e.unit })));
  const sSums = Object.keys(UNITS).map(u => [u, sLogs.filter(l => l.unit === u).reduce((s, l) => s + l.amount, 0)]).filter(([, n]) => n > 0);

  const streakPanels = tracked().map(k => {
    const r = K(k), cur = daysK(k), longest = Math.max(cur, ...r.previous.map(periodDays));
    const total = cur + r.previous.reduce((s, p) => s + Math.max(0, periodDays(p)), 0);
    const prev = r.previous.map((p, i) => ({ p, i })).sort((a, b) => String(b.p.end).localeCompare(String(a.p.end)));
    const reached = milestones(cur, r.target).reached;
    return `<section class="panel"><div class="row"><p class="eyebrow">${KIND[k].free} history</p><button class="textbtn" data-act="timeline" data-k="${k}">Body timeline ›</button></div>
      <div class="stats3"><div><small>Current</small><b>${cur}</b><small>days</small></div><div><small>Longest</small><b>${longest}</b><small>days</small></div><div><small>Total</small><b>${total}</b><small>days</small></div></div>
      ${reached.length ? `<p class="muted small ms">Milestones in this streak: ${reached.join(' · ')}</p>` : ''}
      ${prev.length ? `<div class="list">${prev.map(({ p, i }) => `<button class="item" data-act="editperiod" data-k="${k}" data-i="${i}"><span class="item-main"><b>${plural(periodDays(p), 'day')}</b><small>${esc(fmt(day(p.start)))} – ${esc(fmt(day(p.end)))}</small></span>${I.chev}</button>`).join('')}</div>
        <button class="btn ghost block" data-act="undoslip" data-k="${k}">Remove last ${KIND[k].label.toLowerCase()} record</button>` : '<p class="muted small">No earlier periods recorded.</p>'}
    </section>`;
  }).join('');

  return `<div class="row title"><h1>Insights</h1></div>
  <div class="seg" role="radiogroup" aria-label="Period">${[7, 30, 90, 365].map(p => `<button role="radio" aria-checked="${period === p}" class="${period === p ? 'on' : ''}" data-act="period" data-period="${p}">${p === 365 ? '1 year' : p + ' days'}</button>`).join('')}</div>

  <section class="panel"><p class="eyebrow">Training · last ${period} days</p>
    <div class="stats3"><div><small>Sessions</small><b>${inP.length}</b></div><div><small>Hours</small><b>${hours(mins)}</b></div><div><small>Per week</small><b>${(inP.length / (period / 7)).toFixed(1)}</b></div></div>
    <div class="typelist">${TYPES.map(t => { const a = inP.filter(x => x.type === t); return `<div class="row"><span>${TYPE_LABEL[t]}</span><span class="muted">${plural(a.length, 'session')} · ${hours(a.reduce((s, x) => s + num(x.minutes), 0))} h</span></div>`; }).join('')}</div>
    ${evalW ? `<div class="row callout"><span>Weekly target met</span><b>${metW} of ${plural(evalW, 'week')}</b></div>` : ''}
  </section>

  <section class="panel"><div class="row"><p class="eyebrow">Sessions per week</p><span class="keys"><i class="k-gym"></i>Str <i class="k-bjj"></i>BJJ <i class="k-run"></i>Run</span></div>${chart}</section>

  ${state.exams.length ? `<section class="panel"><p class="eyebrow">Study · last ${period} days</p>
    <div class="stats3"><div><small>Study days</small><b>${new Set(sLogs.map(l => l.date)).size}</b></div>${sSums.map(([u, n]) => `<div><small>${UNITS[u].label}</small><b>${n1(n)}</b></div>`).join('') || '<div><small>Logged</small><b>—</b></div>'}</div></section>` : ''}

  <section class="panel"><p class="eyebrow">Check-ins · last ${period} days</p>
    ${withData.length ? metricsHtml : `<div class="empty inline"><b>No ratings in this period</b><p>Ratings from daily check-ins appear here.</p></div>`}
    ${withData.length && noData.length ? `<p class="muted small">No ratings yet: ${noData.join(', ')}</p>` : ''}
  </section>

  ${cmp ? `<section class="panel"><p class="eyebrow">Training days vs rest days</p>
    <table class="cmp"><thead><tr><th></th><th>Training</th><th>Rest</th></tr></thead><tbody>${cmp}</tbody></table>
    <p class="muted small">Averages of your own check-ins. A difference here describes your log; it does not show that training causes it.</p></section>` : ''}

  ${streakPanels}`;
}

/* ---------- sheets (bottom modal) ---------- */
function show({ title, body, submit, onSubmit, foot = '' }) {
  modal.innerHTML = `<form class="sheet" id="sheet">
    <header class="sheet-head"><h2 id="modal-title">${esc(title)}</h2><button type="button" class="icon-btn" data-act="close" aria-label="Close">${I.close}</button></header>
    <div class="sheet-body">${body}</div>
    ${onSubmit || foot ? `<footer class="sheet-foot"><p class="form-error" role="alert"></p>${foot}${onSubmit ? `<button class="btn primary block" type="submit">${esc(submit || 'Save')}</button>` : ''}</footer>` : ''}
  </form>`;
  if (!modal.open) modal.showModal();
  modal.querySelector('.sheet-body').scrollTop = 0;
  const form = $('#sheet');
  form.onsubmit = async e => {
    e.preventDefault();
    if (!onSubmit) return;
    const btn = form.querySelector('[type=submit]'), errEl = form.querySelector('.form-error');
    btn.disabled = true; errEl.textContent = '';
    try {
      const r = await onSubmit(new FormData(form));
      if (r === false) { btn.disabled = false; return; }
      await save(); modal.close(); render();
      if (r && r.msg) toast(r.msg, r.actions || []);
    } catch (err) { errEl.textContent = err.message || 'Could not save.'; btn.disabled = false; }
  };
}
const field = (label, name, value = '', type = 'text', extra = '') =>
  `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const seg = (name, options, value, label) =>
  `<div class="seg" role="radiogroup" aria-label="${esc(label)}">${options.map(([v, l]) => `<label class="${String(value ?? '') === String(v) ? 'on' : ''}"><input type="radio" name="${name}" value="${esc(v)}" ${String(value ?? '') === String(v) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
const sw = (label, name, on, hint = '') =>
  `<label class="switch"><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" role="switch" name="${name}" ${on ? 'checked' : ''}><i aria-hidden="true"></i></label>`;

function trainForm(type, t = {}, date = today()) {
  type = t.type || type || 'Gym';
  const editing = !!t.id;
  const hasDetails = t.intensity || t.style || (t.rounds != null && t.type === 'BJJ') || t.notes;
  show({
    title: editing ? 'Edit session' : 'Log session',
    submit: editing ? 'Save changes' : 'Save session',
    body: seg('type', TYPES.map(x => [x, TYPE_LABEL[x]]), type, 'Type')
      + `<div class="two">${field('Date', 'date', t.date || date, 'date', `required max="${today()}"`)}${field('Minutes', 'minutes', t.minutes || lastMinutes(type), 'number', 'required min="1" max="1440" inputmode="numeric"')}</div>`
      + `<div class="chips">${[30, 45, 60, 75, 90, 120].map(m => `<button type="button" class="chip" data-act="setnum" data-f="minutes" data-v="${m}">${m}</button>`).join('')}</div>`
      + `<details class="optional" ${hasDetails ? 'open' : ''}><summary>Details · optional</summary>
        <label class="field"><span>Intensity (RPE 1–10)</span><select name="intensity"><option value="">Not set</option>${Array.from({ length: 10 }, (_, i) => `<option ${t.intensity === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>
        <div class="bjj" ${type === 'BJJ' ? '' : 'hidden'}><div class="two">
          <label class="field"><span>Style</span><select name="style"><option value="">Not set</option><option ${t.style === 'Gi' ? 'selected' : ''}>Gi</option><option ${t.style === 'No-Gi' ? 'selected' : ''}>No-Gi</option></select></label>
          ${field('Sparring rounds', 'rounds', t.rounds ?? '', 'number', 'min="0" max="100" inputmode="numeric"')}</div></div>
        <label class="field"><span class="notes-label">${notesLabel(type)}</span><textarea name="notes" rows="4">${esc(t.notes)}</textarea></label>
      </details>
      ${editing ? `<button type="button" class="btn danger-outline block" data-act="deltrain" data-id="${esc(t.id)}">Delete session</button>` : ''}`,
    onSubmit: f => {
      const ty = f.get('type');
      if (!TYPES.includes(ty)) throw Error('Choose a type.');
      const d = f.get('date');
      if (!d || d > today()) throw Error('Choose a date up to today.');
      const minutes = num(f.get('minutes'));
      if (minutes < 1 || minutes > 1440) throw Error('Minutes must be between 1 and 1440.');
      const x = { ...t, id: t.id || crypto.randomUUID(), type: ty, date: d, minutes,
        intensity: f.get('intensity') ? num(f.get('intensity')) : null,
        style: ty === 'BJJ' && f.get('style') ? f.get('style') : null,
        rounds: ty === 'BJJ' && f.get('rounds') !== '' ? num(f.get('rounds')) : null,
        notes: f.get('notes') || '' };
      state.training = state.training.filter(a => a.id !== x.id);
      state.training.push(x);
      return { msg: editing ? 'Session updated' : `${TYPE_LABEL[ty]} · ${minutes} min saved` };
    }
  });
}
const notesLabel = ty => ty === 'Gym' ? 'Exercises, sets, reps, weights' : ty === 'BJJ' ? 'Techniques and notes' : 'Distance and notes';
const lastMinutes = type => [...state.training].filter(x => x.type === type).sort((a, b) => b.date.localeCompare(a.date))[0]?.minutes || 60;

async function quickLog(type) {
  const x = { id: crypto.randomUUID(), type, date: today(), minutes: lastMinutes(type), intensity: null, style: null, rounds: null, notes: '' };
  state.training.push(x);
  await save(); render();
  const wk = sessionsIn(type, weekStart(), today()).length, gl = state.goals[type];
  toast(gl ? `${TYPE_LABEL[type]} logged · ${wk} of ${gl} this week` : `${TYPE_LABEL[type]} · ${x.minutes} min logged`, [
    { label: 'Edit', fn: () => trainForm(type, state.training.find(a => a.id === x.id)) },
    { label: 'Undo', fn: async () => { state.training = state.training.filter(a => a.id !== x.id); await save(); render(); toast('Session removed'); } }
  ]);
}

function noteForm(d) {
  const j = state.journal[d] || {};
  show({
    title: d === today() ? 'Check-in · today' : 'Check-in · ' + fmt(d),
    submit: 'Save check-in',
    body: METRICS.map(m => `<div class="rate"><div class="row"><b>${m}</b><small>${HIGH_IS_BAD.includes(m) ? '1 low · 5 high' : '1 poor · 5 great'}</small></div>
      ${seg(m, [['', '–'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']], j[m] ?? '', m)}</div>`).join('')
      + `<details class="optional" ${j.notes || j.tags ? 'open' : ''}><summary>Note · optional</summary>
        <label class="field"><span>Reflection</span><textarea name="notes" rows="5" placeholder="What happened? What did you learn?">${esc(j.notes)}</textarea></label>
        ${field('Tags', 'tags', j.tags || '', 'text', 'placeholder="e.g. travel, competition" autocomplete="off"')}</details>
      ${state.journal[d] ? `<button type="button" class="btn danger-outline block" data-act="delnote" data-date="${d}">Delete check-in</button>` : ''}`,
    onSubmit: f => {
      const x = { ...j, notes: f.get('notes') || '', tags: f.get('tags') || '' };
      METRICS.forEach(m => { const v = num(f.get(m), NaN); x[m] = v >= 1 && v <= 5 ? v : null; });
      if (!x.notes.trim() && !x.tags.trim() && METRICS.every(m => !x[m])) throw Error('Add at least one rating or a note.');
      state.journal[d] = x;
      return { msg: 'Check-in saved' };
    }
  });
}

function examForm(e = null) {
  const editing = !!e, x = e || { name: '', date: shift(today(), 21), unit: 'blocks', total: null, baseline: 0, logs: [] };
  const logs = editing ? [...x.logs].sort((a, b) => b.date.localeCompare(a.date)) : [];
  const s = editing ? examStats(x) : null;
  show({
    title: editing ? x.name : 'New exam', submit: editing ? 'Save exam' : 'Add exam',
    body: `${editing ? `<div class="exam-summary"><div><small>${s.daysLeft >= 0 ? 'Days left' : 'Exam was'}</small><b>${s.daysLeft >= 0 ? s.daysLeft : fmtShort(x.date)}</b></div><div><small>Done</small><b>${n1(s.done)}${s.total ? `<em> / ${n1(s.total)}</em>` : ''}</b></div><div><small>${UNITS[x.unit].label}</small><b>${s.pct != null ? Math.round(s.pct) + '%' : '—'}</b></div></div>
        <p class="muted small">${esc(paceText(x, s))}</p>` : ''}
      ${field('Exam', 'name', x.name, 'text', 'required maxlength="80" autocomplete="off" placeholder="e.g. Linear algebra"')}
      ${field('Date', 'date', x.date, 'date', 'required')}
      <div class="fieldlabel">Measure progress in</div>
      ${seg('unit', Object.entries(UNITS).map(([k, u]) => [k, u.label]), x.unit, 'Unit')}
      <p class="muted small unit-hint">${esc(UNITS[x.unit].hint)}</p>
      <div class="two">${field('Target · optional', 'total', x.total ?? '', 'number', 'min="1" max="100000" step="any" inputmode="decimal" placeholder="e.g. 20"')}${field('Done before', 'baseline', x.baseline || '', 'number', 'min="0" max="100000" step="any" inputmode="decimal" placeholder="0"')}</div>
      ${editing ? `<h3 class="sub">Logged</h3>${logs.length ? `<div class="list">${logs.map(l => `<div class="item"><span class="item-main"><b>${n1(l.amount)} ${unitWord(x.unit, l.amount)}</b><small>${esc(fmtDay(l.date))}</small></span><button type="button" class="icon-btn" data-act="dellog" data-id="${esc(x.id)}" data-l="${esc(l.id)}" aria-label="Delete this entry">${I.close}</button></div>`).join('')}</div>` : '<p class="muted small">Nothing logged yet.</p>'}
        <div class="two"><button type="button" class="btn" data-act="studylog" data-id="${esc(x.id)}">${I.plusS}<span>Log progress</span></button><button type="button" class="btn" data-act="archive" data-id="${esc(x.id)}">${x.archived ? 'Restore to upcoming' : 'Move to past'}</button></div>
        <button type="button" class="btn danger-outline block" data-act="delexam" data-id="${esc(x.id)}">Delete exam</button>` : ''}`,
    onSubmit: f => {
      const name = String(f.get('name') || '').trim(), date = f.get('date'), unit = f.get('unit');
      if (!name) throw Error('Name the exam.');
      if (!validDate(date)) throw Error('Choose the exam date.');
      if (!editing && date < today()) throw Error('The exam date is in the past.');
      if (!UNITS[unit]) throw Error('Choose how to measure progress.');
      const total = f.get('total') === '' ? null : num(f.get('total'));
      if (total !== null && !(total > 0)) throw Error('Target must be more than 0, or empty.');
      const baseline = Math.max(0, num(f.get('baseline')));
      if (editing) Object.assign(e, { name, date, unit, total, baseline });
      else state.exams.push({ id: crypto.randomUUID(), name, date, unit, total, baseline, created: today(), archived: false, logs: [] });
      return { msg: editing ? 'Exam saved' : `${name} added · ${plural(daysBetween(date, today()), 'day')} to go` };
    }
  });
}
function studyLogForm(e) {
  const u = UNITS[e.unit], last = [...e.logs].sort((a, b) => b.date.localeCompare(a.date))[0];
  show({
    title: `Log · ${e.name}`, submit: 'Save',
    body: `<div class="two">${field(u.label, 'amount', last ? last.amount : u.chips[0], 'number', 'required min="0.5" max="10000" step="any" inputmode="decimal"')}${field('Date', 'date', today(), 'date', `required max="${today()}"`)}</div>
      <div class="chips">${u.chips.map(c => `<button type="button" class="chip" data-act="setnum" data-f="amount" data-v="${c}">${c}</button>`).join('')}</div>
      <p class="muted small">${esc(u.hint)}</p>`,
    onSubmit: f => {
      const amount = num(f.get('amount')), d = f.get('date');
      if (!(amount > 0)) throw Error('Enter an amount.');
      if (!validDate(d) || d > today()) throw Error('Choose a date up to today.');
      const l = { id: crypto.randomUUID(), date: d, amount };
      e.logs.push(l);
      return { msg: `${e.name} · +${n1(amount)} ${unitWord(e.unit, amount)}`, actions: [{ label: 'Undo', fn: async () => { e.logs = e.logs.filter(x => x.id !== l.id); await save(); render(); toast('Entry removed'); } }] };
    }
  });
}
async function studyOne(e) {
  const l = { id: crypto.randomUUID(), date: today(), amount: 1 };
  e.logs.push(l); await save(); render();
  const s = examStats(e);
  toast(`${e.name} · ${n1(s.done)}${s.total ? ' / ' + n1(s.total) : ''} blocks`, [{ label: 'Undo', fn: async () => { e.logs = e.logs.filter(x => x.id !== l.id); await save(); render(); toast('Block removed'); } }]);
}
function timelineSheet(k) {
  const h = health(k);
  show({
    title: `${KIND[k].free} · body timeline`,
    body: `<p class="muted small">Typical changes reported by public-health sources. Timing differs between people; this is not medical advice.</p>
      <ol class="timeline">${healthItems(k).map(i => { const done = i.at <= h.el; return `<li class="${done ? 'done' : ''}"><span class="tl-dot" aria-hidden="true">${done ? I.check : ''}</span><div><b>${esc(i.when)}</b>${done ? '' : `<small> · in ${esc(fmtIn(i.at - h.el))}</small>`}<p>${esc(done ? i.you : i.text)}</p><small class="src">${esc(i.src)}</small></div></li>`; }).join('')}</ol>`
  });
}

function settingsForm() {
  const lb = state.lastBackup ? daysBetween(today(), day(state.lastBackup)) : null, s = state.smoking;
  show({
    title: 'Settings', submit: 'Save settings',
    body: `<h3 class="sub">Timers</h3>
      ${sw('Alcohol-free timer', 'trackAlcohol', state.tracks.alcohol)}
      ${sw('Smoke-free timer', 'trackSmoking', state.tracks.smoking && !!s.start)}
      <div class="grp grp-alcohol" ${state.tracks.alcohol ? '' : 'hidden'}>
        <h3 class="sub">Alcohol</h3>
        <div class="two">${field('Alcohol-free since', 'start', toLocalInput(state.start), 'datetime-local')}${field('Goal (days)', 'target', state.target, 'number', 'min="1" max="10000" inputmode="numeric"')}</div>
        <div class="two">${field('Beers per week before', 'drinks', state.drinks, 'number', 'min="0" step="0.5" inputmode="decimal"')}${field('Spent per week (RSD)', 'spend', state.spend, 'number', 'min="0" inputmode="numeric"')}</div>
        ${field('Calories per beer (500 ml ≈ 215)', 'beerCalories', beerCalories(), 'number', 'min="0" max="2000" step="1" inputmode="numeric"')}
      </div>
      <div class="grp grp-smoking" ${state.tracks.smoking && s.start ? '' : 'hidden'}>
        <h3 class="sub">Smoking</h3>
        <div class="two">${field('Smoke-free since', 'sStart', s.start ? toLocalInput(s.start) : '', 'datetime-local')}${field('Goal (days)', 'sTarget', s.target, 'number', 'min="1" max="10000" inputmode="numeric"')}</div>
        <div class="three">${field('Cigarettes / day before', 'sPerDay', s.perDay, 'number', 'min="0" max="200" inputmode="numeric"')}${field('Pack price (RSD)', 'sPackPrice', s.packPrice, 'number', 'min="0" inputmode="numeric"')}${field('Per pack', 'sPerPack', s.perPack, 'number', 'min="1" max="100" inputmode="numeric"')}</div>
      </div>
      <h3 class="sub">Weekly training targets</h3>
      <div class="three">${TYPES.map(t => field(TYPE_LABEL[t], t, state.goals[t], 'number', 'min="0" max="21" inputmode="numeric"')).join('')}</div>
      <h3 class="sub">Data</h3>
      <p class="muted small">Encrypted backup file. Keep it in Files or iCloud Drive. It opens only with the passphrase used when it was made.</p>
      <div class="two"><button type="button" class="btn" data-act="backup">Create backup</button><button type="button" class="btn" data-act="restore">Restore…</button></div>
      <p class="muted small">${lb === null ? 'No backup made on this device yet.' : `Last backup ${lb === 0 ? 'today' : plural(lb, 'day') + ' ago'}.`}</p>
      <h3 class="sub">Privacy</h3>
      <p class="muted small">Records are encrypted on this device (AES-GCM, key from your passphrase via PBKDF2, 600,000 rounds). Lock removes the key from memory; the app also locks after 5 minutes in the background. While unlocked, anyone holding your phone can read the app.</p>
      <p class="version">Disciplina v${APP_VERSION}</p>`,
    onSubmit: f => {
      const ta = f.get('trackAlcohol') === 'on', ts = f.get('trackSmoking') === 'on';
      const lastEnd = arr => arr.reduce((m, p) => !m || p.end > m ? p.end : m, null);
      // alcohol (fields always kept, even when the timer is hidden)
      const d = new Date(f.get('start'));
      if (isNaN(d) || d > new Date()) throw Error('Alcohol-free start must be a past date.');
      const le = lastEnd(state.previous);
      if (le && d < new Date(le)) throw Error(`Alcohol-free start overlaps an earlier period that ended ${fmt(day(le))}.`);
      // smoking
      let sStart = s.start;
      if (ts) {
        const sd = new Date(f.get('sStart'));
        if (!f.get('sStart') || isNaN(sd)) throw Error('Set when you became smoke-free.');
        if (sd > new Date()) throw Error('Smoke-free start cannot be in the future.');
        const sle = lastEnd(s.previous);
        if (sle && sd < new Date(sle)) throw Error(`Smoke-free start overlaps an earlier period that ended ${fmt(day(sle))}.`);
        sStart = sd.toISOString();
      }
      state.start = d.toISOString();
      state.target = Math.max(1, num(f.get('target'), state.target));
      state.drinks = Math.max(0, num(f.get('drinks')));
      state.spend = Math.max(0, num(f.get('spend')));
      state.beerCalories = Math.max(0, num(f.get('beerCalories'), 215));
      state.tracks.alcohol = ta; state.tracks.smoking = ts && !!sStart;
      Object.assign(s, { start: sStart, target: Math.max(1, num(f.get('sTarget'), s.target)), perDay: Math.max(0, num(f.get('sPerDay'))), packPrice: Math.max(0, num(f.get('sPackPrice'))), perPack: Math.max(1, num(f.get('sPerPack'), 20)) });
      TYPES.forEach(t => state.goals[t] = Math.max(0, num(f.get(t))));
      return { msg: 'Settings saved' };
    }
  });
}

function restoreForm() {
  show({
    title: 'Restore backup', submit: 'Restore',
    body: `<p class="callout warn">Restoring replaces every record on this device. The backup's passphrase becomes this device's passphrase. A copy of the current records is kept inside the app's storage.</p>
      <label class="field"><span>Backup file (.forge)</span><input type="file" name="file" required></label>
      <label class="field"><span>Passphrase used for that backup</span><input type="password" name="pass" required autocomplete="current-password"></label>`,
    onSubmit: async f => {
      const file = f.get('file');
      if (!file || !file.size) throw Error('Choose a backup file.');
      const raw = await file.text();
      let r;
      try { r = await openBlob(raw, f.get('pass')); } catch { throw Error('Could not open this backup. Check the file and passphrase.'); }
      try { migrate(r.state); } catch { throw Error('The backup does not contain readable records.'); }
      if (!confirm('Replace all records on this device with this backup?')) return false;
      await queue.catch(() => {});
      safetyCopy('before-restore', true);
      localStorage.setItem(KEY, raw);
      state = r.state; key = r.key; salt = r.salt; heroKind = null;
      return { msg: 'Backup restored' };
    }
  });
}

function slipForm(k) {
  const r = K(k);
  show({
    title: KIND[k].slip, submit: 'Record and end streak',
    body: `<p class="muted">This ends the current ${KIND[k].free.toLowerCase()} streak at the time below and starts a new one. You can undo it right after saving, or correct it later in Insights.</p>
      ${field('Time', 'time', toLocalInput(new Date()), 'datetime-local', 'required')}`,
    onSubmit: f => {
      const t = new Date(f.get('time'));
      if (isNaN(t) || t > new Date() || t < new Date(r.start)) throw Error('Choose a time within the current streak.');
      const snap = JSON.stringify({ start: r.start, previous: r.previous, events: r.events });
      r.previous.push({ start: r.start, end: t.toISOString() });
      r.events.push(day(t));
      r.start = t.toISOString();
      return { msg: KIND[k].event, actions: [{ label: 'Undo', fn: async () => { const o = JSON.parse(snap), rr = K(k); rr.start = o.start; rr.previous = o.previous; rr.events = o.events; await save(); render(); toast('Record removed'); } }] };
    }
  });
}
function periodForm(k, i) {
  const r = K(k), p = r.previous[i];
  if (!p) return;
  show({
    title: `${KIND[k].free} period`, submit: 'Save period',
    body: `${field('Started', 'start', toLocalInput(p.start), 'datetime-local', 'required')}
      ${field('Ended (slip recorded)', 'end', toLocalInput(p.end), 'datetime-local', 'required')}
      <button type="button" class="btn danger-outline block" data-act="delperiod" data-k="${k}" data-i="${i}">Delete this period</button>`,
    onSubmit: f => {
      const s = new Date(f.get('start')), e = new Date(f.get('end'));
      if (isNaN(s) || isNaN(e) || s >= e) throw Error('The end must be after the start.');
      if (e > new Date(r.start)) throw Error('The end cannot be after your current streak started.');
      const j = r.events.indexOf(day(p.end));
      if (j >= 0) r.events[j] = day(e);
      r.previous[i] = { ...p, start: s.toISOString(), end: e.toISOString() };
      return { msg: 'Period updated' };
    }
  });
}

/* ---------- backup ---------- */
async function backup() {
  await queue.catch(() => {});
  const raw = localStorage.getItem(KEY), name = `disciplina-${today()}.forge`;
  let done = false;
  try {
    const file = new File([raw], name, { type: 'application/octet-stream' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Disciplina backup' });
      done = true;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  if (!done) {
    const url = URL.createObjectURL(new Blob([raw], { type: 'application/octet-stream' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  state.lastBackup = new Date().toISOString();
  await save();
  if (modal.open) modal.close();
  render(); toast('Backup created · keep it in Files');
}

/* ---------- events ---------- */
async function confirmDelete(msg, fn) {
  if (!confirm(msg)) return;
  fn(); await save(); if (modal.open) modal.close(); render();
}
const examById = id => state.exams.find(e => e.id === id);
document.addEventListener('click', async e => {
  if (e.target === modal) { modal.close(); return; }
  const b = e.target.closest('button');
  if (!b || !state) return;
  if (b.dataset.view) { view = b.dataset.view; search = ''; hideToast(); if (modal.open) modal.close(); render(); window.scrollTo(0, 0); return; }
  const a = b.dataset.act, d = b.dataset.date, k = b.dataset.k;
  switch (a) {
    case 'toast': { const act = toastActions[+b.dataset.i]; hideToast(); if (act) await act.fn(); break; }
    case 'close': modal.close(); break;
    case 'lock': await lock(); break;
    case 'settings': settingsForm(); break;
    case 'hero': heroKind = k; render(); break;
    case 'timeline': if (KINDS.includes(k)) timelineSheet(k); break;
    case 'quick': await quickLog(b.dataset.type); break;
    case 'train': trainForm(b.dataset.type, {}, d || today()); break;
    case 'edittrain': { const t = state.training.find(x => x.id === b.dataset.id); if (t) trainForm(t.type, t); break; }
    case 'deltrain': await confirmDelete('Delete this session? This cannot be undone.', () => { state.training = state.training.filter(t => t.id !== b.dataset.id); }); break;
    case 'setnum': { const inp = modal.querySelector(`input[name="${b.dataset.f}"]`); if (inp) inp.value = b.dataset.v; break; }
    case 'note': noteForm(d); break;
    case 'delnote': await confirmDelete('Delete this check-in? This cannot be undone.', () => { delete state.journal[d]; }); break;
    case 'hmode': historyMode = b.dataset.m; render(); break;
    case 'mode': yearMode = b.dataset.mode === 'year'; render(); break;
    case 'prev': case 'next': { const s = a === 'prev' ? -1 : 1; month = new Date(month.getFullYear() + (yearMode ? s : 0), month.getMonth() + (yearMode ? 0 : s), 1); render(); break; }
    case 'month': month = new Date(month.getFullYear(), +b.dataset.month, 1); yearMode = false; render(); break;
    case 'day': dayDetail(d); break;
    case 'period': period = +b.dataset.period; render(); break;
    case 'tfilter': trainFilter = b.dataset.t; render(); break;
    case 'slip': if (tracked().includes(k)) slipForm(k); break;
    case 'editperiod': periodForm(k, +b.dataset.i); break;
    case 'delperiod': {
      const r = K(k), i = +b.dataset.i, p = r.previous[i];
      if (!p) break;
      await confirmDelete('Delete this period? Its days will show as "no record" in the calendar.', () => {
        const j = r.events.indexOf(day(p.end)); if (j >= 0) r.events.splice(j, 1);
        r.previous.splice(i, 1);
      });
      break;
    }
    case 'undoslip': {
      const r = K(k);
      if (!r.previous.length) break;
      const i = r.previous.reduce((m, p, j, arr) => p.end > arr[m].end ? j : m, 0), p = r.previous[i];
      await confirmDelete(`Remove the ${KIND[k].label.toLowerCase()} record of ${fmt(day(p.end))}? That period joins your current streak, which then starts ${fmt(day(p.start))}.`, () => {
        const j = r.events.lastIndexOf(day(p.end)); if (j >= 0) r.events.splice(j, 1);
        r.previous.splice(i, 1);
        r.start = p.start;
      });
      break;
    }
    case 'newexam': examForm(); break;
    case 'exam': { const x = examById(b.dataset.id); if (x) examForm(x); break; }
    case 'study1': { const x = examById(b.dataset.id); if (x) await studyOne(x); break; }
    case 'studylog': { const x = examById(b.dataset.id); if (x) studyLogForm(x); break; }
    case 'dellog': { const x = examById(b.dataset.id); if (x) await confirmDelete('Delete this entry?', () => { x.logs = x.logs.filter(l => l.id !== b.dataset.l); }); break; }
    case 'archive': { const x = examById(b.dataset.id); if (x) { x.archived = !x.archived; await save(); modal.close(); render(); toast(x.archived ? 'Moved to past exams' : 'Back in upcoming'); } break; }
    case 'delexam': { const x = examById(b.dataset.id); if (x) await confirmDelete(`Delete "${x.name}" and all its logged progress? This cannot be undone.`, () => { state.exams = state.exams.filter(y => y.id !== x.id); }); break; }
    case 'backup': await backup(); break;
    case 'restore': restoreForm(); break;
  }
});
document.addEventListener('change', e => {
  const r = e.target;
  if (r.type === 'radio') {
    r.closest('.seg')?.querySelectorAll('label').forEach(l => l.classList.toggle('on', l.contains(r) && r.checked));
    if (r.name === 'type') {
      const bj = modal.querySelector('.bjj'); if (bj) bj.hidden = r.value !== 'BJJ';
      const nl = modal.querySelector('.notes-label'); if (nl) nl.textContent = notesLabel(r.value);
    }
    if (r.name === 'unit') { const h = modal.querySelector('.unit-hint'); if (h && UNITS[r.value]) h.textContent = UNITS[r.value].hint; }
  }
  if (r.name === 'trackAlcohol') modal.querySelector('.grp-alcohol').hidden = !r.checked;
  if (r.name === 'trackSmoking') {
    modal.querySelector('.grp-smoking').hidden = !r.checked;
    const inp = modal.querySelector('input[name=sStart]');
    if (r.checked && inp && !inp.value) inp.value = toLocalInput(new Date());
  }
});
document.addEventListener('input', e => { if (e.target.id === 'search') { search = e.target.value; $('#jlist').innerHTML = journalList(); } });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (state && hiddenAt && Date.now() - hiddenAt > AUTOLOCK_MS) lock();
});

if (!window.crypto || !crypto.subtle) app.textContent = 'Open Disciplina over HTTPS or localhost to use encryption.';
else lockScreen();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
