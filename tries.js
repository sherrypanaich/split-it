// Wrong sign-in tries. This file is the same in Split it, Budget it and Home it (a test in each checks that the copies match).
//
//   per address   5 wrong tries in 15 minutes and that address waits. A finished sign-in clears only the misses that
//                 address aimed at the account that signed in, so signing in to your own account between guesses at a
//                 housemate's password does not reset the count.
//   per account   wrong tries aimed at one account, from anywhere, slow that account down (1 s, 2 s, 4 s ... up to 10 s
//                 a try, one try at a time). They never lock it: nobody can keep you out by typing your name.
//   sign-in codes 10 wrong codes in an hour for one account and codes for it are refused for the rest of that hour.
//                 Only someone who already has the password reaches the code step.
'use strict';
const WINDOW = 15 * 60e3, CODE_WINDOW = 60 * 60e3, PER_ADDRESS = 5, CODES_PER_HOUR = 10, MAX_QUEUE = 30e3;

module.exports = function tries({ now = () => Date.now() } = {}) {
  const misses = new Map();   // key -> { n, at }: an address, 'acct:' + uid, address + '>' + uid, 'code:' + uid
  const windowOf = k => k.startsWith('code:') ? CODE_WINDOW : WINDOW;
  const recent = k => { const m = misses.get(k); return m && now() - m.at < windowOf(k) ? m.n : 0; };
  const bump = k => {
    misses.set(k, { n: recent(k) + 1, at: now() });
    if (misses.size > 5000) for (const [key, m] of misses) if (now() - m.at > windowOf(key)) misses.delete(key);
  };
  function noteMiss(ip, uid) { bump(ip); if (uid) { bump('acct:' + uid); bump(ip + '>' + uid); } }
  const tooManyTries = ip => recent(ip) >= PER_ADDRESS ? 'Too many tries. Wait 15 minutes.' : null;
  // A sign-in that went all the way through (password and, when it is on, the code)
  function signedIn(ip, uid) {
    const mine = recent(ip + '>' + uid); misses.delete(ip + '>' + uid);
    const m = misses.get(ip); if (m && mine) { m.n = Math.max(0, m.n - mine); if (!m.n) misses.delete(ip); }
  }
  // Wrong codes for one account
  const codeMiss = uid => bump('code:' + uid);
  const codesBlocked = uid => recent('code:' + uid) >= CODES_PER_HOUR ? 'Too many wrong codes for this account. Try again in an hour, or use a backup code later.' : null;
  // The growing wait for an account under attack. Tries wait their turn, so guessing many at once is no faster.
  // -> null (no wait), or a promise of true (go ahead) or false (too many tries are already waiting: refuse this one).
  const gate = new Map();     // uid -> when the next try may run
  const slowFor = uid => { const n = uid ? recent('acct:' + uid) : 0; return n < 10 ? 0 : Math.min(10e3, 1000 * 2 ** (n - 10)); };
  function slowDown(uid) {
    const ms = slowFor(uid); if (!ms) return null;
    const at = Math.max(now(), gate.get(uid) || 0) + ms;
    if (at - now() > MAX_QUEUE) return Promise.resolve(false);
    gate.set(uid, at);
    return new Promise(r => setTimeout(() => r(true), at - now()));
  }
  return { misses, recent, bump, noteMiss, tooManyTries, signedIn, codeMiss, codesBlocked, slowFor, slowDown };
};
module.exports.PER_ADDRESS = PER_ADDRESS;
module.exports.CODES_PER_HOUR = CODES_PER_HOUR;
