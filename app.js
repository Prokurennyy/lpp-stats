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
let S = Object.assign({}, DEF, load('settings', {}));
let SH = load('shift', null);          // running shift or null
let HIST = load('history', []);
const saveS = () => save('settings', S);
const saveSh = () => save('shift', SH);
const saveH = () => save('history', HIST);
const num = (v, d) => { const x = parseFloat(String(v).replace(',', '.')); return isFinite(x) ? x : d; };
const sheetUrl = () => (S.url || '').trim() || load('remoteUrl', '') || CFG.sheetUrl;

// ------------------------------------------------------------------ calc (port of Calc.java)
function roundHour(ms, mode) {
  const d = new Date(ms); d.setSeconds(0, 0);
  const m = d.getMinutes(); d.setMinutes(0);
  if (mode === 0 ? m > 0 : m >= 30) d.setHours(d.getHours() + 1);
  return d.getTime();
}
function nightHours(from, to, nf, nt) {
  if (to <= from || nf === nt) return 0;
  const c = new Date(from); c.setHours(0, 0, 0, 0); c.setDate(c.getDate() - 1);
  let total = 0;
  for (let i = 0; i < 4 && c.getTime() < to; i++) {
    const s = new Date(c); s.setHours(nf, 0, 0, 0);
    const e = new Date(c); if (nt <= nf) e.setDate(e.getDate() + 1); e.setHours(nt, 0, 0, 0);
    const a = Math.max(from, s.getTime()), b = Math.min(to, e.getTime());
    if (b > a) total += b - a;
    c.setDate(c.getDate() + 1);
  }
  return total / HOUR;
}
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
const announce = () => { const a = rc().announce; return a ? String(a[['ru', 'uk', 'pl'][LANG]] || a.ru || '').slice(0, 300) : ''; };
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
function plus() {
  const now = Date.now();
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
  submit(rec, false);
  if (S.pin && S.autoBackup) backup(false);
  return rec;
}
const pct = (r) => r.norm > 0 ? Math.round(100 * r.picks / r.norm) : 0;

// ------------------------------------------------------------------ network (Apps Script)
function payload(rec, live) {
  return { action: 'submit', key: CFG.key, nick: S.nick, team: S.team, id: rec.id,
    date: new Date(rec.startR).toISOString().slice(0, 10), start: rec.startR, end: rec.endR,
    hours: Math.round(rec.workMin / 60 * 100) / 100, picks: rec.picks, norm: rec.norm, kind: rec.kind, live, streak: streak() };
}
async function post(body) {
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
  vibrate(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* ignore */ } },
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
const pushUrl = () => load('pushUrl', '');
const pushOn = () => !!load('pushSub', null) && 'Notification' in window && Notification.permission === 'granted';
function urlB64ToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
async function pushCall(path, extra) {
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
const onIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function applyTheme() {
  const p = onIOS() ? THEMES[4] : (THEMES[S.theme] || THEMES[0]); // iPhone: Liquid Glass is the one style
  const st = document.documentElement.style;
  Object.keys(p).forEach((k) => { if (k !== 'dark' && k !== 'glass') st.setProperty('--' + k, p[k]); });
  document.documentElement.classList.toggle('glass', !!p.glass);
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

function renderNav() {
  const icons = ['⏱', '📋', '🏆', '⚙'], names = ['tab_shift', 'tab_history', 'tab_rating', 'tab_settings'];
  $('nav').innerHTML = names.map((n, i) => `<button class="tab ${i === tab ? 'sel' : ''}" data-tab="${i}"><span>${icons[i]}</span>${t(n)}</button>`).join('');
}
function show(i) { if (tab === 3 && i !== 3) { register(false); flushPending(); pushArm(); pushRemind(); } tab = i; render(); applyWake(); }

function render() {
  renderNav();
  $('clicker').hidden = !(tab === 0 && SH);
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
  if (standalone) return '';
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
    <button class="btn pri big mt2" data-act="start">▶ ${t('start_shift')}</button>
    <p class="hint center mt" id="startHint"></p>
  </div>
  <div class="card sec mt"><b>${t('how_title')}</b><p>${t('how_text', fnum(num(S.norm, 22)), num(S.idle, 5))}</p>
    ${isIOS && !pushOn() ? `<p class="mt"><b>⚠ ${t('w_ios_warn')}</b></p>` : `<p class="hint mt">${t('w_keys')}</p>`}</div>
  ${recordsCard()}
  ${weekLine(Date.now()) ? `<div class="card pc mt"><p class="lbl">${t('week_title')}</p><p class="b16">${weekLine(Date.now())}</p></div>` : ''}
  ${last ? `<p class="lbl mt2">${t('last_shift')}</p>${last}` : ''}`;
}

function activeHtml() {
  return `<div class="row head"><h1 class="grow">${esc(t('hello', S.nick))}</h1><button class="pill" data-act="planned" id="hChip"></button></div>${announce() ? `<div class="card mt ter"><p class="b14">📢 ${esc(announce())}</p></div>` : ''}
  <div class="card pc mt">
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
  <div class="row mt2 gap"><button class="btn hi grow" data-act="editStart">${t('edit_start')}</button><button class="btn hi grow" data-act="editPicks">${t('edit_picks_short')}</button></div>
  <button class="btn danger mt" data-act="end">■ ${t('end_shift')}</button>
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
  $('hChip').textContent = kinds()[shiftKind(startR)] + ' · ' + t('hours_fmt', planned) + ' ✎';
  $('vPicks').textContent = picks;
  $('vTarget').textContent = t('of_shift_target', target);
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
  $('bProc').textContent = onProc ? '↩ ' + t('proc_back') : '🔄 ' + t('proc_btn');
  $('bPause').style.display = onProc ? 'none' : '';
  const endWin = inEndWin(SH, now), mu = muted(SH, now);
  $('bMute').style.display = onProc || paused || endWin || !rcOn('mute') ? 'none' : '';
  $('bMute').textContent = mu ? '🔕 ' + mmss(SH.muteUntil - now + 999) : '🔕 ' + t('mute_btn');
  if (onProc) {
    cls = 'ter'; $('vIdleT').textContent = t('on_proc'); $('vIdle').textContent = hms(now - SH.procAt); bI.style.width = '0%';
  } else if (paused) {
    cls = 'sec'; $('vIdleT').textContent = t('on_pause_short'); $('vIdle').textContent = mmss(now - SH.pausedAt);
    bI.style.width = '0%'; $('bPause').textContent = '▶ ' + t('resume'); $('bPause').className = 'btn pri';
  } else {
    $('bPause').textContent = '☕ ' + t('pause'); $('bPause').className = 'btn tonal';
    if (endWin) { $('vIdleT').textContent = t('end_window'); $('vIdle').textContent = mmss(Math.max(0, plannedEnd(SH) - now) + 999); bI.style.width = '0%'; }
    else if (left < 0) { cls = mu ? '' : 'over'; $('vIdleT').textContent = t('idle_over'); $('vIdle').textContent = '+' + mmss(-left); bI.style.width = '100%'; }
    else {
      if (left <= num(S.warn, 60) * 1000 && !mu) cls = 'warnc';
      $('vIdleT').textContent = t(inStartWin(SH, now) ? 'start_window' : 'idle_title'); $('vIdle').textContent = mmss(left + 999);
      bI.style.width = Math.min(100, 100 * left / limit) + '%';
    }
    if (mu) $('vIdleT').textContent = '🔕 ' + $('vIdleT').textContent;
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
    <div class="row"><b class="grow b16">${esc(day)} · ${kinds()[Math.max(0, Math.min(2, o.kind))]}</b><span class="diff ${p >= 100 ? 'good' : 'bad'}">${p}%</span><button class="trash" data-act="delShift" data-id="${esc(o.id)}" aria-label="${t('delete')}">🗑</button></div>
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
  <button class="btn tonal mt" data-act="csv">⬇ ${t('export_csv')}</button>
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
  return h + `<p class="hint center mt3" id="rStatus">${t('loading')}</p><div id="rList"></div><button class="btn hi mt2" data-act="refresh">⟳ ${t('refresh')}</button>`;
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
    $('rList').innerHTML = rows.map((r, i) => {
      const me = String(r.nick).toLowerCase() === String(S.nick).toLowerCase();
      const p = Math.round(r.pct), zero = !r.picks && !r.hours;
      const sus = r.tag === 'suspect';
      const rank = zero ? '·' : sus ? '⚠' : i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : String(i + 1);
      return `<div class="card mt rrow ${me ? 'pc' : ''}"><span class="rank ${i < 3 && !zero && !sus ? 'medal' : ''}">${rank}</span>
        <div class="grow"><b class="b17">${esc(r.nick)}${r.live ? ' •' : ''}${r.streak >= 2 ? ' 🔥' + r.streak : ''}${r.tag === 'tester' ? ` <span class="tag">${t('tester')}</span>` : ''}${r.tag === 'suspect' ? ` <span class="tag warnt">⚠ ${t('suspect')}</span>` : ''}</b><p class="m13 var">${t('rating_row', r.picks, fnum(r.hours), r.shifts)}</p></div>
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
  ${onIOS() ? '' : `<h3>${t('s_theme')}</h3>
  ${['th_dark', 'th_amoled', 'th_light', 'th_color', 'th_glass'].map((l, i) => opt(t(l), S.theme === i, `data-theme="${i}"`)).join('')}`}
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
  <p class="hint mt2">${esc(t('about', CFG.version + ' (web)'))}</p>`;
}

// ------------------------------------------------------------------ dialogs (native prompt/confirm: light & reliable on phones)
function askNumber(title, value, min, max) {
  const r = prompt(title, String(value));
  if (r == null) return null;
  const n = parseInt(r, 10);
  return isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
}
function askNick() {
  const n = (prompt(t('nick_title') + '\n' + t('nick_msg'), S.nick || '') || '').trim();
  if (n) { S.nick = n.slice(0, 24); saveS(); register(true); flushPending(); }
  return !!S.nick;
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
    S[k] = typeof DEF[k] === 'number' ? num(el.value, k === 'rate' || k === 'nightBonus' ? 0 : DEF[k]) : el.value.trim();
    saveS();
    if (k === 'remindTime' || k === 'remindBefore') pushRemindSoon();
  } else if (el.dataset.bkey) { S[el.dataset.bkey] = el.checked; saveS(); applyWake(); if (el.dataset.bkey === 'remindOn') { pushRemind(); render(); } if (el.dataset.bkey === 'autoEnd') pushEndRem(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { if (!checkAutoEnd()) askStale(); update(); applyWake(); flushPending(); syncLive(false); }
  else if (SH) syncLive(true); // iOS stops the page right after this: send the progress now
});

// ------------------------------------------------------------------ boot
applyTheme();
render();
if (!checkAutoEnd()) askStale();
setTimeout(whatsNew, 600);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if (!S.nick) restoreFromMirror().then((ok) => { if (ok) location.reload(); });
else MIRROR.forEach((k) => { const v = load(k, null); if (v != null) mirror(k, v); }); // keep the copy fresh
// the alarm keeps ticking; the screen is only redrawn while it is visible (saves battery)
setInterval(() => { const now = Date.now(); alarm.tick(now); if (SH && now >= autoEndAt(SH)) checkAutoEnd(); if (!document.hidden) update(); }, 1000);
loadConfig().then(() => { register(false); pushRefresh(); pushRemind(); });
if (!S.nick) setTimeout(() => { if (askNick()) render(); }, 400);
// Self-update: if the site has a newer version than this page, reload once (iOS keeps home-screen apps alive for days).
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
function whatsNew() {
  const seen = load('seenVer', '');
  if (seen === CFG.version) return;
  save('seenVer', CFG.version);
  if (!S.nick || (!seen && !HIST.length && !SH)) return; // fresh install
  alert(t('whats_new_title', CFG.version) + '\n\n' + t('whats_new_text'));
}
function checkWebUpdate() {
  fetch('release/version.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json()).then((j) => {
    const v = j && j.versionName;
    if (!v || !newer(v, CFG.version) || sessionStorage.getItem('lpp_reloaded') === v) return;
    if (SH) return; // never reload in the middle of a shift: picked up after «Закончить смену»
    sessionStorage.setItem('lpp_reloaded', v);
    navigator.serviceWorker && navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
    setTimeout(() => location.reload(), 600);
  }).catch(() => {});
}
checkWebUpdate();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkWebUpdate(); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(127\.0\.0\.1|localhost)$/.test(location.hostname))) navigator.serviceWorker.register('sw.js').catch(() => {});
