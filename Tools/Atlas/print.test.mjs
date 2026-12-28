import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { rgbToLab, hexToLab } from '../../docs/atlas-model.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const scriptPath = join(root, 'docs/pigment-print.js');
const scriptSource = readFileSync(scriptPath, 'utf8');
const pigments = JSON.parse(readFileSync(join(root, 'Gallery Glow/Pigments.json'), 'utf8'));

function loadGlowPrint() {
  const win = {};
  const sandbox = { window: win };
  vm.runInNewContext(scriptSource, sandbox, { filename: 'docs/pigment-print.js' });
  return { GlowPrint: win.GlowPrint, window: win };
}

// Lightweight in-memory 2D canvas mock that faithfully implements strip-based ImageData rendering
// and tracks peak single-allocation buffer size.
function createMockCanvas(width, height, { allowImageData = true } = {}) {
  const pixels = new Uint8ClampedArray(Math.max(0, width) * Math.max(0, height) * 4);
  const calls = [];
  let maxImageDataBytes = 0;

  const ctx = {
    save() { calls.push('save'); },
    restore() { calls.push('restore'); },
    createLinearGradient() {
      const stops = [];
      return { addColorStop(t, c) { stops.push([t, c]); } };
    },
    fillStyle: '#000',
    fillRect(x, y, w, h) { calls.push(['fillRect', x, y, w, h]); },
    beginPath() { calls.push('beginPath'); },
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() { calls.push('fill'); }
  };

  if (allowImageData) {
    ctx.createImageData = (w, h) => {
      const bytes = w * h * 4;
      if (bytes > maxImageDataBytes) maxImageDataBytes = bytes;
      return { width: w, height: h, data: new Uint8ClampedArray(bytes) };
    };
    ctx.putImageData = (img, dx, dy) => {
      const src = img.data;
      for (let ry = 0; ry < img.height; ry++) {
        const y = dy + ry;
        if (y < 0 || y >= height) continue;
        const rowStart = (y * width + dx) * 4;
        const srcStart = ry * img.width * 4;
        pixels.set(src.subarray(srcStart, srcStart + img.width * 4), rowStart);
      }
    };
  }

  return {
    width,
    height,
    pixels,
    calls,
    get maxImageDataBytes() { return maxImageDataBytes; },
    getContext(kind) { return kind === '2d' ? ctx : null; }
  };
}

function meanAbsDiff(a, b) {
  assert.equal(a.length, b.length);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    count += 3;
  }
  return sum / count;
}

function downsample2x(pixels, w, h) {
  const nw = Math.floor(w / 2), nh = Math.floor(h / 2);
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const i = ((y * 2 + dy) * w + (x * 2 + dx)) * 4;
          r += pixels[i];
          g += pixels[i + 1];
          b += pixels[i + 2];
        }
      }
      const o = (y * nw + x) * 4;
      out[o] = Math.round(r / 4);
      out[o + 1] = Math.round(g / 4);
      out[o + 2] = Math.round(b / 4);
      out[o + 3] = 255;
    }
  }
  return out;
}

const { GlowPrint, window: mockWindow } = loadGlowPrint();

test('classic script exposes only window.GlowPrint with valid styles and no network code', () => {
  assert.deepEqual(Object.keys(mockWindow), ['GlowPrint']);
  assert.equal(typeof GlowPrint.draw, 'function');
  assert.ok(Array.isArray(GlowPrint.styles));
  assert.ok(GlowPrint.styles.length >= 2 && GlowPrint.styles.length <= 3);
  const ids = GlowPrint.styles.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length, 'style ids are unique');
  for (const style of GlowPrint.styles) {
    assert.equal(typeof style.id, 'string');
    assert.equal(typeof style.label, 'string');
    assert.ok(style.id.length > 0 && style.label.length > 0);
  }
  // Classic script must not contain ES module syntax or network calls.
  assert.ok(!/^\s*(?:import|export)\s/m.test(scriptSource), 'must be a classic script');
  assert.ok(!/\b(?:fetch|XMLHttpRequest|WebSocket|https?:\/\/)\b/.test(scriptSource), 'zero network references');

  // Also works in a Worker-like globalThis environment where `window` is undefined.
  const workerSandbox = {};
  vm.runInNewContext(scriptSource, workerSandbox, { filename: 'docs/pigment-print.js' });
  assert.equal(typeof workerSandbox.GlowPrint?.draw, 'function');
  assert.equal(workerSandbox.GlowPrint.styles.length, GlowPrint.styles.length);
});

test('drawing is strictly deterministic and preserves canvas dimensions', () => {
  const colors = pigments['Hopper/Nighthawks'].colors;
  for (const { id } of GlowPrint.styles) {
    const c1 = createMockCanvas(160, 90);
    const c2 = createMockCanvas(160, 90);
    const r1 = GlowPrint.draw(c1, { colors, seed: 'determinism-check', style: id });
    const r2 = GlowPrint.draw(c2, { colors, seed: 'determinism-check', style: id });
    assert.equal(c1.width, 160);
    assert.equal(c1.height, 90);
    assert.equal(r1.style, id);
    assert.equal(r2.style, id);
    assert.deepEqual(c1.pixels, c2.pixels, `${id} must be byte-for-byte deterministic`);
  }
});

test('different seeds and different styles yield distinct compositions', () => {
  const colors = pigments['Hokusai/Fine_Wind_Clear_Weather'].colors;
  const styleOutputs = new Map();

  for (const { id } of GlowPrint.styles) {
    const a = createMockCanvas(160, 90);
    const b = createMockCanvas(160, 90);
    GlowPrint.draw(a, { colors, seed: 'alpha-print', style: id });
    GlowPrint.draw(b, { colors, seed: 'beta-print', style: id });
    const seedDiff = meanAbsDiff(a.pixels, b.pixels);
    assert.ok(seedDiff > 4.0, `${id} seed variation too small (${seedDiff.toFixed(2)})`);
    styleOutputs.set(id, a.pixels);
  }

  const ids = GlowPrint.styles.map(s => s.id);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const diff = meanAbsDiff(styleOutputs.get(ids[i]), styleOutputs.get(ids[j]));
      assert.ok(diff > 8.0, `styles ${ids[i]} and ${ids[j]} look too similar (${diff.toFixed(2)})`);
    }
  }
});

test('outputs stay faithful to the four input pigments across diverse gallery palettes', () => {
  const sampleKeys = [
    'Hopper/Nighthawks',
    'Hokusai/Fine_Wind_Clear_Weather',
    'Klimt/curled_up_girl_on_bed_1974.83.1',
    'Post/A_Brazilian_Landscape'
  ];

  for (const key of sampleKeys) {
    const colors = pigments[key].colors;
    const labs = colors.map(hexToLab);
    const minL = Math.min(...labs.map(c => c[0])), maxL = Math.max(...labs.map(c => c[0]));
    const minA = Math.min(...labs.map(c => c[1])), maxA = Math.max(...labs.map(c => c[1]));
    const minB = Math.min(...labs.map(c => c[2])), maxB = Math.max(...labs.map(c => c[2]));

    for (const { id } of GlowPrint.styles) {
      const canvas = createMockCanvas(128, 72);
      GlowPrint.draw(canvas, { colors, seed: `fidelity-${key}`, style: id });

      let sumL = 0, sumL2 = 0, count = 0;
      let maxOutside = 0;
      for (let i = 0; i < canvas.pixels.length; i += 4) {
        assert.equal(canvas.pixels[i + 3], 255, 'every pixel must be opaque');
        const [L, a, b] = rgbToLab(canvas.pixels[i], canvas.pixels[i + 1], canvas.pixels[i + 2]);
        sumL += L;
        sumL2 += L * L;
        count++;
        // Allow small subtractive ink/paper tooth margin around the 4-pigment OKLab bounding box.
        const outL = Math.max(0, minL - 0.14 - L, L - (maxL + 0.10));
        const outA = Math.max(0, minA - 0.04 - a, a - (maxA + 0.04));
        const outB = Math.max(0, minB - 0.04 - b, b - (maxB + 0.04));
        const out = Math.hypot(outL, outA, outB);
        if (out > maxOutside) maxOutside = out;
      }
      const mean = sumL / count;
      const stdL = Math.sqrt(Math.max(0, sumL2 / count - mean * mean));
      assert.ok(stdL > 0.025, `${key}/${id} appears too flat (stdL=${stdL.toFixed(4)})`);
      assert.ok(maxOutside < 0.06, `${key}/${id} strayed outside 4-pigment gamut (maxOutside=${maxOutside.toFixed(4)})`);
    }
  }
});

test('prints scale consistently across resolutions and aspect ratios', () => {
  const colors = pigments['Hiroshige/Eight_Views_of_Kanazawa_at_Night'].colors;
  for (const { id } of GlowPrint.styles) {
    const small = createMockCanvas(160, 90);
    const large = createMockCanvas(320, 180);
    GlowPrint.draw(small, { colors, seed: 'scale-check', style: id });
    GlowPrint.draw(large, { colors, seed: 'scale-check', style: id });

    const down = downsample2x(large.pixels, 320, 180);
    const diff = meanAbsDiff(small.pixels, down);
    assert.ok(diff < 7.5, `${id} composition drifted between 160x90 and 320x180 (MAE=${diff.toFixed(2)})`);

    // Portrait phone and square renders complete cleanly.
    for (const [w, h] of [[120, 260], [180, 180], [280, 100]]) {
      const c = createMockCanvas(w, h);
      const meta = GlowPrint.draw(c, { colors, seed: 'aspect-check', style: id });
      assert.equal(meta.width, w);
      assert.equal(meta.height, h);
      assert.equal(c.pixels[3], 255);
    }
  }
});

test('strip-based rendering bounds ImageData memory even at 4K width', () => {
  const colors = pigments['Munch/Linde_Frieze'].colors;
  // Wide 4K strip check (3840x160 triggers the exact same strip allocation width as 3840x2160).
  for (const { id } of GlowPrint.styles) {
    const c = createMockCanvas(3840, 160);
    GlowPrint.draw(c, { colors, seed: 'mem-bound', style: id });
    assert.ok(c.maxImageDataBytes > 0);
    assert.ok(c.maxImageDataBytes <= 2 * 1024 * 1024, `${id} strip buffer too large: ${c.maxImageDataBytes} bytes`);
  }
});

test('graceful degradation on invalid inputs, sparse palettes, and minimal 2D contexts', () => {
  assert.equal(GlowPrint.draw(null), null);
  assert.equal(GlowPrint.draw({}), null);
  assert.equal(GlowPrint.draw(createMockCanvas(0, 100)), null);
  assert.equal(GlowPrint.draw(createMockCanvas(100, 0)), null);

  // Sparse, shorthand, invalid, duplicate, and oversized palettes all work safely.
  const cases = [
    undefined,
    {},
    { colors: [] },
    { colors: ['bad', null, 123] },
    { colors: ['#3a5'] },
    { colors: ['#223344', '#ddccbb'] },
    { colors: ['#111111', '#445566', '#998877'] },
    { colors: ['#887766', '#887766', '#887766', '#887766'] },
    { colors: ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'] },
    { colors: ['202e2e', '72321d', '669173', 'e6e188'], seed: 42, style: 'nonexistent-style' }
  ];
  for (const opts of cases) {
    const c = createMockCanvas(80, 60);
    const res = GlowPrint.draw(c, opts);
    assert.ok(res && res.width === 80 && res.height === 60);
    assert.equal(c.pixels[3], 255);
  }

  // Fallback path when createImageData / putImageData are unavailable.
  const minimal = createMockCanvas(120, 80, { allowImageData: false });
  const res = GlowPrint.draw(minimal, { colors: ['#202e2e', '#72321d', '#669173', '#e6e188'], seed: 'fallback', style: 'veil' });
  assert.ok(res);
  assert.ok(minimal.calls.some(entry => Array.isArray(entry) && entry[0] === 'fillRect'), 'fallback drew background');
  assert.ok(minimal.calls.includes('fill'), 'fallback drew pigment bands');
});
