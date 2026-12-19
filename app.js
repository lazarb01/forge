'use strict';
/* DISCIPLINA (formerly FORGE) — private, local-first discipline log.
   DATA COMPATIBILITY: the storage key, the {salt,iv,data} envelope, PBKDF2-SHA256 600k -> AES-GCM-256
   and the record structure are unchanged since v1. New fields are added only through migrate(). */

const APP_VERSION = '2.3.0';
const KEY = 'forge-v1';                 // never rename: existing encrypted records live here
const SAFETY_PREFIX = 'forge-v1-safety-'; // encrypted copies kept before a migration or a restore
const SCHEMA = 2;
const TYPES = ['Gym', 'BJJ', 'Run'];
const TYPE_LABEL = { Gym: 'Strength', BJJ: 'Jiu-jitsu', Run: 'Run' };
const METRICS = ['Mood', 'Energy', 'Sleep', 'Craving', 'Stress'];
const HIGH_IS_BAD = ['Craving', 'Stress'];
const MILESTONES = [1, 3, 7, 14, 30, 60, 90, 180, 365, 500, 730, 1000, 1461, 1826];
const DAY_MS = 86400000, WEEK_MS = 7 * DAY_MS, AUTOLOCK_MS = 5 * 60000, EVENING_HOUR = 22;

const $ = s => document.querySelector(s);
const app = $('#app'), nav = $('#nav'), modal = $('#modal'), toastEl = $('#toast');
const enc = new TextEncoder(), dec = new TextDecoder();

let state = null, key = null, salt = null, queue = Promise.resolve();
let view = 'Today', month = new Date(), yearMode = false, period = 30, search = '', trainFilter = 'All', hiddenAt = 0;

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
const num = (v, d = 0) => { const n = Number(v); return v !== '' && v !== null && Number.isFinite(n) ? n : d; };
const nf = n => Math.round(n).toLocaleString('en-GB');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmt = d => parse(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtShort = d => parse(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const fmtLong = d => parse(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const toLocalInput = iso => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const hours = mins => (mins / 60).toFixed(1).replace(/\.0$/, '');

const ic = (p, s = 22) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${p}</svg>`;
const I = {
  Today: ic('<path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z"/>'),
  Training: ic('<path d="M6.5 7v10M3.5 9.5v5M17.5 7v10M20.5 9.5v5M6.5 12h11"/>'),
  Calendar: ic('<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>'),
  Journal: ic('<path d="M6 4h10a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2z"/><path d="M6 18a2 2 0 0 1 2-2h10M10 8h5M10 11h4"/>'),
  Insights: ic('<path d="M5 19v-7M12 19V5M19 19v-5"/>'),
  settings: ic('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  lock: ic('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
  close: ic('<path d="M6 6l12 12M18 6 6 18"/>', 20),
  plus: ic('<path d="M12 5v14M5 12h14"/>', 24),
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
  return { schemaVersion: SCHEMA, start, drinks: 0, spend: 0, beerCalories: 215, goals: { Gym: 4, BJJ: 3, Run: 0 }, target: 90, training: [], journal: {}, drinking: [], previous: [], lastBackup: null };
}
/* Idempotent: running it twice gives the same result. Never deletes records. */
function migrate(s) {
  if (!s || typeof s !== 'object' || typeof s.start !== 'string' || isNaN(new Date(s.start))) throw Error('records');
  const before = JSON.stringify(s);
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
    x.intensity = i >= 1 && i <= 10 ? i : null;            // 0 was the old "not entered"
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
  s.schemaVersion = Math.max(SCHEMA, num(s.schemaVersion));
  return JSON.stringify(s) !== before;
}

/* ---------- derived values ---------- */
const elapsed = () => Math.max(0, Date.now() - new Date(state.start));
const soberDays = () => Math.floor(elapsed() / DAY_MS);
const sessionsIn = (type, a, b) => state.training.filter(t => (!type || t.type === type) && t.date >= a && t.date <= b);
const beerCalories = () => state.beerCalories ?? 215;
const weeklyCalories = () => Math.round(Math.max(0, state.drinks) * beerCalories() * Math.min(1, elapsed() / WEEK_MS));
const status = d => state.drinking.includes(d) ? 'drink'
  : d >= day(state.start) && d <= today() ? 'sober'
  : state.previous.some(p => d >= day(p.start) && d < day(p.end)) ? 'sober' : '';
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
function milestones(d) {
  const all = [...new Set([...MILESTONES, state.target])].sort((a, b) => a - b);
  const next = all.find(m => m > d) ?? null;
  const prev = [...all].reverse().find(m => m <= d) ?? 0;
  return { next, prev, reached: MILESTONES.filter(m => m <= d) };
}
const ratingLine = j => METRICS.filter(m => j && j[m]).map(m => `${m} ${j[m]}`).join(' · ');
const periodDays = p => Math.floor((new Date(p.end) - new Date(p.start)) / DAY_MS);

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
      view = 'Today'; render();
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
function render() {
  app.className = '';
  nav.hidden = false;
  nav.innerHTML = ['Today', 'Training', 'Calendar', 'Journal', 'Insights'].map(v =>
    `<button class="${view === v ? 'active' : ''}" data-view="${v}" ${view === v ? 'aria-current="page"' : ''}>${I[v]}<span>${v}</span></button>`).join('');
  const views = { Today: home, Training: training, Calendar: calendar, Journal: journal, Insights: insights };
  app.innerHTML = `<header class="top">
    <div class="brand">${MARK}<span>DISCIPLINA</span></div>
    <div class="top-actions">
      <button class="icon-btn" data-act="lock" aria-label="Lock">${I.lock}</button>
      <button class="icon-btn" data-act="settings" aria-label="Settings">${I.settings}</button>
    </div></header>${views[view]()}`;
  tick();
}

/* ---------- Today ---------- */
function home() {
  const d = soberDays(), ms = milestones(d), t = today();
  const logged = state.training.filter(x => x.date === t);
  const j = state.journal[t];
  const evening = new Date().getHours() >= EVENING_HOUR && !j;
  const span = ms.next ? ms.next - ms.prev : 1;
  const pct = ms.next ? Math.min(100, (d - ms.prev) / span * 100) : 100;
  const facts = [];
  if (state.spend > 0) facts.push(['Saved', nf(elapsed() / WEEK_MS * state.spend), 'RSD']);
  if (state.drinks > 0) facts.push(['Beers skipped', nf(Math.floor(elapsed() / WEEK_MS * state.drinks)), ''], ['Kcal · 7 days', nf(weeklyCalories()), '']);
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
  const records = state.training.length + Object.keys(state.journal).length;
  const backupDue = records >= 5 && (lb === null || lb >= 14);
  return `<p class="dateline">${esc(fmtLong(t))}</p>
  <section class="hero" aria-label="Alcohol-free streak">
    <p class="eyebrow">Alcohol-free</p>
    <div class="counter"><span class="number" id="counter">${d}</span><span class="unit">${d === 1 ? 'day' : 'days'}</span></div>
    <p class="clock" id="clock"></p>
    ${ms.next ? `<div class="track" role="progressbar" aria-valuemin="${ms.prev}" aria-valuemax="${ms.next}" aria-valuenow="${d}" aria-label="Progress to ${ms.next} days"><i style="width:${pct}%"></i></div>
    <div class="row small"><span>${ms.next === state.target ? 'Goal' : 'Next'} · ${ms.next} days</span><span>${plural(ms.next - d, 'day')} to go</span></div>` : ''}
    ${facts.length ? `<div class="facts f${facts.length}">${facts.map(([l, v, u]) => `<div><small>${l}</small><b>${v}${u ? `<em>${u}</em>` : ''}</b></div>`).join('')}</div>`
      : `<button class="linkrow" data-act="settings"><span>Add your old weekly habit to see money and beer not consumed</span>${I.chev}</button>`}
  </section>
  ${evening ? checkin : ''}
  <section class="block">
    <div class="row head"><h2>Log training</h2><small>${logged.length ? plural(logged.length, 'session') + ' today' : 'One tap · undo available'}</small></div>
    <div class="quickgrid">${TYPES.map(x => `<button class="quick" data-act="quick" data-type="${x}" aria-label="Log ${TYPE_LABEL[x]} session now"><span>${TYPE_LABEL[x]}</span>${I.plus}</button>`).join('')}</div>
    ${logged.map(x => `<button class="logline" data-act="edittrain" data-id="${esc(x.id)}"><span>${I.check}${esc(TYPE_LABEL[x.type] || x.type)}</span><small>${esc(x.minutes)} min${x.intensity ? ' · RPE ' + esc(x.intensity) : ''}</small>${I.chev}</button>`).join('')}
  </section>
  ${evening ? '' : checkin}
  <section class="block">
    <div class="row head"><h2>This week</h2>${goalRun() > 1 ? `<small>${goalRun()} weeks on target</small>` : ''}</div>
    ${weekRows || `<button class="linkrow" data-act="settings"><span>Set weekly training targets</span>${I.chev}</button>`}
  </section>
  ${backupDue ? `<button class="linkrow warn" data-act="backup"><span><b>Backup</b> · ${lb === null ? 'none yet on this device' : `last one ${lb} days ago`}</span>${I.chev}</button>` : ''}
  <details class="quiet"><summary>Alcohol log</summary>
    <p class="muted">Recording alcohol ends the current streak. Past periods stay in your history and can be corrected in Insights.</p>
    <button class="btn danger-outline block" data-act="drink">Record alcohol use</button>
  </details>`;
}
function tick() {
  if (!state || view !== 'Today') return;
  const x = elapsed(), el = $('#counter');
  if (!el) return;
  el.textContent = String(Math.floor(x / DAY_MS));
  $('#clock').textContent = `${pad(Math.floor(x / 3600000) % 24)} h  ${pad(Math.floor(x / 60000) % 60)} min  ${pad(Math.floor(x / 1000) % 60)} s`;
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

/* ---------- Calendar ---------- */
function monthCells(y, m, mini = false) {
  const offset = (new Date(y, m, 1).getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate(), t = today();
  const blanks = Array.from({ length: offset }, () => mini ? '<i class="blank"></i>' : '<span></span>').join('');
  return blanks + Array.from({ length: n }, (_, i) => {
    const d = day(new Date(y, m, i + 1)), ts = state.training.filter(x => x.date === d), s = status(d), j = state.journal[d];
    if (mini) return `<i class="${s} ${ts.length ? 'trained' : ''}"></i>`;
    const label = `${fmtLong(d)}: ${s === 'sober' ? 'alcohol-free' : s === 'drink' ? 'alcohol recorded' : 'no alcohol record'}${ts.length ? ', ' + plural(ts.length, 'session') : ''}${j ? ', check-in' : ''}`;
    return `<button class="day ${s} ${d === t ? 'today' : ''} ${d > t ? 'future' : ''}" data-act="day" data-date="${d}" aria-label="${esc(label)}">
      <span>${i + 1}</span><span class="marks">${ts.length ? `<i class="tr${ts.length > 1 ? ' x2' : ''}"></i>` : ''}${j ? '<i class="nt"></i>' : ''}</span></button>`;
  }).join('');
}
function calendar() {
  const y = month.getFullYear(), m = month.getMonth();
  return `<div class="row title"><h1>Calendar</h1>
    <div class="seg small" role="radiogroup" aria-label="View"><button role="radio" aria-checked="${!yearMode}" class="${!yearMode ? 'on' : ''}" data-act="mode" data-mode="month">Month</button><button role="radio" aria-checked="${yearMode}" class="${yearMode ? 'on' : ''}" data-act="mode" data-mode="year">Year</button></div></div>
  <section class="panel cal">
    <div class="row cal-head"><button class="icon-btn" data-act="prev" aria-label="Previous">${I.left}</button>
      <h2>${yearMode ? y : month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h2>
      <button class="icon-btn" data-act="next" aria-label="Next">${I.right}</button></div>
    ${yearMode
      ? `<div class="year">${Array.from({ length: 12 }, (_, i) => `<button class="mini" data-act="month" data-month="${i}" aria-label="${new Date(y, i, 1).toLocaleDateString('en-GB', { month: 'long' })}"><small>${new Date(y, i, 1).toLocaleDateString('en-GB', { month: 'short' })}</small><div class="mgrid">${monthCells(y, i, true)}</div></button>`).join('')}</div>`
      : `<div class="grid7 dow">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<small>${d}</small>`).join('')}</div><div class="grid7">${monthCells(y, m)}</div>`}
  </section>
  <div class="legend"><span><i class="lg sober"></i>Alcohol-free</span><span><i class="lg drink"></i>Alcohol</span><span><i class="lg tr"></i>Training</span><span><i class="lg nt"></i>Check-in</span></div>`;
}
function dayDetail(d) {
  const ts = state.training.filter(x => x.date === d), j = state.journal[d], s = status(d), past = d <= today();
  show({
    title: fmtLong(d),
    body: `<p class="status ${s}">${s === 'sober' ? 'Alcohol-free' : s === 'drink' ? 'Alcohol recorded' : 'No alcohol record for this day'}</p>
    <h3 class="sub">Training</h3>
    ${ts.length ? `<div class="list">${ts.map(x => `<button type="button" class="item" data-act="edittrain" data-id="${esc(x.id)}"><span class="item-main"><b>${esc(TYPE_LABEL[x.type] || x.type)}</b><small>${esc(x.minutes)} min${x.notes ? ' · ' + esc(x.notes.slice(0, 60)) : ''}</small></span>${I.chev}</button>`).join('')}</div>` : '<p class="muted">No sessions.</p>'}
    ${past ? `<div class="chips">${TYPES.map(x => `<button type="button" class="chip" data-act="train" data-type="${x}" data-date="${d}">+ ${TYPE_LABEL[x]}</button>`).join('')}</div>` : ''}
    <h3 class="sub">Check-in</h3>
    ${j ? `<button type="button" class="item" data-act="note" data-date="${d}"><span class="item-main"><b>${esc(ratingLine(j) || 'Note')}</b><small>${esc((j.notes || '').slice(0, 140) || 'No written note')}</small></span>${I.chev}</button>`
      : past ? `<button type="button" class="chip" data-act="note" data-date="${d}">+ Add check-in</button>` : '<p class="muted">Future day.</p>'}`
  });
}

/* ---------- Journal ---------- */
function journalList() {
  const q = search.trim().toLowerCase();
  const entries = Object.entries(state.journal).filter(([d, j]) => j && (!q || `${d} ${fmt(d)} ${j.notes || ''} ${j.tags || ''}`.toLowerCase().includes(q))).sort((a, b) => b[0].localeCompare(a[0]));
  if (!entries.length) return `<div class="empty"><b>${q ? 'No matching entries' : 'No check-ins yet'}</b><p>${q ? 'Try a different word or date.' : 'A check-in takes about ten seconds. Ratings are optional.'}</p></div>`;
  return `<div class="list">${entries.map(([d, j]) => `<button class="item tall" data-act="note" data-date="${d}">
    <span class="item-main"><b>${esc(fmt(d))}</b>${ratingLine(j) ? `<small class="rl">${esc(ratingLine(j))}</small>` : ''}<span class="excerpt">${esc(j.notes || 'No written note')}</span>${j.tags ? `<small>${esc(j.tags)}</small>` : ''}</span>${I.chev}</button>`).join('')}</div>`;
}
function journal() {
  return `<div class="row title"><h1>Journal</h1><button class="btn primary" data-act="note" data-date="${today()}">${I.plus}<span>Check-in</span></button></div>
  <input id="search" class="search" type="search" placeholder="Search notes, tags or dates" value="${esc(search)}" autocomplete="off" enterkeyhint="search" aria-label="Search journal">
  <div id="jlist">${journalList()}</div>`;
}

/* ---------- Insights ---------- */
function insights() {
  const end = today(), start = shift(end, 1 - period);
  const js = Object.entries(state.journal).filter(([d, j]) => j && d >= start && d <= end).sort((a, b) => a[0].localeCompare(b[0]));
  const inP = sessionsIn(null, start, end), mins = inP.reduce((s, x) => s + num(x.minutes), 0);
  const trainedDays = new Set(state.training.map(x => x.date));
  const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '—';

  // weekly bars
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

  // weekly target achievement inside the period
  let evalW = 0, metW = 0;
  const first = firstTraining();
  if (goalTypes().length && first) {
    for (let w = weekStartOf(start); w <= weekStart(); w = shift(w, 7)) {
      if (w < weekStartOf(first)) continue;
      const met = weekMet(w);
      if (w === weekStart() && !met) continue;  // current week still open
      evalW++; if (met) metW++;
    }
  }

  // check-in metrics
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

  // training vs rest days
  const cmp = withData.map(m => {
    const tr = js.filter(([d, j]) => j[m] && trainedDays.has(d)).map(([, j]) => j[m]);
    const rs = js.filter(([d, j]) => j[m] && !trainedDays.has(d)).map(([, j]) => j[m]);
    return tr.length && rs.length ? `<tr><th>${m}</th><td>${avg(tr)}<small> n=${tr.length}</small></td><td>${avg(rs)}<small> n=${rs.length}</small></td></tr>` : '';
  }).join('');

  // alcohol-free history
  const cur = soberDays(), longest = Math.max(cur, ...state.previous.map(periodDays));
  const total = cur + state.previous.reduce((s, p) => s + Math.max(0, periodDays(p)), 0);
  const prev = state.previous.map((p, i) => ({ p, i })).sort((a, b) => String(b.p.end).localeCompare(String(a.p.end)));
  const reached = milestones(cur).reached;

  return `<div class="row title"><h1>Insights</h1></div>
  <div class="seg" role="radiogroup" aria-label="Period">${[7, 30, 90, 365].map(p => `<button role="radio" aria-checked="${period === p}" class="${period === p ? 'on' : ''}" data-act="period" data-period="${p}">${p === 365 ? '1 year' : p + ' days'}</button>`).join('')}</div>

  <section class="panel"><p class="eyebrow">Training · last ${period} days</p>
    <div class="stats3"><div><small>Sessions</small><b>${inP.length}</b></div><div><small>Hours</small><b>${hours(mins)}</b></div><div><small>Per week</small><b>${(inP.length / (period / 7)).toFixed(1)}</b></div></div>
    <div class="typelist">${TYPES.map(t => { const a = inP.filter(x => x.type === t); return `<div class="row"><span>${TYPE_LABEL[t]}</span><span class="muted">${plural(a.length, 'session')} · ${hours(a.reduce((s, x) => s + num(x.minutes), 0))} h</span></div>`; }).join('')}</div>
    ${evalW ? `<div class="row callout"><span>Weekly target met</span><b>${metW} of ${plural(evalW, 'week')}</b></div>` : ''}
  </section>

  <section class="panel"><div class="row"><p class="eyebrow">Sessions per week</p><span class="keys"><i class="k-gym"></i>Str <i class="k-bjj"></i>BJJ <i class="k-run"></i>Run</span></div>${chart}</section>

  <section class="panel"><p class="eyebrow">Check-ins · last ${period} days</p>
    ${withData.length ? metricsHtml : `<div class="empty inline"><b>No ratings in this period</b><p>Ratings from daily check-ins appear here.</p></div>`}
    ${withData.length && noData.length ? `<p class="muted small">No ratings yet: ${noData.join(', ')}</p>` : ''}
  </section>

  ${cmp ? `<section class="panel"><p class="eyebrow">Training days vs rest days</p>
    <table class="cmp"><thead><tr><th></th><th>Training</th><th>Rest</th></tr></thead><tbody>${cmp}</tbody></table>
    <p class="muted small">Averages of your own check-ins. A difference here describes your log; it does not show that training causes it.</p></section>` : ''}

  <section class="panel"><p class="eyebrow">Alcohol-free history</p>
    <div class="stats3"><div><small>Current</small><b>${cur}</b><small>days</small></div><div><small>Longest</small><b>${longest}</b><small>days</small></div><div><small>Total</small><b>${total}</b><small>days</small></div></div>
    ${reached.length ? `<p class="muted small ms">Milestones in this streak: ${reached.join(' · ')}</p>` : ''}
    ${prev.length ? `<div class="list">${prev.map(({ p, i }) => `<button class="item" data-act="editperiod" data-i="${i}"><span class="item-main"><b>${plural(periodDays(p), 'day')}</b><small>${esc(fmt(day(p.start)))} – ${esc(fmt(day(p.end)))}</small></span>${I.chev}</button>`).join('')}</div>
      <button class="btn ghost block" data-act="undodrink">Remove last alcohol record</button>` : '<p class="muted small">No earlier periods recorded.</p>'}
  </section>`;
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

function trainForm(type, t = {}, date = today()) {
  type = t.type || type || 'Gym';
  const editing = !!t.id;
  const hasDetails = t.intensity || t.style || (t.rounds != null && t.type === 'BJJ') || t.notes;
  show({
    title: editing ? 'Edit session' : 'Log session',
    submit: editing ? 'Save changes' : 'Save session',
    body: seg('type', TYPES.map(x => [x, TYPE_LABEL[x]]), type, 'Type')
      + `<div class="two">${field('Date', 'date', t.date || date, 'date', `required max="${today()}"`)}${field('Minutes', 'minutes', t.minutes || lastMinutes(type), 'number', 'required min="1" max="1440" inputmode="numeric"')}</div>`
      + `<div class="chips">${[30, 45, 60, 75, 90, 120].map(m => `<button type="button" class="chip" data-act="mins" data-m="${m}">${m}</button>`).join('')}</div>`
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
  toast(`${TYPE_LABEL[type]} · ${x.minutes} min logged`, [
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

function settingsForm() {
  const lb = state.lastBackup ? daysBetween(today(), day(state.lastBackup)) : null;
  show({
    title: 'Settings', submit: 'Save settings',
    body: `<h3 class="sub">Alcohol-free</h3>
      ${field('Alcohol-free since', 'start', toLocalInput(state.start), 'datetime-local', 'required')}
      ${field('Goal (days)', 'target', state.target, 'number', 'min="1" max="10000" required inputmode="numeric"')}
      <h3 class="sub">Old weekly habit</h3>
      <div class="two">${field('Beers per week', 'drinks', state.drinks, 'number', 'min="0" step="0.5" required inputmode="decimal"')}${field('Spent per week (RSD)', 'spend', state.spend, 'number', 'min="0" required inputmode="numeric"')}</div>
      ${field('Calories per beer (500 ml ≈ 215)', 'beerCalories', beerCalories(), 'number', 'min="0" max="2000" step="1" required inputmode="numeric"')}
      <h3 class="sub">Weekly training targets</h3>
      <div class="three">${TYPES.map(t => field(TYPE_LABEL[t], t, state.goals[t], 'number', 'min="0" max="21" required inputmode="numeric"')).join('')}</div>
      <h3 class="sub">Data</h3>
      <p class="muted small">Encrypted backup file. Keep it in Files or iCloud Drive. It opens only with the passphrase used when it was made.</p>
      <div class="two"><button type="button" class="btn" data-act="backup">Create backup</button><button type="button" class="btn" data-act="restore">Restore…</button></div>
      <p class="muted small">${lb === null ? 'No backup made on this device yet.' : `Last backup ${lb === 0 ? 'today' : plural(lb, 'day') + ' ago'}.`}</p>
      <h3 class="sub">Privacy</h3>
      <p class="muted small">Records are encrypted on this device (AES-GCM, key from your passphrase via PBKDF2, 600,000 rounds). Lock removes the key from memory; the app also locks after 5 minutes in the background. While unlocked, anyone holding your phone can read the app.</p>
      <p class="version">Disciplina v${APP_VERSION}</p>`,
    onSubmit: f => {
      const d = new Date(f.get('start'));
      if (isNaN(d) || d > new Date()) throw Error('Start cannot be in the future.');
      const lastEnd = state.previous.reduce((m, p) => !m || p.end > m ? p.end : m, null);
      if (lastEnd && d < new Date(lastEnd)) throw Error(`Start overlaps an earlier period that ended ${fmt(day(lastEnd))}.`);
      state.start = d.toISOString();
      state.target = Math.max(1, num(f.get('target'), 90));
      state.drinks = Math.max(0, num(f.get('drinks')));
      state.spend = Math.max(0, num(f.get('spend')));
      state.beerCalories = Math.max(0, num(f.get('beerCalories'), 215));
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
      state = r.state; key = r.key; salt = r.salt;
      return { msg: 'Backup restored' };
    }
  });
}

function drinkForm() {
  show({
    title: 'Record alcohol use', submit: 'Record and end streak',
    body: `<p class="muted">This ends the current streak at the time below and starts a new one. You can undo it right after saving, or correct it later in Insights.</p>
      ${field('Time of last drink', 'time', toLocalInput(new Date()), 'datetime-local', 'required')}`,
    onSubmit: f => {
      const t = new Date(f.get('time'));
      if (isNaN(t) || t > new Date() || t < new Date(state.start)) throw Error('Choose a time within the current streak.');
      const snap = JSON.stringify({ start: state.start, previous: state.previous, drinking: state.drinking });
      state.previous.push({ start: state.start, end: t.toISOString() });
      state.drinking.push(day(t));
      state.start = t.toISOString();
      return { msg: 'Alcohol use recorded', actions: [{ label: 'Undo', fn: async () => { Object.assign(state, JSON.parse(snap)); await save(); render(); toast('Record removed'); } }] };
    }
  });
}

function periodForm(i) {
  const p = state.previous[i];
  if (!p) return;
  show({
    title: 'Alcohol-free period', submit: 'Save period',
    body: `${field('Started', 'start', toLocalInput(p.start), 'datetime-local', 'required')}
      ${field('Ended (alcohol recorded)', 'end', toLocalInput(p.end), 'datetime-local', 'required')}
      <button type="button" class="btn danger-outline block" data-act="delperiod" data-i="${i}">Delete this period</button>`,
    onSubmit: f => {
      const s = new Date(f.get('start')), e = new Date(f.get('end'));
      if (isNaN(s) || isNaN(e) || s >= e) throw Error('The end must be after the start.');
      if (e > new Date(state.start)) throw Error('The end cannot be after your current streak started.');
      const k = state.drinking.indexOf(day(p.end));
      if (k >= 0) state.drinking[k] = day(e);
      state.previous[i] = { ...p, start: s.toISOString(), end: e.toISOString() };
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
document.addEventListener('click', async e => {
  if (e.target === modal) { modal.close(); return; }        // tap on backdrop
  const b = e.target.closest('button');
  if (!b || !state) return;
  if (b.dataset.view) { view = b.dataset.view; search = ''; hideToast(); render(); window.scrollTo(0, 0); return; }
  const a = b.dataset.act, d = b.dataset.date;
  switch (a) {
    case 'toast': { const act = toastActions[+b.dataset.i]; hideToast(); if (act) await act.fn(); break; }
    case 'close': modal.close(); break;
    case 'lock': await lock(); break;
    case 'settings': settingsForm(); break;
    case 'quick': await quickLog(b.dataset.type); break;
    case 'train': trainForm(b.dataset.type, {}, d || today()); break;
    case 'edittrain': { const t = state.training.find(x => x.id === b.dataset.id); if (t) trainForm(t.type, t); break; }
    case 'deltrain': await confirmDelete('Delete this session? This cannot be undone.', () => { state.training = state.training.filter(t => t.id !== b.dataset.id); }); break;
    case 'mins': { const inp = modal.querySelector('input[name=minutes]'); if (inp) inp.value = b.dataset.m; break; }
    case 'note': noteForm(d); break;
    case 'delnote': await confirmDelete('Delete this check-in? This cannot be undone.', () => { delete state.journal[d]; }); break;
    case 'mode': yearMode = b.dataset.mode === 'year'; render(); break;
    case 'prev': case 'next': { const s = a === 'prev' ? -1 : 1; month = new Date(month.getFullYear() + (yearMode ? s : 0), month.getMonth() + (yearMode ? 0 : s), 1); render(); break; }
    case 'month': month = new Date(month.getFullYear(), +b.dataset.month, 1); yearMode = false; render(); break;
    case 'day': dayDetail(d); break;
    case 'period': period = +b.dataset.period; render(); break;
    case 'tfilter': trainFilter = b.dataset.t; render(); break;
    case 'drink': drinkForm(); break;
    case 'editperiod': periodForm(+b.dataset.i); break;
    case 'delperiod': {
      const i = +b.dataset.i, p = state.previous[i];
      if (!p) break;
      await confirmDelete('Delete this period? Its days will show as "no record" in the calendar.', () => {
        const k = state.drinking.indexOf(day(p.end)); if (k >= 0) state.drinking.splice(k, 1);
        state.previous.splice(i, 1);
      });
      break;
    }
    case 'undodrink': {
      if (!state.previous.length) break;
      const i = state.previous.reduce((m, p, k, arr) => p.end > arr[m].end ? k : m, 0), p = state.previous[i];
      await confirmDelete(`Remove the alcohol record of ${fmt(day(p.end))}? That period joins your current streak, which then starts ${fmt(day(p.start))}.`, () => {
        const k = state.drinking.lastIndexOf(day(p.end)); if (k >= 0) state.drinking.splice(k, 1);
        state.previous.splice(i, 1);
        state.start = p.start;
      });
      break;
    }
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
