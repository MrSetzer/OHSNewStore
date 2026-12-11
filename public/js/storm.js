/* The Cyclones storm: wind streaks spiralling into a tornado, with the odd
   flash of lightning. Drawn on a canvas behind the home page hero and the
   dashboard sign-in screen.
     STORM.mount(element, { x: 0.7, y: 0.45 })  -> returns stop()
   It pauses when off screen or in a background tab, uses fewer streaks on
   small screens, and draws a single still frame when the visitor has
   asked their device for reduced motion. */

window.STORM = (function () {
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function mount(host, opts = {}) {
    if (!host || !window.HTMLCanvasElement) return () => {};
    const canvas = document.createElement('canvas');
    canvas.className = 'storm-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.prepend(canvas);
    const ctx = canvas.getContext('2d');
    const flash = document.createElement('div');
    flash.className = 'storm-flash';
    host.prepend(flash);

    let w = 0;
    let h = 0;
    let dpr = 1;
    let parts = [];
    let raf = 0;
    let running = false;
    let visible = true;
    let t = 0;
    let nextBolt = 4 + Math.random() * 5;
    let bolt = null;
    const home = { x: opts.x ?? 0.7, y: opts.y ?? 0.45 };
    const eye = { x: home.x, y: home.y };
    const aim = { x: home.x, y: home.y };

    function spawn(p = {}) {
      const max = Math.hypot(w, h) * 0.62;
      p.r = max * (0.15 + Math.random() * 0.85);
      p.a = Math.random() * Math.PI * 2;
      p.speed = 0.35 + Math.random() * 0.65;
      p.pull = 0.12 + Math.random() * 0.3; // how fast it is drawn into the eye
      p.red = Math.random() < 0.28;
      p.width = 0.6 + Math.random() * 1.6;
      p.life = 0;
      p.px = null;
      return p;
    }

    function size() {
      const r = host.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = Math.max(1, r.width);
      h = Math.max(1, r.height);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(Math.min(opts.max || 260, Math.max(60, (w * h) / (opts.density || 7000))));
      parts = Array.from({ length: count }, () => spawn());
    }

    function lightning() {
      // A jagged bolt from the top edge down towards the eye.
      const pts = [];
      let x = eye.x * w + (Math.random() - 0.5) * w * 0.5;
      let y = -10;
      const endY = eye.y * h + (Math.random() - 0.2) * h * 0.25;
      while (y < endY) {
        pts.push([x, y]);
        x += (Math.random() - 0.5) * 70;
        y += 18 + Math.random() * 34;
      }
      bolt = { pts, age: 0 };
      flash.classList.remove('on');
      void flash.offsetWidth;
      flash.classList.add('on');
    }

    function step(dt) {
      t += dt;
      // The eye drifts slowly and leans towards the pointer.
      eye.x += ((aim.x + Math.sin(t * 0.21) * 0.025) - eye.x) * Math.min(1, dt * 1.5);
      eye.y += ((aim.y + Math.cos(t * 0.17) * 0.02) - eye.y) * Math.min(1, dt * 1.5);
      const cx = eye.x * w;
      const cy = eye.y * h;

      // Each frame is drawn fresh; every streak is a short arc behind its head.
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      const far = Math.hypot(w, h) * 0.6;
      const at = (a, r) => [cx + Math.cos(a) * r + (r / h) * 60, cy + Math.sin(a) * r * 0.5];

      for (const p of parts) {
        const omega = (p.speed * 300) / Math.max(40, p.r); // faster near the eye
        p.a += omega * dt;
        p.r -= p.r * p.pull * dt * 0.35 + 6 * dt;
        p.life += dt;
        const fadeIn = Math.min(1, p.life * 1.2);
        const near = Math.max(0, 1 - p.r / far);
        const alpha = (0.14 + near * 0.5) * fadeIn;
        const trail = Math.min(1.2, omega * 0.35); // radians of tail
        ctx.strokeStyle = p.red ? `rgba(229, 28, 60, ${Math.min(1, alpha * 1.5)})` : `rgba(255, 255, 255, ${alpha * 0.8})`;
        ctx.lineWidth = p.width * (0.7 + near * 1.3);
        ctx.beginPath();
        for (let k = 0; k <= 5; k++) {
          const [x, y] = at(p.a - (trail * k) / 5, p.r + k * 2.5);
          if (k) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.stroke();
        if (p.r < 14) spawn(p);
      }

      // Glow at the heart of the storm.
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * 0.35);
      g.addColorStop(0, 'rgba(200, 16, 46, 0.05)');
      g.addColorStop(1, 'rgba(200, 16, 46, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      if (bolt) {
        bolt.age += dt;
        const a = Math.max(0, 1 - bolt.age / 0.35);
        ctx.strokeStyle = `rgba(255, 240, 245, ${a})`;
        ctx.lineWidth = 2.2;
        ctx.shadowColor = 'rgba(255, 90, 120, 0.9)';
        ctx.shadowBlur = 18;
        ctx.beginPath();
        bolt.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
        ctx.shadowBlur = 0;
        if (a <= 0) bolt = null;
      }
      nextBolt -= dt;
      if (nextBolt <= 0 && opts.lightning !== false) {
        lightning();
        nextBolt = 7 + Math.random() * 9;
      }
    }

    let last = 0;
    function frame(now) {
      if (!running) return;
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
      last = now;
      step(dt);
      raf = requestAnimationFrame(frame);
    }
    function play() {
      if (running || !visible || document.hidden || reduce()) return;
      running = true;
      last = 0;
      raf = requestAnimationFrame(frame);
    }
    function pause() {
      running = false;
      cancelAnimationFrame(raf);
    }
    function still() {
      // Reduced motion: one calm frame, no lightning.
      for (let i = 0; i < 90; i++) step(1 / 30);
      bolt = null;
      flash.classList.remove('on');
    }

    size();
    if (reduce()) still();
    else play();

    const ro = window.ResizeObserver ? new ResizeObserver(() => { size(); if (reduce()) still(); }) : null;
    if (ro) ro.observe(host);
    const io = window.IntersectionObserver ? new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible ? play() : pause(); }) : null;
    if (io) io.observe(host);
    const onVis = () => (document.hidden ? pause() : play());
    document.addEventListener('visibilitychange', onVis);
    const onMove = (e) => {
      const r = host.getBoundingClientRect();
      aim.x = home.x + ((e.clientX - r.left) / r.width - 0.5) * 0.12;
      aim.y = home.y + ((e.clientY - r.top) / r.height - 0.5) * 0.1;
    };
    if (matchMedia('(pointer: fine)').matches) host.addEventListener('pointermove', onMove);

    return function stop() {
      pause();
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      host.removeEventListener('pointermove', onMove);
      canvas.remove();
      flash.remove();
    };
  }

  return { mount };
})();
