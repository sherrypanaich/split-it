// v2.6.0: the month close and its statement, pay links for people who aren't on the app, and the assistant
// connector's 2026-07-28 revision working beside the older handshake.
// Run with: node --test test/*.test.js
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'server.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-close-'));
const DATA = path.join(DIR, 'data'), UNIT = path.join(DIR, 'unit');
const pad = n => String(n).padStart(2, '0');
const ymOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const NOW = new Date();
const M0 = ymOf(NOW), M1D = new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1), M2D = new Date(NOW.getFullYear(), NOW.getMonth() - 2, 1), M2 = ymOf(M2D);
const IN_M2 = new Date(M2D.getFullYear(), M2D.getMonth(), 10, 12).getTime();   // a moment inside that month, well before it closed
const GID = 'g_house', DEE = 'g_dee';

// ---------- a house with history from two months ago, written to disk before anything starts ----------
const baseEnv = { ...process.env, HOST: '127.0.0.1', UPDATE_CHECK: 'off', RESEND_API_KEY: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_URL: '', BACKUP_COPY_DIR: '',
  RATES_URL: 'http://127.0.0.1:9/none', CIMD_PRIVATE: 'yes', REMIND_HOUR: '' };
const cli = (args, input = '', dir = DATA) => { const r = spawnSync(process.execPath, [SERVER, ...args], { env: { ...baseEnv, DATA_DIR: dir }, input, encoding: 'utf8' }); return (r.stdout || '') + (r.stderr || ''); };
for (const name of ['Ana', 'Ben', 'Cat']) assert.match(cli(['add-user', name], name.toLowerCase() + '-password\n'), /Added/);
const UID = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8')).users).map(([id, u]) => [u.name, id]));
const old = (title, amount, by, split, day, extra = {}) => ({ kind: 'expense', title, amount, paidBy: UID[by], split: Object.fromEntries(Object.entries(split).map(([k, v]) => [UID[k] || k, v])),
  splitMode: 'exact', people: Object.keys(split).map(k => UID[k] || k), groupId: GID, date: `${M2}-${pad(day)}`, createdAt: IN_M2, addedBy: UID[by], v: 1,
  changes: [{ v: 1, at: IN_M2, by: UID[by], what: 'added' }], ...extra });
const seed = { docs: {
  ['groups/' + GID]: { name: 'Maple St', createdBy: UID.Ana, createdAt: IN_M2 },
  [`groups/${GID}/members/${UID.Ana}`]: { kind: 'account', active: true, joinedAt: IN_M2 },
  [`groups/${GID}/members/${UID.Ben}`]: { kind: 'account', active: true, joinedAt: IN_M2 },
  [`groups/${GID}/members/${DEE}`]: { kind: 'guest', name: 'Dee', active: true, addedBy: UID.Ana },
  'expenses/e_groceries': old('Groceries', 9000, 'Ana', { Ana: 3000, Ben: 3000, [DEE]: 3000 }, 5, { note: 'private-note-xyz' }),
  'expenses/e_internet': old('Internet', 6000, 'Ben', { Ana: 3000, Ben: 3000 }, 8),
  'expenses/e_hydro': old('Hydro', 12000, 'Ana', { Ana: 4000, Ben: 4000, [DEE]: 4000 }, 12),
  'expenses/e_pizza': old('Pizza', 3000, 'Ben', { Ana: 1500, Ben: 1500 }, 20),
  'expenses/e_movie': old('Movie', 2000, 'Ana', { Ana: 1000, Ben: 1000 }, 22),
} };
fs.writeFileSync(path.join(DATA, 'db.json'), JSON.stringify(seed));
// the same house again, untouched, for the checks that call the server's own functions
fs.mkdirSync(UNIT, { recursive: true });
for (const f of ['users.json', 'db.json']) fs.copyFileSync(path.join(DATA, f), path.join(UNIT, f));
process.env.DATA_DIR = UNIT;
const S = require('../server.js');

// ---------- the rules, straight from the server ----------
test('a month closes on the 1st of the next one, at nine in the morning', () => {
  const t = new Date(S.closeTime('2026-11'));
  assert.deepStrictEqual([t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()], [2026, 11, 1, 9, 0]);
  const y = new Date(S.closeTime('2026-12'));
  assert.deepStrictEqual([y.getFullYear(), y.getMonth(), y.getDate()], [2027, 0, 1], 'December closes in January');
});

test('“changed after close” means added, edited, removed or moved away after that moment, by this computer’s clock', () => {
  const ym = '2026-11', t = S.closeTime(ym), later = t + 3 * 864e5, e = (extra = {}) => ({ kind: 'expense', date: '2026-11-14', createdAt: t - 9e8, ...extra });
  const mark = (x, now = later) => S.afterClose(x, ym, now);
  assert.strictEqual(mark(e()), null, 'an entry from inside the month is left alone');
  assert.strictEqual(mark(e({ createdAt: t + 1 }), t - 1), null, 'nothing is marked before the month closes');
  assert.strictEqual(mark(e({ createdAt: t + 1 })), 'added');
  // the time the page sent can be anything: the time this computer stamped is the one that counts
  assert.strictEqual(mark(e({ createdAt: t - 9e8, changes: [{ v: 1, at: t + 5, what: 'added' }] })), 'added', 'a back-dated entry is still marked');
  assert.strictEqual(mark(e({ changes: [{ v: 1, at: t - 5e8, what: 'added' }, { v: 2, at: t - 1000, what: 'edited', diff: { amount: [1, 2] } }] })), null, 'an edit before the close is fine');
  assert.strictEqual(mark(e({ changes: [{ v: 1, at: t - 5e8, what: 'added' }, { v: 2, at: t + 1000, what: 'edited', diff: { amount: [1, 2] } }] })), 'edited');
  assert.strictEqual(mark(e({ editedAt: t + 1000 })), 'edited', 'an entry from before the change log, edited after');
  assert.strictEqual(mark(e({ deletedAt: t - 1000 })), null, 'removed before the close: it was never in the statement');
  assert.strictEqual(mark(e({ deletedAt: t + 1000 })), 'removed');
  assert.strictEqual(mark(e({ deletedAt: t - 1000, changes: [{ v: 2, at: t + 1000, what: 'removed' }] })), 'removed', 'a back-dated removal is still marked');
  assert.strictEqual(mark(e({ changes: [{ v: 2, at: t + 1000, what: 'restored' }] })), 'edited', 'back from the bin after the close');
  assert.strictEqual(mark(e({ date: '2026-12-02', changes: [{ v: 2, at: t + 1000, what: 'edited', diff: { date: ['2026-11-14', '2026-12-02'] } }] })), 'moved');
  assert.strictEqual(mark(e({ date: '2026-12-02', changes: [{ v: 2, at: t - 1000, what: 'edited', diff: { date: ['2026-11-14', '2026-12-02'] } }] })), null, 'moved away before the close');
  assert.strictEqual(mark(e({ date: '2026-12-02' })), null, 'another month’s entry');
});

test('the statement adds up a person’s month, and the message on the 1st says it in one line', () => {
  const a = S.statementFor(UID.Ana, M2);
  assert.strictEqual(a.closed, true);
  assert.deepStrictEqual([a.total, a.share, a.paid, a.changed], [32000, 12500, 23000, 0]);
  assert.deepStrictEqual(a.parts.map(x => [x.name, x.n]), [['Maple St', 5]]);
  assert.deepStrictEqual(a.owed.map(x => x.amount).sort((x, y) => x - y), [3500, 7000], 'Ben and Dee owe her');
  const b = S.statementFor(UID.Ben, M2);
  assert.deepStrictEqual([b.total, b.share, b.paid], [32000, 12500, 9000]);
  assert.deepStrictEqual(b.owes, [{ id: UID.Ana, amount: 3500 }]);
  assert.strictEqual(S.statementFor(UID.Cat, M2).parts.length, 0, 'Cat isn’t in the house');
  assert.strictEqual(S.statementFor(UID.Ana, M0).closed, false, 'this month is still open');

  // the morning the month closed
  const morning = new Date(M1D.getFullYear(), M1D.getMonth(), 1, 9, 0, 0, 0), month = M2D.toLocaleDateString('en-CA', { month: 'long' });
  const m = S.statementMessage(UID.Ana, morning);
  assert.strictEqual(m.title, `Your ${month} statement`);
  assert.match(m.body, /^Maple St spent \$320\.00\. Your share was \$125\.00\. You’re owed \$105\.00\.$/);
  assert.strictEqual(m.url, '/?do=statement&m=' + M2); assert.strictEqual(m.tag, 'summary-' + M2);
  assert.match(S.statementMessage(UID.Ben, morning).body, /You owe Ana \$35\.00\.$/);
  assert.strictEqual(S.statementMessage(UID.Cat, morning), null, 'nothing to say to someone with no month');
});

test('the page works the close out the same way as the server', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const fn = html.match(/^function afterClose\([\s\S]*?^}/m)[0], ct = html.match(/^const closeTime = .*$/m)[0];
  const page = new Function('CLOSE_HOUR', `${ct}\n${fn}\nreturn { closeTime, afterClose };`)(9);
  const ym = M2, t = S.closeTime(ym);
  assert.strictEqual(page.closeTime(ym), t);
  const d = `${M2}-14`, cases = [{ date: d, createdAt: t - 9e8 }, { date: d, createdAt: t + 1 }, { date: d, createdAt: 1, changes: [{ at: t + 5, what: 'added' }] }, { date: d, editedAt: t + 9 },
    { date: d, deletedAt: t + 9 }, { date: d, deletedAt: t - 9 }, { date: d, deletedAt: 5, changes: [{ at: t + 9, what: 'removed' }] }, { date: d, changes: [{ at: t + 9, what: 'restored' }] },
    { date: `${M0}-01`, changes: [{ at: t + 9, what: 'edited', diff: { date: [d, `${M0}-01`] } }] }, { date: `${M0}-01` }];
  for (const c of cases) assert.strictEqual(page.afterClose(c, ym), S.afterClose(c, ym), JSON.stringify(c));
  assert.match(html, /<meta name="close-hour" content="9">/, 'the page is told the hour');
});

// ---------- the running app ----------
let PORT, BASE, proc, docs, DOC_PORT, addr = 0;
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
function browser() {
  const from = `10.7.${++addr >> 8}.${addr & 255}`; let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(BASE + url, { method, redirect: 'manual', headers: { 'X-Forwarded-For': from, ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    let data = null; try { data = await r.json(); } catch {}
    return { status: r.status, data };
  };
  const me = { get: url => call('GET', url), post: (url, body) => call('POST', url, body === undefined ? {} : body), write: (...ops) => me.post('/api/write', { ops }),
    set: (p, data) => me.write({ op: 'set', path: p, data }), update: (p, data) => me.write({ op: 'update', path: p, data }) };
  return me;
}
async function as(name) { const b = browser(); assert.strictEqual((await b.post('/api/login', { name, password: name.toLowerCase() + '-password' })).status, 200, name + ' signs in'); b.uid = UID[name]; return b; }
// someone with only the address: no cookie, their own address on the internet
const visit = async (p, ip = '203.0.113.9', method = 'GET') => { const r = await fetch(BASE + p, { method, redirect: 'manual', headers: { 'X-Forwarded-For': ip } }); return { status: r.status, headers: r.headers, text: await r.text() }; };
const keyFor = name => /(hsk_\S+)/.exec(cli(['mcp-key', name]))[1];
// the older handshake way
const legacy = async (key, method, params, link = '') => { const r = await fetch(BASE + '/mcp' + link, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(link ? {} : { Authorization: 'Bearer ' + key }) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
const tool = async (key, name, args = {}) => { const r = await legacy(key, 'tools/call', { name, arguments: args }); return { text: r.data.result.content[0].text, data: r.data.result.structuredContent, isError: !!r.data.result.isError }; };
// the 2026-07-28 way: no handshake, the version inside every request and repeated in the headers
const V = '2026-07-28', META = 'io.modelcontextprotocol/';
async function modern(key, method, params = {}, o = {}) {
  const named = method === 'tools/call' || method === 'prompts/get' ? params.name : null;
  const headers = { 'Content-Type': 'application/json', ...(o.link ? {} : { Authorization: 'Bearer ' + key }), 'MCP-Protocol-Version': o.version || V, 'Mcp-Method': method, ...(named != null ? { 'Mcp-Name': named } : {}), ...(o.headers || {}) };
  for (const k of Object.keys(headers)) if (headers[k] === null) delete headers[k];
  const r = await fetch(BASE + '/mcp' + (o.link ? '?key=' + encodeURIComponent(key) : ''), { method: 'POST', headers,
    body: JSON.stringify({ jsonrpc: '2.0', ...(o.note ? {} : { id: 7 }), method, params: { ...params, _meta: { [META + 'protocolVersion']: o.version || V, ...(o.caps ? { [META + 'clientCapabilities']: o.caps } : {}) } } }) });
  return { status: r.status, data: await r.json().catch(() => null) };
}

let ana, ben, cat, anaKey, benKey, catKey;
before(async () => {
  PORT = await freePort(); DOC_PORT = await freePort(); BASE = `http://127.0.0.1:${PORT}`;
  // an assistant's own website, holding the document that says who it is
  docs = http.createServer((req, res) => {
    const id = `http://127.0.0.1:${DOC_PORT}${req.url}`; res.setHeader('Content-Type', 'application/json');
    if (req.url === '/client.json') return res.end(JSON.stringify({ client_id: id, client_name: 'Desk Helper', redirect_uris: ['https://helper.example/cb'] }));
    if (req.url === '/other.json') return res.end(JSON.stringify({ client_id: `http://127.0.0.1:${DOC_PORT}/client.json`, client_name: 'Copycat', redirect_uris: ['https://evil.example/cb'] }));
    res.statusCode = 404; res.end('{}');
  }).listen(DOC_PORT, '127.0.0.1');
  proc = spawn(process.execPath, [SERVER], { env: { ...baseEnv, DATA_DIR: DATA, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
    const on = d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }; proc.stdout.on('data', on); proc.stderr.on('data', on); proc.on('exit', c => rej(new Error('server stopped early (' + c + '): ' + out))); });
  ana = await as('Ana'); ben = await as('Ben'); cat = await as('Cat');
  anaKey = keyFor('Ana'); benKey = keyFor('Ben'); catKey = keyFor('Cat');
  assert.strictEqual((await ana.set('people/' + UID.Ana, { name: 'Ana', etransfer: 'ana@example.com' })).status, 200);
  assert.strictEqual((await ben.set('people/' + UID.Ben, { name: 'Ben', etransfer: 'ben-private@example.com' })).status, 200);
});
after(async () => {
  if (proc) { const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone; }
  if (docs) docs.close();
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('an assistant can read the month statement, and it marks what moved after the close', async () => {
  let s = await tool(anaKey, 'month_statement', { month: M2 });
  assert.ok(!s.isError, s.text);
  assert.strictEqual(s.data.closed, true);
  assert.deepStrictEqual([s.data.total, s.data.yourShare, s.data.youPaid, s.data.changedAfterClose], [320, 125, 230, 0]);
  assert.match(s.text, /\(closed\)/); assert.match(s.text, /the house spent \$320\.00 across 5 expenses/);

  // after the close: Ben renames one, Ana bins one and moves one to this month, Ben adds a late receipt (and back-dates it)
  assert.strictEqual((await ben.update('expenses/e_internet', { title: 'Internet and TV' })).status, 200);
  assert.strictEqual((await ana.write({ op: 'delete', path: 'expenses/e_pizza' })).status, 200);
  assert.strictEqual((await ana.update('expenses/e_movie', { date: `${M0}-01` })).status, 200);
  assert.strictEqual((await ben.set('expenses/e_late', { kind: 'expense', title: 'Late receipt', amount: 4000, paidBy: UID.Ben, split: { [UID.Ana]: 2000, [UID.Ben]: 2000 }, splitMode: 'exact',
    people: [UID.Ana, UID.Ben], groupId: GID, date: `${M2}-25`, createdAt: IN_M2, addedBy: UID.Ben })).status, 200);

  s = await tool(anaKey, 'month_statement', { month: M2 });
  assert.deepStrictEqual([s.data.total, s.data.yourShare, s.data.youPaid, s.data.changedAfterClose], [310, 120, 210, 4]);
  const marks = Object.fromEntries(s.data.groups[0].changedAfterClose.map(c => [c.title, c.what]));
  assert.deepStrictEqual(marks, { 'Internet and TV': 'edited', Pizza: 'removed', Movie: 'moved', 'Late receipt': 'added' });
  assert.match(s.text, /Changed after close: .*Pizza.*\(removed\)/);
  assert.deepStrictEqual(s.data.owedToYou.map(x => [x.name, x.amount]).sort(), [['Ben', 30], ['Dee', 70]]);

  // Ben's shows who to pay and how; it defaults to last month; Cat's has nothing in it
  const b = await tool(benKey, 'month_statement', { month: M2 });
  assert.deepStrictEqual(b.data.youOwe, [{ name: 'Ana', amount: 30, amountCents: 3000, etransfer: 'ana@example.com' }]);
  assert.match(b.text, /Right now you owe Ana \$30\.00 \(e-Transfer to "?ana@example\.com"?\)/);
  assert.strictEqual((await tool(benKey, 'month_statement')).data.month, ymOf(M1D));
  const c = await tool(catKey, 'month_statement', { month: M2 });
  assert.match(c.text, /Nothing was spent that month/); assert.strictEqual(c.data.total, 0);
  assert.ok(!JSON.stringify(c.data).includes('Maple'), 'nothing about a house Cat isn’t in');
  assert.strictEqual((await tool(anaKey, 'month_statement', { month: 'last month' })).isError, false);   // understood since v2.9.1
  assert.strictEqual((await tool(anaKey, 'month_statement', { month: 'a while ago' })).isError, true);
  assert.strictEqual((await tool(anaKey, 'month_statement', { month: '2026-13' })).isError, true);
});

// ---------- pay links ----------
const linkFor = (b, who) => b.post('/api/paylink', who);
test('a pay link gives someone who isn’t on the app one private page: what they owe and how to pay', async () => {
  assert.strictEqual((await browser().get(`/api/paylink?gid=${GID}&pid=${DEE}`)).status, 401, 'making one needs a sign-in');
  let r = await ana.get(`/api/paylink?gid=${GID}&pid=${DEE}`);
  assert.deepStrictEqual([r.status, r.data.on, r.data.path], [200, false, null]);
  r = await linkFor(ana, { gid: GID, pid: DEE });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.data.on, true);
  assert.match(r.data.path, /^\/pay\/[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}$/);
  const where = r.data.path;
  assert.strictEqual((await linkFor(ana, { gid: GID, pid: DEE })).data.path, where, 'asking again gives the same link');

  const page = await visit(where);
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /Hi Dee/); assert.match(page.text, /You owe in Maple St/); assert.match(page.text, /\$70\.00/);
  assert.match(page.text, /Pay Ana/); assert.match(page.text, /ana@example\.com/); assert.match(page.text, /data-copy="70\.00"/);
  assert.match(page.text, /Groceries/); assert.match(page.text, /Hydro/); assert.match(page.text, /\$30\.00<\/b><small>your share/);
  // only what Dee is part of, and nobody's details but the person who made the link
  for (const hidden of ['Internet', 'Late receipt', 'Movie', 'Pizza', 'ben-private@example.com', 'private-note-xyz', UID.Ana, UID.Ben, GID]) assert.ok(!page.text.includes(hidden), 'the page leaves out ' + hidden);
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.match(page.headers.get('x-robots-tag'), /noindex/);
  assert.strictEqual(page.headers.get('x-frame-options'), 'DENY');
  assert.strictEqual(page.headers.get('referrer-policy'), 'no-referrer');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/); assert.match(csp, /script-src 'nonce-[^']+'/); assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
  assert.strictEqual(page.headers.get('set-cookie'), null, 'no cookie is set');
  // a phone that has Split it installed never keeps this page for offline: its worker leaves /pay/ alone
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8'), /pathname\.startsWith\('\/pay\/'\)\) return;/);
  const head = await visit(where, '203.0.113.9', 'HEAD');
  assert.deepStrictEqual([head.status, head.text], [200, '']);
  assert.strictEqual((await visit(where, '203.0.113.9', 'POST')).status !== 200, true, 'the page only reads');

  // the maker sees that it was opened: once, however often it is refreshed in ten minutes
  r = await ana.get(`/api/paylink?gid=${GID}&pid=${DEE}`);
  assert.strictEqual(r.data.views, 1); assert.ok(r.data.seen > Date.now() - 60e3);

  // it follows the numbers: Dee hands over $50 and Ana marks it
  assert.strictEqual((await ana.set('expenses/e_deepaid', { kind: 'payment', from: DEE, to: UID.Ana, amount: 5000, date: `${M0}-01`, createdAt: Date.now(), addedBy: UID.Ana, people: [DEE, UID.Ana], groupId: GID })).status, 200);
  const later = await visit(where);
  assert.match(later.text, /\$20\.00/); assert.match(later.text, /You paid Ana/); assert.match(later.text, /data-copy="20\.00"/);
});

test('a pay link is only for someone tracked by name, only its maker runs it, and a wrong address gets nothing', async () => {
  const where = (await ana.get(`/api/paylink?gid=${GID}&pid=${DEE}`)).data.path;
  // not for a housemate with an account, not for a made-up person, not from someone outside the group
  assert.strictEqual((await linkFor(ana, { gid: GID, pid: UID.Ben })).status, 404);
  assert.strictEqual((await linkFor(ana, { gid: GID, pid: 'g_nobody' })).status, 404);
  assert.strictEqual((await linkFor(ana, { pid: DEE })).status, 404, 'Dee is a guest in a group, not Ana’s private contact');
  assert.strictEqual((await linkFor(cat, { gid: GID, pid: DEE })).status, 404);
  assert.strictEqual((await cat.get(`/api/paylink?gid=${GID}&pid=${DEE}`)).status, 404);
  assert.strictEqual((await linkFor(ana, { gid: '../' + GID, pid: DEE })).status, 404);
  // Ben is in the group too: his link for Dee is his own, with his own address
  const bens = (await linkFor(ben, { gid: GID, pid: DEE })).data;
  assert.strictEqual(bens.on, true); assert.notStrictEqual(bens.path, where);
  assert.strictEqual((await linkFor(ben, { gid: GID, pid: DEE, on: false })).data.on, false);
  assert.strictEqual((await visit(bens.path)).status, 404, 'switched off');
  assert.strictEqual((await visit(where)).status, 200, 'Ana’s is untouched by Ben switching his off');

  // an address that is nearly right
  const [id, mac] = where.slice(5).split('.');
  for (const bad of [`/pay/${id}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`, `/pay/${id.slice(0, -1)}${id.endsWith('A') ? 'B' : 'A'}.${mac}`, `/pay/${id}.${'A'.repeat(22)}`, `/pay/${'x'.repeat(16)}.${mac}`]) {
    const x = await visit(bad, '203.0.113.20');
    assert.strictEqual(x.status, 404, bad); assert.match(x.text, /This link isn’t in use/); assert.ok(!x.text.includes('Dee'));
  }
  assert.strictEqual((await visit('/pay/' + id, '203.0.113.20')).status !== 200, true, 'the id alone opens nothing');
  // the file on disk can't open a page by itself: it holds the ids, never the full address
  const file = fs.readFileSync(path.join(DATA, 'paylinks.json'), 'utf8');
  assert.ok(file.includes(id)); assert.ok(!file.includes(mac));
  assert.strictEqual(fs.statSync(path.join(DATA, 'paylinks.json')).mode & 0o077, 0, 'only this account can read it');
  assert.strictEqual(fs.statSync(path.join(DATA, 'paylink.key')).mode & 0o077, 0);

  // a new link: the old address stops
  const fresh = (await linkFor(ana, { gid: GID, pid: DEE, fresh: true })).data;
  assert.notStrictEqual(fresh.path, where); assert.strictEqual(fresh.views, 0);
  assert.strictEqual((await visit(where)).status, 404);
  assert.strictEqual((await visit(fresh.path)).status, 200);
  // switched off: gone, and it says so in the app
  assert.strictEqual((await linkFor(ana, { gid: GID, pid: DEE, on: false })).data.on, false);
  assert.strictEqual((await visit(fresh.path)).status, 404);
  assert.strictEqual((await ana.get(`/api/paylink?gid=${GID}&pid=${DEE}`)).data.on, false);
});

test('a pay link works for a private contact too, and goes when its maker’s account goes', async () => {
  const root = `data/users/${UID.Cat}/root/`;
  assert.strictEqual((await cat.set(root + 'friends/c_sam', { kind: 'contact', name: 'Sam <b>', color: 2 })).status, 200);
  assert.strictEqual((await cat.set(root + 'entries/p_concert', { kind: 'expense', title: 'Concert <script>alert(1)</script>', amount: 8000, paidBy: UID.Cat, split: { [UID.Cat]: 4000, c_sam: 4000 }, splitMode: 'exact',
    people: [UID.Cat, 'c_sam'], friendId: 'c_sam', date: `${M0}-01`, createdAt: Date.now(), addedBy: UID.Cat })).status, 200);
  assert.strictEqual((await linkFor(ana, { pid: 'c_sam' })).status, 404, 'Cat’s contact isn’t Ana’s');
  const r = await linkFor(cat, { pid: 'c_sam' });
  assert.strictEqual(r.status, 200);
  const page = await visit(r.data.path);
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /Hi Sam &lt;b&gt;/); assert.match(page.text, /You owe Cat/); assert.match(page.text, /\$40\.00/);
  assert.match(page.text, /Ask Cat how they’d like to be paid/, 'Cat has no e-Transfer details saved');
  assert.ok(!page.text.includes('<script>alert'), 'what people typed is shown as text');
  assert.match(page.text, /Concert &lt;script&gt;/);

  // twenty wrong addresses from one place and that place waits, even with a right one
  for (let i = 0; i < 20; i++) assert.strictEqual((await visit(`/pay/${'y'.repeat(16)}.${'z'.repeat(22)}`, '203.0.113.77')).status, 404);
  const slow = await visit(r.data.path, '203.0.113.77');
  assert.strictEqual(slow.status, 429); assert.ok(!slow.text.includes('Sam'));
  assert.strictEqual((await visit(r.data.path, '203.0.113.78')).status, 200, 'everyone else is fine');

  // Cat's account is removed on the laptop: the link stops
  assert.match(cli(['remove-user', 'Cat'], 'yes\n'), /Removed|removed/);
  assert.strictEqual((await visit(r.data.path, '203.0.113.79')).status, 404);
});

// ---------- the connector ----------
test('the connector answers the 2026-07-28 revision without a handshake', async () => {
  const d = await modern(anaKey, 'server/discover');
  assert.strictEqual(d.status, 200);
  assert.strictEqual(d.data.result.resultType, 'complete');
  assert.ok(d.data.result.supportedVersions.includes(V)); assert.ok(d.data.result.supportedVersions.includes('2025-11-25'));
  assert.ok(d.data.result.capabilities.tools && d.data.result.capabilities.prompts);
  assert.match(d.data.result.instructions, /Split it/);
  const info = d.data.result._meta[META + 'serverInfo'];
  assert.deepStrictEqual([info.name, info.version], ['split-it', require('../server.json').version]);

  const t = await modern(anaKey, 'tools/list');
  assert.strictEqual(t.status, 200);
  assert.deepStrictEqual([t.data.result.resultType, t.data.result.cacheScope], ['complete', 'private']); assert.ok(t.data.result.ttlMs > 0);
  const names = t.data.result.tools.map(x => x.name);
  for (const n of ['get_balances', 'add_expense', 'month_statement', 'delete_last_expense']) assert.ok(names.includes(n), n);
  for (const x of t.data.result.tools) { assert.ok(!('run' in x) && !('confirm' in x) && !('needsRates' in x), x.name + ' shows only what an assistant needs'); assert.ok(x.inputSchema && x.description, x.name); }

  const c = await modern(anaKey, 'tools/call', { name: 'get_balances', arguments: {} });
  assert.strictEqual(c.status, 200); assert.strictEqual(c.data.result.resultType, 'complete');
  assert.match(c.data.result.content[0].text, /Ana/);
  const unknown = await modern(anaKey, 'tools/call', { name: 'no_such_tool', arguments: {} });
  assert.strictEqual(unknown.data.error.code, -32602);

  // what it refuses, and how
  const wrong = await modern(anaKey, 'tools/list', {}, { version: '2027-01-01' });
  assert.strictEqual(wrong.status, 400); assert.strictEqual(wrong.data.error.code, -32022);
  assert.deepStrictEqual(wrong.data.error.data, { supported: [V], requested: '2027-01-01' });
  for (const headers of [{ 'Mcp-Method': 'tools/call' }, { 'Mcp-Method': null }, { 'MCP-Protocol-Version': '2025-11-25' }, { 'MCP-Protocol-Version': null }]) {
    const x = await modern(anaKey, 'tools/list', {}, { headers });
    assert.strictEqual(x.status, 400, JSON.stringify(headers)); assert.strictEqual(x.data.error.code, -32020);
  }
  for (const headers of [{ 'Mcp-Name': null }, { 'Mcp-Name': 'add_expense' }]) {
    const x = await modern(anaKey, 'tools/call', { name: 'get_balances', arguments: {} }, { headers });
    assert.strictEqual(x.status, 400, JSON.stringify(headers)); assert.strictEqual(x.data.error.code, -32020);
  }
  // a name with letters a header can't carry travels as base64
  const enc = await modern(anaKey, 'tools/call', { name: 'get_balances', arguments: {} }, { headers: { 'Mcp-Name': '=?base64?' + Buffer.from('get_balances').toString('base64') + '?=' } });
  assert.strictEqual(enc.status, 200);
  const init = await modern(anaKey, 'initialize');
  assert.strictEqual(init.status, 404); assert.strictEqual(init.data.error.code, -32601);
  assert.strictEqual((await modern(anaKey, 'notifications/cancelled', {}, { note: true })).status, 202);
  assert.strictEqual((await modern('hsk_not-a-key', 'tools/list')).status, 401);
  // a key inside the link is refused here; the older way still takes it
  const inLink = await modern(anaKey, 'tools/list', {}, { link: true });
  assert.strictEqual(inLink.status, 401); assert.match(inLink.data.error_description, /Authorization header/);
  assert.strictEqual((await legacy(anaKey, 'tools/list', {}, '?key=' + encodeURIComponent(anaKey))).status, 200);
});

test('the older handshake still works, and both ways offer the same routines', async () => {
  const init = await legacy(anaKey, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.strictEqual(init.status, 200); assert.strictEqual(init.data.result.protocolVersion, '2025-06-18');
  assert.ok(init.data.result.capabilities.prompts, 'it says it has routines');
  assert.strictEqual(init.data.result.serverInfo.version, require('../server.json').version);
  const oldList = (await legacy(anaKey, 'prompts/list', {})).data.result.prompts, newList = (await modern(anaKey, 'prompts/list')).data.result.prompts;
  assert.deepStrictEqual(oldList, newList);
  assert.deepStrictEqual(oldList.map(p => p.name).sort(), ['hydro_bill_email', 'month_close', 'sunday_money_checkin']);
  for (const p of oldList) { assert.ok(p.title && p.description, p.name); assert.ok(!('text' in p)); }
  const tools = (await legacy(anaKey, 'tools/list', {})).data.result.tools.map(t => t.name);
  for (const call of [m => legacy(anaKey, 'prompts/get', { name: m }), m => modern(anaKey, 'prompts/get', { name: m })]) for (const p of oldList) {
    const g = (await call(p.name)).data.result, text = g.messages[0].content.text;
    assert.strictEqual(g.messages[0].role, 'user');
    assert.ok(text.length > 100, p.name);
    // every Split it tool a routine names really exists
    for (const n of text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) || []) if (!['whats_due'].includes(n)) assert.ok(tools.includes(n), `${p.name} names ${n}`);
  }
  assert.strictEqual((await legacy(anaKey, 'prompts/get', { name: 'nope' })).data.error.code, -32602);
  assert.strictEqual((await modern(anaKey, 'prompts/get', { name: 'nope' })).data.error.code, -32602);
  // the app lists them too, with the words to copy
  const inApp = (await ana.get('/api/assistants')).data.prompts;
  assert.deepStrictEqual(inApp.map(p => p.name), oldList.map(p => p.name));
  assert.match(inApp.find(p => p.name === 'month_close').text, /month_statement/);
});

test('removing something through an assistant asks “are you sure?” first, when the assistant can ask', async () => {
  const caps = { elicitation: { form: {} } }, undo = { name: 'delete_last_expense', arguments: {} };
  const add = await tool(benKey, 'add_expense', { title: 'Lightbulbs', amount: 12, group: 'Maple St', exact_amounts: { Ana: 6, Ben: 6 } });
  assert.ok(!add.isError, add.text);
  const has = async () => /Lightbulbs/.test((await tool(benKey, 'recent_expenses', { group: 'Maple St' })).text);
  assert.strictEqual(await has(), true);

  const ask = await modern(benKey, 'tools/call', undo, { caps });
  assert.strictEqual(ask.data.result.resultType, 'input_required');
  const form = ask.data.result.inputRequests.confirm;
  assert.strictEqual(form.method, 'elicitation/create'); assert.match(form.params.message, /Remove the last entry/);
  assert.strictEqual(form.params.requestedSchema.properties.confirm.type, 'boolean');
  const state = ask.data.result.requestState;
  assert.ok(state && !state.includes(UID.Ben), 'the state doesn’t carry who it is');
  assert.strictEqual(await has(), true, 'nothing happened yet');

  // no, or closing the form: nothing changes
  for (const confirm of [{ action: 'accept', content: { confirm: false } }, { action: 'decline' }, { action: 'cancel' }]) {
    const no = await modern(benKey, 'tools/call', { ...undo, requestState: state, inputResponses: { confirm } }, { caps });
    assert.match(no.data.result.content[0].text, /nothing was changed/);
  }
  assert.strictEqual(await has(), true);
  // a yes needs the state this server signed, for this person and this very call
  const yes = { confirm: { action: 'accept', content: { confirm: true } } };
  for (const bad of [undefined, 'made-up.state', state.slice(0, -2) + (state.endsWith('AA') ? 'BB' : 'AA')]) {
    const x = await modern(benKey, 'tools/call', { ...undo, ...(bad ? { requestState: bad } : {}), inputResponses: yes }, { caps });
    assert.strictEqual(x.data.error.code, -32602, String(bad)); assert.match(x.data.error.message, /expired|match/);
  }
  const anas = await modern(anaKey, 'tools/call', { ...undo, requestState: state, inputResponses: yes }, { caps });
  assert.strictEqual(anas.data.error.code, -32602, 'Ben’s yes is no use to Ana');
  assert.strictEqual(await has(), true);
  const done = await modern(benKey, 'tools/call', { ...undo, requestState: state, inputResponses: yes }, { caps });
  assert.strictEqual(done.data.result.resultType, 'complete');
  assert.strictEqual(await has(), false, 'now it is in the bin');

  // an assistant that can't show a form gets the old behaviour, and reading never asks
  await tool(benKey, 'add_expense', { title: 'Lightbulbs', amount: 12, group: 'Maple St', exact_amounts: { Ana: 6, Ben: 6 } });
  const plain = await modern(benKey, 'tools/call', undo);
  assert.strictEqual(plain.data.result.resultType, 'complete'); assert.strictEqual(await has(), false);
  assert.strictEqual((await modern(benKey, 'tools/call', { name: 'get_balances', arguments: {} }, { caps })).data.result.resultType, 'complete');
});

test('an assistant can say who it is with a document at its own address, and the way back names this server', async () => {
  const meta = await (await fetch(BASE + '/.well-known/oauth-authorization-server')).json();
  assert.strictEqual(meta.client_id_metadata_document_supported, true);
  assert.strictEqual(meta.authorization_response_iss_parameter_supported, true);
  const form = { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': '10.201.0.1' }, client = `http://127.0.0.1:${DOC_PORT}/client.json`;
  const verifier = crypto.randomBytes(32).toString('base64url'), challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const q = { response_type: 'code', client_id: client, redirect_uri: 'https://helper.example/cb', state: 's1', code_challenge: challenge, code_challenge_method: 'S256' };
  const back = await fetch(BASE + '/oauth/authorize', { method: 'POST', redirect: 'manual', headers: form, body: new URLSearchParams({ ...q, name: 'Ben', password: 'ben-password' }) });
  const to = new URL(back.headers.get('location'));
  assert.strictEqual(to.origin + to.pathname, 'https://helper.example/cb');
  assert.strictEqual(to.searchParams.get('state'), 's1'); assert.strictEqual(to.searchParams.get('iss'), meta.issuer);
  const tok = await (await fetch(BASE + '/oauth/token', { method: 'POST', headers: form, body: new URLSearchParams({ grant_type: 'authorization_code', code: to.searchParams.get('code'), code_verifier: verifier, client_id: client, redirect_uri: q.redirect_uri }) })).json();
  assert.ok(tok.access_token, JSON.stringify(tok));
  assert.strictEqual((await modern(tok.access_token, 'tools/list')).status, 200);
  assert.ok((await ben.get('/api/assistants')).data.list.some(x => x.name === 'Desk Helper'), 'it shows under the name its document gives');

  // a document that names a different client, a way back the document doesn't list, or no document at all
  const tryWith = async over => (await fetch(BASE + '/oauth/authorize?' + new URLSearchParams({ ...q, ...over }), { redirect: 'manual', headers: { 'X-Forwarded-For': '10.201.0.2' } }));
  for (const over of [{ client_id: `http://127.0.0.1:${DOC_PORT}/other.json`, redirect_uri: 'https://evil.example/cb' }, { redirect_uri: 'https://evil.example/cb' }, { client_id: `http://127.0.0.1:${DOC_PORT}/missing.json` }]) {
    const x = await tryWith(over);
    assert.ok(x.status >= 400 && x.status < 500, JSON.stringify(over) + ' -> ' + x.status); assert.strictEqual(x.headers.get('location'), null);
  }
});
