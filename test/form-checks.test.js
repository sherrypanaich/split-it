// The checks a person leans on without noticing: Add expense refusing a split that doesn't add up, Settle up saying
// who really pays whom, a payment that is already waiting not being recorded twice, and money owed to someone whose
// account was removed. Each of these went wrong quietly once while every other test stayed green.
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

test('the app’s own checks: a split that adds up, who pays whom, no payment recorded twice', { skip: why, timeout: 180000 }, async () => {
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-checks-'));
  const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`;
  const env = { ...process.env, DATA_DIR: path.join(DIR, 'data'), PORT: String(PORT), HOST: '127.0.0.1', UPDATE_CHECK: 'off', RESEND_API_KEY: '',
    GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_URL: '', BACKUP_COPY_DIR: '', RATES_URL: 'http://127.0.0.1:9/none', TZ: 'America/Toronto' };
  const cli = (args, input = '') => { const r = spawnSync(process.execPath, [SERVER, ...args], { env, input, encoding: 'utf8' }); return (r.stdout || '') + (r.stderr || ''); };
  for (const name of ['Olivia', 'Ben', 'Cara']) cli(['add-user', name], PW + '\n');
  const proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  const errors = [];
  try {
    await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
      proc.stdout.on('data', d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }); proc.on('exit', c => rej(new Error('server stopped (' + c + '): ' + out))); });
    // everyone signs in; the house, its three people and a few entries are put in place through the same door the page uses
    const who = {};
    const api = async (name, method, url, body) => { const r = await fetch(BASE + url, { method, headers: { ...(who[name] ? { Cookie: who[name].cookie } : {}), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0], data: await r.json().catch(() => null) }; };
    for (const name of ['Olivia', 'Ben', 'Cara']) { const r = await api(name, 'POST', '/api/login', { name, password: PW }); who[name] = { cookie: r.cookie }; who[name].uid = (await api(name, 'GET', '/api/me')).data.uid; }
    const O = who.Olivia.uid, B = who.Ben.uid, C = who.Cara.uid, now = Date.now(), GID = 'g_checks';
    const save = async (name, ...ops) => { const r = await api(name, 'POST', ops.length > 1 ? '/api/batch' : '/api/write', { ops }); assert.strictEqual(r.status, 200, JSON.stringify(r.data)); };
    const entries = async () => (await api('Olivia', 'GET', '/api/col?path=expenses')).data.docs.map(d => ({ id: d.id, ...d.data })).filter(e => !e.deletedAt);
    for (const name of ['Olivia', 'Ben', 'Cara']) await save(name, { op: 'set', path: 'people/' + who[name].uid, data: { color: 1, createdAt: now } });
    await save('Olivia', { op: 'set', path: 'groups/' + GID, data: { name: 'Maple St', emoji: 'house', createdBy: O, createdAt: now, lastAt: now, simplify: false, archived: false } });
    await save('Olivia', ...[O, B, C].map(u => ({ op: 'set', path: `groups/${GID}/members/${u}`, data: { kind: 'account', active: true, joinedAt: now, addedBy: O } })));
    const day = (() => { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
    const exp = (title, amount, by, split, extra = {}) => ({ kind: 'expense', title, amount, paidBy: by, split, splitMode: 'exact', splitInput: { exact: split }, date: day, groupId: GID, people: [...new Set([by, ...Object.keys(split)])], createdAt: Date.now(), addedBy: by, category: 'other', ...extra });
    await save('Olivia', { op: 'set', path: 'expenses/e_dinner', data: exp('Dinner', 9000, O, { [O]: 3000, [B]: 3000, [C]: 3000 }) });   // Ben and Cara each owe Olivia $30
    await save('Cara', { op: 'set', path: 'expenses/e_wifi', data: exp('Wifi', 12000, C, { [O]: 6000, [C]: 6000 }) });                     // Olivia owes Cara $60, so $30 after Dinner
    await save('Ben', { op: 'set', path: 'expenses/e_taxi', data: exp('Taxi', 2000, B, { [O]: 2000 }, { groupId: null }) });              // outside the group, Olivia owes Ben $20

    browser = await pw.chromium.launch();
    async function phone(name) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await ctx.addInitScript(() => { window.__toasts = []; new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.innerText); }).observe(document, { childList: true, subtree: true }); });
      const [k, ...v] = who[name].cookie.split('=');
      await ctx.addCookies([{ name: k, value: v.join('='), domain: '127.0.0.1', path: '/' }]);
      const p = await ctx.newPage(); p.who = name; p.setDefaultTimeout(10000);
      p.on('pageerror', e => errors.push(`${name}: ${e}`)); p.on('dialog', d => d.dismiss().catch(() => {}));
      return p;
    }
    const text = p => p.evaluate(() => document.body.innerText);
    async function until(p, re, what, ms = 8000) {
      const end = Date.now() + ms; let t = '';
      while (Date.now() < end) { t = await text(p); if (re.test(t)) return t; await p.waitForTimeout(150); }
      assert.fail(`${p.who}'s phone never showed ${what} (${re}). It showed:\n${t.slice(0, 1500)}`);
    }
    const home = async p => { await p.goto(BASE + '/'); await p.waitForSelector('#tabs:not([hidden])', { timeout: 15000 }); };   // their profiles exist, so no welcome screen
    const tab = async (p, t) => { await p.click(`[data-tab="${t}"]`); await p.waitForTimeout(200); };
    const group = async p => { await home(p); await tab(p, 'groups'); await p.locator('[data-group]').first().click(); await p.waitForSelector('#gSettings'); };
    const closeSheets = async p => { for (let i = 0; i < 3 && await p.locator('.sheet').count(); i++) { await p.keyboard.press('Escape'); await p.waitForTimeout(250); } };
    const settleRow = (p, re) => p.locator('#app .settle', { hasText: re });

    const o = await phone('Olivia'), b = await phone('Ben');

    // ---------- Add expense: every way a split can fail to add up is said out loud, and Save waits ----------
    // the cursor goes to the amount a moment after the form opens, but not when the person is already in another box
    // (the late jump put what was being typed for the title into the amount, and Save stayed off)
    await group(o); await o.evaluate(() => { document.querySelector('#gAdd').click(); document.querySelector('#ttl').focus(); });
    await o.waitForTimeout(300);
    assert.strictEqual(await o.evaluate(() => document.activeElement.id), 'ttl', 'the cursor stays in the title');
    await o.keyboard.press('Escape'); await o.waitForSelector('#amt', { state: 'detached' });
    await o.click('#gAdd'); await o.waitForSelector('#amt'); await o.waitForTimeout(200);
    assert.strictEqual(await o.evaluate(() => document.activeElement.id), 'amt', 'left alone, the cursor is in the amount');
    const form = async () => o.evaluate(() => ({ note: document.querySelector('#sn').textContent, off: document.querySelector('#save').disabled }));
    await o.fill('#amt', '90'); await o.fill('#ttl', 'Groceries');
    assert.deepStrictEqual(await form(), { note: 'Split 3 ways.', off: false });
    for (const c of await o.locator('#rows [data-inc]').all()) await c.uncheck();
    assert.deepStrictEqual(await form(), { note: 'Pick at least one person to split with.', off: true });
    await o.click('[data-mode="exact"]');
    const ex = await o.locator('#rows [data-ex]').all(); await ex[0].fill('10'); await ex[1].fill('20');
    assert.deepStrictEqual(await form(), { note: '$60.00 still to assign.', off: true });
    await ex[2].fill('70');
    assert.deepStrictEqual(await form(), { note: '$10.00 more than the total.', off: true });
    await o.click('[data-mode="pct"]');
    const pc = await o.locator('#rows [data-pc]').all(); await pc[0].fill('60'); await pc[1].fill('60'); await pc[2].fill('0');
    assert.deepStrictEqual(await form(), { note: 'Percentages add up to 120%. They need to make 100%.', off: true });
    await pc[1].fill('40');
    assert.strictEqual((await form()).off, false, 'percentages that make 100 can be saved');
    // another currency with no rate would save as $0.00
    await o.selectOption('#cur', 'EUR'); await o.waitForTimeout(600); await o.fill('#rate', '');
    assert.deepStrictEqual(await form(), { note: 'Enter how many CAD one EUR is worth.', off: true });
    await o.fill('#rate', '1.5'); await o.fill('#fee', '25');
    assert.deepStrictEqual(await form(), { note: 'The card fee has to be between 0 and 20%.', off: true });
    await o.fill('#fee', '');
    assert.strictEqual((await form()).off, false);
    // two people paid, but the second one was never picked
    await o.click('#twoOn');
    assert.deepStrictEqual(await form(), { note: 'Pick the second person who paid.', off: true });
    await o.click('#twoOn');
    await o.click('#save'); await o.waitForSelector('#amt', { state: 'detached' });
    const g = (await entries()).find(e => e.title === 'Groceries');
    assert.deepStrictEqual([g.amount, g.split[O], g.split[B], g.orig.cur, g.orig.amount], [13500, 8100, 5400, 'EUR', 9000], '€90 at 1.5 is $135, split 60/40');
    await save('Olivia', { op: 'update', path: 'expenses/' + g.id, data: { deletedAt: Date.now(), deletedBy: O } });   // back to the three seeded entries

    // ---------- items: 13% tax on $10.50 is $1.37 (1.365 rounds up), not $1.36 ----------
    await o.click('#gAdd'); await o.waitForSelector('#amt'); await o.click('[data-mode="items"]');
    await o.fill('[data-ip="0"]', '10.50'); await o.click('[data-tax="13"]');
    assert.strictEqual(await o.inputValue('#tax'), '1.37');
    await o.fill('[data-ip="0"]', '33.35'); await o.click('[data-tipp="18"]');   // 6.003
    assert.strictEqual(await o.inputValue('#tip'), '6.00');
    await closeSheets(o);

    // ---------- Settle up with a friend: un-ticking a group can turn round who pays, and the sheet says so ----------
    await tab(o, 'friends'); await o.locator('[data-friend]', { hasText: 'Ben' }).click();
    await until(o, /BEN OWES YOU\s+\$10/, 'Ben owing $10 overall ($30 in the group, less $20 for the taxi)');
    await o.click('#fSettle'); await o.waitForSelector('#pa');
    assert.strictEqual(await o.innerText('#dir'), 'Ben pays you'); assert.strictEqual(await o.inputValue('#pa'), '10.00');
    await o.locator('.sheet label.srow', { hasText: 'Maple St' }).locator('input').uncheck();
    assert.strictEqual(await o.innerText('#dir'), 'You pay Ben', 'with only the taxi ticked, Olivia is the one paying');
    assert.strictEqual(await o.inputValue('#pa'), '20.00');
    await o.fill('#pa', '5'); assert.match(await o.innerText('#pn'), /You will still owe Ben \$15\.00/);
    await o.fill('#pa', '20'); await o.click('#ok'); await o.waitForSelector('#pa', { state: 'detached' });
    const taxiPaid = (await entries()).find(e => e.kind === 'payment' && !e.groupId);
    assert.deepStrictEqual([taxiPaid.from, taxiPaid.to, taxiPaid.amount, taxiPaid.confirmed], [O, B, 2000, false], 'recorded the way the sheet said: Olivia to Ben, waiting for Ben');
    // it is waiting for Ben now, so Settle up doesn't offer the same $20 a second time
    await until(o, /\$20\.00 pending to Ben/, 'the waiting payment');
    await o.click('#fSettle'); await o.waitForSelector('#pa');
    assert.strictEqual(await o.innerText('#dir'), 'Ben pays you'); assert.strictEqual(await o.inputValue('#pa'), '30.00');
    assert.strictEqual(await o.locator('.sheet label.srow').count(), 0, 'only the group is left to settle');
    await closeSheets(o);

    // ---------- a group's Settle up rows: what is already recorded and waiting comes off, or hides the buttons ----------
    await group(b);
    await settleRow(b, /You pay Olivia/).locator('[data-paypart]').click(); await b.waitForSelector('#pa');
    await b.fill('#pa', '10'); await b.click('#ok'); await b.waitForSelector('#pa', { state: 'detached' });
    await until(b, /\$10\.00 of it is waiting for Olivia to confirm/, 'the part payment waiting on the row');
    await settleRow(b, /You pay Olivia/).locator('[data-pay]').click(); await b.waitForSelector('#pa');
    assert.strictEqual(await b.inputValue('#pa'), '20.00', '“I paid this” now means the $20 that is left, not $30 again');
    await b.click('#ok'); await b.waitForSelector('#pa', { state: 'detached' });
    await until(b, /You pay Olivia · waiting for Olivia to confirm/, 'the whole $30 waiting');
    assert.strictEqual(await settleRow(b, /You pay Olivia/).locator('button').count(), 0, 'nothing left to tap that would record it again');
    await group(o);
    await until(o, /Ben pays you · Ben marked it paid\. Confirm it under Needs you/, 'Olivia pointed to the confirm card');
    assert.strictEqual(await settleRow(o, /Ben pays you/).locator('button').count(), 0, 'no “I got this” next to two payments already waiting for her yes');
    assert.strictEqual((await entries()).filter(e => e.kind === 'payment' && e.groupId === GID && e.from === B).reduce((t, e) => t + e.amount, 0), 3000, 'Ben recorded $30 in all, never more');

    // ---------- someone whose account was removed can't confirm: what they're owed counts when it's recorded ----------
    await settleRow(o, /You pay Cara/).locator('[data-paypart]').click(); await o.waitForSelector('#pa');
    assert.match(await o.innerText('#pn'), /Cara gets a quick/);
    await o.fill('#pa', '10'); await o.click('#ok'); await o.waitForSelector('#pa', { state: 'detached' });   // waits for Cara
    assert.match(cli(['remove-user', 'Cara'], 'yes\n'), /Removed Cara/);
    await group(o);
    await until(o, /You pay Former member · \$10\.00 was recorded and never confirmed\. Open that payment to count it/, 'the stuck payment explained');
    await settleRow(o, /You pay Former member/).locator('[data-pay]').click(); await o.waitForSelector('#pa');
    assert.strictEqual(await o.inputValue('#pa'), '20.00');
    assert.match(await o.innerText('#pn'), /Recorded straight away/);
    await o.click('#ok'); await o.waitForSelector('#pa', { state: 'detached' });
    let toCara = (await entries()).filter(e => e.kind === 'payment' && e.to === C).sort((x, y) => x.amount - y.amount);
    assert.deepStrictEqual(toCara.map(e => [e.amount, e.confirmed]), [[1000, false], [2000, true]], 'the new one counts; the old one is still waiting for someone who is gone');
    // the old one can be counted by hand from its own page
    await o.locator('#app [data-exp]', { hasText: 'not confirmed yet' }).filter({ hasText: /Former member/ }).first().click(); await o.waitForSelector('#cnt');
    assert.match(await o.innerText('.sheet'), /aren’t on Split it any more/);
    await o.click('#cnt'); await o.waitForSelector('#cnt', { state: 'detached' });
    toCara = (await entries()).filter(e => e.kind === 'payment' && e.to === C);
    assert.ok(toCara.every(e => e.confirmed === true), 'both payments to Cara count now');
    await until(o, /Settle up[\s\S]*Ben pays you/i, 'the group page again');
    assert.doesNotMatch(await text(o), /You pay Former member/, 'Olivia is square with Cara');
    assert.deepStrictEqual(errors, [], 'no page errors');
  } finally {
    if (browser) await browser.close().catch(() => {});
    const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone;
    fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
