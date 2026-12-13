#!/usr/bin/env node
// Split it server. No dependencies, needs Node 18 or newer.
//
//   node server.js                 start the app (PORT, HOST, DATA_DIR env vars are optional)
//   node server.js add-user NAME   add a housemate (asks for a password); or send an invite link from the app
//   node server.js set-password NAME
//   node server.js list-users
//   node server.js remove-user NAME   (signs them out everywhere; their past expenses stay)
//   node server.js code-off NAME      turn off someone's sign-in code (they lost their phone)
//   node server.js backup FILE.zip    write a full backup (data, sign-ins, photos) to a zip file (locked when BACKUP_PASSPHRASE is set)
//   node server.js restore FILE       put a backup back (.zip, .locked or a daily db .json), from a file on this computer
// These work while the app is running: the command hands the job to the running app.
//
// The owner can do all of the people and backup things from the app too: tap your picture, then "Run Split it".
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const zlib = require('zlib');
const net = require('net');
const push = require('./push');
const POINTS = require('./points');
// Phone notifications only go to public https addresses (push.js). PUSH_ALLOW names others to allow, split by commas.
const PUSH_ALLOW = (process.env.PUSH_ALLOW || '').split(',').map(x => { try { return new URL(x.trim()).origin; } catch { return ''; } }).filter(Boolean);
const { sessionKey, sessionGet, sessionDrop, migrateSessions, slideSession } = require('./accounts');

const VERSION = '2.11.0';
const STARTED = Date.now();

// Optional settings file next to this one: KEY=value per line (see split-it.env.example).
try {
  for (const line of fs.readFileSync(path.join(__dirname, 'split-it.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch (e) { if (e.code !== 'ENOENT') console.error('Couldn’t read split-it.env:', e.message); }
const PORT = +process.env.PORT || 8080;
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PUBLIC = path.join(__dirname, 'public');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const PUSH_FILE = path.join(DATA_DIR, 'push.json');
const PUSH_KEYS_FILE = path.join(DATA_DIR, 'push-keys.json');
const PUSH_CONTACT = process.env.PUSH_CONTACT || 'mailto:split-it@example.com';
const REMIND_HOUR = +process.env.REMIND_HOUR || 9;   // bill reminders go out after this hour, in the TZ time zone
// The money everything is kept in: balances, bills, notifications, the calendar and the assistant. One per install.
// A trip group can still pay in another currency; those amounts are turned into this one when they're added.
const HOME = (() => {
  const c = String(process.env.HOME_CURRENCY || 'CAD').trim().toUpperCase();
  try { if (/^[A-Z]{3}$/.test(c)) { new Intl.NumberFormat('en-CA', { style: 'currency', currency: c }); return c; } } catch {}
  console.log(`HOME_CURRENCY=${c} isn’t a currency code like CAD, USD or EUR. Using CAD.`); return 'CAD';
})();
// A second place for backups that isn't this laptop's data folder: a USB drive, or a folder a sync app
// (Dropbox, Syncthing, Nextcloud...) sends elsewhere. The records go there every 6 hours (one file a day, 14 days kept),
// and each receipt photo is copied into its photos/ folder once.
const BACKUP_COPY_DIR = (process.env.BACKUP_COPY_DIR || '').trim() ? path.resolve(process.env.BACKUP_COPY_DIR.trim()) : null;
// With BACKUP_PASSPHRASE set, those copies (and downloads, if asked) are locked with it, the same way Budget it does.
const BACKUP_PASSPHRASE = process.env.BACKUP_PASSPHRASE || '';
const KEEP_COPIES = 14;
const KEEP_BACKUPS = 30;          // daily copies
const KEEP_WEEKLY = 52;           // Sunday copies, kept a year
const KEEP_RECENT = 12;           // the 6-hourly and at-start copies (about 3 days)
const SNAPSHOT_HOURS = 6;
// "Today" on the server. Every date the server works out (bills due, reminders, backup names) uses local time,
// which is the TZ setting (TZ=America/Toronto). Never new Date().toISOString().slice(0, 10): that is UTC.
const pad2 = n => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const localStamp = (d = new Date()) => `${localDay(d)}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
const serverZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
const SESSION_DAYS = 90;
const PHOTOS_PER_DAY = 40;        // per person
const PHOTO_KEEP_DELETED_DAYS = 730;

fs.mkdirSync(BACKUP_DIR, { recursive: true });
fs.mkdirSync(PHOTO_DIR, { recursive: true });
// Uploads being restored and downloads being made sit here for a moment; anything left from a crash goes when the app starts.
const WORK_DIR = path.join(BACKUP_DIR, 'work');
fs.mkdirSync(WORK_DIR, { recursive: true, mode: 0o700 });
const workFile = kind => path.join(WORK_DIR, `${kind}-${process.pid}-${crypto.randomBytes(6).toString('hex')}.part`);

// ---------- storage: plain JSON files, written atomically ----------
// A missing file means a fresh start. A damaged one never does: we fall back to the newest good
// copy (users.json.bak, or the latest backup of db.json), and refuse to start if there is none,
// so a bad file can't quietly be replaced by an empty house. When that happens the owner is told
// (which copy, and when it was taken) until they dismiss it: see ownerAlerts().
const SIDE = require('./sidefile');   // the smaller data files: safe reads, daily .bak copies
const RECOVERED_FILE = path.join(DATA_DIR, 'recovered.json');
let recovered = []; try { recovered = JSON.parse(fs.readFileSync(RECOVERED_FILE, 'utf8')); if (!Array.isArray(recovered)) recovered = []; } catch {}
function load(file, empty, fallbacks = [], looksRight = () => true) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return empty; throw e; }
  let why;
  try { const data = JSON.parse(text); if (looksRight(data)) return data; why = 'it parses, but isn’t shaped like Split it data'; } catch (e) { why = e.message; }
  console.error(`${path.basename(file)} is damaged (${why}).`);
  for (const fb of fallbacks) {
    try {
      const data = JSON.parse(fs.readFileSync(fb, 'utf8'));
      if (!looksRight(data)) continue;
      const copyAt = fs.statSync(fb).mtimeMs;
      const keep = file + '.damaged-' + Date.now();
      fs.renameSync(file, keep);
      fs.copyFileSync(fb, file);
      console.error(`Restored it from ${path.basename(fb)}. The damaged file was kept as ${path.basename(keep)}.`);
      recovered.push({ file: path.basename(file), from: path.basename(fb), copyAt, at: Date.now(), kept: path.basename(keep) });
      try { fs.writeFileSync(RECOVERED_FILE, JSON.stringify(recovered)); } catch {}
      return data;
    } catch {}
  }
  console.error(`No good copy found. Split it won't start, so nothing gets overwritten. Fix or replace ${file}, then start it again.`);
  process.exit(1);
}
const isPlainObject = o => !!o && typeof o === 'object' && !Array.isArray(o);
// What a db.json has to look like before it may replace what's here. Strict for a restore, loose at start.
function dataProblem(d, strict = true) {
  if (!isPlainObject(d)) return 'it isn’t Split it data';
  if (!isPlainObject(d.docs)) return 'it has no list of records (“docs”)';
  if (strict) for (const [k, v] of Object.entries(d.docs)) {
    if (!/^[A-Za-z0-9_\-.~:@+]+(\/[A-Za-z0-9_\-.~:@+]+)*$/.test(k) || k.split('/').length % 2) return `it has a record with an odd name (${k.slice(0, 60)})`;
    if (!isPlainObject(v)) return `the record ${k.slice(0, 60)} is empty or broken`;
  }
  return null;
}
function usersProblem(u) {
  if (!isPlainObject(u) || !isPlainObject(u.users)) return 'it has no list of people';
  for (const [id, x] of Object.entries(u.users)) if (!isPlainObject(x) || typeof x.name !== 'string') return `the person ${String(id).slice(0, 40)} is broken`;
  return null;
}
const newestBackups = () => { try { return fs.readdirSync(BACKUP_DIR).filter(f => /^db-(weekly-)?\d{4}-\d\d-\d\d(-\d{4})?\.json$/.test(f))
  .sort((a, b) => { const k = f => f.replace('weekly-', '').replace(/\.json$/, '').padEnd(18, '0'); return k(b).localeCompare(k(a)); })
  .map(f => path.join(BACKUP_DIR, f)); } catch { return []; } };
// A write that fails (the disk is full, the drive went read-only) never stops the app. It keeps serving what it has
// in memory, refuses new changes with a clear message (status 507), tries again, and the owner sees a warning.
const storage = { failing: {}, retryAt: 0 };   // file name -> { code, message, at, obj }
const diskMessage = e => e && (e.code === 'ENOSPC' || e.code === 'EDQUOT')
  ? 'The laptop’s disk is full, so this wasn’t saved. Nothing already saved is lost. Free some space on the laptop, then try again.'
  : `Split it couldn’t write to its data folder${e && e.code ? ` (${e.code})` : ''}, so this wasn’t saved. Try again in a moment.`;
const diskError = e => { if (e && typeof e === 'object' && !e.storage) { e.storage = true; e.storageMessage = diskMessage(e); } return e; };
const save = (file, obj) => {
  const tmp = file + '.tmp', name = path.basename(file);
  try {
    const fd = fs.openSync(tmp, 'w', 0o600);   // readable by this computer's user only: sign-ins, emails and everyone's expenses
    try { fs.writeSync(fd, JSON.stringify(obj)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);   // on disk before it replaces the old file, so a power cut leaves one good copy
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    diskError(e);
    if (!storage.failing[name]) console.error(`Couldn’t save ${name}:`, e.message);
    storage.failing[name] = { code: e.code || null, message: e.storageMessage, at: storage.failing[name]?.at || Date.now(), file, obj };
    throw e;
  }
  delete storage.failing[name];
};
// The reason writes are refused right now, or null. Tries the failed saves again (at most every 3 seconds) first.
function storageProblem() {
  if (!Object.keys(storage.failing).length) return null;
  if (Date.now() >= storage.retryAt) {
    storage.retryAt = Date.now() + 3e3;
    for (const [name, f] of Object.entries(storage.failing)) {
      if (name === 'db.json') { if (dbDirty) flushDb(); else delete storage.failing[name]; }
      else try { save(f.file, f.obj); } catch {}
    }
  }
  const f = Object.values(storage.failing)[0]; return f ? f.message : null;
}
let db = load(DB_FILE, { docs: {} }, newestBackups(), d => !dataProblem(d, false));          // { docs: { "groups/g1/members/u1": {...} } }
// An expense saved by an older version with a day that isn't text (a number or a list, which only a hand-made request
// could send) stopped the month statement, the month summary and the money record for everyone who shared it. Such a
// day becomes the day the entry was added. New ones are refused when they are written (entryProblem).
function mendDates(docs) {
  let n = 0;
  for (const [k, e] of Object.entries(docs || {})) if (/^expenses\/[^/]+$/.test(k) && isPlainObject(e) && e.date != null && typeof e.date !== 'string') {
    const at = Number(e.createdAt) || Number(e.updatedAt) || Date.now();
    e.date = localDay(new Date(at)); n++;
  }
  if (n) console.error(`Mended ${n} expense${n === 1 ? '' : 's'} whose day was not text.`);
  return n;
}
if (mendDates(db.docs)) setImmediate(() => { dbDirty = true; flushDb(); });
let users = load(USERS_FILE, { users: {}, sessions: {} }, [USERS_FILE + '.bak'], u => isPlainObject(u) && isPlainObject(u.users));
let pushes = load(PUSH_FILE, { subs: {}, remindedOn: null }, [PUSH_FILE + '.bak']);   // subs: { uid: [subscription, ...] }
// db.json is the big one, so quick bursts of writes are batched into one save a moment later.
// Money entries (expenses and payments) are the exception: they're on disk before the phone hears "saved" (commitDb).
let dbTimer = null, dbDirty = false, dbRetry = null;
const flushDb = () => {   // -> true when what's in memory is on disk
  if (dbTimer) { clearTimeout(dbTimer); dbTimer = null; }
  if (!dbDirty) return true;
  try { save(DB_FILE, db); dbDirty = false; return true; }
  catch { if (!dbRetry) { dbRetry = setTimeout(() => { dbRetry = null; flushDb(); }, 30e3); dbRetry.unref?.(); } return false; }
};
const saveDb = () => { dbDirty = true; if (!dbTimer) dbTimer = setTimeout(flushDb, 600); };
const isMoneyPath = p => /^expenses\/[^/]+$/.test(String(p || ''));
// After a change to db: written now when it touches an expense or payment, a moment later otherwise. -> false when the disk refused it.
function commitDb(paths = []) {
  if (paths.some(isMoneyPath)) { dbDirty = true; return flushDb(); }
  saveDb(); return !storage.failing['db.json'];
}
const saveUsers = () => save(USERS_FILE, users);
const savePushes = () => save(PUSH_FILE, pushes);
if (migrateSessions(users)) saveUsers();   // sign-in tokens are kept hashed now; older files are converted once, nobody is signed out
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { flushDb(); dropLock(); process.exit(0); });
process.on('beforeExit', () => { flushDb(); });

// Look people up by id without ever landing on a built-in like "constructor" or "__proto__".
const userOf = id => typeof id === 'string' && Object.hasOwn(users.users, id) ? users.users[id] : undefined;
const subsOf = id => typeof id === 'string' && Object.hasOwn(pushes.subs, id) && Array.isArray(pushes.subs[id]) ? pushes.subs[id] : [];

// ---------- passwords ----------
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  ({ salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') });
const checkPw = (pw, u) => {
  if (!u.hash || !u.salt) return false;   // signs in with Google or email only
  const h = Buffer.from(crypto.scryptSync(pw, u.salt, 64).toString('hex'));
  const want = Buffer.from(u.hash);
  return h.length === want.length && crypto.timingSafeEqual(h, want);
};
const findUser = who => {   // by name, or by a checked email
  const x = String(who || '').trim().toLowerCase();
  if (!x) return undefined;
  return Object.entries(users.users).find(([, u]) => u.name.toLowerCase() === x)
    || Object.entries(users.users).find(([, u]) => u.emailVerified && u.email === x);
};
// Taking someone out: signs them out everywhere, turns off their phones, revokes assistants. Their expenses stay.
function removeUser(id) {
  const u = userOf(id); if (!u) return null;
  mcp.revoke(id); paylinks.forget(id);
  // bills they're in stop until their groups pick who takes over
  for (const k of Object.keys(db.docs)) { const s = segs(k); if (s[0] === 'groups' && s.length === 4 && s[2] === 'members' && s[3] === id && db.docs[k] && db.docs[k].active !== false) leftGroup(s[1], id, null, nameFor(id)); }
  let n = 0;
  for (const [t, sess] of Object.entries(users.sessions)) if (sess.uid === id) { delete users.sessions[t]; n++; }
  delete users.users[id];
  // remembered as someone who was here, so what they shared reads "Former member" (not "Someone"), as it does when a person deletes their own account
  users.former = users.former || {}; users.former[id] = users.former[id] || Date.now();
  saveUsers();
  const subs = subsOf(id).length;
  delete pushes.subs[id]; savePushes();
  for (const [res, uid] of listeners) if (uid === id) { try { res.end(); } catch {} listeners.delete(res); }
  return { sessions: n, subs };
}
const onlyOwner = id => userOf(id)?.owner && Object.values(users.users).filter(x => x.owner).length === 1 && Object.keys(users.users).length > 1;

// ---------- command line ----------
const ask = (q) => new Promise(res => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question(q, a => { rl.close(); res(a); });
});
async function cli([cmd, ...rest]) {
  const name = rest.join(' ').trim();
  if (mcp.cli(cmd, name)) return;
  if (cmd === 'list-users') {
    for (const [id, u] of Object.entries(users.users)) console.log(`${u.name}${u.owner ? ' (owner)' : ''}  ${id}`);
    return;
  }
  if (cmd === 'backup') {
    const pass = BACKUP_PASSPHRASE, file = name || `split-it-backup-${localDay()}.${pass ? 'locked' : 'zip'}`;
    try { writeBackup(file, { pass }); } catch (e) { return console.log(`Couldn’t write ${file}: ${e.storage ? e.storageMessage : e.message}`); }
    return console.log(`Wrote ${file} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB)${pass ? ', locked with BACKUP_PASSPHRASE. Without it nobody can open it, you included' : ''}.`);
  }
  if (cmd === 'restore') {   // reads a file on this computer, so a big backup never has to go through the website
    if (!name || !fs.existsSync(name)) return console.log('Usage: node server.js restore FILE  (a .zip or .locked backup, or a daily db-....json)');
    const file = path.resolve(name), job = { cmd: 'restore', file, pass: '' };
    if (isLockedFile(file)) job.pass = BACKUP_PASSPHRASE || await ask('Passphrase for this backup: ');
    console.log(`Restoring ${path.basename(file)}…`);
    // A running app does it itself, so what it holds in memory can't be written back over the restore.
    const answer = await askServer(job, 30 * 60e3);
    if (answer && answer.text) return console.log(answer.text);
    if (answer) return console.log('The app is running but didn’t answer in time. It may still be restoring: look at the owner’s page in a minute.');
    return console.log(localCommand(job).text);
  }
  if (!['add-user', 'set-password', 'remove-user', 'code-off'].includes(cmd)) return console.log('Commands: add-user NAME, set-password NAME, remove-user NAME, code-off NAME, list-users, backup FILE.zip, restore FILE, mcp-key NAME, mcp-revoke NAME');
  if (!name) return console.log(`Usage: node server.js ${cmd} NAME`);
  const found = findUser(name), job = { cmd, name };
  if (cmd === 'add-user' && found) return console.log(`${name} already exists. Use set-password to change it.`);
  if (cmd !== 'add-user' && !found) return console.log(`No user called ${name}.`);
  if (cmd === 'remove-user') {
    if (onlyOwner(found[0])) return console.log(`${found[1].name} is the owner. Make someone else the owner first, or remove the others.`);
    const ok = await ask(`Remove ${found[1].name}? They can’t sign in again, but their past expenses stay. Type yes: `);
    if (ok.trim().toLowerCase() !== 'yes') return console.log('Nothing changed.');
  }
  if (cmd === 'add-user' || cmd === 'set-password') {
    job.password = await ask(`Password for ${name} (8+ characters): `);
    if (job.password.length < 8) return console.log('Too short, nothing saved.');
  }
  // A running app keeps sign-ins in memory and would write its own copy back over ours, so it does the job itself.
  const answer = await askServer(job);
  if (answer && answer.text) return console.log(answer.text);
  console.log(localCommand(job).text + (answer ? ' The app is running but didn’t answer, so restart it to pick this up.' : ''));
}
// What those commands do. Used here when the app is stopped, and by the running app when it is asked (see /api/local/cli).
function localCommand({ cmd, name, password, file, pass }) {
  if (cmd === 'restore') {
    try {
      const r = restoreFile(String(file || ''), String(pass || ''), { photosDir: path.join(path.dirname(String(file || '')), 'photos') });
      return { text: `Restored ${r.docs} records${r.users != null ? `, ${r.users} people` : ''} and ${r.photos} receipt photo${r.photos === 1 ? '' : 's'}. What was there before is kept in ${BACKUP_DIR} (before-restore-...).` };
    } catch (e) { return { text: `Nothing was restored. ${e.storage ? e.storageMessage : e.message}${e.locked && BACKUP_PASSPHRASE ? ' (BACKUP_PASSPHRASE was tried. To type another one: BACKUP_PASSPHRASE= node server.js restore FILE)' : ''}` }; }
  }
  const found = findUser(name || '');
  if (cmd === 'add-user') {
    if (found) return { text: `${name} already exists. Use set-password to change it.` };
    if (String(password || '').length < 8) return { text: 'Too short, nothing saved.' };
    const clean = String(name).trim().replace(/\s+/g, ' ').slice(0, 30);
    users.users['u_' + crypto.randomBytes(11).toString('hex')] = { name: clean, owner: !Object.keys(users.users).length, createdAt: Date.now(), ...hashPw(String(password)) };
    saveUsers(); accounts.ensureTags();
    return { text: `Added ${clean}. They can sign in now.` };
  }
  if (!found) return { text: `No user called ${name}.` };
  const [id, u] = found;
  if (cmd === 'set-password') {
    if (String(password || '').length < 8) return { text: 'Too short, nothing saved.' };
    Object.assign(u, hashPw(String(password)));
    const n = endSessions(id, { assistants: true });
    return { text: `New password saved for ${u.name}. Signed out ${n} session${n === 1 ? '' : 's'} and any AI assistant.` };
  }
  if (cmd === 'remove-user') {
    if (onlyOwner(id)) return { text: `${u.name} is the owner. Make someone else the owner first, or remove the others.` };
    const r = removeUser(id);
    return { text: `Removed ${u.name}. Signed out ${r.sessions} session${r.sessions === 1 ? '' : 's'} and turned off ${r.subs} phone notification${r.subs === 1 ? '' : 's'}.` };
  }
  if (cmd === 'code-off') return { text: accounts.codeOff(id) ? `Sign-in code turned off for ${u.name}. They can sign in with just their password and turn it on again.` : `${u.name} didn’t have a sign-in code on.` };
  return { text: 'Unknown command.' };
}
// The running app writes data/server.lock: where it listens and a secret only this computer's user can read.
const LOCK_FILE = path.join(DATA_DIR, 'server.lock');
let localToken = null;
function claimLock() {
  localToken = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, port: PORT, token: localToken }), { mode: 0o600 });
}
const dropLock = () => { try { if (JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')).pid === process.pid) fs.unlinkSync(LOCK_FILE); } catch {} };
async function askServer(job, wait = 8000) {   // -> the running app's answer, null when none is running, {} when it didn't answer
  let lock; try { lock = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')); process.kill(lock.pid, 0); } catch { return null; }
  try {
    const r = await fetch(`http://127.0.0.1:${lock.port}/api/local/cli`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Token': lock.token },
      body: JSON.stringify(job), signal: AbortSignal.timeout(wait) });
    return r.ok ? await r.json() : {};
  } catch { return {}; }
}
// ---------- sessions ----------
const unesc = v => { try { return decodeURIComponent(v); } catch { return v; } };   // another app's odd cookie must not break sign-in
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';')
  .map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, unesc(v.join('='))]));
function sessionUid(req) {
  const s = sessionGet(users, cookies(req).hs);
  if (!s || s.exp < Date.now() || !userOf(s.uid)) return null;
  return s.uid;
}
// A sign-in that is used keeps going: at most once a day it's pushed to SESSION_DAYS from now, and the cookie with it.
function keepSession(req, res) {
  const t = cookies(req).hs, s = sessionGet(users, t);
  if (!s || !userOf(s.uid) || !slideSession(s, SESSION_DAYS)) return;
  try { saveUsers(); } catch { return; }   // a full disk mustn't turn the page into an error; it's saved with the next change
  setCookie(req, res, t, SESSION_DAYS * 86400);
}
const pruneSessions = () => { let n = 0; for (const [t, s] of Object.entries(users.sessions)) if (s.exp < Date.now() || !userOf(s.uid)) { delete users.sessions[t]; n++; } if (n) saveUsers(); };
const secure = req => req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
const setCookie = (req, res, val, maxAge) => res.setHeader('Set-Cookie',
  [...[].concat(res.getHeader('Set-Cookie') || []).filter(c => !String(c).startsWith('hs=')),
    `hs=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(req) ? '; Secure' : ''}`]);

// ---------- who is asking: the real address, also behind a proxy ----------
// Behind Docker, Traefik, Coolify or a Cloudflare tunnel every request reaches the app from the proxy's address,
// so the visitor's own address comes from the headers the proxy adds. Those are only believed when the request
// itself comes from a proxy we trust: by default this computer or a private/Docker network address.
// TRUSTED_PROXY (addresses or ranges, comma separated, e.g. 10.0.2.6,172.18.0.0/16) replaces that list; "none" never trusts them.
function ipBytes(a) {   // any written form of an address -> 16 bytes (IPv4 as ::ffff:a.b.c.d), or null
  a = String(a || '').trim().replace(/^\[([^\]]+)\](:\d+)?$/, '$1').replace(/%.*$/, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(:\d+)?$/.exec(a);
  if (v4) { const b = v4.slice(1, 5).map(Number); return b.some(x => x > 255) ? null : Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, ...b]); }
  if (!net.isIPv6(a)) return null;
  let tail = null;
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (m) { tail = ipBytes(m[2]); if (!tail) return null; a = m[1] + '0:0'; }
  const [l, r] = a.split('::'), L = l ? l.split(':') : [], R = r === undefined ? null : r ? r.split(':') : [];
  const g = R === null ? L : [...L, ...Array(Math.max(0, 8 - L.length - R.length)).fill('0'), ...R];
  if (g.length !== 8) return null;
  const buf = Buffer.alloc(16); g.forEach((x, i) => buf.writeUInt16BE(parseInt(x, 16) || 0, i * 2));
  if (tail) tail.copy(buf, 12, 12);
  return buf;
}
function parseRange(s) {   // "10.0.0.0/8", "fc00::/7", "10.0.2.6" -> { b, bits }
  const [ip, n] = String(s).trim().split('/'), b = ipBytes(ip);
  if (!b) return null;
  const v4 = /^\d+\.\d+\.\d+\.\d+$/.test(ip.trim()), bits = n === undefined ? 128 : Number(n) + (v4 ? 96 : 0);
  return Number.isInteger(bits) && bits >= 0 && bits <= 128 ? { b, bits } : null;
}
const inRange = (b, { b: r, bits }) => { for (let i = 0; i < 16 && bits > 0; i++, bits -= 8) { const mask = bits >= 8 ? 255 : (0xff << (8 - bits)) & 255; if ((b[i] & mask) !== (r[i] & mask)) return false; } return true; };
const PRIVATE_NETS = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '::1/128', 'fc00::/7'];
function trustList(spec) {   // TRUSTED_PROXY -> ranges ([] for "none", the private networks when unset)
  spec = String(spec ?? '').trim();
  if (/^none$/i.test(spec)) return [];
  if (!spec) return PRIVATE_NETS.map(parseRange);
  return spec.split(',').map(x => x.trim()).filter(Boolean).map(x => { const r = parseRange(x); if (!r) console.error(`TRUSTED_PROXY: "${x}" isn’t an address or range, so it is left out.`); return r; }).filter(Boolean);
}
function makeClientIp(ranges) {
  const trusted = a => { const b = ipBytes(a); return !!b && ranges.some(r => inRange(b, r)); };
  return req => {
    const peer = req.socket.remoteAddress || '';
    if (!trusted(peer)) return peer;
    const cf = String(req.headers['cf-connecting-ip'] || '').trim();
    if (cf && ipBytes(cf)) return cf;
    // Each proxy adds the address it heard from on the right, so the first one from the right we don't trust is the visitor.
    const hops = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(x => ipBytes(x));
    for (let i = hops.length - 1; i >= 0; i--) if (!trusted(hops[i])) return hops[i];
    return hops[0] || peer;   // everyone on the way is on a private network: the first one is the device itself
  };
}
const clientIp = makeClientIp(trustList(process.env.TRUSTED_PROXY));
// This computer or the home network (not the internet). Used by HANDOFF_FROM=local: with it set, the one-time sign-in
// another app can ask for (/api/handoff) is only given to an app asking from here, so a linked-apps key that leaked
// is no use from anywhere else. Leave it unset when your other apps reach this one through its public address.
const HOME_NETS = PRIVATE_NETS.concat(['169.254.0.0/16', 'fe80::/10']).map(parseRange);
const isHomeAddress = a => { const b = ipBytes(a); return !!b && HOME_NETS.some(r => inRange(b, r)); };
const HANDOFF_LOCAL = /^local$/i.test((process.env.HANDOFF_FROM || '').trim());
const LOOPBACK = ['127.0.0.0/8', '::1/128'].map(parseRange);
const FORWARD_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'cf-connecting-ip'];
// Straight from this computer, not passed on by a proxy or tunnel running on it.
const isLocalReq = req => { const b = ipBytes(req.socket.remoteAddress); return !!b && LOOPBACK.some(r => inRange(b, r)) && !FORWARD_HEADERS.some(k => req.headers[k] !== undefined); };

// Wrong sign-in tries (tries.js, the same in all three apps): 5 per address, then a 15 minute wait; misses aimed at one
// account slow it down, one try at a time, and never lock it; a finished sign-in clears only its own misses.
const TRIES = require('./tries')();
const misses = TRIES.misses;
const noteMiss = (req, uid) => TRIES.noteMiss(clientIp(req), uid);
const tooManyTries = req => TRIES.tooManyTries(clientIp(req));
const slowDown = uid => TRIES.slowDown(uid);
const signedIn = (req, uid) => TRIES.signedIn(clientIp(req), uid);
async function checkLogin(req, name, password) {   // returns the uid, or null (and counts the miss)
  const found = findUser(name || '');
  if (found && !tooManyTries(req)) {
    if (await slowDown(found[0]) === false) return null;   // too many tries already waiting for this account
    if (checkPw(String(password || ''), found[1])) return found[0];
  }
  noteMiss(req, found && found[0]);
  return null;
}

// ---------- where a request comes from ----------
// A page on another site must not be able to make a signed-in browser change things here. Writes to /api/ and
// the sign-in endpoints must come from this app's own pages when the browser says where they come from.
// Assistants (/mcp, /oauth/token, /oauth/register) use their own keys and are left alone; so are laptop scripts that say nothing.
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
function fromElsewhere(req, p) {
  if (!WRITE_METHODS.has(req.method) || !(p.startsWith('/api/') || p.startsWith('/auth/') || p === '/oauth/authorize')) return false;
  let from = req.headers.origin;
  if (from === undefined && req.headers.referer) from = req.headers.referer;
  if (from === undefined) return false;
  let host; try { host = new URL(String(from)).host.toLowerCase(); } catch { return true; }   // "null" or junk
  if (!host) return true;
  const ok = [req.headers.host];
  if (clientIp(req) !== (req.socket.remoteAddress || '')) ok.push(String(req.headers['x-forwarded-host'] || '').split(',')[0]);   // through a trusted proxy
  try { if (process.env.PUBLIC_URL) ok.push(new URL(process.env.PUBLIC_URL).host); } catch {}
  return !ok.some(x => x && String(x).trim().toLowerCase() === host);
}

// ---------- access rules ----------
const segs = p => String(p || '').split('/').filter(Boolean);
const validPath = p => /^[A-Za-z0-9_\-.~:@+]+(\/[A-Za-z0-9_\-.~:@+]+)*$/.test(p) && !segs(p).some(s => s === '.' || s === '..');
// Who sees what. Your private data is yours alone. Groups, and everything in them (expenses,
// bills, chores, comments), are seen only by the people in that group. An expense outside a group
// is seen only by the people in it. Profiles (names, colours) are seen by everyone signed in.
// memberOf: anyone with a member record, moved out or not. activeMemberOf: still in it (or runs it).
// Someone moved out of a group still sees the group, who is in it, and the entries they are part of (so they can
// settle up), and may record or confirm a payment they are in. Everything else in it is for the people still in it.
const memberOf = (uid, gid) => !!gid && (db.docs[`groups/${gid}/members/${uid}`] != null || db.docs['groups/' + gid]?.createdBy === uid);
const activeMemberOf = (uid, gid) => { if (!gid) return false; const m = db.docs[`groups/${gid}/members/${uid}`];
  return (m != null && m.active !== false) || db.docs['groups/' + gid]?.createdBy === uid; };
const partOf = (uid, e) => !!e && (e.addedBy === uid || e.paidBy === uid || e.from === uid || e.to === uid
  || (e.people || []).includes(uid) || Object.prototype.hasOwnProperty.call(e.split || {}, uid));
function inEntry(uid, e) {
  if (!e) return false;
  if (e.groupId) return activeMemberOf(uid, e.groupId) || (memberOf(uid, e.groupId) && partOf(uid, e));
  return partOf(uid, e);
}
// The group a document belongs to, if any (doc: as it is or will be)
function groupOfDoc(p, doc) {
  const s = segs(p);
  if (s[0] === 'groups') return s[1];
  if (s[0] === 'expenses') return (s.length > 2 ? db.docs['expenses/' + s[1]] : doc)?.groupId || null;
  if (s[0] === 'recurring' || s[0] === 'chores' || s[0] === 'repeats') return doc?.groupId || null;
  return null;
}
// What someone moved out of a group may still write there: a payment they are in (recording one, or confirming one paid to them)
const leaverMay = (uid, p, doc) => { const s = segs(p);
  return s[0] === 'expenses' && s.length === 2 && doc?.kind === 'payment' && (doc.from === uid || doc.to === uid); };
// Only the collections the app uses exist. Anything else is neither readable nor writable, so the data
// folder can't be used as a dumping ground that everyone signed in can read.
function knownPath(p) {
  const s = segs(p);
  switch (s[0]) {
    case 'people': case 'recurring': case 'chores': case 'repeats': return s.length <= 2;
    case 'house': case 'members': return s.length <= 2;   // the old single-house version, read once to upgrade
    case 'groups': return s.length <= 2 || (s[2] === 'members' && s.length <= 4);
    case 'expenses': return s.length <= 2 || (s[2] === 'comments' && s.length <= 4);
    case 'data': return s[1] === 'users' && s.length >= 3 && s.length <= 6;
    default: return false;
  }
}
// doc: the document as it is (or was, for a delete). Leave it out to use what is stored now.
function canRead(uid, p, doc) {
  const s = segs(p);
  if (!knownPath(p)) return false;
  if (s[0] === 'data') return s[1] === 'users' && s[2] === uid;   // private per person
  if (s[0] === 'groups') {
    if (memberOf(uid, s[1])) return true;
    const g = s.length === 2 ? (doc === undefined ? db.docs[p] : doc) : undefined;
    return s.length === 2 && (g == null || g.createdBy === uid);   // a new group, before anyone is in it
  }
  if (s[0] === 'expenses') {
    if (s.length > 2) return inEntry(uid, db.docs['expenses/' + s[1]]);   // comments follow their expense
    const e = doc === undefined ? db.docs[p] : doc;
    return e == null || inEntry(uid, e);
  }
  if (s[0] === 'repeats') {   // repeating payments (S7): always in a group, seen by the people still in it
    const d = doc === undefined ? db.docs[p] : doc;
    return d == null || (!!d.groupId && activeMemberOf(uid, d.groupId));
  }
  if (s[0] === 'recurring' || s[0] === 'chores') {
    const d = doc === undefined ? db.docs[p] : doc;
    return d == null || !d.groupId || activeMemberOf(uid, d.groupId);
  }
  return true;
}
// What someone sees of a document they may read. The house details (Wi-Fi password, landlord, deposit) are for the
// people still in the group: someone who moved out still sees the group, without them.
function shownTo(uid, p, d) {
  const s = segs(p);
  if (d && s[0] === 'groups' && s.length === 2 && d.house && !activeMemberOf(uid, s[1])) { const { house, ...rest } = d; return rest; }
  return d;
}
// A write must be allowed for the document as it is now and as it will be after.
function canWrite(uid, p, after) {
  const s = segs(p);
  if (!canRead(uid, p)) return false;
  if (after !== undefined && !canRead(uid, p, after)) return false;
  // a group's things are changed only by the people still in it (a group that doesn't exist yet is being made)
  for (const d of [db.docs[p], after]) {
    const gid = d === undefined ? null : groupOfDoc(p, d);
    if (gid && db.docs['groups/' + gid] && !activeMemberOf(uid, gid) && !leaverMay(uid, p, d)) return false;
  }
  if (s[0] === 'people' && s.length === 2) return s[1] === uid;   // only your own profile
  if (s[0] === 'house' || s[0] === 'members') return isOwner(uid);   // only the owner upgrades the old house
  return true;
}

// ---------- money rules, checked on every save ----------
// The page already follows these. Checking them here too means nobody can save shares that don't
// add up, or mark a payment to someone else as received, by talking to the server directly.
// Only the parts of an entry that carry money are checked, and only when they are new or changed,
// so older entries can still be commented on, moved or deleted exactly as they are.
const sameJson = (a, b) => { const norm = o => JSON.stringify(Object.keys(o || {}).sort().map(k => [k, o[k]])); return norm(a) === norm(b); };
const realDay = d => { if (typeof d !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d)) return false;
  const [y, m, day] = d.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, day));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === day; };
function entryProblem(uid, p, before, after, alsoNew = new Set()) {   // -> what's wrong in plain words, or null
  const s = segs(p);
  if (s[0] !== 'expenses' || s.length !== 2 || after == null) return null;
  const fresh = before == null, pay = after.kind === 'payment';
  if (after.kind !== 'expense' && !pay) return fresh || before.kind !== after.kind ? 'An entry is either an expense or a payment.' : null;
  // The words and the day are text, and the day is a real one. A number or a list there (the app never sends one, another
  // program could) was saved as it came, and from then on the month statement and the assistant's list of expenses
  // failed for everyone in the group. Only what this save changes is checked, so an old entry can still be edited.
  for (const k of ['title', 'note', 'category', 'date']) if (after[k] != null && typeof after[k] !== 'string' && (fresh || before[k] !== after[k])) return `The ${k === 'date' ? 'day' : k} has to be text.`;
  if (after.date && (fresh || before.date !== after.date) && !realDay(after.date)) return 'The day has to be a real one that looks like 2026-12-06.';
  // and in a year that can be meant: 2062 or 0206 for 2026 is a slip of the finger, and such an entry sat at the top (or
  // the bottom) of every list and in no month anyone opens
  if (after.date && (fresh || before.date !== after.date) && (after.date < '2000-01-01' || +after.date.slice(0, 4) > new Date().getFullYear() + 1)) return `The year ${after.date.slice(0, 4)} doesn’t look right. Check the day.`;
  // moving an entry to another group (or out of one) checks it again, strictly: everyone on it must be in the new place
  const moved = !fresh && (before.groupId || null) !== (after.groupId || null);
  const changed = fresh || moved || before.kind !== after.kind || before.amount !== after.amount || (pay
    ? before.from !== after.from || before.to !== after.to || (before.confirmed === false) !== (after.confirmed === false)
    : before.paidBy !== after.paidBy || !sameJson(before.split, after.split));
  if (!changed) return null;
  const gid = after.groupId || null;
  const known = id => typeof id === 'string' && !!id && (gid ? db.docs[`groups/${gid}/members/${id}`] != null || alsoNew.has(`groups/${gid}/members/${id}`) : !!userOf(id));
  const was = new Set(fresh ? [] : [before.paidBy, before.from, before.to, ...Object.keys(before.split || {})]);
  const who = id => known(id) || (!moved && was.has(id));   // someone already on the entry may stay, even if they have since left
  if (!Number.isSafeInteger(after.amount) || Math.abs(after.amount) > 1e11) return 'The amount has to be a whole number of cents.';
  if (fresh && after.addedBy != null && after.addedBy !== uid) return 'An entry is logged under the person who adds it.';
  if (pay) {
    if (after.amount <= 0) return 'A payment has to be more than zero.';
    if (!who(after.from) || !who(after.to)) return gid ? 'Both people in a payment have to be in the group.' : 'Both people in a payment need an account.';
    if (after.from === after.to) return 'A payment goes from one person to another.';
    // Only the person who was paid can say the money arrived. Someone without an account can't confirm, so theirs counts right away.
    // That holds for every way a payment can start to count: a new one, a confirmed one made bigger or pointed at
    // someone else, and an expense turned into a payment by an edit.
    const nowCounts = after.confirmed !== false && (fresh || before.kind !== 'payment' || before.confirmed === false
      || before.amount < after.amount || before.to !== after.to || before.from !== after.from);
    if (nowCounts && userOf(after.to) && after.to !== uid) return `Only ${nameFor(after.to)} can confirm they got this payment.`;
    return null;
  }
  if (after.status === 'needs_amount' && !after.amount && !Object.keys(after.split || {}).length) return who(after.paidBy) ? null : 'The person who pays has to be in the group.';
  const split = after.split;
  if (!split || typeof split !== 'object' || Array.isArray(split)) return 'An expense needs a share for at least one person.';
  if (!who(after.paidBy)) return gid ? 'The person who paid has to be in the group.' : 'The person who paid needs an account.';
  let sum = 0;
  for (const [id, c] of Object.entries(split)) {
    if (!Number.isSafeInteger(c) || (after.amount >= 0 ? c < 0 : c > 0)) return 'Each share has to be a whole number of cents.';
    if (!who(id)) return gid ? 'Everyone sharing an expense has to be in the group.' : 'Everyone sharing an expense needs an account.';
    sum += c;
  }
  if (sum !== after.amount) return 'The shares don’t add up to the total.';
  return null;
}

// ---------- group rules ----------
// The person who made a group runs it: only they rename it, delete it, hand it over, or take someone else out.
// Anyone can take themselves out, and whoever added a name-only guest can take that guest out again.
function groupProblem(uid, p, before, after) {   // -> what's wrong in plain words, or null
  const s = segs(p);
  if (s[0] !== 'groups' || !before) return null;
  const boss = (s.length === 2 ? before : db.docs['groups/' + s[1]])?.createdBy;
  if (s.length === 2 && after && after.createdBy !== before.createdBy && (!boss || boss === uid)) {
    const to = after.createdBy, m = typeof to === 'string' ? db.docs[`groups/${s[1]}/members/${to}`] : null;
    if (!userOf(to) || !m || m.active === false) return 'A group can only be handed to someone in it who has an account.';
  }
  if (!boss || boss === uid) return null;
  const who = nameFor(boss);
  if (s.length === 2) {
    if (after == null) return `Only ${who}, who runs this group, can delete it.`;
    if (after.createdBy !== before.createdBy) return `Only ${who}, who runs this group, can hand it over.`;
    if ((after.name ?? null) !== (before.name ?? null)) return `Only ${who}, who runs this group, can rename it.`;
    return null;
  }
  if (s.length === 4) {
    const out = after == null || (before.active !== false && after.active === false);
    if (out && s[3] !== uid && !(before.kind === 'guest' && before.addedBy === uid)) return `Only ${who}, who runs this group, can take someone else out of it.`;
  }
  return null;
}

// ---------- limits on what one person can store ----------
const MAX_DOC_BYTES = 256 * 1024;
const MAX_DOCS = +process.env.MAX_DOCS_PER_PERSON || 20000;   // per person, per collection
const parentOf = p => segs(p).slice(0, -1).join('/');
const docOwner = (p, d) => { const s = segs(p); if (s[0] === 'data') return s[2]; if (s[0] === 'people') return s[1];
  return d && (d.addedBy || d.createdBy || d.by) || null; };
function docCount(uid, parent) {   // documents in a collection that count against this person (theirs, or nobody's)
  let n = 0; const prefix = parent + '/';
  for (const [k, d] of Object.entries(db.docs)) if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/') && d != null) { const o = docOwner(k, d); if (o === uid || o == null) n++; }
  return n;
}

// ---------- who changed what: versions and a short log on every expense and payment ----------
// Written here, on every save, so no phone can skip it or fake it. Each entry carries a version number `v`;
// a save made from an older version than someone else's change is refused with 409, { code: 'stale' }.
const LOG_FIELDS = ['amount', 'title', 'split', 'date', 'paidBy', 'from', 'to', 'category', 'note'];
const LOG_KEEP = 20;
const STALE = 'This changed since you opened it. Have a look again.';
const clip = v => typeof v === 'string' && v.length > 200 ? v.slice(0, 200) + '…' : v;
function changeOf(uid, before, after, now) {   // -> the log line for this save, or null when nothing worth logging changed
  const fresh = before == null, diff = {};
  if (!fresh) for (const f of LOG_FIELDS) if (JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null)) diff[f] = [clip(before[f] ?? null), clip(after[f] ?? null)];
  const what = fresh ? 'added' : !before.deletedAt && after.deletedAt ? 'removed' : before.deletedAt && !after.deletedAt ? 'restored'
    : Object.keys(diff).length ? 'edited' : before.confirmed === false && after.confirmed !== false ? 'confirmed' : null;
  if (!what) return null;
  const line = { v: (fresh ? 0 : before.v || 0) + 1, at: now, by: uid, what };
  if (Object.keys(diff).length) line.diff = diff;
  return line;
}
function staleFor(uid, before, baseV) {   // was this entry changed by someone else after version baseV?
  const v = before.v || 0;
  if (baseV >= v) return false;
  const later = (before.changes || []).filter(c => c.v > baseV);
  if (later.length < v - baseV) return true;   // older than the log reaches: can't tell, so look again
  return later.some(c => c.by !== uid);
}

// The same version and log line for changes made on the laptop itself (claims, hand-overs).
function stampEntry(uid, path, before, after) {
  const s = segs(path);
  if (s[0] !== 'expenses' || s.length !== 2 || after == null) return after;
  const { v, changes, ...rest } = after, line = changeOf(uid, before ?? null, rest, Date.now());
  const log = line ? [...(before?.changes || []), line].slice(-LOG_KEEP) : before?.changes;
  return { ...rest, v: line ? line.v : before?.v || 0, ...(log ? { changes: log } : {}) };
}

// Names on a document are never taken from the phone: a new one is added by whoever saves it, an older one keeps
// who added it, and "edited by" and "last done by" name the person saving.
const CHORE_LOG = 120;
function authorsFixed(uid, p, before, after) {
  const s = segs(p), out = { ...after };
  const comment = s[0] === 'expenses' && s[2] === 'comments';
  if (before == null) { if ('addedBy' in out) out.addedBy = uid; if (comment) out.by = uid; }
  else {
    if ('addedBy' in before || 'addedBy' in out) { if (before.addedBy === undefined) delete out.addedBy; else out.addedBy = before.addedBy; }
    if (comment) out.by = before.by;
  }
  if ('editedBy' in out && out.editedBy !== (before?.editedBy ?? undefined)) out.editedBy = uid;
  if (s[0] === 'chores' && 'lastBy' in out && out.lastBy !== (before?.lastBy ?? undefined)) out.lastBy = uid;
  // Each Done goes in the chore's log, written here so no phone can add a line for someone else (points.js counts it).
  // A phone never writes the log itself; a chore put back after Undo keeps the log it had.
  if (s[0] === 'chores' && s.length === 2) {
    const kept = Array.isArray(before?.log) ? before.log : before == null && Array.isArray(out.log) ? out.log.filter(l => l && typeof l.by === 'string' && typeof l.day === 'string').slice(-CHORE_LOG) : null;
    if (kept) out.log = kept; else delete out.log;
    if (before && out.lastAt && out.lastAt !== before.lastAt) out.log = [...(kept || []), { by: uid, at: Date.now(), day: localDay(), due: before.due || null }].slice(-CHORE_LOG);
  }
  return out;
}

// ---------- every change from a phone comes through here ----------
// All or nothing: each change is checked (who may, the money, the group rules, versions, size) before any is saved.
// An expense or payment is never deleted outright: a delete moves it to the bin (Recently deleted), where anyone
// in it can see who removed it and put it back.
function writeOps(uid, ops) {   // -> { status, body }
  const no = (status, error, extra) => ({ status, body: { error, ...(extra || {}) } });
  const sp = typeof storageProblem === 'function' ? storageProblem() : null;   // the laptop's disk is full (storage section)
  if (sp) return no(507, sp);
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) return no(400, 'bad ops');
  const now = Date.now(), plan = [], staged = {}, counted = new Map();
  const cur = p => Object.hasOwn(staged, p) ? staged[p] : db.docs[p];
  const alsoNew = new Set(ops.filter(x => x && x.op === 'set').map(x => x.path));
  for (const o of ops) {
    if (!o || !['set', 'update', 'delete'].includes(o.op)) return no(400, 'bad ops');
    if (!validPath(o.path) || segs(o.path).length % 2) return no(400, 'bad path');
    if (o.op !== 'delete' && (typeof o.data !== 'object' || !o.data || Array.isArray(o.data))) return no(400, 'bad data');
    const s = segs(o.path), entry = s[0] === 'expenses' && s.length === 2, before = cur(o.path), stored = db.docs[o.path];
    if (o.op === 'update' && before == null) return no(404, 'not found: ' + o.path);
    let data = o.data, baseV = null;
    if (entry && data) { const { v, changes, ...rest } = data; data = rest; if (Number.isSafeInteger(v) && v >= 0) baseV = v; }
    let after;
    if (o.op === 'set') after = data;
    else if (o.op === 'update') after = { ...before, ...data };
    else if (entry) { if (!canWrite(uid, o.path)) return no(403, 'not allowed'); if (before == null || before.deletedAt) continue; after = { ...before, deletedAt: now, deletedBy: uid }; }
    if (!canWrite(uid, o.path, after)) return no(403, 'not allowed');
    const wrong = entryProblem(uid, o.path, stored, after, alsoNew) || billProblem(o.path, stored, after) || repeatProblem(uid, o.path, stored, after);
    if (wrong) return no(422, wrong);
    const rule = groupProblem(uid, o.path, before, after);
    if (rule) return no(403, rule);
    if (after != null) after = authorsFixed(uid, o.path, before, after);   // who added, edited or did it is the signed-in person
    if (entry && baseV != null && before && staleFor(uid, before, baseV)) return no(409, STALE, { code: 'stale' });
    if (entry && after) {
      if (!before?.deletedAt && after.deletedAt) after.deletedBy = uid;   // the bin always names who really removed it
      if (before?.deletedAt && !after.deletedAt) after.deletedBy = null;
      const line = changeOf(uid, before, after, now);
      if (line?.what === 'edited') { after.editedAt = now; after.editedBy = uid; }
      const changes = line ? [...(before?.changes || []), line].slice(-LOG_KEEP) : before?.changes;
      after = { ...after, v: line ? line.v : before?.v || 0, ...(changes ? { changes } : {}) };
      if (!changes) delete after.changes;
    }
    if (after != null && Buffer.byteLength(JSON.stringify(after)) > MAX_DOC_BYTES) return no(413, 'That’s too big to save. Try a shorter note or fewer items.');
    if (before == null && after != null) {
      const parent = parentOf(o.path), n = counted.has(parent) ? counted.get(parent) : docCount(uid, parent);
      if (n >= MAX_DOCS) return no(429, 'That’s more than one person can keep here. Tidy up some old ones first.');
      counted.set(parent, n + 1);
    }
    staged[o.path] = after ?? null;
    plan.push({ op: entry && o.op === 'delete' ? 'update' : o.op, path: o.path, after });
  }
  if (!plan.length) return { status: 200, body: { ok: true } };
  const before = {};
  for (const x of plan) if (!Object.hasOwn(before, x.path)) before[x.path] = db.docs[x.path];
  for (const x of plan) { if (x.after == null) delete db.docs[x.path]; else db.docs[x.path] = x.after; }
  const paths = [...new Set(plan.map(x => x.path))];
  const saved = typeof commitDb === 'function' ? commitDb(paths) : (saveDb(), true);   // commitDb: storage section
  if (!saved) {
    for (const [p, d] of Object.entries(before)) { if (d === undefined) delete db.docs[p]; else db.docs[p] = d; }
    return no(507, (typeof storageProblem === 'function' && storageProblem()) || 'Couldn’t save to the laptop’s disk.');
  }
  broadcast(paths, null, before);
  try { leaversIn(uid, plan, before); } catch (e) { console.error(e); }   // someone left while still in a bill: pause it and ask who takes over
  // someone said they're away (or when they moved in): chores skip them, and bills shared by days at home follow (S2, S3)
  try { const gs = new Set(plan.filter(x => { const s = segs(x.path); return (s[0] === 'groups' && s.length === 4) || s[0] === 'chores'; }).map(x => segs(x.path)[0] === 'groups' ? segs(x.path)[1] : (x.after || before[x.path] || {}).groupId).filter(Boolean));
    for (const g of gs) { skipAwayChores(g, uid); if (plan.some(x => segs(x.path)[0] === 'groups' && segs(x.path)[1] === g)) respreadByDays(g, uid); } } catch (e) { console.error(e); }
  tellPeople(uid, plan, before).catch(e => console.error(e));
  if (paths.some(p => ['recurring', 'repeats'].includes(segs(p)[0]))) setImmediate(() => { try { postDueBills(); } catch (e) { console.error(e); } });   // a new bill due today shows up now
  const versions = {}; for (const p of paths) if (db.docs[p]?.v != null && segs(p)[0] === 'expenses') versions[p] = db.docs[p].v;
  return { status: 200, body: { ok: true, versions } };
}

// ---------- live updates ----------
// Every open page keeps one event stream. A change carries the documents themselves,
// so phones patch them in place instead of downloading whole collections again.
const listeners = new Map(); // res -> uid
const streamToken = new Map(); // res -> the session it was opened with (its hashed key)
// Sign a person out: their sessions (all, or all but `keep`, a hashed session key), the live streams those sessions opened,
// and, when `assistants` is set, any AI assistant they connected. Used by reset, sign out everywhere and the owner tools.
function endSessions(uid, { keep = null, assistants = false } = {}) {
  let n = 0;
  for (const [t, s] of Object.entries(users.sessions)) if (s.uid === uid && t !== keep) { delete users.sessions[t]; n++; }
  saveUsers();
  for (const [res, who] of listeners) if (who === uid && streamToken.get(res) !== keep) { try { res.end(); } catch {} listeners.delete(res); streamToken.delete(res); }
  if (assistants) mcp.revoke(uid);
  return n;
}
function broadcast(paths, extra, before = {}) {
  for (const [res, uid] of listeners) {
    const visible = paths.filter(p => canRead(uid, p, db.docs[p] ?? before[p] ?? null));
    // joined or left a group: what this person can see changed, so their phone reloads its lists
    if (paths.some(p => { const s = segs(p); return s[0] === 'groups' && s[2] === 'members' && s[3] === uid && (p in before) && (before[p] == null) !== (db.docs[p] == null); }))
      res.write('event: refresh\ndata: {}\n\n');
    // taken off an expense (or it moved to a group they're not in): to them it's gone
    const gone = paths.filter(p => !visible.includes(p) && before[p] != null && db.docs[p] != null && canRead(uid, p, before[p]));
    if (!visible.length && !gone.length && !extra) continue;
    const docs = {}; for (const p of visible) docs[p] = shownTo(uid, p, db.docs[p] ?? null); for (const p of gone) docs[p] = null;
    res.write(`event: change\ndata: ${JSON.stringify({ paths: [...visible, ...gone], docs, ...(extra || {}) })}\n\n`);
  }
}
const tellEveryone = (event, data) => { for (const res of listeners.keys()) res.write(`event: ${event}\ndata: ${JSON.stringify(data || {})}\n\n`); };

// ---------- backups ----------
// In data/backups: a copy of db.json every 6 hours and at every start (so each update starts with one), 12 kept;
// the first one of each day (30 kept); and one each Sunday (a year kept). Runs hourly. A failure (full disk) is
// caught, logged and shown to the owner; the app carries on.
let lastBackupAt = null, lastSnapshotAt = 0;
const backupState = { error: null, at: null };
try { const n = newestBackups()[0]; if (n) lastBackupAt = fs.statSync(n).mtimeMs; } catch {}
function backup(atStart) {
  try {
    if (!flushDb()) throw diskError(Object.assign(new Error('db.json couldn’t be saved'), { code: storage.failing['db.json']?.code }));
    if (!fs.existsSync(DB_FILE)) save(DB_FILE, db);   // a brand-new install: the first copy still has something to copy
    const now = new Date(), day = localDay(now);
    {
      const daily = path.join(BACKUP_DIR, `db-${day}.json`);
      if (!fs.existsSync(daily)) { fs.copyFileSync(DB_FILE, daily); lastBackupAt = Date.now(); }
      const weekly = path.join(BACKUP_DIR, `db-weekly-${day}.json`);
      if (now.getDay() === 0 && !fs.existsSync(weekly)) fs.copyFileSync(DB_FILE, weekly);
      if (atStart || Date.now() - lastSnapshotAt >= SNAPSHOT_HOURS * 3600e3) {
        lastSnapshotAt = Date.now();
        const recent = fs.readdirSync(BACKUP_DIR).filter(f => /^db-\d{4}-\d\d-\d\d-\d{4}\.json$/.test(f)).sort().pop();
        const same = recent && fs.readFileSync(path.join(BACKUP_DIR, recent)).equals(fs.readFileSync(DB_FILE));   // nothing changed since: no new copy
        if (!same) fs.copyFileSync(DB_FILE, path.join(BACKUP_DIR, `db-${localStamp(now)}.json`));
        lastBackupAt = Date.now();
      }
    }
    const trim = (re, keep) => { const old = fs.readdirSync(BACKUP_DIR).filter(f => re.test(f)).sort();
      for (const f of old.slice(0, Math.max(0, old.length - keep))) fs.unlinkSync(path.join(BACKUP_DIR, f)); };
    trim(/^db-\d{4}-\d\d-\d\d\.json$/, KEEP_BACKUPS);
    trim(/^db-weekly-\d{4}-\d\d-\d\d\.json$/, KEEP_WEEKLY);
    trim(/^db-\d{4}-\d\d-\d\d-\d{4}\.json$/, KEEP_RECENT);
    trim(/^extra-\d{4}-\d\d-\d\d\.zip$/, KEEP_BACKUPS);
    trim(/^before-restore-/, 5 * 5);   // the copies a restore keeps of what was there (five restores' worth)
    // users.json.bak is never refreshed from a file that has lost everyone (it is what a damaged users.json comes back from)
    SIDE.refreshBak(USERS_FILE, u => isPlainObject(u?.users) && Object.keys(u.users).length > 0);
    SIDE.refreshBak(PUSH_FILE);
    for (const f of ['oauth.json', 'paylinks.json', 'claims.json']) SIDE.refreshBak(path.join(DATA_DIR, f));
    // once a day, a dated copy of everything besides the records: accounts (without sign-ins), assistants, pay links, claims
    const extra = path.join(BACKUP_DIR, `extra-${day}.zip`);
    if (!fs.existsSync(extra)) {
      const tmp = extra + '.part', sink = fileSink(tmp, '', null), z = zipStream(sink);
      try { for (const f of BACKUP_FILES) if (f !== 'db.json') { const b = backupBytes(f); if (b) z.add(f, b); } z.end(); fs.renameSync(tmp, extra); fs.chmodSync(extra, 0o600); }
      catch (e) { sink.abort(); throw e; }
    }
    pruneSessions();
    prunePhotos();
    backupState.error = null; backupState.at = Date.now();
  } catch (e) {
    diskError(e);
    backupState.error = e.code === 'ENOSPC' || e.code === 'EDQUOT' ? 'The laptop’s disk is full, so no backup could be made.' : `The backup didn’t work: ${e.message}`;
    console.error('Backup:', e.message);
  }
  copyOut(false, atStart);
}
// The copy that survives this laptop's disk, in BACKUP_COPY_DIR: today's records (db.json, users.json, oauth.json) in one
// file, refreshed every 6 hours, 14 days kept; and photos/, where each receipt photo is copied once, the first time it's seen.
// With BACKUP_PASSPHRASE the day's file is a .locked one, and so is each photo.
const copyState = { at: null, error: null };
const copyRe = /^split-it-backup-\d{4}-\d\d-\d\d\.(zip|locked)$/;
const copyName = day => `split-it-backup-${day}.${BACKUP_PASSPHRASE ? 'locked' : 'zip'}`;
function copyOut(force, atStart) {
  if (!BACKUP_COPY_DIR) return null;
  try {
    const mine = () => fs.readdirSync(BACKUP_COPY_DIR).filter(f => copyRe.test(f)).sort();
    const file = path.join(BACKUP_COPY_DIR, copyName(localDay()));
    const age = fs.existsSync(file) ? Date.now() - fs.statSync(file).mtimeMs : Infinity;
    // hourly, the copy is only made when today's is missing or 6 hours old, or the last try failed (a drive unplugged)
    if (!force && !atStart && age < SNAPSHOT_HOURS * 3600e3 && !copyState.error) return copyState;
    fs.mkdirSync(BACKUP_COPY_DIR, { recursive: true });
    const key = BACKUP_PASSPHRASE ? lockSession(BACKUP_PASSPHRASE) : null;   // one slow key per run, for the file and every photo
    writeBackup(file, { photos: false, pass: BACKUP_PASSPHRASE, key });
    copyPhotosOut(key);
    const all = mine(); for (const f of all.slice(0, Math.max(0, all.length - KEEP_COPIES))) fs.unlinkSync(path.join(BACKUP_COPY_DIR, f));
    copyState.at = fs.statSync(path.join(BACKUP_COPY_DIR, mine().pop())).mtimeMs; copyState.error = null;
  } catch (e) {
    copyState.error = e.code === 'ENOENT' || e.code === 'EACCES' || e.code === 'EROFS' ? `Can’t write to ${BACKUP_COPY_DIR}. Is the drive plugged in?`
      : e.code === 'ENOSPC' || e.code === 'EDQUOT' ? `The backup drive (${BACKUP_COPY_DIR}) is full.` : e.message;
    console.error('Backup copy:', e.message);
  }
  return copyState;
}
// Receipt photos never change (a new photo gets a new name), so each goes to the copy folder once.
function copyPhotosOut(key) {
  const dir = path.join(BACKUP_COPY_DIR, 'photos'); fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(PHOTO_DIR)) {
    if (!/^[a-f0-9]{24}\.jpg$/.test(f)) continue;
    const plain = path.join(dir, f), locked = plain + '.locked';
    if (key) {
      if (fs.existsSync(locked)) continue;
      const tmp = locked + '.part'; fs.writeFileSync(tmp, lockBuf(fs.readFileSync(path.join(PHOTO_DIR, f)), key), { mode: 0o600 }); fs.renameSync(tmp, locked);
      try { fs.unlinkSync(plain); } catch {}   // a passphrase was set later: the unlocked copy goes once the locked one is there
    } else if (!fs.existsSync(plain) && !fs.existsSync(locked)) {
      const tmp = plain + '.part'; fs.copyFileSync(path.join(PHOTO_DIR, f), tmp); fs.renameSync(tmp, plain);
    }
  }
}
const backupList = () => fs.readdirSync(BACKUP_DIR).filter(f => /^db-(weekly-)?\d{4}-\d\d-\d\d(-\d{4})?\.json$/.test(f))
  .sort((a, b) => { const k = f => f.replace('weekly-', '').replace(/\.json$/, '').padEnd(18, '0'); return k(b).localeCompare(k(a)); })
  .map(f => { const st = fs.statSync(path.join(BACKUP_DIR, f)); return { file: f, bytes: st.size, at: st.mtimeMs }; });
// How full the data folder's disk is, and what the owner should hear about now (shown on their page and as a banner).
const diskUse = () => { try { const st = fs.statfsSync(DATA_DIR), total = st.blocks * st.bsize, free = st.bavail * st.bsize; return { free, total, used: total ? 1 - free / total : 0 }; } catch { return null; } };
const whenText = t => new Date(t).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function ownerAlerts() {
  const out = [], sp = storageProblem(), d = diskUse();
  if (sp) out.push({ kind: 'disk', text: `Changes can’t be saved right now. ${sp}` });
  else if (d && d.used >= 0.9) out.push({ kind: 'disk', text: `The laptop’s disk is ${Math.round(d.used * 100)}% full (${(d.free / 1e9).toFixed(1)} GB left). When it’s full, Split it can’t save anything new. Free some space soon.` });
  for (const r of recovered) out.push({ kind: 'recovered', dismiss: true, text: `${r.file} was damaged when Split it started on ${whenText(r.at)}, so it was put back from the copy ${r.from}, taken ${whenText(r.copyAt)}. Anything added after that copy is missing: check recent expenses and add them again. The damaged file was kept as ${r.kept}.` });
  for (const r of SIDE.damaged) out.push({ kind: 'recovered', text: `${r.file} was damaged when Split it started on ${whenText(r.at)}. ${r.from ? `It was put back from ${r.from}, the copy made at the last daily backup.` : 'There was no copy to put it back from, so it started empty.'} The damaged file was kept as ${r.kept}.` });
  if (backupState.error) out.push({ kind: 'backup', text: backupState.error });
  return out;
}
// Photos stay with their expense. Once an expense has been in the bin for two years, its photo goes too.
function prunePhotos() {
  const cutoff = Date.now() - PHOTO_KEEP_DELETED_DAYS * 864e5; let n = 0;
  for (const [k, e] of Object.entries(db.docs)) {
    if (!e || !e.photo || !e.deletedAt || e.deletedAt > cutoff || segs(k)[0] !== 'expenses') continue;
    try { fs.unlinkSync(path.join(PHOTO_DIR, e.photo + '.jpg')); } catch {}
    db.docs[k] = { ...e, photo: null }; n++;
  }
  if (n) saveDb();
  // A photo uploaded but never saved with an expense (the form was closed) goes after 2 days
  const used = new Set(); for (const d of Object.values(db.docs)) if (d && typeof d.photo === 'string') used.add(d.photo);
  try { for (const f of fs.readdirSync(PHOTO_DIR)) {
    const m = /^([a-f0-9]{24})\.jpg$/.exec(f); if (!m || used.has(m[1])) continue;
    const fp = path.join(PHOTO_DIR, f); if (Date.now() - fs.statSync(fp).mtimeMs > 2 * 864e5) fs.unlinkSync(fp);
  } } catch (e) { console.error('Photos:', e.message); }
}

// ---------- zip files (store only, no compression library needed) ----------
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = buf => { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; };
// Writes a zip one entry at a time into a sink ({ write(buf), end() }), so a backup never sits whole in memory:
// only one file (one photo) at a time. Store only. Plain zip, so it stops at 4 GB and 65535 files.
function zipStream(sink) {
  const central = []; let off = 0, count = 0;
  const d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return {
    add(name, data) {
      const n = Buffer.from(name, 'utf8'), crc = crc32(data);
      if (off + 30 + n.length + data.length > 0xFFFFFFFF || count >= 0xFFFF) throw new Error('The backup is bigger than a zip can hold (4 GB). Copy the data folder by hand instead.');
      const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(0, 8);
      local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26); local.writeUInt16LE(0, 28);
      const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(0, 10);
      c.writeUInt16LE(dosTime, 12); c.writeUInt16LE(dosDate, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28);
      c.writeUInt16LE(0, 30); c.writeUInt16LE(0, 32); c.writeUInt16LE(0, 34); c.writeUInt16LE(0, 36); c.writeUInt32LE(0, 38); c.writeUInt32LE(off, 42);
      sink.write(local); sink.write(n); sink.write(data); central.push(c, n); off += local.length + n.length + data.length; count++;
    },
    end() {
      const cd = Buffer.concat(central), end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16); end.writeUInt16LE(0, 20);
      sink.write(cd); sink.write(end); sink.end();
    },
  };
}
function zipWrite(entries) {   // entries: [{name, data: Buffer}] -> the zip in memory (small things and the tests)
  const parts = [], z = zipStream({ write: b => parts.push(b), end() {} });
  for (const { name, data } of entries) z.add(name, data);
  z.end(); return Buffer.concat(parts);
}
function zipRead(buf) {   // -> { name: Buffer }, understands stored and deflated entries
  let i = buf.length - 22; while (i >= 0 && buf.readUInt32LE(i) !== 0x06054b50) i--;
  if (i < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(i + 10); let p = buf.readUInt32LE(i + 16); const out = {};
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const ln = buf.readUInt16LE(lo + 26), lx = buf.readUInt16LE(lo + 28), start = lo + 30 + ln + lx, raw = buf.slice(start, start + csize);
    if (!name.endsWith('/')) out[name] = method === 8 ? zlib.inflateRawSync(raw) : method === 0 ? raw : (() => { throw new Error('unsupported zip entry ' + name); })();
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
// ---------- locked backups ----------
// The same layout Budget it uses: a 6-byte mark, 16 bytes of salt, a 12-byte nonce, a 16-byte seal, then the zip encrypted
// with AES-256-GCM. The key comes from the passphrase through scrypt, so guessing is slow. Split it's mark is SIBK1,
// Budget it's is BIBK1, so a backup of one app put into the other gets a plain answer.
const LOCK_MAGIC = Buffer.from('SIBK1\n'), BUDGET_MAGIC = Buffer.from('BIBK1\n'), LOCK_HEAD = 6 + 16 + 12 + 16;
const lockKey = (pass, salt) => crypto.scryptSync(String(pass), salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
const lockSession = pass => { const salt = crypto.randomBytes(16); return { salt, key: lockKey(pass, salt) }; };
const lockedError = msg => Object.assign(new Error(msg), { locked: true });
function lockBuf(buf, k) {   // k: a lockSession
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', k.key, iv);
  const enc = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([LOCK_MAGIC, k.salt, iv, c.getAuthTag(), enc]);
}
const isLocked = buf => buf.length > LOCK_HEAD && buf.subarray(0, 6).equals(LOCK_MAGIC);
function unlockBuf(buf, pass, keys = new Map()) {   // keys: salt -> key, so files locked in one run cost one scrypt
  if (!pass) throw lockedError('This backup is locked. Enter its passphrase.');
  const salt = buf.subarray(6, 22), id = salt.toString('hex');
  if (!keys.has(id)) keys.set(id, lockKey(pass, salt));
  const d = crypto.createDecipheriv('aes-256-gcm', keys.get(id), buf.subarray(22, 34)); d.setAuthTag(buf.subarray(34, 50));
  try { return Buffer.concat([d.update(buf.subarray(LOCK_HEAD)), d.final()]); } catch { throw lockedError('That passphrase doesn’t open this backup.'); }
}
const readAt = (fd, len, pos) => { const b = Buffer.alloc(len); let got = 0; while (got < len) { const n = fs.readSync(fd, b, got, len - got, pos + got); if (!n) break; got += n; } return got === len ? b : b.subarray(0, got); };
const fileHead = (file, n) => { const fd = fs.openSync(file, 'r'); try { return readAt(fd, n, 0); } finally { fs.closeSync(fd); } };
const isLockedFile = file => { try { return fileHead(file, 6).equals(LOCK_MAGIC); } catch { return false; } };
// Where a backup is written: straight to a file, locked on the way when there's a passphrase. The seal is only known
// at the end, so its place in the header is filled in last.
function fileSink(file, pass, k) {
  const fd = fs.openSync(file, 'w', 0o600);
  const raw = buf => { let o = 0; while (o < buf.length) o += fs.writeSync(fd, buf, o, buf.length - o); };
  let cipher = null;
  if (pass) { k = k || lockSession(pass); const iv = crypto.randomBytes(12); cipher = crypto.createCipheriv('aes-256-gcm', k.key, iv); raw(Buffer.concat([LOCK_MAGIC, k.salt, iv, Buffer.alloc(16)])); }
  return {
    write(buf) { const b = cipher ? cipher.update(buf) : buf; if (b.length) raw(b); },
    end() { if (cipher) { const f = cipher.final(); if (f.length) raw(f); fs.writeSync(fd, cipher.getAuthTag(), 0, 16, 34); } fs.fsyncSync(fd); fs.closeSync(fd); },
    abort() { try { fs.closeSync(fd); } catch {} try { fs.unlinkSync(file); } catch {} },
  };
}
// What a backup holds. Left out on purpose: sign-ins (sessions) and open invite links, which could be used to get in,
// one-time assistant sign-in codes, and phone notification subscriptions and their sending key (phones turn
// notifications on again after a move). A restore keeps the ones this laptop has now.
const BACKUP_FILES = ['db.json', 'users.json', 'oauth.json', 'claims.json', 'paylinks.json', 'paylink.key'];
function backupBytes(name) {
  const fp = path.join(DATA_DIR, name); if (!fs.existsSync(fp)) return null;
  const buf = fs.readFileSync(fp);
  try {
    if (name === 'users.json') { const u = JSON.parse(buf.toString('utf8')); u.sessions = {}; delete u.invites; return Buffer.from(JSON.stringify(u)); }
    if (name === 'oauth.json') { const o = JSON.parse(buf.toString('utf8')); if (o && o.codes) o.codes = {}; return Buffer.from(JSON.stringify(o)); }
  } catch {}
  return buf;
}
// A full backup written to a file as it's made (photos one at a time), then put in place. Throws on a full disk.
function writeBackup(file, { photos = true, pass = '', key = null } = {}) {
  if (!flushDb()) throw diskError(Object.assign(new Error('db.json couldn’t be saved'), { code: storage.failing['db.json']?.code }));
  if (!fs.existsSync(DB_FILE)) save(DB_FILE, db);   // a brand-new install: a backup still holds a (nearly empty) records file
  const tmp = file + '.part', sink = fileSink(tmp, pass, key);
  try {
    const z = zipStream(sink);
    for (const f of BACKUP_FILES) { const b = backupBytes(f); if (b) z.add(f, b); }
    let n = 0;
    if (photos) for (const f of fs.readdirSync(PHOTO_DIR)) if (/^[a-f0-9]{24}\.jpg$/.test(f)) { z.add('photos/' + f, fs.readFileSync(path.join(PHOTO_DIR, f))); n++; }
    z.add('README.txt', Buffer.from(`Split it backup, ${new Date().toString()}\n`
      + (photos ? '' : 'Receipt photos are not in this file: they are in the photos folder next to it, each copied once.\n')
      + 'To restore: on the laptop, run  node server.js restore THIS-FILE  (it finds the photos folder next to it by itself),\n'
      + 'or in the app: tap your picture, People, backups and health, Restore a backup.\n'
      + 'Sign-ins are not in a backup, so after a restore on a new laptop everyone signs in again with their password.\n'));
    z.end();
    fs.renameSync(tmp, file);
    return { photos: n };
  } catch (e) { sink.abort(); throw diskError(e); }
}

// ---------- restoring ----------
// Reads a zip from a file without loading all of it: the list first, then one entry at a time.
function zipOpen(fd) {
  const size = fs.fstatSync(fd).size, tailLen = Math.min(size, 22 + 65535), tail = readAt(fd, tailLen, size - tailLen);
  let i = tail.length - 22; while (i >= 0 && tail.readUInt32LE(i) !== 0x06054b50) i--;
  if (i < 0) throw new Error('That file isn’t a Split it backup (it isn’t a zip).');
  const count = tail.readUInt16LE(i + 10), cdSize = tail.readUInt32LE(i + 12), cdOff = tail.readUInt32LE(i + 16);
  if (cdOff + cdSize > size) throw new Error('That backup is cut short or damaged.');
  const cd = readAt(fd, cdSize, cdOff), entries = new Map(); let p = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new Error('That backup is damaged.');
    const method = cd.readUInt16LE(p + 10), csize = cd.readUInt32LE(p + 20), nlen = cd.readUInt16LE(p + 28), xlen = cd.readUInt16LE(p + 30), clen = cd.readUInt16LE(p + 32), lo = cd.readUInt32LE(p + 42);
    const name = cd.subarray(p + 46, p + 46 + nlen).toString('utf8');
    if (!name.endsWith('/')) entries.set(name, { method, csize, lo });
    p += 46 + nlen + xlen + clen;
  }
  const read = name => {
    const e = entries.get(name); if (!e) return null;
    const h = readAt(fd, 30, e.lo); if (h.length < 30 || h.readUInt32LE(0) !== 0x04034b50) throw new Error('That backup is damaged.');
    const raw = readAt(fd, e.csize, e.lo + 30 + h.readUInt16LE(26) + h.readUInt16LE(28));
    if (e.method === 8) return zlib.inflateRawSync(raw);
    if (e.method === 0) return raw;
    throw new Error('That zip uses a kind of compression this can’t read.');
  };
  return { names: [...entries.keys()], read };
}
// A locked file, unlocked into a work file a piece at a time. Nothing is used unless the seal checks out at the end.
function unlockFile(src, pass, dest) {
  const fd = fs.openSync(src, 'r');
  try {
    const head = readAt(fd, LOCK_HEAD, 0);
    if (!pass) throw lockedError('This backup is locked. Enter its passphrase.');
    const d = crypto.createDecipheriv('aes-256-gcm', lockKey(pass, head.subarray(6, 22)), head.subarray(22, 34)); d.setAuthTag(head.subarray(34, 50));
    const out = fs.openSync(dest, 'w', 0o600);
    try {
      const write = b => { let o = 0; while (o < b.length) o += fs.writeSync(out, b, o, b.length - o); };
      for (let pos = LOCK_HEAD; ;) { const chunk = readAt(fd, 1 << 20, pos); if (!chunk.length) break; write(d.update(chunk)); pos += chunk.length; }
      try { write(d.final()); } catch { throw lockedError('That passphrase doesn’t open this backup.'); }
    } finally { fs.closeSync(out); }
  } finally { fs.closeSync(fd); }
}
// Put a backup back: a full zip, a locked one, or a plain db.json (one of the daily copies). Everything is read and
// checked first, and what is here now is kept in data/backups (before-restore-...), so a restore can itself be undone.
// photosDir: a folder of photos to bring back too (the photos/ folder next to a copy off the laptop).
function restoreFile(file, pass = '', { photosDir = null } = {}) {
  let src = file, tmp = null, fd = null;
  try {
    const head = fileHead(file, 8);
    if (head.subarray(0, 6).equals(BUDGET_MAGIC)) throw new Error('That’s a Budget it backup, not a Split it one.');
    if (head.subarray(0, 6).equals(LOCK_MAGIC)) { if (!pass) throw lockedError('This backup is locked. Enter its passphrase.'); tmp = workFile('unlocked'); unlockFile(file, pass, tmp); src = tmp; }
    const got = {};
    const parse = (name, buf) => { try { return JSON.parse(buf.toString('utf8').replace(/^﻿/, '')); } catch { throw new Error(`${name} in that backup is damaged, so nothing was changed.`); } };
    let zip = null;
    if (/^\s*[{[]/.test(fileHead(src, 8).toString('utf8').replace(/^﻿/, ''))) got.db = parse('That file', fs.readFileSync(src));   // a plain db.json
    else {
      fd = fs.openSync(src, 'r'); zip = zipOpen(fd);
      const d = zip.read('db.json'); if (!d) throw new Error('That backup has no db.json in it, so nothing was changed.');
      got.db = parse('db.json', d);
      const u = zip.read('users.json'); if (u) got.users = parse('users.json', u);
      const o = zip.read('oauth.json'); if (o) { parse('oauth.json', o); got.oauth = o; }
      const cl = zip.read('claims.json'); if (cl) { parse('claims.json', cl); got.claims = cl; }
      const pl = zip.read('paylinks.json'), plk = zip.read('paylink.key'); if (pl && plk && plk.length >= 32) { parse('paylinks.json', pl); got.paylinks = pl; got.paylinkKey = plk; }
      const pk = zip.read('push-keys.json'); if (pk) try { const k = JSON.parse(pk.toString('utf8')); if (k.publicKey && k.privateJwk) got.pushKeys = pk; } catch {}
      const pj = zip.read('push.json'); if (pj) try { const x = JSON.parse(pj.toString('utf8')); if (isPlainObject(x)) got.push = x; } catch {}
    }
    const bad = dataProblem(got.db); if (bad) throw new Error(`That can’t be restored: ${bad}. Nothing was changed.`);
    const badU = got.users && usersProblem(got.users); if (badU) throw new Error(`That can’t be restored: in users.json ${badU}. Nothing was changed.`);
    // keep what we have first (if the disk is full this fails here, before anything is replaced)
    if (!flushDb()) throw diskError(Object.assign(new Error('db.json couldn’t be saved'), { code: storage.failing['db.json']?.code }));
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    try { for (const f of ['db.json', 'users.json', 'push.json', 'oauth.json', 'claims.json']) { const fp = path.join(DATA_DIR, f); if (fs.existsSync(fp)) fs.copyFileSync(fp, path.join(BACKUP_DIR, `before-restore-${stamp}-${f}`)); } }
    catch (e) { throw diskError(e); }
    const was = db; db = got.db; mendDates(db.docs); dbDirty = true;
    if (!flushDb()) { db = was; dbDirty = false; throw diskError(Object.assign(new Error('db.json couldn’t be saved'), { code: storage.failing['db.json']?.code })); }
    // Sign-ins and open invites are not in a backup: the ones here now keep working if that person is still there.
    if (got.users) { const now = users; users = got.users; users.sessions = {}; users.sessionsHashed = true;
      for (const [t, s] of Object.entries(now.sessions || {})) if (userOf(s.uid)) users.sessions[t] = s;
      if (!users.invites && now.invites) users.invites = now.invites;
      saveUsers(); }
    if (got.pushKeys) { fs.writeFileSync(PUSH_KEYS_FILE, got.pushKeys, { mode: 0o600 }); pushKeys = push.loadKeys(PUSH_KEYS_FILE); }
    if (got.push) { pushes = { subs: {}, ...got.push }; savePushes(); }
    // Assistant sign-ins work like the people's: the ones this laptop has now stay as they are, so an assistant that was
    // disconnected since the backup (or after a password reset) isn't let back in. A laptop with none takes the backup's.
    if (got.oauth) {
      const fp = path.join(DATA_DIR, 'oauth.json'); let cur = null, o = got.oauth;
      try { cur = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch {}
      if (isPlainObject(cur) && isPlainObject(cur.tokens) && Object.keys(cur.tokens).length) {
        const b = JSON.parse(o.toString('utf8')) || {};
        o = Buffer.from(JSON.stringify({ ...b, clients: { ...(isPlainObject(b.clients) ? b.clients : {}), ...(isPlainObject(cur.clients) ? cur.clients : {}) }, tokens: cur.tokens, codes: {} }));
      }
      fs.writeFileSync(fp, o, { mode: 0o600 });
    }
    if (got.claims) { fs.writeFileSync(path.join(DATA_DIR, 'claims.json'), got.claims, { mode: 0o600 }); claims.reload(); }
    // pay links come back on a laptop that has none (a move to a new one), with the key that makes their addresses work
    if (got.paylinks) { const fp = path.join(DATA_DIR, 'paylinks.json'); let cur = null; try { cur = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch {}
      if (!cur || !Object.keys(cur.links || {}).length) { fs.writeFileSync(fp, got.paylinks, { mode: 0o600 }); fs.writeFileSync(path.join(DATA_DIR, 'paylink.key'), got.paylinkKey, { mode: 0o600 }); paylinks.reload(); } }
    let photos = 0;
    if (zip) for (const name of zip.names) if (/^photos\/[a-f0-9]{24}\.jpg$/.test(name)) { fs.writeFileSync(path.join(PHOTO_DIR, name.slice(7)), zip.read(name), { mode: 0o600 }); photos++; }
    if (photosDir && fs.existsSync(photosDir)) {
      const keys = new Map();
      for (const f of fs.readdirSync(photosDir)) {
        const m = f.match(/^([a-f0-9]{24}\.jpg)(\.locked)?$/); if (!m) continue;
        const to = path.join(PHOTO_DIR, m[1]); if (fs.existsSync(to)) continue;
        try { const b = fs.readFileSync(path.join(photosDir, f)); fs.writeFileSync(to, m[2] ? unlockBuf(b, pass, keys) : b, { mode: 0o600 }); photos++; }
        catch (e) { if (!e.locked) throw e; }   // a photo locked with another passphrase is skipped
      }
    }
    tellEveryone('reload', { why: 'restore' });
    return { docs: Object.keys(db.docs).length, users: got.users ? Object.keys(got.users.users).length : null, photos };
  } finally {
    if (fd != null) try { fs.closeSync(fd); } catch {}
    if (tmp) try { fs.unlinkSync(tmp); } catch {}
  }
}

// ---------- is there a newer Split it? ----------
// Asked only when the owner opens their page, at most twice a day. It reads the public release list on GitHub
// and sends nothing about this house. UPDATE_CHECK=off turns it off.
const RELEASES_URL = process.env.RELEASES_URL || 'https://api.github.com/repos/sherrypanaich/split-it/releases/latest';
const newerThan = (a, b) => { const x = String(a).replace(/^v/, '').split('.').map(Number), y = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
let release = { at: 0, data: { current: VERSION, latest: null, newer: false, url: null } };
async function latestRelease() {
  if ((process.env.UPDATE_CHECK || '').toLowerCase() === 'off') return { ...release.data, off: true };
  if (Date.now() - release.at < 12 * 3600e3) return release.data;
  release.at = Date.now();
  try {
    const r = await fetch(RELEASES_URL, { headers: { 'User-Agent': 'split-it', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(6000) });
    const d = r.ok ? await r.json() : null;
    if (d && /^v?\d+\.\d+\.\d+$/.test(d.tag_name || '')) release.data = { current: VERSION, latest: String(d.tag_name).replace(/^v/, ''), newer: newerThan(d.tag_name, VERSION),
      url: /^https:\/\/github\.com\//.test(d.html_url || '') ? d.html_url : null, name: String(d.name || '').slice(0, 120) };
  } catch {}
  return release.data;
}

// ---------- exchange rates for trips ----------
// One shared copy for the whole house in data/rates.json, fetched at most once a day from frankfurter.app
// (European Central Bank rates, free, no key). If that service is down, the last good rates are used and the
// page says which day they're from. Every expense still keeps the rate it was converted at.
const RATES_FILE = path.join(DATA_DIR, 'rates.json');
const RATES_URL = (process.env.RATES_URL || 'https://api.frankfurter.app/latest').trim();
let fx = (() => { try { const r = JSON.parse(fs.readFileSync(RATES_FILE, 'utf8')); return r && typeof r.rates === 'object' ? r : {}; } catch { return {}; } })();
let fxBusy = null;
const fxFresh = () => !!fx.fetchedAt && ymd(new Date(fx.fetchedAt)) === ymd(new Date());
function refreshRates(force) {
  if (RATES_URL === 'off' || (!force && fxFresh())) return Promise.resolve(fx);
  if (!force && fx.triedAt && Date.now() - fx.triedAt < 3600e3) return Promise.resolve(fx);   // it failed lately: try again in an hour
  if (fxBusy) return fxBusy;
  fxBusy = (async () => {
    fx.triedAt = Date.now();
    try {
      const r = await fetch(RATES_URL, { signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'split-it' } });
      if (!r.ok) throw new Error('the rate service answered ' + r.status);
      const d = await r.json(), base = String(d?.base || 'EUR').toUpperCase(), rates = { [base]: 1 };
      for (const [k, v] of Object.entries(d?.rates || {})) if (/^[A-Z]{3}$/.test(k) && Number(v) > 0) rates[k] = Number(v);
      if (Object.keys(rates).length < 3 || !/^\d{4}-\d\d-\d\d$/.test(d?.date || '')) throw new Error('the rate service sent something unexpected');
      fx = { base, date: d.date, rates, fetchedAt: Date.now(), triedAt: Date.now(), error: null };
    } catch (e) { fx.error = e.message || 'couldn’t reach the rate service'; }
    // Only a cache: a rates file that can't be written must not stop every other save (save() would mark the disk as failing).
    try { const tmp = RATES_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(fx)); fs.renameSync(tmp, RATES_FILE); } catch (e) { console.error('Couldn’t save rates.json:', e.message); }
    return fx;
  })().finally(() => { fxBusy = null; });
  return fxBusy;
}
// How much one `cur` is worth in the home currency, from the shared copy, or null when there is no rate for it.
function rateTo(cur) {
  cur = String(cur || '').toUpperCase(); if (cur === HOME) return 1;
  const r = fx.rates || {}; if (!(r[cur] > 0) || !(r[HOME] > 0)) return null;
  return +(r[HOME] / r[cur]).toPrecision(6);
}
// What the page and the assistant see: the rates against the home currency, the day they're from, and whether they're old.
const ratesView = () => ({ home: HOME, date: fx.date || null, fetchedAt: fx.fetchedAt || null, stale: !fxFresh(), error: fxFresh() ? null : fx.error || null,
  rates: Object.fromEntries(Object.keys(fx.rates || {}).filter(c => c !== HOME).map(c => [c, rateTo(c)]).filter(([, v]) => v)) });

// ---------- phone notifications ----------
let pushKeys = push.loadKeys(PUSH_KEYS_FILE);
const nudges = new Map();
const money = new Intl.NumberFormat('en-CA', { style: 'currency', currency: HOME, currencyDisplay: 'narrowSymbol' });
const cad = cents => money.format((cents || 0) / 100);
const nameFor = id => db.docs['people/' + id]?.nickname || userOf(id)?.name || (users.former && Object.hasOwn(users.former, String(id)) ? 'Former member' : 'Someone');
async function notify(uids, message) {
  let sent = 0, changed = false;
  for (const id of new Set(uids)) {
    for (const sub of [...subsOf(id)]) {
      const r = await push.sendOne(pushKeys, sub, { url: '/', ...message }, PUSH_CONTACT);
      if (r === 'ok') sent++;
      if (r === 'gone') { pushes.subs[id] = pushes.subs[id].filter(s => s !== sub); changed = true; }
    }
  }
  if (changed) savePushes();
  return sent;
}
const activeMembers = gid => { const prefix = `groups/${gid}/members/`;
  return Object.entries(db.docs).filter(([mk, m]) => mk.startsWith(prefix) && m && m.active !== false).map(([mk]) => mk.slice(prefix.length)).filter(id => userOf(id)); };
// Tell housemates about things that involve them: new expenses, payments to confirm, comments,
// a variable bill that got its amount, an expense whose amount or split changed, and budgets being used up.
async function tellPeople(uid, ops, before) {
  for (const o of ops) {
    const s = segs(o.path), prev = before[o.path], d = db.docs[o.path];
    // a chore swap: whoever now has the turn hears about it
    if (s[0] === 'chores' && s.length === 2 && d && prev && d.swap && d.swap.at !== prev.swap?.at && Array.isArray(d.order) && d.order.length) {
      const who = d.order[(d.turn || 0) % d.order.length];
      const what = d.title || 'A chore', other = d.swap.from;
      if (who && who !== uid && userOf(who)) await notify([who], { title: `${nameFor(uid)} swapped a chore with you`, body: `${what} is yours this time${d.due ? ', due ' + d.due : ''}. ${nameFor(other)} takes your turn instead.`, tag: 'chore-' + s[1] });
      else if (other && other !== uid && userOf(other)) await notify([other], { title: `${nameFor(uid)} took your turn`, body: `${what} is theirs this time. You take their turn instead.`, tag: 'chore-' + s[1] });
      continue;
    }
    if (s[0] !== 'expenses' || !d) continue;
    const fresh = o.op === 'set' && prev == null;
    // moved to the bin: everyone in it hears who removed what, so a debt can't quietly disappear
    if (s.length === 2 && prev && !prev.deletedAt && d.deletedAt) {
      const g = d.groupId ? db.docs['groups/' + d.groupId] : null, where = g?.name ? ` in ${g.name}` : '';
      const told = [...new Set([...(d.people || []), d.paidBy, d.from, d.to, d.addedBy])].filter(x => x && x !== uid && userOf(x));
      const what = d.kind === 'payment' ? `the ${cad(d.amount)} payment from ${nameFor(d.from)} to ${nameFor(d.to)}` : `${d.title || 'an expense'} (${cad(d.amount)})`;
      await notify(told, { title: `${nameFor(uid)} removed ${d.kind === 'payment' ? 'a payment' : d.title || 'an expense'}`,
        body: `${what[0].toUpperCase() + what.slice(1)}${where}. It no longer counts. Find it in Recently deleted to put it back.`, tag: 'del-' + s[1] });
      continue;
    }
    // put back from the bin: the same people hear it counts again, so a removed debt can't quietly return either
    if (s.length === 2 && prev && prev.deletedAt && !d.deletedAt) {
      const g = d.groupId ? db.docs['groups/' + d.groupId] : null, where = g?.name ? ` in ${g.name}` : '';
      const told = [...new Set([...(d.people || []), d.paidBy, d.from, d.to, d.addedBy])].filter(x => x && x !== uid && userOf(x));
      const what = d.kind === 'payment' ? `the ${cad(d.amount)} payment from ${nameFor(d.from)} to ${nameFor(d.to)}` : `${d.title || 'an expense'} (${cad(d.amount)})`;
      await notify(told, { title: `${nameFor(uid)} put back ${d.kind === 'payment' ? 'a payment' : d.title || 'an expense'}`,
        body: `${what[0].toUpperCase() + what.slice(1)}${where}. It counts again.`, tag: 'del-' + s[1] });
      continue;
    }
    if (fresh && s.length === 2 && d.kind === 'payment' && d.confirmed === false && d.to && d.to !== uid) {
      await notify([d.to], { title: `${nameFor(d.from)} says they paid you ${cad(d.amount)}`, body: 'Open Split it to confirm you got it.', tag: 'pay-' + s[1] });
    } else if (fresh && s.length === 2 && d.kind === 'expense' && !d.recurringId && !d.deletedAt) {
      for (const id of (d.people || []).filter(x => x !== uid)) {
        const share = (d.split || {})[id] || 0;
        const body = d.paidBy === id ? `${cad(d.amount)}, you paid` : share ? `${cad(d.amount)}, your share is ${cad(share)}` : cad(d.amount);
        await notify([id], { title: `${nameFor(uid)} added ${d.title || 'an expense'}`, body, tag: 'exp-' + s[1] });
      }
      await budgetCheck(d, prev, uid);
    } else if (fresh && s.length === 4 && s[2] === 'comments' && d.text) {
      const e = db.docs['expenses/' + s[1]];
      if (!e) continue;
      await notify((e.people || []).filter(x => x !== uid), { title: `${nameFor(uid)} commented on ${e.title || "an expense"}`, body: String(d.text).slice(0, 140), tag: 'cmt-' + s[1] });
    } else if (!fresh && prev && s.length === 2 && d.kind === 'expense' && !d.deletedAt && d.status !== 'needs_amount') {
      const was = prev.status === 'needs_amount';
      const changed = was || prev.amount !== d.amount || JSON.stringify(prev.split || {}) !== JSON.stringify(d.split || {});
      if (!changed) continue;
      for (const id of (d.people || []).filter(x => x !== uid)) {
        const share = (d.split || {})[id] || 0, mine = d.paidBy === id;
        const title = was ? `${nameFor(uid)} entered ${d.title || 'a bill'}: ${cad(d.amount)}` : `${nameFor(uid)} changed ${d.title || 'an expense'}`;
        await notify([id], { title, body: mine ? `${cad(d.amount)}, you paid` : share ? `Now ${cad(d.amount)}, your share is ${cad(share)}` : `Now ${cad(d.amount)}; you’re no longer in it`, tag: 'exp-' + s[1] });
      }
      await budgetCheck(d, prev, uid);
    }
  }
}
// Optional monthly caps per category per group: a quiet nudge at 80%, another at 100%, each once a month.
async function budgetCheck(e, prev, uid) {
  if (!e.groupId || e.kind !== 'expense' || !e.category) return;
  const g = db.docs['groups/' + e.groupId], cap = g?.budgets?.[e.category]; if (!cap) return;
  const ym = (e.date || '').slice(0, 7); if (!ym) return;
  const total = sharedEntries().filter(x => x.groupId === e.groupId && x.kind !== 'payment' && x.category === e.category && (x.date || '').startsWith(ym)).reduce((t, x) => t + x.amount, 0);
  const wasTotal = total - e.amount + (prev && prev.category === e.category && (prev.date || '').startsWith(ym) ? prev.amount : 0);
  pushes.budgetNotes = pushes.budgetNotes || {};
  for (const pct of [80, 100]) {
    const line = cap * pct / 100, key = `${e.groupId}|${e.category}|${ym}|${pct}`;
    if (total < line || wasTotal >= line || pushes.budgetNotes[key]) continue;
    pushes.budgetNotes[key] = Date.now(); savePushes();
    const label = catLabel(e.category);
    await notify(activeMembers(e.groupId), { title: pct >= 100 ? `${label} budget is used up` : `${label} budget at ${pct}%`,
      body: `${g.name}: ${cad(total)} of ${cad(cap)} this month${pct >= 100 ? '. Over by ' + cad(total - cap) + '.' : '.'}`, tag: `budget-${e.groupId}-${e.category}-${ym}` });
  }
  // tidy old notes
  for (const k of Object.keys(pushes.budgetNotes)) if (Date.now() - pushes.budgetNotes[k] > 70 * 864e5) delete pushes.budgetNotes[k];
}
const CAT_LABELS = { groceries: 'Groceries', rent: 'Rent', utilities: 'Utilities', internet: 'Internet', household: 'Household', food: 'Food out', drinks: 'Drinks', transport: 'Transport', travel: 'Travel', tickets: 'Tickets', gift: 'Gift', fun: 'Fun', other: 'Other' };
const catLabel = c => CAT_LABELS[c] || 'Other';

// ---------- bills: post them even when nobody opens the app ----------
// Same split rules and ids as the page (r_<bill>_<period>), so whichever runs first wins and the other skips it.
// A bill repeats every month (the default), every week or every year.
const hash = str => { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
function splitEqual(amount, ids, seed) {
  ids = [...new Set(ids)]; const n = ids.length; if (!n || amount <= 0) return {};
  const base = Math.floor(amount / n), rem = amount - base * n, out = {}, start = hash(seed || '') % n;
  ids.forEach(id => out[id] = base);
  for (let k = 0; k < rem; k++) out[ids[(start + k) % n]]++;
  return out;
}
function splitShares(amount, shares, seed) {
  const ids = Object.keys(shares || {}).filter(id => shares[id] > 0);
  const W = ids.reduce((t, id) => t + shares[id], 0); if (!W || amount <= 0) return {};
  const raw = ids.map(id => ({ id, v: amount * shares[id] / W })), out = {}; let used = 0;
  raw.forEach(r => { out[r.id] = Math.floor(r.v); used += out[r.id]; });
  raw.sort((a, b) => ((b.v % 1) - (a.v % 1)) || (hash(a.id + seed) - hash(b.id + seed))).slice(0, amount - used).forEach(r => out[r.id]++);
  return out;
}
function itemsSplit(amount, input, seed) {
  const sub = {}; let itemsTotal = 0;
  (input?.items || []).forEach((it, i) => { if (!it.p || !it.ids?.length) return; itemsTotal += it.p; for (const [k, v] of Object.entries(splitEqual(it.p, it.ids, seed + '#' + i))) sub[k] = (sub[k] || 0) + v; });
  const extra = Math.max(0, amount - itemsTotal), add = splitShares(extra, sub, seed + 'x'), out = { ...sub };
  for (const [k, v] of Object.entries(add)) out[k] = (out[k] || 0) + v;
  return out;
}
function computeSplit(amount, mode, input, seed) {
  if (mode === 'items') return itemsSplit(amount, input, seed);
  if (mode === 'pct') return splitShares(amount, input?.pct, seed);
  if (mode === 'shares') return splitShares(amount, input?.shares, seed);
  if (mode === 'exact') { const o = {}; for (const [k, v] of Object.entries(input?.exact || {})) if (v > 0) o[k] = v; return o; }
  return splitEqual(amount, input?.ids || [], seed);
}
function billMode(r) {   // older bills stored mode/weights/exact instead of splitMode/splitInput
  if (r.splitMode) return [r.splitMode, r.splitInput];
  if (r.mode === 'exact' && r.exact) return ['exact', { exact: { ...r.exact } }];
  if (r.mode === 'shares') return ['shares', { shares: { ...(r.weights || {}) } }];
  return ['equal', { ids: Object.keys(r.weights || {}) }];
}
const ymd = localDay;   // a date's day in the TZ time zone (pad2 and localDay are up with the settings)
const nextYm = ym => { let [y, m] = ym.split('-').map(Number); m++; if (m > 12) { m = 1; y++; } return y + '-' + pad2(m); };
const daysIn = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
// The periods of a bill, oldest first: each is { key, date } where key goes in the expense id.
function billFirstKey(r) {
  if (r.every === 'week') return r.startDate || null;
  if (r.every === 'year') return r.startMonth ? r.startMonth.slice(0, 4) : null;
  return r.startMonth || null;
}
function billNextKey(r, key) {
  if (r.every === 'week') return addDays(key, 7);
  if (r.every === 'year') return String(+key + 1);
  return nextYm(key);
}
function billDate(r, key) {
  if (r.every === 'week') return key;
  if (r.every === 'year') { const ym = `${key}-${pad2(r.month || 1)}`; return `${ym}-${pad2(Math.min(r.day || 1, daysIn(ym)))}`; }
  return `${key}-${pad2(Math.min(r.day || 1, daysIn(key)))}`;
}
// ---------- away days and moving in (S2 bills by days at home, S3 chores skip someone away) ----------
// A member record can say { away: [{ from, to }], movedIn: 'YYYY-MM-DD' }. Anyone still in the group may set them.
const memberRec = (gid, id) => db.docs[`groups/${gid}/members/${id}`] || null;
function awayOn(gid, id, day) {
  const m = memberRec(gid, id);
  return !!m && Array.isArray(m.away) && m.away.some(a => a && typeof a.from === 'string' && a.from <= day && day <= (typeof a.to === 'string' && a.to ? a.to : a.from));
}
function homeDays(gid, ids, ym) {
  const out = {}, n = daysIn(ym);
  for (const id of ids) { const m = memberRec(gid, id) || {}; let c = 0;
    for (let d = 1; d <= n; d++) { const day = `${ym}-${pad2(d)}`; if ((typeof m.movedIn === 'string' && day < m.movedIn) || awayOn(gid, id, day)) continue; c++; }
    out[id] = c; }
  return out;
}
const prevYmS = ym => { let [y, m] = ym.split('-').map(Number); m--; if (!m) { m = 12; y--; } return y + '-' + pad2(m); };
// A monthly bill split equally, with byDays 'this' (the bill's own month) or 'last' (the month before, for a bill that
// comes after the use, like hydro): -> { input, info } with shares by days at home, or null when everyone was there all month.
function byDaysFor(r, key) {
  if (!r || !['this', 'last'].includes(r.byDays) || r.every === 'week' || r.every === 'year' || !/^\d{4}-\d\d$/.test(key || '')) return null;
  const [mode, input] = billMode(r); if (mode !== 'equal') return null;
  const ids = (input?.ids || []).filter(Boolean); if (!ids.length) return null;
  const ym = r.byDays === 'last' ? prevYmS(key) : key, days = homeDays(r.groupId, ids, ym), full = daysIn(ym);
  if (ids.every(id => days[id] === full)) return null;
  const shares = {}; for (const id of ids) if (days[id] > 0) shares[id] = days[id];
  if (!Object.keys(shares).length) return null;
  return { input: { shares }, info: { month: ym, days, of: full, ids } };
}
// Away days changed after a bill went in: this month's and last month's bills shared by days at home follow.
function respreadByDays(gid, uid) {
  const from = prevYmS(localDay().slice(0, 7)) + '-01', changed = [];
  for (const [k, e] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'expenses' || s.length !== 2 || !e || e.deletedAt || e.groupId !== gid || !e.recurringId || (e.date || '') < from) continue;
    const r = db.docs['recurring/' + e.recurringId]; if (!r || !r.byDays) continue;
    const key = (r.every === 'week' || r.every === 'year') ? null : e.date.slice(0, 7);
    const bd = byDaysFor({ ...r, splitMode: 'equal', splitInput: { ids: e.byDays?.ids || billMode(r)[1]?.ids || [] } }, key);
    const mode = bd ? 'shares' : 'equal', input = bd ? bd.input : { ids: e.byDays?.ids || billMode(r)[1]?.ids || [] };
    if (e.splitMode === mode && sameJson(e.splitInput, input)) continue;
    let after = { ...e, splitMode: mode, splitInput: input, byDays: bd ? bd.info : null };
    if (e.status !== 'needs_amount' && e.amount) {
      const split = computeSplit(e.amount, mode, input, s[1]);
      if (Object.values(split).reduce((t, c) => t + c, 0) !== e.amount) continue;
      after = { ...after, split, people: [...new Set([e.paidBy, ...Object.keys(split)])] };
      if (entryProblem(uid || r.addedBy || e.paidBy, k, e, after)) continue;
    }
    db.docs[k] = stampEntry(uid || e.paidBy, k, e, after); changed.push(k);
  }
  if (changed.length) { saveDb(); broadcast(changed); }
  return changed;
}
// Whoever's turn it is but is away on the day a chore is due is skipped: the next person who is home takes it.
function skipAwayChores(gid, uid) {
  const changed = [];
  for (const [k, c] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'chores' || s.length !== 2 || !c || (gid && c.groupId !== gid) || !c.due || !Array.isArray(c.order) || c.order.length < 2) continue;
    const n = c.order.length, at = (Number(c.turn) || 0) % n;
    if (!awayOn(c.groupId, c.order[at], c.due)) continue;
    let i = 1; while (i < n && awayOn(c.groupId, c.order[(at + i) % n], c.due)) i++;
    if (i >= n) continue;   // everyone is away: it waits
    db.docs[k] = { ...c, turn: (at + i) % n, skipped: { who: c.order[at], due: c.due, at: Date.now(), by: uid || null } };
    changed.push(k);
  }
  if (changed.length) { saveDb(); broadcast(changed); }
  return changed;
}
function postDueBills() {
  const today = localDay(), changed = [];
  for (const [k, r] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'recurring' || s.length !== 2 || !r || r.paused || !r.groupId || !r.paidBy) continue;
    const rid = s[1], [mode0, input0] = billMode(r);
    let key = r.lastPosted ? billNextKey(r, r.lastPosted) : billFirstKey(r), last = null, n = 0;
    if (!key) continue;
    while (n < 6) {
      const date = billDate(r, key);
      if (date > today) break;
      const id = 'r_' + rid + '_' + key, p = 'expenses/' + id;
      // shared by days at home: the month's shares follow who was there (away days and the day someone moved in)
      const bd = byDaysFor(r, key), mode = bd ? 'shares' : mode0, input = bd ? bd.input : input0;
      const base = { kind: 'expense', groupId: r.groupId, title: r.title, paidBy: r.paidBy, category: r.category, date,
        splitMode: mode, splitInput: input, createdAt: Date.now(), recurringId: rid, ...(bd ? { byDays: bd.info } : {}) };
      if (db.docs[p] == null) {
        let doc;
        if (r.variable) doc = { ...base, amount: 0, split: {}, people: [r.paidBy], status: 'needs_amount' };
        else {
          const split = computeSplit(r.amount, mode, input, rid + key);
          if (!Object.keys(split).length) break;
          doc = { ...base, amount: r.amount, split, people: [...new Set([r.paidBy, ...Object.keys(split)])] };
        }
        // Nobody who has left the group is charged. Someone who left still has a (switched off) place in the group, so
        // the money rules let them through: a rent split by exact amounts kept charging the person who moved out after
        // the group picked who takes over (that only moves people in an equal split, shares or percentages), and so did
        // a bill whose hand-over was still open when a second person left. Now the bill waits, with the reason.
        const left = [...new Set([r.paidBy, ...Object.keys(computeSplit(100000, mode, input, 'x'))])].filter(id => db.docs[`groups/${r.groupId}/members/${id}`]?.active === false);
        if (left.length) { pauseBadBill(k, r, `${listWords(left.map(id => userOf(id) ? nameFor(id) : db.docs[`groups/${r.groupId}/members/${id}`]?.name || 'Someone'))} left the group but ${left.length === 1 ? 'is' : 'are'} still on it.`); changed.push(k); break; }
        // the same money rules as a save from a phone: shares add up, everyone is in the group
        const by = r.addedBy || r.createdBy || r.paidBy, wrong = entryProblem(by, p, null, doc);
        if (wrong) { pauseBadBill(k, r, wrong); changed.push(k); break; }
        db.docs[p] = stampEntry(by, p, null, doc);   // a version and an "added" line, like any other entry
        changed.push(p);
      }
      last = key; key = billNextKey(r, key); n++;
    }
    if (last) { db.docs[k] = { ...db.docs[k], lastPosted: last }; changed.push(k); }
  }
  postRepeats(today, changed);
  if (changed.length) { saveDb(); broadcast([...new Set(changed)]); }
}
// ---------- repeating payments (S7): "Rent share, $650 on the 1st", and money lent with a plan ----------
// repeats/{id}: { groupId, from, to, amount, day, startMonth, total?, title?, note?, paused?, lastPosted?, addedBy }
// Each month on its day a payment from -> to is recorded, waiting for the person who gets it to confirm (someone not
// on the app can't confirm, so theirs counts right away). With total (a loan paid back), it stops once that much is in.
function repeatProblem(uid, p, before, after) {
  const s = segs(p);
  if (s[0] !== 'repeats' || s.length !== 2 || after == null) return null;
  const inGroup = id => typeof id === 'string' && db.docs[`groups/${after.groupId}/members/${id}`]?.active !== false && db.docs[`groups/${after.groupId}/members/${id}`] != null;
  if (!after.groupId || !db.docs['groups/' + after.groupId]) return 'A repeating payment belongs to a group.';
  if (!inGroup(after.from) || !inGroup(after.to)) return 'Both people in a repeating payment have to be in the group.';
  if (after.from === after.to) return 'A payment goes from one person to another.';
  if (!Number.isSafeInteger(after.amount) || after.amount <= 0 || after.amount > 1e8) return 'The amount has to be more than zero and at most $1,000,000.';
  if (after.total != null && (!Number.isSafeInteger(after.total) || after.total < after.amount || after.total > 1e9)) return 'The total has to be at least one payment.';
  if (!Number.isInteger(after.day) || after.day < 1 || after.day > 31) return 'The day has to be 1 to 31.';
  if (typeof after.startMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(after.startMonth)) return 'The first month has to look like 2026-12.';
  if (before == null && after.addedBy != null && after.addedBy !== uid) return 'A repeating payment is set up by the person who adds it.';
  return null;
}
const repeatPaid = rid => Object.entries(db.docs).filter(([k, e]) => k.startsWith('expenses/rp_' + rid + '_') && e && !e.deletedAt && e.kind === 'payment').reduce((t, [, e]) => t + e.amount, 0);
function postRepeats(today, changed) {
  for (const [k, r] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'repeats' || s.length !== 2 || !r || r.paused || r.done || repeatProblem(r.addedBy, k, null, { ...r, addedBy: undefined })) continue;
    const rid = s[1];
    let key = r.lastPosted ? nextYm(r.lastPosted) : r.startMonth, last = null, n = 0, paid = r.total ? repeatPaid(rid) : 0, done = false;
    while (n < 6) {
      const date = `${key}-${pad2(Math.min(r.day, daysIn(key)))}`;
      if (date > today) break;
      const p = 'expenses/rp_' + rid + '_' + key;
      if (db.docs[p] == null) {
        const amount = r.total ? Math.min(r.amount, r.total - paid) : r.amount;
        if (amount <= 0) { done = true; break; }
        const doc = { kind: 'payment', groupId: r.groupId, from: r.from, to: r.to, amount, date, createdAt: Date.now(), addedBy: r.addedBy, people: [r.from, r.to],
          confirmed: userOf(r.to) ? false : true, repeatId: rid, ...(r.title ? { note: String(r.title).slice(0, 80) } : {}) };
        if (entryProblem(r.addedBy, p, null, doc)) break;
        db.docs[p] = stampEntry(r.addedBy, p, null, doc); changed.push(p); paid += amount;
        notify([r.to].filter(id => userOf(id) && id !== r.addedBy), { title: `${nameFor(r.from)} paid you ${cad(amount)}?`, body: `${r.title || 'The repeating payment'} for ${key}. Confirm it in Split it once the money is in.`, tag: 'repeat-' + rid }).catch(e => console.error(e));
      }
      last = key; key = nextYm(key); n++;
      if (r.total && paid >= r.total) { done = true; break; }
    }
    if (last || done) { db.docs[k] = { ...db.docs[k], ...(last ? { lastPosted: last } : {}), ...(done ? { done: true } : {}) }; changed.push(k); }
  }
}
// A bill whose next expense would break the money rules waits, with the reason, and the group is told
function pauseBadBill(k, r, why) {
  db.docs[k] = { ...r, paused: true, pausedWhy: why };
  const g = db.docs['groups/' + r.groupId];
  notify(activeMembers(r.groupId), { title: `${r.title || 'A bill'} is paused`, body: `${why} Open Split it and fix the bill, then turn it back on.`, tag: 'bill-' + k })
    .catch(e => console.error(e));
  console.log(`bill ${k} in ${g?.name || r.groupId} paused: ${why}`);
}
// A repeating bill is checked when it is saved too: the payer and everyone sharing it are in the group,
// a fixed amount is whole cents, and its shares add up. -> what's wrong, or null
function billProblem(p, before, after) {
  const s = segs(p);
  if (s[0] !== 'recurring' || s.length !== 2 || after == null || after.paused || !after.groupId) return null;
  const money = !before || before.amount !== after.amount || before.paidBy !== after.paidBy || before.groupId !== after.groupId
    || !sameJson(before.splitInput, after.splitInput) || before.splitMode !== after.splitMode || before.variable !== after.variable;
  if (!money) return null;
  const inGroup = id => typeof id === 'string' && db.docs[`groups/${after.groupId}/members/${id}`] != null;
  if (!inGroup(after.paidBy)) return 'The person who pays a bill has to be in the group.';
  if (after.variable) return null;
  if (!Number.isSafeInteger(after.amount) || after.amount <= 0 || after.amount > 1e11) return 'A bill’s amount has to be a whole number of cents.';
  const [mode, input] = billMode(after), split = computeSplit(after.amount, mode, input, 'check');
  if (!Object.keys(split).length) return 'A bill needs a share for at least one person.';
  if (Object.keys(split).some(id => !inGroup(id))) return 'Everyone sharing a bill has to be in the group.';
  if (Object.values(split).reduce((t, c) => t + c, 0) !== after.amount) return 'The bill’s shares don’t add up to the total.';
  return null;
}
// ---------- someone leaves a group: their bills wait until the group says who takes over ----------
// The move-out helper takes people out of bills before they leave. When that didn't happen (an older phone,
// a member removed another way, an account taken off the laptop), each bill they pay or share is paused here,
// so it can't charge them after they've gone, and the rest of the group is asked who takes over.
function pauseBillsFor(gid, id, by, name) {
  const hit = [];
  for (const [k, r] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'recurring' || s.length !== 2 || !r || r.groupId !== gid || r.takeover) continue;
    const [mode, input] = billMode(r);
    if (r.paidBy !== id && !Object.prototype.hasOwnProperty.call(computeSplit(100000, mode, input, 'x'), id)) continue;
    db.docs[k] = { ...r, paused: true, takeover: { who: id, at: Date.now(), by: by || null, wasPaused: !!r.paused } };
    hit.push(k);
  }
  if (!hit.length) return [];
  saveDb(); flushDb(); broadcast(hit);
  const g = db.docs['groups/' + gid], titles = hit.map(k => db.docs[k].title || 'A bill');
  const who = name || (users.users[id] ? nameFor(id) : db.docs[`groups/${gid}/members/${id}`]?.name) || 'Someone';
  const list = titles.length > 1 ? titles.slice(0, -1).join(', ') + ' and ' + titles[titles.length - 1] : titles[0];
  notify(activeMembers(gid).filter(u => u !== id), { title: `${who} left ${g?.name || 'your group'}`,
    body: `${list} ${titles.length === 1 ? 'is' : 'are'} paused so nobody is charged by mistake. Open Split it to pick who takes over.`, tag: 'takeover-' + gid }).catch(e => console.error(e));
  return hit;
}
// Someone left a group: take them out of its chore rotations, so it never becomes their turn again.
// Whoever's turn it is now keeps it (or, if it was the leaver's, the next person in the order takes it).
function dropFromChores(gid, id) {
  const hit = [];
  for (const [k, c] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'chores' || s.length !== 2 || !c || c.groupId !== gid || !Array.isArray(c.order) || !c.order.includes(id)) continue;
    const n = c.order.length, at = (Number(c.turn) || 0) % n, j = c.order.indexOf(id), order = c.order.filter(x => x !== id);
    const turn = order.length ? (j < at ? at - 1 : at) % order.length : 0;
    db.docs[k] = { ...c, order, turn };
    hit.push(k);
  }
  if (hit.length) { saveDb(); broadcast(hit); }
  return hit;
}
function leftGroup(gid, id, by, name) { dropFromChores(gid, id); return pauseBillsFor(gid, id, by, name); }
// After a write: anyone who just left a group (made inactive, or taken out) gets their bills paused.
function leaversIn(uid, ops, before) {
  for (const o of ops) {
    const s = segs(o.path), was = before[o.path], now = db.docs[o.path];
    if (s[0] === 'groups' && s.length === 4 && s[2] === 'members' && was && was.active !== false && (now == null || now.active === false))
      leftGroup(s[1], s[3], uid, was.name);
  }
}

// Is this bill due on that day?
function billDueOn(r, d) {
  const s = ymd(d);
  if (r.every === 'week') return !!r.startDate && s >= r.startDate && d.getDay() === new Date(r.startDate + 'T12:00:00').getDay();
  if (r.every === 'year') return (!r.startMonth || r.startMonth.slice(0, 4) <= String(d.getFullYear())) && billDate(r, String(d.getFullYear())) === s;
  const ym = s.slice(0, 7);
  return (!r.startMonth || r.startMonth <= ym) && billDate(r, ym) === s;
}
// Once a day after REMIND_HOUR: bills due today or tomorrow, chores due today, and the monthly extras.
let lastBillRun = null;
async function billReminders() {
  try { postDueBills(); lastBillRun = Date.now(); } catch (e) { console.error(e); }
  try { skipAwayChores(null, null); } catch (e) { console.error(e); }
  const now = new Date(), today = ymd(now);
  if (now.getHours() < REMIND_HOUR || pushes.remindedOn === today) return;
  pushes.remindedOn = today; savePushes();
  for (const [k, r] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'recurring' || s.length !== 2 || !r || r.paused || !r.groupId) continue;
    for (const [when, d] of [['today', now], ['tomorrow', new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)]]) {
      if (!billDueOn(r, d)) continue;
      const g = db.docs['groups/' + r.groupId], members = activeMembers(r.groupId);
      // A bill whose amount changes and was already typed in for this time (the hydro bill came in the morning it's due)
      // says that amount: it used to say "someone needs to enter this month's amount" all the same.
      const posted = r.variable ? db.docs['expenses/r_' + s[1] + '_' + (r.every === 'week' ? ymd(d) : r.every === 'year' ? ymd(d).slice(0, 4) : ymd(d).slice(0, 7))] : null;
      const filled = posted && !posted.deletedAt && posted.status !== 'needs_amount' && posted.amount > 0 ? posted.amount : 0;
      const needsAmount = r.variable && !r.amount && !filled;
      const body = needsAmount ? `${g?.name || 'Your group'}: someone needs to enter this ${r.every === 'week' ? 'week' : r.every === 'year' ? 'year' : 'month'}’s amount.`
        : `${cad(filled || r.amount)} for ${g?.name || 'your group'}. ${r.paidBy ? nameFor(r.paidBy) + ' pays this one.' : ''}`.trim();
      await notify(members, { title: `${r.title || 'A bill'} is due ${when}`, body, tag: 'bill-' + s[1] + '-' + ymd(d) });
    }
  }
  await choreReminders(today);
  // The month statement (on the 1st) and the "who owes" nudge (1st and 15th) are remembered once sent, so a laptop
  // that was off that day sends them on its next morning instead of skipping them.
  const month = today.slice(0, 7), half = month + (now.getDate() >= 15 ? '-b' : '-a');
  if (pushes.summaryMonth === undefined && now.getDate() !== 1) pushes.summaryMonth = month;   // first run of this version: nothing owed
  if (pushes.owedHalf === undefined && now.getDate() !== 1 && now.getDate() !== 15) pushes.owedHalf = half;
  if (pushes.summaryMonth !== month) { pushes.summaryMonth = month; savePushes(); await monthlySummaries(now); }
  if (pushes.owedHalf !== half) { pushes.owedHalf = half; savePushes(); await owedReminders(); }
  savePushes();
}

// Chores due today: tell whoever's turn it is.
async function choreReminders(today) {
  for (const [k, c] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'chores' || s.length !== 2 || !c || c.due !== today || !Array.isArray(c.order) || !c.order.length) continue;
    const who = c.order[(c.turn || 0) % c.order.length];
    if (!userOf(who)) continue;
    const g = db.docs['groups/' + c.groupId];
    await notify([who], { title: `Your turn: ${c.title || 'a chore'}`, body: `Due today${g?.name ? ' for ' + g.name : ''}. Tap Done in Split it when it’s finished.`, tag: 'chore-' + s[1] });
  }
}

// ---------- balances (same rules as the page) ----------
const sharedEntries = () => Object.entries(db.docs)
  .filter(([k, e]) => { const s = segs(k); return s[0] === 'expenses' && s.length === 2 && e && !e.deletedAt && e.status !== 'needs_amount'; })
  .map(([, e]) => e);
function netOf(list) {
  const net = {};
  for (const e of list) {
    if (e.kind === 'payment') { if (e.confirmed === false) continue; net[e.from] = (net[e.from] || 0) + e.amount; net[e.to] = (net[e.to] || 0) - e.amount; continue; }
    net[e.paidBy] = (net[e.paidBy] || 0) + e.amount;
    for (const [id, c] of Object.entries(e.split || {})) net[id] = (net[id] || 0) - c;
  }
  return net;
}
function pairwiseOf(list) {
  const owe = {};
  const add = (a, b, c) => { if (a === b || !c) return; const k = a < b ? a + '|' + b : b + '|' + a, sg = a < b ? 1 : -1; owe[k] = (owe[k] || 0) + sg * c; };
  for (const e of list) {
    if (e.kind === 'payment') { if (e.confirmed !== false) add(e.to, e.from, e.amount); continue; }
    for (const [id, c] of Object.entries(e.split || {})) add(id, e.paidBy, c);
  }
  const plan = [];
  for (const [k, v] of Object.entries(owe)) { if (!v) continue; const [a, b] = k.split('|'); plan.push(v > 0 ? { from: a, to: b, amount: v } : { from: b, to: a, amount: -v }); }
  return plan;
}
function simplified(net) {
  const cred = [], debt = [];
  for (const [id, v] of Object.entries(net)) { if (v > 0) cred.push({ id, v }); else if (v < 0) debt.push({ id, v: -v }); }
  cred.sort((a, b) => b.v - a.v || a.id.localeCompare(b.id)); debt.sort((a, b) => b.v - a.v || a.id.localeCompare(b.id));
  const plan = []; let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const amt = Math.min(debt[i].v, cred[j].v);
    if (amt > 0) plan.push({ from: debt[i].id, to: cred[j].id, amount: amt });
    debt[i].v -= amt; cred[j].v -= amt; if (!debt[i].v) i++; if (!cred[j].v) j++;
  }
  return plan;
}
// Who owes whom across all groups and one-on-one expenses: { "debtor|creditor": cents }
function allDebts() {
  const list = sharedEntries(), byGroup = {}, direct = [], debts = {};
  for (const e of list) (e.groupId ? (byGroup[e.groupId] = byGroup[e.groupId] || []) : direct).push(e);
  const addPlan = plan => { for (const p of plan) { const k = p.from + '|' + p.to, r = p.to + '|' + p.from;
    if (debts[r]) { const m = Math.min(debts[r], p.amount); debts[r] -= m; p.amount -= m; if (!debts[r]) delete debts[r]; }
    if (p.amount) debts[k] = (debts[k] || 0) + p.amount; } };
  for (const [gid, l] of Object.entries(byGroup)) addPlan(db.docs['groups/' + gid]?.simplify === false ? pairwiseOf(l) : simplified(netOf(l)));
  addPlan(pairwiseOf(direct));
  return debts;
}

// ---------- month close and the statement ----------
// A month closes on the 1st of the next month at REMIND_HOUR, when everyone's statement goes out. Anything in that
// month that is added, edited, removed or moved away after that counts as "changed after close". Nothing is locked:
// the mark is there so nobody is surprised by a number that moved. The page works it out the same way.
const closeTime = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 1, REMIND_HOUR, 0, 0, 0).getTime(); };
function afterClose(e, ym, now = Date.now()) {   // -> 'added' | 'edited' | 'removed' | 'moved' | null
  const t = closeTime(ym); if (now < t) return null;
  // the times this computer stamped in the change log count first; the times the page sent are for entries older than the log
  const log = e.changes || [], late = log.filter(c => c.at > t), inMonth = (e.date || '').startsWith(ym);
  if (!inMonth) return !e.deletedAt && late.some(c => c.diff && c.diff.date && String(c.diff.date[0] || '').startsWith(ym)) ? 'moved' : null;
  if (e.deletedAt) return late.some(c => c.what === 'removed') || e.deletedAt > t ? 'removed' : null;
  if (((log.find(c => c.what === 'added') || {}).at || e.createdAt || 0) > t) return 'added';
  return (e.editedAt || 0) > t || late.some(c => c.what === 'edited' || c.what === 'restored') ? 'edited' : null;
}
// One person's month, group by group: what the house spent, their share, what they paid, and how many entries changed
// after the month closed. Then who they owe and who owes them right now, between people on the app.
function statementFor(uid, ym, now = Date.now()) {
  const all = Object.entries(db.docs).filter(([k, e]) => { const s = segs(k); return s[0] === 'expenses' && s.length === 2 && e && e.kind !== 'payment' && e.status !== 'needs_amount'; }).map(([, e]) => e);
  const part = (name, gid, list) => {
    const rows = list.map(e => ({ e, late: afterClose(e, ym, now) })).filter(x => x.e.deletedAt ? x.late === 'removed' : ((x.e.date || '').startsWith(ym) || x.late === 'moved'));
    const live = rows.filter(x => x.late !== 'removed' && x.late !== 'moved').map(x => x.e);
    return { name, gid, n: live.length, total: live.reduce((t, e) => t + e.amount, 0), share: live.reduce((t, e) => t + ((e.split || {})[uid] || 0), 0),
      paid: live.filter(e => e.paidBy === uid).reduce((t, e) => t + e.amount, 0), changed: rows.filter(x => x.late).map(x => ({ title: x.e.title || 'Expense', what: x.late })) };
  };
  const parts = [];
  for (const [k, g] of Object.entries(db.docs)) {
    const sg = segs(k); if (sg[0] !== 'groups' || sg.length !== 2 || !g || !memberOf(uid, sg[1])) continue;
    // Only the entries this person can see, as on the page. Someone who moved out still has the group, and used to get
    // everything the house spent after they left: "the house spent $2,610.00 across 3 expenses. Your share $30.00",
    // rent included, where the app showed them $120.00 across 1.
    const x = part(g.name || 'Group', sg[1], all.filter(e => e.groupId === sg[1] && inEntry(uid, e))); if (x.n || x.changed.length) parts.push(x);
  }
  // Outside groups also has your private one-on-ones with friends who aren't on the app, as on the page. They used to be
  // left out, so a month of dinners with such a friend came back from the assistant (and the statement on the 1st) as
  // "Nothing was spent that month", while the balance with them was right there underneath.
  const pre = `data/users/${uid}/root/entries/`;
  const priv = Object.entries(db.docs).filter(([k, e]) => k.startsWith(pre) && segs(k).length === 6 && e && e.kind !== 'payment' && e.status !== 'needs_amount').map(([, e]) => e);
  const ones = part('Outside groups', null, all.filter(e => !e.groupId && inEntry(uid, e)).concat(priv)); if (ones.n || ones.changed.length) parts.push(ones);
  // Where you stand with each person, your private one-on-ones included (+ they owe you), the same as the page's statement
  const per = {}, add = (id, v) => { per[id] = (per[id] || 0) + v; };
  for (const [k, amount] of Object.entries(allDebts())) { const [from, to] = k.split('|'); if (from === uid) add(to, -amount); else if (to === uid) add(from, amount); }
  for (const [k, e] of Object.entries(db.docs)) {
    if (!k.startsWith(pre) || segs(k).length !== 6 || !e || e.deletedAt || e.carried || e.status === 'needs_amount') continue;
    if (e.kind === 'payment') { if (e.confirmed === false) continue; if (e.from === uid) add(e.to, e.amount); else if (e.to === uid) add(e.from, -e.amount); continue; }
    for (const [id, c] of Object.entries(e.split || {})) { if (e.paidBy === uid && id !== uid) add(id, c); else if (id === uid && e.paidBy !== uid) add(e.paidBy, -c); }
  }
  const owes = [], owed = [];
  for (const [id, v] of Object.entries(per)) { if (v < 0) owes.push({ id, amount: -v }); else if (v > 0) owed.push({ id, amount: v }); }
  owes.sort((a, b) => b.amount - a.amount); owed.sort((a, b) => b.amount - a.amount);
  return { ym, closed: now >= closeTime(ym), closeAt: closeTime(ym), parts, owes, owed,
    total: parts.reduce((t, x) => t + x.total, 0), share: parts.reduce((t, x) => t + x.share, 0), paid: parts.reduce((t, x) => t + x.paid, 0), changed: parts.reduce((t, x) => t + x.changed.length, 0) };
}
// A name for anyone money can be owed to: someone on the app, a name-only member of a group, or one of your own contacts.
// nameFor only knows accounts, so the message on the 1st used to say "You owe Someone $40.00" for a housemate not on the app.
const whoIs = (uid, id) => userOf(id) ? nameFor(id) : db.docs[`data/users/${uid}/root/friends/${id}`]?.name
  || Object.entries(db.docs).find(([k, m]) => k.endsWith('/members/' + id) && segs(k)[0] === 'groups' && m?.name)?.[1].name || nameFor(id);
const listWords = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || '';
// On the 1st: last month's statement. One message each: what the house spent, your share, and who you owe.
// Tapping it opens the statement in the app, with the e-Transfer details to copy.
function statementMessage(uid, now) {
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1), ym = `${last.getFullYear()}-${pad2(last.getMonth() + 1)}`;
  const monthName = last.toLocaleDateString('en-CA', { month: 'long' }), d = statementFor(uid, ym, now.getTime());
  if (!d.parts.length && !d.owes.length && !d.owed.length) return null;
  const houses = d.parts.filter(x => x.gid), bits = [];
  if (d.parts.length) bits.push(`${houses.length === 1 && d.parts.length === 1 ? houses[0].name : 'Your groups'} spent ${cad(d.total)}. Your share was ${cad(d.share)}.`);
  bits.push(d.owes.length ? `You owe ${listWords(d.owes.slice(0, 3).map(x => `${whoIs(uid, x.id)} ${cad(x.amount)}`))}${d.owes.length > 3 ? ' and more' : ''}.`
    : d.owed.length ? `You’re owed ${cad(d.owed.reduce((t, x) => t + x.amount, 0))}.` : 'You’re all square.');
  return { title: `Your ${monthName} statement`, body: bits.join(' '), tag: 'summary-' + ym, url: `/?do=statement&m=${ym}` };
}
async function monthlySummaries(now) {
  for (const uid of Object.keys(pushes.subs)) {
    if (!userOf(uid) || !pushes.subs[uid].length) continue;
    const m = statementMessage(uid, now);
    if (m) await notify([uid], m);
  }
}

// On the 1st and 15th: a friendly nudge to anyone who owes $5+ to someone who has reminders on.
async function owedReminders() {
  const per = {}, pending = {};
  // a payment still waiting for the other person to confirm counts as paid here, so nobody gets nagged for it
  for (const e of sharedEntries()) if (e.kind === 'payment' && e.confirmed === false) pending[e.from + '|' + e.to] = (pending[e.from + '|' + e.to] || 0) + e.amount;
  for (const [k, owed] of Object.entries(allDebts())) {
    const [from, to] = k.split('|'), amt = owed - (pending[k] || 0);
    if (amt < 500 || !userOf(from) || !userOf(to) || db.docs['people/' + to]?.autoRemind === false) continue;
    (per[from] = per[from] || []).push({ to, amt });
  }
  for (const [from, list] of Object.entries(per)) {
    list.sort((a, b) => b.amt - a.amt);
    const parts = list.map(x => `${nameFor(x.to)} ${cad(x.amt)}`);
    const body = 'You owe ' + (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0]) + '. Settle up in Split it when you can.';
    await notify([from], { title: 'Friendly reminder', body, tag: 'owed' });
  }
}

// ---------- download my data, delete my data ----------
// What one person put in or shares: their profile, private one-on-ones, groups and the entries they are in.
function myData(uid) {
  const u = userOf(uid) || {}, docs = {};
  const mine = (k, d) => { const s = segs(k);
    if (s[0] === 'data') return s[2] === uid;
    if (s[0] === 'people') return s[1] === uid;
    if (s[0] === 'groups') return memberOf(uid, s[1]);
    if (s[0] === 'expenses') return s.length === 2 ? inEntry(uid, d) && (!d.groupId || (d.people || []).includes(uid) || d.addedBy === uid) : d?.by === uid;
    if (s[0] === 'recurring' || s[0] === 'chores' || s[0] === 'repeats') return !!d?.groupId && memberOf(uid, d.groupId);
    return false; };
  for (const [k, d] of Object.entries(db.docs)) if (d != null && mine(k, d)) docs[k] = d;
  return { app: 'Split it', version: VERSION, exportedAt: new Date().toISOString(),
    account: { id: uid, name: u.name, email: u.email || null, emailChecked: !!u.emailVerified, owner: !!u.owner, createdAt: u.createdAt || null, lastSeen: u.lastSeen || null, google: !!u.google },
    docs };
}
// Delete someone's own data. Their profile and private data go. Entries they share with others stay, so nobody's balance
// changes, and show them as "Former member". Groups they made pass to someone still in them.
function forgetPerson(uid) {
  let removed = 0, kept = 0; const changed = [], before = {}, name = nameFor(uid);
  // users.json first: if the disk refuses it, nothing has changed yet (not half a deletion with the account still there)
  users.former = users.former || {}; users.former[uid] = Date.now();
  try { saveUsers(); } catch (e) { delete users.former[uid]; throw e; }
  paylinks.forget(uid);
  const put = (k, d) => { if (!Object.hasOwn(before, k)) before[k] = db.docs[k]; if (d == null) delete db.docs[k]; else db.docs[k] = d; changed.push(k); };
  // first, while they still count as in their groups: pause the bills they're in and take them out of chores
  for (const [k, d] of Object.entries(db.docs)) { const s = segs(k); if (s[0] === 'groups' && s.length === 4 && s[2] === 'members' && s[3] === uid && d && d.active !== false) leftGroup(s[1], uid, null, nameFor(uid)); }
  for (const [k, d] of Object.entries(db.docs)) {
    const s = segs(k);
    if ((s[0] === 'data' && s[2] === uid) || (s[0] === 'people' && s[1] === uid)) { put(k, null); removed++; continue; }
    if (s[0] === 'groups' && s.length === 4 && s[3] === uid && d) put(k, { kind: 'guest', name: 'Former member', color: d.color || 0, active: false, leftAt: d.leftAt || Date.now(), joinedAt: d.joinedAt || null });
    if (s[0] === 'groups' && s.length === 2 && d?.createdBy === uid) {
      const next = activeMembers(s[1]).find(x => x !== uid);
      put(k, { ...d, createdBy: next || null });
    }
    if (s[0] === 'expenses' && s.length === 2 && d && !d.groupId) {
      const others = [...new Set([...(d.people || []), d.paidBy, d.from, d.to])].filter(x => x && x !== uid);
      if (others.length) kept++; else { put(k, null); removed++; }
    } else if (s[0] === 'expenses' && s.length === 2 && d && inEntry(uid, d) && (d.people || []).includes(uid)) kept++;
  }
  removeUser(uid);
  dbDirty = true; flushDb(); broadcast(changed, null, before);   // on disk right away, not a moment later
  return { removed, kept };
}

// ---------- calendar feed (.ics): bills and chores for the phone's calendar app ----------
function icsFor(uid) {
  const groups = Object.entries(db.docs).filter(([k]) => segs(k)[0] === 'groups' && segs(k).length === 2).map(([k, g]) => ({ id: segs(k)[1], ...g }))
    .filter(g => !g.archived && activeMembers(g.id).includes(uid));
  const gid = new Set(groups.map(g => g.id)), gname = id => groups.find(g => g.id === id)?.name || 'Split it';
  const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, m => '\\' + m);
  const ev = (id, date, title, desc) => { const d = date.replace(/-/g, ''); const next = addDays(date, 1).replace(/-/g, '');
    return `BEGIN:VEVENT\r\nUID:${id}@split-it\r\nDTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z\r\nDTSTART;VALUE=DATE:${d}\r\nDTEND;VALUE=DATE:${next}\r\nSUMMARY:${esc(title)}\r\nDESCRIPTION:${esc(desc)}\r\nEND:VEVENT\r\n`; };
  let out = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Budget it//Split it//EN\r\nCALSCALE:GREGORIAN\r\nX-WR-CALNAME:Split it\r\nREFRESH-INTERVAL;VALUE=DURATION:PT12H\r\n';
  const today = localDay();
  for (const [k, r] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'recurring' || s.length !== 2 || !r || r.paused || !gid.has(r.groupId)) continue;
    let key = r.lastPosted ? billNextKey(r, r.lastPosted) : billFirstKey(r); if (!key) continue;
    for (let n = 0; n < 12; n++) { const date = billDate(r, key);
      if (date >= today) out += ev(`${s[1]}-${key}`, date, `${r.title || 'Bill'}${r.variable ? '' : ' ' + cad(r.amount)}`, `${gname(r.groupId)}. ${r.paidBy ? nameFor(r.paidBy) + ' pays it.' : ''}`);
      key = billNextKey(r, key); }
  }
  for (const [k, c] of Object.entries(db.docs)) {
    const s = segs(k);
    if (s[0] !== 'chores' || s.length !== 2 || !c || !c.due || !gid.has(c.groupId) || !Array.isArray(c.order) || !c.order.length) continue;
    let due = c.due, turn = c.turn || 0;
    for (let n = 0; n < 8; n++) { const who = c.order[turn % c.order.length];
      if (due >= today) out += ev(`${s[1]}-${due}`, due, `${c.title}: ${who === uid ? 'your turn' : nameFor(who)}`, gname(c.groupId));
      due = c.every === 30 ? (() => { const d = new Date(due + 'T12:00:00'); const day = c.day || d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(Math.min(day, daysIn(ymd(d).slice(0, 7)))); return ymd(d); })() : addDays(due, c.every || 7);
      turn++; }
  }
  return out + 'END:VCALENDAR\r\n';
}

// ---------- http ----------
const gzOk = req => /\bgzip\b/.test(req?.headers?.['accept-encoding'] || '');
const compressible = type => /json|text|javascript|xml|svg|calendar|manifest/.test(type);
// Budget it and Home it, when they're set (SPLIT_IT_URL, BUDGET_IT_URL, HOME_IT_URL): the "Your apps" button (links.js)
const links = require('./links')('split');
const SECURITY = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  // Home it's bedroom screen may show Split it inside itself; nobody else may
  ...(links.frameAncestors ? {} : { 'X-Frame-Options': 'SAMEORIGIN' }),
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' https://api.frankfurter.app https://api.frankfurter.dev; worker-src 'self' blob:; frame-ancestors 'self'" + (links.frameAncestors ? ' ' + links.frameAncestors : '') + "; base-uri 'self'; form-action 'self' https://accounts.google.com"
};
// One place that sends bytes: gzip when the phone accepts it, plus the security headers.
function out(res, code, headers, body) {
  const req = res.req, h = { ...SECURITY, ...headers };
  // Reached over https: the browser keeps to https for this address from now on, for half a year
  if (req && secure(req)) h['Strict-Transport-Security'] = 'max-age=15552000';
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(body == null ? '' : String(body));
  if (buf.length > 800 && !h['Content-Encoding'] && compressible(h['Content-Type'] || '') && gzOk(req)) { buf = zlib.gzipSync(buf, { level: 6 }); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; }
  h['Content-Length'] = buf.length;
  res.writeHead(code, h);
  res.end(req && req.method === 'HEAD' ? undefined : buf);
}
const send = (res, code, body, type = 'application/json') =>
  out(res, code, { 'Content-Type': type, 'Cache-Control': 'no-store' }, typeof body === 'string' ? body : JSON.stringify(body));
const readBody = req => new Promise((res, rej) => {
  let n = 0; const chunks = [];
  req.on('data', c => { n += c.length; if (n > 2e6) { rej(new Error('too big')); req.destroy(); } else chunks.push(c); });
  // Junk that isn't JSON is the sender's mistake (400, see the server's catch-all); JSON that isn't an object (null, 5) reads as {}.
  req.on('end', () => { try { const v = JSON.parse(Buffer.concat(chunks).toString() || '{}'); res(v && typeof v === 'object' ? v : {}); } catch (e) { rej(Object.assign(e, { badRequest: true })); } });
});
const readRaw = (req, limit) => new Promise((res, rej) => {
  let n = 0; const chunks = [];
  req.on('data', c => { n += c.length; if (n > limit) { rej(new Error('too big')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => res(Buffer.concat(chunks)));
});
// A request body written straight to a file (backups to restore can be hundreds of MB).
const receiveToFile = (req, file, limit) => new Promise((res, rej) => {
  let n = 0, done = false; const ws = fs.createWriteStream(file, { mode: 0o600 });
  const fail = e => { if (done) return; done = true; ws.destroy(); req.resume(); rej(e); };
  ws.on('error', fail); req.on('error', fail);
  req.on('data', c => { if (done) return; n += c.length;
    if (n > limit) return fail(Object.assign(new Error('That file is too big to send through the website. Use  node server.js restore FILE  on the laptop.'), { tooBig: true }));
    if (!ws.write(c)) { req.pause(); ws.once('drain', () => req.resume()); } });
  req.on('end', () => { if (done) return; ws.end(); ws.on('close', () => { if (!done) { done = true; res(n); } }); });
});
// Files from public/, cached in memory and sent with an ETag so a phone that already has them gets a tiny 304.
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const fileCache = new Map();
function staticFile(name) {
  const fp = path.join(PUBLIC, name);
  if (!fp.startsWith(PUBLIC + path.sep) || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) return null;
  const mtime = fs.statSync(fp).mtimeMs, hit = fileCache.get(name);
  if (hit && hit.mtime === mtime) return hit;
  let data = fs.readFileSync(fp);
  // the page learns this install's home currency from a tag in its head, so it can format money before anything loads
  if (name === 'index.html' && HOME !== 'CAD') data = Buffer.from(data.toString('utf8').replace('<meta name="home-currency" content="CAD">', `<meta name="home-currency" content="${HOME}">`));
  // and the hour a month closes (REMIND_HOUR), for "changed after close" on the statement
  if (name === 'index.html' && REMIND_HOUR !== 9) data = Buffer.from(data.toString('utf8').replace('<meta name="close-hour" content="9">', `<meta name="close-hour" content="${REMIND_HOUR}">`));
  const etag = '"' + crypto.createHash('sha1').update(data).digest('base64url').slice(0, 20) + '"';
  const entry = { data, etag, mtime, type: TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream' };
  fileCache.set(name, entry); return entry;
}
function file(res, name, type, cache) {
  const f = staticFile(name); if (!f) return send(res, 404, { error: 'not found' });
  const h = { 'Content-Type': type || f.type, 'Cache-Control': cache || 'no-cache', ETag: f.etag };
  if (res.req.headers['if-none-match'] === f.etag) { res.writeHead(304, { ...SECURITY, ETag: f.etag, 'Cache-Control': h['Cache-Control'] }); return res.end(); }
  // Big files (the receipt reader is ~4 MB) are compressed once and kept, not on every request.
  if (f.data.length > 1e6 && compressible(h['Content-Type']) && gzOk(res.req)) {
    f.gz = f.gz || zlib.gzipSync(f.data, { level: 6 });
    return out(res, 200, { ...h, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }, f.gz);
  }
  out(res, 200, h, f.data);
}
// Files anyone can fetch without signing in: what the phone needs to install the app.
const PUBLIC_FILES = new Set(['/manifest.webmanifest', '/sw.js', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/offline.html']);
const photoCount = new Map();   // uid|day -> uploads today

const isOwner = uid => !!userOf(uid)?.owner;
async function handle(req, res) {
  // Laptop commands (node server.js set-password NAME ...) reach the running app here. Only from this computer,
  // never through a tunnel or proxy, and only with the secret from data/server.lock.
  if (req.url === '/api/local/cli') {
    const tok = Buffer.from(String(req.headers['x-local-token'] || '')), want = Buffer.from(localToken || '');
    const direct = isLocalReq(req);
    if (req.method !== 'POST' || !direct || !want.length || tok.length !== want.length || !crypto.timingSafeEqual(tok, want)) return send(res, 404, { error: 'not found' });
    return send(res, 200, localCommand(await readBody(req)));
  }
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (fromElsewhere(req, p)) return send(res, 403, { error: 'That came from another website, so it was stopped. Open Split it itself and try again.' });
  if (await mcp.handle(req, res)) return;   // AI assistant connector (mcp.js)
  const uid = sessionUid(req);
  if (uid && !p.startsWith('/auth/')) keepSession(req, res);

  if (PUBLIC_FILES.has(p)) return file(res, p.slice(1), null, p === '/sw.js' ? 'no-cache' : 'public, max-age=86400');
  if (/^\/art\/[a-z0-9-]+\.(webp|png)$/.test(p)) return file(res, p.slice(1), null, 'public, max-age=604800');
  const cal = p.match(/^\/cal\/([A-Za-z0-9_-]{20,})\.ics$/);
  if (cal) {
    const who = Object.entries(users.users).find(([, u]) => u.calToken === cal[1]);
    if (!who) return send(res, 404, 'Not found', 'text/plain');
    return out(res, 200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=3600' }, icsFor(who[0]));
  }
  // A pay link: one private page for someone who isn't on the app (paylinks.js). No sign-in; the address is the key.
  const pay = p.match(/^\/pay\/([A-Za-z0-9_.-]{20,80})$/);
  if (pay && (req.method === 'GET' || req.method === 'HEAD')) return paylinks.page(req, res, pay[1]);
  // Opening Split it from Home it or Budget it already signed in (links.js). The other app holds a linked-apps key
  // (mcp-key NAME --apps) and asks for a one-time address; that address signs this browser in once, within a minute.
  if (p === '/api/handoff' && req.method === 'POST') {
    // HANDOFF_FROM=local: only an app asking from this computer or the home network gets one, whatever key it holds
    if (HANDOFF_LOCAL && !isHomeAddress(clientIp(req))) return send(res, 403, { error: 'This Split it only hands a sign-in to apps on its own computer or home network.' });
    const who = mcp.appsKeyOwner(req); if (!who) return send(res, 401, { error: 'That needs a linked-apps key.' });
    return send(res, 200, { path: '/handoff?t=' + links.ticket(who) });
  }
  if (p === '/handoff' && req.method === 'GET') {
    const who = links.redeem(url.searchParams.get('t'));
    if (!who || !userOf(who)) { res.writeHead(302, { Location: uid ? '/' : '/login' }); return res.end(); }
    // A handed-over sign-in lasts a day and can't change how people get in or use the owner's tools (accounts.js)
    if (who !== uid) accounts.startSession(req, res, who, { handoff: true });
    res.writeHead(302, { Location: '/' }); return res.end();
  }
  if (p === '/login' && req.method === 'GET') return file(res, 'login.html');
  if (p === '/api/login' && req.method === 'POST') {
    const { name, password } = await readBody(req);
    const found = findUser(name || '');
    const wait = tooManyTries(req); if (wait) return send(res, 429, { error: wait });
    if (found && await slowDown(found[0]) === false) return send(res, 429, { error: 'Too many tries for this account right now. Wait a minute and try again.' });
    if (!found || !checkPw(String(password || ''), found[1])) {
      noteMiss(req, found && found[0]);
      return send(res, 401, { error: 'That name and password don’t match.' });
    }
    // the misses from here are cleared only once the sign-in is finished (after the code, when one is on)
    // a sign-in code is on for this person: the password was step one, the code is step two (accounts.js)
    if (accounts.needsCode(found[0])) return send(res, 200, { need: 'code', ticket: accounts.codeTicket(found[0]) });
    accounts.startSession(req, res, found[0]);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/logout') {
    if (sessionDrop(users, cookies(req).hs)) try { saveUsers(); } catch {}   // gone from memory either way; the disk catches up later
    setCookie(req, res, '', 0);
    res.writeHead(302, { Location: '/login' }); return res.end();
  }

  if (await accounts(req, res, url, uid)) return;   // invites, email, Google, password reset (accounts.js)

  if (!uid) {
    if (p.startsWith('/api/')) return send(res, 401, { error: 'signed out' });
    res.writeHead(302, { Location: '/login' }); return res.end();
  }
  const me = userOf(uid);
  if (!me.lastSeen || Date.now() - me.lastSeen > 3600e3) { me.lastSeen = Date.now(); try { saveUsers(); } catch {} }   // a full disk mustn't stop reading
  // A sign-in handed over by another app can use Split it, but not run it, delete the account or hand out keys (accounts.js)
  // (nor take a copy of everything, add a calendar feed or a phone for notifications: those last beyond its one day)
  if ((p.startsWith('/api/admin/') || p === '/api/me/delete' || p === '/api/me/export' || (p.startsWith('/api/assistants/') && req.method !== 'GET')
    || ((p === '/api/paylink' || p === '/api/calendar' || p === '/api/push/subscribe') && req.method !== 'GET')) && accounts.handedOver(req))
    return send(res, 403, { error: accounts.handedMsg, need: 'signin' });

  if (p === '/' || p === '/index.html') return file(res, 'index.html', null, 'private, no-cache');
  if (p === '/shim.js') return file(res, 'shim.js', null, 'private, no-cache');
  if (p === '/apps.js') return file(res, 'apps.js', null, 'private, no-cache');
  // The "Your apps" button: where Budget it and Home it are, and opening one of them (links.js)
  if (p === '/api/apps' && req.method === 'GET') return send(res, 200, links.view());
  if (p === '/api/apps/open' && req.method === 'POST') {
    const a = links.byId(String((await readBody(req)).id || '')); if (!a) return send(res, 404, { error: 'That app isn’t set up here.' });
    return send(res, 200, { url: a.url });
  }
  if (p === '/qr.js') return file(res, 'qr.js', null, 'private, max-age=86400');
  if (await claims(req, res, url, uid)) return;   // taking over history logged before you joined (claims.js)
  // The receipt reader (Tesseract.js, its engine and the English data), shipped inside the app instead of loaded from a CDN.
  if (/^\/vendor\/tesseract\/[a-z0-9-]+(\.[a-z0-9]+)+$/.test(p)) return file(res, p.slice(1), null, 'private, no-cache');

  // ---------- receipt photos ----------
  if (p === '/api/photo' && req.method === 'POST') {
    if (!/^image\/jpeg/.test(req.headers['content-type'] || '')) return send(res, 400, { error: 'jpeg only' });
    const key = uid + '|' + localDay(), n = photoCount.get(key) || 0;
    if (n >= PHOTOS_PER_DAY) return send(res, 429, { error: `That’s ${PHOTOS_PER_DAY} photos today. Try again tomorrow.` });
    const buf = await readRaw(req, 6e6);
    if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) return send(res, 400, { error: 'not a jpeg' });
    const id = crypto.randomBytes(12).toString('hex');
    try { fs.writeFileSync(path.join(PHOTO_DIR, id + '.jpg'), buf, { mode: 0o600 }); }
    catch (e) { try { fs.unlinkSync(path.join(PHOTO_DIR, id + '.jpg')); } catch {} return send(res, 507, { error: diskMessage(e) }); }
    photoCount.set(key, n + 1); if (photoCount.size > 500) photoCount.clear();
    return send(res, 200, { id });
  }
  const ph = p.match(/^\/api\/photo\/([a-f0-9]{24})$/);
  if (ph) {
    const f = path.join(PHOTO_DIR, ph[1] + '.jpg');
    if (!fs.existsSync(f)) return send(res, 404, { error: 'not found' });
    return out(res, 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' }, fs.readFileSync(f));
  }

  // ---------- phone notifications ----------
  // ---------- points and streaks (points.js) ----------
  if (p === '/api/points' && req.method === 'GET') return send(res, 200, POINTS.pointsFor(db.docs, uid));

  if (p === '/api/push/key') return send(res, 200, { key: pushKeys.publicKey });
  if (p === '/api/push/who') return send(res, 200, { uids: Object.keys(pushes.subs).filter(id => pushes.subs[id].length) });
  if (p === '/api/push/subscribe' && req.method === 'POST') {
    const sub = await readBody(req);
    if (!sub || typeof sub.endpoint !== 'string' || !push.okEndpoint(sub.endpoint, PUSH_ALLOW) || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys?.auth !== 'string' || sub.keys.p256dh.length > 200 || sub.keys.auth.length > 100)
      return send(res, 400, { error: 'bad subscription' });
    for (const id in pushes.subs) pushes.subs[id] = pushes.subs[id].filter(s => s.endpoint !== sub.endpoint);
    const list = pushes.subs[uid] = pushes.subs[uid] || [];
    list.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    if (list.length > 10) list.splice(0, list.length - 10);   // a phone's old subscriptions, long replaced
    savePushes();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/unsubscribe' && req.method === 'POST') {
    const { endpoint } = await readBody(req);
    if (pushes.subs[uid]) { pushes.subs[uid] = pushes.subs[uid].filter(s => s.endpoint !== endpoint); savePushes(); }
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/test' && req.method === 'POST') {
    const n = await notify([uid], { title: 'Split it', body: 'Notifications are on. You’ll hear about bills, new expenses and payments here.', tag: 'test' });
    return send(res, 200, { sent: n });
  }
  if (p === '/api/push/nudge' && req.method === 'POST') {
    const { to, amount } = await readBody(req);
    if (!userOf(to) || to === uid || !(amount > 0)) return send(res, 400, { error: 'bad nudge' });
    // only for money they really owe you, and never for more than that (a payment waiting to be confirmed counts as paid)
    let owed = allDebts()[to + '|' + uid] || 0;
    for (const e of sharedEntries()) if (e.kind === 'payment' && e.confirmed === false && e.from === to && e.to === uid) owed -= e.amount;
    if (owed <= 0) return send(res, 400, { error: `${nameFor(to)} doesn’t owe you anything right now.` });
    const ask = Math.min(Math.round(amount), owed);
    const k = uid + '>' + to, last = nudges.get(k) || 0;
    if (Date.now() - last < 6 * 3600e3) return send(res, 429, { error: 'You already sent a reminder recently.' });
    nudges.set(k, Date.now());
    const n = await notify([to], { title: `${nameFor(uid)} sent a reminder`, body: `You owe ${nameFor(uid)} ${cad(ask)} on Split it.`, tag: 'nudge-' + uid });
    return send(res, 200, { sent: n });
  }

  // ---------- your own AI assistants: the link, keys you make, and disconnecting them (see mcp.js) ----------
  if (p === '/api/assistants' && req.method === 'GET') return send(res, 200, { url: mcp.address(req), list: mcp.mine(uid), prompts: mcp.prompts() });
  // Pay links for people you track by name only (paylinks.js): { gid, pid } for a guest in a group, { pid } for a private contact
  if (p === '/api/paylink') {
    try {
      if (req.method === 'GET') return send(res, 200, paylinks.mine(uid, { gid: url.searchParams.get('gid') || null, pid: url.searchParams.get('pid') }));
      if (req.method === 'POST') { const b = await readBody(req), who = { gid: b.gid ? String(b.gid) : null, pid: String(b.pid || ''), fresh: !!b.fresh };
        return send(res, 200, b.on === false ? paylinks.off(uid, who) : paylinks.make(uid, who)); }
    } catch (e) { if (e.status) return send(res, e.status, { error: e.message }); throw e; }
  }
  if (p === '/api/assistants/key' && req.method === 'POST') {
    const { name } = await readBody(req);
    try { return send(res, 200, { key: mcp.makeKey(uid, name), url: mcp.address(req) }); } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/assistants/remove' && req.method === 'POST') {
    const { id } = await readBody(req);
    if (typeof id !== 'string' || !id) return send(res, 400, { error: 'Pick an assistant.' });
    return send(res, 200, { ok: true, removed: mcp.removeMine(uid, id) });
  }
  // ---------- calendar subscription ----------
  if (p === '/api/calendar' && req.method === 'POST') {
    const { fresh } = await readBody(req).catch(() => ({}));   // fresh: make a new link, and the old one stops working
    if (!me.calToken || fresh) { me.calToken = crypto.randomBytes(24).toString('base64url'); saveUsers(); }
    return send(res, 200, { url: `${accounts.base(req)}/cal/${me.calToken}.ics` });
  }
  if (p === '/api/calendar.ics') return out(res, 200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="split-it.ics"', 'Cache-Control': 'no-store' }, icsFor(uid));

  if (p === '/api/rates') return send(res, 200, (await refreshRates(), ratesView()));

  // ---------- running it: the owner's admin tools ----------
  if (p.startsWith('/api/admin/')) {
    if (!isOwner(uid)) return send(res, 403, { error: 'Only the owner can do that.' });
    if (p === '/api/admin/overview') {
      flushDb();
      const pushOn = id => subsOf(id).length;
      const sessions = {}; for (const s of Object.values(users.sessions)) if (s.exp > Date.now()) sessions[s.uid] = (sessions[s.uid] || 0) + 1;
      const people = Object.entries(users.users).map(([id, u]) => ({ id, name: u.name, nickname: db.docs['people/' + id]?.nickname || null, owner: !!u.owner, email: u.emailVerified ? u.email : null,
        hasPassword: !!u.hash, google: !!u.google, code: accounts.needsCode(id), createdAt: u.createdAt || null, lastSeen: u.lastSeen || null, push: pushOn(id), sessions: sessions[id] || 0, mcp: mcp.connected(id) }));
      let photos = 0, photoBytes = 0; for (const f of fs.readdirSync(PHOTO_DIR)) { try { photoBytes += fs.statSync(path.join(PHOTO_DIR, f)).size; photos++; } catch {} }
      const disk = diskUse();
      const invites = Object.values(users.invites || {}).filter(v => !v.used && v.exp > Date.now()).length;
      return send(res, 200, { people, backups: backupList().slice(0, 40), invites, alerts: ownerAlerts(),
        health: { version: VERSION, node: process.version, uptime: Date.now() - STARTED, dbBytes: fs.existsSync(DB_FILE) ? fs.statSync(DB_FILE).size : 0, docs: Object.keys(db.docs).length,
          photos, photoBytes, disk, lastBillRun, lastBackupAt, backupError: backupState.error, remindHour: REMIND_HOUR, copyDir: BACKUP_COPY_DIR, copyAt: copyState.at, copyError: copyState.error, copyLocked: !!BACKUP_PASSPHRASE,
          timeZone: serverZone(), tzSet: !!process.env.TZ, serverTime: localStamp(), publicUrl: process.env.PUBLIC_URL || null, homeCurrency: HOME, ratesDate: fx.date || null, ratesError: fxFresh() ? null : fx.error || null, email: !!process.env.RESEND_API_KEY, google: !!process.env.GOOGLE_CLIENT_ID, listeners: listeners.size, dataDir: DATA_DIR } });
    }
    if (p === '/api/admin/reset-link' && req.method === 'POST') {
      const { id } = await readBody(req); if (!userOf(id)) return send(res, 404, { error: 'No such person.' });
      return send(res, 200, { url: accounts.resetLink(req, id), name: userOf(id).name });
    }
    if (p === '/api/admin/remove' && req.method === 'POST') {
      const { id } = await readBody(req); if (!userOf(id)) return send(res, 404, { error: 'No such person.' });
      if (id === uid) return send(res, 400, { error: 'You can’t remove yourself. Make someone else the owner first.' });
      const r = removeUser(id);
      return send(res, 200, { ok: true, ...r });
    }
    if (p === '/api/admin/owner' && req.method === 'POST') {
      const { id, owner } = await readBody(req); if (!userOf(id)) return send(res, 404, { error: 'No such person.' });
      if (!owner && userOf(id).owner && Object.values(users.users).filter(x => x.owner).length === 1) return send(res, 400, { error: 'Split it needs at least one owner.' });
      users.users[id].owner = !!owner; saveUsers();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/rename' && req.method === 'POST') {
      const { id, name } = await readBody(req); const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      if (!userOf(id) || !n) return send(res, 400, { error: 'Give a name.' });
      const taken = findUser(n); if (taken && taken[0] !== id) return send(res, 400, { error: 'Someone already has that name.' });
      users.users[id].name = n; saveUsers();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/signout' && req.method === 'POST') {
      const { id } = await readBody(req);
      return send(res, 200, { ok: true, sessions: endSessions(id, { assistants: true }) });
    }
    if (p === '/api/admin/code-off' && req.method === 'POST') {   // someone lost the phone with their authenticator app
      const { id } = await readBody(req); if (!userOf(id)) return send(res, 404, { error: 'No such person.' });
      return send(res, 200, { ok: true, was: accounts.codeOff(id) });
    }
    if (p === '/api/admin/copy-now' && req.method === 'POST') {
      if (!BACKUP_COPY_DIR) return send(res, 400, { error: 'No second backup place is set. Add BACKUP_COPY_DIR to split-it.env and restart.' });
      const st = copyOut(true);
      return st.error ? send(res, 500, { error: st.error }) : send(res, 200, { ok: true, at: st.at });
    }
    if (p === '/api/admin/update') return send(res, 200, await latestRelease());
    if (p === '/api/admin/alerts' && req.method === 'GET') return send(res, 200, { alerts: ownerAlerts() });
    if (p === '/api/admin/alerts/dismiss' && req.method === 'POST') { recovered = []; try { fs.unlinkSync(RECOVERED_FILE); } catch {} return send(res, 200, { ok: true }); }
    if (p === '/api/admin/backup' && (req.method === 'GET' || req.method === 'POST')) {
      // GET ?lock=1 locks it with BACKUP_PASSPHRASE; POST {passphrase} locks it with one typed in. Written to disk, then sent.
      let pass = '';
      if (req.method === 'POST') { const { passphrase } = await readBody(req); pass = String(passphrase || ''); if (pass.length < 8) return send(res, 400, { error: 'Use at least 8 characters for the passphrase.' }); }
      else if (url.searchParams.get('lock') === '1') { if (!BACKUP_PASSPHRASE) return send(res, 400, { error: 'No BACKUP_PASSPHRASE is set.' }); pass = BACKUP_PASSPHRASE; }
      const tmp = workFile('download');
      try { writeBackup(tmp, { pass }); } catch (e) { return send(res, e.storage && /^E(NOSPC|DQUOT|ROFS|IO)$/.test(e.code || '') ? 507 : 500, { error: e.storage ? e.storageMessage : e.message }); }
      res.writeHead(200, { ...SECURITY, 'Content-Type': pass ? 'application/octet-stream' : 'application/zip', 'Content-Length': fs.statSync(tmp).size,
        'Content-Disposition': `attachment; filename="split-it-backup-${localDay()}.${pass ? 'locked' : 'zip'}"`, 'Cache-Control': 'no-store' });
      const rs = fs.createReadStream(tmp), gone = () => fs.rm(tmp, { force: true }, () => {});
      rs.on('error', () => res.destroy()); res.on('close', gone); rs.pipe(res);
      return;
    }
    const bk = p.match(/^\/api\/admin\/backup\/(db(?:-weekly)?-\d{4}-\d\d-\d\d(?:-\d{4})?\.json)$/);
    if (bk) { const fp = path.join(BACKUP_DIR, bk[1]); if (!fs.existsSync(fp)) return send(res, 404, { error: 'not found' });
      return out(res, 200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${bk[1]}"`, 'Cache-Control': 'no-store' }, fs.readFileSync(fp)); }
    if (p === '/api/admin/restore' && req.method === 'POST') {
      // The upload goes to a work file as it arrives, then restoreFile checks all of it before anything is replaced.
      let pass = ''; try { pass = decodeURIComponent(String(req.headers['x-backup-passphrase'] || '')); } catch {}
      const tmp = workFile('upload');
      try {
        try { await receiveToFile(req, tmp, 400e6); } catch (e) { return send(res, e.tooBig ? 413 : 507, { error: e.tooBig ? e.message : diskMessage(e) }); }
        const r = restoreFile(tmp, pass);
        return send(res, 200, { ok: true, ...r });
      } catch (e) {
        if (e.locked) return send(res, 401, { error: e.message, locked: true });
        if (e.storage || /^E(NOSPC|DQUOT|ROFS|IO)$/.test(e.code || '')) return send(res, 507, { error: diskMessage(e) });
        return send(res, 400, { error: e.message || 'Couldn’t restore that.' });
      } finally { fs.rm(tmp, { force: true }, () => {}); }
    }
    if (p === '/api/admin/test-push' && req.method === 'POST') { const n = await notify(Object.keys(users.users), { title: 'Split it check', body: `${nameFor(uid)} is checking that notifications work.`, tag: 'admin-test' }); return send(res, 200, { sent: n }); }
    return send(res, 404, { error: 'not found' });
  }

  // ---------- your own data: take a copy, or delete it ----------
  if (p === '/api/me/export') {
    const stamp = localDay();
    return out(res, 200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="split-it-my-data-${stamp}.json"`, 'Cache-Control': 'no-store' }, JSON.stringify(myData(uid), null, 2));
  }
  if (p === '/api/me/delete' && req.method === 'POST') {
    const { password, confirm } = await readBody(req);
    const wait = tooManyTries(req, uid); if (wait) return send(res, 429, { error: wait });
    if (me.hash ? !checkPw(String(password || ''), me) : String(confirm || '').trim().toLowerCase() !== me.name.toLowerCase()) {
      noteMiss(req, uid);
      return send(res, 401, { error: me.hash ? 'That password isn’t right.' : 'Type your sign-in name to confirm.' });
    }
    if (onlyOwner(uid)) return send(res, 400, { error: 'You’re the only owner. Make someone else the owner first.' });
    const r = forgetPerson(uid);
    setCookie(req, res, '', 0);
    return send(res, 200, { ok: true, ...r });
  }
  if (p === '/api/me') return send(res, 200, { uid, name: me.name, isOwner: !!me.owner, version: VERSION });
  if (p === '/api/profiles') {
    const outp = {};
    for (const id of (url.searchParams.get('ids') || '').split(',')) if (userOf(id)) outp[id] = { name: userOf(id).name };
      else if (users.former && Object.hasOwn(users.former, id)) outp[id] = { name: 'Former member', former: true };
    return send(res, 200, outp);
  }
  if (p === '/api/doc') {
    const dp = url.searchParams.get('path');
    if (!validPath(dp) || segs(dp).length % 2) return send(res, 400, { error: 'bad path' });
    if (!canRead(uid, dp)) return send(res, 403, { error: 'not allowed' });
    return send(res, 200, { data: shownTo(uid, dp, db.docs[dp] ?? null) });
  }
  if (p === '/api/col') {
    const cp = url.searchParams.get('path');
    if (!validPath(cp) || !(segs(cp).length % 2)) return send(res, 400, { error: 'bad path' });
    const cs = segs(cp);
    if (cs[0] === 'data' && !canRead(uid, cp + '/x')) return send(res, 403, { error: 'not allowed' });
    const prefix = cp + '/', docs = [];
    for (const [k, v] of Object.entries(db.docs))
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/') && canRead(uid, k)) docs.push({ id: k.slice(prefix.length), data: shownTo(uid, k, v) });
    return send(res, 200, { docs });
  }
  // One change, or several that belong together (a move-out, "confirm all"): either all of them are saved or none.
  if ((p === '/api/write' || p === '/api/batch') && req.method === 'POST') {
    const { ops } = await readBody(req);
    // the e-Transfer address on your profile is where people send you money: a handed-over sign-in can't change it
    if (Array.isArray(ops) && accounts.handedOver(req) && ops.some(o => o && segs(o.path)[0] === 'people' && (o.op === 'delete' || (o.op === 'set' && String(o.data?.etransfer || '') !== String(db.docs[o.path]?.etransfer || ''))
      || (o.op === 'update' && o.data && 'etransfer' in o.data && String(o.data.etransfer || '') !== String(db.docs[o.path]?.etransfer || '')))))
      return send(res, 403, { error: accounts.handedMsg, need: 'signin' });
    const r = writeOps(uid, ops);
    return send(res, r.status, r.body);
  }
  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`: hi\nevent: hello\ndata: ${JSON.stringify({ version: VERSION })}\n\n`);
    listeners.set(res, uid); streamToken.set(res, cookies(req).hs ? sessionKey(cookies(req).hs) : null);
    req.on('close', () => { listeners.delete(res); streamToken.delete(res); });
    return;
  }
  send(res, 404, { error: 'not found' });
}

// a friend request or a hand-over for someone: their open pages look at what's waiting right away, not at the next check
const inboxFor = uids => { for (const [res, who] of listeners) if (uids.includes(who)) res.write('event: inbox\ndata: {}\n\n'); };
const accounts = require('./accounts')({ appName: 'Split it', envFile: 'split-it.env', cookieName: 'hs', tagline: 'by Budget it',
  users: () => users, saveUsers, endSessions, docs: () => db.docs, saveDb, broadcast, hashPw, findUser,
  setCookie, cookies, clientIp, misses, noteMiss, tooManyTries, slowDown, signedIn, codeMiss: TRIES.codeMiss, codesBlocked: TRIES.codesBlocked, nameFor, readBody, send, file, secure, SESSION_DAYS,
  notify: (uids, msg) => { inboxFor(uids); return notify(uids, msg); }, inviteInfo: inv => claims.forInvite(inv), onJoin: (inv, id) => claims.onJoin(inv, id), cancelClaim: id => claims.cancelById(id) });

// Taking over history someone logged under your name before you joined: see claims.js
const refreshFor = uids => { for (const [res, who] of listeners) if (uids.includes(who)) res.write('event: refresh\ndata: {}\n\n'); };
const claims = require('./claims')({ DATA_DIR, docs: () => db.docs, users: () => users, saveDb, saveUsers, broadcast, refresh: refreshFor,
  today: localDay, storageProblem, commit: paths => commitDb(paths),
  notify: (uids, msg) => { inboxFor(uids); return notify(uids, msg).catch(e => console.error(e)); }, nameFor, segs, memberOf: activeMemberOf, handedOver: req => accounts.handedOver(req), handedMsg: () => accounts.handedMsg, cad, readBody, send, stamp: (uid, path, before, after) => stampEntry(uid, path, before, after) });

// AI assistant connector (Muse, Claude...): see mcp.js
const mcp = require('./mcp')({ DATA_DIR, db: () => db, users: () => users, saveDb, broadcast, tellPeople, writeOps, allDebts, sharedEntries, netOf, statementFor,
  nameFor, cad, segs, secure, findUser, tooManyTries, checkLogin, noteMiss, slowDown, signedIn, codeMiss: TRIES.codeMiss, codesBlocked: TRIES.codesBlocked, clientIp, computeSplit, billDate, billNextKey, billFirstKey, billMode, simplified, pairwiseOf, version: VERSION,
  home: HOME, points: (uid, now) => POINTS.pointsFor(db.docs, uid, now), localDay, rateTo, refreshRates, ratesView, entryProblem, canWrite, splitShares, remindsYou: id => subsOf(id).length > 0,
  needsCode: uid => accounts.needsCode(uid), checkCode: (uid, code) => accounts.checkCode(uid, code),
  // who is signed in to the app in this browser, for one-tap "Allow" on the connect page
  // a handed-over sign-in (s.ho) can't approve an assistant with one tap: the page asks for the name and password instead
  session: req => { const t = cookies(req).hs, s = sessionGet(users, t); return s && !s.ho && s.exp > Date.now() && userOf(s.uid) ? { uid: s.uid, key: sessionKey(t), name: users.users[s.uid].name } : null; } });

// Pay links (paylinks.js). A wrong address counts against the caller's own tally (not the sign-in one), 20 in 15 minutes.
const paylinks = require('./paylinks')({ DATA_DIR, db: () => db, users: () => users, segs, memberOf: activeMemberOf, nameFor, cad, netOf, pairwiseOf, simplified, secure,
  miss: req => TRIES.bump('pay:' + clientIp(req)), tooMany: req => TRIES.recent('pay:' + clientIp(req)) >= 20 });

// The split engine and balance rules, for the tests (node --test test/*.test.js).
module.exports = { ipBytes, trustList, makeClientIp, isLocalReq, fromElsewhere, splitEqual, splitShares, itemsSplit, computeSplit, netOf, pairwiseOf, simplified, billDate, billNextKey, billFirstKey, billDueOn, zipWrite, zipRead, crc32, newerThan, lockBuf, lockSession, unlockBuf, isLocked, dataProblem, localDay, closeTime, afterClose, statementFor, statementMessage };

if (require.main === module) {
  if (process.argv[2]) {
    cli(process.argv.slice(2));
  } else {
    if (!Object.keys(users.users).length) console.log('No users yet. Add one with: node server.js add-user YOURNAME');
    if (+process.versions.node.split('.')[0] < 22) console.log(`Heads-up: this is Node ${process.version}. Split it is tested on Node 22 and 24; older ones no longer get security fixes.`);
    claimLock(); process.on('exit', dropLock);
    // Files written before 2.4.2 could be read by other users of this computer: close them once, here
    for (const f of ['db.json', 'users.json', 'push.json', 'push-keys.json', 'oauth.json', 'claims.json', 'paylinks.json', 'paylink.key', 'mcp-state.key', 'users.json.bak', 'push.json.bak']) try { fs.chmodSync(path.join(DATA_DIR, f), 0o600); } catch {}
    for (const f of fs.readdirSync(WORK_DIR)) fs.rm(path.join(WORK_DIR, f), { force: true }, () => {});   // left by a crash
    if (process.env.TZ === undefined && serverZone() === 'UTC') console.log('Heads-up: the clock here is on UTC. Set TZ (for example TZ=America/Toronto) so reminders and "today" follow your time.');
    backup(true); setInterval(() => backup(false), 60 * 60e3);   // a copy at every start, then every 6 hours
    setInterval(() => refreshRates().catch(e => console.error(e)), 60 * 60e3); setTimeout(() => refreshRates().catch(e => console.error(e)), 8000);
    setInterval(() => billReminders().catch(e => console.error(e)), 10 * 60e3); setTimeout(() => billReminders().catch(e => console.error(e)), 5000);
    setInterval(() => { for (const res of listeners.keys()) res.write(': ping\n\n'); }, 25000);
    http.createServer((req, res) => handle(req, res).catch(e => { if (e && e.badRequest) { if (!res.headersSent) send(res, 400, { error: 'That request wasn’t readable.' }); return; }
      console.error(e); if (!res.headersSent) e && e.storage ? send(res, 507, { error: e.storageMessage }) : send(res, 500, { error: 'server error' }); }))
      .listen(PORT, HOST, () => console.log(`Split it ${VERSION} running at http://${HOST}:${PORT}`));
  }
}
