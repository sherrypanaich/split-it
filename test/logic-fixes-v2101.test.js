// Wrong answers in everyday use: a bill that kept charging someone who moved out, a month statement that left out
// one-on-ones with friends who aren't on the app, a "To split" charge that came back when that friend joined, a payment
// from a housemate who moved out, and a bill amount typed in for the wrong date. The real server, on a spare port.
// Run with: node --test test/logic-fixes-v2101.test.js
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'server.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-v2101-'));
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
const leave = (p, gid) => p.write({ op: 'update', path: `groups/${gid}/members/${p.uid}`, data: { active: false, leftAt: Date.now() } });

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

test('rent split by exact amounts stops charging the housemate who moved out, and waits with the reason', async () => {
  const exact = { [ana.uid]: 90000, [ben.uid]: 75000, [cy.uid]: 65000 };
  // set up paused, so nothing is posted until it is turned on below
  assert.equal((await ana.set('recurring/rent', { groupId: GID, title: 'Rent', amount: 230000, paidBy: ana.uid, category: 'rent', splitMode: 'exact', splitInput: { exact },
    day: 1, every: 'month', month: NOW.getMonth() + 1, startMonth: YM, lastPosted: null, paused: true, addedBy: ana.uid })).status, 200);
  assert.equal((await leave(cy, GID)).status, 200);
  const r = await until(() => db()['recurring/rent'].takeover && db()['recurring/rent']); assert.equal(r.takeover?.who, cy.uid, 'the bill waits for the group to pick who takes over');
  // what the app sends when Ana takes over (an exact split is left as it was), and then turns the bill back on
  assert.equal((await ana.write({ op: 'update', path: 'recurring/rent', data: { splitMode: 'exact', splitInput: r.splitInput, takeover: null, paused: false, editedBy: ana.uid } })).status, 200);
  const now = await until(() => db()['recurring/rent'].pausedWhy && db()['recurring/rent']);
  assert.equal(db()['expenses/r_rent_' + YM], undefined, 'Cy was not charged this month’s rent');
  assert.equal(now.paused, true); assert.match(now.pausedWhy, /^Cy left the group but is still on it\./);
  // fixed in the app: Cy's room is split between the other two, and the rent goes out again
  assert.equal((await ana.write({ op: 'update', path: 'recurring/rent', data: { splitInput: { exact: { [ana.uid]: 125000, [ben.uid]: 105000 } }, paused: false, pausedWhy: null } })).status, 200);
  const e = await until(() => db()['expenses/r_rent_' + YM]);
  assert.ok(e, 'posted once the split is fixed'); assert.deepEqual(e.split, { [ana.uid]: 125000, [ben.uid]: 105000 });
});

test('a bill whose hand-over was still open when a second housemate left does not charge the second one', async () => {
  assert.equal((await ana.set('recurring/net', { groupId: G2, title: 'Internet', amount: 9000, paidBy: ana.uid, category: 'internet', splitMode: 'equal', splitInput: { ids: [ana.uid, ben.uid, dee.uid] },
    day: 1, every: 'month', month: NOW.getMonth() + 1, startMonth: YM, lastPosted: null, paused: true, addedBy: ana.uid })).status, 200);
  assert.equal((await leave(dee, G2)).status, 200);
  assert.equal((await until(() => db()['recurring/net'].takeover))?.who, dee.uid);
  assert.equal((await leave(ben, G2)).status, 200);   // the bill is already waiting on Dee's hand-over, so Ben's leaving isn't noted on it
  await wait(200);
  // the group splits Dee's part between the rest (Ben is still on the list) and turns it on
  assert.equal((await ana.write({ op: 'update', path: 'recurring/net', data: { splitInput: { ids: [ana.uid, ben.uid] }, takeover: null, paused: false } })).status, 200);
  const net = await until(() => db()['recurring/net'].pausedWhy && db()['recurring/net']);
  assert.equal(db()['expenses/r_net_' + YM], undefined, 'Ben, who left, was not charged');
  assert.match(net.pausedWhy, /^Ben left the group but is still on it\./);
});

test('the month statement counts one-on-ones with a friend who isn’t on the app', async () => {
  assert.equal((await ana.set(`data/users/${ana.uid}/root/friends/f_jo`, { kind: 'contact', name: 'Jo Park', addedAt: Date.now() })).status, 200);
  const add = await ana.tool('add_expense', { title: 'Dinner', amount: 60, with_person: 'Jo Park' });
  assert.ok(!add.bad, add.text);
  const r = await ana.tool('month_statement', { month: 'this month' });
  assert.ok(!r.bad, r.text);
  assert.doesNotMatch(r.text, /Nothing was spent that month/);
  assert.match(r.text, /"Outside groups": together you spent \$60\.00 across 1 expense\. Your share \$30\.00, you paid \$60\.00\./);
  const out = r.data.groups.find(g => g.name === 'Outside groups');
  assert.equal(out.total, 60); assert.equal(out.yourShare, 30); assert.equal(out.youPaid, 60);
  assert.match(r.text, /Owed to you: .*Jo Park \$30\.00/);
});

test('the message on the 1st names a housemate who isn’t on the app, and counts private one-on-ones', () => {
  // the server's own functions, on a small house of their own
  const UNIT = path.join(DIR, 'unit'), uenv = { ...env, DATA_DIR: UNIT };
  for (const name of ['Sherry', 'Raj']) assert.match(cli(['add-user', name], name.toLowerCase() + '-password\n', uenv), /Added/);
  const U = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(UNIT, 'users.json'), 'utf8')).users).map(([id, u]) => [u.name, id]));
  const last = new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1), LYM = `${last.getFullYear()}-${pad(last.getMonth() + 1)}`, at = new Date(last.getFullYear(), last.getMonth(), 10, 12).getTime();
  const docs = {
    'groups/g_h': { name: 'Dundas House', createdBy: U.Sherry, createdAt: at },
    [`groups/g_h/members/${U.Sherry}`]: { kind: 'account', active: true },
    [`groups/g_h/members/${U.Raj}`]: { kind: 'account', active: true },
    'groups/g_h/members/g_lou': { kind: 'guest', name: 'Lou', active: true, addedBy: U.Sherry },
    'expenses/e_hydro': { kind: 'expense', title: 'Hydro', amount: 9000, paidBy: 'g_lou', split: { [U.Sherry]: 3000, [U.Raj]: 3000, g_lou: 3000 }, splitMode: 'exact', people: [U.Sherry, U.Raj, 'g_lou'],
      groupId: 'g_h', date: `${LYM}-12`, createdAt: at, addedBy: U.Sherry, v: 1, changes: [{ v: 1, at, by: U.Sherry, what: 'added' }] },
    [`data/users/${U.Sherry}/root/friends/f_kim`]: { kind: 'contact', name: 'Kim' },
    [`data/users/${U.Sherry}/root/entries/p_show`]: { kind: 'expense', title: 'Show', amount: 5000, paidBy: U.Sherry, split: { [U.Sherry]: 2500, f_kim: 2500 }, splitMode: 'equal',
      people: [U.Sherry, 'f_kim'], friendId: 'f_kim', date: `${LYM}-20`, createdAt: at, addedBy: U.Sherry },
  };
  fs.writeFileSync(path.join(UNIT, 'db.json'), JSON.stringify({ docs }));
  const was = process.env.DATA_DIR; process.env.DATA_DIR = UNIT;
  let S; try { S = require('../server.js'); } finally { process.env.DATA_DIR = was; }
  const d = S.statementFor(U.Sherry, LYM);
  const out = d.parts.find(x => x.name === 'Outside groups');
  assert.ok(out, 'the private one-on-one is in the statement'); assert.equal(out.total, 5000); assert.equal(out.share, 2500);
  assert.equal(d.share, 5500, 'her share across the house and the one-on-one');
  assert.deepEqual(d.owed, [{ id: 'f_kim', amount: 2500 }], 'Kim owes her, from the private one-on-one');
  const m = S.statementMessage(U.Sherry, new Date(NOW.getFullYear(), NOW.getMonth(), 1, 10));
  assert.match(m.body, /You owe Lou \$30\.00\./, m.body);
  assert.doesNotMatch(m.body, /Someone/);
});

test('a "To split" charge shared with a friend stays shared when that friend joins and takes over the history', async () => {
  assert.equal((await ana.set(`data/users/${ana.uid}/root/friends/f_mia`, { kind: 'contact', name: 'Mia Chen', addedAt: Date.now() })).status, 200);
  assert.ok(!(await ana.tool('inbox_add', { title: 'Concert tickets', amount: 120, ref: 'tx_concert', from: 'Budget it' })).bad);
  const s = await ana.tool('split_inbox_item', { item: 'Concert tickets', with_person: 'Mia Chen' });
  assert.ok(!s.bad, s.text);
  const before = (await ana.tool('inbox_status', { refs: ['tx_concert'] })).data.items[0];
  assert.equal(before.state, 'split'); assert.equal(before.yourShareCents, 6000);
  const c = await ana.post('/api/claims', { contact: 'f_mia', to: mia.uid });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal((await mia.post('/api/claims/answer', { id: c.data.id, yes: true })).status, 200);
  const now = (await ana.tool('inbox_status', { refs: ['tx_concert'] })).data.items[0];
  assert.equal(now.state, 'split', 'still split: Budget it keeps counting only her share');
  assert.equal(now.totalCents, 12000); assert.equal(now.yourShareCents, 6000); assert.equal(now.friend, 'Mia');
  assert.match((await ana.tool('list_split_inbox')).text, /Nothing is waiting to be split/);
  // undone: back to the private copy, and still split
  assert.equal((await ana.post('/api/claims/undo', { id: c.data.id })).status, 200);
  const undone = (await ana.tool('inbox_status', { refs: ['tx_concert'] })).data.items[0];
  assert.equal(undone.state, 'split'); assert.equal(undone.friend, 'Mia Chen');
});

test('a payment from a housemate who moved out can be recorded in the group, where the plan says they owe', async () => {
  // Cy left Maple House in the first test, still owing for the hydro from before
  assert.equal((await ana.set('expenses/e_old_hydro', { kind: 'expense', title: 'Hydro', amount: 9000, paidBy: ana.uid, split: { [ana.uid]: 3000, [ben.uid]: 3000, [cy.uid]: 3000 },
    splitMode: 'exact', people: [ana.uid, ben.uid, cy.uid], groupId: GID, date: `${YM}-01`, createdAt: Date.now(), addedBy: ana.uid })).status, 200);
  assert.match((await ana.tool('settle_up_plan', { group: 'Maple House' })).text, /Cy pays you \$30\.00/);
  const r = await ana.tool('record_payment', { from: 'Cy', to: 'me', amount: 30, group: 'Maple House' });
  assert.ok(!r.bad, r.text); assert.match(r.text, /Recorded: Cy paid you \$30\.00 for "Maple House"\. You and Cy are square now\./);
  assert.doesNotMatch((await ana.tool('settle_up_plan', { group: 'Maple House' })).text, /Cy/);
  // someone who has left still can't be put on a new expense
  assert.match((await ana.tool('add_expense', { title: 'Milk', amount: 5, group: 'Maple House', split_between: ['me', 'Cy'] })).text, /No one called "Cy" here/);
});

test('a bill amount goes on the date asked for, never on a date that only starts the same way', async () => {
  // two waiting weeks of a veg box in one month, and hydro for October to December
  assert.equal((await ana.set('recurring/veg', { groupId: GID, title: 'Veg box', amount: 0, variable: true, paidBy: ana.uid, category: 'groceries', splitMode: 'equal', splitInput: { ids: [ana.uid, ben.uid] },
    every: 'week', startDate: '2026-11-03', paused: true, addedBy: ana.uid })).status, 200);
  assert.equal((await ana.set('recurring/hyd', { groupId: GID, title: 'Hydro bill', amount: 0, variable: true, paidBy: ana.uid, category: 'utilities', splitMode: 'equal', splitInput: { ids: [ana.uid, ben.uid] },
    every: 'month', day: 5, startMonth: '2026-10', paused: true, addedBy: ana.uid })).status, 200);
  const waiting = (rid, date, title) => ({ op: 'set', path: `expenses/r_${rid}_${date}`, data: { kind: 'expense', groupId: GID, title, paidBy: ana.uid, category: 'other', date,
    splitMode: 'equal', splitInput: { ids: [ana.uid, ben.uid] }, recurringId: rid, amount: 0, split: {}, people: [ana.uid], status: 'needs_amount', createdAt: Date.now() } });
  assert.equal((await ana.write(waiting('veg', '2026-11-03', 'Veg box'), waiting('veg', '2026-11-10', 'Veg box'),
    waiting('hyd', '2026-10-05', 'Hydro bill'), waiting('hyd', '2026-11-05', 'Hydro bill'), waiting('hyd', '2026-12-05', 'Hydro bill'))).status, 200);
  let r = await ana.tool('fill_bill_amount', { bill: 'Veg box', amount: 30, period: '2026-11' });
  assert.ok(r.bad); assert.match(r.text, /waiting for an amount for 2 dates in 2026-11: 2026-11-03, 2026-11-10\. Say which one with period \(YYYY-MM-DD\)/);
  assert.equal(db()['expenses/r_veg_2026-11-03'].status, 'needs_amount', 'nothing was filled');
  r = await ana.tool('fill_bill_amount', { bill: 'Veg box', amount: 30, period: '2026-11-10' });
  assert.ok(!r.bad, r.text); assert.equal(db()['expenses/r_veg_2026-11-10'].amount, 3000);
  r = await ana.tool('fill_bill_amount', { bill: 'Hydro bill', amount: 70, period: '2026-1' });
  assert.ok(r.bad); assert.match(r.text, /No "Hydro bill" bill for 2026-1 is waiting/);
  assert.equal(db()['expenses/r_hyd_2026-10-05'].status, 'needs_amount', 'October was not filled by mistake');
  r = await ana.tool('fill_bill_amount', { bill: 'Hydro bill', amount: 70, period: '2026-11' });
  assert.ok(!r.bad, r.text); assert.equal(db()['expenses/r_hyd_2026-11-05'].amount, 7000);
});

test('money_record for one friend lists that friend only, not everyone whose name holds the letters', async () => {
  assert.equal((await ana.set(`data/users/${ana.uid}/root/friends/f_reuben`, { kind: 'contact', name: 'Reuben', addedAt: Date.now() })).status, 200);
  assert.ok(!(await ana.tool('add_expense', { title: 'Snacks', amount: 20, with_person: 'Reuben' })).bad);
  const fw = await ana.tool('add_expense', { title: 'Firewood', amount: 30, group: 'Maple House', split_between: ['me', 'Ben'] }); assert.ok(!fw.bad, fw.text);
  const r = await ana.tool('money_record', { friend: 'Ben' });
  assert.ok(!r.bad, r.text);
  assert.ok(r.data.lines.length > 0, r.text);
  assert.deepStrictEqual([...new Set(r.data.lines.map(x => x.friend))], ['Ben'], '"Ben" also listed Reuben: ' + r.text);
  assert.doesNotMatch(r.text, /Reuben|Snacks/);
  assert.equal(r.data.out, r.data.lines.reduce((t, x) => t + x.out, 0), 'the totals are Ben’s lines only');
  const reu = await ana.tool('money_record', { friend: 'Reu' });
  assert.deepStrictEqual(reu.data.lines.map(x => [x.friend, x.what, x.out]), [['Reuben', 'Snacks', 10]], 'the start of a name still finds one friend');
});

test('get_balances says when a payment is waiting to be confirmed, on both sides', async () => {
  const before = (await ben.tool('get_balances')).data.people.find(p => p.name === 'Ana');
  assert.ok(before && before.owesYouCents < 0, 'Ben owes Ana');
  const owe = -before.owesYouCents;
  const paid = await ben.tool('record_payment', { to: 'Ana', amount: 10, group: 'Maple House' });
  assert.ok(!paid.bad && paid.data.waitingToConfirm, paid.text);
  const b = await ben.tool('get_balances');
  assert.match(b.text, /You owe Ana \$[\d,]+\.\d\d \(\$10\.00 you sent is waiting for Ana to confirm\)/, 'it said "You owe Ana" and nothing about the $10 sent: ' + b.text);
  assert.equal(b.data.people.find(p => p.name === 'Ana').waitingSentCents, 1000);
  assert.equal(b.data.people.find(p => p.name === 'Ana').owesYouCents, -owe, 'the balance itself still waits for Ana, as on the page');
  const a = await ana.tool('get_balances');
  assert.match(a.text, /Ben owes you \$[\d.,]+ \(Ben says they sent you \$10\.00: confirm it once it’s in\)/, a.text);
  assert.equal(a.data.people.find(p => p.name === 'Ben').waitingGotCents, 1000);
  assert.ok(!(await ana.tool('confirm_payment', { from: 'Ben', amount: 10 })).bad);
  assert.doesNotMatch((await ben.tool('get_balances')).text, /waiting/, 'once confirmed it is counted, and nothing waits');
});

test('a bill with a fixed amount says when it was last posted, so Budget it keeps your share until you pay it', async () => {
  const G3 = 'g_pine';
  assert.equal((await ana.set('groups/' + G3, { name: 'Pine Street', createdBy: ana.uid, createdAt: Date.now() })).status, 200);
  assert.equal((await ana.write(...[ana, ben, mia].map(p => member(G3, p)))).status, 200);
  // posted today (the 1st of this month has passed): Split it's next due day moves to next month
  assert.equal((await ana.set('recurring/cottage', { groupId: G3, title: 'Cottage internet', amount: 9001, paidBy: ana.uid, category: 'utilities', splitMode: 'equal', splitInput: { ids: [ana.uid, ben.uid, mia.uid] },
    day: 1, every: 'month', startMonth: YM, lastPosted: null, addedBy: ana.uid })).status, 200);
  assert.ok(await until(() => db()['expenses/r_cottage_' + YM]), 'this month’s is posted');
  const row = (await ben.tool('list_bills', { group: 'Pine Street' })).data.bills.find(b => b.title === 'Cottage internet');
  const posted = db()['expenses/r_cottage_' + YM];
  assert.ok(row.due > posted.date, 'next due is next month: ' + row.due);
  assert.equal(row.lastDate, posted.date, 'it used to say when it was last posted only for a bill whose amount changes');
  assert.equal(row.lastShareCents, posted.split[ben.uid]); assert.equal(row.yourShareCents, 3000);
});

test('the month statement of someone who moved out counts only what they are in, as the app shows them', async () => {
  // Cy left Maple House in the first test. The rent and the firewood posted since are Ana's and Ben's only.
  assert.ok(Object.entries(db()).some(([k, e]) => k.startsWith('expenses/') && e.groupId === GID && e.kind === 'expense' && (e.date || '').startsWith(YM) && !e.people.includes(cy.uid)), 'the house spent on things Cy isn’t in');
  const mine = Object.values(db()).filter(e => e && e.groupId === GID && e.kind === 'expense' && !e.deletedAt && e.status !== 'needs_amount' && (e.date || '').startsWith(YM)
    && (e.paidBy === cy.uid || e.addedBy === cy.uid || (e.people || []).includes(cy.uid) || (e.split || {})[cy.uid] != null));
  const r = await cy.tool('month_statement', { month: YM });
  assert.ok(!r.bad, r.text);
  const g = r.data.groups.find(x => x.name === 'Maple House');
  assert.equal(g.expenses, mine.length, 'it used to count everything the house spent after Cy left: ' + r.text);
  assert.equal(Math.round(g.total * 100), mine.reduce((t, e) => t + e.amount, 0));
  assert.doesNotMatch(r.text, /2,300\.00/, 'the rent Cy no longer pays is not in Cy’s statement');
});

test('someone who moved out can tell an assistant they paid a housemate there', async () => {
  const r = await cy.tool('record_payment', { to: 'Ben', amount: 5, group: 'Maple House' });
  assert.ok(!r.bad, 'it used to say Cy is not in a group called "Maple House": ' + r.text);
  assert.match(r.text, /^Recorded: you paid Ben \$5\.00 for "Maple House"\. Ben will be asked to confirm it/);
  assert.equal(r.data.group, 'Maple House'); assert.equal(r.data.waitingToConfirm, true);
  const p = db()['expenses/' + r.data.id]; assert.equal(p.groupId, GID); assert.equal(p.from, cy.uid); assert.equal(p.to, ben.uid);
  assert.match((await ben.tool('what_needs_me')).text, /Confirm: Cy says they paid you \$5\.00/);
  // a group they were never in is still not theirs
  assert.match((await cy.tool('record_payment', { to: 'Ben', amount: 5, group: 'Lake Cottage' })).text, /not in a group called "Lake Cottage"/);
});

test('taking back a payment someone made to you says who paid whom', async () => {
  const p = await ana.tool('record_payment', { from: 'Mia', to: 'me', amount: 7 });
  assert.ok(!p.bad, p.text);
  const r = await ana.tool('delete_last_expense');
  assert.equal(r.text, 'Removed the payment of $7.00 from Mia to you. It can be restored from the bin in the app within 30 days.', 'it used to say "the payment of $7.00 to Ana", to Ana');
});

test('money back in the money record lowers what a friend owes, for the assistant and on the page', async () => {
  // $10.02 came back to Ana from something she shared with Reuben: Reuben owes $5.01 less
  const r0 = await ana.tool('money_record', { friend: 'Reuben' }), before = r0.data.lines[0].balanceAfter;   // newest first
  assert.equal((await ana.set(`data/users/${ana.uid}/root/entries/e_refund`, { kind: 'expense', title: 'Refund', amount: -1002, paidBy: ana.uid, split: { [ana.uid]: -501, f_reuben: -501 },
    splitMode: 'exact', splitInput: { ids: [ana.uid, 'f_reuben'] }, category: 'other', date: r0.data.lines[0].date, note: '', createdAt: Date.now() + 1000, addedBy: ana.uid })).status, 200);
  const r = await ana.tool('money_record', { friend: 'Reuben' }), last = r.data.lines[0];
  assert.equal(last.kind, 'back', r.text); assert.equal(last.in, 5.01); assert.equal(last.balanceAfter, Math.round((before - 5.01) * 100) / 100);
  assert.match(r.text, /Money back you got, Reuben’s part/);
  // the page's own record does the same
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(page, /how:c>0\?'lent':'back'/); assert.match(page, /back: \(n\) =>/);
});

// ---------- phone notifications, with the laptop's clock set (Dec 10, later) ----------
test('a hydro bill typed in before 9 says its amount in "due today", not "someone needs to enter" it', async () => {
  const D2 = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-remind-')), LOG = path.join(D2, 'push.log'), P2 = await freePort();
  // the laptop's clock (CLOCK_AT) and the phone, a list in a file
  const pre = path.join(D2, 'pre.js');
  fs.writeFileSync(pre, `const R = Date, off = Date.parse(process.env.CLOCK_AT) - R.now();
globalThis.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } };
const push = require(${JSON.stringify(path.join(__dirname, '..', 'push.js'))}); push.sendOne = async (k, s, m) => { require('fs').appendFileSync(${JSON.stringify(LOG)}, m.title + ': ' + m.body + '\\n'); return 'ok'; };`);
  const e2 = at => ({ ...env, DATA_DIR: path.join(D2, 'data'), PORT: String(P2), CLOCK_AT: at, NODE_OPTIONS: `--require ${pre}` });
  const up = async at => { const p = spawn(process.execPath, [SERVER], { env: e2(at), stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((res, rej) => { let o = ''; p.stdout.on('data', d => { o += d; if (/running at/.test(o)) res(); }); p.stderr.on('data', d => o += d); p.on('exit', c => rej(new Error(o))); }); return p; };
  const down = async p => { const g = new Promise(r => p.on('exit', r)); p.kill(); await g; };
  const tool = async (key, name, args) => (await (await fetch(`http://127.0.0.1:${P2}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  let p;
  try {
    for (const n of ['Robin', 'Kai']) cli(['add-user', n], n.toLowerCase() + '-password\n', e2('2026-12-10T10:00:00-05:00'));
    const key = /(hsk_\S+)/.exec(cli(['mcp-key', 'Robin'], '', e2('2026-12-10T10:00:00-05:00')))[1];
    const ids = Object.keys(JSON.parse(fs.readFileSync(path.join(D2, 'data', 'users.json'))).users), [robin, kai] = ids;
    fs.writeFileSync(path.join(D2, 'data', 'db.json'), JSON.stringify({ docs: { 'groups/g_h': { name: 'House', createdBy: robin, createdAt: 1 },
      [`groups/g_h/members/${robin}`]: { kind: 'account', active: true }, [`groups/g_h/members/${kai}`]: { kind: 'account', active: true },
      'recurring/hydro': { groupId: 'g_h', paidBy: robin, category: 'utilities', splitMode: 'equal', splitInput: { ids }, lastPosted: null, addedBy: robin, title: 'Hydro', amount: 0, variable: true, day: 15, every: 'month', startMonth: '2026-12' } } }));
    fs.writeFileSync(path.join(D2, 'data', 'push.json'), JSON.stringify({ subs: { [robin]: [{ endpoint: 'https://fcm.googleapis.com/fcm/send/r', keys: { p256dh: 'a', auth: 'b' } }] }, remindedOn: '2026-12-15', summaryMonth: '2026-12', owedHalf: '2026-12-b' }));
    // 7:30 on the 15th: posted at midnight, waiting for its amount; the bill email came and Robin types it in
    p = await up('2026-12-15T07:30:00-05:00');
    assert.ok(await until(() => db2(D2)['expenses/r_hydro_2026-12'], 9000), 'posted');
    assert.match((await tool(key, 'fill_bill_amount', { bill: 'Hydro', amount: 112.4 })).content[0].text, /\$112\.40/);
    // Split it says its reminders reach Robin's phone (Budget it leaves its own "due tomorrow" out for bills Robin pays)
    assert.equal((await tool(key, 'list_bills', {})).structuredContent.remindsYou, true);
    await down(p); p = null;
    // 9:10, the day's reminders (remindedOn set to an earlier day)
    const pf = path.join(D2, 'data', 'push.json'); fs.writeFileSync(pf, JSON.stringify({ ...JSON.parse(fs.readFileSync(pf, 'utf8')), remindedOn: '2026-12-14' }));
    p = await up('2026-12-15T09:10:00-05:00');
    const said = await until(() => fs.existsSync(LOG) && fs.readFileSync(LOG, 'utf8'), 8000);
    assert.equal(said, 'Hydro is due today: $112.40 for House. Robin pays this one.\n', 'it said "House: someone needs to enter this month’s amount."');
  } finally { if (p) await down(p); fs.rmSync(D2, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
const db2 = dir => JSON.parse(fs.readFileSync(path.join(dir, 'data', 'db.json'), 'utf8')).docs;
