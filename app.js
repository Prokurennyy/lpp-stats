/* LPP Stats — web / PWA version. Same logic as the Android app (Calc.java / Store.java). */
'use strict';

const CFG = window.LPP_CFG; // {version, key, repo, sheetUrl}
const MIN = 60000, HOUR = 3600000;
const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ i18n
const LANG = (() => {
  const l = (navigator.language || 'ru').toLowerCase();
  if (l.startsWith('uk')) return 1;
  if (l.startsWith('pl')) return 2;
  return 0;
})();
document.documentElement.lang = ['ru', 'uk', 'pl'][LANG];
function t(key, ...a) {
  const row = window.LPP_STR[key];
  let s = row ? row[LANG] : key;
  return s.replace(/%(\d)\$[sd]/g, (m, n) => String(a[n - 1])).replace(/%%/g, '%');
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ------------------------------------------------------------------ storage (localStorage, with in-memory fallback)
const mem = {};
function load(k, def) {
  try { const v = localStorage.getItem('lpp_' + k); return v == null ? def : JSON.parse(v); }
  catch (e) { return k in mem ? mem[k] : def; }
}
function save(k, v) {
  mem[k] = v;
  try { localStorage.setItem('lpp_' + k, JSON.stringify(v)); } catch (e) { /* private mode */ }
  mirror(k, v);
}
// iOS may wipe localStorage (storage pressure, Safari vs home-screen app). Keep a second copy in IndexedDB.
const MIRROR = ['settings', 'shift', 'history', 'device', 'pending'];
let idbP = null;
function idb() {
  if (!idbP) idbP = new Promise((res, rej) => {
    const r = indexedDB.open('lpp', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return idbP;
}
function mirror(k, v) {
  if (!MIRROR.includes(k) || !window.indexedDB) return;
  idb().then((db) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(JSON.stringify(v), k); }).catch(() => {});
}
function restoreFromMirror() { // resolves true if localStorage was empty and data came back from IndexedDB
  if (!window.indexedDB) return Promise.resolve(false);
  return idb().then((db) => new Promise((res) => {
    const out = {}; const tx = db.transaction('kv', 'readonly'); const st = tx.objectStore('kv');
    MIRROR.forEach((k) => { const g = st.get(k); g.onsuccess = () => { if (g.result != null) out[k] = g.result; }; });
    tx.oncomplete = () => {
      const s = out.settings ? JSON.parse(out.settings) : null;
      if (!s || !s.nick) return res(false);
      Object.keys(out).forEach((k) => { try { localStorage.setItem('lpp_' + k, out[k]); } catch (e) { /* ignore */ } });
      res(true);
    };
    tx.onerror = () => res(false);
  })).catch(() => false);
}
const DEF = { nick: '', team: '', url: '', norm: 22, idle: 5, warn: 60, repeat: true,
  rate: 0, break8: 30, break12: 45, breaksPaid: true, screenOn: true, live: true,
  theme: 0, sound: true, lastHours: 8, schedule: '06:00, 14:00, 18:00, 22:00', pin: '', autoBackup: true,
  remindOn: false, remindTime: '06:00', remindDays: '1111100', remindBefore: 15 };
// Update 1.x → 2.0 on Android: take settings, the open shift and history from the old native screens (once).
(function importNative() {
  const N = window.LPPNative;
  if (!N || !N.takeMigration) return;
  let d = null;
  try { d = JSON.parse(N.takeMigration() || 'null'); } catch (e) { d = null; }
  if (!d || !d.settings) return;
  const old = load('settings', null);
  if (!(old && old.nick)) {
    const src = d.settings, out = {};
    Object.keys(DEF).forEach((k) => {
      if (!(k in src)) return;
      const v = src[k];
      out[k] = typeof DEF[k] === 'number' ? (isFinite(parseFloat(String(v).replace(',', '.'))) ? parseFloat(String(v).replace(',', '.')) : DEF[k])
        : typeof DEF[k] === 'boolean' ? v === true || v === 'true' : String(v);
    });
    ['autoEnd', 'blur', 'sound'].forEach((k) => { if (k in src) out[k] = src[k] === true || src[k] === 'true'; });
    if (out.theme > 4) out.theme = 0;
    save('settings', Object.assign({}, DEF, out));
    if (src.device) save('device', String(src.device)); // the same row in «Пользователи»
    if (src.remoteUrl) save('remoteUrl', String(src.remoteUrl));
    try { if (src.rc) save('rc', JSON.parse(src.rc)); } catch (e) { /* ignore */ }
    try { const h = JSON.parse(src.history || '[]'); if (Array.isArray(h) && h.length) save('history', h); } catch (e) { /* ignore */ }
    try { const p = JSON.parse(src.pending || '[]'); if (Array.isArray(p) && p.length) save('pending', load('pending', []).concat(p)); } catch (e) { /* ignore */ }
    save('seenVer', String(src.seenVer || ''));
    const o = d.shift || {};
    if (o.active && o.startR && !load('shift', null)) {
      const n = (k) => Number(o[k]) || 0;
      save('shift', { id: String(o.id || Date.now()), startRaw: n('startRaw') || n('startR'), startR: n('startR'), plannedH: n('plannedH') || 8,
        picks: String(o.picks || '').split(',').filter(Boolean).map((x) => Number(x) * 1000), adjust: n('adjust'),
        pausedAt: n('pausedAt'), pausedTotal: n('pausedTotal'), procAt: n('procAt'), procTotal: n('procTotal'),
        idleBase: n('idleBase'), sched: n('sched'), overCount: n('overCount'), overMs: n('overMs'), lastSync: n('lastSync'), muteUntil: n('muteUntil') });
    }
  }
  try { N.migrationDone(); } catch (e) { /* old bridge */ }
})();
let S = Object.assign({}, DEF, load('settings', {}));
let SH = load('shift', null);          // running shift or null
let HIST = load('history', []);
const saveS = () => save('settings', S);
// Inside the Android app the page talks to Android through LPPNative: alarms, lock-screen +1, reminders.
const NATIVE = (typeof window !== 'undefined' && window.LPPNative) || null;
const saveSh = () => { save('shift', SH); nativeShift(); };
let nativeShiftAt = 0;
function nativeShift() {
  if (!NATIVE) return;
  nativeShiftAt = Date.now();
  try {
    if (!SH) return NATIVE.shift(JSON.stringify({ active: false }));
    const now = Date.now(), w = workMs(now, SH), norm = normFor(w, num(S.norm, 22));
    NATIVE.shift(JSON.stringify({ active: true, picks: picksCount(SH), target: shiftTarget(SH.plannedH, procMs(SH, now)), vol: true,
      idleMs: Math.max(1, num(S.idle, 5)) * MIN, warnMs: num(S.warn, 60) * 1000, line: t('norm_now', norm) }));
  } catch (e) { /* bridge gone */ }
}
/** Picks made with +1 on the lock screen while the page wasn't looking. */
function takeNativePicks() {
  if (!NATIVE || !SH) return;
  let q = [];
  try { q = JSON.parse(NATIVE.takePicks() || '[]'); } catch (e) { q = []; }
  if (!q.length) return;
  q.sort((a, b) => a - b).forEach((ts) => plus(ts));
  update(); syncLive(false);
}
window.lppNativeResume = () => { takeNativePicks(); if (!checkAutoEnd()) askStale(); update(); applyWake(); flushPending(); };
window.lppPlus = () => { if (SH) doPlus(); };
const saveH = () => { save('history', HIST); if (typeof accSaveSoon === 'function') accSaveSoon(); };
const num = (v, d) => { const x = parseFloat(String(v).replace(',', '.')); return isFinite(x) ? x : d; };
const sheetUrl = () => (S.url || '').trim() || load('remoteUrl', '') || CFG.sheetUrl;

// ------------------------------------------------------------------ calc (port of Calc.java)
const normFor = (w, perH) => Math.floor(perH * w / HOUR + 1e-9);
// nearest scheduled start within ±60 min, or -1 (same as Calc.scheduledStart)
function scheduledStart(now, schedule) {
  let best = -1, bestD = Infinity;
  for (const m of String(schedule || '').matchAll(/(\d{1,2})[:.](\d{2})/g)) {
    const h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) continue;
    for (let d = -1; d <= 1; d++) {
      const c = new Date(now); c.setDate(c.getDate() + d); c.setHours(h, mi, 0, 0);
      const dist = Math.abs(c.getTime() - now);
      if (dist <= 60 * MIN && dist < bestD) { bestD = dist; best = c.getTime(); }
    }
  }
  return best;
}
function bestHour(startR, picks) {
  const slots = {}; let best = 0;
  picks.forEach((p) => { const k = Math.max(0, Math.floor((p - startR) / HOUR)); slots[k] = (slots[k] || 0) + 1; best = Math.max(best, slots[k]); });
  return best;
}
// breaks are part of the shift: 8 h → break8 min, 12 h → break12 min (same as Calc.java)
const breakMin = (h) => Math.max(0, num(h >= 12 ? S.break12 : S.break8, h >= 12 ? 45 : 30));
const hms = (ms) => { const x = Math.floor(Math.max(0, ms) / 1000), p = (n) => String(n).padStart(2, '0'); return x >= 3600 ? Math.floor(x / 3600) + ':' + p(Math.floor(x / 60) % 60) + ':' + p(x % 60) : Math.floor(x / 60) + ':' + p(x % 60); };
const procMs = (sh, now) => (sh.procTotal || 0) + (sh.procAt ? Math.max(0, now - Math.max(sh.procAt, sh.startR)) : 0);
const shiftTarget = (h, proc) => normFor(Math.max(0, h * HOUR - breakMin(h) * MIN - (proc || 0)), num(S.norm, 22));
const idleStopped = (sh) => !!(sh.pausedAt || sh.procAt);
const pausedMs = (sh, now) => sh.pausedTotal + (sh.pausedAt ? Math.max(0, now - sh.pausedAt) : 0);
function workMs(now, sh) {
  if (now <= sh.startR) return 0;
  const allow = breakMin(sh.plannedH) * MIN, elapsed = now - sh.startR;
  const paused = sh.pausedTotal + (sh.pausedAt ? Math.max(0, now - Math.max(sh.pausedAt, sh.startR)) : 0);
  const used = Math.min(paused, allow), unused = allow - used;
  const forced = Math.max(0, unused - Math.max(0, sh.startR + sh.plannedH * HOUR - now));
  return Math.max(0, elapsed - used - forced - procMs(sh, now));
}
const paidHours = (s, e, br) => Math.max(0, (e - s) / HOUR - br / 60);
const pay = (paid) => paid * num(S.rate, 0);
function shiftKind(ms) { const h = new Date(ms).getHours(); return h >= 4 && h < 10 ? 0 : h >= 10 && h < 17 ? 1 : 2; }
const pad = (n) => String(n).padStart(2, '0');
const hm = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const mmss = (ms) => { const s = Math.floor(Math.abs(ms) / 1000); return pad(Math.floor(s / 60)) + ':' + pad(s % 60); };
const dur = (ms) => { const m = Math.floor(Math.max(0, ms) / MIN); return Math.floor(m / 60) + ':' + pad(m % 60); };
const fnum = (v) => Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1);
const money = (v) => v.toFixed(2).replace('.', ',') + ' zł';
const kinds = () => [t('kind_morning'), t('kind_day'), t('kind_night')];
const picksCount = (sh) => Math.max(0, sh.picks.length + (sh.adjust || 0));
const deadline = (sh) => sh.idleBase + Math.max(1, num(S.idle, 5)) * MIN;
// remote settings from config.json ("rc"), clamped so a typo can't break the app
const rc = () => load('rc', {}) || {};
const rcI = (k, def, min, max) => { const v = Number(rc()[k]); return Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def; };
const rcOn = (f) => !(rc().flags && rc().flags[f] === false);
const winMin = () => rcI('windowMin', 10, 0, 30), autoEndMin = () => rcI('autoEndMin', 30, 10, 240);
const muteMin = () => rcI('muteMin', 10, 1, 30), syncMin = () => rcI('syncMin', 5, 2, 60);
const autoEndOn = () => S.autoEnd !== false && rcOn('autoEnd');
const announce = () => { const a = rc().announce, upTo = rc().announceUpTo; if (upTo && newer(CFG.version, String(upTo))) return ''; return a ? String(a[['ru', 'uk', 'pl'][LANG]] || a.ru || '').slice(0, 300) : ''; };
const quietFrom = (sh) => winMin() > 0 ? sh.startR + sh.plannedH * HOUR - winMin() * MIN : Infinity;
const inEndWin = (sh, now) => now >= quietFrom(sh);
const inStartWin = (sh, now) => winMin() > 0 && now < sh.startR + winMin() * MIN;
const muted = (sh, now) => now < (sh.muteUntil || 0);
const autoEndBase = (sh) => Math.max(sh.startR + sh.plannedH * HOUR, sh.picks.length ? sh.picks[sh.picks.length - 1] : 0);
const autoEndAt = (sh) => autoEndBase(sh) + autoEndMin() * MIN;
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));

// ------------------------------------------------------------------ shift actions (port of Store.java)
function startShift(hours) {
  const now = Date.now();
  const sched = scheduledStart(now, S.schedule);
  const startR = sched > 0 ? Math.max(now, sched) : now; // early press isn't paid, being late is deducted
  SH = { id: uuid(), startRaw: now, startR, plannedH: hours, picks: [], adjust: 0, pausedAt: 0, pausedTotal: 0,
    idleBase: Math.max(now, startR + winMin() * MIN), sched: Math.max(0, sched), overCount: 0, overMs: 0, lastSync: 0 };
  S.lastHours = hours; saveS(); saveSh();
  alarm.reset(); pushArm(); pushEndRem();
}
const plannedEnd = (sh) => sh.startR + sh.plannedH * HOUR;
const smartEnd = (sh, now) => Math.min(now, Math.max(plannedEnd(sh), sh.picks.length ? sh.picks[sh.picks.length - 1] + MIN : 0));
function pushEndRem() { // push when the forgotten shift closes (or "close it?" if auto-end is off); works with the app closed
  if (!SH) return pushCall('/endrem', { at: 0 });
  if (autoEndOn()) return pushCall('/endrem', { at: autoEndAt(SH), title: t('n_auto_title', hm(autoEndBase(SH))), body: t('auto_push_body') });
  pushCall('/endrem', { at: plannedEnd(SH) + 15 * MIN, title: t('n_end_title'), body: t('n_end_text', hm(plannedEnd(SH))) });
}
function checkAutoEnd() { // the iPhone can't run code in the background: the shift is closed at the right time on the next open
  const now = Date.now();
  if (!SH || !autoEndOn() || now < autoEndAt(SH)) return false;
  const end = autoEndBase(SH);
  const rec = endShift(end);
  render();
  setTimeout(() => alert(t('auto_closed', hm(end)) + '\n' + t('n_auto_text', rec.picks, fnum(rec.paidH))), 200);
  return true;
}
function closeGap(now) {
  const limit = Math.max(1, num(S.idle, 5)) * MIN, gap = Math.min(now, quietFrom(SH)) - SH.idleBase; // hand-in window isn't idle
  if (SH.idleBase && gap > limit) { SH.overCount++; SH.overMs += gap - limit; }
}
function plus(at) {
  const now = at || Date.now();
  if (SH.procAt) { SH.procTotal = procMs(SH, now); SH.procAt = 0; } // a pick = back on picking
  else if (SH.pausedAt) { SH.pausedTotal += now - SH.pausedAt; SH.pausedAt = 0; } else closeGap(now);
  const afterEnd = now > plannedEnd(SH);
  SH.picks.push(now); SH.idleBase = now; SH.muteUntil = 0; saveSh(); alarm.reset(); pushArm();
  if (afterEnd) pushEndRem(); // overtime moves the auto-end
}
function toggleMute() {
  const now = Date.now();
  SH.muteUntil = muted(SH, now) ? 0 : now + muteMin() * MIN; saveSh(); alarm.reset(); pushArm();
}
function minus() {
  if (picksCount(SH) === 0) return;
  if (SH.picks.length) SH.picks.pop(); else SH.adjust--;
  saveSh();
}
let staleAsked = 0;
function askStale() { // shift left running long past its planned end → offer to close it at the planned end
  const now = Date.now();
  if (!SH || now - staleAsked < 30 * MIN) return;
  const end = smartEnd(SH, now);
  if (now - plannedEnd(SH) < 3 * HOUR || now - end < HOUR) return;
  staleAsked = now;
  const d = new Date(SH.startR);
  setTimeout(() => {
    if (SH && confirm(t('stale_title') + '\n\n' + t('stale_msg', pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + ' ' + hm(SH.startR), hm(end)))) { endShift(end); render(); }
  }, 300);
}
function setPicks(n) { SH.adjust = Math.max(0, n) - SH.picks.length; saveSh(); }
function startProc() {
  const now = Date.now();
  if (SH.procAt) return;
  if (SH.pausedAt) resume();
  closeGap(now); SH.procAt = now; saveSh(); pushDisarm();
}
function endProc() {
  const now = Date.now();
  if (!SH.procAt) return;
  SH.procTotal = procMs(SH, now); SH.procAt = 0; SH.idleBase = now; saveSh(); alarm.reset(); pushArm();
}
function pause() { const now = Date.now(); closeGap(now); SH.pausedAt = now; saveSh(); pushDisarm(); }
function resume() { const now = Date.now(); if (!SH.pausedAt) return; SH.pausedTotal += now - SH.pausedAt; SH.pausedAt = 0; SH.idleBase = now; saveSh(); alarm.reset(); pushArm(); }
function snapshot(endRaw, finished) {
  const startR = SH.startR;
  const endR = Math.max(startR, endRaw);
  const w = workMs(endRaw, SH);
  const paid = paidHours(startR, endR, S.breaksPaid ? 0 : breakMin(SH.plannedH));
  const night = 0;
  return { id: SH.id, startRaw: SH.startRaw, startR, endRaw, endR, plannedH: SH.plannedH, picks: picksCount(SH),
    workMin: Math.floor(w / MIN), norm: normFor(w, num(S.norm, 22)), normPerHour: num(S.norm, 22), paidH: paid,
    nightH: night, pay: pay(paid), overCount: SH.overCount, overMin: Math.floor(SH.overMs / MIN),
    kind: shiftKind(startR), bestHour: bestHour(startR, SH.picks), procMin: Math.floor(procMs(SH, endRaw) / MIN), finished };
}
function endShift(at) {
  if (SH.pausedAt) resume();
  if (SH.procAt) endProc();
  pushDisarm();
  const rec = snapshot(at || Date.now(), true);
  HIST.push(rec); saveH();
  SH = null; saveSh(); pushEndRem();
  setTimeout(checkWebUpdate, 1500);
  if (APP_ANDROID) setTimeout(() => { if (updInfo) showUpdate(); else checkApkUpdate(false); }, 1800);
  submit(rec, false);
  if (S.pin && S.autoBackup) backup(false);
  return rec;
}
const pct = (r) => r.norm > 0 ? Math.round(100 * r.picks / r.norm) : 0;

// ------------------------------------------------------------------ network (Apps Script)
function payload(rec, live) {
  return { action: 'submit', key: CFG.key, nick: S.nick, team: S.team, id: rec.id,
    date: new Date(rec.startR).toISOString().slice(0, 10), start: rec.startR, end: rec.endR,
    hours: Math.round(rec.workMin / 60 * 100) / 100, picks: rec.picks, norm: rec.norm, kind: rec.kind, live, streak: streak(), acc: (ACC() || {}).acc || '' };
}
async function post(body) {
  if (NATIVE && NATIVE.isBeta() && body.action !== 'restore' && !String(body.action).startsWith('acc_')) return { ok: true, beta: true }; // beta: nothing goes to the table
  const u = sheetUrl();
  if (!u) throw new Error('no url');
  const r = await fetch(u, { method: 'POST', body: JSON.stringify(body), redirect: 'follow', keepalive: true });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'error');
  return j;
}
function submit(rec, live) {
  if (!sheetUrl() || !S.nick) { if (!live) addPending(payload(rec, false)); return; }
  const body = payload(rec, live);
  post(body).catch(() => { if (!live) addPending(body); });
}
function deviceId() {
  let d = load('device', '');
  if (!d) { d = uuid(); save('device', d); }
  return d;
}
/** Puts the nick into the shared rating (with zero) right away; refreshes once a day. */
function register(force) {
  const u = sheetUrl();
  if (!S.nick || !u) return;
  const sig = S.nick + '|' + (S.team || '') + '|' + u, now = Date.now();
  if (!force && sig === load('regSig', '') && now - load('regAt', 0) < 24 * HOUR) return;
  post({ action: 'register', key: CFG.key, nick: S.nick, team: S.team || '', device: deviceId(), platform: isIOS ? 'ios-web' : 'web', version: CFG.version })
    .then(() => { save('regSig', sig); save('regAt', Date.now()); }).catch(() => {});
}
function addPending(b) { const p = load('pending', []); p.push(b); save('pending', p); }
function flushPending() {
  if (!sheetUrl() || !S.nick) return;
  const p = load('pending', []);
  if (!p.length) return;
  save('pending', []);
  p.forEach((b) => { b.key = CFG.key; if (!b.nick) b.nick = S.nick; post(b).catch(() => addPending(b)); });
}
function syncLive(force) {
  if (!SH || !sheetUrl() || !S.nick) return;
  const now = Date.now();
  if (!force && (!S.live || now - (SH.lastSync || 0) < syncMin() * MIN - 5000)) return;
  SH.lastSync = now; saveSh();
  submit(snapshot(now, false), true);
}
async function loadConfig() {
  const urls = ['config.json?t=' + Date.now(), 'https://raw.githubusercontent.com/' + CFG.repo + '/main/config.json?t=' + Date.now()];
  for (const u of urls) {
    try {
      const j = await (await fetch(u, { cache: 'no-store' })).json();
      if (j.pushUrl && String(j.pushUrl).startsWith('https://')) save('pushUrl', String(j.pushUrl).trim().replace(/\/$/, ''));
      if (j.rc && typeof j.rc === 'object' && JSON.stringify(j.rc) !== JSON.stringify(rc())) { save('rc', j.rc); if (SH) { pushArm(); pushEndRem(); } render(); }
      if (j.sheetUrl && String(j.sheetUrl).startsWith('https://')) { save('remoteUrl', j.sheetUrl.trim()); flushPending(); register(false); return; }
    } catch (e) { /* try next */ }
  }
}

// ------------------------------------------------------------------ idle alarm (works while the page is open)
const alarm = {
  ctx: null, warnedFor: 0, lastOver: 0,
  unlock() {
    try {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) { /* no audio */ }
  },
  reset() { this.warnedFor = 0; this.lastOver = 0; },
  beep(pattern) {
    if (!S.sound || !this.ctx) return;
    let tt = this.ctx.currentTime + 0.02;
    pattern.forEach(([f, d]) => {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'square'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, tt);
      g.gain.exponentialRampToValueAtTime(0.25, tt + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + d);
      o.connect(g).connect(this.ctx.destination);
      o.start(tt); o.stop(tt + d + 0.02);
      tt += d + 0.12;
    });
  },
  vibrate(p) {
    if (NATIVE) { try { NATIVE.vibrate(Array.isArray(p) ? p.reduce((a, b) => a + b, 0) : p); } catch (e) { /* ignore */ } return; }
    try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* ignore */ }
  },
  notify(title) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      navigator.serviceWorker.getRegistration().then((r) => r && r.showNotification(title, {
        body: t('n_over_text'), tag: 'idle', renotify: true, icon: 'icon-192.png', badge: 'icon-192.png' }));
    } catch (e) { /* ignore */ }
  },
  tick(now) {
    if (!SH || idleStopped(SH) || muted(SH, now) || inEndWin(SH, now)) return;
    const left = deadline(SH) - now, warn = num(S.warn, 60) * 1000;
    if (warn > 0 && left > 0 && left <= warn && this.warnedFor !== SH.idleBase) {
      this.warnedFor = SH.idleBase;
      this.beep([[880, 0.15], [880, 0.15]]); this.vibrate([250, 150, 250]);
    }
    if (left <= 0) {
      const first = this.lastOver === 0;
      if (first || (S.repeat && now - this.lastOver >= MIN)) {
        this.lastOver = now;
        this.beep([[1200, 0.35], [900, 0.35], [1200, 0.35]]); this.vibrate([700, 250, 700, 250, 700]);
        this.notify(t('n_over', num(S.idle, 5)));
      }
    }
  },
};

// ------------------------------------------------------------------ push (idle alarm from the server, works on a locked iPhone)
const pushUrl = () => NATIVE ? 'native' : load('pushUrl', '');
const pushOn = () => !!NATIVE || (!!load('pushSub', null) && 'Notification' in window && Notification.permission === 'granted');
function urlB64ToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
async function pushCall(path, extra) {
  if (NATIVE) { try { return JSON.parse(NATIVE.call(path, JSON.stringify(extra || {}))); } catch (e) { return null; } }
  if (!pushUrl() || !pushOn()) return null;
  const body = Object.assign({ device: deviceId(), sub: load('pushSub', null) }, extra || {});
  try { return await (await fetch(pushUrl() + path, { method: 'POST', body: JSON.stringify(body) })).json(); }
  catch (e) { return null; }
}
function pushArm() {
  if (!SH || idleStopped(SH) || !pushOn()) return;
  const mu = SH.muteUntil || 0, q = quietFrom(SH);
  const over = Math.max(deadline(SH), mu), warn = num(S.warn, 60) * 1000;
  if (over >= q) return pushDisarm(); // hand-in window: no signal
  pushCall('/arm', {
    overAt: over, warnAt: warn > 0 && over - warn > mu ? over - warn : 0, repeat: !!S.repeat, stopAt: Number.isFinite(q) ? q : 0,
    texts: { warnTitle: t('n_warn', mmss(warn)), warnBody: t('n_over_text'), overTitle: t('n_over', num(S.idle, 5)), overBody: t('n_over_text') },
  });
}
function pushDisarm() { pushCall('/disarm'); }
let remindTimer = 0;
function pushRemindSoon() { clearTimeout(remindTimer); remindTimer = setTimeout(pushRemind, 800); }
function pushRemind() {
  if (!pushOn()) return;
  const before = Math.max(1, Math.min(180, num(S.remindBefore, 15)));
  return pushCall('/remind', {
    on: !!S.remindOn, time: S.remindTime, days: S.remindDays, before,
    tz: (Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Warsaw'),
    title: t('n_remind_title', before), body: t('n_remind_text', S.remindTime),
  }).then((r) => {
    save('remindNext', r && r.ok ? (r.next || 0) : -1);
    const el = $('remindNext'); if (el) el.textContent = remindLine();
  });
}
function remindLine() {
  if (!S.remindOn) return '';
  const n = load('remindNext', null);
  if (n === -1 || n === null) return '⚠ ' + t('remind_err');
  if (!n) return '⚠ ' + t('remind_none');
  const d = new Date(n);
  return '✓ ' + t('remind_next', t('days_short').split(',')[(d.getDay() + 6) % 7] + ' ' + pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + ' ' + hm(n));
}
async function pushEnable() {
  if (!pushUrl()) return alert(t('push_unavailable'));
  if (isIOS && !standalone) return alert(t('push_ios_install'));
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return alert(t('push_unsupported'));
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return alert(t('push_denied'));
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const k = await (await fetch(pushUrl() + '/vapid')).json();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(k.publicKey) });
    }
    save('pushSub', sub.toJSON());
    await pushCall('/test', { title: t('push_on'), body: t('push_test_body') });
    pushArm(); pushRemind();
    render();
  } catch (e) { alert(t('push_fail', e.message || e)); }
}
async function pushRefresh() { // keep the stored subscription in sync with the browser
  try {
    if (!('serviceWorker' in navigator) || !('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) save('pushSub', sub.toJSON()); else save('pushSub', null);
    pushArm();
  } catch (e) { /* ignore */ }
}

// wake lock keeps the screen on during the shift (needed for the alarm on iPhone)
let wakeLock = null;
async function applyWake() {
  const want = SH && S.screenOn && tab === 0 && document.visibilityState === 'visible';
  if (NATIVE) { try { NATIVE.keepScreen(!!want); } catch (e) { /* ignore */ } return; }
  try {
    if (want && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { wakeLock = null; }
}

// ------------------------------------------------------------------ themes (same palettes as Ui.java)
const THEMES = [
  { dark: 1, bg: '#121212', surface: '#1E1E1E', surfaceHi: '#2C2C2C', primary: '#FFFFFF', onPrimary: '#000000', primaryC: '#262626', onPrimaryC: '#FFFFFF', secondaryC: '#333333', onSecondaryC: '#FFFFFF', tertiaryC: '#1E1E1E', onTertiaryC: '#FFFFFF', text: '#FFFFFF', textVar: '#B0B0B0', outline: '#6B6B6B', stroke: 'transparent' },
  { dark: 1, bg: '#000000', surface: '#0B0B0B', surfaceHi: '#1A1A1A', primary: '#FFFFFF', onPrimary: '#000000', primaryC: '#111111', onPrimaryC: '#FFFFFF', secondaryC: '#1F1F1F', onSecondaryC: '#FFFFFF', tertiaryC: '#0B0B0B', onTertiaryC: '#FFFFFF', text: '#FFFFFF', textVar: '#B0B0B0', outline: '#6B6B6B', stroke: '#262626' },
  { dark: 0, bg: '#FFFFFF', surface: '#F1F1F1', surfaceHi: '#E2E2E2', primary: '#000000', onPrimary: '#FFFFFF', primaryC: '#E8E8E8', onPrimaryC: '#000000', secondaryC: '#DDDDDD', onSecondaryC: '#000000', tertiaryC: '#F1F1F1', onTertiaryC: '#000000', text: '#000000', textVar: '#555555', outline: '#9A9A9A', stroke: 'transparent' },
  { dark: 1, bg: '#0E1513', surface: '#1B2220', surfaceHi: '#252B2A', primary: '#82D5C6', onPrimary: '#003731', primaryC: '#005048', onPrimaryC: '#9EF2E2', secondaryC: '#334B47', onSecondaryC: '#CCE8E2', tertiaryC: '#334B60', onTertiaryC: '#CDE5FF', text: '#DDE4E1', textVar: '#BEC9C6', outline: '#899390', stroke: 'transparent' },
  { dark: 1, glass: 1, bg: '#050505', surface: 'rgba(255,255,255,.07)', surfaceHi: 'rgba(255,255,255,.12)', primary: '#FFFFFF', onPrimary: '#000000', primaryC: 'rgba(255,255,255,.10)', onPrimaryC: '#FFFFFF', secondaryC: 'rgba(255,255,255,.16)', onSecondaryC: '#FFFFFF', tertiaryC: 'rgba(255,255,255,.10)', onTertiaryC: '#FFFFFF', text: '#FFFFFF', textVar: 'rgba(255,255,255,.66)', outline: 'rgba(255,255,255,.42)', stroke: 'rgba(255,255,255,.16)' },
];
const iosLook = () => onIOS() || !!NATIVE;
const onIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (!onIOS()) document.documentElement.classList.add('inter'); // Inter stands in for SF: tighten big numbers the way SF does
function applyTheme() {
  const p = iosLook() ? THEMES[4] : (THEMES[S.theme] || THEMES[0]); // iPhone (and the app beta): Liquid Glass is the one style
  const st = document.documentElement.style;
  Object.keys(p).forEach((k) => { if (k !== 'dark' && k !== 'glass') st.setProperty('--' + k, p[k]); });
  document.documentElement.classList.toggle('glass', !!p.glass);
  document.documentElement.classList.toggle('noblur', S.blur === false); // weak phones: glass without live blur
  const sem = p.dark ? { good: '#9CD5A1', goodC: '#00531E', bad: '#FFB4AB', badC: '#93000A', onBadC: '#FFDAD6', warn: '#FFB960', warnC: '#693C00', onWarnC: '#FFDDB8' }
    : { good: '#1B6C2F', goodC: '#B7F1BC', bad: '#BA1A1A', badC: '#FFDAD6', onBadC: '#410002', warn: '#8A5000', warnC: '#FFDDB8', onWarnC: '#2C1600' };
  Object.keys(sem).forEach((k) => st.setProperty('--' + k, sem[k]));
  document.querySelector('meta[name=theme-color]').setAttribute('content', p.bg);
  document.documentElement.style.colorScheme = p.dark ? 'dark' : 'light';
}

// ------------------------------------------------------------------ UI
let tab = 0, selHours = S.lastHours >= 12 ? 12 : 8, monthOffset = 0, ratingPeriod = 'day', lastPlus = 0;
const main = () => $('main');
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (tab === 0 && !SH) render(); });

const IC_PATHS = {
  play: ['f', 'M8 5.2v13.6L18.8 12z'],
  stop: ['f', 'M7 7h10v10H7z'],
  edit: ['', 'M4.5 19.5h3.8L18.6 9.2a2.2 2.2 0 0 0-3.1-3.1L5.2 16.4z'],
  proc: ['', 'M4.5 10a7.8 7.8 0 0 1 13.6-3.7L20 8.2M20 4v4.2h-4.2M19.5 14a7.8 7.8 0 0 1-13.6 3.7L4 15.8M4 20v-4.2h4.2'],
  back: ['', 'M9.5 6.5 4 12l5.5 5.5M4.5 12h15'],
  mute: ['', 'M8.5 5.2A6 6 0 0 1 18 10v3.5l1.6 2.7H9M6 9.5v4L4.4 16.2H7M10 19.5a2.2 2.2 0 0 0 4 0M3.5 3.5l17 17'],
  pause: ['', 'M5 9h11v4.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10.2h1.4a2.4 2.4 0 0 1 0 4.8H16M8.5 3.5v2.2M11.5 3v2.7M14.5 3.5v2.2'],
  csv: ['', 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14'],
  reload: ['', 'M19.5 12.5a7.5 7.5 0 1 1-2.2-5.8M19.5 4v4.5H15'],
  clock: ['', 'M12 7.5V12l3 1.8M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0z'],
  trash: ['', 'M5 7h14M10 7V5h4v2M7 7l.9 12h8.2L17 7M10.3 10.5v5.5M13.7 10.5v5.5'],
};
const noEmoji = (x) => String(x).replace(/^[^\p{L}\p{N}]+\s*/u, ''); // shared texts still carry the old emoji for the native app
/** Small line icon, sized to the text it stands next to. */
const ic = (n) => { const [f, d] = IC_PATHS[n]; return `<svg class="i${f ? ' f' : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`; };
/** Heights of the floating dock (±1 and the tab bar), so the page can scroll under it and still end above it. */
function measureDock() {
  const b = document.body.getBoundingClientRect(), nav = $('nav').getBoundingClientRect(), ck = $('clicker');
  const navH = Math.max(0, b.bottom - nav.top);
  const st = document.documentElement.style;
  st.setProperty('--navH', Math.round(navH) + 'px');
  st.setProperty('--dockH', Math.round(ck && !ck.hidden ? navH + ck.offsetHeight : navH) + 'px');
}
if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(measureDock); ['nav', 'clicker'].forEach((id) => { const e = document.getElementById(id); if (e) ro.observe(e); }); }
window.addEventListener('resize', measureDock);
const NAV_SVG = [
  '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.6 1.6M9.5 2.8h5M12 2.8v3.2M18.2 6.6l1.3-1.3"/>',
  '<rect x="4.5" y="3.5" width="15" height="17" rx="3"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4.5"/>',
  '<path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0z"/><path d="M7.5 6H4.5a3 3 0 0 0 3 4M16.5 6h3a3 3 0 0 1-3 4M12 13.5v3.5M8.5 20.5h7M9.5 17h5"/>',
  '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/><circle cx="12" cy="12" r="6.6"/>',
];
function renderNav() {
  const icons = ['⏱', '📋', '🏆', '⚙'], names = ['tab_shift', 'tab_history', 'tab_rating', 'tab_settings'];
  const glass = document.documentElement.classList.contains('glass');
  $('nav').innerHTML = names.map((n, i) => `<button class="tab ${i === tab ? 'sel' : ''}" data-tab="${i}"><span>${glass
    ? `<svg viewBox="0 0 24 24" class="ico">${NAV_SVG[i]}</svg>` : icons[i]}</span>${t(n)}</button>`).join('');
}
function show(i) { if (tab === 3 && i !== 3) { register(false); flushPending(); pushArm(); pushRemind(); } tab = i; render(); applyWake(); }

function render() {
  renderNav();
  $('clicker').hidden = !(tab === 0 && SH);
  measureDock();
  const m = main();
  barsKey = ''; weekKey = '';
  if (tab === 0) m.innerHTML = SH ? activeHtml() : idleHtml();
  else if (tab === 1) m.innerHTML = historyHtml();
  else if (tab === 2) { m.innerHTML = ratingHtml(); loadRating(); }
  else m.innerHTML = settingsHtml();
  m.scrollTop = 0;
  update();
}

function installCard() {
  if (standalone || NATIVE) return '';
  if (isIOS) return `<div class="card sec"><b>${t('w_install_title')}</b><p>${t('w_install_ios')}</p></div>`;
  if (installEvt) return `<div class="card sec"><b>${t('w_install_title')}</b><button class="btn pri mt" data-act="install">${t('w_install_btn')}</button></div>`;
  return '';
}

function idleHtml() {
  const opts = [8, 12];
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const last = HIST.length ? histCard(HIST[HIST.length - 1]) : '';
  return `<header><h1>${esc(t('hello', S.nick || '👋'))}</h1><p class="sub">${esc(date)}</p></header>
  ${installCard()}
  <div class="card">
    <h2>${t('no_shift_title')}</h2>
    <p class="lbl mt">${t('shift_length')}</p>
    <div class="row chips">
      ${opts.map((o) => `<button class="chip ${o === selHours ? 'sel' : ''}" data-hours="${o}">${t('hours_fmt', o)}</button>`).join('')}
    </div>
    <button class="btn pri big mt2" data-act="start">${ic('play')}${t('start_shift')}</button>
    <p class="hint center mt" id="startHint"></p>
  </div>
  <div class="card sec mt"><b>${t('how_title')}</b><p>${t('how_text', fnum(num(S.norm, 22)), num(S.idle, 5))}</p>
    ${isIOS && !pushOn() ? `<p class="mt"><b>⚠ ${t('w_ios_warn')}</b></p>` : (NATIVE || isIOS || /android/i.test(navigator.userAgent) ? '' : `<p class="hint mt">${t('w_keys')}</p>`)}</div>
  ${recordsCard()}
  ${weekLine(Date.now()) ? `<div class="card pc mt"><p class="lbl">${t('week_title')}</p><p class="b16">${weekLine(Date.now())}</p></div>` : ''}
  ${last ? `<p class="lbl mt2">${t('last_shift')}</p>${last}` : ''}`;
}

function activeHtml() {
  return `<div class="row head"><h1 class="grow">${esc(t('hello', S.nick))}</h1><button class="pill" data-act="planned" id="hChip"></button></div>${announce() ? `<div class="card mt ter"><p class="b14">📢 ${esc(announce())}</p></div>` : ''}
  <div class="card pc mt">
    <div class="ring" aria-hidden="true"><svg viewBox="0 0 100 100"><circle class="rt" cx="50" cy="50" r="43"/><circle class="rp" id="ringP" cx="50" cy="50" r="43"/><circle class="rt" cx="50" cy="50" r="31"/><circle class="rn" id="ringN" cx="50" cy="50" r="31"/></svg><div class="rc"><b id="ringT"></b><small id="ringD"></small></div></div>
    <p class="lbl">${t('picks')}</p>
    <div class="row bottom"><span class="huge" id="vPicks" data-act="editPicks">0</span><span class="grow tgt" id="vTarget"></span><span class="diff" id="vDiff"></span></div>
    <div class="bar mt"><i id="bPicks"></i><b id="bMark"></b></div>
    <p class="b15 mt" id="vNorm"></p><p class="m14" id="vPace"></p>
    <p class="b15 mt" id="vPct"></p><p class="m13 mt" id="vWeek"></p>
  </div>
  <div class="card mt" id="cIdle">
    <p class="lbl" id="vIdleT"></p>
    <div class="row"><div class="grow"><p class="idle" id="vIdle">05:00</p></div><button class="btn tonal" id="bPause" data-act="pause"></button></div>
    <div class="bar mt"><i id="bIdle"></i></div>
    <p class="hint mt" id="vIdleSub"></p>
    <div class="row gap mt"><button class="btn hi grow" id="bProc" data-act="proc"></button><button class="btn hi grow" id="bMute" data-act="mute"></button></div>
  </div>
  <div class="card mt">
    <p class="lbl">${t('shift_progress')}</p><p class="b16" id="vTime"></p>
    <div class="bar mt"><i id="bTime"></i></div>
    <p class="lbl mt2">${t('per_hour_title')}</p><div class="hbars" id="hbars"></div>
  </div>
  <div class="card ter mt"><p class="b18" id="vMoney"></p><p class="m14" id="vMoney2"></p></div>
  <div class="row mt2 gap"><button class="btn hi grow" data-act="editStart">${ic('clock')}${noEmoji(t('edit_start'))}</button><button class="btn hi grow" data-act="editPicks">${ic('edit')}${noEmoji(t('edit_picks_short'))}</button></div>
  <button class="btn danger mt" data-act="end">${ic('stop')}${t('end_shift')}</button>
  ${isIOS && !pushOn() ? `<p class="hint center mt">⚠ ${t('w_ios_warn')}</p>` : ''}`;
}

function update() {
  const now = Date.now();
  if (tab !== 0) return;
  if (!SH) {
    const h = $('startHint');
    if (h) {
      const sc = scheduledStart(now, S.schedule);
      h.textContent = sc > 0 ? t('start_sched_hint', hm(sc), hm(sc + selHours * HOUR)) : t('start_round_hint', hm(now), hm(now + selHours * HOUR));
    }
    return;
  }
  if (!$('vPicks')) return;
  const perH = num(S.norm, 22), planned = SH.plannedH, startR = SH.startR;
  const picks = picksCount(SH), w = workMs(now, SH), norm = normFor(w, perH);
  const pm = procMs(SH, now), onProc = !!SH.procAt;
  const target = shiftTarget(planned, pm), breakMsAll = breakMin(planned) * MIN;
  const diff = picks - norm, paused = !!SH.pausedAt;
  $('hChip').innerHTML = esc(kinds()[shiftKind(startR)] + ' · ' + t('hours_fmt', planned)) + ic('edit');
  $('vPicks').textContent = picks;
  $('vTarget').textContent = t('of_shift_target', target);
  const ringP = $('ringP');
  if (ringP) { // Activity-style rings: outer = shift plan, inner = norm right now
    const C1 = 2 * Math.PI * 43, C2 = 2 * Math.PI * 31;
    ringP.style.strokeDasharray = C1; ringP.style.strokeDashoffset = C1 * (1 - Math.min(1, target ? picks / target : 0));
    $('ringN').style.strokeDasharray = C2; $('ringN').style.strokeDashoffset = C2 * (1 - Math.min(1, norm ? picks / norm : 0));
    $('ringT').textContent = (target ? Math.floor(100 * picks / target) : 0) + '%';
    const rd = $('ringD'); rd.textContent = now < startR ? '' : (diff >= 0 ? '+' + diff : '−' + (-diff)); rd.className = diff >= 0 ? 'tgood' : 'tbad';
  }
  const d = $('vDiff');
  if (now < startR) { d.textContent = '…'; d.className = 'diff'; }
  else { d.textContent = diff >= 0 ? '+' + diff : '−' + (-diff); d.className = 'diff ' + (diff >= 0 ? 'good' : 'bad'); }
  $('bPicks').style.width = Math.min(100, target ? 100 * picks / target : 0) + '%';
  $('bMark').style.left = Math.min(100, 100 * norm / Math.max(1, target)) + '%';
  $('vNorm').textContent = now < startR ? t('starts_at', hm(startR))
    : t('norm_now', norm) + ' · ' + (diff > 0 ? t('ahead', diff) : diff < 0 ? t('behind', -diff) : t('on_track'));
  const workH = w / HOUR;
  const leftH = Math.max(0, (planned * HOUR - breakMsAll - pm - w) / HOUR);
  $('vPace').textContent = t('pace', workH > 0.08 ? fnum(picks / workH) : '—', leftH > 0.05 ? fnum(Math.max(0, target - picks) / leftH) : '—');
  $('vPct').textContent = t('plan_pct', target ? Math.floor(100 * picks / target) : 0) + (norm > 0 ? ' · ' + t('norm_pct', Math.round(100 * picks / norm)) : '');
  const wkKey = picks + '|' + Math.floor(now / MIN);
  if (wkKey !== weekKey) { weekKey = wkKey; const wk = weekLine(now); $('vWeek').textContent = wk ? t('week_title') + ': ' + wk : ''; }
  const elapsed = Math.max(0, now - startR);
  $('vTime').textContent = t('time_progress', hm(startR), hm(startR + planned * HOUR), dur(elapsed));
  $('bTime').style.width = Math.min(100, 100 * elapsed / (planned * HOUR)) + '%';
  renderBars(now, perH);

  const limit = Math.max(1, num(S.idle, 5)) * MIN, left = deadline(SH) - now, card = $('cIdle'), bI = $('bIdle');
  let cls = '';
  $('bProc').innerHTML = onProc ? ic('back') + esc(t('proc_back')) : ic('proc') + esc(t('proc_btn'));
  $('bPause').style.display = onProc ? 'none' : '';
  const endWin = inEndWin(SH, now), mu = muted(SH, now);
  $('bMute').style.display = onProc || paused || endWin || !rcOn('mute') ? 'none' : '';
  $('bMute').innerHTML = ic('mute') + esc(mu ? mmss(SH.muteUntil - now + 999) : t('mute_btn'));
  if (onProc) {
    cls = 'ter'; $('vIdleT').textContent = t('on_proc'); $('vIdle').textContent = hms(now - SH.procAt); bI.style.width = '0%';
  } else if (paused) {
    cls = 'sec'; $('vIdleT').textContent = t('on_pause_short'); $('vIdle').textContent = mmss(now - SH.pausedAt);
    bI.style.width = '0%'; $('bPause').innerHTML = ic('play') + esc(t('resume')); $('bPause').className = 'btn pri';
  } else {
    $('bPause').innerHTML = ic('pause') + esc(t('pause')); $('bPause').className = 'btn tonal';
    if (endWin) { $('vIdleT').textContent = t('end_window'); $('vIdle').textContent = mmss(Math.max(0, plannedEnd(SH) - now) + 999); bI.style.width = '0%'; }
    else if (left < 0) { cls = mu ? '' : 'over'; $('vIdleT').textContent = t('idle_over'); $('vIdle').textContent = '+' + mmss(-left); bI.style.width = '100%'; }
    else {
      if (left <= num(S.warn, 60) * 1000 && !mu) cls = 'warnc';
      $('vIdleT').textContent = t(inStartWin(SH, now) ? 'start_window' : 'idle_title'); $('vIdle').textContent = mmss(left + 999);
      bI.style.width = Math.min(100, 100 * left / limit) + '%';
    }
    if (mu) $('vIdleT').innerHTML = ic('mute') + esc($('vIdleT').textContent);
  }
  card.className = 'card mt ' + cls;
  const usedB = pausedMs(SH, now);
  const brk = usedB <= breakMsAll ? t('break_left', mmss(breakMsAll - usedB), breakMin(planned)) : t('break_over', breakMin(planned));
  const procLine = pm >= MIN ? ' · ' + t('proc_total', dur(pm)) : '';
  $('vIdleSub').textContent = onProc ? t('proc_sub') + procLine
    : (paused ? brk : t('idle_count', SH.overCount, dur(SH.overMs), num(S.idle, 5)) + ' · ' + brk) + procLine;
  document.title = (onProc ? '🔄 ' : paused ? '☕ ' : left < 0 ? '⚠ +' + mmss(-left) : mmss(left + 999)) + ' · ' + picks + ' · LPP Stats';

  if (num(S.rate, 0) <= 0) { $('vMoney').textContent = t('money_title'); $('vMoney2').textContent = t('set_rate_hint'); }
  else {
    const hNow = Math.max(0, (Math.max(startR, now) - startR - (S.breaksPaid ? 0 : Math.min(pausedMs(SH, now), breakMsAll))) / HOUR);
    const payP = pay(paidHours(startR, startR + planned * HOUR, S.breaksPaid ? 0 : breakMin(planned)));
    $('vMoney').textContent = t('earned_now', money(pay(hNow)));
    $('vMoney2').textContent = t('earned_plan', money(payP), fnum(hNow), money(num(S.rate, 0)));
  }
}

let barsKey = '', weekKey = '';
function renderBars(now, perH) {
  const el = $('hbars');
  let slots = Math.max(1, SH.plannedH);
  const cur = Math.floor((now - SH.startR) / HOUR);
  if (cur >= slots) slots = cur + 1;
  const counts = new Array(slots).fill(0);
  SH.picks.forEach((p) => { let k = Math.floor((p - SH.startR) / HOUR); k = Math.max(0, Math.min(slots - 1, k)); counts[k]++; });
  const key = counts.join(',') + '|' + cur + '|' + perH;
  if (key === barsKey && el.childElementCount) return;
  barsKey = key;
  const max = Math.max(Math.ceil(perH * 1.35), ...counts);
  const lab = new Date(SH.startR);
  let html = '';
  for (let k = 0; k < slots; k++) {
    const v = counts[k], h = v ? Math.max(4, 100 * v / max) : 0;
    const cls = v >= perH ? 'good' : k === cur ? 'live' : 'bad';
    html += `<div class="hb ${k > cur ? 'fut' : ''}"><div class="trk"><div class="fill ${cls}" style="height:${h}%">${v && slots <= 12 ? `<span>${v}</span>` : ''}</div></div><small>${lab.getHours()}</small></div>`;
    lab.setHours(lab.getHours() + 1);
  }
  el.innerHTML = html + `<div class="normline" style="bottom:calc(18px + (100% - 18px) * ${perH / max})"></div>`;
}

function streak() {
  let n = 0;
  for (let k = HIST.length - 1; k >= 0; k--) {
    const o = HIST[k];
    if (!o || o.workMin < 60) continue;
    if (o.norm > 0 && o.picks >= o.norm) n++; else break;
  }
  return n;
}
function recordsLine() {
  let bp = 0, bpct = 0, bh = 0;
  HIST.forEach((o) => { if (o.workMin >= 60) { bp = Math.max(bp, o.picks); bpct = Math.max(bpct, pct(o)); bh = Math.max(bh, o.bestHour || 0); } });
  if (!bp) return null;
  return t('records_line', streak(), bp, bpct) + (bh ? ' · ' + t('best_hour', bh) : '');
}
const recordsCard = () => { const r = recordsLine(); return r ? `<div class="card sec mt"><p class="lbl">${t('records_title')}</p><p class="b15">${r}</p></div>` : ''; };
async function backup(manual) {
  if (!S.nick || !/^\d{4,8}$/.test(String(S.pin)) || !sheetUrl()) { if (manual) alert(t('backup_need_pin')); return; }
  try {
    await post({ action: 'backup', key: CFG.key, nick: S.nick, pin: String(S.pin), data: JSON.stringify(HIST) });
    save('backupAt', Date.now());
    if (manual) alert(t('backup_ok'));
    if (tab === 3) render();
  } catch (e) { alert(t('backup_fail', e.message || e)); }
}
async function restore() {
  if (!S.nick || !/^\d{4,8}$/.test(String(S.pin)) || !sheetUrl()) { alert(t('backup_need_pin')); return; }
  if (!confirm(t('restore_q'))) return;
  try {
    const j = await post({ action: 'restore', key: CFG.key, nick: S.nick, pin: String(S.pin) });
    const ids = new Set(HIST.map((o) => o.id));
    let added = 0;
    JSON.parse(j.data || '[]').forEach((o) => { if (o && !ids.has(o.id)) { HIST.push(o); added++; } });
    HIST.sort((a, b) => a.startR - b.startR); saveH();
    alert(t('restore_ok', added)); render();
  } catch (e) { alert(t('backup_fail', e.message || e)); }
}

function weekLine(now) {
  const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const from = d.getTime();
  let done = 0, ok = 0, picks = 0, norm = 0, live = false;
  HIST.forEach((o) => { if (o.startR >= from && o.workMin >= 15) { done++; picks += o.picks; norm += o.norm; if (o.norm > 0 && o.picks >= o.norm) ok++; } });
  if (SH && SH.startR >= from) { live = true; picks += picksCount(SH); norm += normFor(workMs(now, SH), num(S.norm, 22)); }
  if (!done && !live) return null;
  if (norm <= 0) return t('week_line_short', picks, done);
  return t('week_line', Math.round(100 * picks / norm) + '%', picks, norm, ok, done);
}

function histCard(o) {
  const day = new Date(o.startR).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: '2-digit' });
  const p = pct(o), workH = o.workMin / 60;
  let l3 = t('hist_line', o.picks, o.norm, workH > 0 ? fnum(o.picks / workH) : '—');
  if (o.overCount > 0) l3 += ' · ' + t('hist_over', o.overCount);
  if (o.procMin > 0) l3 += ' · ' + t('hist_proc', dur(o.procMin * MIN));
  return `<div class="card mt" data-del="${esc(o.id)}">
    <div class="row"><b class="grow b16">${esc(day)} · ${kinds()[Math.max(0, Math.min(2, o.kind))]}</b><span class="diff ${p >= 100 ? 'good' : 'bad'}">${p}%</span><button class="trash" data-act="delShift" data-id="${esc(o.id)}" aria-label="${t('delete')}">${ic('trash')}</button></div>
    <p class="m14 var">${hm(o.startR)}–${hm(o.endR)} · ${t('paid_h', fnum(o.paidH))}</p>
    <p class="m14">${l3}</p>
    ${o.pay > 0 ? `<p class="b14 acc">${money(o.pay)}</p>` : ''}</div>`;
}

function historyHtml() {
  const m = new Date(); m.setDate(1); m.setHours(0, 0, 0, 0); m.setMonth(m.getMonth() + monthOffset);
  const from = m.getTime(), to = new Date(m.getFullYear(), m.getMonth() + 1, 1).getTime();
  let title = m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  title = title.charAt(0).toUpperCase() + title.slice(1);
  const list = HIST.filter((o) => o.startR >= from && o.startR < to).reverse();
  let hours = 0, workH = 0, brutto = 0, night = 0, picks = 0, norm = 0, over = 0;
  list.forEach((o) => { hours += o.paidH; workH += o.workMin / 60; brutto += o.pay; night += o.nightH; picks += o.picks; norm += o.norm; over += o.overCount; });
  const g = (labels, values) => `<div class="grid">${labels.map((l, i) => `<div><b>${values[i]}</b><small>${t(l)}</small></div>`).join('')}</div>`;
  return `<div class="row"><button class="btn hi sq" data-month="-1">‹</button><h1 class="grow center">${esc(title)}</h1><button class="btn hi sq" data-month="1">›</button></div>
  <div class="card pc mt">
    ${g(['sum_shifts', 'sum_hours', 'sum_picks'], [list.length, fnum(hours), picks])}
    ${g(['sum_avg', 'sum_pct', 'sum_over'], [workH > 0 ? fnum(picks / workH) : '—', norm > 0 ? Math.round(100 * picks / norm) + '%' : '—', over])}
    ${num(S.rate, 0) > 0 || brutto > 0 ? `<div class="grid"><div><b>${money(brutto)}</b><small>${t('sum_pay')}</small></div></div>` : ''}
  </div>
  ${monthOffset === 0 ? recordsCard() : ''}
  <button class="btn tonal mt" data-act="csv">${ic('csv')}${t('export_csv')}</button>
  ${list.length ? list.map(histCard).join('') + `<p class="hint mt">${t('long_press_delete')}</p>` : `<p class="hint center mt3">${t('history_empty')}</p>`}`;
}

function exportCsv() {
  const k = kinds(), dec = (v) => v.toFixed(2).replace('.', ',');
  let s = '﻿' + t('csv_header') + '\r\n';
  HIST.forEach((o) => {
    const workH = o.workMin / 60;
    s += [new Date(o.startR).toISOString().slice(0, 10), k[o.kind] || '', hm(o.startR), hm(o.endR), dec(o.paidH),
      o.picks, o.norm, pct(o), workH > 0 ? dec(o.picks / workH) : '', o.overCount, dec(o.pay)].join(';') + '\r\n';
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([s], { type: 'text/csv;charset=utf-8' }));
  a.download = 'lpp_stats_' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
}

function ratingHtml() {
  const ids = ['day', 'week', 'month'], names = ['rating_today', 'rating_week', 'rating_month'];
  let h = `<header><h1>${t('tab_rating')}</h1>${S.team ? `<p class="sub">${esc(t('team_fmt', S.team))}</p>` : ''}</header>
  <div class="row chips">${ids.map((id, i) => `<button class="chip ${id === ratingPeriod ? 'sel' : ''}" data-period="${id}">${t(names[i])}</button>`).join('')}</div>`;
  if (!sheetUrl()) return h + `<div class="card sec mt2"><b class="b18">${t('rating_not_set_title')}</b><p>${t('rating_not_set_msg')}</p></div>`;
  return h + `<div id="rAcc"></div><p class="hint center mt3" id="rStatus">${t('loading')}</p><div id="rList"></div><button class="btn hi mt2" data-act="refresh">${ic('reload')}${t('refresh')}</button>`;
}
async function loadRating() {
  const u = sheetUrl();
  if (!u) return;
  const period = ratingPeriod;
  try {
    const q = (u.includes('?') ? '&' : '?') + 'action=top&period=' + period + '&key=' + encodeURIComponent(CFG.key) + '&team=' + encodeURIComponent(S.team || '');
    const j = await (await fetch(u + q, { redirect: 'follow' })).json();
    if (tab !== 2 || period !== ratingPeriod) return;
    if (!j.ok) throw new Error(j.error);
    const rows = j.rows || [];
    if (!rows.length) { $('rStatus').textContent = t('rating_empty'); return; }
    $('rStatus').textContent = t('users_count', j.users != null ? j.users : rows.length);
    const nb = $('rAcc');
    if (nb) nb.innerHTML = j.accOnly && !ACC() ? `<div class="card mt"><b class="b16">${t('acc_rating_title')}</b><p class="hint mt">${t('acc_rating_text')}</p><button class="btn pri mt" data-act="accNew">${t('acc_create')}</button></div>` : '';
    $('rList').innerHTML = rows.map((r, i) => {
      const me = ACC() && r.acc ? r.acc === ACC().acc : String(r.nick).toLowerCase() === String(S.nick).toLowerCase();
      const p = Math.round(r.pct), zero = !r.picks && !r.hours;
      const sus = r.tag === 'suspect';
      const rank = zero ? '·' : sus ? '⚠' : i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : String(i + 1);
      return `<div class="card mt rrow ${me ? 'pc' : ''}" data-act="profile" data-acc="${esc(r.acc || '')}" data-nick="${esc(r.nick)}"><span class="rank ${i < 3 && !zero && !sus ? 'medal' : ''}">${rank}</span>
        ${r.avatar ? `<span class="ava sm">${esc(r.avatar)}</span>` : ''}<div class="grow"><b class="b17">${esc(r.nick)}${r.live ? ' •' : ''}${r.streak >= 2 ? ' 🔥' + r.streak : ''}${r.tag === 'tester' ? ` <span class="tag">${t('tester')}</span>` : ''}${r.tag === 'suspect' ? ` <span class="tag warnt">⚠ ${t('suspect')}</span>` : ''}</b><p class="m13 var">${t('rating_row', r.picks, fnum(r.hours), r.shifts)}</p></div>
        <div class="right"><b class="b20">${zero ? '—' : fnum(r.rate) + '/' + t('h_short')}</b><p class="b13 ${zero ? 'var' : p >= 100 ? 'tgood' : 'tbad'}">${zero ? t('no_shifts') : p + '%'}</p></div></div>`;
    }).join('');
  } catch (e) {
    if (tab === 2 && $('rStatus')) $('rStatus').textContent = t('net_error', e.message || e);
  }
}

function settingsHtml() {
  const f = (label, key, type) => `<p class="lbl mt">${t(label)}</p><input class="field" data-key="${key}" type="${type === 'url' ? 'url' : 'text'}" ${type === 'number' ? 'inputmode="decimal" autocomplete="off"' : ''} value="${esc(S[key] === 0 && ['rate', 'nightBonus'].includes(key) ? '' : S[key])}">`;
  const tg = (label, key) => `<label class="toggle mt"><span class="grow">${t(label)}</span><input type="checkbox" data-bkey="${key}" ${S[key] ? 'checked' : ''}><i></i></label>`;
  const opt = (label, sel, attr) => `<button class="opt mt ${sel ? 'sel' : ''}" ${attr}>${sel ? '◉' : '○'}&nbsp; ${label}</button>`;
  const u = sheetUrl();
  const link = !u ? `<p class="b14 tbad mt">${t('s_link_none')}</p>` : `<p class="b14 tgood mt">${S.url ? t('s_link_own') : t('s_link_auto')}</p>`;
  const notif = ('Notification' in window) && Notification.permission === 'default' && (!isIOS || standalone);
  return `<header><h1>${t('tab_settings')}</h1></header>
  ${iosLook() || S.theme === 4 ? `<label class="toggle mt"><span class="grow">${t('s_blur')}</span><input type="checkbox" data-bkey="blur" ${S.blur !== false ? 'checked' : ''}><i></i></label><p class="hint mt">${t('s_blur_hint')}</p>` : ''}
  ${iosLook() ? '' : `<h3>${t('s_theme')}</h3>
  ${['th_dark', 'th_amoled', 'th_light', 'th_color', 'th_glass'].map((l, i) => opt(t(l), S.theme === i, `data-theme="${i}"`)).join('')}`}
  <h3>${t('s_account')}</h3>
  ${sheetUrl() ? accountHtml() : ''}
  <h3>${t('s_profile')}</h3>
  ${f('s_nick', 'nick')}${f('s_team', 'team')}${link}${f('s_url', 'url', 'url')}${tg('s_live', 'live')}
  <h3>${t('s_norm')}</h3>
  <label class="toggle mt"><span class="grow">${t('s_auto_end')}</span><input type="checkbox" data-bkey="autoEnd" ${S.autoEnd !== false ? 'checked' : ''}><i></i></label>
  <p class="hint mt">${t('s_auto_end_hint', autoEndMin(), winMin())}</p>
  ${f('s_norm_per_hour', 'norm', 'number')}${f('s_idle_limit', 'idle', 'number')}${f('s_warn_before', 'warn', 'number')}
  ${tg('s_repeat', 'repeat')}${tg('w_sound', 'sound')}
  ${!pushUrl() ? '' : `<h3>${t('push_title')}</h3>
  ${pushOn() ? `<p class="b14 tgood mt">${t('push_on')}</p><button class="btn hi mt" data-act="pushTest">🔔 ${t('push_test')}</button>
    <h3>${t('s_remind')}</h3>
    ${tg('s_remind_on', 'remindOn')}
    ${f('s_remind_time', 'remindTime')}
    <p class="lbl mt">${t('s_remind_days')}</p>
    <div class="row chips">${t('days_short').split(',').map((d, i) => `<button class="chip ${String(S.remindDays)[i] === '1' ? 'sel' : ''}" data-day="${i}">${d}</button>`).join('')}</div>
    ${f('s_remind_before', 'remindBefore', 'number')}
    <p class="b14 mt" id="remindNext">${esc(remindLine())}</p>
    <p class="hint mt">${t('s_remind_hint_web')}</p>`
    : `<button class="btn pri mt" data-act="pushEnable">🔔 ${t('push_enable')}</button>`}
  <p class="hint mt">${t('push_hint')}</p>`}
  <button class="btn hi mt" data-act="test">📳 ${t('s_test_alarm')}</button>
  <h3>${t('s_breaks')}</h3>
  ${f('s_break8', 'break8', 'number')}${f('s_break12', 'break12', 'number')}${tg('s_breaks_paid', 'breaksPaid')}
  <p class="hint mt">${t('s_breaks_hint', shiftTarget(8), shiftTarget(12))}</p>
  <h3>${t('s_pay')}</h3>
  ${f('s_rate', 'rate', 'number')}
  <p class="hint mt">${t('s_pay_hint')}</p>
  <h3>${t('s_schedule')}</h3>
  ${f('s_schedule_field', 'schedule')}
  <p class="hint mt">${t('s_schedule_hint')}</p>
  <h3>${t('s_backup')}</h3>
  <p class="lbl mt">${t('s_pin')}</p><input class="field" data-key="pin" type="password" inputmode="numeric" autocomplete="off" value="${esc(S.pin || '')}">
  ${tg('s_auto_backup', 'autoBackup')}
  <p class="hint mt">${load('backupAt', 0) ? t('backup_last', new Date(load('backupAt', 0)).toLocaleString()) : t('s_backup_hint')}</p>
  <div class="row gap mt"><button class="btn hi grow" data-act="backup">☁ ${t('backup_now')}</button><button class="btn hi grow" data-act="restore">⤓ ${t('restore_now')}</button></div>
  <h3>${t('s_app')}</h3>
  ${tg('s_screen_on', 'screenOn')}
  <a class="btn hi mt" href="https://github.com/${CFG.repo}/releases/latest/download/LPP-Stats.apk">🤖 ${t('w_android_app')}</a>
  ${APP_ANDROID ? `<button class="opt mt2" data-act="updCheck">${t('upd_check')}</button>` : ''}
  <p class="hint mt2">${esc(t('about', NATIVE ? (NATIVE.version ? NATIVE.version() : CFG.version) + ' (Android)' : CFG.version + ' (web)'))}</p>`;
}

// ------------------------------------------------------------------ dialogs (native prompt/confirm: light & reliable on phones)
function askNumber(title, value, min, max) {
  const r = prompt(title, String(value));
  if (r == null) return null;
  const n = parseInt(r, 10);
  return isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
}
function askNick() {
  if (!S.nick && sheetUrl()) { openWelcome('new'); return false; }
  const n = (prompt(t('nick_title') + '\n' + t('nick_msg'), S.nick || '') || '').trim();
  if (n) { S.nick = n.slice(0, 24); saveS(); register(true); flushPending(); }
  return !!S.nick;
}

// ------------------------------------------------------------------ account: LPP number + password (no phone, no e-mail)
const ACC = () => load('acc', null);
const nativeDev = () => { try { return NATIVE && NATIVE.deviceId ? NATIVE.deviceId() : ''; } catch (e) { return ''; } };
const goodPass = (p) => /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d]{6,32}$/.test(p || '');
async function accCall(body) {
  try { return await post(Object.assign({ key: CFG.key, team: S.team || '' }, body)); } catch (e) { return { ok: false, error: e.message || 'net' }; }
}
/** Logged in: remember the session, take the nick, merge the history kept on the server. */
function accApply(r) {
  save('acc', { acc: r.acc, token: r.token, nick: r.nick, avatar: r.avatar || '' });
  if (r.nick) { S.nick = r.nick; saveS(); }
  if (r.data) {
    try {
      const h = JSON.parse(r.data), ids = new Set(HIST.map((o) => o.id));
      if (Array.isArray(h)) { h.forEach((o) => { if (o && o.id && !ids.has(o.id)) HIST.push(o); }); HIST.sort((a, b) => a.startR - b.startR); save('history', HIST); }
    } catch (e) { /* broken copy: keep what we have */ }
  }
  accSaveSoon(); register(true);
}
let accSaveT = 0;
function accSaveSoon() {
  const a = ACC(); if (!a) return;
  clearTimeout(accSaveT);
  accSaveT = setTimeout(() => accCall({ action: 'acc_save', acc: a.acc, token: a.token, data: JSON.stringify(HIST) })
    .then((r) => { if (r.error === 'auth') { save('acc', null); render(); } }), 2500);
}
let renameT = 0;
function accRenameSoon() {
  const a = ACC(); if (!a) return;
  clearTimeout(renameT);
  renameT = setTimeout(async () => {
    const r = await accCall({ action: 'acc_rename', acc: a.acc, token: a.token, nick: S.nick });
    if (r.ok) save('acc', Object.assign(a, { nick: r.nick }));
    else if (r.error === 'nick taken') { alert(t('acc_nick_taken')); S.nick = a.nick; saveS(); render(); }
  }, 1200);
}
const ACC_ERR = { weak: 'acc_weak', 'nick taken': 'acc_nick_taken', 'not found': 'acc_not_found', wrong: 'acc_wrong', locked: 'acc_locked', code: 'acc_bad_code', nick: 'nick_title' };
const accErr = (e) => ACC_ERR[e] ? t(ACC_ERR[e]) : /fetch|network|load|net/i.test(e || '') ? t('acc_net') : t('acc_server', e);

// ---- bottom sheet (iOS style)
function openSheet(html) {
  let s = $('sheet');
  if (!s) { s = document.createElement('div'); s.id = 'sheet'; document.body.appendChild(s); }
  s.innerHTML = `<div class="sh-bg" data-act="sheetClose"></div><div class="sh-card">${html}</div>`;
  s.hidden = false;
  requestAnimationFrame(() => s.classList.add('on'));
  const f = s.querySelector('input'); if (f) setTimeout(() => f.focus(), 250);
}
function closeSheet() { const s = $('sheet'); if (!s) return; s.classList.remove('on'); setTimeout(() => { s.hidden = true; s.innerHTML = ''; }, 220); }
const sheetMsg = (m, good) => { const e = $('shMsg'); if (e) { e.textContent = m; e.className = 'b14 mt ' + (good ? 'tgood' : 'tbad'); } };
const fld = (id, label, type, val, ph) => `<p class="lbl mt">${label}</p><input class="field" id="${id}" type="${type || 'text'}" value="${esc(val || '')}" placeholder="${esc(ph || '')}" autocomplete="${type === 'password' ? 'current-password' : 'off'}" autocapitalize="off" spellcheck="false">`;
let welcomeMode = 'new';
/** First start (and «Войти»): create an account, log in, or use a code from another phone. */
function openWelcome(mode) {
  welcomeMode = mode || welcomeMode;
  const seg = ['new', 'login', 'code'].map((m) => `<button class="chip ${welcomeMode === m ? 'sel' : ''}" data-act="wMode" data-m="${m}">${t('acc_tab_' + m)}</button>`).join('');
  const body = welcomeMode === 'new'
    ? fld('wNick', t('s_nick'), 'text', S.nick, t('acc_nick_ph')) + fld('wPass', t('acc_pass'), 'password', '', t('acc_pass_ph')) + `<p class="hint mt">${t('acc_pass_rule')}</p>`
      + `<button class="btn pri mt2" data-act="wNew">${t('acc_create')}</button>${S.nick ? '' : `<button class="btn hi mt" data-act="wSkip">${t('acc_skip')}</button><p class="hint mt">${t('acc_skip_hint')}</p>`}`
    : welcomeMode === 'login'
      ? fld('wLogin', t('acc_login_label'), 'text', '', 'LPP-1234') + fld('wPass', t('acc_pass'), 'password', '') + `<button class="btn pri mt2" data-act="wLogin">${t('acc_login')}</button><p class="hint mt">${t('acc_forgot')}</p>`
      : fld('wCode', t('acc_code_label'), 'tel', '', '123456') + `<p class="hint mt">${t('acc_code_hint')}</p><button class="btn pri mt2" data-act="wCode">${t('acc_login')}</button>`;
  openSheet(`<h2>${t('acc_welcome')}</h2><p class="sub">${t('acc_welcome_sub')}</p><div class="row chips mt2">${seg}</div>${body}<p id="shMsg" class="b14 mt"></p>`);
}
async function wNew() {
  const nick = ($('wNick').value || '').trim().slice(0, 24), pass = $('wPass').value || '';
  if (!nick) return sheetMsg(t('nick_title'));
  if (!goodPass(pass)) return sheetMsg(t('acc_weak'));
  sheetMsg(t('loading'), true);
  const r = await accCall({ action: 'acc_new', nick, pass, device: deviceId(), dev: nativeDev() });
  if (!r.ok) return sheetMsg(accErr(r.error));
  accApply(r); closeSheet(); render();
  setTimeout(() => alert(t('acc_created', r.acc)), 250);
}
async function wLogin() {
  const login = ($('wLogin').value || '').trim(), pass = $('wPass').value || '';
  if (!login || !pass) return sheetMsg(t('acc_fill'));
  sheetMsg(t('loading'), true);
  const r = await accCall({ action: 'acc_login', login, pass, dev: nativeDev() });
  if (!r.ok) return sheetMsg(r.error === 'wrong' ? t('acc_wrong_left', r.left) : accErr(r.error));
  accApply(r); closeSheet(); render();
}
async function wCode() {
  const code = ($('wCode').value || '').replace(/\D/g, '');
  if (code.length !== 6) return sheetMsg(t('acc_bad_code'));
  sheetMsg(t('loading'), true);
  const r = await accCall({ action: 'acc_bycode', code, dev: nativeDev() });
  if (!r.ok) return sheetMsg(accErr(r.error));
  accApply(r); closeSheet(); render();
}
function wSkip() {
  const nick = ($('wNick').value || '').trim().slice(0, 24) || t('guest') + '-' + (1000 + Math.floor(Math.random() * 9000));
  S.nick = nick; saveS(); register(true); flushPending(); closeSheet(); render();
}
async function accShowCode() {
  const a = ACC(); if (!a) return;
  const r = await accCall({ action: 'acc_code', acc: a.acc, token: a.token });
  if (!r.ok) return alert(accErr(r.error));
  openSheet(`<h2>${t('acc_code_title')}</h2><p class="sub">${t('acc_code_show_hint')}</p><p class="code">${r.code.replace(/(\d{3})(\d{3})/, '$1 $2')}</p><button class="btn hi mt2" data-act="sheetClose">${t('ok')}</button>`);
}
function accPassSheet() {
  openSheet(`<h2>${t('acc_change_pass')}</h2>${fld('wPass', t('acc_new_pass'), 'password', '')}<p class="hint mt">${t('acc_pass_rule')}</p><button class="btn pri mt2" data-act="wPassSave">${t('save')}</button><p id="shMsg" class="b14 mt"></p>`);
}
async function wPassSave() {
  const a = ACC(), pass = $('wPass').value || '';
  if (!goodPass(pass)) return sheetMsg(t('acc_weak'));
  const r = await accCall({ action: 'acc_pass', acc: a.acc, token: a.token, pass });
  if (!r.ok) return sheetMsg(accErr(r.error));
  sheetMsg(t('acc_pass_saved'), true); setTimeout(closeSheet, 900);
}
const AVATARS = ['😎', '🦊', '🐺', '🐻', '🐼', '🐯', '🦁', '🐸', '🐵', '🦄', '🐙', '🦖', '🚀', '⚡', '🔥', '💪', '🎯', '🏆', '👑', '🤖', '👽', '🐱', '🐶', '🍕'];
function avatarSheet() {
  const a = ACC();
  openSheet(`<h2>${t('acc_avatar')}</h2><div class="avgrid mt2">${AVATARS.map((x) => `<button class="avopt ${a && a.avatar === x ? 'sel' : ''}" data-act="avPick" data-v="${x}">${x}</button>`).join('')}</div>`);
}
async function avPick(v) {
  const a = ACC(); if (!a) return;
  save('acc', Object.assign(a, { avatar: v })); closeSheet(); render();
  accCall({ action: 'acc_avatar', acc: a.acc, token: a.token, avatar: v });
}
function accLogout() {
  const a = ACC(); if (!a || !confirm(t('acc_logout_q'))) return;
  accCall({ action: 'acc_logout', acc: a.acc, token: a.token });
  save('acc', null); render();
}
const avatarOf = (o) => o && o.avatar ? esc(o.avatar) : esc(String((o && o.nick) || '?').trim().charAt(0).toUpperCase() || '?');
/** Profile: anyone in the rating (tap a row) or yourself. */
async function openProfile(acc, nick) {
  openSheet(`<p class="hint center mt2">${t('loading')}</p>`);
  try {
    const u = sheetUrl() + (sheetUrl().includes('?') ? '&' : '?') + 'action=profile&key=' + encodeURIComponent(CFG.key) + '&acc=' + encodeURIComponent(acc || '') + '&nick=' + encodeURIComponent(nick || '');
    const j = await (await fetch(u, { redirect: 'follow' })).json();
    if (!j.ok) throw new Error(j.error || 'error');
    const s = j.stats || {}, m = s.medals || [0, 0, 0, 0, 0];
    const since = s.since ? new Date(s.since).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '—';
    const mine = ACC() && j.acc && ACC().acc === j.acc;
    openSheet(`<div class="pf"><div class="ava big">${avatarOf(j)}</div><h2>${esc(j.nick)}</h2>${j.acc ? `<p class="sub">${esc(j.acc)}</p>` : ''}</div>
      <div class="medals mt2">${['🥇', '🥈', '🥉', '4', '5'].map((x, i) => `<div class="md"><b>${i < 3 ? x : `<span class="pos">${x}</span>`}</b><span>${m[i] || 0}</span></div>`).join('')}</div>
      <p class="hint center">${t('pf_medals_hint')}</p>
      <div class="grid3 mt2"><div><b>${s.shifts || 0}</b><p>${t('st_shifts')}</p></div><div><b>${s.picks || 0}</b><p>${t('st_picks')}</p></div><div><b>${s.best || 0}%</b><p>${t('pf_best')}</p></div></div>
      <p class="hint center mt">${t('pf_since', since)} · ${t('pf_hours', s.hours || 0)}</p>
      ${mine ? `<button class="btn hi mt2" data-act="avatar">${t('acc_avatar')}</button>` : ''}<button class="btn hi mt" data-act="sheetClose">${t('ok')}</button>`);
  } catch (e) {
    openSheet(`<p class="b14 tbad mt2">${t('net_error', e.message || e)}</p><button class="btn hi mt2" data-act="sheetClose">${t('ok')}</button>`);
  }
}
function accountHtml() {
  const a = ACC();
  if (!a) return `<div class="card mt"><b class="b16">${t('acc_none_title')}</b><p class="hint mt">${t('acc_none_text')}</p>
    <div class="row gap mt"><button class="btn pri grow" data-act="accNew">${t('acc_create')}</button><button class="btn hi grow" data-act="accLogin">${t('acc_login')}</button></div></div>`;
  return `<div class="card mt accc" data-act="myProfile"><div class="ava">${avatarOf(a)}</div><div class="grow"><b class="b17">${esc(a.nick || S.nick)}</b><p class="m13 var">${esc(a.acc)} · ${t('acc_profile')}</p></div><span class="chev">›</span></div>
    <button class="opt" data-act="copyAcc">${t('acc_copy', a.acc)}</button><button class="opt" data-act="avatar">${t('acc_avatar')}</button>
    <button class="opt" data-act="accCode">${t('acc_code_title')}</button><button class="opt" data-act="accPass">${t('acc_change_pass')}</button><button class="opt tbad" data-act="accLogout">${t('acc_logout')}</button>`;
}
/** Android beta: the same phone is recognised — log in by itself after a reinstall. */
async function accAutoDevice() {
  if (ACC() || !sheetUrl()) return;
  if (nativeDev()) {
    const r = await accCall({ action: 'acc_dev', dev: nativeDev() });
    if (r.ok && (!S.nick || S.nick.toLowerCase() === String(r.nick).toLowerCase())) { accApply(r); render(); return; }
  }
  // once after the update: offer to make an account under the same nick (old shifts come along)
  if (S.nick && !load('accAsked', false) && !document.querySelector('#sheet.on')) { save('accAsked', true); openWelcome('new'); }
}

// ------------------------------------------------------------------ events
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act],[data-tab],[data-hours],[data-month],[data-period],[data-theme],[data-round],[data-day]');
  if (!b) return;
  alarm.unlock();
  const d = b.dataset;
  if (d.tab) return show(+d.tab);
  if (d.hours) { selHours = +d.hours; return render(); }
  if (d.month) { monthOffset = Math.min(0, monthOffset + +d.month); return render(); }
  if (d.period) { ratingPeriod = d.period; return render(); }
  if (d.theme) { S.theme = +d.theme; saveS(); applyTheme(); return render(); }
  if (d.round) { S.round = +d.round; saveS(); return render(); }
  if (d.day) { const a = String(S.remindDays).padEnd(7, '0').split(''); a[+d.day] = a[+d.day] === '1' ? '0' : '1'; S.remindDays = a.join(''); saveS(); pushRemind(); return render(); }
  switch (d.act) {
    case 'sheetClose': return closeSheet();
    case 'updGo': if (!updBusy) { updBusy = true; sheetMsg(t('loading'), true); try { NATIVE.installUpdate(); } catch (e) { updBusy = false; } } return;
    case 'updCheck': return checkApkUpdate(true);
    case 'wMode': return openWelcome(d.m);
    case 'wNew': return wNew();
    case 'wLogin': return wLogin();
    case 'wCode': return wCode();
    case 'wSkip': return wSkip();
    case 'wPassSave': return wPassSave();
    case 'accNew': return openWelcome('new');
    case 'accLogin': return openWelcome('login');
    case 'accCode': return accShowCode();
    case 'accPass': return accPassSheet();
    case 'accLogout': return accLogout();
    case 'avatar': return avatarSheet();
    case 'avPick': return avPick(d.v);
    case 'myProfile': { const a = ACC(); return openProfile(a && a.acc, S.nick); }
    case 'profile': return openProfile(d.acc, d.nick);
    case 'copyAcc': { const a = ACC(); if (a && navigator.clipboard) navigator.clipboard.writeText(a.acc).then(() => alert(t('acc_copied')), () => {}); return; }
    case 'start':
      if (!S.nick && !askNick()) return;
      if ('Notification' in window && Notification.permission === 'default' && !isIOS) Notification.requestPermission();
      startShift(selHours); render(); applyWake(); break;
    case 'planned': { const o = SH.plannedH >= 12 ? 8 : 12; if (confirm(t('switch_hours', o))) { SH.plannedH = o; saveSh(); barsKey = ''; update(); pushEndRem(); } break; }
    case 'editPicks': { const n = askNumber(t('edit_picks'), picksCount(SH), 0, 9999); if (n != null) { setPicks(n); update(); } break; }
    case 'editStart': {
      const r = prompt(t('edit_start') + ' (HH:MM)', hm(SH.startR));
      const m = r && r.match(/^(\d{1,2})[:.](\d{2})$/);
      if (m) {
        const d2 = new Date(); d2.setHours(+m[1], +m[2], 0, 0); // today at HH:MM (yesterday if still ahead)
        let tt = d2.getTime(); const now = Date.now();
        if (tt > now + 2 * HOUR) tt -= 24 * HOUR;
        SH.startR = tt; if (SH.startRaw > tt) SH.startRaw = tt;
        const before = SH.picks.length; SH.picks = SH.picks.filter((p) => p >= tt - MIN); // drop picks from before the new start
        if (SH.picks.length < before && SH.adjust < 0) SH.adjust = 0;
        saveSh(); barsKey = ''; update();
      }
      break;
    }
    case 'pause': SH.pausedAt ? resume() : pause(); update(); break;
    case 'mute': toggleMute(); update(); break;
    case 'proc': SH.procAt ? endProc() : startProc(); update(); break;
    case 'end': {
      const r = snapshot(Date.now(), true);
      let msg = t('end_confirm_title') + '\n\n' + t('end_confirm_msg', hm(r.endR), fnum(r.paidH), r.picks, pct(r));
      if (num(S.rate, 0) > 0) msg += '\n' + t('earned_now', money(r.pay));
      if (confirm(msg)) { endShift(); document.title = 'LPP Stats'; render(); applyWake(); }
      break;
    }
    case 'csv': exportCsv(); break;
    case 'backup': backup(true); break;
    case 'pushEnable': pushEnable(); break;
    case 'pushTest': pushCall('/test', { title: t('push_on'), body: t('push_test_body') }).then((r) => { if (!r || !r.ok) alert(t('push_fail', r ? r.status || r.error : 'network')); }); break;
    case 'restore': restore(); break;
    case 'delShift': deleteShift(d.id); break;
    case 'refresh': syncLive(true); render(); break;
    case 'install': if (installEvt) { installEvt.prompt(); installEvt = null; } break;
    case 'notif': Notification.requestPermission().then(() => render()); break;
    case 'test': alarm.beep([[1200, 0.35], [900, 0.35], [1200, 0.35]]); alarm.vibrate([700, 250, 700]); alarm.notify(t('n_over', num(S.idle, 5))); break;
  }
});

// +1 / −1 on pointerdown: fastest response on touch screens
$('plus').addEventListener('pointerdown', (e) => { e.preventDefault(); doPlus(); });
$('minus').addEventListener('pointerdown', (e) => { e.preventDefault(); doMinus(); });
function doPlus() {
  if (!SH) return;
  const now = Date.now();
  if (now - lastPlus < 600) return; // protects from an accidental double tap
  lastPlus = now;
  alarm.unlock(); plus(); alarm.vibrate(25);
  const p = $('plus'); p.classList.remove('pop'); void p.offsetWidth; p.classList.add('pop');
  update(); syncLive(false);
}
function doMinus() { if (!SH) return; minus(); alarm.vibrate([15, 40, 15]); update(); }
document.addEventListener('keydown', (e) => {
  if (tab !== 0 || !SH || /input|textarea/i.test(document.activeElement.tagName)) return;
  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadAdd') { e.preventDefault(); doPlus(); }
  else if (e.code === 'Backspace' || e.code === 'NumpadSubtract') { e.preventDefault(); doMinus(); }
});

// long-press a history card to delete it
function deleteShift(id) {
  if (!id || !confirm(t('delete_shift_q'))) return;
  HIST = HIST.filter((o) => o.id !== id); saveH(); render();
  const body = { action: 'delete', key: CFG.key, id, nick: S.nick };
  if (!sheetUrl()) addPending(body); else post(body).catch(() => addPending(body));
}
let lpTimer = null, lpX = 0, lpY = 0;
document.addEventListener('pointerdown', (e) => {
  const c = e.target.closest('[data-del]');
  if (!c || e.target.closest('.trash')) return;
  lpX = e.clientX; lpY = e.clientY;
  clearTimeout(lpTimer);
  lpTimer = setTimeout(() => deleteShift(c.dataset.del), 650);
});
document.addEventListener('pointermove', (e) => { if (Math.abs(e.clientX - lpX) > 12 || Math.abs(e.clientY - lpY) > 12) clearTimeout(lpTimer); });
['pointerup', 'pointercancel'].forEach((ev) => document.addEventListener(ev, () => clearTimeout(lpTimer)));
document.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-del]')) e.preventDefault(); });

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.key) {
    const k = el.dataset.key;
    if (k === 'nick' && !el.value.trim()) return; // the nick can't be erased
    if (k === 'nick') accRenameSoon();
    S[k] = typeof DEF[k] === 'number' ? num(el.value, k === 'rate' || k === 'nightBonus' ? 0 : DEF[k]) : el.value.trim();
    saveS();
    if (k === 'remindTime' || k === 'remindBefore') pushRemindSoon();
  } else if (el.dataset.bkey) { S[el.dataset.bkey] = el.checked; saveS(); applyWake(); if (el.dataset.bkey === 'remindOn') { pushRemind(); render(); } if (el.dataset.bkey === 'autoEnd') pushEndRem(); if (el.dataset.bkey === 'blur') applyTheme(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { takeNativePicks(); if (!checkAutoEnd()) askStale(); update(); applyWake(); flushPending(); syncLive(false); }
  else if (SH) syncLive(true); // iOS stops the page right after this: send the progress now
});

// ------------------------------------------------------------------ boot
applyTheme();
render();
takeNativePicks(); nativeShift(); applyWake();
if (!checkAutoEnd()) askStale();
setTimeout(whatsNew, 600);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if (!S.nick) restoreFromMirror().then((ok) => { if (ok) location.reload(); });
else MIRROR.forEach((k) => { const v = load(k, null); if (v != null) mirror(k, v); }); // keep the copy fresh
// the alarm keeps ticking; the screen is only redrawn while it is visible (saves battery)
setInterval(() => { const now = Date.now(); alarm.tick(now); if (NATIVE) { takeNativePicks(); if (now - nativeShiftAt > 30000) nativeShift(); } if (SH && now >= autoEndAt(SH)) checkAutoEnd(); if (!document.hidden) update(); }, 1000);
loadConfig().then(() => { register(false); pushRefresh(); pushRemind(); });
if (!S.nick) setTimeout(() => { if (askNick()) render(); }, 400);
else setTimeout(accAutoDevice, 1500);
// Self-update: if the site has a newer version than this page, reload once (iOS keeps home-screen apps alive for days).
function newer(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
function whatsNew() {
  const seen = load('seenVer', '');
  if (seen === CFG.version) return;
  save('seenVer', CFG.version);
  if (!S.nick || (!seen && !HIST.length && !SH)) return; // fresh install
  alert(t('whats_new_title', CFG.version) + '\n\n' + t('whats_new_text'));
}
function checkWebUpdate() {
  if (NATIVE) return;
  fetch('release/version.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json()).then((j) => {
    const v = j && j.versionName;
    if (!v || !newer(v, CFG.version) || sessionStorage.getItem('lpp_reloaded') === v) return;
    const urgent = rc().minWeb && newer(String(rc().minWeb), CFG.version); // urgent: reload even during a shift (it is kept)
    if (SH && !urgent) return; // never reload in the middle of a shift: picked up after «Закончить смену»
    sessionStorage.setItem('lpp_reloaded', v);
    navigator.serviceWorker && navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
    setTimeout(() => location.reload(), 600);
  }).catch(() => {});
}
checkWebUpdate();

// ------------------------------------------------------------------ Android app update (2.0+: the page asks Android)
const APP_ANDROID = !!(NATIVE && NATIVE.checkUpdate && !NATIVE.isBeta());
let updInfo = null, updAsked = 0, updBusy = false;
const updUrgent = () => { try { return Number(rc().minVersion) > Number(NATIVE.versionCode()); } catch (e) { return false; } };
function checkApkUpdate(manual) {
  if (!APP_ANDROID || updBusy) return;
  if (!manual && Date.now() - updAsked < 30 * MIN && !updUrgent()) return;
  updAsked = Date.now(); updManual = !!manual;
  try { NATIVE.checkUpdate(); } catch (e) { /* old bridge */ }
}
let updManual = false;
window.lppUpdInfo = (info) => {
  updInfo = info;
  if (!info) { if (updManual) alert(t('upd_latest', CFG.version)); return; }
  const urgent = updUrgent();
  if (SH && !urgent && !updManual) return; // not in the middle of a shift: offered after «Закончить смену»
  showUpdate();
};
function showUpdate() {
  if (!updInfo) return;
  const urgent = updUrgent();
  openSheet(`<h2>${t(urgent ? 'upd_urgent_title' : 'upd_title', esc(updInfo.versionName || ''))}</h2>
    <p class="sub">${urgent ? t('upd_urgent_text') : esc(updInfo.notes || t('upd_text'))}</p>
    ${SH ? `<p class="hint mt">${t('upd_shift_safe')}</p>` : ''}
    <button class="btn pri mt2" data-act="updGo" id="updBtn">${t('upd_install')}</button>
    ${urgent && !SH ? '' : `<button class="btn hi mt" data-act="sheetClose">${t(SH ? 'upd_after_shift_btn' : 'upd_later')}</button>`}
    <p id="shMsg" class="b14 mt"></p>`);
  if (urgent && !SH) { const bg = document.querySelector('#sheet .sh-bg'); if (bg) bg.removeAttribute('data-act'); }
}
window.lppUpdProgress = (pct, err, fin) => {
  const b = $('updBtn');
  if (err) { updBusy = false; if (b) b.disabled = false; return sheetMsg(t('upd_failed', err)); }
  if (b) { b.disabled = true; b.textContent = fin ? t('upd_confirm') : pct + '%'; }
  if (fin) updBusy = false;
};
if (APP_ANDROID) {
  setTimeout(() => checkApkUpdate(false), 2500);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkApkUpdate(false); });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkWebUpdate(); });
if (!NATIVE && 'serviceWorker' in navigator && (location.protocol === 'https:' || /^(127\.0\.0\.1|localhost)$/.test(location.hostname))) navigator.serviceWorker.register('sw.js').catch(() => {});
