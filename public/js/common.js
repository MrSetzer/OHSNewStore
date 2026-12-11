/* Helpers shared by the storefront and the owner dashboard. */

window.OHS = (function () {
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  // Every piece of text from the server or a customer goes through esc()
  // before it is placed into HTML.
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

  const money = (cents) => {
    const n = (Number(cents) || 0) / 100;
    return (n < 0 ? '−$' : '$') + Math.abs(n).toFixed(2).replace(/\.00$/, '');
  };
  const money2 = (cents) => '$' + ((Number(cents) || 0) / 100).toFixed(2);

  async function api(method, url, body, headers = {}) {
    const opts = { method, headers: { Accept: 'application/json', ...headers }, credentials: 'same-origin' };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, opts);
    } catch {
      throw new Error("We couldn't reach the store. Check your internet connection and try again.");
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const fallback = res.status === 429 ? 'Too many tries in a short time. Please wait a minute and try again.' : res.status >= 500 ? 'Something went wrong on our side. Please try again in a moment.' : `Request failed (${res.status}).`;
      const err = new Error((data && data.error) || fallback);
      err.status = res.status;
      err.field = data && data.field;
      throw err;
    }
    return data;
  }

  // Inline style attributes are blocked by the Content-Security-Policy, so
  // swatch colors are applied from data attributes after rendering.
  function paint(root) {
    root.querySelectorAll('[data-bg]').forEach((el) => {
      el.style.background = el.dataset.bg;
    });
    root.querySelectorAll('[data-w]').forEach((el) => {
      el.style.width = el.dataset.w;
    });
    root.querySelectorAll('[data-h]').forEach((el) => {
      el.style.height = el.dataset.h;
    });
  }

  const readFile = (file) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });

  const fmtDate = (iso, withTime) => {
    if (!iso) return '';
    const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}) });
  };

  const designLabel = (d) => (!d ? '' : d.other ? `Other: ${d.other}` : d.name);

  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

  return { esc, money, money2, api, paint, readFile, fmtDate, designLabel, IMAGE_TYPES };
})();
