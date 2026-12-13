// points.js: points and streaks in Split it. Plain numbers, worked out from what Split it already knows.
// Nothing is judged by AI and nothing is stored: every answer is counted again from the records.
//
//   Points:  a chore done (10, or 15 when done by its day), a bill amount typed in within 3 days of the bill (10),
//            settling up within a week of starting to owe (20).
//   Streaks: weeks in a row with every chore of yours done by its day; months in a row with nothing owed on the 5th.
//
// Each app counts its own points. Home it shows the total of all four from each app's my_points tool.
// A person can hide their points (people/{uid}.points === false). Housemates see each other's chore points only when
// the group turns that on (groups/{gid}.showPoints); that view is counted on the page from the chores' log.
'use strict';

const PTS = { chore: 10, choreOnTime: 5, bill: 10, settle: 20 };
const BILL_DAYS = 3, SETTLE_DAYS = 7, SQUARE = 100;   // within a dollar counts as square

const pad = n => String(n).padStart(2, '0');
const dayOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return dayOf(d); };
const between = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
const monday = s => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayOf(d); };
const nextYm = ym => { let [y, m] = ym.split('-').map(Number); m++; if (m > 12) { m = 1; y++; } return y + '-' + pad(m); };
const prevYm = ym => { let [y, m] = ym.split('-').map(Number); m--; if (!m) { m = 12; y--; } return y + '-' + pad(m); };
const segs = p => String(p || '').split('/').filter(Boolean);

// docs: the whole store (db.docs). Returns every point event for uid, oldest first: { day, points, what, key }
function events(docs, uid, now = new Date()) {
  const out = [], today = dayOf(now);
  // chores: the server writes a line in the chore's log each time Done is pressed, naming who pressed it
  for (const [k, c] of Object.entries(docs)) {
    const s = segs(k);
    if (s[0] !== 'chores' || s.length !== 2 || !c || !Array.isArray(c.log)) continue;
    for (const l of c.log) {
      if (!l || l.by !== uid || typeof l.day !== 'string') continue;
      const onTime = !l.due || l.day <= l.due;
      out.push({ day: l.day, points: PTS.chore + (onTime ? PTS.choreOnTime : 0), what: onTime ? 'chore on time' : 'chore', key: 'chore', title: String(c.title || 'Chore') });
    }
  }
  // bills that change each time: typing in the amount within 3 days of the bill's date
  for (const [k, e] of Object.entries(docs)) {
    const s = segs(k);
    if (s[0] !== 'expenses' || s.length !== 2 || !e || e.deletedAt || !e.recurringId || !e.date || !e.amount) continue;
    const fill = (e.changes || []).find(l => l && l.by === uid && l.what === 'edited' && l.diff && l.diff.amount && !l.diff.amount[0] && l.diff.amount[1]);
    if (!fill) continue;
    const day = dayOf(new Date(fill.at));
    if (between(e.date, day) <= BILL_DAYS) out.push({ day, points: PTS.bill, what: 'bill typed in', key: 'bill', title: String(e.title || 'Bill') });
  }
  // settling up: a payment of yours that brings what you owe back to square, within a week of starting to owe
  for (const ev of settleEvents(docs, uid, today)) out.push(ev);
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

// Every entry uid is in, with the place its balance is kept: a group, or one person outside groups.
function myEntries(docs, uid) {
  const list = [];
  for (const [k, e] of Object.entries(docs)) {
    const s = segs(k);
    const shared = s[0] === 'expenses' && s.length === 2, priv = s[0] === 'data' && s[2] === uid && s[4] === 'entries' && s.length === 6;
    if ((!shared && !priv) || !e || e.deletedAt || e.status === 'needs_amount' || !e.date) continue;
    if (e.kind === 'payment' ? e.from !== uid && e.to !== uid : e.paidBy !== uid && !Object.prototype.hasOwnProperty.call(e.split || {}, uid)) continue;
    if (priv && e.carried) continue;
    const other = e.kind === 'payment' ? (e.from === uid ? e.to : e.from) : null;
    if (shared && e.groupId) list.push({ e, ctx: 'g:' + e.groupId });
    else if (e.kind === 'payment') list.push({ e, ctx: 'p:' + other });
    else if (e.paidBy === uid) for (const id of Object.keys(e.split || {})) { if (id !== uid) list.push({ e, ctx: 'p:' + id, only: id }); }
    else list.push({ e, ctx: 'p:' + e.paidBy });
  }
  return list.sort((a, b) => a.e.date.localeCompare(b.e.date) || (a.e.createdAt || 0) - (b.e.createdAt || 0));
}
// What uid's balance in one place moves by for one entry: + they are owed more, - they owe more
function delta(x, uid) {
  const e = x.e;
  if (e.kind === 'payment') { if (e.confirmed === false) return 0; return e.from === uid ? e.amount : -e.amount; }
  const share = (e.split || {})[uid] || 0;
  if (x.only) return (e.split || {})[x.only] || 0;   // I paid, one friend outside a group: their share
  if (x.ctx.startsWith('p:')) return -share;           // a friend paid: my share
  return (e.paidBy === uid ? e.amount : 0) - share;    // in a group: my net
}
function settleEvents(docs, uid, today) {
  const bal = {}, since = {}, out = [];
  for (const x of myEntries(docs, uid)) {
    if (x.e.date > today) continue;
    const was = bal[x.ctx] || 0, now = was + delta(x, uid);
    bal[x.ctx] = now;
    if (now < -SQUARE && was >= -SQUARE) since[x.ctx] = x.e.date;
    if (was < -SQUARE && now >= -SQUARE) {
      if (x.e.kind === 'payment' && x.e.from === uid && since[x.ctx] && between(since[x.ctx], x.e.date) <= SETTLE_DAYS)
        out.push({ day: x.e.date, points: PTS.settle, what: 'settled up within a week', key: 'settle' });
      delete since[x.ctx];
    }
  }
  return out;
}

// Weeks in a row (Monday to Sunday) where every chore that was yours that week was done by its day.
// A week with no chore of yours neither counts nor breaks it. This week counts once a chore of yours is done in it.
function choreStreak(docs, uid, today) {
  const weeks = {};   // monday -> { done, late }
  const mark = (due, late) => { if (!due || due > today) return; const w = monday(due); weeks[w] = weeks[w] || { done: 0, late: 0 }; if (late) weeks[w].late++; else weeks[w].done++; };
  for (const [k, c] of Object.entries(docs)) {
    const s = segs(k);
    if (s[0] !== 'chores' || s.length !== 2 || !c) continue;
    for (const l of Array.isArray(c.log) ? c.log : []) if (l && l.by === uid && l.due) mark(l.due, l.day > l.due);
    const who = (c.order || [])[(c.turn || 0) % Math.max(1, (c.order || []).length)];
    if (who === uid && c.due && c.due < today) mark(c.due, true);   // still waiting after its day
  }
  let n = 0, w = monday(today);
  for (let i = 0; i < 104; i++, w = addDays(w, -7)) {
    const x = weeks[w];
    if (!x) continue;
    if (x.late) break;   // a chore left past its day ends the streak
    n++;
  }
  return n;
}
// Months in a row where you owed nobody at the end of the 5th (rent and bills posted on the 1st, paid by the 5th).
function settledStreak(docs, uid, today) {
  const list = myEntries(docs, uid); if (!list.length) return 0;
  const first = list[0].e.date.slice(0, 7);
  let ym = today.slice(8) >= '05' ? today.slice(0, 7) : prevYm(today.slice(0, 7)), n = 0;
  while (ym >= first) {
    const cut = ym + '-05', bal = {};
    for (const x of list) { if (x.e.date > cut) break; bal[x.ctx] = (bal[x.ctx] || 0) + delta(x, uid); }
    if (Object.values(bal).some(v => v < -SQUARE)) break;
    n++; ym = prevYm(ym);
    if (n > 120) break;
  }
  return n;
}

function pointsFor(docs, uid, now = new Date()) {
  const today = dayOf(now), week = monday(today), ym = today.slice(0, 7);
  const ev = events(docs, uid, now);
  const sum = l => l.reduce((t, x) => t + x.points, 0);
  const total = sum(ev), weekPts = sum(ev.filter(x => x.day >= week && x.day <= today)), monthPts = sum(ev.filter(x => x.day.startsWith(ym)));
  const chores = choreStreak(docs, uid, today), settled = settledStreak(docs, uid, today);
  const streaks = [
    { key: 'chores_on_time', name: 'Weeks with every chore done on its day', count: chores, unit: 'week' },
    { key: 'settled_by_5th', name: 'Months with nothing owed on the 5th', count: settled, unit: 'month' }
  ];
  const hidden = (docs['people/' + uid] || {}).points === false;
  const words = [`${weekPts} ${weekPts === 1 ? 'point' : 'points'} this week`];
  if (chores >= 2) words.push(`${chores}-week streak of chores done on their day`);
  if (settled >= 2) words.push(`${settled} months in a row with nothing owed on the 5th`);
  const summary = `Split it: ${words.join(', ')}.${total ? ` ${total} in all.` : ''}`;
  return { summary, app: 'Split it', hidden, week: { start: week, points: weekPts }, month: { start: ym + '-01', points: monthPts }, total, streaks,
    recent: ev.slice(-10).reverse().map(x => ({ day: x.day, points: x.points, what: x.what, ...(x.title ? { title: x.title } : {}) })) };
}

module.exports = { pointsFor, events, choreStreak, settledStreak, PTS, monday, nextYm };
