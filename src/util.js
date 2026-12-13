'use strict';
// Shared request-validation helpers.

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'catering'];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = (what = 'Not found') => new HttpError(404, what);

/** Trimmed string field with a max length; required unless opts.optional. */
function str(value, field, { max = 200, optional = false } = {}) {
  const v = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  if (!v && !optional) throw bad(`${field} is required.`);
  if (v.length > max) throw bad(`${field} must be at most ${max} characters.`);
  return v;
}
function mealType(value, fallback = 'lunch') {
  const v = value == null || value === '' ? fallback : String(value).toLowerCase();
  if (!MEAL_TYPES.includes(v)) throw bad(`Meal type must be one of: ${MEAL_TYPES.join(', ')}.`);
  return v;
}
/** Which meals a restaurant serves, stored as a comma list in MEAL_TYPES order. */
function meals(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  const set = new Set(list.map((m) => String(m).trim().toLowerCase()).filter(Boolean));
  for (const m of set) if (!MEAL_TYPES.includes(m)) throw bad(`Meal type must be one of: ${MEAL_TYPES.join(', ')}.`);
  if (!set.size) throw bad('Pick at least one meal this place serves.');
  return MEAL_TYPES.filter((m) => set.has(m)).join(',');
}
function id(value, field = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw bad(`Invalid ${field}.`);
  return n;
}
function isoDate(value) {
  if (value == null || value === '') return new Date().toISOString().slice(0, 10);
  const v = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw bad('Date must be YYYY-MM-DD.');
  return v;
}
function website(value) {
  const v = str(value, 'Website', { max: 300, optional: true });
  if (!v) return '';
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(withScheme);
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error();
    return u.toString();
  } catch {
    throw bad('Website must be a valid http(s) address.');
  }
}

const wrap = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out && typeof out.catch === 'function') out.catch(next);
  } catch (err) {
    next(err);
  }
};

/** Optional phone number. Returns '' or a normalized +E.164 string (US numbers get +1). */
function phone(value) {
  const raw = str(value, 'Phone', { max: 30, optional: true });
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  let out;
  if (raw.trim().startsWith('+')) out = `+${digits}`;
  else if (digits.length === 10) out = `+1${digits}`;
  else if (digits.length === 11 && digits.startsWith('1')) out = `+${digits}`;
  else out = `+${digits}`;
  if (!/^\+[1-9]\d{9,14}$/.test(out)) throw bad('Please enter a valid phone number, or leave it blank.');
  return out;
}

function email(value, { optional = false, field = 'Email' } = {}) {
  const v = str(value, field, { max: 200, optional }).toLowerCase();
  if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw bad('Please enter a valid email.');
  return v;
}

module.exports = { MEAL_TYPES, HttpError, bad, notFound, str, mealType, meals, id, isoDate, website, wrap, phone, email };
