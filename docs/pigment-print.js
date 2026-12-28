// Artisanal generative wallpaper engine for Gallery Glow's "Follow a color" atlas.
// Classic script: exposes window.GlowPrint.styles and window.GlowPrint.draw(canvas, opts).
// Uses only the four provided pigments (and optical/subtractive blends of them),
// a deterministic seed, zero dependencies, and bounded strip-based memory up to 4K+.
(() => {
  'use strict';

  const STYLES = Object.freeze([
    Object.freeze({ id: 'woodblock', label: 'Woodblock' }),
    Object.freeze({ id: 'veil', label: 'Light Veil' }),
    Object.freeze({ id: 'marbled', label: 'Marbled' })
  ]);

  const DEFAULT_COLORS = ['#292b26', '#456b74', '#869a91', '#c7b99f'];
  const STYLE_IDS = new Set(STYLES.map(s => s.id));

  // Precomputed sRGB <-> linear transfer tables (matches docs/atlas-model.js).
  const SRGB_TO_LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    SRGB_TO_LIN[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  // Float [0..255] table so deterministic triangular dithering is applied before 8-bit rounding.
  const LIN_LUT_MAX = 4095;
  const LIN_TO_SRGB = new Float32Array(LIN_LUT_MAX + 1);
  for (let i = 0; i <= LIN_LUT_MAX; i++) {
    const v = i / LIN_LUT_MAX;
    const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    LIN_TO_SRGB[i] = Math.max(0, Math.min(255, s * 255));
  }

  // Fast exponential decay LUT for exp(-x), x in [0, 8] (eliminates per-pixel Math.exp at 4K).
  const EXP_LUT_MAX = 1024;
  const EXP_RANGE = 8.0;
  const EXP_LUT = new Float32Array(EXP_LUT_MAX + 1);
  for (let i = 0; i <= EXP_LUT_MAX; i++) {
    EXP_LUT[i] = Math.exp(-(i / EXP_LUT_MAX) * EXP_RANGE);
  }
  const EXP_SCALE = EXP_LUT_MAX / EXP_RANGE;

  function fastExpNeg(x) {
    if (x <= 0) return 1;
    if (x >= EXP_RANGE) return 0;
    return EXP_LUT[(x * EXP_SCALE) | 0];
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function smoothstep(edge0, edge1, x) {
    if (edge0 === edge1) return x < edge0 ? 0 : 1;
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function smootherstep(edge0, edge1, x) {
    if (edge0 === edge1) return x < edge0 ? 0 : 1;
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  // Deterministic 128-bit string hash (cyrb128) + sfc32 PRNG.
  function hashSeed(str) {
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    for (let i = 0; i < str.length; i++) {
      const k = str.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
      h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
      h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
  }

  function createRng(seedStr) {
    let [a, b, c, d] = hashSeed(seedStr);
    function next() {
      a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
      let t = (a + b) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      d = (d + 1) | 0;
      t = (t + d) | 0;
      c = (c + t) | 0;
      return (t >>> 0) / 4294967296;
    }
    for (let i = 0; i < 16; i++) next();
    return {
      next,
      range(lo, hi) { return lo + (hi - lo) * next(); },
      int(lo, hi) { return lo + Math.floor(next() * (hi - lo + 1)); },
      pick(arr) { return arr[Math.floor(next() * arr.length)]; },
      chance(p) { return next() < p; },
      sign() { return next() < 0.5 ? -1 : 1; }
    };
  }

  // Color parsing & OKLab conversion.
  function parseHex(input) {
    if (typeof input !== 'string') return null;
    const s = input.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(s)) {
      const n = parseInt(s, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    if (/^[0-9a-fA-F]{3}$/.test(s)) {
      return [
        parseInt(s[0] + s[0], 16),
        parseInt(s[1] + s[1], 16),
        parseInt(s[2] + s[2], 16)
      ];
    }
    return null;
  }

  function rgbToLab(r8, g8, b8) {
    const r = SRGB_TO_LIN[r8], g = SRGB_TO_LIN[g8], b = SRGB_TO_LIN[b8];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    ];
  }

  function labToRgb8(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    const r = LIN_TO_SRGB[rLin <= 0 ? 0 : rLin >= 1 ? LIN_LUT_MAX : (rLin * LIN_LUT_MAX + 0.5) | 0];
    const g = LIN_TO_SRGB[gLin <= 0 ? 0 : gLin >= 1 ? LIN_LUT_MAX : (gLin * LIN_LUT_MAX + 0.5) | 0];
    const bl = LIN_TO_SRGB[bLin <= 0 ? 0 : bLin >= 1 ? LIN_LUT_MAX : (bLin * LIN_LUT_MAX + 0.5) | 0];
    return [Math.round(r), Math.round(g), Math.round(bl)];
  }

  function rgbToHex(r, g, b) {
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  }

  function makePigment(r, g, b, index) {
    const [L, a, b_] = rgbToLab(r, g, b);
    return {
      r, g, b,
      hex: rgbToHex(r, g, b),
      L, a, b_,
      C: Math.hypot(a, b_),
      index
    };
  }

  function mixLabObj(c1, c2, t) {
    return {
      L: c1.L + (c2.L - c1.L) * t,
      a: c1.a + (c2.a - c1.a) * t,
      b_: c1.b_ + (c2.b_ - c1.b_) * t
    };
  }

  // Normalize any user-supplied colors list into 4 well-ordered pigments.
  // Never introduces alien hues: missing entries derive gentle tonal steps from provided pigments.
  function analyzePalette(rawColors) {
    const valid = [];
    if (Array.isArray(rawColors)) {
      for (let i = 0; i < rawColors.length && valid.length < 4; i++) {
        const rgb = parseHex(rawColors[i]);
        if (rgb) valid.push(rgb);
      }
    }
    if (valid.length === 0) {
      for (let i = 0; i < DEFAULT_COLORS.length; i++) {
        valid.push(parseHex(DEFAULT_COLORS[i]));
      }
    }
    while (valid.length < 4) {
      const base = valid[valid.length - 1];
      const [L, a, b] = rgbToLab(base[0], base[1], base[2]);
      const shift = valid.length === 1 ? (L > 0.55 ? -0.22 : 0.22)
        : valid.length === 2 ? (L > 0.5 ? -0.12 : 0.12)
        : (L > 0.5 ? 0.14 : -0.14);
      const nextL = clamp(L + shift, 0.08, 0.94);
      const chromaScale = nextL > 0.85 || nextL < 0.15 ? 0.65 : 0.92;
      valid.push(labToRgb8(nextL, a * chromaScale, b * chromaScale));
    }

    const raw = valid.map((rgb, idx) => makePigment(rgb[0], rgb[1], rgb[2], idx));
    const sorted = raw.slice().sort((x, y) => (x.L - y.L) || (x.index - y.index));

    // Pick the most chromatic midtone pigment so jewel tones shine without colliding with p0/p3.
    const accentMid = sorted[1].C >= sorted[2].C * 1.05 ? sorted[1] : sorted[2];
    const calmMid = accentMid === sorted[1] ? sorted[2] : sorted[1];

    const span = sorted[3].L - sorted[0].L;
    const meanL = (sorted[0].L + sorted[1].L + sorted[2].L + sorted[3].L) * 0.25;

    return {
      raw,
      sorted,
      p0: sorted[0], // darkest / key block
      p1: sorted[1], // deep midtone
      p2: sorted[2], // light midtone
      p3: sorted[3], // brightest / paper highlight
      accent: accentMid,
      calmMid,
      span,
      meanL,
      isLowContrast: span < 0.24
    };
  }

  // Fast 2D periodic value noise for seamless 256x256 paper tiles and low-res wash grids.
  function hash2D(ix, iy, seedInt) {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seedInt, 1442695041);
    n = (n ^ (n >>> 13)) | 0;
    n = Math.imul(n, 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  function periodicValueNoise(x, y, periodX, periodY, seedInt) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const ix0 = ((x0 % periodX) + periodX) % periodX;
    const iy0 = ((y0 % periodY) + periodY) % periodY;
    const ix1 = (ix0 + 1) % periodX;
    const iy1 = (iy0 + 1) % periodY;
    const n00 = hash2D(ix0, iy0, seedInt);
    const n10 = hash2D(ix1, iy0, seedInt);
    const n01 = hash2D(ix0, iy1, seedInt);
    const n11 = hash2D(ix1, iy1, seedInt);
    const nx0 = n00 + (n10 - n00) * ux;
    const nx1 = n01 + (n11 - n01) * ux;
    return nx0 + (nx1 - nx0) * uy;
  }

  // Fast power-of-2 periodic value noise using bitmasks (zero modulo/branch overhead).
  function periodicNoisePow2(x, y, maskX, maskY, seedInt) {
    const x0 = x | 0;
    const y0 = y | 0;
    const fx = x - x0, fy = y - y0;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const ix0 = x0 & maskX, iy0 = y0 & maskY;
    const ix1 = (ix0 + 1) & maskX, iy1 = (iy0 + 1) & maskY;
    const n00 = hash2D(ix0, iy0, seedInt);
    const n10 = hash2D(ix1, iy0, seedInt);
    const n01 = hash2D(ix0, iy1, seedInt);
    const n11 = hash2D(ix1, iy1, seedInt);
    const nx0 = n00 + (n10 - n00) * ux;
    const nx1 = n01 + (n11 - n01) * ux;
    return nx0 + (nx1 - nx0) * uy;
  }

  // Seamless 128x128 paper tooth & fiber tile (64 KB, <1 ms to generate, sampled at dual
  // mutually-incommensurate scales so there is zero visible tiling even at 4K+).
  const TILE_N = 128;
  const TILE_MASK = TILE_N - 1;
  const TILE_SHIFT = 7;

  function createPaperTile(seedInt, mode) {
    const N = TILE_N;
    const tile = new Float32Array(N * N);
    const horizStreak = mode === 'washi' ? 0.44 : mode === 'rag' ? 0.22 : 0.16;
    const weaveAmp = mode === 'linen' ? 0.34 : 0.0;
    const toothAmp = mode === 'linen' ? 0.56 : mode === 'rag' ? 0.62 : 0.46;
    const invN = 1 / N;

    for (let y = 0; y < N; y++) {
      const yf = y * invN;
      const rib = mode === 'washi'
        ? Math.sin(yf * Math.PI * 32 + 0.45 * Math.sin(yf * Math.PI * 4)) * 0.20
        : 0;
      const weft = weaveAmp ? Math.sin(yf * Math.PI * 64) : 0;
      const rowOff = y << TILE_SHIFT;

      for (let x = 0; x < N; x++) {
        const xf = x * invN;
        const nCoarse = periodicNoisePow2(xf * 8, yf * 8, 7, 7, seedInt + 11) - 0.5;
        const nMed = periodicNoisePow2(xf * 32, yf * 32, 31, 31, seedInt + 37) - 0.5;
        const nFine = hash2D(x, y, seedInt + 97) - 0.5;

        const fiber = horizStreak
          ? (periodicNoisePow2(xf * 4, yf * 32, 3, 31, seedInt + 151) - 0.5) * horizStreak
          : 0;

        let weave = 0;
        if (weaveAmp) {
          const warp = Math.sin(xf * Math.PI * 64);
          const slubX = periodicNoisePow2(xf * 4, yf * 16, 3, 15, seedInt + 211) - 0.5;
          const slubY = periodicNoisePow2(xf * 16, yf * 4, 15, 3, seedInt + 257) - 0.5;
          weave = ((warp * 0.42 + weft * 0.42) * 0.30 + (slubX + slubY) * 0.60) * weaveAmp;
        }

        tile[rowOff | x] = (nCoarse * 0.32 + nMed * 0.38 + nFine * 0.30) * toothAmp + fiber + rib + weave;
      }
    }
    return tile;
  }

  // Bounded strip height (~1 MB per strip at any resolution up to 8K).
  function stripHeightFor(width, height) {
    const targetPixels = 262144;
    return Math.min(height, Math.max(32, Math.floor(targetPixels / Math.max(1, width))));
  }

  // Scale factor mapping canvas pixels to paper tile coordinates:
  // keeps fine grain tactile at both preview sizes (~600px) and 4K (3840px).
  function tileStepFor(width, height) {
    const minDim = Math.min(width, height);
    return Math.pow(720 / Math.max(180, minDim), 0.38);
  }

  // ============================================================================
  // STYLE 1: WOODBLOCK — Carved Landscape Ridges, Bokashi Mist & Laid Washi
  // ============================================================================
  function renderWoodblock(ctx, width, height, palette, rng, seedInt) {
    const { p0, p1, p2, p3, accent, calmMid, meanL, isLowContrast } = palette;
    const aspect = width / height;
    const minDim = Math.min(width, height);
    const isPortrait = aspect < 0.88;

    // Mood polarity: daylight paper sky, warm atmospheric mist, or twilight dusk.
    const moodRoll = rng.next();
    let mood;
    if (meanL > 0.65) {
      mood = moodRoll < 0.72 ? 'daylight' : 'mist';
    } else if (meanL < 0.32) {
      mood = moodRoll < 0.42 ? 'twilight' : moodRoll < 0.78 ? 'daylight' : 'mist';
    } else {
      mood = moodRoll < 0.46 ? 'daylight' : moodRoll < 0.76 ? 'mist' : 'twilight';
    }

    // Four genuinely distinct sculptural landscape archetypes.
    const archetype = rng.pick(['peak', 'headlands', 'terraces', 'pass']);
    // Bias water toward headlands (always) and occasionally peak, keeping terraces & pass purely terrestrial.
    const hasWater = archetype === 'headlands' || (archetype === 'peak' && rng.chance(0.42));
    const waterLine = archetype === 'headlands'
      ? rng.range(isPortrait ? 0.64 : 0.58, isPortrait ? 0.72 : 0.66)
      : hasWater
      ? rng.range(isPortrait ? 0.70 : 0.65, isPortrait ? 0.78 : 0.73)
      : 1.06;

    let skyTop, skyMid, skyLow, mistCol, sunCol;
    if (mood === 'daylight') {
      skyTop = rng.chance(0.55) ? calmMid : p2;
      skyMid = mixLabObj(skyTop, p3, 0.56);
      skyLow = p3;
      mistCol = p3;
      sunCol = rng.chance(0.45) ? mixLabObj(p3, accent, 0.36) : p3;
    } else if (mood === 'twilight') {
      skyTop = p0;
      skyMid = p1;
      skyLow = rng.chance(0.58) ? p2 : accent;
      mistCol = mixLabObj(p2, p3, 0.58);
      sunCol = p3;
    } else {
      skyTop = p3;
      skyMid = mixLabObj(p3, p2, 0.55);
      skyLow = accent;
      mistCol = p3;
      sunCol = p3;
    }

    // Celestial treatment: crisp paper disc, veiled glow behind ridge, or twilight horizon bar.
    const celMode = rng.pick(['disc', 'disc', 'glow', 'band']);
    const slopeDir = rng.sign();
    const peakCenter = slopeDir > 0 ? rng.range(0.54, 0.74) : rng.range(0.26, 0.46);
    // Position celestial body in counter-balance to peak/main mass (classical composition!).
    const sunNx = archetype === 'peak'
      ? (peakCenter > 0.5 ? rng.range(0.18, 0.34) : rng.range(0.66, 0.82))
      : (rng.chance(0.5) ? rng.range(0.18, 0.36) : rng.range(0.64, 0.82));

    const horizonBase = isPortrait
      ? (archetype === 'terraces' ? rng.range(0.52, 0.60) : rng.range(0.47, 0.56))
      : (archetype === 'terraces' ? rng.range(0.49, 0.59) : rng.range(0.39, 0.49));

    const sunNy = celMode === 'disc'
      ? rng.range(isPortrait ? 0.16 : 0.17, Math.max(0.25, horizonBase - 0.11))
      : rng.range(horizonBase - 0.06, horizonBase + 0.03);
    const sunRad = rng.range(0.052, 0.095) * minDim * (isPortrait ? 0.88 : 1.0);
    const sunVeilY = sunNy + rng.range(-0.015, 0.042);
    const hasSunVeil = celMode === 'disc' && rng.chance(0.58);

    // Subtle horizontal baren-swept stratus cloud veils in the sky.
    const cloudCount = rng.int(2, 3);
    const clouds = [];
    for (let i = 0; i < cloudCount; i++) {
      clouds.push({
        y: rng.range(0.09, horizonBase - 0.05),
        invH: 1 / rng.range(0.026, 0.062),
        xCenter: rng.range(0.14, 0.86),
        invXSpan: 1 / rng.range(0.30, 0.68),
        amp: rng.range(0.14, 0.28),
        waveFreq: rng.range(2.0, 4.4),
        wavePhase: rng.range(0, Math.PI * 2),
        useLight: rng.chance(0.72)
      });
    }

    // 4 or 5 sculptural carved planes (fewer, bolder, calmer silhouettes than noisy hills!).
    const layerCount = archetype === 'terraces' ? 4 : rng.int(4, 5);

    const layerSpecs = [];
    // Gentler horizontal frequency on portrait screens so ridges sweep serenely instead of pinching.
    const freqAspect = isPortrait ? 0.68 : Math.pow(aspect, 0.34);

    for (let k = 0; k < layerCount; k++) {
      const t = k / (layerCount - 1); // 0 = farthest, 1 = foreground anchor
      const maxLandY = hasWater ? waterLine - 0.01 : (isPortrait ? 0.86 : 0.83);
      let baseY = horizonBase + Math.pow(t, 1.18) * (maxLandY - horizonBase);
      if (hasWater && k === layerCount - 1) {
        // Foreground headland framing one lower corner over the calm water.
        baseY = waterLine + rng.range(0.07, 0.13);
      }

      // Layer pigment: distinct atmospheric steps weaving p2, accent, p1, p0.
      let col;
      if (k === 0) {
        col = mood === 'twilight' ? mixLabObj(p1, p2, 0.45) : mixLabObj(p2, accent, rng.chance(0.5) ? 0.42 : 0.12);
      } else if (k === layerCount - 1) {
        col = p0;
      } else if (k === 1) {
        col = mixLabObj(accent, p1, 0.42);
      } else {
        const f = (t - 0.35) / 0.65;
        col = mixLabObj(p1, p0, clamp(f * 0.72, 0.15, 0.78));
      }

      // Build clean, sculptural 1D ridge profile (no repetitive bumpy sine waves!).
      const profile = new Float32Array(width);
      const side = (k % 2 === 0 ? 1 : -1) * slopeDir;
      const headlandReach = rng.range(0.52, 0.84);
      const gentleAmp = (isPortrait ? 0.032 : 0.044) * (1 - t * 0.25);
      const pA = rng.range(0, Math.PI * 2);
      const pB = rng.range(0, Math.PI * 2);
      const fA = rng.range(0.85, 1.55) * freqAspect;
      const fB = rng.range(1.9, 3.1) * freqAspect;
      const secondaryCenter = rng.range(0.15, 0.85);
      const secondarySpread = rng.range(0.16, 0.30);
      const secondaryH = rng.range(0.03, 0.068) * (isPortrait ? 0.78 : 1.0);
      const peakSpread = isPortrait ? rng.range(0.26, 0.36) : rng.range(0.17, 0.25);
      const peakHeight = rng.range(0.20, 0.28) * (isPortrait ? 0.84 : 1.0);
      const shoulderDir = rng.sign();
      const tilt = rng.range(0.06, 0.15) * side;

      for (let x = 0; x < width; x++) {
        const nx = x / width;
        let h = 0;

        if (archetype === 'peak') {
          if (k === 0) {
            // Iconic serene mountain mass with sweeping concave flanks (Mt. Fuji / Sierra silhouette).
            const d = (nx - peakCenter) / peakSpread;
            const d2 = d * d;
            // Broad concave base + poised summit dome (zero sharp cartoon spike).
            const mass = 1 / (1 + d2 * 1.45) * peakHeight;
            const dSh = (nx - (peakCenter + shoulderDir * peakSpread * 0.95)) / (peakSpread * 1.1);
            const shoulder = (1 / (1 + dSh * dSh * 1.8)) * peakHeight * 0.42;
            h -= Math.max(mass, shoulder) * 0.95 + Math.min(mass, shoulder) * 0.22;
          } else {
            // Quiet, long sweeping foothills below the iconic peak.
            const d2 = (nx - secondaryCenter) / secondarySpread;
            h += (nx - 0.5) * tilt * 0.65 - Math.exp(-d2 * d2) * secondaryH * (k === layerCount - 1 ? 0.75 : 1.0);
          }
        } else if (archetype === 'headlands') {
          // Interlocking long tapered coastal promontories meeting a flat misty bay.
          const edgeDist = side > 0 ? nx : (1 - nx);
          const prom = smootherstep(headlandReach, 0.0, edgeDist);
          const bluff = Math.pow(prom, 1.25) * (0.125 - t * 0.018) * (isPortrait ? 0.82 : 1.0);
          h -= bluff;
          if (k === layerCount - 1) {
            // Low sweeping foreground spit framing one corner over the water.
            const fore = smootherstep(0.62, 0.0, edgeDist);
            h = (1 - fore) * 0.16 - fore * 0.055;
          }
        } else if (archetype === 'terraces') {
          // Serene Monet/Constable rolling hillside diagonals with calm open sky.
          const slope = (nx - 0.5) * (0.16 * slopeDir * (k % 2 === 0 ? 1 : -0.62));
          const swell = Math.sin(nx * Math.PI * (0.85 + k * 0.18) + pA) * 0.032;
          h += slope - swell;
        } else {
          // Cradled valley pass: bold framing left/right slopes opening onto a glowing distant pass.
          const passX = 0.5 + slopeDir * 0.08 + (k - 1.5) * 0.035 * slopeDir;
          const d = Math.abs(nx - passX);
          const wall = smootherstep(0.06, 0.56, d) * (0.095 + t * 0.075) * (isPortrait ? 0.82 : 1.0);
          h -= wall;
          if (k === 0) {
            // Subtle distant ridge glimpsed inside the valley pass.
            const dFar = (nx - passX) / 0.22;
            h -= Math.exp(-dFar * dFar) * 0.055;
          }
        }

        // Gentle organic hand-carved contour (low amplitude so silhouettes feel monumental, not wavy).
        const organic = Math.sin(nx * Math.PI * 2 * fA + pA) * 0.62
          + Math.sin(nx * Math.PI * 2 * fB + pB) * 0.28
          + Math.sin(nx * Math.PI * 2 * (fB * 1.85) + pA * 1.3) * 0.10;
        const ampMul = (archetype === 'peak' && k === 0) ? 0.28 : (archetype === 'terraces' ? 0.52 : 0.72);
        h += organic * gentleAmp * ampMul;

        let py = (baseY + h) * height;
        if (hasWater && k < layerCount - 1) {
          const waterPx = waterLine * height;
          if (py > waterPx) py = waterPx + (py - waterPx) * 0.03;
        }
        profile[x] = py;
      }

      // Authentic bokashi fade: distant blocks lift into valley mist, foreground stays rich & grounded.
      const bokashiFade = (1 - t) * 0.60 + 0.16;
      const bokashiSpan = Math.max(28, height * (0.12 + (1 - t) * 0.10));
      const grainPhase = rng.range(0, Math.PI * 2);
      const grainKnotY = rng.range(0, 256);

      layerSpecs.push({
        profile,
        L: col.L, a: col.a, b_: col.b_,
        bokashiFade,
        invBokashiSpan: 1 / bokashiSpan,
        grainPhase,
        grainKnotY,
        crestInk: (isLowContrast ? 0.044 : 0.034) * (0.65 + t * 0.55)
      });
    }

    const paperTile = createPaperTile(seedInt + 101, 'washi');
    const tileStep = tileStepFor(width, height);
    const ditherSeed = (seedInt ^ 0x9e3779b9) | 0;
    const sunX = sunNx * width;
    const sunY = sunNy * height;
    const invSunRad = 1 / Math.max(1, sunRad);
    const invGlowRad = 1 / (Math.max(width, height) * rng.range(0.30, 0.48));
    const waterPx = waterLine * height;
    const invWaterSpan = 1 / Math.max(1, height - waterPx);
    const grainStrength = isLowContrast ? 0.022 : 0.026;
    const chainPeriod = Math.max(52, Math.round(minDim * 0.095));
    const invCrestSpan = 1 / Math.max(3.0, minDim * 0.0068);
    const invWidth = 1 / width;
    const invHeight = 1 / height;

    // Precompute horizontal woodgrain bow curve per column (O(W) once!) so cedar grain
    // runs naturally horizontally across the block instead of echoing ridge bumps!
    const cedarBow = new Float32Array(width);
    const bowFreq = rng.range(1.6, 3.2) * Math.PI * 2;
    const bowPhase = rng.range(0, Math.PI * 2);
    for (let x = 0; x < width; x++) {
      cedarBow[x] = Math.sin(x * invWidth * bowFreq + bowPhase) * 9.5;
    }

    const stripH = stripHeightFor(width, height);
    const imgData = ctx.createImageData(width, stripH);
    const data = imgData.data;

    const waterDeepL = p0.L * 0.42 + p1.L * 0.58;
    const waterDeepA = p0.a * 0.42 + p1.a * 0.58;
    const waterDeepB = p0.b_ * 0.42 + p1.b_ * 0.58;

    for (let y0 = 0; y0 < height; y0 += stripH) {
      const rows = Math.min(stripH, height - y0);
      for (let ry = 0; ry < rows; ry++) {
        const y = y0 + ry;
        const ny = y * invHeight;
        const rowOff = ry * width * 4;

        // Sky base color for this row (smooth 3-stop OKLab bokashi gradation).
        const skyT = clamp(ny / Math.max(0.24, horizonBase + 0.14), 0, 1);
        let skyL, skyA, skyB;
        if (skyT < 0.5) {
          const u = smoothstep(0, 0.5, skyT);
          skyL = skyTop.L + (skyMid.L - skyTop.L) * u;
          skyA = skyTop.a + (skyMid.a - skyTop.a) * u;
          skyB = skyTop.b_ + (skyMid.b_ - skyTop.b_) * u;
        } else {
          const u = smoothstep(0.5, 1, skyT);
          skyL = skyMid.L + (skyLow.L - skyMid.L) * u;
          skyA = skyMid.a + (skyLow.a - skyMid.a) * u;
          skyB = skyMid.b_ + (skyLow.b_ - skyMid.b_) * u;
        }

        const ty1 = (y * tileStep) & TILE_MASK;
        const ty2 = (y * tileStep * 0.37 + 41) & TILE_MASK;
        const rowTy1 = ty1 << TILE_SHIFT;
        const rowTy2 = ty2 << TILE_SHIFT;
        const dySun = y - sunY;
        const dySun2 = dySun * dySun;
        const vy = (ny - 0.5) * 2;
        const vy2 = vy * vy;

        const inWaterZone = hasWater && y >= waterPx;
        const waterDepth = inWaterZone ? clamp((y - waterPx) * invWaterSpan, 0, 1) : 0;
        const wFade = inWaterZone ? Math.sqrt(waterDepth) * 0.72 + waterDepth * 0.28 : 0;

        // Precompute sky cloud vertical factors for this row (skip far clouds!).
        let activeCloudMask = 0;
        if (!inWaterZone) {
          for (let c = 0; c < cloudCount; c++) {
            const dyApprox = Math.abs(ny - clouds[c].y) * clouds[c].invH;
            if (dyApprox < 2.6) activeCloudMask |= (1 << c);
          }
        }

        const bandDist = ny - (horizonBase - 0.03);
        const bandVal = celMode === 'band' ? fastExpNeg((bandDist * bandDist) * 165) * 0.46 : 0;
        const sunVeilVal = hasSunVeil ? fastExpNeg(((ny - sunVeilY) ** 2) * 1850) * 0.62 : 0;

        for (let x = 0; x < width; x++) {
          const nx = x * invWidth;
          const tx1 = (x * tileStep) & TILE_MASK;
          const tx2 = (x * tileStep * 0.37 + ty2 * 0.29) & TILE_MASK;
          const paper = paperTile[rowTy1 | tx1] * 0.68 + paperTile[rowTy2 | tx2] * 0.32;

          // Subtle vertical washi chain line.
          const chainMod = (x + 19) % chainPeriod;
          const chainDist = Math.abs(chainMod - chainPeriod * 0.5);
          const chain = chainDist < 1.2 ? -0.0055 * (1 - chainDist * 0.833) : 0;

          // Subtle dry-ink fiber bite along hand-carved ridge silhouettes.
          const edgeJitter = paper * 1.4;

          let hit = -1;
          let edgeAlpha = 1;
          for (let k = layerCount - 1; k >= 0; k--) {
            if (inWaterZone && k < layerCount - 1) continue;
            const ridgeY = layerSpecs[k].profile[x] + edgeJitter;
            if (y >= ridgeY - 1.15) {
              hit = k;
              if (y < ridgeY + 1.15) {
                const et = (y - (ridgeY - 1.15)) * (1 / 2.3);
                edgeAlpha = et * et * (3 - 2 * et);
              }
              break;
            }
          }

          let L = skyL, a = skyA, b = skyB;
          if (hit === -1 || edgeAlpha < 1) {
            if (inWaterZone) {
              // Serene woodblock water plane with fine horizontal carved ripples & light shimmer.
              const blend = 0.24 + wFade * 0.66;
              L = skyLow.L + (waterDeepL - skyLow.L) * blend;
              a = skyLow.a + (waterDeepA - skyLow.a) * blend;
              b = skyLow.b_ + (waterDeepB - skyLow.b_) * blend;

              const ripPhase = waterDepth * (22 + waterDepth * 38) * Math.PI + Math.sin(nx * 11 + waterDepth * 5) * 0.85;
              const rip = Math.sin(ripPhase);
              const dxCol = (nx - sunNx) / (0.055 + waterDepth * 0.17);
              const shimmer = fastExpNeg(dxCol * dxCol) * smoothstep(0.18, 0.88, rip) * (1 - waterDepth * 0.42) * 0.44;
              L += (sunCol.L - L) * shimmer + rip * 0.0075 * (1 - waterDepth * 0.3);
              a += (sunCol.a - a) * shimmer;
              b += (sunCol.b_ - b) * shimmer;
            } else {
              if (celMode === 'disc') {
                const dxSun = x - sunX;
                const dist = Math.sqrt(dxSun * dxSun + dySun2);
                const halo = fastExpNeg(dist * invGlowRad * 2.2) * 0.36;
                L += (sunCol.L - L) * halo;
                a += (sunCol.a - a) * halo;
                b += (sunCol.b_ - b) * halo;

                const discDist = dist + paper * 1.3;
                if (discDist < sunRad + 2.2) {
                  let discMask = 1 - smoothstep(sunRad - 1.4, sunRad + 1.6, discDist);
                  if (sunVeilVal > 0.01) discMask *= (1 - sunVeilVal);
                  const dL = sunCol.L + (1 - clamp(dist * invSunRad, 0, 1)) * 0.014;
                  L += (dL - L) * discMask;
                  a += (sunCol.a - a) * discMask;
                  b += (sunCol.b_ - b) * discMask;
                }
              } else if (celMode === 'glow') {
                const dxSun = x - sunX;
                const dist = Math.sqrt(dxSun * dxSun + dySun2);
                const halo = fastExpNeg(dist * invGlowRad * 1.75) * 0.56;
                L += (sunCol.L - L) * halo;
                a += (sunCol.a - a) * halo;
                b += (sunCol.b_ - b) * halo;
              } else if (bandVal > 0.005) {
                L += (sunCol.L - L) * bandVal;
                a += (sunCol.a - a) * bandVal;
                b += (sunCol.b_ - b) * bandVal;
              }

              // Soft horizontal baren cloud stratus veils.
              if (activeCloudMask) {
                for (let c = 0; c < cloudCount; c++) {
                  if (!(activeCloudMask & (1 << c))) continue;
                  const cl = clouds[c];
                  const dyC = (ny - cl.y - Math.sin(nx * cl.waveFreq + cl.wavePhase) * 0.007) * cl.invH;
                  const dxC = (nx - cl.xCenter) * cl.invXSpan;
                  const env = fastExpNeg(dyC * dyC + dxC * dxC * 1.5);
                  if (env > 0.015) {
                    const tgt = cl.useLight ? mistCol : skyTop;
                    const w = env * cl.amp;
                    L += (tgt.L - L) * w;
                    a += (tgt.a - a) * w;
                    b += (tgt.b_ - b) * w;
                  }
                }
              }
            }
          }

          if (hit >= 0) {
            const lay = layerSpecs[hit];
            const depthPx = y > lay.profile[x] ? (y - lay.profile[x]) : 0;
            const depthNorm = depthPx * lay.invBokashiSpan;
            const dnClamped = depthNorm >= 1 ? 1 : depthNorm;
            // Smooth bokashi hand-wipe fade (approximates pow(d, 0.85) with zero Math.pow!).
            const fade = (dnClamped * 0.72 + Math.sqrt(dnClamped) * 0.28) * lay.bokashiFade;
            let rL = lay.L + (mistCol.L - lay.L) * fade;
            let rA = lay.a + (mistCol.a - lay.a) * fade;
            let rB = lay.b_ + (mistCol.b_ - lay.b_) * fade;

            // Subtle subtractive ink pooling right along the carved woodblock crest.
            const crestPool = fastExpNeg(depthPx * invCrestSpan);
            rL -= crestPool * lay.crestInk;

            // Natural horizontal cedar woodgrain (gently bowed, NEVER echoing ridge contour bumps!).
            const wy = ((y * 0.52 + cedarBow[x] + lay.grainKnotY) * tileStep) & TILE_MASK;
            const wx = (x * tileStep * 0.11 + lay.grainPhase * 17) & TILE_MASK;
            const cedar = paperTile[(wy << TILE_SHIFT) | wx];
            rL += cedar * (0.016 + (1 - fade) * 0.009);

            if (edgeAlpha < 1) {
              let bgL = L, bgA = a, bgB = b;
              if (hit > 0 && !inWaterZone) {
                const prev = layerSpecs[hit - 1];
                if (y >= prev.profile[x]) {
                  const pDn = Math.min(1, (y - prev.profile[x]) * prev.invBokashiSpan);
                  const pFade = (pDn * 0.72 + Math.sqrt(pDn) * 0.28) * prev.bokashiFade;
                  bgL = prev.L + (mistCol.L - prev.L) * pFade;
                  bgA = prev.a + (mistCol.a - prev.a) * pFade;
                  bgB = prev.b_ + (mistCol.b_ - prev.b_) * pFade;
                }
              }
              L = bgL + (rL - bgL) * edgeAlpha;
              a = bgA + (rA - bgA) * edgeAlpha;
              b = bgB + (rB - bgB) * edgeAlpha;
            } else {
              L = rL; a = rA; b = rB;
            }
          }

          const vx = (nx - 0.5) * 2;
          const vig = (vx * vx + vy2) * 0.010;
          L = clamp(L + paper * grainStrength + chain - vig, 0.02, 0.99);

          // Inlined OKLab -> sRGB LUT + triangular dither for 4K speed.
          const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
          const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
          const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
          const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
          const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
          const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
          const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

          let h = Math.imul(x + 17, 374761393) ^ Math.imul(y + 31, 668265263) ^ ditherSeed;
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          const d = ((((h >>> 16) & 255) - ((h >>> 8) & 255)) * (0.55 / 255));

          const rr = LIN_TO_SRGB[rLin <= 0 ? 0 : rLin >= 1 ? LIN_LUT_MAX : (rLin * LIN_LUT_MAX) | 0] + d;
          const gg = LIN_TO_SRGB[gLin <= 0 ? 0 : gLin >= 1 ? LIN_LUT_MAX : (gLin * LIN_LUT_MAX) | 0] + d;
          const bb = LIN_TO_SRGB[bLin <= 0 ? 0 : bLin >= 1 ? LIN_LUT_MAX : (bLin * LIN_LUT_MAX) | 0] + d;

          const off = rowOff + (x << 2);
          data[off] = rr < 0 ? 0 : rr > 255 ? 255 : (rr + 0.5) | 0;
          data[off + 1] = gg < 0 ? 0 : gg > 255 ? 255 : (gg + 0.5) | 0;
          data[off + 2] = bb < 0 ? 0 : bb > 255 ? 255 : (bb + 0.5) | 0;
          data[off + 3] = 255;
        }
      }
      ctx.putImageData(imgData, 0, y0);
    }
  }

  // ============================================================================
  // STYLE 2: LIGHT VEIL — Gallery Sunbeams, Turner Horizons & Brushed Pigment Fields
  // ============================================================================
  function renderVeil(ctx, width, height, palette, rng, seedInt) {
    const { p0, p1, p2, p3, accent, calmMid, meanL, isLowContrast } = palette;
    const aspect = width / height;
    const minDim = Math.min(width, height);
    const isPortrait = aspect < 0.88;

    // Three museum-grade light & soak-stain compositions (no blurry blobs!).
    const archetype = rng.pick(['sunbeam', 'horizon', 'monolith']);
    const lightGround = meanL > 0.62 ? rng.chance(0.72) : meanL < 0.34 ? rng.chance(0.32) : rng.chance(0.52);

    // Compact smooth painterly wash/brush field grid (~90K samples, ~10 ms).
    const gridShort = Math.min(220, Math.max(96, Math.round(minDim * 0.25)));
    const gw = aspect >= 1 ? Math.min(340, Math.round(gridShort * aspect)) : gridShort;
    const gh = aspect >= 1 ? gridShort : Math.min(340, Math.round(gridShort / aspect));
    const fieldA = new Float32Array(gw * gh);
    const fieldB = new Float32Array(gw * gh);

    // Broad horizontal brush-pass texture + organic soak-stain clouding.
    const fScaleX = (aspect >= 1 ? aspect : 1) * rng.range(1.5, 2.3);
    const fScaleY = (aspect >= 1 ? 1 : 1 / aspect) * rng.range(1.9, 3.0);
    const offX1 = rng.range(0, 32), offY1 = rng.range(0, 32);
    const offX2 = rng.range(0, 32), offY2 = rng.range(0, 32);

    for (let gy = 0; gy < gh; gy++) {
      const ny = gy / (gh - 1);
      for (let gx = 0; gx < gw; gx++) {
        const nx = gx / (gw - 1);
        const u1 = nx * fScaleX + offX1;
        const v1 = ny * fScaleY + offY1;
        const n1 = periodicValueNoise(u1, v1, 64, 64, seedInt + 17) - 0.5;
        const n2 = periodicValueNoise(u1 * 2.2 + n1 * 0.7, v1 * 2.2 - n1 * 0.6, 64, 64, seedInt + 53) - 0.5;
        const n3 = periodicValueNoise(u1 * 5.0, v1 * 5.0, 64, 64, seedInt + 89) - 0.5;
        fieldA[gy * gw + gx] = n1 * 0.54 + n2 * 0.30 + n3 * 0.16;

        // Horizontal painterly brush sweep (wider horizontally than vertically).
        const u2 = nx * fScaleX * 0.65 + offX2;
        const v2 = ny * fScaleY * 3.2 + offY2;
        const m1 = periodicValueNoise(u2, v2, 64, 64, seedInt + 131) - 0.5;
        const m2 = periodicValueNoise(u2 * 2.6, v2 * 2.4 + m1 * 0.5, 64, 64, seedInt + 179) - 0.5;
        fieldB[gy * gw + gx] = m1 * 0.62 + m2 * 0.38;
      }
    }

    const flipX = rng.sign();

    // Archetype 1: Gallery Sunbeam (Hopper / Vermeer raking window light on textured plaster wall).
    const beamAngle = (isPortrait ? rng.range(0.38, 0.64) : rng.range(0.30, 0.56)) * flipX;
    const cosB = Math.cos(beamAngle), sinB = Math.sin(beamAngle);
    const beamCenter = rng.range(-0.18, 0.16);
    const beamHalfW = rng.range(0.20, 0.34);
    const beamEdgeSoft = rng.range(0.032, 0.072); // crisp-yet-natural architectural penumbra!
    const hasMullion = rng.chance(0.58);
    const mullionPos = beamCenter + rng.range(-0.08, 0.08);
    const mullionHalfW = rng.range(0.016, 0.032);
    const beamTopCut = rng.range(-0.52, -0.22); // slanted window-frame shadow top edge!
    const topAngle = beamAngle + rng.range(0.35, 0.65) * -flipX;
    const cosT = Math.cos(topAngle), sinT = Math.sin(topAngle);
    const useCutCorner = rng.chance(0.55);

    // Archetype 2: Turner Horizon Wash (atmospheric sea-and-sky veil with glowing misty seam).
    const horY = rng.chance(0.55) ? rng.range(0.54, 0.66) : rng.range(0.34, 0.45);
    const horTilt = rng.range(-0.025, 0.025);
    const horSoft = rng.range(0.055, 0.11);
    const hazeX = rng.range(0.24, 0.76);
    const hazeSpreadX = rng.range(0.26, 0.44);
    const hazeSpreadY = rng.range(0.10, 0.18);
    const hasVeilBand = rng.chance(0.62);
    const veilBandY = horY > 0.5 ? rng.range(0.14, 0.34) : rng.range(0.68, 0.84);

    // Archetype 3: Pressed Pigment Fields (Rothko / Frankenthaler — 2 distinct monumental fields!).
    // Guarantee ALL 4 pigments have distinct, non-colliding roles!
    const monoMarginX = isPortrait ? rng.range(0.075, 0.115) : rng.range(0.065, 0.105);
    const monoMarginY = isPortrait ? rng.range(0.065, 0.095) : rng.range(0.075, 0.11);
    const monoSplit = rng.chance(0.55) ? rng.range(0.54, 0.65) : rng.range(0.36, 0.46);
    const monoGap = rng.range(0.024, 0.044);
    const monoTilt = rng.range(-0.018, 0.018);

    // Distinct non-colliding pigment assignments for monolith (all 4 pigments visible!).
    let monoGround, monoTop, monoBot, monoSeam;
    if (lightGround) {
      monoGround = p3;
      monoTop = rng.chance(0.5) ? accent : calmMid;
      monoBot = p0;
      monoSeam = monoTop === accent ? calmMid : accent;
    } else {
      monoGround = p0;
      monoTop = p2;
      monoBot = p1;
      monoSeam = p3;
    }

    const paperTile = createPaperTile(seedInt + 203, 'linen');
    const tileStep = tileStepFor(width, height);
    const ditherSeed = (seedInt ^ 0x7f4a7c15) | 0;
    const grainAmp = isLowContrast ? 0.024 : 0.028;
    const subDip = isLowContrast ? 0.036 : 0.028;
    const invWidth = 1 / width;
    const invHeight = 1 / height;
    const invMinDim = 1 / minDim;

    const stripH = stripHeightFor(width, height);
    const imgData = ctx.createImageData(width, stripH);
    const data = imgData.data;

    for (let y0 = 0; y0 < height; y0 += stripH) {
      const rows = Math.min(stripH, height - y0);
      for (let ry = 0; ry < rows; ry++) {
        const y = y0 + ry;
        const ny = y * invHeight;
        const cy = (y - height * 0.5) * invMinDim;
        const vy = (ny - 0.5) * 2;
        const vy2 = vy * vy;
        const rowOff = ry * width * 4;

        const gyf = ny * (gh - 1);
        const gy0 = gyf | 0;
        const gy1 = gy0 + 1 < gh ? gy0 + 1 : gy0;
        const wy = gyf - gy0;
        const gRow0 = gy0 * gw;
        const gRow1 = gy1 * gw;

        const ty1 = (y * tileStep) & TILE_MASK;
        const ty2 = (y * tileStep * 0.41 + 67) & TILE_MASK;
        const rowTy1 = ty1 << TILE_SHIFT;
        const rowTy2 = ty2 << TILE_SHIFT;

        for (let x = 0; x < width; x++) {
          const nx = x * invWidth;
          const cx = (x - width * 0.5) * invMinDim;

          // Bilinear sample smooth wash cloud (fa) and horizontal brush sweep (fb).
          const gxf = nx * (gw - 1);
          const gx0 = gxf | 0;
          const gx1 = gx0 + 1 < gw ? gx0 + 1 : gx0;
          const wx = gxf - gx0;

          const i00 = gRow0 + gx0, i10 = gRow0 + gx1, i01 = gRow1 + gx0, i11 = gRow1 + gx1;
          const fa = (fieldA[i00] + (fieldA[i10] - fieldA[i00]) * wx) * (1 - wy)
            + (fieldA[i01] + (fieldA[i11] - fieldA[i01]) * wx) * wy;
          const fb = (fieldB[i00] + (fieldB[i10] - fieldB[i00]) * wx) * (1 - wy)
            + (fieldB[i01] + (fieldB[i11] - fieldB[i01]) * wx) * wy;

          const tx1 = (x * tileStep) & TILE_MASK;
          const tx2 = (x * tileStep * 0.41 + ty2 * 0.31) & TILE_MASK;
          const tooth = paperTile[rowTy1 | tx1] * 0.62 + paperTile[rowTy2 | tx2] * 0.38;

          let L, a, b;

          if (archetype === 'sunbeam') {
            // Frescoed gallery wall blending p0 -> p1 -> calmMid/accent with tactile brushwork.
            const wallT = clamp(ny * 0.66 + (flipX > 0 ? nx : 1 - nx) * 0.34 + fa * 0.24 + fb * 0.14, 0, 1);
            const t1 = smoothstep(0.0, 0.58, wallT);
            const t2 = smoothstep(0.42, 1.0, wallT);
            const wallAccent = lightGround ? calmMid : accent;
            L = p0.L + (p1.L - p0.L) * t1 + (wallAccent.L - p1.L) * t2 * 0.78;
            a = p0.a + (p1.a - p0.a) * t1 + (wallAccent.a - p1.a) * t2 * 0.78;
            b = p0.b_ + (p1.b_ - p0.b_) * t1 + (wallAccent.b_ - p1.b_) * t2 * 0.78;

            // Architectural diagonal window-light beam (crisp penumbra + subtle linen relief!).
            const uRot = cx * cosB - cy * sinB + fa * 0.018;
            const vRot = cx * sinB + cy * cosB;
            const dSide = Math.abs(uRot - beamCenter);
            const softLocal = beamEdgeSoft * (0.75 + smoothstep(-0.5, 0.7, vRot) * 0.85);
            let beam = 1 - smootherstep(beamHalfW - softLocal * 0.35, beamHalfW + softLocal, dSide);

            // Optional architectural upper shadow edge (sunlight slanting through a tall gallery window).
            if (useCutCorner) {
              const tCut = cx * sinT + cy * cosT + fa * 0.015;
              const cutMask = smootherstep(beamTopCut - softLocal * 0.9, beamTopCut + softLocal * 0.9, tCut);
              beam *= cutMask;
            }

            // Optional soft mullion bar splitting the beam into twin panes of light.
            if (hasMullion) {
              const dMul = Math.abs(uRot - mullionPos);
              const mulShadow = smootherstep(mullionHalfW * 0.5, mullionHalfW + softLocal * 0.45, dMul);
              beam *= (0.28 + 0.72 * mulShadow);
            }

            // Natural atmospheric light falloff along the travel direction of the beam.
            const travel = smoothstep(0.95, -0.65, vRot + fb * 0.15);
            beam *= (0.42 + 0.58 * travel);

            // Raking light reveals warm mid-penumbra glaze (p2/accent) and bright sunlit plaster (p3).
            const penumbra = beam * (1 - beam);
            const beamGran = clamp(beam + penumbra * (tooth * 0.38 + fb * 0.20), 0, 1);
            const core = beamGran * beamGran * (0.45 + 0.55 * beamGran);
            const halo = Math.sqrt(beamGran) * (1 - core);
            L = L + (p2.L - L) * halo * 0.58 + (p3.L - L) * core * 0.88;
            a = a + (p2.a - a) * halo * 0.58 + (p3.a - a) * core * 0.88;
            b = b + (p2.b_ - b) * halo * 0.58 + (p3.b_ - b) * core * 0.88;
            // Subtle sunlit raking relief on the woven linen tooth inside the beam.
            L += tooth * core * 0.014;
          } else if (archetype === 'horizon') {
            // Turner / Sugimoto atmospheric veil: luminous horizon dividing two rich translucent washes.
            const yH = horY + (nx - 0.5) * horTilt + fa * 0.055 + fb * 0.022;
            const below = smootherstep(yH - horSoft, yH + horSoft, ny + tooth * 0.012);

            // Upper atmospheric sky wash (drifts softly from p2/calmMid toward luminous p3 near horizon).
            const skyGrad = clamp(ny / Math.max(0.2, yH) + fa * 0.22 + fb * 0.16, 0, 1);
            const upperTop = lightGround ? calmMid : p1;
            let uL = upperTop.L + (p2.L - upperTop.L) * smoothstep(0, 0.65, skyGrad)
              + (p3.L - p2.L) * smoothstep(0.52, 1, skyGrad) * 0.82;
            let uA = upperTop.a + (p2.a - upperTop.a) * smoothstep(0, 0.65, skyGrad)
              + (p3.a - p2.a) * smoothstep(0.52, 1, skyGrad) * 0.82;
            let uB = upperTop.b_ + (p2.b_ - upperTop.b_) * smoothstep(0, 0.65, skyGrad)
              + (p3.b_ - p2.b_) * smoothstep(0.52, 1, skyGrad) * 0.82;

            // Lower grounded wash (deep translucent p1 -> p0 with gentle accent reflection near horizon).
            const lowGrad = clamp((ny - yH) / Math.max(0.2, 1 - yH) - fa * 0.20 + fb * 0.15, 0, 1);
            let dL = accent.L + (p1.L - accent.L) * smoothstep(0, 0.45, lowGrad)
              + (p0.L - p1.L) * smoothstep(0.35, 1, lowGrad) * 0.88;
            let dA = accent.a + (p1.a - accent.a) * smoothstep(0, 0.45, lowGrad)
              + (p0.a - p1.a) * smoothstep(0.35, 1, lowGrad) * 0.88;
            let dB = accent.b_ + (p1.b_ - accent.b_) * smoothstep(0, 0.45, lowGrad)
              + (p0.b_ - p1.b_) * smoothstep(0.35, 1, lowGrad) * 0.88;

            // Combine upper and lower washes with fine mineral granulation at the misty seam.
            const seam = below * (1 - below);
            const blend = clamp(below + seam * (tooth * 0.45 + fa * 0.30), 0, 1);
            L = uL + (dL - uL) * blend - subDip * 0.65 * seam;
            a = uA + (dA - uA) * blend;
            b = uB + (dB - uB) * blend;

            // Whispered Turner atmospheric light bloom resting asymmetrically along the horizon.
            const hx = (nx - hazeX) / hazeSpreadX;
            const hy = (ny - (yH - 0.02)) / hazeSpreadY;
            const haze = fastExpNeg((hx * hx + hy * hy) * 1.45) * (0.48 + fb * 0.18);
            L += (p3.L - L) * haze;
            a += (p3.a - a) * haze;
            b += (p3.b_ - b) * haze;

            // Optional floating translucent horizontal mist/cloud veil in the larger zone.
            if (hasVeilBand) {
              const vbDist = (ny - veilBandY + fa * 0.035) / 0.075;
              const vb = fastExpNeg(vbDist * vbDist * 1.3) * (0.28 + fb * 0.20);
              const vbCol = horY > 0.5 ? accent : p2;
              L += (vbCol.L - L) * vb;
              a += (vbCol.a - a) * vb;
              b += (vbCol.b_ - b) * vb;
            }
          } else {
            // Pressed Pigment Fields (Rothko / Wet-Rag Monoprint):
            // Two asymmetric, deeply atmospheric painterly fields softly breathing into rag paper.
            L = monoGround.L + (monoSeam.L - monoGround.L) * (0.12 + fb * 0.16 + fa * 0.10);
            a = monoGround.a + (monoSeam.a - monoGround.a) * (0.12 + fb * 0.16 + fa * 0.10);
            b = monoGround.b_ + (monoSeam.b_ - monoGround.b_) * (0.12 + fb * 0.16 + fa * 0.10);

            // Organic hand-brushed edge distortion: macro brush sway + wet watercolor bloom + rag tooth.
            const edgeNoiseY = fa * 0.042 + fb * 0.022 + tooth * 0.018;
            const edgeNoiseX = fb * 0.030 + fa * 0.022 + tooth * 0.015;
            const yW = ny + (nx - 0.5) * monoTilt + edgeNoiseY;
            const xW = nx + edgeNoiseX;

            // Dual-stage Rothko border: soft outer under-glaze halo + tactile deckled core field
            // so edges breathe atmospherically instead of stopping like ruler-straight boxes!
            const xCore = smootherstep(monoMarginX - 0.032, monoMarginX + 0.042, xW)
              * smootherstep(1 - monoMarginX + 0.032, 1 - monoMarginX - 0.042, xW);
            const xHalo = smootherstep(monoMarginX - 0.068, monoMarginX + 0.028, xW)
              * smootherstep(1 - monoMarginX + 0.068, 1 - monoMarginX - 0.028, xW);

            const topCore = xCore
              * smootherstep(monoMarginY - 0.028, monoMarginY + 0.044, yW)
              * smootherstep(monoSplit + 0.032, monoSplit - 0.044, yW);
            const topHalo = xHalo
              * smootherstep(monoMarginY - 0.064, monoMarginY + 0.032, yW)
              * smootherstep(monoSplit + 0.056, monoSplit - 0.024, yW);

            const botCore = xCore
              * smootherstep(monoSplit + monoGap - 0.032, monoSplit + monoGap + 0.044, yW)
              * smootherstep(1 - monoMarginY + 0.030, 1 - monoMarginY - 0.042, yW);
            const botHalo = xHalo
              * smootherstep(monoSplit + monoGap - 0.056, monoSplit + monoGap + 0.026, yW)
              * smootherstep(1 - monoMarginY + 0.064, 1 - monoMarginY - 0.030, yW);

            // Soft under-glaze bleed radiating into the rag margin and horizontal seam.
            const seamDist = (yW - (monoSplit + monoGap * 0.5)) / (monoGap * 1.9);
            const seamGlow = fastExpNeg(seamDist * seamDist * 1.1) * xHalo * 0.62;
            const underBleed = clamp(Math.max(topHalo, botHalo) * 0.28 + seamGlow, 0, 0.78);
            L += (monoSeam.L - L) * underBleed;
            a += (monoSeam.a - a) * underBleed;
            b += (monoSeam.b_ - b) * underBleed;

            // Painterly internal depth & dry-brush granulation along borders.
            const topEdge = topCore * (1 - topCore);
            const botEdge = botCore * (1 - botCore);
            const mTop = clamp(topCore * (0.86 + fb * 0.24 + fa * 0.18) + topEdge * (tooth * 0.72 + fa * 0.35), 0, 1);
            const mBot = clamp(botCore * (0.88 - fb * 0.20 + fa * 0.16) + botEdge * (tooth * 0.72 - fa * 0.30), 0, 1);

            // Internal atmospheric luminosity gradient (gently glowing toward the central horizon seam).
            if (mTop > 0.001) {
              const topDepth = clamp((ny - monoMarginY) / Math.max(0.15, monoSplit - monoMarginY), 0, 1);
              const seamLift = topDepth * topDepth * 0.22;
              const tL = monoTop.L + (monoSeam.L - monoTop.L) * seamLift + fb * 0.026 + fa * 0.020 - topEdge * subDip * 1.1;
              const tA = monoTop.a + (monoSeam.a - monoTop.a) * seamLift;
              const tB = monoTop.b_ + (monoSeam.b_ - monoTop.b_) * seamLift;
              L = L + (tL - L) * mTop;
              a = a + (tA - a) * mTop;
              b = b + (tB - b) * mTop;
            }
            if (mBot > 0.001) {
              const botDepth = clamp((ny - (monoSplit + monoGap)) / Math.max(0.15, 1 - monoMarginY - monoSplit), 0, 1);
              const centerGlow = Math.sin(botDepth * Math.PI) * 0.018;
              const bL = monoBot.L + centerGlow - fb * 0.022 + fa * 0.018 - botEdge * subDip * 1.2;
              L = L + (bL - L) * mBot;
              a = a + (monoBot.a - a) * mBot;
              b = b + (monoBot.b_ - b) * mBot;
            }
          }

          const vx = (nx - 0.5) * 2;
          const vig = (vx * vx + vy2) * 0.012;
          L = clamp(L + tooth * grainAmp + fb * 0.009 - vig, 0.02, 0.99);

          // Inlined OKLab -> sRGB LUT + triangular dither.
          const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
          const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
          const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
          const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
          const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
          const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
          const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

          let h = Math.imul(x + 17, 374761393) ^ Math.imul(y + 31, 668265263) ^ ditherSeed;
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          const d = ((((h >>> 16) & 255) - ((h >>> 8) & 255)) * (0.55 / 255));

          const rr = LIN_TO_SRGB[rLin <= 0 ? 0 : rLin >= 1 ? LIN_LUT_MAX : (rLin * LIN_LUT_MAX) | 0] + d;
          const gg = LIN_TO_SRGB[gLin <= 0 ? 0 : gLin >= 1 ? LIN_LUT_MAX : (gLin * LIN_LUT_MAX) | 0] + d;
          const bb = LIN_TO_SRGB[bLin <= 0 ? 0 : bLin >= 1 ? LIN_LUT_MAX : (bLin * LIN_LUT_MAX) | 0] + d;

          const off = rowOff + (x << 2);
          data[off] = rr < 0 ? 0 : rr > 255 ? 255 : (rr + 0.5) | 0;
          data[off + 1] = gg < 0 ? 0 : gg > 255 ? 255 : (gg + 0.5) | 0;
          data[off + 2] = bb < 0 ? 0 : bb > 255 ? 255 : (bb + 0.5) | 0;
          data[off + 3] = 255;
        }
      }
      ctx.putImageData(imgData, 0, y0);
    }
  }

  // ============================================================================
  // STYLE 3: MARBLED — Florentine Combed Silk, Suminagashi Rings & Banded Stone
  // Uses exact analytical area-preserving inverse marbling evaluated on a smooth
  // high-resolution flow grid (~180K samples, ~20 ms) + full-res analytical AA!
  // ============================================================================
  function renderMarbled(ctx, width, height, palette, rng, seedInt) {
    const { p0, p1, p2, p3, accent, calmMid, isLowContrast } = palette;
    const aspect = width / height;
    const minDim = Math.min(width, height);
    const isPortrait = aspect < 0.88;

    const archetype = rng.pick(['combed', 'suminagashi', 'stone']);

    // Calligraphic asymmetric ribbon rhythm (strictly the 4 pigments):
    // Generous breathing ground bands interlaced with graceful fine & medium veins.
    const rhythm = rng.int(0, 2);
    let seqColors, seqWeights;
    if (rhythm === 0) {
      // Classic Florentine endpaper: generous parchment ground threaded by dark, mid, & fine jewel veins.
      seqColors = [p3, p2, p0, p3, accent, p1, p2, p0, accent, p2];
      seqWeights = [0.22, 0.11, 0.08, 0.06, 0.09, 0.13, 0.09, 0.06, 0.06, 0.10];
    } else if (rhythm === 1) {
      // Deep nocturnal stone / agate: velvety dark expanse laced with pale parchment & warm threads.
      seqColors = [p0, p1, p2, p3, accent, p0, p2, p1, p3, p1];
      seqWeights = [0.21, 0.13, 0.09, 0.09, 0.08, 0.11, 0.08, 0.10, 0.05, 0.06];
    } else {
      // Meditative Suminagashi: open pale water ribbons separated by crisp layered ink rings.
      seqColors = [p3, calmMid, p0, accent, p3, p1, p2, p0, p2, p3];
      seqWeights = [0.23, 0.10, 0.07, 0.08, 0.10, 0.11, 0.09, 0.05, 0.08, 0.09];
    }

    let wSum = 0;
    const wArr = seqWeights.map(w => {
      const nw = w * rng.range(0.84, 1.18);
      wSum += nw;
      return nw;
    });
    const stops = new Float32Array(wArr.length + 1);
    let acc = 0;
    for (let i = 0; i < wArr.length; i++) {
      stops[i] = acc;
      acc += wArr[i] / wSum;
    }
    stops[wArr.length] = 1.0;

    // 1024-entry periodic OKLab ribbon LUT with crisp wet-ink edges & subtle ox-gall shading.
    const LUT_N = 1024;
    const lutL = new Float32Array(LUT_N);
    const lutA = new Float32Array(LUT_N);
    const lutB = new Float32Array(LUT_N);
    const feather = 0.0055; // crisp artisanal wet-ink bleed (never blurry plastic!)
    const oxGall = isLowContrast ? 0.026 : 0.018;

    const segCount = seqColors.length;
    for (let i = 0; i < LUT_N; i++) {
      const s = i / LUT_N;
      let seg = 0;
      while (seg < segCount - 1 && s >= stops[seg + 1]) seg++;
      const s0 = stops[seg], s1 = stops[seg + 1];
      const segW = s1 - s0;
      const local = (s - s0) / segW;

      const cur = seqColors[seg];
      const prev = seqColors[(seg - 1 + segCount) % segCount];
      const next = seqColors[(seg + 1) % segCount];

      let L = cur.L, a = cur.a, b = cur.b_;
      const edgeFrac = Math.min(0.24, feather / segW);

      if (local < edgeFrac) {
        const t = smootherstep(0, edgeFrac, local) * 0.5 + 0.5;
        L = prev.L + (cur.L - prev.L) * t;
        a = prev.a + (cur.a - prev.a) * t;
        b = prev.b_ + (cur.b_ - prev.b_) * t;
      } else if (local > 1 - edgeFrac) {
        const t = smootherstep(1 - edgeFrac, 1, local) * 0.5;
        L = cur.L + (next.L - cur.L) * t;
        a = cur.a + (next.a - cur.a) * t;
        b = cur.b_ + (next.b_ - cur.b_) * t;
      }

      // Authentic ox-gall settling: delicate ink concentration near borders, airy silk sheen inside.
      const centerLift = Math.sin(local * Math.PI);
      L += (centerLift - 0.50) * oxGall;

      lutL[i] = L;
      lutA[i] = a;
      lutB[i] = b;
    }

    // Flow orientation tailored to portrait vs landscape.
    const baseAngle = isPortrait
      ? rng.range(-0.36, 0.36) + (rng.chance(0.4) ? Math.PI * 0.5 : 0)
      : rng.range(-0.48, 0.48);
    const cosA = Math.cos(baseAngle), sinA = Math.sin(baseAngle);

    // Precompute primary 1D comb LUT (coherent Venetian gelgit / nonpareil silk plumes!).
    // Keeping combed to ONE clean sweeping comb pass + gentle wave prevents choppy camo knots.
    const COMB_N = 2048;
    const comb1 = new Float32Array(COMB_N);

    const hasComb1 = archetype === 'combed' || (archetype === 'stone' && rng.chance(0.45));
    const comb1Freq = archetype === 'combed' ? rng.range(2.1, 3.4) : rng.range(1.4, 2.2);
    const comb1Amp = archetype === 'combed' ? rng.range(0.16, 0.27) : rng.range(0.08, 0.14);
    const comb1Sharp = rng.range(0.28, 0.48);
    const comb1Phase = rng.range(0, 1);

    for (let i = 0; i < COMB_N; i++) {
      const t = i / COMB_N;
      // Alternating gelgit tines pull ribbons into calm, graceful symmetric silk feathers.
      const d1a = Math.abs(((t + 0.25) % 1) - 0.5) * 2;
      const d1b = Math.abs(((t + 0.75) % 1) - 0.5) * 2;
      const p1a = comb1Sharp / (d1a + comb1Sharp) - comb1Sharp / (1 + comb1Sharp);
      const p1b = comb1Sharp / (d1b + comb1Sharp) - comb1Sharp / (1 + comb1Sharp);
      comb1[i] = (p1a - p1b) * comb1Amp;
    }

    // Slow Spanish wave & gentle water-current shears.
    const waveFreq = rng.range(1.2, 2.2);
    const waveAmp = archetype === 'combed'
      ? rng.range(0.08, 0.14)
      : archetype === 'suminagashi' ? rng.range(0.08, 0.15) : rng.range(0.12, 0.22);
    const wavePhase = rng.range(0, Math.PI * 2);
    const wave2Freq = rng.range(2.6, 4.2);
    const wave2Amp = archetype === 'combed' ? rng.range(0.015, 0.032) : rng.range(0.025, 0.055);
    const wave2Phase = rng.range(0, Math.PI * 2);

    const curlFx = rng.range(1.3, 2.2), curlFy = rng.range(1.3, 2.2);
    const curlP1 = rng.range(0, Math.PI * 2), curlP2 = rng.range(0, Math.PI * 2);
    const curlAmp = archetype === 'combed' ? rng.range(0.025, 0.055) : rng.range(0.045, 0.095);

    // Calm water eddies (localized swirling curls — kept restrained on combed silk!).
    const vortexCount = archetype === 'combed' ? rng.int(0, 1) : rng.int(2, 3);
    const vortices = [];
    for (let i = 0; i < vortexCount; i++) {
      vortices.push({
        x: rng.range(-0.54, 0.54),
        y: rng.range(-0.42, 0.42),
        invR2: 1 / (rng.range(0.28, 0.50) ** 2),
        strength: (archetype === 'combed' ? rng.range(0.35, 0.68) : rng.range(0.65, 1.45)) * rng.sign()
      });
    }

    // Broad fluid marbling ink drops.
    const dropCount = archetype === 'stone' ? rng.int(2, 3) : archetype === 'combed' ? 1 : rng.int(1, 2);
    const drops = [];
    for (let i = 0; i < dropCount; i++) {
      const rad = archetype === 'combed' ? rng.range(0.12, 0.20) : rng.range(0.15, 0.28);
      drops.push({
        x: rng.range(-0.54, 0.54),
        y: rng.range(-0.44, 0.44),
        r2: rad * rad
      });
    }

    // Suminagashi focal ring centers.
    const ring1x = rng.range(-0.32, 0.32), ring1y = rng.range(-0.28, 0.28);
    const ring2x = -ring1x * rng.range(0.55, 1.1) + rng.range(-0.16, 0.16);
    const ring2y = -ring1y * rng.range(0.55, 1.1) + rng.range(-0.16, 0.16);
    const ringMix = rng.range(0.32, 0.54);

    // Refined ribbon density (generous yet calligraphic, never choppy or coarse).
    const bandFreq = archetype === 'suminagashi'
      ? rng.range(1.65, 2.45)
      : archetype === 'combed'
      ? rng.range(1.05, 1.55)
      : rng.range(1.25, 1.85);
    const bandOffset = rng.range(0, 1);

    // Evaluate the C∞ smooth inverse marbling coordinate map (u, v) on a high-res flow grid.
    // At 4K (3840x2160), grid is 576x324 (~186K points, ~1.5 MB, ~18 ms!) -> 6x faster 4K!
    const gridShort = Math.min(324, Math.max(128, Math.round(minDim * 0.35)));
    const gw = aspect >= 1 ? Math.min(576, Math.round(gridShort * aspect)) : gridShort;
    const gh = aspect >= 1 ? gridShort : Math.min(576, Math.round(gridShort / aspect));
    const gridU = new Float32Array(gw * gh);
    const gridV = new Float32Array(gw * gh);

    const invMinDim = 1 / minDim;
    const halfW = width * 0.5, halfH = height * 0.5;

    for (let gy = 0; gy < gh; gy++) {
      const py = (gy / (gh - 1)) * height;
      const cy = (py - halfH) * invMinDim;
      const rowOffG = gy * gw;
      for (let gx = 0; gx < gw; gx++) {
        const px = (gx / (gw - 1)) * width;
        const cx = (px - halfW) * invMinDim;

        let u = cx * cosA - cy * sinA;
        let v = cx * sinA + cy * cosA;

        // 1. Inverse gentle eddies (area-preserving swirl).
        for (let i = 0; i < vortexCount; i++) {
          const vo = vortices[i];
          const dx = u - vo.x, dy = v - vo.y;
          const ang = vo.strength / (1 + (dx * dx + dy * dy) * vo.invR2);
          const ca = Math.cos(ang), sa = Math.sin(ang);
          u = vo.x + dx * ca - dy * sa;
          v = vo.y + dx * sa + dy * ca;
        }

        // 2. Inverse primary gelgit comb pass (clean coherent plumes!).
        if (hasComb1) {
          let cf1 = v * comb1Freq + comb1Phase;
          cf1 -= Math.floor(cf1);
          u -= comb1[(cf1 * COMB_N) | 0];
        }

        // 4. Inverse Spanish wave & calm wind-blown water current.
        v -= Math.sin(u * waveFreq * Math.PI + wavePhase) * waveAmp
          + Math.sin(u * wave2Freq * Math.PI + wave2Phase) * wave2Amp;
        u -= Math.sin(v * curlFy * Math.PI + curlP1) * curlAmp;
        v -= Math.sin(u * curlFx * Math.PI + curlP2) * (curlAmp * 0.85);

        // 5. Inverse marbling ink drops (soft-core area-preserving blooming lenses).
        for (let i = 0; i < dropCount; i++) {
          const dr = drops[i];
          const dx = u - dr.x, dy = v - dr.y;
          const d2 = dx * dx + dy * dy;
          const factor = Math.sqrt(d2 / (d2 + dr.r2));
          u = dr.x + dx * factor;
          v = dr.y + dy * factor;
        }

        gridU[rowOffG + gx] = u;
        gridV[rowOffG + gx] = v;
      }
    }

    const paperTile = createPaperTile(seedInt + 307, 'rag');
    const tileStep = tileStepFor(width, height);
    const ditherSeed = (seedInt ^ 0x517cc1b7) | 0;
    const grainAmp = isLowContrast ? 0.020 : 0.023;
    const invWidth = 1 / width;
    const invHeight = 1 / height;
    const isSuminagashi = archetype === 'suminagashi';
    const oneMinusRingMix = 1 - ringMix;

    // Precompute horizontal grid index + weight once per column (O(W) once!).
    const gx0Arr = new Int32Array(width);
    const gx1Arr = new Int32Array(width);
    const wxArr = new Float32Array(width);
    const gwScale = (gw - 1) / Math.max(1, width - 1);
    for (let x = 0; x < width; x++) {
      const gxf = x * gwScale;
      const g0 = gxf | 0;
      gx0Arr[x] = g0;
      gx1Arr[x] = g0 + 1 < gw ? g0 + 1 : g0;
      wxArr[x] = gxf - g0;
    }

    let prevRowS = new Float32Array(width);
    let currRowS = new Float32Array(width);
    const ghScale = (gh - 1) / Math.max(1, height - 1);

    function computeRowS(y, target) {
      const gyf = clamp(y * ghScale, 0, gh - 1);
      const gy0 = gyf | 0;
      const gy1 = gy0 + 1 < gh ? gy0 + 1 : gy0;
      const wy = gyf - gy0;
      const oneMinusWy = 1 - wy;
      const r0 = gy0 * gw;
      const r1 = gy1 * gw;

      if (isSuminagashi) {
        for (let x = 0; x < width; x++) {
          const g0 = gx0Arr[x], g1 = gx1Arr[x], wx = wxArr[x];
          const i00 = r0 + g0, i10 = r0 + g1, i01 = r1 + g0, i11 = r1 + g1;
          const u = (gridU[i00] + (gridU[i10] - gridU[i00]) * wx) * oneMinusWy
            + (gridU[i01] + (gridU[i11] - gridU[i01]) * wx) * wy;
          const v = (gridV[i00] + (gridV[i10] - gridV[i00]) * wx) * oneMinusWy
            + (gridV[i01] + (gridV[i11] - gridV[i01]) * wx) * wy;
          const d1 = Math.sqrt((u - ring1x) * (u - ring1x) + (v - ring1y) * (v - ring1y));
          const d2 = Math.sqrt((u - ring2x) * (u - ring2x) + (v - ring2y) * (v - ring2y));
          target[x] = (d1 * oneMinusRingMix + d2 * ringMix) * bandFreq + bandOffset;
        }
      } else {
        for (let x = 0; x < width; x++) {
          const g0 = gx0Arr[x], g1 = gx1Arr[x], wx = wxArr[x];
          const i00 = r0 + g0, i10 = r0 + g1, i01 = r1 + g0, i11 = r1 + g1;
          const v = (gridV[i00] + (gridV[i10] - gridV[i00]) * wx) * oneMinusWy
            + (gridV[i01] + (gridV[i11] - gridV[i01]) * wx) * wy;
          target[x] = v * bandFreq + bandOffset;
        }
      }
    }

    computeRowS(0, prevRowS);

    const stripH = stripHeightFor(width, height);
    const imgData = ctx.createImageData(width, stripH);
    const data = imgData.data;

    for (let y0 = 0; y0 < height; y0 += stripH) {
      const rows = Math.min(stripH, height - y0);
      for (let ry = 0; ry < rows; ry++) {
        const y = y0 + ry;
        const ny = y * invHeight;
        const vy = (ny - 0.5) * 2;
        const vy2 = vy * vy;
        const sheetLight = (0.5 - ny) * 0.011;
        const rowOff = ry * width * 4;

        const ty1 = (y * tileStep) & TILE_MASK;
        const ty2 = (y * tileStep * 0.39 + 53) & TILE_MASK;
        const rowTy1 = ty1 << TILE_SHIFT;
        const rowTy2 = ty2 << TILE_SHIFT;

        computeRowS(y, currRowS);

        for (let x = 0; x < width; x++) {
          const s = currRowS[x];
          const dsx = x > 0 ? Math.abs(s - currRowS[x - 1]) : (width > 1 ? Math.abs(currRowS[1] - s) : 0);
          const dsy = Math.abs(s - prevRowS[x]);
          const fw = (dsx + dsy) * 0.54;

          let L, a, b;
          if (fw < 0.004) {
            const frac = s - Math.floor(s);
            const idxF = frac * LUT_N;
            const i0 = idxF | 0;
            const i1 = (i0 + 1) & (LUT_N - 1);
            const t = idxF - i0;
            L = lutL[i0] + (lutL[i1] - lutL[i0]) * t;
            a = lutA[i0] + (lutA[i1] - lutA[i0]) * t;
            b = lutB[i0] + (lutB[i1] - lutB[i0]) * t;
          } else {
            // 5-tap tent filter across [s - fw, s + fw] for silky, moire-free fine marbled veins!
            const step = (fw > 0.25 ? 0.25 : fw) * 0.5;
            const sM2 = s - step * 2, sM1 = s - step, sP1 = s + step, sP2 = s + step * 2;
            const iM2 = ((sM2 - Math.floor(sM2)) * LUT_N) & (LUT_N - 1);
            const iM1 = ((sM1 - Math.floor(sM1)) * LUT_N) & (LUT_N - 1);
            const i0 = ((s - Math.floor(s)) * LUT_N) & (LUT_N - 1);
            const iP1 = ((sP1 - Math.floor(sP1)) * LUT_N) & (LUT_N - 1);
            const iP2 = ((sP2 - Math.floor(sP2)) * LUT_N) & (LUT_N - 1);
            L = (lutL[iM2] + lutL[iP2]) * 0.125 + (lutL[iM1] + lutL[i0] + lutL[iP1]) * 0.25;
            a = (lutA[iM2] + lutA[iP2]) * 0.125 + (lutA[iM1] + lutA[i0] + lutA[iP1]) * 0.25;
            b = (lutB[iM2] + lutB[iP2]) * 0.125 + (lutB[iM1] + lutB[i0] + lutB[iP1]) * 0.25;
          }

          const tx1 = (x * tileStep) & TILE_MASK;
          const tx2 = (x * tileStep * 0.39 + ty2 * 0.27) & TILE_MASK;
          const paper = paperTile[rowTy1 | tx1] * 0.66 + paperTile[rowTy2 | tx2] * 0.34;

          const vx = (x * invWidth - 0.5) * 2;
          const vig = (vx * vx + vy2) * 0.013;
          L = clamp(L + paper * grainAmp + sheetLight - vig, 0.02, 0.99);

          // Inlined OKLab -> sRGB LUT + triangular dither.
          const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
          const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
          const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
          const l = l_ * l_ * l_, m = m_ * m_ * m_, sv = s_ * s_ * s_;
          const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * sv;
          const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * sv;
          const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * sv;

          let h = Math.imul(x + 17, 374761393) ^ Math.imul(y + 31, 668265263) ^ ditherSeed;
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          const d = ((((h >>> 16) & 255) - ((h >>> 8) & 255)) * (0.55 / 255));

          const rr = LIN_TO_SRGB[rLin <= 0 ? 0 : rLin >= 1 ? LIN_LUT_MAX : (rLin * LIN_LUT_MAX) | 0] + d;
          const gg = LIN_TO_SRGB[gLin <= 0 ? 0 : gLin >= 1 ? LIN_LUT_MAX : (gLin * LIN_LUT_MAX) | 0] + d;
          const bb = LIN_TO_SRGB[bLin <= 0 ? 0 : bLin >= 1 ? LIN_LUT_MAX : (bLin * LIN_LUT_MAX) | 0] + d;

          const off = rowOff + (x << 2);
          data[off] = rr < 0 ? 0 : rr > 255 ? 255 : (rr + 0.5) | 0;
          data[off + 1] = gg < 0 ? 0 : gg > 255 ? 255 : (gg + 0.5) | 0;
          data[off + 2] = bb < 0 ? 0 : bb > 255 ? 255 : (bb + 0.5) | 0;
          data[off + 3] = 255;
        }

        const tmp = prevRowS;
        prevRowS = currRowS;
        currRowS = tmp;
      }
      ctx.putImageData(imgData, 0, y0);
    }
  }

  // Graceful fallback if createImageData / putImageData is unavailable in a minimal 2D context.
  function renderFallback(ctx, width, height, palette, rng, styleId) {
    const { p0, p1, p2, p3 } = palette;
    const grad = ctx.createLinearGradient(0, 0, styleId === 'veil' ? width * 0.6 : 0, height);
    grad.addColorStop(0, p3.hex);
    grad.addColorStop(0.45, p2.hex);
    grad.addColorStop(0.8, p1.hex);
    grad.addColorStop(1, p0.hex);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const bands = [p2, p1, p0];
    for (let i = 0; i < bands.length; i++) {
      const yBase = height * (0.42 + i * 0.18);
      ctx.beginPath();
      ctx.moveTo(0, height);
      const step = Math.max(8, Math.floor(width / 40));
      const phase = rng.range(0, Math.PI * 2);
      for (let x = 0; x <= width; x += step) {
        const nx = x / width;
        const y = yBase + Math.sin(nx * Math.PI * (2 + i) + phase) * height * 0.06;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fillStyle = bands[i].hex;
      ctx.fill();
    }
  }

  function draw(canvas, options) {
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    const width = Math.floor(Number(canvas.width) || 0);
    const height = Math.floor(Number(canvas.height) || 0);
    if (width <= 0 || height <= 0) return null;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const opts = options && typeof options === 'object' ? options : {};
    const style = STYLE_IDS.has(opts.style) ? opts.style : STYLES[0].id;
    const seed = opts.seed == null ? '' : String(opts.seed);
    const palette = analyzePalette(opts.colors);

    const rng = createRng(`${style}|${seed}`);
    const seedInt = hashSeed(`${style}|${seed}`)[0];

    ctx.save();
    try {
      if (typeof ctx.createImageData === 'function' && typeof ctx.putImageData === 'function') {
        if (style === 'woodblock') {
          renderWoodblock(ctx, width, height, palette, rng, seedInt);
        } else if (style === 'veil') {
          renderVeil(ctx, width, height, palette, rng, seedInt);
        } else {
          renderMarbled(ctx, width, height, palette, rng, seedInt);
        }
      } else {
        renderFallback(ctx, width, height, palette, rng, style);
      }
    } finally {
      ctx.restore();
    }

    return {
      style,
      seed,
      width,
      height,
      colors: palette.raw.map(p => p.hex)
    };
  }

  const GlowPrint = Object.freeze({
    styles: STYLES,
    draw
  });

  const target = typeof window !== 'undefined' ? window : globalThis;
  target.GlowPrint = GlowPrint;
})();
