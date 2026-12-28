import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../Anatomy/catalog.mjs';
import { build, publicImages } from './build.mjs';
import { header, withOrientation } from './fixtures.mjs';
import { cover, edgeOf, distanceMap, contrast, difference, hexToLab, inkOn, rgbToLab } from '../../docs/atlas-model.js';
import {
  amountOf, answer, colorAt, colorNames, inspect, labToHex, LIMITS, nameOf, palette, placeOf, rankByColor, rankByPalette, readColor,
  shareText, signature, strongest, tally, upright
} from '../../docs/atlas-match.js';

const page = build().files.get('docs/atlas.html');
const apart = (a, b) => difference(hexToLab(a), hexToLab(b));
// A picture made of colored areas, given as [hex, left, top, width, height] in fractions.
function picture(areas, width = 100, height = 80) {
  const labs = new Float32Array(width * height * 3).fill(NaN);
  for (const [hex, x, y, w, h] of areas) {
    for (let v = Math.round(y * height); v < Math.round((y + h) * height); v++) {
      for (let u = Math.round(x * width); u < Math.round((x + w) * width); u++) labs.set(hexToLab(hex), (v * width + u) * 3);
    }
  }
  return { labs, width, height };
}
const shelve = (id, areas) => {
  const points = tally(picture(areas));
  return { painting: { id }, points, pigments: areas.map(([hex, , , w, h]) => ({ lab: hexToLab(hex), share: w * h })) };
};

test('colors survive the way to OKLab and back', () => {
  for (let i = 0; i < 4096; i++) {
    const rgb = [i >> 8, i >> 4 & 15, i & 15].map(v => v * 17);
    const hex = `#${rgb.map(v => v.toString(16).padStart(2, '0')).join('')}`;
    assert.equal(labToHex(rgbToLab(...rgb)), hex);
  }
  // Out of reach for a screen: less vivid, but the same lightness and hue.
  const wild = [.6, .3, .1], [L, a, b] = hexToLab(labToHex(wild));
  assert.ok(Math.abs(L - .6) < .01 && Math.abs(Math.atan2(b, a) - Math.atan2(.1, .3)) < .03);
  for (let hue = 0; hue < 6.3; hue += .3) {
    const most = strongest(.6, hue), lab = [.6, most * Math.cos(hue), most * Math.sin(hue)];
    assert.ok(most > .05 && difference(hexToLab(labToHex(lab)), lab) < .006);
  }
});

test('a color can be typed the way people write it', () => {
  for (const [typed, hex] of [['#9DAC8C', '#9dac8c'], [' 9dac8c ', '#9dac8c'], ['#abc', '#aabbcc'], ['31, 122, 122', '#1f7a7a'], ['rgb(31 122 122)', '#1f7a7a'],
    ['Sage', '#9dac8c'], ['dusty-rose', '#bd8a8a'], ['GRAY', '#808080'], ['Pale gray', '#dcdcda']]) assert.equal(readColor(typed), hex, typed);
  for (const wrong of ['', '#12', '#12345', '#1234567', '256, 0, 0', '-1, 2, 3', 'rgb(1,2)', 'url(#abc)', 'constructor', '__proto__', '#ggg', 'x'.repeat(1e6), null, undefined, {}]) {
    assert.equal(readColor(wrong), null, String(wrong).slice(0, 20));
  }
});

test('every color has a name that could be meant', () => {
  assert.equal(new Set(colorNames.map(({ name }) => name)).size, colorNames.length);
  for (const { name, hex } of colorNames) {
    assert.match(hex, /^#[0-9a-f]{6}$/);
    assert.equal(nameOf(hexToLab(hex)), name);
    assert.equal(readColor(name), hex);
  }
  // Colors as they are found in rooms, not at the corners of a screen.
  let furthest = 0;
  for (let L = .15; L <= .97; L += .04) {
    for (let hue = 0; hue < 6.28; hue += .2) {
      for (const part of [0, .3, .6]) {
        const chroma = Math.min(.16, strongest(L, hue) * part), lab = [L, chroma * Math.cos(hue), chroma * Math.sin(hue)];
        furthest = Math.max(furthest, difference(lab, hexToLab(readColor(nameOf(lab)))));
      }
    }
  }
  assert.ok(furthest < .12, `the furthest name is ${furthest} away`);
});

test('text stays readable on any color a visitor brings', () => {
  for (let i = 0; i < 4096; i++) {
    const hex = `#${[i >> 8, i >> 4 & 15, i & 15].map(v => (v * 17).toString(16).padStart(2, '0')).join('')}`;
    assert.ok(contrast(hex, inkOn(hex)) >= 4.5, hex);
  }
});

test('a match is paint that is really there, and enough of it to see', () => {
  const half = tally(picture([['#7f9072', 0, 0, .5, 1], ['#1b2a4a', .5, 0, .5, 1]]));
  assert.ok(Math.abs(half.reduce((sum, v, i) => sum + (i % 4 === 3 ? v : 0), 0) - 1) < 1e-4);
  const sage = answer(half, hexToLab('#85957a'));
  assert.ok(apart(labToHex(sage.lab), '#7f9072') < .005 && Math.abs(sage.share - .5) < .01 && sage.apart < .03);
  // Between two colors, the answer is one of them and never their average.
  const split = tally(picture([['#d2281e', 0, 0, .5, 1], ['#1f4fb0', .5, 0, .5, 1]]));
  const between = labToHex(answer(split, rgbToLab(120, 60, 110)).lab);
  assert.ok(Math.min(apart(between, '#d2281e'), apart(between, '#1f4fb0')) < .01, between);
  // A stray pixel of the right color is not a match. A small coat of it is.
  const plain = ['#d9c8ab', 0, 0, 1, 1];
  const [speck, coat] = [.01, .07].map(size => answer(tally(picture([plain, ['#d2281e', .5, .5, size, size]])), hexToLab('#d2281e')));
  assert.ok(speck.away > .15, `a speck counts as ${speck.away}`);
  assert.ok(speck.apart > .15);
  for (const fraction of [.02, .03, .04, .05, .06]) {
    const match = answer(tally(picture([plain, ['#d2281e', .5, .5, fraction, fraction]], 100, 100)), hexToLab('#d2281e'));
    assert.equal(labToHex(match.lab), plain[0], fraction + ' fleck cannot represent the wall');
  }
  assert.ok(coat.away < .02 && coat.apart < .01);
  assert.ok(Math.abs(amountOf(half, hexToLab('#1b2a4a')) - .5) < .01);
});

test('the nearest color wins, and among equals the painting with more of it', () => {
  const ground = ['#d9c8ab', 0, 0, 1, 1];
  const shelf = [shelve('a little', [ground, ['#1f7a7a', 0, 0, .1, .1]]), shelve('a lot', [ground, ['#1f7a7a', 0, 0, .5, .6]]), shelve('blue', [ground, ['#2b6bd8', 0, 0, .9, .9]]), shelve('none', [ground])];
  assert.deepEqual(rankByColor(shelf, hexToLab('#1f7a7a')).map(({ painting }) => painting.id), ['a lot', 'a little', 'blue', 'none']);
  assert.equal(rankByColor(shelf, hexToLab('#3070d0'))[0].painting.id, 'blue');
});

test('a whole photo is matched on all its colors', () => {
  const room = picture([['#e2d6c3', 0, 0, 1, .7], ['#7a5638', 0, .7, 1, .3], ['#7f9072', .3, .4, .5, .35], ['#c99a2e', .4, .42, .1, .12]]);
  const points = tally(room, { focus: .6 }), colors = palette(points);
  assert.equal(colors.length, 4);
  for (const hex of ['#e2d6c3', '#7a5638', '#7f9072', '#c99a2e']) assert.ok(colors.some(({ lab }) => apart(labToHex(lab), hex) < .03), hex);
  assert.deepEqual(colors.map(({ lab }) => lab[0]), colors.map(({ lab }) => lab[0]).sort((a, b) => a - b), 'darkest first');
  assert.ok(apart(labToHex(signature(colors).lab), '#c99a2e') < .03);
  const shelf = [
    shelve('one of them', [['#d42a1e', 0, 0, 1, 1], ['#7f9072', 0, 0, .3, .3]]),
    shelve('all of them', [['#ddd2bf', 0, 0, 1, 1], ['#76543a', 0, .6, 1, .4], ['#82937a', 0, 0, .4, .4], ['#c4972f', .6, 0, .2, .2]]),
    shelve('none of them', [['#2c2fa6', 0, 0, 1, 1], ['#c2187a', 0, 0, .5, .5]])
  ];
  const ranked = rankByPalette(shelf, colors, points);
  assert.deepEqual(ranked.map(({ painting }) => painting.id), ['all of them', 'one of them', 'none of them']);
  assert.deepEqual(ranked.map(({ carried }) => carried), [4, 1, 0]);
});

test('a photo is summed up by what stands out in it', () => {
  const flower = palette(tally(picture([['#4c6a3c', 0, 0, 1, 1], ['#dba0a8', .3, .3, .4, .4]]), { focus: .6 }));
  assert.ok(apart(labToHex(signature(flower).lab), '#dba0a8') < .02, 'the flower, not its leaves');
  const cloth = palette(tally(picture([['#26364c', 0, 0, 1, 1], ['#d9cbb0', .2, 0, .06, 1], ['#d9cbb0', .7, 0, .06, 1]])));
  assert.equal(cloth.length, 2);
  assert.ok(apart(labToHex(signature(cloth).lab), '#26364c') < .02, 'the cloth, not its stripe');
  assert.equal(palette(tally(picture([['#26364c', 0, 0, 1, 1]]))).length, 1);
  assert.deepEqual(palette(tally(picture([]))), [], 'nothing at all');
});

test('a touch reads the color under it, not the grain or the edge', () => {
  const room = picture([['#e2d6c3', 0, 0, 1, 1], ['#7f9072', .5, 0, .5, 1]], 200, 160);
  let seed = 3;
  const grain = () => ((seed = seed * 16807 % 2147483647) / 2147483647 - .5) * .06;
  for (let i = 0; i < room.labs.length; i += 3) room.labs[i] += grain();
  assert.ok(apart(labToHex(colorAt(room, .75, .5)), '#7f9072') < .012);
  const edge = labToHex(colorAt(room, .503, .5));
  assert.ok(Math.min(apart(edge, '#7f9072'), apart(edge, '#e2d6c3')) < .03, `${edge} is neither side of the edge`);
  for (const [x, y] of [[0, 0], [1, 1], [-4, 9], [.5, .5]]) assert.ok(colorAt(room, x, y));
  assert.equal(colorAt(picture([]), .5, .5), null);
  const [x, y] = placeOf(room, hexToLab('#7f9072'));
  assert.ok(x > .5 && y >= 0 && y <= 1);
  assert.ok(placeOf(picture([['#7f9072', 0, 0, 1, 1]], 1, 1), hexToLab('#7f9072')).every(v => v >= 0 && v <= 1));
});

test('how much is said plainly', () => {
  assert.equal(shareText(.001), 'There is only a touch of it');
  assert.equal(shareText(.03), 'A little of the painting is this color');
  assert.equal(shareText(.261), 'About 26% of the painting is this color');
  assert.equal(shareText(.5), 'About half of the painting is this color');
  assert.equal(shareText(.99), 'Most of the painting is this color');
});

test('the size of a picture is known before it is unpacked', () => {
  const size = bytes => (({ type, width, height }) => [type, width, height])(inspect(bytes));
  assert.deepEqual(size(header.jpeg(4032, 3024)), ['jpeg', 4032, 3024]);
  assert.deepEqual(size(header.png(30_000, 20_000)), ['png', 30_000, 20_000]);
  assert.deepEqual(size(header.gif(320, 200)), ['gif', 320, 200]);
  assert.deepEqual(size(header.bmp(640, -480)), ['bmp', 640, 480]);
  assert.deepEqual(size(header.webp(16_000, 9_000)), ['webp', 16_000, 9_000]);
  assert.deepEqual(size(header.webp(800, 503, 'VP8 ')), ['webp', 800, 503]);
  assert.deepEqual(size(header.webp(801, 504, 'VP8L')), ['webp', 801, 504]);
  assert.deepEqual(size(header.heif('heic', [512, 512], [4032, 3024], [320, 240])), ['heic', 4032, 3024]);
  assert.deepEqual(size(header.heif('avif', [1200, 800])), ['avif', 1200, 800]);
  // The website's own pictures, as real files
  for (const data of publicImages().values()) assert.equal(inspect(data).width, 320);
  assert.deepEqual(size(readFileSync(join(root, 'docs/assets/birth-of-venus-1600.webp'))), ['webp', 1600, 1005]);
  for (const text of ['', 'hello', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>', '<html>'.repeat(20), '%PDF-1.7 and so on, for long enough to look at']) {
    assert.equal(inspect(Buffer.from(text)), null, text.slice(0, 12));
  }
  assert.ok(LIMITS.pixels * 4 <= 2 ** 28);
});

test('a photo’s own note about which way is up', () => {
  const jpeg = header.jpeg(640, 480);
  for (let orientation = 1; orientation <= 8; orientation++) {
    for (const little of [false, true]) {
      const file = withOrientation(jpeg, orientation, { little, padding: 130_000 });
      const facts = inspect(file);
      assert.deepEqual([facts.orientation, facts.width, facts.height], [orientation, 640, 480]);
      assert.equal(little ? file.readUInt16LE(facts.at) : file.readUInt16BE(facts.at), orientation, 'points at the note itself');
      assert.equal(inspect(file.subarray(0, 60_000)).more, true, 'asks for the rest');
    }
  }
  for (const odd of [0, 9, 65_535]) assert.equal(inspect(withOrientation(jpeg, odd)).orientation, 1);
  // Every corner of the picture lands on a corner of the upright one.
  for (let orientation = 1; orientation <= 8; orientation++) {
    const [a, b, c, d, e, f] = upright(orientation, 640, 480), size = orientation > 4 ? [480, 640] : [640, 480];
    const corners = [[0, 0], [640, 0], [640, 480], [0, 480]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
    assert.deepEqual(new Set(corners.map(corner => corner.map((v, i) => v / size[i]).join())), new Set(['0,0', '1,0', '1,1', '0,1']), `orientation ${orientation}`);
  }
});

test('damaged and hostile files are read without harm', () => {
  const good = [withOrientation(header.jpeg(640, 480), 6), withOrientation(header.jpeg(640, 480), 3, { little: true }), header.png(9, 9, { whole: true }), header.webp(9, 9), header.webp(9, 9, 'VP8L'), header.heif('heic', [9, 9], [90, 90]), header.gif(9, 9), header.bmp(9, 9)];
  let seed = 11;
  const random = below => (seed = seed * 16807 % 2147483647) % below;
  for (const file of good) {
    for (let length = 0; length <= file.length; length++) inspect(file.subarray(0, length));
    for (let i = 0; i < 4000; i++) {
      const bytes = Buffer.from(file);
      for (let k = 0; k <= random(4); k++) bytes[random(bytes.length)] = random(3) ? random(256) : 255;
      const facts = inspect(bytes);
      if (facts) assert.ok(facts.width >= 0 && facts.height >= 0 && (facts.orientation ?? 1) >= 1 && (facts.orientation ?? 1) <= 8 && (facts.at ?? 0) < bytes.length);
    }
  }
  // Notes that never end, or point past the end
  const endless = Buffer.alloc(200_000, 0xff);
  endless[1] = 0xd8;
  inspect(endless);
  inspect(Buffer.concat([Buffer.from([0xff, 0xd8]), ...Array.from({ length: 40_000 }, () => Buffer.from([0xff, 0xe1, 0, 2]))]));
});

test('the promise about photos is kept by the code as well as the words', () => {
  const read = name => readFileSync(join(root, 'docs', name), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const code = ['atlas-yours.js', 'atlas-match.js', 'atlas-sheet.js'].map(read).join('\n');
  for (const way of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'RTCPeer', 'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'document.cookie', 'createObjectURL', 'toDataURL', 'toBlob', 'FileReader', 'postMessage', 'BroadcastChannel', 'serviceWorker', 'import(', 'http:', 'https:']) {
    assert.ok(!code.includes(way), `${way} could carry a photo away`);
  }
  // The file's name is never read, and the history is told only that something was open.
  assert.ok(!/file\.name|webkitRelativePath|lastModified/.test(code));
  assert.deepEqual(code.match(/history\.\w+State\([^)]*\)/g), ["history.pushState({ ...history.state, yours: true }, '')"]);
  assert.match(page, /Content-Security-Policy" content="default-src 'self';[^"]*connect-src 'none'; form-action 'none'/);
  assert.match(readFileSync(join(root, 'Tools/Atlas/portable.mjs'), 'utf8'), /default-src \\'none\\';[^"]*form-action \\'none\\'/);
  assert.match(page, /<div class="bring" hidden>/, 'the door waits for the script that opens it');
});

test('transparent pixels stay covered and never widen the color mask', () => {
  const { labs } = picture([['#000000', 0, 0, .01, 1], ['#ffffff', 0, 0, .01, .5]]);
  const map = distanceMap(labs, hexToLab('#ffffff'));
  const edge = edgeOf(map);
  assert.ok(Number.isFinite(edge) && edge < .1);
  assert.equal(cover(map[0], edge), 0);
  assert.equal(cover(map[1], edge), 1);
  assert.equal(cover(map[7900], edge), 1);
  assert.ok(Number.isFinite(edgeOf(Float32Array.of(NaN))));
});

test('a late HEIF meta box wins over ispe in the compressed image bytes', () => {
  const photo = header.heif('avif', [64, 64], [1200, 900]);
  const data = Buffer.alloc(600000);
  data.writeUInt32BE(data.length);
  data.write('mdat', 4);
  data.writeUInt32BE(20, 12);
  data.write('ispe', 16);
  data.writeUInt32BE(40000, 24);
  data.writeUInt32BE(40000, 28);
  const late = Buffer.concat([photo.subarray(0,24), data, photo.subarray(24)]);
  assert.deepEqual(inspect(late.subarray(0, 2**19)), { type:'avif', width:0, height:0, more:true });
  assert.deepEqual(inspect(late), { type:'avif', width:1200, height:900 });
});

test('distance selection agrees exactly with sorting and preserves every pixel', () => {
  let seed = 17;
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
  for (const size of [0, 1, 49, 50, 51, 100, 3001, 257280]) {
    for (const make of [() => .4, () => random() * 2, () => .095 + random() / 10000,
      () => random() < .5 ? NaN : random() + .1, () => random() < .1 ? 0 : .5]) {
      const map = Float32Array.from({ length: size + 3 }, make).subarray(3);
      const original = map.slice();
      const sorted = map.filter(Number.isFinite).sort();
      assert.equal(edgeOf(map), Math.max(.095, sorted[Math.floor(sorted.length / 50)] ?? 0));
      assert.deepEqual(map, original);
    }
  }
});
