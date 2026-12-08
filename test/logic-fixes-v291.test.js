// v2.9.1: answers from the assistant tools that did the wrong thing quietly, and an expense saved with a day or a
// title that isn't text. The real server, on a spare port.
// Run with: node --test test/logic-fixes-v291.test.js
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'server.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-v291-'));
let PORT, proc, env, key, ana, ben;
const GID = 'g_v291';

const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const cli = (args, input = '') => { const r = spawnSync(process.execPath, [SERVER, ...args], { env, input, encoding: 'utf8' }); return (r.stdout || '') + (r.stderr || ''); };
async function as(name) {
  let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const me = { get: url => call('GET', url), post: (url, body) => call('POST', url, body || {}), write: (...ops) => me.post('/api/write', { ops }), set: (p, data) => me.write({ op: 'set', path: p, data }) };
  assert.equal((await me.post('/api/login', { name, password: name.toLowerCase() + '-password' })).status, 200);
  me.uid = (await me.get('/api/me')).data.uid;
  return me;
}
const tool = async (name, args) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } }) });
  const res = (await r.json()).result; return { bad: !!res.isError, text: res.content[0].text, data: res.structuredContent };
};

before(async () => {
  PORT = await freePort();
  env = { ...process.env, TZ: 'America/Toronto', DATA_DIR: path.join(DIR, 'data'), PORT: String(PORT), HOST: '127.0.0.1', BACKUP_COPY_DIR: '', UPDATE_CHECK: 'off', RESEND_API_KEY: '',
    GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_URL: '', RATES_URL: 'http://127.0.0.1:9/none' };
  for (const name of ['Ana', 'Ben']) assert.match(cli(['add-user', name], name.toLowerCase() + '-password\n'), /Added/);
  proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
    const on = d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }; proc.stdout.on('data', on); proc.stderr.on('data', on); proc.on('exit', c => rej(new Error('server stopped early (' + c + '): ' + out))); });
  ana = await as('Ana'); ben = await as('Ben');
  assert.equal((await ana.set('groups/' + GID, { name: 'Maple House', createdBy: ana.uid, createdAt: Date.now() })).status, 200);
  assert.equal((await ana.write({ op: 'set', path: `groups/${GID}/members/${ana.uid}`, data: { kind: 'account', active: true } },
    { op: 'set', path: `groups/${GID}/members/${ben.uid}`, data: { kind: 'account', active: true } })).status, 200);
  key = /(hsk_\S+)/.exec(cli(['mcp-key', 'Ana']))[1];
});
after(async () => {
  if (proc) { const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone; }
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('a group and with_person together is refused, instead of quietly splitting with the whole group', async () => {
  const r = await tool('add_expense', { title: 'Pizza', amount: 30, group: 'Maple House', with_person: 'Ben' });
  assert.ok(r.bad); assert.match(r.text, /Give a group or with_person, not both\. Nothing was added/); assert.match(r.text, /split_between/);
  assert.match((await tool('recent_expenses', {})).text, /No expenses yet/);
});

test('a share below zero, or one that is not a number, is refused; a share of 0 still leaves that person out', async () => {
  for (const shares of [{ me: -1, Ben: 2 }, { me: 'lots', Ben: 2 }]) {
    const r = await tool('add_expense', { title: 'Lamp', amount: 30, group: 'Maple House', shares });
    assert.ok(r.bad, JSON.stringify(shares)); assert.match(r.text, /The share for "me" has to be a number, 0 or more\. Nothing was added/);
  }
  const neg = await tool('add_expense', { title: 'Lamp', amount: 30, group: 'Maple House', exact_amounts: { me: 40, Ben: -10 } });
  assert.ok(neg.bad); assert.match(neg.text, /The share for "Ben"/);
  assert.match((await tool('recent_expenses', {})).text, /No expenses yet/);
  const ok = await tool('add_expense', { title: 'Lamp', amount: 30, group: 'Maple House', shares: { me: 0, Ben: 2 } });
  assert.ok(!ok.bad, ok.text); assert.equal(ok.data.yourShareCents, 0); assert.equal(ok.data.totalCents, 3000);
});

test('an amount that is too big says so, in every tool that takes one', async () => {
  const big = /That amount is too big: the most is 1,000,000/;
  assert.match((await tool('add_expense', { title: 'House', amount: 2000000, group: 'Maple House' })).text, big);
  assert.match((await tool('record_payment', { to: 'Ben', amount: 2000000, group: 'Maple House' })).text, big);
  assert.match((await tool('inbox_add', { ref: 'big-1', title: 'House', amount: 2000000 })).text, big);
  for (const amount of [0, -5, 'ten']) assert.match((await tool('add_expense', { title: 'Nothing', amount, group: 'Maple House' })).text, /Amount must be more than 0/);
  assert.ok(!(await tool('add_expense', { title: 'Car', amount: 1000000, group: 'Maple House' })).bad, 'a million is still fine');
});

test('a group name of only spaces does not pick the only group', async () => {
  const r = await tool('add_expense', { title: 'Milk', amount: 5, group: '   ' });
  assert.ok(r.bad); assert.match(r.text, /Say which group\. Your groups: "Maple House"/);
});

test('two waiting charges with the same name are told apart by day, amount and id', async () => {
  await tool('inbox_add', { ref: 'same-a', title: 'Costco', amount: 12, date: '2026-12-01' });
  await tool('inbox_add', { ref: 'same-b', title: 'Costco', amount: 15, date: '2026-12-02' });
  const r = await tool('split_inbox_item', { item: 'Costco', group: 'Maple House' });
  assert.ok(r.bad);
  assert.match(r.text, /"Costco" \(2026-12-01, \$12\.00, id i[0-9a-f]+\), "Costco" \(2026-12-02, \$15\.00, id i[0-9a-f]+\)\. Use the id\./);
  const id = /2026-12-02, \$15\.00, id (i[0-9a-f]+)/.exec(r.text)[1];
  const done = await tool('split_inbox_item', { item: id, group: 'Maple House' });
  assert.ok(!done.bad, done.text); assert.equal(done.data.totalCents, 1500);
});

test('a name that is not text gets a sentence that says what to send', async () => {
  const r = await tool('add_expense', { title: 'Odd pizza', amount: 60, group: 'Maple House', split_between: [{ person: 'me', share: 1 }, { person: 'Ben', share: 3 }] });
  assert.ok(r.bad); assert.doesNotMatch(r.text, /object Object/); assert.match(r.text, /A name has to be text.*use shares/);
  assert.doesNotMatch((await tool('recent_expenses', {})).text, /Odd pizza/);
  // yes or no is true or false: anything else is refused (the word "false" used to count as yes)
  const m = await tool('add_expense', { title: 'Odd pizza', amount: 60, group: 'Maple House', again: 'maybe' });
  assert.ok(m.bad); assert.match(m.text, /again has to be true or false/);
});

test('"since" has to be a real day', async () => {
  const r = await tool('recent_expenses', { since: '2026-02-30' });
  assert.ok(r.bad); assert.match(r.text, /since must be a real day/);
  assert.ok(!(await tool('recent_expenses', { since: '2026-02-28' })).bad);
});

test('a month can be said as "last month" or by its name, and a month that does not exist is refused', async () => {
  const now = new Date(), p = n => String(n).padStart(2, '0'), ym = d => d.getFullYear() + '-' + p(d.getMonth() + 1);
  const last = ym(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  let r = await tool('month_statement', { month: 'last month' }); assert.ok(!r.bad, r.text); assert.match(r.text, new RegExp('statement for ' + last));
  r = await tool('month_statement', { month: 'This month' }); assert.ok(!r.bad, r.text); assert.match(r.text, new RegExp('statement for ' + ym(now)));
  // a month's name is the latest one that isn't after this month
  const name = new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleString('en-CA', { month: 'long' });
  r = await tool('money_record', { month: name }); assert.ok(!r.bad, r.text);
  r = await tool('month_statement', { month: name.slice(0, 3) }); assert.match(r.text, new RegExp('statement for ' + last));
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1), nextName = next.toLocaleString('en-CA', { month: 'long' });
  r = await tool('month_statement', { month: nextName }); assert.match(r.text, new RegExp('statement for ' + (next.getFullYear() - 1) + '-' + p(next.getMonth() + 1)), 'next month’s name means the one a year back');
  for (const month of ['2026-13', '2026-00', 'soon', 'ma']) { r = await tool('month_statement', { month }); assert.ok(r.bad, month); assert.match(r.text, /Month must look like 2026-11, or “this month”, “last month”/); }
  r = await tool('month_summary', { group: 'House', month: '2026-13' }); assert.ok(r.bad); assert.match(r.text, /Month must look like/);
});

test('an expense whose day or title is not text is not saved, so the month statement keeps working for everyone', async () => {
  const base = { kind: 'expense', groupId: GID, amount: 300, paidBy: ben.uid, split: { [ben.uid]: 150, [ana.uid]: 150 }, people: [ana.uid, ben.uid], createdAt: Date.now(), category: 'other' };
  const tries = { 'a number for the day': { title: 'Tea', date: 20261206 }, 'a list for the day': { title: 'Tea', date: ['2026-12-06'] }, 'a day that is not on the calendar': { title: 'Tea', date: '2026-02-30' },
    'a day in another shape': { title: 'Tea', date: '06/12/2026' }, 'a number for the title': { title: 12345, date: '2026-12-06' }, 'an object for the title': { title: { a: 1 }, date: '2026-12-06' }, 'a number for the note': { title: 'Tea', date: '2026-12-06', note: 5 } };
  let i = 0;
  for (const [what, extra] of Object.entries(tries)) {
    const r = await ben.set('expenses/bad' + (++i), { ...base, ...extra });
    assert.equal(r.status, 422, what); assert.match(r.data.error, /has to be text|has to be a real one/, what);
  }
  // a year that is a slip of the finger (2062, 0206) is refused too; next year is fine
  const y = new Date().getFullYear();
  for (const d of ['9999-12-31', (y + 2) + '-01-15', '0206-12-06', '1999-12-31']) {
    const r = await ben.set('expenses/bad' + (++i), { ...base, title: 'Tea', date: d });
    assert.equal(r.status, 422, d); assert.match(r.data.error, /The year \d{4} doesn’t look right/, d);
  }
  assert.equal((await ben.set('expenses/nextyear', { ...base, title: 'Trip deposit', date: (y + 1) + '-03-01' })).status, 200);
  // the usual shape is saved, and so is an edit of it
  assert.equal((await ben.set('expenses/good1', { ...base, title: 'Tea', date: '2026-12-06', note: 'green' })).status, 200);
  assert.equal((await ben.write({ op: 'update', path: 'expenses/good1', data: { title: 'Green tea' } })).status, 200);
  assert.equal((await ben.write({ op: 'update', path: 'expenses/good1', data: { date: 20261207 } })).status, 422, 'an edit to a number is refused too');
  for (const name of ['recent_expenses', 'month_statement', 'money_record', 'get_balances']) { const r = await tool(name, {}); assert.ok(!r.bad, name + ': ' + r.text); }
  assert.match((await tool('recent_expenses', {})).text, /Green tea/);
});

test('an expense already stored with a day that is not text is mended when Split it starts', async () => {
  // an older version saved such a day; from then on the month statement failed for everyone who shared the expense
  proc.removeAllListeners('exit'); const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone;
  const file = path.join(env.DATA_DIR, 'db.json'), db = JSON.parse(fs.readFileSync(file, 'utf8'));
  const at = new Date(2026, 10, 14, 15, 0).getTime();   // added November 14
  db.docs['expenses/old1'] = { ...db.docs['expenses/good1'], title: 'Old tea', date: 20261114, createdAt: at };
  db.docs['expenses/old2'] = { ...db.docs['expenses/good1'], title: 'Older tea', date: ['2026-11-14'], createdAt: at };
  fs.writeFileSync(file, JSON.stringify(db));
  proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
    const on = d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }; proc.stdout.on('data', on); proc.stderr.on('data', on); });
  for (const name of ['recent_expenses', 'month_statement', 'money_record', 'get_balances']) { const r = await tool(name, name === 'month_statement' ? { month: '2026-11' } : {}); assert.ok(!r.bad, name + ': ' + r.text); }
  const r = await tool('recent_expenses', {});
  assert.match(r.text, /Old tea/); assert.match(r.text, /2026-11-14/);
  assert.match((await tool('month_statement', { month: '2026-11' })).text, /2 expenses/);
});
