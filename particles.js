/* ------------------------------------------------------------
   particles.js
   The pixel particle system.

   The story it tells:
     1. A night sky of twinkling stars fades in.
     2. The stars, and thousands of faint specks from outside the
        window, spiral in together as one vortex.
     3. They turn from star-colored dots into the portrait's pixels
        as they land.
     4. Hair and scarf sway. The cursor pushes pixels away.

   Speed: pixels are written straight into an image buffer and
   copied to the canvas once per frame, which is far faster than
   drawing tens of thousands of separate rectangles.

   Exposes one global: window.Particles
     const system = Particles.create(points, viewW, viewH, { reducedMotion, carry })
     system.update(dt, pointer)   // dt in seconds; pointer = { x, y, active, speed }
     system.draw(ctx)             // draws in CSS pixels
     system.burst(x, y)           // click blast + ripple
     system.snapshot()            // lets a rebuilt system carry on (used on resize)
   ------------------------------------------------------------ */
(function () {
  'use strict';

  /* ---------- Tuning knobs ---------- */
  const config = {
    spring: 38,         // pull toward home position
    damping: 6.8,       // friction; higher = calmer, lower = bouncier
    maxAccel: 2800,     // caps the pull; lower = slower flight
    swirl: 3000,        // sideways pull that makes pixels circle as they arrive (0 = straight lines)
    swirlDecay: 3.0,    // seconds until the circling fades out
    starHold: 1.4,      // seconds the starry sky shows before the stars start gathering
    introSpread: 2.2,   // seconds over which pixels are released after that
    maxDt: 1 / 30,      // longest physics step (keeps it stable on slow frames)

    starShare: 0.1,     // share of pixels that start as visible stars
    bigStars: 0.02,     // share (of all pixels) that are bright stars with a sparkle

    pushRadius: 0.055,  // cursor reach as a share of the smaller window side
    pushMin: 28,        // smallest reach in px
    pushMax: 75,        // largest reach in px
    push: 5200,         // cursor push strength
    pushSpeedBoost: 1.0,// extra push when the cursor moves fast
    burstReach: 0.12,   // click blast reach as a share of the smaller window side
    burstForce: 900,    // click blast strength

    waveSpeed: 1.6,     // how fast hair and scarf sway
    waveStart: 8,       // seconds before the swaying begins (after the pixels arrive)
    waveFade: 2,        // seconds the swaying takes to reach full strength

    trail: 0.4,         // motion trails while pixels fly in (1 = no trails, lower = longer trails)
    trailEnd: 9,        // seconds when the trails have fully faded
    dustArea: 9000      // one floating dust speck per this many screen pixels (bigger = fewer)
  };

  const TAU = Math.PI * 2;
  const STAR_COLORS = [[205, 220, 255], [255, 255, 255], [255, 238, 215], [255, 255, 255]];

  function create(points, viewW, viewH, opts) {
    opts = opts || {};
    const reduced = !!opts.reducedMotion;      // user asked for less motion: no swaying, no intro
    const instant = reduced || !!opts.instant; // place pixels at once (no flying-in intro)
    const carry = opts.carry || null;
    const c = config;
    const n = points.length;

    /* ---- Image buffer the pixels are written into ---- */
    // Very large screens render the pixel layer at a lower resolution to stay smooth
    const ls = Math.min(1, Math.sqrt(2600000 / (viewW * viewH)));
    const lw = Math.max(1, Math.round(viewW * ls));
    const lh = Math.max(1, Math.round(viewH * ls));
    const layer = document.createElement('canvas');
    layer.width = lw;
    layer.height = lh;
    const lctx = layer.getContext('2d');
    const img = lctx.createImageData(lw, lh);
    const buf = new Uint32Array(img.data.buffer);

    /* ---- Per-particle state in flat typed arrays ---- */
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    const vx = new Float32Array(n);
    const vy = new Float32Array(n);
    const hx = new Float32Array(n);      // home position (center of its cell)
    const hy = new Float32Array(n);
    const dsz = new Uint8Array(n);       // final size in px
    const delay = new Float32Array(n);   // when this pixel is released
    const sdir = new Int8Array(n);       // circling direction, -1 or 1
    const wave = new Float32Array(n);    // how far this pixel sways (0 = still)
    const wphase = new Float32Array(n);  // sway timing, so neighbors ripple together
    const prog = new Float32Array(n);    // 0 = far from home, 1 = home
    const star = new Uint8Array(n);      // 0 faint speck, 1 star, 2 bright sparkling star
    const ssz = new Uint8Array(n);       // size while still a star/speck
    const twph = new Float32Array(n);    // twinkle timing
    const asleep = new Uint8Array(n);    // settled pixels skip physics until the cursor comes near
    const fr = new Uint8Array(n);        // final color
    const fg = new Uint8Array(n);
    const fb = new Uint8Array(n);
    const sr = new Uint8Array(n);        // star color
    const sg = new Uint8Array(n);
    const sb = new Uint8Array(n);

    const cx = viewW / 2;
    const cy = viewH / 2;
    const far = Math.hypot(viewW, viewH) * 0.5;

    for (let i = 0; i < n; i++) {
      const p = points[i];
      hx[i] = p.cx;
      hy[i] = p.cy;
      dsz[i] = Math.max(1, Math.round(p.size));
      fr[i] = p.r;
      fg[i] = p.g;
      fb[i] = p.b;
      wave[i] = p.wave || 0;
      wphase[i] = p.cx * 0.05 + p.cy * 0.035;
      const sc = STAR_COLORS[(Math.random() * STAR_COLORS.length) | 0];
      sr[i] = sc[0];
      sg[i] = sc[1];
      sb[i] = sc[2];
      ssz[i] = 1;
      twph[i] = Math.random() * TAU;

      if (instant) {
        x[i] = hx[i];
        y[i] = hy[i];
        prog[i] = 1;
        continue;
      }

      // Some pixels start as visible stars scattered over the sky; the rest are faint
      // specks that stream in from outside the window
      const roll = Math.random();
      let st = 0;
      if (roll < c.starShare) {
        st = roll < c.bigStars ? 2 : 1;
        ssz[i] = Math.random() < 0.3 ? 2 : 1;
      }
      star[i] = st;

      if (st) {
        x[i] = Math.random() * viewW;
        y[i] = Math.random() * viewH;
      } else if (Math.random() < 0.7) {
        const a = Math.random() * TAU;
        const r = far * (1.05 + Math.random() * 0.9);
        x[i] = cx + Math.cos(a) * r;
        y[i] = cy + Math.sin(a) * r;
      } else {
        x[i] = Math.random() * viewW;
        y[i] = Math.random() * viewH;
      }
      vx[i] = (Math.random() - 0.5) * 12; // slow drift while waiting
      vy[i] = (Math.random() - 0.5) * 12;
      // brighter pixels are released a little earlier, so highlights form first
      delay[i] = c.starHold + c.introSpread * (0.6 * Math.random() + 0.4 * (1 - p.tone));
      sdir[i] = Math.random() < 0.85 ? 1 : -1; // most turn the same way: one big vortex

      // After a resize (like F11), carry on from where the old pixels were
      if (carry) {
        const m = Math.min(carry.n - 1, Math.floor((i * carry.n) / n));
        const k = Math.min(viewW / carry.viewW, viewH / carry.viewH);
        x[i] = cx + (carry.x[m] - carry.viewW / 2) * k;
        y[i] = cy + (carry.y[m] - carry.viewH / 2) * k;
        vx[i] = carry.vx[m] * k;
        vy[i] = carry.vy[m] * k;
        delay[i] = carry.delay[m];
        if (carry.delay[m] < carry.time) star[i] = 0; // already released
      }
    }

    let time = instant ? 99 : carry ? carry.time : 0;

    /* ---- Extra effects: floating dust and click ripples ---- */
    const ripples = [];
    const dust = [];
    const dustCount = reduced ? 0 : Math.min(220, Math.round((viewW * viewH) / c.dustArea));
    for (let k = 0; k < dustCount; k++) {
      dust.push({
        x: Math.random() * viewW,
        y: Math.random() * viewH,
        vy: -(6 + Math.random() * 14),
        ph: Math.random() * TAU,
        sp: 0.6 + Math.random() * 1.2,
        s: Math.random() < 0.15 ? 2 : 1
      });
    }

    /* ---- Physics ---- */
    function update(dt, pointer) {
      if (dt > c.maxDt) dt = c.maxDt;
      time += dt;

      for (let k = 0; k < dust.length; k++) {
        const d = dust[k];
        d.y += d.vy * dt;
        d.x += Math.sin(time * 0.5 + d.ph) * 8 * dt;
        if (d.y < -4) { d.y = viewH + 4; d.x = Math.random() * viewW; }
      }
      for (let k = ripples.length - 1; k >= 0; k--) {
        ripples[k].t += dt;
        if (ripples[k].t > 0.9) ripples.splice(k, 1);
      }

      const spring = c.spring;
      const damp = c.damping;
      const cap = c.maxAccel;
      const cap2 = cap * cap;

      const live = !!(pointer && pointer.active);
      const R = Math.min(c.pushMax, Math.max(c.pushMin, Math.min(viewW, viewH) * c.pushRadius));
      const R2 = R * R;
      const mx = live ? pointer.x : 0;
      const my = live ? pointer.y : 0;
      const boost = live ? 1 + Math.min(pointer.speed || 0, 2000) / 2000 * c.pushSpeedBoost : 1;

      // Hair and scarf sway: eases in once the pixels have arrived
      const ramp = reduced ? 0 : Math.min(1, Math.max(0, (time - c.waveStart) / c.waveFade));
      const wt = time * c.waveSpeed;

      // One circling strength for everyone, fading after the stars start gathering
      const swirlNow = c.swirl * Math.exp(-Math.max(0, time - c.starHold) / c.swirlDecay);

      for (let i = 0; i < n; i++) {
        const t = time - delay[i];

        // Waiting to be released: just drift
        if (t < 0) {
          x[i] += vx[i] * dt;
          y[i] += vy[i] * dt;
          continue;
        }

        // Settled pixels sleep until the cursor comes near
        if (asleep[i]) {
          if (!live) continue;
          if (Math.abs(x[i] - mx) > R || Math.abs(y[i] - my) > R) continue;
          asleep[i] = 0;
        }

        // Spring toward home (a swaying target for hair and scarf), with a capped pull
        let tx = hx[i];
        let ty = hy[i];
        const w = wave[i];
        if (w > 0 && ramp > 0) {
          const a = w * ramp;
          const ph = wphase[i];
          tx += a * Math.sin(wt + ph);
          ty += a * 0.6 * Math.sin(wt * 1.3 + ph * 1.4);
        }
        const dx = tx - x[i];
        const dy = ty - y[i];
        const d2 = dx * dx + dy * dy;
        let ax = spring * dx;
        let ay = spring * dy;
        const a2 = ax * ax + ay * ay;
        if (a2 > cap2) {
          const s = cap / Math.sqrt(a2);
          ax *= s;
          ay *= s;
        }

        // Sideways pull so pixels spiral in instead of going straight
        if (swirlNow > 20) {
          const dist = Math.sqrt(d2) || 1;
          const f = swirlNow * Math.min(dist / 350, 1) * sdir[i];
          ax += (-dy / dist) * f;
          ay += (dx / dist) * f;
        }

        // Cursor push: strongest at the center, fading to nothing at the edge
        if (live) {
          const ex = x[i] - mx;
          const ey = y[i] - my;
          const e2 = ex * ex + ey * ey;
          if (e2 < R2) {
            const d = Math.sqrt(e2) || 0.1;
            let f = 1 - d / R;
            f = f * f * c.push * boost;
            ax += (ex / d) * f - (ey / d) * f * 0.25; // away, plus a little twist
            ay += (ey / d) * f + (ex / d) * f * 0.25;
          }
        }

        vx[i] += (ax - damp * vx[i]) * dt;
        vy[i] += (ay - damp * vy[i]) * dt;
        x[i] += vx[i] * dt;
        y[i] += vy[i] * dt;

        prog[i] = d2 >= 62500 ? 0 : 1 - d2 / 62500;

        // Arrived and still: go to sleep
        if (w === 0 && t > 4 && d2 < 0.25 && vx[i] * vx[i] + vy[i] * vy[i] < 1) {
          x[i] = hx[i];
          y[i] = hy[i];
          vx[i] = 0;
          vy[i] = 0;
          prog[i] = 1;
          asleep[i] = 1;
        }
      }
    }

    /* ---- Drawing ---- */
    function put(xx, yy, col) {
      if (xx >= 0 && xx < lw && yy >= 0 && yy < lh) buf[yy * lw + xx] = col;
    }

    function draw(ctx) {
      // While pixels fly in, fade the last frame instead of wiping it, so they leave trails
      const a = reduced ? 1 : c.trail + (1 - c.trail) * Math.min(1, Math.max(0, (time - (c.trailEnd - 2)) / 2));
      ctx.fillStyle = a >= 1 ? '#000' : 'rgba(0,0,0,' + a.toFixed(3) + ')';
      ctx.fillRect(0, 0, viewW, viewH);

      buf.fill(0);
      const skyFade = Math.min(1, time);

      for (let i = 0; i < n; i++) {
        const t = time - delay[i];
        const st = star[i];
        let vis;
        let k;

        if (t < 0) {
          if (st === 0) continue; // faint specks stay invisible until released
          vis = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * (1.2 + (i % 5) * 0.45) + twph[i]))) * skyFade;
          k = 0;
        } else {
          vis = st === 0 && t < 0.6 ? t / 0.6 : 1;
          k = prog[i];
        }

        // Star-colored and a little dim when far from home; the real shade when home
        const base = st ? 0.85 : 0.5;
        const lum = vis * (base + (1 - base) * k);
        if (lum < 0.02) continue;
        const kr = 1 - k;
        const r = ((sr[i] * kr + fr[i] * k) * lum) | 0;
        const g = ((sg[i] * kr + fg[i] * k) * lum) | 0;
        const b = ((sb[i] * kr + fb[i] * k) * lum) | 0;
        const col = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;

        // Small while a star, full pixel size once home
        const size = k >= 0.999 ? dsz[i] : Math.round(ssz[i] + (dsz[i] - ssz[i]) * k);
        const sL = Math.max(1, Math.round(size * ls));
        const x0 = Math.round(x[i] * ls - sL * 0.5);
        const y0 = Math.round(y[i] * ls - sL * 0.5);

        let xs = x0, xe = x0 + sL, ys = y0, ye = y0 + sL;
        if (xs < 0) xs = 0;
        if (ys < 0) ys = 0;
        if (xe > lw) xe = lw;
        if (ye > lh) ye = lh;
        for (let yy = ys; yy < ye; yy++) {
          const row = yy * lw;
          for (let xx = xs; xx < xe; xx++) buf[row + xx] = col;
        }

        // Bright stars get a little cross-shaped sparkle
        if (st === 2 && k < 0.3) {
          const mid = Math.round(sL * 0.5);
          for (let d = 2; d <= 4; d++) {
            const f = (1 - (d - 1) * 0.22) * (1 - k);
            const cc = (0xff000000 | (((b * f) | 0) << 16) | (((g * f) | 0) << 8) | ((r * f) | 0)) >>> 0;
            put(x0 + mid + d, y0 + mid, cc);
            put(x0 + mid - d, y0 + mid, cc);
            put(x0 + mid, y0 + mid + d, cc);
            put(x0 + mid, y0 + mid - d, cc);
          }
        }
      }

      lctx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false; // keep the pixels crisp when scaled up
      ctx.drawImage(layer, 0, 0, viewW, viewH);

      // Floating dust
      if (dust.length) {
        ctx.fillStyle = '#d8d2cc';
        const fade = Math.min(1, time / 3);
        for (let k = 0; k < dust.length; k++) {
          const d = dust[k];
          ctx.globalAlpha = (0.1 + 0.3 * (0.5 + 0.5 * Math.sin(time * d.sp + d.ph))) * fade;
          ctx.fillRect(Math.round(d.x), Math.round(d.y), d.s, d.s);
        }
        ctx.globalAlpha = 1;
      }

      // Click ripples
      if (ripples.length) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        for (let k = 0; k < ripples.length; k++) {
          const rp = ripples[k];
          ctx.globalAlpha = 0.45 * (1 - rp.t / 0.9);
          ctx.beginPath();
          ctx.arc(rp.x, rp.y, rp.t * 420, 0, TAU);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    /* ---- Click burst ---- */
    function burst(bx, by) {
      ripples.push({ x: bx, y: by, t: 0 });
      asleep.fill(0); // wake everything
      const reach = Math.min(viewW, viewH) * c.burstReach;
      for (let i = 0; i < n; i++) {
        const ex = x[i] - bx;
        const ey = y[i] - by;
        const d = Math.sqrt(ex * ex + ey * ey) || 0.1;
        if (d < reach) {
          const f = (1 - d / reach) * c.burstForce * (0.6 + Math.random() * 0.8);
          vx[i] += (ex / d) * f;
          vy[i] += (ey / d) * f;
        }
      }
    }

    // Lets a rebuilt system carry on from the current pixel positions (used on resize)
    function snapshot() {
      return { n: n, viewW: viewW, viewH: viewH, time: time, x: x, y: y, vx: vx, vy: vy, delay: delay };
    }

    return {
      count: n,
      snapshot: snapshot,
      update: update,
      draw: draw,
      burst: burst,
      get time() { return time; }
    };
  }

  window.Particles = { config, create };
})();
