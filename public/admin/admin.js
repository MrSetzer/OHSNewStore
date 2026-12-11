/* OHS Store owner dashboard. Everything a customer typed is shown through
   esc(); nothing from an order or request is ever inserted as raw HTML. */

(function () {
  const { esc, money, money2, paint, readFile, fmtDate, designLabel, IMAGE_TYPES } = OHS;
  const view = document.getElementById('view');
  let csrf = '';
  let storeCfg = null;
  let current = 'overview';
  let me = null; // { id, name, role }
  let leaveGuard = null; // returns true to stay on an unsaved page
  let previewReady = null;

  // ---------------------------------------------------------------- api --
  async function call(method, url, body) {
    try {
      return await OHS.api(method, url, body, method === 'GET' ? {} : { 'X-CSRF-Token': csrf });
    } catch (e) {
      if (e.status === 401 && !url.endsWith('/login')) showLogin('Your session ended. Type your code again.');
      throw e;
    }
  }

  function toast(msg, bad, action) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    if (action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-act';
      b.textContent = action.label;
      b.addEventListener('click', () => {
        t.classList.remove('show');
        Promise.resolve(action.run()).catch((e) => toast(e.message, true));
      }, { once: true });
      t.appendChild(b);
    }
    t.classList.toggle('bad', !!bad);
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), action ? 7000 : 3000);
  }

  async function guard(btn, fn) {
    if (btn) btn.disabled = true;
    try {
      await fn();
    } catch (e) {
      toast(e.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // --------------------------------------------------------------- auth --
  // Sign-in is a code typed into boxes (4 by default; up to 8). On a brand
  // new store the same screen asks the owner to pick their code.
  let setupMode = false;
  const boxes = document.getElementById('code-boxes');
  const codeValue = () => [...boxes.querySelectorAll('input')].map((i) => i.value).join('');
  function setBoxes(n) {
    boxes.innerHTML = Array.from({ length: n }, (_, i) => `<input inputmode="numeric" autocomplete="one-time-code" aria-label="Digit ${i + 1}">`).join('');
  }
  function clearBoxes(shake) {
    boxes.querySelectorAll('input').forEach((i) => (i.value = ''));
    if (shake) {
      boxes.classList.remove('shake');
      void boxes.offsetWidth;
      boxes.classList.add('shake');
    }
    boxes.querySelector('input').focus();
  }
  boxes.addEventListener('input', (e) => {
    const el = e.target;
    const digits = el.value.replace(/\D/g, '');
    const all = [...boxes.querySelectorAll('input')];
    let i = all.indexOf(el);
    if (digits.length > 1) {
      // Pasted or autofilled: spread across the boxes.
      for (const d of digits) if (all[i]) all[i++].value = d;
    } else {
      el.value = digits;
      if (digits) i += 1;
    }
    if (all[i]) all[i].focus();
    if (codeValue().length === all.length && !setupMode) document.getElementById('login-form').requestSubmit();
  });
  boxes.addEventListener('keydown', (e) => {
    const all = [...boxes.querySelectorAll('input')];
    const i = all.indexOf(e.target);
    if (e.key === 'Backspace' && !e.target.value && all[i - 1]) {
      all[i - 1].value = '';
      all[i - 1].focus();
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && all[i - 1]) all[i - 1].focus();
    else if (e.key === 'ArrowRight' && all[i + 1]) all[i + 1].focus();
  });
  document.getElementById('code-more').addEventListener('click', (e) => {
    const n = boxes.querySelectorAll('input').length === 4 ? 8 : 4;
    setBoxes(n);
    e.target.textContent = n === 4 ? 'My code is longer than 4 digits' : 'My code is 4 digits';
    boxes.querySelector('input').focus();
  });

  let stopStorm = null;
  function showLogin(msg, setup) {
    setupMode = setup === 'here';
    if (!stopStorm && window.STORM) stopStorm = STORM.mount(document.getElementById('login'), { x: 0.5, y: 0.42, density: 9000 });
    document.getElementById('shell').hidden = true;
    document.getElementById('login').hidden = false;
    document.getElementById('setup-name').hidden = !setupMode;
    document.getElementById('code-more').hidden = setupMode;
    document.getElementById('login-title').textContent = setupMode ? 'Welcome!' : 'Team Dashboard';
    document.getElementById('login-sub').textContent = setupMode ? 'First time here. Pick a 4-digit code you will remember. You will type it every time you open the dashboard.' : setup === 'elsewhere' ? 'This store is not set up yet. Open the dashboard on the computer that runs the store to pick the owner code.' : 'Type your code.';
    document.getElementById('login-btn').textContent = setupMode ? 'Save my code and open the dashboard' : 'Sign in';
    document.getElementById('login-help').hidden = setupMode;
    setBoxes(4);
    document.querySelector('#login-form .form-error').textContent = msg || '';
    boxes.querySelector('input').focus();
  }

  async function enter(session) {
    csrf = session.csrf;
    me = session.member;
    document.body.dataset.role = me.role;
    document.getElementById('me').innerHTML = `<span class="me-av">${esc(me.name.slice(0, 1))}</span><span><strong>${esc(me.name)}</strong><small>${me.role === 'owner' ? 'Owner' : 'Team member'}</small></span>`;
    document.getElementById('login').hidden = true;
    document.getElementById('shell').hidden = false;
    if (stopStorm) { stopStorm(); stopStorm = null; }
    storeCfg = await call('GET', '/api/admin/store');
    refreshSide();
    route();
    window.dispatchEvent(new CustomEvent('ohs:signin', { detail: me }));
  }

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const err = form.querySelector('.form-error');
    const btn = document.getElementById('login-btn');
    const code = codeValue();
    err.textContent = '';
    if (code.length < boxes.querySelectorAll('input').length) {
      err.textContent = 'Type every digit of the code.';
      return;
    }
    btn.disabled = true;
    try {
      const s = setupMode
        ? await call('POST', '/api/admin/setup', { pin: code, name: form.name.value })
        : await call('POST', '/api/admin/login', { pin: code });
      await enter(s);
    } catch (ex) {
      err.textContent = ex.message;
      clearBoxes(true);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('logout').addEventListener('click', async () => {
    try {
      await call('POST', '/api/admin/logout');
    } catch {
      /* already signed out */
    }
    csrf = '';
    me = null;
    window.dispatchEvent(new CustomEvent('ohs:signout'));
    showLogin('Signed out.');
  });

  const menu = document.getElementById('menu');
  menu.addEventListener('click', () => {
    const open = document.getElementById('side').classList.toggle('open');
    menu.setAttribute('aria-expanded', open);
  });

  async function refreshSide() {
    const s = storeCfg.settings;
    document.getElementById('store-state').innerHTML = `<span class="state-dot ${s.open ? 'on' : ''}"></span>Store is <strong>${s.open ? 'open' : 'closed'}</strong>`;
    try {
      const o = await call('GET', '/api/admin/overview');
      const pill = document.getElementById('approvals-count');
      pill.textContent = o.totals.pendingApprovals;
      pill.hidden = !o.totals.pendingApprovals;
    } catch {
      /* shown elsewhere */
    }
  }

  // ------------------------------------------------------------- router --
  const TITLES = { overview: 'Overview', orders: 'Orders', approvals: 'Approvals', products: 'Products & pricing', designs: 'Designs', holiday: 'Holiday collection', settings: 'Store settings', account: 'My account', site: 'Edit the website', team: 'Team', activity: 'Activity log', brain: "Sam's brain" };
  const views = {};

  let lastHash = location.hash;
  function route() {
    if (leaveGuard && location.hash !== lastHash) {
      if (leaveGuard()) {
        history.replaceState(null, '', lastHash || '#overview');
        return;
      }
    }
    leaveGuard = null;
    lastHash = location.hash;
    const name = location.hash.slice(1).split('/')[0];
    current = views[name] ? name : 'overview';
    document.querySelectorAll('#side-nav a').forEach((a) => a.classList.toggle('active', a.dataset.v === current));
    document.getElementById('view-title').textContent = TITLES[current];
    document.getElementById('side').classList.remove('open');
    view.onclick = null;
    view.innerHTML = '<div class="loading"><span class="spinner"></span></div>';
    document.body.dataset.view = current;
    views[current]().then(() => {
      paint(view);
      window.dispatchEvent(new CustomEvent('ohs:view', { detail: current }));
    }).catch((e) => {
      view.innerHTML = `<div class="card"><p class="form-error">${esc(e.message)}</p></div>`;
    });
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => {
    if (csrf) route();
  });

  // ----------------------------------------------------------- overview --
  views.overview = async () => {
    const o = await call('GET', '/api/admin/overview');
    const t = o.totals;
    const max = Math.max(1, ...o.days.map((d) => d.revenue));
    const days30 = o.days.reduce((s, d) => s + d.revenue, 0);
    const bars = (list, total) => list.length
      ? list.map((x) => `<div class="hbar"><span class="hbar-name">${esc(x.name)}</span><span class="hbar-track"><span class="hbar-fill" data-w="${Math.max(3, Math.round((x.count / total) * 100))}%"></span></span><span class="hbar-n">${x.count}</span></div>`).join('')
      : '<p class="muted">No orders yet.</p>';
    const designThumb = (name) => {
      const d = storeCfg.designs.find((x) => x.name === name);
      return d ? `<img src="${esc(ART.designSrc(d))}" alt="">` : '';
    };
    view.innerHTML = `
      <div class="kpis">
        <div class="kpi kpi--dark"><span>Revenue</span><strong>${money2(t.revenue)}</strong><small>${money2(t.paidRevenue)} collected</small></div>
        <div class="kpi"><span>Orders</span><strong>${t.orders}</strong><small>${t.openOrders} open</small></div>
        <div class="kpi ${t.pendingApprovals ? 'kpi--alert' : ''}"><span>Needs approval</span><strong>${t.pendingApprovals}</strong><small><a href="#approvals">Review →</a></small></div>
        <div class="kpi"><span>Average order</span><strong>${money2(t.averageOrder)}</strong><small>${t.units} items sold</small></div>
      </div>
      <div class="grid-2">
        <section class="card">
          <div class="card-head"><h2>Revenue, last 30 days</h2><span class="muted">${money2(days30)}</span></div>
          <div class="chart" role="img" aria-label="Daily revenue for the last 30 days">
            ${o.days.map((d) => `<div class="col" title="${esc(fmtDate(d.date))}: ${money2(d.revenue)} · ${d.orders} order${d.orders === 1 ? '' : 's'}"><span class="bar${d.revenue ? '' : ' zero'}" data-h="${Math.round((d.revenue / max) * 100)}%"></span></div>`).join('')}
          </div>
          <div class="chart-axis"><span>${esc(fmtDate(o.days[0].date))}</span><span>Today</span></div>
        </section>
        <section class="card">
          <div class="card-head"><h2>Order status</h2></div>
          <div class="status-grid">${Object.entries(o.statusCounts).map(([k, n]) => `<a class="status-tile" href="#orders/${k}"><span class="status status--${k}">${esc(STATUS_LABEL[k])}</span><strong>${n}</strong></a>`).join('')}</div>
        </section>
      </div>
      <div class="grid-3">
        <section class="card"><div class="card-head"><h2>Popular items</h2></div>${bars(o.topProducts, Math.max(1, ...o.topProducts.map((x) => x.count)))}</section>
        <section class="card"><div class="card-head"><h2>Popular designs</h2></div>${o.topDesigns.length ? o.topDesigns.map((x) => `<div class="design-rank">${designThumb(x.name)}<span>${esc(x.name)}</span><strong>${x.count}</strong></div>`).join('') : '<p class="muted">No designs ordered yet.</p>'}</section>
        <section class="card"><div class="card-head"><h2>Sizes ordered</h2></div>${bars(o.topSizes, Math.max(1, ...o.topSizes.map((x) => x.count)))}</section>
      </div>
      <section class="card">
        <div class="card-head"><h2>Recent orders</h2><a href="#orders">All orders →</a></div>
        ${o.recent.length ? `<table class="table"><thead><tr><th>Order</th><th>Customer</th><th>Date</th><th>Status</th><th class="r">Total</th></tr></thead><tbody>
        ${o.recent.map((r) => `<tr data-open="${esc(r.id)}"><td class="mono">${esc(r.id)}</td><td>${esc(r.name)}</td><td>${esc(fmtDate(r.createdAt, true))}</td><td><span class="status status--${esc(r.status)}">${esc(r.statusLabel)}</span></td><td class="r">${money2(r.total)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Orders will show up here as soon as customers check out.</p>'}
      </section>`;
    view.querySelectorAll('[data-open]').forEach((tr) => tr.addEventListener('click', () => (location.hash = `#orders/all/${tr.dataset.open}`)));
  };

  const STATUS_LABEL = { received: 'Received', approved: 'Approved', in_production: 'In production', ready: 'Ready for pickup', completed: 'Picked up', cancelled: 'Cancelled' };

  // -------------------------------------------------------------- orders --
  const CATEGORY = { apparel: 'Team & club apparel', logo: 'Logo / branding', gift: 'Gift / ornament', signage: 'Poster / signage', stickers: 'Stickers / decals', other: 'Other' }; // stickers kept so old requests still label

  function itemText(i) {
    if (i.custom) return esc(i.note || 'Custom quote');
    if (i.merch) return [esc((ART.MERCH[i.shape] || {}).hint || i.shape), i.design && `Design: <b>${esc(i.design.name)}</b>`, i.personalization && `Personalization: <b>${esc(i.personalization)}</b>`].filter(Boolean).join(' · ');
    const parts = [`Size ${esc(i.size)}`, esc(i.colorNote ? `${i.colorName}: ${i.colorNote}` : i.colorName), esc(i.printName)];
    if (i.front) parts.push(`Front: <b>${esc(designLabel(i.front))}</b>`);
    if (i.back) parts.push(`Back: <b>${esc(designLabel(i.back))}</b>`);
    return parts.join(' · ');
  }

  function itemMock(i, viewSide) {
    if (i.custom) return '';
    if (i.merch) return ART.merch({ shape: i.shape, design: storeCfg.designs.find((x) => i.design && x.id === i.design.id) || i.design, hex: i.hex });
    const look = (d) => d && (d.other ? d : storeCfg.designs.find((x) => x.id === d.id) || d);
    return ART.mockup({ shape: i.shape, hex: i.colorHex, view: viewSide, printFront: i.printFront, printBack: i.printBack, front: look(i.front), back: look(i.back) });
  }

  views.orders = async () => {
    const [, filterArg = 'all', openId] = location.hash.slice(1).split('/');
    const orders = await call('GET', '/api/admin/orders');
    let filter = filterArg;
    let query = '';
    view.innerHTML = `
      <div class="toolbar">
        <div class="chips" id="order-filter">${['all', ...Object.keys(STATUS_LABEL)].map((k) => `<button class="chip" data-f="${k}">${k === 'all' ? 'All' : esc(STATUS_LABEL[k])} <small>${k === 'all' ? orders.length : orders.filter((o) => o.status === k).length}</small></button>`).join('')}</div>
        <input class="search" type="search" placeholder="Search name, email, order #" id="order-search">
        <a class="btn btn--outline btn--sm" href="/api/admin/orders.csv" data-owner-only>Export CSV</a>
      </div>
      <div class="split">
        <div class="card card--flush"><div id="order-list"></div></div>
        <div id="order-detail" class="detail"><div class="card empty-detail"><p class="muted">Select an order to see its details.</p></div></div>
      </div>`;
    const list = document.getElementById('order-list');
    const draw = () => {
      view.querySelectorAll('#order-filter .chip').forEach((c) => c.classList.toggle('active', c.dataset.f === filter));
      const q = query.toLowerCase();
      const rows = orders.filter((o) => (filter === 'all' || o.status === filter) && (!q || [o.id, o.customer.name, o.customer.email, o.customer.phone].join(' ').toLowerCase().includes(q)));
      list.innerHTML = rows.length
        ? `<table class="table table--click"><thead><tr><th>Order</th><th>Customer</th><th class="hide-sm">Items</th><th>Status</th><th class="r">Total</th></tr></thead><tbody>${rows.map((o) => `
          <tr data-id="${esc(o.id)}" class="${o.id === openId ? 'sel' : ''}"><td><span class="mono">${esc(o.id)}</span><small>${esc(fmtDate(o.createdAt, true))}</small></td>
          <td>${esc(o.customer.name)}${o.review === 'pending' && o.status !== 'cancelled' ? ' <span class="flag">Review</span>' : ''}<small>${esc(o.customer.email)}</small></td>
          <td class="hide-sm">${o.items.reduce((n, i) => n + i.qty, 0)}</td>
          <td><span class="status status--${esc(o.status)}">${esc(o.statusLabel)}</span></td>
          <td class="r">${money2(o.total)}${o.paid ? '<small class="paid">Paid</small>' : ''}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted pad">No orders match.</p>';
    };
    draw();
    view.querySelector('#order-filter').addEventListener('click', (e) => {
      const c = e.target.closest('[data-f]');
      if (c) { filter = c.dataset.f; draw(); }
    });
    view.querySelector('#order-search').addEventListener('input', (e) => { query = e.target.value; draw(); });
    list.addEventListener('click', (e) => {
      const tr = e.target.closest('[data-id]');
      if (!tr) return;
      list.querySelectorAll('tr').forEach((r) => r.classList.toggle('sel', r === tr));
      showOrder(orders.find((o) => o.id === tr.dataset.id), orders);
    });
    if (openId) {
      const o = orders.find((x) => x.id === openId);
      if (o) showOrder(o, orders);
    }
  };

  function showOrder(o, orders) {
    const box = document.getElementById('order-detail');
    const c = o.customer;
    box.innerHTML = `<div class="card">
      <div class="card-head"><div><h2 class="mono">${esc(o.id)}</h2><span class="muted">${esc(fmtDate(o.createdAt, true))}</span></div><span class="status status--${esc(o.status)}">${esc(o.statusLabel)}</span></div>
      ${o.anonymized ? '<p class="note">Customer details were removed from this order.</p>' : `
      <dl class="kv"><dt>Name</dt><dd>${esc(c.name)}</dd><dt>Email</dt><dd><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></dd><dt>Phone</dt><dd><a href="tel:${esc(c.phone.replace(/[^0-9+]/g, ''))}">${esc(c.phone)}</a></dd></dl>`}
      ${o.review === 'pending' && o.status !== 'cancelled' ? `<div class="review-box"><strong>Needs your approval</strong><ul>${o.reviewReasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
        <div class="row"><button class="btn btn--green btn--sm" data-review="approved">Approve</button><button class="btn btn--outline btn--sm" data-review="declined">Decline &amp; cancel</button></div></div>` : ''}
      <div class="items">${o.items.map((i) => `<div class="item"><div class="item-mock">${itemMock(i, i.printFront ? 'front' : 'back')}${!i.merch && i.printFront && i.printBack ? itemMock(i, 'back') : ''}</div>
        <div><strong>${esc(i.holidayName || i.productName)} × ${i.qty}</strong><p>${itemText(i)}</p>${i.note && !i.custom ? `<p class="cust-note">“${esc(i.note)}”</p>` : ''}</div><span>${money2(i.lineTotal)}</span></div>`).join('')}</div>
      ${o.notes ? `<div class="cust-note-box"><span>Customer note</span><p>${esc(o.notes)}</p></div>` : ''}
      ${nextStepBar(o)}
      <div class="totals"><div><span>Subtotal</span><span>${money2(o.subtotal)}</span></div>${o.adjustment ? `<div><span>${esc(o.adjustmentNote || 'Adjustment')}</span><span>${money(o.adjustment)}</span></div>` : ''}<div class="t"><span>Total</span><strong>${money2(o.total)}</strong></div></div>
      <form class="form" id="order-form">
        <div class="form-grid">
          <label class="field"><span>Status</span><select name="status">${Object.entries(STATUS_LABEL).map(([k, l]) => `<option value="${k}"${k === o.status ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="field"><span>Status note <small>(shown in history)</small></span><input name="statusNote" maxlength="300"></label>
          <label class="field"><span>Price adjustment ($)</span><input name="adjustment" type="number" step="0.01" value="${(o.adjustment / 100).toFixed(2)}"></label>
          <label class="field"><span>Adjustment reason</span><input name="adjustmentNote" maxlength="120" value="${esc(o.adjustmentNote)}"></label>
        </div>
        <label class="check"><input type="checkbox" name="paid"${o.paid ? ' checked' : ''}> Payment received</label>
        <label class="field"><span>Message to customer <small>(shown on their tracking page)</small></span><textarea name="publicNote" rows="2" maxlength="500">${esc(o.publicNote)}</textarea></label>
        <label class="field"><span>Private note <small>(only you see this)</small></span><textarea name="adminNote" rows="2" maxlength="1000">${esc(o.adminNote)}</textarea></label>
        <div class="row"><button class="btn btn--red" type="submit">Save changes</button>${o.anonymized ? '' : '<button class="btn btn--outline btn--sm push" type="button" data-anon data-owner-only>Remove customer details</button>'}</div>
      </form>
      <details class="history"><summary>History</summary><ul>${o.history.map((h) => `<li><span>${esc(fmtDate(h.at, true))}</span> ${esc(h.label)}${h.note ? ` · ${esc(h.note)}` : ''}</li>`).join('')}</ul></details>
    </div>`;
    paint(box);
    if (window.innerWidth < 1100) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const replace = (updated) => {
      Object.assign(o, updated);
      const idx = orders.findIndex((x) => x.id === o.id);
      orders[idx] = o;
      refreshSide();
      showOrder(o, orders);
      const row = document.querySelector(`#order-list tr[data-id="${CSS.escape(o.id)}"]`);
      if (row) {
        row.querySelector('.status').className = `status status--${o.status}`;
        row.querySelector('.status').textContent = o.statusLabel;
      }
    };
    box.querySelectorAll('[data-review]').forEach((b) => b.addEventListener('click', () => guard(b, async () => {
      if (b.dataset.review === 'declined' && !confirm('Decline this order and mark it cancelled?')) return;
      replace(await call('PATCH', `/api/admin/orders/${encodeURIComponent(o.id)}`, { review: b.dataset.review }));
      toast(b.dataset.review === 'approved' ? 'Order approved' : 'Order declined');
    })));
    box.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', () => guard(b, async () => {
      const prev = { status: o.status, paid: o.paid };
      const body = b.dataset.next === 'paid' ? { paid: true } : { status: b.dataset.next, statusNote: '' };
      replace(await call('PATCH', `/api/admin/orders/${encodeURIComponent(o.id)}`, body));
      toast(b.dataset.next === 'paid' ? 'Marked paid' : `Now: ${STATUS_LABEL[o.status]}`, false, {
        label: 'Undo',
        run: async () => {
          const back = b.dataset.next === 'paid' ? { paid: prev.paid } : { status: prev.status, statusNote: 'Changed back' };
          replace(await call('PATCH', `/api/admin/orders/${encodeURIComponent(o.id)}`, back));
          toast('Undone');
        },
      });
    })));
    const form = box.querySelector('#order-form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const body = { paid: form.paid.checked, adjustment: Number(f.get('adjustment') || 0), adjustmentNote: f.get('adjustmentNote'), publicNote: f.get('publicNote'), adminNote: f.get('adminNote') };
      if (f.get('status') !== o.status) Object.assign(body, { status: f.get('status'), statusNote: f.get('statusNote') });
      guard(form.querySelector('[type=submit]'), async () => {
        replace(await call('PATCH', `/api/admin/orders/${encodeURIComponent(o.id)}`, body));
        toast('Order saved');
      });
    });
    const anon = box.querySelector('[data-anon]');
    if (anon) anon.addEventListener('click', () => guard(anon, async () => {
      if (!confirm('Permanently remove this customer’s name, email, phone and notes from the order? The order and totals stay for your records.')) return;
      replace(await call('POST', `/api/admin/orders/${encodeURIComponent(o.id)}/anonymize`));
      toast('Customer details removed');
    }));
  }

  // The one obvious next thing to do with an order, as a big button.
  const NEXT_STEP = {
    received: ['approved', 'Approve order', 'Check the order, then approve it.'],
    approved: ['in_production', 'Start printing', 'Approved. Press this when printing starts.'],
    in_production: ['ready', 'Ready for pickup', 'Press this when it is printed and bagged. The customer sees it right away.'],
    ready: ['completed', 'Picked up', 'Press this when the customer has picked it up.'],
  };
  function nextStepBar(o) {
    if (o.status === 'cancelled' || (o.review === 'pending' && o.status === 'received')) return '';
    const n = NEXT_STEP[o.status];
    const paid = o.paid ? '<span class="paid-ok">✓ Paid</span>' : '<button type="button" class="btn btn--outline" data-next="paid">Mark paid</button>';
    if (!n) return `<div class="next-step next-step--done"><span><strong>All done.</strong> This order was picked up.</span>${paid}</div>`;
    return `<div class="next-step"><div><span class="next-k">Next step</span><span class="muted">${n[2]}</span></div>
      <div class="row wrap"><button type="button" class="btn btn--red btn--lg" data-next="${n[0]}">${n[1]} →</button>${paid}</div></div>`;
  }

  // ----------------------------------------------------------- approvals --
  views.approvals = async () => {
    const [orders, requests] = await Promise.all([call('GET', '/api/admin/orders'), call('GET', '/api/admin/requests')]);
    const pendingOrders = orders.filter((o) => o.review === 'pending' && o.status !== 'cancelled');
    const RS = { new: 'Needs quote', quoted: 'Quote sent', accepted: 'Accepted', declined: 'Declined', closed: 'Closed' };
    let rfilter = 'new';
    view.innerHTML = `
      <section class="card">
        <div class="card-head"><h2>Orders waiting for approval</h2><span class="muted">Special colors, custom “Other” designs and bring-your-own apparel</span></div>
        ${pendingOrders.length ? pendingOrders.map((o) => `<div class="approval">
          <div><span class="mono">${esc(o.id)}</span> · <strong>${esc(o.customer.name)}</strong> · ${money2(o.total)}<ul>${o.reviewReasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>
          <div class="row"><a class="btn btn--outline btn--sm" href="#orders/all/${esc(o.id)}">Open</a><button class="btn btn--green btn--sm" data-ok="${esc(o.id)}">Approve</button></div></div>`).join('') : '<p class="muted">Nothing waiting. Nice!</p>'}
      </section>
      <section class="card">
        <div class="card-head"><h2>Design &amp; accessory requests</h2></div>
        <div class="chips" id="req-filter">${Object.entries(RS).map(([k, l]) => `<button class="chip" data-f="${k}">${l} <small>${requests.filter((r) => r.status === k).length}</small></button>`).join('')}</div>
        <div id="req-list" class="req-list"></div>
      </section>`;
    view.querySelectorAll('[data-ok]').forEach((b) => b.addEventListener('click', () => guard(b, async () => {
      await call('PATCH', `/api/admin/orders/${encodeURIComponent(b.dataset.ok)}`, { review: 'approved' });
      toast('Order approved');
      refreshSide();
      route();
    })));
    const list = document.getElementById('req-list');
    const draw = () => {
      view.querySelectorAll('#req-filter .chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.f === rfilter);
        c.querySelector('small').textContent = requests.filter((r) => r.status === c.dataset.f).length;
      });
      const rows = requests.filter((r) => r.status === rfilter);
      list.innerHTML = rows.length ? rows.map(requestCard).join('') : '<p class="muted">No requests here.</p>';
      paint(list);
    };
    const requestCard = (r) => `<article class="req" data-id="${esc(r.id)}">
      <div class="req-head"><div><span class="tag">${esc(CATEGORY[r.category] || (r.kind === 'design' ? 'Custom design' : 'Accessory / other'))}</span><h3>${esc(r.title)}</h3>
        <span class="muted"><span class="mono">${esc(r.id)}</span> · ${esc(fmtDate(r.createdAt, true))}</span></div><span class="status status--${esc(r.status)}">${esc(RS[r.status])}</span></div>
      ${r.anonymized ? '<p class="note">Customer details removed.</p>' : `<p class="who"><strong>${esc(r.customer.name)}</strong> · <a href="mailto:${esc(r.customer.email)}">${esc(r.customer.email)}</a> · ${esc(r.customer.phone)}</p>`}
      <p class="pre desc">${esc(r.description)}</p>
      <p class="muted">${[r.productName && esc(r.productName), `Qty ${r.quantity}`, r.neededBy && `Needed by ${esc(fmtDate(r.neededBy))}`].filter(Boolean).join(' · ')}</p>
      ${r.images.length ? `<div class="ref-imgs">${r.images.map((im) => `<a href="/api/admin/requests/${esc(r.id)}/images/${im.index}" target="_blank" rel="noopener"><img src="/api/admin/requests/${esc(r.id)}/images/${im.index}" alt="Reference image ${im.index + 1}" loading="lazy"></a>`).join('')}</div>` : ''}
      ${r.quote ? `<p class="quote-line">Quote: <strong>${money2(r.quote.price)}</strong>${r.quote.note ? ` · ${esc(r.quote.note)}` : ''}</p>` : ''}
      ${r.orderId ? `<p>Order: <a class="mono" href="#orders/all/${esc(r.orderId)}">${esc(r.orderId)}</a></p>` : ''}
      ${['new', 'quoted'].includes(r.status) ? `<form class="quote-form">
        <label class="field"><span>Price ($)</span><input name="price" type="number" min="0" step="0.01" required value="${r.quote ? (r.quote.price / 100).toFixed(2) : ''}"></label>
        <label class="field grow"><span>Message with the quote</span><input name="note" maxlength="500" value="${esc(r.quote ? r.quote.note : '')}" placeholder="What's included, timing…"></label>
        <button class="btn btn--green btn--sm" type="submit">${r.quote ? 'Update quote' : 'Approve & send quote'}</button>
        <button class="btn btn--outline btn--sm" type="button" data-decline>Decline</button></form>` : ''}
      ${['declined', 'closed'].includes(r.status) ? '<button class="btn btn--outline btn--sm" data-reopen>Reopen</button>' : ''}
      ${r.status === 'accepted' ? '<button class="btn btn--outline btn--sm" data-close>Mark closed</button>' : ''}
      <details><summary>Private note${r.anonymized ? '' : ' & privacy'}</summary><div class="row"><textarea data-note rows="2" maxlength="1000">${esc(r.adminNote)}</textarea><button class="btn btn--outline btn--sm" data-save-note>Save note</button>${r.anonymized ? '' : '<button class="btn btn--outline btn--sm" data-anon data-owner-only>Remove customer details &amp; images</button>'}</div></details>
    </article>`;
    draw();
    view.querySelector('#req-filter').addEventListener('click', (e) => {
      const c = e.target.closest('[data-f]');
      if (c) { rfilter = c.dataset.f; draw(); }
    });
    const update = async (id, body, msg) => {
      const r = await call('PATCH', `/api/admin/requests/${encodeURIComponent(id)}`, body);
      requests[requests.findIndex((x) => x.id === id)] = r;
      toast(msg);
      refreshSide();
      draw();
    };
    list.addEventListener('submit', (e) => {
      e.preventDefault();
      const card = e.target.closest('[data-id]');
      const f = new FormData(e.target);
      guard(e.target.querySelector('[type=submit]'), () => update(card.dataset.id, { action: 'quote', price: f.get('price'), note: f.get('note') }, 'Quote sent to customer'));
    });
    list.addEventListener('click', (e) => {
      const card = e.target.closest('[data-id]');
      if (!card) return;
      const id = card.dataset.id;
      const b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-decline')) {
        const note = prompt('Optional message to the customer about why:') ;
        if (note === null) return;
        guard(b, () => update(id, { action: 'decline', note }, 'Request declined'));
      } else if (b.hasAttribute('data-reopen')) guard(b, () => update(id, { action: 'reopen' }, 'Request reopened'));
      else if (b.hasAttribute('data-close')) guard(b, () => update(id, { action: 'close' }, 'Request closed'));
      else if (b.hasAttribute('data-save-note')) guard(b, () => update(id, { action: 'note', adminNote: card.querySelector('[data-note]').value }, 'Note saved'));
      else if (b.hasAttribute('data-anon')) {
        if (!confirm('Permanently remove this customer’s contact details and reference images?')) return;
        guard(b, async () => {
          const r = await call('POST', `/api/admin/requests/${encodeURIComponent(id)}/anonymize`);
          requests[requests.findIndex((x) => x.id === id)] = r;
          toast('Customer details removed');
          draw();
        });
      }
    });
  };

  // --------------------------------------------------- editing helpers --
  const dollars = (c) => (c == null ? '' : (c / 100).toFixed(2));
  const checked = (b) => (b ? ' checked' : '');
  const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';
  const uniqueSlug = (base, list) => {
    let id = slugify(base);
    let n = 2;
    while (list.some((x) => x.id === id)) id = `${slugify(base).slice(0, 36)}-${n++}`;
    return id;
  };

  function collect(container) {
    return [...container.querySelectorAll('[data-row]')].map((row) => {
      const o = {};
      row.querySelectorAll('[data-k]').forEach((el) => {
        o[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value;
      });
      return o;
    });
  }

  // Sections are saved in the same shape the forms use: prices in dollars.
  const FOR_SAVE = {
    products: (list) => list.map((p) => ({ ...p, price: p.price / 100 })),
    prints: (list) => list.map((p) => ({ ...p, price: p.price / 100 })),
    sizes: (list) => list.map((x) => ({ ...x, upcharge: x.upcharge / 100 })),
    holiday: (h) => ({ ...h, items: h.items.map((i) => ({ ...i, price: i.price == null ? null : i.price / 100 })) }),
  };
  const asSaved = (section, value) => (FOR_SAVE[section] ? FOR_SAVE[section](value) : value);

  async function saveSection(section, body, btn, msg) {
    const before = JSON.parse(JSON.stringify(storeCfg[section]));
    const where = current;
    await guard(btn, async () => {
      storeCfg[section] = await call('PUT', `/api/admin/store/${section}`, body);
      refreshSide();
      toast(msg || 'Saved. The store is updated.', false, {
        label: 'Undo',
        run: async () => {
          storeCfg[section] = await call('PUT', `/api/admin/store/${section}`, asSaved(section, before));
          refreshSide();
          toast('Undone. It\'s back the way it was.');
          if (current === where) route();
        },
      });
    });
  }

  function pickImage() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = IMAGE_TYPES.join(',');
      input.onchange = () => resolve(input.files[0] || null);
      input.click();
    });
  }

  async function uploadImage(target, id, btn) {
    const file = await pickImage();
    if (!file) return null;
    if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) return toast('That is an iPhone HEIC photo. On the iPhone, choose Settings → Camera → Formats → Most Compatible, or email the photo to yourself first.', true), null;
    if (!IMAGE_TYPES.includes(file.type)) return toast('Use a PNG, JPEG or WebP image.', true), null;
    const photo = target !== 'design';
    if (file.size > (photo ? 40 : 8) * 1024 * 1024) return toast(`Images must be ${photo ? 40 : 8} MB or smaller.`, true), null;
    let entry = null;
    await guard(btn, async () => {
      let data;
      let note = '';
      if (photo) {
        data = await shrinkPhoto(file);
      } else {
        // Artwork is kept exactly as uploaded (it is used for printing).
        data = await readFile(file);
        const img = await createImageBitmap(file).catch(() => null);
        if (img && Math.max(img.width, img.height) < 1500) note = ` It is only ${Math.max(img.width, img.height)} px, so it may print blurry. Use a bigger file if you have one.`;
      }
      entry = await call('POST', '/api/admin/images', { target, id, data });
      toast(`Image uploaded.${note}`, !!note);
    });
    return entry;
  }

  // Phone photos are turned the right way up, shrunk to 1600 px and saved as
  // WebP, so they upload fast and the store loads fast.
  async function shrinkPhoto(file) {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (!img) return readFile(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    const out = c.toDataURL('image/webp', 0.86);
    return out.startsWith('data:image/webp') ? out : c.toDataURL('image/jpeg', 0.88);
  }

  // ------------------------------------------------------------ products --
  views.products = async () => {
    storeCfg = await call('GET', '/api/admin/store');
    const shapes = [['tee', 'T-shirt'], ['long', 'Long sleeve'], ['crew', 'Crewneck'], ['hoodie', 'Hoodie']];
    const productRow = (p) => `<div class="prod" data-row>
      <div class="prod-visual">${p.photo ? `<img src="${esc(p.photo)}" alt="">` : ART.garmentSvg(p.shape, '#ffffff', 'front')}</div>
      <div class="prod-fields">
        <div class="form-grid form-grid--3">
          <label class="field"><span>Name</span><input data-k="name" value="${esc(p.name)}" maxlength="60"></label>
          <label class="field"><span>Price ($)</span><input data-k="price" type="number" step="0.01" min="0" value="${dollars(p.price)}"></label>
          <label class="field"><span>Garment drawing</span><select data-k="shape">${shapes.map(([v, l]) => `<option value="${v}"${v === p.shape ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span>Description</span><textarea data-k="description" rows="2" maxlength="400">${esc(p.description)}</textarea></label>
        <div class="row wrap">
          <label class="check"><input type="checkbox" data-k="active"${checked(p.active)}> For sale</label>
          <label class="check"><input type="checkbox" data-k="popular"${checked(p.popular)}> “Most popular” badge</label>
          <label class="check"><input type="checkbox" data-k="byo"${checked(p.byo)}> Customer brings the garment</label>
          <input type="hidden" data-k="id" value="${esc(p.id)}">
          <span class="push"></span>
          <button class="btn btn--outline btn--sm" type="button" data-photo="${esc(p.id)}">${p.photo ? 'Replace photo' : 'Upload product photo'}</button>
          ${p.photo ? `<button class="btn btn--outline btn--sm" type="button" data-unphoto="${esc(p.id)}">Remove photo</button>` : ''}
          <button class="link" type="button" data-del>Remove</button>
        </div>
      </div></div>`;
    const priceRow = (p) => `<tr data-row><td><input data-k="name" value="${esc(p.name)}" maxlength="60"><input type="hidden" data-k="id" value="${esc(p.id)}"></td>
      <td><input data-k="dims" value="${esc(p.dims)}" maxlength="40"></td>
      <td><input class="num" data-k="price" type="number" step="0.01" min="0" value="${dollars(p.price)}"></td>
      <td><select data-k="front"><option value="">None</option><option value="chest"${p.front === 'chest' ? ' selected' : ''}>Chest patch</option><option value="full"${p.front === 'full' ? ' selected' : ''}>Full front</option></select></td>
      <td class="c"><input type="checkbox" data-k="back"${checked(p.back)}></td><td class="c"><input type="checkbox" data-k="active"${checked(p.active)}></td></tr>`;
    const sizeRow = (s) => `<tr data-row><td><input data-k="name" value="${esc(s.name)}" maxlength="10"></td><td><input class="num" data-k="upcharge" type="number" step="0.01" min="0" value="${dollars(s.upcharge)}"></td><td class="c"><input type="checkbox" data-k="active"${checked(s.active)}></td><td><button class="link" type="button" data-del>Remove</button></td></tr>`;
    const colorRow = (c) => `<tr data-row><td><input data-k="name" value="${esc(c.name)}" maxlength="40"><input type="hidden" data-k="id" value="${esc(c.id)}"></td>
      <td><input data-k="hex" value="${esc(c.hex || '')}" placeholder="#ffffff" maxlength="7" class="hex"></td>
      <td class="c"><input type="checkbox" data-k="special"${checked(c.special)}></td><td><input data-k="note" value="${esc(c.note || '')}" maxlength="160"></td>
      <td class="c"><input type="checkbox" data-k="active"${checked(c.active)}></td><td><button class="link" type="button" data-del>Remove</button></td></tr>`;

    view.innerHTML = `
      <p class="lead-note">Changes go live on the store as soon as you save. Prices you enter here are the prices the server charges; customers can't change them.</p>
      <section class="card"><div class="card-head"><h2>Garments</h2><div class="row"><button class="btn btn--outline btn--sm" id="add-prod">+ Add product</button><button class="btn btn--red btn--sm" id="save-prod">Save garments</button></div></div>
        <p class="muted">No product photos exist yet, so the store shows shaded garment drawings. Upload real photos here and they replace the drawing on shop cards.</p>
        <div id="prod-list">${storeCfg.products.map(productRow).join('')}</div></section>
      <section class="card"><div class="card-head"><h2>Print sizes &amp; print pricing</h2><button class="btn btn--red btn--sm" id="save-prints">Save print sizes</button></div>
        <div class="table-wrap"><table class="table table--edit" id="print-table"><thead><tr><th>Name</th><th>Size (in)</th><th>Price ($)</th><th>Front print</th><th class="c">Back print</th><th class="c">Offered</th></tr></thead><tbody>${storeCfg.prints.map(priceRow).join('')}</tbody></table></div></section>
      <div class="grid-2">
        <section class="card"><div class="card-head"><h2>Sizes</h2><div class="row"><button class="btn btn--outline btn--sm" id="add-size">+ Add</button><button class="btn btn--red btn--sm" id="save-sizes">Save sizes</button></div></div>
          <table class="table table--edit" id="size-table"><thead><tr><th>Size</th><th>Extra ($)</th><th class="c">Offered</th><th></th></tr></thead><tbody>${storeCfg.sizes.map(sizeRow).join('')}</tbody></table></section>
        <section class="card"><div class="card-head"><h2>Colors</h2><div class="row"><button class="btn btn--outline btn--sm" id="add-color">+ Add</button><button class="btn btn--red btn--sm" id="save-colors">Save colors</button></div></div>
          <p class="muted">“Special” colors ask the customer to describe the color and send the order to Approvals.</p>
          <div class="table-wrap"><table class="table table--edit" id="color-table"><thead><tr><th>Name</th><th>Swatch</th><th class="c">Special</th><th>Prompt</th><th class="c">Offered</th><th></th></tr></thead><tbody>${storeCfg.colors.map(colorRow).join('')}</tbody></table></div></section>
      </div>`;

    const prodList = document.getElementById('prod-list');
    view.onclick = (e) => {
      const del = e.target.closest('[data-del]');
      if (del && confirm('Remove this row? It is removed from the store when you save.')) del.closest('[data-row]').remove();
    };
    document.getElementById('add-prod').addEventListener('click', () => {
      const name = prompt('Product name (e.g. Quarter Zip):');
      if (!name) return;
      const list = collect(prodList);
      prodList.insertAdjacentHTML('beforeend', productRow({ id: uniqueSlug(name, list), name, price: 2000, shape: 'tee', description: '', active: false, popular: false, byo: false }));
      toast('Added. Set its price, then Save garments.');
    });
    document.getElementById('save-prod').addEventListener('click', (e) => saveSection('products', collect(prodList), e.target).then(() => views.products().then(() => paint(view))));
    prodList.addEventListener('click', async (e) => {
      const up = e.target.closest('[data-photo]');
      const rm = e.target.closest('[data-unphoto]');
      if (up && (await uploadImage('product', up.dataset.photo, up))) views.products().then(() => paint(view));
      if (rm) guard(rm, async () => { await call('POST', '/api/admin/images', { target: 'product', id: rm.dataset.unphoto, remove: true }); toast('Photo removed'); views.products().then(() => paint(view)); });
    });
    document.getElementById('save-prints').addEventListener('click', (e) => saveSection('prints', collect(document.getElementById('print-table')), e.target));
    document.getElementById('add-size').addEventListener('click', () => {
      const name = prompt('Size name (e.g. 5XL):');
      if (name) document.querySelector('#size-table tbody').insertAdjacentHTML('beforeend', sizeRow({ name, upcharge: 0, active: true }));
    });
    document.getElementById('save-sizes').addEventListener('click', (e) => saveSection('sizes', collect(document.getElementById('size-table')), e.target));
    document.getElementById('add-color').addEventListener('click', () => {
      const name = prompt('Color name (e.g. Black):');
      if (name) document.querySelector('#color-table tbody').insertAdjacentHTML('beforeend', colorRow({ id: uniqueSlug(name, storeCfg.colors), name, hex: '', special: false, note: '', active: true }));
    });
    document.getElementById('save-colors').addEventListener('click', (e) => saveSection('colors', collect(document.getElementById('color-table')), e.target));
  };

  // ------------------------------------------------------------- designs --
  views.designs = async () => {
    storeCfg = await call('GET', '/api/admin/store');
    const card = (d) => `<article class="dcard" data-row>
      <div class="dimg"><img src="${esc(ART.designSrc(d))}" alt="" data-res-for="${esc(d.id)}" data-builtin="${d.image && d.image.startsWith('/images/designs/') ? 1 : 0}"></div>
      <p class="res" id="res-${esc(d.id)}"></p>
      <input type="hidden" data-k="id" value="${esc(d.id)}">
      <label class="field"><span>Name</span><input data-k="name" value="${esc(d.name)}" maxlength="60"></label>
      <label class="field"><span>Group</span><select data-k="group">${[['classic', 'Cyclones classics'], ['sports', 'Sports'], ['holiday', 'Holiday']].map(([v, l]) => `<option value="${v}"${(d.group || 'classic') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="row wrap"><label class="check"><input type="checkbox" data-k="front"${checked(d.front)}> Front</label><label class="check"><input type="checkbox" data-k="back"${checked(d.back)}> Back</label><label class="check"><input type="checkbox" data-k="active"${checked(d.active)}> Shown</label></div>
      <label class="field"><span>Note to self</span><input data-k="note" value="${esc(d.note || '')}" maxlength="200"></label>
      ${d.note ? `<p class="warn">${esc(d.note)}</p>` : ''}
      <div class="row"><button class="btn btn--outline btn--sm" type="button" data-up="${esc(d.id)}">${d.image ? 'Replace image' : 'Upload image'}</button>${d.image && d.image.startsWith('/media/') ? `<button class="link" type="button" data-reset="${esc(d.id)}">Restore original</button>` : ''}<button class="link push" type="button" data-del>Remove</button></div>
    </article>`;
    view.innerHTML = `
      <p class="lead-note">These are the designs customers pick for front and back prints. Upload PNG (transparent background works best), JPEG or WebP, up to 8 MB. Sam Shield 1 and 2 were rebuilt from low-resolution screenshots, so replace them with the original artwork files when you have them.</p>
      <div class="toolbar"><button class="btn btn--outline btn--sm" id="add-design">+ Add design</button><span class="push"></span><button class="btn btn--red" id="save-designs">Save designs</button></div>
      <div class="dgrid" id="dgrid">${storeCfg.designs.map(card).join('')}</div>`;
    const grid = document.getElementById('dgrid');
    // Print quality hint from the file's real pixel size. A 14-inch print
    // wants roughly 2000+ px across; the built-in files were rebuilt from
    // screenshots of the old order form.
    // Built-in designs are measured by their largest copy (the @2x file).
    grid.querySelectorAll('img[data-res-for]').forEach((img) => {
      const el = document.getElementById(`res-${img.dataset.resFor}`);
      const builtin = img.dataset.builtin === '1';
      const probe = new Image();
      probe.onload = () => {
        const w = probe.naturalWidth;
        const ok = w >= 2000;
        el.className = `res ${ok || builtin ? 'res--ok' : 'res--low'}`;
        el.textContent = builtin
          ? `Web copy (${w} px). Print from the full-size artwork file.`
          : `${w} px uploaded file · ${ok ? 'good for full-size prints' : 'fine on screen; a larger original prints sharper'}`;
      };
      probe.src = builtin ? ART.designSrc({ image: img.getAttribute('src') }, true) : img.getAttribute('src');
    });
    const reload = () => views.designs().then(() => paint(view));
    document.getElementById('save-designs').addEventListener('click', (e) => saveSection('designs', collect(grid), e.target));
    document.getElementById('add-design').addEventListener('click', async (e) => {
      const name = prompt('Design name:');
      if (!name) return;
      const list = collect(grid);
      list.push({ id: uniqueSlug(name, list), name, front: true, back: true, active: false, group: 'classic', note: '' });
      await saveSection('designs', list, e.target, 'Design added. Upload its image, then tick “Shown”.');
      reload();
    });
    grid.addEventListener('click', async (e) => {
      const up = e.target.closest('[data-up]');
      const reset = e.target.closest('[data-reset]');
      const del = e.target.closest('[data-del]');
      if (up && (await uploadImage('design', up.dataset.up, up))) reload();
      if (reset) guard(reset, async () => { await call('POST', '/api/admin/images', { target: 'design', id: reset.dataset.reset, remove: true }); toast('Original restored'); reload(); });
      if (del && confirm('Remove this design? Past orders keep its name. Save to apply.')) del.closest('[data-row]').remove();
    });
  };

  // ------------------------------------------------------------- holiday --
  views.holiday = async () => {
    storeCfg = await call('GET', '/api/admin/store');
    const H = storeCfg.holiday;
    const opts = (list, sel, filter = () => true, none) => (none ? `<option value="">${none}</option>` : '') + list.filter(filter).map((x) => `<option value="${esc(x.id)}"${x.id === sel ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
    const des = (id) => storeCfg.designs.find((d) => d.id === id);
    const apparelRow = (h) => {
      const pr = storeCfg.prints.find((p) => p.id === h.printId) || storeCfg.prints[0];
      const p = storeCfg.products.find((x) => x.id === h.productId) || storeCfg.products[0];
      const computed = p.price + pr.price;
      return `<article class="hitem" data-row>
        <div class="hitem-visual">${h.photo ? `<img src="${esc(h.photo)}" alt="">` : `${pr.front ? ART.mockup({ shape: p.shape, hex: '#ffffff', view: 'front', printFront: pr.front, front: des(h.front) }) : ''}${pr.back ? ART.mockup({ shape: p.shape, hex: '#ffffff', view: 'back', printBack: true, back: des(h.back) }) : ''}`}</div>
        <div class="hitem-fields">
          <input type="hidden" data-k="id" value="${esc(h.id)}"><input type="hidden" data-k="kind" value="apparel">
          <div class="hitem-head"><span class="tag">Apparel bundle</span><label class="check"><input type="checkbox" data-k="active"${checked(h.active)}> Shown in the collection</label></div>
          <div class="form-grid"><label class="field"><span>Name</span><input data-k="name" value="${esc(h.name)}" maxlength="60"></label>
          <label class="field"><span>Price ($) <small>blank = ${money2(computed)} (garment + print)</small></span><input data-k="price" type="number" min="0" step="0.01" value="${dollars(h.price)}"></label></div>
          <label class="field"><span>Description</span><input data-k="description" value="${esc(h.description)}" maxlength="240"></label>
          <div class="form-grid form-grid--4">
            <label class="field"><span>Garment</span><select data-k="productId" data-redraw>${opts(storeCfg.products, h.productId)}</select></label>
            <label class="field"><span>Print size</span><select data-k="printId" data-redraw>${opts(storeCfg.prints, h.printId)}</select></label>
            <label class="field"><span>Front design</span><select data-k="front" data-redraw ${pr.front ? '' : 'disabled'}>${opts(storeCfg.designs, h.front, (d) => d.front, pr.front ? null : 'No front print')}</select></label>
            <label class="field"><span>Back design</span><select data-k="back" data-redraw ${pr.back ? '' : 'disabled'}>${opts(storeCfg.designs, h.back, (d) => d.back, pr.back ? null : 'No back print')}</select></label>
          </div>
          <div class="row wrap"><button class="btn btn--outline btn--sm" type="button" data-photo="${esc(h.id)}">${h.photo ? 'Replace photo' : 'Upload real photo'}</button>${h.photo ? `<button class="btn btn--outline btn--sm" type="button" data-unphoto="${esc(h.id)}">Remove photo</button>` : ''}<button class="link push" type="button" data-del>Remove</button></div>
        </div></article>`;
    };
    const merchRow = (h) => `<article class="hitem hitem--merch" data-row>
        <div class="hitem-visual">${h.photo ? `<img src="${esc(h.photo)}" alt="">` : ART.merch({ shape: h.shape, design: des(h.design), hex: h.hex || '#ffffff' })}</div>
        <div class="hitem-fields">
          <input type="hidden" data-k="id" value="${esc(h.id)}"><input type="hidden" data-k="kind" value="merch">
          <div class="hitem-head"><span class="tag">Gift / ornament</span><label class="check"><input type="checkbox" data-k="active"${checked(h.active)}> Shown in the collection</label></div>
          <div class="form-grid"><label class="field"><span>Name</span><input data-k="name" value="${esc(h.name)}" maxlength="60"></label>
          <label class="field"><span>Price ($)</span><input data-k="price" type="number" min="0" step="0.01" value="${dollars(h.price)}" required></label></div>
          <label class="field"><span>Description</span><input data-k="description" value="${esc(h.description)}" maxlength="240"></label>
          <div class="form-grid form-grid--3">
            <label class="field"><span>Item</span><select data-k="shape" data-redraw>${Object.entries(ART.MERCH).map(([k, m]) => `<option value="${k}"${k === h.shape ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
            <label class="field"><span>Design</span><select data-k="design" data-redraw>${opts(storeCfg.designs, h.design)}</select></label>
            <label class="field"><span>Item color</span><select data-k="hex" data-redraw>${storeCfg.colors.filter((c) => c.hex).map((c) => `<option value="${esc(c.hex)}"${c.hex === (h.hex || '#ffffff') ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          </div>
          <div class="form-grid"><label class="check"><input type="checkbox" data-k="personalize"${checked(h.personalize)}> Customer can add a personalization line</label>
          <label class="field"><span>Personalization prompt</span><input data-k="personalizeLabel" value="${esc(h.personalizeLabel || '')}" maxlength="60" placeholder="e.g. Name or year for the back"></label></div>
          <div class="row wrap"><button class="btn btn--outline btn--sm" type="button" data-photo="${esc(h.id)}">${h.photo ? 'Replace photo' : 'Upload real photo'}</button>${h.photo ? `<button class="btn btn--outline btn--sm" type="button" data-unphoto="${esc(h.id)}">Remove photo</button>` : ''}<button class="link push" type="button" data-del>Remove</button></div>
        </div></article>`;
    const itemRow = (h) => (h.kind === 'merch' ? merchRow(h) : apparelRow(h));
    view.innerHTML = `
      <section class="card holiday-settings" id="hset">
        <label class="switch"><input type="checkbox" id="h-enabled"${checked(H.enabled)}><span></span><strong>Holiday collection is ${H.enabled ? 'live' : 'hidden'}</strong></label>
        <div class="form-grid">
          <label class="field"><span>Title</span><input id="h-title" value="${esc(H.title)}" maxlength="60"></label>
          <label class="field"><span>Order-by date <small>(optional)</small></span><input id="h-orderby" type="date" value="${esc(H.orderBy)}"></label>
        </div>
        <label class="field"><span>Subtitle</span><input id="h-subtitle" value="${esc(H.subtitle)}" maxlength="240"></label>
      </section>
      <div class="toolbar"><h2 class="h2">Collection items</h2><span class="push"></span><button class="btn btn--outline btn--sm" id="h-add-merch">+ Gift or ornament</button><button class="btn btn--outline btn--sm" id="h-add">+ Apparel bundle</button><button class="btn btn--red" id="h-save">Save holiday collection</button></div>
      <p class="muted">Only items marked “Shown” appear on the store. Gifts are drawn items (ornament, mug, tote, framed print, card) printed with one of your designs; upload a real photo of the finished item whenever you have one.</p>
      <div id="h-items">${H.items.map(itemRow).join('')}</div>`;
    const itemsBox = document.getElementById('h-items');
    const gather = () => ({
      enabled: document.getElementById('h-enabled').checked,
      title: document.getElementById('h-title').value,
      subtitle: document.getElementById('h-subtitle').value,
      orderBy: document.getElementById('h-orderby').value,
      items: collect(itemsBox).map((h) => ({ ...h, price: h.price === '' ? null : h.price, front: h.front || null, back: h.back || null })),
    });
    const rowData = (row) => {
      const h = collect({ querySelectorAll: () => [row] })[0];
      h.price = h.price === '' ? null : Math.round(Number(h.price) * 100);
      h.photo = (storeCfg.holiday.items.find((x) => x.id === h.id) || {}).photo || null;
      return h;
    };
    itemsBox.addEventListener('change', (e) => {
      if (!e.target.matches('[data-redraw]')) return;
      const row = e.target.closest('[data-row]');
      const h = rowData(row);
      if (h.kind !== 'merch') {
        const pr = storeCfg.prints.find((p) => p.id === h.printId);
        if (pr.front && !h.front) h.front = storeCfg.designs.find((d) => d.front).id;
        if (pr.back && !h.back) h.back = storeCfg.designs.find((d) => d.back).id;
      }
      row.outerHTML = itemRow(h);
      paint(itemsBox);
    });
    itemsBox.addEventListener('click', async (e) => {
      const del = e.target.closest('[data-del]');
      const up = e.target.closest('[data-photo]');
      const rm = e.target.closest('[data-unphoto]');
      if (del && confirm('Remove this item? Save to apply.')) del.closest('[data-row]').remove();
      if (up) {
        if (!storeCfg.holiday.items.some((x) => x.id === up.dataset.photo)) return toast('Save the collection first, then upload a photo.', true);
        if (await uploadImage('holiday', up.dataset.photo, up)) views.holiday().then(() => paint(view));
      }
      if (rm) guard(rm, async () => { await call('POST', '/api/admin/images', { target: 'holiday', id: rm.dataset.unphoto, remove: true }); toast('Photo removed'); views.holiday().then(() => paint(view)); });
    });
    document.getElementById('h-add').addEventListener('click', () => {
      const name = prompt('Bundle name (e.g. Candy Cane Crewneck):');
      if (!name) return;
      const fp = storeCfg.prints.find((p) => p.front === 'full' && !p.back) || storeCfg.prints[0];
      itemsBox.insertAdjacentHTML('beforeend', apparelRow({ id: uniqueSlug(name, collect(itemsBox)), kind: 'apparel', name, description: '', productId: storeCfg.products[0].id, printId: fp.id, front: fp.front ? storeCfg.designs.find((d) => d.front).id : null, back: fp.back ? storeCfg.designs.find((d) => d.back).id : null, price: null, active: true }));
      paint(itemsBox);
    });
    document.getElementById('h-add-merch').addEventListener('click', () => {
      const name = prompt('Gift name (e.g. Cyclones Ornament):');
      if (!name) return;
      itemsBox.insertAdjacentHTML('beforeend', merchRow({ id: uniqueSlug(name, collect(itemsBox)), kind: 'merch', name, description: '', shape: 'ornament', design: storeCfg.designs[0].id, hex: '#ffffff', price: 1000, personalize: false, personalizeLabel: '', active: true }));
      paint(itemsBox);
    });
    document.getElementById('h-enabled').addEventListener('change', (e) => {
      e.target.parentElement.querySelector('strong').textContent = `Holiday collection is ${e.target.checked ? 'live' : 'hidden'}`;
    });
    document.getElementById('h-save').addEventListener('click', (e) => saveSection('holiday', gather(), e.target).then(() => views.holiday().then(() => paint(view))));
  };

  // ------------------------------------------------------------ settings --
  views.settings = async () => {
    storeCfg = await call('GET', '/api/admin/store');
    const s = storeCfg.settings;
    const annRow = (a) => `<div class="ann" data-row><input type="hidden" data-k="id" value="${esc(a.id)}"><label class="check"><input type="checkbox" data-k="active"${checked(a.active)}> Show</label><input data-k="text" value="${esc(a.text)}" maxlength="200" class="grow"><button class="link" type="button" data-del>Remove</button></div>`;
    view.innerHTML = `
      <section class="card open-card ${s.open ? 'is-open' : ''}">
        <div><h2>${s.open ? 'The store is open' : 'The store is closed'}</h2><p class="muted">${s.open ? 'Customers can place orders and send requests.' : 'Customers can browse and track orders, but checkout is turned off.'}</p></div>
        <button class="btn ${s.open ? 'btn--outline' : 'btn--green'}" id="toggle-open">${s.open ? 'Close the store' : 'Open the store'}</button>
      </section>
      <section class="card"><div class="card-head"><h2>Announcements</h2><div class="row"><button class="btn btn--outline btn--sm" id="add-ann">+ Add</button><button class="btn btn--red btn--sm" id="save-ann">Save announcements</button></div></div>
        <p class="muted">Shown in the red bar at the top of every store page.</p>
        <div id="ann-list">${storeCfg.announcements.map(annRow).join('')}</div></section>
      <section class="card"><div class="card-head"><h2>Store details</h2><button class="btn btn--red btn--sm" id="save-settings">Save details</button></div>
        <form class="form" id="settings-form">
          <div class="form-grid">
            <label class="field"><span>Store name</span><input name="storeName" value="${esc(s.storeName)}" maxlength="60"></label>
            <label class="field"><span>School</span><input name="school" value="${esc(s.school)}" maxlength="80"></label>
          </div>
          <label class="field"><span>Tagline</span><input name="tagline" value="${esc(s.tagline)}" maxlength="160"></label>
          <label class="field"><span>About the class <small>(shown on the home page)</small></span><textarea name="about" rows="3" maxlength="600">${esc(s.about || '')}</textarea></label>
          <label class="field"><span>Message shown while closed</span><textarea name="closedMessage" rows="2" maxlength="300">${esc(s.closedMessage)}</textarea></label>
          <div class="form-grid">
            <label class="field"><span>Contact email <small>(shown in the footer; gets new-order notices once email is set up)</small></span><input name="contactEmail" type="email" value="${esc(s.contactEmail)}" maxlength="254"></label>
            <label class="field"><span>Size tip</span><input name="sizeTip" value="${esc(s.sizeTip)}" maxlength="120"></label>
          </div>
          <label class="field"><span>Pickup information</span><textarea name="pickupInfo" rows="2" maxlength="400">${esc(s.pickupInfo)}</textarea></label>
          <label class="field"><span>Payment information</span><textarea name="paymentInfo" rows="2" maxlength="400">${esc(s.paymentInfo)}</textarea></label>
          <div class="row wrap"><label class="check"><input type="checkbox" name="designRequestsEnabled"${checked(s.designRequestsEnabled)}> Accept custom design requests</label>
          <label class="check"><input type="checkbox" name="accessoriesEnabled"${checked(s.accessoriesEnabled)}> Accept accessory / other requests</label></div>
        </form></section>`;
    const gather = () => {
      const f = document.getElementById('settings-form');
      const o = Object.fromEntries(new FormData(f).entries());
      o.designRequestsEnabled = f.designRequestsEnabled.checked;
      o.accessoriesEnabled = f.accessoriesEnabled.checked;
      o.open = storeCfg.settings.open;
      return o;
    };
    document.getElementById('toggle-open').addEventListener('click', async (e) => {
      const body = { ...storeCfg.settings, open: !storeCfg.settings.open };
      await saveSection('settings', body, e.target, body.open ? 'Store is open' : 'Store is closed');
      views.settings().then(() => paint(view));
    });
    document.getElementById('save-settings').addEventListener('click', (e) => saveSection('settings', gather(), e.target));
    const annList = document.getElementById('ann-list');
    document.getElementById('add-ann').addEventListener('click', () => {
      annList.insertAdjacentHTML('beforeend', annRow({ id: uniqueSlug('note-' + Date.now().toString(36), collect(annList)), text: '', active: true }));
      annList.lastElementChild.querySelector('[data-k="text"]').focus();
    });
    annList.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (del) del.closest('[data-row]').remove();
    });
    document.getElementById('save-ann').addEventListener('click', (e) => saveSection('announcements', collect(annList).filter((a) => a.text.trim()), e.target));
  };

  // ---------------------------------------------------------- Sam's brain --
  // Owner only: everything about Cyclone Sam in one place. Keys are saved on
  // the server and never shown again (only the last 4 characters).
  const MODE_NAME = { 'claude-starter': 'Claude (starter messages)', claude: 'Claude', gemini: 'Google Gemini (free)', offline: 'Offline mode' };

  views.brain = async () => {
    if (me.role !== 'owner') {
      view.innerHTML = '<div class="card"><h2>Owner only</h2><p class="muted">Only Mr. Setzer can change Sam\'s brain.</p></div>';
      return;
    }
    const ai = await call('GET', '/api/admin/ai');
    const radio = (name, value, current, title, text) => `<label class="brain-opt"><input type="radio" name="${name}" value="${value}"${current === value ? ' checked' : ''}><span><strong>${title}</strong><small>${text}</small></span></label>`;
    const u = ai.usage || {};
    const claudeLeft = ai.claude.limit > 0 ? Math.max(0, ai.claude.limit - ai.claude.used) : null;
    view.innerHTML = `
      <section class="card brain-hero">
        <img src="/images/designs/cyclone-sam-1.webp" alt="">
        <div><span class="next-k">Right now Sam is using</span><h2>${esc(MODE_NAME[ai.now] || ai.now)}</h2>
          <p class="muted">${ai.now === 'offline' ? 'Free and works without internet. Add a key below to make Sam smart.' : 'Sam understands almost anything and always asks before changing something.'}
          ${ai.claude.set && claudeLeft !== null ? ` Claude messages left: <strong>${claudeLeft} of ${ai.claude.limit}</strong>.` : ''}</p></div>
        <div class="brain-stats"><div><strong>${u.claudeMonth || 0}</strong><span>Claude messages this month</span></div><div><strong>${u.geminiMonth || 0}</strong><span>Google messages this month</span></div></div>
      </section>

      <section class="card">
        <div class="card-head"><div><h2>1. Which brain?</h2><p class="muted">Pick how Sam thinks. Change it any time.</p></div></div>
        <div class="brain-opts">
          ${radio('provider', 'auto', ai.provider, 'Automatic (recommended)', 'Claude while it has messages left, then the free Google key, then offline.')}
          ${radio('provider', 'claude', ai.provider, 'Claude only', 'The smartest. Uses your Claude key (a few cents a message).')}
          ${radio('provider', 'gemini', ai.provider, 'Google only (free)', 'Smart and free, with daily limits. Needs a Google key.')}
          ${radio('provider', 'offline', ai.provider, 'Offline only', 'Free, no internet, no keys. Understands set phrases.')}
        </div>
      </section>

      <div class="grid-2 brain-keys">
        <section class="card">
          <div class="card-head"><h2>2. Claude <span class="badge">smartest</span></h2>${ai.claude.set ? `<span class="ok-dot">Key saved ${esc(ai.claude.hint)}</span>` : ''}</div>
          <label class="field"><span>Claude key</span><input id="claude-key" autocomplete="off" spellcheck="false" placeholder="${ai.claude.set ? 'Saved. Paste a new key to replace it' : 'Starts with sk-ant-…'}"></label>
          <label class="field"><span>Messages Claude may answer <small>(then Sam moves on to Google or offline; 0 = no limit)</small></span>
            <div class="pin-row"><input id="claude-limit" type="number" min="0" max="100000" value="${ai.claude.limit}"><span class="muted small nowrap">${ai.claude.used} used</span></div></label>
          <div class="row wrap">
            ${ai.claude.set ? '<button class="btn btn--outline btn--sm" data-test="claude">Test it</button><button class="btn btn--outline btn--sm" id="reset-claude">Reset count to 0</button><button class="link danger" data-remove="claudeKey">Remove key</button>' : ''}
          </div>
          <details class="how"><summary>How do I get a Claude key?</summary><ol>
            <li>Go to <strong>console.anthropic.com</strong> and sign in (or sign up).</li>
            <li>Under <strong>Billing</strong>, add a little credit ($5 is plenty) and set a monthly limit.</li>
            <li>Go to <strong>Settings → API Keys → Create Key</strong>, copy it, paste it above and press <strong>Save</strong>.</li></ol>
            <p class="muted small">Each Sam message costs a few cents. The limit box above stops Claude after that many messages.</p></details>
        </section>
        <section class="card">
          <div class="card-head"><h2>3. Google Gemini <span class="badge badge--green">free</span></h2>${ai.gemini.set ? `<span class="ok-dot">Key saved ${esc(ai.gemini.hint)}</span>` : ''}</div>
          <label class="field"><span>Google key</span><input id="gemini-key" autocomplete="off" spellcheck="false" placeholder="${ai.gemini.set ? 'Saved. Paste a new key to replace it' : 'Starts with AIza…'}"></label>
          <div class="row wrap">${ai.gemini.set ? '<button class="btn btn--outline btn--sm" data-test="gemini">Test it</button><button class="link danger" data-remove="geminiKey">Remove key</button>' : ''}</div>
          <details class="how"${ai.gemini.set ? '' : ' open'}><summary>How do I get a free Google key? (2 minutes)</summary><ol>
            <li>Go to <strong>aistudio.google.com/apikey</strong> and sign in with a Google account.</li>
            <li>Click <strong>Create API key</strong> and copy it.</li>
            <li>Paste it above and press <strong>Save</strong>.</li></ol>
            <p class="muted small">Free, with daily limits that are plenty for a school store. On the free tier Google may use what Sam sends to improve its AI.</p></details>
        </section>
      </div>
      ${ai.starter.available ? `<p class="note">Starter key file: <strong>${ai.starter.left} of ${ai.starter.limit}</strong> starter messages left. These are used first, for owners only.</p>` : ''}

      <section class="card">
        <div class="card-head"><div><h2>4. Students</h2><p class="muted">What Sam does for team members who aren't owners.</p></div></div>
        <div class="brain-opts">
          ${radio('students', 'smart', ai.students, 'Same brain as me', 'Students get the smart brain too (uses your Claude messages or Google key).')}
          ${radio('students', 'offline', ai.students, 'Offline Sam only', 'Students get the free offline Sam. Saves your Claude messages.')}
          ${radio('students', 'off', ai.students, 'No Sam for students', 'Hide Sam from students completely.')}
        </div>
      </section>

      <section class="card">
        <div class="card-head"><div><h2>5. Sam's personality</h2><p class="muted">How Sam talks in smart mode, plus your own rules for him.</p></div></div>
        <div class="brain-opts">
          ${radio('personality', 'friendly', ai.personality, 'Friendly', 'Warm, encouraging and clear.')}
          ${radio('personality', 'short', ai.personality, 'Short', 'Straight to the point.')}
          ${radio('personality', 'fun', ai.personality, 'Fun', 'School spirit and the odd emoji.')}
        </div>
        <label class="field"><span>Your instructions for Sam <small>(optional, up to 1500 characters)</small></span>
          <textarea id="sam-notes" rows="4" maxlength="1500" placeholder="For example: Hoodie orders close December 12. Always remind students to mark orders paid. Never lower prices without asking me.">${esc(ai.notes || '')}</textarea></label>
        <p class="muted small">Sam never sends customer names, emails or phone numbers to Google or Claude, whatever the instructions say.</p>
      </section>

      <div class="save-bar"><span class="muted">Every change here is saved in the Activity log.</span><button class="btn btn--red btn--lg" id="save-brain">Save Sam's brain</button></div>`;

    const reload = () => views.brain().then(() => paint(view));
    const send = (body, btn, msg) => guard(btn, async () => {
      await call('PUT', '/api/admin/ai', body);
      toast(msg);
      window.dispatchEvent(new CustomEvent('ohs:sam-settings'));
      reload();
    });
    document.getElementById('save-brain').addEventListener('click', (e) => {
      const pick = (n) => (view.querySelector(`input[name=${n}]:checked`) || {}).value;
      const body = { provider: pick('provider'), students: pick('students'), personality: pick('personality'), notes: document.getElementById('sam-notes').value, claudeLimit: Number(document.getElementById('claude-limit').value || 0) };
      const g = document.getElementById('gemini-key').value.trim();
      const c = document.getElementById('claude-key').value.trim();
      if (g) body.geminiKey = g;
      if (c) body.claudeKey = c;
      send(body, e.target, "Sam's brain saved");
    });
    const reset = document.getElementById('reset-claude');
    if (reset) reset.addEventListener('click', (e) => send({ resetClaudeCount: true }, e.target, 'Claude count reset'));
    view.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => {
      if (!confirm('Remove this key? Sam stops using it right away.')) return;
      send({ [b.dataset.remove]: '' }, b, 'Key removed');
    }));
    view.querySelectorAll('[data-test]').forEach((b) => b.addEventListener('click', () => guard(b, async () => {
      b.textContent = 'Testing…';
      try {
        const r = await call('POST', '/api/admin/ai/test', { provider: b.dataset.test });
        UI_ALERT('It works! 🎉', `${b.dataset.test === 'claude' ? 'Claude' : 'Google'} says: “${esc(r.say)}”`);
      } finally {
        b.textContent = 'Test it';
      }
    })));
  };

  // ------------------------------------------------------------- account --
  views.account = async () => {
    const owner = me.role === 'owner';
    view.innerHTML = `
      <div class="grid-2">
        <section class="card"><h2>Change my code</h2>
          <p class="muted">You are signed in as <strong>${esc(me.name)}</strong> (${owner ? 'owner' : 'team member'}). Codes are 4 to 8 digits. Don't share your code, and don't use 1234 or 1111.</p>
          <form class="form" id="pin-form">
            <label class="field"><span>Current code</span><input type="password" name="current" inputmode="numeric" maxlength="8" autocomplete="current-password" required></label>
            <label class="field"><span>New code</span><input type="password" name="next" inputmode="numeric" maxlength="8" autocomplete="new-password" required></label>
            <label class="field"><span>Type the new code again</span><input type="password" name="again" inputmode="numeric" maxlength="8" autocomplete="new-password" required></label>
            <button class="btn btn--red" type="submit">Update code</button>
            <p class="form-error" role="alert"></p>
          </form></section>
        ${owner ? `<section class="card"><h2>Backups &amp; exports</h2>
          <p class="muted">The server also keeps a daily copy of everything in <code>data/backups/</code> for 30 days.</p>
          <div class="stack"><a class="btn btn--outline" href="/api/admin/backup">Download full backup (.json)</a><a class="btn btn--outline" href="/api/admin/orders.csv">Download orders spreadsheet (.csv)</a></div>
          <h3>Privacy</h3><p class="muted">Orders hold student names, emails and phone numbers. Use “Remove customer details” on old orders and requests once they are picked up.</p></section>`
        : `<section class="card"><h2>What you can do</h2>
          <ul class="ticks"><li>Run orders and approvals</li><li>Edit products, designs, the holiday collection and settings</li><li>Edit the website</li></ul>
          <p class="muted">Only Mr. Setzer can add or remove team members, download backups and the orders spreadsheet, or delete customer details. Every change you make is saved in the Activity log with your name.</p></section>`}
      </div>`;
    document.getElementById('pin-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      const err = f.querySelector('.form-error');
      err.textContent = '';
      if (f.next.value !== f.again.value) return (err.textContent = 'The new codes do not match.');
      guard(f.querySelector('button'), async () => {
        try {
          await call('POST', '/api/admin/me/pin', { current: f.current.value, next: f.next.value });
          f.reset();
          toast('Code updated. Your other devices were signed out.');
        } catch (ex) {
          err.textContent = ex.message;
        }
      });
    });
  };

  // ---------------------------------------------------------------- team --
  const ago = (iso) => {
    if (!iso) return 'Never';
    const s = (Date.now() - new Date(iso)) / 1000;
    if (s < 60) return 'Just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
    return fmtDate(iso, true);
  };

  views.team = async () => {
    if (me.role !== 'owner') {
      view.innerHTML = '<div class="card"><h2>Owner only</h2><p class="muted">Only Mr. Setzer can manage the team. Ask him to add someone or give out a new code.</p></div>';
      return;
    }
    const list = await call('GET', '/api/admin/team');
    const row = (m) => `<tr data-id="${esc(m.id)}" class="${m.active ? '' : 'off'}">
      <td><strong>${esc(m.name)}</strong>${m.id === me.id ? ' <span class="flag flag--soft">You</span>' : ''}<small>Added ${esc(fmtDate(m.createdAt))}</small></td>
      <td><span class="role role--${esc(m.role)}">${m.role === 'owner' ? 'Owner' : 'Team member'}</span></td>
      <td>${m.active ? '<span class="ok-dot">Can sign in</span>' : '<span class="muted">Switched off</span>'}</td>
      <td class="hide-sm">${esc(ago(m.lastLogin))}</td>
      <td class="r"><div class="row end">
        <button class="btn btn--outline btn--sm" data-pin>New code</button>
        ${m.id === me.id ? '' : `<button class="btn btn--outline btn--sm" data-toggle>${m.active ? 'Switch off' : 'Switch on'}</button>
        <button class="btn btn--outline btn--sm" data-role>${m.role === 'owner' ? 'Make team member' : 'Make owner'}</button>
        <button class="link danger" data-remove>Remove</button>`}
      </div></td></tr>`;
    view.innerHTML = `
      <section class="card">
        <div class="card-head"><div><h2>Add a team member</h2><p class="muted">Each student gets their own code. They type it to sign in, and their name goes in the activity log. They can run orders and edit the store and website, but they can't manage the team, download backups or delete customer details.</p></div></div>
        <form class="form" id="add-form">
          <div class="form-grid form-grid--3">
            <label class="field"><span>Name</span><input name="name" maxlength="40" placeholder="e.g. Ava R." required></label>
            <label class="field"><span>Their code <small>(4 to 8 digits)</small></span><div class="pin-row"><input name="pin" inputmode="numeric" maxlength="8" required autocomplete="off"><button type="button" class="btn btn--outline btn--sm" id="gen-pin">Make one</button></div></label>
            <label class="field"><span>Role</span><select name="role"><option value="staff">Team member (student)</option><option value="owner">Owner (full control)</option></select></label>
          </div>
          <div class="row"><button class="btn btn--red" type="submit">Add to team</button><p class="form-error" role="alert"></p></div>
        </form>
      </section>
      <section class="card card--flush">
        <div class="card-head pad"><h2>Team (${list.length})</h2><span class="muted">${list.filter((m) => m.active).length} can sign in</span></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th class="hide-sm">Last sign-in</th><th></th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>
      </section>
      <p class="muted small">Tip: when a student graduates or leaves the class, press <strong>Remove</strong>. Switching someone off keeps their name in the activity log but stops them signing in.</p>`;
    const reload = () => views.team().then(() => paint(view));
    const genPin = (len = 4) => {
      const a = new Uint32Array(len);
      for (;;) {
        crypto.getRandomValues(a);
        const p = Array.from(a, (x) => x % 10).join('');
        if (!/^(\d)\1+$/.test(p) && !'0123456789'.includes(p) && !'9876543210'.includes(p)) return p;
      }
    };
    const form = document.getElementById('add-form');
    document.getElementById('gen-pin').addEventListener('click', () => {
      form.pin.value = genPin(4);
      form.pin.type = 'text';
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      err.textContent = '';
      guard(form.querySelector('button[type=submit]'), async () => {
        try {
          const m = await call('POST', '/api/admin/team', { name: form.name.value, pin: form.pin.value, role: form.role.value });
          UI_ALERT(`${m.name} can now sign in`, `Give ${esc(m.name)} their code in person: <strong class="mono big">${esc(form.pin.value)}</strong><br><br>They type it on the dashboard sign-in screen and can change it under “My account”.`);
          reload();
        } catch (ex) {
          err.textContent = ex.message;
        }
      });
    });
    view.querySelector('tbody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const m = list.find((x) => x.id === tr.dataset.id);
      const btn = e.target.closest('button');
      if (!btn || !m) return;
      if (btn.hasAttribute('data-pin')) {
        const pin = genPin(4);
        if (!confirm(`Give ${m.name} the new code ${pin}? Their old code stops working${m.id === me.id ? '' : ' and they are signed out'}.`)) return;
        guard(btn, async () => {
          await call('PATCH', `/api/admin/team/${m.id}`, { pin });
          UI_ALERT('New code', `${esc(m.name)}'s new code is <strong class="mono big">${esc(pin)}</strong>. Give it to them in person.`);
          reload();
        });
      } else if (btn.hasAttribute('data-toggle')) {
        guard(btn, async () => { await call('PATCH', `/api/admin/team/${m.id}`, { active: !m.active }); toast(`${m.name} ${m.active ? 'switched off' : 'switched on'}`); reload(); });
      } else if (btn.hasAttribute('data-role')) {
        if (m.role === 'owner') {
          guard(btn, async () => { await call('PATCH', `/api/admin/team/${m.id}`, { role: 'staff' }); toast(`${m.name} is now a team member`); reload(); });
        } else {
          if (!confirm(`Make ${m.name} an owner? Owners have full control: the team, backups and customer details.`)) return;
          guard(btn, async () => { await call('PATCH', `/api/admin/team/${m.id}`, { role: 'owner' }); toast(`${m.name} is now an owner`); reload(); });
        }
      } else if (btn.hasAttribute('data-remove')) {
        if (!confirm(`Remove ${m.name} from the team? They won't be able to sign in. Their past changes stay in the activity log.`)) return;
        guard(btn, async () => { await call('DELETE', `/api/admin/team/${m.id}`); toast(`${m.name} removed`); reload(); });
      }
    });
  };

  // A simple message box (PINs are shown once, so they need more than a toast).
  function UI_ALERT(title, html) {
    const d = document.createElement('dialog');
    d.className = 'dlg';
    d.innerHTML = `<h2>${esc(title)}</h2><p>${html}</p><div class="row end"><button class="btn btn--red" value="ok">Got it</button></div>`;
    d.querySelector('button').addEventListener('click', () => d.close());
    d.addEventListener('close', () => d.remove());
    document.body.appendChild(d);
    d.showModal();
  }

  // ------------------------------------------------------------ activity --
  views.activity = async () => {
    const list = await call('GET', '/api/admin/activity');
    const people = [...new Set(list.map((a) => a.who))];
    let who = 'all';
    view.innerHTML = `
      <section class="card card--flush">
        <div class="card-head pad"><div><h2>Who changed what</h2><p class="muted">Every sign-in and change on this dashboard, newest first. Nobody can edit or delete this list.</p></div>
          <select id="act-who" class="search"><option value="all">Everyone</option>${people.map((p) => `<option>${esc(p)}</option>`).join('')}</select></div>
        <div id="act-list"></div>
      </section>`;
    const draw = () => {
      const rows = list.filter((a) => who === 'all' || a.who === who);
      document.getElementById('act-list').innerHTML = rows.length
        ? `<ol class="activity">${rows.map((a) => `<li><span class="act-who role--${esc(a.role)}">${esc(a.who.slice(0, 1))}</span><div><strong>${esc(a.who)}</strong> ${esc(a.what.charAt(0).toLowerCase() + a.what.slice(1))}<small>${esc(ago(a.at))}</small></div></li>`).join('')}</ol>`
        : '<p class="muted pad">Nothing yet.</p>';
    };
    draw();
    document.getElementById('act-who').addEventListener('change', (e) => { who = e.target.value; draw(); });
  };

  // ------------------------------------------------------- site editor --
  // The team edits a copy of the home page layout. Every keystroke is sent to
  // the store preview on the right; nothing goes live until "Publish".
  const BLOCK_INFO = {
    paths: { name: 'Where to start', hint: 'Three big cards: Shop, Customize and Design Studio.' },
    recent: { name: 'Recently customized', hint: 'Only shows for visitors who already made something.' },
    marquee: { name: 'Scrolling designs banner', hint: 'A moving strip of every design.' },
    lineup: { name: 'The lineup', hint: 'All the shirts and hoodies.', titled: true },
    about: { name: 'About the store', hint: 'The “About the class” text from Store settings.', titled: true },
    designs: { name: 'Featured designs', hint: 'Pick which designs show below.', titled: true },
    studio: { name: 'Design Studio', hint: 'Custom request cards (hidden if requests are off).', titled: true },
    holiday: { name: 'Holiday banner', hint: 'Shows when the holiday collection is turned on.' },
    how: { name: 'How it works', hint: 'The four ordering steps.', titled: true },
  };
  const SPOT_LINKS = [['#/customize', 'Customize page'], ['#/shop', 'Shop page'], ['#/designs', 'All designs'], ['#/studio', 'Design Studio'], ['#/holiday', 'Holiday collection'], ['#/track', 'Track an order'], ['#/help', 'Pickup & payment']];

  views.site = async () => {
    storeCfg = await call('GET', '/api/admin/store');
    const saved = JSON.stringify({ hero: storeCfg.site.hero, blocks: storeCfg.site.blocks, featured: storeCfg.site.featured });
    let draft = JSON.parse(saved);
    let device = 'desktop';
    const designs = storeCfg.designs.filter((d) => d.active);
    const designOpts = (sel, side, blank) => `${blank ? `<option value="">${blank}</option>` : ''}${designs.filter((d) => !side || d[side]).map((d) => `<option value="${esc(d.id)}"${d.id === sel ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}`;
    const inp = (path, val, max, ph = '') => `<input data-p="${path}" value="${esc(val || '')}" maxlength="${max}" placeholder="${esc(ph)}">`;

    view.innerHTML = `
      <div class="site-top">
        <div><strong>Edit the home page.</strong> <span class="muted">Changes show in the preview right away. Customers only see them after you press Publish.</span></div>
        <div class="row"><span class="save-state" id="save-state"></span><button class="btn btn--outline btn--sm" id="site-undo">Undo all</button><button class="btn btn--red" id="site-save">Publish changes</button></div>
      </div>
      <div class="site-grid">
        <div class="site-panel" id="site-panel"></div>
        <div class="site-preview">
          <div class="preview-bar"><span class="dots"><i></i><i></i><i></i></span><span class="preview-url">Home page preview</span>
            <div class="seg" role="group" aria-label="Preview size"><button data-dev="desktop" class="on">Computer</button><button data-dev="phone">Phone</button></div></div>
          <div class="preview-stage" id="preview-stage"><iframe id="preview" title="Store preview" src="/?preview=1#/"></iframe></div>
        </div>
      </div>`;
    const panel = document.getElementById('site-panel');
    const frame = document.getElementById('preview');
    const state = document.getElementById('save-state');
    let focus = null;

    const dirty = () => JSON.stringify(draft) !== saved;
    const push = () => {
      try {
        frame.contentWindow.postMessage({ type: 'ohs-site-draft', site: draft, focus }, location.origin);
      } catch {
        /* preview still loading */
      }
      focus = null;
      state.textContent = dirty() ? 'Unpublished changes' : 'Everything is published';
      state.classList.toggle('warn', dirty());
    };
    let t;
    const pushSoon = () => { clearTimeout(t); t = setTimeout(push, 120); };
    if (previewReady) window.removeEventListener('message', previewReady);
    previewReady = (e) => {
      if (e.origin !== location.origin || e.source !== frame.contentWindow || (e.data || {}).type !== 'ohs-preview-ready') return;
      push();
    };
    window.addEventListener('message', previewReady);

    const blockCard = (b, i) => {
      const n = draft.blocks.length;
      const moves = `<div class="blk-moves"><button type="button" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button type="button" data-down="${i}" ${i === n - 1 ? 'disabled' : ''} aria-label="Move down">↓</button></div>`;
      if (b.type === 'spotlight') {
        return `<div class="blk blk--spot ${b.on ? '' : 'off'}" data-i="${i}">
          <div class="blk-head">${moves}<div class="blk-name"><strong>★ ${esc(b.title || 'Spotlight block')}</strong><small>Your own block</small></div>
            <label class="switch"><input type="checkbox" data-p="blocks.${i}.on"${b.on ? ' checked' : ''}><span></span><em>${b.on ? 'Showing' : 'Hidden'}</em></label></div>
          <div class="blk-body">
            <div class="form-grid">
              <label class="field"><span>Small label above</span>${inp(`blocks.${i}.kicker`, b.kicker, 40, 'e.g. New this week')}</label>
              <label class="field"><span>Color</span><select data-p="blocks.${i}.style">${[['light', 'White'], ['dark', 'Black'], ['red', 'Cyclone red']].map(([v, l]) => `<option value="${v}"${b.style === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
            </div>
            <label class="field"><span>Headline</span>${inp(`blocks.${i}.title`, b.title, 80, 'e.g. Senior hoodies are here')}</label>
            <label class="field"><span>Text</span><textarea data-p="blocks.${i}.text" rows="3" maxlength="400" placeholder="A sentence or two.">${esc(b.text || '')}</textarea></label>
            <div class="form-grid">
              <label class="field"><span>Design to show</span><select data-p="blocks.${i}.design">${designOpts(b.design, 'front', 'No picture')}</select></label>
              <label class="field"><span>Button text <small>(blank = no button)</small></span>${inp(`blocks.${i}.button`, b.button, 30, 'e.g. Get yours')}</label>
            </div>
            <label class="field"><span>Button goes to</span><select data-p="blocks.${i}.link">${SPOT_LINKS.map(([v, l]) => `<option value="${v}"${b.link === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
            <button type="button" class="link danger" data-del="${i}">Delete this block</button>
          </div></div>`;
      }
      const info = BLOCK_INFO[b.id] || { name: b.id, hint: '' };
      return `<div class="blk ${b.on ? '' : 'off'}" data-i="${i}">
        <div class="blk-head">${moves}<div class="blk-name"><strong>${esc(info.name)}</strong><small>${esc(info.hint)}</small></div>
          <label class="switch"><input type="checkbox" data-p="blocks.${i}.on"${b.on ? ' checked' : ''}><span></span><em>${b.on ? 'Showing' : 'Hidden'}</em></label></div>
        ${info.titled ? `<div class="blk-body">
          <label class="field"><span>Heading</span>${inp(`blocks.${i}.title`, b.title, 80)}</label>
          <label class="field"><span>Line under the heading</span>${inp(`blocks.${i}.sub`, b.sub, 240)}</label>
          ${b.id === 'designs' ? `<div class="field"><span>Which designs? <small>(tap to pick up to 12; none picked = the first 8)</small></span><div class="feat-grid">${designs.map((d) => `<button type="button" class="feat ${draft.featured.includes(d.id) ? 'on' : ''}" data-feat="${esc(d.id)}" title="${esc(d.name)}"><img src="${esc(ART.designSrc(d))}" alt="${esc(d.name)}" loading="lazy"><i>${draft.featured.indexOf(d.id) + 1 || ''}</i></button>`).join('')}</div></div>` : ''}
        </div>` : ''}
      </div>`;
    };

    const draw = () => {
      const h = draft.hero;
      panel.innerHTML = `
        <section class="card blk-hero">
          <div class="card-head"><h2>Top of the page</h2><button type="button" class="link" data-focus="hero">Show in preview</button></div>
          <div class="hero-words">
            <label class="field"><span>Big word 1</span>${inp('hero.line1', h.line1, 18)}</label>
            <label class="field"><span>Big word 2</span>${inp('hero.line2', h.line2, 18)}</label>
            <label class="field"><span>Red word</span>${inp('hero.accent', h.accent, 18)}</label>
          </div>
          <label class="field"><span>Small line above <small>(blank = school name)</small></span>${inp('hero.eyebrow', h.eyebrow, 70, `${storeCfg.settings.school} · Student-run print studio`)}</label>
          <label class="field"><span>Main button</span>${inp('hero.button', h.button, 30)}</label>
          <div class="form-grid form-grid--3">
            <label class="field"><span>Hoodie design</span><select data-p="hero.front">${designOpts(h.front, 'front')}</select></label>
            <label class="field"><span>Back of tee</span><select data-p="hero.back">${designOpts(h.back, 'back')}</select></label>
            <label class="field"><span>Little chip</span><select data-p="hero.chest">${designOpts(h.chest, 'front')}</select></label>
          </div>
          <label class="check"><input type="checkbox" data-p="hero.showFacts"${h.showFacts ? ' checked' : ''}> Show the numbers (designs, styles, price)</label>
          <p class="muted small">The sentence under the big words is the store tagline. Change it in <a href="#settings">Store settings</a>.</p>
        </section>
        <div class="blk-list-head"><h2>Page blocks</h2><span class="muted">Top to bottom, like the page. Use the arrows to move.</span></div>
        <div class="blk-list">${draft.blocks.map(blockCard).join('')}</div>
        <button type="button" class="btn btn--outline btn--block add-spot" id="add-spot" ${draft.blocks.filter((b) => b.type === 'spotlight').length >= 6 ? 'disabled' : ''}>+ Add your own block</button>
        <p class="muted small center">You can add up to 6 of your own blocks. Every publish is saved in the Activity log.</p>`;
    };
    draw();

    const setPath = (path, value) => {
      const keys = path.split('.');
      let o = draft;
      while (keys.length > 1) o = o[keys.shift()];
      o[keys[0]] = value;
    };
    panel.addEventListener('input', (e) => {
      const el = e.target.closest('[data-p]');
      if (!el) return;
      const val = el.type === 'checkbox' ? el.checked : el.value;
      setPath(el.dataset.p, val);
      if (el.type === 'checkbox' && el.closest('.switch')) {
        el.closest('.blk').classList.toggle('off', !val);
        el.parentElement.querySelector('em').textContent = val ? 'Showing' : 'Hidden';
      }
      const blk = el.closest('.blk');
      if (blk) focus = draft.blocks[blk.dataset.i].id;
      else if (el.dataset.p.startsWith('hero')) focus = 'hero';
      pushSoon();
    });
    panel.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.focus) { focus = b.dataset.focus; push(); return; }
      const swap = (i, j) => {
        [draft.blocks[i], draft.blocks[j]] = [draft.blocks[j], draft.blocks[i]];
        focus = draft.blocks[j].id;
        draw();
        pushSoon();
        const moved = panel.querySelector(`.blk[data-i="${j}"]`);
        if (moved) { moved.classList.add('flash'); moved.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      };
      if (b.dataset.up) return swap(+b.dataset.up, +b.dataset.up - 1);
      if (b.dataset.down) return swap(+b.dataset.down, +b.dataset.down + 1);
      if (b.dataset.del) {
        if (!confirm('Delete this block?')) return;
        draft.blocks.splice(+b.dataset.del, 1);
        draw();
        return pushSoon();
      }
      if (b.dataset.feat) {
        const id = b.dataset.feat;
        const at = draft.featured.indexOf(id);
        if (at >= 0) draft.featured.splice(at, 1);
        else if (draft.featured.length < 12) draft.featured.push(id);
        else return toast('You can feature up to 12 designs.', true);
        panel.querySelectorAll('[data-feat]').forEach((x) => {
          const n = draft.featured.indexOf(x.dataset.feat);
          x.classList.toggle('on', n >= 0);
          x.querySelector('i').textContent = n >= 0 ? n + 1 : '';
        });
        focus = 'designs';
        return pushSoon();
      }
      if (b.id === 'add-spot') {
        const id = `spot-${Math.random().toString(36).slice(2, 8)}`;
        draft.blocks.splice(1, 0, { id, type: 'spotlight', on: true, kicker: 'New', title: 'Your headline here', text: 'Tell customers what is new.', design: designs[0] ? designs[0].id : '', button: 'Check it out', link: '#/customize', style: 'red' });
        focus = id;
        draw();
        pushSoon();
        const card = panel.querySelector('.blk--spot');
        if (card) { card.classList.add('flash'); card.scrollIntoView({ block: 'center', behavior: 'smooth' }); card.querySelector('[data-p$=".title"]').select(); }
      }
    });
    view.querySelector('.seg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-dev]');
      if (!b) return;
      device = b.dataset.dev;
      view.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
      document.getElementById('preview-stage').classList.toggle('phone', device === 'phone');
      fit();
    });
    // "Computer" shows the real desktop layout (1280 px wide), shrunk to fit.
    const stage = document.getElementById('preview-stage');
    const fit = () => {
      if (device === 'phone' || stage.clientWidth >= 1280) {
        frame.style.width = '';
        frame.style.height = '';
        frame.style.transform = '';
        return;
      }
      const k = stage.clientWidth / 1280;
      frame.style.width = '1280px';
      frame.style.height = `${stage.clientHeight / k}px`;
      frame.style.transform = `scale(${k})`;
    };
    if (window.ResizeObserver) new ResizeObserver(fit).observe(stage);
    fit();
    document.getElementById('site-undo').addEventListener('click', () => {
      if (dirty() && !confirm('Throw away your unpublished changes?')) return;
      draft = JSON.parse(saved);
      draw();
      push();
    });
    document.getElementById('site-save').addEventListener('click', (e) => guard(e.target, async () => {
      const out = await call('PUT', '/api/admin/store/site', draft);
      storeCfg.site = out;
      toast('Published! The store home page is updated.');
      views.site().then(() => paint(view));
    }));
    leaveGuard = () => dirty() && !confirm('You have unpublished website changes. Leave anyway?');
  };

  // Cyclone Sam (sam.js) reads the dashboard through this small window.
  window.OHSAdmin = {
    me: () => me,
    store: () => storeCfg,
    call,
    view: () => current,
    setSection(section, value) { storeCfg[section] = value; },
    // Uploads a picture the same way the dashboard buttons do (photos are
    // straightened and shrunk; artwork is kept exactly as it is).
    async upload(target, id, file) {
      const data = target === 'design' ? await readFile(file) : await shrinkPhoto(file);
      return call('POST', '/api/admin/images', { target, id, data });
    },
    refreshSide: () => refreshSide(),
    go(hash) {
      if (location.hash === hash) route();
      else location.hash = hash;
    },
  };
  window.addEventListener('beforeunload', (e) => {
    if (leaveGuard && current === 'site' && document.getElementById('save-state') && document.getElementById('save-state').classList.contains('warn')) e.preventDefault();
  });

  // ---------------------------------------------------------------- boot --
  OHS.api('GET', '/api/admin/session').then((s) => (s.authenticated ? enter(s) : showLogin('', s.setup))).catch(() => showLogin());
})();
