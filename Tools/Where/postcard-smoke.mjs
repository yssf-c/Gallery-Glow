#!/usr/bin/env node
// Writes, hands over, saves, opens, answers and prints postcards in a real browser.
// It takes postcard.mjs's own page or the whole take-home file:
//
//   PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
//     node Tools/Where/postcard-smoke.mjs take-home.html [--only=words] [folder for screenshots]
//
// One browser window at a time, always offline. --only picks the checks whose names
// contain those words, to run them in parts.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { unpack } from './postcard-model.js';

// WHERE_BROWSER=firefox or webkit runs the portable checks. CHROME
// selects a local executable only on Chromium.
const engine = process.env.WHERE_BROWSER || 'chromium';
const playwright = await import(process.env.PLAYWRIGHT ?? 'playwright');
const args = process.argv.slice(2), only = args.filter(arg => arg.startsWith('--only=')).map(arg => arg.slice(7)), [file, shots] = args.filter(arg => !arg.startsWith('--'));
if (!file) throw new Error('Use postcard-smoke.mjs take-home.html [--only=words] [folder]');
const folder = mkdtempSync(join(tmpdir(), 'postcard-smoke-'));
const browser = await playwright[engine].launch({ executablePath: process.env.WHERE_EXECUTABLE || (engine === 'chromium' ? process.env.CHROME : undefined), timeout: 120000 });
const desk = { viewport: { width: 1440, height: 900 } }, phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: engine !== 'firefox', hasTouch: true };

async function visit(path, options = desk) {
  const context = await browser.newContext({ offline: engine !== 'webkit', acceptDownloads: true, colorScheme: 'light', reducedMotion: 'reduce', ...options });
  const page = await context.newPage();
  await page.route(/^https?:/i, route => route.abort());
  page.setDefaultTimeout(60000);
  page.problems = [];
  page.on('pageerror', error => page.problems.push(error.message));
  page.on('console', message => message.type() === 'error' && page.problems.push(message.text()));
  page.on('dialog', dialog => { page.problems.push(`dialog: ${dialog.message()}`); dialog.dismiss(); });
  page.on('request', request => /^(?:data|blob|file):/.test(request.url()) || page.problems.push(`outside request: ${request.url()}`));
  page.on('framenavigated', frame => { if (/mia|youssef|%/i.test(frame.url().split('/').at(-1))) page.problems.push(`private address: ${frame.url()}`); });
  await page.goto(pathToFileURL(resolve(path)).href);
  return page;
}
async function done(page) {
  const kept = await page.evaluate(async () => ({ cookie: document.cookie, session: sessionStorage.length, local: Object.keys(localStorage).filter(key => key !== 'gallery-glow-theme'), databases: (await indexedDB.databases()).length, state: history.state, title: document.title }));
  assert.deepEqual([kept.cookie, kept.session, kept.local, kept.databases, kept.state], ['', 0, [], 0, null], 'nothing is kept');
  assert.doesNotMatch(kept.title, /Mia|Youssef/);
  assert.deepEqual(page.problems, []);
  await page.context().close();
}
const shot = (page, name) => shots && page.screenshot({ path: join(shots, `postcard-${name}.png`) });
const text = (page, selector) => page.locator(selector).innerText();
const screen = (page, name) => page.waitForSelector(`.pc.is-${name}`);
const place = async (page, x, y) => { const box = await page.locator('.pc-surface').boundingBox(); return [box.x + box.width * x, box.y + box.height * y]; };
const wide = page => page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
const start = async page => { await page.locator('.pc-invite button').click(); await screen(page, 'choose'); };
const stand = async (page, title, x, y) => {
  await page.locator(`.pc-work[aria-label^="${title}"]`).click();
  await screen(page, 'spot');
  await page.waitForFunction(() => document.querySelector('.pc .pc-front').style.getPropertyValue('--card'));
  await page.mouse.click(...await place(page, x, y));
  await page.waitForTimeout(60);
};
const ring = page => page.evaluate(() => { const { left, top, width } = document.querySelector('.pc-here, .pc-found').style; return [left, top, width].map(value => parseFloat(value) / 100); });
const near = (a, b, by = 0.004) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
/** Everything in the page that a person or a search in the page could come across. */
const visible = page => page.evaluate(() => { const copy = document.documentElement.cloneNode(true); for (const node of copy.querySelectorAll('script, style')) node.remove(); return copy.outerHTML.replace(/data:[^"')]+/g, '') + document.title + location.href; });
async function save(page, name) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save it as a file' }).click()]);
  assert.equal(download.suggestedFilename(), 'Gallery-Glow-postcard.html');
  const path = join(folder, name);
  await download.saveAs(path);
  return path;
}
const inside = path => { const data = JSON.parse(readFileSync(path, 'utf8').match(/id="postcard-data">(.*?)<\/script>/)[1]); return { ...data, card: unpack(data.post, data.paintings) }; };
let saved;
async function savedCard() {
  if (saved) return saved;
  const page = await visit(file);
  await start(page);
  await stand(page, 'Breezing Up', 0.42, 0.66);
  await page.getByRole('button', { name: 'I’m here' }).click();
  await page.fill('#pc-to', 'Mia');
  await page.fill('#pc-from', 'Youssef');
  await page.fill('#pc-clue', 'Out of the wind, by the red sleeve.');
  await page.fill('#pc-after', 'Now look for the gull.');
  saved = await save(page, 'saved.html');
  await done(page);
  return saved;
}

const checks = {
  async 'a card is written, handed over and found with a mouse'() {
    const page = await visit(file);
    await start(page);
    assert.equal(await page.locator('.pc-work').count(), 21);
    await shot(page, 'choose');
    await stand(page, 'Breezing Up', 0.42, 0.66);
    let [x, y, w] = await ring(page);
    near(x, 0.42); near(y, 0.66);
    const before = await page.evaluate(() => document.querySelector('.pc .pc-front').style.getPropertyValue('--card'));
    // Dragging, the wheel and the slider all move the same ring.
    await page.mouse.move(...await place(page, 0.42, 0.66));
    await page.mouse.down();
    await page.mouse.move(...await place(page, 0.8, 0.3), { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(80);
    [x, y] = await ring(page);
    near(x, 0.8); near(y, 0.3);
    // The card changes color with the place.
    await page.waitForFunction(old => document.querySelector('.pc .pc-front').style.getPropertyValue('--card') !== old, before);
    await page.mouse.wheel(0, -200);
    await page.waitForFunction(old => parseFloat(document.querySelector('.pc-here').style.width) / 100 > old + 0.01, w);
    await page.mouse.move(...await place(page, 0.99, 0.99));
    await page.mouse.down(); await page.mouse.up();
    [x, y, w] = await ring(page);
    near(x, 1 - w / 2, 0.002);
    await page.mouse.click(...await place(page, 0.42, 0.66));
    await page.locator('.pc-size input').press('Home');
    await shot(page, 'spot');
    [x, y, w] = await ring(page);
    await page.getByRole('button', { name: 'I’m here' }).click();
    await screen(page, 'write');
    await page.fill('#pc-to', 'Mia');
    await page.fill('#pc-from', 'Youssef');
    await page.getByRole('button', { name: 'Out of place' }).click();
    assert.equal(await text(page, '.pc-reverse .pc-clue'), 'I don’t think I belong here.');
    await page.fill('#pc-after', 'SECRET-AFTER');
    await shot(page, 'write');
    await page.getByRole('button', { name: 'Stand somewhere else' }).click();
    near((await ring(page))[0], x);
    await page.getByRole('button', { name: 'I’m here' }).click();
    assert.equal(await page.inputValue('#pc-after'), 'SECRET-AFTER', 'the words wait while someone moves');

    await page.getByRole('button', { name: 'Pass it to Mia' }).click();
    await screen(page, 'envelope');
    await shot(page, 'envelope');
    // Nothing on the way to the friend says where, not even going back or looking under the hood.
    const clean = async when => { const all = await visible(page); for (const secret of ['Breezing', 'Homer', 'SECRET-AFTER', x.toFixed(2)]) assert.ok(!all.includes(secret), `${secret} ${when}`); };
    // The game around the postcards names every painting, so look only at the postcards there.
    const own = await page.evaluate(() => document.querySelector('.pc').outerHTML.replace(/data:[^"')]+/g, ''));
    for (const secret of ['Breezing', 'Homer', 'SECRET-AFTER']) assert.ok(!own.includes(secret), secret);
    if (!await page.locator('.disc').count()) await clean('on the envelope');
    await page.goBack();
    await page.waitForSelector('.pc', { state: 'hidden' });
    assert.equal(await page.evaluate(() => document.querySelector('.pc').textContent), '');
    await page.goForward();
    await screen(page, 'envelope');
    assert.equal(await page.locator('.pc input, .pc textarea').count(), 0);

    await page.getByRole('button', { name: 'Open it' }).click();
    await screen(page, 'which');
    assert.equal(await page.locator('.pc-stamps button').count(), 6);
    assert.ok(!(await visible(page)).includes('SECRET-AFTER'));
    assert.equal(await page.evaluate(() => new Set([...document.querySelectorAll('.pc-stamps button')].map(({ attributes }) => [...attributes].map(({ name }) => name).join())).size), 1, 'the right stamp looks like the others');
    await shot(page, 'which');
    await page.locator('.pc-stamps button:not([data-name="Homer/Breezing_Up"])').first().click();
    await page.waitForFunction(() => document.querySelector('.pc-message').textContent.startsWith('Not in '));
    await page.click('[data-name="Homer/Breezing_Up"]');
    await screen(page, 'where');
    await page.mouse.click(...await place(page, 0.96, 0.06));
    await page.waitForFunction(() => document.querySelector('.pc-message').textContent === 'Not in this part.');
    await page.mouse.move(...await place(page, x, y));
    // The glass shows the same circle as the card.
    const [zoom, at] = await page.evaluate(() => { const glass = document.querySelector('.pc-glass').getBoundingClientRect(), under = document.querySelector('.pc-glass img').getBoundingClientRect(); return [glass.width / under.width, (glass.left + glass.width / 2 - under.left) / under.width]; });
    near(zoom, w, 0.002); near(at, x, 0.002);
    await shot(page, 'where');
    await page.mouse.click(...await place(page, x, y));
    await page.waitForSelector('.pc.is-found');
    assert.equal(await text(page, '.pc-after'), 'SECRET-AFTER');
    const place2 = await ring(page);
    near(place2[0], x, 0.001); near(place2[2], w, 0.001);
    await shot(page, 'found');
    await page.getByRole('button', { name: 'Your turn to hide' }).click();
    await stand(page, 'Nighthawks', 0.5, 0.5);
    await page.getByRole('button', { name: 'I’m here' }).click();
    assert.deepEqual([await page.inputValue('#pc-to'), await page.inputValue('#pc-from'), await page.inputValue('#pc-clue'), await page.inputValue('#pc-after')], ['Youssef', 'Mia', '', '']);
    await done(page);
  },

  async 'the keyboard writes and finds a card'() {
    const page = await visit(file);
    await page.focus('.pc-invite button');
    await page.keyboard.press('Enter');
    await screen(page, 'choose');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H1');
    await page.focus('.pc-work[aria-label^="The Birth of Venus"]');
    await page.keyboard.press('Enter');
    await screen(page, 'spot');
    await page.waitForFunction(() => document.querySelector('.pc .pc-front').style.getPropertyValue('--card'));
    await page.focus('.pc-hanging');
    const [x0, y0, w0] = await ring(page);
    for (const key of ['ArrowRight', 'ArrowRight', 'Shift+ArrowRight', 'ArrowUp', '+', '+']) await page.keyboard.press(key);
    await page.waitForFunction(() => /^You are at the .*\. The piece is (?:mostly|almost)/.test(document.querySelector('.pc > .pc-unseen').textContent));
    const [x, y, w] = await ring(page);
    near(x, x0 + 0.065); assert.ok(y < y0 && w > w0 * 1.2);
    await page.focus('.pc-spot, .pc-buttons .pc-pill');
    await page.keyboard.press('Enter');
    await screen(page, 'write');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'pc-to');
    await page.keyboard.type('Mia');
    // The side of the card that faces away cannot be reached.
    assert.deepEqual(await page.evaluate(() => [document.querySelector('.pc .pc-front').inert, document.querySelector('.pc-reverse').inert]), [true, false]);
    await page.focus('.pc-buttons .pc-pill');
    await page.keyboard.press('Enter');
    await screen(page, 'envelope');
    await page.focus('.pc-hand .pc-pill');
    await page.keyboard.press('Enter');
    await screen(page, 'which');
    await page.focus('[data-name="Botticelli/Birth_of_Venus"]');
    await page.keyboard.press('Enter');
    await screen(page, 'where');
    await page.focus('.pc-hanging');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /^(?:Not in|Getting|Very close)/.test(document.querySelector('.pc-message').textContent));
    // Three hints always lead there: a sentence, some light, and the place.
    assert.equal(await text(page, '.pc-help'), 'Hint');
    await page.focus('.pc-help');
    await page.keyboard.press('Enter');
    assert.match(await text(page, '.pc-hint'), /^Look toward the /);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.pc-shade').count(), 1);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.pc.is-found');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'There you are.');
    await done(page);
  },

  async 'fingers drag, pinch and look on a phone'() {
    const page = await visit(file, phone);
    await start(page);
    assert.ok(await wide(page) <= 0, 'choosing fits');
    await page.locator('.pc-work[aria-label^="Heart of the Andes"]').tap();
    await screen(page, 'spot');
    await page.waitForFunction(() => document.querySelector('.pc .pc-front').style.getPropertyValue('--card'));
    const touch = await page.context().newCDPSession(page);
    const fingers = async (type, ...points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: await Promise.all(points.map(async ([x, y], id) => { const [left, top] = await place(page, x, y); return { x: left, y: top, id }; })) });
    await page.locator('.pc-surface').scrollIntoViewIfNeeded();
    await fingers('touchStart', [0.3, 0.5]); await fingers('touchMove', [0.5, 0.6]); await fingers('touchMove', [0.6, 0.7]); await fingers('touchEnd');
    await page.waitForTimeout(60);
    const [x, y, w] = await ring(page);
    near(x, 0.6, 0.01); near(y, 0.7, 0.01);
    await fingers('touchStart', [0.45, 0.5]); await fingers('touchStart', [0.45, 0.5], [0.55, 0.5]); await fingers('touchMove', [0.35, 0.5], [0.65, 0.5]);
    await page.waitForTimeout(60);
    assert.ok((await ring(page))[2] > w * 1.4, 'a pinch stretches the ring');
    const held = (await ring(page))[0];
    await fingers('touchEnd');
    near((await ring(page))[0], held, 0.001);
    await page.getByRole('button', { name: 'I’m here' }).tap();
    await screen(page, 'write');
    assert.ok(await wide(page) <= 0, 'writing fits');
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.pc input, .pc textarea')].every(field => parseFloat(getComputedStyle(field).fontSize) >= 16)), 'the page does not zoom in on a field');
    await page.fill('#pc-to', 'Mia');
    await shot(page, 'phone-write');
    await page.getByRole('button', { name: 'Pass it to Mia' }).tap();
    await screen(page, 'envelope');
    await shot(page, 'phone-envelope');
    await page.locator('.pc-envelope').tap();
    await screen(page, 'which');
    assert.ok(await wide(page) <= 0, 'the stamps fit');
    await shot(page, 'phone-which');
    await page.locator('[data-name="Church/Heart_of_the_Andes"]').tap();
    await screen(page, 'where');
    const [spotX, spotY] = [held, y];
    await page.waitForTimeout(100);
    // A quick drag may end without a last move, and still lands where the finger left.
    await page.evaluate(() => document.querySelector('.pc-surface').addEventListener('pointerdown', event => { window.finger = event.pointerId; }, { once: true }));
    await fingers('touchStart', [0.2, 0.2]);
    const [left, top] = await place(page, 0.7, 0.4);
    await page.evaluate(([clientX, clientY]) => document.querySelector('.pc-surface').dispatchEvent(new PointerEvent('pointerup', { pointerId: window.finger, pointerType: 'touch', clientX, clientY })), [left, top]);
    near(await page.evaluate(() => parseFloat(document.querySelector('.pc-pin').style.left) / 100), 0.7, 0.01);
    await fingers('touchEnd');
    await fingers('touchStart', [0.2, 0.2]); await fingers('touchMove', [spotX, spotY]);
    const lifted = await page.evaluate(() => document.querySelector('.pc-pin').getBoundingClientRect().top - document.querySelector('.pc-glass').getBoundingClientRect().bottom);
    assert.ok(lifted > 0, 'the glass floats above the finger');
    await shot(page, 'phone-where');
    await fingers('touchEnd');
    assert.equal(await page.locator('.is-found').count(), 0, 'lifting a finger is not an answer');
    await page.getByRole('button', { name: 'There you are' }).tap();
    await page.waitForSelector('.pc.is-found');
    assert.ok(await wide(page) <= 0, 'the answer fits');
    await shot(page, 'phone-found');
    for (const target of await page.locator('.pc button:visible').all()) assert.ok((await target.boundingBox()).height >= 40);
    await done(page);
  },

  async 'a saved postcard plays on its own and can be answered twice'() {
    const path = await savedCard(), html = readFileSync(path, 'utf8'), { card, paintings } = inside(path);
    assert.ok(html.length < 7e6 && paintings.length === 6 && card.painting === 'Homer/Breezing_Up');
    assert.doesNotMatch(html.replace(/<script[^]*?<\/script>/g, ''), /gull/);
    assert.ok(!html.includes('Now look for the gull'));
    const page = await visit(path);
    await screen(page, 'envelope');
    assert.equal(await page.evaluate(() => location.hash), '');
    assert.match(await text(page, '.pc-hand'), /You have a postcard\.[^]*Youssef is somewhere inside a painting/);
    await shot(page, 'saved-envelope');
    await page.getByRole('button', { name: 'Open it' }).click();
    await page.click(`[data-name="${card.painting}"]`);
    await screen(page, 'where');
    await page.mouse.click(...await place(page, card.x, card.y));
    await page.waitForSelector('.pc.is-found');
    assert.equal(await text(page, '.pc-after'), 'Now look for the gull.');
    await page.getByRole('button', { name: 'Your turn to hide' }).click();
    assert.equal(await page.locator('.pc-work').count(), 6);
    const reply = paintings.find(({ name }) => name !== card.painting);
    await stand(page, reply.title, 0.3, 0.4);
    await page.getByRole('button', { name: 'I’m here' }).click();
    await page.fill('#pc-clue', 'And now me.');
    const second = await save(page, 'reply.html');
    await done(page);
    const answer = inside(second);
    assert.deepEqual([answer.card.to, answer.card.from, answer.card.clue, answer.card.painting], ['Youssef', 'Mia', 'And now me.', reply.name]);
    assert.ok(!readFileSync(second, 'utf8').includes('red sleeve'), 'an answer does not carry the first card along');
    const last = await visit(second);
    await last.getByRole('button', { name: 'Open it' }).click();
    await last.click(`[data-name="${reply.name}"]`);
    await screen(last, 'where');
    await last.mouse.click(...await place(last, answer.card.x, answer.card.y));
    await last.waitForSelector('.pc.is-found');
    await done(last);
  },

  async 'hostile and awkward words stay words'() {
    const nasty = '</script><img src=x onerror=alert(1)>';
    const sets = [
      { to: '"><b onload=alert(1)>Mia</b>', from: '\u202Efessuoy', clue: `${nasty}{{7*7}}\${alert(1)}<!--`, after: `${nasty}\n<svg/onload=alert(1)>\n&lt;ok&gt; %3Cscript%3E` },
      { to: 'W'.repeat(30), from: 'ﷺ'.repeat(30), clue: 'Donaudampfschifffahrtsgesellschaft'.repeat(4).slice(0, 120), after: 'W'.repeat(240) },
      { to: 'ليلى', from: 'משה', clue: 'أنا هنا، قرب الماء. هل تراني؟', after: 'Z͑ͫ̓ͪ̂ͫ̽͏̴̙̤̞͉͚̯̞̠͍A̴̵̜̰͔ͫ͗͢L̠ͨͧͩ͘G̴̻͈͍͔̹̑͗̎̅͛́Ǫ̵̹̻̝̳͂̌̌͘!' },
      { to: '👩‍👩‍👧‍👦👩‍👩‍👧‍👦', from: '　', clue: '山の向こう、霧の中にいます。静かな場所です。', after: '🌊'.repeat(100) }
    ];
    const page = await visit(file);
    await start(page);
    await stand(page, 'Fine Wind', 0.5, 0.4);
    await page.getByRole('button', { name: 'I’m here' }).click();
    const paths = [];
    for (const [i, set] of sets.entries()) {
      for (const [key, value] of Object.entries(set)) await page.fill(`#pc-${key}`, value);
      await page.waitForTimeout(80);
      const spill = await page.evaluate(() => [...document.querySelectorAll('.pc-reverse .pc-clue, .pc-reverse .pc-from, .pc-reverse .pc-to')].filter(node => node.scrollHeight > node.clientHeight + 2 || node.scrollWidth > node.clientWidth + 2).map(node => node.className));
      assert.deepEqual(spill, [], `set ${i} stays on the card`);
      assert.ok(await wide(page) <= 0);
      await shot(page, `words-${i}`);
      paths.push(await save(page, `words-${i}.html`));
    }
    await done(page);
    for (const [i, path] of paths.entries()) {
      const { card } = inside(path), open = await visit(path, i % 2 ? phone : desk);
      await screen(open, 'envelope');
      assert.ok(await wide(open) <= 0, `envelope ${i}`);
      assert.equal(await open.evaluate(() => document.querySelectorAll('.pc b[onload], .pc script, .pc img[src="x"], .pc svg[onload]').length), 0);
      if (card.to) assert.equal(await open.evaluate(() => document.querySelector('.pc-cover .pc-to').textContent), card.to);
      if (i < 2) await shot(open, `words-${i}-envelope`);
      await open.getByRole('button', { name: 'Open it' }).click();
      await screen(open, 'which');
      assert.ok(await wide(open) <= 0, `stamps ${i}`);
      assert.equal(await open.evaluate(() => document.querySelector('.pc-quote').textContent), card.clue);
      await done(open);
    }
    assert.equal(inside(paths[3]).card.from, '', 'a blank name is no name');
  },

  async 'a damaged file says so, and one without a script is still a postcard'() {
    const path = await savedCard(), html = readFileSync(path, 'utf8');
    const broken = join(folder, 'broken.html');
    writeFileSync(broken, html.replace(/"sealed":"[^"]{12}/, '"sealed":"AAAAAAAAAAAA'));
    let page = await visit(broken);
    await screen(page, 'damaged');
    assert.match(await text(page, '.pc-hand'), /damaged on the way/);
    await page.getByRole('button', { name: 'Write a postcard' }).click();
    assert.equal(await page.locator('.pc-work').count(), 6);
    await done(page);
    // Half a download, and a script somebody changed, never start.
    writeFileSync(broken, html.slice(0, html.length / 2));
    page = await visit(broken);
    await page.waitForSelector('.pc-stuck', { state: 'visible' });
    assert.match(await text(page, '.pc-stuck'), /incomplete/);
    await done(page);
    writeFileSync(broken, html.replace(/<\/script>\n<\/body>/, 'alert("changed")</script>\n</body>'));
    page = await visit(broken);
    assert.equal(await page.locator('.pc').count(), 0);
    assert.ok(page.problems.length === 1 && /Content[- ]Security[- ]Policy/i.test(page.problems[0]), String(page.problems));
    page.problems.length = 0;
    await done(page);
    page = await visit(path, { ...phone, javaScriptEnabled: false });
    assert.equal(await page.locator('.pc-still .pc-stamp').count(), 6);
    assert.match(await text(page, '.pc-still'), /red sleeve/);
    assert.ok(!(await page.locator('.pc-still').innerHTML()).includes('gull'));
    await shot(page, 'no-script');
    await page.context().close();
  },

  async 'the card prints on one page, on both kinds of paper'() {
    const page = await visit(file, { ...desk, colorScheme: 'dark' });
    await start(page);
    await stand(page, 'Nighthawks', 0.45, 0.5);
    await page.getByRole('button', { name: 'I’m here' }).click();
    await page.fill('#pc-to', 'Mia');
    await page.fill('#pc-after', 'One\nTwo\nThree\nFour');
    await page.evaluate(() => { window.printed = 0; window.print = () => { window.printed++; }; });
    await page.getByRole('button', { name: 'Print it' }).click();
    await page.waitForFunction(() => window.printed === 1);
    for (const [format, height] of [['A4', 297], ['Letter', 279.4]]) {
      const pdf = await page.pdf({ format, printBackground: true });
      assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g).length, 1, format);
      if (shots) writeFileSync(join(shots, `postcard-${format}.pdf`), pdf);
      // page.pdf() ends printing, so lay the card out again to measure it.
      await page.getByRole('button', { name: 'Print it' }).click();
      await page.waitForFunction(() => document.querySelector('.pc-sheet'));
      await page.emulateMedia({ media: 'print' });
      const size = await page.evaluate(() => { const mm = 25.4 / 96, box = document.querySelector('.pc-sheet').getBoundingClientRect(), card = document.querySelector('.pc-sheet .pc-front').getBoundingClientRect(); return [box.height * mm, card.width * mm, card.height * mm]; });
      assert.ok(size[0] <= height - 24, `${format}: ${size[0]}`);
      near(size[1], 152.4, 0.2); near(size[2], 101.6, 0.2);
      await page.emulateMedia({ media: null });
    }
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    assert.equal(await page.locator('.pc-print > *').count(), 0, 'the answer does not stay in the page');
    await done(page);
  },

  async 'with everything moving, leaving halfway is safe'() {
    const page = await visit(await savedCard(), { ...desk, reducedMotion: 'no-preference' });
    const { card } = inside(saved), open = () => page.getByRole('button', { name: 'Open it' }).click();
    const settled = () => page.waitForFunction(() => !document.getAnimations().some(({ playState }) => playState === 'running') && !document.querySelector('.pc-flight'));
    await open();
    await page.locator('.pc-envelope').click({ force: true });
    await screen(page, 'which');
    await settled();
    // Back while the stamp is being canceled: the painting must not open on its own.
    await page.click(`[data-name="${card.painting}"]`);
    await page.waitForSelector('.pc-stamps .pc-postmark');
    await page.getByRole('button', { name: 'Put it back' }).click();
    await screen(page, 'envelope');
    await page.waitForTimeout(1300);
    assert.equal(await page.locator('.pc.is-envelope').count(), 1);
    await open();
    await screen(page, 'which');
    await page.dblclick(`[data-name="${card.painting}"]`);
    await screen(page, 'where');
    await settled();
    await page.mouse.click(...await place(page, card.x, card.y));
    await page.waitForSelector('.pc-flight');
    // The next turn can start while the piece is still in the air.
    await page.getByRole('button', { name: 'Your turn to hide' }).click();
    await screen(page, 'choose');
    assert.equal(await page.locator('.pc-flight').count(), 0);
    await done(page);
  },

  async 'the game around the postcards still plays'() {
    const page = await visit(file), discs = await page.locator('.disc').count();
    if (!discs) { await done(page); return; }
    await start(page);
    assert.equal(await page.locator('.tray-view').isVisible(), false);
    await page.getByRole('button', { name: 'All pieces' }).click();
    await page.waitForSelector('.tray-view', { state: 'visible' });
    const { mysteries } = await page.evaluate(() => JSON.parse(document.querySelector('#where-data').textContent));
    assert.equal(discs, mysteries.length);
    const [mystery] = mysteries;
    await page.locator(`.disc[data-id="${mystery.id}"]`).click();
    await page.waitForSelector('.lineup');
    assert.equal(await page.locator('.pc').isVisible(), false);
    // A round can be left for a postcard and picked up again.
    await page.evaluate(() => { location.hash = 'postcard'; });
    await screen(page, 'choose');
    assert.equal(await page.locator('.game').isVisible(), false);
    await page.goBack();
    await page.waitForSelector('.lineup');
    await page.click(`.lineup [data-name="${mystery.painting}"]`);
    const art = await page.locator('.surface').boundingBox();
    await page.mouse.click(art.x + art.width * mystery.x, art.y + art.height * mystery.y);
    await page.waitForSelector('.game.is-found-now');
    assert.ok((await text(page, '.panel')).includes(mystery.found));
    await page.click('.to-tray');
    await page.waitForSelector('.tray-view', { state: 'visible' });
    // The table set prints as before, without a postcard in it.
    await page.evaluate(() => { window.print = () => { window.sheets = [document.querySelectorAll('.sheets li').length, document.querySelector('.pc-print').childElementCount]; }; });
    await page.click('.print');
    await page.waitForFunction(() => window.sheets, null, { timeout: 30_000 });
    assert.deepEqual(await page.evaluate(() => window.sheets), [mysteries.length * 2 + 21, 0]);
    await done(page);
  },

  async 'every size of window, light and dark'() {
    const path = await savedCard();
    for (const [name, viewport, colorScheme] of [['small-phone', { width: 320, height: 568 }, 'dark'], ['sideways-phone', { width: 844, height: 390 }, 'light'], ['tablet', { width: 820, height: 1180 }, 'light'], ['laptop', { width: 1180, height: 700 }, 'dark'], ['large', { width: 2200, height: 1240 }, 'light']]) {
      const page = await visit(path, { viewport, colorScheme }), fits = async what => { assert.ok(await wide(page) <= 0, `${name}: ${what}`); await shot(page, `${name}-${what}`); };
      await screen(page, 'envelope');
      await fits('envelope');
      await page.getByRole('button', { name: 'Open it' }).click();
      await screen(page, 'which');
      await fits('which');
      await page.click('[data-name="Homer/Breezing_Up"]');
      await screen(page, 'where');
      await fits('where');
      for (let i = 0; i < 3; i++) await page.click('.pc-help');
      await page.waitForSelector('.pc.is-found');
      await fits('found');
      await page.getByRole('button', { name: 'Your turn to hide' }).click();
      await fits('choose');
      await page.locator('.pc-work').first().click();
      await screen(page, 'spot');
      await page.waitForFunction(() => document.querySelector('.pc .pc-front').style.getPropertyValue('--card'));
      await fits('spot');
      await page.getByRole('button', { name: 'I’m here' }).click();
      await fits('write');
      await done(page);
    }
  }
};

let failed = 0;
try {
  for (const [name, check] of Object.entries(checks)) {
    if (only.length && !only.some(words => name.includes(words))) continue;
    if (engine !== 'chromium' && (name.startsWith('fingers') || name.startsWith('the card prints'))) {
      console.log('skip ' + name + ' (requires Chromium DevTools)');
      continue;
    }
    const from = Date.now();
    try { await check(); console.log(`ok   ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)`); } catch (error) { failed++; console.error(`FAIL ${name}\n${error.stack}`); for (const context of browser.contexts()) await context.close(); }
  }
} finally {
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
