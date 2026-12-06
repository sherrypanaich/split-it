// v2.10.0 look pass: chores, the money record, a group's month, the tablet rail and the first day.
// These read the page's source, so they run anywhere. Run with: node --test test/look-pass-v2100.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const PAGE = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const css = PAGE.slice(PAGE.indexOf('<style>'), PAGE.indexOf('</style>'));
const between = (a, b) => { const i = PAGE.indexOf(a); assert.ok(i >= 0, 'not found: ' + a); return PAGE.slice(i, PAGE.indexOf(b, i + a.length)); };

test('a chore keeps its whole name: the due date sits on the second line with whose turn it is', () => {
  assert.match(PAGE, /<div class="m chorem"><span>/);
  assert.match(css, /html:not\(#_\) \.chorem\{display:flex;flex-wrap:wrap/);
});

test('a group page says what the group spent this month and your share of it', () => {
  const g = between('function viewGroup(', '\nfunction ');
  assert.match(g, /spent, everyone<\/small>/);
  assert.match(g, /<small>Your share<\/small>/);
  assert.match(g, /e\.kind!=='payment'/);   // paying a friend back is not spending
});

test('a money record row is two lines: what and how much, then the details', () => {
  assert.match(css, /html:not\(#_\) \.rec-row\{display:grid/);
});

test('the side rail runs the full height with Settings at the bottom from tablet width up', () => {
  assert.match(css, /@media \(min-width:760px\)\{[^@]*nav\.tabs \.in\{[^}]*height:100%/);
});

test('the first day shows one short list of first steps instead of three empty boxes', () => {
  const home = between('function viewHome(', '\nfunction ');
  assert.match(home, /const firstDay = canWrite && !myGroups\(\)\.length && !friendIds\(\)\.length && !alive\(myEntries\(\)\)\.length;/);
  assert.match(home, /if\(!firstDay\) h \+= newsCard\(\);/);   // no What's new card on day one
  assert.match(home, /if\(firstDay\)\{/);
  assert.match(home, /<h2>Get started<\/h2>/);
  for (const id of ['newGroup', 'addFriend', 'firstAdd']) assert.match(home, new RegExp("step\\(\\d, '" + id + "'"));
  assert.match(PAGE, /on\('#firstAdd','onclick',\(\)=>document\.getElementById\('addBtn'\)\.click\(\)\)/);
});

test('on a laptop the right column starts level with the left, and two groups share a phone row', () => {
  assert.match(css, /@media \(min-width:1100px\)\{html:not\(#_\) \.dash \.col-side>\.sec-h:first-child\{margin-top:8px\}\}/);
  assert.match(css, /\.gcards>\.gcard:first-child:nth-last-child\(2\),html:not\(#_\) \.gcards>\.gcard:nth-child\(2\):last-child\{flex:1 1 0;width:auto;min-width:0\}/);
});

test('an on/off switch sits at the right with a dark knob, as in Home it and Drive it', () => {
  assert.match(css, /html:not\(#_\) \.toggle input\[type=checkbox\]\{order:2;margin:0;background:var\(--surface-200\);border:2px solid var\(--line-strong\)\}/);
  assert.match(css, /html:not\(#_\) \.toggle input\[type=checkbox\]:checked::after\{background:var\(--on-glow\)\}/);
});

test('on a small phone nothing is cut or overlaps: spend strip, rows of buttons, statement amounts, split choices', () => {
  assert.match(css, /@media \(max-width:379px\)\{html:not\(#_\) \.tiles\.one \.tile svg\{display:none\}\}/);
  const small = css.slice(css.indexOf('@media (max-width:359px){'));
  for (const sel of ['.gacts .btn{font-size:15px', '.sheet .foot .btn{font-size:15px}', '.sheet .foot .btn.primary:not(:only-child){flex:1.4}', '.stm-sum.big b{font-size:1rem', '.seg.five button{font-size:13px']) assert.ok(small.includes(sel), sel);
});

test('the letter on a coloured circle is the one that is easier to read: dark on every one of the eight colours', () => {
  const src = between('const inkOn = hex =>', '\nconst ') ;
  const inkOn = new Function(src + '; return inkOn;')();
  const colors = JSON.parse(PAGE.match(/const COLORS = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  assert.equal(colors.length, 8);
  for (const c of colors) assert.equal(inkOn(c), '#1B1830', c);
  assert.equal(inkOn('#1B1830'), '#FFFFFF');
  assert.equal(inkOn('#2A2456'), '#FFFFFF');
});

test('a short window keeps every tab in reach: the side bar tightens, drops the logo and scrolls as a last resort', () => {
  const short = css.slice(css.indexOf('@media (min-width:760px) and (max-height:560px){'));
  assert.ok(short.includes("html:not(#_) nav.tabs .in .tab{flex:0 1 64px;min-height:40px;padding-block:2px}"));
  assert.ok(short.includes('{overflow-y:auto;scrollbar-width:none}'));
  assert.ok(short.includes("@media (min-width:760px) and (max-height:480px){html:not(#_) nav.tabs .in .brand{display:none}"));
});

test('Delete is an outlined red button, as in Budget it and Drive it, not a filled one where Save usually sits', () => {
  assert.ok(css.trimEnd().endsWith('html:not(#_) .btn.danger{background:transparent;color:var(--alert-ink);border-color:var(--alert-ink)}') || css.includes('\nhtml:not(#_) .btn.danger{background:transparent;color:var(--alert-ink);border-color:var(--alert-ink)}\n'));
  assert.ok(css.lastIndexOf('.btn.danger{background:transparent') > css.lastIndexOf('.btn.danger{background:var(--alert)'), 'the outlined rule comes last');
});

test('an amount from ten thousand up in the three small tiles is set smaller on a phone, not cut', () => {
  assert.match(PAGE, /const tileAmt = c => \{ const t = money\(c\); return `<b\$\{t\.length > 10 \? ' class="xlong"' : t\.length > 9 \? ' class="long"' : ''\}>\$\{t\}<\/b>`; \};/);
  assert.equal((PAGE.match(/\$\{tileAmt\(/g) || []).length, 9);
  assert.match(css, /@media \(max-width:480px\)\{html:not\(#_\) \.stm-sum b\.long\{font-size:\.94rem;letter-spacing:-\.02em\}html:not\(#_\) \.stm-sum b\.xlong\{font-size:\.84rem;letter-spacing:-\.02em\}\}/);
});

test('with a mouse a button answers when the pointer is over it, and only where there is a mouse', () => {
  const hov = css.slice(css.indexOf('@media (hover:hover){'));
  assert.ok(hov.includes("html:not(#_) .btn:not(.primary):not(.danger):not(:disabled):hover{background:var(--surface-200)}"));
  assert.ok(hov.includes("html:not(#_) .btn.primary:not(:disabled):hover{filter:brightness(1.08)}"));
  assert.ok(hov.includes("html:not(#_) .btn.danger:not(:disabled):hover{background:var(--alert-soft)}"));
});

test('the join page carries the same tab icon as the sign-in page', () => {
  const rd = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
  const join = rd('join.html'), login = rd('login.html');
  const icons = s => s.split('\n').filter(l => /<link rel="(icon|apple-touch-icon)"/.test(l)).join('\n');
  assert.ok(icons(login).length > 0);
  assert.equal(icons(join), icons(login));
});

test('on Home, Balances lead the side column (first screen on a laptop) and the phone order stays Needs you, Balances, Your groups', () => {
  const home = between("if(todo.length) h += `<div class=\"sec-h\"><h2>Needs you</h2>", '// what a filled-in bill covers');
  const side = home.indexOf('<div class="col-side">'), bal = home.indexOf('<h2>Balances</h2>'), grp = home.indexOf('<h2>Your groups</h2>'), rec = home.indexOf('<h2>Recent</h2>');
  assert.ok(side > 0 && side < bal && bal < grp && grp < rec, 'side column opens before Balances, then groups, then Recent');
});

test('on a laptop Enter in a pop-up box presses its main button; phones are left alone and guarded buttons are never pressed', () => {
  const i = PAGE.indexOf("// On a laptop, Enter in a pop-up's box presses its main button");
  assert.ok(i > 0);
  const h = PAGE.slice(i, PAGE.indexOf('});', i));
  assert.ok(h.includes("!matchMedia('(pointer:fine)').matches"), 'only with a mouse or trackpad');
  assert.ok(h.includes('e.defaultPrevented'), 'a box with its own Enter (a search, add a name) keeps it');
  assert.ok(h.includes("seen.find(b => 'enter' in b.dataset) || (main.length === 1 && !('noenter' in main[0].dataset) ? main[0] : null)"));
  assert.ok(h.includes('!go.disabled'), 'a Save that is switched off stays off');
});
