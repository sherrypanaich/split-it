// Pay links: a private page for someone you track by name only.
//
// A guest in one of your groups, or a contact in your private list, has no account. A pay link gives them one page,
// with no sign-in: what they owe, the entries behind it, and how to pay you (your e-Transfer details, if your profile
// has them). You make the link, you can switch it off, and you see when it was last opened.
//
//   mine(uid, { gid, pid })       -> { on, path, views, seen }        gid: the group (leave out for a private contact)
//   make(uid, { gid, pid, fresh }) -> the same, after making one (fresh: a new address, the old one stops working)
//   off(uid, { gid, pid })
//   page(req, res, token)         the page itself, for whoever holds the address
//   forget(uid)                   that person's links go (their account was removed)
//
// The address is /pay/<id>.<mac>: the id is random, the mac is an HMAC of it with a key kept only on this computer
// (data/paylink.key), so data/paylinks.json holds nothing that opens a page by itself. The page shows only entries the
// person is in: never notes, photos, other people's shares, or anyone's contact details except the link's maker.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_PER_PERSON = 50, ROWS = 120;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

module.exports = function payLinks(h) {
  // h: { DATA_DIR, db, users, segs, memberOf, nameFor, cad, netOf, pairwiseOf, simplified, miss, tooMany, secure }
  const FILE = path.join(h.DATA_DIR, 'paylinks.json'), KEYFILE = path.join(h.DATA_DIR, 'paylink.key');
  const SIDE = require('./sidefile');
  const fine = j => !!j && !!j.links && typeof j.links === 'object' && !Array.isArray(j.links);
  let store = SIDE.readJson(FILE, () => ({ links: {} }), fine);
  const save = () => SIDE.writeJson(FILE, store);
  let key = (() => { try { const k = fs.readFileSync(KEYFILE); if (k.length >= 32) return k; } catch {} const k = crypto.randomBytes(32); fs.writeFileSync(KEYFILE, k, { mode: 0o600 }); return k; })();
  const macOf = id => crypto.createHmac('sha256', key).update('pay|' + id).digest('base64url').slice(0, 22);
  const tokenOf = id => id + '.' + macOf(id);
  const idOf = token => {   // -> the link's id when the address is one of ours, or null
    const [id, mac] = String(token || '').split('.'); if (!id || !mac || !Object.hasOwn(store.links, id)) return null;
    const want = Buffer.from(macOf(id)), got = Buffer.from(mac);
    return want.length === got.length && crypto.timingSafeEqual(want, got) ? id : null;
  };
  const bad = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
  const docs = () => h.db().docs;
  const privRoot = uid => `data/users/${uid}/root/`;

  // Who the link is for, checked against what is there now. -> { name } or null when it can't be used (any more)
  function target(uid, gid, pid) {
    if (typeof pid !== 'string' || !pid) return null;
    if (gid) {
      const m = docs()[`groups/${gid}/members/${pid}`];
      if (!docs()['groups/' + gid] || !h.memberOf(uid, gid) || !m || m.kind !== 'guest' || h.users().users[pid]) return null;
      return { name: m.name || 'Guest', group: docs()['groups/' + gid].name || 'Group' };
    }
    const f = docs()[privRoot(uid) + 'friends/' + pid];
    return f && f.kind === 'contact' && !h.users().users[pid] ? { name: f.name || 'Friend', group: null } : null;
  }
  const find = (uid, gid, pid) => Object.entries(store.links).find(([, l]) => l.uid === uid && (l.gid || null) === (gid || null) && l.pid === pid);
  const view = e => e ? { on: true, path: '/pay/' + tokenOf(e[0]), views: e[1].views || 0, seen: e[1].seen || null, at: e[1].at } : { on: false, path: null, views: 0, seen: null };
  function mine(uid, { gid, pid } = {}) { if (!target(uid, gid, pid)) bad('That person isn’t someone you track by name only.', 404); return view(find(uid, gid, pid)); }
  function make(uid, { gid, pid, fresh } = {}) {
    if (!target(uid, gid, pid)) bad('A pay link is for someone who isn’t on the app: a guest in one of your groups, or a contact of yours.', 404);
    let e = find(uid, gid, pid);
    if (e && fresh) { delete store.links[e[0]]; e = null; }
    if (!e) {
      if (Object.values(store.links).filter(l => l.uid === uid).length >= MAX_PER_PERSON) bad('That is a lot of pay links. Switch one off first.');
      const id = crypto.randomBytes(12).toString('base64url');
      store.links[id] = { uid, ...(gid ? { gid } : {}), pid, at: Date.now(), views: 0, seen: null };
      e = [id, store.links[id]];
    }
    save(); return view(e);
  }
  function off(uid, { gid, pid } = {}) { const e = find(uid, gid, pid); if (e) { delete store.links[e[0]]; save(); } return view(null); }
  function forget(uid) { let n = 0; for (const [id, l] of Object.entries(store.links)) if (l.uid === uid) { delete store.links[id]; n++; } if (n) save(); return n; }

  // ---------- what the page shows ----------
  const nameOf = (l, id) => {
    if (h.users().users[id]) return h.nameFor(id);
    const m = l.gid ? docs()[`groups/${l.gid}/members/${id}`] : docs()[privRoot(l.uid) + 'friends/' + id];
    return (m && m.name) || 'Someone';
  };
  // -> { who, by, group, net (+ they are owed, - they owe), pays: [{ id, name, amount }], gets: [...], rows: [...], more }
  function statement(l) {
    const t = target(l.uid, l.gid, l.pid); if (!t) return null;
    const pid = l.pid, live = e => e && !e.deletedAt && e.status !== 'needs_amount';
    let list, plan;
    if (l.gid) {
      list = Object.entries(docs()).filter(([k, e]) => { const s = h.segs(k); return s[0] === 'expenses' && s.length === 2 && live(e) && e.groupId === l.gid; }).map(([k, e]) => e);
      plan = docs()['groups/' + l.gid].simplify === false ? h.pairwiseOf(list) : h.simplified(h.netOf(list));
    } else {
      const pre = privRoot(l.uid) + 'entries/';
      list = Object.entries(docs()).filter(([k, e]) => k.startsWith(pre) && h.segs(k).length === 6 && live(e) && !e.carried && (e.friendId === pid || (e.people || []).includes(pid))).map(([, e]) => e);
      plan = h.pairwiseOf(list.map(e => e.kind === 'payment' ? e : { ...e, split: Object.fromEntries(Object.entries(e.split || {}).filter(([id]) => id === pid || id === l.uid)) }));
    }
    const pays = plan.filter(p => p.from === pid).map(p => ({ id: p.to, name: nameOf(l, p.to), amount: p.amount }));
    const gets = plan.filter(p => p.to === pid).map(p => ({ id: p.from, name: nameOf(l, p.from), amount: p.amount }));
    const rows = list.filter(e => e.kind === 'payment' ? (e.from === pid || e.to === pid) : (e.paidBy === pid || (e.split || {})[pid]))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.createdAt || 0) - (a.createdAt || 0));
    return { who: t.name, by: h.nameFor(l.uid), group: t.group, pays, gets, more: Math.max(0, rows.length - ROWS),
      net: gets.reduce((s, p) => s + p.amount, 0) - pays.reduce((s, p) => s + p.amount, 0),
      et: String((docs()['people/' + l.uid] || {}).etransfer || '').slice(0, 80),
      rows: rows.slice(0, ROWS).map(e => e.kind === 'payment'
        ? { pay: true, date: e.date, title: e.from === pid ? `You paid ${nameOf(l, e.to)}` : `${nameOf(l, e.from)} paid you`, amount: e.amount, waiting: e.confirmed === false }
        : { date: e.date, title: e.title || 'Expense', amount: e.amount, share: (e.split || {})[pid] || 0, paidBy: e.paidBy === pid ? 'You' : nameOf(l, e.paidBy) }) };
  }

  const day = d => { const x = new Date(String(d || '') + 'T12:00:00'); return isNaN(x) ? '' : x.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: x.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };
  const shell = (title, body, nonce) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>
:root{--bg:#f3ede4;--surface:#fffdf9;--soft:#fbe6bd;--ink:#201a13;--muted:#5f5547;--line:#d8cdbd;--strong:#857866;--glow:#f7a823;--on-glow:#2a1a02;--owed:#0e5c8c;--owe:#b3213d;--focus:#0e5c8c;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#12100e;--surface:#1c1916;--soft:#3a2a10;--ink:#f6f0e7;--muted:#b8ada0;--line:#3a332c;--strong:#8a7e71;--glow:#ffb545;--on-glow:#2a1a02;--owed:#8fd0fa;--owe:#ff8f9d;--focus:#8fd0fa;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:17px/24px "DM Sans",system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px 16px calc(32px + env(safe-area-inset-bottom,0px))}
main{max-width:560px;margin:0 auto}h1,.hero b,.row .r b{font-family:"Bricolage Grotesque","Avenir Next",system-ui,sans-serif;letter-spacing:-.02em}
h1{font-size:28px;line-height:34px;font-weight:600;margin:0 0 4px}h2{font-size:13px;line-height:18px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:28px 4px 8px}
p{margin:0}.mut{color:var(--muted)}.sm{font-size:14px;line-height:20px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:20px;overflow:hidden}
.hero{padding:18px 20px;margin-top:16px}.hero small{display:block;color:var(--muted);font-size:14px;line-height:20px;font-weight:500}.hero b{display:block;font-size:44px;line-height:48px;font-weight:600;letter-spacing:-.03em;margin-top:2px;overflow-wrap:anywhere}
.neg{color:var(--owe)}.pos{color:var(--owed)}
.row{display:flex;gap:12px;align-items:center;padding:12px 16px;border-top:1px solid var(--line)}.row:first-child{border-top:0}
.row .b{flex:1;min-width:0}.row .t{font-weight:600;overflow-wrap:anywhere}.row .r{text-align:right;flex:none;max-width:46%}.row .r b{font-size:19px;font-weight:600;white-space:nowrap}.row small{display:block;color:var(--muted);font-size:14px;line-height:20px;font-weight:500}
.et{padding:12px 16px 14px;border-top:1px solid var(--line);background:var(--soft)}.et small{display:block;font-size:14px;line-height:20px;font-weight:500;color:var(--muted)}
.et b{display:block;font-size:19px;line-height:26px;overflow-wrap:anywhere;user-select:all;-webkit-user-select:all}.et .acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
button{font-family:inherit;font-size:16px;line-height:20px;font-weight:600;border:1.5px solid var(--strong);background:var(--surface);color:var(--ink);border-radius:14px;padding:10px 16px;min-height:44px;cursor:pointer}
button.go{background:var(--glow);border-color:var(--glow);color:var(--on-glow)}button:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
footer{margin:28px 4px 0;color:var(--muted);font-size:14px;line-height:20px}
</style></head><body><main>${body}</main>${nonce ? `<script nonce="${nonce}">document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-copy]');if(!b)return;var t=b.getAttribute('data-copy'),was=b.textContent;
(navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(t):Promise.reject()).then(function(){b.textContent='Copied';},function(){b.textContent='Press and hold the text to copy';}).then(function(){setTimeout(function(){b.textContent=was;},1800);});});</script>` : ''}</body></html>`;
  function respond(res, code, html, nonce) {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; ${nonce ? `script-src 'nonce-${nonce}'; ` : ''}base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      ...(h.secure && h.secure(res.req) ? { 'Strict-Transport-Security': 'max-age=15552000' } : {}) });
    res.end(res.req && res.req.method === 'HEAD' ? undefined : html);
  }
  const gone = res => respond(res, 404, shell('Split it', `<h1>This link isn’t in use</h1><p class="mut" style="margin-top:8px">It may have been switched off, or the address is incomplete. Ask the person who sent it for a new one.</p>`));

  // A link stops working 90 days after it was last opened (or made, if never opened), or once the balance has been
  // zero for 30 days: an old address in someone's messages doesn't stay a way in for ever. The maker can make a new one.
  const IDLE_DAYS = 90, SQUARE_DAYS = 30;
  function expired(l, s) {
    const t = Date.now();
    if (t - (l.seen || l.at || t) > IDLE_DAYS * 864e5) return true;
    if (s && s.net === 0) { if (!l.zeroAt) { l.zeroAt = t; try { save(); } catch {} } else if (t - l.zeroAt > SQUARE_DAYS * 864e5) return true; }
    else if (s && l.zeroAt) { delete l.zeroAt; try { save(); } catch {} }
    return false;
  }
  function page(req, res, token) {
    if (h.tooMany && h.tooMany(req)) return respond(res, 429, shell('Split it', `<h1>Too many tries</h1><p class="mut" style="margin-top:8px">Wait 15 minutes, then open the link again.</p>`));
    const id = idOf(token), l = id && store.links[id], s = l && h.users().users[l.uid] ? statement(l) : null;
    if (!s) { if (h.miss) h.miss(req); return gone(res); }
    if (expired(l, s)) { delete store.links[id]; try { save(); } catch {} return gone(res); }
    // counted at most once every 10 minutes, so a refresh isn't a visit and the file isn't rewritten on every look
    if (Date.now() - (l.seen || 0) > 10 * 60e3) { l.views = (l.views || 0) + 1; l.seen = Date.now(); try { save(); } catch {} }
    const cad = h.cad, nonce = crypto.randomBytes(16).toString('base64'), owes = -s.net;
    const hero = owes > 0 ? `<small>${s.group ? `You owe in ${esc(s.group)}` : `You owe ${esc(s.by)}`}</small><b class="neg">${esc(cad(owes))}</b>`
      : owes < 0 ? `<small>${s.group ? `You’re owed in ${esc(s.group)}` : `${esc(s.by)} owes you`}</small><b class="pos">${esc(cad(-owes))}</b>` : `<small>${s.group ? esc(s.group) : esc(s.by)}</small><b>All square</b>`;
    const payRows = s.pays.map(p => `<div class="row"><div class="b"><div class="t">Pay ${esc(p.name)}</div>${p.id === l.uid ? '' : `<small>Ask ${esc(p.name)} how they’d like to be paid</small>`}</div><div class="r"><b>${esc(cad(p.amount))}</b></div></div>`
      + (p.id === l.uid ? (s.et ? `<div class="et"><small>Interac e‑Transfer to</small><b>${esc(s.et)}</b><div class="acts"><button type="button" class="go" data-copy="${esc(s.et)}">Copy</button><button type="button" data-copy="${esc((p.amount / 100).toFixed(2))}">Copy amount</button></div></div>`
        : `<div class="et"><small>Ask ${esc(s.by)} how they’d like to be paid.</small></div>`) : '')).join('');
    const getRows = s.gets.map(p => `<div class="row"><div class="b"><div class="t">${esc(p.name)} owes you</div></div><div class="r"><b class="pos">${esc(cad(p.amount))}</b></div></div>`).join('');
    const rows = s.rows.map(r => r.pay
      ? `<div class="row"><div class="b"><div class="t">${esc(r.title)}</div><small>${esc(day(r.date))}${r.waiting ? ', not counted yet: waiting for a yes' : ', payment'}</small></div><div class="r"><b>${esc(cad(r.amount))}</b></div></div>`
      : `<div class="row"><div class="b"><div class="t">${esc(r.title)}</div><small>${esc(day(r.date))}, ${esc(r.paidBy)} paid ${esc(cad(r.amount))}</small></div><div class="r"><b>${esc(cad(r.share))}</b><small>your share</small></div></div>`).join('');
    respond(res, 200, shell(`${s.who}: what you owe`, `<p class="mut sm">Split it</p><h1>Hi ${esc(s.who)}</h1>
<p class="mut">${esc(s.by)} keeps track of shared costs${s.group ? ` for ${esc(s.group)}` : ''} here. This page is only for you.</p>
<div class="card hero">${hero}</div>
${payRows || getRows ? `<h2>${s.pays.length ? 'How to settle up' : 'Coming to you'}</h2><div class="card">${payRows}${getRows}</div>` : ''}
<h2>What it’s made of</h2>${rows ? `<div class="card">${rows}</div>${s.more ? `<p class="mut sm" style="margin:8px 4px 0">And ${s.more} older ${s.more === 1 ? 'entry' : 'entries'}.</p>` : ''}` : `<p class="mut">Nothing yet.</p>`}
<footer><p>Once you’ve paid, tell ${esc(s.by)}: they mark it as paid and this page updates. ${esc(s.by)} can switch this link off at any time.</p>
<p style="margin-top:6px">You don’t need an account. Anyone who has this address can see this page, so keep it to yourself.</p></footer>`, nonce), nonce);
  }

  // after a restore put paylinks.json and paylink.key back
  const reload = () => { store = SIDE.readJson(FILE, () => ({ links: {} }), fine); try { const k = fs.readFileSync(KEYFILE); if (k.length >= 32) key = k; } catch {} };
  return { mine, make, off, forget, page, reload, statement: token => { const id = idOf(token); return id ? statement(store.links[id]) : null; } };
};
