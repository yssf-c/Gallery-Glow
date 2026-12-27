// Your exhibition: the paintings met while following colors, on walls of those
// colors. It lives in this tab's memory and nowhere else. Saving is the only way
// anything leaves the page, and both files are made here without a request.
import { escape, spell, wallStyle } from './atlas-model.js?v=2';
import { drawPoster, POSTER } from './atlas-poster.js?v=1';
import { fileName, fitOf, lede, moveWork, roomCSS, roomFile, titleOf, wallsHTML } from './atlas-room.js?v=1';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const between = (low, value, high) => Math.min(high, Math.max(low, value));

const pictures = new Map();
function picture(painting) {
  if (!pictures.has(painting.id)) pictures.set(painting.id, (async () => {
    const image = new Image();
    image.src = painting.image.src;
    await image.decode();
    return image;
  })().catch(error => { pictures.delete(painting.id); throw error; }));
  return pictures.get(painting.id);
}
// The picture as text, taken from the copy already on screen.
async function embedded(painting) {
  if (painting.image.src.startsWith('data:')) return painting.image.src;
  const image = await picture(painting);
  const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
  canvas.getContext('2d').drawImage(image, 0, 0);
  const data = canvas.toDataURL('image/jpeg', .93);
  canvas.width = canvas.height = 0;
  return data;
}

function save(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

// `path` gives the colors of every painting on the current route, in order.
export function mountExhibition(swatches, path) {
  const open = document.querySelector('.make-show');
  const show = document.querySelector('.show');
  if (!show?.showModal || !open) return () => {};
  const find = selector => show.querySelector(selector);
  const room = find('.room'), walk = find('.show-walk'), slider = find('input[type=range]');
  const back = find('.show-back'), next = find('.show-next'), arrange = find('.show-arrange');
  const arranging = find('.show-arranging'), list = find('.works'), also = find('.also'), status = find(':scope > [role=status]');
  document.head.append(Object.assign(document.createElement('style'), { textContent: roomCSS }));

  // `works` follows the route until the visitor changes something. From then on it
  // is theirs, and whatever they find later waits to be hung.
  let title = '', works = [], own = false;
  const found = new Map();
  const hung = () => works.map(id => swatches.get(id));
  const waiting = () => [...found.values()].filter(id => !works.some(work => swatches.get(work).painting === swatches.get(id).painting));
  const notes = painting => document.getElementById(painting.id)?.querySelector('.note')?.textContent ?? '';
  const say = text => { status.textContent = ''; requestAnimationFrame(() => { status.textContent = text; }); };

  /* The room */

  // `at` is the nearest wall. `aim` is the one being walked to, and it holds until
  // the visitor arrives or takes hold of the room, however slowly the frames come.
  let at = 0, aim = null, dragging = false, drawn = '';
  const last = () => works.length + 1;
  // From the layout, because the room is still growing into place when it opens.
  const width = () => (room.scrollWidth - room.clientWidth) / last();
  const describe = i => i === 0 ? `Entrance, ${titleOf(title, hung())}` : i === last() ? 'Exit. Take it home'
    : (({ painting }) => `${painting.title}, ${painting.artist}, ${painting.year}. ${i} of ${works.length}`)(swatches.get(works[i - 1]));

  function hang() {
    const more = waiting().length;
    room.innerHTML = wallsHTML({
      works: hung(), notes,
      entrance: `<div class="lobby"><h1 class="unseen"></h1><label class="naming" style="--fit:${fitOf(title || 'Name this')}"><span class="unseen">Exhibition name</span>
        <textarea rows="1" maxlength="60" dir="auto" spellcheck="false" autocomplete="off" enterkeyhint="done" placeholder="Name this exhibition"></textarea></label>
        <p class="lede">${escape(lede(hung()))}</p>${more && own ? `<button type="button" class="show-more">${spell(more)} more found since</button>` : ''}</div>`,
      exit: `<div class="leaving"><canvas role="img" aria-label="The poster, with a band of color for each painting"></canvas><div><h2>Take it home.</h2>
        <button type="button" data-save="poster">Save the poster</button><p>A picture to print or keep.</p>
        <button type="button" data-save="room">Save the room</button><p>This room in one file. It opens in any browser, with no connection.</p>
        <p class="leaving-note" role="status">Nothing is stored on this page, so save the room to come back to it.</p></div></div>`
    });
    const name = room.querySelector('textarea');
    name.value = title;
    named(name);
    // The strip on the floor shows each wall where the handle stops for it.
    const colors = [works[0], ...works, works.at(-1)].map(id => swatches.get(id).hex);
    const stop = i => `${between(0, (i - .5) / (colors.length - 1) * 100, 100).toFixed(3)}%`;
    slider.style.setProperty('--strip', `linear-gradient(90deg,${colors.map((hex, i) => `${hex} ${stop(i)} ${stop(i + 1)}`).join(',')})`);
    slider.style.setProperty('--first', colors[0]);
    slider.style.setProperty('--last', colors.at(-1));
    slider.max = last();
    drawn = '';
  }

  function named(name) {
    name.parentElement.dataset.name = name.value || name.placeholder;
    name.parentElement.style.setProperty('--fit', fitOf(name.value || 'exhibition'));
    room.querySelector('h1').textContent = titleOf(title, hung());
  }

  function arrive(i) {
    at = i;
    const color = swatches.get(works[between(0, i - 1, works.length - 1)]);
    walk.style.setProperty('--here', color.hex);
    back.setAttribute('aria-disabled', String(i === 0));
    next.setAttribute('aria-disabled', String(i === last()));
    slider.setAttribute('aria-valuetext', describe(i));
    if (i >= last() - 1) poster();
  }

  function go(i, { instant = reducedMotion.matches, announce = true } = {}) {
    const to = between(0, i, last());
    aim = Math.abs(room.scrollLeft / width() - to) < .01 ? null : to;
    room.scrollTo({ left: to * width(), behavior: instant ? 'instant' : 'smooth' });
    if (announce && document.activeElement !== slider) say(describe(to));
  }

  let frame;
  room.addEventListener('scroll', () => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      if (!show.open || room.hidden) return;
      const place = room.scrollLeft / width();
      if (!dragging) slider.value = place;
      if (Math.round(place) !== at) arrive(between(0, Math.round(place), last()));
      if (aim !== null && Math.abs(place - aim) < .01) aim = null;
    });
  }, { passive: true });
  room.addEventListener('pointerdown', () => { aim = null; });
  // Keep the same wall in view when a phone is turned.
  new ResizeObserver(() => show.open && !room.hidden && !dragging && room.scrollTo({ left: (aim ?? at) * width(), behavior: 'instant' })).observe(room);

  const step = by => go((aim ?? at) + by);
  back.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  slider.addEventListener('input', () => {
    dragging = true;
    aim = null;
    room.style.scrollSnapType = 'none';
    room.scrollTo({ left: slider.value * width(), behavior: 'instant' });
  });
  slider.addEventListener('change', () => {
    const to = Math.round(slider.value);
    dragging = false;
    go(to);
    // Snapping returns once the last few degrees have been walked.
    setTimeout(() => { if (!dragging) room.style.scrollSnapType = ''; }, reducedMotion.matches ? 0 : 500);
  });

  show.addEventListener('keydown', event => {
    if (room.hidden || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
    if (event.target.matches('textarea')) {
      if (event.key === 'Enter') { event.preventDefault(); room.focus({ preventScroll: true }); }
      return;
    }
    const to = { ArrowLeft: -1, ArrowDown: -1, PageUp: -1, ArrowRight: 1, ArrowUp: 1, PageDown: 1, Home: -99, End: 99 }[event.key];
    // Up and down belong to the slider, or to a wall too short for its text.
    if (!to || (/Arrow(Up|Down)/.test(event.key) && event.target !== slider)) return;
    event.preventDefault();
    step(to);
  });
  let turned = 0, spun = 0;
  room.addEventListener('wheel', event => {
    if (event.ctrlKey) return;
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) { aim = null; return; }
    const wall = event.target.closest('.hanging');
    if (wall && wall.scrollHeight > wall.clientHeight + 1) return;
    event.preventDefault();
    if (event.timeStamp - turned < 520) return;
    spun = (Math.sign(spun) === Math.sign(event.deltaY) ? spun : 0) + event.deltaY;
    if (Math.abs(spun) < 40) return;
    step(Math.sign(spun));
    turned = event.timeStamp;
    spun = 0;
  }, { passive: false });
  // Tab can reach the name or the exit from anywhere. Walk there with it.
  room.addEventListener('focusin', event => {
    const wall = [...room.querySelectorAll('.bay')].indexOf(event.target.closest('.bay'));
    if (wall >= 0 && wall !== at) go(wall, { instant: true, announce: false });
  });
  room.addEventListener('input', event => {
    if (!event.target.matches('textarea')) return;
    const name = event.target;
    if (/[\r\n]/.test(name.value)) name.value = name.value.replace(/[\r\n]+/g, ' ');
    title = name.value;
    own = true;
    named(name);
    drawn = '';
  });

  /* Taking it home */

  async function poster() {
    const canvas = room.querySelector('.leaving canvas');
    const key = JSON.stringify([title, works]);
    if (drawn === key) return;
    drawn = key;
    try {
      const images = new Map(await Promise.all(hung().map(async ({ painting }) => [painting.id, await picture(painting)])));
      if (drawn !== key || !canvas.isConnected) return;
      canvas.width = POSTER.width / 4;
      canvas.height = POSTER.height / 4;
      drawPoster(canvas, { title, works: hung(), images });
    } catch { if (drawn === key) drawn = ''; }
  }

  const make = {
    async poster() {
      const images = new Map(await Promise.all(hung().map(async ({ painting }) => [painting.id, await picture(painting)])));
      const canvas = Object.assign(document.createElement('canvas'), POSTER);
      drawPoster(canvas, { title, works: hung(), images });
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      canvas.width = canvas.height = 0;
      if (!blob?.size) throw new Error('Empty poster');
      return [blob, `${fileName(title)}-poster.png`, 'Your poster is ready.'];
    },
    async room() {
      const inside = new Map(await Promise.all(hung().map(async ({ painting }) => [painting.id, await embedded(painting)])));
      const page = roomFile({ title, works: hung(), notes, source: painting => inside.get(painting.id) });
      return [new Blob([page], { type: 'text/html' }), `${fileName(title)}.html`, 'Your room is ready. Open the file whenever you like.'];
    }
  };
  let busy = null;
  room.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (button?.matches('.show-more')) return arrangeWorks(true);
    if (!button?.dataset.save || busy) return;
    const note = room.querySelector('.leaving-note');
    const job = busy = {};
    button.setAttribute('aria-busy', 'true');
    note.textContent = 'Making it on this device…';
    try {
      const [blob, name, done] = await make[button.dataset.save]();
      if (busy !== job) return;
      save(blob, name);
      note.textContent = done;
    } catch {
      if (busy === job) note.textContent = 'That couldn’t be made. Try once more.';
    } finally {
      button.removeAttribute('aria-busy');
      if (busy === job) busy = null;
    }
  });

  /* Arranging */

  const buttons = ({ title }) => `<button type="button" data-move="-1" aria-label="Move ${escape(title)} earlier">↑</button>`
    + `<button type="button" data-move="1" aria-label="Move ${escape(title)} later">↓</button>`
    + `<button type="button" data-down aria-label="Take down ${escape(title)}">×</button>`;
  function row(id) {
    const { painting, hex } = swatches.get(id);
    const { width, height, src } = painting.image;
    return `<li class="work" data-painting="${painting.id}" style="${wallStyle({ hex })}"><div class="work-strip">
      <img class="grab" src="${src}" width="${width}" height="${height}" alt="" draggable="false">
      <fieldset><legend class="unseen">Wall color for ${escape(painting.title)}</legend>${painting.colors.map((color, i) => {
        const value = `${painting.id}-${i + 1}`;
        return `<label style="${wallStyle(color)}"><input type="radio" name="wall-${painting.id}" value="${value}"${value === id ? ' checked' : ''}><span class="unseen">${escape(color.name)}</span></label>`;
      }).join('')}</fieldset></div>
      <div class="work-text"><h3>${escape(painting.title)}</h3><p>${escape(painting.artist)}, ${painting.year}</p></div>
      <div class="work-moves">${buttons(painting)}</div></li>`;
  }
  const rowOf = painting => list.querySelector(`[data-painting="${painting}"]`);
  const indexOf = painting => works.findIndex(id => swatches.get(id).painting.id === painting);

  function drawEnds() {
    [...list.children].forEach((item, i) => {
      item.querySelector('[data-move="-1"]').setAttribute('aria-disabled', String(i === 0));
      item.querySelector('[data-move="1"]').setAttribute('aria-disabled', String(i === works.length - 1));
      item.querySelector('[data-down]').setAttribute('aria-disabled', String(works.length === 1));
    });
  }
  function drawList() {
    list.innerHTML = works.map(row).join('');
    drawEnds();
    drawAlso();
  }
  function drawAlso() {
    const ids = waiting();
    also.hidden = !ids.length;
    also.querySelector('ul').innerHTML = ids.map(id => {
      const { painting, hex } = swatches.get(id);
      const { width, height, src } = painting.image;
      return `<li><button type="button" data-hang="${id}" style="${wallStyle({ hex })}"><img src="${src}" width="${width}" height="${height}" alt=""><span><b>Hang ${escape(painting.title)}</b>${escape(painting.artist)}, ${painting.year}</span></button></li>`;
    }).join('');
  }

  // Let the others slide out of the way instead of jumping.
  function shift(change) {
    const before = new Map([...list.children].map(item => [item, item.getBoundingClientRect().top]));
    change();
    if (reducedMotion.matches) return;
    for (const [item, top] of before) {
      const by = top - item.getBoundingClientRect().top;
      if (by && item.isConnected && !item.classList.contains('is-held')) item.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.3, .72, .16, 1)' });
    }
  }
  // One place up or down. The neighbor is what moves in the page, so the painting
  // under a finger keeps the pointer and the button just pressed keeps its focus.
  function reorder(from, to) {
    if (!works[to]) return false;
    own = true;
    works = moveWork(works, from, to);
    const item = list.children[from];
    shift(() => list.insertBefore(list.children[to], to > from ? item : item.nextSibling));
    drawEnds();
    return true;
  }

  list.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const id = button.closest('.work').dataset.painting;
    const from = indexOf(id), { painting } = swatches.get(works[from]);
    if (button.dataset.move) {
      const to = from + Number(button.dataset.move);
      if (reorder(from, to)) {
        button.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
        say(`${painting.title}, now ${to + 1} of ${works.length}`);
      }
    } else if (works.length === 1) {
      say('An exhibition needs at least one painting.');
    } else {
      own = true;
      found.set(painting.id, works[from]);
      works = works.filter((_, i) => i !== from);
      shift(() => rowOf(id).remove());
      drawEnds();
      drawAlso();
      (list.children[Math.min(from, works.length - 1)].querySelector('[data-down]')).focus({ preventScroll: true });
      say(`${painting.title} is down. ${lede(hung()).split('.')[0]}.`);
    }
  });
  list.addEventListener('change', event => {
    const id = event.target.closest('.work').dataset.painting;
    own = true;
    works = works.map(work => swatches.get(work).painting.id === id ? event.target.value : work);
    rowOf(id).style.cssText = wallStyle(swatches.get(event.target.value));
  });
  also.addEventListener('click', event => {
    const id = event.target.closest('button')?.dataset.hang;
    if (!id) return;
    own = true;
    works = [...works, id];
    const { painting } = swatches.get(id);
    list.insertAdjacentHTML('beforeend', row(id));
    drawEnds();
    drawAlso();
    (also.querySelector('button') ?? rowOf(painting.id).querySelector('[data-move="-1"]')).focus({ preventScroll: true });
    say(`${painting.title} is hanging last, ${works.length} of ${works.length}`);
  });

  // Dragging by the picture. The arrows do the same thing without a pointer.
  list.addEventListener('pointerdown', event => {
    if (!event.target.matches('.grab') || event.button) return;
    event.preventDefault();
    const handle = event.target, item = handle.closest('.work');
    let y = event.clientY, start = y + arranging.scrollTop, scrolling;
    handle.setPointerCapture(event.pointerId);
    item.classList.add('is-held');
    const place = () => {
      const by = y + arranging.scrollTop - start;
      const i = [...list.children].indexOf(item);
      const after = item.nextElementSibling, before = item.previousElementSibling;
      const size = item.offsetHeight;
      if (after && by > after.offsetHeight / 2) { start += after.offsetHeight; reorder(i, i + 1); return place(); }
      if (before && by < -before.offsetHeight / 2) { start -= before.offsetHeight; reorder(i, i - 1); return place(); }
      item.style.translate = `0 ${between(before ? -size : 0, by, after ? size : 0)}px`;
    };
    const drift = () => {
      const box = arranging.getBoundingClientRect(), edge = 90;
      const by = y < box.top + edge ? (y - box.top - edge) / 7 : y > box.bottom - edge ? (y - box.bottom + edge) / 7 : 0;
      if (by) { arranging.scrollTop += by; place(); }
      scrolling = requestAnimationFrame(drift);
    };
    const moved = event => { y = event.clientY; place(); };
    const drop = () => {
      cancelAnimationFrame(scrolling);
      item.classList.remove('is-held');
      item.style.translate = '';
      handle.removeEventListener('pointermove', moved);
      const i = [...list.children].indexOf(item);
      say(`${swatches.get(works[i]).painting.title}, ${i + 1} of ${works.length}`);
    };
    handle.addEventListener('pointermove', moved);
    handle.addEventListener('lostpointercapture', drop, { once: true });
    scrolling = requestAnimationFrame(drift);
  });

  // Stepping back to arrange, and then in front of the same painting again.
  function arrangeWorks(on) {
    if (on === room.hidden) return;
    const now = aim ?? at;
    const here = now > 0 && now < last() && swatches.get(works[now - 1]).painting.id;
    if (on) {
      show.dataset.at = here || (now ? 'exit' : '');
      drawList();
    } else {
      hang();
    }
    room.hidden = walk.hidden = on;
    arranging.hidden = !on;
    arrange.textContent = on ? 'Back to the room' : 'Arrange';
    arrange.setAttribute('aria-expanded', String(on));
    if (on) {
      arranging.scrollTop = 0;
      find('h2[tabindex]').focus({ preventScroll: true });
      if (here) rowOf(here).scrollIntoView({ block: 'center', behavior: 'instant' });
    } else {
      const wall = show.dataset.at === 'exit' ? last() : indexOf(show.dataset.at) + 1;
      aim = null;
      room.scrollTo({ left: wall * width(), behavior: 'instant' });
      slider.value = wall;
      arrive(wall);
      room.focus({ preventScroll: true });
    }
  }
  arrange.addEventListener('click', () => arrangeWorks(!room.hidden));

  /* The door */

  // An exhibition nobody has touched is simply the route so far.
  let met = [];
  function follow() {
    for (const id of met) found.set(swatches.get(id).painting.id, id);
    if (!own) works = met;
    label();
  }

  function label() {
    open.querySelector('span').replaceChildren(...works.map(id => {
      const wall = document.createElement('i');
      wall.style.backgroundColor = swatches.get(id).hex;
      return wall;
    }));
  }
  open.addEventListener('click', () => {
    room.hidden = walk.hidden = false;
    arranging.hidden = true;
    arrange.textContent = 'Arrange';
    arrange.setAttribute('aria-expanded', 'false');
    hang();
    show.showModal();
    // Going back, or swiping back on a phone, leaves the room before the route.
    history.pushState({ ...history.state, room: true }, '');
    aim = null;
    room.scrollTo({ left: 0, behavior: 'instant' });
    slider.value = 0;
    arrive(0);
    // Start on the room, so a phone doesn't answer with its keyboard.
    room.focus({ preventScroll: true });
    open.querySelector('b').textContent = 'Return to your exhibition';
  });
  find('.show-close').addEventListener('click', () => show.close());
  // Escape steps back one level at a time.
  show.addEventListener('cancel', event => {
    if (event.target === show && room.hidden) { event.preventDefault(); arrangeWorks(false); }
  });
  addEventListener('popstate', event => { if (show.open && !event.state?.room) show.close(); });
  show.addEventListener('close', () => {
    if (history.state?.room) history.back();
    busy = null;
    room.replaceChildren();
    list.replaceChildren();
    room.style.scrollSnapType = '';
    dragging = false;
    follow();
  });

  open.hidden = false;
  return () => {
    met = path();
    if (!show.open) follow();
  };
}
