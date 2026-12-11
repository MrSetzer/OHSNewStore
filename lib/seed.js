'use strict';
const { defaultSite } = require('./site');
// The starting catalog: every product, option, price and design from the
// original "OHS Store Custom Order Form" Google Form. Prices are in cents.
// After the first run all of this lives in data/store.json and is edited from
// the owner dashboard; changing this file only affects brand-new installs.

// Designs added by the owner on Oct 28, 2026: ten full-size files, and the
// strongest twelve cut from two design sheets (those are small, about 350 px,
// so each carries a note asking for the original file).
const SHEET_NOTE = 'Cut from a design sheet (about 350 px). Upload the full-size original for printing.';
const ADDED_DESIGNS = [
  ['cyclone-country-football', 'Cyclone Country Football', 'sports', ''],
  ['set-the-storm-loose', 'Set the Storm Loose', 'sports', ''],
  ['run-with-the-storm', 'Run with the Storm', 'sports', ''],
  ['storm-warning', 'Storm Warning', 'sports', ''],
  ['fast-break-storm', 'Fast Break Storm', 'sports', ''],
  ['own-the-paint', 'Own the Paint', 'sports', ''],
  ['chase-the-wind', 'Chase the Wind', 'sports', ''],
  ['eye-of-the-storm', 'Finish in the Eye of the Storm', 'sports', ''],
  ['sleigh-the-season', 'Sleigh the Season', 'holiday', ''],
  ['merry-christmas-cyclone-country', 'Merry Christmas from Cyclone Country', 'holiday', ''],
  ['cyclones-arch-tornado', 'Cyclones Arch Tornado', 'classic', SHEET_NOTE],
  ['cyclone-basketball-team', 'Cyclone Basketball Team', 'sports', SHEET_NOTE],
  ['ottawa-cyclones-basketball', 'Ottawa Cyclones Basketball', 'sports', SHEET_NOTE],
  ['game-day', 'Game Day', 'sports', SHEET_NOTE],
  ['ottawa-track-wings', 'Ottawa Track Wings', 'sports', SHEET_NOTE],
  ['track-and-field', 'Track & Field', 'sports', SHEET_NOTE],
  ['cyclones-cross-country', 'Cyclones Cross Country', 'sports', SHEET_NOTE],
  ['cyclones-holiday-script', 'Cyclones Holiday Script', 'holiday', SHEET_NOTE],
  ['merry-cyclones', 'Merry Cyclones', 'holiday', SHEET_NOTE],
  ['santa-tornado', 'Santa Tornado', 'holiday', SHEET_NOTE],
  ['cyclones-tree', 'Cyclones Tree', 'holiday', SHEET_NOTE],
  ['tornado-ornament', 'Tornado Ornament', 'holiday', SHEET_NOTE],
  // Six picked from the two print-design packs (full-size 3600 px files).
  ['no-easy-buckets', 'No Easy Buckets', 'sports', ''],
  ['beyond-the-arc', 'Beyond the Arc', 'sports', ''],
  ['the-sixth-man', 'The Sixth Man', 'sports', ''],
  ['throw-squad', 'Throw Squad', 'sports', ''],
  ['hoops-and-holly', 'Hoops & Holly', 'holiday', ''],
  ['cyclone-express', 'Cyclone Express', 'holiday', ''],
].map(([id, name, group, note]) => ({ id, name, front: true, back: true, active: true, group, image: `/images/designs/${id}.webp`, note }));

function seed() {
  return {
    version: 5,
    admin: null,
    settings: {
      storeName: 'OHS Store',
      school: 'Ottawa High School',
      tagline: 'Custom Cyclones apparel, printed right here at Ottawa High School.',
      open: true,
      closedMessage: 'The OHS Store is not taking orders right now. Check back soon!',
      contactEmail: '',
      pickupInfo: 'Orders are picked up at school. Check the tracking page to see when yours is ready.',
      paymentInfo: 'Pay when you pick up your order (cash or check payable to Ottawa High School).',
      sizeTip: 'Recommended to size up.',
      accessoriesEnabled: true,
      designRequestsEnabled: true,
      about: 'The OHS Store is run by the Ottawa High School graphic design class. Students design the artwork, run the press and pack every order, so each piece you buy is made in-house by Cyclones.',
    },
    announcements: [
      { id: 'welcome', text: 'New: design your own Cyclones gear and preview it live before you order.', active: true },
    ],
    products: [
      { id: 'ss-tee', name: 'Short Sleeve T-shirt', price: 1200, shape: 'tee', active: true, popular: false, byo: false, photo: null,
        description: 'The everyday classic. Soft, lightweight tee ready for any Cyclones design.' },
      { id: 'ls-tee', name: 'Long Sleeve T-shirt', price: 1400, shape: 'long', active: true, popular: false, byo: false, photo: null,
        description: 'Full-length sleeves for cooler game nights and fall mornings.' },
      { id: 'crewneck', name: 'Crewneck', price: 1800, shape: 'crew', active: true, popular: false, byo: false, photo: null,
        description: 'Cozy fleece crewneck sweatshirt with ribbed cuffs and hem.' },
      { id: 'hoodie', name: 'Hoodie', price: 2200, shape: 'hoodie', active: true, popular: true, byo: false, photo: null,
        description: 'Our most popular piece: a warm pullover hoodie with a front pocket.' },
      { id: 'byo', name: 'Bring Your Own Apparel', price: 0, shape: 'tee', active: true, popular: false, byo: true, photo: null,
        description: 'Bring your own shirt and pay for the print only. Blend or polyester material is best. Designs on 100% cotton are less vibrant.' },
    ],
    sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'XXXXL'].map((name) => ({ name, upcharge: 0, active: true })),
    colors: [
      { id: 'white', name: 'White', hex: '#ffffff', special: false, active: true },
      { id: 'red', name: 'Red', hex: '#c8102e', special: false, active: true },
      { id: 'black', name: 'Black', hex: '#111111', special: false, active: true },
    ],
    prints: [
      { id: 'chest', name: 'Chest Patch', dims: '3x3', price: 200, front: 'chest', back: false, active: true },
      { id: 'front', name: 'Shirt Front', dims: '14x14', price: 300, front: 'full', back: false, active: true },
      { id: 'back', name: 'Shirt Back', dims: '14x14', price: 300, front: null, back: true, active: true },
      { id: 'chest-back', name: 'Chest Patch + Shirt Back', dims: '3x3 and 14x14', price: 500, front: 'chest', back: true, active: true },
      { id: 'front-back', name: 'Shirt Front + Shirt Back', dims: '14x14 and 14x14', price: 600, front: 'full', back: true, active: true },
    ],
    designs: [
      ['cyclones-1', 'Cyclones 1', true, true],
      ['cyclones-2', 'Cyclones 2', true, true],
      ['cyclone-3', 'Cyclone 3', true, true],
      ['cyclone-4', 'Cyclone 4', true, true],
      ['cyclones-seniors', 'Cyclonessssss seniors', false, true],
      ['cyclone-sam-1', 'Cyclone Sam 1', true, true],
      ['cyclone-sam-2', 'Cyclone Sam 2', true, true],
      ['cyclone-sam-3', 'Cyclone Sam 3', true, true],
      ['cyclone-sam-4', 'Cyclone Sam 4', true, true],
      ['sam-shield-1', 'Sam Shield 1', true, true],
      ['sam-shield-2', 'Sam Shield 2', true, true],
      ['cyclones-tornado', 'Cyclones Tornado', false, true],
      ['ottawa-circle', 'Ottawa Circle', false, true],
    ].map(([id, name, front, back]) => ({
      id, name, front, back, active: true, group: 'classic',
      image: `/images/designs/${id}.webp`,
      note: id.startsWith('sam-shield') ? 'Rebuilt from a low-resolution screenshot; replace with the original artwork file.' : '',
    })).concat(ADDED_DESIGNS),
    // Starter holiday bundles built only from the real designs and products.
    // The owner renames, reprices or replaces them from the dashboard.
    holiday: {
      enabled: true,
      title: 'Holiday Collection',
      subtitle: 'Cyclones gear wrapped and ready for the holidays. Limited run, printed in-house.',
      orderBy: '',
      items: [
        { id: 'holiday-sam-hoodie', kind: 'apparel', name: 'Cyclone Sam Holiday Hoodie', productId: 'hoodie', printId: 'front-back',
          front: 'cyclone-sam-2', back: 'cyclones-tornado', price: null, active: true,
          description: 'Cyclone Sam on the front, the Cyclones Tornado across the back.' },
        { id: 'holiday-shield-crew', kind: 'apparel', name: 'Sam Shield Fireside Crewneck', productId: 'crewneck', printId: 'front',
          front: 'sam-shield-2', back: null, price: null, active: true,
          description: 'The classic Sam Shield on a cozy crewneck.' },
        { id: 'holiday-circle-long', kind: 'apparel', name: 'Ottawa Circle Long Sleeve', productId: 'ls-tee', printId: 'chest-back',
          front: 'cyclone-3', back: 'ottawa-circle', price: null, active: true,
          description: 'Cyclone 3 chest patch with the Ottawa Circle on the back.' },
        // Gifts and ornaments: drawn items printed with real designs. Prices are
        // starting points for the owner to confirm.
        { id: 'holiday-sam-ornament', kind: 'merch', name: 'Cyclone Sam Ornament', shape: 'ornament', design: 'cyclone-sam-2', hex: '#ffffff',
          price: 800, personalize: true, personalizeLabel: 'Name or year for the back', active: true, photo: null,
          description: 'A glossy round ornament with Cyclone Sam on the front. Add a name or year on the back.' },
        { id: 'holiday-shield-mug', kind: 'merch', name: 'Sam Shield Mug', shape: 'mug', design: 'sam-shield-2', hex: '#ffffff',
          price: 1200, personalize: true, personalizeLabel: 'Name to print under the shield', active: true, photo: null,
          description: 'Ceramic mug with the Sam Shield. Great for teachers, coaches and alumni.' },
        { id: 'holiday-circle-tote', kind: 'merch', name: 'Ottawa Circle Tote', shape: 'tote', design: 'ottawa-circle', hex: '#ffffff',
          price: 1500, personalize: false, personalizeLabel: '', active: true, photo: null,
          description: 'Natural canvas tote with the Ottawa Circle script.' },
        { id: 'holiday-cyclones-print', kind: 'merch', name: 'Cyclones Framed Print', shape: 'poster', design: 'cyclones-2', hex: '#ffffff',
          price: 2000, personalize: false, personalizeLabel: '', active: false, photo: null,
          description: 'Gallery-style framed print of the Cyclones mark.' },
      ],
    },
    site: defaultSite(),
    orders: [],
    requests: [],
  };
}

module.exports = { seed };
