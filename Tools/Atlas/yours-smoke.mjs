#!/usr/bin/env node
// Brings invented photos to "Start with a photo of yours" in a real browser, on the
// served page and in the single file, and checks that nothing of them gets out.
//
//   node Tools/Atlas/portable.mjs output/Follow-a-color.html
//   PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
//     node Tools/Atlas/yours-smoke.mjs output/Follow-a-color.html [folder for proofs]
//
// Every photo is drawn here, so no picture of anyone is needed or kept. One scenario
// runs at a time. ONLY="part of a name" runs some of them.
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, open as openFile, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from '../Anatomy/catalog.mjs';
import { difference, hexToLab } from '../../docs/atlas-model.js';
import { header, withOrientation } from './fixtures.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const proofs = process.argv[3];
if (proofs) await mkdir(proofs, { recursive: true });
const work = await mkdtemp(join(tmpdir(), 'yours-'));
// A copy in a folder of its own, so the file cannot lean on anything beside it.
const alone = join(work, 'a fresh folder');
await mkdir(alone);
await copyFile(resolve(process.argv[2] ?? join(root, 'output/Follow-a-color.html')), join(alone, 'atlas.html'));
const packed = pathToFileURL(join(alone, 'atlas.html')).href;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const received = [];
const server = http.createServer(async (request, response) => {
  received.push({ url: request.url, method: request.method, length: Number(request.headers['content-length'] ?? 0) });
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://local').pathname));
  try { response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join(root, 'docs', path))); }
  catch { response.writeHead(404).end(); }
});
await new Promise(ready => server.listen(0, '127.0.0.1', ready));
const served = `http://127.0.0.1:${server.address().port}/atlas.html`;
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--disable-dev-shm-usage'] });
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const still = { reducedMotion: 'reduce' };

// Counts every way out of a page, so a test can say that none was taken.
function watch() {
  const leaks = window.leaks = { createImageBitmap: 0 };
  const count = (owner, name) => {
    const real = owner?.[name];
    if (!real) return;
    leaks[name] = 0;
    owner[name] = new Proxy(real, { apply(...call) { leaks[name]++; return Reflect.apply(...call); }, construct(...call) { leaks[name]++; return Reflect.construct(...call); } });
  };
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'RTCPeerConnection', 'createImageBitmap']) count(window, name);
  count(Navigator.prototype, 'sendBeacon');
  count(URL, 'createObjectURL');
  count(HTMLCanvasElement.prototype, 'toDataURL');
  count(HTMLCanvasElement.prototype, 'toBlob');
  count(Worker.prototype, 'postMessage');
  count(Storage.prototype, 'setItem');
}

async function open(url = served, options = {}, before = null) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', ...options });
  await context.addInitScript(watch);
  if (before) await context.addInitScript(before);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.problems = [];
  page.requests = [];
  page.on('pageerror', error => page.problems.push(error.message));
  page.on('console', message => message.type() === 'error' && page.problems.push(message.text().slice(0, 300)));
  page.on('request', request => { if (!/^(data|file):/.test(request.url())) page.requests.push(request.url()); });
  // Listening only starts to work a moment later, so begin before anything can be pressed.
  page.on('filechooser', () => {});
  await page.goto(url);
  await page.waitForSelector('.bring:not([hidden])');
  return page;
}
const shot = (page, name) => proofs && page.screenshot({ path: join(proofs, `yours-${name}.png`) });

/* Photos nobody took */

// Drawn in the browser and handed over as a file, with a name to look for later.
const NAME = 'IMG_private_living_room_8841';
async function photo(kind, { type = 'image/jpeg', width = 1200, height = 900, name = NAME } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const data = await page.evaluate(([kind, type, width, height]) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const c = canvas.getContext('2d');
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const box = (color, x, y, w, h, r = 0) => { c.fillStyle = color; c.beginPath(); c.roundRect(x * width, y * height, w * width, h * height, r * width); c.fill(); };
    const shade = (x, y, w, h, from, to) => {
      const fade = c.createLinearGradient(0, y * height, 0, (y + h) * height);
      fade.addColorStop(0, from); fade.addColorStop(1, to);
      c.fillStyle = fade; c.fillRect(x * width, y * height, w * width, h * height);
    };
    if (kind === 'room') {
      box('#e2d6c3', 0, 0, 1, .7); shade(0, 0, 1, .7, 'rgb(255 250 235 / 35%)', 'rgb(90 70 50 / 18%)');
      box('#7a5638', 0, .7, 1, .3); shade(0, .7, 1, .3, 'rgb(0 0 0 / 5%)', 'rgb(0 0 0 / 35%)');
      box('#f4f2ec', .06, .1, .2, .36); box('#cfdde2', .075, .125, .17, .31);
      box('#7f9072', .3, .44, .58, .3, .03); shade(.3, .44, .58, .3, 'rgb(255 255 255 / 12%)', 'rgb(0 0 0 / 22%)');
      box('#8c9d7e', .27, .53, .64, .24, .03); shade(.29, .56, .6, .2, 'rgb(255 255 255 / 8%)', 'rgb(0 0 0 / 16%)');
      box('#c99a2e', .38, .46, .11, .14, .02); box('#2c3a52', .7, .47, .1, .13, .02);
      box('#dcc9a8', .2, .84, .6, .1, .04);
    } else if (kind === 'flower') {
      box('#4c6a3c', 0, 0, 1, 1); shade(0, 0, 1, 1, 'rgb(170 190 120 / 40%)', 'rgb(10 30 10 / 45%)');
      for (let i = 0; i < 9; i++) {
        c.save(); c.translate(width * .5, height * .48); c.rotate(i / 9 * Math.PI * 2);
        const petal = c.createLinearGradient(0, 0, 0, -height * .4);
        petal.addColorStop(0, '#a34a63'); petal.addColorStop(.6, '#dba0a8'); petal.addColorStop(1, '#eecbc9');
        c.fillStyle = petal; c.beginPath(); c.ellipse(0, -height * .2, width * .075, height * .2, 0, 0, 7); c.fill(); c.restore();
      }
      c.fillStyle = '#d3a03a'; c.beginPath(); c.arc(width * .5, height * .48, width * .05, 0, 7); c.fill();
    } else if (kind === 'fabric') {
      box('#26364c', 0, 0, 1, 1);
      for (let x = 0; x < 1; x += .1) box('#d9cbb0', x, 0, .018, 1);
      for (let y = 0; y < height; y += 6) { c.fillStyle = 'rgb(255 255 255 / 5%)'; c.fillRect(0, y, width, 2); }
    } else if (kind === 'corners') {
      box('#ffffff', 0, 0, 1, 1); box('#c8102e', 0, 0, .4, .4); box('#00843d', .6, 0, .4, .4); box('#1f4fb0', 0, .6, .4, .4); box('#111111', .6, .6, .4, .4);
    } else if (kind === 'clear') {
      // Nothing at all
    } else box(kind, 0, 0, 1, 1);
    if (['room', 'flower', 'fabric'].includes(kind)) {
      const image = c.getImageData(0, 0, width, height);
      for (let i = 0; i < image.data.length; i += 4) { const grain = (random() - .5) * 16; for (let k = 0; k < 3; k++) image.data[i + k] += grain; }
      c.putImageData(image, 0, 0);
    }
    return canvas.toDataURL(type, .92).split(',')[1];
  }, [kind, type, width, height]);
  await context.close();
  return { name: `${name}.${type.split('/')[1]}`, mimeType: type, buffer: Buffer.from(data, 'base64') };
}

/* Bringing one */

const input = 'dialog.yours + input[type=file]';
const bring = (page, file) => page.setInputFiles(input, file);
const settled = page => page.waitForFunction(() => document.querySelector('.yours[open]:not([aria-busy]):not(.is-live) .yours-rail li'));
const wall = page => page.evaluate(() => {
  const text = selector => document.querySelector(`.yours ${selector}`)?.textContent.trim();
  const style = selector => document.querySelector(`.yours ${selector}`).style;
  return {
    title: text('h2'), name: text('.mine .wall-name'), hex: document.querySelector('.code input').value, hint: text('.yours-hint'),
    paint: text('.theirs .wall-name'), painting: document.querySelector('.theirs').dataset.painting, amount: text('.amount'),
    theirs: style('.theirs').getPropertyValue('--c'), rail: [...document.querySelectorAll('.yours-rail li b')].map(b => b.textContent),
    point: [style('.point').left, style('.point').top].map(parseFloat)
  };
});
const resting = page => page.waitForFunction(() => !document.querySelector('.yours .art canvas:not(.picture)') && !document.querySelector('.yours').getAnimations({ subtree: true }).some(({ playState }) => playState === 'running'));
const chips = page => page.locator('.mine .chip').evaluateAll(all => all.map(chip => [chip.textContent, chip.style.getPropertyValue('--c')]));
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const apart = (a, b) => difference(hexToLab(a), hexToLab(b));
const near = (a, b, by = 24) => assert.ok(rgb(a).every((v, i) => Math.abs(v - rgb(b)[i]) <= by), `${a} is not close to ${b}`);
// Where on screen a fraction of the picture is.
const spot = async (page, x, y) => { const box = await page.locator('.picker .picture').boundingBox(); return [box.x + box.width * x, box.y + box.height * y]; };

const scenarios = {
  async 'a room, a flower and a fabric find paintings that go with them'() {
    const page = await open();
    await shot(page, 'door');
    await bring(page, await photo('room'));
    await settled(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'yours-title');
    const room = await chips(page);
    assert.equal(room.length, 4);
    for (const color of ['#c99a2e', '#8a997d', '#63462e']) assert.ok(room.some(([, hex]) => apart(hex, color) < .05), `${color} is missing from ${room}`);
    assert.equal((await wall(page)).name, 'Mustard', 'opens on the cushion, not the wall behind it');
    // Both pictures drain to the color they share, then fill again.
    await page.waitForFunction(() => document.querySelectorAll('.yours .art canvas:not(.picture)').length === 2);
    await page.waitForFunction(() => [...document.querySelectorAll('.yours .art canvas:not(.picture)')].every(canvas => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i];
      return sum / data.length * 4 / 255 > .8;
    }));
    await shot(page, 'room-drained');
    await resting(page);
    await shot(page, 'room');
    await page.emulateMedia(still);
    await page.mouse.click(...await spot(page, .6, .68));
    await settled(page);
    const sofa = await wall(page);
    near(sofa.hex, '#83937a', 30);
    assert.ok(apart(sofa.hex, sofa.theirs) < .05, `${sofa.painting} does not have the sofa`);
    await page.getByRole('radio', { name: 'The whole photo' }).check();
    await settled(page);
    const whole = await wall(page);
    assert.match(whole.title, /^(All|Three) (four )?of your (four )?colors are in this one\.$/);
    assert.equal(await page.locator('.meet li').count(), 4);
    await shot(page, 'room-whole');
    // One of the photo's colors keeps the painting. A touch elsewhere asks about that color alone.
    await page.locator('.mine .chip').nth(0).click();
    await settled(page);
    assert.equal((await wall(page)).painting, whole.painting);
    await page.mouse.click(...await spot(page, .75, .53));
    await settled(page);
    assert.ok(await page.getByRole('radio', { name: 'This color' }).isChecked());
    assert.equal(await page.locator('.meet').isVisible(), false);
    assert.ok(apart((await wall(page)).hex, '#2c3a52') < .06, 'the navy cushion');
    await bring(page, await photo('flower'));
    await settled(page);
    await shot(page, 'flower');
    assert.ok(apart((await wall(page)).hex, '#d6a0a8') < .09, 'opens on the petals, not the leaves');
    await bring(page, await photo('fabric'));
    await settled(page);
    await shot(page, 'fabric');
    assert.equal((await chips(page)).length, 2, 'a striped cloth has two colors');
    assert.ok(apart((await wall(page)).hex, '#29394e') < .05, 'opens on the cloth, not the stripe');
    return page;
  },
  async 'a phone, by touch'() {
    const page = await open(packed, { ...phone, ...still });
    await shot(page, 'phone-door');
    await bring(page, await photo('flower', { width: 900, height: 1200 }));
    await settled(page);
    await shot(page, 'phone-flower');
    const session = await page.context().newCDPSession(page);
    const touch = async (type, x, y) => {
      const at = type === 'touchEnd' ? [] : [Object.fromEntries((await spot(page, x, y)).map((v, i) => ['xy'[i], v]))];
      await session.send('Input.dispatchTouchEvent', { type, touchPoints: at });
    };
    const top = await page.evaluate(() => document.querySelector('.yours').scrollTop);
    await touch('touchStart', .3, .2);
    await touch('touchMove', .4, .3);
    await touch('touchMove', .5, .48);
    await page.waitForFunction(() => document.querySelector('.is-touched') && document.querySelector('.is-live') && document.querySelector('.point').style.top.startsWith('48'));
    assert.ok(await page.evaluate(() => document.querySelector('.theirs .art').getBoundingClientRect().top < innerHeight * .8), 'the painting is in view while choosing');
    await shot(page, 'phone-touching');
    await touch('touchEnd');
    await settled(page);
    assert.ok(apart((await wall(page)).hex, '#d3a03a') < .04, 'the middle of the flower');
    assert.equal(await page.evaluate(() => document.querySelector('.yours').scrollTop), top, 'choosing does not scroll');
    // A painting further down the list comes up to its wall.
    await page.locator('.yours-rail li button').nth(4).tap();
    await page.waitForFunction(() => { const { top } = document.querySelector('.theirs').getBoundingClientRect(); return top > -2 && top < innerHeight / 2; });
    assert.equal((await wall(page)).painting, await page.evaluate(() => document.querySelector('.theirs').dataset.painting));
    return page;
  },
  async 'every width, with every shape of photo'() {
    const page = await open(served, { ...still });
    const shapes = { tall: await photo('room', { width: 600, height: 1300 }), wide: await photo('room', { width: 2400, height: 700 }), usual: await photo('room') };
    for (const [shape, file] of Object.entries(shapes)) {
      await bring(page, file);
      await settled(page);
      await page.getByRole('radio', { name: 'The whole photo' }).check();
      for (const [width, height] of [[320, 568], [390, 844], [568, 320], [768, 1024], [1121, 700], [1440, 900], [2200, 1200]]) {
        await page.setViewportSize({ width, height });
        const found = await page.evaluate(() => {
          const problems = [], dialog = document.querySelector('.yours');
          if (dialog.scrollWidth > dialog.clientWidth) problems.push('it scrolls sideways');
          for (const part of dialog.querySelectorAll('h2, h3, p, b, .meet span, .follow, .yours-by label')) {
            if (!part.classList.contains('unseen') && part.offsetWidth > 1 && part.scrollWidth > part.clientWidth + 1) problems.push(`cut off: ${part.textContent}`);
          }
          for (const button of dialog.querySelectorAll('button, .yours-by label, .code input')) {
            const { width, height } = button.getBoundingClientRect();
            if (width && (width < 43.5 || height < 43.5)) problems.push(`${button.className} ${button.textContent.trim()} is ${width.toFixed()} x ${height.toFixed()}`);
          }
          const { width, height } = document.querySelector('.picture').getBoundingClientRect(), { width: w, height: h } = document.querySelector('.picture');
          if (Math.abs(width / height - w / h) > w / h * .03) problems.push(`the photo is stretched to ${width} x ${height}`);
          return problems;
        });
        assert.deepEqual(found, [], `${shape} at ${width} x ${height}`);
        if (shape !== 'wide' && [320, 390].includes(width)) await shot(page, `${shape}-${width}`);
      }
    }
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.yours').open);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      await page.click('.bring-color');
      await settled(page);
      await shot(page, `chart-${width}`);
    }
    return page;
  },
  async 'whichever way the camera was held'() {
    const page = await open(served, still);
    const jpeg = (await photo('corners', { width: 640, height: 480 })).buffer;
    // Clockwise from the top left, worked out by hand from the EXIF standard.
    const [R, G, K, B] = ['#c8102e', '#00843d', '#111111', '#1f4fb0'];
    const expected = { 1: [R, G, K, B], 2: [G, R, B, K], 3: [K, B, R, G], 4: [B, K, G, R], 5: [R, B, K, G], 6: [B, R, G, K], 7: [K, G, R, B], 8: [G, K, B, R] };
    for (let orientation = 1; orientation <= 8; orientation++) {
      const buffer = withOrientation(jpeg, orientation, { little: orientation % 2 === 0, padding: orientation === 6 ? 700_000 : 0 });
      await bring(page, { name: 'turned.jpg', mimeType: 'image/jpeg', buffer });
      await settled(page);
      const { size, corners, browser: agreed } = await page.evaluate(async data => {
        const read = canvas => [[.15, .15], [.85, .15], [.85, .85], [.15, .85]].map(([x, y]) => `#${[...canvas.getContext('2d').getImageData(x * canvas.width, y * canvas.height, 1, 1).data].slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('')}`);
        const image = new Image();
        image.src = `data:image/jpeg;base64,${data}`;
        await image.decode();
        const own = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
        own.getContext('2d').drawImage(image, 0, 0);
        const canvas = document.querySelector('.picture');
        return { size: [canvas.width, canvas.height], corners: read(canvas), browser: read(own) };
      }, buffer.toString('base64'));
      assert.deepEqual(size, orientation > 4 ? [480, 640] : [640, 480], `orientation ${orientation}`);
      corners.forEach((hex, i) => near(hex, expected[orientation][i], 14));
      agreed.forEach((hex, i) => near(hex, expected[orientation][i], 14));
    }
    return page;
  },
  async 'files that are not photos, or far too much of one'() {
    const page = await open(served, still);
    const file = (name, mimeType, content) => ({ name, mimeType, buffer: Buffer.from(content) });
    const fails = async (what, message, label) => {
      await bring(page, what);
      await page.waitForFunction(() => document.querySelector('.yours[open]:not([aria-busy]) .yours-hint'));
      const { hint } = await wall(page);
      assert.match(hint, message, label);
      await page.waitForFunction(text => document.querySelector('.yours > [role=status]').textContent .startsWith(text), hint);
    };
    const decoded = () => page.evaluate(() => window.leaks.createImageBitmap);
    await fails(file('notes.jpg', 'image/jpeg', 'Not a picture at all, whatever its name says.'), /isn’t a photo/, 'text');
    assert.equal(await page.locator('.picker').getAttribute('aria-label'), 'Color chart', 'something still works');
    await shot(page, 'not-a-photo');
    await fails(file('empty.png', 'image/png', ''), /isn’t a photo/, 'empty');
    await fails(file('drawing.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><image href="https://example.com/x.png"/></svg>'), /isn’t a photo/, 'svg');
    await fails({ name: 'vast.png', mimeType: 'image/png', buffer: header.png(30_000, 30_000, { whole: true }) }, /900 megapixels/, 'a small file that unpacks to a gigabyte');
    await fails({ name: 'long.png', mimeType: 'image/png', buffer: header.png(4_000_000, 2, { whole: true }) }, /megapixels/, 'a long thread');
    const heavy = join(work, 'heavy.jpg');
    const handle = await openFile(heavy, 'w');
    await handle.truncate(61e6);
    await handle.close();
    await fails(heavy, /larger than 60 MB/, 'heavy');
    assert.equal(await decoded(), 0, 'none of these reached the decoder');
    await fails({ name: 'phone.heic', mimeType: 'image/heic', buffer: header.heif('heic', [512, 512], [4032, 3024]) }, /HEIC/, 'heic');
    await fails({ name: 'cut.jpg', mimeType: 'image/jpeg', buffer: header.jpeg(800, 600) }, /couldn’t be opened/, 'a header alone');
    await fails(await photo('clear', { type: 'image/png' }), /nothing to see/, 'transparent');
    // A good photo still works after all that, and a bad one leaves it hanging.
    await bring(page, await photo('room'));
    await settled(page);
    const before = await wall(page);
    await fails(file('notes.jpg', 'image/jpeg', 'Still not a picture, though it is long enough.'), /isn’t a photo/, 'text');
    assert.deepEqual({ ...await wall(page), hint: '' }, { ...before, hint: '' });
    for (const [width, height] of [[1, 1], [3000, 2], [5000, 3000]]) {
      await bring(page, await photo('#7f9072', { type: 'image/png', width, height }));
      await settled(page);
      assert.equal((await wall(page)).hex, '#7f9072');
      assert.ok(await page.evaluate(() => Math.max(document.querySelector('.picture').width, document.querySelector('.picture').height) <= 1280));
    }
    return page;
  },
  async 'nothing of the photo gets out'() {
    // The same visit twice, with a photo and without. What it saves must be the same.
    const saved = {};
    for (const [kind, url] of [['served', served], ['packed', packed]]) {
      for (const withPhoto of [false, true]) {
        const page = await open(url, { ...still, viewport: { width: 1000, height: 800 } });
        const stored = () => page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie,
          location.protocol === 'file:' ? [] : await indexedDB.databases(), window.caches && location.protocol !== 'file:' ? await caches.keys() : []]));
        const before = await stored();
        let target = 'cliffs-at-pourville-1';
        if (withPhoto) {
          received.length = 0;
          await page.evaluate(() => { for (const name in window.leaks) window.leaks[name] = 0; });
          await bring(page, await photo('room'));
          await settled(page);
          await page.mouse.click(...await spot(page, .6, .68));
          await settled(page);
          const { hex } = await wall(page);
          const state = JSON.stringify(await page.evaluate(() => [history.state, location.href, document.title]));
          for (const secret of [hex.slice(1), NAME, 'data:image/png', 'photo']) assert.ok(!state.includes(secret), `the history mentions ${secret}`);
          const outside = await page.evaluate(() => document.documentElement.outerHTML.includes('private_living_room') || document.querySelector('dialog.yours + input').files.length);
          assert.ok(!outside, 'the page does not keep the file or its name');
          await page.locator('.follow[data-follow]').evaluate((button, id) => { button.dataset.follow = id; }, target);
          await page.locator('.yours .follow').click();
          await page.waitForFunction(id => location.hash === `#follow=${id}`, target);
          assert.equal(await page.evaluate(() => document.querySelector('.yours').childNodes.length), 0, 'closing empties the walls');
          assert.equal(await page.evaluate(() => document.activeElement.id), 'pair-title');
          assert.deepEqual(await page.evaluate(() => history.state), { route: [target] });
          assert.deepEqual(await page.evaluate(() => ({ ...window.leaks, createImageBitmap: 0 })), { fetch: 0, XMLHttpRequest: 0, sendBeacon: 0, WebSocket: 0, EventSource: 0, RTCPeerConnection: 0, createObjectURL: 0, toDataURL: 0, toBlob: 0, postMessage: 0, setItem: 0, createImageBitmap: 0 });
          for (const { url, method, length } of received) {
            assert.equal(method, 'GET');
            assert.equal(length, 0);
            assert.match(url, /^\/assets\/[\w/.-]+\.(jpg|webp)$/, 'only pictures the site already has are asked for');
          }
        } else await page.evaluate(id => document.querySelector(`.tile[data-swatch="${id}"]`).click(), target);
        await page.waitForFunction(id => document.querySelector('.wall .chip[aria-current]').dataset.swatch === id, target);
        await page.locator('.stage .follow').click();
        await page.click('.make-show');
        await page.focus('.room');
        await page.keyboard.press('End');
        for (const name of ['Save the poster', 'Save the room']) {
          const coming = page.waitForEvent('download');
          await page.getByRole('button', { name }).click();
          const bytes = await readFile(await (await coming).path());
          const key = `${kind} ${name}`;
          if (withPhoto) assert.ok(bytes.equals(saved[key]), `${key} differs after a photo`);
          else saved[key] = bytes;
        }
        assert.equal(await stored(), before, 'nothing is stored');
        assert.deepEqual(page.problems, []);
        assert.ok(page.requests.every(url => url.startsWith(served.replace('atlas.html', '')) || url.startsWith('blob:')), String(page.requests));
        await page.context().close();
      }
    }
  },
  async 'the browser itself refuses to send anything'() {
    const page = await open();
    const refused = await page.evaluate(async () => {
      const tries = { fetch: () => fetch('/collect', { method: 'POST', body: 'x' }), away: () => fetch('https://example.com/', { mode: 'no-cors' }) };
      const failed = [];
      for (const [name, run] of Object.entries(tries)) await run().catch(() => failed.push(name));
      const image = new Image();
      await new Promise(resolve => { image.onerror = resolve; image.onload = resolve; image.src = 'https://example.com/pixel.png'; });
      return [...failed, image.naturalWidth ? '' : 'image'];
    });
    assert.deepEqual(refused, ['fetch', 'away', 'image']);
    assert.ok(!received.some(({ method }) => method !== 'GET'));
    page.problems.length = 0;
    return page;
  },
  async 'the keyboard alone'() {
    const page = await open(served, still);
    await page.focus('.bring-photo');
    const choosing = page.waitForEvent('filechooser');
    await page.keyboard.press('Enter');
    await (await choosing).setFiles(await photo('room'));
    await settled(page);
    const names = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const name = await page.evaluate(() => {
        const at = document.activeElement;
        return at.closest('.yours') ? at.ariaLabel ?? at.labels?.[0]?.textContent.trim() ?? at.textContent.trim() : null;
      });
      if (name === null) continue;
      if (names.includes(name)) break;
      names.push(name);
    }
    assert.deepEqual(names.slice(0, 4), ['Show only this color', 'Close and let the photo go', 'Move across the photo', 'Move down the photo']);
    assert.ok(names.every(Boolean) && names.includes('Code or name') && names.some(name => name.startsWith('Follow this color')) && names.includes('Choose another photo'), names.join(', '));
    await page.focus('[data-axis=x]');
    const start = (await wall(page)).point;
    for (const key of ['ArrowRight', 'ArrowDown', 'Shift+ArrowDown']) await page.keyboard.press(key);
    const moved = (await wall(page)).point;
    assert.deepEqual(moved.map((v, i) => Math.round(v - start[i])), [1, 11]);
    assert.match(await page.getAttribute('[data-axis=x]', 'aria-valuetext'), /^[A-Z][a-z ]+, #[0-9a-f]{6}$/);
    await page.keyboard.press('Home');
    assert.equal((await wall(page)).point[0], 0);
    await settled(page);
    await page.waitForFunction(() => /\. .+, \d{4}\./.test(document.querySelector('.yours > [role=status]').textContent));
    const ring = await page.evaluate(() => getComputedStyle(document.querySelector('.point')).boxShadow);
    assert.ok(ring.includes('8px'), 'the marker shows it has the keyboard');
    await shot(page, 'keyboard');
    // Typing a color
    await page.focus('.code input');
    for (const [typed, hex] of [['Sage', '#9dac8c'], ['#ABC', '#aabbcc'], ['rgb(31, 122, 122)', '#1f7a7a'], ['rebeccapurple', '#663399']]) {
      await page.fill('.code input', typed);
      await page.keyboard.press('Enter');
      await page.waitForFunction(hex => document.querySelector('.code input').value === hex, hex);
      assert.ok(await page.evaluate(() => document.activeElement.matches('.code input')));
    }
    for (const nonsense of ['the blue one', 'url(https://example.com)', 'var(--gold)', '#12345', '300, 0, 0', '<img src=x>']) {
      await page.fill('.code input', nonsense);
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('.code input').getAttribute('aria-invalid') === 'true');
      assert.equal((await wall(page)).name, 'Violet', 'the wall keeps its color');
      assert.match((await wall(page)).hint, /^Try a code/);
      await page.fill('.code input', '#663399');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('.code input').hasAttribute('aria-invalid'));
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.yours').open);
    assert.ok(await page.evaluate(() => document.activeElement.matches('.bring-photo')), 'focus returns to the door');
    await page.waitForFunction(() => !history.state.yours);
    // Going back leaves the same way.
    await page.focus('.bring-color');
    await page.keyboard.press('Enter');
    await settled(page);
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector('.yours').open);
    assert.equal(await page.evaluate(() => location.hash), '');
    return page;
  },
  async 'replacing a picture resets focus and leaves the picker free after Escape'() {
    const page = await open(packed, still);
    await page.click('.bring-color');
    await settled(page);
    await page.mouse.move(...await spot(page, .25, .25));
    await page.mouse.down();
    await page.mouse.move(...await spot(page, .55, .55));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.yours').open && !history.state.yours);
    await page.mouse.up();
    await page.goForward();
    await page.waitForFunction(() => history.state?.yours);
    await page.click('.bring-color');
    await settled(page);
    const prev = await wall(page);
    await page.mouse.click(...await spot(page, .9, .2));
    await settled(page);
    assert.notEqual((await wall(page)).hex, prev.hex);
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector('.yours').open);
    // Closing and reopening in the same turn keeps the new walls.
    await page.evaluate(() => {
      document.querySelector('.bring-color').click();
      document.querySelector('.yours-close').click();
      document.querySelector('.bring-color').click();
    });
    await settled(page);
    await page.waitForTimeout(100);
    assert.ok(await page.isVisible('.yours .picker'));
    await bring(page, await photo('room'));
    await settled(page);
    await page.fill('.code input', '#39ff14');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.point[hidden]', { state: 'attached' });
    for (const axis of ['x', 'y']) {
      assert.match(await page.getAttribute(`[data-axis=${axis}]`, 'aria-valuetext'), /Outside this photo/);
    }
    await page.focus('[data-axis=y]');
    await page.keyboard.press('PageUp');
    assert.equal(await page.inputValue('[data-axis=y]'), '40');
    await page.keyboard.press('PageDown');
    assert.equal(await page.inputValue('[data-axis=y]'), '50');
    await page.setViewportSize({ width: 390, height: 760 });
    await page.click('.yours-chart');
    await settled(page);
    assert.equal(await page.evaluate(() => document.querySelector('.yours').scrollTop), 0);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !history.state?.yours);
    return page;
  },
  async 'a color without a photo'() {
    const page = await open(packed, still);
    await page.click('.bring-color');
    await settled(page);
    await shot(page, 'chart');
    assert.equal((await wall(page)).name, 'Sage');
    assert.equal(await page.locator('.yours-by').isVisible(), false, 'there is no whole photo to match');
    assert.equal(await page.locator('.yours-chart').isVisible(), false);
    await page.mouse.click(...await spot(page, .55, .4));
    await settled(page);
    const soft = await wall(page);
    await page.getByRole('button', { name: 'Strong' }).click();
    await settled(page);
    const strong = await wall(page);
    const chroma = hex => Math.hypot(...hexToLab(hex).slice(1));
    assert.ok(chroma(strong.hex) > chroma(soft.hex) * 1.6, `${soft.hex} to ${strong.hex}`);
    assert.ok(Math.abs(hexToLab(strong.hex)[0] - hexToLab(soft.hex)[0]) < .03, 'as light as before');
    await page.fill('.code input', '#39ff14');
    await page.keyboard.press('Enter');
    await settled(page);
    assert.match((await wall(page)).title, /^Nobody here painted quite that color/);
    await shot(page, 'neon');
    // From the painting it found, the usual route begins.
    await page.fill('.code input', 'sage');
    await page.keyboard.press('Enter');
    await settled(page);
    const { painting } = await wall(page);
    await page.locator('.yours .follow').click();
    await page.waitForFunction(id => location.hash.startsWith(`#follow=${id}-`), painting);
    await page.locator('.stage .follow').click();
    await page.waitForFunction(() => document.querySelectorAll('.route li').length === 2);
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector('.route:not([hidden])'));
    return page;
  },
  async 'the collection answers every one of its own colors'() {
    const page = await open(served, still);
    const own = await page.evaluate(() => JSON.parse(document.querySelector('#atlas-data').textContent).paintings.flatMap(({ title, colors }) => colors.map(({ hex }) => ({ title, hex }))));
    await page.click('.bring-color');
    await settled(page);
    let listed = 0, sum = 0;
    const answers = await page.evaluate(all => all.map(({ hex }) => {
      const input = document.querySelector('.code input');
      input.value = hex;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { theirs: document.querySelector('.theirs').style.getPropertyValue('--c'), rail: [...document.querySelectorAll('.yours-rail li b')].map(b => b.textContent) };
    }), own);
    for (const [i, { title, hex }] of own.entries()) {
      const { theirs, rail } = answers[i];
      const by = apart(hex, theirs);
      assert.ok(by < .06, `${hex} from ${title} found ${theirs}`);
      sum += by;
      listed += rail.includes(title);
    }
    assert.ok(sum / own.length < .015, `on average ${sum / own.length} away`);
    assert.ok(listed >= own.length * .85, `${listed} of ${own.length} find the painting they came from`);
    console.log(`        ${own.length} colors, ${(sum / own.length).toFixed(4)} away on average, ${listed} list the painting they came from`);
    return page;
  },
  async 'dropping, pasting and changing your mind'() {
    const page = await open(served, still);
    const [room, flower] = [await photo('room'), await photo('flower')];
    const give = (type, file, text) => page.evaluate(async ([type, data, mime, text]) => {
      const carried = new DataTransfer();
      if (data) carried.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'x.jpg', { type: mime }));
      if (text) carried.setData('text/plain', text);
      const event = type === 'paste' ? new ClipboardEvent('paste', { clipboardData: carried, bubbles: true, cancelable: true })
        : new DragEvent(type, { dataTransfer: carried, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    }, [type, file?.buffer.toString('base64'), file?.mimeType, text]);
    await give('dragenter', room);
    assert.ok(await page.evaluate(() => getComputedStyle(document.body, '::after').content.includes('Let go')));
    await shot(page, 'dropping');
    assert.ok(await give('dragover', room));
    assert.ok(await give('drop', room));
    await settled(page);
    assert.equal((await wall(page)).name, 'Mustard');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('atlas-dropping')), false);
    await give('paste', flower);
    await settled(page);
    assert.equal((await wall(page)).name, 'Pink');
    await give('paste', null, '#1f7a7a');
    await settled(page);
    assert.equal((await wall(page)).hex, '#1f7a7a');
    // Two at once: the second is the one that hangs.
    await page.evaluate(([a, b]) => {
      const input = document.querySelector('dialog.yours + input');
      for (const data of [a, b]) {
        const carried = new DataTransfer();
        carried.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'x.jpg', { type: 'image/jpeg' }));
        input.files = carried.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, [flower, room].map(({ buffer }) => buffer.toString('base64')));
    await settled(page);
    await page.waitForTimeout(300);
    assert.equal((await wall(page)).name, 'Mustard');
    // Closing while one is on its way
    await give('paste', flower);
    await page.click('.yours-close');
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.yours').isVisible(), false);
    // An open exhibition is somebody else's room.
    await page.click('.make-show');
    assert.equal(await give('drop', room), false);
    assert.equal(await page.locator('.yours').isVisible(), false);
    await page.click('.show-close');
    return page;
  },
  async 'one color stays on, and less motion means none'() {
    const page = await open(served, still);
    await bring(page, await photo('room'));
    await settled(page);
    assert.equal(await page.evaluate(() => document.querySelector('.yours').getAnimations({ subtree: true }).length), 0);
    assert.equal(await page.locator('.yours .art canvas:not(.picture)').count(), 0, 'nothing drains by itself');
    const toggle = page.getByRole('button', { name: 'Show only this color' }).last();
    await toggle.click();
    await page.waitForFunction(() => document.querySelectorAll('.yours .art canvas:not(.picture)').length === 2);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    await page.locator('.yours-rail li button').nth(2).click();
    await page.waitForFunction(() => document.querySelectorAll('.yours .art canvas:not(.picture)').length === 2);
    await toggle.click();
    await page.waitForFunction(() => !document.querySelector('.yours .art canvas:not(.picture)'));
    await page.emulateMedia({ colorScheme: 'dark', ...still });
    await shot(page, 'dark');
    return page;
  },
  async 'a browser that hides pictures from pages'() {
    const page = await open(served, still, () => {
      const real = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = function (...at) {
        const image = real.apply(this, at);
        for (let i = 0; i < image.data.length; i++) image.data[i] = Math.random() * 255;
        return image;
      };
    });
    await bring(page, await photo('room'));
    await settled(page);
    assert.match((await wall(page)).hint, /keeps pictures private/);
    await page.fill('.code input', '#8a9d84');
    await page.keyboard.press('Enter');
    await settled(page);
    const { hex, theirs } = await wall(page);
    assert.ok(apart(hex, theirs) < .05, 'the measured colors still find one');
    return page;
  },
  async 'without scripts there is no door'() {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    page.problems = [];
    await page.goto(served);
    assert.equal(await page.locator('.bring').isVisible(), false);
    assert.equal(await page.locator('.tile').count(), 84);
    return page;
  }
};

const only = process.env.ONLY;
let failures = 0;
for (const [name, run] of Object.entries(scenarios)) {
  if (only && !name.includes(only)) continue;
  const begun = Date.now();
  try {
    const page = await run();
    if (page) { assert.deepEqual(page.problems, []); await page.context().close(); }
    console.log(`ok      ${name} (${Date.now() - begun} ms)`);
  } catch (error) {
    failures++;
    console.error(`FAILED  ${name}\n${error.stack}`);
  }
}
await browser.close();
server.close();
await rm(work, { recursive: true, force: true });
if (failures) process.exit(1);
