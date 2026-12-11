'use strict';
// End-to-end check: starts the real server on a throwaway data folder, walks
// through checkout, approvals, uploads and security checks, restarts the
// server, and confirms everything persisted.   Run:  node test/e2e.js

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ohs-e2e-'));
const PORT = 8790 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER_CODE = '4829';
const STUDENT_CODE = '5173';
let server;
let passed = 0;

// A stand-in for the Claude API, so Sam's smart mode can be tested without
// a real key. It records what Sam sent and answers with a fixed reply.
const http = require('node:http');
const STARTER = path.join(DATA, '..', `ohs-starter-${PORT}.txt`);
fs.writeFileSync(STARTER, 'prompts: 2\nsk-ant-test-starter-key-000000000000\n');
const fakeAI = { requests: [] };
const fakeServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    fakeAI.requests.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
    const sys = JSON.parse(body).system;
    const products = (JSON.parse(sys.slice(sys.indexOf('STORE SNAPSHOT (JSON):') + 23)).editable || {}).products || [];
    const msgs = JSON.parse(body).messages;
    const last = msgs[msgs.length - 1];
    const sawImage = Array.isArray(last.content) && last.content.some((b) => b.type === 'image');
    if (sawImage) {
      const plan = { say: 'A sports logo with a tornado. I will add it as a new design.', changes: [], picture: { action: 'new_design', target_id: '', name: 'Storm Chasers', front: true, back: false, group: 'sports' } };
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(plan) }] }));
    }
    const reply = {
      say: 'Done thinking! Here is the plan.',
      picture: { action: 'none', target_id: '', name: '', front: false, back: false, group: 'classic' },
      changes: [
        { kind: 'section', section: 'products', order_id: '', summary: 'Hoodie price to $33', value_json: JSON.stringify(products.map((x) => (x.id === 'hoodie' ? { ...x, price: 33 } : x))) },
        { kind: 'section', section: 'team', order_id: '', summary: 'Add a hacker', value_json: '[]' },
        { kind: 'order', order_id: 'OHS-NOPE123', summary: 'Mark a fake order paid', value_json: '{"paid":true}' },
      ],
    };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] }));
  });
});
const FAKE_PORT = PORT + 1000;

function start() {
  return new Promise((resolve, reject) => {
    server = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, OWNER_PIN: '', OHS_CLAUDE_URL: `http://127.0.0.1:${FAKE_PORT}`, OHS_STARTER_FILE: STARTER },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.on('data', (d) => String(d).includes('running at') && resolve());
    server.stderr.on('data', (d) => process.stderr.write(d));
    server.on('exit', (c) => c && reject(new Error('server exited ' + c)));
  });
}
const stop = () => new Promise((r) => { server.once('exit', r); server.kill(); });

let cookie = '';
let csrf = '';
async function req(method, url, body, { origin = true, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (origin) h.Origin = BASE.replace('127.0.0.1', '127.0.0.1');
  if (cookie) h.Cookie = cookie;
  const res = await fetch(BASE + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, data, headers: res.headers };
}
const admin = (method, url, body) => req(method, url, body, { headers: { 'X-CSRF-Token': csrf } });

async function step(name, fn) {
  await fn();
  passed++;
  console.log('  ✓ ' + name);
}

const customer = { name: 'Riley Cyclone', email: 'riley@example.com', phone: '(785) 555-0199' };
const hoodie = { productId: 'hoodie', printId: 'front-back', front: { id: 'cyclone-sam-1' }, back: { id: 'ottawa-circle' }, size: 'L', colorId: 'white', qty: 2 };
const png = fs.readFileSync(path.join(ROOT, 'public/images/logo.png'));
const dataUrl = (buf, type = 'image/png') => `data:${type};base64,${buf.toString('base64')}`;

(async () => {
  await new Promise((r) => fakeServer.listen(FAKE_PORT, "127.0.0.1", r));
  await start();
  console.log(`Server on ${BASE}, data in ${DATA}`);
  let orderId, requestId;

  await step('security headers and CSP on pages', async () => {
    const r = await fetch(BASE + '/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN'); // only this site may frame it (site editor preview)
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });

  await step('path traversal is refused', async () => {
    const r = await fetch(BASE + '/..%2f..%2fserver.js');
    assert.equal(r.status, 404);
    const r2 = await fetch(BASE + '/%2e%2e/data/store.json');
    assert.equal(r2.status, 404);
  });

  await step('catalog matches the original form', async () => {
    const { data } = await req('GET', '/api/catalog');
    assert.deepEqual(data.products.map((p) => [p.name, p.price]), [['Short Sleeve T-shirt', 1200], ['Long Sleeve T-shirt', 1400], ['Crewneck', 1800], ['Hoodie', 2200], ['Bring Your Own Apparel', 0]]);
    assert.deepEqual(data.prints.map((p) => p.price), [200, 300, 300, 500, 600]);
    assert.deepEqual(data.sizes.map((s) => s.name), ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'XXXXL']);
    assert.equal(data.designs.length, 41);
    assert.ok(data.designs.every((d) => /^\/images\/designs\/[a-z0-9-]+\.webp$/.test(d.image)), 'designs are WebP');
    for (const f of [data.designs[0].image, data.designs[0].image.replace('.webp', '@2x.webp')]) {
      const img = await fetch(BASE + f);
      assert.equal(img.status, 200, f);
      assert.equal(img.headers.get('content-type'), 'image/webp');
    }
    assert.deepEqual(['classic', 'sports', 'holiday'].map((g) => data.designs.filter((d) => d.group === g).length), [14, 18, 9]);
    assert.deepEqual(data.colors.map((c) => c.name), ['White', 'Red', 'Black']);
    assert.ok(!data.holiday.items.some((h) => h.shape === 'sticker'));
  });

  await step('POST without Origin is refused (CSRF)', async () => {
    const r = await req('POST', '/api/orders', { ...customer, items: [hoodie] }, { origin: false });
    assert.equal(r.status, 403);
    const r2 = await req('POST', '/api/orders', { ...customer, items: [hoodie] }, { origin: false, headers: { Origin: 'https://evil.example' } });
    assert.equal(r2.status, 403);
  });

  await step('checkout prices on the server and ignores tampered prices', async () => {
    const r = await req('POST', '/api/orders', { ...customer, notes: '<script>alert(1)</script>', items: [{ ...hoodie, unitPrice: 1, lineTotal: 1, price: 0 }] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.total, 2 * (2200 + 600));
    assert.match(r.data.id, /^OHS-[A-Z2-9]{7}$/);
    orderId = r.data.id;
  });

  await step('input validation rejects bad data', async () => {
    assert.equal((await req('POST', '/api/orders', { ...customer, email: 'nope', items: [hoodie] })).status, 400);
    assert.equal((await req('POST', '/api/orders', { ...customer, items: [{ ...hoodie, qty: 0 }] })).status, 400);
    assert.equal((await req('POST', '/api/orders', { ...customer, items: [{ ...hoodie, front: { id: 'cyclones-seniors' } }] })).status, 400); // back-only design on front
    assert.equal((await req('POST', '/api/orders', { ...customer, items: [{ ...hoodie, colorId: 'other' }] })).status, 400); // only White, Red, Black
  });

  await step('special requests are flagged for approval', async () => {
    const r = await req('POST', '/api/orders', { ...customer, name: '=HYPERLINK("http://x")', items: [{ ...hoodie, productId: 'byo', colorId: 'black', front: { other: 'Robotics logo' }, qty: 1 }] });
    assert.equal(r.status, 201);
    assert.equal(r.data.review, 'pending');
    assert.equal(r.data.total, 600); // bring-your-own pays for the print only
  });

  await step('holiday item uses its configured bundle', async () => {
    const r = await req('POST', '/api/orders', { ...customer, items: [{ holidayItemId: 'holiday-sam-hoodie', size: 'M', colorId: 'white', qty: 1, productId: 'ss-tee', printId: 'chest' }] });
    assert.equal(r.status, 201);
    assert.equal(r.data.items[0].productName, 'Hoodie');
    assert.equal(r.data.total, 2800);
  });

  await step('holiday gifts: personalization kept, price from the catalog', async () => {
    const r = await req('POST', '/api/orders', { ...customer, items: [{ holidayItemId: 'holiday-sam-ornament', qty: 3, personalization: 'Riley 2027', unitPrice: 1 }] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.total, 3 * 800);
    assert.equal(r.data.items[0].merch, true);
    assert.equal(r.data.items[0].personalization, 'Riley 2027');
    assert.equal(r.data.items[0].shape, 'ornament');
    assert.equal((await req('POST', '/api/orders', { ...customer, items: [{ holidayItemId: 'holiday-cyclones-print', qty: 1 }] })).status, 400); // hidden item
  });

  await step('design request upload: SVG and fake images refused, PNG accepted', async () => {
    const base = { ...customer, kind: 'design', category: 'apparel', title: 'Robotics shirts', description: 'Red gear logo with our team number on the back.', quantity: 20 };
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.equal((await req('POST', '/api/requests', { ...base, images: [dataUrl(svg, 'image/svg+xml')] })).status, 400);
    assert.equal((await req('POST', '/api/requests', { ...base, images: [dataUrl(svg, 'image/png')] })).status, 400);
    assert.equal((await req('POST', '/api/requests', { ...base, images: [dataUrl(Buffer.from('GIF89a......'), 'image/gif')] })).status, 400);
    const r = await req('POST', '/api/requests', { ...base, images: [dataUrl(png)] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.imageCount, 1);
    assert.equal(r.data.category, 'apparel');
    assert.equal((await req('POST', '/api/requests', { ...base, category: 'bogus' })).status, 400);
    requestId = r.data.id;
  });

  await step('tracking needs the right email', async () => {
    assert.equal((await req('POST', '/api/track', { number: orderId, email: 'someone@else.com' })).status, 404);
    const r = await req('POST', '/api/track', { number: orderId.toLowerCase(), email: 'RILEY@example.com' });
    assert.equal(r.status, 200);
    assert.equal(r.data.order.status, 'received');
    assert.equal(r.data.order.customer.email, undefined); // contact details are not echoed back
  });

  await step('dashboard API needs a session', async () => {
    assert.equal((await req('GET', '/api/admin/orders')).status, 401);
    assert.equal((await req('GET', `/api/admin/requests/${requestId}/images/0`)).status, 401);
  });

  await step('first run: the owner picks a 4-digit code on this computer', async () => {
    const s0 = await req('GET', '/api/admin/session');
    assert.equal(s0.data.setup, 'here');
    assert.equal((await req('POST', '/api/admin/setup', { pin: '1234' })).status, 400); // too easy
    assert.equal((await req('POST', '/api/admin/setup', { pin: '12' })).status, 400);
    const r = await req('POST', '/api/admin/setup', { pin: OWNER_CODE, name: 'Mr. Setzer' });
    assert.equal(r.status, 200);
    assert.equal(r.data.member.role, 'owner');
    const set = r.headers.get('set-cookie');
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Strict/);
    csrf = r.data.csrf;
    assert.equal((await req('POST', '/api/admin/setup', { pin: '9071' })).status, 409); // only once
  });

  await step('sign out, then sign in with just the code', async () => {
    assert.equal((await admin('POST', '/api/admin/logout')).status, 200);
    cookie = '';
    assert.equal((await req('GET', '/api/admin/orders')).status, 401);
    assert.equal((await req('POST', '/api/admin/login', { pin: '0000' })).status, 401);
    const r = await req('POST', '/api/admin/login', { pin: OWNER_CODE });
    assert.equal(r.status, 200);
    assert.equal(r.data.member.name, 'Mr. Setzer');
    csrf = r.data.csrf;
    assert.equal((await req('GET', '/api/admin/session')).data.authenticated, true);
  });

  await step('admin changes need the CSRF token', async () => {
    const r = await req('PATCH', `/api/admin/orders/${orderId}`, { status: 'ready' });
    assert.equal(r.status, 403);
  });

  await step('order appears in the dashboard and status updates persist', async () => {
    const list = (await admin('GET', '/api/admin/orders')).data;
    const o = list.find((x) => x.id === orderId);
    assert.ok(o);
    assert.equal(o.notes, '<script>alert(1)</script>'); // stored as text; the dashboard escapes it
    const r = await admin('PATCH', `/api/admin/orders/${orderId}`, { status: 'ready', statusNote: 'Pick up in room 112', paid: true, publicNote: 'See you at lunch!' });
    assert.equal(r.status, 200);
    assert.equal(r.data.status, 'ready');
  });

  await step('approvals: quote a design request and the customer accepts', async () => {
    const img = await admin('GET', `/api/admin/requests/${requestId}/images/0`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    const q = await admin('PATCH', `/api/admin/requests/${requestId}`, { action: 'quote', price: '185.50', note: '20 shirts, 2-week turnaround' });
    assert.equal(q.data.status, 'quoted');
    const t = await req('POST', '/api/track', { number: requestId, email: customer.email });
    assert.equal(t.data.request.quote.price, 18550);
    const a = await req('POST', `/api/requests/${requestId}/accept`, { email: customer.email });
    assert.equal(a.status, 201);
    assert.equal(a.data.order.total, 18550);
  });

  await step('store controls: price change, closed store, announcement, design image upload', async () => {
    const cfg = (await admin('GET', '/api/admin/store')).data;
    // Owner hides a gift and changes its price; the store follows.
    const holiday = { ...cfg.holiday, items: cfg.holiday.items.map((h) => ({ ...h, price: h.id === 'holiday-sam-ornament' ? '9.50' : h.price == null ? '' : (h.price / 100).toFixed(2), active: h.id === 'holiday-shield-mug' ? false : h.active })) };
    assert.equal((await admin('PUT', '/api/admin/store/holiday', holiday)).status, 200);
    const pub = (await req('GET', '/api/catalog')).data.holiday.items;
    assert.ok(!pub.some((h) => h.id === 'holiday-shield-mug'));
    assert.equal(pub.find((h) => h.id === 'holiday-sam-ornament').price, 950);
    assert.equal((await admin('PUT', '/api/admin/store/holiday', { ...holiday, items: [{ ...holiday.items[3], shape: 'hat' }] })).status, 400);
    const products = cfg.products.map((p) => ({ ...p, price: p.id === 'hoodie' ? '25.00' : (p.price / 100).toFixed(2) }));
    assert.equal((await admin('PUT', '/api/admin/store/products', products)).status, 200);
    assert.equal((await admin('PUT', '/api/admin/store/announcements', [{ id: 'sale', text: 'Hoodies ship before break!', active: true }])).status, 200);
    const up = await admin('POST', '/api/admin/images', { target: 'design', id: 'sam-shield-1', data: dataUrl(png) });
    assert.equal(up.status, 200);
    assert.match(up.data.image, /^\/media\/design-sam-shield-1-[0-9a-f]{10}\.png$/);
    assert.equal((await fetch(BASE + up.data.image)).status, 200);
    assert.equal((await admin('POST', '/api/admin/images', { target: 'design', id: 'sam-shield-1', data: dataUrl(Buffer.from('<svg/>'), 'image/svg+xml') })).status, 400);
    assert.equal((await admin('PUT', '/api/admin/store/settings', { ...cfg.settings, open: false })).status, 200);
    const closed = await req('POST', '/api/orders', { ...customer, items: [hoodie] });
    assert.equal(closed.status, 409);
  });

  await step('CSV export escapes spreadsheet formulas', async () => {
    const r = await req('POST', '/api/admin/orders.csv'); // wrong method
    assert.equal(r.status, 405);
    const csv = await admin('GET', '/api/admin/orders.csv');
    assert.equal(csv.status, 200);
    assert.match(csv.data, /Riley Cyclone/);
    assert.match(csv.data, /'=HYPERLINK/);
    assert.doesNotMatch(csv.data, /(^|,)"?=HYPERLINK/m);
  });

  await step('team: students get their own code and fewer powers', async () => {
    assert.equal((await admin('POST', '/api/admin/team', { name: 'Ava R.', pin: OWNER_CODE })).status, 400); // codes are unique
    const add = await admin('POST', '/api/admin/team', { name: 'Ava R.', pin: STUDENT_CODE, role: 'staff' });
    assert.equal(add.status, 201);
    assert.equal(add.data.pinHash, undefined);
    assert.equal((await admin('POST', '/api/admin/team', { name: 'ava r.', pin: '6284' })).status, 400); // names are unique
    const owner = { cookie, csrf };
    cookie = '';
    const r = await req('POST', '/api/admin/login', { pin: STUDENT_CODE });
    assert.equal(r.data.member.role, 'staff');
    csrf = r.data.csrf;
    assert.equal((await admin('GET', '/api/admin/team')).status, 403);
    assert.equal((await admin('GET', '/api/admin/orders.csv')).status, 403);
    assert.equal((await admin('GET', '/api/admin/backup')).status, 403);
    assert.equal((await admin('POST', `/api/admin/orders/${orderId}/anonymize`)).status, 403);
    assert.equal((await admin('GET', '/api/admin/orders')).status, 200); // but can run orders
    const ann = await admin('PUT', '/api/admin/store/announcements', [{ id: 'ava', text: 'Posted by Ava', active: true }]);
    assert.equal(ann.status, 200);
    ({ cookie, csrf } = owner);
    const act = (await admin('GET', '/api/admin/activity')).data;
    assert.ok(act.some((x) => x.who === 'Ava R.' && /announcements/.test(x.what)));
    const backup = (await admin('GET', '/api/admin/backup')).data;
    assert.ok(backup.team.length === 2 && backup.team.every((m) => m.pinHash === undefined));
    // Switching a student off signs them out and blocks their code.
    const ava = (await admin('GET', '/api/admin/team')).data.find((m) => m.name === 'Ava R.');
    assert.equal((await admin('PATCH', `/api/admin/team/${ava.id}`, { active: false })).status, 200);
    const me = (await admin('GET', '/api/admin/team')).data.find((m) => m.role === 'owner');
    assert.equal((await admin('PATCH', `/api/admin/team/${me.id}`, { role: 'staff' })).status, 400); // last owner stays
    const saved = cookie;
    cookie = '';
    assert.equal((await req('POST', '/api/admin/login', { pin: STUDENT_CODE })).status, 401);
    cookie = saved;
  });

  await step('site editor: the team rearranges the home page', async () => {
    const cfg = (await admin('GET', '/api/admin/store')).data;
    assert.equal(cfg.site.blocks.length, 9);
    const site = {
      hero: { ...cfg.site.hero, line1: 'Go', line2: 'Big', accent: 'Red', button: 'Shop now' },
      blocks: [
        { id: 'spot-abc123', type: 'spotlight', on: true, kicker: 'New', title: 'Senior hoodies <b>are here</b>', text: 'Order by Friday.', design: 'cyclones-seniors', button: 'Get yours', link: '#/customize', style: 'red' },
        ...cfg.site.blocks.filter((b) => b.id !== 'about'),
      ],
      featured: ['cyclone-4', 'sam-shield-2'],
    };
    const r = await admin('PUT', '/api/admin/store/site', site);
    assert.equal(r.status, 200);
    assert.equal(r.data.updatedBy, 'Mr. Setzer');
    const pub = (await req('GET', '/api/catalog')).data.site;
    assert.equal(pub.hero.accent, 'Red');
    assert.equal(pub.blocks[0].title, 'Senior hoodies <b>are here</b>'); // stored as text, escaped on the page
    assert.equal(pub.blocks.find((b) => b.id === 'about').on, false); // left out = switched off
    assert.deepEqual(pub.featured, ['cyclone-4', 'sam-shield-2']);
    assert.equal((await admin('PUT', '/api/admin/store/site', { ...site, blocks: [{ id: 'evil', type: 'script' }] })).status, 400);
    assert.equal((await admin('PUT', '/api/admin/store/site', { ...site, blocks: [{ ...site.blocks[0], link: 'javascript:alert(1)' }] })).data.blocks[0].link, '#/customize');
    assert.equal((await admin('PUT', '/api/admin/store/site', { ...site, featured: ['nope'] })).status, 400);
    const page = await req('GET', '/admin/');
    assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN');
  });

  await step('Cyclone Sam smart mode: Claude starter messages, checked changes, no customer details sent', async () => {
    assert.deepEqual((await admin('GET', '/api/admin/sam')).data, { mode: 'claude-starter', starterLeft: 2, claudeLeft: 3, enabled: true });
    const r = await admin('POST', '/api/admin/sam', { messages: [{ role: 'user', text: 'raise the hoodie price to 33' }] });
    assert.equal(r.status, 200);
    assert.equal(r.data.say, 'Done thinking! Here is the plan.');
    assert.equal(r.data.changes.length, 1); // the team change and the fake order were refused
    assert.equal(r.data.changes[0].section, 'products');
    assert.equal(r.data.problems.length, 2);
    assert.equal(r.data.starterLeft, 1);
    const sent = fakeAI.requests[0];
    assert.equal(sent.url, '/v1/messages');
    assert.equal(sent.headers['x-api-key'], 'sk-ant-test-starter-key-000000000000');
    assert.equal(sent.body.model, 'claude-opus-5-5');
    assert.equal(sent.body.output_config.format.type, 'json_schema');
    const everything = JSON.stringify(sent.body);
    assert.ok(!everything.includes('riley@example.com') && !everything.includes('Riley Cyclone') && !everything.includes('555-0199'));
    // Nothing changed until "Do it" saves it through the normal API.
    assert.equal((await req('GET', '/api/catalog')).data.products.find((p) => p.id === 'hoodie').price, 2500);
    assert.equal((await admin('PUT', '/api/admin/store/products', r.data.changes[0].value)).status, 200);
    assert.equal((await req('GET', '/api/catalog')).data.products.find((p) => p.id === 'hoodie').price, 3300);
    await admin('POST', '/api/admin/sam', { messages: [{ role: 'user', text: 'again' }] });
    assert.deepEqual((await admin('GET', '/api/admin/sam')).data, { mode: 'offline', starterLeft: 0, claudeLeft: 3, enabled: true }); // starter used up
    const offline = await admin('POST', '/api/admin/sam', { messages: [{ role: 'user', text: 'close the store' }] });
    assert.equal(offline.data.mode, 'offline'); // the page answers offline
  });

  await step("Cyclone Sam: owner controls the brain, keys stay secret", async () => {
    assert.equal((await admin('PUT', '/api/admin/ai', { geminiKey: 'not a key!' })).status, 400);
    const key = 'AIzaSyTEST_ONLY_not_a_real_key_1234567';
    const s = await admin('PUT', '/api/admin/ai', { provider: 'auto', geminiKey: key });
    assert.equal(s.status, 200);
    assert.equal(s.data.gemini.set, true);
    assert.ok(!JSON.stringify(s.data).includes(key)); // never sent back
    assert.equal((await admin('GET', '/api/admin/sam')).data.mode, 'gemini');
    assert.ok(!JSON.stringify((await admin('GET', '/api/admin/backup')).data).includes(key));
    assert.equal((await admin('PUT', '/api/admin/ai', { provider: 'offline' })).data.provider, 'offline');
    assert.equal((await admin('GET', '/api/admin/sam')).data.mode, 'offline');
    assert.equal((await admin('PUT', '/api/admin/ai', { geminiKey: '' })).data.gemini.set, false);
  });

  await step('pictures: the AI sees the picture, its plan is checked, and it lands in the right place (with undo)', async () => {
    await admin('PUT', '/api/admin/ai', { provider: 'claude', claudeKey: 'sk-ant-test-owner-key-2222222222222', claudeLimit: 0, students: 'smart' });
    const r = await admin('POST', '/api/admin/sam', { messages: [{ role: 'user', text: 'new design for the store' }], image: dataUrl(png) });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.picture, { action: 'new_design', name: 'Storm Chasers', front: true, back: false, group: 'sports' });
    const sent = fakeAI.requests[fakeAI.requests.length - 1].body.messages.at(-1).content;
    assert.equal(sent[0].type, 'image');
    assert.equal(sent[0].source.media_type, 'image/png');
    assert.equal((await admin('POST', '/api/admin/sam', { messages: [{ role: 'user', text: 'x' }], image: dataUrl(Buffer.from('<svg/>'), 'image/svg+xml') })).status, 400);
    // What the dashboard does after "Do it": add the design, then upload its artwork.
    const designs = (await admin('GET', '/api/admin/store')).data.designs;
    assert.equal((await admin('PUT', '/api/admin/store/designs', [...designs, { id: 'storm-chasers', name: 'Storm Chasers', front: true, back: false, active: true, group: 'sports', note: '' }])).status, 200);
    const up = await admin('POST', '/api/admin/images', { target: 'design', id: 'storm-chasers', data: dataUrl(png) });
    assert.equal(up.status, 200);
    const pub = (await req('GET', '/api/catalog')).data.designs.find((d) => d.id === 'storm-chasers');
    assert.deepEqual([pub.name, pub.group, pub.front, pub.back, pub.image], ['Storm Chasers', 'sports', true, false, up.data.image]);
    // Better artwork for a built-in design, then Undo puts the original back.
    const before = designs.find((d) => d.id === 'cyclone-4').image;
    const swap = await admin('POST', '/api/admin/images', { target: 'design', id: 'cyclone-4', data: dataUrl(png) });
    assert.notEqual(swap.data.image, before);
    assert.equal((await admin('POST', '/api/admin/images', { target: 'design', id: 'cyclone-4', restore: before })).data.image, before);
    // Two uploads in a row: Undo goes back to the first one (old files are kept).
    const one = (await admin('POST', '/api/admin/images', { target: 'product', id: 'hoodie', data: dataUrl(png) })).data.photo;
    await admin('POST', '/api/admin/images', { target: 'product', id: 'hoodie', data: dataUrl(png) });
    assert.equal((await admin('POST', '/api/admin/images', { target: 'product', id: 'hoodie', restore: one })).data.photo, one);
    assert.equal((await fetch(BASE + one)).status, 200);
    assert.equal((await admin('POST', '/api/admin/images', { target: 'product', id: 'hoodie', restore: '/media/../../server.js' })).status, 400);
    assert.equal((await admin('POST', '/api/admin/images', { target: 'product', id: 'hoodie', restore: '/media/design-cyclone-4-0123456789.png' })).status, 400);
    assert.equal((await admin('POST', '/api/admin/images', { target: 'product', id: 'hoodie', restore: null })).data.photo, null);
  });

  await step("Sam's brain page: Claude message limit, personality and instructions, student access", async () => {
    const before = fakeAI.requests.length;
    const s = await admin('PUT', '/api/admin/ai', { provider: 'auto', claudeKey: 'sk-ant-test-owner-key-1111111111111', claudeLimit: 1, personality: 'fun', notes: 'Orders close Dec 12.' });
    assert.equal(s.status, 200);
    assert.deepEqual([s.data.claude.set, s.data.claude.limit, s.data.claude.used, s.data.now], [true, 1, 0, 'claude']);
    assert.equal((await admin('GET', '/api/admin/sam')).data.claudeLeft, 1);
    await admin('POST', '/api/admin/sam', { messages: [{ role: 'user', text: 'hi there, what is new?' }] });
    const sent = fakeAI.requests[before];
    assert.equal(sent.headers['x-api-key'], 'sk-ant-test-owner-key-1111111111111');
    assert.match(sent.body.system, /Orders close Dec 12\./);
    assert.match(sent.body.system, /playful/);
    const after = (await admin('GET', '/api/admin/sam')).data;
    assert.deepEqual([after.mode, after.claudeLeft], ['offline', 0]); // limit reached, no Google key: offline
    const page = (await admin('GET', '/api/admin/ai')).data;
    assert.equal(page.usage.claudeMonth >= 2, true); // starter messages + this one
    assert.equal((await admin('PUT', '/api/admin/ai', { resetClaudeCount: true })).data.now, 'claude');
    assert.equal((await admin('PUT', '/api/admin/ai', { students: 'nope' })).status, 400);
    assert.equal((await admin('PUT', '/api/admin/ai', { students: 'off' })).data.students, 'off');
    assert.equal((await admin('PUT', '/api/admin/ai', { claudeLimit: -1 })).status, 400);
    assert.equal((await admin('POST', '/api/admin/ai/test', { provider: 'gemini' })).status, 400); // no Google key saved
    const t = await admin('POST', '/api/admin/ai/test', { provider: 'claude' });
    assert.equal(t.status, 200);
    assert.equal(typeof t.data.say, 'string');
    assert.ok(!JSON.stringify((await admin('GET', '/api/admin/backup')).data).includes('sk-ant-test-owner-key'));
  });

  await step('wrong codes are rate limited', async () => {
    const saved = cookie;
    cookie = '';
    // 10 misses per computer per 15 minutes (one was used above); then even the right code waits.
    for (let i = 0; i < 9; i++) assert.equal((await req('POST', '/api/admin/login', { pin: String(6000 + i * 7) })).status, 401);
    assert.equal((await req('POST', '/api/admin/login', { pin: OWNER_CODE })).status, 429);
    cookie = saved;
  });

  await stop();
  await start();
  cookie = '';

  await step('everything persisted across a restart', async () => {
    const cat = (await req('GET', '/api/catalog')).data;
    assert.equal(cat.settings.open, false);
    assert.equal(cat.products.find((p) => p.id === 'hoodie').price, 3300); // set through Sam's proposed change
    assert.equal(cat.announcements[0].text, 'Posted by Ava'); // the student's change was kept
    assert.match(cat.designs.find((d) => d.id === 'sam-shield-1').image, /^\/media\//);
    const t = await req('POST', '/api/track', { number: orderId, email: customer.email });
    assert.equal(t.data.order.status, 'ready');
    assert.equal(t.data.order.paid, true);
    assert.equal((await req('GET', '/api/admin/orders')).status, 401); // sessions end on restart
    assert.equal((await req('GET', '/api/admin/session')).data.setup, false);
    assert.equal((await req('POST', '/api/admin/login', { pin: OWNER_CODE })).status, 200);
  });

  await stop();
  fakeServer.close();
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.rmSync(STARTER, { force: true });
  console.log(`\nAll ${passed} checks passed.`);
})().catch(async (e) => {
  console.error('\nFAILED:', e);
  if (server) server.kill();
  process.exit(1);
});
