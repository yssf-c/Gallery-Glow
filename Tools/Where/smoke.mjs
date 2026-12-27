#!/usr/bin/env node
// Plays docs/where.html, or a take-home file, in a real browser. Like the atlas
// checks it uses whatever Playwright and Chromium are already on the machine:
//
//   PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
//     node Tools/Where/smoke.mjs [take-home.html] [folder for screenshots]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from '../Anatomy/catalog.mjs';
import { contrast } from '../../docs/atlas-model.js';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const args = process.argv.slice(2);
const file = args[0]?.endsWith('.html') ? resolve(args.shift()) : null;
const shots = args[0];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer(async (request, response) => {
  try {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://local').pathname)).replace(/\/$/, '/index.html');
    response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join(root, 'docs', path)));
  } catch { response.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const site = file ? pathToFileURL(file).href : `http://127.0.0.1:${server.address().port}/where.html`;
const home = file ? site : new URL('./', site).href;
const browser = await chromium.launch({ executablePath: process.env.CHROME });

const desk = { viewport: { width: 1440, height: 900 }, colorScheme: 'light' };
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' };
async function play(options, hash = '') {
  const context = await browser.newContext({ ...desk, offline: !!file, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.problems = [];
  page.on('pageerror', error => page.problems.push(error.message));
  page.on('console', message => message.type() === 'error' && page.problems.push(message.text()));
  page.on('response', response => response.status() >= 400 && page.problems.push(`${response.status()} ${response.url()}`));
  page.on('request', request => /^(data:|blob:)/.test(request.url()) || request.url().startsWith(home) || page.problems.push(`outside request: ${request.url()}`));
  await page.goto(site + hash);
  if (options.javaScriptEnabled !== false) page.data = await page.evaluate(() => JSON.parse(document.querySelector('#where-data').textContent));
  return page;
}
async function done(page) {
  assert.deepEqual(page.problems, []);
  await page.context().close();
}
const shot = (page, name) => shots && page.screenshot({ path: join(shots, `where-${name}.png`) });
const text = (page, selector) => page.locator(selector).innerText();
const says = (page, words) => page.waitForFunction(value => document.querySelector('.message').textContent.includes(value), words);
const isFound = page => page.waitForSelector('.game.is-found-now');
const opened = (page, { clue }) => page.waitForFunction(text => document.querySelector('#clue').textContent === text && document.querySelector('.lineup'), clue);
async function pick(page, mystery, touch) {
  await page.locator(`.disc[data-id="${mystery.id}"]`)[touch ? 'tap' : 'click']();
  await opened(page, mystery);
}
const right = mystery => `.lineup [data-name="${mystery.painting}"]`;
const landed = page => page.waitForFunction(() => !document.querySelector('.piece-in-flight') && !document.querySelector('.hanging')?.getAnimations({ subtree: true }).some(({ playState }) => playState === 'running'));
/** The ring has to surround the same circle as the piece, on the page as drawn. */
async function ringIsRight(page, { x, y, r }) {
  const [ring, art] = await page.evaluate(() => ['.spot', '.hanging > img'].map(name => { const { left, top, width, height } = document.querySelector(name).getBoundingClientRect(); return { left, top, width, height }; }));
  assert.ok(Math.abs((ring.left + ring.width / 2 - art.left) / art.width - x) < 0.003, 'ring across');
  assert.ok(Math.abs((ring.top + ring.height / 2 - art.top) / art.height - y) < 0.006, 'ring down');
  assert.ok(Math.abs(ring.width / art.width - 2 * r) < 0.003, 'ring size');
}

const checks = {
  async 'a mouse plays from the tray to the next piece'() {
    const page = await play({});
    const [first, second] = page.data.mysteries;
    await page.waitForFunction(() => document.querySelector('.disc.is-drawn'));
    assert.equal(await page.locator('.disc').count(), page.data.mysteries.length);
    await shot(page, 'tray');
    await pick(page, first);
    assert.equal(await text(page, '#clue'), first.clue);
    assert.equal(await page.locator('.lineup button').count(), 6);
    await shot(page, 'wall');
    const wrong = page.locator(`.lineup [data-name="${first.suspects[0]}"]`);
    await wrong.click();
    await says(page, 'It isn’t in');
    assert.equal(await wrong.getAttribute('aria-disabled'), 'true');
    await page.click(right(first));
    await landed(page);
    const art = await page.locator('.surface').boundingBox();
    const at = (x, y) => [art.x + art.width * x, art.y + art.height * y];
    const away = [first.x > 0.5 ? 0.03 : 0.97, first.y > 0.5 ? 0.05 : 0.95];
    await page.mouse.click(...at(...away));
    await says(page, 'Not in this part');
    await page.mouse.move(...at(first.x, first.y));
    await shot(page, 'spot');
    await page.mouse.click(...at(first.x, first.y));
    await isFound(page);
    await landed(page);
    await ringIsRight(page, first);
    const words = await text(page, '.panel');
    for (const part of [first.title, first.found, first.then]) assert.ok(words.includes(part), part);
    // The loupe comes back for another look, and clicking changes nothing.
    assert.ok(await page.locator('.glass').isHidden());
    await page.mouse.move(...at(0.5, 0.5));
    assert.ok(await page.locator('.glass').isVisible());
    await page.mouse.click(...at(0.5, 0.5));
    await shot(page, 'found');
    await page.click('.onward');
    await opened(page, second);
    assert.equal(await text(page, '#clue'), second.clue);
    // The browser's own Back button works too.
    await page.goBack();
    await opened(page, first);
    await page.click('.to-tray');
    await page.waitForSelector('.tray-view:not([hidden])');
    assert.equal(await text(page, '.found-count'), `1 of ${page.data.mysteries.length} found.`);
    assert.equal(await page.locator('.disc.is-found').count(), 1);
    await done(page);
  },

  async 'the keyboard is enough'() {
    const page = await play({});
    const mystery = page.data.mysteries[0];
    await page.locator(`.disc[data-id="${mystery.id}"]`).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement.id === 'clue');
    const focused = () => page.evaluate(() => document.activeElement.dataset.name);
    for (let i = 0; i < 8 && await focused() !== mystery.painting; i++) await page.keyboard.press('Tab');
    assert.equal(await focused(), mystery.painting);
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert.equal(outline, 'solid', 'focus shows');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement.className === 'hanging');
    await landed(page);
    const where = () => page.evaluate(() => { const pin = document.querySelector('.pin'); return [parseFloat(pin.style.left) / 100, parseFloat(pin.style.top) / 100]; });
    const [startX] = await where();
    await page.keyboard.press('Shift+ArrowLeft');
    assert.ok(Math.abs(startX - (await where())[0] - 0.01) < 0.001, 'small steps');
    let presses = 0;
    for (; presses < 60; presses++) {
      const [x, y] = await where(), dx = mystery.x - x, dy = mystery.y - y;
      if (Math.abs(dx) < 0.03 && Math.abs(dy) < 0.045) break;
      await page.keyboard.press(Math.abs(dx) >= 0.03 ? (dx < 0 ? 'ArrowLeft' : 'ArrowRight') : (dy < 0 ? 'ArrowUp' : 'ArrowDown'));
    }
    assert.ok(presses < 30, `${presses} presses`);
    await page.waitForFunction(() => document.querySelector('.whereabouts').textContent.startsWith('Loupe at the '));
    await page.keyboard.press('Enter');
    await isFound(page);
    await page.waitForFunction(() => document.activeElement.id === 'clue');
    await page.keyboard.press('Escape');
    await page.waitForFunction(id => document.activeElement.dataset.id === id, mystery.id);
    await done(page);
  },

  async 'hints lead all the way to the answer'() {
    const page = await play({});
    const mystery = page.data.mysteries[1];
    await pick(page, mystery);
    const ask = async label => { assert.equal(await text(page, '.ask'), label); await page.click('.ask'); };
    await ask('Hint');
    assert.equal(await text(page, '.hint'), mystery.nudge);
    await ask('Narrow it down');
    assert.equal(await page.locator('.lineup [aria-disabled]').count(), 3);
    assert.equal(await page.locator(right(mystery)).getAttribute('aria-disabled'), null);
    await ask('Show me');
    await page.waitForSelector('.hanging');
    await ask('Hint');
    assert.equal(await text(page, '.hint'), mystery.where);
    await ask('Light the area');
    await page.waitForSelector('.shade');
    await landed(page);
    await shot(page, 'light');
    await ask('Show me');
    await isFound(page);
    assert.ok((await text(page, '.source')).includes('Now you know where to look.'));
    assert.ok(await page.locator('.ask').isHidden());
    await done(page);
  },

  async 'a finger drags the loupe on a phone'() {
    const page = await play({ ...phone, colorScheme: 'dark' });
    const mystery = page.data.mysteries[0];
    await shot(page, 'phone-tray');
    await pick(page, mystery, true);
    await shot(page, 'phone-wall');
    const reachable = async name => {
      const box = await page.locator(name).boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= 844, `${name} is on screen`);
      assert.ok(box.height >= 44, `${name} is large enough to touch`);
    };
    await reachable('.ask');
    await page.locator(right(mystery)).tap();
    await landed(page);
    await page.waitForTimeout(500);
    await reachable('.check');
    const art = await page.locator('.surface').boundingBox();
    const touch = await page.context().newCDPSession(page);
    const send = (type, x, y) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: art.x + art.width * x, y: art.y + art.height * y }] });
    const before = await page.evaluate(() => scrollY);
    await send('touchStart', 0.6, 0.6);
    for (let i = 1; i <= 8; i++) await send('touchMove', 0.6 + (mystery.x - 0.6) * i / 8, 0.6 + (mystery.y - 0.6) * i / 8);
    // Let the finger rest at the chosen spot. Lifting during a flick can
    // suppress the very next tap in Chromium, even when it hits the button.
    await page.waitForTimeout(180);
    await shot(page, 'phone-drag');
    await send('touchEnd');
    const [x, y] = await page.locator('.pin').evaluate(pin =>
      [pin.style.left, pin.style.top].map(value => parseFloat(value) / 100));
    assert.ok(Math.abs(x - mystery.x) < 0.01 && Math.abs(y - mystery.y) < 0.01,
      `the loupe ended at ${x},${y} instead of ${mystery.x},${mystery.y}`);
    assert.equal(await page.evaluate(() => scrollY), before, 'dragging never scrolls the page');
    assert.ok(await page.locator('.check').isVisible(), 'lifting a finger is not an answer');
    await page.tap('.check');
    await isFound(page);
    await landed(page);
    await page.waitForTimeout(600);
    await reachable('.onward');
    await ringIsRight(page, mystery);
    await shot(page, 'phone-found');
    await done(page);
  },

  async 'reduced motion shows everything and moves nothing'() {
    const page = await play({ reducedMotion: 'reduce' });
    const mystery = page.data.mysteries[2];
    await pick(page, mystery);
    await page.click(right(mystery));
    await page.waitForSelector('.hanging');
    const still = () => page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === 'running').length);
    assert.equal(await still(), 0);
    for (let i = 0; i < 3; i++) await page.click('.ask');
    await isFound(page);
    assert.equal(await still(), 0);
    assert.equal(await page.locator('.piece-in-flight').count(), 0);
    assert.equal(await page.locator('.spot').count(), 1);
    await done(page);
  },

  async 'every piece can be found where the casebook says'() {
    const page = await play({ reducedMotion: 'reduce' });
    for (const mystery of page.data.mysteries) {
      await page.evaluate(id => { location.hash = id; }, mystery.id);
      await opened(page, mystery);
      await page.click(right(mystery));
      const art = await page.locator('.surface').boundingBox();
      await page.mouse.click(art.x + art.width * mystery.x, art.y + art.height * mystery.y);
      await isFound(page);
      await ringIsRight(page, mystery);
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      assert.ok(fits, mystery.id);
    }
    await done(page);
  },

  async 'nothing spills sideways at any width'() {
    for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1024, 700], [1920, 1080]]) {
      const page = await play({ viewport: { width, height }, reducedMotion: 'reduce' });
      const mystery = page.data.mysteries[0];
      const fits = async part => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${part} at ${width}`);
      await fits('tray');
      await pick(page, mystery);
      await fits('wall');
      await page.click(right(mystery));
      await fits('painting');
      for (let i = 0; i < 3; i++) await page.click('.ask');
      await fits('found');
      await shot(page, `found-${width}`);
      await done(page);
    }
  },

  async 'labels stay readable in the dark'() {
    for (const colorScheme of ['light', 'dark']) {
      const page = await play({ colorScheme, reducedMotion: 'reduce' });
      await pick(page, page.data.mysteries[0]);
      await shot(page, `wall-${colorScheme}`);
      const pairs = await page.evaluate(() => {
        const color = (name, kind) => getComputedStyle(document.querySelector(name))[kind];
        return [[color('.lineup button', 'color'), color('.room', 'backgroundColor')], [color('.message', 'color'), color('html', 'backgroundColor')]];
      });
      const hex = value => '#' + value.match(/\d+/g).slice(0, 3).map(part => Number(part).toString(16).padStart(2, '0')).join('');
      for (const [ink, paper] of pairs) assert.ok(contrast(hex(ink), hex(paper)) >= 4.5, `${ink} on ${paper}, ${colorScheme}`);
      await done(page);
    }
  },

  async 'without scripts the clues still work'() {
    const page = await play({ javaScriptEnabled: false });
    const answers = page.locator('.plain details');
    assert.ok(await answers.count() > 0);
    await answers.first().locator('summary').click();
    assert.ok(await answers.first().locator('p').isVisible());
    assert.ok(await page.locator('.tray-foot').isHidden());
    await done(page);
  },

  async 'the table set prints'() {
    const page = await play({ colorScheme: 'dark' });
    const total = page.data.mysteries.length;
    await page.evaluate(() => { window.print = () => { document.body.dataset.printed = document.querySelectorAll('.sheets img').length; }; });
    await page.click('.print');
    await page.waitForFunction(() => document.body.dataset.printed, null, { timeout: 40_000 });
    assert.equal(await page.evaluate(() => Number(document.body.dataset.printed)), total * 2 + page.data.paintings.length);
    assert.equal(await page.locator('.sheet-pieces li').count(), total);
    await page.emulateMedia({ media: 'print' });
    assert.ok(await page.locator('.sheet-pieces h2').isVisible());
    assert.ok(await page.locator('.tray').isHidden());
    const inks = await page.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.querySelector('.sheets p')).color]);
    assert.deepEqual(inks, ['rgb(255, 255, 255)', 'rgb(19, 19, 17)'], 'dark mode still prints on white');
    // Each answer fits its own box, so no picture runs into the next column.
    const spills = await page.evaluate(() => [...document.querySelectorAll('.sheets li')].filter(li => li.scrollWidth > li.clientWidth + 1).length);
    assert.equal(spills, 0);
    if (shots) await page.pdf({ path: join(shots, 'where-table-set.pdf'), format: 'A4', printBackground: true });
    await done(page);
  },

  async 'nothing is saved'() {
    const page = await play({});
    const mystery = page.data.mysteries[0];
    await pick(page, mystery);
    for (let i = 0; i < 6; i++) await page.click('.ask');
    await isFound(page);
    const kept = await page.evaluate(() => { try { return [Object.keys(localStorage), Object.keys(sessionStorage), document.cookie]; } catch { return [[], [], '']; } });
    assert.deepEqual(kept, [[], [], '']);
    assert.ok(!page.url().includes('found'));
    await page.reload();
    assert.equal(await page.locator('.disc.is-found').count(), 0);
    await done(page);
  }
};

// The complete edition embeds the artwork on every page. Keep one context
// per worker, even when checking 32 details and five viewport sizes.
const workers = Number(process.env.WHERE_WORKERS || (file ? 2 : 4));
assert.ok(Number.isInteger(workers) && workers >= 1 && workers <= 8);
const waiting = Object.entries(checks);
let failed = 0;
await Promise.all(Array.from({ length: workers }, async () => {
  while (waiting.length) {
    const [name, check] = waiting.shift(), start = Date.now();
    try { await check(); console.log(`ok    ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`); }
    catch (error) { failed++; console.log(`FAIL  ${name}\n${error.stack}`); }
  }
}));
await browser.close();
server.close();
console.log(failed ? `${failed} checks failed.` : `Played ${file ? 'the take-home file, offline' : 'the public page'}: everything works.`);
process.exitCode = failed ? 1 : 0;
