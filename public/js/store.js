/* OHS Store storefront: a single-page app. Catalog and prices come from
   the server; the cart lives in this browser until checkout, where the
   server re-prices everything. All text from the server is escaped. */

(function () {
  const { esc, money, api, paint, readFile, fmtDate, designLabel, IMAGE_TYPES } = OHS;
  const app = document.getElementById('app');
  let cat = null;

  // ------------------------------------------------------------ catalog --
  const byId = (list, id) => (list || []).find((x) => x.id === id);
  const product = (id) => byId(cat.products, id);
  const print = (id) => byId(cat.prints, id);
  const design = (id) => byId(cat.designs, id);
  const color = (id) => byId(cat.colors, id);
  const holidayItem = (id) => cat.holiday && byId(cat.holiday.items, id);
  const sizeOf = (name) => cat.sizes.find((s) => s.name === name);
  const defaultColor = () => cat.colors.find((c) => !c.special) || cat.colors[0];
  const minPrint = () => Math.min(...cat.prints.map((p) => p.price));
  const pick = (ids) => ids.map(design).find(Boolean) || cat.designs[0];

  // Real designs chosen to show each blank in the shop (front, back).
  const SHOWCASE = {
    hoodie: ['cyclone-sam-1', 'cyclones-tornado'], crewneck: ['sam-shield-2', 'ottawa-circle'],
    'ls-tee': ['cyclones-1', 'cyclones-seniors'], 'ss-tee': ['cyclone-3', 'ottawa-circle'], byo: ['cyclones-2', 'cyclone-4'],
  };
  const showcase = (p) => {
    const [f, b] = SHOWCASE[p.id] || [];
    return { front: pick([f, 'cyclone-3']), back: pick([b, 'ottawa-circle']) };
  };

  // ---------------------------------------------------------------- cart --
  const CART_KEY = 'ohs-cart-v2';
  const cart = {
    items: [],
    load() {
      try {
        this.items = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
        if (!Array.isArray(this.items)) this.items = [];
      } catch {
        this.items = [];
      }
    },
    save() {
      try {
        localStorage.setItem(CART_KEY, JSON.stringify(this.items));
      } catch {
        /* private mode: cart lasts for this visit only */
      }
      updateCount();
    },
    add(item) {
      this.items.push({ ...item, key: Math.random().toString(36).slice(2) });
      this.save();
    },
    count() {
      return this.items.reduce((n, i) => n + (i.qty || 0), 0);
    },
  };

  function updateCount() {
    const el = document.getElementById('cart-count');
    const n = cart.count();
    el.textContent = n;
    el.classList.toggle('show', n > 0);
    const fab = document.getElementById('cart-fab');
    if (fab && cat) {
      const total = cart.items.reduce((sum, it) => sum + ((resolve(it) || {}).line || 0), 0);
      fab.querySelector('[data-fab-count]').textContent = n;
      fab.querySelector('[data-fab-total]').textContent = money(total);
      fab.hidden = n === 0;
    }
  }

  // Mirrors the server's pricing so the customer sees the price as they
  // build. The server's number is the one that counts at checkout.
  function resolve(item) {
    const h = item.holidayItemId ? holidayItem(item.holidayItemId) : null;
    if (h && h.kind === 'merch') {
      return { h, merch: true, unit: h.price, line: h.price * (item.qty || 1), design: design(h.design) };
    }
    const p = product(h ? h.productId : item.productId);
    const pr = print(h ? h.printId : item.printId);
    if (!p || !pr) return null;
    const front = h ? (h.front ? design(h.front) : null) : item.front && (item.front.other !== undefined ? item.front : design(item.front.id));
    const back = h ? (h.back ? design(h.back) : null) : item.back && (item.back.other !== undefined ? item.back : design(item.back.id));
    const c = color(item.colorId) || defaultColor();
    const s = sizeOf(item.size);
    const unit = (h ? h.price : p.price + pr.price) + (s ? s.upcharge : 0);
    return { h, p, pr, front, back, c, unit, line: unit * (item.qty || 1) };
  }

  // Visual for a cart line (browser shape) or an order item (server shape).
  function visual(item, view) {
    if (item.merch) {
      return ART.merch({ shape: item.shape, design: design(item.design && item.design.id) || item.design, hex: item.hex, photo: null });
    }
    if (item.holidayItemId || item.productId) {
      const r = resolve(item);
      if (r) {
        if (r.merch) return ART.merch({ shape: r.h.shape, design: r.design, hex: r.h.hex, photo: r.h.photo });
        return ART.mockup({ shape: r.p.shape, hex: r.c.hex, view: view || (r.pr.front ? 'front' : 'back'), printFront: r.pr.front, printBack: r.pr.back, front: r.front, back: r.back });
      }
    }
    const look = (d) => d && (d.other !== undefined ? d : design(d.id) || d);
    return ART.mockup({ shape: item.shape, hex: item.colorHex, view: view || (item.printFront ? 'front' : 'back'), printFront: item.printFront, printBack: item.printBack, front: look(item.front), back: look(item.back) });
  }

  // ------------------------------------------------------------- chrome --
  function toast(msg, action) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    if (action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = action.label;
      b.addEventListener('click', () => {
        t.classList.remove('show');
        action.run();
      });
      t.appendChild(b);
    }
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), action ? 6000 : 2600);
  }

  // ------------------------------------------------------ recently viewed --
  // The last few designs a shopper built in the customizer, kept in this
  // browser only, so they can pick up where they left off.
  const RECENT_KEY = 'ohs-recent-v1';
  const recent = {
    list() {
      try {
        const l = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
        return Array.isArray(l) ? l.filter((x) => resolve(x)) : [];
      } catch {
        return [];
      }
    },
    remember(item) {
      const sig = (x) => [x.productId, x.colorId, x.printId, x.front && (x.front.id || 'o'), x.back && (x.back.id || 'o')].join('|');
      const snap = { productId: item.productId, colorId: item.colorId, printId: item.printId, front: item.front, back: item.back, qty: 1, size: '' };
      const l = this.list().filter((x) => sig(x) !== sig(snap));
      l.unshift(snap);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(l.slice(0, 6)));
      } catch {
        /* private mode */
      }
    },
  };

  function recentStrip(title) {
    const l = recent.list();
    if (!l.length) return '';
    return `<section class="recent" aria-label="${esc(title)}"><div class="wrap">
      <div class="recent-head"><h2>${esc(title)}</h2><span class="muted">Saved on this device</span></div>
      <div class="recent-row">${l.map((x, i) => {
        const r = resolve(x);
        return `<a class="recent-card" href="#/customize/${esc(x.productId)}?recent=${i}">
          <div class="recent-art">${ART.mockup({ ...mockOptsFor(x), view: r.pr.front ? 'front' : 'back', lite: true })}</div>
          <strong>${esc(r.p.name)}</strong><small>${esc(r.c.name)} · ${esc(designLabel(r.front || r.back))}</small><span>${money(r.unit)}</span></a>`;
      }).join('')}</div></div></section>`;
  }

  function chrome() {
    const s = cat.settings;
    document.getElementById('brand-name').textContent = s.storeName;
    document.getElementById('footer-tagline').textContent = s.tagline;
    document.getElementById('year').textContent = new Date().getFullYear();
    const contact = document.getElementById('footer-contact');
    contact.innerHTML = s.contactEmail ? `<a href="mailto:${esc(s.contactEmail)}">${esc(s.contactEmail)}</a>` : '';
    document.getElementById('nav-holiday').hidden = !cat.holiday;
    const bar = document.getElementById('announce');
    const msgs = [];
    if (!s.open) msgs.push(`<strong>Store closed.</strong> ${esc(s.closedMessage)}`);
    cat.announcements.forEach((a) => msgs.push(esc(a.text)));
    bar.innerHTML = msgs.map((m) => `<div class="wrap">${m}</div>`).join('');
    bar.hidden = !msgs.length;
    bar.classList.toggle('announce--closed', !s.open);

    const btn = document.getElementById('menu-btn');
    const nav = document.getElementById('nav');
    btn.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open);
      document.body.classList.toggle('nav-open', open);
    });
    nav.addEventListener('click', (e) => {
      if (e.target.closest('a')) {
        nav.classList.remove('open');
        btn.setAttribute('aria-expanded', 'false');
        document.body.classList.remove('nav-open');
      }
    });
    window.addEventListener('scroll', () => document.body.classList.toggle('scrolled', window.scrollY > 12), { passive: true });
    const openFromHeader = (e) => {
      if (['cart', 'checkout'].includes(parseHash().name)) return;
      e.preventDefault();
      openCart(false);
    };
    document.querySelector('.cart-btn').addEventListener('click', openFromHeader);
    document.getElementById('cart-fab').addEventListener('click', openFromHeader);
    app.addEventListener('click', (e) => {
      const z = e.target.closest('[data-zoom-design]');
      if (z) {
        e.preventDefault();
        const d = design(z.dataset.zoomDesign);
        if (d) zoomDesign(d);
      }
    });
  }

  // ------------------------------------------------------------- router --
  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [pathPart, query = ''] = raw.split('?');
    const parts = pathPart.split('/').filter(Boolean).map(decodeURIComponent);
    return { name: parts[0] || 'home', args: parts.slice(1), query: new URLSearchParams(query) };
  }

  const pages = {};
  let revealer = null;
  function router() {
    const r = parseHash();
    if (stopStorm && r.name !== 'home') { stopStorm(); stopStorm = null; }
    const page = pages[r.name] || pages.notfound;
    document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === r.name));
    document.body.dataset.page = r.name;
    app.classList.remove('page-in');
    page(r);
    paint(app);
    void app.offsetWidth;
    app.classList.add('page-in');
    window.scrollTo(0, 0);
    reveal();
  }

  // Sections slide up as they enter the viewport.
  function reveal() {
    if (revealer) revealer.disconnect();
    const els = app.querySelectorAll('[data-reveal]');
    if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      els.forEach((el) => el.classList.add('is-in'));
      return;
    }
    revealer = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add('is-in');
          revealer.unobserve(e.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    els.forEach((el) => revealer.observe(el));
    // Belt and braces: anything already on screen is shown even if the
    // observer is slow (background tabs, scaled viewports).
    setTimeout(() => els.forEach((el) => { if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add('is-in'); }), 900);
  }

  const head = (eyebrow, title, sub, cls = '') => `
    <div class="section-head ${cls}" data-reveal><span class="eyebrow">${eyebrow}</span><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>`;

  const ICON = {
    zoom: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 15.5L21 21M10.5 7.5v6M7.5 10.5h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  // The four steps every order goes through, shown on each page of the flow.
  const FLOW = ['Choose', 'Customize', 'Preview', 'Checkout'];
  const flowBar = (n) => `<ol class="flow" aria-label="Ordering steps">${FLOW.map((l, i) => `<li class="${i < n ? 'done' : i === n ? 'on' : ''}"${i === n ? ' aria-current="step"' : ''}><span>${i < n ? '✓' : i + 1}</span>${l}</li>`).join('')}</ol>`;

  // Zoomable views of an artwork file at full resolution.
  function zoomDesign(d, cta = true) {
    UI.lightbox({
      title: d.name,
      slides: [{ label: 'Artwork', html: `<div class="lb-art"><img src="${esc(ART.designSrc(d, true))}" alt="${esc(d.name)} artwork"></div>` }],
      cta: cta ? { label: 'Customize with this design', href: `#/customize/hoodie?d=${d.id}` } : null,
    });
  }

  // Zoomable front / back / artwork views of a cart line or customizer state.
  function zoomItem(item, title, start) {
    const r = resolve(item);
    if (!r) return;
    const slides = [];
    if (r.merch) {
      slides.push({ label: 'Product', html: ART.merch({ shape: r.h.shape, design: r.design, hex: r.h.hex, photo: r.h.photo, hi: true }) });
      if (r.design) slides.push({ label: 'Artwork', html: `<div class="lb-art"><img src="${esc(ART.designSrc(r.design, true))}" alt=""></div>` });
    } else {
      const opts = { shape: r.p.shape, hex: r.c.hex, printFront: r.pr.front, printBack: r.pr.back, front: r.front, back: r.back, hi: true };
      if (r.pr.front) slides.push({ id: 'front', label: 'Front', html: ART.mockup({ ...opts, view: 'front' }) });
      if (r.pr.back) slides.push({ id: 'back', label: 'Back', html: ART.mockup({ ...opts, view: 'back' }) });
      if (r.front && r.front.image) slides.push({ id: 'art-front', label: 'Front artwork', html: `<div class="lb-art"><img src="${esc(ART.designSrc(r.front, true))}" alt=""></div>` });
      if (r.back && r.back.image && (!r.front || r.back.id !== r.front.id)) slides.push({ id: 'art-back', label: 'Back artwork', html: `<div class="lb-art"><img src="${esc(ART.designSrc(r.back, true))}" alt=""></div>` });
    }
    UI.lightbox({ title, slides, start: Math.max(0, slides.findIndex((x) => x.id === start)) });
  }

  // Cart drawer: opens after adding something, and from the header cart.
  function openCart(justAdded) {
    const items = cart.items.map((item) => ({ item, r: resolve(item), s: itemSummary(item) }));
    const total = items.reduce((sum, x) => sum + (x.r ? x.r.line : 0), 0);
    const d = UI.drawer('Your cart', `
      <div class="drawer-head">${justAdded ? `<span class="added">${ICON.check} Added to your cart</span>` : ''}<h2>Your cart <small>${cart.count()} item${cart.count() === 1 ? '' : 's'}</small></h2></div>
      <div class="drawer-lines">${items.length ? items.map(({ item, s }, i) => `
        <div class="drawer-line${justAdded && i === items.length - 1 ? ' is-new' : ''}"><div class="mini-thumb">${visual(item)}</div>
        <div><strong>${s.title}</strong><small>${s.lines.slice(0, 3).join(' · ')}</small><small>Qty ${item.qty}</small></div><span>${money(s.line)}</span></div>`).join('') : '<p class="muted">Your cart is empty.</p>'}</div>
      ${items.length ? `<div class="drawer-foot">
        <div class="sum-row sum-total"><span>Total</span><strong>${money(total)}</strong></div>
        <p class="fine">That's the full price. Nothing is added at checkout. ${esc(cat.settings.paymentInfo)}</p>
        <a class="btn btn--red btn--lg btn--block" href="#/checkout" data-close data-autofocus>Checkout</a>
        <div class="drawer-actions"><a class="btn btn--outline" href="#/cart" data-close>View &amp; edit cart</a><button type="button" class="btn btn--outline" data-close>Keep shopping</button></div>
      </div>` : `<div class="drawer-foot"><a class="btn btn--red btn--block" href="#/customize" data-close data-autofocus>Start customizing</a></div>`}`);
    paint(d.el);
  }

  function bumpCart() {
    const b = document.querySelector('.cart-btn');
    b.classList.remove('bump');
    void b.offsetWidth;
    b.classList.add('bump');
  }

  const GROUPS = [['all', 'All'], ['classic', 'Cyclones classics'], ['sports', 'Sports'], ['holiday', 'Holiday']];
  // Filter chips for the design groups. With a side, they drive the picker.
  function groupChips(current, side, pool = cat.designs) {
    return GROUPS.filter(([k]) => k === 'all' || pool.some((d) => d.group === k)).map(([k, l]) =>
      `<button type="button" class="chip${k === current ? ' active on' : ''}" ${side ? `data-group="${k}" data-side="${side}"` : `data-f="${k}"`}>${l} <small>${k === 'all' ? pool.length : pool.filter((d) => d.group === k).length}</small></button>`).join('');
  }

  function productCard(p, i) {
    const sc = showcase(p);
    const from = p.price + minPrint();
    const front = p.photo
      ? `<img class="product-photo" src="${esc(p.photo)}" alt="${esc(p.name)}" loading="lazy">`
      : ART.mockup({ shape: p.shape, hex: '#ffffff', view: 'front', printFront: 'full', front: sc.front });
    const back = p.photo ? '' : ART.mockup({ shape: p.shape, hex: '#ffffff', view: 'back', printBack: true, back: sc.back });
    return `<a class="product-card" href="#/customize/${esc(p.id)}" data-reveal data-delay="${i}">
      <div class="product-visual"><div class="flip"><div class="flip-front">${front}</div>${back ? `<div class="flip-back">${back}</div>` : ''}</div>
        ${p.popular ? '<span class="badge">Most popular</span>' : ''}${p.byo ? '<span class="badge badge--ghost">Print only</span>' : ''}
        ${back ? '<span class="flip-hint">Hover to see the back</span>' : ''}</div>
      <div class="product-body">
        <div class="product-title"><h3>${esc(p.name)}</h3><span class="price">from ${money(from)}</span></div>
        <span class="price-math">${p.byo ? 'You bring the shirt · print' : `Garment ${money(p.price)} + print`} from ${money(minPrint())}</span>
        <p>${esc(p.description)}</p>
        <span class="link-arrow">Customize</span>
      </div></a>`;
  }

  function designTile(d, i) {
    const where = [d.front && 'Front', d.back && 'Back'].filter(Boolean).join(' · ');
    return `<div class="design-tile" data-reveal data-delay="${i % 6}">
      <a class="tile-link" href="#/customize/hoodie?d=${esc(d.id)}">
      <div class="design-img"><img src="${esc(ART.designSrc(d))}" alt="${esc(d.name)}" loading="lazy" decoding="async"></div>
      <div class="design-meta"><strong>${esc(d.name)}</strong><span>${where} · Try it on</span></div></a>
      <button type="button" class="tile-zoom" data-zoom-design="${esc(d.id)}" aria-label="Zoom in on ${esc(d.name)}">${ICON.zoom}</button></div>`;
  }

  const marquee = () => {
    const items = cat.designs.map((d) => `<span class="mq-item"><img src="${esc(ART.designSrc(d))}" alt="" loading="lazy" decoding="async" width="40" height="40">${esc(d.name)}</span>`).join('');
    return `<div class="marquee" aria-hidden="true"><div class="mq-track">${items}${items}</div></div>`;
  };

  const STUDIO_SERVICES = [
    { id: 'apparel', title: 'Team & club apparel', text: 'Shirts and hoodies for teams, clubs, events and senior year.', shape: null },
    { id: 'logo', title: 'Logos & branding', text: 'A mark for your club, business, band or fundraiser.', shape: 'card' },
    { id: 'gift', title: 'Gifts & ornaments', text: 'Ornaments, mugs and personalized keepsakes.', shape: 'ornament' },
    { id: 'signage', title: 'Posters & signage', text: 'Event posters, banners and framed prints.', shape: 'poster' },
    { id: 'other', title: 'Something else', text: 'Totes, mugs, banners: tell us the idea. If it can be printed, we can probably make it.', shape: 'tote' },
  ];
  const STUDIO_DESIGN = { logo: 'cyclone-4', gift: 'cyclone-sam-2', signage: 'cyclones-tornado', other: 'ottawa-circle' };

  function serviceCard(s, i, link = true) {
    const d = pick([STUDIO_DESIGN[s.id], 'cyclones-1']);
    const art = s.shape ? ART.merch({ shape: s.shape, design: d, hex: '#ffffff' }) : ART.mockup({ shape: 'tee', hex: '#ffffff', view: 'front', printFront: 'full', front: pick(['cyclones-seniors', 'cyclones-2']) });
    const tag = link ? 'a' : 'div';
    return `<${tag} class="service" ${link ? `href="#/studio?category=${s.id}"` : ''} data-reveal data-delay="${i}">
      <div class="service-art">${art}</div><div class="service-body"><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p>${link ? '<span class="link-arrow">Start a request</span>' : ''}</div></${tag}>`;
  }

  // --------------------------------------------------------------- home --
  // The home page is a list of blocks the team arranges on the dashboard's
  // "Edit the website" page (cat.site). Every text comes from them, so all
  // of it is escaped.
  const SITE_DEFAULT = {
    hero: { eyebrow: '', line1: 'Wear', line2: 'the', accent: 'storm.', button: 'Start customizing', front: 'cyclone-sam-1', back: 'cyclones-tornado', chest: 'sam-shield-2', showFacts: true },
    blocks: ['paths', 'recent', 'marquee', 'lineup', 'about', 'designs', 'studio', 'holiday', 'how'].map((id) => ({ id, on: true, title: '', sub: '' })),
    featured: [],
  };
  const site = () => cat.site || SITE_DEFAULT;
  const blockText = (b, key, fallback) => (b && b[key]) || fallback;
  const teeFrom = () => money(Math.min(...cat.products.filter((p) => !p.byo).map((p) => p.price)) + minPrint());

  const HOME_BLOCKS = {
    paths: () => {
      const s = cat.settings;
      return `
    <section class="paths" aria-label="Where to start"><div class="wrap paths-grid">
      <a class="path" href="#/shop" data-reveal>
        <div class="path-art">${ART.mockup({ shape: 'tee', hex: '#ffffff', view: 'front', printFront: 'full', front: pick(['cyclone-3', 'cyclones-1']) })}</div>
        <div><span class="path-k">Shop</span><h3>Pick a shirt or hoodie</h3><p>Tees from ${teeFrom()}. Printed to order.</p><span class="link-arrow">Browse apparel</span></div></a>
      <a class="path path--red" href="#/customize" data-reveal data-delay="1">
        <div class="path-art">${ART.mockup({ shape: 'hoodie', hex: '#ffffff', view: 'front', printFront: 'full', front: pick(['cyclone-sam-1', 'cyclones-1']) })}</div>
        <div><span class="path-k">Customize</span><h3>Design yours with a live preview</h3><p>Choose color, size and artwork. See it before you buy.</p><span class="link-arrow">Start customizing</span></div></a>
      ${s.designRequestsEnabled || s.accessoriesEnabled ? `<a class="path" href="#/studio" data-reveal data-delay="2">
        <div class="path-art">${ART.merch({ shape: 'poster', design: pick(['cyclones-tornado', 'cyclones-2']), hex: '#ffffff' })}</div>
        <div><span class="path-k">Custom design</span><h3>Ask the design class for something new</h3><p>Describe your idea, add a picture, get a free quote.</p><span class="link-arrow">Request a design</span></div></a>` : ''}
    </div>
    <div class="wrap"><div class="how-strip" data-reveal>${flowBar(-1)}<span>Order in a few minutes · pay at pickup · track online</span></div></div></section>`;
    },
    recent: () => recentStrip('Pick up where you left off'),
    marquee: () => marquee(),
    lineup: (b) => `
    <section class="section"><div class="wrap">
      ${head('The lineup', esc(blockText(b, 'title', 'Pick your blank')), esc(blockText(b, 'sub', '')))}
      <div class="product-grid">${cat.products.map(productCard).join('')}</div>
    </div></section>`,
    about: (b) => {
      const s = cat.settings;
      return `
    <section class="section section--about"><div class="wrap about-grid">
      <div class="about-copy" data-reveal>
        <span class="eyebrow">Made in-house</span>
        <h2>${esc(blockText(b, 'title', 'Designed, printed and packed by students.'))}</h2>
        ${b && b.sub ? `<p class="lead-sm">${esc(b.sub)}</p>` : ''}
        <p class="pre">${esc(s.about)}</p>
        <div class="about-stats"><div><strong>${cat.designs.length}</strong><span>original designs</span></div><div><strong>${cat.prints.length}</strong><span>print options</span></div><div><strong>${cat.sizes[0].name}–${cat.sizes[cat.sizes.length - 1].name}</strong><span>sizes</span></div></div>
      </div>
      <div class="about-art" data-reveal data-delay="2">
        <div class="about-tile about-tile--a">${ART.merch({ shape: 'ornament', design: pick(['cyclone-4', 'cyclones-1']), hex: '#fff' })}</div>
        <div class="about-tile about-tile--b">${ART.mockup({ shape: 'crew', hex: '#ffffff', view: 'front', printFront: 'chest', front: pick(['sam-shield-1', 'cyclone-3']) })}</div>
        <div class="about-tile about-tile--c">${ART.merch({ shape: 'mug', design: pick(['ottawa-circle', 'cyclones-2']), hex: '#fff' })}</div>
      </div>
    </div></section>`;
    },
    designs: (b) => {
      const chosen = (site().featured || []).map(design).filter(Boolean);
      const list = chosen.length ? chosen.slice(0, 12) : cat.designs.slice(0, 8);
      return `
    <section class="section section--dark"><div class="wrap">
      ${head('The artwork', esc(blockText(b, 'title', 'Cyclones designs')), esc(blockText(b, 'sub', '')))}
      <div class="design-grid">${list.map(designTile).join('')}</div>
      <div class="center" data-reveal><a class="btn btn--ghost" href="#/designs">See all ${cat.designs.length} designs</a></div>
    </div></section>`;
    },
    studio: (b) => (cat.settings.designRequestsEnabled || cat.settings.accessoriesEnabled ? `
    <section class="section section--studio"><div class="wrap">
      ${head('Design Studio', esc(blockText(b, 'title', 'Have an idea? We design it.')), esc(blockText(b, 'sub', '')))}
      <div class="service-grid">${STUDIO_SERVICES.map((x, i) => serviceCard(x, i)).join('')}</div>
    </div></section>` : ''),
    holiday: () => {
      const H = cat.holiday;
      if (!H || !H.items.length) return '';
      return `
    <section class="section section--flush"><div class="wrap">
      <a class="holiday-banner" href="#/holiday" data-reveal>
        <div class="snow" aria-hidden="true"></div>
        <div class="holiday-copy">
          <span class="eyebrow eyebrow--light">Limited run</span>
          <h2>${esc(H.title)}</h2>
          <p>${esc(H.subtitle)}</p>
          ${H.orderBy ? `<p class="order-by">Order by ${esc(fmtDate(H.orderBy))}</p>` : ''}
          <span class="btn btn--white">Shop the collection</span>
        </div>
        <div class="holiday-art">${[...H.items.filter((h) => h.kind === 'merch').slice(0, 2), ...H.items.filter((h) => h.kind !== 'merch').slice(0, 1)].slice(0, 3).map((h) => `<div class="holiday-art-item">${visual({ holidayItemId: h.id, colorId: defaultColor().id, size: cat.sizes[0].name, qty: 1 })}</div>`).join('')}</div>
      </a>
    </div></section>`;
    },
    how: (b) => `
    <section class="section section--tint"><div class="wrap">
      ${head('How it works', esc(blockText(b, 'title', 'From idea to pickup')), esc(blockText(b, 'sub', '')))}
      <ol class="steps">
        <li data-reveal><span>01</span><h3>Choose</h3><p>Pick a tee, long sleeve, crewneck or hoodie, or bring your own blank.</p></li>
        <li data-reveal data-delay="1"><span>02</span><h3>Design</h3><p>Choose a print size and artwork and watch the preview update live.</p></li>
        <li data-reveal data-delay="2"><span>03</span><h3>Order</h3><p>Check out with your name, email and phone. No account needed.</p></li>
        <li data-reveal data-delay="3"><span>04</span><h3>Pick up</h3><p>Track your order online and grab it at school when it's ready.</p></li>
      </ol>
    </div></section>`,
    // A block the team wrote themselves.
    spotlight: (b) => {
      const d = b.design && design(b.design);
      const style = ['light', 'dark', 'red'].includes(b.style) ? b.style : 'light';
      const link = /^#\/[a-z]+$/.test(b.link || '') ? b.link : '#/customize';
      return `
    <section class="section spotlight spotlight--${style}" data-block="${esc(b.id)}"><div class="wrap spotlight-grid${d ? '' : ' spotlight-grid--text'}">
      <div class="spotlight-copy" data-reveal>
        ${b.kicker ? `<span class="eyebrow${style === 'light' ? '' : ' eyebrow--light'}">${esc(b.kicker)}</span>` : ''}
        <h2>${esc(b.title)}</h2>
        ${b.text ? `<p class="pre">${esc(b.text)}</p>` : ''}
        ${b.button ? `<a class="btn ${style === 'red' ? 'btn--white' : 'btn--red'} btn--lg" href="${esc(link)}">${esc(b.button)}</a>` : ''}
      </div>
      ${d ? `<div class="spotlight-art" data-reveal data-delay="1">${ART.mockup({ shape: 'hoodie', hex: style === 'dark' ? '#ffffff' : '#ffffff', view: 'front', printFront: 'full', front: d })}</div>` : ''}
    </div></section>`;
    },
  };

  let stopStorm = null;
  pages.home = () => {
    if (stopStorm) stopStorm();
    stopStorm = null;
    const s = cat.settings;
    const h = { ...SITE_DEFAULT.hero, ...(site().hero || {}) };
    const heroFront = pick([h.front, 'cyclone-sam-1', 'cyclones-1']);
    const heroBack = pick([h.back, 'cyclones-tornado', 'ottawa-circle']);
    const heroChest = pick([h.chest, 'sam-shield-2', 'cyclone-3']);
    const blocks = (site().blocks || SITE_DEFAULT.blocks).filter((b) => b.on);
    app.innerHTML = `
    <section class="hero">
      <div class="hero-bg" aria-hidden="true"><span class="hero-word">CYCLONES</span></div>
      <div class="wrap hero-grid">
        <div class="hero-copy">
          <span class="eyebrow eyebrow--light" data-reveal>${esc(h.eyebrow || `${s.school} · Student-run print studio`)}</span>
          <h1 data-reveal data-delay="1">${esc(h.line1)}${h.line2 ? `<br>${esc(h.line2)}` : ''}${h.accent ? ` <em class="gust">${esc(h.accent)}</em>` : ''}</h1>
          <p class="lead" data-reveal data-delay="2">${esc(s.tagline)}</p>
          <div class="hero-actions" data-reveal data-delay="3">
            <a class="btn btn--red btn--lg" href="#/customize">${esc(h.button || 'Start customizing')}</a>
            <a class="btn btn--ghost btn--lg" href="#/studio">Design Studio</a>
          </div>
          ${h.showFacts ? `<ul class="hero-facts" data-reveal data-delay="4">
            <li><strong>${cat.designs.length}</strong><span>Cyclones designs</span></li>
            <li><strong>${cat.products.filter((p) => !p.byo).length}</strong><span>Blank styles</span></li>
            <li><strong>${teeFrom()}</strong><span>Tees from</span></li>
          </ul>` : ''}
        </div>
        <div class="hero-stage" id="hero-stage" aria-hidden="true">
          <div class="hero-layer hero-layer--back" data-depth="12">${ART.mockup({ shape: 'tee', hex: '#ffffff', view: 'back', printBack: true, back: heroBack })}</div>
          <div class="hero-layer hero-layer--main" data-depth="22">${ART.mockup({ shape: 'hoodie', hex: '#ffffff', view: 'front', printFront: 'full', front: heroFront })}</div>
          <div class="hero-layer hero-layer--chip hero-chip hero-chip--a" data-depth="40"><img src="${esc(ART.designSrc(heroChest))}" alt=""><span>${esc(heroChest.name)}<small>Chest patch · 3×3</small></span></div>
          <div class="hero-layer hero-layer--chip hero-chip hero-chip--b" data-depth="34"><span class="dot"></span>Live preview as you design</div>
          <div class="hero-layer hero-layer--chip hero-chip hero-chip--c" data-depth="28">Printed at OHS</div>
        </div>
      </div>
    </section>
    ${blocks.map((b) => {
      if (b.type === 'spotlight') return HOME_BLOCKS.spotlight(b);
      const fn = HOME_BLOCKS[b.id];
      return fn ? fn(b).replace(/<(section|div)/, (m) => `${m} data-block="${esc(b.id)}"`) : '';
    }).join('\n')}`;
    parallax(document.getElementById('hero-stage'));
    if (window.STORM) stopStorm = STORM.mount(app.querySelector('.hero'), { x: 0.6, y: 0.5, density: 5200 });
  };

  // ------------------------------------------------- owner view + preview --
  // Inside the dashboard's site editor the store runs in a frame and redraws
  // the home page with the team's unsaved changes as they type.
  const PREVIEW = window.parent !== window && new URLSearchParams(location.search).has('preview');
  function listenForDrafts() {
    if (!PREVIEW) return;
    document.body.classList.add('is-preview');
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || e.source !== window.parent) return;
      const msg = e.data || {};
      if (msg.type !== 'ohs-site-draft' || !msg.site || typeof msg.site !== 'object') return;
      cat.site = msg.site;
      if (parseHash().name !== 'home') {
        location.hash = '#/';
        return;
      }
      const y = window.scrollY;
      pages.home();
      paint(app);
      app.querySelectorAll('[data-reveal]').forEach((el) => el.classList.add('is-in'));
      window.scrollTo(0, y);
      if (msg.focus) {
        const el = app.querySelector(`[data-block="${CSS.escape(msg.focus)}"]`) || (msg.focus === 'hero' ? app.querySelector('.hero') : null);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    window.parent.postMessage({ type: 'ohs-preview-ready' }, location.origin);
  }

  // When someone from the team is signed in, the store shows a slim bar
  // so they can jump straight to editing.
  async function ownerBar() {
    if (PREVIEW) return;
    let s;
    try {
      s = await api('GET', '/api/admin/session');
    } catch {
      return;
    }
    if (!s || !s.authenticated) return;
    const bar = document.createElement('div');
    bar.className = 'owner-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Team tools');
    bar.innerHTML = `<span class="owner-bar-who"><span class="owner-dot" aria-hidden="true"></span>Team view<span class="ob-name"> · ${esc(s.member.name)}</span></span>
      <a href="/admin/#site">Edit this page</a><a href="/admin/#overview">Dashboard</a><button type="button" aria-label="Hide team bar">×</button>`;
    bar.querySelector('button').addEventListener('click', () => bar.remove());
    document.body.appendChild(bar);
    document.body.classList.add('has-owner-bar');
  }

  function parallax(stage) {
    if (!stage || matchMedia('(prefers-reduced-motion: reduce)').matches || !matchMedia('(pointer: fine)').matches) return;
    const layers = stage.querySelectorAll('[data-depth]');
    const onMove = (e) => {
      const r = stage.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      layers.forEach((l) => {
        const d = Number(l.dataset.depth);
        l.style.transform = `translate3d(${(-x * d).toFixed(1)}px, ${(-y * d).toFixed(1)}px, 0)`;
      });
    };
    stage.addEventListener('mousemove', onMove);
    stage.addEventListener('mouseleave', () => layers.forEach((l) => (l.style.transform = '')));
  }

  // ----------------------------------------------------------- shop/designs --
  pages.shop = () => {
    app.innerHTML = `
      <section class="page-head"><div class="wrap">${flowBar(0)}<span class="eyebrow">Shop</span><h1>Apparel</h1>
      <p>Every piece is printed to order at OHS. Start with a blank, then add your Cyclones design.</p></div></section>
      ${recentStrip('Recently viewed')}
      <section class="section section--flush"><div class="wrap"><div class="product-grid">${cat.products.map(productCard).join('')}</div>
      ${cat.settings.accessoriesEnabled ? `<div class="callout" data-reveal><div><h3>Need something that isn't apparel?</h3><p>Ornaments, mugs, totes, posters: tell the studio what you have in mind and we'll quote it.</p></div><a class="btn btn--dark" href="#/studio?category=gift">Request an item</a></div>` : ''}
      </div></section>`;
  };

  pages.designs = () => {
    app.innerHTML = `
      <section class="page-head page-head--dark"><div class="wrap"><span class="eyebrow eyebrow--light">Artwork</span><h1>Cyclones designs</h1>
      <p>${cat.designs.length} designs from the OHS graphic design class. Tap one to try it on, or the magnifier to zoom in.</p>
      <div class="filter" role="tablist">${groupChips('all')}</div></div></section>
      <section class="section section--dark section--flush"><div class="wrap"><div class="design-grid" id="dgrid">${cat.designs.map(designTile).join('')}</div></div></section>`;
    app.querySelector('.filter').addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      app.querySelectorAll('.filter .chip').forEach((c) => c.classList.toggle('active', c === b));
      const list = cat.designs.filter((d) => b.dataset.f === 'all' || d.group === b.dataset.f);
      document.getElementById('dgrid').innerHTML = list.map(designTile).join('');
      reveal();
    });
  };

  // ---------------------------------------------------------- customize --
  let cz = null;

  // Start from the design in the link, the cart line being edited, or a
  // ready-to-buy default so the preview is never an empty shirt.
  function freshCustomizer(r) {
    const editing = r.query.get('edit') && cart.items.find((x) => x.key === r.query.get('edit') && !x.holidayItemId);
    if (editing) {
      const pr = print(editing.printId);
      return {
        ...editing, editKey: editing.key, colorNote: editing.colorNote || '', note: editing.note || '',
        view: pr && !pr.front ? 'back' : 'front', otherFront: editing.front && editing.front.other || '', otherBack: editing.back && editing.back.other || '',
      };
    }
    const again = recent.list()[Number(r.query.get('recent'))];
    if (r.query.has('recent') && again) {
      const pr = print(again.printId);
      return { ...again, colorNote: '', note: '', size: '', qty: 1, view: pr.front ? 'front' : 'back', otherFront: '', otherBack: '', editKey: null };
    }
    const p = product(r.args[0]) || cat.products.find((x) => x.popular) || cat.products[0];
    const d = design(r.query.get('d'));
    const pr = (d && !d.front ? printFor('', true) || printFor('full', true) : printFor('full', false)) || cat.prints[0];
    const fallbackFront = pick([(SHOWCASE[p.id] || [])[0], 'cyclone-sam-1']);
    return {
      productId: p.id, colorId: defaultColor().id, colorNote: '', size: '', printId: pr.id,
      front: pr.front ? { id: d && d.front ? d.id : fallbackFront.id } : null,
      back: pr.back ? (d && d.back ? { id: d.id } : null) : null,
      qty: 1, note: '', view: pr.front ? 'front' : 'back', otherFront: '', otherBack: '', editKey: null,
    };
  }

  pages.customize = (r) => {
    cz = freshCustomizer(r);
    app.innerHTML = `
      <section class="customizer"><div class="wrap">
        <div class="cz-top">${flowBar(1)}${cz.editKey ? '<span class="editing-note">Editing an item in your cart</span>' : ''}</div>
        <div class="cz-grid">
        <div class="cz-stage">
          <div class="stage-card">
            <div class="stage-top"><span class="stage-label" id="stage-label"></span>
              <button type="button" class="zoom-btn" id="zoom-btn">${ICON.zoom}<span>Zoom</span></button></div>
            <button type="button" class="stage" id="stage" aria-label="Zoom in on the preview"></button>
            <div class="stage-thumbs" id="stage-thumbs" role="tablist" aria-label="Views"></div>
            <p class="stage-note">This is your exact selection. Garment is an illustration; artwork is the real design file. Placement is lined up by hand at the OHS print shop.</p>
          </div>
          <div class="price-card" id="price-card"></div>
        </div>
        <div class="cz-panel" id="cz-panel"></div>
        </div>
      </div></section>`;
    document.getElementById('stage-thumbs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      cz.view = b.dataset.view;
      renderStage();
    });
    const zoom = () => zoomItem(czItem(), product(cz.productId).name, cz.view);
    document.getElementById('stage').addEventListener('click', zoom);
    document.getElementById('zoom-btn').addEventListener('click', zoom);
    const panel = document.getElementById('cz-panel');
    panel.addEventListener('click', onCzClick);
    panel.addEventListener('input', onCzInput);
    renderCustomizer();
  };

  function czItem() {
    return {
      productId: cz.productId, printId: cz.printId, colorId: cz.colorId, colorNote: cz.colorNote, size: cz.size,
      front: cz.front, back: cz.back, qty: cz.qty, note: cz.note,
    };
  }

  // Views offered under the stage: the garment front/back plus close-ups of
  // each chosen artwork file.
  function stageViews() {
    const pr = print(cz.printId);
    const views = [];
    if (pr.front) views.push(['front', 'Front']);
    if (pr.back) views.push(['back', 'Back']);
    const f = cz.front && cz.front.id && design(cz.front.id);
    const b = cz.back && cz.back.id && design(cz.back.id);
    if (f) views.push(['art-front', 'Front art']);
    if (b && (!f || b.id !== f.id)) views.push(['art-back', 'Back art']);
    return views;
  }

  function artHtml(view) {
    const d = design((view === 'art-front' ? cz.front : cz.back).id);
    return `<div class="art-view"><img src="${esc(ART.designSrc(d, true))}" alt="${esc(d.name)} artwork"></div>`;
  }

  function renderStage() {
    const pr = print(cz.printId);
    const views = stageViews();
    if (!views.some(([v]) => v === cz.view)) cz.view = views[0][0];
    const item = czItem();
    const stage = document.getElementById('stage');
    const isArt = cz.view.startsWith('art-');
    stage.innerHTML = isArt ? artHtml(cz.view) : ART.mockup({ ...mockOpts(item), view: cz.view });
    stage.classList.remove('flip-in');
    void stage.offsetWidth;
    stage.classList.add('flip-in');
    const sel = cz.view.endsWith('front') ? cz.front : cz.back;
    const place = cz.view === 'front' ? (pr.front === 'chest' ? 'Chest patch, 3×3 in' : 'Front, 14×14 in') : cz.view === 'back' ? 'Back, 14×14 in' : 'Artwork close-up';
    document.getElementById('stage-label').textContent = sel ? `${place} · ${designLabel(sel.other !== undefined ? sel : design(sel.id))}` : `${place} · choose a design`;
    document.getElementById('stage-thumbs').innerHTML = views.map(([v, label]) => `<button type="button" role="tab" class="thumb${v === cz.view ? ' on' : ''}" data-view="${v}" aria-selected="${v === cz.view}">${v.startsWith('art-') ? artHtml(v) : ART.mockup({ ...mockOpts(item), view: v, lite: true })}<span>${label}</span></button>`).join('');
    clearTimeout(renderStage.saveTimer);
    if (cz.touched) renderStage.saveTimer = setTimeout(() => recent.remember(item), 800);
    const r = resolve(item);
    const s = sizeOf(cz.size);
    document.getElementById('price-card').innerHTML = `
      <div class="price-thumb" aria-hidden="true">${ART.mockup({ ...mockOpts(item), view: cz.view.startsWith('art-') ? (pr.front ? 'front' : 'back') : cz.view, lite: true })}</div>
      <div class="price-lines">
        <div><span>${esc(r.p.name)}</span><span>${r.p.byo ? 'Your shirt' : money(r.p.price)}</span></div>
        <div><span>${esc(r.pr.name)} print</span><span>+${money(r.pr.price)}</span></div>
        ${s && s.upcharge ? `<div><span>Size ${esc(s.name)}</span><span>+${money(s.upcharge)}</span></div>` : ''}
        <div><span>Quantity</span><span>× ${cz.qty}</span></div>
      </div>
      <div class="price-total"><span>Total</span><strong>${money(r.line)}</strong></div>
      <p class="price-promise">Full price. Nothing is added at checkout.</p>
      <button class="btn btn--red btn--block btn--lg" id="add-btn">${cz.editKey ? 'Preview changes' : 'Preview & add to cart'}</button>
      <p class="form-error" id="cz-error" role="alert"></p>`;
    document.getElementById('add-btn').addEventListener('click', addFromCustomizer);
  }

  function mockOptsFor(item) {
    const r = resolve(item);
    return { shape: r.p.shape, hex: r.c.hex, printFront: r.pr.front, printBack: r.pr.back, front: r.front, back: r.back };
  }
  const mockOpts = mockOptsFor;

  // The five print options are offered as two simple choices: where on the
  // front (or nothing), and whether to add a back print. Each combination
  // maps onto one catalog print, so prices and server checks are unchanged.
  const FRONTS = [['chest', 'Chest patch', '3×3 in'], ['full', 'Full front', '14×14 in'], ['', 'No front print', '']];
  const printFor = (front, back) => cat.prints.find((p) => (p.front || '') === front && !!p.back === back) || null;
  function backAddOn(front) {
    const withBack = printFor(front, true);
    if (!withBack) return 0;
    const without = printFor(front, false);
    return without ? withBack.price - without.price : withBack.price;
  }

  function designPicker(side) {
    const sel = cz[side];
    const all = cat.designs.filter((d) => d[side]);
    const g = (cz.groups && cz.groups[side]) || 'all';
    const list = all.filter((d) => g === 'all' || d.group === g || (sel && sel.id === d.id));
    const isOther = sel && sel.other !== undefined;
    return `<div class="pick-groups" role="tablist" aria-label="Design groups">${groupChips(g, side, all)}</div>
    <div class="design-pick" role="radiogroup" aria-label="${side} design">
      ${list.map((d) => `<button type="button" class="pick${sel && sel.id === d.id ? ' on' : ''}" data-pick="${side}" data-id="${esc(d.id)}" aria-pressed="${sel && sel.id === d.id}" title="${esc(d.name)}">
        <img src="${esc(ART.designSrc(d))}" alt="" loading="lazy"><span>${esc(d.name)}</span></button>`).join('')}
      <button type="button" class="pick pick--other${isOther ? ' on' : ''}" data-pick="${side}" data-id="__other" aria-pressed="${isOther}"><span class="plus">+</span><span>My own idea</span></button>
    </div>
    ${isOther ? `<label class="field"><span>Describe your ${side} design</span><input type="text" maxlength="120" data-other="${side}" value="${esc(sel.other)}" placeholder="e.g. Class of 2027 with our team name"><small class="hint">The store reviews custom ideas before printing and will contact you.</small></label>` : ''}`;
  }

  function renderCustomizer(problemKey, problemText) {
    const p = product(cz.productId);
    const pr = print(cz.printId);
    const c = color(cz.colorId);
    const doneMarks = {
      garment: true, color: !c.special || !!cz.colorNote.trim(), size: !!cz.size, print: true, backprint: true, qty: true,
      front: !pr.front || (cz.front && (cz.front.other === undefined || cz.front.other.trim())), back: !pr.back || (cz.back && (cz.back.other === undefined || cz.back.other.trim())),
    };
    const step = (key, n, title, body, extra = '') => `<fieldset class="step${doneMarks[key] ? ' is-done' : ''}${problemKey === key ? ' has-error' : ''}" id="step-${key}"><legend><span class="n">${doneMarks[key] && key !== 'qty' ? '✓' : n}</span><span class="t">${title}</span>${extra}</legend>${problemKey === key ? `<p class="step-error" role="alert">${esc(problemText)}</p>` : ''}${body}</fieldset>`;
    let n = 1;
    // Live thumbnails use the shopper's current color and artwork.
    const here = mockOptsFor(czItem());
    const placeholderArt = design((SHOWCASE[p.id] || [])[0]) || cat.designs[0];
    const keys = ['garment', 'color', 'print', pr.front && 'front', pr.back && 'back', 'size'].filter(Boolean);
    const done = keys.filter((k) => doneMarks[k]).length;
    const left = keys.length - done;
    document.getElementById('cz-panel').innerHTML = `
      <div class="cz-head"><div class="cz-title"><span class="eyebrow">Customize</span><button type="button" class="link" data-restart>Start over</button></div><h1>${esc(p.name)}</h1><p>${esc(p.description)}</p>
        <div class="progress-row"><div class="progress" aria-hidden="true"><span data-w="${Math.round((done / keys.length) * 100)}%"></span></div><span>${left ? `${left} choice${left === 1 ? '' : 's'} left` : 'Ready to preview'}</span></div></div>
      ${step('garment', n++, 'Shirt style', `<div class="opt-grid">${cat.products.map((x) => `
        <button type="button" class="opt${x.id === p.id ? ' on' : ''}" data-set="productId" data-v="${esc(x.id)}" aria-pressed="${x.id === p.id}">
          <span class="opt-mini">${x.photo ? `<img src="${esc(x.photo)}" alt="">` : ART.mockup({ ...here, shape: x.shape, view: here.printFront ? 'front' : 'back', lite: true })}</span><span class="opt-name">${esc(x.name)}</span><span class="opt-price">${x.byo ? 'Print only' : money(x.price)}</span></button>`).join('')}</div>
        ${p.byo ? `<p class="hint">${esc(p.description)}</p>` : ''}`)}
      ${step('color', n++, 'Color', `<div class="color-grid">${cat.colors.map((x) => `
        <button type="button" class="color-tile${x.id === cz.colorId ? ' on' : ''}" data-set="colorId" data-v="${esc(x.id)}" aria-pressed="${x.id === cz.colorId}">
          <span class="opt-mini">${ART.mockup({ ...here, hex: x.hex, view: here.printFront ? 'front' : 'back', lite: true })}</span>
          <span class="color-name"><span class="swatch${x.hex ? '' : ' swatch--other'}"${x.hex ? ` data-bg="${esc(x.hex)}"` : ''}></span>${esc(x.name)}</span></button>`).join('')}</div>
        ${c.special ? `<label class="field"><span>${esc(c.note || 'Tell us the color you need')}</span><input type="text" maxlength="80" data-text="colorNote" value="${esc(cz.colorNote)}" required></label>` : ''}`, ` <em class="sel">${esc(c.name)}</em>`)}
      ${step('print', n++, 'Front print', `<div class="place-grid place-grid--3">${FRONTS.map(([f, name, dims]) => {
        const target = printFor(f, !!pr.back);
        const sample = { ...here, printFront: f || null, printBack: false, front: here.front || placeholderArt, lite: true };
        const on = (pr.front || '') === f;
        const price = f ? (printFor(f, false) || target || {}).price : 0;
        return `<button type="button" class="place-tile${on ? ' on' : ''}" ${target ? `data-set="printId" data-v="${esc(target.id)}"` : 'disabled'} aria-pressed="${on}">
          <span class="place-views">${ART.mockup({ ...sample, view: 'front' })}</span>
          <span class="place-name"><strong>${name}</strong><small>${dims || (target ? 'Back print only' : 'Needs a back print')}</small></span><span class="opt-row-price">${f ? `+${money(price)}` : '$0'}</span></button>`;
      }).join('')}</div>`)}
      ${pr.front ? step('front', n++, pr.front === 'chest' ? 'Chest design' : 'Front design', designPicker('front'), cz.front ? ` <em class="sel">${esc(designLabel(cz.front.other !== undefined ? cz.front : design(cz.front.id)))}</em>` : '') : ''}
      ${step('backprint', n++, 'Back print <small class="optional">optional</small>', `<div class="place-grid place-grid--2">${[false, true].map((bk) => {
        const target = printFor(pr.front || '', bk);
        const on = !!pr.back === bk;
        const sample = { ...here, printFront: null, printBack: bk, back: here.back || here.front || placeholderArt, lite: true };
        return `<button type="button" class="place-tile${on ? ' on' : ''}" ${target ? `data-set="printId" data-v="${esc(target.id)}"` : 'disabled'} aria-pressed="${on}">
          <span class="place-views">${ART.mockup({ ...sample, view: 'back' })}</span>
          <span class="place-name"><strong>${bk ? 'Add a back print' : 'No back print'}</strong><small>${bk ? `${esc((target || printFor('', true) || {}).dims || '14×14').split(' and ').pop()} in` : target ? 'Plain back' : 'Pick a front print first'}</small></span>
          <span class="opt-row-price">${bk ? `+${money(backAddOn(pr.front || ''))}` : '$0'}</span></button>`;
      }).join('')}</div><p class="hint">Only if you want one. Most shirts are front-only.</p>`)}
      ${pr.back ? step('back', n++, 'Back design', `<p class="hint hint--top">Use the same design as the front or pick a different one.${cz.front && cz.front.id && design(cz.front.id) && design(cz.front.id).back && (!cz.back || cz.back.id !== cz.front.id) ? ` <button type="button" class="link" data-same-back>Use the front design</button>` : ''}</p>${designPicker('back')}`, cz.back ? ` <em class="sel">${esc(designLabel(cz.back.other !== undefined ? cz.back : design(cz.back.id)))}</em>` : '') : ''}
      ${step('size', n++, 'Size', `<div class="chips">${cat.sizes.map((s) => `<button type="button" class="chip${s.name === cz.size ? ' on' : ''}" data-set="size" data-v="${esc(s.name)}" aria-pressed="${s.name === cz.size}">${esc(s.name)}${s.upcharge ? ` <small>+${money(s.upcharge)}</small>` : ''}</button>`).join('')}</div>
        ${cat.settings.sizeTip ? `<p class="hint">${esc(cat.settings.sizeTip)}</p>` : ''}`, cz.size ? ` <em class="sel">${esc(cz.size)}</em>` : '')}
      ${step('qty', n++, 'Quantity & notes', `<div class="qty-row"><div class="stepper"><button type="button" data-qty="-1" aria-label="Fewer">−</button><span aria-live="polite">${cz.qty}</span><button type="button" data-qty="1" aria-label="More">+</button></div></div>
        <label class="field"><span>Anything we need to know about this item? <small>(optional)</small></span><textarea rows="2" maxlength="300" data-text="note" placeholder="Name on the back, placement requests…">${esc(cz.note)}</textarea></label>`)}
      <div class="cz-bottom"><button type="button" class="btn btn--red btn--lg btn--block" data-preview>${cz.editKey ? 'Preview changes' : 'Preview & add to cart'}</button></div>`;
    paint(app);
    renderStage();
  }

  function onCzClick(e) {
    if (e.target.closest('[data-preview]')) return addFromCustomizer();
    const grp = e.target.closest('[data-group]');
    if (grp) {
      cz.groups = { ...(cz.groups || {}), [grp.dataset.side]: grp.dataset.group };
      const y = window.scrollY;
      renderCustomizer();
      window.scrollTo(0, y);
      return;
    }
    if (e.target.closest('[data-same-back]')) {
      cz.back = { id: cz.front.id };
      cz.view = 'back';
      cz.touched = true;
      const y = window.scrollY;
      renderCustomizer();
      window.scrollTo(0, y);
      return;
    }
    if (e.target.closest('[data-restart]')) {
      const before = { ...cz };
      cz = freshCustomizer({ args: [cz.productId], query: new URLSearchParams() });
      renderCustomizer();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      toast('Started over', { label: 'Undo', run: () => { cz = before; renderCustomizer(); } });
      return;
    }
    const set = e.target.closest('[data-set]');
    const pk = e.target.closest('[data-pick]');
    const qty = e.target.closest('[data-qty]');
    if (set || pk) cz.touched = true;
    if (set) {
      cz[set.dataset.set] = set.dataset.v;
      if (set.dataset.set === 'printId') {
        const pr = print(cz.printId);
        if (!pr.front) cz.front = null;
        else if (!cz.front) cz.front = { id: pick(['cyclone-sam-1', 'cyclones-1']).id };
        if (!pr.back) cz.back = null;
        cz.view = pr.front ? 'front' : 'back';
        if (pr.back && !pr.front) cz.view = 'back';
        if (pr.back && pr.front && !cz.back) cz.view = 'back';
      }
    } else if (pk) {
      const side = pk.dataset.pick;
      cz[side] = pk.dataset.id === '__other' ? { other: side === 'front' ? cz.otherFront : cz.otherBack } : { id: pk.dataset.id };
      cz.view = side;
    } else if (qty) {
      cz.qty = Math.min(100, Math.max(1, cz.qty + Number(qty.dataset.qty)));
    } else return;
    const y = window.scrollY;
    renderCustomizer();
    window.scrollTo(0, y);
    if (pk && pk.dataset.id === '__other') {
      const input = app.querySelector(`[data-other="${pk.dataset.pick}"]`);
      if (input) input.focus();
    }
  }

  function onCzInput(e) {
    const t = e.target;
    if (t.dataset.text) cz[t.dataset.text] = t.value;
    if (t.dataset.other) {
      cz[t.dataset.other] = { other: t.value };
      cz[t.dataset.other === 'front' ? 'otherFront' : 'otherBack'] = t.value;
      renderStage();
    }
  }

  function czProblem() {
    const pr = print(cz.printId);
    const c = color(cz.colorId);
    if (c.special && !cz.colorNote.trim()) return ['Tell us which color you need.', 'color'];
    if (pr.front && !cz.front) return ['Pick a design for the front.', 'front'];
    if (pr.front && cz.front.other !== undefined && !cz.front.other.trim()) return ['Describe your front design in a few words.', 'front'];
    if (pr.back && !cz.back) return ['Pick a design for the back.', 'back'];
    if (pr.back && cz.back.other !== undefined && !cz.back.other.trim()) return ['Describe your back design in a few words.', 'back'];
    if (!cz.size) return ['Pick a size.', 'size'];
    return null;
  }

  function addFromCustomizer() {
    const problem = czProblem();
    const err = document.getElementById('cz-error');
    if (!cat.settings.open) return (err.textContent = cat.settings.closedMessage);
    if (problem) {
      const y = window.scrollY;
      renderCustomizer(problem[1], problem[0]);
      window.scrollTo(0, y);
      document.getElementById('cz-error').textContent = problem[0];
      const el = document.getElementById(`step-${problem[1]}`);
      el.classList.add('shake');
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => el.classList.remove('shake'), 600);
      return;
    }
    openReview();
  }

  // The "Preview" step: exactly what will be printed, every choice, the
  // full price, and a way back to change anything.
  function openReview() {
    const item = czItem();
    const r = resolve(item);
    const sides = [r.pr.front && 'front', r.pr.back && 'back'].filter(Boolean);
    const rows = [
      ['garment', 'Shirt', r.p.name],
      ['color', 'Color', r.c.name],
      ['print', 'Print', `${r.pr.name} (${r.pr.dims} in)`],
      r.front && ['front', r.pr.front === 'chest' ? 'Chest design' : 'Front design', designLabel(r.front)],
      r.back && ['back', 'Back design', designLabel(r.back)],
      ['size', 'Size', item.size],
      ['qty', 'Quantity', String(item.qty)],
      item.note && ['qty', 'Note', item.note],
    ].filter(Boolean);
    const m = UI.modal('Preview your order', `
      <div class="review">
        <div class="review-visuals">${sides.map((v) => `<button type="button" class="review-view" data-zoom-side="${v}"><span>${v === 'front' ? 'Front' : 'Back'}</span>${ART.mockup({ ...mockOpts(item), view: v, hi: true })}<i>${ICON.zoom}</i></button>`).join('')}</div>
        <div class="review-info">
          <span class="eyebrow">Step 3 · Preview</span>
          <h2>Here's what you're ordering</h2>
          <dl class="review-list">${rows.map(([key, k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd><button type="button" class="link" data-edit="${key}">Change</button></div>`).join('')}</dl>
          <div class="review-price">
            <div><span>${esc(r.p.name)}</span><span>${r.p.byo ? 'Your shirt' : money(r.p.price)}</span></div>
            <div><span>${esc(r.pr.name)} print</span><span>+${money(r.pr.price)}</span></div>
            ${sizeOf(item.size).upcharge ? `<div><span>Size ${esc(item.size)}</span><span>+${money(sizeOf(item.size).upcharge)}</span></div>` : ''}
            <div><span>Each</span><span>${money(r.unit)}</span></div>
            <div class="t"><span>Total for ${item.qty}</span><strong>${money(r.line)}</strong></div>
            <p class="fine">That's the full price. Nothing is added at checkout. ${esc(cat.settings.paymentInfo)}</p>
          </div>
          ${(r.front && r.front.other !== undefined) || (r.back && r.back.other !== undefined) || r.p.byo ? '<p class="hint">Custom ideas and bring-your-own shirts are checked by the store before printing. We will contact you if anything changes.</p>' : ''}
          <div class="review-actions"><button type="button" class="btn btn--red btn--lg" data-confirm data-autofocus>${cz.editKey ? 'Save changes' : 'Add to cart'}</button><button type="button" class="btn btn--outline btn--lg" data-close>Keep editing</button></div>
        </div>
      </div>`);
    paint(m.el);
    m.el.addEventListener('click', (e) => {
      const z = e.target.closest('[data-zoom-side]');
      const ed = e.target.closest('[data-edit]');
      if (z) zoomItem(item, r.p.name, z.dataset.zoomSide);
      if (ed) {
        m.close();
        const el = document.getElementById(`step-${ed.dataset.edit}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('flash');
          setTimeout(() => el.classList.remove('flash'), 1200);
        }
      }
      if (e.target.closest('[data-confirm]')) {
        if (cz.editKey) {
          const i = cart.items.findIndex((x) => x.key === cz.editKey);
          if (i >= 0) cart.items[i] = { ...item, key: cz.editKey };
          cart.save();
          m.close();
          toast('Cart updated');
          location.hash = '#/cart';
          return;
        }
        cart.add(item);
        m.close();
        bumpCart();
        openCart(true);
      }
    });
  }

  // ------------------------------------------------------------ holiday --
  pages.holiday = () => {
    const H = cat.holiday;
    if (!H) return pages.notfound();
    const sizes = cat.sizes.map((s) => `<option value="${esc(s.name)}">${esc(s.name)}${s.upcharge ? ` (+${money(s.upcharge)})` : ''}</option>`).join('');
    const apparel = H.items.filter((h) => h.kind !== 'merch');
    const gifts = H.items.filter((h) => h.kind === 'merch');
    const card = (h, i) => {
      const base = { holidayItemId: h.id, colorId: defaultColor().id, size: cat.sizes[0].name, qty: 1 };
      const isMerch = h.kind === 'merch';
      const pr = isMerch ? null : print(h.printId);
      return `<article class="holiday-card${isMerch ? ' holiday-card--gift' : ''}" data-h="${esc(h.id)}" data-reveal data-delay="${i % 3}">
        <div class="holiday-visual">${isMerch ? visual(base) : `${pr.front ? visual(base, 'front') : ''}${pr.back ? visual(base, 'back') : ''}`}</div>
        <div class="holiday-body">
          <div class="product-title"><h3>${esc(h.name)}</h3><span class="price">${money(h.price)}</span></div>
          <p>${esc(h.description)}</p>
          <p class="spec">${isMerch ? esc(ART.MERCH[h.shape] ? ART.MERCH[h.shape].hint : h.shape) : `${esc(product(h.productId).name)} · ${esc(pr.name)}`}</p>
          <div class="holiday-buy">
            ${isMerch ? (h.personalize ? `<label class="field field--grow"><span>${esc(h.personalizeLabel || 'Personalization')} <small>(optional)</small></span><input type="text" maxlength="40" data-personal placeholder="e.g. Riley · 2027"></label>` : '')
              : `<label class="field field--inline"><span>Size</span><select data-size><option value="">Choose</option>${sizes}</select></label>`}
            <label class="field field--inline"><span>Qty</span><input type="number" min="1" max="100" value="1" data-qty></label>
          </div>
          <button class="btn btn--red btn--block" data-add>Add to cart</button>
          <p class="form-error" role="alert"></p>
        </div></article>`;
    };
    app.innerHTML = `
      <section class="holiday-hero"><div class="snow" aria-hidden="true"></div><div class="wrap holiday-hero-grid">
        <div><span class="eyebrow eyebrow--light" data-reveal>Limited run</span><h1 data-reveal data-delay="1">${esc(H.title)}</h1><p data-reveal data-delay="2">${esc(H.subtitle)}</p>
        ${H.orderBy ? `<p class="order-by" data-reveal data-delay="3">Order by ${esc(fmtDate(H.orderBy))} for holiday pickup</p>` : ''}</div>
        <div class="holiday-hero-art" aria-hidden="true">${gifts.slice(0, 2).map((h) => visual({ holidayItemId: h.id, qty: 1 })).join('') || apparel.slice(0, 1).map((h) => visual({ holidayItemId: h.id, colorId: defaultColor().id, size: cat.sizes[0].name, qty: 1 })).join('')}</div>
      </div></section>
      <section class="section"><div class="wrap">
        ${gifts.length ? `${head('Gifts & ornaments', 'Small gifts, big Cyclones energy', 'Printed with the same artwork as our apparel. Personalize where you see the option.')}<div class="holiday-grid holiday-grid--gifts">${gifts.map(card).join('')}</div>` : ''}
        ${apparel.length ? `${head('Holiday apparel', 'Bundled and ready to gift', 'Ready-made combinations. Just pick a size.', gifts.length ? 'mt' : '')}<div class="holiday-grid">${apparel.map(card).join('')}</div>` : ''}
        ${!H.items.length ? '<p class="empty">The holiday collection is being restocked. Check back soon!</p>' : ''}
        ${cat.settings.sizeTip && apparel.length ? `<p class="hint center">${esc(cat.settings.sizeTip)}</p>` : ''}
      </div></section>`;
    app.querySelectorAll('.holiday-card').forEach((cardEl) => {
      cardEl.querySelector('[data-add]').addEventListener('click', () => {
        const err = cardEl.querySelector('.form-error');
        const h = holidayItem(cardEl.dataset.h);
        const qty = Math.min(100, Math.max(1, parseInt(cardEl.querySelector('[data-qty]').value, 10) || 1));
        if (!cat.settings.open) return (err.textContent = cat.settings.closedMessage);
        err.textContent = '';
        if (h.kind === 'merch') {
          const personal = cardEl.querySelector('[data-personal]');
          cart.add({ holidayItemId: h.id, qty, personalization: personal ? personal.value : '', note: '' });
        } else {
          const size = cardEl.querySelector('[data-size]').value;
          if (!size) return (err.textContent = 'Choose a size.');
          cart.add({ holidayItemId: h.id, colorId: defaultColor().id, colorNote: '', size, qty, note: '' });
        }
        bumpCart();
        openCart(true);
      });
    });
  };

  // ---------------------------------------------------------- form help --
  // Field-level messages: shown under the field, announced, and cleared as
  // soon as the customer fixes it.
  const RULES = {
    name: (v) => (v.trim().length < 2 ? 'Enter your name.' : ''),
    email: (v) => (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.trim()) ? 'Enter an email like name@example.com. We use it to look up your order.' : ''),
    phone: (v) => (v.replace(/\D/g, '').length < 7 ? 'Enter a phone number with area code.' : ''),
    description: (v) => (v.trim().length < 10 ? 'Tell us a little more (at least a sentence).' : ''),
    number: (v) => (!v.trim() ? 'Enter the number from your confirmation, like OHS-ABC1234.' : ''),
  };

  function fieldError(form, name, msg) {
    const input = form.querySelector(`[name="${name}"]`);
    if (!input) return false;
    const label = input.closest('.field');
    let el = label.querySelector('.field-error');
    if (!el) {
      el = document.createElement('small');
      el.className = 'field-error';
      el.id = `err-${name}`;
      label.appendChild(el);
      input.setAttribute('aria-describedby', el.id);
    }
    el.textContent = msg;
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    label.classList.toggle('invalid', !!msg);
    return true;
  }

  function validate(form, names) {
    let first = null;
    for (const n of names) {
      const input = form.querySelector(`[name="${n}"]`);
      const msg = RULES[n](input.value);
      fieldError(form, n, msg);
      if (msg && !first) first = input;
    }
    if (first) first.focus();
    return !first;
  }

  function liveValidation(form, names) {
    form.addEventListener('input', (e) => {
      const n = e.target.name;
      if (names.includes(n) && e.target.getAttribute('aria-invalid') === 'true') fieldError(form, n, RULES[n](e.target.value));
    });
    form.addEventListener('focusout', (e) => {
      const n = e.target.name;
      if (names.includes(n) && e.target.value) fieldError(form, n, RULES[n](e.target.value));
    });
  }

  // Server errors name the field when they can; show them in place.
  function showServerError(form, ex) {
    const err = form.querySelector('.form-error');
    if (ex.field && fieldError(form, ex.field, ex.message)) {
      form.querySelector(`[name="${ex.field}"]`).focus();
      err.textContent = 'Please fix the highlighted field.';
    } else err.textContent = ex.message;
  }

  // ------------------------------------------------------------- studio --
  pages.studio = (r) => {
    const s = cat.settings;
    if (!s.designRequestsEnabled && !s.accessoriesEnabled) {
      app.innerHTML = '<section class="page-head"><div class="wrap"><h1>Design Studio</h1><p>Custom requests are paused right now. Check back soon!</p></div></section>';
      return;
    }
    const categories = STUDIO_SERVICES.filter((x) => (x.id === 'apparel' || x.id === 'logo' ? s.designRequestsEnabled : s.accessoriesEnabled));
    let category = categories.some((x) => x.id === r.query.get('category')) ? r.query.get('category') : categories[0].id;
    const files = [];
    const catArt = (x) => (x.shape ? ART.merch({ shape: x.shape, design: pick([STUDIO_DESIGN[x.id], 'cyclones-1']), hex: '#fff' }) : ART.mockup({ shape: 'tee', hex: '#ffffff', view: 'front', printFront: 'full', front: pick(['cyclones-seniors', 'cyclones-2']) }));
    app.innerHTML = `
      <section class="studio-hero"><div class="wrap studio-hero-grid">
        <div><span class="eyebrow eyebrow--light" data-reveal>Design Studio</span><h1 data-reveal data-delay="1">Bring us the idea.<br>We'll make it <em>real.</em></h1>
        <p data-reveal data-delay="2">The OHS Store is run by a graphic design class. Tell us what you want in a sentence or two, add a picture if you have one, and we'll send you a free quote. You don't pay anything unless you accept it.</p>
        <ol class="studio-steps" data-reveal data-delay="3"><li><span>1</span>Describe it</li><li><span>2</span>Get a quote</li><li><span>3</span>Accept online</li></ol></div>
        <div class="studio-hero-art" aria-hidden="true">
          <div class="sh sh--a">${ART.merch({ shape: 'mug', design: pick(['cyclone-4', 'cyclones-1']), hex: '#fff' })}</div>
          <div class="sh sh--b">${ART.merch({ shape: 'ornament', design: pick(['cyclone-sam-2', 'cyclones-1']), hex: '#fff' })}</div>
          <div class="sh sh--c">${ART.merch({ shape: 'poster', design: pick(['cyclones-tornado', 'cyclones-2']), hex: '#fff' })}</div>
        </div>
      </div></section>
      <section class="section section--flush"><div class="wrap">
        <div class="studio-grid">
        <form class="card form studio-form" id="studio-form" novalidate>
          <div class="form-section"><h2><span class="fs-n">1</span>What should we make?</h2>
          <div class="cat-grid" id="cat-grid" role="radiogroup" aria-label="Project type">${categories.map((x) => `<button type="button" role="radio" class="cat${x.id === category ? ' on' : ''}" data-cat="${x.id}" aria-checked="${x.id === category}">${catArt(x)}<span>${esc(x.title)}</span></button>`).join('')}</div></div>
          <div class="form-section"><h2><span class="fs-n">2</span>Describe your idea</h2>
          <label class="field"><span>What do you have in mind?</span><textarea name="description" rows="5" maxlength="2000" required placeholder="Example: 25 red shirts for the robotics club with a gear logo and “OHS Robotics 2027” on the back."></textarea></label>
          <div class="field"><span>Pictures <small>(optional · up to 3 · PNG, JPEG or WebP · 5 MB each)</small></span>
            <label class="drop" id="drop"><input type="file" accept="image/png,image/jpeg,image/webp" multiple id="file-input" aria-label="Add pictures">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <strong>Tap to add pictures</strong><small>or drag them here. Sketches, photos, logos you like.</small></label>
            <div class="thumbs" id="thumbs"></div>
          </div>
          <details class="more"><summary>Add details <small>(optional: name, quantity, date, garment)</small></summary>
            <div class="form-grid">
              <label class="field"><span>Project name</span><input name="title" maxlength="100" placeholder="e.g. Robotics Club shirts"></label>
              <label class="field"><span>About how many?</span><input name="quantity" type="number" min="1" max="500" value="1"></label>
              <label class="field"><span>Needed by</span><input name="neededBy" type="date"></label>
              <label class="field" id="garment-field"><span>Garment</span><select name="productId"><option value="">Not sure yet</option>${cat.products.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
              <label class="field" id="item-field" hidden><span>Item</span><input name="itemType" maxlength="80" placeholder="e.g. Ornament, tote bag, banner"></label>
            </div>
          </details></div>
          <div class="form-section"><h2><span class="fs-n">3</span>Where should we send the quote?</h2>
          <div class="form-grid form-grid--3">
            <label class="field"><span>Name</span><input name="name" autocomplete="name" maxlength="80" required></label>
            <label class="field"><span>Email</span><input name="email" type="email" inputmode="email" autocomplete="email" maxlength="254" required></label>
            <label class="field"><span>Phone</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="30" required></label>
          </div></div>
          <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button class="btn btn--red btn--lg btn--block" type="submit">Send my request</button>
          <p class="fine center">Free to ask. We use your contact details only to reply about this request.</p>
          <p class="form-error" role="alert"></p>
        </form>
        <aside class="studio-aside">
          <div class="card card--dark"><span class="eyebrow eyebrow--light">How quotes work</span><ol class="mini-steps"><li>Send your idea with any pictures.</li><li>The class reviews it and sets a price.</li><li>Look up your request number with your email to see the quote.</li><li>Accept it online and it becomes an order.</li></ol></div>
          <div class="card"><h3>Want something faster?</h3><p class="muted">Put any of our ${cat.designs.length} Cyclones designs on a shirt right now.</p><div class="mini-designs">${cat.designs.slice(0, 6).map((d) => `<img src="${esc(ART.designSrc(d))}" alt="${esc(d.name)}">`).join('')}</div><a class="btn btn--outline btn--block" href="#/customize">Open the customizer</a></div>
        </aside>
        </div>
      </div></section>`;

    const form = document.getElementById('studio-form');
    const setCat = (id) => {
      category = id;
      form.querySelectorAll('[data-cat]').forEach((b) => {
        b.classList.toggle('on', b.dataset.cat === id);
        b.setAttribute('aria-checked', b.dataset.cat === id);
      });
      document.getElementById('garment-field').hidden = id !== 'apparel';
      document.getElementById('item-field').hidden = id === 'apparel';
    };
    setCat(category);
    document.getElementById('cat-grid').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cat]');
      if (b) setCat(b.dataset.cat);
    });
    const required = ['description', 'name', 'email', 'phone'];
    liveValidation(form, required);

    const err = form.querySelector('.form-error');
    const thumbs = document.getElementById('thumbs');
    const renderThumbs = () => {
      thumbs.innerHTML = files.map((f, i) => `<figure><img src="${f.url}" alt=""><button type="button" data-rm="${i}" aria-label="Remove picture">×</button></figure>`).join('');
    };
    const addFiles = (list) => {
      err.textContent = '';
      for (const f of list) {
        if (files.length >= 3) { err.textContent = 'You can attach up to 3 pictures.'; break; }
        if (!IMAGE_TYPES.includes(f.type)) { err.textContent = `“${f.name}” isn't a PNG, JPEG or WebP picture.`; continue; }
        if (f.size > 5 * 1024 * 1024) { err.textContent = `“${f.name}” is larger than 5 MB. Try a smaller picture or a screenshot of it.`; continue; }
        files.push({ file: f, url: URL.createObjectURL(f) });
      }
      renderThumbs();
    };
    document.getElementById('file-input').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
    const drop = document.getElementById('drop');
    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
    drop.addEventListener('drop', (e) => { e.preventDefault(); addFiles(e.dataTransfer.files); });
    thumbs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rm]');
      if (!b) return;
      URL.revokeObjectURL(files[b.dataset.rm].url);
      files.splice(Number(b.dataset.rm), 1);
      renderThumbs();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (!validate(form, required)) return (err.textContent = 'Please fill in the highlighted fields.');
      const fd = new FormData(form);
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      btn.textContent = 'Sending…';
      try {
        const images = await Promise.all(files.map((f) => readFile(f.file)));
        const body = Object.fromEntries(fd.entries());
        const catName = (STUDIO_SERVICES.find((x) => x.id === category) || {}).title || 'Custom request';
        // The project name is optional for customers; fall back to a readable one.
        if (!body.title.trim()) body.title = `${catName}: ${body.description.trim().replace(/\s+/g, ' ').slice(0, 60)}${body.description.trim().length > 60 ? '…' : ''}`;
        body.kind = category === 'apparel' || category === 'logo' ? 'design' : 'accessory';
        body.category = category;
        body.quantity = parseInt(body.quantity, 10) || 1;
        body.images = images;
        if (category !== 'apparel') delete body.productId;
        const res = await api('POST', '/api/requests', body);
        app.innerHTML = confirmation({
          title: 'Request sent!', id: res.id, email: fd.get('email'),
          body: `Thanks, ${esc(fd.get('name'))}. The design class will review your request${fd.get('title').trim() ? ` <strong>${esc(res.title)}</strong>` : ''} and post a free quote.`,
          next: ['The class reviews your idea and sets a price.', `Look up <strong>${esc(res.id)}</strong> with your email on the tracking page to see the quote.`, 'Accept the quote online and it becomes an order.'],
        });
        window.scrollTo(0, 0);
      } catch (ex) {
        showServerError(form, ex);
        btn.disabled = false;
        btn.textContent = 'Send my request';
      }
    });
  };

  function confirmation({ title, id, body, email, next, items = '' }) {
    return `<section class="confirm"><div class="wrap narrow">
      <div class="confirm-mark" aria-hidden="true">${ICON.check}</div>
      <h1>${title}</h1>
      <p class="lead">${body}</p>
      <div class="order-number"><span>Your number</span><strong>${esc(id)}</strong><button type="button" class="link link--light" data-copy="${esc(id)}">Copy</button></div>
      <p class="muted">Save this number. You can look it up any time with <strong>${esc(email)}</strong>.</p>
      ${items}
      <div class="next-steps"><h3>What happens next</h3><ol>${next.map((n) => `<li>${n}</li>`).join('')}</ol></div>
      <div class="hero-actions center"><a class="btn btn--red" href="#/track?n=${encodeURIComponent(id)}">Track it</a><a class="btn btn--outline" href="#/">Back to the store</a></div>
    </div></section>`;
  }

  // --------------------------------------------------------------- cart --
  function itemSummary(item, server) {
    const r = resolve(item);
    if (!r) return { title: 'Unavailable item', lines: [] };
    if (r.merch) {
      const lines = [esc(ART.MERCH[r.h.shape] ? ART.MERCH[r.h.shape].hint : ''), r.design && `Design: ${esc(r.design.name)}`, item.personalization && `Personalization: ${esc(item.personalization)}`].filter(Boolean);
      return { title: esc(r.h.name), lines, unit: server ? server.unitPrice : r.unit, line: server ? server.lineTotal : r.line };
    }
    const lines = [`Size ${esc(item.size)}`, esc(r.c.special ? `${r.c.name}: ${item.colorNote}` : r.c.name), `${esc(r.pr.name)} (${esc(r.pr.dims)})`];
    if (r.front) lines.push(`Front: ${esc(designLabel(r.front))}`);
    if (r.back) lines.push(`Back: ${esc(designLabel(r.back))}`);
    if (item.note) lines.push(`Note: ${esc(item.note)}`);
    return { title: esc(r.h ? r.h.name : r.p.name), lines, unit: server ? server.unitPrice : r.unit, line: server ? server.lineTotal : r.line };
  }

  pages.cart = () => {
    if (!cart.items.length) {
      app.innerHTML = `<section class="empty-state"><div class="wrap narrow">${ART.mockup({ shape: 'tee', hex: '#ffffff', view: 'front' })}
        <h1>Your cart is empty</h1><p>Pick a shirt, add a Cyclones design, and it'll show up here.</p><div class="hero-actions center"><a class="btn btn--red btn--lg" href="#/customize">Start customizing</a><a class="btn btn--outline btn--lg" href="#/shop">Browse apparel</a></div></div></section>`;
      return;
    }
    app.innerHTML = `
      <section class="page-head"><div class="wrap">${flowBar(2)}<span class="eyebrow">Cart</span><h1>Check your order</h1><p>Tap a picture to zoom in. Change anything before you check out.</p></div></section>
      <section class="section section--flush"><div class="wrap cart-grid">
        <div class="cart-list" id="cart-list"></div>
        <aside class="summary card" id="summary"><div class="loading"><span class="spinner"></span></div></aside>
      </div></section>`;
    renderCart();
  };

  async function renderCart() {
    const list = document.getElementById('cart-list');
    let quote = null;
    let problem = '';
    try {
      quote = await api('POST', '/api/quote', { items: cart.items.map(({ key, ...rest }) => rest) });
    } catch (e) {
      problem = e.message;
    }
    list.innerHTML = cart.items.map((item, i) => {
      const s = itemSummary(item, quote && quote.items[i]);
      const r = resolve(item);
      const both = r && !r.merch && r.pr.front && r.pr.back;
      return `<article class="cart-item">
        <button type="button" class="cart-thumb${both ? ' cart-thumb--two' : ''}" data-zoom-line="${i}" aria-label="Zoom in on ${s.title}">${both ? visual(item, 'front') + visual(item, 'back') : visual(item)}<i>${ICON.zoom}</i></button>
        <div class="cart-info"><h3>${s.title}</h3><p>${s.lines.join(' · ')}</p>
          <div class="cart-controls"><div class="stepper stepper--sm"><button data-q="${i}" data-d="-1" aria-label="Fewer">−</button><span>${item.qty}</span><button data-q="${i}" data-d="1" aria-label="More">+</button></div>
          ${item.holidayItemId ? '' : `<a class="link" href="#/customize/${esc(item.productId)}?edit=${esc(item.key)}">Edit</a>`}
          <button class="link" data-rm="${i}">Remove</button></div></div>
        <div class="cart-price"><strong>${money(s.line)}</strong>${item.qty > 1 ? `<small>${money(s.unit)} each</small>` : ''}</div>
      </article>`;
    }).join('');
    paint(list);
    const total = quote ? quote.total : cart.items.reduce((sum, it) => sum + ((resolve(it) || {}).line || 0), 0);
    const blocked = problem || !cat.settings.open;
    document.getElementById('summary').innerHTML = `
      <h2>Summary</h2>
      <div class="sum-row"><span>Items</span><span>${cart.count()}</span></div>
      <div class="sum-row"><span>Tax, shipping, fees</span><span>$0</span></div>
      <div class="sum-row sum-total"><span>Total</span><strong>${money(total)}</strong></div>
      <p class="fine">${esc(cat.settings.paymentInfo)}</p>
      ${quote && quote.needsReview ? '<p class="hint">Some choices (a custom idea or your own shirt) are checked by the store before printing. We will contact you if the price changes.</p>' : ''}
      ${problem ? `<p class="form-error">${esc(problem)} Remove that item to continue.</p>` : ''}
      ${!cat.settings.open ? `<p class="form-error">${esc(cat.settings.closedMessage)}</p>` : ''}
      <a class="btn btn--red btn--lg btn--block${blocked ? ' disabled' : ''}" href="#/checkout" ${blocked ? 'aria-disabled="true" tabindex="-1"' : ''}>Continue to checkout</a>
      <a class="btn btn--outline btn--block" href="#/shop">Add something else</a>`;
    list.onclick = (e) => {
      const q = e.target.closest('[data-q]');
      const rm = e.target.closest('[data-rm]');
      const z = e.target.closest('[data-zoom-line]');
      if (z) {
        const it = cart.items[z.dataset.zoomLine];
        return zoomItem(it, itemSummary(it).title.replace(/&amp;/g, '&'), 'front');
      }
      if (q) {
        const it = cart.items[q.dataset.q];
        it.qty = Math.min(100, Math.max(1, it.qty + Number(q.dataset.d)));
      } else if (rm) {
        const [gone] = cart.items.splice(Number(rm.dataset.rm), 1);
        toast(`Removed ${itemSummary(gone).title.replace(/&amp;/g, '&')}`);
      } else return;
      cart.save();
      if (!cart.items.length) return pages.cart();
      renderCart();
    };
  }

  // ----------------------------------------------------------- checkout --
  pages.checkout = () => {
    if (!cart.items.length) return (location.hash = '#/cart');
    const s = cat.settings;
    app.innerHTML = `
      <section class="page-head"><div class="wrap">${flowBar(3)}<span class="eyebrow">Checkout</span><h1>Almost yours</h1><p>Just three details so we can reach you. No account, no card needed.</p></div></section>
      <section class="section section--flush"><div class="wrap cart-grid">
        <form class="card form" id="checkout-form" novalidate>
          <h2>Your contact info</h2>
          <label class="field"><span>Name</span><input name="name" autocomplete="name" maxlength="80" required></label>
          <div class="form-grid">
            <label class="field"><span>Email</span><input name="email" type="email" inputmode="email" autocomplete="email" maxlength="254" required></label>
            <label class="field"><span>Phone</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="30" required></label>
          </div>
          <details class="more"><summary>Add a note for the store <small>(optional)</small></summary>
            <label class="field"><span>Anything we need to know about your order?</span><textarea name="notes" rows="3" maxlength="1000"></textarea></label></details>
          <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <div class="info-box"><strong>Pickup &amp; payment</strong><p>${esc(s.pickupInfo)}</p><p>${esc(s.paymentInfo)}</p></div>
          <button class="btn btn--red btn--lg btn--block" type="submit" id="place-btn">Place order</button>
          <p class="fine center">Your name, email and phone are used only to fill and hand off this order.</p>
          <p class="form-error" role="alert"></p>
        </form>
        <aside class="summary card" id="summary"><div class="loading"><span class="spinner"></span></div></aside>
      </div></section>`;
    let quoteTotal = null;
    api('POST', '/api/quote', { items: cart.items.map(({ key, ...rest }) => rest) }).then((q) => {
      quoteTotal = q.total;
      document.getElementById('place-btn').textContent = `Place order · ${money(q.total)}`;
      document.getElementById('summary').innerHTML = `<h2>Your order</h2>
        ${q.items.map((it, i) => `<div class="mini-line"><div class="mini-thumb">${visual(cart.items[i])}</div><div><strong>${esc(it.holidayName || it.productName)}</strong><small>${it.merch ? esc(it.personalization || '') : `${esc(it.size)} · ${esc(it.colorName)} · ${esc(it.printName)}`} · × ${it.qty}</small></div><span>${money(it.lineTotal)}</span></div>`).join('')}
        <div class="sum-row"><span>Tax, shipping, fees</span><span>$0</span></div>
        <div class="sum-row sum-total"><span>Total</span><strong>${money(q.total)}</strong></div>
        <a class="link" href="#/cart">Change something</a>`;
      paint(document.getElementById('summary'));
    }).catch((e) => {
      document.getElementById('summary').innerHTML = `<p class="form-error">${esc(e.message)}</p><a class="btn btn--outline btn--block" href="#/cart">Back to cart</a>`;
    });
    const form = document.getElementById('checkout-form');
    const required = ['name', 'email', 'phone'];
    liveValidation(form, required);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      err.textContent = '';
      if (!validate(form, required)) return (err.textContent = 'Please fill in the highlighted fields.');
      const btn = form.querySelector('[type=submit]');
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Placing order…';
      const body = Object.fromEntries(new FormData(form).entries());
      body.items = cart.items.map(({ key, ...rest }) => rest);
      const ordered = cart.items.slice();
      try {
        const order = await api('POST', '/api/orders', body);
        cart.items = [];
        cart.save();
        const items = `<div class="confirm-items card">${order.items.map((it, i) => `<div class="mini-line"><div class="mini-thumb">${visual(ordered[i] || it)}</div><div><strong>${esc(it.holidayName || it.productName)}</strong><small>${it.merch ? esc(it.personalization || '') : `${esc(it.size)} · ${esc(it.colorName)} · ${esc(it.printName)}`} · × ${it.qty}</small></div><span>${money(it.lineTotal)}</span></div>`).join('')}<div class="sum-row sum-total"><span>Total</span><strong>${money(order.total)}</strong></div></div>`;
        app.innerHTML = confirmation({
          title: 'Order placed!', id: order.id, email: body.email, items,
          body: `Thanks, ${esc(order.customer.name)}. Your total is <strong>${money(order.total)}</strong>.`,
          next: [
            order.review === 'pending' ? 'The store checks your custom choices, then starts printing.' : 'The design class prints your order.',
            `Check progress any time on the tracking page with <strong>${esc(order.id)}</strong> and your email.`,
            esc(cat.settings.pickupInfo),
            esc(cat.settings.paymentInfo),
          ],
        });
        window.scrollTo(0, 0);
      } catch (ex) {
        showServerError(form, ex);
        btn.disabled = false;
        btn.textContent = quoteTotal == null ? label : `Place order · ${money(quoteTotal)}`;
      }
    });
  };

  // -------------------------------------------------------------- track --
  const STEPS = [['received', 'Received'], ['approved', 'Approved'], ['in_production', 'In production'], ['ready', 'Ready for pickup'], ['completed', 'Picked up']];

  pages.track = (r) => {
    app.innerHTML = `
      <section class="page-head"><div class="wrap"><span class="eyebrow">Track</span><h1>Track your order</h1><p>Enter your order or request number and the email you used.</p></div></section>
      <section class="section section--flush"><div class="wrap narrow">
        <form class="card form track-form" id="track-form" novalidate>
          <div class="form-grid">
          <label class="field"><span>Order or request number</span><input name="number" placeholder="OHS-XXXXXXX" maxlength="20" required value="${esc(r.query.get('n') || '')}"></label>
          <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" maxlength="254" required></label></div>
          <button class="btn btn--red btn--lg" type="submit">Look it up</button>
          <p class="form-error" role="alert"></p>
        </form>
        <div id="track-result"></div>
      </div></section>`;
    const form = document.getElementById('track-form');
    liveValidation(form, ['number', 'email']);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      err.textContent = '';
      if (!validate(form, ['number', 'email'])) return;
      const body = Object.fromEntries(new FormData(form).entries());
      try {
        const res = await api('POST', '/api/track', body);
        const out = document.getElementById('track-result');
        out.innerHTML = res.type === 'order' ? orderResult(res.order) : requestResult(res.request);
        paint(out);
        const accept = out.querySelector('[data-accept]');
        if (accept) accept.addEventListener('click', async () => {
          accept.disabled = true;
          try {
            const done = await api('POST', `/api/requests/${encodeURIComponent(res.request.id)}/accept`, { email: body.email });
            out.innerHTML = orderResult(done.order);
            paint(out);
            toast('Quote accepted. Your order is in!');
          } catch (ex) {
            accept.disabled = false;
            out.querySelector('.form-error').textContent = ex.message;
          }
        });
      } catch (ex) {
        err.textContent = ex.message;
      }
    });
  };

  function orderResult(o) {
    const idx = STEPS.findIndex(([k]) => k === o.status);
    const timeline = o.status === 'cancelled'
      ? '<div class="cancelled">This order was cancelled. Contact the store if you have questions.</div>'
      : `<ol class="timeline">${STEPS.map(([k, label], i) => {
          const h = o.history.filter((x) => x.status === k).pop();
          return `<li class="${i < idx ? 'done' : i === idx ? 'current' : ''}"><span class="tl-dot"></span><strong>${label}</strong>${h ? `<small>${esc(fmtDate(h.at, true))}</small>` : ''}</li>`;
        }).join('')}</ol>`;
    return `<div class="card track-card">
      <div class="track-head"><div><span class="eyebrow">Order</span><h2>${esc(o.id)}</h2><p class="muted">Placed ${esc(fmtDate(o.createdAt, true))}</p></div><span class="status status--${esc(o.status)}">${esc(o.statusLabel)}</span></div>
      ${timeline}
      ${o.publicNote ? `<div class="info-box"><strong>Message from the store</strong><p>${esc(o.publicNote)}</p></div>` : ''}
      ${o.review === 'pending' ? '<p class="hint">Your special requests are being reviewed by the store.</p>' : ''}
      <div class="track-items">${o.items.map((i) => `<div class="mini-line">
        <div class="mini-thumb">${i.custom ? '' : visual(i)}</div>
        <div><strong>${esc(i.holidayName || i.productName)}</strong><small>${i.custom ? esc(i.note) : i.merch ? `${esc(i.personalization || '')}${i.personalization ? ' · ' : ''}× ${i.qty}` : `${esc(i.size)} · ${esc(i.colorName)} · ${esc(i.printName)}${i.front ? ` · Front: ${esc(designLabel(i.front))}` : ''}${i.back ? ` · Back: ${esc(designLabel(i.back))}` : ''} · × ${i.qty}`}</small></div>
        <span>${money(i.lineTotal)}</span></div>`).join('')}</div>
      ${o.adjustment ? `<div class="sum-row"><span>${esc(o.adjustmentNote || 'Adjustment')}</span><span>${money(o.adjustment)}</span></div>` : ''}
      <div class="sum-row sum-total"><span>Total${o.paid ? ' · Paid' : ''}</span><strong>${money(o.total)}</strong></div>
    </div>`;
  }

  function requestResult(q) {
    let body = '';
    if (q.status === 'quoted') {
      body = `<div class="quote"><span>Your quote</span><strong>${money(q.quote.price)}</strong>${q.quote.note ? `<p>${esc(q.quote.note)}</p>` : ''}
        <button class="btn btn--red btn--lg" data-accept>Accept quote &amp; place order</button><p class="form-error" role="alert"></p></div>`;
    } else if (q.status === 'accepted') {
      body = `<div class="info-box"><strong>Quote accepted</strong><p>Your order number is <strong>${esc(q.orderId)}</strong>. Look it up to follow its progress.</p></div>`;
    } else if (q.status === 'declined') {
      body = `<div class="cancelled">The store can't take on this request.${q.declineNote ? ` ${esc(q.declineNote)}` : ''}</div>`;
    } else if (q.status === 'new') {
      body = '<p class="hint">The studio is reviewing your request. Check back here for your quote.</p>';
    }
    const catName = (STUDIO_SERVICES.find((x) => x.id === q.category) || {}).title || 'Request';
    return `<div class="card track-card">
      <div class="track-head"><div><span class="eyebrow">${esc(catName)}</span><h2>${esc(q.id)}</h2><p class="muted">Sent ${esc(fmtDate(q.createdAt, true))}</p></div><span class="status status--${esc(q.status)}">${esc(q.statusLabel)}</span></div>
      <h3>${esc(q.title)}</h3><p class="pre">${esc(q.description)}</p>
      <p class="muted">${[q.productName && esc(q.productName), `Qty ${q.quantity}`, q.neededBy && `Needed by ${esc(fmtDate(q.neededBy))}`, q.imageCount && `${q.imageCount} reference image${q.imageCount > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</p>
      ${body}</div>`;
  }

  // --------------------------------------------------------------- help --
  pages.help = () => {
    const s = cat.settings;
    app.innerHTML = `<section class="page-head"><div class="wrap"><span class="eyebrow">Help</span><h1>Pickup &amp; payment</h1></div></section>
      <section class="section section--flush"><div class="wrap narrow">
        <div class="card prose"><h3>Pickup</h3><p>${esc(s.pickupInfo)}</p><h3>Payment</h3><p>${esc(s.paymentInfo)}</p>
        <h3>Sizing</h3><p>${esc(s.sizeTip)} Sizes run ${esc(cat.sizes.map((x) => x.name).join(', '))}.</p>
        <h3>Bring your own blank</h3><p>${esc((cat.products.find((p) => p.byo) || {}).description || '')}</p>
        ${s.contactEmail ? `<h3>Questions?</h3><p>Email <a href="mailto:${esc(s.contactEmail)}">${esc(s.contactEmail)}</a>.</p>` : ''}</div>
      </div></section>`;
  };

  pages.order = () => (location.hash = '#/track');
  pages.notfound = () => {
    app.innerHTML = '<section class="empty-state"><div class="wrap narrow"><h1>Page not found</h1><a class="btn btn--red" href="#/">Go to the store</a></div></section>';
  };

  // --------------------------------------------------------------- boot --
  async function boot() {
    cart.load();
    updateCount();
    try {
      cat = await api('GET', '/api/catalog');
    } catch {
      app.innerHTML = '<section class="empty-state"><div class="wrap narrow"><h1>We could not load the store</h1><p>Please refresh the page in a moment.</p></div></section>';
      return;
    }
    chrome();
    updateCount();
    app.addEventListener('click', (e) => {
      const c = e.target.closest('[data-copy]');
      if (!c) return;
      (navigator.clipboard ? navigator.clipboard.writeText(c.dataset.copy) : Promise.reject()).then(() => toast('Copied')).catch(() => toast(c.dataset.copy));
    });
    window.addEventListener('hashchange', () => UI.close());
    window.addEventListener('hashchange', router);
    router();
    listenForDrafts();
    ownerBar();
  }
  boot();
})();
