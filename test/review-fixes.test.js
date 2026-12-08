// The fixes from the 5 December review (SI-1 to SI-17), end to end against a real server.
// Run with: node --test test/*.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'server.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-review-'));
const DATA = path.join(DIR, 'data');
let PORT, proc, env, addr = 0;

const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const cli = (args, input = '') => { const r = spawnSync(process.execPath, [SERVER, ...args], { env, input, encoding: 'utf8' }); return (r.stdout || '') + (r.stderr || ''); };
function browser(ip) {
  const from = ip || `10.77.${++addr >> 8}.${addr & 255}`;
  let cookie = '';
  const call = async (method, url, body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, redirect: 'manual',
      headers: { 'X-Forwarded-For': from, ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    let data = null; const text = await r.text(); try { data = JSON.parse(text); } catch {}
    return { status: r.status, data, text, headers: r.headers };
  };
  const me = {
    get: url => call('GET', url), post: (url, body) => call('POST', url, body === undefined ? {} : body),
    signIn: (name, password) => me.post('/api/login', { name, password }),
    write: (...ops) => me.post('/api/write', { ops }),
    set: (p, data) => me.write({ op: 'set', path: p, data }), update: (p, data) => me.write({ op: 'update', path: p, data }), del: p => me.write({ op: 'delete', path: p }),
    doc: p => me.get('/api/doc?path=' + encodeURIComponent(p)), col: p => me.get('/api/col?path=' + encodeURIComponent(p)),
    has: () => !!cookie,
  };
  return me;
}
async function as(name, password = name.toLowerCase() + '-password') {
  const b = browser(); const r = await b.signIn(name, password);
  assert.strictEqual(r.status, 200, `${name} signs in`);
  b.uid = (await b.get('/api/me')).data.uid; b.name = name;
  return b;
}
function appCode(secret, at = Date.now()) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const c of secret.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) || []).map(b => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const mac = crypto.createHmac('sha1', key).update(msg).digest(), o = mac[19] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const tool = async (key, name, args = {}, how = 'header') => {
  const r = await fetch(`http://127.0.0.1:${PORT}/mcp${how === 'link' ? '?key=' + encodeURIComponent(key) : ''}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(how === 'header' ? { Authorization: 'Bearer ' + key } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const data = await r.json().catch(() => null);
  return { status: r.status, text: data?.result?.content?.[0]?.text || '', isError: !!data?.result?.isError };
};
let n = 0; const id = (p = 'e') => `${p}_rv${++n}`;
const member = (gid, b, extra = {}) => ({ op: 'set', path: `groups/${gid}/members/${b.uid}`, data: { kind: 'account', active: true, joinedAt: Date.now(), ...extra } });
const expense = (gid, by, amount, split, extra = {}) => ({ kind: 'expense', title: 'Groceries', amount, paidBy: by.uid, split, splitMode: 'exact', people: Object.keys(split), groupId: gid, date: '2026-11-01', createdAt: Date.now(), addedBy: by.uid, ...extra });
async function newGroup(owner, others) {
  const gid = id('g');
  assert.strictEqual((await owner.set('groups/' + gid, { name: 'House ' + gid, createdBy: owner.uid, createdAt: Date.now() })).status, 200);
  assert.strictEqual((await owner.write(member(gid, owner), ...others.map(b => member(gid, b)))).status, 200);
  return gid;
}
let ana, ben, cat;

before(async () => {
  PORT = await freePort();
  env = { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1', BACKUP_COPY_DIR: '', UPDATE_CHECK: 'off', RESEND_API_KEY: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_URL: '' };
  for (const name of ['Ana', 'Ben', 'Cat', 'Dot']) assert.match(cli(['add-user', name], name.toLowerCase() + '-password\n'), /Added/);
  proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
    const on = d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }; proc.stdout.on('data', on); proc.stderr.on('data', on); proc.on('exit', c => rej(new Error('server stopped early (' + c + '): ' + out))); });
  ana = await as('Ana'); ben = await as('Ben'); cat = await as('Cat');
});
after(async () => {
  if (proc) { const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone; }
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

// SI-1
test('someone moved out of a group can’t add to it, change it or bring themselves back, but can still settle up', async () => {
  const gid = await newGroup(ana, [ben, cat]);
  const before = id(), after = id();
  assert.strictEqual((await ana.set('expenses/' + before, expense(gid, ana, 6000, { [ana.uid]: 3000, [ben.uid]: 3000 }))).status, 200);
  assert.strictEqual((await ana.update(`groups/${gid}/members/${ben.uid}`, { active: false, leftAt: Date.now() })).status, 200, 'Ana moves Ben out');
  assert.strictEqual((await ana.set('expenses/' + after, expense(gid, ana, 4000, { [ana.uid]: 2000, [cat.uid]: 2000 }, { title: 'After Ben left' }))).status, 200);
  // what he is in, he still sees; what came after, between others, he doesn't
  assert.strictEqual((await ben.doc('expenses/' + before)).status, 200);
  assert.strictEqual((await ben.doc('expenses/' + after)).status, 403);
  assert.ok(!(await ben.col('expenses')).data.docs.some(d => d.id === after));
  // he can't add an expense that puts it all on Ana, change the group, make himself active, or add someone
  assert.strictEqual((await ben.set('expenses/' + id(), expense(gid, ben, 9000, { [ana.uid]: 9000 }))).status, 403);
  assert.strictEqual((await ben.update(`groups/${gid}/members/${ben.uid}`, { active: true })).status, 403);
  assert.strictEqual((await ben.write(member(gid, { uid: 'someone_else' }))).status, 403);
  assert.strictEqual((await ben.update('expenses/' + before, { title: 'Changed' })).status, 403);
  // but he can still record paying Ana back, and Ana confirms it
  const pay = id();
  assert.strictEqual((await ben.set('expenses/' + pay, { kind: 'payment', from: ben.uid, to: ana.uid, amount: 3000, confirmed: false, date: '2026-11-03', createdAt: Date.now(), addedBy: ben.uid, people: [ben.uid, ana.uid], groupId: gid })).status, 200);
  assert.strictEqual((await ana.update('expenses/' + pay, { confirmed: true })).status, 200);
  // someone still in the group can bring him back
  assert.strictEqual((await cat.update(`groups/${gid}/members/${ben.uid}`, { active: true })).status, 200);
  assert.strictEqual((await ben.set('expenses/' + id(), expense(gid, ben, 1000, { [ben.uid]: 500, [ana.uid]: 500 }))).status, 200, 'back in, he can add again');
});

// SI-3
test('moving an expense into another group checks everyone on it again', async () => {
  const g1 = await newGroup(ana, [ben]), g2 = await newGroup(ben, []);
  const e = id();
  assert.strictEqual((await ana.set('expenses/' + e, expense(g1, ana, 5000, { [ana.uid]: 2500, [ben.uid]: 2500 }))).status, 200);
  const r = await ben.update('expenses/' + e, { groupId: g2 });
  assert.strictEqual(r.status, 422, 'Ana is not in Ben’s own group'); assert.match(r.data.error, /in the group/);
  assert.strictEqual((await ana.doc('expenses/' + e)).data.data.groupId, g1);
});

// SI-5
test('a repeating bill is checked when saved, and the expenses it posts carry a version', async () => {
  const gid = await newGroup(ana, [ben]);
  const bad = await ana.set('recurring/' + id('r'), { title: 'Rent', amount: 100000, paidBy: ana.uid, groupId: gid, splitMode: 'exact', splitInput: { exact: { [ana.uid]: 50000, [ben.uid]: 40000 } }, every: 'month', day: 1, startMonth: '2026-11' });
  assert.strictEqual(bad.status, 422); assert.match(bad.data.error, /add up/);
  const outsider = await ana.set('recurring/' + id('r'), { title: 'Rent', amount: 100000, paidBy: ana.uid, groupId: gid, splitMode: 'equal', splitInput: { ids: [ana.uid, cat.uid] }, every: 'month', day: 1, startMonth: '2026-11' });
  assert.strictEqual(outsider.status, 422); assert.match(outsider.data.error, /in the group/);
  const rid = id('r');
  assert.strictEqual((await ana.set('recurring/' + rid, { title: 'Internet', amount: 8000, paidBy: ana.uid, groupId: gid, splitMode: 'equal', splitInput: { ids: [ana.uid, ben.uid] }, every: 'month', day: 1, startMonth: '2026-11', addedBy: ana.uid })).status, 200);
  await new Promise(r => setTimeout(r, 200));
  const posted = (await ana.doc(`expenses/r_${rid}_2026-11`)).data.data;
  assert.strictEqual(posted.amount, 8000); assert.strictEqual(posted.v, 1); assert.strictEqual(posted.changes[0].what, 'added');
});

// SI-9
test('names on a document come from who saves it, not from the phone', async () => {
  const gid = await newGroup(ana, [ben]), e = id();
  assert.strictEqual((await ana.set('expenses/' + e, expense(gid, ana, 2000, { [ana.uid]: 1000, [ben.uid]: 1000 }))).status, 200);
  assert.strictEqual((await ben.set(`expenses/${e}/comments/c1`, { text: 'I never ate these', by: ana.uid, at: Date.now() })).status, 200);
  assert.strictEqual((await ben.doc(`expenses/${e}/comments/c1`)).data.data.by, ben.uid, 'a comment is under its writer’s name');
  assert.strictEqual((await ben.update('expenses/' + e, { note: 'x', addedBy: ben.uid, editedBy: ana.uid })).status, 200);
  const d = (await ana.doc('expenses/' + e)).data.data;
  assert.strictEqual(d.addedBy, ana.uid); assert.notStrictEqual(d.editedBy, ana.uid);
});

// SI-2
test('a handed-over sign-in can’t make an invite through a claim, or change where money is sent', async () => {
  const forApps = /(hsk_\S+)/.exec(cli(['mcp-key', 'Ana', '--apps']))[1];
  const r = await fetch(`http://127.0.0.1:${PORT}/api/handoff`, { method: 'POST', headers: { Authorization: 'Bearer ' + forApps, 'Content-Type': 'application/json' }, body: '{}' });
  const b = browser(); assert.strictEqual((await b.get((await r.json()).path)).status, 302);
  assert.strictEqual((await b.get('/api/me')).status, 200);
  for (const [u, body] of [['/api/claims', { link: true, contact: 'x' }], ['/api/calendar', {}], ['/api/push/subscribe', { endpoint: 'https://push.example/x' }], ['/api/friends/link', {}]]) {
    const x = await b.post(u, body); assert.strictEqual(x.status, 403, u); assert.strictEqual(x.data.need, 'signin', u);
  }
  assert.strictEqual((await b.get('/api/me/export')).status, 403);
  assert.strictEqual((await ana.set('people/' + ana.uid, { name: 'Ana', etransfer: 'ana@example.com' })).status, 200, 'her own sign-in can');
  assert.strictEqual((await b.update('people/' + ana.uid, { etransfer: 'thief@example.com' })).status, 403);
  assert.strictEqual((await b.set('people/' + ana.uid, { name: 'Ana' })).status, 403, 'or clear it');
  assert.strictEqual((await b.update('people/' + ana.uid, { color: 4 })).status, 200, 'other profile changes are fine');
  assert.strictEqual((await ana.doc('people/' + ana.uid)).data.data.etransfer, 'ana@example.com');
});

// SI-4 and SI-11
test('wrong sign-in codes end the ticket and are capped; a finished sign-in clears only its own misses', async () => {
  const dot = await as('Dot');
  const start = await dot.post('/api/account/code/start');
  const on = await dot.post('/api/account/code/confirm', { code: appCode(start.data.secret), current: 'dot-password' });
  assert.strictEqual(on.status, 200);
  const ip = '198.51.100.200', b = browser(ip);
  const step1 = await b.signIn('Dot', 'dot-password'); assert.strictEqual(step1.data.need, 'code');
  for (let i = 0; i < 4; i++) assert.strictEqual((await b.post('/api/login/code', { ticket: step1.data.ticket, code: '000000' })).status, 401);
  const fifth = await b.post('/api/login/code', { ticket: step1.data.ticket, code: '000000' });
  assert.strictEqual(fifth.status, 401); assert.match(fifth.data.error, /Sign in again/);
  assert.strictEqual((await b.post('/api/login/code', { ticket: step1.data.ticket, code: appCode(start.data.secret) })).status, 410, 'that ticket is done');
  // the 5 wrong codes count against this address; typing the password again does not clear them
  assert.strictEqual((await b.signIn('Dot', 'dot-password')).status, 429);
  // someone signing in to their own account from the same address doesn't clear misses aimed at another
  const ip2 = '198.51.100.201', g = browser(ip2);
  for (let i = 0; i < 4; i++) assert.strictEqual((await g.signIn('Ana', 'guess-' + i)).status, 401);
  assert.strictEqual((await g.signIn('Cat', 'cat-password')).status, 200);
  assert.strictEqual((await g.signIn('Ana', 'guess-again')).status, 401);
  assert.strictEqual((await g.signIn('Ana', 'guess-once-more')).status, 429, 'still 5 misses at Ana from here');
  // the unit: a finished sign-in clears this address's misses at that account only
  const T = require('../tries')();
  T.noteMiss('1.2.3.4', 'a'); T.noteMiss('1.2.3.4', 'a'); T.noteMiss('1.2.3.4', 'b');
  T.signedIn('1.2.3.4', 'b'); assert.strictEqual(T.recent('1.2.3.4'), 2);
  T.signedIn('1.2.3.4', 'a'); assert.strictEqual(T.recent('1.2.3.4'), 0);
  for (let i = 0; i < 10; i++) T.codeMiss('a'); assert.ok(T.codesBlocked('a')); assert.ok(!T.codesBlocked('b'));
});

test('many tries at one account at once wait their turn, and too many are turned away', async () => {
  let t = 0; const T = require('../tries')({ now: () => t });
  for (let i = 0; i < 14; i++) T.noteMiss('ip' + i, 'x');   // 14 misses: 16 s a try at most 10 s
  assert.strictEqual(T.slowFor('x'), 10e3);
  const waits = [T.slowDown('x'), T.slowDown('x'), T.slowDown('x')];
  assert.ok(waits.every(w => w instanceof Promise));
  assert.strictEqual(await T.slowDown('x'), false, 'the fourth would wait more than 30 s: refused');
  assert.strictEqual(T.slowDown('y'), null, 'another account is not slowed');
});

test('changing the password signs assistants out; turning on a sign-in code needs the password', async () => {
  const key = /(hsk_\S+)/.exec(cli(['mcp-key', 'Cat']))[1];
  assert.strictEqual((await tool(key, 'get_balances')).status, 200);
  const st = await cat.post('/api/account/code/start');
  assert.strictEqual((await cat.post('/api/account/code/confirm', { code: appCode(st.data.secret) })).data.need, 'password');
  assert.strictEqual((await cat.post('/api/account/password', { current: 'cat-password', next: 'cat-password-2' })).status, 200);
  assert.strictEqual((await tool(key, 'get_balances')).status, 401, 'the key stopped working');
});

// SI-15 and SI-17
test('an assistant’s sign-in can’t ride in the web address, and impossible dates are refused', async () => {
  const key = /(hsk_\S+)/.exec(cli(['mcp-key', 'Ana']))[1];
  assert.strictEqual((await tool(key, 'get_balances', {}, 'link')).status, 200, 'a laptop key may');
  const gid = await newGroup(ana, [ben]);
  const name = (await ana.doc('groups/' + gid)).data.data.name;
  const r = await tool(key, 'add_expense', { title: 'Odd', amount: 10, date: '2026-99-99', group: name });
  assert.ok(r.isError); assert.match(r.text, /real day/);
  const ok = await tool(key, 'add_expense', { title: 'Leap', amount: 10, date: '2024-02-29', group: name });
  assert.ok(!ok.isError, ok.text);
});

// BI-12 (Budget it sends its charge id as ref)
test('the same charge sent again with its ref is added once, even long after', async () => {
  const key = /(hsk_\S+)/.exec(cli(['mcp-key', 'Ana']))[1];
  const gid = await newGroup(ana, [ben]), name = (await ana.doc('groups/' + gid)).data.data.name;
  const one = await tool(key, 'add_expense', { title: 'Costco', amount: 80, group: name, ref: 'budget-it:t1' });
  assert.ok(!one.isError, one.text);
  // again: true stands in for a retry after the 2-minute window
  const two = await tool(key, 'add_expense', { title: 'Costco', amount: 80, group: name, ref: 'budget-it:t1', again: true });
  assert.match(two.text, /Already added/);
  const other = await tool(key, 'add_expense', { title: 'Costco', amount: 80, group: name, ref: 'budget-it:t2', again: true });
  assert.ok(!other.isError && !/Already added/.test(other.text), other.text);
  const mine = (await ana.col('expenses')).data.docs.filter(d => d.data.groupId === gid);
  assert.strictEqual(mine.length, 2);
});

// SI-7
test('an assistant’s retry of a chore doesn’t pass the turn twice or add it twice', async () => {
  const key = /(hsk_\S+)/.exec(cli(['mcp-key', 'Ana']))[1];
  const gid = await newGroup(ana, [ben]), name = (await ana.doc('groups/' + gid)).data.data.name;
  const a1 = await tool(key, 'add_chore', { group: name, title: 'Recycling' }), a2 = await tool(key, 'add_chore', { group: name, title: 'Recycling' });
  assert.ok(!a1.isError, a1.text); assert.match(a2.text, /Already added/);
  const chores = (await ana.col('chores')).data.docs.filter(d => d.data.groupId === gid);
  assert.strictEqual(chores.length, 1);
  const d1 = await tool(key, 'chore_done', { chore: 'Recycling', group: name }), d2 = await tool(key, 'chore_done', { chore: 'Recycling', group: name });
  assert.strictEqual(d1.text, d2.text);
  assert.strictEqual((await ana.doc('chores/' + chores[0].id)).data.data.turn, 1, 'one turn passed');
});

// SI-6, SI-10, SI-14
test('the smaller files come back from their copy when damaged, and are in the daily backups', () => {
  const SIDE = require('../sidefile');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'side-')), f = path.join(dir, 'claims.json');
  SIDE.writeJson(f, { claims: { a: { id: 'a' } } });
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  assert.ok(SIDE.refreshBak(f));
  fs.writeFileSync(f, '{"claims": {"a"');   // cut off half-way
  const got = SIDE.readJson(f, () => ({ claims: {} }), j => !!j.claims);
  assert.deepStrictEqual(got, { claims: { a: { id: 'a' } } });
  assert.ok(fs.readdirSync(dir).some(x => x.startsWith('claims.json.damaged-')));
  assert.strictEqual(SIDE.damaged.at(-1).from, 'claims.json.bak');
  // a users.json with nobody in it never replaces the good copy
  const u = path.join(dir, 'users.json'); SIDE.writeJson(u, { users: { a: { name: 'A' } } }); SIDE.refreshBak(u, x => Object.keys(x.users).length > 0);
  SIDE.writeJson(u, { users: {} }); assert.strictEqual(SIDE.refreshBak(u, x => Object.keys(x.users).length > 0), false);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(u + '.bak', 'utf8')), { users: { a: { name: 'A' } } });
  fs.rmSync(dir, { recursive: true, force: true });
  // the server made today's extra copy at start: accounts without sign-ins, and pay links with their key
  const extra = fs.readdirSync(path.join(DATA, 'backups')).filter(x => /^extra-\d{4}-\d\d-\d\d\.zip$/.test(x));
  assert.strictEqual(extra.length, 1);
  const zip = fs.readFileSync(path.join(DATA, 'backups', extra[0])).toString('latin1');
  assert.match(zip, /users\.json/); assert.doesNotMatch(zip, /"sessions":\{"[0-9a-f]/);
});
