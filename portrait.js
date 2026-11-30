/* ------------------------------------------------------------
   portrait.js
   Turns the source image into a list of pixel "points".
   Each point knows where it lives, how bright it is, what grey
   shade it should be, whether it keeps a touch of color, and
   how much it should wave (hair and scarf).

   Exposes one global: window.Portrait
     Portrait.load(img, viewW, viewH)  -> Promise of a result object
     Portrait.config                   -> tuning knobs (edit freely)
   All boxes below are fractions of the image (0 = left/top, 1 = right/bottom).
   ------------------------------------------------------------ */
(function () {
  'use strict';

  /* ---------- Tuning knobs ---------- */
  const config = {
    levels: 8,          // number of grey shades (fewer = more posterized)
    black: 0.05,        // luminance at or below this becomes pure black
    white: 0.93,        // luminance at or above this becomes pure white
    gamma: 0.8,         // below 1 lifts the midtones so faces stay readable
    localContrast: 0.9, // boosts edges and folds (hair, cloth, scarf)
    blurRadius: 6,      // grid cells used to measure "local average"
    dither: 0.5,        // 0 = flat bands, 1 = full ordered dithering
    fill: 0.92,         // share of the window the portrait may cover
    cellsAcross: 210,   // pixels across the portrait (higher = sharper, but slower)

    // Extra sharpness for the faces: this box gets `refine` times more pixels
    refine: 2,
    faceBox: { x0: 0.44, y0: 0.03, x1: 0.76, y1: 0.33 },

    // Color: red only on the scarf, plus a faint tint in the brightest glow
    scarfMix: 0.9,      // how much red survives on the scarf (0 to 1)
    scarfBoost: 1.6,    // brightens the dark maroon so it reads as red
    glowMix: 0.15,      // faint warm tint in the brightest glow only (0 = none)

    // The scarf is a diagonal band: starts at (x0, y) and drops `slope` per unit of x
    scarf: { x0: 0.39, x1: 0.56, y: 0.2025, slope: 0.5, half: 0.045 },

    // Hair areas (only the dark pixels inside them move)
    hairBoxes: [
      { x0: 0.45, y0: 0.035, x1: 0.63, y1: 0.205 },  // standing head
      { x0: 0.61, y0: 0.095, x1: 0.76, y1: 0.31 }    // the head being held
    ],
    hairDark: 0.3,      // brightness below which a pixel counts as hair
    hairWave: 0.9,      // how far hair sways, in pixel-cell widths
    scarfWave: 1.5      // how far the scarf sways, in pixel-cell widths
  };

  // 4x4 Bayer matrix, gives the classic pixel-art dither pattern
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  /* ---------- Helpers ---------- */
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function whenLoaded(img) {
    if (img.complete && img.naturalWidth) return Promise.resolve(img);
    return new Promise((resolve, reject) => {
      img.addEventListener('load', () => resolve(img), { once: true });
      img.addEventListener('error', () => reject(new Error('Image failed to load')), { once: true });
    });
  }

  // Separable box blur on a w*h grid of floats
  function blur(src, w, h, r) {
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    const n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += src[y * w + clamp(x + k, 0, w - 1)];
        tmp[y * w + x] = s / n;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += tmp[clamp(y + k, 0, h - 1) * w + x];
        out[y * w + x] = s / n;
      }
    }
    return out;
  }

  // hue in degrees (0-360) and saturation (0-1) from 0-255 rgb
  function hueSat(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    const sat = max ? d / max : 0;
    let hue = 0;
    if (d) {
      if (max === r) hue = ((g - b) / d) % 6;
      else if (max === g) hue = (b - r) / d + 2;
      else hue = (r - g) / d + 4;
      hue *= 60;
      if (hue < 0) hue += 360;
    }
    return { hue, sat, max };
  }

  const inBox = (b, nx, ny) => nx > b.x0 && nx < b.x1 && ny > b.y0 && ny < b.y1;

  // 0 to 1: how far inside the scarf band a spot is (soft edges)
  function scarfWeight(nx, ny) {
    const s = config.scarf;
    if (nx < s.x0 || nx > s.x1) return 0;
    const dy = Math.abs(ny - (s.y + (nx - s.x0) * s.slope));
    return clamp((s.half - dy) / 0.015, 0, 1) * clamp(Math.min(nx - s.x0, s.x1 - nx) / 0.02, 0, 1);
  }

  // 0 to 1: how far inside a hair box a spot is (soft edges)
  function hairWeight(nx, ny) {
    let w = 0;
    for (const b of config.hairBoxes) {
      const f = clamp(Math.min(nx - b.x0, b.x1 - nx, ny - b.y0, b.y1 - ny) / 0.025, 0, 1);
      if (f > w) w = f;
    }
    return w;
  }

  // Pixel size that gives roughly config.cellsAcross cells across the portrait
  function suggestCell(viewW, viewH) {
    return clamp(Math.round((Math.min(viewW, viewH) * config.fill) / config.cellsAcross), 2, 9);
  }

  /* ---------- Sampling ---------- */
  // Shrinks the image to cols x rows (the browser averages for us) and measures brightness
  function sampleGrid(img, cols, rows, blurR) {
    const off = document.createElement('canvas');
    off.width = cols;
    off.height = rows;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, cols, rows);
    const data = ctx.getImageData(0, 0, cols, rows).data;

    const lum = new Float32Array(cols * rows);
    for (let i = 0; i < lum.length; i++) {
      const p = i * 4;
      lum[i] = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
    }
    return { cols, rows, data, lum, avg: blur(lum, cols, rows, blurR) };
  }

  // One grid cell -> one point (or null if it is pure black background)
  function makePoint(grid, gx, gy, cellSize, baseCell, ox, oy) {
    const c = config;
    const steps = c.levels - 1;
    const i = gy * grid.cols + gx;
    const p = i * 4;
    const r = grid.data[p];
    const g = grid.data[p + 1];
    const b = grid.data[p + 2];
    const nx = (gx + 0.5) / grid.cols;
    const ny = (gy + 0.5) / grid.rows;
    const L = grid.lum[i];

    // 1. Tone: local contrast, then levels, then gamma, then a gentle S-curve
    let t = L + c.localContrast * (L - grid.avg[i]);
    t = clamp((t - c.black) / (c.white - c.black), 0, 1);
    t = Math.pow(t, c.gamma);
    t = t * 0.65 + t * t * (3 - 2 * t) * 0.35;

    // 2. Posterize with ordered dithering
    const bayer = BAYER[(gy % 4) * 4 + (gx % 4)] / 16 - 0.5;
    let level = Math.round(clamp(t + (bayer * c.dither) / steps, 0, 1) * steps);

    // 3. Scarf (red + waves), glow (faint tint), hair (waves)
    const { hue, sat, max } = hueSat(r, g, b);
    const sw = scarfWeight(nx, ny);
    let accent = 0;
    let mix = 0;
    let wave = 0;

    if (sw > 0 && L < 0.4) {
      wave = c.scarfWave * baseCell * sw;
      if (r > g * 1.2 && r > b * 1.05 && max > 35) {
        accent = 1;
        mix = c.scarfMix;
      }
    } else if (hue > 18 && hue <= 55 && sat > 0.35 && L > 0.5) {
      accent = 2;
      mix = c.glowMix;
    }
    if (!wave && L < c.hairDark) {
      const hw = hairWeight(nx, ny);
      if (hw > 0) wave = c.hairWave * baseCell * hw;
    }
    if (wave > 0) level = Math.max(level, 1); // moving parts must not vanish into black

    if (level === 0 && accent === 0) return null;

    const shade = Math.round((level / steps) * 255);
    let pr = shade;
    let pg = shade;
    let pb = shade;
    if (accent) {
      const boost = accent === 1 ? c.scarfBoost : 1;
      pr = Math.round(shade + (clamp(r * boost, 0, 255) - shade) * mix);
      pg = Math.round(shade + (clamp(g * boost, 0, 255) - shade) * mix);
      pb = Math.round(shade + (clamp(b * boost, 0, 255) - shade) * mix);
    }

    return {
      x: ox + gx * cellSize,
      y: oy + gy * cellSize,
      cx: ox + (gx + 0.5) * cellSize, // center = home position of the pixel
      cy: oy + (gy + 0.5) * cellSize,
      tone: t,
      level: level,
      size: cellSize * (0.8 + 0.2 * t),
      r: pr,
      g: pg,
      b: pb,
      accent: accent,                 // 0 grey, 1 scarf, 2 glow
      wave: wave                      // how far it sways, in px (0 = still)
    };
  }

  function build(img, viewW, viewH, cell) {
    const c = config;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;

    // Fit the image inside the window, then count grid cells
    const scale = Math.min((viewW * c.fill) / iw, (viewH * c.fill) / ih);
    const cols = Math.max(8, Math.floor((iw * scale) / cell));
    const rows = Math.max(8, Math.floor((ih * scale) / cell));
    const offsetX = Math.round((viewW - cols * cell) / 2);
    const offsetY = Math.round((viewH - rows * cell) / 2);

    const rf = Math.max(1, Math.round(c.refine));
    const coarse = sampleGrid(img, cols, rows, c.blurRadius); // throws a SecurityError on file:// images
    const fine = rf > 1 ? sampleGrid(img, cols * rf, rows * rf, c.blurRadius * rf) : null;
    const cellF = cell / rf;

    const points = [];
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const face = fine && inBox(c.faceBox, (gx + 0.5) / cols, (gy + 0.5) / rows);
        if (face) {
          // faces: each cell becomes rf x rf smaller pixels
          for (let sy = 0; sy < rf; sy++) {
            for (let sx = 0; sx < rf; sx++) {
              const pt = makePoint(fine, gx * rf + sx, gy * rf + sy, cellF, cell, offsetX, offsetY);
              if (pt) points.push(pt);
            }
          }
        } else {
          const pt = makePoint(coarse, gx, gy, cell, cell, offsetX, offsetY);
          if (pt) points.push(pt);
        }
      }
    }

    return { points, cell, cols, rows, offsetX, offsetY, viewW, viewH };
  }

  /* ---------- Public API ---------- */
  function load(img, viewW, viewH, cell) {
    return whenLoaded(img).then(() =>
      build(img, viewW, viewH, cell || suggestCell(viewW, viewH))
    );
  }

  window.Portrait = { config, load, suggestCell };
})();
