// Feels like an app on a phone: nothing slides sideways, and iPhone date boxes fit their column. Run with: node --test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const css = PAGE.slice(PAGE.indexOf('<style>'), PAGE.indexOf('</style>'));

test('the page never slides sideways or bounces past its ends', () => {
  assert.match(css, /html\{overflow-x:hidden;overscroll-behavior:none\}/);
  assert.match(css, /@supports \(overflow-x:clip\)\{html,body\{overflow-x:clip\}\}/);
});

test('a sheet only moves up and down, and keeps its drag to itself', () => {
  assert.match(css, /\.sheet\{[^}]*overscroll-behavior:contain/);
  assert.match(css, /\.sheet\{overflow-x:hidden;overflow-y:auto;touch-action:pan-y pinch-zoom\}/);
});

test('iPhone date boxes fit their column instead of drawing at their own width', () => {
  assert.match(css, /\.in:is\(\[type=date\][^{]*\{-webkit-appearance:none;appearance:none;display:block;max-width:100%/);
});
