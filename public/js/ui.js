/* Overlay components for the storefront: a zoomable image inspector, a
   modal dialog and a slide-in drawer. Content is built by the caller and
   must already be escaped. */

window.UI = (function () {
  const { esc } = OHS;
  // Open overlays, top last. A zoom view can open on top of the preview
  // window and closing it returns to the preview.
  const stack = [];

  function lockScroll() {
    document.documentElement.classList.toggle('overlay-open', stack.length > 0);
  }
  function push(api) {
    stack.push(api);
    lockScroll();
  }
  function pop(api) {
    const i = stack.indexOf(api);
    if (i >= 0) stack.splice(i, 1);
    lockScroll();
  }

  function shell(className, label, html) {
    const el = document.createElement('div');
    el.className = className;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', label);
    el.innerHTML = html;
    document.body.appendChild(el);
    return el;
  }

  function closeAll() {
    while (stack.length) stack[stack.length - 1].close();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && stack.length) stack[stack.length - 1].close();
  });

  // ---------------------------------------------------------- lightbox --
  // slides: [{ label, html }]. Scroll wheel, pinch, double-click or the
  // +/- buttons zoom (up to 5x); drag pans when zoomed in.
  function lightbox({ title, slides, start = 0, cta }) {
    const back = document.activeElement;
    const el = shell('lb', title, `
      <div class="lb-top">
        <strong class="lb-title">${esc(title)}</strong>
        <div class="lb-zoom"><button type="button" data-z="out" aria-label="Zoom out">−</button><span class="lb-pct" aria-live="polite">100%</span><button type="button" data-z="in" aria-label="Zoom in">+</button></div>
        <button type="button" class="lb-close" aria-label="Close">×</button>
      </div>
      <div class="lb-view"><div class="lb-content"></div></div>
      <div class="lb-bottom">
        ${slides.length > 1 ? `<div class="lb-tabs" role="tablist">${slides.map((s, i) => `<button type="button" role="tab" data-i="${i}">${esc(s.label)}</button>`).join('')}</div>` : '<span></span>'}
        ${cta ? `<a class="btn btn--red" href="${esc(cta.href)}" data-lb-cta>${esc(cta.label)}</a>` : ''}
      </div>
      <p class="lb-hint">Pinch, scroll or double-tap to zoom · drag to look around</p>`);
    const view = el.querySelector('.lb-view');
    const content = el.querySelector('.lb-content');
    const pct = el.querySelector('.lb-pct');
    let s = 1, x = 0, y = 0, index = start;

    const clamp = () => {
      const w = view.clientWidth, h = view.clientHeight;
      const mx = (w * s - w) / 2, my = (h * s - h) / 2;
      x = Math.max(-mx, Math.min(mx, x));
      y = Math.max(-my, Math.min(my, y));
    };
    const apply = () => {
      clamp();
      content.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
      pct.textContent = `${Math.round(s * 100)}%`;
      view.classList.toggle('zoomed', s > 1.01);
    };
    // zoom so the point (px, py), relative to the view's center, stays put
    const zoomTo = (ns, px = 0, py = 0) => {
      ns = Math.max(1, Math.min(5, ns));
      x = px - (px - x) * (ns / s);
      y = py - (py - y) * (ns / s);
      s = ns;
      apply();
    };
    const rel = (e) => {
      const r = view.getBoundingClientRect();
      return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
    };
    const show = (i) => {
      index = i;
      content.innerHTML = slides[i].html;
      s = 1; x = 0; y = 0;
      apply();
      el.querySelectorAll('.lb-tabs button').forEach((b) => {
        b.classList.toggle('on', Number(b.dataset.i) === i);
        b.setAttribute('aria-selected', Number(b.dataset.i) === i);
      });
    };

    view.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoomTo(s * (e.deltaY < 0 ? 1.18 : 1 / 1.18), ...rel(e));
    }, { passive: false });
    view.addEventListener('dblclick', (e) => zoomTo(s > 1.01 ? 1 : 2.5, ...rel(e)));

    const pointers = new Map();
    let pinch = null;
    let lastTap = 0;
    view.addEventListener('pointerdown', (e) => {
      view.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s };
      }
      if (e.pointerType === 'touch' && pointers.size === 1) {
        const now = Date.now();
        if (now - lastTap < 300) zoomTo(s > 1.01 ? 1 : 2.5, ...rel(e));
        lastTap = now;
      }
    });
    view.addEventListener('pointermove', (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      if (pointers.size === 2 && pinch) {
        p.x = e.clientX; p.y = e.clientY;
        const [a, b] = [...pointers.values()];
        const r = view.getBoundingClientRect();
        zoomTo(pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), (a.x + b.x) / 2 - r.left - r.width / 2, (a.y + b.y) / 2 - r.top - r.height / 2);
        return;
      }
      x += e.clientX - p.x;
      y += e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      apply();
    });
    const up = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
    };
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);

    el.querySelector('.lb-zoom').addEventListener('click', (e) => {
      const b = e.target.closest('[data-z]');
      if (b) zoomTo(b.dataset.z === 'in' ? s * 1.5 : s / 1.5);
    });
    const tabs = el.querySelector('.lb-tabs');
    if (tabs) tabs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (b) show(Number(b.dataset.i));
    });

    const api = {
      close() {
        el.remove();
        pop(api);
        if (back && back.focus && document.contains(back)) back.focus();
      },
    };
    el.querySelector('.lb-close').addEventListener('click', api.close);
    const ctaEl = el.querySelector('[data-lb-cta]');
    if (ctaEl) ctaEl.addEventListener('click', api.close);
    window.addEventListener('resize', apply, { once: true });
    push(api);
    show(Math.min(index, slides.length - 1));
    el.querySelector('.lb-close').focus();
    return api;
  }

  // ------------------------------------------------------------- modal --
  function modal(label, html, { onClose } = {}) {
    closeAll();
    const back = document.activeElement;
    const el = shell('modal', label, `<div class="modal-card"><button type="button" class="modal-x" aria-label="Close">×</button>${html}</div>`);
    const api = {
      el,
      close() {
        el.classList.add('closing');
        setTimeout(() => el.remove(), 180);
        pop(api);
        if (onClose) onClose();
        if (back && back.focus && document.contains(back)) back.focus();
      },
    };
    el.addEventListener('click', (e) => {
      if (e.target === el || e.target.closest('.modal-x') || e.target.closest('[data-close]')) api.close();
    });
    push(api);
    requestAnimationFrame(() => {
      const first = el.querySelector('[data-autofocus]') || el.querySelector('.modal-x');
      first.focus({ preventScroll: true }); // keep the pictures at the top in view
    });
    return api;
  }

  // ------------------------------------------------------------ drawer --
  function drawer(label, html) {
    closeAll();
    const back = document.activeElement;
    const el = shell('drawer', label, `<aside class="drawer-panel"><button type="button" class="modal-x" aria-label="Close">×</button>${html}</aside>`);
    requestAnimationFrame(() => el.classList.add('open'));
    const api = {
      el,
      close() {
        el.classList.remove('open');
        setTimeout(() => el.remove(), 300);
        pop(api);
        if (back && back.focus && document.contains(back)) back.focus();
      },
    };
    el.addEventListener('click', (e) => {
      if (e.target === el || e.target.closest('.modal-x') || e.target.closest('[data-close]')) api.close();
    });
    push(api);
    requestAnimationFrame(() => (el.querySelector('[data-autofocus]') || el.querySelector('.modal-x')).focus({ preventScroll: true }));
    return api;
  }

  return { lightbox, modal, drawer, close: closeAll };
})();
