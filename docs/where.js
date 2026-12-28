// "Where is this?" on the page: a tray of pieces, a wall of six paintings, and a
// loupe to look with. The rules are in where-model.js.
import { begin, choose, hint, hintLabel, hintText, isLit, light, LIGHT, lineup, nextAfter, place as spoken, point, REST, say, STEP, summary } from './where-model.js?v=1';

const $ = (selector, within = document) => within.querySelector(selector);
const data = JSON.parse($('#where-data').textContent);
const works = new Map(data.paintings.map(painting => [painting.name, painting]));
const cases = new Map(data.mysteries.map(mystery => [mystery.id, mystery]));
const habits = new Map(data.habits.map(habit => [habit.id, habit]));
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const page = document.documentElement;
const tray = $('.tray-view'), game = $('.game'), room = $('.room'), title = $('#clue'), note = $('.note');
const loupe = $('.loupe'), message = $('.message'), hintLine = $('.hint'), whereabouts = $('.whereabouts');
const ask = $('.ask'), check = $('.check'), onward = $('.onward');

const found = new Map();
let mystery, work, round, stage;

const create = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const percent = value => `${value * 100}%`;
const ratio = painting => painting.image.width / painting.image.height;

// --- Pieces -----------------------------------------------------------------
const loading = new Map();
function picture(src) {
  if (!loading.has(src)) {
    const image = new Image();
    image.src = src;
    loading.set(src, image.decode().then(() => image, () => { loading.delete(src); return null; }));
  }
  return loading.get(src);
}

// One circle of a painting. The take-home edition brings its own sharp crops.
async function drawPiece(canvas, item, size) {
  const { image } = works.get(item.painting);
  const source = await picture(item.piece ?? image.src);
  if (!source) return false;
  const pixels = Math.round(size * Math.min(3, devicePixelRatio || 1));
  canvas.width = canvas.height = pixels;
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  const w = source.naturalWidth, h = source.naturalHeight;
  if (item.piece) context.drawImage(source, 0, 0, pixels, pixels);
  else context.drawImage(source, item.x * w - item.r * w, item.y * h - item.r * w, item.r * w * 2, item.r * w * 2, 0, 0, pixels, pixels);
  if (!item.piece) loading.delete(image.src);
  return true;
}

// Drawn one at a time as they come into view, so a phone never holds every
// painting in memory at once.
let drawing = Promise.resolve();
const seen = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    seen.unobserve(target);
    drawing = drawing.then(async () => {
      const item = cases.get(target.dataset.id);
      if (await drawPiece($('canvas', target), item, target.clientWidth || 160)) target.classList.add('is-drawn');
    });
  }
}, { rootMargin: '300px' });
for (const disc of document.querySelectorAll('.disc')) {
  disc.classList.toggle('has-lamp', !!cases.get(disc.dataset.id).lamp);
  seen.observe(disc);
  disc.addEventListener('click', () => { location.hash = disc.dataset.id; });
}

function countUp() {
  const total = data.mysteries.length;
  $('.found-count').textContent = !found.size ? '' : found.size === total ? `You found all ${total}.` : `${found.size} of ${total} found.`;
  for (const disc of document.querySelectorAll('.disc')) {
    const item = cases.get(disc.dataset.id);
    disc.classList.toggle('is-found', found.has(item.id));
    const label = $('.unseen', disc);
    label.dataset.start ??= label.textContent;
    label.textContent = found.has(item.id) ? `Found: ${item.title}` : label.dataset.start;
  }
  for (const row of document.querySelectorAll('[data-habit]')) {
    const tally = $('.tally', row);
    if (!tally) continue;
    const done = data.mysteries.filter(item => item.habit === row.dataset.habit && found.has(item.id)).length;
    [...tally.children].forEach((dot, i) => dot.classList.toggle('is-found', i < done));
    tally.setAttribute('aria-label', `${done} of ${tally.children.length} found`);
  }
}

// --- Words and buttons --------------------------------------------------------
const TIPS = {
  painting: 'Which of these six is it from?',
  spot: () => matchMedia('(pointer: coarse)').matches ? 'Drag the loupe to the same place in the painting.' : 'Find the same place in the painting. Click when the loupe shows it.'
};

function render() {
  const { phase } = round;
  game.classList.toggle('is-looking', phase !== 'painting');
  game.classList.toggle('is-found-now', phase === 'found');
  const text = hintText(mystery, round);
  hintLine.hidden = !text;
  hintLine.textContent = text ?? '';
  ask.hidden = phase === 'found';
  ask.textContent = hintLabel(round);
  check.hidden = phase !== 'spot';
  onward.hidden = phase !== 'found';
  if (phase === 'found') {
    const more = nextAfter(data.mysteries, mystery.id, found);
    $('span', onward).textContent = more ? 'Next piece' : 'Back to the tray';
  }
}

function tell(text) {
  message.textContent = '';
  // Repeating the same words is still an answer, so let them be read again.
  requestAnimationFrame(() => { message.textContent = text; });
}

// --- The wall of six ------------------------------------------------------------
function hangSix() {
  const wall = create('div', 'lineup');
  for (const name of lineup(mystery)) {
    const painting = works.get(name);
    const button = create('button');
    button.type = 'button';
    button.dataset.name = name;
    const image = create('img');
    Object.assign(image, { src: painting.thumb, alt: painting.alt, width: painting.image.width, height: painting.image.height, draggable: false });
    const label = create('span', '', painting.artist);
    label.prepend(create('b', '', painting.title));
    button.append(image, label);
    button.addEventListener('click', () => pick(button));
    wall.append(button);
  }
  room.replaceChildren(wall);
  room.style.removeProperty('--wall');
  room.style.removeProperty('--on');
}

function ruleOut() {
  for (const button of room.querySelectorAll('.lineup button')) {
    if (round.ruledOut.includes(button.dataset.name)) button.setAttribute('aria-disabled', 'true');
  }
}

function pick(button) {
  if (round.phase !== 'painting' || button.getAttribute('aria-disabled')) return;
  const { name } = button.dataset;
  round = choose(mystery, round, name);
  if (round.phase === 'spot') {
    tell(`Yes. ${work.title}. ${TIPS.spot()}`);
    hangOne($('img', button));
  } else {
    ruleOut();
    tell(`It isn’t in ${works.get(name).title}.`);
  }
  render();
}

// --- The painting and the loupe -------------------------------------------------
function hangOne(from) {
  const start = from?.getBoundingClientRect();
  const figure = create('figure', 'hanging');
  figure.style.setProperty('--ratio', ratio(work));
  figure.tabIndex = 0;
  figure.setAttribute('role', 'group');
  figure.setAttribute('aria-label', `${work.title}. The arrow keys move the loupe, and Enter checks the place. Hold Shift for small steps.`);
  const image = create('img');
  Object.assign(image, { src: work.image.src, alt: work.alt, width: work.image.width, height: work.image.height, draggable: false });
  const surface = create('div', 'surface');
  const glass = create('div', 'glass');
  const under = create('img');
  Object.assign(under, { src: work.image.src, alt: '', draggable: false });
  glass.append(under);
  const pin = create('i', 'pin');
  surface.append(pin, glass);
  const caption = create('figcaption', '', `${work.title}, ${work.year}. ${work.artist}`);
  figure.append(image, surface, caption);
  room.replaceChildren(figure);
  room.style.setProperty('--wall', work.wall);
  room.style.setProperty('--on', work.on);
  stage = { figure, image, surface, glass, under, pin, ...REST, lifted: false };
  stage.watch = new ResizeObserver(place);
  stage.watch.observe(surface);
  listen(stage);
  place();
  figure.focus({ preventScroll: true });
  if (matchMedia('(max-width: 900px)').matches) figure.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
  if (start && !calm.matches) {
    const end = image.getBoundingClientRect();
    glass.style.opacity = pin.style.opacity = 0;
    const grow = image.animate([
      { transformOrigin: '0 0', transform: `translate(${start.left - end.left}px, ${start.top - end.top}px) scale(${start.width / end.width})` },
      { transformOrigin: '0 0', transform: 'none' }
    ], { duration: 720, easing: 'cubic-bezier(.3,.72,.16,1)' });
    grow.finished.catch(() => {}).then(() => { glass.style.opacity = pin.style.opacity = ''; });
  }
}

// The glass magnifies just enough to show the same circle as the piece.
function place() {
  if (!stage) return;
  const { surface, glass, under, pin, x, y, lifted } = stage;
  const width = surface.clientWidth, height = surface.clientHeight;
  if (!width) return;
  const size = Math.round(Math.min(250, Math.max(132, width * 0.19)));
  const zoom = size / (2 * mystery.r * width);
  glass.style.width = glass.style.height = `${size}px`;
  // While a finger is down, the glass floats above it.
  const up = lifted ? Math.min(size * 0.5 + 58, y * height + size * 0.9) : 0;
  glass.style.transform = `translate(${x * width - size / 2}px, ${y * height - size / 2 - up}px)`;
  under.style.width = `${width * zoom}px`;
  under.style.transform = `translate(${size / 2 - x * width * zoom}px, ${size / 2 - y * height * zoom}px)`;
  pin.style.left = percent(x);
  pin.style.top = percent(y);
  if (stage.shade) stage.shade.style.setProperty('--reach', `${LIGHT * width}px`);
}

const inside = value => Math.min(1, Math.max(0, value));
function moveTo(x, y, gliding = false) {
  stage.x = inside(x);
  stage.y = inside(y);
  stage.glass.classList.toggle('is-gliding', gliding && !calm.matches);
  place();
}

function listen({ surface, figure }) {
  const at = event => {
    const box = surface.getBoundingClientRect();
    moveTo((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
  };
  const lift = lifted => {
    stage.lifted = lifted;
    if (round.phase === 'found') stage.glass.hidden = !lifted;
    place();
  };
  let finger = null;
  surface.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' || finger !== null) return;
    finger = event.pointerId;
    surface.setPointerCapture(finger);
    at(event);
    lift(true);
  });
  surface.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' && event.pointerId !== finger) return;
    stage.glass.hidden = false;
    at(event);
  });
  // Once a piece is found the loupe is only there while someone is looking.
  surface.addEventListener('pointerleave', () => { if (round.phase === 'found') stage.glass.hidden = true; });
  const release = event => {
    if (event.pointerId !== finger) return;
    // A quick drag can end before the browser delivers its last move. A
    // cancellation, on the other hand, need not carry a valid position.
    if (event.type === 'pointerup') at(event);
    finger = null;
    lift(false);
  };
  surface.addEventListener('pointerup', release);
  surface.addEventListener('pointercancel', release);
  surface.addEventListener('lostpointercapture', release);
  // A finger lifts to look around, so only a mouse answers with a click.
  surface.addEventListener('click', event => { if (event.pointerType === 'mouse') { at(event); guess(); } });
  figure.addEventListener('keydown', event => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (by) {
      event.preventDefault();
      const step = event.shiftKey ? 0.01 : STEP / 2;
      stage.glass.hidden = false;
      moveTo(stage.x + by[0] * step, stage.y + by[1] * step * ratio(work), true);
      sayWhere();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (round.phase === 'spot') guess();
      else onward.focus();
    }
  });
}

let idle;
function sayWhere() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (!stage) return;
    whereabouts.textContent = `Loupe at the ${spoken(stage.x, stage.y)}.`;
  }, 500);
}

function guess() {
  const { x, y } = stage;
  const { round: next, result } = point(mystery, round, x, y, ratio(work));
  if (!result) return;
  round = next;
  if (result.kind === 'here') return reveal();
  tell(say(result));
  const mark = create('i', 'tried');
  mark.style.left = percent(x);
  mark.style.top = percent(y);
  stage.surface.prepend(mark);
  render();
}

function lightUp() {
  if (!isLit(round) || stage.shade) return;
  const { x, y } = light(mystery, ratio(work));
  stage.shade = create('div', 'shade');
  stage.shade.style.setProperty('--lx', percent(x));
  stage.shade.style.setProperty('--ly', percent(y));
  stage.surface.prepend(stage.shade);
  place();
}

// --- Found ------------------------------------------------------------------------
function reveal() {
  const from = $('canvas', loupe).getBoundingClientRect();
  found.set(mystery.id, round);
  stage.shade?.remove();
  for (const mark of stage.surface.querySelectorAll('.tried')) mark.remove();
  stage.glass.hidden = true;
  stage.pin.remove();
  stage.figure.setAttribute('aria-label', `${work.title}. The place is marked with a gold ring. The arrow keys still move the loupe.`);
  const spot = create('i', 'spot');
  Object.assign(spot.style, { left: percent(mystery.x), top: percent(mystery.y), width: percent(mystery.r * 2), aspectRatio: 1 });
  stage.surface.append(spot);

  title.textContent = mystery.title;
  const { title: way, note: about } = habits.get(mystery.habit);
  const last = create('p', 'way');
  last.append(create('b', '', `${way}. `), about);
  note.replaceChildren(create('p', 'source', `${work.title}, ${work.artist}. ${summary(round)}`), create('p', '', mystery.found), create('p', 'then', mystery.then), last);
  note.hidden = false;
  whereabouts.textContent = '';
  tell('');
  render();
  countUp();
  title.focus({ preventScroll: true });
  if (matchMedia('(max-width: 900px)').matches) scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
  fly(from, spot);
}

// The piece flies from the loupe back into the painting and lands at its real size.
function fly(from, spot) {
  if (calm.matches || !from.width) return;
  const copy = create('canvas', 'piece-in-flight');
  const source = $('canvas', loupe);
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext('2d').drawImage(source, 0, 0);
  copy.style.width = copy.style.height = `${from.width}px`;
  document.body.append(copy);
  spot.style.opacity = 0;
  const to = () => spot.getBoundingClientRect();
  const end = to();
  const at = (box, scale) => `translate(${box.left}px, ${box.top}px) scale(${scale})`;
  const middle = { left: (from.left + end.left) / 2, top: Math.min(from.top, end.top) - 20 };
  const flight = copy.animate([
    { transform: at(from, 1) },
    { transform: at(middle, (1 + end.width / from.width) / 2.4), offset: 0.45 },
    { transform: at(end, end.width / from.width) }
  ], { duration: 1050, easing: 'cubic-bezier(.45,.05,.2,1)' });
  flight.finished.catch(() => {}).then(() => {
    copy.remove();
    spot.style.opacity = '';
    spot.classList.add('is-new');
  });
}

// --- Moving between the tray and a piece ---------------------------------------------
function leave() {
  stage?.watch.disconnect();
  stage = null;
  clearTimeout(idle);
  for (const piece of document.querySelectorAll('.piece-in-flight')) piece.remove();
}

function openPiece(item) {
  leave();
  mystery = item;
  work = works.get(item.painting);
  round = begin(item);
  page.classList.add('is-playing');
  tray.hidden = true;
  game.hidden = false;
  game.classList.toggle('has-lamp', !!item.lamp);
  const order = data.mysteries.indexOf(item) + 1;
  $('.position').textContent = `${order} of ${data.mysteries.length}`;
  title.textContent = item.clue;
  note.hidden = true;
  hangSix();
  render();
  tell(TIPS.painting);
  const canvas = $('canvas', loupe);
  canvas.setAttribute('aria-label', `In the loupe: ${item.looks}`);
  drawPiece(canvas, item, 340);
  scrollTo(0, 0);
  title.focus({ preventScroll: true });
}

function openTray(last) {
  leave();
  page.classList.remove('is-playing');
  game.hidden = true;
  tray.hidden = false;
  countUp();
  const disc = last && $(`.disc[data-id="${last.id}"]`);
  if (disc) {
    disc.focus({ preventScroll: true });
    disc.scrollIntoView({ block: 'center' });
  }
}

function follow() {
  const item = cases.get(location.hash.slice(1));
  if (item) openPiece(item);
  else if (page.classList.contains('is-playing')) openTray(mystery);
}
addEventListener('hashchange', follow);
const toTray = () => { location.hash = ''; };
$('.to-tray').addEventListener('click', toTray);
onward.addEventListener('click', () => {
  const next = nextAfter(data.mysteries, mystery.id, found);
  if (next) location.hash = next.id;
  else toTray();
});
check.addEventListener('click', guess);
ask.addEventListener('click', () => {
  const before = round.phase;
  round = hint(mystery, round);
  if (before === 'painting' && round.phase === 'spot') {
    tell(`It’s in ${work.title}. ${TIPS.spot()}`);
    hangOne($(`.lineup [data-name="${CSS.escape(mystery.painting)}"] img`));
  } else if (round.phase === 'found') {
    return reveal();
  } else if (before === 'painting') {
    ruleOut();
    tell(round.step > 1 ? 'It’s one of these three.' : '');
  } else {
    lightUp();
    tell(isLit(round) ? 'It’s somewhere in the light.' : '');
  }
  render();
});
addEventListener('keydown', event => {
  if (event.key === 'Escape' && page.classList.contains('is-playing')) toTray();
});

// --- On paper ----------------------------------------------------------------------
async function sheets() {
  const paper = $('.sheets');
  const section = (name, heading, text) => {
    const part = create('section', name);
    const list = create('ol');
    part.append(create('h2', '', heading), create('p', '', text), list);
    return { part, list };
  };
  const pieces = section('sheet-pieces', 'Where is this?', 'Each circle is a small piece of a painting. Find the painting on the next pages, then point to the place. Keep the answers face down.');
  const wall = section('sheet-wall', 'The paintings.', 'Every piece comes from one of these.');
  const answers = section('sheet-answers', 'The answers.', 'The gold ring marks the place.');
  const letters = new Map(data.paintings.map(({ name }, i) => [name, String.fromCharCode(65 + i)]));
  const canvas = create('canvas');
  for (const [i, item] of data.mysteries.entries()) {
    const painting = works.get(item.painting);
    await drawPiece(canvas, item, 240);
    if (item.lamp) {
      const context = canvas.getContext('2d');
      context.globalCompositeOperation = 'color-dodge';
      context.fillStyle = '#9c9c9c';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.globalCompositeOperation = 'source-over';
    }
    const piece = create('li'), image = create('img');
    image.src = canvas.toDataURL('image/jpeg', 0.92);
    const line = create('p', '', item.clue);
    line.prepend(create('b', '', `${i + 1}. `));
    piece.append(image, line);
    pieces.list.append(piece);

    const answer = create('li'), frame = create('div', 'where-it-is'), whole = create('img'), ring = create('i');
    whole.src = painting.thumb;
    Object.assign(ring.style, { left: percent(item.x), top: percent(item.y), width: percent(item.r * 2), aspectRatio: 1 });
    frame.append(whole, ring);
    const text = create('p', '', `${item.title}. ${item.found}`);
    text.prepend(create('b', '', `${i + 1}${letters.get(item.painting)}. `));
    answer.append(frame, text);
    answers.list.append(answer);
  }
  for (const painting of data.paintings) {
    const item = create('li'), image = create('img');
    image.src = painting.thumb;
    const line = create('p', '', `${painting.title}, ${painting.artist}`);
    line.prepend(create('b', '', `${letters.get(painting.name)}. `));
    item.append(image, line);
    wall.list.append(item);
  }
  paper.replaceChildren(pieces.part, wall.part, answers.part);
  await Promise.all([...paper.querySelectorAll('img')].map(image => image.decode().catch(() => {})));
}
const print = $('.print');
print.addEventListener('click', async () => {
  print.disabled = true;
  try { await sheets(); window.print(); } finally { print.disabled = false; }
});
addEventListener('afterprint', () => $('.sheets').replaceChildren());

$('.tray-foot').hidden = false;
countUp();
follow();
