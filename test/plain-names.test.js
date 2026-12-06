// v2.8.1: a charge that came from the bank reads in plain words, long names stay on the screen, and the dots between
// details never hang at the end of a line. The screen part needs Playwright with Chromium; it is skipped without it.
// Run with: node --test test/plain-names.test.js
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
let pw = null, why = false;
try { pw = require('playwright'); if (!fs.existsSync(pw.chromium.executablePath())) why = 'Chromium for Playwright is not installed'; }
catch { why = 'Playwright is not installed'; }
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

test('bank text becomes a plain name, and a title someone typed is left alone', () => {
  const a = PAGE.indexOf('// ---- Names as people say them'), z = PAGE.indexOf('function normEntry(');
  assert.ok(a > 0 && z > a, 'the names block sits just before normEntry');
  const { nice } = new Function(PAGE.slice(a, z) + '\nreturn { nice };')();
  for (const [raw, want] of [['COSTCO WHOLESALE W1265 BRAMPTON ON', 'Costco'], ['REAL CDN SUPERSTORE #1520 BRAMPTON ON', 'Real Canadian Superstore'], ['JANE DOE -40213', 'Jane Doe'],
    ['UBER* EATS PENDING TORONTO ON', 'Uber Eats'], ['Dinner at Kinka', 'Dinner at Kinka'], ['U Haul', 'U Haul'], ['Hydro (Alectra Utilities)', 'Hydro (Alectra Utilities)'], ['IKEA', 'IKEA'], ['', '']]) {
    assert.equal(nice(raw), want, raw);
    assert.equal(nice(want), want, 'twice: ' + want);
  }
  // every entry and every "To split" charge goes through it on the way in
  assert.match(PAGE, /if\(e\.title\) e\.title = nice\(e\.title\);/);
  assert.match(PAGE, /\.map\(x=>\(\{\.\.\.x, title:nice\(x\.title\)\}\)\)/);
});

test('long names wrap instead of running off the edge, and a link in a sentence keeps the space before it', () => {
  const css = PAGE.slice(PAGE.indexOf('<style>'), PAGE.indexOf('</style>'));
  assert.match(css, /html:not\(#_\) \.chips:not\(\.scroll\)>\.chip\{max-width:100%/);
  assert.match(css, /html:not\(#_\) \.top h1\.ell\{white-space:normal;display:-webkit-box;-webkit-line-clamp:2/);
  assert.match(css, /html:not\(#_\) :is\(\.note,\.qhint,p\) \.link\{padding-block:10px!important;margin-block:-10px!important\}/);   // no sideways margin: it would eat the space before the link
  assert.match(PAGE, /function dotify\(root\)/);
});

test('on a phone: plain names in To split and in a group, nothing past the edge, no dot hanging', { skip: why, timeout: 120000 }, async () => {
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'split-it-names-'));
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
    await api('POST', '/api/write', { ops: [set(`${root}/friends/f_long`, { kind: 'contact', name: 'Harpreet from the old Brampton place', addedAt: now - 60 * 864e5 })] });
    await api('POST', '/api/write', { ops: [set(`${root}/entries/e1`, { kind: 'expense', title: 'REAL CDN SUPERSTORE #1520 BRAMPTON ON', amount: 18244, paidBy: A, split: { [A]: 9122, f_long: 9122 }, splitMode: 'exact',
      people: [A, 'f_long'], friendId: 'f_long', date: '2026-12-02', createdAt: now - 3 * 864e5, addedBy: A })] });
    const key = /(hsk_\S+)/.exec(spawnSync(process.execPath, [SERVER, 'mcp-key', 'Olivia'], { env, encoding: 'utf8' }).stdout)[1];
    const sent = await (await fetch(BASE + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'inbox_add', arguments: { title: 'COSTCO WHOLESALE W1265 BRAMPTON ON', amount: 184.2, currency: 'CAD', date: '2026-12-04', ref: 'bud_tx_1', from: 'Budget it' } } }) })).json();
    assert.ok(!sent.result.isError, JSON.stringify(sent));

    browser = await pw.chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', timezoneId: 'America/Toronto' });
    const [k, ...v] = cookie.split('=');
    await ctx.addCookies([{ name: k, value: v.join('='), domain: '127.0.0.1', path: '/' }]);
    // the What's new card quotes a bank name on purpose, so it is marked as read (whatever version the page is on)
    await ctx.addInitScript(v => { try { localStorage.setItem('hs.news', v); } catch (e) {} }, /const NEWS = \{ v:'([\d.]+)'/.exec(PAGE)[1]);
    const p = await ctx.newPage(); p.setDefaultTimeout(10000);
    await p.clock.setFixedTime(new Date('2026-12-05T10:00:00-05:00'));
    p.on('pageerror', e => errors.push(String(e))); p.on('dialog', d => d.dismiss().catch(() => {}));
    await p.goto(BASE + '/');
    if (await p.locator('text=Get started').count()) await p.click('text=Get started');
    await p.waitForSelector('#homeRec');
    const leaks = () => p.evaluate(() => { const W = document.documentElement.clientWidth, bad = [];
      if (document.documentElement.scrollWidth > W) bad.push('page is ' + document.documentElement.scrollWidth + 'px wide');
      for (const el of document.querySelectorAll('#app *, #layer *')) { const b = el.getBoundingClientRect(); if (!b.width) continue; if (b.right > W + 0.5) bad.push(`${el.tagName.toLowerCase()}.${el.className} ends at ${Math.round(b.right)}`); }
      const w = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) { const t = n.textContent; let i = -1;
        while ((i = t.indexOf(' · ', i + 1)) >= 0) { const at = (a, z) => { const r = document.createRange(); r.setStart(n, a); r.setEnd(n, z); const q = r.getClientRects(); return q.length ? q[q.length - 1] : null; };
          const dot = at(i + 1, i + 2), before = i > 0 ? at(i - 1, i) : null, after = i + 3 < t.length ? at(i + 3, i + 4) : null;
          if (dot && ((before && before.top < dot.top - 4) || (after && after.top > dot.top + 4))) bad.push('a dot hangs: ' + t.slice(0, 40)); } }
      return [...new Set(bad)].slice(0, 6); });
    const body = () => p.evaluate(() => document.body.innerText);
    // Home: the charge from Budget it reads Costco, and nothing from the bank shows
    assert.match(await body(), /To split: Costco\b/);
    assert.doesNotMatch(await body(), /COSTCO WHOLESALE|REAL CDN/);
    assert.deepEqual(await leaks(), [], 'Home');
    // Friends: the long name wraps, the expense reads in plain words, the line under the name is the last thing between you
    await p.click('[data-tab="friends"]'); await p.waitForSelector('[data-friend]');
    assert.match(await p.innerText('[data-friend="f_long"]'), /Harpreet from the old Brampton place/);
    assert.deepEqual(await leaks(), [], 'Friends');
    await p.click('[data-friend="f_long"]'); await p.waitForSelector('.top h1'); await p.waitForTimeout(600);   // the page slides in
    assert.match(await body(), /Real Canadian Superstore/);
    const h1 = await p.$eval('.top h1', el => ({ cut: el.scrollWidth > el.clientWidth + 1, text: el.innerText }));
    assert.ok(!h1.cut, 'the page title is not cut off: ' + h1.text);
    assert.deepEqual(await leaks(), [], 'a friend’s page');
    assert.deepEqual(errors, []);
  } finally { if (browser) await browser.close(); proc.kill(); fs.rmSync(DIR, { recursive: true, force: true }); }
});

test('the notes have v2.8.1, and the version is the newest entry in the notes', () => {
  const notes = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
  assert.match(notes, /^## v2\.8\.1 · /m);
  // not pinned to one number, so the next release doesn't fail here
  const top = /^## v(\d+\.\d+\.\d+) · /m.exec(notes)[1].replace(/\./g, '\\.');
  assert.match(fs.readFileSync(SERVER, 'utf8'), new RegExp("const VERSION = '" + top + "'"));
  assert.match(PAGE, new RegExp("const NEWS = \\{ v:'" + top + "'"));
});
