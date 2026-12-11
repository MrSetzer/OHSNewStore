'use strict';
// Password hashing (scrypt), admin sessions and rate limiting.

const crypto = require('node:crypto');

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const KEYLEN = 64;

function scrypt(password, salt, params) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password).normalize('NFKC'), salt, KEYLEN, params, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(password, Buffer.from(salt, 'base64'), { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

function randomPin(digits = 6) {
  let out = '';
  for (const b of crypto.randomBytes(digits * 2)) {
    if (b < 250) out += String(b % 10); // reject 250-255 so every digit is equally likely
    if (out.length === digits) break;
  }
  return out.length === digits ? out : randomPin(digits);
}

function randomPassword() {
  // 4 groups of 5 from an unambiguous alphabet: ~100 bits.
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(20);
  let out = '';
  for (let i = 0; i < 20; i++) {
    if (i && i % 5 === 0) out += '-';
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Sessions live in memory only: a restart signs the owner out, and nothing
// that could be replayed is written to disk. Tokens are stored hashed.
class Sessions {
  constructor({ idleMs = 2 * 3600e3, maxMs = 12 * 3600e3 } = {}) {
    this.idleMs = idleMs;
    this.maxMs = maxMs;
    this.map = new Map();
  }
  create(extra = {}) {
    const token = crypto.randomBytes(32).toString('base64url');
    const session = { ...extra, csrf: crypto.randomBytes(24).toString('base64url'), created: Date.now(), seen: Date.now() };
    this.map.set(sha256(token), session);
    return { token, session };
  }
  get(token) {
    if (!token) return null;
    const key = sha256(token);
    const s = this.map.get(key);
    if (!s) return null;
    const t = Date.now();
    if (t - s.seen > this.idleMs || t - s.created > this.maxMs) {
      this.map.delete(key);
      return null;
    }
    s.seen = t;
    return s;
  }
  destroy(token) {
    if (token) this.map.delete(sha256(token));
  }
  // Sign out every session matching a test (e.g. one team member's).
  destroyWhere(test) {
    for (const [k, s] of this.map) if (test(s)) this.map.delete(k);
  }
  destroyAllExcept(token) {
    const keep = token ? sha256(token) : null;
    for (const k of this.map.keys()) if (k !== keep) this.map.delete(k);
  }
}

// Fixed-window counter per key.
class RateLimiter {
  constructor({ limit, windowMs }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.map = new Map();
    setInterval(() => {
      const t = Date.now();
      for (const [k, v] of this.map) if (t > v.reset) this.map.delete(k);
    }, 60e3).unref();
  }
  check(key) {
    const v = this.map.get(key);
    if (!v || Date.now() > v.reset) return { ok: true };
    return v.count >= this.limit ? { ok: false, retryAfter: Math.ceil((v.reset - Date.now()) / 1000) } : { ok: true };
  }
  hit(key) {
    const t = Date.now();
    let v = this.map.get(key);
    if (!v || t > v.reset) {
      v = { count: 0, reset: t + this.windowMs };
      this.map.set(key, v);
    }
    v.count++;
    return v.count <= this.limit ? { ok: true } : { ok: false, retryAfter: Math.ceil((v.reset - t) / 1000) };
  }
  reset(key) {
    this.map.delete(key);
  }
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = { hashPassword, verifyPassword, randomPassword, randomPin, Sessions, RateLimiter, safeEqual };
