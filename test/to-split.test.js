// "To split": a charge sent from Budget it shows on Home, opens Add expense filled in, and leaves once split or marked Not shared.
// Needs Playwright with Chromium installed. Without it (as on GitHub's test runners) the test is skipped.
// Run with: node --test test/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'server.js');
let pw = null, why = false;
try { pw = require('playwright'); if (!fs.existsSync(pw.chromium.executablePath())) why = 'Chromium for Playwright is not installed'; }
catch { why = 'Playwright is not installed'; }

const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const PW = 'some-password';
const SHOTS = process.env.SHOTS_DIR || '';

test('a charge from Budget it can be split from Home, or kept as yours', { skip: why, timeout: 120000 }, async () => {
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-tosplit-'));
  const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`;
  const env = { ...process.env, DATA_DIR: path.join(DIR, 'data'), PORT: String(PORT), HOST: '127.0.0.1', UPDATE_CHECK: 'off', RESEND_API_KEY: '',
    GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_URL: '', BACKUP_COPY_DIR: '', RATES_URL: 'http://127.0.0.1:9/none', TZ: 'America/Toronto' };
  for (const name of ['Olivia', 'Ben']) spawnSync(process.execPath, [SERVER, 'add-user', name], { env, input: PW + '\n' });
  const proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  const errors = [];
  try {
    await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
      proc.stdout.on('data', d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }); proc.on('exit', c => rej(new Error('server stopped (' + c + '): ' + out))); });
    browser = await pw.chromium.launch();
    async function phone(name) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await ctx.addInitScript(() => { window.__toasts = []; new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.innerText); }).observe(document, { childList: true, subtree: true }); });
      const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password: PW }) });
      const [k, ...v] = (r.headers.get('set-cookie') || '').split(';')[0].split('=');
      await ctx.addCookies([{ name: k, value: v.join('='), domain: '127.0.0.1', path: '/' }]);
      const p = await ctx.newPage(); p.who = name; p.setDefaultTimeout(10000);
      p.on('pageerror', e => errors.push(`${name}: ${e}`)); p.on('dialog', d => d.dismiss().catch(() => {}));
      return p;
    }
    const text = p => p.evaluate(() => document.body.innerText);
    const toastSaid = (p, re) => p.waitForFunction(src => window.__toasts.some(t => new RegExp(src).test(t)), re.source);
    async function until(p, re, what, ms = 8000) {
      const end = Date.now() + ms; let t = '';
      while (Date.now() < end) { t = await text(p); if (re.test(t)) return t; await p.waitForTimeout(150); }
      assert.fail(`${p.who}'s phone never showed ${what} (${re}). It showed:\n${t.slice(0, 1500)}`);
    }
    const home = async p => { await p.goto(BASE + '/'); await p.waitForSelector('#tabs:not([hidden])', { timeout: 15000 }); };
    const tab = async (p, t) => { await p.click(`[data-tab="${t}"]`); await p.waitForTimeout(200); };
    const shot = async (p, n) => { if (SHOTS) await p.waitForTimeout(700), await p.screenshot({ path: path.join(SHOTS, n + '.png') }); };

    const key = /(hsk_\S+)/.exec(spawnSync(process.execPath, [SERVER, 'mcp-key', 'Olivia'], { env, encoding: 'utf8' }).stdout)[1];
    const send = async args => { const r = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'inbox_add', arguments: args } }) }); const j = await r.json(); assert.ok(!j.result.isError, JSON.stringify(j)); return j.result.structuredContent; };
    const status = async refs => { const r = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'inbox_status', arguments: { refs } } }) }); return (await r.json()).result.structuredContent.items; };

    const o = await phone('Olivia'), b = await phone('Ben');
    for (const p of [o, b]) { await p.goto(BASE + '/'); await p.click('text=Get started'); await p.waitForSelector('#tabs:not([hidden])'); }
    await home(o); await home(b); await tab(o, 'friends'); await o.click('#addFriend');
    await o.fill('#ffQ', '@ben'); await o.click('#ffFind'); await o.click('#ffAsk'); await o.waitForSelector('#ffAsk', { state: 'detached' });
    for (let i = 0; i < 3 && await o.locator('.sheet').count(); i++) { await o.keyboard.press('Escape'); await o.waitForTimeout(250); }
    await until(b, /Olivia wants to be friends/, 'the friend request'); await b.click('[data-freq$="|1"]');

    await send({ title: 'Costco', amount: 84.2, currency: 'CAD', date: '2026-12-02', ref: 'bud_tx_1', from: 'Budget it' });
    await send({ title: 'Coffee beans', amount: 18, currency: 'CAD', date: '2026-12-02', ref: 'bud_tx_2', from: 'Budget it' });
    await home(o);
    await until(o, /To split: Costco/, 'the Costco charge on Home');
    await until(o, /To split: Coffee beans/, 'the coffee charge on Home');
    await shot(o, '1-home-to-split');
    assert.strictEqual(await b.evaluate(() => /To split/.test(document.body.innerText)), false, 'Ben never sees Olivia\'s list');

    // "Split it" opens Add expense, filled in and paid by Olivia
    await o.locator('[data-tosplit]').first().click();
    for (let i = 0; i < 20 && !(await o.locator('#amt').count()); i++) {
      if (await o.locator('.sheet input[type=checkbox]').count()) { await o.locator('.sheet label.row', { hasText: 'Ben' }).click(); await o.click('#go'); }
      await o.waitForTimeout(200);
    }
    await o.waitForSelector('#amt');
    assert.strictEqual(Number(await o.inputValue('#amt')), 84.2);
    assert.strictEqual(await o.inputValue('#ttl'), 'Costco');
    await shot(o, '2-prefilled');
    await o.click('#save'); await o.waitForSelector('#amt', { state: 'detached' });
    await home(o);
    await until(o, /To split: Coffee beans/, 'the coffee charge still waiting');
    assert.ok(!/To split: Costco/.test(await text(o)), 'Costco left the list once split');
    const [st] = await status(['bud_tx_1']);
    assert.strictEqual(st.state, 'split'); assert.strictEqual(st.totalCents, 8420); assert.strictEqual(st.yourShareCents, 4210);
    await tab(b, 'friends'); await until(b, /\$42\.10/, 'Ben seeing his half of Costco');

    // "Not shared" keeps it as Olivia's own
    await o.locator('[data-notshared]').first().click();
    await toastSaid(o, /Kept as yours/);
    await o.waitForTimeout(400);
    assert.ok(!/To split:/.test(await text(o)), 'nothing left to split');
    assert.strictEqual((await status(['bud_tx_2']))[0].state, 'removed');

    // the Costco expense is deleted afterwards: the charge is waiting again, so it comes back under "To split" instead of being lost
    await tab(o, 'activity'); await o.locator('[data-exp]', { hasText: 'Costco' }).first().click();
    await o.waitForSelector('.sheet #del'); await o.click('.sheet #del'); await o.click('.sheet #del');
    await home(o);
    await until(o, /To split: Costco/, 'the Costco charge back on Home after its expense was deleted');
    assert.ok(!/To split: Coffee beans/.test(await text(o)), 'the one kept as yours stays away');
    assert.deepStrictEqual(errors, [], 'no page errors');
  } finally {
    if (browser) await browser.close().catch(() => {});
    const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone;
    fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
