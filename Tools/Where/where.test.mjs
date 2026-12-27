// The rules of "Where is this?". MysteryTests.swift checks the app against the
// same values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../Anatomy/catalog.mjs';
import { publicImages, readAtlas } from '../Atlas/build.mjs';
import { contrast } from '../../docs/atlas-model.js';
import { answer, begin, choose, hint, hintLabel, hintText, isLit, light, LIGHT, lineup, nextAfter, place, point, REST, say, scatter, shortlist, summary } from '../../docs/where-model.js';
import { build, buildPage, PUBLIC, readGame } from './build.mjs';

const whole = readGame(), web = readGame(PUBLIC);
const page = build().get('docs/where.html');
const find = id => whole.mysteries.find(mystery => mystery.id === id);
const works = new Map(readAtlas().paintings.map(painting => [painting.imageName, painting]));
// The catalog's own ratio. A 320-pixel thumbnail has rounded its height.
const catalog = readFileSync(join(root, 'Gallery Glow/PaintingData.swift'), 'utf8');
const ratios = new Map([...catalog.matchAll(/imageName: "([^"]+)".*?aspectRatio: ([\d.]+) \/ ([\d.]+)/g)].map(([, name, w, h]) => [name, w / h]));
const ratio = mystery => ratios.get(mystery.painting);

test('32 details cover the whole collection and every way of looking', () => {
  assert.equal(whole.mysteries.length, 32);
  assert.equal(new Set(whole.mysteries.map(({ id }) => id)).size, 32);
  assert.deepEqual(new Set(whole.mysteries.map(({ painting }) => painting)), new Set(works.keys()));
  assert.deepEqual(new Set(whole.mysteries.map(({ habit }) => habit)), new Set(whole.habits.map(({ id }) => id)));
  for (const mystery of whole.mysteries) {
    const { x, y, r } = mystery, tall = r * ratio(mystery);
    assert.ok(x - r >= 0 && x + r <= 1 && y - tall >= 0 && y + tall <= 1, mystery.id);
  }
});

test('the clue and the first words never name the answer', () => {
  for (const mystery of whole.mysteries) {
    const { title, artist } = works.get(mystery.painting);
    for (const text of [mystery.clue, mystery.looks, mystery.nudge]) {
      // Church the painter, not a church on the shore.
      assert.ok(!text.includes(artist.split(' ').at(-1)), `${mystery.id}: ${text}`);
      assert.ok(!text.toLowerCase().includes(title.toLowerCase()), `${mystery.id}: ${text}`);
    }
  }
});

test('the wall hangs in the same order as in the app', () => {
  assert.equal(scatter('cash-register'), 3277026264);
  assert.equal(scatter('naïve'), 2577008683);
  assert.deepEqual(lineup(find('cash-register')), [
    'Hiroshige/Eight_Views_of_Kanazawa_at_Night', 'Munch/Linde_Frieze', 'Bierstadt/Among_the_Sierra_Nevada',
    'Leutze/Washington_Crossing_the_Delaware', 'Homer/Breezing_Up', 'Hopper/Nighthawks'
  ]);
  for (const mystery of whole.mysteries) {
    assert.equal(new Set(lineup(mystery)).size, 6);
    assert.ok(shortlist(mystery).size === 3 && shortlist(mystery).has(mystery.painting));
  }
});

test('guesses are measured in circles and point the right way', () => {
  const register = find('cash-register'), at = (x, y) => answer(register, x, y, 2);
  assert.deepEqual(at(0.263, 0.508), { kind: 'here' });
  assert.deepEqual(at(0.263 + 0.0599, 0.508), { kind: 'here' });
  assert.deepEqual(at(0.263, 0.508 - 0.119), { kind: 'here' });
  assert.deepEqual(at(0.263 + 0.061, 0.508), { kind: 'close', way: 'left' });
  assert.deepEqual(at(0.263, 0.508 - 0.122), { kind: 'close', way: 'down' });
  assert.deepEqual(at(0.05, 0.508), { kind: 'warm', way: 'right' });
  assert.deepEqual(at(0.263, 0.95), { kind: 'warm', way: 'up' });
  assert.deepEqual(at(0.9, 0.5), { kind: 'cold' });
  assert.equal(say(at(0.263 + 0.061, 0.508)), 'Very close. A little further left.');
  assert.equal(say(at(0.263, 0.95)), 'Getting warmer. Try further up.');
});

test('the loupe rests away from every answer and can say where it is', () => {
  for (const mystery of whole.mysteries) {
    assert.ok(['warm', 'cold'].includes(answer(mystery, REST.x, REST.y, ratio(mystery)).kind), mystery.id);
  }
  assert.equal(place(0.5, 0.5), 'center');
  assert.equal(place(0.1, 0.5), 'left, halfway down');
  assert.equal(place(0.5, 0.9), 'bottom, in the middle');
  assert.equal(place(0.9, 0.1), 'top right');
});

test('a round goes from the wall to the spot', () => {
  const anchor = find('anchor');
  let round = begin(anchor);
  assert.equal(point(anchor, round, anchor.x, anchor.y, 1.778).result, null);
  round = choose(anchor, choose(anchor, round, anchor.suspects[0]), anchor.suspects[0]);
  assert.equal(round.misses, 1);
  round = choose(anchor, round, anchor.painting);
  assert.equal(round.phase, 'spot');
  round = point(anchor, round, 0.95, 0.9, 1.778).round;
  const last = point(anchor, round, anchor.x, anchor.y, 1.778);
  assert.deepEqual(last.result, { kind: 'here' });
  assert.equal(last.round.misses, 2);
  assert.equal(summary(last.round), 'Found without a hint.');
  assert.equal(hint(anchor, last.round).hints, 0);
  const clean = point(anchor, choose(anchor, begin(anchor), anchor.painting), anchor.x, anchor.y, 1.778).round;
  assert.equal(summary(clean), 'Found at first glance.');
});

test('six hints always lead to the answer, and the light holds it', () => {
  for (const mystery of whole.mysteries) {
    let round = begin(mystery);
    const labels = [];
    const ask = () => { labels.push(hintLabel(round)); round = hint(mystery, round); };
    ask(); assert.equal(hintText(mystery, round), mystery.nudge);
    ask(); assert.deepEqual(new Set(lineup(mystery).filter(name => !round.ruledOut.includes(name))), shortlist(mystery));
    ask(); assert.ok(round.phase === 'spot' && round.shown && hintText(mystery, round) === null);
    ask(); assert.ok(hintText(mystery, round) === mystery.where && !isLit(round));
    ask(); assert.ok(isLit(round));
    ask(); assert.equal(round.phase, 'found');
    assert.deepEqual(labels, ['Hint', 'Narrow it down', 'Show me', 'Hint', 'Light the area', 'Show me']);
    assert.equal(summary(round), 'Now you know where to look.');
    const lit = light(mystery, ratio(mystery));
    assert.ok(Math.hypot(mystery.x - lit.x, (mystery.y - lit.y) / ratio(mystery)) < LIGHT, mystery.id);
  }
});

test('the next piece is the next one still hidden', () => {
  const found = new Map();
  let current;
  for (const expected of whole.mysteries) {
    current = nextAfter(whole.mysteries, current?.id, found);
    assert.equal(current, expected);
    found.set(expected.id, {});
  }
  assert.ok(!nextAfter(whole.mysteries, current.id, found));
  found.delete('anchor');
  assert.equal(nextAfter(whole.mysteries, current.id, found).id, 'anchor');
});

test('the page is up to date and only shows pictures that were already public', () => {
  for (const [name, content] of build()) assert.equal(readFileSync(join(root, name), 'utf8'), content, `Run node Tools/Where/build.mjs for ${name}`);
  const known = new Set([...publicImages().values()].map(data => data.toString('base64')));
  const others = readFileSync(join(root, 'docs/index.html'), 'utf8') + readFileSync(join(root, 'docs/atlas.html'), 'utf8');
  const images = new Set(web.paintings.flatMap(({ thumb, image }) => [thumb, image.src]));
  for (const src of images) {
    assert.ok(existsSync(join(root, 'docs', src)), src);
    assert.ok(others.includes(src) || known.has(readFileSync(join(root, 'docs', src)).toString('base64')), `${src} is new artwork`);
  }
  assert.ok(!page.includes('Artworks') && !page.includes('data:image'));
  assert.deepEqual(web.mysteries.map(({ id }) => id), PUBLIC);
});

test('the page loads nothing from elsewhere and saves nothing', () => {
  for (const [, tag, url] of page.matchAll(/<(script|img|link|source|iframe)[^>]*?(?:src|href)="(https?:[^"]+)"/g)) {
    assert.ok(tag === 'link' && url.startsWith('https://yssf-c.github.io/Gallery-Glow/'), url);
  }
  const code = readFileSync(join(root, 'docs/where.js'), 'utf8') + readFileSync(join(root, 'docs/where-model.js'), 'utf8');
  for (const word of ['localStorage', 'sessionStorage', 'indexedDB', 'cookie', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'Audio(']) assert.ok(!code.includes(word), word);
});

test('words stay readable on every wall', () => {
  for (const { name, wall, on } of whole.paintings) assert.ok(contrast(wall, on) >= 4.5, name);
});

test('text from the casebook cannot become markup', () => {
  const game = structuredClone(web);
  game.mysteries[0].clue = '</script><img src=x onerror=alert(1)>';
  const html = buildPage(game);
  assert.ok(!html.includes('<img src=x'));
});
