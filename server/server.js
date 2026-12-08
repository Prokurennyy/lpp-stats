/* LPP Stats server (loaded by the Apps Script loader) */
var SHEET = 'Смены';
var USERS = 'Пользователи';
var TESTERS = ['prokurennyy'];
var UHEAD = ['device', 'Ник', 'Команда', 'Платформа', 'Версия', 'Первый вход', 'Последний вход'];
var HEAD = ['id', 'Команда', 'Ник', 'Дата', 'Начало', 'Конец', 'Часы', 'Пики', 'Норма', '% нормы', 'Темп/ч', 'Смена', 'Идёт', 'Обновлено', 'start_ms'];

function book_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SHEET_ID');
  if (id) {
    try { return SpreadsheetApp.openById(id); } catch (e) {  }
  }
  var ss = SpreadsheetApp.create('LPP Stats — рейтинг');
  props.setProperty('SHEET_ID', ss.getId());
  return ss;
}

function setup() {
  var ss = book_();
  sheet_();
  Logger.log('Таблица: ' + ss.getUrl());
}

function sheet_() {
  var ss = book_();
  var sh = ss.getSheetByName(SHEET);
  if (!sh) {
    sh = ss.insertSheet(SHEET);
    sh.appendRow(HEAD);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEAD.length).setFontWeight('bold');
    sh.hideColumns(1);
    sh.hideColumns(HEAD.length);
    ss.getSheets().forEach(function (x) { if (x.getName() !== SHEET && x.getLastRow() === 0) ss.deleteSheet(x); });
  }
  return sh;
}

function users_() {
  var ss = book_();
  var sh = ss.getSheetByName(USERS);
  if (!sh) {
    sh = ss.insertSheet(USERS);
    sh.appendRow(UHEAD);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, UHEAD.length).setFontWeight('bold');
    sh.hideColumns(1);
  }
  return sh;
}

function register_(d) {
  var nick = clean_(d.nick, 24).trim();
  var device = String(d.device || '').substring(0, 40);
  if (!nick || !device) return json_({ ok: false, error: 'nick/device required' });
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = users_();
    var found = sh.getRange('A:A').createTextFinder(device).matchEntireCell(true).findNext();
    var now = new Date();
    if (found) {
      var r = found.getRow();
      sh.getRange(r, 2, 1, 4).setValues([[nick, clean_(d.team, 30), String(d.platform || '').substring(0, 10), String(d.version || '').substring(0, 10)]]);
      sh.getRange(r, 7).setValue(now);
    } else {
      sh.appendRow([device, nick, clean_(d.team, 30), String(d.platform || '').substring(0, 10), String(d.version || '').substring(0, 10), now, now]);
    }
  } finally {
    lock.releaseLock();
  }
  return json_({ ok: true });
}

function delete_(d) {
  var id = String(d.id || '').substring(0, 40);
  if (!id) return json_({ ok: false, error: 'id required' });
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = sheet_();
    var found = sh.getRange('A:A').createTextFinder(id).matchEntireCell(true).findNext();
    if (found && found.getRow() > 1) sh.deleteRow(found.getRow());
  } finally {
    lock.releaseLock();
  }
  return json_({ ok: true });
}

function migrate_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('mig_purge_prokurennyy_v1')) return;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (props.getProperty('mig_purge_prokurennyy_v1')) return;
    var sh = sheet_();
    var v = sh.getDataRange().getValues();
    for (var i = v.length - 1; i >= 1; i--) {
      if (String(v[i][2]).toLowerCase() === 'prokurennyy') sh.deleteRow(i + 1);
    }
    props.setProperty('mig_purge_prokurennyy_v1', new Date().toISOString());
  } finally {
    lock.releaseLock();
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function clean_(s, max) {
  return String(s == null ? '' : s).replace(/[=+\-@]/, function (c, i) { return i === 0 ? "'" + c : c; }).substring(0, max);
}

function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    if (d.key !== KEY) return json_({ ok: false, error: 'bad key' });
    migrate_();
    if (d.action === 'register') return register_(d);
    if (d.action === 'delete') return delete_(d);
    if (d.action !== 'submit') return json_({ ok: false, error: 'unknown action' });
    var nick = clean_(d.nick, 24).trim();
    var id = String(d.id || '').substring(0, 40);
    if (!nick || !id) return json_({ ok: false, error: 'nick/id required' });
    var hours = Math.max(0, Math.min(24, Number(d.hours) || 0));
    var picks = Math.max(0, Math.min(5000, Math.round(Number(d.picks) || 0)));
    var norm = Math.max(0, Math.round(Number(d.norm) || 0));
    var start = Number(d.start) || Date.now();
    var end = Number(d.end) || 0;
    var tz = Session.getScriptTimeZone();
    var kinds = ['Утро', 'День', 'Ночь'];
    var row = [
      id, clean_(d.team, 30), nick, String(d.date || ''),
      Utilities.formatDate(new Date(start), tz, 'HH:mm'),
      end ? Utilities.formatDate(new Date(end), tz, 'HH:mm') : '',
      hours, picks, norm,
      norm > 0 ? Math.round(100 * picks / norm) : '',
      hours > 0 ? Math.round(10 * picks / hours) / 10 : '',
      kinds[d.kind] || '', d.live ? 'да' : '',
      new Date(), start
    ];
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var sh = sheet_();
      var found = sh.getRange('A:A').createTextFinder(id).matchEntireCell(true).findNext();
      if (found) sh.getRange(found.getRow(), 1, 1, row.length).setValues([row]);
      else sh.appendRow(row);
    } finally {
      lock.releaseLock();
    }
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p.action !== 'top') return json_({ ok: true, app: 'LPP Stats' });
    if (p.key !== KEY) return json_({ ok: false, error: 'bad key' });
    migrate_();
    var team = String(p.team || '');
    var now = new Date();
    var from;
    if (p.period === 'week') {
      var w = new Date(now); w.setHours(0, 0, 0, 0);
      w.setDate(w.getDate() - ((w.getDay() + 6) % 7));
      from = w.getTime();
    } else if (p.period === 'month') {
      from = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    } else {
      from = now.getTime() - 20 * 3600 * 1000;
    }
    var data = sheet_().getDataRange().getValues();
    var agg = {}, known = {};
    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      if (String(r[1]) !== team) continue;
      var key = String(r[2]).toLowerCase();
      if (!key) continue;
      known[key] = String(r[2]);
      if (Number(r[14]) < from) continue;
      var a = agg[key] || (agg[key] = { nick: String(r[2]), picks: 0, hours: 0, norm: 0, shifts: 0, live: false });
      a.picks += Number(r[7]) || 0;
      a.hours += Number(r[6]) || 0;
      a.norm += Number(r[8]) || 0;
      a.shifts += 1;
      if (r[12]) a.live = true;
    }
    var ud = users_().getDataRange().getValues();
    for (var u = 1; u < ud.length; u++) {
      if (String(ud[u][2]) !== team) continue;
      var uk = String(ud[u][1]).toLowerCase();
      if (uk) known[uk] = String(ud[u][1]);
    }
    for (var kk in known) {
      if (!agg[kk]) agg[kk] = { nick: known[kk], picks: 0, hours: 0, norm: 0, shifts: 0, live: false };
    }
    var rows = [];
    for (var k in agg) {
      var x = agg[k];
      x.rate = x.hours >= 0.25 ? Math.round(10 * x.picks / x.hours) / 10 : 0;
      x.pct = x.norm > 0 ? Math.round(100 * x.picks / x.norm) : 0;
      x.hours = Math.round(x.hours * 10) / 10;
      if (TESTERS.indexOf(x.nick.toLowerCase()) >= 0) x.tag = 'tester';
      rows.push(x);
    }
    rows.sort(function (a, b) {
      return (b.hours >= 1) - (a.hours >= 1) || b.rate - a.rate || b.picks - a.picks || a.nick.localeCompare(b.nick);
    });
    return json_({ ok: true, users: rows.length, rows: rows.slice(0, 200) });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}
