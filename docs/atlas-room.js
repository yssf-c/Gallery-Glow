// The exhibition room. atlas-exhibition.js opens it over the page and roomFile()
// packs the same room as a single file, so what you walk through is what you keep.
// It turns by scrolling alone and needs no script once it is on screen.
import { escape, spell, wallStyle } from './atlas-model.js?v=2';

// Standing in the middle of an eight-sided gallery: every wall is --w wide and
// meets the next at --turn. A wall that is `d` from the center of the screen is
// brought back by `d`, then turned about the visitor by the same share of --turn,
// so neighboring walls always join at the corner. Where scrolling can't drive an
// animation, or motion is unwelcome, the walls simply slide past in one line.
// The shade in a corner ends where text begins, so labels keep their contrast.
export const roomCSS = `
.room { --k: .9; --v: 100vw; --w: calc(var(--v) * var(--k)); --turn: 45deg; --r: calc(var(--w) / 2 / tan(var(--turn) / 2)); --floor: clamp(112px, 17vh, 168px); --head: 68px; --gutter: 20px; --corner: rgb(0 0 0 / 11%), rgb(0 0 0 / 4%) calc(var(--gutter) * .4), transparent var(--gutter); position: relative; height: 100vh; height: 100dvh; overflow: auto hidden; scroll-snap-type: x mandatory; overscroll-behavior: contain; scrollbar-width: none; background: #0c0c0a; -webkit-tap-highlight-color: transparent; }
.room::-webkit-scrollbar { display: none; }
.room:focus { outline: none; }
.room :is(h1, h2, p) { margin: 0; }
.track { display: flex; width: max-content; height: 100%; padding-inline: calc((var(--v) - var(--w)) / 2); overflow: clip; }
.bay { position: relative; flex: 0 0 var(--w); height: 100%; scroll-snap-align: center; scroll-snap-stop: always; view-timeline: --bay inline; }
.plane { --o: 0; position: absolute; inset: 0; left: calc(var(--o) * 100%); width: 100%; transform-origin: 50% 44%; color: var(--on); forced-color-adjust: none; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.paint { position: absolute; inset: -30% -.5px var(--floor); background: linear-gradient(90deg, var(--corner)), linear-gradient(270deg, var(--corner)), radial-gradient(80% 36% at 50% 26%, rgb(255 255 255 / 13%), transparent), var(--c); transition: background-color .5s ease; }
.shine { position: absolute; inset: calc(100% - var(--floor)) -.5px -30%; background: #1b1b17; background: linear-gradient(rgb(0 0 0 / 38%), transparent 9px), linear-gradient(color-mix(in oklab, var(--c) 46%, #0c0c0a), color-mix(in oklab, var(--c) 9%, #0c0c0a) 52%); }
.hanging { position: absolute; inset: 0 0 var(--floor); display: grid; align-content: safe center; justify-items: center; padding: var(--head) var(--gutter) 20px; overflow: hidden auto; scrollbar-width: none; }
.piece { width: min(100%, var(--most), (100vh - var(--floor) - var(--head) - var(--words)) * var(--ratio)); min-width: min(100%, 210px); --words: 236px; }
.piece img { display: block; width: 100%; height: auto; box-shadow: 0 30px 44px -22px rgb(0 0 0 / 55%), 0 2px 5px rgb(0 0 0 / 22%); }
.piece .hue { margin-bottom: 18px; font-size: clamp(25px, 2.5vw, 38px); font-weight: 500; line-height: 1.06; letter-spacing: -.045em; text-wrap: balance; }
.label { margin-top: 20px; font-size: 14px; line-height: 1.5; }
.label h2 { font-size: 16px; font-weight: 600; line-height: 1.35; letter-spacing: -.015em; }
.label .look-for { margin-top: 10px; text-wrap: pretty; }
.lobby { width: 100%; max-width: 1040px; }
.lobby h1, .lobby .naming { font-size: calc(clamp(52px, 8.6vw, 148px) * var(--fit, 1)); font-weight: 600; line-height: .94; letter-spacing: -.062em; overflow-wrap: anywhere; }
.lobby .lede { max-width: 27em; margin-top: clamp(20px, 3vh, 34px); font-size: clamp(16px, 1.4vw, 21px); line-height: 1.5; text-wrap: balance; }
@media (min-width: 761px) {
  .room { --k: .74; --gutter: clamp(36px, 5vw, 84px); }
  .piece { --words: 200px; }
  .label { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: 0 28px; font-size: 15px; }
  .label .look-for { margin-top: 0; }
}
@media (max-height: 520px) {
  .room { --floor: 66px; --head: 16px; }
  .hanging { padding-bottom: 12px; }
  .lobby h1, .lobby .naming { font-size: calc(clamp(38px, 7vw, 60px) * var(--fit, 1)); }
  .lobby .lede { margin-top: 12px; font-size: 15px; line-height: 1.4; }
}
@media (max-height: 520px) and (min-width: 560px) {
  .room { --k: .84; --gutter: 24px; }
  .piece { --words: 0px; display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); grid-template-rows: auto 1fr; gap: 0 24px; align-items: start; width: min(100%, 660px); }
  .piece img { grid-row: 1 / 3; }
  .piece .hue { grid-column: 2; margin-bottom: 10px; font-size: 24px; }
  .label { grid-column: 2; display: block; margin: 0; font-size: 13px; }
  .label .look-for { margin-top: 8px; }
}
@supports (animation-timeline: --bay) and (width: calc(1px / tan(45deg))) {
  @media (prefers-reduced-motion: no-preference) {
    .plane { --d: calc((var(--v) + var(--w)) / 2); --n: calc((1 / var(--k) + 1) / 2); animation: turn 1ms linear both; animation-timeline: --bay; }
  }
}
@keyframes turn {
  from { transform: translateX(calc(var(--d) * -1 - var(--w) * var(--o))) perspective(var(--r)) translateZ(var(--r)) rotateY(calc(var(--turn) * -1 * (var(--n) + var(--o)))) translateZ(calc(var(--r) * -1)); }
  to { transform: translateX(calc(var(--d) - var(--w) * var(--o))) perspective(var(--r)) translateZ(var(--r)) rotateY(calc(var(--turn) * (var(--n) - var(--o)))) translateZ(calc(var(--r) * -1)); }
}
`;

const plural = n => `${spell(n)} painting${n === 1 ? '' : 's'}`;
const span = works => {
  const years = works.map(({ painting }) => painting.year);
  const [first, last] = [Math.min(...years), Math.max(...years)];
  return first === last ? String(first) : `${first} to ${last}`;
};
// An exhibition nobody named is still called something.
export const titleOf = (title, works) => title.trim() || plural(works.length);
export const summaryOf = (title, works) => title.trim() ? `${plural(works.length)}, ${span(works)}` : span(works);
export const lede = works => `${plural(works.length)}, ${span(works)}. ${works.length === 1 ? 'It hangs' : 'Each hangs'} on a color of its own.`;

// Large lettering that still keeps the longest word on one line.
export const fitOf = title => Math.max(.42, Math.min(1, 10.5 / Math.max(...title.split(/\s+/).map(word => [...word].length)))).toFixed(3);

export const fileName = title => title.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'My-exhibition';

export function moveWork(works, from, to) {
  if (from === to || !works[from] || !works[to]) return works;
  const next = works.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

function bay({ hex, body, side, id, kind = 'section', label }) {
  const shell = '<div class="paint"></div><div class="shine"></div>';
  const blank = side ? `<div class="plane" style="--o:${side}" aria-hidden="true">${shell}</div>` : '';
  return `<${kind} class="bay" id="${id}" style="${wallStyle({ hex })}"${label ? ` aria-label="${escape(label)}"` : ''}>${blank}<div class="plane">${shell}<div class="hanging">${body}</div></div></${kind}>`;
}

function piece({ name, painting }, note, source) {
  const { width, height } = painting.image;
  // The small public pictures hang small. Four paintings have enough detail to hang larger.
  return `<div class="piece" style="--ratio:${(width / height).toFixed(4)};--most:${width > 320 ? 740 : 560}px"><p class="hue">${escape(name)}</p>`
    + `<img src="${source}" width="${width}" height="${height}" alt="${escape(painting.alt)}" draggable="false">`
    + `<div class="label"><div><h2>${escape(painting.title)}</h2><p>${escape(painting.artist)}, ${painting.year}</p></div><p class="look-for">${escape(note)}</p></div></div>`;
}

// `works` are swatches, each one a painting and the color of its wall.
export function wallsHTML({ works, entrance, exit, notes, source = painting => painting.image.src }) {
  return `<div class="track">${[
    bay({ hex: works[0].hex, body: entrance, side: -1, id: 'wall-0', label: 'Entrance' }),
    ...works.map((work, i) => bay({ hex: work.hex, kind: 'article', id: `wall-${i + 1}`, label: `${i + 1} of ${works.length}`, body: piece(work, notes(work.painting), source(work.painting)) })),
    bay({ hex: works.at(-1).hex, body: exit, side: 1, id: `wall-${works.length + 1}`, label: 'Exit' })
  ].join('')}</div>`;
}

const HOME = 'https://yssf-c.github.io/Gallery-Glow/atlas.html';
// One page with its pictures inside, no script and no way to reach a network.
// Every wall is also a link, so it can be walked without swiping.
export function roomFile({ title, works, notes, source }) {
  const name = titleOf(title, works);
  const walls = wallsHTML({
    works, notes, source,
    entrance: `<div class="lobby"><h1 dir="auto" style="--fit:${fitOf(name)}">${escape(name)}</h1><p class="lede">${escape(lede(works))}</p></div>`,
    exit: `<div class="lobby"><p class="lede">Found by following a color from painting to painting in <a href="${HOME}">Gallery Glow</a>.</p></div>`
  });
  const stops = [
    { hex: works[0].hex, text: 'Entrance' },
    ...works.map(({ hex, painting }) => ({ hex, text: `${painting.title}, ${painting.year}` })),
    { hex: works.at(-1).hex, text: 'Exit' }
  ].map(({ hex, text }, i) => `<li><a href="#wall-${i}" style="${wallStyle({ hex })}" title="${escape(text)}"><span>${escape(text)}</span></a></li>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="${works[0].hex}">
<title>${escape(name)}</title>
<style>
* { box-sizing: border-box; }
html { font-family: "Avenir Next", Avenir, "Helvetica Neue", Helvetica, sans-serif; -webkit-font-smoothing: antialiased; background: #0c0c0a; }
body { margin: 0; }
a { color: inherit; text-underline-offset: 5px; }
${roomCSS}
@media (prefers-reduced-motion: no-preference) { .room { scroll-behavior: smooth; } }
.room:focus-visible { outline: 3px solid #f6f5ef; outline-offset: -6px; }
.plan { position: fixed; inset: auto 0 0; padding: 0 max(20px, calc((100vw - 1100px) / 2)) max(14px, env(safe-area-inset-bottom)); }
.plan ol { display: flex; margin: 0; padding: 0; overflow-x: auto; list-style: none; scrollbar-width: none; }
.plan li { flex: 1 0 30px; }
.plan a { display: block; height: 44px; border-block: 14px solid transparent; background-clip: padding-box; background-color: var(--c); forced-color-adjust: none; }
.plan a:is(:hover, :focus-visible) { border-block-width: 6px; }
.plan a:focus-visible { outline: 3px solid #f6f5ef; outline-offset: -3px; }
.plan span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media print {
  @page { size: landscape; margin: 0; }
  .room { height: auto; overflow: visible; }
  .track { display: block; width: auto; padding: 0; }
  .bay { height: 100vh; break-after: page; break-inside: avoid; }
  .bay:last-child { break-after: auto; }
  .plane { animation: none; }
  .plane[aria-hidden], .shine, .plan { display: none; }
  .paint, .hanging { inset: 0; }
}
</style>
</head>
<body>
<main class="room" tabindex="0" aria-label="${escape(name)}, an exhibition">${walls}</main>
<nav class="plan" aria-label="Walls"><ol>${stops}</ol></nav>
</body>
</html>
`;
}
