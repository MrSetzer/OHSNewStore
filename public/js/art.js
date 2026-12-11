/* Product rendering. No product photos exist yet, so garments and gift items
   are drawn as shaded SVG illustrations: lit fabric with grain, seams, folds
   and ribbing. The artwork placed on them is always one of the store's real
   design files, printed with a multiply blend and a slight fabric distortion
   so it reads as ink on cloth rather than a sticker. Owner-uploaded product
   photos replace the drawing wherever one exists. */

(function () {
  let uid = 0;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Shown only when a design has no image yet: a labelled tile, never invented art.
  function designFallback(name) {
    const n = String(name).replace(/[<&>"]/g, '');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect x="6" y="6" width="188" height="188" rx="14" fill="#f4f4f5" stroke="#d4d4d8" stroke-width="2" stroke-dasharray="6 6"/><text x="100" y="96" text-anchor="middle" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#52525b">${n}</text><text x="100" y="118" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" fill="#a1a1aa">image coming soon</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  // hi = true picks the 2x file made by tools/upscale-designs.py for the
  // built-in artwork (zoom and the large preview). Owner uploads are used as-is.
  const designSrc = (d, hi) => {
    const src = d && d.image;
    if (!src) return designFallback(d ? d.name : 'Design');
    return hi && /^\/images\/designs\/[a-z0-9-]+\.webp$/.test(src) ? src.replace(/\.webp$/, '@2x.webp') : src;
  };

  function luminance(hex) {
    if (!hex) return 0.9;
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  // ---- garments ---------------------------------------------------------
  // Right half of each silhouette on a 400×460 canvas, drawn as an open path
  // from the neck centre (x=200) clockwise to the hem centre. Filling closes
  // it along the centre line; the left half is the same path mirrored.
  const HALF = {
    tee: (back) => `M200 ${back ? 54 : 76} Q240 ${back ? 54 : 72} 252 44 L304 60 Q338 72 362 116 L382 160 L332 194 L296 170 Q288 300 296 418 Q250 430 200 430`,
    long: (back) => `M200 ${back ? 54 : 76} Q240 ${back ? 54 : 72} 252 44 L304 60 Q336 74 352 128 Q366 224 374 334 L330 340 Q316 250 298 176 Q288 300 296 418 Q250 430 200 430`,
    crew: (back) => `M200 ${back ? 52 : 70} Q240 ${back ? 52 : 68} 254 42 L308 58 Q342 74 358 130 Q370 226 378 336 L332 342 Q318 252 300 178 Q290 300 298 420 Q250 432 200 432`,
    hoodie: (back) => `M200 ${back ? 60 : 84} Q244 ${back ? 60 : 82} 258 48 L310 62 Q344 78 360 134 Q372 228 380 338 L334 344 Q320 254 302 182 Q292 302 300 422 Q250 434 200 434`,
  };
  const NECK_Y = { tee: 76, long: 76, crew: 70, hoodie: 84 };

  // Where artwork is printed, in canvas units: [x, y, w, h].
  const PLACE = {
    tee: { full: [126, 110, 148, 148], chest: [228, 104, 46, 46], back: [120, 92, 160, 160] },
    long: { full: [126, 110, 148, 148], chest: [228, 104, 46, 46], back: [120, 92, 160, 160] },
    crew: { full: [126, 108, 148, 148], chest: [228, 102, 46, 46], back: [120, 90, 160, 160] },
    hoodie: { full: [128, 146, 144, 144], chest: [226, 138, 46, 46], back: [120, 148, 160, 160] },
  };

  // lite: skip the costly fabric-noise, blur and distortion filters. Used for
  // small thumbnails, where they are invisible but slow down phones.
  function garmentSvg(shape, hex, view, print, lite) {
    shape = HALF[shape] ? shape : 'tee';
    const id = 'g' + ++uid;
    const back = view === 'back';
    const half = HALF[shape](back);
    const fill = hex || '#ffffff';
    const dark = luminance(hex) < 0.45;
    const edge = dark ? 'rgba(255,255,255,.22)' : 'rgba(0,0,0,.22)';
    const seam = dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.12)';
    const shade = dark ? 'rgba(0,0,0,.5)' : 'rgba(0,0,0,.09)';
    const glow = dark ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.6)';
    const longSleeve = shape !== 'tee';
    const ribbed = shape === 'crew' || shape === 'hoodie';
    const neckY = back ? NECK_Y[shape] - 22 : NECK_Y[shape];
    const mirror = `<use href="#${id}h" transform="matrix(-1 0 0 1 400 0)"/>`;

    // print artwork
    let art = '';
    if (print && print.src) {
      const [x, y, w, h] = PLACE[shape][print.slot] || PLACE[shape].full;
      art = `<g clip-path="url(#${id}c)"><image class="ink${dark ? ' ink--dark' : ''}" href="${esc(print.src)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"${lite ? '' : ` filter="url(#${id}w)"`}/></g>`;
    } else if (print && print.custom) {
      const [x, y, w, h] = PLACE[shape][print.slot] || PLACE[shape].full;
      art = `<g class="custom-print"><rect x="${x + 4}" y="${y + 4}" width="${w - 8}" height="${h - 8}" rx="10" fill="rgba(200,16,46,.06)" stroke="#c8102e" stroke-width="2" stroke-dasharray="7 6"/>${w > 80 ? `<text x="${x + w / 2}" y="${y + h / 2 + 5}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="14" font-weight="700" fill="#c8102e">Your design</text>` : ''}</g>`;
    }

    // seams, collar, cuffs, hem
    let details = '';
    if (!back && shape !== 'hoodie') {
      const collarW = shape === 'crew' ? 14 : 11;
      details += `<path d="M148 44 Q200 ${neckY + 10} 252 44" fill="none" stroke="${fill}" stroke-width="${collarW}" stroke-linecap="round"/>
        <path d="M148 44 Q200 ${neckY + 10} 252 44" fill="none" stroke="${shade}" stroke-width="${collarW}" stroke-linecap="round" opacity=".8"/>
        <path d="M150 50 Q200 ${neckY + 14} 250 50" fill="none" stroke="${seam}" stroke-width="1.3" stroke-dasharray="2.5 3"/>`;
    }
    if (back) details += `<path d="M150 44 Q200 ${neckY + 8} 250 44" fill="none" stroke="${shade}" stroke-width="8" stroke-linecap="round"/><path d="M150 44 Q200 ${neckY + 8} 250 44" fill="none" stroke="${seam}" stroke-width="1.3"/>`;
    details += `<path d="M96 60 Q90 110 102 176 M304 60 Q310 110 298 176" fill="none" stroke="${seam}" stroke-width="1.4"/>`; // armhole seams
    if (!longSleeve) details += `<path d="M26 150 L66 182 M374 150 L334 182" stroke="${seam}" stroke-width="1.3" stroke-dasharray="3 3"/>`;
    if (longSleeve) {
      details += ribbed
        ? `<path d="M22 318 L70 324 L66 344 L18 338Z M378 318 L330 324 L334 344 L382 338Z" fill="${shade}" stroke="${seam}" stroke-width="1"/>
           <path d="M30 322 L28 340 M40 323 L38 341 M50 324 L48 342 M60 325 L58 343 M370 322 L372 340 M360 323 L362 341 M350 324 L352 342 M340 325 L342 343" stroke="${seam}" stroke-width="1"/>`
        : `<path d="M28 328 L72 332 M372 328 L328 332" stroke="${seam}" stroke-width="1.2" stroke-dasharray="3 3"/>`;
    }
    details += ribbed
      ? `<path d="M103 404 Q200 416 297 404 L298 420 Q200 432 102 420Z" fill="${shade}" stroke="${seam}" stroke-width="1"/>
         <path d="${Array.from({ length: 19 }, (_, i) => { const x = 112 + i * 10; return `M${x} ${406 + Math.abs(x - 200) / 40} L${x} ${422 + Math.abs(x - 200) / 40}`; }).join(' ')}" stroke="${seam}" stroke-width="1"/>`
      : `<path d="M106 412 Q200 424 294 412" fill="none" stroke="${seam}" stroke-width="1.3" stroke-dasharray="3 3"/>`;

    // hood, drawstrings, pocket
    let hood = '';
    if (shape === 'hoodie') {
      hood = back
        ? `<path d="M142 56 Q140 -2 200 -2 Q260 -2 258 56 Q246 112 200 118 Q154 112 142 56Z" fill="${fill}"/>
           <path d="M142 56 Q140 -2 200 -2 Q260 -2 258 56 Q246 112 200 118 Q154 112 142 56Z" fill="url(#${id}hs)"/>
           <path d="M142 56 Q140 -2 200 -2 Q260 -2 258 56 Q246 112 200 118 Q154 112 142 56Z" fill="none" stroke="${edge}" stroke-width="1.5"/>
           <path d="M200 -2 L200 116" stroke="${seam}" stroke-width="1.4"/>`
        : `<path d="M144 56 Q142 2 200 2 Q258 2 256 56 Q242 96 200 100 Q158 96 144 56Z" fill="${fill}"/>
           <path d="M144 56 Q142 2 200 2 Q258 2 256 56 Q242 96 200 100 Q158 96 144 56Z" fill="url(#${id}hs)"/>
           <path d="M162 56 Q164 24 200 24 Q236 24 238 56 Q226 86 200 88 Q174 86 162 56Z" fill="${dark ? '#000' : '#2c2c31'}" opacity="${dark ? .55 : .72}"/>
           <path d="M166 60 Q200 94 234 60" fill="none" stroke="${fill}" stroke-width="10" stroke-linecap="round"/>
           <path d="M166 60 Q200 94 234 60" fill="none" stroke="${shade}" stroke-width="10" stroke-linecap="round"/>
           <path d="M144 56 Q142 2 200 2 Q258 2 256 56 Q242 96 200 100 Q158 96 144 56Z" fill="none" stroke="${edge}" stroke-width="1.5"/>
           <path d="M184 86 Q182 112 184 142 M216 86 Q218 112 216 142" stroke="${dark ? '#ddd' : '#2a2a2e'}" stroke-width="3" stroke-linecap="round" fill="none"/>
           <path d="M184 142 L184 150 M216 142 L216 150" stroke="${dark ? '#bbb' : '#8a8a90'}" stroke-width="4.5" stroke-linecap="round"/>
           <path d="M128 306 Q200 298 272 306 L288 394 Q200 404 112 394Z" fill="${dark ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,.035)'}" stroke="${seam}" stroke-width="1.4"/>
           <path d="M128 306 L112 394 M272 306 L288 394" stroke="${dark ? 'rgba(0,0,0,.5)' : 'rgba(0,0,0,.14)'}" stroke-width="5"/>
           <path d="M136 312 L121 388 M264 312 L279 388" stroke="${seam}" stroke-width="1" stroke-dasharray="2.5 3"/>`;
    }

    // lighting: left-right falloff, chest highlight, underarm and side shadows, soft folds
    const folds = lite ? '' : `<g filter="url(#${id}b)" fill="none" stroke-linecap="round">
        <path d="M128 200 Q140 300 130 400" stroke="${shade}" stroke-width="12"/>
        <path d="M272 190 Q262 300 270 400" stroke="${shade}" stroke-width="10"/>
        <path d="M200 240 Q206 330 198 420" stroke="${shade}" stroke-width="6" opacity=".5"/>
        <path d="M150 140 Q200 158 250 136" stroke="${glow}" stroke-width="16"/>
        ${longSleeve ? `<path d="M60 190 Q54 250 46 310 M340 190 Q346 250 354 310" stroke="${shade}" stroke-width="9"/><path d="M330 180 Q320 240 312 300" stroke="${shade}" stroke-width="10" opacity=".8"/><path d="M70 180 Q80 240 88 300" stroke="${shade}" stroke-width="10" opacity=".8"/>` : `<path d="M318 150 Q306 168 300 190 M82 150 Q94 168 100 190" stroke="${shade}" stroke-width="14"/>`}
        <ellipse cx="300" cy="176" rx="18" ry="26" fill="${shade}"/><ellipse cx="100" cy="176" rx="18" ry="26" fill="${shade}"/>
      </g>`;

    return `<svg class="garment" xmlns="http://www.w3.org/2000/svg" viewBox="0 -6 400 450" aria-hidden="true">
      <defs>
        <path id="${id}h" d="${half}"/>
        <clipPath id="${id}c"><use href="#${id}h"/>${mirror}</clipPath>
        <linearGradient id="${id}lr" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stop-color="#000" stop-opacity="${dark ? .55 : .16}"/><stop offset=".18" stop-color="#000" stop-opacity="0"/>
          <stop offset=".5" stop-color="#fff" stop-opacity="${dark ? .05 : .22}"/>
          <stop offset=".82" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${dark ? .55 : .16}"/></linearGradient>
        <linearGradient id="${id}tb" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color="#fff" stop-opacity="${dark ? .08 : .3}"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/>
          <stop offset="1" stop-color="#000" stop-opacity="${dark ? .35 : .05}"/></linearGradient>
        <linearGradient id="${id}hs" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stop-color="#000" stop-opacity="${dark ? .5 : .14}"/><stop offset=".3" stop-color="#000" stop-opacity="0"/>
          <stop offset=".7" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${dark ? .5 : .14}"/></linearGradient>
        <filter id="${id}b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter>
        <filter id="${id}w" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".018" numOctaves="3" seed="4" result="n"/>
          <feDisplacementMap in="SourceGraphic" in2="n" scale="5" xChannelSelector="R" yChannelSelector="G"/>
        </filter>
        <filter id="${id}n" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="7" stitchTiles="stitch"/>
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${dark ? '.12 0 0 0 0' : '.075 0 0 0 0'}"/>
        </filter>
        <filter id="${id}d" x="-15%" y="-10%" width="130%" height="130%"><feDropShadow dx="0" dy="14" stdDeviation="12" flood-opacity=".22"/></filter>
      </defs>
      <g${lite ? '' : ` filter="url(#${id}d)"`}><use href="#${id}h" fill="${fill}"/>${mirror.replace('/>', ` fill="${fill}"/>`)}</g>
      ${art}
      <g clip-path="url(#${id}c)">
        <rect x="0" y="-6" width="400" height="450" fill="url(#${id}lr)"/>
        <rect x="0" y="-6" width="400" height="450" fill="url(#${id}tb)"/>
        ${folds}
        ${lite ? '' : `<rect x="0" y="-6" width="400" height="450" filter="url(#${id}n)" opacity=".9"/>`}
        ${details}
      </g>
      <use href="#${id}h" fill="none" stroke="${edge}" stroke-width="1.5" stroke-linejoin="round"/>
      ${mirror.replace('/>', ` fill="none" stroke="${edge}" stroke-width="1.5" stroke-linejoin="round"/>`)}
      ${hood}
    </svg>`;
  }

  // A garment with the chosen artwork printed where the customer chose.
  // opts: { shape, hex, view, printFront: 'chest'|'full'|null, printBack, front, back, photo }
  // front/back: a design object ({name, image}) or { other: "text" }.
  function mockup(opts) {
    const view = opts.view || 'front';
    if (opts.photo) return `<div class="mock mock--photo" data-view="${view}"><img src="${esc(opts.photo)}" alt="" loading="lazy" decoding="async"></div>`;
    let print = null;
    const sel = view === 'front' ? opts.front : opts.back;
    const slot = view === 'front' ? opts.printFront : opts.printBack ? 'back' : null;
    if (slot && sel) print = sel.other !== undefined ? { slot, custom: true } : { slot, src: designSrc(sel, opts.hi) };
    return `<div class="mock" data-shape="${esc(opts.shape)}" data-view="${view}">${garmentSvg(opts.shape, opts.hex, view, print, opts.lite)}</div>`;
  }

  // ---- gifts and merchandise ---------------------------------------------
  const MERCH = {
    ornament: { name: 'Ornament', hint: 'Round ornament' },
    mug: { name: 'Mug', hint: 'Ceramic mug' },
    tote: { name: 'Tote bag', hint: 'Canvas tote' },
    poster: { name: 'Print / poster', hint: 'Framed print' },
    card: { name: 'Card', hint: 'Folded card' },
  };

  function merchSvg(shape, src, hex) {
    const id = 'm' + ++uid;
    const img = (x, y, w, h, extra = '') => (src ? `<image class="ink" href="${esc(src)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" ${extra}/>` : '');
    const color = hex || '#ffffff';
    const dark = luminance(hex) < 0.45;
    let body = '';
    let defs = `<filter id="${id}d" x="-20%" y="-10%" width="140%" height="140%"><feDropShadow dx="0" dy="16" stdDeviation="12" flood-opacity=".25"/></filter>`;
    if (shape === 'ornament') {
      defs += `<radialGradient id="${id}s" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="#fff" stop-opacity="0"/><stop offset=".85" stop-color="#000" stop-opacity=".18"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient>
        <linearGradient id="${id}g" x1="0" x2="1"><stop offset="0" stop-color="#b8892b"/><stop offset=".4" stop-color="#f3d27a"/><stop offset=".7" stop-color="#c99a3a"/><stop offset="1" stop-color="#8d6a1b"/></linearGradient>
        <clipPath id="${id}c"><circle cx="200" cy="250" r="126"/></clipPath>`;
      body = `<path d="M200 26 L200 96" stroke="#9a9aa0" stroke-width="2"/><ellipse cx="200" cy="100" rx="9" ry="7" fill="none" stroke="#c9a24a" stroke-width="3"/>
        <rect x="178" y="104" width="44" height="26" rx="4" fill="url(#${id}g)"/><path d="M186 108 L186 126 M196 108 L196 126 M206 108 L206 126 M216 108 L216 126" stroke="rgba(0,0,0,.25)" stroke-width="1.5"/>
        <g filter="url(#${id}d)"><circle cx="200" cy="250" r="126" fill="${color}"/></g>
        ${img(118, 168, 164, 164, `clip-path="url(#${id}c)"`)}
        <circle cx="200" cy="250" r="126" fill="url(#${id}s)"/>
        <ellipse cx="160" cy="190" rx="26" ry="40" fill="#fff" opacity=".45" transform="rotate(-30 160 190)"/>
        <circle cx="200" cy="250" r="126" fill="none" stroke="rgba(0,0,0,.18)"/>`;
    } else if (shape === 'mug') {
      defs += `<linearGradient id="${id}s" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity=".18"/><stop offset=".22" stop-color="#fff" stop-opacity=".25"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient>`;
      body = `<g filter="url(#${id}d)"><path d="M300 190 Q372 186 372 250 Q372 316 300 312 L300 290 Q346 294 346 250 Q346 208 300 212Z" fill="${color}"/><path d="M300 190 Q372 186 372 250 Q372 316 300 312 L300 290 Q346 294 346 250 Q346 208 300 212Z" fill="rgba(0,0,0,.14)"/>
        <path d="M106 130 Q106 118 118 118 L294 118 Q306 118 306 130 L300 350 Q298 372 276 372 L124 372 Q102 372 100 350Z" fill="${color}"/></g>
        ${img(132, 170, 136, 136)}
        <path d="M106 130 Q106 118 118 118 L294 118 Q306 118 306 130 L300 350 Q298 372 276 372 L124 372 Q102 372 100 350Z" fill="url(#${id}s)"/>
        <ellipse cx="206" cy="120" rx="100" ry="12" fill="${color}" stroke="rgba(0,0,0,.2)"/><ellipse cx="206" cy="121" rx="92" ry="8" fill="${dark ? '#333' : '#e8e6e2'}"/>
        <path d="M106 130 Q106 118 118 118 L294 118 Q306 118 306 130 L300 350 Q298 372 276 372 L124 372 Q102 372 100 350Z" fill="none" stroke="rgba(0,0,0,.2)"/>`;
    } else if (shape === 'tote') {
      defs += `<linearGradient id="${id}s" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity=".16"/><stop offset=".3" stop-color="#000" stop-opacity="0"/><stop offset=".7" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".16"/></linearGradient>
        <filter id="${id}n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="2" seed="3"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .12 0"/></filter>
        <clipPath id="${id}c"><path d="M86 140 L314 140 L326 420 L74 420Z"/></clipPath>`;
      body = `<path d="M146 140 Q140 40 200 40 Q260 40 254 140" fill="none" stroke="${dark ? '#ccc' : '#3a3a3e'}" stroke-width="14" stroke-linecap="round"/><path d="M146 140 Q140 40 200 40 Q260 40 254 140" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="4" stroke-linecap="round"/>
        <g filter="url(#${id}d)"><path d="M86 140 L314 140 L326 420 L74 420Z" fill="${color}"/></g>
        ${img(126, 196, 148, 148)}
        <g clip-path="url(#${id}c)"><rect x="60" y="130" width="280" height="300" fill="url(#${id}s)"/><rect x="60" y="130" width="280" height="300" filter="url(#${id}n)"/></g>
        <path d="M86 140 L314 140 L326 420 L74 420Z" fill="none" stroke="rgba(0,0,0,.2)"/><path d="M92 152 L308 152" stroke="rgba(0,0,0,.14)" stroke-dasharray="3 3"/>`;
    } else if (shape === 'sticker') {
      defs += `<filter id="${id}o" x="-15%" y="-15%" width="130%" height="130%"><feMorphology in="SourceAlpha" operator="dilate" radius="9" result="d"/><feFlood flood-color="#fff"/><feComposite in2="d" operator="in" result="o"/><feDropShadow in="o" dx="0" dy="10" stdDeviation="10" flood-opacity=".28" result="s"/><feMerge><feMergeNode in="s"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
      body = src ? `<g filter="url(#${id}o)">${img(96, 100, 208, 208)}</g>` : `<circle cx="200" cy="220" r="110" fill="#fff" filter="url(#${id}d)"/>`;
    } else if (shape === 'card') {
      body = `<g filter="url(#${id}d)"><rect x="92" y="78" width="216" height="300" fill="${color}" rx="3"/></g><rect x="92" y="78" width="216" height="300" fill="url(#${id}s)" rx="3"/>${img(122, 148, 156, 156)}<rect x="92" y="78" width="216" height="300" fill="none" stroke="rgba(0,0,0,.18)" rx="3"/>`;
      defs += `<linearGradient id="${id}s" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#000" stop-opacity=".08"/></linearGradient>`;
    } else {
      // poster: framed print
      body = `<g filter="url(#${id}d)"><rect x="78" y="62" width="244" height="326" fill="#111"/></g><rect x="92" y="76" width="216" height="298" fill="${color}"/>${img(118, 130, 164, 164)}<rect x="92" y="76" width="216" height="298" fill="none" stroke="rgba(0,0,0,.12)"/><path d="M78 62 L322 62 L308 76 L92 76Z" fill="#2a2a2e"/>`;
    }
    return `<svg class="merch-art" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 460" aria-hidden="true"><defs>${defs}</defs>${body}</svg>`;
  }

  function merch(opts) {
    if (opts.photo) return `<div class="mock mock--photo"><img src="${esc(opts.photo)}" alt="" loading="lazy" decoding="async"></div>`;
    return `<div class="mock mock--merch" data-shape="${esc(opts.shape)}">${merchSvg(opts.shape, opts.design ? designSrc(opts.design, opts.hi) : null, opts.hex)}</div>`;
  }

  window.ART = { garmentSvg, mockup, merch, merchSvg, MERCH, designSrc, designFallback, luminance };
})();
