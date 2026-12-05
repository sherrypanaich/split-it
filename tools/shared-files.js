#!/usr/bin/env node
// Split it, Budget it and Home it keep a few files exactly the same (links.js, the "Your apps" button, and in Split it
// and Budget it the accounts, notifications and QR code). shared-files.json lists them with a fingerprint of each, and
// a test fails when one of them changes here, as a reminder to copy the change to the other apps too.
//
//   node tools/shared-files.js            after changing a shared file (and copying it to the other apps): new fingerprints
//   node tools/shared-files.js check      before a release: compares the shared files with the other apps' folders
//                                         next to this one (or the folders given after "check")
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..'), LIST = path.join(ROOT, 'shared-files.json');
const NAMES = ['split-it', 'Split-it', 'budget-it', 'Budget-it', 'home-it', 'Home-it', 'drive-it', 'Drive-it'];
const hash = file => { try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; } };
const read = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'shared-files.json'), 'utf8')); } catch { return null; } };

function update() {
  const list = read(ROOT);
  for (const f of Object.keys(list.files)) { const h = hash(path.join(ROOT, f)); if (!h) throw new Error(f + ' is listed but missing'); list.files[f] = h; }
  fs.writeFileSync(LIST, JSON.stringify(list, null, 2) + '\n');
  console.log('Updated shared-files.json: ' + Object.keys(list.files).join(', '));
}

// -> { others: [{ dir, name }], rows: [{ file, here, there: { dir: 'same'|'different'|'missing' } }], same: bool }
function check(dirs) {
  const mine = read(ROOT), real = fs.realpathSync(ROOT);
  const others = (dirs && dirs.length ? dirs : NAMES.map(n => path.join(ROOT, '..', n)))
    .filter(d => fs.existsSync(path.join(d, 'shared-files.json')) && fs.realpathSync(d) !== real)
    .filter((d, i, all) => all.findIndex(x => fs.realpathSync(x) === fs.realpathSync(d)) === i)
    .map(dir => ({ dir, name: path.basename(dir), list: read(dir) }));
  let same = true;
  const rows = Object.keys(mine.files).map(file => {
    const here = hash(path.join(ROOT, file)), there = {};
    for (const o of others) {
      if (!o.list || !o.list.files || !(file in o.list.files)) continue;   // not shared with that one
      const h = hash(path.join(o.dir, file)); there[o.name] = !h ? 'missing' : h === here ? 'same' : 'different';
      if (there[o.name] !== 'same') same = false;
    }
    return { file, here, there };
  });
  return { others, rows, same };
}

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd) update();
  else if (cmd === 'check') {
    const r = check(rest);
    if (!r.others.length) { console.log('No other apps found next to this one. Give their folders: node tools/shared-files.js check ../Budget-it ../Home-it'); process.exit(0); }
    for (const x of r.rows) console.log(x.file.padEnd(16) + Object.entries(x.there).map(([n, v]) => n + ' ' + v).join(', '));
    console.log(r.same ? 'All shared files match.' : 'Some shared files differ. Copy the newer one to the others, then run node tools/shared-files.js in each.');
    process.exit(r.same ? 0 : 1);
  } else { console.log('Use: node tools/shared-files.js [check [folders...]]'); process.exit(1); }
}
module.exports = { check, hash, update };
