// The smaller data files (assistant sign-ins, pay links, claims): read and written safely.
// A damaged file is never quietly replaced by an empty one: it is kept as NAME.damaged-<time>, the copy NAME.bak
// (refreshed once a day by the backup, only from a file that reads) is put back if there is one, and the owner is told.
'use strict';
const fs = require('fs');
const path = require('path');

const damaged = [];   // { file, kept, from, at }: shown to the owner (server.js ownerAlerts)
function readJson(file, empty, looksRight = d => !!d && typeof d === 'object' && !Array.isArray(d)) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return empty(); throw e; }
  try { const d = JSON.parse(text); if (looksRight(d)) return d; } catch {}
  const name = path.basename(file), kept = file + '.damaged-' + Date.now();
  try { fs.renameSync(file, kept); } catch {}
  let data = empty(), from = null;
  try { const d = JSON.parse(fs.readFileSync(file + '.bak', 'utf8')); if (looksRight(d)) { fs.copyFileSync(file + '.bak', file); fs.chmodSync(file, 0o600); data = d; from = name + '.bak'; } } catch {}
  damaged.push({ file: name, kept: path.basename(kept), from, at: Date.now() });
  console.error(`${name} was damaged. It was kept as ${path.basename(kept)}${from ? ` and put back from ${from}` : ', and there was no copy to put back'}.`);
  return data;
}
// Atomic, owner-only
function writeJson(file, obj) { const t = file + '.tmp'; fs.writeFileSync(t, JSON.stringify(obj), { mode: 0o600 }); fs.renameSync(t, file); }
// The daily .bak, made only from a file that reads (and, with keep(d) false, not from one that has lost everything)
function refreshBak(file, keep = () => true) {
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (!keep(d)) return false; fs.copyFileSync(file, file + '.bak'); fs.chmodSync(file + '.bak', 0o600); return true; } catch { return false; }
}
module.exports = { readJson, writeJson, refreshBak, damaged };
