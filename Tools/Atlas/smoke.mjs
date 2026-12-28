#!/usr/bin/env node
// Drives docs/atlas.html in a real browser. Uses whatever Playwright and Chromium
// are already on the machine, so the repository gains no dependency:
//
//   PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
//     node Tools/Atlas/smoke.mjs [folder for screenshots]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { extname, join, normalize } from 'node:path';
import { root } from '../Anatomy/catalog.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const shots = process.argv[2];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://local').pathname)).replace(/\/$/, '/index.html');
  try {
    const body = await readFile(join(root, 'docs', path));
    response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME });

const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
async function open(path = 'atlas.html', options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.problems = [];
  page.on('pageerror', error => page.problems.push(error.message));
  page.on('console', message => message.type() === 'error' && page.problems.push(message.text()));
  page.on('response', response => response.status() >= 400 && page.problems.push(`${response.status()} ${response.url()}`));
  page.on('request', request => /^(data:|blob:)/.test(request.url()) || request.url().startsWith(site) || page.problems.push(`outside request: ${request.url()}`));
  await page.goto(site + path);
  return page;
}
const shot = (page, name, options) => shots && page.screenshot({ path: join(shots, `atlas-${name}.png`), ...options });
const hung = page => page.evaluate(() => [...document.querySelectorAll('.wall .chip[aria-current]')].map(chip => chip.dataset.swatch));
const until = (page, from) => page.waitForFunction(id => document.querySelector('.wall .chip[aria-current]')?.dataset.swatch === id && !document.documentElement.classList.contains('atlas-moving'), from);
// The share of each painting that is covered: 0 is whole, near 1 is one color.
const covered = page => page.evaluate(() => [...document.querySelectorAll('.wall')].map(wall => {
  const sheets = wall.querySelectorAll('canvas');
  if (sheets.length !== 1) return sheets.length ? NaN : 0;
  const { data } = sheets[0].getContext('2d').getImageData(0, 0, sheets[0].width, sheets[0].height);
  let sum = 0;
  for (let i = 3; i < data.length; i += 4) sum += data[i];
  return sum / data.length * 4 / 255;
}));
async function settles(page, test, label) {
  const end = Date.now() + 15_000;
  let last;
  do {
    last = await covered(page);
    if (last.every(test)) return;
    await page.waitForTimeout(80);
  } while (Date.now() < end);
  assert.fail(`${label}: ${last}`);
}
const whole = value => value === 0, single = value => value > .3;

const scenarios = {
  async 'choosing from the field'() {
    const page = await open();
    await page.waitForSelector('.field.wave');
    await page.waitForTimeout(1250);
    await shot(page, 'desktop-wave');
    await page.waitForSelector('.field:not(.wave)');
    await shot(page, 'desktop-top');
    await page.hover('.tile[data-swatch="nighthawks-3"]');
    assert.equal(await page.locator('.tile.kin').count(), 4);
    assert.match(await page.textContent('.field-caption'), /Green light on the pavement in Nighthawks, Edward Hopper, 1942/);
    await page.waitForTimeout(300);
    await shot(page, 'desktop-hover');
    await page.click('.tile[data-swatch="nighthawks-3"]');
    await page.waitForTimeout(280);
    await shot(page, 'desktop-growing');
    await until(page, 'nighthawks-3');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'pair-title');
    assert.match(page.url(), /#follow=nighthawks-3$/);
    await settles(page, single, 'the paintings drain to the shared color');
    await settles(page, whole, 'the paintings fill again');
    await page.evaluate(() => { document.querySelector('.follow').click(); });
    await page.waitForTimeout(260);
    await shot(page, 'desktop-sliding');
    await until(page, 'cliffs-at-pourville-3');
    assert.match(await page.textContent('#pair-status'), /Sunlit clifftop grass, Cliffs at Pourville, 1882/);
    assert.equal(await page.locator('.route li').count(), 2);
    await page.goBack();
    await until(page, 'nighthawks-3');
    assert.equal(await page.locator('.route').isVisible(), false);
    return page;
  },
  async 'wallpapers follow the pair and render off the main thread'() {
    const page = await open('atlas.html#follow=nighthawks-3', { reducedMotion: 'reduce' });
    await until(page, 'nighthawks-3');
    const openRoom = page.getByRole('button',{name:'Make a wallpaper'});
    await openRoom.click();
    assert.match(await page.locator('#print-palette label').first().innerText(), /Nighthawks/);
    await page.locator('#print-technique [value="marbled"]').check();
    await page.locator('#print-shape [value="square"]').check();
    const spawned = page.waitForEvent('worker');
    const received = page.waitForEvent('download',{timeout:45000});
    await page.click('.print-save');
    const worker = await spawned;
    assert.match(worker.url(), /pigment-worker\.js/);
    const download = await received;
    assert.equal(download.suggestedFilename(), 'Gallery-Glow-nighthawks-marbled-1-square.png');
    const bytes = await readFile(await download.path());
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)], [2160,2160]);
    await page.keyboard.press('Escape');
    await page.locator('.print-room').waitFor({state:'hidden'});
    await page.click('.follow');
    await until(page, 'cliffs-at-pourville-3');
    await openRoom.click();
    assert.match(await page.locator('#print-palette label').first().innerText(), /Cliffs at Pourville/);
    await page.click('.print-close');
    await page.locator('.print-room').waitFor({state:'hidden'});
    return page;
  },
  async 'opening pair and the toggle'() {
    const page = await open();
    await page.evaluate(() => document.querySelector('.stage').scrollIntoView({ behavior: 'instant' }));
    await settles(page, single, 'the opening pair reveals itself');
    await page.waitForTimeout(500);
    await shot(page, 'desktop-drained');
    await settles(page, whole, 'then shows both paintings whole');
    await shot(page, 'desktop-pair');
    await page.click('.only');
    assert.equal(await page.getAttribute('.only', 'aria-pressed'), 'true');
    await settles(page, single, 'the toggle keeps one color');
    // Touch the sky of whichever painting hangs second.
    await page.click('[data-side="to"] .art', { position: { x: 235, y: 95 } });
    await until(page, 'autumn-on-the-hudson-river-4');
    await settles(page, single, 'the toggle stays on for the next pair');
    await page.click('.only');
    await settles(page, whole, 'and lets go');
    return page;
  },
  async 'quick, impatient choices'() {
    const page = await open();
    for (const id of ['nighthawks-3', 'linde-frieze-3', 'fine-wind-clear-weather-3']) {
      await page.evaluate(id => document.querySelector(`.tile[data-swatch="${id}"]`).click(), id);
      await page.waitForTimeout(90);
    }
    await page.evaluate(() => document.querySelector('.theme-toggle').click());
    await until(page, 'fine-wind-clear-weather-3');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark' && !document.querySelector('.theme-ripple'));
    // However the reveals overlapped, each painting has one sheet that still obeys.
    await page.click('.only');
    await settles(page, single, 'one color, on one sheet');
    await page.click('.only');
    await settles(page, whole, 'nothing is left over a painting');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('*')].filter(e => e.style?.viewTransitionName).length), 0);
    await shot(page, 'desktop-dark');
    return page;
  },
  async 'the keyboard alone'() {
    const page = await open();
    await page.focus('.tile[tabindex="0"]');
    assert.equal(await page.locator('.tile[tabindex="0"]').count(), 1);
    const places = () => page.evaluate(() => { const box = document.activeElement.getBoundingClientRect(); return [Math.round(box.x), Math.round(box.y)]; });
    const start = await places();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    const moved = await places();
    assert.ok(moved[0] > start[0] && moved[1] > start[1]);
    await page.keyboard.press('Home');
    assert.equal((await places())[0], start[0]);
    await page.keyboard.press('End');
    const chosen = await page.evaluate(() => document.activeElement.dataset.swatch);
    await shot(page, 'desktop-keyboard');
    await page.keyboard.press('Enter');
    await until(page, chosen);
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.activeElement.matches('.only, .chip')));
    const chip = page.locator('[data-side="to"] .chip').nth(1);
    const next = await chip.getAttribute('data-swatch');
    await chip.focus();
    await page.keyboard.press('Enter');
    await until(page, next);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.swatch), next, 'focus follows the painting across');
    return page;
  },
  async 'a phone'() {
    const page = await open('atlas.html', phone);
    await page.waitForSelector('.field.wave');
    await page.waitForTimeout(1500);
    await shot(page, 'mobile-wave');
    await page.waitForSelector('.field:not(.wave)');
    await shot(page, 'mobile-top');
    await page.tap('.tile[data-swatch="fine-wind-clear-weather-3"]');
    await until(page, 'fine-wind-clear-weather-3');
    await settles(page, single, 'drains');
    await page.waitForTimeout(500);
    await shot(page, 'mobile-drained');
    await settles(page, whole, 'fills');
    await shot(page, 'mobile-pair');
    for (let i = 0; i < 4; i++) {
      const next = (await hung(page))[1];
      await page.tap('.follow');
      if (!i) { await page.waitForTimeout(260); await shot(page, 'mobile-sliding'); }
      await until(page, next);
    }
    await page.locator('.route').scrollIntoViewIfNeeded();
    await shot(page, 'mobile-route');
    const small = await page.evaluate(() => [...document.querySelectorAll('.tile, .chip, .bar, .only, .follow, .route a, .neighbors a')]
      .map(e => [e.className, e.getBoundingClientRect()]).filter(([, box]) => box.width < 44 || box.height < 44).map(([name, box]) => `${name} ${box.width} x ${box.height}`));
    assert.deepEqual(small, [], 'every color is large enough to touch');
    await page.locator('.neighbors').scrollIntoViewIfNeeded();
    await page.evaluate(() => document.querySelector('.neighbors').scrollIntoView({ behavior: 'instant' }));
    await shot(page, 'mobile-neighbors');
    return page;
  },
  async 'reduced motion'() {
    const page = await open('atlas.html', { reducedMotion: 'reduce' });
    await page.waitForSelector('.field.has-paint');
    assert.equal(await page.locator('.field.wave').count(), 0);
    await page.evaluate(() => { document.startViewTransition = () => { throw new Error('moved'); }; });
    await page.click('.tile[data-swatch="linde-frieze-3"]');
    await until(page, 'linde-frieze-3');
    await page.waitForSelector('.only:not([hidden])');
    await page.waitForTimeout(400);
    assert.deepEqual(await covered(page), [0, 0], 'paintings stay whole');
    await page.click('.only');
    assert.ok((await covered(page)).every(single), 'one color appears at once');
    return page;
  },
  async 'no scripts'() {
    const page = await open('atlas.html', { javaScriptEnabled: false });
    assert.equal(await page.locator('.tile').count(), 84);
    assert.equal(await page.locator('.only').isVisible(), false);
    assert.equal(await page.locator('.hint').isVisible(), false);
    assert.equal(await page.locator('.wall img').count(), 2);
    const goal = (await page.getAttribute('.tile >> nth=20', 'href')).slice(1);
    await page.locator('.tile').nth(20).click();
    assert.match(page.url(), new RegExp(`#${goal}$`));
    // Smooth scrolling covers thousands of pixels here, so read the place once it has stopped.
    let box, before;
    do {
      before = box;
      await page.waitForTimeout(300);
      box = await page.locator(`[id="${goal}"]`).boundingBox();
    } while (box.y !== before?.y);
    assert.ok(box.y >= 0 && box.y < 900, 'the link lands on the color it leads to');
    await shot(page, 'no-scripts');
    return page;
  },
  async 'shared links, reloads and the whole walk'() {
    const page = await open('atlas.html#follow=wivenhoe-park-4');
    await until(page, 'wivenhoe-park-4');
    await page.waitForTimeout(900);
    assert.ok(await page.evaluate(() => Math.abs(document.querySelector('.stage').getBoundingClientRect().top) < 60), 'a shared link opens on its walls and stays there');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const met = new Set();
    for (let i = 0; i < 20; i++) {
      const [from, to] = await hung(page);
      met.add(from.replace(/-\d$/, ''));
      if (i === 19) { met.add(to.replace(/-\d$/, '')); break; }
      await page.click('.follow');
      await until(page, to);
    }
    assert.equal(met.size, 21, 'one color leads through every painting');
    assert.match(await page.textContent('.follow'), /every painting. Start again/);
    assert.match(await page.textContent('.route p'), /^All 21 paintings, from 1485 to 1942/);
    await page.locator('.route').scrollIntoViewIfNeeded();
    await shot(page, 'desktop-route');
    const [here] = await hung(page);
    await page.reload();
    await until(page, here);
    assert.equal(await page.locator('.route li').count(), 20, 'a reload keeps the route');
    await page.click('.route li >> nth=2');
    await page.waitForFunction(() => document.querySelectorAll('.route li').length === 3);
    await page.click('.wall-caption a >> nth=0');
    await page.goBack();
    assert.equal(await page.locator('.route li').count(), 3);
    return page;
  },
  async 'every width'() {
    const page = await open('atlas.html', { reducedMotion: 'reduce' });
    for (const width of [320, 390, 620, 768, 1000, 1121, 1440, 2200]) {
      await page.setViewportSize({ width, height: 900 });
      const [overflow, clipped] = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth,
        [...document.querySelectorAll('.bar, .half, .wall-name, h1, h2, .route a, .follow')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)]);
      assert.equal(overflow, 0, `${width}px scrolls sideways`);
      assert.deepEqual(clipped, [], `text is cut off at ${width}px`);
    }
    if (shots) {
      await page.evaluate(() => document.querySelectorAll('img').forEach(image => { image.loading = 'eager'; }));
      for (const [name, width] of [['desktop-full', 1440], ['tablet-full', 820], ['mobile-full', 390]]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => Promise.all([...document.images].map(image => image.decode().catch(() => {}))));
        await shot(page, name, { fullPage: true });
      }
    }
    return page;
  },
  async 'the way in from the home page'() {
    const page = await open('');
    await page.locator('.atlas-ribbon').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shot(page, 'home-ribbon');
    await page.click('.atlas-ribbon');
    await page.waitForURL('**/atlas.html');
    assert.equal(await page.textContent('h1'), 'Follow a color.');
    return page;
  }
};

const only = process.env.ONLY;
const results = await Promise.all(Object.entries(scenarios).filter(([name]) => !only || name.includes(only)).map(async ([name, run]) => {
  const begun = Date.now();
  try {
    const page = await run();
    assert.deepEqual(page.problems, []);
    console.log(`ok      ${name} (${Date.now() - begun} ms)`);
    return true;
  } catch (error) {
    console.error(`FAILED  ${name}\n${error.stack}`);
    return false;
  }
}));
await browser.close();
server.close();
if (!results.every(Boolean)) process.exit(1);
