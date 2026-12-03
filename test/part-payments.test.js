// Recording part of what someone owes ("he paid me $100"), on a friend's page and on a group's Settle up rows.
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

test('a part payment is easy to record and leaves the rest owed', { skip: why, timeout: 120000 }, async () => {
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-part-'));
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
    async function add(p, amount, title) {
      await p.click('#app button:has-text("Add expense")'); await p.waitForSelector('#amt');
      await p.fill('#amt', amount); await p.fill('#ttl', title); await p.click('#save'); await p.waitForSelector('#amt', { state: 'detached' });
    }

    const o = await phone('Olivia'), b = await phone('Ben');
    for (const p of [o, b]) { await p.goto(BASE + '/'); await p.click('text=Get started'); await p.waitForSelector('#tabs:not([hidden])'); }
    await home(o); await home(b); await tab(o, 'friends'); await o.click('#addFriend');
    await o.fill('#ffQ', '@ben'); await o.click('#ffFind'); await o.click('#ffAsk'); await o.waitForSelector('#ffAsk', { state: 'detached' });
    for (let i = 0; i < 3 && await o.locator('.sheet').count(); i++) { await o.keyboard.press('Escape'); await o.waitForTimeout(250); }
    await until(b, /Olivia wants to be friends/, 'the friend request'); await b.click('[data-freq$="|1"]');

    // ---------- friend page: Ben owes $250, "Ben paid me some" → $100 → $150 left ----------
    await tab(o, 'friends'); await o.locator('[data-friend]', { hasText: 'Ben' }).click();
    await add(o, '500', 'Couch');
    await until(o, /BEN OWES YOU\s+\$250/, 'Ben owing $250');
    await shot(o, '1-friend-page');
    await o.click('#fPart'); await o.waitForSelector('#pa');
    assert.strictEqual(await o.inputValue('#pa'), '', 'the amount starts empty for a part payment');
    assert.strictEqual(await o.getAttribute('[data-pp="some"]', 'aria-pressed'), 'true');
    assert.match(await o.innerText('.sheet'), /Ben paid you some/);
    await o.fill('#pa', '100');
    assert.match(await o.innerText('#pn'), /Ben will still owe you \$150\.00/);
    await shot(o, '2-part-sheet');
    await o.click('#ok'); await o.waitForSelector('#pa', { state: 'detached' });
    await toastSaid(o, /Saved \$100\.00\. Ben still owes you \$150\.00/);
    await until(o, /BEN OWES YOU\s+\$150/, 'Ben owing $150 after the part payment');
    await until(b, /./, 'anything'); await tab(b, 'friends'); await until(b, /\$150\.00/, 'Ben seeing $150 left');

    // the chips: Half fills half, All fills the whole amount
    await o.click('#fSettle'); await o.waitForSelector('#pa');
    assert.strictEqual(await o.getAttribute('[data-pp="all"]', 'aria-pressed'), 'true');
    await o.click('[data-pp="half"]'); assert.strictEqual(await o.inputValue('#pa'), '75.00');
    await o.click('[data-pp="all"]'); assert.strictEqual(await o.inputValue('#pa'), '150.00');
    await o.click('[data-pp="some"]'); assert.strictEqual(await o.inputValue('#pa'), '');
    await o.keyboard.press('Escape'); await o.waitForTimeout(300);

    // ---------- group: "Only part" on a Settle up row, recorded by the person who paid (waits for confirm) ----------
    await tab(b, 'groups'); await b.click('#app button:has-text("New group")'); await b.fill('#gn', 'Bridge St');
    for (const x of await b.locator('[data-add]').all()) await x.click();
    await b.click('#sv'); await b.waitForSelector('#gSettings');
    await add(b, '300', 'Groceries');   // Olivia owes Ben $150 here
    await home(o); await tab(o, 'groups'); await o.locator('[data-group]').first().click(); await o.waitForSelector('#gSettings');
    await o.locator('[data-paypart]').first().click(); await o.waitForSelector('#pa');
    await o.fill('#pa', '40'); assert.match(await o.innerText('#pn'), /You will still owe Ben \$110\.00/);
    await shot(o, '3-group-part');
    await o.click('#ok'); await o.waitForSelector('#pa', { state: 'detached' });
    await toastSaid(o, /Saved \$40\.00\. You still owe Ben \$110\.00/);
    assert.deepStrictEqual(errors, [], 'no page errors');
  } finally {
    if (browser) await browser.close().catch(() => {});
    const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone;
    fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
