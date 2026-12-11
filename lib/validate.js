'use strict';
// Input validation. Every value from a request goes through one of these
// before it is stored; objects are rebuilt field by field, never merged.

class ValidationError extends Error {
  constructor(message, field) {
    super(message);
    this.status = 400;
    this.field = field;
  }
}

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;

function label(field) {
  return String(field || 'Value').replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

function text(value, { field, max = 200, min = 0, required = false, multiline = false } = {}) {
  if (value == null) value = '';
  if (typeof value !== 'string' && typeof value !== 'number') throw new ValidationError(`${label(field)} is invalid.`, field);
  let s = String(value).normalize('NFC').replace(CONTROL, '');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n') : s.replace(/\s+/g, ' ');
  s = s.trim();
  if (required && !s) throw new ValidationError(`${label(field)} is required.`, field);
  if (s.length > max) throw new ValidationError(`${label(field)} must be ${max} characters or fewer.`, field);
  if (s && s.length < min) throw new ValidationError(`${label(field)} must be at least ${min} characters.`, field);
  return s;
}

function email(value, field = 'email') {
  const s = text(value, { field, max: 254, required: true }).toLowerCase();
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(s)) throw new ValidationError('Enter a valid email address.', field);
  return s;
}

function phone(value, field = 'phone') {
  const s = text(value, { field, max: 30, required: true });
  const digits = s.replace(/\D/g, '');
  if (!/^[0-9+().\-\s]+$/.test(s) || digits.length < 7 || digits.length > 15) {
    throw new ValidationError('Enter a valid phone number.', field);
  }
  return s;
}

function int(value, { field, min = 0, max = 1e9 } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) throw new ValidationError(`${label(field)} must be a whole number from ${min} to ${max}.`, field);
  return n;
}

// Dollars in ("12", 12.5, "12.50") → integer cents out.
function cents(value, { field, min = 0, max = 1000000 } = {}) {
  const n = typeof value === 'string' ? Number(value.replace(/[$,\s]/g, '')) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new ValidationError(`${label(field)} must be a dollar amount.`, field);
  const c = Math.round(n * 100);
  if (c < min || c > max) throw new ValidationError(`${label(field)} must be between $${(min / 100).toFixed(2)} and $${(max / 100).toFixed(2)}.`, field);
  return c;
}

function bool(value) {
  return value === true;
}

function slug(value, field = 'id') {
  const s = text(value, { field, max: 40, required: true }).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(s)) throw new ValidationError(`${label(field)} may only use lowercase letters, numbers and dashes.`, field);
  return s;
}

function oneOf(value, options, field) {
  if (!options.includes(value)) throw new ValidationError(`${label(field)} is invalid.`, field);
  return value;
}

function array(value, { field, max = 100 } = {}) {
  if (!Array.isArray(value)) throw new ValidationError(`${label(field)} must be a list.`, field);
  if (value.length > max) throw new ValidationError(`${label(field)} can have at most ${max} entries.`, field);
  return value;
}

function object(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError(`${label(field)} is invalid.`, field);
  return value;
}

function date(value, field) {
  const s = text(value, { field, max: 10 });
  if (!s) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) throw new ValidationError(`${label(field)} must be a date.`, field);
  return s;
}

function hex(value, field = 'color') {
  const s = text(value, { field, max: 7 });
  if (!s) return null;
  if (!/^#[0-9a-f]{6}$/i.test(s)) throw new ValidationError(`${label(field)} must look like #c8102e.`, field);
  return s.toLowerCase();
}

module.exports = { ValidationError, text, email, phone, int, cents, bool, slug, oneOf, array, object, date, hex };
