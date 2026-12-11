/* Cyclone Sam: the dashboard helper. Runs entirely in this page, with no AI
   service, no internet and no API key. Sam understands three kinds of
   messages:
     1. Changes ("close the store", "set the hoodie price to 32",
        "add an announcement: Hoodies are back!"). Sam says exactly what it
        will do, waits for "Do it", makes the change through the same API as
        the dashboard (so it is logged in Activity), and offers Undo.
     2. Questions about the store ("how many orders today?", "who hasn't
        paid?", "what should I do next?"), answered from live data.
     3. How-to questions, answered step by step with a "Show me" button.
   Every piece of text is put on the page with textContent, never as HTML. */

(function () {
  const A = () => window.OHSAdmin;
  const money = (c) => `$${(c / 100).toFixed(2).replace(/\.00$/, '')}`;
  const AVATAR = '/images/designs/cyclone-sam-1.webp';
  let root = null;
  let log = null;
  let pending = null; // a change waiting for "Do it"
  let greeted = false;

  // ------------------------------------------------------------ helpers --
  const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9$.#&\- ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const cents2 = (c) => (c == null ? null : c / 100);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const store = () => A().store();
  const me = () => A().me() || { name: 'there', role: 'staff' };
  const isOwner = () => me().role === 'owner';
  const firstName = () => me().name.replace(/^(mr|mrs|ms|dr)\.?\s+/i, (m) => m.trim() + ' ').trim();

  // The dashboard's sections take dollar amounts; the store keeps cents.
  const forSave = {
    products: (list) => list.map((p) => ({ ...p, price: cents2(p.price) })),
    prints: (list) => list.map((p) => ({ ...p, price: cents2(p.price) })),
    sizes: (list) => list.map((s) => ({ ...s, upcharge: cents2(s.upcharge) })),
    holiday: (h) => ({ ...h, items: h.items.map((i) => ({ ...i, price: i.price == null ? null : cents2(i.price) })) }),
  };
  async function saveSection(section, value) {
    const body = forSave[section] ? forSave[section](value) : value;
    const out = await A().call('PUT', `/api/admin/store/${section}`, body);
    A().setSection(section, out);
    return out;
  }
  // Re-draw the page behind Sam if it shows what just changed.
  const refreshIf = (...views) => { if (views.includes(A().view())) A().go(location.hash || `#${A().view()}`); };

  // Find the closest name in a list ("hoodie" -> "Hoodie", "sam shield" -> "Sam Shield 2").
  function findByName(list, words, key = 'name') {
    const q = norm(words).replace(/\b(the|a|an|design|price|of|for)\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (!q) return null;
    let best = null;
    let bestScore = 0;
    for (const x of list) {
      const n = norm(x[key]);
      let score = 0;
      if (n === q || norm(x.id) === q.replace(/ /g, '-')) score = 100;
      else if (n.startsWith(q)) score = 60;
      else if (n.includes(q)) score = 50;
      else {
        const qw = q.split(' ');
        const hits = qw.filter((w) => w.length > 1 && n.split(' ').some((nw) => nw.startsWith(w) || w.startsWith(nw))).length;
        score = hits ? (hits / qw.length) * 40 : 0;
      }
      if (score > bestScore) { bestScore = score; best = x; }
    }
    return bestScore >= 25 ? best : null;
  }

  const BLOCK_WORDS = {
    paths: ['where to start', 'start cards', 'starting cards', 'paths', 'three cards'],
    recent: ['recently customized', 'recent', 'pick up where'],
    marquee: ['scrolling', 'marquee', 'ticker', 'moving strip', 'scrolling banner'],
    lineup: ['lineup', 'line up', 'shirts section', 'products section', 'blanks', 'pick your blank'],
    about: ['about'],
    designs: ['featured designs', 'designs section', 'artwork section', 'featured'],
    studio: ['design studio', 'studio', 'custom requests section'],
    holiday: ['holiday banner', 'holiday section', 'holiday block'],
    how: ['how it works', 'steps', 'how to order'],
  };
  const BLOCK_NAMES = { paths: 'Where to start', recent: 'Recently customized', marquee: 'Scrolling designs banner', lineup: 'The lineup', about: 'About the store', designs: 'Featured designs', studio: 'Design Studio', holiday: 'Holiday banner', how: 'How it works' };
  function findBlock(words) {
    const q = norm(words).replace(/\b(the|section|block|part)\b/g, ' ').trim();
    const site = store().site;
    const spot = site.blocks.find((b) => b.type === 'spotlight' && q && norm(b.title).includes(q));
    if (spot) return spot;
    for (const [id, keys] of Object.entries(BLOCK_WORDS)) if (keys.some((k) => q === k || q.includes(k))) return site.blocks.find((b) => b.id === id);
    return null;
  }
  const blockName = (b) => (b.type === 'spotlight' ? `your block “${b.title}”` : `the ${BLOCK_NAMES[b.id] || b.id} section`);

  // ---------------------------------------------------- changes (commands) --
  // Each returns null (not this command) or { text, run, undo?, show? }.
  // run() makes the change and returns what to say afterwards.
  const COMMANDS = [
    // Open / close the store.
    (t) => {
      const close = /\b(close|shut|pause)\b.*\b(store|shop|orders|ordering)\b|\bstop (taking )?orders\b/.test(t);
      const open = /\b(open|reopen|unpause)\b.*\b(store|shop|orders|ordering)\b|\bstart (taking )?orders\b/.test(t);
      if ((!close && !open) || /\bhow\b|\?$/.test(t)) return null;
      const s = store().settings;
      const want = open && !close;
      if (s.open === want) return { say: `The store is already **${want ? 'open' : 'closed'}**.` };
      const before = clone(s);
      return {
        text: want ? 'Open the store so customers can check out again.' : `Close the store. Customers can still browse and track orders, but can't check out. They'll see: “${s.closedMessage}”`,
        run: async () => { await saveSection('settings', { ...s, open: want }); A().refreshSide(); refreshIf('settings', 'overview'); return `Done. The store is now **${want ? 'open' : 'closed'}**.`; },
        undo: async () => { await saveSection('settings', before); A().refreshSide(); refreshIf('settings'); },
        show: '#settings',
      };
    },
    // Add an announcement.
    (t, raw) => {
      const m = /^(?:please )?(?:add|post|put up|make|create)?\s*(?:an? |the )?(?:announcement|announce|banner message|notice)\s*(?:that says|saying|:|-)?\s*(.+)$/i.exec(raw.trim());
      if (!m || /^(how|where|what)\b/i.test(raw) || m[1].length < 3) return null;
      const text = m[1].replace(/^["“']|["”']$/g, '').trim().slice(0, 200);
      const before = clone(store().announcements);
      return {
        text: `Add this to the red bar at the top of every store page: “${text}”`,
        run: async () => { await saveSection('announcements', [...before, { id: `note-${Date.now().toString(36)}`, text, active: true }]); refreshIf('settings'); return 'Done. Your announcement is live on the store.'; },
        undo: async () => { await saveSection('announcements', before); refreshIf('settings'); },
        show: '#settings',
      };
    },
    // Remove announcements.
    (t) => {
      if (!/\b(remove|clear|delete|hide|take down|turn off)\b.*\bannouncements?\b/.test(t)) return null;
      const before = clone(store().announcements);
      const live = before.filter((a) => a.active);
      if (!live.length) return { say: 'There are no announcements showing right now.' };
      return {
        text: `Hide ${live.length === 1 ? `the announcement “${live[0].text}”` : `all ${live.length} announcements`}. They stay saved, so you can switch them back on in Store settings.`,
        run: async () => { await saveSection('announcements', before.map((a) => ({ ...a, active: false }))); refreshIf('settings'); return 'Done. No announcements are showing.'; },
        undo: async () => { await saveSection('announcements', before); refreshIf('settings'); },
        show: '#settings',
      };
    },
    // Store text settings.
    (t, raw) => {
      const m = /^(?:please )?(?:change|set|update|make|edit)\s+(?:the |our )?(tagline|slogan|store name|name of the store|pickup info(?:rmation)?|pickup|payment info(?:rmation)?|payment|about(?: text| the class)?|contact email|email|closed message|size tip)\s*(?:to|:|=|say|says)\s*(.+)$/i.exec(raw.trim());
      if (!m) return null;
      const which = norm(m[1]);
      const key = /tagline|slogan/.test(which) ? 'tagline' : /name/.test(which) ? 'storeName' : /pickup/.test(which) ? 'pickupInfo' : /payment/.test(which) ? 'paymentInfo' : /about/.test(which) ? 'about' : /email/.test(which) ? 'contactEmail' : /closed/.test(which) ? 'closedMessage' : 'sizeTip';
      const label = { tagline: 'tagline', storeName: 'store name', pickupInfo: 'pickup information', paymentInfo: 'payment information', about: '“About the class” text', contactEmail: 'contact email', closedMessage: 'closed message', sizeTip: 'size tip' }[key];
      const value = m[2].replace(/^["“']|["”']$/g, '').trim();
      const s = store().settings;
      const before = clone(s);
      return {
        text: `Change the ${label} from “${s[key] || '(empty)'}” to “${value}”.`,
        run: async () => { await saveSection('settings', { ...s, [key]: value }); refreshIf('settings'); return `Done. The ${label} is updated on the store.`; },
        undo: async () => { await saveSection('settings', before); refreshIf('settings'); },
        show: '#settings',
      };
    },
    // Hero headline.
    (t, raw) => {
      const m = /^(?:please )?(?:change|set|make|update)\s+(?:the )?(?:big words|headline|hero(?: text| title)?|home page title|main title|title)\s*(?:to|:|=|say|says)\s*(.+)$/i.exec(raw.trim());
      if (!m) return null;
      const words = m[1].replace(/^["“']|["”']$/g, '').trim().split(/\s+/);
      if (!words[0]) return null;
      let line1;
      let line2 = '';
      let accent = '';
      if (words.length === 1) line1 = words[0];
      else if (words.length === 2) [line1, accent] = words;
      else { line1 = words[0]; accent = words[words.length - 1]; line2 = words.slice(1, -1).join(' '); }
      if ([line1, line2, accent].some((x) => x.length > 18)) return { say: 'That headline is a bit long. Each line can be up to 18 letters. Try 2 or 3 short words, like “Wear the storm.”' };
      const site = store().site;
      const before = clone(site);
      return {
        text: `Change the big words at the top of the home page to: **${[line1, line2].filter(Boolean).join(' ')}** ${accent ? `+ red word **${accent}**` : ''}`,
        run: async () => { await saveSection('site', { ...site, hero: { ...site.hero, line1, line2, accent } }); refreshIf('site'); return 'Done. The home page headline is updated.'; },
        undo: async () => { await saveSection('site', before); refreshIf('site'); },
        show: '#site',
      };
    },
    // Hero button text.
    (t, raw) => {
      const m = /^(?:please )?(?:change|set|rename|make)\s+(?:the )?(?:main |hero |big |red |top )?button(?: text)?\s*(?:to|:|=|say|says)\s*(.+)$/i.exec(raw.trim());
      if (!m) return null;
      const label = m[1].replace(/^["“']|["”']$/g, '').trim().slice(0, 30);
      const site = store().site;
      const before = clone(site);
      return {
        text: `Change the big red button on the home page to say “${label}”.`,
        run: async () => { await saveSection('site', { ...site, hero: { ...site.hero, button: label } }); refreshIf('site'); return 'Done. The button is updated.'; },
        undo: async () => { await saveSection('site', before); refreshIf('site'); },
        show: '#site',
      };
    },
    // Add a spotlight block.
    (t, raw) => {
      const m = /^(?:please )?(?:add|make|create|put)\s+(?:a |an |new )*(?:spotlight|block|section|promo|promotion|banner)(?: block)?(?: on the home ?page)?\s*(?:that says|saying|about|called|for|:|-)?\s*(.*)$/i.exec(raw.trim());
      if (!m || /announcement/i.test(raw)) return null;
      const site = store().site;
      if (site.blocks.filter((b) => b.type === 'spotlight').length >= 6) return { say: 'You already have 6 of your own blocks (the most allowed). Delete one on the **Edit the website** page first.', show: '#site' };
      const title = (m[1] || 'Something new from the OHS Store').replace(/^["“']|["”']$/g, '').trim().slice(0, 80);
      const pick = findByName(store().designs.filter((d) => d.active && d.front), title);
      const block = { id: `spot-${Math.random().toString(36).slice(2, 8)}`, type: 'spotlight', on: true, kicker: 'New', title, text: '', design: (pick || store().designs.find((d) => d.active && d.front) || {}).id || '', button: 'Check it out', link: '#/customize', style: 'red' };
      const before = clone(site);
      return {
        text: `Add a red block right under the top of the home page with the headline “${title}”, a hoodie showing ${pick ? `“${pick.name}”` : 'a Cyclones design'}, and a “Check it out” button. You can fine-tune the words and colors on the Edit the website page.`,
        run: async () => { await saveSection('site', { ...site, blocks: [block, ...site.blocks] }); refreshIf('site'); return 'Done. Your new block is live on the home page.'; },
        undo: async () => { await saveSection('site', before); refreshIf('site'); },
        show: '#site',
      };
    },
    // Move a home page block.
    (t) => {
      const m = /\bmove (?:the )?(.+?) (up|down|to the top|to top|first|to the bottom|to bottom|last)\b/.exec(t);
      if (!m) return null;
      const b = findBlock(m[1]);
      if (!b) return { say: `I couldn't find a home page section called “${m[1]}”. Sections are: ${Object.values(BLOCK_NAMES).join(', ')}.` };
      const site = store().site;
      const before = clone(site);
      const list = site.blocks.filter((x) => x.id !== b.id);
      const i = site.blocks.findIndex((x) => x.id === b.id);
      const dir = m[2];
      const at = /top|first/.test(dir) ? 0 : /bottom|last/.test(dir) ? list.length : dir === 'up' ? Math.max(0, i - 1) : Math.min(list.length, i + 1);
      list.splice(at, 0, b);
      return {
        text: `Move ${blockName(b)} ${/top|first/.test(dir) ? 'to the top (right under the headline)' : /bottom|last/.test(dir) ? 'to the bottom' : dir} on the home page.`,
        run: async () => { await saveSection('site', { ...site, blocks: list }); refreshIf('site'); return 'Done. The home page order is updated.'; },
        undo: async () => { await saveSection('site', before); refreshIf('site'); },
        show: '#site',
      };
    },
    // Hide / show a design (checked before sections so "hide design X" works).
    (t) => {
      const m = /^(?:please )?(hide|show|unhide|turn off|turn on|remove|bring back)\s+(?:the )?(.+?)(?: design)?$/.exec(t);
      if (!m) return null;
      const target = m[2].replace(/^design /, '');
      if (findBlock(target) && !/design /.test(m[2])) return null;
      const d = findByName(store().designs, target);
      if (!d) return null;
      const show = /show|unhide|turn on|bring back/.test(m[1]);
      if (d.active === show) return { say: `“${d.name}” is already ${show ? 'showing' : 'hidden'}.` };
      const before = clone(store().designs);
      return {
        text: `${show ? 'Show' : 'Hide'} the design “${d.name}” ${show ? 'on' : 'from'} the store. ${show ? '' : 'Nothing is deleted; you can show it again any time.'}`,
        run: async () => { await saveSection('designs', before.map((x) => (x.id === d.id ? { ...x, active: show } : x))); refreshIf('designs'); return `Done. “${d.name}” is ${show ? 'showing' : 'hidden'}.`; },
        undo: async () => { await saveSection('designs', before); refreshIf('designs'); },
        show: '#designs',
      };
    },
    // Hide / show a home page section.
    (t) => {
      const m = /^(?:please )?(hide|show|turn off|turn on|remove|add back|bring back)\s+(?:the )?(.+?)(?: section| block| part)?(?: on the home ?page)?$/.exec(t);
      if (!m || /announcement|design /.test(m[2])) return null;
      const b = findBlock(m[2]);
      if (!b) return null;
      const on = /show|turn on|add back|bring back/.test(m[1]);
      if (b.on === on) return { say: `${blockName(b).replace(/^t/, 'T').replace(/^y/, 'Y')} is already ${on ? 'showing' : 'hidden'}.` };
      const site = store().site;
      const before = clone(site);
      return {
        text: `${on ? 'Show' : 'Hide'} ${blockName(b)} on the home page.`,
        run: async () => { await saveSection('site', { ...site, blocks: site.blocks.map((x) => (x.id === b.id ? { ...x, on } : x)) }); refreshIf('site'); return `Done. ${on ? 'It is back on' : 'It is hidden from'} the home page.`; },
        undo: async () => { await saveSection('site', before); refreshIf('site'); },
        show: '#site',
      };
    },
    // Feature designs on the home page.
    (t) => {
      const m = /^(?:please )?(feature|unfeature|stop featuring)\s+(?:the )?(?:design )?(.+?)(?: design)?(?: on the home ?page)?$/.exec(t);
      if (!m) return null;
      const d = findByName(store().designs.filter((x) => x.active), m[2]);
      if (!d) return { say: `I couldn't find a design called “${m[2]}”. Check the name on the Designs page.`, show: '#designs' };
      const site = store().site;
      const before = clone(site);
      const add = m[1] === 'feature';
      const list = site.featured.filter((id) => id !== d.id);
      if (add) { if (list.length >= 12) return { say: 'You already feature 12 designs (the most). Unfeature one first.' }; list.push(d.id); }
      return {
        text: `${add ? 'Add' : 'Remove'} “${d.name}” ${add ? 'to' : 'from'} the featured designs on the home page.`,
        run: async () => { await saveSection('site', { ...site, featured: list }); refreshIf('site'); return 'Done. Featured designs updated.'; },
        undo: async () => { await saveSection('site', before); refreshIf('site'); },
        show: '#site',
      };
    },
    // Prices.
    (t) => {
      const m = /(?:change|set|make|update|raise|lower|drop)\s+(?:the )?(?:price (?:of|for) )?(?:the |a |an )?(.+?)(?:'s)?(?: price| cost)?\s+(?:to|=|at|is)\s+\$?(\d{1,3}(?:\.\d{1,2})?)\b/.exec(t)
        || /^(?:the )?(.+?) (?:should )?(?:cost|costs|price is|is now)\s+\$?(\d{1,3}(?:\.\d{1,2})?)\b/.exec(t);
      if (!m) return null;
      const cents = Math.round(Number(m[2]) * 100);
      const p = findByName(store().products, m[1]);
      const pr = !p && findByName(store().prints, m[1]);
      if (!p && !pr) return { say: `I couldn't tell which item “${m[1]}” is. Try the exact name from the Products & pricing page, like “set the Hoodie price to 32”.`, show: '#products' };
      const section = p ? 'products' : 'prints';
      const item = p || pr;
      const before = clone(store()[section]);
      return {
        text: `Change the ${p ? '' : 'print size '}“${item.name}” price from ${money(item.price)} to ${money(cents)}. ${p ? 'Shirts are priced as the blank plus the print size.' : ''} Orders already placed keep their old price.`,
        run: async () => { await saveSection(section, before.map((x) => (x.id === item.id ? { ...x, price: cents } : x))); refreshIf('products'); return `Done. ${item.name} is now ${money(cents)}.`; },
        undo: async () => { await saveSection(section, before); refreshIf('products'); },
        show: '#products',
      };
    },
    // Holiday collection on / off.
    (t) => {
      if (!/\bholiday\b/.test(t) || !/\b(turn on|turn off|open|close|start|stop|launch|show|hide|enable|disable|end)\b/.test(t) || /\bhow\b/.test(t)) return null;
      const on = /\b(turn on|open|start|launch|show|enable)\b/.test(t);
      const h = store().holiday;
      if (h.enabled === on) return { say: `The holiday collection is already ${on ? 'on' : 'off'}.` };
      const before = clone(h);
      return {
        text: `Turn the holiday collection ${on ? 'on. It shows in the menu and on the home page.' : 'off. It disappears from the store until you turn it back on.'}`,
        run: async () => { await saveSection('holiday', { ...h, enabled: on }); refreshIf('holiday'); return `Done. The holiday collection is ${on ? 'live' : 'hidden'}.`; },
        undo: async () => { await saveSection('holiday', before); refreshIf('holiday'); },
        show: '#holiday',
      };
    },
    // Custom design requests on / off.
    (t) => {
      if (!/\b(design requests?|custom requests?|requests|quotes)\b/.test(t) || !/\b(turn on|turn off|stop|start|pause|accept|open|close|enable|disable)\b/.test(t) || /\bhow\b/.test(t)) return null;
      const on = /\b(turn on|start|accept|open|enable)\b/.test(t);
      const s = store().settings;
      const before = clone(s);
      return {
        text: `${on ? 'Start' : 'Stop'} accepting custom design requests in the Design Studio.`,
        run: async () => { await saveSection('settings', { ...s, designRequestsEnabled: on, accessoriesEnabled: on }); refreshIf('settings'); return `Done. Custom requests are ${on ? 'on' : 'off'}.`; },
        undo: async () => { await saveSection('settings', before); refreshIf('settings'); },
        show: '#settings',
      };
    },
    // Orders: status, paid, approve.
    (t, raw) => {
      const m = /\b(?:mark|set|move|make|change)?\s*(?:order\s*)?#?([a-z0-9]{2,6}-[a-z0-9-]{2,14})\s+(?:as |to |is )?(paid|unpaid|not paid|received|approved|in production|printing|ready|ready for pickup|picked up|completed|done|cancelled|canceled)\b/i.exec(raw)
        || /\b(approve|decline|cancel)\s+(?:order\s*)?#?([a-z0-9]{2,6}-[a-z0-9-]{2,14})\b/i.exec(raw);
      if (!m) return null;
      const verbFirst = /^(approve|decline|cancel)$/i.test(m[1]);
      const id = (verbFirst ? m[2] : m[1]).toUpperCase();
      const what = norm(verbFirst ? m[1] : m[2]);
      return {
        lookup: async () => {
          const orders = await A().call('GET', '/api/admin/orders');
          const o = orders.find((x) => x.id === id);
          if (!o) return { say: `I couldn't find order ${id}. Check the number on the Orders page.`, show: '#orders' };
          let body;
          let text;
          if (/^paid$/.test(what)) { body = { paid: true }; text = `Mark order ${id} (${o.customer.name}, ${money(o.total)}) as **paid**.`; }
          else if (/unpaid|not paid/.test(what)) { body = { paid: false }; text = `Mark order ${id} as **not paid**.`; }
          else if (what === 'approve') { body = { review: 'approved' }; text = `Approve order ${id} for ${o.customer.name}.`; }
          else if (what === 'decline') { body = { review: 'declined' }; text = `Decline order ${id} and cancel it. ${o.customer.name} will see it as cancelled.`; }
          else {
            const status = /production|printing/.test(what) ? 'in_production' : /ready/.test(what) ? 'ready' : /picked|completed|done/.test(what) ? 'completed' : /cancel/.test(what) ? 'cancelled' : what;
            body = { status };
            text = `Change order ${id} (${o.customer.name}) from “${o.statusLabel}” to “${{ received: 'Received', approved: 'Approved', in_production: 'In production', ready: 'Ready for pickup', completed: 'Picked up', cancelled: 'Cancelled' }[status]}”. ${status === 'ready' ? 'They can see this when they track their order.' : ''}`;
          }
          const undoBody = 'paid' in body ? { paid: o.paid } : body.status ? { status: o.status, statusNote: 'Changed back' } : null;
          return {
            text,
            run: async () => { await A().call('PATCH', `/api/admin/orders/${encodeURIComponent(id)}`, body); A().refreshSide(); refreshIf('orders', 'overview', 'approvals'); return `Done. Order ${id} is updated.`; },
            undo: undoBody ? async () => { await A().call('PATCH', `/api/admin/orders/${encodeURIComponent(id)}`, undoBody); refreshIf('orders', 'overview'); } : null,
            show: `#orders/all/${id}`,
          };
        },
      };
    },
    // Product description.
    (t, raw) => {
      const m = /^(?:please )?(?:change|set|update|edit|make)\s+(?:the )?(?:description (?:of|for) (?:the )?(.+?)|(.+?)(?:'s)? description)\s*(?:to|:|=|say|says)\s*(.+)$/i.exec(raw.trim());
      if (!m) return null;
      const p = findByName(store().products, m[1] || m[2]);
      if (!p) return { say: `I couldn't find a product called “${m[1] || m[2]}”.`, show: '#products' };
      const text = m[3].replace(/^["“']|["”']$/g, '').trim().slice(0, 400);
      const before = clone(store().products);
      return {
        text: `Change the ${p.name} description to: “${text}”`,
        run: async () => { await saveSection('products', before.map((x) => (x.id === p.id ? { ...x, description: text } : x))); refreshIf('products'); return `Done. The ${p.name} description is updated.`; },
        undo: async () => { await saveSection('products', before); refreshIf('products'); },
        show: '#products',
      };
    },
    // Rename a design.
    (t, raw) => {
      const m = /^(?:please )?(?:rename|call)\s+(?:the )?(?:design )?(.+?)\s+(?:to|as)\s+(.+)$/i.exec(raw.trim());
      if (!m) return null;
      const d = findByName(store().designs, m[1]);
      if (!d) return null;
      const name = m[2].replace(/^["“']|["”']$/g, '').trim().slice(0, 60);
      const before = clone(store().designs);
      return {
        text: `Rename the design “${d.name}” to “${name}”.`,
        run: async () => { await saveSection('designs', before.map((x) => (x.id === d.id ? { ...x, name } : x))); refreshIf('designs'); return `Done. It's now called “${name}”.`; },
        undo: async () => { await saveSection('designs', before); refreshIf('designs'); },
        show: '#designs',
      };
    },
    // Team (owner only).
    (t, raw) => {
      const m = /^(?:please )?(?:add|make)\s+(.+?)\s+(?:to the team|as a team member|a team member|as an owner|an owner|to the dashboard)(?:\s+with (?:the )?code\s+(\d{4,8}))?$/i.exec(raw.trim());
      if (!m) return null;
      if (!isOwner()) return { say: 'Only Mr. Setzer can add people to the team. Ask him!' };
      const name = m[1].replace(/^["“']|["”']$/g, '').trim().slice(0, 40);
      const role = /owner/i.test(raw) ? 'owner' : 'staff';
      let code = m[2];
      if (!code) {
        const a = new Uint32Array(4);
        do { crypto.getRandomValues(a); code = Array.from(a, (x) => x % 10).join(''); } while (/^(\d)\1+$/.test(code) || '0123456789'.includes(code) || '9876543210'.includes(code));
      }
      return {
        text: `Add **${name}** as ${role === 'owner' ? 'an owner (full control)' : 'a team member'} with the code **${code}**.`,
        run: async () => { await A().call('POST', '/api/admin/team', { name, pin: code, role }); refreshIf('team'); return `Done. ${name} can sign in with the code **${code}**. Give it to them in person.`; },
        show: '#team',
      };
    },
  ];

  // ----------------------------------------------- questions about the store --
  const isToday = (iso) => new Date(iso).toDateString() === new Date().toDateString();
  const QUESTIONS = [
    {
      test: (t) => /\b(what should i do|whats next|what next|to ?do|todo|need(s)? (my )?attention|catch me up|anything (i need|to do)|whats up|where do i start|summary|status update)\b/.test(t),
      run: async () => {
        const [o, orders] = await Promise.all([A().call('GET', '/api/admin/overview'), A().call('GET', '/api/admin/orders')]);
        const s = store().settings;
        const todo = [];
        const acts = [];
        if (!s.open) { todo.push('The store is **closed**. Customers can\'t check out.'); acts.push({ label: 'Open the store', say: 'open the store' }); }
        if (o.totals.pendingApprovals) { todo.push(`**${o.totals.pendingApprovals}** thing${o.totals.pendingApprovals === 1 ? '' : 's'} waiting for approval.`); acts.push({ label: 'Go to Approvals', go: '#approvals' }); }
        const fresh = orders.filter((x) => x.status === 'received' && x.review !== 'pending');
        if (fresh.length) { todo.push(`**${fresh.length}** new order${fresh.length === 1 ? '' : 's'} to start (status “Received”).`); acts.push({ label: 'See new orders', go: '#orders/received' }); }
        const making = orders.filter((x) => x.status === 'in_production');
        if (making.length) todo.push(`**${making.length}** order${making.length === 1 ? ' is' : 's are'} being printed. Mark them “Ready for pickup” when done.`);
        const ready = orders.filter((x) => x.status === 'ready');
        if (ready.length) { todo.push(`**${ready.length}** order${ready.length === 1 ? ' is' : 's are'} ready and waiting to be picked up.`); acts.push({ label: 'Ready orders', go: '#orders/ready' }); }
        const unpaid = orders.filter((x) => !x.paid && x.status !== 'cancelled');
        if (unpaid.length) todo.push(`**${unpaid.length}** order${unpaid.length === 1 ? ' hasn\'t' : 's haven\'t'} been marked paid (${money(unpaid.reduce((n, x) => n + x.total, 0))}).`);
        if (!store().announcements.some((a) => a.active)) todo.push('No announcement is showing. A short one (“Hoodies are back!”) helps sales.');
        const month = new Date().getMonth();
        if ((month === 10 || month === 11) && !store().holiday.enabled) { todo.push('It\'s holiday season and the holiday collection is **off**.'); acts.push({ label: 'Turn it on', say: 'turn on the holiday collection' }); }
        if (!todo.length) return { text: `All caught up, ${firstName()}! No approvals, no new orders, nothing waiting. Maybe freshen up the home page?`, acts: [{ label: 'Edit the website', go: '#site' }] };
        return { text: 'Here\'s what needs attention:', steps: todo, acts: acts.slice(0, 4) };
      },
    },
    {
      test: (t) => /\b(how many|number of|count)\b.*\borders?\b|\borders? (today|this week)\b|\btodays orders\b|\bany (new )?orders\b/.test(t),
      run: async () => {
        const orders = await A().call('GET', '/api/admin/orders');
        const today = orders.filter((o) => isToday(o.createdAt));
        const week = orders.filter((o) => Date.now() - new Date(o.createdAt) < 7 * 864e5);
        const open = orders.filter((o) => !['completed', 'cancelled'].includes(o.status));
        return { text: `**${today.length}** order${today.length === 1 ? '' : 's'} today, **${week.length}** in the last 7 days, **${orders.length}** all time. **${open.length}** still open (not picked up or cancelled).`, acts: [{ label: 'Open Orders', go: '#orders' }] };
      },
    },
    {
      test: (t) => /\b(sales|revenue|money|made|earned|income|how much)\b/.test(t) && !/\bprice|cost\b/.test(t),
      run: async () => {
        const o = await A().call('GET', '/api/admin/overview');
        const week = o.days.slice(-7).reduce((n, d) => n + d.revenue, 0);
        const today = o.days[o.days.length - 1];
        return { text: `Today: **${money(today.revenue)}**. Last 7 days: **${money(week)}**. All time: **${money(o.totals.revenue)}** from ${o.totals.orders} orders, and **${money(o.totals.paidRevenue)}** of that is marked paid. Average order: ${money(o.totals.averageOrder)}.`, acts: [{ label: 'See the chart', go: '#overview', spot: '.chart' }] };
      },
    },
    {
      test: (t) => /\b(unpaid|not paid|hasnt paid|havent paid|owe|owes|still owe|who paid|payment(s)? (due|missing))\b/.test(t),
      run: async () => {
        const orders = (await A().call('GET', '/api/admin/orders')).filter((x) => !x.paid && x.status !== 'cancelled');
        if (!orders.length) return { text: 'Everyone has paid. 🎉' };
        return { text: `${orders.length} order${orders.length === 1 ? '' : 's'} not marked paid (${money(orders.reduce((n, x) => n + x.total, 0))} total):`, steps: orders.slice(0, 8).map((o) => `**${o.id}**: ${o.customer.name}, ${money(o.total)} (${o.statusLabel})`), acts: [{ label: 'Open Orders', go: '#orders' }], hint: orders.length ? `Tip: type “mark ${orders[0].id} paid” and I'll do it.` : '' };
      },
    },
    {
      test: (t) => /\b(ready for pickup|waiting (to be )?picked|pickups?|who to call)\b/.test(t),
      run: async () => {
        const orders = (await A().call('GET', '/api/admin/orders')).filter((x) => x.status === 'ready');
        if (!orders.length) return { text: 'No orders are waiting for pickup right now.' };
        return { text: `${orders.length} ready for pickup:`, steps: orders.slice(0, 8).map((o) => `**${o.id}**: ${o.customer.name}${o.customer.phone ? `, ${o.customer.phone}` : ''}${o.paid ? '' : ' (not paid yet)'}`), acts: [{ label: 'Open them', go: '#orders/ready' }] };
      },
    },
    {
      test: (t) => /\b(approv\w*|pending|waiting|review|requests? waiting|quotes? waiting)\b/.test(t) && !/\bhow (do|to)\b/.test(t),
      run: async () => {
        const o = await A().call('GET', '/api/admin/overview');
        const n = o.totals.pendingApprovals;
        return { text: n ? `**${n}** item${n === 1 ? '' : 's'} waiting for approval (orders with “Other” designs or bring-your-own shirts, and custom design requests).` : 'Nothing is waiting for approval.', acts: n ? [{ label: 'Go to Approvals', go: '#approvals' }] : [] };
      },
    },
    {
      test: (t) => /\b(best ?sell|most popular|popular|top (seller|design|item|product)|selling (best|most)|favorite)\b/.test(t),
      run: async () => {
        const o = await A().call('GET', '/api/admin/overview');
        if (!o.topProducts.length) return { text: 'No orders yet, so no best sellers yet. Share the store link!' };
        const top = (l) => l.slice(0, 3).map((x) => `${x.name} (${x.count})`).join(', ');
        return { text: `Top items: **${top(o.topProducts)}**.\nTop designs: **${o.topDesigns.length ? top(o.topDesigns) : 'none yet'}**.\nTop sizes: ${top(o.topSizes)}.`, acts: [{ label: 'Feature the top design', say: o.topDesigns[0] ? `feature ${o.topDesigns[0].name}` : '' }].filter((a) => a.say) };
      },
    },
    {
      test: (t) => /\bis the (store|shop) (open|closed)\b|\b(store|shop) (status)\b|\bare we open\b/.test(t),
      run: async () => {
        const s = store().settings;
        return { text: `The store is **${s.open ? 'open' : 'closed'}**.`, acts: [{ label: s.open ? 'Close it' : 'Open it', say: s.open ? 'close the store' : 'open the store' }] };
      },
    },
    {
      test: (t) => /\b(who changed|who did|who edited|what changed|recent changes|activity|history)\b/.test(t),
      run: async () => {
        const list = await A().call('GET', '/api/admin/activity');
        return { text: 'The latest changes:', steps: list.slice(0, 6).map((a) => `**${a.who}**: ${a.what}`), acts: [{ label: 'Full activity log', go: '#activity' }] };
      },
    },
  ];

  // ------------------------------------------------------------ how-tos --
  const TOPICS = [
    { k: ['edit website', 'edit the website', 'home page', 'homepage', 'change the site', 'edit site', 'website', 'layout', 'front page', 'look of the store'], q: 'How do I edit the website?', go: '#site',
      steps: ['Click **Edit the website** in the menu.', 'Change the big words, button and designs at the top.', 'Use the ↑ ↓ arrows to move sections, and the switches to hide or show them.', 'Watch the preview on the right (try the **Phone** button).', 'Press **Publish changes** when it looks right.'], tip: 'Or just tell me, like “change the headline to Go Big Red” or “hide the about section”.' },
    { k: ['spotlight', 'own block', 'new section', 'add section', 'add block', 'promo', 'promote', 'feature something'], q: 'How do I add my own section?', go: '#site', spot: '#add-spot',
      steps: ['Open **Edit the website**.', 'Press **+ Add your own block** at the bottom.', 'Type a headline, some text, pick a design, a color and a button.', 'Move it with the arrows, then press **Publish changes**.'], tip: 'Or tell me: “add a block about senior hoodies”.' },
    { k: ['price', 'prices', 'cost', 'how much does', 'pricing', 'charge'], q: 'How do I change prices?', go: '#products',
      steps: ['Open **Products & pricing**.', 'Change the price in the shirt (blank) table or the print size table. A shirt costs the blank plus the print.', 'Press the Save button for that table.'], tip: 'Or tell me: “set the Hoodie price to 32”.' },
    { k: ['new design', 'add design', 'upload design', 'upload artwork', 'artwork', 'logo file', 'design file', 'add art'], q: 'How do I add a new design?', go: '#designs',
      steps: ['Open **Designs**.', 'Press **+ Add design** and type its name.', 'Choose if it can go on the front, the back, or both, and its group.', 'Save, then press **Upload** on that design and pick the image (PNG with a clear background works best).'], tip: 'For printing, use the full-size file in the OHS-Design-Originals folder, not the web copy.' },
    { k: ['hide design', 'remove design', 'delete design', 'turn off design'], q: 'How do I hide a design?', go: '#designs',
      steps: ['Open **Designs**.', 'Untick **Show** for that design.', 'Press **Save designs**.'], tip: 'Or tell me: “hide Cyclone 4”.' },
    { k: ['holiday', 'christmas', 'ornament', 'gifts', 'gift'], q: 'How does the holiday collection work?', go: '#holiday',
      steps: ['Open **Holiday collection**.', 'Turn it on with the switch at the top. It then shows in the store menu and on the home page.', 'Edit the title, order-by date, apparel bundles and gift items.', 'Press **Save holiday collection**.'], tip: 'Or tell me: “turn on the holiday collection”.' },
    { k: ['open the store', 'close the store', 'closed', 'open', 'close', 'pause orders', 'stop orders'], q: 'How do I open or close the store?', go: '#settings', spot: '#toggle-open',
      steps: ['Open **Store settings**.', 'Press the big **Close the store** / **Open the store** button.', 'While closed, customers can browse and track orders but can\'t check out.'], tip: 'Or tell me: “close the store”.' },
    { k: ['announcement', 'announce', 'red bar', 'banner', 'message at top', 'notice'], q: 'How do I post an announcement?', go: '#settings', spot: '#add-ann',
      steps: ['Open **Store settings**.', 'Under Announcements, press **+ Add** and type the message.', 'Press **Save announcements**. It shows in the red bar on every page.'], tip: 'Or tell me: “add an announcement: Hoodies are back!”' },
    { k: ['order', 'orders', 'status', 'process order', 'new order', 'fill order', 'update order'], q: 'How do I run an order?', go: '#orders',
      steps: ['Open **Orders** and click an order.', 'Change **Status** as you go: Received → Approved → In production → Ready for pickup → Picked up.', 'Tick **Paid** when they pay.', 'Press **Save changes**. The customer sees the new status when they track their order.'], tip: 'Or tell me: “mark OHS-1234 ready”.' },
    { k: ['paid', 'payment', 'mark paid', 'collect money', 'cash'], q: 'How do I mark an order paid?', go: '#orders',
      steps: ['Open **Orders** and click the order.', 'Tick **Paid**.', 'Press **Save changes**.'], tip: 'Or tell me: “mark OHS-1234 paid”. Ask me “who hasn\'t paid?” to see the list.' },
    { k: ['approve', 'approval', 'approvals', 'decline', 'other design', 'bring your own', 'byo'], q: 'What are approvals?', go: '#approvals',
      steps: ['Some orders need a yes before printing: an “Other” design the customer described, or a shirt they bring themselves.', 'Open **Approvals** and press **Approve** or **Decline**.', 'Custom design requests also land here: give them a price and a message, or decline.'] },
    { k: ['quote', 'custom request', 'design request', 'studio request', 'request'], q: 'How do I answer a custom design request?', go: '#approvals',
      steps: ['Open **Approvals** and find the request.', 'Type a price and a short message, then send the quote.', 'The customer accepts it when they track their request.'] },
    { k: ['message customer', 'tell customer', 'note to customer', 'contact customer'], q: 'How do I send a customer a message?', go: '#orders',
      steps: ['Open **Orders** and click the order.', 'Type in **Message to customer**.', 'Press **Save changes**. They see it when they track their order (email works only if the store\'s email is set up).'] },
    { k: ['cancel', 'refund', 'cancel order'], q: 'How do I cancel an order?', go: '#orders',
      steps: ['Open the order in **Orders**.', 'Set **Status** to **Cancelled**, add a short note why, and save.', 'If they already paid, give the money back the same way they paid (cash or school system).'] },
    { k: ['spreadsheet', 'csv', 'excel', 'export'], q: 'How do I get a spreadsheet of orders?', go: '#account', owner: true,
      steps: ['Open **My account** (owner only).', 'Press **Download orders spreadsheet (.csv)**. It opens in Excel or Google Sheets.'] },
    { k: ['backup', 'back up', 'save everything', 'download everything'], q: 'How do backups work?', go: '#account', owner: true,
      steps: ['The store saves a copy of everything every day in the data/backups folder (30 days kept).', 'To keep your own copy, open **My account** and press **Download full backup**.'] },
    { k: ['add student', 'add someone', 'add team', 'new student', 'team member', 'give access', 'add a kid', 'add person', 'new code for', 'student code'], q: 'How do I add a student?', go: '#team', owner: true,
      steps: ['Open **Team** (owner only).', 'Type their name, press **Make one** for a code (or type one), and choose **Team member**.', 'Press **Add to team** and give them the code in person.'], tip: 'Or tell me: “add Ava R. to the team”.' },
    { k: ['remove student', 'remove someone', 'graduated', 'kick', 'take away access', 'switch off'], q: 'How do I remove someone?', go: '#team', owner: true,
      steps: ['Open **Team**.', 'Press **Switch off** to block them for now, or **Remove** to take them off the team.', 'Their past changes stay in the Activity log.'] },
    { k: ['forgot code', 'lost code', 'reset code', 'new code', 'forgot pin', 'cant sign in', 'locked out'], q: 'Someone forgot their code', go: '#team',
      steps: ['Mr. Setzer opens **Team** and presses **New code** next to their name.', 'Give them the new code in person.', 'If Mr. Setzer forgets his own code: on the store computer, double-click **Reset Owner Code**.'] },
    { k: ['change my code', 'my code', 'change code', 'my pin', 'change pin', 'password'], q: 'How do I change my code?', go: '#account', spot: '#pin-form',
      steps: ['Open **My account**.', 'Type your current code, then your new code twice.', 'Press **Update code**.'] },
    { k: ['activity', 'log', 'who changed', 'history', 'who did'], q: 'How do I see who changed what?', go: '#activity',
      steps: ['Open **Activity**. Every sign-in and change is listed with the person\'s name and the time.', 'Pick a name in the menu to see only their changes.'] },
    { k: ['delete customer', 'privacy', 'personal details', 'remove customer details', 'anonymize'], q: 'How do I remove a customer\'s details?', go: '#orders', owner: true,
      steps: ['Open the order (or request) once it\'s picked up.', 'Press **Remove customer details** (owner only). The order stays for the sales numbers; the name, email and phone are erased.'] },
    { k: ['photo', 'product photo', 'picture of shirt', 'real photo'], q: 'How do I add a real product photo?', go: '#products',
      steps: ['Open **Products & pricing**.', 'Press **Upload photo** on that shirt and pick a picture.', 'The photo replaces the drawing in the store.'] },
    { k: ['print', 'printing', 'full size', 'print file', 'original file', 'resolution'], q: 'Which file do I print from?',
      steps: ['The store shows smaller web copies so it loads fast.', 'For printing, use the full-size files in the **OHS-Design-Originals** folder that came with the store.', 'The order shows the design name, print size and placement.'] },
    { k: ['track', 'tracking', 'customer track', 'where is my order'], q: 'How do customers track orders?',
      steps: ['On the store, customers click **Track Order** and type their order number and email.', 'They see the status you set, plus any message you wrote.'] },
    { k: ['store link', 'website link', 'url', 'share the store', 'address', 'how do customers get', 'find the store'], q: 'Where is the store link?',
      steps: ['On this computer the store is at the address in your browser, without “/admin”.', 'Press **View store ↗** at the top right to open it.', 'To let customers reach it from their phones, the store needs to be put online (see the README, “Put it online”).'] },
    { k: ['sizes', 'size', 'add size', 'xxl', '3xl'], q: 'How do I change sizes?', go: '#products',
      steps: ['Open **Products & pricing** and scroll to **Sizes**.', 'Turn sizes on or off, or add an extra charge (like +$2 for 2XL).', 'Press Save.'] },
    { k: ['color', 'colors', 'shirt color'], q: 'How do I change shirt colors?', go: '#products',
      steps: ['Open **Products & pricing** and scroll to **Colors**.', 'The store sells White, Red and Black. Turn a color off to hide it.', 'Press Save.'] },
    { k: ['sign out', 'log out', 'logout'], q: 'How do I sign out?', spot: '#logout',
      steps: ['Press **Sign out** at the bottom of the menu. Always sign out on a shared computer.'] },
    { k: ['smart mode', 'sams brain', 'brain', 'api key', 'google key', 'claude key', 'gemini', 'make sam smarter', 'ai'], q: 'How do I make Sam smarter?', go: '#brain', owner: true,
      steps: ['Open **Sam\'s brain** in the menu (owner only).', 'Paste a free Google key (aistudio.google.com/apikey) and/or a Claude key.', 'Set how many messages Claude may answer, choose what students get, and pick a personality.', 'Press **Save Sam\'s brain**, then **Test it**.'] },
    { k: ['what can you do', 'help', 'commands', 'what can i say', 'who are you', 'sam'], q: 'What can you do, Sam?', special: 'help' },
  ];
  const STOP = new Set('a an the i me my we our to do does how can could would should is are of on in for it this that and or with what where when please you your be at there'.split(' '));
  function matchTopics(t) {
    const words = t.split(' ').filter((w) => w && !STOP.has(w));
    return TOPICS.map((tp) => {
      let score = 0;
      for (const k of tp.k) {
        if (k.includes(' ') ? t.includes(k) : words.includes(k) || words.some((w) => w.length > 3 && (w.startsWith(k) || k.startsWith(w)))) score += k.includes(' ') ? 3 : 1;
      }
      return { tp, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  }

  // ---------------------------------------------------------------- UI --
  function rich(el, text) {
    // **bold** only; everything else is plain text.
    String(text).split(/(\*\*[^*]+\*\*)/).forEach((part) => {
      if (/^\*\*[^*]+\*\*$/.test(part)) {
        const b = document.createElement('strong');
        b.textContent = part.slice(2, -2);
        el.appendChild(b);
      } else if (part) el.appendChild(document.createTextNode(part));
    });
  }

  function say({ text, steps, acts, hint, done }) {
    const m = document.createElement('div');
    m.className = `sam-msg sam-msg--sam${done ? ' sam-msg--done' : ''}`;
    if (text) rich(m, text);
    if (steps && steps.length) {
      const ol = document.createElement('ol');
      steps.forEach((s) => { const li = document.createElement('li'); rich(li, s); ol.appendChild(li); });
      m.appendChild(ol);
    }
    if (hint) { const p = document.createElement('div'); p.style.marginTop = '6px'; p.style.color = '#6b6b72'; rich(p, hint); m.appendChild(p); }
    if (acts && acts.length) {
      const row = document.createElement('div');
      row.className = 'sam-acts';
      acts.forEach((a) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `sam-act${a.red ? ' sam-act--red' : ''}`;
        b.textContent = a.label;
        b.addEventListener('click', () => {
          if (a.once) row.querySelectorAll('button').forEach((x) => (x.disabled = true));
          if (a.run) a.run();
          else if (a.say) ask(a.say);
          else if (a.go) showMe(a.go, a.spot);
        });
        row.appendChild(b);
      });
      m.appendChild(row);
    }
    log.appendChild(m);
    log.scrollTop = log.scrollHeight;
    return m;
  }

  function you(text, thumb) {
    const m = document.createElement('div');
    m.className = 'sam-msg sam-msg--you';
    if (thumb) {
      const img = document.createElement('img');
      img.className = 'sam-thumb';
      img.alt = 'Attached picture';
      img.src = thumb;
      m.appendChild(img);
    }
    if (text) m.appendChild(document.createTextNode(text));
    log.appendChild(m);
    log.scrollTop = log.scrollHeight;
  }

  async function typing(ms = 350) {
    const t = document.createElement('div');
    t.className = 'sam-typing';
    t.innerHTML = '<i></i><i></i><i></i>';
    log.appendChild(t);
    log.scrollTop = log.scrollHeight;
    await new Promise((r) => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms));
    t.remove();
  }

  // Go to a page and point at the thing to click.
  function showMe(hash, selector) {
    const spot = () => {
      const el = selector ? document.querySelector(selector) : document.querySelector('#view .card, #view .site-top');
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('sam-spot');
      void el.offsetWidth;
      el.classList.add('sam-spot');
      setTimeout(() => el.classList.remove('sam-spot'), 3400);
    };
    if (matchMedia('(max-width: 560px)').matches) toggle(false);
    if (!hash || A().view() === hash.slice(1).split('/')[0]) return spot();
    window.addEventListener('ohs:view', () => setTimeout(spot, 150), { once: true });
    A().go(hash);
  }

  function chips() {
    const v = A().view();
    const base = ['What should I do?', 'Who hasn\'t paid?', 'Sales this week'];
    const byView = {
      site: ['Hide the about section', 'Add a block about new hoodies', 'Change the headline to Go Cyclones'],
      orders: ['Orders today', 'Who\'s ready for pickup?', 'How do I cancel an order?'],
      products: ['Set the Hoodie price to 32', 'How do I add a photo?'],
      designs: ['How do I add a design?', 'Best sellers'],
      settings: ['Add an announcement: Hoodies are back!', 'Close the store'],
      holiday: ['Turn on the holiday collection'],
      team: ['Add Ava R. to the team', 'Someone forgot their code'],
      overview: ['Best sellers', 'Edit the website'],
    };
    const list = [...(byView[v] || []), ...base].slice(0, 6);
    const box = root.querySelector('.sam-chips');
    box.textContent = '';
    list.forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sam-chip';
      b.textContent = c;
      b.addEventListener('click', () => ask(c));
      box.appendChild(b);
    });
  }

  function helpMessage() {
    const smart = brain.mode !== 'offline';
    return {
      text: smart
        ? `I'm Cyclone Sam, your store helper. Right now I'm in **smart mode** (${modeName()}), so you can ask me almost anything in your own words. I can:`
        : `I'm Cyclone Sam, your store helper. I'm in **offline mode**: free, no internet needed. I can:`,
      steps: [
        '**Make changes** for you: “close the store”, “set the Hoodie price to 32”, “add an announcement: Hoodies are back!”, “hide the about section”, “change the headline to Go Big Red”, “mark OHS-1234 paid”, “turn on the holiday collection”.',
        '**Answer questions** about the store: “what should I do?”, “orders today”, “who hasn\'t paid?”, “best sellers”.',
        '**Put pictures in the right place**: attach, drag or paste a picture (📎) and I\'ll add it as a new design, swap in better artwork, or use it as a product photo.',
        '**Show you how** to do anything on the dashboard, step by step.',
        smart ? '**Bigger jobs** in one go: “get the store ready for Christmas”, “rewrite the home page for spring sports”, “make all tees $1 cheaper”.' : 'Want me smarter? Mr. Setzer can add a free Google key on the **Sam\'s brain** page.',
      ],
      acts: [{ label: 'Take the tour', run: () => tour(0) }],
      hint: 'I always tell you exactly what I\'m about to change and wait for you to press **Do it**. Every change can be undone and is saved in the Activity log.',
    };
  }

  // ------------------------------------------------- smart mode (AI) --
  let brain = { mode: 'offline', starterLeft: 0 };
  const history = []; // the conversation sent to the AI (last 12 messages)
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const modeName = () => ({
    'claude-starter': `Claude, ${plural(brain.starterLeft, 'starter message')} left`,
    claude: brain.claudeLeft == null ? 'Claude' : `Claude, ${plural(brain.claudeLeft, 'message')} left`,
    gemini: 'Google Gemini, free',
    offline: 'offline',
  }[brain.mode] || 'offline');
  function showMode() {
    if (!root) return;
    root.querySelector('.sam-head small').textContent = brain.mode === 'offline' ? 'Store helper · offline mode' : `Smart mode · ${modeName()}`;
  }
  async function loadBrain() {
    try {
      brain = await A().call('GET', '/api/admin/sam');
    } catch {
      brain = { mode: 'offline', starterLeft: 0 };
    }
    showMode();
    // Mr. Setzer can switch Sam off for students on the Sam's brain page.
    if (brain.enabled === false && root) {
      root.remove();
      root = null;
    }
  }

  async function smart(raw, att) {
    history.push({ role: 'user', text: att ? `${raw}\n[A picture is attached: ${att.name}, ${att.width}×${att.height} px]` : raw });
    while (history.length > 12) history.shift();
    const wait = document.createElement('div');
    wait.className = 'sam-typing';
    wait.innerHTML = '<i></i><i></i><i></i>';
    log.appendChild(wait);
    log.scrollTop = log.scrollHeight;
    let r;
    try {
      r = await A().call('POST', '/api/admin/sam', { messages: history, ...(att ? { image: await aiCopy(att.file) } : {}) });
    } finally {
      wait.remove();
    }
    const before = brain;
    brain = { mode: r.mode, starterLeft: r.starterLeft, claudeLeft: r.claudeLeft, enabled: r.enabled };
    showMode();
    if (r.mode === 'offline' || typeof r.say !== 'string') {
      history.pop();
      return false; // answer offline instead
    }
    history.push({ role: 'assistant', text: r.say + (r.changes.length ? `\n[Proposed: ${r.changes.map((c) => c.summary).join(' | ')}]` : '') });
    const hint = [
      r.problems && r.problems.length ? `I left out ${r.problems.length === 1 ? 'one change that' : 'some changes that'} wouldn't work: ${r.problems.join('; ')}.` : '',
      ['claude-starter', 'claude'].includes(before.mode) && !['claude-starter', 'claude'].includes(r.mode)
        ? `(That was the last Claude message. From now on I use ${r.mode === 'gemini' ? 'the free Google key' : 'offline mode'}. ${isOwner() ? 'Change this any time on the Sam\'s brain page.' : ''})`
        : r.mode === 'claude-starter' ? `(${plural(r.starterLeft, 'Claude starter message')} left.)`
          : r.mode === 'claude' && r.claudeLeft != null && r.claudeLeft <= 3 ? `(${plural(r.claudeLeft, 'Claude message')} left.)` : '',
    ].filter(Boolean).join(' ');
    const pic = att && r.picture ? placePicture({ ...r.picture, targetId: r.picture.targetId }, att) : null;
    if (att && !pic && !r.changes.length) {
      // The AI wasn't sure: fall back to the button questions.
      say({ text: r.say, hint });
      pictureWizard(att, norm(raw));
      return true;
    }
    if (!r.changes.length && !pic) {
      say({ text: r.say, hint });
      return true;
    }
    const changes = r.changes.length ? aiChanges(r.changes) : null;
    pending = !changes ? pic : !pic ? changes : {
      // Picture first (a new design must exist before the home page can feature it).
      run: async () => { await pic.run(); await changes.run(); Object.assign(pending2, { show: pic.show, spot: pic.spot, storeLink: pic.storeLink }); return 'Done! The picture and the changes are all saved.'; },
      undo: async () => { await changes.undo(); await pic.undo(); },
    };
    const pending2 = pending;
    say({ text: r.say, steps: [...(pic ? [pic.text] : []), ...r.changes.map((c) => c.summary)], hint, acts: [{ label: 'Do it', red: true, once: true, run: doPending }, { label: 'Cancel', once: true, run: () => { pending = null; say({ text: 'Okay, nothing changed.' }); } }] });
    return true;
  }

  // Turns the AI's proposed changes into one "Do it" with one Undo.
  function aiChanges(list) {
    const before = [];
    const SHOW = { settings: '#settings', announcements: '#settings', products: '#products', sizes: '#products', colors: '#products', prints: '#products', designs: '#designs', holiday: '#holiday', site: '#site' };
    return {
      text: list.map((c) => c.summary).join('\n'),
      show: list[0].kind === 'order' ? `#orders/all/${list[0].orderId}` : SHOW[list[0].section],
      run: async () => {
        let orders = null;
        for (const c of list) {
          if (c.kind === 'section') {
            before.push({ kind: 'section', section: c.section, value: clone(store()[c.section]) });
            const out = await A().call('PUT', `/api/admin/store/${c.section}`, c.value);
            A().setSection(c.section, out);
          } else {
            orders = orders || (await A().call('GET', '/api/admin/orders'));
            const o = orders.find((x) => x.id === c.orderId);
            if (o) before.push({ kind: 'order', id: o.id, value: { ...(c.value.status ? { status: o.status, statusNote: 'Changed back' } : {}), ...(c.value.paid !== undefined ? { paid: o.paid } : {}), ...(c.value.publicNote !== undefined ? { publicNote: o.publicNote || '' } : {}) } });
            await A().call('PATCH', `/api/admin/orders/${encodeURIComponent(c.orderId)}`, c.value);
          }
        }
        A().refreshSide();
        refreshIf(A().view());
        return `Done! ${list.length === 1 ? 'The change is' : `All ${list.length} changes are`} saved.`;
      },
      undo: async () => {
        for (const b of before.reverse()) {
          if (b.kind === 'section') await saveSection(b.section, b.value);
          else await A().call('PATCH', `/api/admin/orders/${encodeURIComponent(b.id)}`, b.value);
        }
        A().refreshSide();
        refreshIf(A().view());
      },
    };
  }

  // ------------------------------------------- typo-tolerant offline mode --
  // Words Sam knows. A typed word that isn't one of them is swapped for the
  // closest one (one or two letters off), so "hoddie pirce" still works.
  function vocabulary() {
    const words = new Set();
    const add = (s) => norm(s).split(' ').forEach((w) => w.length > 2 && words.add(w));
    'close open store shop announcement announcements remove clear hide show price prices tagline headline button block section spotlight feature unfeature holiday christmas requests order orders paid unpaid ready pickup approve decline cancel team member owner code design designs website home page settings sizes colors products print prints tees hoodie hoodies crewneck sleeve sales revenue money popular best seller sellers unpaid approvals pending what should today week activity history change move bottom top upload photo backup spreadsheet customer delete refund message tour help'.split(' ').forEach(add);
    Object.values(BLOCK_WORDS).flat().forEach(add);
    TOPICS.forEach((tp) => tp.k.forEach(add));
    const s = store();
    if (s) [...s.products, ...s.prints, ...s.designs].forEach((x) => add(x.name));
    return words;
  }
  function dist(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 9;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }
  const SAME = { tshirt: 'tee', 'tshirts': 'tees', shirt: 'tee', shirts: 'tees', sweatshirt: 'hoodie', hoody: 'hoodie', hoodys: 'hoodies', xmas: 'christmas', bday: 'birthday', cost: 'price', costs: 'price', homepage: 'home page', site: 'website', pic: 'photo', pics: 'photos', picture: 'photo', banner: 'announcement', shutdown: 'close', kids: 'students', pin: 'code', password: 'code' };
  function fixTypos(t) {
    const known = vocabulary();
    return t.split(' ').map((w) => {
      if (SAME[w]) return SAME[w];
      if (w.length < 4 || known.has(w) || /\d/.test(w)) return w;
      let best = w;
      let bestD = w.length >= 7 ? 2 : 1;
      for (const k of known) {
        const dd = dist(w, k);
        if (dd > 0 && dd <= bestD) { best = k; bestD = dd; if (dd === 1) break; }
      }
      return best;
    }).join(' ');
  }

  // ---------------------------------------------------------------- tour --
  const TOUR = [
    { go: '#overview', spot: '.kpis', text: '**Overview** is home base: money in, orders, what needs approval, and what sells best.' },
    { go: '#orders', spot: '#order-filter', text: '**Orders** is where the work happens. Open an order and use the big next-step button: Approve → Start printing → Ready for pickup → Picked up.' },
    { go: '#approvals', spot: '#view .card', text: '**Approvals** holds special orders and custom design requests waiting for a yes or a price.' },
    { go: '#site', spot: '.site-grid', text: '**Edit the website** changes the home page with a live preview. Nothing goes live until you press Publish.' },
    { go: '#settings', spot: '#toggle-open', text: '**Store settings** opens or closes the store and posts announcements.' },
    { go: null, spot: '.sam-form', text: 'And that\'s me! Type anything here, like “what should I do?” or “close the store”. I always ask before changing anything. 🌪️' },
  ];
  function tour(i) {
    const step = TOUR[i];
    if (!step) return;
    if (i === 0) say({ text: `Quick tour: ${TOUR.length} stops, about a minute.` });
    const acts = i < TOUR.length - 1 ? [{ label: `Next (${i + 2} of ${TOUR.length})`, red: true, once: true, run: () => tour(i + 1) }, { label: 'Skip the tour', once: true, run: () => say({ text: 'No problem. Ask for “the tour” any time.' }) }] : [];
    say({ text: `${i + 1}. ${step.text}`, acts });
    if (step.go) {
      const keepOpen = !matchMedia('(max-width: 560px)').matches;
      showMe(step.go, step.spot);
      if (keepOpen) toggle(true);
    } else {
      const el = root.querySelector(step.spot);
      if (el) { el.classList.add('sam-spot'); setTimeout(() => el.classList.remove('sam-spot'), 3400); }
    }
  }
  const tourKey = () => `ohs-sam-tour-${(me() || {}).id || 'x'}`;
  function maybeTour() {
    let seen = true;
    try { seen = !!localStorage.getItem(tourKey()); localStorage.setItem(tourKey(), '1'); } catch { /* private mode: no tour */ }
    if (seen) return;
    toggle(true);
    say({ text: `Welcome to the OHS Store dashboard, ${firstName()}! Want a quick tour?`, acts: [{ label: 'Yes, show me', red: true, once: true, run: () => tour(0) }, { label: 'No thanks', once: true, run: () => say({ text: 'Okay! I\'m right here if you need me.' }) }] });
  }

  // ------------------------------------------------------------ pictures --
  // Pictures can be attached, dropped or pasted into Sam. Sam works out what
  // each one is for and puts it in the right place:
  //   new_design      a new entry in Designs (name, group, front/back) + its artwork
  //   replace_design  new artwork for an existing design (used everywhere it appears)
  //   product_photo   the photo on a product in Products & pricing
  //   holiday_photo   the photo on a holiday gift or bundle
  // Smart mode lets the AI look at the picture; offline mode asks with buttons.
  let attached = null; // { file, name, width, height, thumb }
  let wizard = null; // offline questions about a picture

  const slugify = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'design';
  const niceName = (fileName) => String(fileName || '').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 60);
  const showFor = (plan) => {
    const row = (id) => `[data-row]:has(input[data-k="id"][value="${CSS.escape(id)}"])`;
    if (plan.action === 'new_design' || plan.action === 'replace_design') return { go: '#designs', spot: `.dcard:has([data-res-for="${CSS.escape(plan.targetId)}"])` };
    if (plan.action === 'product_photo') return { go: '#products', spot: row(plan.targetId) };
    return { go: '#holiday', spot: row(plan.targetId) };
  };

  async function attach(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      say({ text: /hei[cf]/i.test(file.type + file.name) ? 'That is an iPhone HEIC photo. On the iPhone choose Settings → Camera → Formats → Most Compatible, or email the photo to yourself and save it from there.' : 'I can use PNG, JPG or WebP pictures.' });
      return;
    }
    if (file.size > 40 * 1024 * 1024) return say({ text: 'That picture is over 40 MB. Try a smaller copy.' });
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bmp) return say({ text: "I couldn't open that picture. Try saving it as PNG or JPG." });
    const k = Math.min(1, 120 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    attached = { file, name: file.name || 'picture', width: bmp.width, height: bmp.height, thumb: c.toDataURL('image/png') };
    const chip = root.querySelector('.sam-attach');
    chip.hidden = false;
    chip.querySelector('img').src = attached.thumb;
    chip.querySelector('span').textContent = `${attached.name} · ${attached.width}×${attached.height}`;
    root.querySelector('.sam-text').focus();
  }
  function clearAttach() {
    attached = null;
    const chip = root && root.querySelector('.sam-attach');
    if (chip) chip.hidden = true;
  }

  // A smaller copy for the AI to look at (keeps the request fast and cheap).
  async function aiCopy(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; // transparent artwork is easier to see on white
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }

  // Describe a plan in one line, for the "Here's what I'll do" message.
  function planText(plan, att) {
    const where = plan.front && plan.back ? 'front and back' : plan.front ? 'front only' : 'back only';
    const small = (plan.action === 'new_design' || plan.action === 'replace_design') && Math.max(att.width, att.height) < 1500
      ? ` Heads up: it's only ${Math.max(att.width, att.height)} px, so it may print a bit soft. A bigger file is better if you have one.` : '';
    const g = { classic: 'Cyclones classics', sports: 'Sports', holiday: 'Holiday' }[plan.group] || 'Cyclones classics';
    return {
      new_design: `Add a new design called “${plan.name}” (${where}, in the ${g} group) with this picture. It shows up in Designs, the store's design gallery and the customizer right away.${small}`,
      replace_design: `Use this picture as the new artwork for “${plan.name}”. It changes everywhere that design is shown.${small}`,
      product_photo: `Use this photo for the product “${plan.name}”. It replaces the drawing in the shop.`,
      holiday_photo: `Use this photo for the holiday item “${plan.name}”.`,
    }[plan.action];
  }

  // Makes the change. Returns the pending action Sam asks "Do it" about.
  function placePicture(plan, att) {
    let undo = null;
    const job = {
      text: planText(plan, att),
      show: null,
      run: async () => {
        if (plan.action === 'new_design') {
          const before = clone(store().designs);
          const taken = new Set(before.map((d) => d.id));
          let id = slugify(plan.name);
          for (let n = 2; taken.has(id); n++) id = `${slugify(plan.name).slice(0, 36)}-${n}`;
          await saveSection('designs', [...before, { id, name: plan.name, front: !!plan.front, back: !!plan.back, active: true, group: plan.group || 'classic', note: '' }]);
          const entry = await A().upload('design', id, att.file);
          A().setSection('designs', store().designs.map((d) => (d.id === id ? entry : d)));
          plan.targetId = id;
          undo = async () => { await saveSection('designs', before); };
        } else {
          const target = plan.action === 'replace_design' ? 'design' : plan.action === 'product_photo' ? 'product' : 'holiday';
          const section = target === 'design' ? 'designs' : target === 'product' ? 'products' : 'holiday';
          const list = target === 'holiday' ? store().holiday.items : store()[section];
          const old = (list.find((x) => x.id === plan.targetId) || {})[target === 'design' ? 'image' : 'photo'] || null;
          const entry = await A().upload(target, plan.targetId, att.file);
          const swap = (l) => l.map((x) => (x.id === entry.id ? entry : x));
          A().setSection(section, target === 'holiday' ? { ...store().holiday, items: swap(store().holiday.items) } : swap(store()[section]));
          undo = async () => {
            const back = await A().call('POST', '/api/admin/images', { target, id: plan.targetId, restore: old });
            A().setSection(section, target === 'holiday' ? { ...store().holiday, items: store().holiday.items.map((x) => (x.id === back.id ? back : x)) } : store()[section].map((x) => (x.id === back.id ? back : x)));
          };
        }
        const where = showFor(plan);
        job.show = where.go;
        job.spot = where.spot;
        job.storeLink = plan.action === 'holiday_photo' ? '/#/holiday' : plan.action === 'product_photo' ? '/#/shop' : '/#/designs';
        refreshIf(where.go.slice(1));
        return plan.action === 'new_design' ? `Done! “${plan.name}” is now a design. Customers can pick it in the customizer.` : 'Done! The new picture is in place.';
      },
      undo: async () => { if (undo) { await undo(); refreshIf(A().view()); } },
    };
    return job;
  }

  function confirmPicture(plan, att, extraText) {
    pending = placePicture(plan, att);
    say({ text: `${extraText ? `${extraText}\n\n` : ''}Here's what I'll do:\n${pending.text}`, acts: [{ label: 'Do it', red: true, once: true, run: doPending }, { label: 'Cancel', once: true, run: () => { pending = null; say({ text: 'Okay, nothing changed.' }); } }] });
  }

  // Offline: a few button questions decide where the picture goes.
  function pictureWizard(att, t) {
    const designs = store().designs;
    const guessDesign = findByName(designs, niceName(att.name));
    const wide = att.width > att.height * 1.35;
    // The words typed with the picture can answer the questions up front.
    if (/\b(photo|picture) (of|for) (the )?/.test(t) || /\bproduct\b/.test(t)) {
      const p = findByName(store().products, t.replace(/.*\b(of|for) (the )?/, ''));
      if (p) return confirmPicture({ action: 'product_photo', targetId: p.id, name: p.name }, att);
    }
    if (/\b(replace|better|bigger|new version|update|full size|original)\b/.test(t)) {
      const d = findByName(designs, t.replace(/\b(replace|better|bigger|new version of|update|full size|original|copy|of|the|design|for|artwork)\b/g, ' ').trim()) || guessDesign;
      if (d) return confirmPicture({ action: 'replace_design', targetId: d.id, name: d.name }, att);
    }
    const named = /\bnew design(?: called| named|:)?\s+(.+)$/.exec(t);
    wizard = { att, plan: { action: 'new_design', front: !wide, back: true, group: /christmas|holiday|santa|snow|tree|merry/.test(norm(att.name)) ? 'holiday' : /ball|track|football|basket|cross|game|run|sport/.test(norm(att.name)) ? 'sports' : 'classic' } };
    if (named) {
      wizard.plan.name = niceName(named[1]);
      return askPlacement();
    }
    const acts = [
      { label: 'New design', red: true, once: true, run: () => askName() },
      { label: 'Better copy of a design', once: true, run: () => askWhich('replace_design') },
      { label: 'Photo of a product', once: true, run: () => askWhich('product_photo') },
    ];
    if (store().holiday.items.length) acts.push({ label: 'Photo of a holiday item', once: true, run: () => askWhich('holiday_photo') });
    acts.push({ label: 'Cancel', once: true, run: () => { wizard = null; say({ text: 'Okay, I won\'t use that picture.' }); } });
    say({ text: `Got it (${att.width}×${att.height}). What is this picture for?${guessDesign ? `\nIt might be a new copy of “${guessDesign.name}”.` : ''}`, acts });
  }
  function askName() {
    if (!wizard) return;
    wizard.step = 'name';
    const guess = niceName(wizard.att.name);
    say({ text: 'What should the new design be called? Type the name.', acts: guess && !/^(Image|Img|Photo|Picture|Screenshot|Untitled)\b/i.test(guess) ? [{ label: `Use “${guess}”`, once: true, run: () => { wizard.plan.name = guess; askPlacement(); } }] : [] });
  }
  function askPlacement() {
    if (!wizard) return;
    wizard.step = null;
    const set = (front, back) => () => { wizard.plan.front = front; wizard.plan.back = back; askGroup(); };
    say({ text: `Where can “${wizard.plan.name}” be printed?${wizard.att.width > wizard.att.height * 1.35 ? ' (It\'s wide, so the back usually fits best.)' : ''}`, acts: [
      { label: 'Front and back', red: true, once: true, run: set(true, true) },
      { label: 'Front only', once: true, run: set(true, false) },
      { label: 'Back only', once: true, run: set(false, true) },
    ] });
  }
  function askGroup() {
    const set = (g) => () => { wizard.plan.group = g; const w = wizard; wizard = null; confirmPicture(w.plan, w.att); };
    say({ text: 'Which group should it go in?', acts: [
      { label: 'Cyclones classics', red: wizard.plan.group === 'classic', once: true, run: set('classic') },
      { label: 'Sports', red: wizard.plan.group === 'sports', once: true, run: set('sports') },
      { label: 'Holiday', red: wizard.plan.group === 'holiday', once: true, run: set('holiday') },
    ] });
  }
  function askWhich(action) {
    if (!wizard) return;
    const list = action === 'replace_design' ? store().designs : action === 'product_photo' ? store().products : store().holiday.items;
    const pick = (x) => () => { const w = wizard; wizard = null; confirmPicture({ action, targetId: x.id, name: x.name }, w.att); };
    if (list.length <= 9) {
      return say({ text: 'Which one?', acts: list.map((x) => ({ label: x.name, once: true, run: pick(x) })) });
    }
    wizard.step = 'which';
    wizard.action = action;
    const guess = findByName(list, niceName(wizard.att.name));
    say({ text: 'Which design is it? Type its name (or part of it).', acts: guess ? [{ label: guess.name, once: true, run: pick(guess) }] : [] });
  }
  // Typed answers while the picture questions are open.
  function wizardAnswer(raw) {
    if (!wizard || !wizard.step) return false;
    if (/^(cancel|stop|never ?mind)$/i.test(raw.trim())) { wizard = null; say({ text: 'Okay, I won\'t use that picture.' }); return true; }
    if (wizard.step === 'name') {
      wizard.plan.name = raw.trim().replace(/^["“']|["”']$/g, '').slice(0, 60);
      askPlacement();
      return true;
    }
    const list = wizard.action === 'replace_design' ? store().designs : store().holiday.items;
    const x = findByName(list, raw);
    if (!x) { say({ text: `I couldn't find “${raw}”. Try another part of the name, or type cancel.` }); return true; }
    const w = wizard;
    wizard = null;
    confirmPicture({ action: w.action, targetId: x.id, name: x.name }, w.att);
    return true;
  }

  // ------------------------------------------------------------- brain --
  async function ask(raw) {
    raw = String(raw || '').trim().slice(0, 2000);
    const att = attached;
    if (!raw && !att) return;
    clearAttach();
    you(raw, att && att.thumb);
    if (!raw) raw = 'Here is a picture.';
    let t = norm(raw);
    try {
      if (!att && wizardAnswer(raw)) return;
      if (att) {
        wizard = null;
        pending = null;
        if (brain.mode !== 'offline') {
          try {
            if (await smart(raw, att)) return;
          } catch (e) {
            say({ text: `${e.message} I'll ask a couple of quick questions instead.` });
          }
        }
        await typing();
        return pictureWizard(att, t);
      }
      // A change is waiting for a yes or no.
      if (pending) {
        if (/^(y|yes|yeah|yep|sure|ok|okay|do it|go|go ahead|confirm|please do)\b/.test(t)) return doPending();
        if (/^(n|no|nope|cancel|stop|never ?mind|dont)\b/.test(t)) { pending = null; return say({ text: 'Okay, I didn\'t change anything.' }); }
        pending = null;
      }
      if (/^(hi|hey|hello|yo|sup|good (morning|afternoon))\b/.test(t) && t.split(' ').length <= 3) { await typing(); return say({ text: `Hi ${firstName()}! What can I help with?` }); }
      if (/^(thanks|thank you|thx|ty)\b/.test(t)) { await typing(); return say({ text: 'Anytime. Go Cyclones! 🌪️' }); }
      if (/\b(tour|show me around|walk me through)\b/.test(t)) return tour(0);

      // Smart mode: the AI answers anything; offline mode is the backup.
      if (brain.mode !== 'offline') {
        try {
          if (await smart(raw)) return;
        } catch (e) {
          say({ text: `${e.message} I'll answer in offline mode instead.` });
        }
      }

      await typing();
      raw = raw.slice(0, 300);
      // Try the words as typed first; only if nothing matches, fix typos and try again.
      const fixed = fixTypos(t);
      let gaveUp = null; // a "couldn't find that" answer, kept until the typo-fixed words are tried
      for (const [tt, rr] of fixed === t ? [[t, raw]] : [[t, raw], [fixed, fixed]]) {
        for (const cmd of COMMANDS) {
          let c = cmd(tt, rr);
          if (!c) continue;
          if (c.lookup) c = await c.lookup();
          if (c.say && tt === t && fixed !== t && /couldn't|could not/.test(c.say)) { gaveUp = gaveUp || c; break; }
          if (c.say) return say({ text: c.say, acts: c.show ? [{ label: 'Show me', go: c.show }] : [] });
          pending = c;
          return say({ text: `Here's what I'll do:\n${c.text}`, acts: [{ label: 'Do it', red: true, once: true, run: doPending }, { label: 'Cancel', once: true, run: () => { pending = null; say({ text: 'Okay, nothing changed.' }); } }] });
        }
        for (const q of QUESTIONS) {
          if (q.test(tt)) {
            const r = await q.run();
            return say(r);
          }
        }
      }
      if (gaveUp) return say({ text: gaveUp.say, acts: gaveUp.show ? [{ label: 'Show me', go: gaveUp.show }] : [] });
      let found = matchTopics(t);
      if (!found.length && fixed !== t) found = matchTopics(fixed);
      if (found.length) {
        const tp = found[0].tp;
        if (tp.special === 'help') return say(helpMessage());
        if (tp.owner && !isOwner()) return say({ text: `${tp.q.replace(/\?$/, '')}: that's an owner-only job. Ask Mr. Setzer to do it.` });
        const acts = [];
        if (tp.go || tp.spot) acts.push({ label: 'Show me', red: true, go: tp.go, spot: tp.spot });
        found.slice(1, 3).filter((x) => x.score >= found[0].score - 1 && !x.tp.special).forEach((x) => acts.push({ label: x.tp.q, say: x.tp.q }));
        return say({ text: `**${tp.q}**`, steps: tp.steps, acts, hint: tp.tip });
      }
      return say({
        text: 'I\'m not sure about that one. Here are things I can help with:',
        acts: ['What should I do?', 'How do I edit the website?', 'How do I run an order?', 'Take the tour'].map((x) => ({ label: x, say: x })),
        hint: brain.mode === 'offline' ? 'Tip: short commands work best, like “close the store” or “set the Tee price to 15”. For open-ended questions, Mr. Setzer can switch on smart mode on the Sam\'s brain page.' : '',
      });
    } catch (e) {
      return say({ text: `That didn't work: ${e.message}` });
    }
  }

  async function doPending() {
    const c = pending;
    pending = null;
    if (!c) return;
    await typing(250);
    try {
      const msg = await c.run();
      const acts = [];
      if (c.undo) {
        acts.push({ label: 'Undo', once: true, run: async () => {
          try { await c.undo(); say({ text: 'Undone. It\'s back the way it was.' }); } catch (e) { say({ text: `I couldn't undo that: ${e.message}` }); }
        } });
      }
      if (c.show) acts.push({ label: 'Show me', go: c.show, spot: c.spot });
      if (c.storeLink || /site|settings|holiday|designs|products/.test(c.show || '')) acts.push({ label: 'See it on the store ↗', run: () => window.open(c.storeLink || '/', '_blank', 'noopener') });
      say({ text: msg, acts, done: true });
    } catch (e) {
      say({ text: `I couldn't do that: ${e.message}` });
    }
  }

  // ---------------------------------------------------------- mount --
  function toggle(open) {
    const panel = root.querySelector('.sam');
    const show = open ?? panel.hidden;
    panel.hidden = !show;
    document.body.classList.toggle('sam-open', show);
    root.querySelector('.sam-fab').classList.remove('has-news');
    if (show) {
      if (!greeted) {
        greeted = true;
        say({ text: `Hey ${firstName()}! I'm Cyclone Sam 🌪️ I can answer questions and make changes for you. Just type what you want, like “close the store” or “what should I do?”` });
      }
      chips();
      setTimeout(() => root.querySelector('.sam-text').focus(), 50);
    }
  }

  function mount() {
    if (root) return;
    root = document.createElement('div');
    root.innerHTML = `
      <button type="button" class="sam-fab has-news" aria-label="Ask Cyclone Sam for help"><img src="${AVATAR}" alt=""><span>Ask Sam<small>Store helper</small></span></button>
      <section class="sam" role="dialog" aria-label="Cyclone Sam, store helper" hidden>
        <header class="sam-head"><img src="${AVATAR}" alt=""><div><strong>Cyclone Sam</strong><small>Store helper</small></div><button type="button" data-help aria-label="What can Sam do?">?</button><button type="button" data-close aria-label="Close">×</button></header>
        <div class="sam-log" aria-live="polite"></div>
        <div class="sam-chips"></div>
        <div class="sam-attach" hidden><img alt=""><span></span><button type="button" aria-label="Remove picture">×</button></div>
        <form class="sam-form"><button type="button" class="sam-clip" aria-label="Attach a picture" title="Attach a picture (or drag one here, or paste it)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><input type="file" accept="image/png,image/jpeg,image/webp" hidden><input class="sam-text" placeholder="Ask Sam, or attach a picture…" maxlength="2000" aria-label="Message Sam" enterkeyhint="send"><button type="submit">Send</button></form>
        <div class="sam-drop" hidden>Drop the picture for Sam</div>
      </section>`;
    document.body.appendChild(root);
    log = root.querySelector('.sam-log');
    root.querySelector('.sam-fab').addEventListener('click', () => toggle(true));
    root.querySelector('[data-close]').addEventListener('click', () => toggle(false));
    root.querySelector('[data-help]').addEventListener('click', () => { you('What can you do?'); say(helpMessage()); });
    const panel = root.querySelector('.sam');
    const fileInput = root.querySelector('.sam-form input[type=file]');
    root.querySelector('.sam-clip').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => { attach(fileInput.files[0]); fileInput.value = ''; });
    root.querySelector('.sam-attach button').addEventListener('click', clearAttach);
    root.querySelector('.sam-text').addEventListener('paste', (e) => {
      const f = [...(e.clipboardData ? e.clipboardData.files : [])].find((x) => x.type.startsWith('image/'));
      if (f) { e.preventDefault(); attach(f); }
    });
    const drop = root.querySelector('.sam-drop');
    panel.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); drop.hidden = false; } });
    panel.addEventListener('dragleave', (e) => { if (!panel.contains(e.relatedTarget)) drop.hidden = true; });
    panel.addEventListener('drop', (e) => { e.preventDefault(); drop.hidden = true; attach(e.dataTransfer.files[0]); });
    root.querySelector('.sam-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = e.target.querySelector('.sam-text');
      const v = input.value;
      input.value = '';
      ask(v);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && root && !root.querySelector('.sam').hidden) toggle(false);
    });
    window.addEventListener('ohs:view', () => { if (root && !root.querySelector('.sam').hidden) chips(); });
    loadBrain();
    setTimeout(maybeTour, 900);
  }

  window.addEventListener('ohs:signin', mount);
  window.addEventListener('ohs:signout', () => {
    if (root) root.remove();
    root = null;
    greeted = false;
    pending = null;
    history.length = 0;
    attached = null;
    wizard = null;
  });
  window.addEventListener('ohs:sam-settings', loadBrain);
})();
