#!/usr/bin/env node
// Packs the whole casebook as one HTML file to take home. It opens without a
// connection and never makes a request.
//
//   node Tools/Where/portable.mjs [output.html]
//
// This edition uses the app's own pictures, so it is for your own screens and
// stays outside the public website. Needs Python 3 with Pillow for the crops.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPage, readGame } from './build.mjs';
import { addPostcards, pictures } from './postcard.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = name => readFileSync(join(root, 'docs', name), 'utf8');
const script = code => code.replace(/<\/script/gi, '<\\/script');
const jpeg = file => 'data:image/jpeg;base64,' + readFileSync(file).toString('base64');
const [output, ...rest] = process.argv.slice(2);
if (rest.length || output?.startsWith('-')) throw new Error('Use portable.mjs [output.html]');
const target = resolve(output ?? join(root, 'artifacts/Where-is-this.html'));
if (target.startsWith(join(root, 'docs/'))) throw new Error('Save the take-home edition outside the public website.');

const game = readGame();
const folder = mkdtempSync(join(tmpdir(), 'where-pieces-'));
try {
  execFileSync('python3', [join(root, 'Tools/Where/pieces.py'), folder], { stdio: 'inherit' });
  for (const mystery of game.mysteries) mystery.piece = jpeg(join(folder, `${mystery.id}.jpg`));
} finally { rmSync(folder, { recursive: true, force: true }); }
// The game and the postcard desk share the same high-resolution plates.
// Keeping them once also leaves just one URL per artwork for the image cache.
const { sample, fine } = pictures();
for (const painting of game.paintings) {
  const file = join(root, 'Gallery Glow/Artworks', painting.name.replaceAll('/', '_'));
  painting.image = fine[painting.name];
  if (!painting.image || painting.image.width < 1900) throw new Error(`Check the large picture of ${painting.title}`);
  painting.thumb = jpeg(`${file}-card.jpg`);
}

const model = read('where-model.js');
const code = read('where.js').replace(/from '\.\/where-model\.js\?v=\d+'/, () => `from 'data:text/javascript;base64,${Buffer.from(model).toString('base64')}'`);
if (/from ['"]\.\//.test(code)) throw new Error('The imports of where.js changed. Update portable.mjs.');
const base = 'https://yssf-c.github.io/Gallery-Glow/';
const html = buildPage(game)
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\' data:; form-action \'none\'; base-uri \'none\'">')
  .replace(/\s*<link rel="(?:icon|apple-touch-icon|canonical)"[^>]*>/g, '')
  .replace(/\s*<meta property="og:[^>]*>/g, '')
  .replace(/<link rel="stylesheet" href="([\w.-]+\.css)[^"]*">/g, (_, css) => `<style>${read(css)}</style>`)
  .replace(/<script src="([\w.-]+\.js)[^"]*"><\/script>/g, (_, js) => `<script>${script(read(js))}</script>`)
  .replace(/<script type="module" src="where\.js[^"]*"><\/script>/, () => `<script type="module">${script(code)}</script>`)
  .replace(/href="(?:\.\/|((?:atlas|privacy|support)\.html))"/g, (_, file) => `href="${base}${file ?? ''}"`);
if (/<(?:img|script)[^>]* src="(?!data:)|<link /.test(html) || /"assets\//.test(html)) throw new Error('A page resource was left out of the single file.');
// The postcards belong to this edition only, and leave the page above as it is.
const page = addPostcards(html, sample, game.paintings.length);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, page);
console.log(`Wrote ${target}: ${game.mysteries.length} details and postcards, ${(Buffer.byteLength(page) / 1e6).toFixed(1)} MB`);
