// Verify exported exhibition rooms in a script-free, offline browser.
// node Tools/Atlas/room-proof.mjs path/to/portable.html [number-of-starts]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readAtlas } from './build.mjs';
import { roomFile } from '../../docs/atlas-room.js';
import { indexSwatches, findMatch } from '../../docs/atlas-model.js';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const html = await readFile(process.argv[2], 'utf8');
const data = JSON.parse(html.match(/<script type="application\/json" id="atlas-data">([^<]+)<\/script>/)[1]);
const { paintings } = readAtlas();
const swatches = indexSwatches(data.paintings);
const starts = Number(process.argv[3] ?? 1);
assert(Number.isSafeInteger(starts) && starts >= 1 && starts <= swatches.size);
const work = await mkdtemp(join(tmpdir(), 'gallery-room-'));
const url = join(work, 'room.html');
const notes = p => paintings.find(c => c.id === p.id).detail.note;
const flat = s => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const browser = await chromium.launch({ executablePath: process.env.CHROME });
let pages = 0;
try {
  for (const first of Array.from(swatches.values()).slice(0, starts)) {
    const works = [first];
    while (works.length < paintings.length) {
      const { to } = findMatch(swatches, works.at(-1), new Set(works.map(w => w.painting.id)));
      works.push(to);
    }
    assert.equal(new Set(works.map(w => w.painting.id)).size, paintings.length);
    const title = 'From ' + first.name.toLowerCase();
    await writeFile(url, roomFile({ title, works, notes, source: p => p.image.src }));
    const page = await browser.newPage({ offline: true, javaScriptEnabled: false });
    await page.goto(pathToFileURL(url).href);
    const sizes = await page.locator('article img').evaluateAll(imgs => imgs.map(i => [i.naturalWidth, i.naturalHeight]));
    assert.deepEqual(sizes, works.map(({ painting: { image } }) => [image.width, image.height]));
    for (const format of ['A4', 'Letter']) {
      const bytes = await page.pdf({ printBackground: true, format, landscape: true, preferCSSPageSize: true });
      // Preserve DOM order. Geometric reading order interleaves the two columns.
      const text = execFileSync('pdftotext', ['-raw', '-', '-'], { input: bytes, encoding: 'utf8' }).trimEnd().split('\f');
      assert.equal(text.length, works.length + 2);
      assert(text.every(t => t.trim().length > 0), 'No empty walls');
      assert(flat(text[0]).includes(flat(title)));
      for (const [i, w] of works.entries()) {
        const body = flat(text[i + 1]);
        for (const label of [w.name, w.painting.title, w.painting.artist, notes(w.painting)]) {
          assert(body.includes(flat(label)), `${first.id} ${format} wall ${i + 1}: missing ${label}`);
        }
      }
      pages += text.length;
    }
    await page.close();
    console.log(new Date().toISOString(), first.id, pages, 'verified pages');
  }
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true });
}
