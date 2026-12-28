// PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome node Tools/Atlas/bench.mjs [baseline revision]
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { root } from '../Anatomy/catalog.mjs';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const results = new Map();
function report(label, times, output) {
  if (results.has(label)) assert.deepEqual(output, results.get(label));
  results.set(label, output);
  times.sort((a, b) => a - b);
  console.log(label, times.length, times[Math.floor(times.length / 2)], times[Math.ceil(times.length * .95) - 1]);
}
try {
  console.log(browser.version(), 'n, median, p95 ms');
  for (const rev of [process.argv[2], 'working'].filter(Boolean)) {
    console.log(rev);
    const page = await browser.newPage({ viewport: { width: 1920, height: 2160 } });
    page.on("pageerror", console.error);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://bench.test') return route.abort();
      const path = 'docs' + url.pathname;
      const body = rev !== 'working' && path.endsWith('.js')
        ? execFileSync('git', ['show', rev + ':' + path], { cwd: root }) : readFileSync(root + '/' + path);
      return route.fulfill(path.endsWith('.js') ? { body, contentType: 'text/javascript' } : { path: root + '/' + path });
    });
    await page.goto('https://bench.test/where.html');
    await page.waitForFunction(() => document.querySelectorAll('.is-drawn').length === document.querySelectorAll('.disc').length);
    console.log('where tray ready ms (single smoke)', await page.evaluate(() => performance.now()));
    const tests = await page.evaluate(async () => {
      const { pixels, sheetOver } = await import('./atlas-sheet.js?v=2');
      const { edgeOf, distanceMap } = await import('./atlas-model.js?v=3');
      const { palette, tally } = await import('./atlas-match.js?v=2');
      const image = new Image();
      image.src = '/assets/birth-of-venus-1600.jpg';
      await image.decode();
      const tests = [];
      const lab = [.5, .04, -.04];
      function measure(label, fn, read) {
        const times = [];
        let output;
        for (let i = 0; i < 33; i++) {
          const start = performance.now();
          output = fn();
          if (i >= 2) times.push(performance.now() - start);
        }
        tests.push([label, times, read(output)]);
      }
      for (const width of [400, 640, 1600]) {
        const photo = pixels(image, image.width, image.height, width / image.width);
        const points = tally(photo, { focus: .6 });
        const map = distanceMap(photo.labs, lab);
        measure('edge ' + map.length, () => edgeOf(map), x => x);
        measure('sheet ' + map.length, () => sheetOver(photo, { lab, hex: '#456789' }), sheet => {
          sheet.draw(.83);
          const bytes = sheet.canvas.getContext('2d').getImageData(0, 0, photo.width, photo.height).data;
          return bytes.reduce((h, x) => Math.imul(h ^ x, 16777619), 1);
        });
        if (width === 400) measure('palette ' + points.length / 4, () => palette(points), x => x);
      }
      const worker = new Worker('./pigment-worker.js');
      for (const style of ['woodblock', 'veil', 'marbled']) {
        const times = [];
        let blob;
        for (let i = 0; i < 6; i++) {
          const start = performance.now();
          blob = await new Promise((resolve, reject) => {
            worker.onmessage = e => resolve(e.data);
            worker.onerror = reject;
            worker.postMessage({ width: 3840, height: 2160, options: { style, seed: 'venus' } });
          });
          if (i) times.push(performance.now() - start);
        }
        tests.push([style, times, Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())))]);
      }
      worker.terminate();
      return tests;
    });
    for (const test of tests) report(...test);
    await page.close();
  }
} finally { await browser.close(); }
