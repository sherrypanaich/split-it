// Your other apps (links.js): the "Your apps" button's list, opening another app, and the one-time sign-in hand-over.
// Run with: node --test test/*.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const APP = process.env.LINKS_TEST_APP || 'split';   // which app this copy tests: split, budget or home
const SERVER = path.join(__dirname, '..', 'server.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'links-test-'));
let PORT, proc, env;
const OTHERS = { split: 'http://localhost:8080', budget: 'http://localhost:8090', home: 'http://localhost:8100' };
const ENV = { split: 'SPLIT_IT_URL', budget: 'BUDGET_IT_URL', home: 'HOME_IT_URL' };

const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const cli = (args, input = '') => { const r = spawnSync(process.execPath, [SERVER, ...args], { env, input, encoding: 'utf8' }); return (r.stdout || '') + (r.stderr || ''); };
const keyFrom = out => (/^\s{2}(\S{20,})\s*$/m.exec(out) || [])[1];
let ip = 0;
function browser() {
  const from = '10.7.0.' + (++ip); let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, redirect: 'manual',
      headers: { 'X-Forwarded-For': from, ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    let data = null; try { data = await r.json(); } catch {}
    return { status: r.status, data, headers: r.headers };
  };
  return { get: u => call('GET', u), post: (u, b) => call('POST', u, b === undefined ? {} : b), has: () => !!cookie };
}

before(async () => {
  PORT = await freePort();
  env = { ...process.env, DATA_DIR: path.join(DIR, 'data'), PORT: String(PORT), HOST: '127.0.0.1', UPDATE_CHECK: 'off', RESEND_API_KEY: '', GOOGLE_CLIENT_ID: '', PUBLIC_URL: '', NEW_PASSWORD: 'ana-password' };
  for (const [id, url] of Object.entries(OTHERS)) env[ENV[id]] = id === APP ? '' : url;
  assert.match(cli(['add-user', 'Ana'], 'ana-password\nana-password\n'), /Added/);
  proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
    const on = d => { out += d; if (/running at/i.test(out)) { clearTimeout(t); res(); } }; proc.stdout.on('data', on); proc.stderr.on('data', on); proc.on('exit', c => rej(new Error('stopped early (' + c + '): ' + out))); });
});
after(async () => {
  if (proc) { const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone; }
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('the app list needs a sign-in, then names the other two apps', async () => {
  const b = browser();
  assert.strictEqual((await b.get('/api/apps')).status, 401);
  assert.strictEqual((await b.post('/api/login', { name: 'Ana', password: 'ana-password' })).status, 200);
  const r = await b.get('/api/apps');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.here, APP);
  const others = r.data.apps.filter(a => !a.here);
  assert.deepStrictEqual(others.map(a => a.id).sort(), Object.keys(OTHERS).filter(k => k !== APP).sort());
  for (const a of others) assert.strictEqual(a.url, OTHERS[a.id]);
  const open = await b.post('/api/apps/open', { id: others[0].id });
  assert.strictEqual(open.status, 200); assert.match(open.data.url, /^http:\/\/localhost:\d+/);
  assert.strictEqual((await b.post('/api/apps/open', { id: 'nope' })).status, 404);
  assert.strictEqual((await b.post('/api/apps/open', { id: APP })).status, 404);
});

test('the other apps may show this one in a frame, and nobody else may', async () => {
  const r = await fetch(`http://127.0.0.1:${PORT}/login`);
  const csp = r.headers.get('content-security-policy') || '';
  const fa = (/frame-ancestors ([^;]*)/.exec(csp) || [])[1] || '';
  assert.match(fa, /'self'/);
  for (const [id, url] of Object.entries(OTHERS)) if (id !== APP) assert.ok(fa.includes(url), 'frame-ancestors has ' + url);
  assert.ok(!/\*/.test(fa));
  assert.strictEqual(r.headers.get('x-frame-options'), null);
  const b = browser(); await b.post('/api/login', { name: 'Ana', password: 'ana-password' });
  const js = await b.get('/apps.js');
  assert.strictEqual(js.status, 200, 'apps.js is served');
});

test('with nothing set up, the list is empty and framing stays same-origin', () => {
  const links = require('../links.js')(APP, {});
  assert.deepStrictEqual(links.view().apps, []);
  assert.strictEqual(links.frameAncestors, '');
  const odd = require('../links.js')(APP, { SPLIT_IT_URL: 'javascript:alert(1)', BUDGET_IT_URL: 'http://user:pw@x.test', HOME_IT_URL: 'https://home.test/path?q' });
  assert.deepStrictEqual(odd.others.map(a => a.url), APP === 'home' ? [] : ['https://home.test']);
});

if (APP !== 'home') test('a linked-apps key opens the app signed in, once', async () => {
  const plain = keyFrom(cli(['mcp-key', 'Ana']));
  const forApps = keyFrom(cli(['mcp-key', 'Ana', '--apps']));
  assert.ok(plain && forApps);
  const ask = key => fetch(`http://127.0.0.1:${PORT}/api/handoff`, { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: '{}' });
  assert.strictEqual((await ask(plain)).status, 401, 'an assistant key can’t sign a browser in');
  assert.strictEqual((await ask('hsk_nope-not-a-key-at-all-000')).status, 401);
  const r = await ask(forApps); assert.strictEqual(r.status, 200);
  const { path: where } = await r.json(); assert.match(where, /^\/handoff\?t=[\w-]{20,}$/);
  const b = browser();
  const first = await b.get(where);
  assert.strictEqual(first.status, 302); assert.strictEqual(first.headers.get('location'), '/'); assert.ok(b.has(), 'signed in');
  assert.notStrictEqual((await b.get('/api/apps')).status, 401);
  const again = browser(), second = await again.get(where);
  assert.strictEqual(second.status, 302); assert.strictEqual(second.headers.get('location'), '/login'); assert.ok(!again.has(), 'works once');
  // the same key still works for the money cards (the assistant connector)
  const mcp = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + forApps },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
  assert.strictEqual(mcp.status, 200);
});
