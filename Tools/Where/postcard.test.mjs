// The rules of a postcard and the script that travels with it. No browser needed.
//
//   node --test Tools/Where/postcard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../Anatomy/catalog.mjs';
import { contrast } from '../../docs/atlas-model.js';
import { answer, lineup } from '../../docs/where-model.js';
import { readAtlas } from '../Atlas/build.mjs';
import { buildPage, readGame } from './build.mjs';
import { addPostcards, bundle, hashOf } from './postcard.mjs';
import { clean, company, FILE, hold, labToHex, LIMITS, mood, nudge, pack, perforate, postcardPage, restFor, seal, sizes, stamp, STARTERS, unpack, unseal } from './postcard-model.js';

const dot = 'data:image/jpeg;base64,/9j/4AAQ';
const colors = new Map(readAtlas().paintings.map(painting => [painting.imageName, painting.colors.map(({ hex }) => hex)]));
const game = readGame();
const paintings = game.paintings.map(painting => ({ ...painting, thumb: dot, image: { ...painting.image, src: dot, width: 2880, height: Math.round(2880 * painting.image.height / painting.image.width) }, colors: colors.get(painting.name) }));
const ID = '0123456789abcdef';
const draft = { painting: 'Homer/Breezing_Up', x: 0.42, y: 0.66, r: 0.06, piece: dot, color: '#4c2617', on: '#f6f5ef', looks: 'mostly dark brown and red', to: 'Mia', from: 'Youssef', clue: 'Step back.', after: 'Look for the gull.' };
const make = changes => pack({ ...draft, ...changes }, paintings, ID);

test('anything a person types becomes a short, harmless line', () => {
  assert.equal(clean('  Mia \n Rose\t', 30), 'Mia Rose');
  assert.equal(clean('one\n\n\ntwo\r\nthree\nfour\nfive', 240, 4), 'one\ntwo\nthree\nfour five');
  assert.equal(clean('a\u202Eevil\u2066b\u0000c\u0007', 30), 'a evil b c');
  assert.equal(clean('<b>&"\'</b>', 30), '<b>&"\'</b>', 'angle brackets are only letters');
  assert.equal(clean('\u200b\u200d\u2060\ufeff\u3164 \u2800\u0301', 30), '', 'nothing to see is nothing');
  assert.equal(clean('Z' + '\u0310'.repeat(500), 30).length, 5);
  assert.equal(clean('\ud83d', 30), '');
  assert.equal(clean('é'.normalize('NFD'), 30), 'é');
  assert.equal([...clean('😀'.repeat(200), 30)].length, 30);
  assert.equal(clean('👩‍👩‍👧‍👦'.repeat(50), 3), '👩‍👩‍👧‍👦'.repeat(3), 'a family is never cut in half');
  assert.equal(clean('a' + '\u200d'.repeat(5000), 2), '', 'one endless letter is dropped');
  assert.equal(clean('مرحبا يا ليلى', 30), 'مرحبا يا ليلى');
  for (const odd of [undefined, null, 7, {}, ['x']]) assert.equal(clean(odd, 30), '');
  for (const { clue } of STARTERS) assert.equal(clean(clue, LIMITS.clue), clue);
  assert.deepEqual(new Set(STARTERS.map(({ habit }) => habit)), new Set(game.habits.map(({ id }) => id)));
});

test('the whole circle stays inside every painting, whatever was asked for', () => {
  for (const { image, title } of paintings) {
    const { min, max, start } = sizes(image);
    assert.ok(min <= start && start <= max && min * image.width * 2 >= 190, title);
    for (const x of [-9, 0, 0.5, 1, 9, NaN]) for (const y of [-9, 0, 0.5, 1, 9, NaN]) for (const r of [0, min, max, 5, NaN]) {
      const spot = hold({ x, y, r }, image), tall = spot.r * image.width / image.height;
      assert.ok(spot.x - spot.r >= -1e-4 && spot.x + spot.r <= 1 + 1e-4 && spot.y - tall >= -1e-4 && spot.y + tall <= 1 + 1e-4, `${title} ${x} ${y} ${r}`);
    }
  }
});

test('six different paintings, and the loupe never starts on the answer', () => {
  for (const { name, image } of paintings) {
    for (const id of [ID, 'fedcba9876543210']) assert.equal(new Set([name, ...company(paintings, name, id)]).size, 6);
    for (let x = 0.05; x < 1; x += 0.05) for (let y = 0.1; y < 1; y += 0.1) {
      const spot = hold({ x, y, r: 0.12 }, image), rest = restFor(spot, image.width / image.height);
      assert.ok(['warm', 'cold'].includes(answer(spot, rest.x, rest.y, image.width / image.height).kind), `${name} ${x} ${y}`);
    }
  }
  // Six in the file are enough to answer from.
  const six = lineup(unpack(make(), paintings)).map(name => paintings.find(painting => painting.name === name));
  for (const { name } of six) assert.deepEqual(new Set([name, ...company(six, name, ID)]), new Set(six.map(painting => painting.name)));
});

test('the first hint is true and leaves something to do', () => {
  for (const work of paintings) {
    const six = [work, ...company(paintings, work.name, ID).map(name => paintings.find(painting => painting.name === name))];
    const [, before, later] = nudge(work, six).match(/before (\d+)\.|in (\d+) or later\./);
    const left = six.filter(({ year }) => before ? year < Number(before) : year >= Number(later));
    assert.ok(left.includes(work) && left.length >= 2 && left.length <= 5, `${work.title}: ${left.length}`);
  }
});

test('a packed card comes back whole and keeps its answer out of sight', () => {
  const post = make({ after: 'Erste Zeile\nعربي 😀' }), card = unpack(post, paintings);
  assert.deepEqual([card.painting, card.x, card.y, card.r, card.to, card.from, card.clue, card.after], ['Homer/Breezing_Up', 0.42, 0.66, 0.06, 'Mia', 'Youssef', 'Step back.', 'Erste Zeile\nعربي 😀']);
  const seen = JSON.stringify(post);
  for (const secret of ['Homer', 'Breezing', '0.42', '0.66', 'Erste', 'suspects', 'after', btoa('Homer').slice(0, 6)]) assert.ok(!seen.includes(secret), secret);
  assert.deepEqual(Object.keys(post).sort(), ['clue', 'color', 'from', 'id', 'looks', 'on', 'piece', 'sealed', 'to'], 'no date, device or anything else');
  assert.equal(unseal(seal('ü😀', ID), ID), 'ü😀');
});

test('a damaged or altered card is refused instead of half opened', () => {
  const post = make(), sealed = value => seal(typeof value === 'string' ? value : JSON.stringify(value), ID);
  const good = JSON.parse(unseal(post.sealed, ID));
  const broken = [null, {}, [], 'x', { ...post, id: 'x' }, { ...post, sealed: post.sealed.slice(4) }, { ...post, sealed: '' }, { ...post, sealed: 7 }, { ...post, piece: 'https://example.com/a.jpg' }, { ...post, piece: 'data:image/svg+xml;base64,AAAA' },
    { ...post, piece: `${dot}" onerror="x` }, { ...post, color: 'red;background:url(x)' }, { ...post, sealed: sealed('{') }, { ...post, sealed: sealed({ ...good, painting: 'Nobody/Nothing' }) }, { ...post, sealed: sealed({ ...good, x: '0.5' }) },
    { ...post, sealed: sealed({ ...good, suspects: [] }) }, { ...post, sealed: sealed({ ...good, suspects: Array(5).fill(good.suspects[0]) }) }, { ...post, sealed: sealed({ ...good, suspects: [...good.suspects.slice(1), good.painting] }) }];
  for (const [i, item] of broken.entries()) assert.equal(unpack(item, paintings), null, `case ${i}`);
  assert.equal(unpack(post, paintings.slice(0, 2)), null);
  // Numbers that make no sense are only moved to the nearest place that does.
  assert.deepEqual(hold({ x: 1, y: 1, r: 9 }, paintings[0].image).x, unpack({ ...post, sealed: sealed({ ...good, painting: paintings[0].name, suspects: company(paintings, paintings[0].name, ID), x: 9, y: 9, r: 9 }) }, paintings).x);
});

test('the front takes a color from the paint and stays readable', () => {
  const fill = pick => Uint8ClampedArray.from({ length: 44 * 44 * 4 }, (_, i) => i % 4 === 3 ? 255 : pick(i >> 2)[i % 4]);
  let seed = 7;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  for (let round = 0; round < 40; round++) {
    const a = [0, 1, 2].map(() => random() * 255), b = [0, 1, 2].map(() => random() * 255);
    const { color, on, looks } = mood(fill(at => at % 3 ? a : b));
    assert.match(color, /^#[0-9a-f]{6}$/);
    assert.ok(contrast(color, on) >= 4.5, `${color} ${on}`);
    assert.match(looks, /^(?:mostly [a-z- ]+ and [a-z- ]+|almost all [a-z- ]+)$/);
  }
  assert.ok(mood(fill(() => [120, 130, 140])).plain && mood(fill(() => [8, 8, 9])).dark);
  assert.equal(mood(fill(() => [31, 51, 80])).looks, 'almost all dark blue');
  assert.equal(labToHex([1, 0, 0]), '#ffffff');
});

test('a stamp has teeth on all four sides and closes', () => {
  const path = perforate(140, 100);
  let x = 0, y = 0;
  for (const [, kind, values] of path.matchAll(/([hva])([^hvaz]+)/g)) {
    const n = values.trim().split(' ').map(Number);
    if (kind === 'h') x += n[0]; else if (kind === 'v') y += n[0]; else { x += n.at(-2); y += n.at(-1); }
  }
  assert.ok(Math.abs(x) < 0.01 && Math.abs(y) < 0.01);
  assert.ok(!stamp({ ...paintings[0], thumb: '"><script>', year: '<b>' }).match(/<(?:script|b)>/));
});

test('one script travels with the card, and it cannot reach anything', () => {
  const code = bundle();
  assert.doesNotThrow(() => new Function(code));
  assert.doesNotMatch(code, /fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|navigator\.|localStorage|sessionStorage|indexedDB|document\.cookie|caches|serviceWorker|postMessage|import\(|\beval\b|Function\(/);
  assert.doesNotMatch(code + readFileSync(join(root, 'Tools/Where/postcard.css'), 'utf8'), /https?:\/\/|@import|url\((?!"\$)/);
});

test('the saved file runs only its own script, whatever people write', () => {
  const nasty = '</script><script>alert(1)</script><img src=x onerror=alert(1)>"\'&--><!--';
  const code = bundle(), hash = hashOf(code), style = 'p{}';
  const html = postcardPage({ post: make({ to: nasty, from: nasty, clue: nasty, after: nasty }), paintings, style, code, hash });
  assert.equal(html.match(/<script/g).length, 2 + code.match(/<script/g).length);
  assert.equal(html.match(/<\/script>/g).length, 2);
  assert.doesNotMatch(html.replace(code, ''), /<img src=x|onerror=alert\(1\)>/);
  assert.ok(html.includes(`script-src '${hash}'`) && !/script-src[^;]*unsafe/.test(html));
  assert.equal(html.slice(html.indexOf('id="postcard-code">') + 19, html.lastIndexOf('</script>')), code);
  const data = JSON.parse(html.match(/id="postcard-data">(.*)<\/script>/)[1]);
  assert.equal(data.paintings.length, 6);
  assert.equal(unpack(data.post, data.paintings).to, clean(nasty, LIMITS.to));
  assert.doesNotMatch(html.match(/<title>.*<\/title>/)[0] + FILE, /Mia|Youssef|alert/);
  // The order of the six says nothing, and neither does the page without a script.
  assert.deepEqual(data.paintings.map(({ name }) => name), lineup(unpack(data.post, data.paintings)));
  assert.throws(() => postcardPage({ post: make(), paintings, style, code: '</script>', hash }));
});

test('nothing already in the game changes when postcards are added', () => {
  const page = buildPage(game), fine = Object.fromEntries(paintings.map(({ name, image }) => [name, image]));
  const whole = addPostcards(page, { sample: dot, fine });
  const without = whole.replace(/<style id="postcard-style">[^]*?<\/style>\n/, '').replace(/      <section class="shell pc-invite"[^]*?<\/section>\n/, '').replace(/\n  <script type="application\/json" id="postcard-data">[^]*?<\/script>\n  <script type="module" id="postcard-code">[^]*?<\/script>(?=\n<\/body>)/, '');
  assert.equal(without, page);
  assert.throws(() => addPostcards(page.replace('<div class="shell habits">', ''), { sample: dot, fine }), /page changed/);
});
