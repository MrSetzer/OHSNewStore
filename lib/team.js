'use strict';
// The store team: who can sign in to the dashboard. Each person signs in
// with their own code (4 to 8 digits, stored only as a scrypt hash). Codes
// are unique, so the code alone says who is signing in.
//   owner: Mr. Setzer. Everything, plus managing the team, backups,
//          the orders spreadsheet and removing customer details.
//   staff: students who run the store day to day.
// Every dashboard change is written to an activity log with who did it.

const crypto = require('node:crypto');
const v = require('./validate');
const { ValidationError } = v;
const { hashPassword, verifyPassword } = require('./security');

const ROLES = ['owner', 'staff'];
const MIN_DIGITS = 4;
const ACTIVITY_KEEP = 500;

const now = () => new Date().toISOString();
const key = (name) => String(name || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function checkPin(pin, role) {
  const s = String(pin ?? '').trim();
  if (!/^\d+$/.test(s)) throw new ValidationError('A code is numbers only.', 'pin');
  if (s.length < MIN_DIGITS || s.length > 8) throw new ValidationError(`A code needs ${MIN_DIGITS} to 8 digits.`, 'pin');
  if (/^(\d)\1+$/.test(s) || '0123456789'.includes(s) || '9876543210'.includes(s)) {
    throw new ValidationError('That code is too easy to guess (like 1111 or 1234). Pick another.', 'pin');
  }
  return s;
}

function publicMember(m) {
  return { id: m.id, name: m.name, role: m.role, active: m.active, createdAt: m.createdAt, lastLogin: m.lastLogin || null };
}

function createTeam(db) {
  if (!Array.isArray(db.team)) db.team = [];
  if (!Array.isArray(db.activity)) db.activity = [];

  const find = (id) => db.team.find((m) => m.id === id);
  const activeOwners = () => db.team.filter((m) => m.active && m.role === 'owner');
  // Who (if anyone) already has this code. Checks everyone, so it takes the
  // same time whether or not there is a match.
  const whoHas = async (pin) => {
    let found = null;
    for (const m of db.team) if ((await verifyPassword(pin, m.pinHash)) && !found) found = m;
    if (!db.team.length) await hashPassword('timing-equaliser');
    return found;
  };
  const unique = async (pin, id) => {
    const other = await whoHas(pin);
    if (other && other.id !== id) throw new ValidationError('Someone on the team already uses that code. Pick a different one.', 'pin');
  };

  return {
    ROLES,
    isEmpty: () => db.team.length === 0,
    list: () => db.team.map(publicMember),
    get: find,
    publicMember,

    async add({ name, pin, role }) {
      const n = v.text(name, { field: 'name', max: 40, required: true, min: 2 });
      const r = v.oneOf(role || 'staff', ROLES, 'role');
      if (db.team.some((m) => key(m.name) === key(n))) throw new ValidationError('Someone on the team already has that name. Add a last initial.', 'name');
      const p = checkPin(pin, r);
      await unique(p);
      const m = { id: crypto.randomBytes(6).toString('hex'), name: n, role: r, active: true, pinHash: await hashPassword(p), createdAt: now() };
      db.team.push(m);
      return m;
    },

    async update(id, { name, pin, role, active }) {
      const m = find(id);
      if (!m) throw Object.assign(new Error('That team member no longer exists.'), { status: 404 });
      const next = { ...m };
      if (name !== undefined) {
        next.name = v.text(name, { field: 'name', max: 40, required: true, min: 2 });
        if (db.team.some((x) => x.id !== id && key(x.name) === key(next.name))) throw new ValidationError('Someone on the team already has that name.', 'name');
      }
      if (role !== undefined) next.role = v.oneOf(role, ROLES, 'role');
      if (active !== undefined) next.active = v.bool(active);
      const losingOwner = m.role === 'owner' && m.active && (next.role !== 'owner' || !next.active);
      if (losingOwner && activeOwners().length <= 1) throw new ValidationError('The store needs at least one owner who can sign in.', 'role');
      if (pin !== undefined && pin !== '') {
        const p = checkPin(pin, next.role);
        await unique(p, id);
        next.pinHash = await hashPassword(p);
      }
      Object.assign(m, next);
      return m;
    },

    remove(id) {
      const m = find(id);
      if (!m) return null;
      if (m.role === 'owner' && m.active && activeOwners().length <= 1) throw new ValidationError('You cannot remove the only owner.', 'role');
      db.team = db.team.filter((x) => x.id !== id);
      return m;
    },

    // Returns the member whose code this is, or throws a friendly error.
    async signIn(pin) {
      const code = String(pin ?? '').trim();
      let m = null;
      if (/^\d{4,8}$/.test(code)) m = await whoHas(code);
      else await hashPassword('timing-equaliser');
      if (!m || !m.active) throw Object.assign(new Error("That code didn't work. Check it and try again."), { status: 401 });
      m.lastLogin = now();
      return m;
    },

    // True when this is the member's current code.
    checkCode: async (m, pin) => !!m && verifyPassword(String(pin ?? '').trim(), m.pinHash),

    log(member, what) {
      db.activity.push({ at: now(), who: member ? member.name : 'System', role: member ? member.role : 'system', what: String(what).slice(0, 200) });
      if (db.activity.length > ACTIVITY_KEEP) db.activity.splice(0, db.activity.length - ACTIVITY_KEEP);
    },

    activity: (limit = 100) => db.activity.slice(-limit).reverse(),
  };
}

module.exports = { createTeam, checkPin, ROLES };
