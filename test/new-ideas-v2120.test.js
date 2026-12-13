// v2.12.0, the December 13 ideas: points and streaks, a chore's log, monthly chores that keep their day, away days
// (chores skip, bills by days at home), house details hidden from someone who moved out, repeating payments and money
// lent with a plan, money seen in the bank (payment_arrived) and the settle-up card. The real server, on a spare port.
// Run with: node --test test/new-ideas-v2120.test.js
'use strict';
process.env.TZ = 'America/Toronto';   // the server's days are Toronto days; so are this file's
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'server.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-v2120-'));
const pad = n => String(n).padStart(2, '0');
const NOW = new Date(), YM = `${NOW.getFullYear()}-${pad(NOW.getMonth() + 1)}`;
let PORT, proc, env, ana, ben, cy, dee, mia;
const GID = 'g_maple', G2 = 'g_lake';

const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const cli = (args, input = '', e = env) => { const r = spawnSync(process.execPath, [SERVER, ...args], { env: e, input, encoding: 'utf8' }); return (r.stdout || '') + (r.stderr || ''); };
const wait = ms => new Promise(r => setTimeout(r, ms));
// the server writes db.json a moment after a change that isn't money: look again until it is there
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; for (;;) { let v; try { v = fn(); } catch {} if (v || Date.now() > end) return v; await wait(100); } };
async function as(name) {
  let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const me = { get: url => call('GET', url), post: (url, body) => call('POST', url, body || {}), write: (...ops) => me.post('/api/write', { ops }), set: (p, data) => me.write({ op: 'set', path: p, data }),
    doc: async p => (await me.get('/api/doc?path=' + encodeURIComponent(p))).data };
  assert.equal((await me.post('/api/login', { name, password: name.toLowerCase() + '-password' })).status, 200);
  me.uid = (await me.get('/api/me')).data.uid;
  const key = /(hsk_\S+)/.exec(cli(['mcp-key', name]))[1];
  me.tool = async (tname, args) => {
    const r = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tname, arguments: args || {} } }) });
    const res = (await r.json()).result; return { bad: !!res.isError, text: res.content[0].text, data: res.structuredContent };

  };
  return me;
}
const db = () => JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'db.json'), 'utf8')).docs;
const member = (gid, p) => ({ op: 'set', path: `groups/${gid}/members/${p.uid}`, data: { kind: 'account', active: true } });
const day = k => { const x = new Date(); x.setDate(x.getDate() + k); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
const TODAY = day(0);
const ymAdd = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${pad(m)}`; };

before(async () => {
  PORT = await freePort();
  env = { ...process.env, TZ: 'America/Toronto', DATA_DIR: path.join(DIR, 'data'), PORT: String(PORT), HOST: '127.0.0.1', BACKUP_COPY_DIR: '', UPDATE_CHECK: 'off', RESEND_API_KEY: '',
    GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_URL: '', RATES_URL: 'http://127.0.0.1:9/none' };
  for (const name of ['Ana', 'Ben', 'Cy', 'Dee', 'Mia']) assert.match(cli(['add-user', name], name.toLowerCase() + '-password\n'), /Added/);
  proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
    const on = d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }; proc.stdout.on('data', on); proc.stderr.on('data', on); proc.on('exit', c => rej(new Error('server stopped early (' + c + '): ' + out))); });
  ana = await as('Ana'); ben = await as('Ben'); cy = await as('Cy'); dee = await as('Dee'); mia = await as('Mia');
  assert.equal((await ana.set('groups/' + GID, { name: 'Maple House', createdBy: ana.uid, createdAt: Date.now() })).status, 200);
  assert.equal((await ana.write(...[ana, ben, cy].map(p => member(GID, p)))).status, 200);
  assert.equal((await ana.set('groups/' + G2, { name: 'Lake Cottage', createdBy: ana.uid, createdAt: Date.now() })).status, 200);
  assert.equal((await ana.write(...[ana, ben, dee].map(p => member(G2, p)))).status, 200);
});
after(async () => {
  if (proc) { const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone; }
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('Done writes a line in the chore’s log under whoever pressed it, and a phone can’t write one itself', async () => {
  assert.equal((await ana.set('chores/clog', { groupId: GID, title: 'Trash', every: 7, order: [ana.uid, ben.uid], due: TODAY, turn: 0, createdAt: Date.now(), addedBy: ana.uid })).status, 200);
  assert.equal((await ana.write({ op: 'update', path: 'chores/clog', data: { turn: 1, due: day(7), lastBy: ben.uid, lastAt: Date.now(), log: [{ by: ben.uid, day: TODAY }, { by: ben.uid, day: TODAY }] } })).status, 200);
  const c = await until(() => db()['chores/clog']);
  assert.equal(c.log.length, 1, 'one line, from the server, not the two the phone sent');
  assert.deepEqual({ by: c.log[0].by, day: c.log[0].day, due: c.log[0].due }, { by: ana.uid, day: TODAY, due: TODAY });
  assert.equal(c.lastBy, ana.uid);
  // an edit that isn't Done adds nothing
  assert.equal((await ana.write({ op: 'update', path: 'chores/clog', data: { title: 'Take out the trash' } })).status, 200);
  assert.equal((await until(() => db()['chores/clog'].title === 'Take out the trash' && db()['chores/clog'])).log.length, 1);
});

test('my_points counts a chore done on its day, and hides itself when the person turned points off', async () => {
  const r = await ana.tool('my_points');
  assert.equal(r.bad, false, r.text);
  assert.equal(r.data.app, 'Split it'); assert.equal(r.data.hidden, false);
  assert.ok(r.data.week.points >= 15, 'the chore done on its day is worth 15: ' + JSON.stringify(r.data));
  assert.match(r.data.week.start, /^\d{4}-\d\d-\d\d$/); assert.equal(new Date(r.data.week.start + 'T12:00').getDay(), 1, 'weeks start on Monday');
  assert.deepEqual(r.data.streaks.map(x => [x.key, x.unit]), [['chores_on_time', 'week'], ['settled_by_5th', 'month']]);
  assert.ok(r.data.streaks[0].count >= 1);
  assert.match(r.data.summary, /^Split it: \d+ points? this week/);
  const pageView = await ana.get('/api/points'); assert.equal(pageView.status, 200); assert.equal(pageView.data.total, r.data.total);
  assert.equal((await ana.write({ op: 'set', path: 'people/' + ana.uid, data: { nickname: null, color: 1, points: false } })).status, 200);
  const off = await ana.tool('my_points');
  assert.equal(off.data.hidden, true); assert.match(off.text, /turned off/);
  assert.equal((await ana.write({ op: 'update', path: 'people/' + ana.uid, data: { points: true } })).status, 200);
});

test('points.js: bills typed in within 3 days, settling up within a week, months settled by the 5th', () => {
  const P = require('../points');
  const now = new Date('2026-12-20T15:00:00');
  const docs = {
    'expenses/r_b_2026-12': { kind: 'expense', groupId: 'g', recurringId: 'b', date: '2026-12-15', amount: 9000, paidBy: 'a', split: { a: 4500, b: 4500 }, people: ['a', 'b'],
      changes: [{ v: 1, what: 'added', by: 'a', at: new Date('2026-12-15T09:00').getTime() }, { v: 2, what: 'edited', by: 'b', at: new Date('2026-12-16T20:00').getTime(), diff: { amount: [0, 9000] } }] },
    'expenses/x1': { kind: 'expense', groupId: 'g', date: '2026-12-10', amount: 6000, paidBy: 'a', split: { a: 3000, b: 3000 }, people: ['a', 'b'] },
    'expenses/p1': { kind: 'payment', groupId: 'g', date: '2026-12-14', amount: 3000, from: 'b', to: 'a', people: ['b', 'a'] },
    'expenses/x2': { kind: 'expense', groupId: 'g', date: '2026-11-02', amount: 2000, paidBy: 'a', split: { a: 1000, b: 1000 }, people: ['a', 'b'] },
    'expenses/p2': { kind: 'payment', groupId: 'g', date: '2026-11-20', amount: 1000, from: 'b', to: 'a', people: ['b', 'a'] }
  };
  const ev = P.events(docs, 'b', now);
  assert.deepEqual(ev.map(x => [x.day, x.key, x.points]), [['2026-12-14', 'settle', 20], ['2026-12-16', 'bill', 10]], 'the November payment came 18 days late: no points');
  // b owed after the 5th of November (paid on the 20th), and owes $45 for the bill now: the 5th of December was clear
  assert.equal(P.settledStreak(docs, 'b', '2026-12-20'), 1);
  assert.equal(P.pointsFor(docs, 'b', now).total, 30);
});

test('a monthly chore keeps its day: the 31st goes to the 28th in February and back to the 31st in March', async () => {
  const y = new Date().getFullYear() + 1;
  assert.equal((await ana.set('chores/cmon', { groupId: GID, title: 'Clean the fridge', every: 30, day: 31, order: [ana.uid], due: `${y}-01-31`, turn: 0, createdAt: Date.now(), addedBy: ana.uid })).status, 200);
  for (const want of [`${y}-02-28`, `${y}-03-31`]) {
    // (a second call with the same words within 2 minutes is taken as a retry, so the group is named the second time)
    const r = await ana.tool('chore_done', want.endsWith('02-28') ? { chore: 'Clean the fridge' } : { chore: 'Clean the fridge', group: 'Maple House' }); assert.equal(r.bad, false, r.text);
    assert.equal((await until(() => db()['chores/cmon'].due === want && db()['chores/cmon']))?.due, want);
    await wait(50);
  }
});

test('whoever is away on the day a chore is due is skipped, and the next one home takes it', async () => {
  assert.equal((await ana.set('chores/caway', { groupId: GID, title: 'Bathroom', every: 7, order: [ben.uid, cy.uid, ana.uid], due: day(2), turn: 0, createdAt: Date.now(), addedBy: ana.uid })).status, 200);
  assert.equal((await ana.write({ op: 'update', path: `groups/${GID}/members/${ben.uid}`, data: { away: [{ from: day(1), to: day(5) }] } })).status, 200);
  const c = await until(() => db()['chores/caway'].turn === 1 && db()['chores/caway']);
  assert.equal(c?.turn, 1, 'Cy’s turn now'); assert.equal(c.skipped.who, ben.uid);
  assert.equal((await ana.write({ op: 'update', path: `groups/${GID}/members/${ben.uid}`, data: { away: [] } })).status, 200);
});

test('a bill shared by days at home charges someone away part of the month for the days they were there', async () => {
  const ym = TODAY.slice(0, 7), [y, m] = ym.split('-').map(Number), n = new Date(y, m, 0).getDate();
  assert.equal((await ana.write({ op: 'update', path: `groups/${G2}/members/${dee.uid}`, data: { away: [{ from: ym + '-01', to: ym + '-10' }] } })).status, 200);
  assert.equal((await ana.set('recurring/inet', { groupId: G2, title: 'Internet', amount: 9000, paidBy: ana.uid, category: 'internet', splitMode: 'equal', splitInput: { ids: [ana.uid, ben.uid, dee.uid] },
    day: 1, every: 'month', startMonth: ym, byDays: 'this', addedBy: ana.uid, createdAt: Date.now() })).status, 200);
  const e = await until(() => db()['expenses/r_inet_' + ym]);
  assert.ok(e, 'posted'); assert.equal(e.splitMode, 'shares');
  assert.deepEqual(e.byDays.days, { [ana.uid]: n, [ben.uid]: n, [dee.uid]: n - 10 });
  const tot = n + n + (n - 10);
  assert.equal(e.split[dee.uid], Math.round(9000 * (n - 10) / tot) + (e.split[dee.uid] - Math.round(9000 * (n - 10) / tot)), 'Dee pays for the days at home');
  assert.ok(Math.abs(e.split[dee.uid] - 9000 * (n - 10) / tot) <= 1);
  assert.equal(Object.values(e.split).reduce((t, c) => t + c, 0), 9000);
  // Dee wasn't away after all: this month's bill goes back to equal
  assert.equal((await ana.write({ op: 'update', path: `groups/${G2}/members/${dee.uid}`, data: { away: [] } })).status, 200);
  const back = await until(() => db()['expenses/r_inet_' + ym].splitMode === 'equal' && db()['expenses/r_inet_' + ym]);
  assert.deepEqual(back?.split && Object.values(back.split).sort(), [3000, 3000, 3000]);
});

test('house details are for the people still in the group', async () => {
  const house = { wifi: { name: 'MapleNet', pass: 'made-up-pass', open: false }, garbage: 'Tuesday' };
  assert.equal((await ana.write({ op: 'update', path: 'groups/' + GID, data: { house } })).status, 200);
  assert.deepEqual((await ben.doc('groups/' + GID)).data.house, house);
  assert.equal((await mia.write(member(G2, mia))).status, 403, 'someone outside can’t join by themselves');
  // Cy moves out: still sees the group, not its Wi-Fi password
  assert.equal((await cy.write({ op: 'update', path: `groups/${GID}/members/${cy.uid}`, data: { active: false, leftAt: Date.now() } })).status, 200);
  const seen = (await cy.doc('groups/' + GID)).data;
  assert.equal(seen.name, 'Maple House'); assert.equal(seen.house, undefined);
  const col = (await cy.get('/api/col?path=groups')).data.docs.find(d => d.id === GID);
  assert.equal(col.data.house, undefined);
  assert.equal((await cy.write({ op: 'update', path: 'groups/' + GID, data: { house: null } })).status, 403);
});

test('a repeating payment records itself each month waiting for a confirm, and money lent stops once paid back', async () => {
  const start = ymAdd(TODAY.slice(0, 7), -3);
  assert.equal((await ben.set('repeats/loan', { groupId: G2, title: 'Laptop loan', from: ben.uid, to: ana.uid, amount: 10000, day: 1, startMonth: start, total: 25000, addedBy: ben.uid, createdAt: Date.now() })).status, 200);
  const r = await until(() => db()['repeats/loan'].done && db()['repeats/loan']);
  assert.equal(r?.done, true);
  const posted = Object.entries(db()).filter(([k]) => k.startsWith('expenses/rp_loan_')).map(([, e]) => e).sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(posted.map(e => e.amount), [10000, 10000, 5000]);
  assert.ok(posted.every(e => e.confirmed === false && e.from === ben.uid && e.to === ana.uid && e.repeatId === 'loan'));
  assert.equal(posted[0].date, start + '-01');
  // the money rules apply
  assert.equal((await ben.set('repeats/bad', { groupId: G2, from: ben.uid, to: ben.uid, amount: 100, day: 1, startMonth: start, addedBy: ben.uid })).status, 422);
  assert.equal((await ben.set('repeats/bad', { groupId: G2, from: ben.uid, to: mia.uid, amount: 100, day: 1, startMonth: start, addedBy: ben.uid })).status, 422);
  assert.equal((await mia.get('/api/doc?path=repeats/loan')).status, 403, 'someone outside the group doesn’t see it');
});

test('payment_arrived: a bank line confirms a waiting payment, or records one from someone who owes, once per ref', async () => {
  // Dee owes Ana for groceries in Lake Cottage
  assert.equal((await ana.set('expenses/groc', { kind: 'expense', groupId: G2, title: 'Groceries', amount: 6000, paidBy: ana.uid, split: { [ana.uid]: 3000, [dee.uid]: 3000 }, people: [ana.uid, dee.uid], date: TODAY, createdAt: Date.now(), addedBy: ana.uid })).status, 200);
  const look = await ana.tool('payment_arrived', { from: 'INTERAC E-TRANSFER FROM DEE', amount: 30, date: TODAY, ref: 'tx_1', check: true });
  assert.equal(look.bad, false, look.text);
  assert.equal(look.data.match, 'owes'); assert.equal(look.data.person, 'Dee'); assert.equal(look.data.done, null); assert.equal(look.data.group, 'Lake Cottage');
  assert.ok(!Object.values(db()).some(e => e && e.bankRef === 'tx_1'), 'check changes nothing');
  const did = await ana.tool('payment_arrived', { from: 'INTERAC E-TRANSFER FROM DEE', amount: 30, date: TODAY, ref: 'tx_1' });
  assert.equal(did.data.done, 'recorded'); assert.match(did.text, /^Recorded: Dee paid you \$30\.00 for "Lake Cottage"\./);
  const again = await ana.tool('payment_arrived', { from: 'dee', amount: 30, ref: 'tx_1' });
  assert.equal(again.data.done, 'already'); assert.equal(again.data.already, true);
  // Ben recorded paying Ana $45: the bank line confirms it
  assert.equal((await ben.set('expenses/bpay', { kind: 'payment', groupId: G2, from: ben.uid, to: ana.uid, amount: 4500, date: TODAY, confirmed: false, people: [ben.uid, ana.uid], createdAt: Date.now(), addedBy: ben.uid })).status, 200);
  const w = await ana.tool('payment_arrived', { from: 'Autodeposit: BEN', amount: 45, ref: 'tx_2', check: true });
  assert.equal(w.data.match, 'waiting');
  assert.equal((await ana.tool('payment_arrived', { from: 'Autodeposit: BEN', amount: 45, ref: 'tx_2' })).data.done, 'confirmed');
  assert.equal((await until(() => db()['expenses/bpay'].confirmed === true && db()['expenses/bpay']))?.bankRef, 'tx_2');
  // nobody fits, or they owe nothing
  const none = await ana.tool('payment_arrived', { from: 'E-TRANSFER FROM ZED QUINN', amount: 10, ref: 'tx_3' });
  assert.equal(none.data.match, 'none'); assert.equal(none.data.done, 'none');
  assert.equal((await ana.tool('payment_arrived', { from: 'INTERAC', amount: 10 })).bad, true);
});

test('settle_up_plan carries the plan as data and points to the settle-up card, which the server serves', async () => {
  const call = async (method, params) => (await (await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + /(hsk_\S+)/.exec(cli(['mcp-key', 'Ana']))[1] },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
  const t = (await call('tools/list', {})).tools.find(x => x.name === 'settle_up_plan');
  assert.equal(t._meta.ui.resourceUri, 'ui://split-it/settle-up.html');
  const res = await call('resources/read', { uri: t._meta.ui.resourceUri });
  assert.equal(res.contents[0].mimeType, 'text/html;profile=mcp-app'); assert.match(res.contents[0].text, /ui\/initialize/);
  assert.ok((await call('resources/list', {})).resources.some(r => r.uri === t._meta.ui.resourceUri));
  assert.equal((await ana.write({ op: 'set', path: 'expenses/pz', data: { kind: 'expense', groupId: GID, title: 'Pizza', amount: 3000, paidBy: ana.uid, split: { [ana.uid]: 1500, [ben.uid]: 1500 }, people: [ana.uid, ben.uid], date: TODAY, createdAt: Date.now(), addedBy: ana.uid } })).status, 200);
  const r = await ana.tool('settle_up_plan', { group: 'Maple House' });
  assert.equal(r.data.group, 'Maple House');
  assert.ok(r.data.plan.some(p => p.from === 'Ben' && p.paysYou && p.amountCents > 0), JSON.stringify(r.data));
});
