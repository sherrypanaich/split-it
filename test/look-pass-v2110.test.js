// v2.11.0 look pass: two columns from a small laptop's width, readable single lists, exact amounts on take-over.
// Reads the page's source, so it runs anywhere.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const PAGE = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

test('from 880px wide the page is two columns with the narrow side bar kept', () => {
  assert.match(PAGE, /@media \(min-width:880px\) and \(max-width:1099\.98px\)\{[^@]*html:not\(#_\) \.dash\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
});

test('a page that is one list keeps a readable width on a laptop', () => {
  assert.match(PAGE, /@media \(min-width:880px\)\{html:not\(#_\) \.wrap:not\(:has\(\.dash\)\)>\*\{max-width:680px\}\}/);
});

test('taking over a bill split by exact amounts moves the amount of the person who left', () => {
  const i = PAGE.indexOf('async function takeOver('), src = PAGE.slice(i, PAGE.indexOf('\n}\n', i));
  assert.match(src, /if\(inp\.exact && who in inp\.exact\)/);
  assert.match(src, /if\(heir\) inp\.exact\[heir\] = \(inp\.exact\[heir\]\|\|0\) \+ v;/);
});

test('friend page totals count every row by its sign, like Home does', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(html.includes('const lent = rec.filter(x=>x.v>0).reduce((t,x)=>t+x.v,0), back = rec.filter(x=>x.v<0).reduce((t,x)=>t-x.v,0);'));
});
