#!/usr/bin/env node
// Builds docs/atlas.html, its images and the ribbon on the home page.
//
//   node Tools/Atlas/build.mjs           write everything
//   node Tools/Atlas/build.mjs --check   fail if anything on disk is out of date
//
// No dependencies and no image decoding. See README.md in this folder.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readCatalog, root } from '../Anatomy/catalog.mjs';
import {
  closeLook, contrast, difference, escape, findMatch, headline, indexSwatches, inkOn, pictureHTML, spell, wallHTML, wallStyle
} from '../../docs/atlas-model.js';

const read = name => readFileSync(join(root, name), 'utf8');
const json = name => JSON.parse(read(name));
const IMAGES = 'docs/assets/atlas';
const WIDE = 14, NARROW = 7;

// The four paintings the website already shows larger than a thumbnail.
const LARGER = {
  'Botticelli/Birth_of_Venus': [['birth-of-venus-800.webp', 800, 503], ['birth-of-venus-1600.webp', 1600, 1005]],
  'Church/Heart_of_the_Andes': [['church-andes.webp', 1000, 550]],
  'Monet/Stacks_of_Wheat_End_of_Summer': [['monet-wheat.webp', 1000, 591]],
  'Hopper/Nighthawks': [['hopper-nighthawks.webp', 1000, 545]]
};

const slug = imageName => imageName.split('/')[1].replace(/_[\d.]+$/, '').replaceAll('_', '-').toLowerCase();

// Every image comes from a page that is already public. Nothing is resized or
// re-encoded, and the 4K artwork in the app is never opened.
export function publicImages(page = read('docs/anatomy.html')) {
  const images = new Map();
  for (const [, name, data] of page.matchAll(/"imageName":"([^"]+)"[^{}]*?"image":"data:image\/jpeg;base64,([^"]+)"/g)) {
    images.set(name, Buffer.from(data, 'base64'));
  }
  return images;
}

export function jpegSize(data) {
  for (let i = 2; i < data.length - 9;) {
    if (data[i + 1] >= 0xc0 && data[i + 1] <= 0xc2) return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
    i += 2 + data.readUInt16BE(i + 2);
  }
  throw new Error('Not a JPEG');
}

// | Work | Artist | [Museum, City, number](link) | Rights | Notes |
export function museumRecords(markdown = read('Tools/Art/SOURCES.md')) {
  return [...markdown.matchAll(/^\| ([^|]+?) \| [^|]+ \| \[([^,\]]+)[^\]]*\]\((https:[^)]+)\) \|/gm)]
    .map(([, title, museum, href]) => ({ title, museum, href }));
}

export function readAtlas() {
  const pigments = json('Gallery Glow/Pigments.json');
  const details = json('Gallery Glow/Details.json');
  const places = json('Tools/Atlas/places.json');
  const words = json('Tools/Atlas/words.json');
  const images = publicImages();
  const records = museumRecords();
  const problems = [];
  const paintings = readCatalog().paintings.map(({ title, year, artist, imageName }) => {
    const text = words.paintings[imageName];
    for (const [file, entry] of Object.entries({ Pigments: pigments, Details: details, places, words: words.paintings })) {
      if (!entry[imageName]) problems.push(`${imageName} is missing from ${file}.json`);
    }
    if (!images.has(imageName)) problems.push(`${imageName} has no public image in docs/anatomy.html`);
    if (problems.length) return null;
    const colors = pigments[imageName].colors;
    if (text.colors.length !== colors.length || places[imageName].length !== colors.length) problems.push(`${imageName} needs ${colors.length} names and places`);
    const id = slug(imageName);
    const thumbnail = `assets/atlas/${id}.jpg`;
    const larger = LARGER[imageName];
    const [src, width, height] = larger?.at(-1) ?? [];
    return {
      id, imageName, title, artist, year, alt: text.alt, thumbnail,
      image: larger
        ? { src: `assets/${src}`, width, height, ...(larger.length > 1 && { srcset: larger.map(([file, w]) => `assets/${file} ${w}w`).join(', ') }) }
        : { src: thumbnail, ...jpegSize(images.get(imageName)) },
      detail: details[imageName],
      record: records.find(record => record.title === title || record.title.startsWith(`${title} (`)),
      colors: colors.map((hex, i) => ({ hex, name: text.colors[i], place: places[imageName][i] }))
    };
  });
  const known = new Set(paintings.map(painting => painting?.imageName));
  for (const name of Object.keys(words.paintings)) if (!known.has(name)) problems.push(`words.json names ${name}, which left the collection`);
  if (problems.length) throw new Error(problems.join('\n'));
  const swatches = indexSwatches(paintings);
  for (const id of [words.opening, ...words.neighbors.flat()]) if (!swatches.has(id)) throw new Error(`words.json: no color ${id}`);
  for (const [from, to] of words.neighbors) {
    const found = findMatch(swatches, swatches.get(from)).to.id;
    if (found !== to) throw new Error(`words.json: ${from} now leads to ${found}, not ${to}`);
  }
  return { paintings, swatches, words, images };
}

// Arrange the colors so that each one sits beside the colors most like it, with a
// gentle pull toward light at the top and warm on the left. Swaps are accepted or refused with whole
// numbers and a fixed random sequence, so every machine draws the same field.
export function arrange(swatches, columns, steps = 900_000) {
  const list = [...swatches.values()];
  const rows = list.length / columns;
  const near = list.map(a => list.map(b => Math.round(difference(a.lab, b.lab) * 10_000)));
  const rank = (value, spread) => {
    const order = list.map((_, i) => i).sort((a, b) => value(list[a]) - value(list[b]) || a - b);
    const at = [];
    order.forEach((i, position) => { at[i] = Math.round(position / (list.length - 1) * spread); });
    return at;
  };
  const down = rank(swatch => -swatch.lab[0], (rows - 1) * 100);
  const across = rank(swatch => swatch.lab[2] * -1 + swatch.lab[1] * -0.6, (columns - 1) * 100);
  const pull = (i, cell) => Math.round(Math.abs(down[i] - Math.floor(cell / columns) * 100) * 0.6
    + Math.abs(across[i] - cell % columns * 100) * 8 / columns);
  const beside = list.map((_, cell) => {
    const x = cell % columns, y = Math.floor(cell / columns);
    return [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]
      .filter(([a, b]) => a >= 0 && a < columns && b >= 0 && b < rows).map(([a, b]) => b * columns + a);
  });
  const cells = list.map((_, i) => i).sort((a, b) => down[a] - down[b] || a - b);
  let seed = 1874;
  const random = below => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) % below;
  };
  const cost = cell => beside[cell].reduce((sum, other) => sum + near[cells[cell]][cells[other]], pull(cells[cell], cell));
  for (let step = 0; step < steps; step++) {
    const a = random(cells.length), b = random(cells.length);
    if (a === b) continue;
    const before = cost(a) + cost(b);
    [cells[a], cells[b]] = [cells[b], cells[a]];
    const allowed = Math.floor(900 * (steps - step) / steps * (steps - step) / steps);
    if (cost(a) + cost(b) - before > (allowed && random(allowed))) [cells[a], cells[b]] = [cells[b], cells[a]];
  }
  return cells.map(i => list[i].id);
}

const percent = value => `${+(value * 100).toFixed(2)}%`;
const APP = 'https://apps.apple.com/app/id6779811163';

export function buildPage({ paintings, swatches, words }) {
  const leadsTo = id => findMatch(swatches, swatches.get(id)).to.id;
  const wide = arrange(swatches, WIDE), narrow = arrange(swatches, NARROW);
  const count = spell(paintings.length);

  const tiles = wide.map(id => {
    const { hex, name, place, painting } = swatches.get(id);
    return `        <a class="tile" href="#${leadsTo(id)}" data-swatch="${id}" style="${wallStyle({ hex })};--m:${narrow.indexOf(id)};--at:${percent(place[0])} ${percent(place[1])};--art:url(${painting.thumbnail})"><i></i><span class="unseen">${escape(name)}. ${escape(painting.title)}, ${painting.year}</span></a>`;
  }).join('\n');

  const opening = findMatch(swatches, swatches.get(words.opening));
  const wall = (side, swatch) => `<article class="wall" data-side="${side}" style="${wallStyle(swatch)}">\n${wallHTML(swatch, leadsTo)}\n</article>`;

  const neighbors = words.neighbors.map(([a, b]) => {
    const side = id => {
      const { hex, name, painting } = swatches.get(id);
      return `<span class="half" style="${wallStyle({ hex })}"><b>${escape(name)}</b><span>${escape(painting.title)}, ${painting.year}</span></span>`;
    };
    return `        <li><a href="#${b}" data-swatch="${a}">${side(a)}${side(b)}</a></li>`;
  }).join('\n');

  const bars = painting => `<ul class="bars" aria-label="Colors in ${escape(painting.title)}">${painting.colors.map((color, i) => {
    const id = `${painting.id}-${i + 1}`;
    return `<li><a class="bar" id="${id}" href="#${leadsTo(id)}" data-swatch="${id}" style="${wallStyle(color)}">${escape(color.name)}</a></li>`;
  }).join('')}</ul>`;

  let looks = 0;
  const plates = [...paintings].sort((a, b) => a.year - b.year || a.title.localeCompare(b.title, 'en')).map(painting => {
    const { id, title, artist, year, detail, record, imageName, image, thumbnail } = painting;
    const caption = `<h3>${escape(title)}</h3>
          <p>${escape(artist)}, ${year}</p>`;
    const small = { ...painting, image: { ...image, src: thumbnail, srcset: undefined } };
    const link = record ? `\n          <a class="record" href="${record.href}">${escape(record.museum)} record</a>` : '';
    if (!LARGER[imageName]) {
      return `      <article class="plate" id="${id}">
        <div class="strip">${pictureHTML(small, { lazy: true })}${bars(painting)}</div>
        <div class="plate-text">
          ${caption}
          <p class="note">${escape(detail.note)}</p>${link}
        </div>
      </article>`;
    }
    const look = closeLook(detail, image);
    const box = Object.entries(look.box).map(([side, value]) => `${side}:${percent(value)}`).join(';');
    return `      <article class="plate look${looks++ % 2 ? ' flip' : ''}" id="${id}">
        <div class="window"><img src="${image.src}" width="${image.width}" height="${image.height}" loading="lazy" alt="" style="width:${percent(look.width)};left:${percent(look.left)};top:${percent(look.top)}"></div>
        <div class="plate-text">
          <p class="note">${escape(detail.note)}</p>
          ${caption}
        </div>
        <div class="strip"><div class="whole">${pictureHTML(small, { lazy: true })}<i style="${box}"></i></div>${bars(painting)}</div>
      </article>`;
  }).join('\n');

  const data = JSON.stringify({
    columns: [WIDE, NARROW], opening: words.opening,
    paintings: paintings.map(({ id, title, artist, year, alt, image, colors }) => ({ id, title, artist, year, alt, image, colors: colors.map(({ hex, name }) => ({ hex, name })) }))
  }).replaceAll('<', '\\u003c');

  return `<!DOCTYPE html>
<!-- Generated by Tools/Atlas/build.mjs. Edit the template there, then run it. -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#f6f5ef">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'">
  <script src="theme.js?v=3"></script>
  <title>Gallery Glow — Follow a color</title>
  <meta name="description" content="${count} paintings, four colors sampled from each. Choose one and see which other painting shares it, sometimes from centuries away.">
  <link rel="canonical" href="https://yssf-c.github.io/Gallery-Glow/atlas.html">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Follow a color through Gallery Glow">
  <meta property="og:description" content="${count} paintings, four colors sampled from each. Choose one and see which other painting shares it.">
  <meta property="og:url" content="https://yssf-c.github.io/Gallery-Glow/atlas.html">
  <meta property="og:image" content="https://yssf-c.github.io/Gallery-Glow/assets/gallery-glow-social.jpg">
  <meta property="og:image:alt" content="Gallery Glow — classic art for Apple TV">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="favicon.ico?v=5" sizes="16x16 32x32 48x48">
  <link rel="icon" href="favicon-32.png?v=5" type="image/png" sizes="32x32">
  <link rel="icon" href="favicon.svg?v=5" type="image/svg+xml" sizes="any">
  <link rel="apple-touch-icon" href="apple-touch-icon.png?v=5" sizes="180x180">
  <link rel="stylesheet" href="style.css">
  <link rel="stylesheet" href="theme.css?v=3">
  <link rel="stylesheet" href="atlas.css?v=2">
  <link rel="stylesheet" href="atlas-prints.css?v=1">
  <link rel="stylesheet" href="atlas-exhibition.css?v=1">
  <link rel="stylesheet" href="atlas-yours.css?v=2">
  <script defer src="pigment-print.js?v=1"></script>
  <script type="module" src="atlas.js?v=5"></script>
</head>
<body class="atlas-page">
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="shell">
    <header class="document-header"><a class="wordmark" href="./">Gallery Glow</a><div class="header-actions"><a class="back-link" href="./">Back home <span aria-hidden="true">↗</span></a><div class="theme-slot" hidden></div></div></header>
  </div>
  <main id="main" tabindex="-1">
    <div class="shell opening">
      <h1>Follow a color.</h1>
      <div class="opening-text">
        <p>${count} paintings, four colors sampled from each. Choose one and see which other painting shares it.</p>
        <div class="bring" hidden>
          <button class="pill bring-photo" type="button">Start with a photo of yours <span class="arrow" aria-hidden="true">+</span></button>
          <div class="bring-also">
            <button class="bring-color" type="button">or pick a color</button>
            <p>Photos stay on this device.</p>
          </div>
        </div>
      </div>
    </div>

    <section class="field-section" aria-label="All ${swatches.size} colors">
      <div class="field" id="colors">
${tiles}
      </div>
      <div class="shell"><p class="field-caption" aria-hidden="true"><span class="field-default">The closest colors sit side by side.</span></p></div>
    </section>

    <section class="stage" id="pair" aria-labelledby="pair-title">
      <div class="shell stage-bar">
        <h2 id="pair-title" tabindex="-1">${headline(opening)}</h2>
        <button class="only" type="button" aria-pressed="false" hidden><span class="only-mark" aria-hidden="true"></span>Show only this color</button>
      </div>
      <div class="walls">
${wall('from', opening.from)}
${wall('to', opening.to)}
        <a class="pill follow" href="#${opening.to.id}"><span class="follow-text">Follow this color</span> <span class="arrow" aria-hidden="true">→</span></a>
      </div>
      <div class="shell stage-foot">
        <p class="hint" hidden>Or touch any part of either painting to follow the color you find there.</p>
        <div class="makers">
          <button class="make-show" type="button" hidden><span aria-hidden="true"></span><b>Hang an exhibition</b></button>
          <button class="make-print" type="button" hidden><span aria-hidden="true"></span>Make a wallpaper</button>
        </div>
        <a href="#colors">Back to all ${swatches.size} colors</a>
        <div class="route" hidden>
          <h3>Your route</h3>
          <ol></ol>
          <p></p>
        </div>
      </div>
      <p class="unseen" id="pair-status" role="status"></p>
    </section>

    <section class="neighbors" aria-labelledby="neighbors-title">
      <div class="shell atlas-heading">
        <h2 id="neighbors-title">Unlikely neighbors.</h2>
        <p>Each pair meets in the middle. Where you can’t find the edge, the two colors are almost the same.</p>
      </div>
      <ul>
${neighbors}
      </ul>
    </section>

    <section class="shell plates" aria-labelledby="plates-title">
      <div class="atlas-heading">
        <h2 id="plates-title">All <span>${count.toLowerCase()},</span> oldest first.</h2>
        <p>Something small to look for in each painting, and the four colors that lead out of it.</p>
      </div>
      <div class="plate-grid">
${plates}
      </div>
    </section>

    <section class="shell atlas-end" aria-labelledby="end-title">
      <div>
        <h2 id="end-title">Now see them across the room.</h2>
        <p>All ${count.toLowerCase()} paintings are in Gallery Glow for Apple TV. One is free to enjoy in full screen every day.</p>
        <div class="call-to-action">
          <a class="pill" href="${APP}">Download on the App Store <span class="arrow" aria-hidden="true">↗</span></a>
          <p class="download-note">Free to download · Apple TV · tvOS 18+</p>
        </div>
        <nav class="end-links" aria-label="More about Gallery Glow">
          <a href="where.html">Where is this? A close-looking game</a>
          <a href="./#inside">Take a look inside the app</a>
          <a href="anatomy.html">See how a painting reaches the screen</a>
          <a href="support.html">How Lifetime works</a>
        </nav>
      </div>
      <div class="method">
        <h3>How the colors were matched</h3>
        <p>Four colors were measured from the picture of each painting used in the app, then compared in OKLab, a color space built around how people see difference. If several paintings come very close, you’ll see the one furthest away in time.</p>
        <p>A match means two colors look alike in these pictures. It doesn’t mean the painters used the same paint. Each name says where that color is easiest to find. Some dates are approximate, so the years between them are too.</p>
        <p>A color of yours is compared with all the paint in each picture, not only its four colors. A photo is measured on your device and never leaves this tab. The light it was taken in changes its colors, so daylight gives the truest match.</p>
      </div>
    </section>
  </main>
  <div class="shell">
    <footer class="site-footer"><p>© 2026 Youssef Chouay</p><nav aria-label="Footer"><a href="${APP}">App Store</a><a href="support.html">Support</a><a href="privacy.html">Privacy</a><a href="https://youssefchouay.com">Contact</a></nav></footer>
  </div>
  <dialog class="print-room" aria-labelledby="print-title">
    <div class="print-layout">
      <form method="dialog"><button class="print-close" aria-label="Close wallpaper maker">×</button></form>
      <div class="print-wall">
        <canvas aria-label="Wallpaper preview" role="img"></canvas>
        <div class="edition">
          <button type="button" aria-label="Previous variation">←</button>
          <output aria-live="polite"></output>
          <button type="button" aria-label="Next variation">→</button>
        </div>
      </div>
      <div class="print-tools">
        <h2 id="print-title">Make a wallpaper.</h2>
        <fieldset id="print-palette"><legend>Colors from</legend></fieldset>
        <fieldset id="print-technique"><legend>Technique</legend></fieldset>
        <fieldset id="print-shape"><legend>Screen</legend></fieldset>
        <button type="button" class="print-save">Save PNG</button>
        <p role="status">Made on this device.</p>
      </div>
    </div>
  </dialog>
  <dialog class="show" aria-label="Your exhibition">
    <div class="show-top">
      <button type="button" class="show-arrange" aria-expanded="false">Arrange</button>
      <button type="button" class="show-close" aria-label="Leave the exhibition">×</button>
    </div>
    <div class="room" tabindex="0" role="group" aria-label="The room. Move with the arrow keys"></div>
    <div class="show-walk">
      <button type="button" class="show-back" aria-label="Previous wall">←</button>
      <input type="range" min="0" step="any" value="0" aria-label="Walk through the exhibition">
      <button type="button" class="show-next" aria-label="Next wall">→</button>
    </div>
    <div class="show-arranging" hidden>
      <div class="arranging-head">
        <h2 tabindex="-1">Arrange your exhibition.</h2>
        <p>Drag a painting to move it, or use the arrows. The four colors beside it are its own: choose one for its wall.</p>
      </div>
      <ol class="works"></ol>
      <section class="also" aria-labelledby="also-title">
        <h3 id="also-title">Also found on the way</h3>
        <ul></ul>
      </section>
    </div>
    <p class="unseen" role="status"></p>
  </dialog>
  <dialog class="yours" aria-labelledby="yours-title"></dialog>
  <script type="application/json" id="atlas-data">${data}</script>
</body>
</html>
`;
}

// A strip of every color on the home page. It winds down and up through the
// columns of the field, so the light rises and falls along it.
export function ribbon(swatches) {
  const wide = arrange(swatches, WIDE), rows = wide.length / WIDE;
  const colors = wide.map((_, i) => {
    const x = Math.floor(i / rows), y = i % rows;
    return swatches.get(wide[(x % 2 ? rows - 1 - y : y) * WIDE + x]).hex;
  });
  const stops = colors.map((hex, i) => `${hex} ${percent(i / colors.length)} ${percent((i + 1) / colors.length)}`);
  return `<span class="atlas-ribbon-colors" style="background:linear-gradient(90deg,${stops.join(',')})"></span>`;
}

export function build() {
  const atlas = readAtlas();
  const files = new Map([['docs/atlas.html', buildPage(atlas)]]);
  for (const painting of atlas.paintings) files.set(`docs/${painting.thumbnail}`, atlas.images.get(painting.imageName));
  const home = read('docs/index.html');
  const marked = /(<!-- atlas ribbon -->)[^]*?(<!-- \/atlas ribbon -->)/;
  if (!marked.test(home)) throw new Error('docs/index.html lost its atlas ribbon markers');
  files.set('docs/index.html', home.replace(marked, (_, open, close) => open + ribbon(atlas.swatches) + close));
  for (const swatch of atlas.swatches.values()) {
    if (contrast(swatch.hex, inkOn(swatch.hex)) < 4.5) throw new Error(`${swatch.id}: text would be hard to read`);
  }
  return { ...atlas, files };
}

if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  const { files, paintings, swatches } = build();
  const stale = [...files].filter(([name, content]) => !existsSync(join(root, name)) || !readFileSync(join(root, name)).equals(Buffer.from(content))).map(([name]) => name);
  const extra = existsSync(join(root, IMAGES)) ? readdirSync(join(root, IMAGES)).map(name => `${IMAGES}/${name}`).filter(name => !files.has(name)) : [];
  if (process.argv.includes('--check')) {
    if (stale.length || extra.length) {
      console.error([...stale.map(name => `${name} is out of date`), ...extra.map(name => `${name} is not used`), 'Run node Tools/Atlas/build.mjs'].join('\n'));
      process.exit(1);
    }
    console.log(`Verified the color atlas: ${paintings.length} paintings, ${swatches.size} colors, every image already public.`);
  } else {
    for (const name of stale) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), files.get(name));
    }
    for (const name of extra) console.warn(`${relative(root, join(root, name))} is not used and can be deleted`);
    console.log(`Built the color atlas: ${paintings.length} paintings, ${swatches.size} colors, ${stale.length} files written.`);
  }
}
