// The rules of a postcard, without a page: what someone may write, which color the
// card takes, which paintings hang beside the right one, and how a card is packed.
// Looking and guessing follow docs/where-model.js, like every other piece.
import { difference, escape, hexToLab, inkOn, rgbToLab } from '../../docs/atlas-model.js';
import { answer, lineup, place, REST, scatter } from '../../docs/where-model.js';

export const LIMITS = { to: 30, from: 30, clue: 120, after: 240 };
export const FILE = 'Gallery-Glow-postcard.html';
/** Six by four inches, the size of a real postcard. */
export const SHAPE = 152.4 / 101.6;

// One line for each of the six ways to look, said from inside the painting.
export const STARTERS = [
  { habit: 'edges', name: 'At the edge', clue: 'I’m right at the edge, where nobody looks.' },
  { habit: 'light', name: 'In the light', clue: 'The light got here before you.' },
  { habit: 'hand', name: 'A brushstroke', clue: 'Step back. Up close I’m only paint.' },
  { habit: 'small', name: 'Something tiny', clue: 'I’m the smallest thing here. Look again.' },
  { habit: 'odd', name: 'Out of place', clue: 'I don’t think I belong here.' },
  { habit: 'missing', name: 'Something missing', clue: 'It’s very quiet here. Somebody left.' }
];

// --- Words -------------------------------------------------------------------------
const segmenter = globalThis.Intl?.Segmenter ? new Intl.Segmenter() : null;
const letters = text => segmenter ? [...segmenter.segment(text)].map(({ segment }) => segment) : [...text];
// Characters with no shape, which would make an empty line look like a full one.
const BLANK = /[\s\p{C}\p{M}\u115f\u1160\u2800\u3164\uffa0]/gu;

/** Anything a person can type or paste, as a short and harmless line. */
export function clean(value, limit, lines = 1) {
  let text = typeof value === 'string' ? value.slice(0, limit * 40) : '';
  text = text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').normalize('NFC')
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    // Controls, and marks that turn the text around them backwards.
    .replace(/[\0-\x09\x0b-\x1f\x7f-\x9f\u061c\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, ' ')
    .replace(/(\p{M}{4})\p{M}+/gu, '$1')
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  const rows = text.split(/\n+/);
  text = [...rows.slice(0, lines - 1), rows.slice(lines - 1).join(' ')].join('\n').trim();
  if (!text.replace(BLANK, '')) return '';
  const parts = letters(text);
  text = parts.length > limit ? parts.slice(0, limit).join('') : text;
  // One letter can still carry a long tail of joined pictures.
  return text.length > limit * 12 ? '' : text.trim();
}

// --- The spot ------------------------------------------------------------------------
const between = (value, low, high) => Math.min(high, Math.max(low, value));
const short = value => Math.round(value * 1e4) / 1e4;

/** How small and how large a piece may be, as shares of the width. A small one still needs enough paint to print. */
export function sizes({ width, height }) {
  const max = Math.min(0.12, height / width * 0.3);
  return { min: Math.min(max, Math.max(0.034, 100 / width)), max, start: Math.min(max, 0.062) };
}
/** The nearest spot whose whole circle is inside the painting. */
export function hold({ x, y, r }, { width, height }) {
  const { min, max, start } = sizes({ width, height });
  const size = short(between(Number.isFinite(r) ? r : start, min, max)), tall = size * width / height;
  return { x: short(between(Number.isFinite(x) ? x : 0.5, size, 1 - size)), y: short(between(Number.isFinite(y) ? y : 0.5, tall, 1 - tall)), r: size };
}
/** The loupe starts somewhere that gives nothing away. */
export function restFor(card, aspect) {
  const places = [REST, { x: 0.3, y: 0.24 }, { x: 0.12, y: 0.16 }, { x: 0.88, y: 0.16 }];
  return places.find(({ x, y }) => ['warm', 'cold'].includes(answer(card, x, y, aspect).kind)) ?? REST;
}

// --- Color ---------------------------------------------------------------------------
export function labToHex([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return '#' + [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ].map(value => {
    const v = between(value, 0, 1);
    return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, '0');
  }).join('');
}

const NAMES = Object.entries({
  black: '#161514', 'dark grey': '#45464a', grey: '#87888a', 'pale grey': '#c2c4c4', white: '#f3f1ea', cream: '#e6d8b6',
  'dark brown': '#3b2718', brown: '#74502f', tan: '#b0916a', red: '#a5342a', orange: '#c9762f', gold: '#c9a03a', yellow: '#ead65a',
  olive: '#6b6a33', 'dark green': '#26392a', green: '#4f7d46', 'pale green': '#a9bd9c', 'blue-green': '#4b8a86', 'dark blue': '#1f3350',
  blue: '#4a74ab', 'pale blue': '#a9bfd4', violet: '#76659c', pink: '#d9a3a0'
}).map(([name, hex]) => ({ name, lab: hexToLab(hex) }));

/**
 * Reads a small square of pixels and looks only at the circle inside it.
 * The strongest color becomes the front of the card, so no two look alike.
 */
export function mood(pixels) {
  const side = Math.sqrt(pixels.length / 4), cells = new Map(), named = new Map();
  let count = 0, sum = 0, squares = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const at = i / 4, dx = at % side + 0.5 - side / 2, dy = Math.floor(at / side) + 0.5 - side / 2;
    if (dx * dx + dy * dy > side * side / 4) continue;
    const lab = rgbToLab(pixels[i], pixels[i + 1], pixels[i + 2]);
    count++; sum += lab[0]; squares += lab[0] ** 2;
    const key = [Math.round(lab[0] * 9), Math.round(lab[1] * 26), Math.round(lab[2] * 26)].join();
    const cell = cells.get(key) ?? { n: 0, lab: [0, 0, 0] };
    cell.n++;
    lab.forEach((value, j) => { cell.lab[j] += value; });
    cells.set(key, cell);
    const { name } = NAMES.reduce((best, item) => difference(item.lab, lab) < difference(best.lab, lab) ? item : best);
    named.set(name, (named.get(name) ?? 0) + 1);
  }
  const best = [...cells.values()].map(({ n, lab }) => ({ n, lab: lab.map(value => value / n) }))
    .map(cell => ({ ...cell, score: (cell.n / count) ** 0.65 * (0.035 + Math.hypot(cell.lab[1], cell.lab[2])) }))
    .sort((a, b) => b.score - a.score)[0];
  // Middle tones look like mud behind type, so they settle a little deeper.
  const [L, a, b] = best.lab, tone = L > 0.74 ? Math.min(L, 0.9) : between(L > 0.52 ? L - 0.12 : L, 0.24, 0.56);
  const color = labToHex([tone, a * 1.12, b * 1.12]);
  const words = [...named].sort((x, y) => y[1] - x[1]);
  const [first, second] = words;
  const looks = second && second[1] > count * 0.12 ? `mostly ${first[0]} and ${second[0]}` : `almost all ${first[0]}`;
  const mean = sum / count, spread = Math.sqrt(Math.max(0, squares / count - mean ** 2));
  return { color, on: inkOn(color), looks, plain: spread < 0.022, dark: mean < 0.2 };
}

// --- The six -----------------------------------------------------------------------------
const alike = (a, b) => a.colors.reduce((sum, hex) => sum + Math.min(...b.colors.map(other => difference(hexToLab(hex), hexToLab(other)))), 0) / a.colors.length;

/** Three paintings in similar colors make it a real question, and two others give it air. */
export function company(paintings, name, id) {
  const own = paintings.find(painting => painting.name === name);
  const others = paintings.filter(painting => painting !== own).map(painting => ({ name: painting.name, near: alike(own, painting) + alike(painting, own), at: scatter(`${id}+${painting.name}`) }));
  const near = others.toSorted((a, b) => a.near - b.near).slice(0, 3);
  const rest = others.filter(item => !near.includes(item)).sort((a, b) => a.at - b.at).slice(0, 2);
  return [...near, ...rest].map(item => item.name);
}

/** The stamps carry their years, so the first hint can leave out about half of them. */
export function nudge({ year }, six) {
  const middle = six.map(painting => painting.year).sort((a, b) => a - b)[3];
  return year < middle ? `Look at the years. It was painted before ${middle}.` : `Look at the years. It was painted in ${middle} or later.`;
}
export const direction = ({ x, y }) => `Look toward the ${place(x, y)}.`;

// --- Packing --------------------------------------------------------------------------------
// The answer is put away, not locked away. Someone reading the file will not trip
// over it, but anyone determined to undo this can.
function stir(bytes, salt) {
  let state = scatter(salt);
  return bytes.map(byte => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return byte ^ (t ^ t >>> 14) & 255;
  });
}
export const seal = (text, salt) => btoa(String.fromCharCode(...stir(new TextEncoder().encode(text), salt)));
export const unseal = (text, salt) => new TextDecoder('utf-8', { fatal: true }).decode(stir(Uint8Array.from(atob(text), c => c.charCodeAt(0)), salt));

export const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(byte => byte.toString(16).padStart(2, '0')).join('');

/** What the friend may see at once stays readable. Everything else is sealed. */
export function pack(draft, paintings, id) {
  const { painting, piece, color, on, looks } = draft;
  const work = paintings.find(({ name }) => name === painting);
  const spot = hold(draft, work.image);
  return {
    id, piece, color, on, looks,
    to: clean(draft.to, LIMITS.to), from: clean(draft.from, LIMITS.from), clue: clean(draft.clue, LIMITS.clue),
    sealed: seal(JSON.stringify({ painting, suspects: company(paintings, painting, id), ...spot, after: clean(draft.after, LIMITS.after, 4) }), id)
  };
}

const COLOR = /^#[0-9a-f]{6}$/, PIECE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
/** Null for anything that is not a whole postcard, however it came apart. */
export function unpack(post, paintings) {
  try {
    const { id, piece, color, looks } = post;
    if (!/^[0-9a-f]{16}$/.test(id) || !COLOR.test(color) || !PIECE.test(piece)) return null;
    const { painting, suspects, x, y, r, after } = JSON.parse(unseal(post.sealed, id));
    const work = paintings.find(({ name }) => name === painting);
    if (!work || ![x, y, r].every(Number.isFinite)) return null;
    if (!Array.isArray(suspects) || suspects.length !== 5 || new Set([painting, ...suspects]).size !== 6 || !suspects.every(name => paintings.some(other => other.name === name))) return null;
    const spot = hold({ x, y, r }, work.image);
    return {
      id, piece, color, on: inkOn(color), painting, suspects, ...spot,
      looks: clean(looks, 60) || 'a round detail', to: clean(post.to, LIMITS.to), from: clean(post.from, LIMITS.from),
      clue: clean(post.clue, LIMITS.clue), after: clean(after, LIMITS.after, 4), nudge: nudge(work, [painting, ...suspects].map(item => paintings.find(other => other.name === item))), where: direction(spot)
    };
  } catch { return null; }
}

// --- Drawings ----------------------------------------------------------------------------------
const n1 = value => Math.round(value * 1e4) / 1e4;
/** The outline of a stamp: small half circles bitten out of every side. */
export function perforate(width, height, bite = 2, step = 6.4) {
  const side = (length, move, turn) => {
    const count = Math.max(2, Math.round(length / step)), gap = length / count;
    let path = '';
    for (let i = 0; i < count; i++) path += `${move(gap / 2 - bite)}${turn}${move(gap / 2 - bite)}`;
    return path;
  };
  const arc = (dx, dy) => `a${bite} ${bite} 0 0 0 ${dx} ${dy}`;
  return 'M0 0'
    + side(width, d => `h${n1(d)}`, arc(bite * 2, 0)) + side(height, d => `v${n1(d)}`, arc(0, bite * 2))
    + side(width, d => `h${n1(-d)}`, arc(-bite * 2, 0)) + side(height, d => `v${n1(-d)}`, arc(0, -bite * 2)) + 'z';
}
/** A painting as a stamp. Its year is the price. */
export function stamp({ thumb, image, year }) {
  const height = 100, inner = 78, width = n1(inner * image.width / image.height + 14);
  return `<svg class="pc-stamp" viewBox="0 0 ${width} ${height}" aria-hidden="true"><path fill="#fffdf6" d="${perforate(width, height)}"/>`
    + `<image href="${escape(thumb)}" x="7" y="7" width="${n1(width - 14)}" height="${inner}" preserveAspectRatio="none"/>`
    + `<text x="7" y="94" fill="#131311" font-size="6.4" font-weight="700" letter-spacing="-.2">GALLERY GLOW</text>`
    + `<text x="${n1(width - 7)}" y="94" fill="#131311" font-size="8.4" font-weight="700" text-anchor="end">${escape(year)}</text></svg>`;
}
/** The gold stamp on the envelope, with a loupe where the queen would be. */
export const loupeStamp = () => `<svg class="pc-seal" viewBox="0 0 78 92" aria-hidden="true"><path fill="#fffdf6" d="${perforate(78, 92)}"/><path fill="#efba2b" d="M7 7h64v78H7z"/><g fill="none" stroke="#131311" stroke-width="5"><circle cx="39" cy="42" r="19"/><path d="m53 56 11 13" stroke-width="7"/></g><circle cx="39" cy="42" r="6" fill="#131311"/></svg>`;
let marks = 0;
export function postmark(words = 'WISH YOU WERE HERE') {
  const ring = `pc-ring-${++marks}`;
  return `<svg class="pc-postmark" viewBox="0 0 190 90" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="45" cy="45" r="42"/><circle cx="45" cy="45" r="25"/><circle cx="45" cy="45" r="8" stroke-width="3"/>`
    + `<path id="${ring}" stroke="none" d="M45 45m-29.5 0a29.5 29.5 0 1 1 59 0a29.5 29.5 0 1 1-59 0"/><text fill="currentColor" stroke="none" font-size="10.5" font-weight="700" textLength="181"><textPath href="#${ring}">${escape(words)} · </textPath></text>`
    + [24, 38, 52, 66].map(y => `<path d="M${n1(45 + Math.sqrt(42 ** 2 - (y - 45) ** 2))} ${y}q8-7 16 0t16 0 16 0 16 0 16 0 16 0"/>`).join('') + '</svg>';
}

// --- The file ----------------------------------------------------------------------------------------
const safe = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * One file with one postcard, six paintings and this same page, so the friend can
 * write back from it. Its policy allows that one script and no connection at all.
 */
export function postcardPage({ post, paintings, style, code, hash }) {
  const card = unpack(post, paintings);
  const six = lineup(card).map(name => paintings.find(painting => painting.name === name))
    .map(({ name, title, artist, year, alt, thumb, image, wall, on, colors }) => ({ name, title, artist, year, alt, thumb, image, wall, on, colors }));
  const text = value => escape(value).replaceAll('\n', '<br>');
  if (/<\/(?:script|style)/i.test(code + style)) throw new Error('The page would end too early.');
  return `<!DOCTYPE html>
<html lang="en" class="pc-alone">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src '${hash}'; form-action 'none'; base-uri 'none'">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>A postcard from inside a painting</title>
<style id="postcard-style">${style}<\/style>
</head>
<body>
<header class="pc-letterhead">Gallery Glow</header>
<main id="main">
<noscript>
<div class="pc-still" style="--card:${card.color};--on:${card.on}">
<div class="pc-card pc-front"><p class="pc-wish">Wish<br>you were<br>here.</p><img class="pc-piece" src="${card.piece}" alt="A round detail, ${escape(card.looks)}."><p class="pc-small">Where is this?</p></div>
<p class="pc-pen pc-said" dir="auto">${text(card.clue || 'Where am I?')}</p>
<p>${card.to ? `For <bdi>${text(card.to)}</bdi>. ` : ''}${card.from ? `From <bdi>${text(card.from)}</bdi>. ` : ''}The circle is a piece of one of these six paintings. Find the painting, then find the place. To play it with a loupe and see the answer, open this file in a web browser.</p>
<ul>${six.map(painting => `<li>${stamp(painting)}<p><b>${escape(painting.title)}</b><br>${escape(painting.artist)}, ${escape(painting.year)}</p></li>`).join('')}</ul>
</div>
</noscript>
<p class="pc-stuck">This postcard didn’t open. The file may be incomplete, or this app can’t show it. Try it in a web browser.</p>
</main>
<script type="application/json" id="postcard-data">${safe({ hash, paintings: six, post })}<\/script>
<script type="module" id="postcard-code">${code}<\/script>
</body>
</html>
`;
}
