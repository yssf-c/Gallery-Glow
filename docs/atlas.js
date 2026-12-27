// Without this file atlas.html still works: every color links to the painting it
// leads to, further down the page. Here the two walls take over from those links.
import {
  closestColor, cover, distanceMap, edgeOf, headline, indexSwatches, rgbToLab, seenOn, stepOn, wallHTML, wallStyle, hexToRgb, inkOn
} from './atlas-model.js?v=2';
import { mountExhibition } from './atlas-exhibition.js?v=1';
import { mountPrints } from './atlas-prints.js?v=1';

const root = document.documentElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 760px)');
const { paintings, columns, opening } = JSON.parse(document.querySelector('#atlas-data').textContent);
const swatches = indexSwatches(paintings);

const field = document.querySelector('.field');
const tiles = [...field.querySelectorAll('.tile')];
const stage = document.querySelector('.stage');
const title = document.querySelector('#pair-title');
const only = document.querySelector('.only');
const follow = document.querySelector('.follow');
const walls = { from: document.querySelector('[data-side="from"]'), to: document.querySelector('[data-side="to"]') };
const routeBox = document.querySelector('.route');

let route = [opening];
let step = stepOn(swatches, route);
const refreshPrint = mountPrints(() => step);
const refreshExhibition = mountExhibition(swatches, () => [...route, step.to.id]);

/* One color at a time */

const samples = new Map();
// Lab values for every pixel of a painting. Rejects when a browser will not let
// the page read its own images, in which case the paintings simply stay whole.
function sample(painting) {
  if (!samples.has(painting.id)) samples.set(painting.id, (async () => {
    const image = new Image();
    image.src = painting.image.srcset?.split(' ')[0] ?? painting.image.src;
    await image.decode();
    const scale = Math.min(1, 640 / image.naturalWidth);
    const width = Math.round(image.naturalWidth * scale), height = Math.round(image.naturalHeight * scale);
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const labs = new Float32Array(width * height * 3);
    for (let i = 0, p = 0; i < data.length; i += 4, p += 3) labs.set(rgbToLab(data[i], data[i + 1], data[i + 2]), p);
    return { width, height, labs };
  })());
  return samples.get(painting.id);
}

const separations = new Map();
// A sheet over one wall's painting that hides everything except its color.
async function separate(side, swatch) {
  const art = walls[side].querySelector('.art');
  const { width, height, labs } = await sample(swatch.painting);
  if (!art?.isConnected) return;
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('2d');
  const sheet = context.createImageData(width, height);
  const map = distanceMap(labs, swatch.lab);
  // Pale colors read against ink and dark colors against paper, like a print.
  const [r, g, b] = hexToRgb(inkOn(swatch.hex) === '#000000' ? '#131311' : inkOn(swatch.hex));
  for (let i = 0; i < sheet.data.length; i += 4) sheet.data.set([r, g, b, 0], i);
  const edge = edgeOf(map);
  let furthest = edge;
  for (const distance of map) if (distance > furthest) furthest = distance;
  const separation = {
    amount: 0,
    draw(amount) {
      // Close in quickly on the color, then slowly where the shapes appear.
      const reach = edge + (furthest / 0.58 - edge) * (1 - amount) ** 2.2;
      for (let i = 0, p = 3; i < map.length; i++, p += 4) sheet.data[p] = amount && 255 * cover(map[i], reach);
      context.putImageData(sheet, 0, 0);
      separation.amount = amount;
    }
  };
  // A quick second choice can overtake the first. Only one sheet may hang here.
  art.querySelector('canvas')?.remove();
  art.append(canvas);
  separations.set(side, separation);
}

let isolated = false;
let motion = 0;
let seen = false;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function drain(target, token, duration = 900) {
  const sheets = [...separations.values()];
  const starts = sheets.map(sheet => sheet.amount);
  if (reducedMotion.matches) duration = 0;
  const begun = performance.now();
  for (;;) {
    const t = duration ? Math.min(1, (performance.now() - begun) / duration) : 1;
    const eased = t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
    sheets.forEach((sheet, i) => sheet.draw(starts[i] + (target - starts[i]) * eased));
    if (t === 1) return;
    await new Promise(requestAnimationFrame);
    if (token !== motion) return;
  }
}

// After each step the paintings drain to the color they share, then fill again.
async function reveal() {
  seen = true;
  const token = ++motion;
  separations.clear();
  const current = step;
  try {
    await Promise.all([separate('from', current.from), separate('to', current.to)]);
  } catch {
    only.hidden = true;
    return;
  }
  if (token !== motion) return;
  only.hidden = false;
  stage.classList.add('can-touch');
  document.querySelector('.hint').hidden = false;
  if (isolated) return drain(1, token);
  if (reducedMotion.matches) return;
  await drain(1, token);
  await wait(1100);
  if (token === motion) await drain(0, token);
}

only.addEventListener('click', () => {
  isolated = !isolated;
  only.setAttribute('aria-pressed', String(isolated));
  drain(isolated ? 1 : 0, ++motion);
});

/* Hanging a pair */

// These addresses match no element, so the browser never scrolls to one itself.
const ownLink = id => `follow=${id}`;
function hang(side, swatch) {
  walls[side].style.cssText = wallStyle(swatch);
  walls[side].innerHTML = wallHTML(swatch, ownLink);
}

function draw() {
  hang('from', step.from);
  hang('to', step.to);
  title.textContent = headline(step);
  refreshPrint();
  refreshExhibition();
  only.style.setProperty('--c', step.from.hex);
  const finished = route.length + 1 >= paintings.length;
  follow.href = `#${ownLink(finished ? opening : step.to.id)}`;
  follow.querySelector('.follow-text').textContent = finished ? 'That’s every painting. Start again' : 'Follow this color';
  for (const tile of tiles) {
    const current = tile.dataset.swatch === step.from.id || tile.dataset.swatch === step.to.id;
    tile.toggleAttribute('aria-current', current);
    if (current) tile.setAttribute('aria-current', 'true');
  }
  drawRoute();
}

function drawRoute() {
  routeBox.hidden = route.length < 2;
  if (routeBox.hidden) return;
  const visited = route.map(id => swatches.get(id));
  routeBox.querySelector('ol').innerHTML = visited.map((swatch, i) =>
    `<li><a href="#${ownLink(swatch.id)}" data-stop="${i}" style="${wallStyle(swatch)}"${i === visited.length - 1 ? ' aria-current="step"' : ''}>${swatch.painting.year}<span class="unseen"></span></a></li>`).join('');
  routeBox.querySelectorAll('.unseen').forEach((label, i) => { label.textContent = `, ${visited[i].name}, ${visited[i].painting.title}`; });
  const finished = route.length + 1 >= paintings.length;
  const years = [...visited, ...(finished ? [step.to] : [])].map(swatch => swatch.painting.year);
  routeBox.querySelector('p').textContent = `${finished ? `All ${paintings.length}` : `${route.length} of ${paintings.length}`} paintings, from ${Math.min(...years)} to ${Math.max(...years)}. Choose a year to go back to it.`;
}

const imagesReady = () => Promise.race([
  Promise.all([...stage.querySelectorAll('.art img')].map(image => image.decode().catch(() => {}))), wait(600)
]);
let moving;
const named = new Set();
// Only one element may carry each name, even when choices overlap.
function name(pairs) {
  for (const element of named) element.style.viewTransitionName = '';
  named.clear();
  for (const [element, value] of pairs) {
    if (!element) continue;
    element.style.viewTransitionName = value;
    named.add(element);
  }
}
// `before` and `after` name the pieces that travel, as [element, name] pairs.
async function move(update, before, after) {
  if (reducedMotion.matches || !document.startViewTransition) {
    update();
    return;
  }
  moving?.skipTransition();
  root.classList.add('atlas-moving');
  name(before());
  const transition = document.startViewTransition(async () => {
    update();
    await imagesReady();
    if (moving === transition) name(after());
  });
  moving = transition;
  // A second choice skips this one, which is fine: the walls are already up to date.
  transition.ready.catch(() => {});
  await transition.finished.catch(() => {});
  if (moving !== transition) return;
  name([]);
  moving = undefined;
  root.classList.remove('atlas-moving');
}

const part = (side, name) => walls[side].querySelector(name);
const settled = () => [
  [part('from', '.wall-paint'), 'wall-from'], [part('to', '.wall-paint'), 'wall-to'],
  [part('from', '.wall-body'), 'body-from'], [part('to', '.wall-body'), 'body-to'], [follow, 'follow']
];

// Every color anywhere on the page does the same thing: its painting takes the
// first wall and the painting it leads to takes the second.
async function show(next, { source, announce = true, remember = true } = {}) {
  if (next.join() === route.join() && !source) return;
  const inside = source && stage.contains(source);
  const slides = next.at(-1) !== route.at(-1) && swatches.get(next.at(-1)).painting === step.to.painting && inside;
  const target = stepOn(swatches, next);
  const tile = id => tiles.find(tile => tile.dataset.swatch === id);
  let before = settled;
  let after = settled;
  if (slides) {
    before = () => [
      [part('from', '.wall-paint'), 'wall-gone'], [part('to', '.wall-paint'), 'wall-kept'],
      [part('from', '.wall-body'), 'body-gone'], [part('to', '.wall-body'), 'body-kept'], [follow, 'follow']
    ];
    after = () => [
      [part('from', '.wall-paint'), 'wall-kept'], [part('to', '.wall-paint'), 'wall-next'],
      [part('from', '.wall-body'), 'body-kept'], [part('to', '.wall-body'), 'body-next'], [follow, 'follow']
    ];
  } else if (source && !inside) {
    // The chosen swatch grows into the wall.
    before = () => source.classList.contains('tile')
      ? [[source, 'wall-from'], [tile(target.to.id), 'wall-to']] : [[source.closest('a'), 'wall-from']];
  }
  const update = () => {
    motion++;
    separations.clear();
    route = next;
    step = target;
    draw();
    if (source && !inside) {
      stage.scrollIntoView({ block: 'start', behavior: 'instant' });
      title.focus({ preventScroll: true });
    } else if (source && !source.isConnected) {
      // The color that was pressed now hangs on the first wall. Keep focus with it.
      (walls.from.querySelector('[aria-current]') ?? title).focus({ preventScroll: true });
    }
  };
  if (remember) history.pushState({ route: next }, '', `#${ownLink(next.at(-1))}`);
  await move(update, before, after);
  if (inside && announce) {
    const describe = ({ name, painting }) => `${name}, ${painting.title}, ${painting.year}`;
    document.querySelector('#pair-status').textContent = `${describe(step.from)}. ${describe(step.to)}. ${headline(step)}`;
  }
  if (step === target) reveal();
}

// Choosing another color of the same painting turns the route. Choosing one from
// the second painting continues it. Anything outside the walls starts a new one.
function choose(id, source) {
  const { painting } = swatches.get(id);
  if (!stage.contains(source)) return show([id], { source });
  if (painting !== step.from.painting && route.length + 1 >= paintings.length) return show([id], { source });
  if (painting === step.from.painting) return id !== step.from.id && show([...route.slice(0, -1), id], { source });
  return show([...route, id], { source });
}

document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a[data-swatch], a[data-stop], .follow');
  if (link) {
    event.preventDefault();
    if (link === follow) show(route.length + 1 >= paintings.length ? [opening] : [...route, step.to.id], { source: follow });
    else if (link.dataset.stop) show(route.slice(0, +link.dataset.stop + 1), { source: link });
    else choose(link.dataset.swatch, link);
    return;
  }
  const art = event.target.closest('.can-touch .art');
  if (art) colorAt(art, event).then(id => id && choose(id, art)).catch(() => {});
});

/* Touching the paintings themselves */

async function colorAt(art, { clientX, clientY }) {
  const painting = paintings.find(({ id }) => id === art.dataset.painting);
  const { width, height, labs } = await sample(painting);
  const box = art.getBoundingClientRect();
  const x = Math.min(width - 1, Math.max(0, Math.floor((clientX - box.left) / box.width * width)));
  const y = Math.min(height - 1, Math.max(0, Math.floor((clientY - box.top) / box.height * height)));
  const colors = painting.colors.map((_, i) => swatches.get(`${painting.id}-${i + 1}`));
  const at = (y * width + x) * 3;
  return colors[closestColor(colors, labs.subarray(at, at + 3))].id;
}
stage.addEventListener('pointermove', async event => {
  if (event.pointerType !== 'mouse') return;
  const art = event.target.closest('.can-touch .art');
  const under = art && await colorAt(art, event).catch(() => null);
  for (const chip of stage.querySelectorAll('.chip')) chip.classList.toggle('is-under', chip.dataset.swatch === under);
});
stage.addEventListener('pointerleave', () => stage.querySelectorAll('.is-under').forEach(chip => chip.classList.remove('is-under')));

/* The field */

const caption = document.querySelector('.field-caption');
const captionDefault = caption.innerHTML;
function point(tile) {
  const swatch = tile && swatches.get(tile.dataset.swatch);
  for (const other of tiles) other.classList.toggle('kin', Boolean(swatch) && swatches.get(other.dataset.swatch).painting === swatch.painting);
  if (!swatch) { caption.innerHTML = captionDefault; return; }
  const name = document.createElement('b');
  name.textContent = swatch.name;
  caption.replaceChildren(name, ` in ${swatch.painting.title}, ${swatch.painting.artist}, ${swatch.painting.year}`);
}
field.addEventListener('pointerover', event => event.pointerType === 'mouse' && point(event.target.closest('.tile')));
field.addEventListener('pointerleave', () => point(null));
field.addEventListener('focusin', event => { if (event.target.matches(':focus-visible')) point(event.target); });
field.addEventListener('focusout', () => point(null));

// The field is one stop for Tab. Arrow keys move around it as it looks on screen.
field.setAttribute('role', 'toolbar');
field.setAttribute('aria-label', 'Colors. Move with the arrow keys');
const onScreen = () => narrow.matches ? tiles.slice().sort((a, b) => a.style.getPropertyValue('--m') - b.style.getPropertyValue('--m')) : tiles;
tiles.forEach((tile, i) => { tile.tabIndex = i ? -1 : 0; });
field.addEventListener('focusin', event => tiles.forEach(tile => { tile.tabIndex = tile === event.target ? 0 : -1; }));
field.addEventListener('keydown', event => {
  const across = narrow.matches ? columns[1] : columns[0];
  const order = onScreen();
  const at = order.indexOf(event.target);
  const next = {
    ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - across, ArrowDown: at + across,
    Home: at - at % across, End: at - at % across + across - 1
  }[event.key];
  if (at < 0 || next === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  order[next]?.focus();
});

// Once the paintings have loaded, their paint passes through the field one time.
async function wave() {
  await Promise.all(paintings.map(({ id }) => {
    const image = new Image();
    image.src = document.getElementById(id).querySelector(".strip img").src;
    return image.decode().catch(() => {});
  }));
  field.classList.add('has-paint');
  if (reducedMotion.matches || location.hash || scrollY > innerHeight / 2) return;
  const across = narrow.matches ? columns[1] : columns[0];
  onScreen().forEach((tile, i) => tile.style.setProperty('--d', (i % across + Math.floor(i / across)) * 95));
  field.classList.add('wave');
  const last = onScreen().at(-1).querySelector('i');
  last.addEventListener('animationend', () => field.classList.remove('wave'), { once: true });
}

/* Start */

document.querySelectorAll('[data-swatch]').forEach(link => { link.href = `#${ownLink(link.dataset.swatch)}`; });
const fromHash = () => {
  const [, id] = location.hash.split('#follow=');
  return swatches.has(id) ? [id] : null;
};
const valid = state => Array.isArray(state?.route) && state.route.length && state.route.every(id => swatches.has(id))
  && seenOn(swatches, state.route).size === state.route.length && stepOn(swatches, state.route) ? state.route : null;

addEventListener('popstate', event => {
  const next = valid(event.state) ?? fromHash();
  // A link to a painting's own entry leaves the walls as they are.
  if (!next && location.hash) return;
  show(next ?? [opening], { remember: false });
});

const returning = valid(history.state);
const shared = !returning && fromHash();
if (returning || shared) {
  route = returning || shared;
  step = stepOn(swatches, route);
}
history.replaceState({ route }, '');
draw();
// A shared link opens on its walls. A reload keeps the place the reader was in.
if (shared) stage.scrollIntoView({ block: 'start', behavior: 'instant' });
wave();
// Wait for the walls to be seen before showing what they share.
new IntersectionObserver((entries, observer) => {
  if (!entries.some(entry => entry.isIntersecting)) return;
  observer.disconnect();
  // A color chosen from the field brings the walls up and reveals them itself.
  if (!seen && !moving) reveal();
}, { threshold: .35 }).observe(document.querySelector('.walls'));
