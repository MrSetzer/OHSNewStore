'use strict';
// Catalog rules shared by checkout and the dashboard: the public catalog,
// server-side pricing of cart items, and validation of catalog edits.

const v = require('./validate');
const { validateSite } = require('./site');
const { ValidationError } = v;

const SHAPES = ['tee', 'long', 'crew', 'hoodie'];
const MERCH_SHAPES = ['ornament', 'mug', 'tote', 'poster', 'card'];
const DESIGN_GROUPS = ['classic', 'sports', 'holiday'];
const REQUEST_CATEGORIES = ['apparel', 'logo', 'gift', 'signage', 'other'];

function publicCatalog(d) {
  const s = d.settings;
  const designs = d.designs.filter((x) => x.active).map(({ id, name, front, back, image, group }) => ({ id, name, front, back, image, group: group || 'classic' }));
  const holiday = d.holiday.enabled
    ? {
        title: d.holiday.title, subtitle: d.holiday.subtitle, orderBy: d.holiday.orderBy,
        items: d.holiday.items.filter((h) => h.active && holidayUsable(d, h)).map((h) => (h.kind === 'merch'
          ? { id: h.id, kind: 'merch', name: h.name, description: h.description, shape: h.shape, design: h.design, hex: h.hex, photo: h.photo || null,
              personalize: !!h.personalize, personalizeLabel: h.personalizeLabel || '', price: h.price }
          : { id: h.id, kind: 'apparel', name: h.name, description: h.description, productId: h.productId, printId: h.printId,
              front: h.front, back: h.back, photo: h.photo || null, price: holidayUnit(d, h) })),
      }
    : null;
  return {
    settings: {
      storeName: s.storeName, school: s.school, tagline: s.tagline, open: s.open, closedMessage: s.closedMessage,
      contactEmail: s.contactEmail, pickupInfo: s.pickupInfo, paymentInfo: s.paymentInfo, sizeTip: s.sizeTip,
      accessoriesEnabled: s.accessoriesEnabled, designRequestsEnabled: s.designRequestsEnabled, about: s.about,
    },
    announcements: d.announcements.filter((a) => a.active).map(({ id, text }) => ({ id, text })),
    products: d.products.filter((p) => p.active).map(({ id, name, price, shape, popular, byo, photo, description }) => ({ id, name, price, shape, popular, byo, photo, description })),
    sizes: d.sizes.filter((x) => x.active).map(({ name, upcharge }) => ({ name, upcharge })),
    colors: d.colors.filter((c) => c.active).map(({ id, name, hex, special, note }) => ({ id, name, hex, special, note: note || '' })),
    prints: d.prints.filter((p) => p.active).map(({ id, name, dims, price, front, back }) => ({ id, name, dims, price, front, back })),
    designs,
    holiday,
    site: { hero: d.site.hero, blocks: d.site.blocks, featured: d.site.featured.filter((id) => designs.some((x) => x.id === id)) },
  };
}

const find = (list, id) => list.find((x) => x.id === id);

function holidayUsable(d, h) {
  if (h.kind === 'merch') {
    const des = find(d.designs, h.design);
    return des && des.active;
  }
  const p = find(d.products, h.productId);
  const pr = find(d.prints, h.printId);
  return p && p.active && pr && pr.active;
}

function holidayUnit(d, h) {
  if (h.kind === 'merch' || h.price != null) return h.price;
  return find(d.products, h.productId).price + find(d.prints, h.printId).price;
}

function resolveDesign(d, sel, side, needed) {
  if (!needed) return null;
  const field = side === 'front' ? 'frontDesign' : 'backDesign';
  if (!sel || typeof sel !== 'object') throw new ValidationError(`Choose a design for the ${side}.`, field);
  if (sel.other != null && sel.other !== '') {
    return { other: v.text(sel.other, { field, max: 120, required: true }) };
  }
  const design = find(d.designs, sel.id);
  if (!design || !design.active || !design[side]) throw new ValidationError(`That ${side} design is not available.`, field);
  return { id: design.id, name: design.name };
}

// Turn one cart line from the browser into a priced, snapshotted order item.
// Prices always come from the store data, never from the browser.
function priceItem(d, raw) {
  v.object(raw, 'item');
  const reasons = [];
  let product, print, front, back, unit, holidayItem = null;

  if (raw.holidayItemId) {
    if (!d.holiday.enabled) throw new ValidationError('The holiday collection is closed.', 'item');
    holidayItem = d.holiday.items.find((h) => h.id === raw.holidayItemId && h.active && holidayUsable(d, h));
    if (!holidayItem) throw new ValidationError('That holiday item is no longer available.', 'item');
    if (holidayItem.kind === 'merch') return priceMerch(d, holidayItem, raw);
    product = find(d.products, holidayItem.productId);
    print = find(d.prints, holidayItem.printId);
    front = resolveDesign(d, holidayItem.front && { id: holidayItem.front }, 'front', !!print.front);
    back = resolveDesign(d, holidayItem.back && { id: holidayItem.back }, 'back', !!print.back);
  } else {
    product = find(d.products, raw.productId);
    if (!product || !product.active) throw new ValidationError('That product is no longer available.', 'productId');
    print = find(d.prints, raw.printId);
    if (!print || !print.active) throw new ValidationError('Choose a print size.', 'printId');
    front = resolveDesign(d, raw.front, 'front', !!print.front);
    back = resolveDesign(d, raw.back, 'back', !!print.back);
  }

  const size = d.sizes.find((s) => s.active && s.name === raw.size);
  if (!size) throw new ValidationError('Choose a size.', 'size');
  const color = d.colors.find((c) => c.active && c.id === raw.colorId);
  if (!color) throw new ValidationError('Choose a color.', 'colorId');
  const colorNote = v.text(raw.colorNote, { field: 'colorNote', max: 80, required: color.special });
  const qty = v.int(raw.qty, { field: 'quantity', min: 1, max: 100 });
  const note = v.text(raw.note, { field: 'itemNote', max: 300, multiline: true });

  unit = holidayItem ? holidayUnit(d, holidayItem) : product.price + print.price;
  unit += size.upcharge || 0;

  if (product.byo) reasons.push('Customer is bringing their own apparel');
  if (color.special) reasons.push(`Special color: ${colorNote}`);
  if (front && front.other) reasons.push(`Custom front design: ${front.other}`);
  if (back && back.other) reasons.push(`Custom back design: ${back.other}`);

  return {
    item: {
      productId: product.id, productName: product.name, shape: product.shape, byo: !!product.byo,
      holidayItemId: holidayItem ? holidayItem.id : null, holidayName: holidayItem ? holidayItem.name : null,
      size: size.name, colorId: color.id, colorName: color.name, colorHex: color.hex, colorNote,
      printId: print.id, printName: `${print.name} (${print.dims})`, printFront: print.front, printBack: print.back,
      front, back, qty, unitPrice: unit, lineTotal: unit * qty, note,
    },
    reasons,
  };
}

// Gifts and ornaments: no size or color, optional personalization line.
function priceMerch(d, h, raw) {
  const qty = v.int(raw.qty, { field: 'quantity', min: 1, max: 100 });
  const personalization = h.personalize ? v.text(raw.personalization, { field: 'personalization', max: 40 }) : '';
  const design = find(d.designs, h.design);
  const note = v.text(raw.note, { field: 'itemNote', max: 300, multiline: true });
  return {
    item: {
      productId: null, productName: h.name, shape: h.shape, merch: true, byo: false,
      holidayItemId: h.id, holidayName: h.name, design: { id: design.id, name: design.name }, hex: h.hex || '#ffffff',
      size: '-', colorId: null, colorName: '-', colorHex: null, colorNote: '', personalization,
      printId: null, printName: 'Holiday gift', printFront: null, printBack: false, front: null, back: null,
      qty, unitPrice: h.price, lineTotal: h.price * qty, note,
    },
    reasons: [],
  };
}

function priceCart(d, items) {
  v.array(items, { field: 'items', max: 25 });
  if (!items.length) throw new ValidationError('Your cart is empty.', 'items');
  const priced = items.map((raw, i) => {
    try {
      return priceItem(d, raw);
    } catch (e) {
      if (e instanceof ValidationError) e.message = `Item ${i + 1}: ${e.message}`;
      throw e;
    }
  });
  return {
    items: priced.map((p) => p.item),
    reasons: priced.flatMap((p) => p.reasons),
    subtotal: priced.reduce((sum, p) => sum + p.item.lineTotal, 0),
  };
}

// ---- dashboard edits: each section is rebuilt from scratch -------------

function uniqueIds(list, what) {
  const seen = new Set();
  for (const x of list) {
    if (seen.has(x.id)) throw new ValidationError(`Two ${what} have the id "${x.id}".`, 'id');
    seen.add(x.id);
  }
  return list;
}

const sections = {
  site: validateSite,
  settings(input) {
    v.object(input, 'settings');
    return {
      storeName: v.text(input.storeName, { field: 'storeName', max: 60, required: true }),
      school: v.text(input.school, { field: 'school', max: 80, required: true }),
      tagline: v.text(input.tagline, { field: 'tagline', max: 160 }),
      open: v.bool(input.open),
      closedMessage: v.text(input.closedMessage, { field: 'closedMessage', max: 300, multiline: true }),
      contactEmail: input.contactEmail ? v.email(input.contactEmail, 'contactEmail') : '',
      pickupInfo: v.text(input.pickupInfo, { field: 'pickupInfo', max: 400, multiline: true }),
      paymentInfo: v.text(input.paymentInfo, { field: 'paymentInfo', max: 400, multiline: true }),
      sizeTip: v.text(input.sizeTip, { field: 'sizeTip', max: 120 }),
      accessoriesEnabled: v.bool(input.accessoriesEnabled),
      designRequestsEnabled: v.bool(input.designRequestsEnabled),
      about: v.text(input.about, { field: 'about', max: 600, multiline: true }),
    };
  },
  announcements(input) {
    return uniqueIds(v.array(input, { field: 'announcements', max: 10 }).map((a) => ({
      id: v.slug(a.id), text: v.text(a.text, { field: 'announcement', max: 200, required: true }), active: v.bool(a.active),
    })), 'announcements');
  },
  products(input, d) {
    const list = uniqueIds(v.array(input, { field: 'products', max: 40 }).map((p) => ({
      id: v.slug(p.id),
      name: v.text(p.name, { field: 'productName', max: 60, required: true }),
      price: v.cents(p.price, { field: 'price', max: 50000 }),
      shape: v.oneOf(p.shape, SHAPES, 'shape'),
      description: v.text(p.description, { field: 'description', max: 400, multiline: true }),
      active: v.bool(p.active), popular: v.bool(p.popular), byo: v.bool(p.byo),
      photo: (find(d.products, p.id) || {}).photo || null,
    })), 'products');
    if (!list.some((p) => p.active)) throw new ValidationError('Keep at least one product active.', 'products');
    return list;
  },
  sizes(input) {
    const list = v.array(input, { field: 'sizes', max: 20 }).map((s) => ({
      name: v.text(s.name, { field: 'size', max: 10, required: true }),
      upcharge: v.cents(s.upcharge || 0, { field: 'upcharge', max: 5000 }),
      active: v.bool(s.active),
    }));
    if (new Set(list.map((s) => s.name)).size !== list.length) throw new ValidationError('Size names must be unique.', 'sizes');
    if (!list.some((s) => s.active)) throw new ValidationError('Keep at least one size active.', 'sizes');
    return list;
  },
  colors(input) {
    const list = uniqueIds(v.array(input, { field: 'colors', max: 20 }).map((c) => ({
      id: v.slug(c.id), name: v.text(c.name, { field: 'colorName', max: 40, required: true }),
      hex: v.hex(c.hex), special: v.bool(c.special), active: v.bool(c.active),
      note: v.text(c.note, { field: 'colorNote', max: 160 }),
    })), 'colors');
    if (!list.some((c) => c.active)) throw new ValidationError('Keep at least one color active.', 'colors');
    return list;
  },
  prints(input) {
    const list = uniqueIds(v.array(input, { field: 'prints', max: 20 }).map((p) => ({
      id: v.slug(p.id), name: v.text(p.name, { field: 'printName', max: 60, required: true }),
      dims: v.text(p.dims, { field: 'dims', max: 40 }), price: v.cents(p.price, { field: 'printPrice', max: 10000 }),
      front: p.front ? v.oneOf(p.front, ['chest', 'full'], 'front') : null, back: v.bool(p.back), active: v.bool(p.active),
    })), 'print sizes');
    if (list.some((p) => !p.front && !p.back)) throw new ValidationError('Each print size must print on the front, the back, or both.', 'prints');
    if (!list.some((p) => p.active)) throw new ValidationError('Keep at least one print size active.', 'prints');
    return list;
  },
  designs(input, d) {
    return uniqueIds(v.array(input, { field: 'designs', max: 200 }).map((x) => {
      const existing = find(d.designs, x.id);
      return {
        id: v.slug(x.id), name: v.text(x.name, { field: 'designName', max: 60, required: true }),
        front: v.bool(x.front), back: v.bool(x.back), active: v.bool(x.active),
        image: existing ? existing.image : null,
        group: DESIGN_GROUPS.includes(x.group) ? x.group : 'classic',
        note: v.text(x.note, { field: 'designNote', max: 200 }),
      };
    }), 'designs');
  },
  holiday(input, d) {
    v.object(input, 'holiday');
    return {
      enabled: v.bool(input.enabled),
      title: v.text(input.title, { field: 'holidayTitle', max: 60, required: true }),
      subtitle: v.text(input.subtitle, { field: 'holidaySubtitle', max: 240 }),
      orderBy: v.date(input.orderBy, 'orderBy'),
      items: uniqueIds(v.array(input.items, { field: 'holidayItems', max: 40 }).map((h) => {
        const existing = find(d.holiday.items, h.id);
        if (h.kind === 'merch') {
          const design = find(d.designs, h.design);
          if (!design) throw new ValidationError(`Choose a design for "${h.name}".`, 'design');
          return {
            id: v.slug(h.id), kind: 'merch', name: v.text(h.name, { field: 'giftName', max: 60, required: true }),
            description: v.text(h.description, { field: 'description', max: 240 }),
            shape: v.oneOf(h.shape, MERCH_SHAPES, 'shape'), design: design.id, hex: v.hex(h.hex) || '#ffffff',
            price: v.cents(h.price, { field: 'giftPrice', min: 0, max: 50000 }),
            personalize: v.bool(h.personalize), personalizeLabel: v.text(h.personalizeLabel, { field: 'personalizeLabel', max: 60 }),
            active: v.bool(h.active), photo: existing ? existing.photo || null : null,
          };
        }
        const product = find(d.products, h.productId);
        const print = find(d.prints, h.printId);
        if (!product) throw new ValidationError('Holiday item product is invalid.', 'productId');
        if (!print) throw new ValidationError('Holiday item print size is invalid.', 'printId');
        const design = (id, side, needed) => {
          if (!needed) return null;
          const des = find(d.designs, id);
          if (!des || !des[side]) throw new ValidationError(`Choose a ${side} design for "${h.name}".`, side);
          return des.id;
        };
        return {
          id: v.slug(h.id), kind: 'apparel', name: v.text(h.name, { field: 'holidayItemName', max: 60, required: true }),
          description: v.text(h.description, { field: 'description', max: 240 }),
          productId: product.id, printId: print.id,
          front: design(h.front, 'front', !!print.front), back: design(h.back, 'back', print.back),
          price: h.price === null || h.price === '' || h.price === undefined ? null : v.cents(h.price, { field: 'holidayPrice', max: 50000 }),
          active: v.bool(h.active), photo: existing ? existing.photo || null : null,
        };
      }), 'holiday items'),
    };
  },
};

module.exports = { publicCatalog, priceItem, priceCart, sections, SHAPES, MERCH_SHAPES, REQUEST_CATEGORIES };
