/* ------------------------------------------------------------
   main.js
   Starts everything: sizes the canvas, loads the portrait,
   creates the particles, tracks the cursor or finger, and runs
   the animation loop.
   Needs portrait.js and particles.js to be loaded first.
   ------------------------------------------------------------ */
(function () {
  'use strict';

  const canvas = document.getElementById('stage');
  const img = document.getElementById('source');
  const status = document.getElementById('status');
  const errorBox = document.getElementById('error');
  const ctx = canvas.getContext('2d', { alpha: false });

  // The image is embedded in image-data.js, so the page works when opened straight from a folder
  if (window.PORTRAIT_SRC) img.src = window.PORTRAIT_SRC;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Cursor or finger. speed makes fast movements push harder.
  const pointer = { x: -9999, y: -9999, active: false, speed: 0, t: 0 };

  let system = null;
  let viewW = 0;
  let viewH = 0;
  let buildId = 0;
  let lastT = 0;

  /* ---------- Canvas size (sharp on high-density screens) ---------- */
  function sizeCanvas() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // everything else draws in CSS pixels
  }

  /* ---------- Errors ---------- */
  function showError(err) {
    console.error(err);
    status.classList.add('is-hidden');
    errorBox.hidden = false;
  }

  /* ---------- Build (first load and every resize) ---------- */
  function build() {
    if (!window.Portrait || !window.Particles || !window.PORTRAIT_SRC) {
      showError(new Error('image-data.js, portrait.js or particles.js did not load'));
      return;
    }
    const id = ++buildId;
    const w = window.innerWidth;
    const h = window.innerHeight;

    Portrait.load(img, w, h)
      .then(function (result) {
        if (id !== buildId) return; // a newer build replaced this one
        sizeCanvas(); // resize only now, so nothing flashes while the portrait is re-sampled
        // On a resize (for example F11 fullscreen) the pixels carry on from where they were
        const carry = system ? system.snapshot() : null;
        system = Particles.create(result.points, viewW, viewH, {
          cell: result.cell,
          reducedMotion: reduced,
          carry: carry
        });
        status.classList.add('is-hidden');
      })
      .catch(showError);
  }

  /* ---------- Cursor and touch ---------- */
  function setPointer(e) {
    if (pointer.t) {
      const d = Math.max((e.timeStamp - pointer.t) / 1000, 0.001);
      const sp = Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) / d;
      pointer.speed = pointer.speed * 0.6 + sp * 0.4;
    }
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.t = e.timeStamp;
    pointer.active = true;
  }

  function clearPointer() {
    pointer.active = false;
    pointer.t = 0;
    pointer.speed = 0;
  }

  canvas.addEventListener('pointermove', setPointer);
  canvas.addEventListener('pointerdown', function (e) {
    setPointer(e);
    if (system) system.burst(e.clientX, e.clientY); // a click or tap blasts pixels outward
  });
  canvas.addEventListener('pointerup', function (e) {
    if (e.pointerType !== 'mouse') clearPointer(); // fingers lift away; the mouse stays
  });
  canvas.addEventListener('pointerleave', clearPointer);
  canvas.addEventListener('pointercancel', clearPointer);

  /* ---------- Resize ---------- */
  let resizeTimer = 0;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(build, 250);
  });

  /* ---------- Animation loop ---------- */
  function frame(t) {
    const dt = lastT ? (t - lastT) / 1000 : 1 / 60;
    lastT = t;
    pointer.speed *= 0.9; // cursor speed fades when the cursor stops

    if (system) {
      system.update(dt, pointer);
      system.draw(ctx);
    }
    requestAnimationFrame(frame);
  }

  build();
  requestAnimationFrame(frame);
})();
