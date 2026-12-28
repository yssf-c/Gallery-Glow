// "Wish you were here.": stand somewhere in a painting, write a postcard from there,
// and let a friend find you. The same script runs in the take-home game and inside
// every postcard it saves, so a postcard can be answered. The rules for the card are
// in postcard-model.js and the rules for looking are the game's own.
import { answer, begin, choose, hint, hintLabel, hintText, isLit, light, LIGHT, lineup, place as spoken, point, say, STEP, summary } from '../../docs/where-model.js';
import { clean, direction, FILE, hold, LIMITS, loupeStamp, mood, newId, pack, postcardPage, postmark, restFor, sizes, stamp, STARTERS, unpack } from './postcard-model.js';

const page = document.documentElement, alone = page.classList.contains('pc-alone');
const calm = matchMedia('(prefers-reduced-motion: reduce)'), narrow = matchMedia('(max-width: 620px), (max-width: 900px) and (min-height: 481px)'), coarse = matchMedia('(pointer: coarse)');
const $ = (selector, within = root) => within.querySelector(selector);

function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name === 'style') for (const [property, set] of Object.entries(value)) node.style.setProperty(property, set);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return node;
}
// Only for the drawings in postcard-model.js. Nothing a person writes comes here.
function drawing(markup) {
  const box = document.createElement('template');
  box.innerHTML = markup;
  return box.content.firstElementChild;
}
const percent = value => `${value * 100}%`;
const ratio = ({ image }) => image.width / image.height;
const quiet = { autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', writingsuggestions: 'false', dir: 'auto' };

const root = h('section', { class: 'pc', 'aria-label': 'Postcards', hidden: true });
const paper = h('div', { class: 'sheets pc-print', 'aria-hidden': 'true' });
const live = h('p', { class: 'pc-unseen', role: 'status' });

// The large pictures are read once, when somebody first wants them.
let kit;
function open() {
  if (kit) return kit;
  const box = JSON.parse(document.getElementById('postcard-data').textContent);
  const paintings = box.paintings ?? JSON.parse(document.getElementById('where-data').textContent).paintings.map(painting => ({ ...painting, ...box.facts[painting.name] }));
  return kit = { hash: box.hash, post: box.post, paintings, works: new Map(paintings.map(painting => [painting.name, painting])) };
}

const blank = (to = '', from = '') => ({ to, from, clue: '', after: '', painting: null, x: 0.5, y: 0.5, r: NaN });
let draft = blank();
/** A finished card, waiting for the friend. The draft it came from is gone by then. */
let post = null;
let screen = '', stage = null, front = null, card = null, round = null;

function tell(text) {
  const line = $('.pc-message');
  if (!line) return;
  line.textContent = '';
  requestAnimationFrame(() => { line.textContent = text; });
}

/** One screen at a time. The one before leaves nothing behind in the page. */
function show(name, ...content) {
  stage?.watch.disconnect();
  stage = null;
  for (const flight of document.querySelectorAll('.pc-flight')) flight.remove();
  paper.replaceChildren();
  live.textContent = '';
  screen = name;
  root.className = `pc is-${name}`;
  root.replaceChildren(...content.filter(Boolean), live);
  scrollTo({ top: 0, behavior: 'instant' });
  $('[data-focus]')?.focus({ preventScroll: true });
}
const heading = (tag, className, ...text) => h(tag, { class: className, tabindex: '-1', 'data-focus': true }, ...text);
const back = (text, onclick) => h('button', { class: 'pc-back', type: 'button', onclick }, h('span', { 'aria-hidden': 'true' }, '←'), ` ${text}`);
const pill = (text, mark, onclick, extra) => h('button', { class: 'pc-pill', type: 'button', onclick, ...extra }, h('span', { class: 'pc-label' }, text), ' ', h('span', { class: 'pc-arrow', 'aria-hidden': 'true' }, mark));
const link = (text, onclick, extra) => h('button', { class: 'pc-link', type: 'button', onclick, ...extra }, text);
const pen = (tag, className, text) => h(tag, { class: `pc-pen ${className}`, dir: 'auto' }, text);
const name = text => h('bdi', { class: 'pc-pen' }, text);

// --- The card -----------------------------------------------------------------------
function frontOf({ color, on, piece, looks } = {}) {
  const picture = piece ? h('img', { class: 'pc-piece', src: piece, alt: `In the circle: a round detail, ${looks}.` }) : h('canvas', { class: 'pc-piece', role: 'img', 'aria-label': 'Your piece of the painting' });
  return h('div', { class: 'pc-card pc-front', style: color && { '--card': color, '--on': on } },
    h('p', { class: 'pc-wish' }, 'Wish', h('br'), 'you were', h('br'), 'here.'), picture, h('p', { class: 'pc-small' }, 'Where is this?'));
}
function backOf(paintings) {
  return h('div', { class: 'pc-card pc-reverse' },
    h('div', { class: 'pc-letter' }, pen('p', 'pc-clue', ''), pen('p', 'pc-from', '')),
    h('div', { class: 'pc-address' }, drawing(postmark()), h('p', { class: 'pc-for' }, h('small', null, 'For'), pen('span', 'pc-to', '')),
      h('div', { class: 'pc-strip' }, paintings.map(painting => h('div', null, drawing(stamp(painting)), h('span', null, painting.title)))),
      h('p', { class: 'pc-ask' }, 'Which stamp am I in? Then point to the place.')));
}
/** Long words, wide letters and big type all have to stay on the card. */
function fit(node, sizes) {
  const box = node.parentElement;
  for (const size of sizes) {
    node.style.fontSize = `${size}cqw`;
    if (node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1 && box.scrollHeight <= box.clientHeight + 1) return;
  }
}
function writeOn(reverse, { to, from, clue }) {
  $('.pc-clue', reverse).textContent = clue || 'Where am I?';
  $('.pc-from', reverse).textContent = from;
  $('.pc-to', reverse).textContent = to || 'you';
  // Fit the signature first so the clue gets the space that remains.
  fit($('.pc-from', reverse), [4, 3.2, 2.6, 2]);
  fit($('.pc-clue', reverse), [6.6, 5.6, 4.8, 4.1, 3.5, 3, 2.5, 2]);
  fit($('.pc-to', reverse), [4.6, 3.8, 3, 2.4, 2, 1.8, 1.6]);
}

const sampler = document.createElement('canvas');
sampler.width = sampler.height = 44;
const sample = sampler.getContext('2d', { willReadFrequently: true });
sample.imageSmoothingQuality = 'high';
/** The piece under the ring, on the card, with the card in its strongest color. */
function drawFront() {
  const { image } = stage, { x, y, r } = draft, canvas = $('canvas', front);
  if (!image.naturalWidth) return;
  const width = image.naturalWidth, height = image.naturalHeight, from = [x * width - r * width, y * height - r * width, r * width * 2, r * width * 2];
  const pixels = Math.round(Math.max(120, canvas.clientWidth) * Math.min(3, devicePixelRatio || 1));
  if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, ...from, 0, 0, pixels, pixels);
  sample.drawImage(image, ...from, 0, 0, 44, 44);
  const { color, on, looks, plain, dark } = mood(sample.getImageData(0, 0, 44, 44).data);
  Object.assign(draft, { color, on, looks });
  front.style.setProperty('--card', color);
  front.style.setProperty('--on', on);
  canvas.setAttribute('aria-label', `Your piece of the painting, ${looks}`);
  const advice = $('.pc-advice'), words = plain ? 'There’s very little to see here. That makes it hard.' : dark ? 'It’s very dark here. That makes it hard.' : '';
  if (advice.textContent !== words) advice.textContent = words;
}
/** The piece as the friend will see it, with all the paint there is and nothing made up. */
function cut() {
  const { image } = stage, { x, y, r } = draft, w = image.naturalWidth, side = Math.min(720, Math.round(r * w * 2));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, x * w - r * w, y * image.naturalHeight - r * w, r * w * 2, r * w * 2, 0, 0, side, side);
  return canvas.toDataURL('image/jpeg', 0.92);
}

// --- Writing one ---------------------------------------------------------------------
function chooseScreen() {
  const { paintings } = open();
  show('choose',
    h('div', { class: 'pc-head' }, !alone && back('All pieces', leave),
      heading('h1', 'pc-title', 'Stand in a painting.'),
      h('p', { class: 'pc-lead' }, alone ? 'These six came with your postcard. Pick the one you want to write from. Next you choose the exact place.' : `Pick one of these ${paintings.length}. Next you choose the exact place, and a friend has to find you there.`)),
    h('div', { class: 'pc-wall' }, paintings.map(painting => h('button', {
      class: 'pc-work', type: 'button', style: { '--ratio': ratio(painting) }, 'aria-label': `${painting.title}, ${painting.artist}, ${painting.year}. ${painting.alt}`,
      onclick: event => {
        if (draft.painting !== painting.name) Object.assign(draft, { painting: painting.name, x: 0.5, y: 0.5, r: NaN, piece: null });
        spotScreen(event.currentTarget.querySelector('img'));
      }
    }, h('img', { src: painting.thumb, alt: '', width: painting.image.width, height: painting.image.height, draggable: 'false' }), h('span', null, painting.title)))));
}

/** A painting on a painted wall, for standing in it and for looking. */
function hang(painting, label, from) {
  const image = h('img', { src: painting.image.src, alt: painting.alt, width: painting.image.width, height: painting.image.height, draggable: 'false' });
  const surface = h('div', { class: 'pc-surface' });
  const figure = h('figure', { class: 'pc-hanging', tabindex: '0', role: 'group', 'aria-label': label, style: { '--ratio': ratio(painting), '--thumb': `url("${painting.thumb}")` } }, image, surface,
    h('figcaption', null, `${painting.title}, ${painting.year}. ${painting.artist}`));
  const start = from?.getBoundingClientRect();
  const land = () => {
    if (!start?.width || calm.matches) return;
    const end = figure.getBoundingClientRect(), box = image.getBoundingClientRect();
    figure.animate([
      { transformOrigin: '0 0', transform: `translate(${start.left - end.left}px, ${start.top - end.top}px) scale(${start.width / box.width})` },
      { transformOrigin: '0 0', transform: 'none' }
    ], { duration: 720, easing: 'cubic-bezier(.3,.72,.16,1)' });
  };
  return { image, surface, figure, land };
}
const onWall = (painting, figure) => h('div', { class: 'pc-room is-painted', style: { '--wall': painting.wall, '--ink-on': painting.on } }, figure);

function spotScreen(from) {
  const work = open().works.get(draft.painting), limits = sizes(work.image);
  Object.assign(draft, hold(draft, work.image), { piece: null });
  const { image, surface, figure, land } = hang(work, `${work.title}. The arrow keys move you, and plus and minus change the size of the piece. Hold Shift for small steps.`, from);
  const ring = h('i', { class: 'pc-here' });
  surface.append(ring);
  front = frontOf();
  const slider = h('input', { type: 'range', min: limits.min, max: limits.max, step: 'any', value: draft.r, 'aria-label': 'Size of the piece', oninput: () => move(draft.x, draft.y, Number(slider.value)) });
  show('spot',
    h('div', { class: 'pc-panel' }, back('Another painting', chooseScreen), front,
      h('div', { class: 'pc-words' }, heading('h2', 'pc-title', 'Where are you standing?'),
        h('p', { class: 'pc-lead' }, coarse.matches ? 'Drag the ring over the painting. Pinch to change its size.' : 'Drag the ring over the painting. Your card takes its color from what you find.'))),
    h('div', { class: 'pc-actions' },
      h('label', { class: 'pc-size' }, h('span', { 'aria-hidden': 'true' }, 'Tiny'), slider, h('span', { 'aria-hidden': 'true' }, 'Roomy')),
      h('p', { class: 'pc-advice' }),
      h('div', { class: 'pc-buttons' }, pill('I’m here', '→', () => { if (image.naturalWidth) { draft.piece = cut(); writeScreen(); } }))),
    onWall(work, figure));

  let frame = 0;
  const draw = () => {
    if (!stage) return;
    Object.assign(ring.style, { left: percent(draft.x), top: percent(draft.y), width: percent(draft.r * 2) });
    slider.value = draft.r;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => stage?.ring === ring && drawFront());
  };
  function move(x, y, r = draft.r) {
    Object.assign(draft, hold({ x, y, r }, work.image));
    draw();
  }
  stage = { image, surface, ring, watch: new ResizeObserver(draw) };
  stage.watch.observe(surface);
  image.decode().catch(() => {}).then(draw);
  land();

  // One finger moves the ring and a second one stretches it.
  const fingers = new Map();
  let pinch = null;
  const at = ({ x, y }) => { const box = surface.getBoundingClientRect(); return [(x - box.left) / box.width, (y - box.top) / box.height]; };
  const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  surface.addEventListener('pointerdown', event => {
    if (event.button || fingers.size === 2) return;
    surface.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size === 2) pinch = { from: spread(), r: draft.r };
    else move(...at({ x: event.clientX, y: event.clientY }));
  });
  surface.addEventListener('pointermove', event => {
    if (!fingers.has(event.pointerId)) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size === 2) move(draft.x, draft.y, pinch.r * spread() / Math.max(1, pinch.from));
    // After a pinch the finger that stays behind should not drag the ring along.
    else if (!pinch) move(...at({ x: event.clientX, y: event.clientY }));
  });
  const release = event => {
    if (event.type === 'pointerup' && fingers.has(event.pointerId) && !pinch) move(...at({ x: event.clientX, y: event.clientY }));
    fingers.delete(event.pointerId);
    if (!fingers.size) pinch = null;
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(type, release);
  surface.addEventListener('wheel', event => {
    if (!event.ctrlKey && document.scrollingElement.scrollHeight > innerHeight + 2) return;
    event.preventDefault();
    move(draft.x, draft.y, draft.r * Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.003));
  }, { passive: false });
  let idle;
  figure.addEventListener('keydown', event => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    const grow = { '+': 1.12, '=': 1.12, '-': 1 / 1.12, _: 1 / 1.12 }[event.key];
    if (event.ctrlKey || event.metaKey || event.altKey || !by && !grow) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.005 : 0.03;
    if (by) move(draft.x + by[0] * step, draft.y + by[1] * step * ratio(work));
    else move(draft.x, draft.y, draft.r * grow);
    clearTimeout(idle);
    idle = setTimeout(() => { if (stage?.ring === ring) live.textContent = `You are at the ${spoken(draft.x, draft.y)}. The piece is ${draft.looks}.`; }, 500);
  });
}

function writeScreen() {
  const { paintings } = open(), id = draft.id ??= newId();
  // The card on the screen shows the same six stamps, in the same order, that will be sent.
  const ready = unpack(pack(draft, paintings, id), paintings);
  const six = lineup(ready).map(item => open().works.get(item));
  front = frontOf(draft);
  const reverse = backOf(six);
  const flip = h('div', { class: 'pc-flip' }, front, reverse);
  const turn = seen => {
    flip.classList.toggle('is-turned', seen);
    front.inert = seen;
    reverse.inert = !seen;
    turner.textContent = seen ? 'See the front' : 'See the back';
  };
  const turner = link('', () => turn(!flip.classList.contains('is-turned')));
  const field = (key, label, hintline, rows) => {
    const input = h(rows ? 'textarea' : 'input', { id: `pc-${key}`, class: 'pc-pen', maxlength: LIMITS[key], rows, type: rows ? null : 'text', placeholder: hintline, ...quiet });
    input.value = draft[key];
    input.addEventListener('input', () => { draft[key] = clean(input.value, LIMITS[key], key === 'after' ? 4 : 1); refresh(); if (key !== 'after') turn(true); });
    return { input, row: h('div', { class: `pc-field for-${key}` }, h('label', { for: input.id }, label), input) };
  };
  const to = field('to', 'For', 'A name, or nobody'), from = field('from', 'From', 'You'), clue = field('clue', 'A clue', 'Where am I?', 2), after = field('after', 'When they find you', 'What did you see there?', 3);
  const pass = pill('', '→', () => {
    post = pack(draft, paintings, id);
    draft = blank();
    envelopeScreen();
  });
  const said = h('p', { class: 'pc-message', role: 'status' });
  function refresh() {
    writeOn(reverse, draft);
    $('.pc-label', pass).replaceChildren(...draft.to ? ['Pass it to ', h('bdi', null, draft.to)] : ['Pass it on']);
  }
  show('write',
    h('div', { class: 'pc-panel' }, back('Stand somewhere else', () => spotScreen()), heading('h2', 'pc-title', 'Write it.'),
      h('div', { class: 'pc-form' }, h('div', { class: 'pc-pair' }, to.row, from.row), clue.row,
        h('div', { class: 'pc-starters', role: 'group', 'aria-label': 'Clues to borrow' }, STARTERS.map(starter => link(starter.name, () => {
          clue.input.value = draft.clue = starter.clue;
          refresh();
          turn(true);
          live.textContent = starter.clue;
        }))),
        after.row)),
    h('div', { class: 'pc-actions' }, h('div', { class: 'pc-buttons' }, pass, link('Save it as a file', save), link('Print it', () => print(front, reverse))), said,
      h('p', { class: 'pc-fine' }, 'Nothing is sent or remembered. A saved postcard holds your words, this piece and six paintings. It opens in a web browser without a connection.')),
    h('div', { class: 'pc-room' }, h('div', { class: 'pc-table' }, flip, turner)));

  function save() {
    const { hash } = open();
    const html = postcardPage({ post: pack(draft, paintings, id), paintings, hash, style: document.getElementById('postcard-style').textContent, code: document.getElementById('postcard-code').textContent });
    // Neither the name of the file nor its address says who it is for.
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    h('a', { href: url, download: FILE }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    tell(`Your browser is saving ${FILE}, ${Math.max(1, Math.round(html.length / 1e6))} MB. Give it to your friend, and they can write back from the same file.`);
  }
  stage = { watch: new ResizeObserver(() => writeOn(reverse, draft)), sheet: () => sheet(front, reverse) };
  turn(false);
  refresh();
  stage.watch.observe(flip);
  if (!narrow.matches) to.input.focus({ preventScroll: true });
}

// --- On paper ---------------------------------------------------------------------------
// The card folds at the bottom of its front, so the back is printed upside down. The
// answer is a slip to cut off and keep.
function sheet(front, reverse) {
  const work = open().works.get(draft.painting), still = node => { const copy = node.cloneNode(true); copy.inert = false; return copy; };
  const ring = h('i', { style: { left: percent(draft.x), top: percent(draft.y), width: percent(draft.r * 2) } });
  paper.replaceChildren(h('div', { class: 'pc-sheet' },
    h('div', { class: 'pc-fold' }, still(front), still(reverse)),
    h('div', { class: 'pc-slip' }, h('div', { class: 'pc-spot' }, h('img', { src: work.thumb, alt: '' }), ring),
      h('div', null, h('p', { class: 'pc-keep' }, 'The answer. Cut this off and keep it.'), h('p', null, h('b', null, work.title), `, ${work.artist}, ${work.year}. ${direction(draft)}`), draft.after && pen('p', 'pc-after', draft.after))),
    h('p', { class: 'pc-how' }, 'Cut out the tall piece, then fold it back along the middle. Now it has two sides.')));
}
async function print(front, reverse) {
  sheet(front, reverse);
  await Promise.all([...paper.querySelectorAll('img')].map(image => image.decode().catch(() => {})));
  if (paper.firstChild) window.print();
}
addEventListener('beforeprint', () => { if (screen === 'write' && !paper.firstChild) stage.sheet(); });
addEventListener('afterprint', () => paper.replaceChildren());

// --- Handing it over ------------------------------------------------------------------------
function envelopeScreen() {
  card = unpack(post, open().paintings);
  if (!card) return damaged();
  const { to, from } = card, given = !!open().post && post === open().post;
  const letter = frontOf(card);
  const cover = h('div', { class: 'pc-cover' }, drawing(loupeStamp()), drawing(postmark('FROM INSIDE A PAINTING')), h('p', { class: 'pc-for' }, h('small', null, 'For'), pen('span', 'pc-to', to || 'you')));
  letter.setAttribute('aria-hidden', 'true');
  let opening = false;
  const opened = async () => {
    if (opening) return;
    opening = true;
    round = begin(card);
    if (!calm.matches) {
      envelope.classList.add('is-open');
      const [up] = [letter.animate([{ transform: 'translateY(0) scale(.94)' }, { transform: 'translateY(-58%) scale(.94)', offset: 0.55 }, { transform: 'translateY(-34%) scale(1)' }], { duration: 1050, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'forwards' }),
        cover.animate([{ transform: 'none', opacity: 1 }, { transform: 'none', opacity: 1, offset: 0.4 }, { opacity: 1, offset: 0.75 }, { transform: 'translateY(90%) rotate(-4deg)', opacity: 0 }], { duration: 1050, easing: 'cubic-bezier(.4,0,.7,1)', fill: 'forwards' })];
      await up.finished.catch(() => {});
      if (!envelope.isConnected) return;
    }
    whichScreen(letter.getBoundingClientRect());
  };
  const envelope = h('div', { class: 'pc-envelope', onclick: opened }, letter, cover);
  show('envelope', !alone && h('div', { class: 'pc-top' }, back('All pieces', leave)), h('div', { class: 'pc-hand' },
    heading('h1', 'pc-title', ...given ? ['You have a postcard.'] : to ? ['Hand it to ', name(to), '.'] : ['Now hand it over.']),
    h('p', { class: 'pc-lead' }, ...given ? [...from ? [name(from), ' is'] : ['Someone is'], ' somewhere inside a painting. Open it and go and find them.'] : ['Your answer is put away. The game starts when they open this.']),
    envelope,
    h('div', { class: 'pc-buttons' }, pill('Open it', '→', opened), !given && link('Throw it away and start again', () => { post = card = null; chooseScreen(); }))));
  fit($('.pc-to', cover), [9, 7.4, 6, 4.8, 3.8, 3]);
}
function damaged() {
  post = null;
  show('damaged', h('div', { class: 'pc-hand' }, heading('h1', 'pc-title', 'This postcard was damaged on the way.'), h('p', { class: 'pc-lead' }, 'Part of the file is missing or has changed. Ask for a new one. You can still write one yourself.'), h('div', { class: 'pc-buttons' }, pill('Write a postcard', '→', () => { draft = blank(); chooseScreen(); }))));
}

// --- Finding them -------------------------------------------------------------------------------
const sender = () => card.from ? [name(card.from)] : ['your friend'];
function said() {
  return h('div', { class: 'pc-said' }, pen('p', 'pc-quote', card.clue || 'Where am I?'), card.from && h('p', { class: 'pc-signed' }, name(card.from)));
}
function panel(...text) {
  front = frontOf(card);
  return h('div', { class: 'pc-panel' }, back('Put it back', envelopeScreen), front, h('div', { class: 'pc-words' }, ...text));
}
const actions = (...buttons) => h('div', { class: 'pc-actions' }, h('p', { class: 'pc-hint', hidden: true }), h('p', { class: 'pc-message', role: 'status' }), h('div', { class: 'pc-buttons' }, ...buttons));

function glide(node, start) {
  if (!start?.width || calm.matches) return;
  const end = node.getBoundingClientRect();
  node.animate([{ transformOrigin: '0 0', transform: `translate(${start.left - end.left}px, ${start.top - end.top}px) scale(${start.width / end.width})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 700, easing: 'cubic-bezier(.3,.72,.16,1)' });
}

function whichScreen(from) {
  const { works } = open();
  const stamps = lineup(card).map(item => {
    const work = works.get(item);
    return h('button', { type: 'button', 'data-name': item, onclick: event => pick(event.currentTarget) }, drawing(stamp(work)),
      h('span', null, h('b', null, work.title), `${work.artist}, ${work.year}`), h('span', { class: 'pc-unseen' }, work.alt));
  });
  show('which', panel(heading('h2', 'pc-ask-title', 'Which painting is ', ...sender(), ' in?'), said()), actions(link(hintLabel(round), help, { class: 'pc-link pc-help' })),
    h('div', { class: 'pc-room' }, h('div', { class: 'pc-stamps', role: 'group', 'aria-label': 'Six stamps' }, stamps)));
  rule();
  tell('Pick a stamp.');
  glide(front, from);
}
function rule() {
  for (const button of root.querySelectorAll('.pc-stamps button')) if (round.ruledOut.includes(button.dataset.name)) button.setAttribute('aria-disabled', 'true');
}
function pick(button) {
  if (round.phase !== 'painting' || button.getAttribute('aria-disabled')) return;
  round = choose(card, round, button.dataset.name);
  if (round.phase === 'spot') return arrive(button, false);
  rule();
  tell(`Not in ${open().works.get(button.dataset.name).title}.`);
}
/** The right stamp is canceled, then grows into the painting. */
async function arrive(button, shown) {
  $('.pc-help')?.remove();
  tell(shown ? 'It’s this one.' : 'Yes. That’s the one.');
  button.append(drawing(postmark('WISH YOU WERE HERE')));
  button.classList.add('is-right');
  await new Promise(done => setTimeout(done, calm.matches ? 60 : 900));
  if (screen === 'which' && button.isConnected) whereScreen(button.querySelector('image').getBoundingClientRect(), shown);
}

function whereScreen(from, shown) {
  const work = open().works.get(card.painting);
  const { image, surface, figure, land } = hang(work, `${work.title}. The arrow keys move the loupe, and Enter checks the place. Hold Shift for small steps.`, from && { getBoundingClientRect: () => from });
  const under = h('img', { src: work.image.src, alt: '', draggable: 'false' });
  const glass = h('div', { class: 'pc-glass' }, under), pin = h('i', { class: 'pc-pin' });
  surface.append(pin, glass);
  show('where', panel(heading('h2', 'pc-ask-title', shown ? `It’s ${work.title}. ` : 'Good. ', 'Now find the exact place.'), said()),
    actions(pill('There you are', '✓', guess), link(hintLabel(round), help, { class: 'pc-link pc-help' })), onWall(work, figure));
  stage = { work, image, surface, figure, glass, under, pin, ...restFor(card, ratio(work)), lifted: false, watch: new ResizeObserver(settle) };
  stage.watch.observe(surface);
  listen();
  settle();
  land();
  tell(coarse.matches ? 'Drag the loupe over the painting.' : 'Move the loupe over the painting. Click when it shows the same thing as the card.');
  if (narrow.matches) figure.scrollIntoView({ block: 'center', behavior: 'instant' });
}
// The glass magnifies just enough to show the same circle as the card.
function settle() {
  if (!stage?.glass) return;
  const { surface, glass, under, pin, x, y, lifted } = stage, width = surface.clientWidth, height = surface.clientHeight;
  if (!width) return;
  const size = Math.round(Math.min(250, Math.max(132, width * 0.19))), zoom = size / (2 * card.r * width);
  // While a finger is down, the glass floats above it.
  const up = lifted ? Math.min(size * 0.5 + 58, y * height + size * 0.9) : 0;
  glass.style.width = glass.style.height = `${size}px`;
  glass.style.transform = `translate(${x * width - size / 2}px, ${y * height - size / 2 - up}px)`;
  under.style.width = `${width * zoom}px`;
  under.style.transform = `translate(${size / 2 - x * width * zoom}px, ${size / 2 - y * height * zoom}px)`;
  Object.assign(pin.style, { left: percent(x), top: percent(y) });
  stage.shade?.style.setProperty('--reach', `${LIGHT * width}px`);
}
const inside = value => Math.min(1, Math.max(0, value));
function lookAt(x, y) {
  stage.x = inside(x);
  stage.y = inside(y);
  settle();
}
function listen() {
  const { surface, figure, glass, work } = stage;
  const at = event => { const box = surface.getBoundingClientRect(); lookAt((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height); };
  let finger = null;
  const lift = lifted => { stage.lifted = lifted; if (round.phase === 'found') glass.hidden = !lifted; settle(); };
  surface.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' || finger !== null) return;
    finger = event.pointerId;
    surface.setPointerCapture(finger);
    at(event);
    lift(true);
  });
  surface.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' && event.pointerId !== finger) return;
    glass.hidden = false;
    at(event);
  });
  surface.addEventListener('pointerleave', () => { if (round.phase === 'found') glass.hidden = true; });
  const release = event => {
    if (event.pointerId !== finger) return;
    // As in where.js: a quick drag can end before its last move arrives.
    if (event.type === 'pointerup') at(event);
    finger = null;
    lift(false);
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(type, release);
  // A finger lifts to look around, so only a mouse answers with a click.
  surface.addEventListener('click', event => { if (event.pointerType === 'mouse') { at(event); guess(); } });
  let idle;
  figure.addEventListener('keydown', event => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (by) {
      event.preventDefault();
      const step = event.shiftKey ? 0.01 : STEP / 2;
      glass.hidden = false;
      lookAt(stage.x + by[0] * step, stage.y + by[1] * step * ratio(work));
      clearTimeout(idle);
      idle = setTimeout(() => { if (stage?.figure === figure) live.textContent = `Loupe at the ${spoken(stage.x, stage.y)}.`; }, 500);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (round.phase === 'spot') guess();
    }
  });
}
function guess() {
  const { x, y, surface, work } = stage, { round: next, result } = point(card, round, x, y, ratio(work));
  if (!result) return;
  round = next;
  if (result.kind === 'here') return reveal();
  tell(say(result));
  surface.prepend(h('i', { class: 'pc-tried', style: { left: percent(x), top: percent(y) } }));
}
function help() {
  const before = round.phase;
  round = hint(card, round);
  if (before === 'painting' && round.phase === 'spot') return arrive($(`.pc-stamps [data-name="${CSS.escape(card.painting)}"]`), true);
  if (round.phase === 'found') return reveal();
  const line = $('.pc-hint');
  line.textContent = hintText(card, round);
  line.hidden = false;
  rule();
  if (before === 'painting') tell(round.step > 1 ? 'It’s one of these three.' : '');
  else if (isLit(round) && !stage.shade) {
    const { x, y } = light(card, ratio(stage.work));
    stage.shade = h('div', { class: 'pc-shade', style: { '--lx': percent(x), '--ly': percent(y) } });
    stage.surface.prepend(stage.shade);
    settle();
    tell('Somewhere in the light.');
  } else tell('');
  $('.pc-help').textContent = hintLabel(round);
}

function reveal() {
  const { work, surface, glass, pin, figure } = stage, start = $('.pc-piece', front).getBoundingClientRect();
  stage.shade?.remove();
  pin.remove();
  for (const mark of surface.querySelectorAll('.pc-tried')) mark.remove();
  glass.hidden = true;
  figure.setAttribute('aria-label', `${work.title}. The place is marked with a gold ring. The arrow keys still move the loupe.`);
  const ring = h('i', { class: 'pc-found', style: { left: percent(card.x), top: percent(card.y), width: percent(card.r * 2) } });
  surface.append(ring);
  const { from, to } = card;
  root.className = 'pc is-where is-found';
  $('.pc-back').disabled = true;
  $('.pc-words').replaceChildren(heading('h2', 'pc-title', 'There you are.'), h('p', { class: 'pc-fact' }, `${work.title}, ${work.artist}, ${work.year}. ${summary(round)}`),
    ...card.after ? [pen('p', 'pc-quote pc-after', card.after)] : [], ...card.after && from ? [h('p', { class: 'pc-signed' }, name(from))] : []);
  // Whoever just found somebody is the next to hide.
  $('.pc-actions').replaceChildren(h('div', { class: 'pc-buttons' }, pill('Your turn to hide', '→', () => { post = card = null; draft = blank(from, to); chooseScreen(); }), !alone && link('Back to the pieces', () => { post = card = null; leave(); })));
  if (!alone) post = null;
  $('[data-focus]').focus({ preventScroll: true });
  if (narrow.matches) scrollTo({ top: 0, behavior: 'instant' });
  land(start, ring);
}
// The piece leaves the card and goes back to its own place in the paint.
function land(start, ring) {
  if (calm.matches || !start.width) return;
  const copy = h('img', { class: 'pc-flight', src: card.piece, alt: '', style: { width: `${start.width}px` } }), end = ring.getBoundingClientRect();
  document.body.append(copy);
  ring.style.opacity = 0;
  const at = (left, top, scale) => ({ transform: `translate(${left}px, ${top}px) scale(${scale})` }), scale = end.width / start.width;
  const flight = copy.animate([at(start.left, start.top, 1), { ...at((start.left + end.left) / 2, Math.min(start.top, end.top) - 20, (1 + scale) / 2.4), offset: 0.45 }, at(end.left, end.top, scale)], { duration: 1050, easing: 'cubic-bezier(.45,.05,.2,1)' });
  flight.finished.catch(() => {}).then(() => { copy.remove(); ring.style.opacity = ''; ring.classList.add('is-new'); });
}

// --- Coming and going -------------------------------------------------------------------------------
document.getElementById('main').append(root);
document.body.append(paper);
if (alone) {
  document.querySelector('.pc-stuck')?.remove();
  root.hidden = false;
  try { post = open().post; } catch { kit = { paintings: [], works: new Map() }; }
  if (kit.paintings.length) envelopeScreen();
  else damaged();
} else {
  // The address only ever says "postcard". What is on it stays in this page.
  const HASH = '#postcard';
  const follow = () => {
    const here = location.hash === HASH;
    if (here === !root.hidden) return;
    page.classList.toggle('is-postcard', here);
    root.hidden = !here;
    if (!here) {
      show('');
      if (!location.hash) document.querySelector('.pc-invite button')?.focus({ preventScroll: true });
      document.querySelector('.pc-invite')?.scrollIntoView({ block: 'center', behavior: 'instant' });
    } else if (post) envelopeScreen();
    else if (draft.piece) writeScreen();
    else if (draft.painting) spotScreen();
    else chooseScreen();
  };
  addEventListener('hashchange', follow);
  document.querySelector('.pc-invite button').addEventListener('click', () => { location.hash = HASH; });
  follow();
}
function leave() { location.hash = ''; }
