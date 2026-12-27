#!/usr/bin/env node
// Adds "Wish you were here.", the postcards, to the take-home edition.
//
//   node Tools/Where/postcard.mjs [output.html]   the postcards on their own, to work on them
//
// portable.mjs calls addPostcards() for the real thing. Like that file, this one
// uses the app's own pictures and stays outside the public website.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { root } from '../Anatomy/catalog.mjs';
import { readAtlas } from '../Atlas/build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const source = name => readFileSync(join(here, name), 'utf8');

/**
 * Four small modules as one script. A saved postcard allows exactly this script by
 * its hash, so nothing can be imported and nothing a person wrote can ever run.
 */
export function bundle(entry = join(here, 'postcard.js')) {
  const done = new Map();
  const link = code => code.replace(/^import \{([^}]+)\} from '([^']+)';$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = ${id(from)};`);
  const id = from => `$${basename(from, '.js').replaceAll('-', '_')}`;
  const visit = file => {
    const code = readFileSync(file, 'utf8');
    for (const [, from] of code.matchAll(/^import \{[^}]+\} from '([^']+)';$/gm)) {
      const next = resolve(dirname(file), from);
      if (!done.has(next)) done.set(next, wrap(next, visit(next)));
    }
    return code;
  };
  const wrap = (file, code) => {
    const names = [...code.matchAll(/^export (?:async )?(?:const|let|function) (\w+)/gm)].map(match => match[1]);
    return `const ${id(file)} = (() => {\n${link(code).replace(/^export /gm, '')}\nreturn { ${names.join(', ')} };\n})();`;
  };
  const main = link(visit(entry));
  const code = `\n${[...done.values(), main].join('\n')}`.replace(/\r/g, '');
  if (/^\s*(?:import|export)\b/m.test(code)) throw new Error('postcard.mjs could not join every module.');
  if (/<\/script|<!--/i.test(code)) throw new Error('The script would end too early.');
  return code;
}
export const hashOf = code => `sha256-${createHash('sha256').update(code).digest('base64')}`;

// A pine tree by Hiroshige, for the invitation. No case is near it.
const SAMPLE = { painting: 'Hiroshige/Eight_Views_of_Kanazawa_at_Night', x: 0.262, y: 0.69, r: 0.07, color: '#2d6472', on: '#f6f5ef' };

export function pictures() {
  const folder = mkdtempSync(join(tmpdir(), 'where-postcards-'));
  try {
    execFileSync('python3', [join(here, 'postcard-pictures.py'), folder, JSON.stringify(SAMPLE)], { stdio: ['ignore', 'inherit', 'inherit'] });
    const data = file => `data:image/webp;base64,${readFileSync(join(folder, file)).toString('base64')}`;
    const { fine } = JSON.parse(readFileSync(join(folder, 'pictures.json'), 'utf8'));
    return { sample: data('sample.webp'), fine: Object.fromEntries(Object.entries(fine).map(([name, { file, width, height }]) => [name, { src: data(file), width, height }])) };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

const invitation = (sample, count) => `
      <section class="shell pc-invite" aria-labelledby="pc-invite-title">
        <div>
          <h2 id="pc-invite-title">Now hide somewhere yourself.</h2>
          <p class="pc-lead">Stand anywhere in one of the ${count} paintings and write a postcard from there. A friend has to come and find you.</p>
          <button class="pc-pill" type="button"><span class="pc-label">Write a postcard</span> <span class="pc-arrow" aria-hidden="true">→</span></button>
        </div>
        <div class="pc-card pc-front" aria-hidden="true" style="--card:${SAMPLE.color};--on:${SAMPLE.on}"><p class="pc-wish">Wish<br>you were<br>here.</p><img class="pc-piece" src="${sample}" alt=""><p class="pc-small">Where is this?</p></div>
      </section>
`;

/** The take-home page with an invitation among the pieces. Nothing already in it changes. */
export function addPostcards(html, sample, count) {
  const code = bundle(), style = source('postcard.css');
  if (/<\/style/i.test(style)) throw new Error('postcard.css would end too early.');
  const facts = Object.fromEntries(readAtlas().paintings.map(({ imageName, colors }) => [imageName, { colors: colors.map(({ hex }) => hex) }]));
  const data = JSON.stringify({ hash: hashOf(code), facts }).replaceAll('<', '\\u003c');
  const put = (page, mark, text) => {
    if (page.split(mark).length !== 2) throw new Error(`The page changed around ${mark.trim()}. Update postcard.mjs.`);
    return page.replace(mark, () => text + mark);
  };
  let page = put(html, '</head>', `<style id="postcard-style">${style}</style>\n`);
  page = put(page, '      <div class="shell habits">', invitation(sample, count).slice(1));
  return put(page, '\n</body>', `\n  <script type="application/json" id="postcard-data">${data}</script>\n  <script type="module" id="postcard-code">${code}</script>`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [output, ...rest] = process.argv.slice(2);
  if (rest.length || output?.startsWith('-')) throw new Error('Use postcard.mjs [output.html]');
  const target = resolve(output ?? join(root, 'artifacts/Where-postcards.html'));
  if (target.startsWith(join(root, 'docs/'))) throw new Error('Save the postcards outside the public website.');
  const { readGame } = await import('./build.mjs');
  const art = name => join(root, 'Gallery Glow/Artworks', `${name.replaceAll('/', '_')}-card.jpg`);
  const { sample, fine } = pictures();
  const paintings = readGame().paintings.map(painting => ({ ...painting, image: fine[painting.name], thumb: `data:image/jpeg;base64,${readFileSync(art(painting.name)).toString('base64')}` }));
  const css = name => `<style>${readFileSync(join(root, 'docs', name), 'utf8')}</style>`;
  // The same landmarks as the game's own page, and none of its script.
  const bare = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><title>Gallery Glow — Postcards</title>${css('style.css')}${css('where.css')}
</head>
<body class="where-page"><div class="shell top"><header class="document-header"><span class="wordmark">Gallery Glow</span></header></div>
  <main id="main" tabindex="-1"><section class="tray-view">
      <div class="shell habits"></div>
  </section></main>
  <div class="sheets" aria-hidden="true"></div>
  <script type="application/json" id="where-data">${JSON.stringify({ paintings }).replaceAll('<', '\\u003c')}</script>
</body>
</html>
`;
  const html = addPostcards(bare, sample, paintings.length);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html);
  console.log(`Wrote ${target}: ${paintings.length} paintings to stand in, ${(Buffer.byteLength(html) / 1e6).toFixed(1)} MB`);
}
