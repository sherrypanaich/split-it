// v2.8.0: Split it as a record of money that went out to friends and came back in. Activity's Money record lists
// every entry of a month with who, what, and where you two stood after it; a friend's page starts with your record
// with them; Home shows this month's out and back in. Needs Playwright with Chromium; skipped without it.
// Run with: node --test test/money-record.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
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

test('the money record: out to friends, back in, where you stood after each, and the friend page ledger', { skip: why, timeout: 120000 }, async () => {
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-rec-'));
  const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`;
  const env = { ...process.env, DATA_DIR: path.join(DIR, 'data'), PORT: String(PORT), HOST: '127.0.0.1', UPDATE_CHECK: 'off', RESEND_API_KEY: '',
    GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_URL: '', BACKUP_COPY_DIR: '', RATES_URL: 'http://127.0.0.1:9/none' };
  spawnSync(process.execPath, [SERVER, 'add-user', 'Olivia'], { env, input: 'some-password\n' });
  const proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser; const errors = [];
  try {
    await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
      proc.stdout.on('data', d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }); proc.on('exit', c => rej(new Error('server stopped (' + c + '): ' + out))); });
    const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Olivia', password: 'some-password' }) });
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    const api = async (method, url, body) => (await fetch(BASE + url, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
    const A = (await api('GET', '/api/me')).uid, now = Date.parse('2026-12-05T15:00:00Z');
    const set = (p, data) => ({ op: 'set', path: p, data });
    const root = `data/users/${A}/root`;
    await api('POST', '/api/write', { ops: [set('people/' + A, { joinedAt: now - 90 * 864e5 })] });
    await api('POST', '/api/write', { ops: [set(`${root}/friends/f_max`, { kind: 'contact', name: 'Max Fern', addedAt: now - 60 * 864e5 })] });
    const exp = (id, date, title, amount, paidBy, split, at) => set(`${root}/entries/${id}`, { kind: 'expense', title, amount, paidBy, split, splitMode: 'exact', people: [A, 'f_max'], friendId: 'f_max', date, createdAt: at, addedBy: A });
    await api('POST', '/api/write', { ops: [
      exp('e1', '2026-11-20', 'Couch', 10000, A, { [A]: 5000, f_max: 5000 }, now - 15 * 864e5),
      exp('e2', '2026-12-01', 'Dinner', 4000, 'f_max', { [A]: 2000, f_max: 2000 }, now - 4 * 864e5),
      set(`${root}/entries/p1`, { kind: 'payment', amount: 2000, from: 'f_max', to: A, people: [A, 'f_max'], friendId: 'f_max', date: '2026-12-03', createdAt: now - 2 * 864e5, addedBy: A }),
      exp('e3', '2026-12-04', 'Groceries', 6000, A, { [A]: 3000, f_max: 3000 }, now - 864e5)] });

    // the assistant gets the same record
    const key = /(hsk_\S+)/.exec(spawnSync(process.execPath, [SERVER, 'mcp-key', 'Olivia'], { env, encoding: 'utf8' }).stdout)[1];
    const call = async (name, args) => (await (await fetch(BASE + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
    const mr = await call('money_record', { month: '2026-12' });
    assert.ok(!mr.isError, JSON.stringify(mr));
    const txt = mr.content[0].text.split('\n');
    assert.match(txt[0], /^Money record for 2026-12: \$30\.00 out to friends, \$40\.00 back in \(3 lines\)\.$/);
    assert.match(txt[1], /^- 2026-12-04: You paid for Max Fern, "Groceries", out \$30\.00; then Max Fern owes you \$40\.00\.$/);
    assert.match(txt[2], /^- 2026-12-03: Max Fern paid you, "Settle up", in \$20\.00; then Max Fern owes you \$10\.00\.$/);
    const nov = await call('money_record', { month: '2026-11', friend: 'max' });
    assert.match(nov.content[0].text, /\$50\.00 out to friends, \$0\.00 back in \(1 line\)/);

    browser = await pw.chromium.launch();
    for (const width of [320, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', timezoneId: 'America/Toronto', acceptDownloads: true });
      const [k, ...v] = cookie.split('=');
      await ctx.addCookies([{ name: k, value: v.join('='), domain: '127.0.0.1', path: '/' }]);
      await ctx.addInitScript(() => { try { localStorage.setItem('hs.news', 'seen'); localStorage.removeItem('hs.av'); } catch (e) {} });
      const p = await ctx.newPage(); p.setDefaultTimeout(10000);
      await p.clock.setFixedTime(new Date('2026-12-05T10:00:00-05:00'));
      p.on('pageerror', e => errors.push(`${width}: ${e}`)); p.on('dialog', d => d.dismiss().catch(() => {}));
      await p.goto(BASE + '/');
      if (await p.locator('text=Get started').count()) await p.click('text=Get started');
      await p.waitForSelector('#homeRec');
      const fit = () => p.evaluate(() => { const W = document.documentElement.clientWidth, bad = [];
        if (document.documentElement.scrollWidth > W) bad.push('page is ' + document.documentElement.scrollWidth + 'px wide');
        for (const el of document.querySelectorAll('#app *')) { const b = el.getBoundingClientRect(); if (!b.width || el.closest('.tools,.chips')) continue; if (b.right > W + 0.5) bad.push(`${el.tagName.toLowerCase()}.${el.className} ends at ${Math.round(b.right)}`); }
        return bad; });
      // Home: December's out and back in, inside the card. Out: groceries $30. In: dinner $20 + Max paid $20.
      // (v2.8.1: the two halves are whole pieces with the dot drawn between them, so the dot is not in the text)
      assert.match(await p.innerText('#homeRec'), /Dec\.? \$30\.00 out to friends\s+\$40\.00 back in/);
      assert.deepEqual(await fit(), [], `home at ${width}px`);
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/home-${width}.png` });

      await p.click('#homeRec'); await p.waitForSelector('.rec-row');
      assert.equal(await p.evaluate(() => document.querySelector('[data-av="record"]').getAttribute('aria-pressed')), 'true');
      assert.match(await p.innerText('.rec-nav b'), /December 2026/);
      const sum = await p.$$eval('.rec-sum b', bs => bs.map(b => b.innerText));
      assert.deepEqual(sum, ['$30.00', '$40.00', '$10.00']);
      assert.match(await p.innerText('.rec-line'), /^3 entries · \$30\.00 out · \$40\.00 back in$/);
      const rows = await p.$$eval('.rec-row', rs => rs.map(r => [r.querySelector('.t').innerText, r.querySelector('.r b').innerText, r.querySelector('.r small').innerText]));
      assert.deepEqual(rows, [
        ['You paid for Max', 'Out $30.00', 'then Max owes you $40.00'],
        ['Max paid you', 'In $20.00', 'then Max owes you $10.00'],
        ['Max paid for you', 'In $20.00', 'then Max owes you $30.00']], 'newest first, with where you stood (November’s couch counts)');
      assert.deepEqual(await fit(), [], `record at ${width}px`);
      if (process.env.SHOTS) { await p.waitForTimeout(800); await p.screenshot({ path: `${process.env.SHOTS}/record-${width}.png`, fullPage: true }); }
      // filters
      await p.click('[data-recf="in"]'); await p.waitForTimeout(100);
      assert.equal((await p.$$('.rec-row')).length, 2);
      await p.click('[data-recf="out"]'); await p.waitForTimeout(100);
      assert.equal((await p.$$('.rec-row')).length, 1);
      await p.click('[data-recf=""]'); await p.waitForTimeout(100);
      // the month before: the couch
      await p.click('.rec-nav [data-recm]:first-of-type'); await p.waitForTimeout(100);
      assert.match(await p.innerText('.rec-nav b'), /November 2026/);
      assert.match(await p.innerText('.rec-line'), /^1 entry · \$50\.00 out · \$0\.00 back in$/);
      assert.equal(await p.evaluate(() => document.querySelector('.rec-nav [data-recm]:first-of-type').disabled), true, 'nothing before the first month');
      // download this month
      if (width === 390) {
        const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#recCsv')]);
        const csv = fs.readFileSync(await dl.path(), 'utf8').split('\n');
        assert.match(dl.suggestedFilename(), /money record 2026-11\.csv$/);
        assert.equal(csv[0], '"Date","Friend","What happened","Description","Group","Out","In","Balance after (+ they owe you)"');
        assert.equal(csv[1], '"2026-11-20","Max Fern","You paid for Max Fern","Couch","","50.00","","50.00"');
      }
      // the friend page starts with your record
      await p.click('[data-tab="friends"]'); await p.waitForTimeout(200);
      await p.locator('[data-friend]', { hasText: 'Max' }).first().click(); await p.waitForSelector('.f-rec'); await p.waitForTimeout(500);
      assert.deepEqual(await p.$$eval('.f-rec b', bs => bs.map(b => b.innerText)), ['$80.00', '$40.00', '$40.00'], 'out $50+$30, back in $20+$20, still owed $40');
      assert.match(await p.innerText('.f-rec + .note'), /Last payment: Max paid you \$20\.00 on Dec\.? 3\. 4 entries in all\./);
      assert.deepEqual(await fit(), [], `friend at ${width}px`);
      if (process.env.SHOTS) { await p.waitForTimeout(1500); await p.screenshot({ path: `${process.env.SHOTS}/friend-${width}.png`, fullPage: true }); }
      // remembered: Activity opens on the record next time
      await p.click('[data-tab="activity"]'); await p.waitForSelector('.rec-row');
      await ctx.close();
    }
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    if (browser) await browser.close().catch(() => {});
    const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone;
    fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('Settings: the same groups in the same order as the other apps, and Look is Auto, Day or Night', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const prof = page.slice(page.indexOf('function openProfile(){'), page.indexOf('/* ================= delete my data'));
  assert.match(prof, /head\('Settings'\)/);
  const order = [...prof.matchAll(/<h3 class="setg"[^>]*>([^<]+)<\/h3>/g)].map(m => m[1]);
  assert.deepEqual(order, ['Look', 'Reminders', 'You', 'Split it', 'Your other apps and assistants', 'Your data', 'About']);
  assert.match(prof, /\['auto','Auto'\],\['light','Day'\],\['dark','Night'\]/);
});
