// The files Split it, Budget it and Home it share (shared-files.json): a change here has to go to the other apps too.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { hash } = require('../tools/shared-files');

const ROOT = path.join(__dirname, '..'), list = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared-files.json'), 'utf8'));

test('the shared files are the ones the other apps have', () => {
  assert.ok(Object.keys(list.files).includes('links.js') && Object.keys(list.files).includes('public/apps.js'));
  for (const [file, want] of Object.entries(list.files))
    assert.equal(hash(path.join(ROOT, file)), want, `${file} is shared with the other apps and changed here. Copy the change to Split it, Budget it and Home it, then run node tools/shared-files.js in each (node tools/shared-files.js check compares them).`);
});
