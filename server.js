'use strict';
// OHS Store: storefront + team dashboard in one
// zero-dependency Node.js server. Run with:  node server.js
// Settings come from environment variables; see README.md.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const v = require('./lib/validate');
const { ValidationError } = v;
const { Store } = require('./lib/store');
const { randomPin, Sessions, RateLimiter, safeEqual } = require('./lib/security');
const { createTeam } = require('./lib/team');
const ai = require('./lib/ai');
const { decodeImage, TYPES } = require('./lib/images');
const { publicCatalog, priceCart, sections, REQUEST_CATEGORIES } = require('./lib/catalog');

const ROOT = __dirname;
const config = {
  port: Number(process.env.PORT) || 8740,
  host: process.env.HOST || '127.0.0.1',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
  trustProxy: process.env.TRUST_PROXY === '1',
  cookieSecure: process.env.COOKIE_SECURE === '1',
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
};
const PUBLIC_DIR = path.join(ROOT, 'public');
const MEDIA_DIR = path.join(config.dataDir, 'media'); // owner uploads shown on the site
const PRIVATE_DIR = path.join(config.dataDir, 'uploads'); // customer reference images, dashboard only
const OUTBOX = path.join(config.dataDir, 'outbox.log');
const FIRST_PIN_FILE = path.join(config.dataDir, 'FIRST-LOGIN-PIN.txt');
const OLD_PW_FILE = path.join(config.dataDir, 'FIRST-LOGIN-PASSWORD.txt');

const store = new Store(config.dataDir);
const db = store.load();
const team = createTeam(db);
if (!db.ai || typeof db.ai !== 'object') db.ai = {};
db.ai = {
  provider: 'auto', geminiKey: '', claudeKey: '', starterUsed: 0,
  claudeLimit: 3, // Claude answers this many messages, then Sam moves on (0 = no limit)
  claudeUsed: 0,
  students: 'smart', // smart | offline | off: what Sam is for students
  personality: 'friendly', // friendly | short | fun
  notes: '', // the owner's own instructions for Sam
  usage: { claude: 0, gemini: 0, month: '', claudeMonth: 0, geminiMonth: 0 },
  ...db.ai,
};

// A "starter" Claude key can ship in sam-starter-key.txt next to server.js.
// It gives the owner's first few Sam messages to Claude (default 3), then
// Sam moves on to the free Google key (if set) or offline mode.
const STARTER_FILE = process.env.OHS_STARTER_FILE || path.join(ROOT, 'sam-starter-key.txt');
function starterKey() {
  try {
    const text = fs.readFileSync(STARTER_FILE, 'utf8');
    const key = (text.match(/^\s*(sk-ant-[A-Za-z0-9_-]{20,})\s*$/m) || [])[1] || '';
    const limit = Number((text.match(/^\s*prompts\s*[:=]\s*(\d{1,3})\s*$/mi) || [])[1] || 3);
    return key ? { key, limit } : null;
  } catch {
    return null;
  }
}
fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(PRIVATE_DIR, { recursive: true });

const sessions = new Sessions();
const limits = {
  loginIp: new RateLimiter({ limit: 10, windowMs: 15 * 60e3 }),
  loginAll: new RateLimiter({ limit: 60, windowMs: 15 * 60e3 }),
  sam: new RateLimiter({ limit: 40, windowMs: 15 * 60e3 }),
  orders: new RateLimiter({ limit: 10, windowMs: 10 * 60e3 }),
  requests: new RateLimiter({ limit: 6, windowMs: 10 * 60e3 }),
  track: new RateLimiter({ limit: 30, windowMs: 10 * 60e3 }),
  api: new RateLimiter({ limit: 600, windowMs: 60e3 }),
};

const STATUS = {
  received: 'Received',
  approved: 'Approved',
  in_production: 'In production',
  ready: 'Ready for pickup',
  completed: 'Picked up',
  cancelled: 'Cancelled',
};
const REQUEST_STATUS = { new: 'Submitted', quoted: 'Quote ready', accepted: 'Quote accepted', declined: 'Declined', closed: 'Closed' };

const now = () => new Date().toISOString();
function newId(prefix) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols: no modulo bias
  let id;
  do {
    id = prefix + '-' + Array.from(crypto.randomBytes(7), (b) => alphabet[b % 32]).join('');
  } while (db.orders.some((o) => o.id === id) || db.requests.some((r) => r.id === id));
  return id;
}

// ---------------------------------------------------------------- HTTP --

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "font-src 'self'",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'",
].join('; ');

function isSecure(req) {
  return config.cookieSecure || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https');
}

function baseHeaders(req, extra = {}) {
  const h = {
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN', // the site editor previews the store in a frame
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    ...extra,
  };
  if (isSecure(req)) h['Strict-Transport-Security'] = 'max-age=31536000';
  return h;
}

function send(req, res, status, body, headers = {}) {
  res.writeHead(status, baseHeaders(req, headers));
  res.end(body);
}

function json(req, res, status, data, headers = {}) {
  send(req, res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
}

function clientIp(req) {
  if (config.trustProxy && req.headers['x-forwarded-for']) {
    const parts = String(req.headers['x-forwarded-for']).split(',');
    return parts[parts.length - 1].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > maxBytes) return reject(new HttpError(413, 'That upload is too large.'));
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new HttpError(413, 'That upload is too large.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req, maxBytes = 64 * 1024) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Expected JSON.');
  const buf = await readBody(req, maxBytes);
  try {
    return JSON.parse(buf.toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Malformed request.');
  }
}

// Every state-changing request must come from this site's own pages.
function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) throw new HttpError(403, 'Missing Origin header.');
  const proto = isSecure(req) ? 'https' : 'http';
  const ok = origin === `${proto}://${req.headers.host}` || config.allowedOrigins.includes(origin);
  if (!ok) throw new HttpError(403, 'Cross-site request refused.');
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const COOKIE = 'ohs_admin';
function sessionCookie(req, token, maxAge) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isSecure(req) ? '; Secure' : ''}`;
}

function notify(to, subject, body) {
  // No mail server is configured yet, so messages are written to
  // data/outbox.log. README.md explains how to connect real email.
  const line = `---- ${now()}\nTo: ${to}\nSubject: ${subject}\n\n${body}\n`;
  fs.appendFile(OUTBOX, line, () => {});
}

// ------------------------------------------------------------- static --

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};

function serveFile(req, res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(req, res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const modified = st.mtime.toUTCString();
    if (req.headers['if-modified-since'] === modified) {
      res.writeHead(304, baseHeaders(req, { 'Cache-Control': cache, 'Last-Modified': modified }));
      return res.end();
    }
    res.writeHead(200, baseHeaders(req, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': cache, 'Last-Modified': modified }));
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

function serveStatic(req, res, pathname) {
  let rel = pathname;
  if (rel === '/' || rel === '') rel = '/index.html';
  if (rel === '/admin' || rel === '/admin/') rel = '/admin/index.html';
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return send(req, res, 400, 'Bad request');
  }
  if (decoded.includes('\0')) return send(req, res, 400, 'Bad request');
  const file = path.normalize(path.join(PUBLIC_DIR, decoded));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(req, res, 404, 'Not found');
  // Pages, scripts and styles are re-checked on every load so edits show up
  // at once; images are cached for an hour.
  const cache = /\.(png|jpe?g|webp|ico|woff2)$/i.test(file) ? 'public, max-age=86400' : 'no-cache';
  serveFile(req, res, file, cache);
}

// --------------------------------------------------------- views/state --

function orderView(o, { admin = false } = {}) {
  const view = {
    id: o.id, createdAt: o.createdAt, status: o.status, statusLabel: STATUS[o.status], review: o.review,
    items: o.items, subtotal: o.subtotal, adjustment: o.adjustment, adjustmentNote: o.adjustmentNote, total: o.total,
    paid: o.paid, publicNote: o.publicNote, notes: o.notes, requestId: o.requestId || null,
    history: o.history.map((h) => ({ at: h.at, status: h.status, label: STATUS[h.status], note: h.note || '' })),
    customer: { name: o.customer.name },
  };
  if (admin) Object.assign(view, { customer: o.customer, reviewReasons: o.reviewReasons, adminNote: o.adminNote, anonymized: !!o.anonymized });
  return view;
}

function requestView(r, { admin = false } = {}) {
  const view = {
    id: r.id, kind: r.kind, createdAt: r.createdAt, status: r.status, statusLabel: REQUEST_STATUS[r.status],
    title: r.title, category: r.category || 'other', description: r.description, productName: r.productName, quantity: r.quantity, neededBy: r.neededBy,
    quote: r.quote, declineNote: r.declineNote || '', orderId: r.orderId || null, imageCount: r.images.length, customer: { name: r.customer.name },
  };
  if (admin) Object.assign(view, { customer: r.customer, adminNote: r.adminNote, history: r.history, images: r.images.map((im, i) => ({ index: i, type: im.type, size: im.size, width: im.width, height: im.height })), anonymized: !!r.anonymized });
  return view;
}

function setStatus(o, status, note) {
  if (o.status === status) return;
  o.status = status;
  o.history.push({ at: now(), status, note: note || '' });
}

function analytics() {
  const live = db.orders.filter((o) => o.status !== 'cancelled');
  const revenue = live.reduce((s, o) => s + o.total, 0);
  const units = live.reduce((s, o) => s + o.items.reduce((n, i) => n + i.qty, 0), 0);
  const tally = (fn) => {
    const m = new Map();
    for (const o of live) for (const i of o.items) for (const [k, n] of fn(i)) m.set(k, (m.get(k) || 0) + n);
    return [...m].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  };
  const days = [];
  const today = new Date();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    days.push({ date: d.toISOString().slice(0, 10), revenue: 0, orders: 0 });
  }
  const byDay = new Map(days.map((d) => [d.date, d]));
  for (const o of live) {
    const d = byDay.get(o.createdAt.slice(0, 10));
    if (d) { d.revenue += o.total; d.orders++; }
  }
  const statusCounts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, db.orders.filter((o) => o.status === k).length]));
  return {
    totals: {
      orders: db.orders.length,
      openOrders: db.orders.filter((o) => !['completed', 'cancelled'].includes(o.status)).length,
      revenue, units,
      paidRevenue: live.filter((o) => o.paid).reduce((s, o) => s + o.total, 0),
      averageOrder: live.length ? Math.round(revenue / live.length) : 0,
      pendingApprovals: db.orders.filter((o) => o.review === 'pending' && o.status !== 'cancelled').length + db.requests.filter((r) => r.status === 'new').length,
      requests: db.requests.length,
    },
    statusCounts,
    days,
    topProducts: tally((i) => [[i.holidayName || i.productName, i.qty]]).slice(0, 8),
    topDesigns: tally((i) => [i.front, i.back].filter((d) => d && d.id).map((d) => [d.name, i.qty])).slice(0, 8),
    topSizes: tally((i) => (i.merch || i.custom || i.size === '-' ? [] : [[i.size, i.qty]])),
    recent: db.orders.slice(-6).reverse().map((o) => ({ id: o.id, name: o.customer.name, total: o.total, status: o.status, statusLabel: STATUS[o.status], createdAt: o.createdAt })),
  };
}

function csvCell(value) {
  let s = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function ordersCsv() {
  const rows = [['Order', 'Date', 'Status', 'Paid', 'Name', 'Email', 'Phone', 'Item', 'Size', 'Color', 'Print', 'Front design', 'Back design', 'Qty', 'Unit price', 'Line total', 'Order total', 'Notes']];
  const design = (d) => (d ? d.name || `Other: ${d.other}` : '');
  for (const o of db.orders) {
    for (const i of o.items) {
      rows.push([o.id, o.createdAt, STATUS[o.status], o.paid ? 'yes' : 'no', o.customer.name, o.customer.email, o.customer.phone,
        i.holidayName || i.productName, i.size, i.colorNote ? `${i.colorName} (${i.colorNote})` : i.colorName, i.printName,
        design(i.front), design(i.back), i.qty, (i.unitPrice / 100).toFixed(2), (i.lineTotal / 100).toFixed(2), (o.total / 100).toFixed(2), [o.notes, i.note].filter(Boolean).join(' | ')]);
    }
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

function findOrderForCustomer(id, email) {
  const o = db.orders.find((x) => x.id === id);
  return o && !o.anonymized && safeEqual(o.customer.email, email) ? o : null;
}
function findRequestForCustomer(id, email) {
  const r = db.requests.find((x) => x.id === id);
  return r && !r.anonymized && safeEqual(r.customer.email, email) ? r : null;
}

function customerFields(body) {
  return {
    name: v.text(body.name, { field: 'name', max: 80, required: true, min: 2 }),
    email: v.email(body.email),
    phone: v.phone(body.phone),
  };
}

function removeFile(file) {
  fs.rm(file, { force: true }, () => {});
}

// ----------------------------------------------------------- routes --

const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, pattern, handler, ...opts });

// Public storefront API

route('GET', /^\/api\/catalog$/, (ctx) => ctx.json(200, publicCatalog(db)));

route('POST', /^\/api\/quote$/, async (ctx) => {
  const body = await readJson(ctx.req);
  const cart = priceCart(db, body.items);
  ctx.json(200, { items: cart.items, subtotal: cart.subtotal, total: cart.subtotal, needsReview: cart.reasons.length > 0 });
});

route('POST', /^\/api\/orders$/, async (ctx) => {
  ctx.limit(limits.orders, 'Too many orders from this connection. Please wait a few minutes.');
  const body = await readJson(ctx.req);
  if (body.website) throw new HttpError(400, 'Request refused.'); // honeypot field real people never see
  if (!db.settings.open) throw new HttpError(409, db.settings.closedMessage || 'The store is closed.');
  const customer = customerFields(body);
  const notes = v.text(body.notes, { field: 'notes', max: 1000, multiline: true });
  const cart = priceCart(db, body.items);
  const order = {
    id: newId('OHS'), createdAt: now(), status: 'received', customer, items: cart.items, notes,
    subtotal: cart.subtotal, adjustment: 0, adjustmentNote: '', total: cart.subtotal, paid: false,
    review: cart.reasons.length ? 'pending' : 'none', reviewReasons: cart.reasons,
    publicNote: '', adminNote: '', history: [{ at: now(), status: 'received', note: '' }],
  };
  db.orders.push(order);
  store.save();
  notify(customer.email, `We got your order ${order.id}`, `Hi ${customer.name},\n\nThanks for ordering from the ${db.settings.storeName}. Your order number is ${order.id}. Track it any time with this number and your email.\n\nTotal: $${(order.total / 100).toFixed(2)}`);
  if (db.settings.contactEmail) notify(db.settings.contactEmail, `New order ${order.id}`, `${customer.name} placed an order for $${(order.total / 100).toFixed(2)}.`);
  ctx.json(201, orderView(order));
});

route('POST', /^\/api\/requests$/, async (ctx) => {
  ctx.limit(limits.requests, 'Too many requests from this connection. Please wait a few minutes.');
  const body = await readJson(ctx.req, 22 * 1024 * 1024);
  if (body.website) throw new HttpError(400, 'Request refused.');
  const kind = v.oneOf(body.kind, ['design', 'accessory'], 'kind');
  if (kind === 'design' && !db.settings.designRequestsEnabled) throw new HttpError(409, 'Custom design requests are paused right now.');
  if (kind === 'accessory' && !db.settings.accessoriesEnabled) throw new HttpError(409, 'Accessory requests are paused right now.');
  if (!db.settings.open) throw new HttpError(409, db.settings.closedMessage || 'The store is closed.');
  const customer = customerFields(body);
  const product = body.productId ? db.products.find((p) => p.id === body.productId && p.active) : null;
  const images = v.array(body.images || [], { field: 'images', max: 3 }).map((data) => decodeImage(data, { maxBytes: 5 * 1024 * 1024 }));
  const request = {
    id: newId('REQ'), kind, category: v.oneOf(body.category || 'other', REQUEST_CATEGORIES, 'category'), createdAt: now(), status: 'new', customer,
    title: v.text(body.title, { field: 'title', max: 100, required: true }),
    description: v.text(body.description, { field: 'description', max: 2000, required: true, multiline: true, min: 10 }),
    productName: product ? product.name : v.text(body.itemType, { field: 'itemType', max: 80 }),
    quantity: v.int(body.quantity ?? 1, { field: 'quantity', min: 1, max: 500 }),
    neededBy: v.date(body.neededBy, 'neededBy'),
    images: [], quote: null, adminNote: '', history: [{ at: now(), status: 'new' }],
  };
  for (const img of images) {
    const file = `${request.id}-${crypto.randomBytes(6).toString('hex')}.${img.ext}`;
    fs.writeFileSync(path.join(PRIVATE_DIR, file), img.buf, { mode: 0o600 });
    request.images.push({ file, type: img.type, size: img.buf.length, width: img.width, height: img.height });
  }
  db.requests.push(request);
  store.save();
  notify(customer.email, `We got your request ${request.id}`, `Hi ${customer.name},\n\nThanks! We'll review "${request.title}" and send a quote. Track it with ${request.id} and your email.`);
  ctx.json(201, requestView(request));
});

route('POST', /^\/api\/track$/, async (ctx) => {
  ctx.limit(limits.track, 'Too many lookups. Please wait a few minutes.');
  const body = await readJson(ctx.req);
  const id = v.text(body.number, { field: 'orderNumber', max: 20, required: true }).toUpperCase().replace(/\s+/g, '');
  const email = v.email(body.email);
  const order = findOrderForCustomer(id, email);
  if (order) return ctx.json(200, { type: 'order', order: orderView(order) });
  const request = findRequestForCustomer(id, email);
  if (request) return ctx.json(200, { type: 'request', request: requestView(request) });
  throw new HttpError(404, 'We could not find an order with that number and email. Check both and try again.');
});

route('POST', /^\/api\/requests\/([A-Z0-9-]{5,20})\/accept$/, async (ctx, m) => {
  ctx.limit(limits.track, 'Too many attempts. Please wait a few minutes.');
  const body = await readJson(ctx.req);
  const r = findRequestForCustomer(m[1], v.email(body.email));
  if (!r) throw new HttpError(404, 'Request not found.');
  if (r.status !== 'quoted' || !r.quote) throw new HttpError(409, 'This request does not have a quote to accept.');
  const item = {
    productId: null, productName: `Custom: ${r.title}`, shape: 'tee', custom: true, holidayItemId: null, holidayName: null,
    size: '-', colorId: null, colorName: '-', colorHex: null, colorNote: '', printId: null, printName: 'Custom design', printFront: null, printBack: false,
    front: null, back: null, qty: 1, unitPrice: r.quote.price, lineTotal: r.quote.price, note: r.quote.note || '',
  };
  const order = {
    id: newId('OHS'), createdAt: now(), status: 'approved', customer: { ...r.customer }, items: [item], notes: `Accepted quote for ${r.id}`,
    subtotal: item.lineTotal, adjustment: 0, adjustmentNote: '', total: item.lineTotal, paid: false, review: 'approved', reviewReasons: [],
    publicNote: '', adminNote: '', requestId: r.id, history: [{ at: now(), status: 'approved', note: 'Quote accepted' }],
  };
  db.orders.push(order);
  r.status = 'accepted';
  r.orderId = order.id;
  r.history.push({ at: now(), status: 'accepted' });
  store.save();
  if (db.settings.contactEmail) notify(db.settings.contactEmail, `Quote accepted: ${r.id}`, `${r.customer.name} accepted the $${(r.quote.price / 100).toFixed(2)} quote. Order ${order.id}.`);
  ctx.json(201, { order: orderView(order), request: requestView(r) });
});

// Owner dashboard API

const SECTION_NAMES = {
  settings: 'store settings', announcements: 'announcements', products: 'products', sizes: 'sizes', colors: 'colors',
  prints: 'print sizes', designs: 'designs', holiday: 'the holiday collection', site: 'the website (site editor)',
};

const memberView = (m) => ({ id: m.id, name: m.name, role: m.role });

route('GET', /^\/api\/admin\/session$/, (ctx) => {
  const s = ctx.session();
  const m = s && team.get(s.memberId);
  if (m && m.active) return ctx.json(200, { authenticated: true, csrf: s.csrf, member: memberView(m) });
  // A brand-new store has no owner yet: the first person on this computer picks the code.
  ctx.json(200, { authenticated: false, setup: team.isEmpty() ? (isLocal(ctx.req) ? 'here' : 'elsewhere') : false });
});

function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

// First start: the owner picks their own code on this computer.
route('POST', /^\/api\/admin\/setup$/, async (ctx) => {
  if (!team.isEmpty()) throw new HttpError(409, 'The store is already set up. Sign in with your code.');
  if (!isLocal(ctx.req)) throw new HttpError(403, 'Set up the store on the computer it runs on.');
  const body = await readJson(ctx.req);
  const m = await team.add({ name: typeof body.name === 'string' && body.name.trim() ? body.name : 'Mr. Setzer', pin: body.pin, role: 'owner' });
  m.lastLogin = now();
  team.log(m, 'Set up the store');
  store.save();
  const { token, session } = sessions.create({ memberId: m.id });
  ctx.json(200, { authenticated: true, csrf: session.csrf, member: memberView(m) }, { 'Set-Cookie': sessionCookie(ctx.req, token, 12 * 3600) });
});

route('POST', /^\/api\/admin\/login$/, async (ctx) => {
  const ip = ctx.ip;
  for (const [lim, key] of [[limits.loginIp, ip], [limits.loginAll, 'all']]) {
    const c = lim.check(key);
    if (!c.ok) throw new HttpError(429, `Too many sign-in attempts from this computer. Try again in ${Math.ceil(c.retryAfter / 60)} minutes.`, { retryAfter: c.retryAfter });
  }
  const body = await readJson(ctx.req);
  let m;
  try {
    m = await team.signIn(typeof body.pin === 'string' || typeof body.pin === 'number' ? String(body.pin).slice(0, 12) : '');
  } catch (e) {
    limits.loginIp.hit(ip);
    limits.loginAll.hit('all');
    throw new HttpError(e.status || 401, e.message);
  }
  limits.loginIp.reset(ip);
  team.log(m, 'Signed in');
  store.save();
  const { token, session } = sessions.create({ memberId: m.id });
  ctx.json(200, { authenticated: true, csrf: session.csrf, member: memberView(m) }, { 'Set-Cookie': sessionCookie(ctx.req, token, 12 * 3600) });
});

route('POST', /^\/api\/admin\/logout$/, (ctx) => {
  sessions.destroy(ctx.cookie);
  ctx.json(200, { ok: true }, { 'Set-Cookie': sessionCookie(ctx.req, '', 0) });
}, { admin: true });

// Anyone on the team can change their own PIN.
route('POST', /^\/api\/admin\/me\/pin$/, async (ctx) => {
  const body = await readJson(ctx.req);
  const me = ctx.member;
  if (!(await team.checkCode(me, body.current))) throw new HttpError(400, 'Your current code is not correct.');
  await team.update(me.id, { pin: body.next });
  store.save();
  sessions.destroyWhere((x) => x.memberId === me.id && x !== ctx.session());
  ctx.json(200, { ok: true });
}, { admin: true, log: () => 'Changed their own code' });

// Team management: owner only.
route('GET', /^\/api\/admin\/team$/, (ctx) => ctx.json(200, team.list()), { admin: true, owner: true });

route('POST', /^\/api\/admin\/team$/, async (ctx) => {
  const body = await readJson(ctx.req);
  const m = await team.add(body);
  store.save();
  ctx.logNote = `Added ${m.name} to the team (${m.role})`;
  ctx.json(201, team.publicMember(m));
}, { admin: true, owner: true, log: (_, ctx) => ctx.logNote });

route('PATCH', /^\/api\/admin\/team\/([0-9a-f]{12})$/, async (ctx, mt) => {
  const body = await readJson(ctx.req);
  const before = team.get(mt[1]);
  const m = await team.update(mt[1], { name: body.name, pin: body.pin, role: body.role, active: body.active });
  store.save();
  // A new PIN, a role change or switching someone off signs them out.
  if (body.pin || body.role !== undefined || body.active === false) sessions.destroyWhere((x) => x.memberId === m.id && x !== ctx.session());
  const changes = [body.pin ? 'new code' : '', body.role !== undefined ? `role ${m.role}` : '', body.active !== undefined ? (m.active ? 'switched on' : 'switched off') : '', body.name !== undefined && before ? 'renamed' : ''].filter(Boolean);
  ctx.logNote = `Updated ${m.name}${changes.length ? `: ${changes.join(', ')}` : ''}`;
  ctx.json(200, team.publicMember(m));
}, { admin: true, owner: true, log: (_, ctx) => ctx.logNote });

route('DELETE', /^\/api\/admin\/team\/([0-9a-f]{12})$/, (ctx, mt) => {
  if (mt[1] === ctx.member.id) throw new HttpError(400, "You can't remove yourself.");
  const m = team.remove(mt[1]);
  if (!m) throw new HttpError(404, 'That team member no longer exists.');
  sessions.destroyWhere((x) => x.memberId === m.id);
  store.save();
  ctx.logNote = `Removed ${m.name} from the team`;
  ctx.json(200, { ok: true });
}, { admin: true, owner: true, log: (_, ctx) => ctx.logNote });

// ---- Cyclone Sam smart mode ------------------------------------------

// Which brain answers this person right now.
function samBrain(member) {
  const st = starterKey();
  const starterLeft = st ? Math.max(0, st.limit - (db.ai.starterUsed || 0)) : 0;
  const claudeLeft = db.ai.claudeLimit > 0 ? Math.max(0, db.ai.claudeLimit - (db.ai.claudeUsed || 0)) : null; // null = no limit
  const base = { starterLeft, claudeLeft, enabled: true };
  const p = db.ai.provider || 'auto';
  if (member.role !== 'owner' && db.ai.students === 'off') return { ...base, mode: 'offline', enabled: false };
  if (p === 'offline' || (member.role !== 'owner' && db.ai.students === 'offline')) return { ...base, mode: 'offline' };
  if (member.role === 'owner' && starterLeft > 0 && p !== 'gemini') return { ...base, mode: 'claude-starter', provider: 'claude', key: st.key };
  if (db.ai.claudeKey && claudeLeft !== 0 && (p === 'auto' || p === 'claude')) return { ...base, mode: 'claude', provider: 'claude', key: db.ai.claudeKey };
  if (db.ai.geminiKey && (p === 'auto' || p === 'gemini')) return { ...base, mode: 'gemini', provider: 'gemini', key: db.ai.geminiKey };
  return { ...base, mode: 'offline' };
}
const brainView = (b) => ({ mode: b.mode, starterLeft: b.starterLeft, claudeLeft: b.claudeLeft, enabled: b.enabled });
function countUse(provider) {
  const u = db.ai.usage;
  const month = new Date().toISOString().slice(0, 7);
  if (u.month !== month) Object.assign(u, { month, claudeMonth: 0, geminiMonth: 0 });
  u[provider] = (u[provider] || 0) + 1;
  u[`${provider}Month`] = (u[`${provider}Month`] || 0) + 1;
}
const samStyle = () => ({ personality: db.ai.personality, notes: db.ai.notes });

const dollars = (c) => (c == null ? null : c / 100);
// The store as the AI sees it: editable sections in the same format the
// dashboard saves (prices in dollars), plus order facts without any
// customer details.
function samSnapshot(member) {
  const a = analytics();
  return {
    you_are_talking_to: { name: member.name, role: member.role === 'owner' ? 'owner' : 'student team member' },
    editable: {
      settings: db.settings,
      announcements: db.announcements,
      products: db.products.map((x) => ({ ...x, price: dollars(x.price), photo: undefined })),
      sizes: db.sizes.map((x) => ({ ...x, upcharge: dollars(x.upcharge) })),
      colors: db.colors,
      prints: db.prints.map((x) => ({ ...x, price: dollars(x.price) })),
      designs: db.designs.map(({ id, name, front, back, active, group, note }) => ({ id, name, front, back, active, group, note })),
      holiday: { ...db.holiday, items: db.holiday.items.map((x) => ({ ...x, price: x.price == null ? null : dollars(x.price), photo: undefined })) },
      site: { hero: db.site.hero, blocks: db.site.blocks, featured: db.site.featured },
    },
    totals: { ...a.totals, revenue: dollars(a.totals.revenue), paidRevenue: dollars(a.totals.paidRevenue), averageOrder: dollars(a.totals.averageOrder) },
    status_counts: a.statusCounts,
    top_products: a.topProducts, top_designs: a.topDesigns, top_sizes: a.topSizes,
    revenue_last_30_days: a.days.map((d) => ({ date: d.date, dollars: dollars(d.revenue), orders: d.orders })),
    recent_orders: db.orders.slice(-40).reverse().map((o) => ({
      id: o.id, placed: o.createdAt, status: o.status, paid: !!o.paid, total: dollars(o.total), needs_approval: o.review === 'pending',
      items: o.items.map((i) => `${i.qty} × ${i.holidayName || i.productName}${i.size ? ` ${i.size}` : ''}${i.colorName ? ` ${i.colorName}` : ''}${i.front ? `, front ${i.front.name || 'custom'}` : ''}${i.back ? `, back ${i.back.name || 'custom'}` : ''}`).join('; '),
    })),
    open_requests: db.requests.filter((r) => ['new', 'quoted'].includes(r.status)).map((r) => ({ id: r.id, status: r.status, category: r.category })),
  };
}

const AI_SECTIONS = ['settings', 'announcements', 'products', 'sizes', 'colors', 'prints', 'designs', 'holiday', 'site'];

route('GET', /^\/api\/admin\/sam$/, (ctx) => ctx.json(200, brainView(samBrain(ctx.member))), { admin: true });

route('POST', /^\/api\/admin\/sam$/, async (ctx) => {
  const c = limits.sam.hit(ctx.member.id);
  if (!c.ok) throw new HttpError(429, 'Sam needs a short break. Try again in a few minutes.');
  const body = await readJson(ctx.req, 3 * 1024 * 1024);
  const msgs = v.array(body.messages, { field: 'messages', max: 16 }).map((m) => ({
    role: m && m.role === 'assistant' ? 'assistant' : 'user',
    text: v.text(m && m.text, { field: 'message', max: 2000, multiline: true }) || '…',
  }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') throw new ValidationError('Type a message for Sam.', 'message');
  // An attached picture (already shrunk by the page) goes with the latest message.
  if (body.image) {
    const img = decodeImage(body.image, { maxBytes: 2 * 1024 * 1024, field: 'image' });
    const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[img.ext];
    msgs[msgs.length - 1].image = { type, data: img.buf.toString('base64') };
  }
  const brain = samBrain(ctx.member);
  if (brain.mode === 'offline') return ctx.json(200, brainView(brain));
  let out;
  try {
    out = await ai.ask(brain, samSnapshot(ctx.member), msgs, samStyle());
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new HttpError(504, 'Sam took too long to think. Try a shorter request.');
    if (e instanceof ai.AIError) throw new HttpError(e.status, e.message);
    throw new HttpError(502, 'Sam could not reach the AI. Check the internet connection.');
  }
  if (brain.mode === 'claude-starter') db.ai.starterUsed = (db.ai.starterUsed || 0) + 1;
  if (brain.mode === 'claude' && db.ai.claudeLimit > 0) db.ai.claudeUsed = (db.ai.claudeUsed || 0) + 1;
  countUse(brain.provider);
  store.save();
  // Check every proposed change now, so the person only sees ones that will work.
  const changes = [];
  const problems = [];
  for (const ch of out.changes.slice(0, 8)) {
    try {
      const value = JSON.parse(ch.value_json || 'null');
      if (ch.kind === 'order') {
        const o = db.orders.find((x) => x.id === String(ch.order_id || '').toUpperCase());
        if (!o) throw new Error(`there is no order ${ch.order_id}`);
        const patch = {};
        if (value && value.status !== undefined) patch.status = v.oneOf(value.status, Object.keys(STATUS), 'status');
        if (value && value.paid !== undefined) patch.paid = v.bool(value.paid);
        if (value && value.publicNote !== undefined) patch.publicNote = v.text(value.publicNote, { field: 'messageToCustomer', max: 500, multiline: true });
        if (value && value.statusNote !== undefined) patch.statusNote = v.text(value.statusNote, { field: 'statusNote', max: 300 });
        if (!Object.keys(patch).length) throw new Error('nothing to change');
        changes.push({ kind: 'order', orderId: o.id, summary: String(ch.summary).slice(0, 300), value: patch });
      } else {
        if (!AI_SECTIONS.includes(ch.section)) throw new Error(`"${ch.section}" can't be changed by Sam`);
        sections[ch.section](value, db); // validation only; nothing is saved
        changes.push({ kind: 'section', section: ch.section, summary: String(ch.summary).slice(0, 300), value });
      }
    } catch (e) {
      problems.push(`${ch.summary || 'A change'} (${e.message})`);
    }
  }
  // Check the picture plan the same way.
  let picture = null;
  const pic = out.picture || {};
  if (body.image && pic.action && pic.action !== 'none') {
    try {
      if (pic.action === 'new_design') {
        const name = v.text(pic.name, { field: 'designName', max: 60, required: true });
        picture = { action: 'new_design', name, front: !!pic.front, back: !!pic.back || !pic.front, group: ['classic', 'sports', 'holiday'].includes(pic.group) ? pic.group : 'classic' };
      } else {
        const list = pic.action === 'replace_design' ? db.designs : pic.action === 'product_photo' ? db.products : db.holiday.items;
        const item = list.find((x) => x.id === pic.target_id);
        if (!item) throw new Error(`couldn't find "${pic.target_id}"`);
        picture = { action: pic.action, targetId: item.id, name: item.name };
      }
    } catch (e) {
      problems.push(`What to do with the picture (${e.message})`);
    }
  }
  ctx.json(200, { ...brainView(samBrain(ctx.member)), say: out.say.slice(0, 4000), changes, problems, picture });
}, { admin: true });

// Sam's brain page: owner only. Keys are never sent back to the page.
const aiView = () => {
  const st = starterKey();
  const tail = (k) => (k ? `…${k.slice(-4)}` : '');
  const a = db.ai;
  return {
    provider: a.provider,
    gemini: { set: !!a.geminiKey, hint: tail(a.geminiKey) },
    claude: { set: !!a.claudeKey, hint: tail(a.claudeKey), limit: a.claudeLimit, used: a.claudeUsed || 0 },
    starter: { available: !!st, left: st ? Math.max(0, st.limit - (a.starterUsed || 0)) : 0, limit: st ? st.limit : 0 },
    students: a.students, personality: a.personality, notes: a.notes,
    usage: a.usage,
    now: brainView(samBrain({ role: 'owner' })).mode,
  };
};
route('GET', /^\/api\/admin\/ai$/, (ctx) => ctx.json(200, aiView()), { admin: true, owner: true });
route('PUT', /^\/api\/admin\/ai$/, async (ctx) => {
  const body = await readJson(ctx.req);
  const notes = [];
  const a = db.ai;
  if (body.provider !== undefined) {
    a.provider = v.oneOf(body.provider, ['auto', 'claude', 'gemini', 'offline'], 'provider');
    notes.push(`brain ${a.provider}`);
  }
  if (typeof body.geminiKey === 'string') {
    const k = body.geminiKey.trim();
    if (k && !/^[A-Za-z0-9_-]{30,60}$/.test(k)) throw new ValidationError("That doesn't look like a Google AI key. It usually starts with AIza.", 'geminiKey');
    a.geminiKey = k;
    notes.push(k ? 'saved a Google key' : 'removed the Google key');
  }
  if (typeof body.claudeKey === 'string') {
    const k = body.claudeKey.trim();
    if (k && !/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) throw new ValidationError("That doesn't look like a Claude key. It starts with sk-ant-.", 'claudeKey');
    a.claudeKey = k;
    a.claudeUsed = 0;
    notes.push(k ? 'saved a Claude key' : 'removed the Claude key');
  }
  if (body.claudeLimit !== undefined) {
    a.claudeLimit = v.int(body.claudeLimit, { field: 'claudeLimit', min: 0, max: 100000 });
    notes.push(a.claudeLimit ? `Claude limit ${a.claudeLimit} messages` : 'no Claude limit');
  }
  if (body.resetClaudeCount) {
    a.claudeUsed = 0;
    notes.push('reset the Claude count');
  }
  if (body.students !== undefined) {
    a.students = v.oneOf(body.students, ['smart', 'offline', 'off'], 'students');
    notes.push(`students: ${a.students}`);
  }
  if (body.personality !== undefined) {
    a.personality = v.oneOf(body.personality, ['friendly', 'short', 'fun'], 'personality');
    notes.push(`personality ${a.personality}`);
  }
  if (body.notes !== undefined) {
    a.notes = v.text(body.notes, { field: 'notes', max: 1500, multiline: true });
    notes.push('updated instructions');
  }
  store.save();
  ctx.logNote = `Changed Sam's brain (${notes.join(', ') || 'no change'})`;
  ctx.json(200, aiView());
}, { admin: true, owner: true, log: (_, ctx) => ctx.logNote });

// "Test it" button: one tiny message to check a key works. Not counted.
route('POST', /^\/api\/admin\/ai\/test$/, async (ctx) => {
  const body = await readJson(ctx.req);
  const provider = v.oneOf(body.provider, ['claude', 'gemini'], 'provider');
  const key = provider === 'claude' ? db.ai.claudeKey : db.ai.geminiKey;
  if (!key) throw new ValidationError(`Save a ${provider === 'claude' ? 'Claude' : 'Google'} key first.`, 'provider');
  const c = limits.sam.hit(ctx.member.id);
  if (!c.ok) throw new HttpError(429, 'Too many tests. Wait a few minutes.');
  try {
    const out = await ai.ask({ provider, key }, { note: 'This is a connection test.' }, [{ role: 'user', text: 'Connection test: reply with one short, friendly sentence saying you are ready to help the OHS Store. No changes.' }], samStyle());
    ctx.json(200, { ok: true, say: out.say.slice(0, 400) });
  } catch (e) {
    if (e instanceof ai.AIError) throw new HttpError(400, e.message);
    throw new HttpError(502, 'Could not reach the AI. Check the internet connection.');
  }
}, { admin: true, owner: true });

route('GET', /^\/api\/admin\/activity$/, (ctx) => ctx.json(200, team.activity(200)), { admin: true });

route('GET', /^\/api\/admin\/overview$/, (ctx) => ctx.json(200, analytics()), { admin: true });

route('GET', /^\/api\/admin\/orders$/, (ctx) => {
  ctx.json(200, db.orders.slice().reverse().map((o) => orderView(o, { admin: true })));
}, { admin: true });

route('PATCH', /^\/api\/admin\/orders\/([A-Z0-9-]{5,20})$/, async (ctx, m) => {
  const o = db.orders.find((x) => x.id === m[1]);
  if (!o) throw new HttpError(404, 'Order not found.');
  const body = await readJson(ctx.req);
  const note = v.text(body.statusNote, { field: 'statusNote', max: 300 });
  if (body.review !== undefined) {
    const review = v.oneOf(body.review, ['approved', 'declined'], 'review');
    o.review = review;
    if (review === 'approved' && o.status === 'received') setStatus(o, 'approved', note || 'Approved');
    if (review === 'declined') setStatus(o, 'cancelled', note || 'Declined');
  }
  if (body.status !== undefined) setStatus(o, v.oneOf(body.status, Object.keys(STATUS), 'status'), note);
  if (body.paid !== undefined) o.paid = v.bool(body.paid);
  if (body.adjustment !== undefined) {
    const adj = Math.round(Number(body.adjustment) * 100);
    if (!Number.isFinite(adj) || adj < -o.subtotal || adj > 100000) throw new ValidationError('Adjustment must keep the total at $0 or more.', 'adjustment');
    o.adjustment = adj;
    o.total = o.subtotal + adj;
  }
  if (body.adjustmentNote !== undefined) o.adjustmentNote = v.text(body.adjustmentNote, { field: 'adjustmentNote', max: 120 });
  if (body.publicNote !== undefined) o.publicNote = v.text(body.publicNote, { field: 'messageToCustomer', max: 500, multiline: true });
  if (body.adminNote !== undefined) o.adminNote = v.text(body.adminNote, { field: 'privateNote', max: 1000, multiline: true });
  store.save();
  if (body.status !== undefined && !o.anonymized) notify(o.customer.email, `Order ${o.id}: ${STATUS[o.status]}`, `Your order ${o.id} is now: ${STATUS[o.status]}.${note ? `\n\n${note}` : ''}`);
  ctx.json(200, orderView(o, { admin: true }));
}, { admin: true, log: (m) => `Updated order ${m[1]}` });

route('POST', /^\/api\/admin\/orders\/([A-Z0-9-]{5,20})\/anonymize$/, (ctx, m) => {
  const o = db.orders.find((x) => x.id === m[1]);
  if (!o) throw new HttpError(404, 'Order not found.');
  o.customer = { name: '(removed)', email: '', phone: '' };
  o.notes = '';
  o.publicNote = '';
  for (const i of o.items) i.note = '';
  o.anonymized = true;
  store.save();
  ctx.json(200, orderView(o, { admin: true }));
}, { admin: true, owner: true, log: (m) => `Removed customer details from order ${m[1]}` });

route('GET', /^\/api\/admin\/orders\.csv$/, (ctx) => {
  send(ctx.req, ctx.res, 200, '﻿' + ordersCsv(), {
    'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="ohs-orders-${now().slice(0, 10)}.csv"`,
  });
}, { admin: true, owner: true });

route('GET', /^\/api\/admin\/requests$/, (ctx) => {
  ctx.json(200, db.requests.slice().reverse().map((r) => requestView(r, { admin: true })));
}, { admin: true });

route('PATCH', /^\/api\/admin\/requests\/([A-Z0-9-]{5,20})$/, async (ctx, m) => {
  const r = db.requests.find((x) => x.id === m[1]);
  if (!r) throw new HttpError(404, 'Request not found.');
  const body = await readJson(ctx.req);
  const action = v.oneOf(body.action, ['quote', 'decline', 'close', 'reopen', 'note'], 'action');
  if (action === 'quote') {
    if (r.status === 'accepted') throw new HttpError(409, 'The customer already accepted a quote.');
    r.quote = { price: v.cents(body.price, { field: 'quotePrice', min: 0, max: 500000 }), note: v.text(body.note, { field: 'quoteNote', max: 500, multiline: true }), at: now() };
    r.status = 'quoted';
    notify(r.customer.email, `Your quote for ${r.id} is ready`, `Your quote for "${r.title}" is $${(r.quote.price / 100).toFixed(2)}. Look it up with ${r.id} and your email to accept it.`);
  } else if (action === 'decline') {
    r.status = 'declined';
    r.declineNote = v.text(body.note, { field: 'note', max: 500, multiline: true });
    notify(r.customer.email, `Update on ${r.id}`, `We are not able to take on "${r.title}".${r.declineNote ? `\n\n${r.declineNote}` : ''}`);
  } else if (action === 'close') r.status = 'closed';
  else if (action === 'reopen') r.status = r.quote ? 'quoted' : 'new';
  if (body.adminNote !== undefined) r.adminNote = v.text(body.adminNote, { field: 'privateNote', max: 1000, multiline: true });
  if (action !== 'note') r.history.push({ at: now(), status: r.status });
  store.save();
  ctx.json(200, requestView(r, { admin: true }));
}, { admin: true, log: (m) => `Updated request ${m[1]}` });

route('POST', /^\/api\/admin\/requests\/([A-Z0-9-]{5,20})\/anonymize$/, (ctx, m) => {
  const r = db.requests.find((x) => x.id === m[1]);
  if (!r) throw new HttpError(404, 'Request not found.');
  for (const im of r.images) removeFile(path.join(PRIVATE_DIR, im.file));
  r.images = [];
  r.customer = { name: '(removed)', email: '', phone: '' };
  r.anonymized = true;
  store.save();
  ctx.json(200, requestView(r, { admin: true }));
}, { admin: true, owner: true, log: (m) => `Removed customer details from request ${m[1]}` });

route('GET', /^\/api\/admin\/requests\/([A-Z0-9-]{5,20})\/images\/(\d)$/, (ctx, m) => {
  const r = db.requests.find((x) => x.id === m[1]);
  const im = r && r.images[Number(m[2])];
  if (!im) throw new HttpError(404, 'Image not found.');
  const file = path.join(PRIVATE_DIR, im.file);
  fs.readFile(file, (err, buf) => {
    if (err) return json(ctx.req, ctx.res, 404, { error: 'Image not found.' });
    send(ctx.req, ctx.res, 200, buf, { 'Content-Type': im.type, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  });
}, { admin: true });

route('GET', /^\/api\/admin\/store$/, (ctx) => {
  const { settings, announcements, products, sizes, colors, prints, designs, holiday, site } = db;
  ctx.json(200, { settings, announcements, products, sizes, colors, prints, designs, holiday, site });
}, { admin: true });

route('PUT', /^\/api\/admin\/store\/([a-z]+)$/, async (ctx, m) => {
  const section = m[1];
  if (!Object.hasOwn(sections, section)) throw new HttpError(404, 'Unknown section.');
  const body = await readJson(ctx.req, 256 * 1024);
  db[section] = sections[section](body, db);
  if (section === 'site') Object.assign(db.site, { updatedBy: ctx.member.name, updatedAt: now() });
  store.save();
  ctx.json(200, db[section]);
}, { admin: true, log: (m) => `Edited ${SECTION_NAMES[m[1]] || m[1]}` });

route('POST', /^\/api\/admin\/images$/, async (ctx) => {
  const body = await readJson(ctx.req, 12 * 1024 * 1024);
  const target = v.oneOf(body.target, ['design', 'product', 'holiday'], 'target');
  const list = target === 'design' ? db.designs : target === 'product' ? db.products : db.holiday.items;
  const entry = list.find((x) => x.id === body.id);
  if (!entry) throw new HttpError(404, `That ${target} does not exist. Save it first.`);
  const key = target === 'design' ? 'image' : 'photo';
  const builtIn = target === 'design' && fs.existsSync(path.join(PUBLIC_DIR, 'images', 'designs', `${entry.id}.webp`)) ? `/images/designs/${entry.id}.webp` : null;
  if (body.restore !== undefined) {
    // Undo: put back the picture this item had before (kept on disk for this).
    const want = body.restore;
    const own = typeof want === 'string' && new RegExp(`^/media/${target}-${entry.id}-[0-9a-f]{10}\\.(png|jpg|webp)$`).test(want) && fs.existsSync(path.join(MEDIA_DIR, path.basename(want)));
    if (want !== null && want !== builtIn && !own) throw new HttpError(400, 'That earlier picture is no longer available.');
    entry[key] = want === null ? (target === 'design' ? builtIn : null) : want;
    store.save();
    ctx.logNote = `Put back the earlier ${target === 'design' ? 'artwork' : 'photo'} for ${entry.name || entry.id}`;
    return ctx.json(200, entry);
  }
  if (body.remove) {
    if (entry[key] && entry[key].startsWith('/media/')) removeFile(path.join(MEDIA_DIR, path.basename(entry[key])));
    entry[key] = target === 'design' && fs.existsSync(path.join(PUBLIC_DIR, 'images', 'designs', `${entry.id}.webp`)) ? `/images/designs/${entry.id}.webp` : null;
  } else {
    const img = decodeImage(body.data, { maxBytes: 8 * 1024 * 1024 });
    const file = `${target}-${entry.id}-${crypto.randomBytes(5).toString('hex')}.${img.ext}`;
    fs.writeFileSync(path.join(MEDIA_DIR, file), img.buf);
    // The old file stays on disk so the change can be undone.
    entry[key] = `/media/${file}`;
  }
  store.save();
  ctx.logNote = `${body.remove ? 'Removed' : 'Uploaded'} ${target === 'design' ? 'artwork' : 'a photo'} for ${entry.name || entry.id}`;
  ctx.json(200, entry);
}, { admin: true, log: (_, ctx) => ctx.logNote });

route('GET', /^\/api\/admin\/backup$/, (ctx) => {
  const copy = { ...db, admin: undefined, ai: { ...db.ai, geminiKey: undefined, claudeKey: undefined }, team: db.team.map((m) => team.publicMember(m)), exportedAt: now() };
  send(ctx.req, ctx.res, 200, JSON.stringify(copy, null, 1), {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="ohs-store-backup-${now().slice(0, 10)}.json"`,
  });
}, { admin: true, owner: true });

// ---------------------------------------------------------- dispatcher --

async function handle(req, res) {
  const url = new URL(req.url, 'http://local');
  const pathname = url.pathname;
  const ip = clientIp(req);

  if (pathname.startsWith('/media/')) {
    const name = pathname.slice(7);
    if (!/^[a-z]+-[a-z0-9-]+-[0-9a-f]{10}\.(png|jpg|webp)$/.test(name)) return send(req, res, 404, 'Not found');
    return serveFile(req, res, path.join(MEDIA_DIR, name), 'public, max-age=86400');
  }
  if (!pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, 'Method not allowed');
    return serveStatic(req, res, pathname);
  }

  const cookie = cookies(req)[COOKIE];
  const ctx = {
    req, res, ip, cookie,
    json: (status, data, headers) => json(req, res, status, data, headers),
    session: () => sessions.get(cookie),
    limit(limiter, message) {
      const r = limiter.hit(ip);
      if (!r.ok) throw new HttpError(429, message, { retryAfter: r.retryAfter });
    },
  };

  try {
    ctx.limit(limits.api, 'Too many requests. Slow down a little.');
    const candidates = routes.filter((r) => r.pattern.test(pathname));
    const r = candidates.find((x) => x.method === req.method);
    if (!r) throw new HttpError(candidates.length ? 405 : 404, candidates.length ? 'Method not allowed.' : 'Not found.');
    const mutating = req.method !== 'GET' && req.method !== 'HEAD';
    if (mutating) checkOrigin(req);
    if (r.admin) {
      const s = ctx.session();
      const member = s && team.get(s.memberId);
      if (!member || !member.active) throw new HttpError(401, 'Please sign in again.');
      if (mutating && !safeEqual(req.headers['x-csrf-token'], s.csrf)) throw new HttpError(403, 'Security check failed. Reload the page and try again.');
      if (r.owner && member.role !== 'owner') throw new HttpError(403, 'Only the owner (Mr. Setzer) can do that.');
      ctx.member = member;
    }
    const match = pathname.match(r.pattern);
    await r.handler(ctx, match);
    if (r.log && ctx.member) {
      const what = r.log(match, ctx);
      if (what) {
        team.log(ctx.member, what);
        store.save();
      }
    }
  } catch (err) {
    if (res.headersSent) return res.destroy();
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    const headers = err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {};
    json(req, res, status, { error: status >= 500 ? 'Something went wrong on our side. Please try again.' : err.message, field: err.field }, headers);
  }
}

// -------------------------------------------------------------- start --

// Older versions used one shared password; it is replaced by codes. A new
// store has no owner until someone opens /admin on this computer and picks
// a code (or OWNER_PIN is set, for a hosted server).
async function ensureOwner() {
  if (db.admin) {
    delete db.admin;
    removeFile(OLD_PW_FILE);
    store.save();
  }
  removeFile(FIRST_PIN_FILE);
  const pin = (process.env.OWNER_PIN || '').trim();
  if (!team.isEmpty() || !pin) return;
  const m = await team.add({ name: (process.env.OWNER_NAME || '').trim() || 'Mr. Setzer', pin, role: 'owner' });
  team.log(m, 'Store set up');
  store.save();
  console.log(`Owner account created for ${m.name}.`);
}

if (require.main === module) {
  ensureOwner().then(() => {
    const server = http.createServer((req, res) => {
      handle(req, res).catch((e) => {
        console.error(e);
        if (!res.headersSent) json(req, res, 500, { error: 'Server error.' });
      });
    });
    server.requestTimeout = 60e3;
    server.headersTimeout = 20e3;
    server.on('error', (e) => {
      if (e.code === 'EADDRINUSE') {
        console.error(`\n  The OHS Store can't start: something is already using port ${config.port}.`);
        console.error('  It is probably already running in another window. Close that window and try again.\n');
        process.exit(1);
      }
      throw e;
    });
    server.listen(config.port, config.host, () => {
      const url = `http://localhost:${config.port}`;
      console.log(`OHS Store running at ${url}/  (dashboard: ${url}/admin)`);
      if (team.isEmpty()) console.log('  First time: the dashboard will ask you to pick a 4-digit code.');
      // --open: used by the double-click start files to open the browser once ready.
      if (process.argv.includes('--open') && !process.env.OHS_NO_OPEN) {
        const go = `${url}/admin/`; // straight to the code screen
        const cmd = process.platform === 'win32' ? `start "" "${go}"` : process.platform === 'darwin' ? `open "${go}"` : `xdg-open "${go}"`;
        require('node:child_process').exec(cmd, () => {});
      }
    });
  });
}

module.exports = { handle, ensureOwner, config };
