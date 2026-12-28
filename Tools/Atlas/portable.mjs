// Package the public atlas as a single file for classrooms and offline viewing.
// The default edition uses only the public website. --large is for local use.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, jpegSize } from './build.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = name => readFileSync(join(root, 'docs', name), 'utf8');
const script = code => code.replace(/<\/script/gi, '<\\/script');
const url = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const large = process.argv.includes('--large');
const args = process.argv.slice(2).filter(arg => arg !== '--large');
if (args.length > 1 || args[0]?.startsWith('-')) throw new Error('Use portable.mjs [--large] [output.html]');
const target = resolve(args[0] ?? join(root, large ? 'artifacts/Follow-a-color-large.html' : 'output/Follow-a-color.html'));
if (large && target.startsWith(join(root, 'docs/'))) throw new Error('Save the large edition outside the public website.');
const engine = read('pigment-print.js');
const worker = read('pigment-worker.js').replace(/^importScripts\(.*\);$/m, () => engine);
const controls = read('atlas-prints.js').replace(
  "new URL('./pigment-worker.js?v=1', import.meta.url)",
  'localWorkerURL',
) + '\nconst localWorkerURL = URL.createObjectURL(new Blob([' + JSON.stringify(worker) + '], {type:"text/javascript"}));';
// Every module goes inside the one that imports it. A file imported twice becomes
// the same address both times, so the browser still loads it once.
const pack = code => code.replace(/from '\.\/([\w-]+\.js)\?v=\d+'/g, (_, name) =>
  "from '" + url(pack(name === 'atlas-prints.js' ? controls : read(name))) + "'");
const atlas = pack(read('atlas.js'));
if (/from ['"]\.\//.test(atlas) || controls.includes('import.meta.url') || worker.includes('importScripts(')) {
  throw new Error('The atlas imports changed. Update portable.mjs before packing it.');
}
const base = 'https://yssf-c.github.io/Gallery-Glow/';
const { files, paintings } = build();
// Keep the static page light. Upgrade the interactive catalogue once, so an
// exhibition, its print and the saved walls all use the same full-detail JPEG.
// No resizing, re-encoding, copying into docs/ or reading the 4K masters.
const catalogue = new Map(paintings.map(p => [p.id, p.imageName]));
function upgrade(page) {
  if (!large) return page;
  let count = 0;
  const result = page.replace(/(<script type="application\/json" id="atlas-data">)([^<]+)(<\/script>)/, (_, start, body, end) => {
    const data = JSON.parse(body);
    for (const painting of data.paintings) {
      const name = catalogue.get(painting.id).replaceAll('/', '_');
      const jpeg = readFileSync(join(root, 'Gallery Glow/Artworks', name + '-hero.jpg'));
      const { width, height } = jpegSize(jpeg);
      const original = painting.image;
      if (width < 1600 || Math.abs(width / height - original.width / original.height) > 0.04) {
        throw new Error('Check the large painting for ' + painting.id);
      }
      painting.image = { src: 'data:image/jpeg;base64,' + jpeg.toString('base64'), width, height };
      count++;
    }
    return start + JSON.stringify(data).replaceAll('<', '\\u003c') + end;
  });
  if (count !== catalogue.size) throw new Error('Missing paintings in the packed collection.');
  return result;
}
const html = upgrade(files.get('docs/atlas.html'))
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/, '')
  .replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\' data:; worker-src blob:; form-action \'none\'; base-uri \'none\'">')
  .replace(/<link rel="(?:icon|apple-touch-icon)"[^>]*>/g, '')
  .replace(/<link rel="stylesheet" href="([\w.-]+\.css)[^"]*">/g, (_, css) => '<style>' + read(css) + '</style>')
  .replace(/<script(?: defer)? src="([\w.-]+\.js)[^"]*"><\/script>/g, (_, js) => '<script>' + script(read(js)) + '</script>')
  .replace(/<script type="module" src="atlas.js[^"]*"><\/script>/, () => '<script type="module">' + script(atlas) + '</script>')
  .replace(/href="(?:\.\/|((?:anatomy|privacy|support)\.html))([#\w-]*)"/g, (_, file, hash) => 'href="' + base + (file ?? '') + hash + '"')
  .replace(/(?<!\/)assets\/[a-zA-Z0-9/_.-]+\.(?:jpg|webp|png)/g, name => {
    const type = name.endsWith('.jpg') ? 'jpeg' : name.split('.').at(-1);
    return 'data:image/' + type + ';base64,' + readFileSync(join(root, 'docs', name)).toString('base64');
  });
if (/<(?:img|script)[^>]* src="(?!data:)/.test(html) || /<link rel="stylesheet"/.test(html)) {
  throw new Error('A page resource was left out of the portable file.');
}
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, html);
console.log('Wrote', target, Buffer.byteLength(html), 'bytes');
