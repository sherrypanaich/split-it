// Hardening checks against a real server: who can read the data files, where phone notifications may be sent,
// and staying on https. Run with: node --test test/*.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'server.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hardening-test-')), DATA = path.join(DIR, 'data');
let PORT, proc, env, cookie = '';
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const call = async (method, url, body, headers = {}) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, redirect: 'manual', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, headers: r.headers };
};

before(async () => {
  PORT = await freePort();
  env = { ...process.env, DATA_DIR: DATA, PORT: String(PORT), HOST: '127.0.0.1', UPDATE_CHECK: 'off', RESEND_API_KEY: '', GOOGLE_CLIENT_ID: '', PUBLIC_URL: '', HANDOFF_FROM: '', NEW_PASSWORD: 'ana-password' };
  const made = spawnSync(process.execPath, [SERVER, 'add-user', 'Ana'], { env, input: 'ana-password\nana-password\n', encoding: 'utf8' });
  assert.match((made.stdout || '') + (made.stderr || ''), /Added/);
  // as an older version left them: readable by everyone on the computer
  for (const f of fs.readdirSync(DATA)) if (f.endsWith('.json')) fs.chmodSync(path.join(DATA, f), 0o644);
  proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
    const on = d => { out += d; if (/running at/i.test(out)) { clearTimeout(t); res(); } }; proc.stdout.on('data', on); proc.stderr.on('data', on); proc.on('exit', c => rej(new Error('stopped early (' + c + '): ' + out))); });
  const r = await call('POST', '/api/login', { name: 'Ana', password: 'ana-password' });
  assert.strictEqual(r.status, 200); cookie = r.headers.get('set-cookie').split(';')[0];
});
after(async () => {
  if (proc) { const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone; }
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('a phone’s notification address has to be a public https one', async () => {
  const { okEndpoint } = require('../push.js');
  for (const u of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/Q', 'https://wns2-by3p.notify.windows.com/w/?token=1', 'https://push.example:443/x'])
    assert.strictEqual(okEndpoint(u), true, u);
  for (const u of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://192.168.0.1/admin', 'https://[::1]/x', 'https://localhost/x', 'https://router/x', 'https://nas.local/x', 'https://coolify.lan/x',
    'https://thing.internal/x', 'https://printer.home.arpa/x', 'https://push.example:8000/x', 'https://user:pw@push.example/x', 'ftp://push.example/x', 'not an address', 'https://push.example/' + 'a'.repeat(2100)])
    assert.strictEqual(okEndpoint(u), false, u);
  const sub = endpoint => ({ endpoint, keys: { p256dh: 'x', auth: 'y' } });
  for (const u of ['https://127.0.0.1/x', 'https://localhost:8000/api', 'https://coolify.lan/x', 'http://push.example/x'])
    assert.strictEqual((await call('POST', '/api/push/subscribe', sub(u))).status, 400, u);
  assert.strictEqual((await call('POST', '/api/push/subscribe', { endpoint: 'https://push.example/a', keys: { p256dh: 'x'.repeat(500), auth: 'y' } })).status, 400, 'oversized keys');
  // one person keeps at most ten phones: the oldest go
  for (let i = 1; i <= 12; i++) assert.strictEqual((await call('POST', '/api/push/subscribe', { ...sub('https://push.example/phone-' + i), quiet: true })).status, 200);
  const subs = Object.values(JSON.parse(fs.readFileSync(path.join(DATA, 'push.json'), 'utf8')).subs)[0].map(s => s.endpoint);
  assert.strictEqual(subs.length, 10); assert.ok(!subs.includes('https://push.example/phone-1') && subs.includes('https://push.example/phone-12'));
});

test('the data files can be read by this computer’s user only', async () => {
  await call('POST', '/api/invite', {});   // a change, so users.json is written again
  await fetch(`http://127.0.0.1:${PORT}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Helper', redirect_uris: ['https://assistant.example/cb'] }) });
  for (const f of ['users.json', 'push.json', 'oauth.json', 'db.json']) {
    const fp = path.join(DATA, f); if (!fs.existsSync(fp)) continue;
    assert.strictEqual((fs.statSync(fp).mode & 0o777).toString(8), '600', f);
  }
  assert.ok(fs.existsSync(path.join(DATA, 'users.json')) && fs.existsSync(path.join(DATA, 'oauth.json')));
});

test('over https the browser is told to stay on https', async () => {
  assert.strictEqual((await call('GET', '/login')).headers.get('strict-transport-security'), null);
  const tls = await call('GET', '/login', undefined, { 'X-Forwarded-Proto': 'https' });
  assert.match(tls.headers.get('strict-transport-security'), /max-age=\d{7,}/);
});
