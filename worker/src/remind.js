// Next "shift starts soon" reminder in the user's time zone (same rule as Calc.nextReminder on Android).
function parts(t, tz) {
  const p = {};
  new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' })
    .formatToParts(new Date(t)).forEach((x) => { p[x.type] = x.value; });
  return p;
}
// UTC ms of a wall-clock time in tz (handles DST by correcting twice)
function zonedToUtc(y, mo, d, h, mi, tz) {
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const p = parts(guess, tz);
    const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += Date.UTC(y, mo - 1, d, h, mi) - wall;
  }
  return guess;
}
const DOW = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

export function nextReminder(now, tz, time, days, before) {
  const m = /^(\d{1,2})[:.](\d{2})/.exec(String(time || ''));
  if (!m || !/^[01]{7}$/.test(String(days || ''))) return -1;
  const h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) return -1;
  for (let d = 0; d <= 8; d++) {
    const p = parts(now + d * 86400000, tz);
    const at = zonedToUtc(+p.year, +p.month, +p.day, h, mi, tz) - before * 60000;
    if (days[DOW[p.weekday]] === '1' && at > now + 5000) return at;
  }
  return -1;
}
