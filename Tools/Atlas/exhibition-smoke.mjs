#!/usr/bin/env node
// Hangs, walks, arranges and saves an exhibition in a real browser, then opens the
// saved room by itself with scripts off and no network.
//
//   node Tools/Atlas/portable.mjs output/Follow-a-color.html
//   PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
//     node Tools/Atlas/exhibition-smoke.mjs output/Follow-a-color.html [folder for proofs]
//
// ONLY="part of a name" runs some of the scenarios.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from '../Anatomy/catalog.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const packed = pathToFileURL(resolve(process.argv[2] ?? join(root, 'output/Follow-a-color.html'))).href;
const proofs = process.argv[3];
if (proofs) await mkdir(proofs, { recursive: true });
const work = await mkdtemp(join(tmpdir(), 'exhibition-'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://local').pathname));
  try { response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(await readFile(join(root, 'docs', path))); }
  catch { response.writeHead(404).end(); }
});
await new Promise(ready => server.listen(0, '127.0.0.1', ready));
const served = `http://127.0.0.1:${server.address().port}/atlas.html`;
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--disable-dev-shm-usage'] });
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const still = { reducedMotion: 'reduce' };

async function open(url, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.problems = [];
  page.requests = [];
  page.on('pageerror', error => page.problems.push(error.message));
  page.on('console', message => message.type() === 'error' && page.problems.push(message.text().slice(0, 200)));
  page.on('request', request => {
    if (/^(data|blob|file):/.test(request.url())) return;
    page.requests.push(request.url());
    if (!request.url().startsWith(served.replace('atlas.html', ''))) page.problems.push(`outside request: ${request.url()}`);
  });
  await page.goto(url);
  return page;
}
const shot = (page, name) => proofs && page.screenshot({ path: join(proofs, `${name}.png`) });
const until = (page, id) => page.waitForFunction(id => document.querySelector('.wall .chip[aria-current]')?.dataset.swatch === id && !document.documentElement.classList.contains('atlas-moving'), id);
async function follow(page, times) {
  for (let i = 0; i < times; i++) {
    const to = await page.locator('[data-side="to"] .chip[aria-current]').getAttribute('data-swatch');
    await page.evaluate(() => document.querySelector('.follow').click());
    await until(page, to);
  }
}
const enter = page => page.evaluate(() => document.querySelector('.make-show').scrollIntoView({ block: 'center', behavior: 'instant' })).then(() => page.click('.make-show'));
const titles = page => page.locator('.show .bay .label h2').allTextContents();
const listed = page => page.locator('.work h3').allTextContents();
// The wall nearest the middle of the screen, once the room has stopped turning.
async function stands(page, wall) {
  await page.waitForFunction(wall => {
    const room = document.querySelector('.room'), size = room.querySelector('.bay').getBoundingClientRect().width;
    return Math.abs(room.scrollLeft / size - wall) < .01;
  }, wall);
  await page.waitForFunction(wall => Math.abs(document.querySelector('.show-walk input').value - wall) < .02, wall);
}
async function download(page, button) {
  const coming = page.waitForEvent('download', { timeout: 40_000 });
  await page.getByRole('button', { name: button }).click();
  const got = await coming;
  const path = join(work, `${Math.random().toString(36).slice(2)}-${got.suggestedFilename()}`);
  await got.saveAs(path);
  if (proofs) await got.saveAs(join(proofs, got.suggestedFilename()));
  return { name: got.suggestedFilename(), path, bytes: await readFile(path) };
}

// The whole visit. `url` is the served page or the single file.
async function visit(url, label, options) {
  const page = await open(`${url}#follow=nighthawks-3`, options);
  await until(page, 'nighthawks-3');
  await follow(page, 3);
  const before = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie]));
  await page.waitForLoadState('networkidle');
  await enter(page);
  // Everything after this happens without a connection.
  await page.waitForFunction(() => [...document.querySelectorAll('.show img')].every(image => image.complete && image.naturalWidth));
  await page.context().setOffline(true);
  const asked = page.requests.length;
  assert.deepEqual(await titles(page), ['Nighthawks', 'Cliffs at Pourville', 'The Harbor at Lorient', 'Stacks of Wheat (End of Summer)', 'Washington Crossing the Delaware']);
  assert.ok(await page.evaluate(() => document.activeElement.matches('.room')), 'opens on the room, not the keyboard');
  await page.fill('.naming textarea', 'Green light, late');
  await page.keyboard.press('Enter');
  await stands(page, 0);
  await page.waitForTimeout(900);
  await shot(page, `${label}-entrance`);
  await page.keyboard.press('ArrowRight');
  await stands(page, 1);
  await shot(page, `${label}-first`);
  // The strip's keyboard and the buttons walk too.
  await page.getByRole('button', { name: 'Next wall' }).click();
  await stands(page, 2);
  await page.focus('.show-walk input');
  await page.keyboard.press('ArrowUp');
  await stands(page, 3);
  assert.match(await page.getAttribute('.show-walk input', 'aria-valuetext'), /^The Harbor at Lorient, Berthe Morisot, 1869\. 3 of 5$/);

  await page.getByRole('button', { name: 'Arrange' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Arrange your exhibition.');
  await page.getByRole('button', { name: 'Move Washington Crossing the Delaware earlier' }).click();
  await page.getByRole('button', { name: 'Take down The Harbor at Lorient' }).click();
  await page.locator('[data-painting="nighthawks"] input').nth(3).check();
  const kept = ['Nighthawks', 'Cliffs at Pourville', 'Washington Crossing the Delaware', 'Stacks of Wheat (End of Summer)'];
  assert.deepEqual(await listed(page), kept);
  await page.waitForTimeout(400);
  await shot(page, `${label}-arrange`);
  // Escape steps back into the room before it leaves.
  await page.keyboard.press('Escape');
  await page.waitForSelector('.show .bay');
  assert.deepEqual(await titles(page), kept);
  assert.equal(await page.locator('.bay .hue').first().textContent(), 'The bright diner wall');
  assert.equal(await page.inputValue('.naming textarea'), 'Green light, late');

  await page.keyboard.press('End');
  await stands(page, 5);
  await page.waitForFunction(() => document.querySelector('.leaving canvas').width === 620);
  await shot(page, `${label}-exit`);
  const poster = await download(page, 'Save the poster');
  assert.equal(poster.name, 'Green-light-late-poster.png');
  assert.equal(poster.bytes.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([poster.bytes.readUInt32BE(16), poster.bytes.readUInt32BE(20)], [2480, 3508]);
  const saved = await download(page, 'Save the room');
  assert.equal(saved.name, 'Green-light-late.html');
  assert.match(await page.textContent('.leaving-note'), /room is ready/);
  assert.equal(page.requests.length, asked, 'nothing was requested in the room');

  await page.keyboard.press('Escape');
  await page.locator('.show').waitFor({ state: 'hidden' });
  assert.ok(await page.evaluate(() => document.activeElement.matches('.make-show')), 'focus returns to the door');
  assert.equal(await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie])), before, 'nothing is stored');
  assert.ok(!JSON.stringify(await page.evaluate(() => history.state)).includes('late'));
  assert.deepEqual(page.problems, []);
  await page.context().close();
  return saved;
}

// The saved room alone: no scripts, no network, only the file.
async function unpack(saved, label, options) {
  const text = saved.bytes.toString();
  assert.ok(!/<script|javascript:|\son\w+=/i.test(text));
  assert.deepEqual([...text.matchAll(/(?:src|href)="([^"#]{1,60})/g)].map(([, url]) => url).filter(url => !url.startsWith('data:image/')), ['https://yssf-c.github.io/Gallery-Glow/atlas.html']);
  const page = await open(pathToFileURL(saved.path).href, { ...options, javaScriptEnabled: false, offline: true });
  assert.equal(await page.textContent('h1'), 'Green light, late');
  assert.equal(await page.title(), 'Green light, late');
  assert.equal(await page.locator('article img').count(), 4);
  assert.ok((await page.locator('article img').evaluateAll(images => images.map(image => image.alt.length))).every(length => length > 20));
  const middle = async wall => {
    const { width } = page.viewportSize();
    for (let i = 0; i < 60; i++) {
      const box = await page.locator('.bay').nth(wall).boundingBox();
      if (Math.abs(box.x + box.width / 2 - width / 2) < 2) return;
      await page.waitForTimeout(80);
    }
    assert.fail(`wall ${wall} never reached the middle`);
  };
  await middle(0);
  await shot(page, `${label}-saved-entrance`);
  await page.focus('.room');
  await page.keyboard.press('ArrowRight');
  await middle(1);
  await page.getByRole('link', { name: 'Washington Crossing the Delaware, 1851' }).click();
  await middle(3);
  await page.waitForTimeout(300);
  await shot(page, `${label}-saved-wall`);
  if (label === 'served') {
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g).length, 6, 'prints one wall to a page');
  }
  assert.deepEqual(page.problems, []);
  await page.context().close();
}

const scenarios = {
  async 'a visit to the served page, and its saved room'() { await unpack(await visit(served, 'served'), 'served'); },
  async 'a visit to the single file on a phone, and its saved room'() { await unpack(await visit(packed, 'packed-phone', phone), 'packed-phone', phone); },
  async 'the walls meet at the corners as the room turns'() {
    const page = await open(`${served}#follow=nighthawks-3`);
    await until(page, 'nighthawks-3');
    await enter(page);
    await page.evaluate(() => Promise.all(document.querySelector('.room').getAnimations().map(animation => animation.finished)));
    for (const [width, height] of [[1440, 900], [390, 844], [844, 390], [2200, 1200]]) {
      await page.setViewportSize({ width, height });
      const [corner, turned, sideways] = await page.evaluate(async () => {
        const frames = async count => { while (count--) await new Promise(requestAnimationFrame); };
        await frames(4);
        const room = document.querySelector('.room'), size = room.querySelector('.bay').getBoundingClientRect().width;
        const limit = room.scrollWidth - room.clientWidth, count = room.querySelectorAll('.bay').length;
        room.style.scrollSnapType = 'none';
        room.scrollLeft = size * 1.5;
        await frames(4);
        const [left, right] = [1, 2].map(i => room.querySelectorAll('.bay')[i].querySelector('.plane:not([aria-hidden])').getBoundingClientRect());
        const turned = getComputedStyle(room.querySelectorAll('.plane')[2]).transform.startsWith('matrix3d');
        room.style.scrollSnapType = '';
        return [[left.right - innerWidth / 2, right.left - innerWidth / 2], turned, Math.abs(limit - size * (count - 1))];
      });
      assert.ok(turned, 'the room turns');
      assert.ok(Math.abs(corner[0] - corner[1]) < .1, `${width}: walls part by ${corner}`);
      assert.ok(Math.abs(corner[0]) < 3, `${width}: the corner is off center by ${corner[0]}`);
      assert.ok(sideways < 2, `${width}: the room ends where its last wall does (${sideways})`);
    }
    return page;
  },
  async 'less motion: a straight wall and no gliding'() {
    const page = await open(`${packed}#follow=nighthawks-3`, still);
    await until(page, 'nighthawks-3');
    await enter(page);
    await page.keyboard.press('ArrowRight');
    const place = await page.evaluate(() => { const room = document.querySelector('.room'); return room.scrollLeft / room.querySelector('.bay').offsetWidth; });
    assert.ok(Math.abs(place - 1) < .01, 'arrives at once');
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.plane')].every(plane => getComputedStyle(plane).transform === 'none' && !plane.getAnimations().length)));
    await page.getByRole('button', { name: 'Arrange' }).click();
    await page.getByRole('button', { name: 'Move Nighthawks later' }).click();
    assert.equal(await page.evaluate(() => document.querySelector('.works').getAnimations({ subtree: true }).length), 0);
    return page;
  },
  async 'dragging, the last painting, and what is found later'() {
    const page = await open(`${served}#follow=nighthawks-3`, still);
    await until(page, 'nighthawks-3');
    await follow(page, 2);
    await enter(page);
    await page.getByRole('button', { name: 'Arrange' }).click();
    const box = async i => page.locator('.work .grab').nth(i).boundingBox();
    const from = await box(0), to = await box(2);
    await page.mouse.move(from.x + 40, from.y + 40);
    await page.mouse.down();
    await page.mouse.move(from.x + 44, from.y + 120, { steps: 4 });
    await page.mouse.move(to.x + 44, to.y + 50, { steps: 6 });
    assert.equal(await page.locator('.work.is-held').count(), 1);
    await shot(page, 'dragging');
    await page.mouse.up();
    assert.deepEqual(await listed(page), ['Cliffs at Pourville', 'The Harbor at Lorient', 'Nighthawks', 'Stacks of Wheat (End of Summer)']);
    for (const name of ['Nighthawks', 'Cliffs at Pourville', 'The Harbor at Lorient']) await page.getByRole('button', { name: `Take down ${name}` }).click();
    await page.getByRole('button', { name: 'Take down Stacks of Wheat' }).focus();
    await page.keyboard.press('Enter');
    assert.equal((await listed(page)).length, 1, 'one painting always stays');
    await page.waitForFunction(() => /at least one/.test(document.querySelector('.show > [role=status]').textContent));
    await page.getByRole('button', { name: 'Hang Nighthawks' }).click();
    assert.deepEqual(await listed(page), ['Stacks of Wheat (End of Summer)', 'Nighthawks']);
    await page.click('.show-close');
    await page.locator('.show').waitFor({ state: 'hidden' });
    // The route goes on, and the visitor's own arrangement stays as it was.
    await follow(page, 1);
    await enter(page);
    assert.deepEqual(await titles(page), ['Stacks of Wheat (End of Summer)', 'Nighthawks']);
    await page.getByRole('button', { name: 'Three more found since' }).click();
    assert.equal(await page.locator('.also button').count(), 3);
    return page;
  },
  async 'going back leaves the room, then the route'() {
    const page = await open(`${served}#follow=nighthawks-3`, { ...phone, ...still });
    await until(page, 'nighthawks-3');
    await follow(page, 1);
    await enter(page);
    await page.goBack();
    await page.locator('.show').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.wall .chip[aria-current]').first().getAttribute('data-swatch'), 'cliffs-at-pourville-3');
    await enter(page);
    await page.click('.show-close');
    await page.waitForFunction(() => !history.state.room);
    await page.goBack();
    await until(page, 'nighthawks-3');
    await enter(page);
    assert.equal((await titles(page)).length, 2, 'an untouched exhibition follows the route back');
    return page;
  },
  async 'the strip, the wheel and hurried keys'() {
    const page = await open(`${served}#follow=nighthawks-3`);
    await until(page, 'nighthawks-3');
    await follow(page, 4);
    await enter(page);
    await page.waitForTimeout(900);
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await stands(page, 4);
    const strip = await page.locator('.show-walk input').boundingBox();
    await page.mouse.move(strip.x + 13 + (strip.width - 26) * 4 / 7, strip.y + 22);
    await page.mouse.down();
    await page.mouse.move(strip.x + 13 + (strip.width - 26) * 1.55 / 7, strip.y + 22, { steps: 8 });
    await page.waitForTimeout(150);
    await shot(page, 'corner');
    assert.ok(Math.abs(await page.evaluate(() => { const room = document.querySelector('.room'); return room.scrollLeft / room.querySelector('.bay').offsetWidth; }) - 1.55) < .05, 'the room turns with the handle');
    await page.mouse.up();
    await stands(page, 2);
    await page.waitForTimeout(600);
    await page.mouse.move(700, 300);
    await page.mouse.wheel(0, 120);
    await stands(page, 3);
    await page.keyboard.press('Home');
    await stands(page, 0);
    await page.keyboard.press('ArrowLeft');
    await stands(page, 0);
    return page;
  },
  async 'hurrying in before the room has settled'() {
    const page = await open(`${served}#follow=nighthawks-3`, still);
    await until(page, 'nighthawks-3');
    await follow(page, 18);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    // Hold the room at its first moment, when it is still a little larger than life.
    await page.addStyleTag({ content: '.show[open] .room { animation-play-state: paused !important; }' });
    await enter(page);
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => Math.abs(document.querySelector('.show-walk input').value - 12) < .02);
    assert.match(await page.getAttribute('.show-walk input', 'aria-valuetext'), /12 of 20$/);
    return page;
  },
  async 'every width, a long name and the whole collection'() {
    const page = await open(`${served}#follow=wivenhoe-park-4`, still);
    await until(page, 'wivenhoe-park-4');
    await follow(page, 19);
    await enter(page);
    assert.equal((await titles(page)).length, 21);
    const name = 'Things my grandmother would have liked to have in the hall';
    await page.fill('.naming textarea', `${name}, every single one of them`);
    assert.equal(await page.inputValue('.naming textarea'), `${name}, every single one of them`.slice(0, 60), 'names stop at 60 characters');
    await page.fill('.naming textarea', name);
    for (const [width, height] of [[320, 568], [390, 664], [390, 844], [568, 320], [768, 1024], [844, 390], [1024, 700], [1440, 900], [2200, 1200]]) {
      await page.setViewportSize({ width, height });
      const problems = await page.evaluate(() => {
        const found = [];
        if (document.documentElement.scrollWidth > innerWidth) found.push('the page scrolls sideways');
        document.querySelectorAll('.show .hanging').forEach((wall, i) => {
          if (wall.scrollWidth > wall.clientWidth + 1) found.push(`wall ${i} is too wide`);
          if (wall.scrollHeight > wall.clientHeight + 1 && innerHeight > 600) found.push(`wall ${i} is ${wall.scrollHeight - wall.clientHeight}px too tall`);
          const wide = wall.getBoundingClientRect();
          for (const part of wall.querySelectorAll('img, p, h2, textarea, canvas, button')) {
            const box = part.getBoundingClientRect();
            if (box.width && (box.left < wide.left - 1 || box.right > wide.right + 1)) found.push(`wall ${i}: ${part.tagName} leaves the wall`);
          }
        });
        const text = document.querySelector('.naming textarea');
        if (text.scrollHeight > text.clientHeight + 2) found.push(`the name is cut off by ${text.scrollHeight - text.clientHeight}px`);
        return [...new Set(found)];
      });
      assert.deepEqual(problems, [], `${width} x ${height}`);
      const at = await page.evaluate(() => { const room = document.querySelector('.room'); return room.scrollLeft / room.querySelector('.bay').getBoundingClientRect().width; });
      assert.ok(Math.abs(at - Math.round(at)) < .02, `${width}: still in front of a wall`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'long-name-phone');
    await page.getByRole('button', { name: 'Arrange' }).click();
    const small = await page.evaluate(() => [...document.querySelectorAll('.show button, .work label')].map(e => [e.ariaLabel ?? e.textContent, e.getBoundingClientRect()])
      .filter(([, box]) => box.width && (box.width < 44 || box.height < 44)).map(([name, box]) => `${name} ${box.width} x ${box.height}`));
    assert.deepEqual(small, [], 'everything is large enough to touch');
    assert.equal(await page.evaluate(() => { const list = document.querySelector('.show-arranging'); return list.scrollWidth - list.clientWidth; }), 0);
    await page.getByRole('button', { name: 'Back to the room' }).click();
    await page.keyboard.press('End');
    const poster = await download(page, 'Save the poster');
    assert.equal(poster.name, 'Things-my-grandmother-would-have-liked-to-have-in-the-hall-poster.png');
    return page;
  },
  async 'wallpapers and exhibitions share the page'() {
    const page = await open(`${packed}#follow=nighthawks-3`, still);
    await until(page, 'nighthawks-3');
    await enter(page);
    await page.fill('.naming textarea', '</title><script>document.title="no"</script> & “quotes”');
    await page.keyboard.press('Enter');
    await page.keyboard.press('End');
    const saved = await download(page, 'Save the room');
    assert.equal(saved.name, 'title-script-document-title-no-script-quotes.html');
    assert.ok(!saved.bytes.toString().includes('<script'));
    await page.keyboard.press('Escape');
    await page.locator('.show').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Make a wallpaper' }).click();
    await page.locator('#print-shape [value="square"]').check();
    await page.waitForSelector('.print-save:enabled');
    const print = await download(page, 'Save PNG');
    assert.match(print.name, /^Gallery-Glow-nighthawks-.*-square\.png$/);
    await page.keyboard.press('Escape');
    await page.locator('.print-room').waitFor({ state: 'hidden' });
    await enter(page);
    assert.match(await page.inputValue('.naming textarea'), /^<\/title>/);
    const plain = await open(pathToFileURL(saved.path).href);
    assert.match(await plain.title(), /^<\/title><script>/);
    assert.deepEqual(plain.problems, []);
    return page;
  }
};

const only = process.env.ONLY;
const results = await Promise.all(Object.entries(scenarios).filter(([name]) => !only || name.includes(only)).map(async ([name, run]) => {
  const begun = Date.now();
  try {
    const page = await run();
    if (page) assert.deepEqual(page.problems, []);
    console.log(`ok      ${name} (${Date.now() - begun} ms)`);
    return true;
  } catch (error) {
    console.error(`FAILED  ${name}\n${error.stack}`);
    return false;
  }
}));
await browser.close();
server.close();
await rm(work, { recursive: true });
if (!results.every(Boolean)) process.exit(1);
