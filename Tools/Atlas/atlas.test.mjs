import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../Anatomy/catalog.mjs';
import { arrange, build, jpegSize, publicImages } from './build.mjs';
import {
  closeLook, closestColor, contrast, cover, distanceMap, edgeOf, findMatch, headline, hexToLab, inkOn, NEAR, OUTER, stepOn
} from '../../docs/atlas-model.js';

const { paintings, swatches, words, files } = build();
const page = files.get('docs/atlas.html');
const json = name => JSON.parse(readFileSync(join(root, name), 'utf8'));

test('OKLab agrees with the published reference values', () => {
  const near = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 0.001, `${actual} is not ${expected}`));
  near(hexToLab('#ffffff'), [1, 0, 0]);
  near(hexToLab('#ff0000'), [0.628, 0.225, 0.126]);
  near(hexToLab('#0000ff'), [0.452, -0.032, -0.312]);
});

test('the atlas holds the whole collection, exactly as sampled and curated', () => {
  const pigments = json('Gallery Glow/Pigments.json'), details = json('Gallery Glow/Details.json');
  assert.deepEqual(new Set(paintings.map(p => p.imageName)), new Set(Object.keys(pigments)));
  for (const painting of paintings) {
    assert.deepEqual(painting.colors.map(c => c.hex), pigments[painting.imageName].colors);
    assert.ok(page.includes(`>${details[painting.imageName].note.replaceAll('&', '&amp;')}</p>`), painting.title);
  }
  assert.equal(new Set(paintings.map(p => p.id)).size, paintings.length);
  const names = [...swatches.values()].map(s => s.name);
  assert.equal(new Set(names).size, names.length, 'every color has its own name');
});

test('every image on the page was public before the atlas', () => {
  const allowed = new Set([...publicImages().values()].map(data => data.toString('base64')));
  for (const [name, data] of files) {
    if (!name.endsWith('.jpg')) continue;
    assert.ok(allowed.has(data.toString('base64')), name);
    assert.ok(jpegSize(data).width <= 320, name);
  }
  const home = readFileSync(join(root, 'docs/index.html'), 'utf8');
  for (const [, src] of page.matchAll(/(assets\/[\w./-]+\.(?:jpg|webp|png))/g)) {
    assert.ok(home.includes(src) || files.has(`docs/${src}`), `${src} is new artwork`);
  }
  assert.ok(!page.includes('Artworks'));
});

test('the page loads nothing from anywhere else', () => {
  for (const [, tag, url] of page.matchAll(/<(script|img|link|source|iframe)[^>]*?(?:src|href)="(https?:[^"]+)"/g)) {
    assert.ok(tag === 'link' && url.startsWith('https://yssf-c.github.io/Gallery-Glow/'), url);
  }
});

test('without scripts, every color links to the painting it leads to', () => {
  const links = [...page.matchAll(/<a class="(?:tile|bar|chip)"[^>]*?href="#([^"]+)" data-swatch="([^"]+)"/g)];
  assert.equal(links.length, swatches.size * 2 + 8);
  for (const [, to, from] of links) {
    assert.equal(to, findMatch(swatches, swatches.get(from)).to.id);
    assert.ok(page.includes(` id="${to}"`));
  }
});

test('a match is the furthest in time among close colors, or else the nearest', () => {
  for (const from of swatches.values()) {
    const { to, apart, years } = findMatch(swatches, from);
    assert.notEqual(to.painting, from.painting);
    const others = [...swatches.values()].filter(s => s.painting !== from.painting)
      .map(s => ({ years: Math.abs(s.painting.year - from.painting.year), apart: Math.hypot(...s.lab.map((v, i) => v - from.lab[i])) }));
    const close = others.filter(o => o.apart <= NEAR);
    if (close.length) assert.equal(years, Math.max(...close.map(o => o.years)));
    else assert.equal(apart, Math.min(...others.map(o => o.apart)));
  }
});

test('every color can be followed through every painting once', () => {
  for (const start of swatches.keys()) {
    const route = [start];
    for (let step; (step = stepOn(swatches, route));) route.push(step.to.id);
    assert.equal(route.length, paintings.length, start);
    assert.equal(new Set(route.map(id => swatches.get(id).painting)).size, paintings.length);
  }
});

test('headlines only claim what was measured', () => {
  assert.equal(headline({ apart: 0.01, years: 379 }), 'Almost the same color, 379 years apart.');
  assert.equal(headline({ apart: 0.03, years: 1 }), 'A close match, one year apart.');
  assert.equal(headline({ apart: 0.06, years: 0 }), 'The nearest match, painted the same year.');
  assert.equal(headline({ apart: 0.06, years: 226, left: true }), 'The nearest one left, 226 years apart.');
  for (const [from, to] of words.neighbors) {
    assert.ok(findMatch(swatches, swatches.get(from)).apart <= NEAR, `${from} and ${to} are not close enough to call neighbors`);
  }
});

test('text stays readable on every color', () => {
  for (const { id, hex } of swatches.values()) assert.ok(contrast(hex, inkOn(hex)) >= 4.5, id);
  for (let v = 0; v < 256; v++) {
    const grey = `#${v.toString(16).padStart(2, '0').repeat(3)}`;
    assert.ok(contrast(grey, inkOn(grey)) >= 4.5, grey);
  }
});

test('the field shows every color once and keeps like beside like', () => {
  const apart = (order, columns) => order.reduce((sum, id, i) => {
    const right = (i + 1) % columns && order[i + 1], below = order[i + columns];
    return sum + [right, below].filter(Boolean).reduce((s, other) => s + Math.hypot(...swatches.get(id).lab.map((v, k) => v - swatches.get(other).lab[k])), 0);
  }, 0);
  for (const columns of [14, 7]) {
    const order = arrange(swatches, columns);
    assert.deepEqual(new Set(order), new Set(swatches.keys()));
    assert.deepEqual(order, arrange(swatches, columns), 'the same field every time');
    assert.ok(apart(order, columns) < apart([...swatches.keys()], columns) * 0.6);
  }
});

test('a painting drains to one color without losing its pixels', () => {
  const colors = [{ lab: hexToLab('#202e2e') }, { lab: hexToLab('#e6e188') }];
  assert.equal(closestColor(colors, hexToLab('#d8d070')), 1);
  const map = distanceMap(Float32Array.from([...colors[0].lab, ...colors[1].lab]), colors[1].lab);
  const edge = edgeOf(map);
  assert.equal(edge, OUTER);
  assert.equal(cover(map[1], edge), 0);
  assert.equal(cover(map[0], edge), 1);
  // Nothing is covered while the edge is beyond the furthest pixel.
  assert.equal(cover(map[0], map[0] / 0.57), 0);
  // Faint lines pull the edge out until something is left to see.
  assert.ok(edgeOf(new Float32Array(100).fill(0.3)) >= 0.3);
});

test('close looks stay inside the painting and never enlarge past the web image', () => {
  for (const { detail, image, title } of paintings.filter(p => p.image.width > 320)) {
    const { width, left, top, box } = closeLook(detail, image);
    assert.ok(left <= 0 && top <= 0 && left + width >= 1, title);
    assert.ok(box.left >= 0 && box.top >= 0 && box.left + box.width <= 1 && box.top + box.height <= 1, title);
    assert.ok(detail.x > box.left && detail.x < box.left + box.width, title);
    assert.ok(detail.y > box.top && detail.y < box.top + box.height, title);
    assert.ok(image.width / width >= 619, `${title} would be blurred`);
  }
});
