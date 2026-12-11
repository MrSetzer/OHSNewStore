'use strict';
// The home page layout, edited by the team on the "Edit the website" page.
// Built-in blocks can be moved, hidden and re-titled; "spotlight" blocks are
// extra blocks the team writes themselves (a headline, some text, a design
// and a button). Everything is plain text: the storefront escapes it.

const v = require('./validate');
const { ValidationError } = v;

const BLOCKS = {
  paths: { label: 'Where to start (Shop / Customize / Studio)', titled: false },
  recent: { label: 'Recently customized (only shows for returning visitors)', titled: false },
  marquee: { label: 'Scrolling Cyclones banner', titled: false },
  lineup: { label: 'The lineup (shirts and hoodies)', titled: true, title: 'Pick your blank', sub: 'Every piece is printed to order with the Cyclones artwork you choose. Hover a card to see the back.' },
  about: { label: 'About the store', titled: true, title: 'Designed, printed and packed by students.', sub: '' },
  designs: { label: 'Featured designs', titled: true, title: 'Cyclones designs', sub: 'Original Cyclones marks from the OHS graphic design class. Tap one to try it on a hoodie.' },
  studio: { label: 'Design Studio', titled: true, title: 'Have an idea? We design it.', sub: 'The OHS Store is a working graphic design studio. Bring a sketch, a photo or just a sentence and get a quote.' },
  holiday: { label: 'Holiday collection banner (when it is turned on)', titled: false },
  how: { label: 'How it works (4 steps)', titled: true, title: 'From idea to pickup', sub: '' },
};
const STYLES = ['light', 'dark', 'red'];
const LINKS = ['#/customize', '#/shop', '#/designs', '#/studio', '#/holiday', '#/track', '#/help'];
const MAX_SPOTLIGHTS = 6;

function defaultSite() {
  return {
    hero: {
      eyebrow: '',
      line1: 'Wear',
      line2: 'the',
      accent: 'storm.',
      button: 'Start customizing',
      front: 'cyclone-sam-1',
      back: 'cyclones-tornado',
      chest: 'sam-shield-2',
      showFacts: true,
    },
    blocks: Object.keys(BLOCKS).map((id) => ({ id, on: true, title: BLOCKS[id].title || '', sub: BLOCKS[id].sub || '' })),
    featured: [],
    updatedBy: null,
    updatedAt: null,
  };
}

function design(d, id, field) {
  if (id === null || id === undefined || id === '') return '';
  const found = d.designs.find((x) => x.id === id);
  if (!found) throw new ValidationError('That design no longer exists. Pick another one.', field);
  return found.id;
}

function validateSite(input, d) {
  v.object(input, 'site');
  const h = input.hero || {};
  v.object(h, 'hero');
  const hero = {
    eyebrow: v.text(h.eyebrow, { field: 'heroEyebrow', max: 70 }),
    line1: v.text(h.line1, { field: 'heroLine1', max: 18, required: true }),
    line2: v.text(h.line2, { field: 'heroLine2', max: 18 }),
    accent: v.text(h.accent, { field: 'heroAccent', max: 18 }),
    button: v.text(h.button, { field: 'heroButton', max: 30, required: true }),
    front: design(d, h.front, 'heroFront') || 'cyclone-sam-1',
    back: design(d, h.back, 'heroBack') || 'cyclones-tornado',
    chest: design(d, h.chest, 'heroChest') || 'sam-shield-2',
    showFacts: v.bool(h.showFacts),
  };

  const seen = new Set();
  let spotlights = 0;
  const blocks = v.array(input.blocks, { field: 'blocks', max: 30 }).map((b) => {
    v.object(b, 'block');
    const id = v.slug(b.id);
    if (seen.has(id)) throw new ValidationError('A block appears twice on the page.', 'blocks');
    seen.add(id);
    if (BLOCKS[id]) {
      const meta = BLOCKS[id];
      return {
        id, on: v.bool(b.on),
        title: meta.titled ? v.text(b.title, { field: 'blockTitle', max: 80 }) : '',
        sub: meta.titled ? v.text(b.sub, { field: 'blockSub', max: 240 }) : '',
      };
    }
    if (b.type !== 'spotlight' || !/^spot-[a-z0-9]{3,12}$/.test(id)) throw new ValidationError('Unknown block on the page.', 'blocks');
    if (++spotlights > MAX_SPOTLIGHTS) throw new ValidationError(`You can have up to ${MAX_SPOTLIGHTS} spotlight blocks.`, 'blocks');
    return {
      id, type: 'spotlight', on: v.bool(b.on),
      kicker: v.text(b.kicker, { field: 'spotKicker', max: 40 }),
      title: v.text(b.title, { field: 'spotTitle', max: 80, required: true }),
      text: v.text(b.text, { field: 'spotText', max: 400, multiline: true }),
      design: design(d, b.design, 'spotDesign'),
      button: v.text(b.button, { field: 'spotButton', max: 30 }),
      link: LINKS.includes(b.link) ? b.link : '#/customize',
      style: STYLES.includes(b.style) ? b.style : 'light',
    };
  });
  // Built-in blocks that were left out come back, switched off, at the end.
  for (const id of Object.keys(BLOCKS)) {
    if (!seen.has(id)) blocks.push({ id, on: false, title: BLOCKS[id].title || '', sub: BLOCKS[id].sub || '' });
  }

  const featured = [...new Set(v.array(input.featured || [], { field: 'featured', max: 12 }).map((id) => design(d, id, 'featured')).filter(Boolean))];
  return { hero, blocks, featured };
}

module.exports = { defaultSite, validateSite, BLOCKS, STYLES, LINKS, MAX_SPOTLIGHTS };
