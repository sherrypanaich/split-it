// v2.7.0 look: the glowing home card and a friend's page fit a small phone, with nothing past the edge
// and no button's words run past its tile. Needs Playwright with Chromium; skipped without it.
// Run with: node --test test/new-look.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'server.js');
const PAGE = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const css = PAGE.slice(PAGE.indexOf('<style>'), PAGE.indexOf('</style>'));
let pw = null, why = false;
try { pw = require('playwright'); if (!fs.existsSync(pw.chromium.executablePath())) why = 'Chromium for Playwright is not installed'; }
catch { why = 'Playwright is not installed'; }
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

test('the home card glows when you are owed or even, and is alert-soft when you owe', () => {
  assert.match(css, /\.hero\.v2:not\(\.sm\)\.up,html:not\(#_\) \.hero\.v2:not\(\.sm\)\.even\{background:var\(--glow\)/);
  assert.match(css, /\.hero\.v2:not\(\.sm\)\.down\{background:var\(--alert-soft\)/);
  assert.match(css, /nav\.tabs \.tab\[aria-current="page"\]\{background:var\(--surface-200\)/);
  // every detail shows: second lines wrap, and a long group or friend name gets two lines before any “…”
  assert.match(css, /html:not\(#_\) \.row \.m\{white-space:normal/);
  assert.match(css, /:is\(\.gcard b\.ell,\.row \.t\.ell\)\{white-space:normal;display:-webkit-box;-webkit-line-clamp:2/);
});

test('notices are plain cards: no edge on one side', () => {
  assert.ok(!/\.banner\{[^}]*border-left:\s*[2-9]px/.test(css.replace(/\s+/g, ' ')), 'the amber left edge is gone');
  assert.match(css, /html:not\(#_\) \.banner\{background:var\(--surface-100\);border:1px solid var\(--line\)/);
});

test('a friend\'s page and the home card fit a 320px and a 390px phone', { skip: why, timeout: 120000 }, async () => {
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-look-'));
  const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`;
  const env = { ...process.env, DATA_DIR: path.join(DIR, 'data'), PORT: String(PORT), HOST: '127.0.0.1', UPDATE_CHECK: 'off', RESEND_API_KEY: '',
    GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_URL: '', BACKUP_COPY_DIR: '', RATES_URL: 'http://127.0.0.1:9/none' };
  spawnSync(process.execPath, [SERVER, 'add-user', 'Olivia'], { env, input: 'some-password\n' });
  const proc = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  const errors = [];
  try {
    await new Promise((res, rej) => { let out = ''; const t = setTimeout(() => rej(new Error('server did not start: ' + out)), 15000);
      proc.stdout.on('data', d => { out += d; if (/running at/.test(out)) { clearTimeout(t); res(); } }); proc.on('exit', c => rej(new Error('server stopped (' + c + '): ' + out))); });
    const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Olivia', password: 'some-password' }) });
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    const api = async (method, url, body) => (await fetch(BASE + url, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
    const A = (await api('GET', '/api/me')).uid, now = Date.now(), day = new Date().toISOString().slice(0, 10);
    const set = (p, data) => ({ op: 'set', path: p, data });
    // a long name and a big number: the hardest case for the two-by-two buttons and the card
    await api('POST', '/api/write', { ops: [set('people/' + A, { joinedAt: now - 30 * 864e5 })] });
    await api('POST', '/api/write', { ops: [set(`data/users/${A}/root/friends/f_long`, { kind: 'contact', name: 'Maximiliana Featherstonehaugh', addedAt: now })] });
    await api('POST', '/api/write', { ops: [set(`data/users/${A}/root/entries/e_big`, { kind: 'expense', title: 'Couch', amount: 2469134, paidBy: A,
      split: { [A]: 1234567, f_long: 1234567 }, splitMode: 'exact', people: [A, 'f_long'], friendId: 'f_long', date: day, createdAt: now, addedBy: A })] });

    browser = await pw.chromium.launch();
    for (const width of [320, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
      const [k, ...v] = cookie.split('=');
      await ctx.addCookies([{ name: k, value: v.join('='), domain: '127.0.0.1', path: '/' }]);
      await ctx.addInitScript(() => { try { localStorage.setItem('hs.news', 'seen'); } catch (e) {} });
      const p = await ctx.newPage(); p.setDefaultTimeout(10000);
      p.on('pageerror', e => errors.push(`${width}: ${e}`)); p.on('dialog', d => d.dismiss().catch(() => {}));
      await p.goto(BASE + '/');
      if (await p.locator('text=Get started').count()) await p.click('text=Get started');
      await p.waitForSelector('#tabs:not([hidden])', { timeout: 15000 });
      // nothing on the page reaches past the right edge
      const fit = () => p.evaluate(() => {
        const W = document.documentElement.clientWidth, bad = [];
        if (document.documentElement.scrollWidth > W) bad.push('page is ' + document.documentElement.scrollWidth + 'px wide');
        for (const el of document.querySelectorAll('#app *')) {
          const b = el.getBoundingClientRect(); if (!b.width || getComputedStyle(el).visibility === 'hidden') continue;
          if (el.closest('.swipe,.hscroll,[data-swipe]')) continue;
          if (b.right > W + 0.5) bad.push(`${el.tagName.toLowerCase()}.${el.className} ends at ${Math.round(b.right)}`);
        }
        return bad;
      });
      await p.waitForSelector('.hero.v2:not(.sm)');
      assert.deepEqual(await fit(), [], `home at ${width}px`);
      const hero = await p.evaluate(() => { const h = document.querySelector('.hero.v2:not(.sm)'); return { cls: h.className, bg: getComputedStyle(h).backgroundColor, num: h.querySelector('.num').scrollWidth <= h.querySelector('.num').clientWidth + 1 }; });
      assert.match(hero.cls, /\bup\b/, 'Olivia is owed');
      assert.ok(hero.num, `the home number fits its card at ${width}px`);

      // the tab bar is the same bar as in Budget it, Home it and Drive it: 60px items, 12px labels, a 56px round Add,
      // 24px icons, and the filled icon on the page you're on
      const bar = await p.evaluate(() => { const ts = [...document.querySelectorAll('nav.tabs .tab:not(.railonly)')], add = document.querySelector('nav.tabs .add').getBoundingClientRect();
        return { n: ts.length, h: ts.map(t => Math.round(t.getBoundingClientRect().height)), font: ts.map(t => getComputedStyle(t).fontSize), add: [Math.round(add.width), Math.round(add.height)],
          icon: ts.map(t => { const on = t.getAttribute('aria-current') === 'page', i = t.querySelector(on ? '.i1' : '.i0'); return i && getComputedStyle(i).display !== 'none' && Math.round(i.getBoundingClientRect().width); }),
          here: ts.filter(t => t.getAttribute('aria-current') === 'page').map(t => t.dataset.tab),
          rail: getComputedStyle(document.getElementById('railSet')).display }; });
      assert.equal(bar.n, 4); assert.equal(bar.rail, 'none', 'Settings in the bar is for the laptop side bar only');
      assert.ok(bar.h.every(h => h >= 60), 'tab heights ' + bar.h);
      assert.ok(bar.font.every(f => f === '12px'), 'labels ' + bar.font); assert.deepEqual(bar.add, [56, 56]);
      assert.ok(bar.icon.every(w => w === 24), 'one 24px icon per tab, filled on the current page: ' + bar.icon);
      assert.deepEqual(bar.here, ['home']);
      await p.click('[data-tab="friends"]'); await p.waitForTimeout(200);
      await p.locator('[data-friend]', { hasText: 'Maximiliana' }).first().click();
      await p.waitForSelector('.facts #fPart'); await p.waitForTimeout(700);   // let the page finish sliding in
      assert.deepEqual(await fit(), [], `friend page at ${width}px`);
      const buttons = await p.evaluate(() => [...document.querySelectorAll('.facts .btn')].map(b => ({ id: b.id, text: b.innerText.trim(),
        twoLinesAtMost: b.getBoundingClientRect().height <= 64, inside: b.scrollWidth <= b.clientWidth + 1, h: b.getBoundingClientRect().height, sw: b.scrollWidth, cw: b.clientWidth })));
      assert.deepEqual(buttons.map(b => b.id), ['fAdd', 'fSettle', 'fRemind', 'fPart'], 'owed: all four actions, two by two');
      assert.match(buttons[3].text, /Maximiliana paid some/);
      for (const b of buttons) assert.ok(b.twoLinesAtMost && b.inside, `"${b.text}" fits its tile at ${width}px ${JSON.stringify(b)}`);
      await ctx.close();
    }
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    if (browser) await browser.close().catch(() => {});
    const gone = new Promise(r => proc.on('exit', r)); proc.kill(); await gone;
    fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
