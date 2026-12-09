// LPP Stats push server: one Durable Object per phone keeps an "idle alarm" and sends Web Push when it fires.
import { newVapidKeys, sendPush } from './webpush.js';
import { nextReminder } from './remind.js';

const SUBJECT = 'mailto:lpp-stats@users.noreply.github.com';
const ALLOWED = ['https://prokurennyy.github.io', 'http://127.0.0.1:8000', 'http://localhost:8000'];
const MAX_REPEATS = 30;

const cors = (req) => {
  const o = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED.includes(o) ? o : ALLOWED[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json',
  };
};
const json = (req, obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: cors(req) });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(req) });
    const path = new URL(req.url).pathname;
    try {
      if (path === '/vapid') {
        const r = await env.PUSH.get(env.PUSH.idFromName('__vapid__')).fetch('https://do/vapid-public');
        return json(req, await r.json());
      }
      if (req.method === 'POST' && ['/arm', '/disarm', '/test', '/remind', '/endrem'].includes(path)) {
        const body = await req.json();
        if (!/^[\w-]{8,64}$/.test(String(body.device || ''))) return json(req, { ok: false, error: 'device' }, 400);
        // reminders live in their own object so they never clash with the idle alarm
        const stub = env.PUSH.get(env.PUSH.idFromName((path === '/remind' ? 'r:' : path === '/endrem' ? 'e:' : 'd:') + body.device));
        const r = await stub.fetch('https://do' + path, { method: 'POST', body: JSON.stringify(body) });
        return json(req, await r.json(), r.status);
      }
      if (path === '/') return json(req, { ok: true, app: 'LPP Stats push' });
      return json(req, { ok: false, error: 'not found' }, 404);
    } catch (e) {
      return json(req, { ok: false, error: String(e) }, 500);
    }
  },
};

export class PushDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async keys() {
    if (this._keys) return this._keys;
    const r = await this.env.PUSH.get(this.env.PUSH.idFromName('__vapid__')).fetch('https://do/vapid-private');
    this._keys = await r.json();
    return this._keys;
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    const reply = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
    // the "__vapid__" object holds the server keys (generated once)
    if (path === '/vapid-public' || path === '/vapid-private') {
      let k = await this.ctx.storage.get('vapid');
      if (!k) { k = await newVapidKeys(); await this.ctx.storage.put('vapid', k); }
      return reply(path === '/vapid-public' ? { ok: true, publicKey: k.publicB64u } : k);
    }
    const b = await req.json();
    if (path === '/disarm') {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.delete('st');
      return reply({ ok: true });
    }
    if (!b.sub || !b.sub.endpoint || !b.sub.keys) return reply({ ok: false, error: 'sub' }, 400);
    if (path === '/endrem') { // one-shot "shift is over — close it?"
      await this.ctx.storage.deleteAlarm();
      const at = Number(b.at) || 0;
      if (at < Date.now() || at > Date.now() + 30 * 3600000) { await this.ctx.storage.delete('er'); return reply({ ok: true, off: true }); }
      await this.ctx.storage.put('er', { sub: b.sub, title: String(b.title || ''), body: String(b.body || '') });
      await this.ctx.storage.setAlarm(at);
      return reply({ ok: true, next: at });
    }
    if (path === '/remind') {
      await this.ctx.storage.deleteAlarm();
      if (!b.on) { await this.ctx.storage.delete('rm'); return reply({ ok: true, off: true }); }
      const rm = {
        sub: b.sub, tz: String(b.tz || 'Europe/Warsaw'), time: String(b.time || ''), days: String(b.days || ''),
        before: Math.max(1, Math.min(180, Number(b.before) || 15)),
        title: String(b.title || ''), body: String(b.body || ''),
      };
      const at = nextReminder(Date.now(), rm.tz, rm.time, rm.days, rm.before);
      if (at < 0) { await this.ctx.storage.delete('rm'); return reply({ ok: true, next: null }); }
      await this.ctx.storage.put('rm', rm);
      await this.ctx.storage.setAlarm(at);
      return reply({ ok: true, next: at });
    }
    if (path === '/test') {
      const status = await sendPush(b.sub, { title: String(b.title || 'LPP Stats'), body: String(b.body || ''), tag: 'test' }, await this.keys(), SUBJECT);
      return reply({ ok: status < 300, status });
    }
    // /arm: overAt = deadline of the idle limit, warnAt = optional warning before it
    const now = Date.now();
    const overAt = Number(b.overAt) || 0, warnAt = Number(b.warnAt) || 0;
    if (overAt < now - 10 * 60000 || overAt > now + 12 * 3600000) return reply({ ok: false, error: 'time' }, 400);
    const t = b.texts || {};
    const st = {
      sub: b.sub, overAt, repeat: !!b.repeat, count: 0, stopAt: Number(b.stopAt) || 0,
      texts: { warnTitle: String(t.warnTitle || ''), warnBody: String(t.warnBody || ''), overTitle: String(t.overTitle || ''), overBody: String(t.overBody || '') },
      stage: warnAt > now + 1000 && warnAt < overAt ? 'warn' : 'over',
    };
    await this.ctx.storage.put('st', st);
    await this.ctx.storage.setAlarm(st.stage === 'warn' ? warnAt : Math.max(overAt, now + 500));
    return reply({ ok: true, stage: st.stage });
  }

  async alarm() {
    const er = await this.ctx.storage.get('er');
    if (er) {
      await sendPush(er.sub, { title: er.title, body: er.body, tag: 'endshift' }, await this.keys(), SUBJECT);
      await this.ctx.storage.delete('er');
      return;
    }
    const rm = await this.ctx.storage.get('rm');
    if (rm) { // weekly "shift starts soon" reminder: send, then schedule the next one
      const status = await sendPush(rm.sub, { title: rm.title, body: rm.body, tag: 'remind' }, await this.keys(), SUBJECT);
      if (status === 404 || status === 410) { await this.ctx.storage.delete('rm'); return; }
      const at = nextReminder(Date.now() + 60000, rm.tz, rm.time, rm.days, rm.before);
      if (at > 0) await this.ctx.storage.setAlarm(at);
      return;
    }
    const st = await this.ctx.storage.get('st');
    if (!st) return;
    const keys = await this.keys();
    const warn = st.stage === 'warn';
    const status = await sendPush(st.sub, {
      title: warn ? st.texts.warnTitle : st.texts.overTitle,
      body: warn ? st.texts.warnBody : st.texts.overBody,
      tag: 'idle', over: !warn,
    }, keys, SUBJECT);
    if (status === 404 || status === 410) { await this.ctx.storage.delete('st'); return; } // unsubscribed
    if (warn) {
      st.stage = 'over';
      await this.ctx.storage.put('st', st);
      await this.ctx.storage.setAlarm(st.overAt);
    } else if (st.repeat && ++st.count < MAX_REPEATS && (!st.stopAt || Date.now() + 60000 < st.stopAt)) {
      await this.ctx.storage.put('st', st);
      await this.ctx.storage.setAlarm(Date.now() + 60000);
    } else {
      await this.ctx.storage.delete('st');
    }
  }
}
