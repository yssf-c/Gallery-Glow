// "Start with a photo of yours": a visitor's own color on the first wall, and the
// painting that answers it on the second.
//
// The photo is only ever a canvas in this tab. It is never given an address, put in
// storage, in the history or in anything the atlas saves, and closing lets it go.
// The one thing handed on is the id of a painting's color, and only when asked.
import { closestColor, difference, escape, headline, hexToLab, pictureHTML, wallStyle } from './atlas-model.js?v=3';
import {
  amountOf, colorAt, inspect, labToHex, LIMITS, nameOf, palette, placeOf, rankByColor, rankByPalette, readColor, shareText, signature,
  strongest, tally, upright
} from './atlas-match.js?v=2';
import { drain, pixels, sample, sheetOver } from './atlas-sheet.js?v=2';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const between = (low, value, high) => Math.min(high, Math.max(low, value));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const inWords = name => (name.startsWith('Prussian') ? name : name.toLowerCase());
const counts = ['None', 'One', 'Two', 'Three', 'Four'];

// The photo on screen is at most this many pixels long, and is measured at MEASURE.
const SHOWN = 1280, MEASURE = 400;
const RAIL = 6;
const START = '#9dac8c';

/* Reading a file */

const problems = {
  kind: 'That isn’t a photo this page can read. Try a JPEG, PNG or WebP.',
  heic: 'This browser can’t open HEIC photos. Try a JPEG copy, or open this page in Safari.',
  broken: 'That photo couldn’t be opened. It may be damaged, so try another one.',
  heavy: 'That file is larger than 60 MB. Try a smaller copy of the photo.',
  empty: 'There’s nothing to see in that picture. Try another one.',
  hidden: 'This browser keeps pictures private from every page, so a photo can’t be measured here. You can still choose a color.'
};
class Problem extends Error {
  constructor(kind, text = problems[kind]) { super(text); this.kind = kind; }
}

// Some privacy settings answer with noise when a page looks at a canvas.
function canSee() {
  try {
    const canvas = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
    const context = canvas.getContext('2d');
    context.fillStyle = '#9d4c2c';
    context.fillRect(0, 0, 8, 8);
    const { data } = context.getImageData(0, 0, 8, 8);
    for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - 157) + Math.abs(data[i + 1] - 76) + Math.abs(data[i + 2] - 44) > 12) return false;
    return true;
  } catch { return false; }
}

// Checks what a file is and how large before the browser unpacks it, then draws it
// upright on a small canvas. The full-size pixels are released straight away.
async function read(file) {
  if (!canSee()) throw new Problem('hidden');
  if (file.size > LIMITS.bytes) throw new Problem('heavy');
  let bytes = new Uint8Array(await file.slice(0, 2 ** 19).arrayBuffer());
  let facts = inspect(bytes);
  if (facts?.more && file.size > bytes.length) {
    bytes = new Uint8Array(await file.slice(0, 2 ** 24).arrayBuffer());
    facts = inspect(bytes);
  }
  if (!facts) throw new Problem(bytes[0] === 0xff && bytes[1] === 0xd8 ? 'broken' : 'kind');
  const check = ({ width, height }) => {
    if (!width || !height) throw new Problem('broken');
    if (width * height > LIMITS.pixels || Math.max(width, height) > LIMITS.edge) {
      throw new Problem('vast', `That photo is ${Math.round(width * height / 1e6)} megapixels, more than this page can open. Try a smaller copy.`);
    }
  };
  if (facts.more) throw new Problem(facts.type === 'heic' ? 'heic' : 'broken');
  check(facts);
  // Browsers have not always agreed about turning a photo. Tell the decoder it is
  // upright already, then turn it here.
  let source = file;
  if (facts.orientation > 1) {
    const straight = Uint8Array.from(bytes[facts.at] ? [1, 0] : [0, 1]);
    source = new Blob([bytes.subarray(0, facts.at), straight, file.slice(facts.at + 2)], { type: 'image/jpeg' });
  }
  let bitmap;
  // JPEG orientation is handled above. For other formats the decoder can
  // rotate the picture itself, so don't impose raw header dimensions.
  if (facts.type === 'jpeg' && Math.max(facts.width, facts.height) > SHOWN) {
    const scale = SHOWN / Math.max(facts.width, facts.height);
    try {
      bitmap = await createImageBitmap(source, {
        resizeWidth: Math.max(1, Math.round(facts.width * scale)),
        resizeHeight: Math.max(1, Math.round(facts.height * scale)), resizeQuality: 'high'
      });
    } catch (error) {
      if (!(error instanceof TypeError)) throw new Problem('broken');
    }
  }
  try { bitmap ??= await createImageBitmap(source); } catch { throw new Problem(facts.type === 'heic' ? 'heic' : 'broken'); }
  try {
    check(bitmap);
    const { width: w, height: h } = bitmap;
    const turned = facts.orientation > 4;
    const scale = Math.min(1, SHOWN / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((turned ? h : w) * scale));
    canvas.height = Math.max(1, Math.round((turned ? w : h) * scale));
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.scale(canvas.width / (turned ? h : w), canvas.height / (turned ? w : h));
    context.transform(...upright(facts.orientation, w, h));
    context.drawImage(bitmap, 0, 0);
    return canvas;
  } finally { bitmap.close(); }
}

/* A chart to choose from, for anyone without a photo */

const LEVELS = [['Almost grey', .08], ['Soft', .4], ['Clear', .7], ['Strong', 1]];
const CHART = { width: 180, height: 120, light: .97, dark: .1, turn: 10 };
let limits;
const hueOf = x => ((x * 360 + CHART.turn) % 360) * Math.PI / 180;
const lightOf = y => CHART.light - (CHART.light - CHART.dark) * y;
function chart(level) {
  const { width, height } = CHART;
  limits ??= Float32Array.from({ length: width * height }, (_, i) => strongest(lightOf((Math.floor(i / width) + .5) / height), hueOf((i % width + .5) / width)));
  const labs = new Float32Array(width * height * 3);
  const small = Object.assign(document.createElement('canvas'), { width, height });
  const context = small.getContext('2d');
  const image = context.createImageData(width, height);
  for (let i = 0; i < limits.length; i++) {
    const hue = hueOf((i % width + .5) / width), chroma = limits[i] * LEVELS[level][1];
    const lab = [lightOf((Math.floor(i / width) + .5) / height), chroma * Math.cos(hue), chroma * Math.sin(hue)];
    labs.set(lab, i * 3);
    const hex = labToHex(lab);
    image.data.set([1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).concat(255), i * 4);
  }
  context.putImageData(image, 0, 0);
  const canvas = Object.assign(document.createElement('canvas'), { width: width * 4, height: height * 4 });
  const large = canvas.getContext('2d');
  large.imageSmoothingQuality = 'high';
  large.drawImage(small, 0, 0, canvas.width, canvas.height);
  small.width = small.height = 0;
  return { canvas, labs, width, height };
}
function placeOnChart([L, a, b]) {
  const hue = (Math.atan2(b, a) * 180 / Math.PI - CHART.turn + 720) % 360 / 360;
  return [Math.hypot(a, b) < .004 ? .5 : hue, between(0, (CHART.light - L) / (CHART.light - CHART.dark), 1)];
}
const levelOf = ([L, a, b]) => {
  const strength = Math.hypot(a, b) / Math.max(.001, strongest(L, Math.atan2(b, a)));
  return LEVELS.reduce((best, [, level], i) => (Math.abs(level - strength) < Math.abs(LEVELS[best][1] - strength) ? i : best), 0);
};

// Anything a stylesheet would understand, for people who have one open.
function cssColor(text) {
  const value = text.trim().slice(0, 80);
  if (!value || /var|env|current|transparent|inherit|initial|unset|revert/i.test(value) || !CSS.supports('color', value)) return null;
  const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
  context.fillStyle = value;
  if (/^#[0-9a-f]{6}$/.test(context.fillStyle)) return context.fillStyle;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
  return alpha > 250 && canSee() ? `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}` : null;
}

/* The collection, as paint */

let shelf;
function collection(paintings, swatches) {
  return shelf ??= (async () => {
    const readable = canSee();
    const all = [];
    for (const painting of paintings) {
      const colors = painting.colors.map((_, i) => swatches.get(`${painting.id}-${i + 1}`));
      let points = Float32Array.from(colors.flatMap(({ lab }) => [...lab, .25]));
      let shares = colors.map(() => .25);
      try {
        if (!readable) throw new Error('hidden');
        // The small picture further down the page, so nothing new is requested.
        const image = new Image();
        image.src = document.getElementById(painting.id).querySelector('.strip img').src;
        await image.decode();
        const picture = pixels(image, image.naturalWidth, image.naturalHeight, Math.min(1, 320 / image.naturalWidth));
        points = tally(picture, { margin: .015 });
        shares = colors.map(() => 0);
        for (let i = 0; i < points.length; i += 4) shares[closestColor(colors, points.subarray(i, i + 3))] += points[i + 3];
      } catch { /* The painting's four measured colors still stand for it. */ }
      all.push({ painting, points, colors, pigments: colors.map(({ lab }, i) => ({ lab, share: shares[i] })) });
      // Leave room for a finger that is already moving.
      await new Promise(resolve => setTimeout(resolve));
    }
    return all;
  })();
}

const layout = () => `
  <div class="yours-bar">
    <h2 id="yours-title" tabindex="-1">Your color, and a painting.</h2>
    <div class="yours-tools">
      <button class="only" type="button" aria-pressed="false" disabled><span class="only-mark" aria-hidden="true"></span><span class="only-text">Show only this color</span></button>
      <button class="yours-close" type="button" aria-label="Close and let the photo go">×</button>
    </div>
  </div>
  <div class="walls">
    <section class="wall mine" aria-label="Your color">
      <div class="wall-paint"></div>
      <div class="wall-body">
        <h3 class="wall-name"></h3>
        <div class="hung" hidden>
          <div class="art picker" role="group">
            <span class="point" aria-hidden="true"></span>
            <input type="range" min="0" max="100" step="1" data-axis="x">
            <input type="range" min="0" max="100" step="1" data-axis="y">
          </div>
          <ul class="chips"></ul>
        </div>
        <div class="wall-caption">
          <label class="code"><span>Code or name</span><input type="text" maxlength="80" aria-describedby="yours-hint" spellcheck="false" autocomplete="off" autocapitalize="none" enterkeyhint="done"></label>
          <p class="yours-hint" id="yours-hint"></p>
        </div>
      </div>
    </section>
    <section class="wall theirs" aria-label="The painting that goes with it">
      <div class="wall-paint"></div>
      <p class="yours-looking">Looking through the collection…</p>
    </section>
    <button class="pill follow" type="button" hidden><span class="follow-text">Follow this color</span> <span class="arrow" aria-hidden="true">→</span></button>
  </div>
  <div class="meet" hidden></div>
  <div class="yours-foot">
    <div class="yours-source">
      <button class="yours-photo" type="button"></button>
      <button class="yours-chart" type="button">Pick a color instead</button>
      <p>Your photo stays in this tab. It’s never sent, saved or put in a link, and closing this lets it go.</p>
    </div>
    <section class="yours-rail" aria-labelledby="yours-rail-title" hidden>
      <div class="yours-rail-head">
        <h3 id="yours-rail-title">Paintings that go with it</h3>
        <fieldset class="yours-by"><legend class="unseen">Match the paintings to</legend>
          <label><input type="radio" name="yours-by" value="color" checked><span>This color</span></label>
          <label><input type="radio" name="yours-by" value="whole"><span>The whole photo</span></label>
        </fieldset>
      </div>
      <ol></ol>
    </section>
  </div>
  <p class="unseen" role="status"></p>`;

// `follow` starts a route at a painting's color once this has closed.
export function mountYours(paintings, swatches, follow) {
  const door = document.querySelector('.bring');
  const dialog = document.querySelector('.yours');
  if (!dialog?.showModal || !door || !window.createImageBitmap) return;
  const picker = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
  dialog.after(picker);
  const find = selector => dialog.querySelector(selector);
  const today = new Date().getFullYear();

  let picture = null, chosen = null, matches = [], match = null, whole = false;
  let isolated = false, sheets = [], motion = 0, loading = 0, shelved = null;
  const isPhoto = () => picture?.kind === 'photo';
  const say = text => {
    const status = find(':scope > [role=status]');
    status.textContent = '';
    requestAnimationFrame(() => { status.textContent = text; });
  };

  /* What the walls say */

  const foundOf = option => (whole ? option.held[chosen.chip] : option);
  function verdict() {
    const first = match === matches[0];
    if (whole) {
      const total = picture.colors.length, { carried } = match;
      if (!carried) return first ? 'None of your colors are quite here. This comes closest.' : 'None of your colors are quite in this one.';
      if (total === 1) return 'Your color is in this one.';
      if (carried === total) return `${total === 2 ? 'Both' : `All ${inWords(counts[total])}`} of your colors are in this one.`;
      return `${counts[carried]} of your ${inWords(counts[total])} colors ${carried === 1 ? 'is' : 'are'} in this one.`;
    }
    const { apart } = foundOf(match), years = today - match.painting.year;
    if (apart > .09) return first ? 'Nobody here painted quite that color. This comes closest.' : 'Some way from your color.';
    return apart > .035 && !first ? `A looser match, ${years} years apart.` : headline({ apart, years });
  }
  // The painting's own words for a color, where it is one of the four that have them.
  function paintName(lab, amount) {
    const { colors } = shelved.find(({ painting }) => painting === match.painting);
    const near = colors[closestColor(colors, lab)];
    const name = difference(near.lab, lab) <= .045 ? near.name : nameOf(lab);
    return name === near.name || amount >= .045 ? name : `A touch of ${inWords(name)}`;
  }

  /* The visitor's wall */

  const mine = () => find('.mine'), theirs = () => find('.theirs');
  function drawMine(live) {
    const { hex, lab, place, chip } = chosen;
    mine().style.cssText = wallStyle({ hex });
    dialog.style.setProperty('--mine', hex);
    find('.mine .wall-name').textContent = nameOf(lab);
    const code = find('.code input');
    if (!live || document.activeElement !== code) { code.value = hex; code.removeAttribute('aria-invalid'); }
    const point = find('.point');
    point.hidden = !place;
    if (place) {
      point.style.cssText = `left:${place[0] * 100}%;top:${place[1] * 100}%;--c:${hex}`;
    }
    for (const slider of dialog.querySelectorAll('[data-axis]')) {
      slider.value = place ? place[slider.dataset.axis === 'x' ? 0 : 1] * 100 : 50;
      slider.setAttribute('aria-valuetext', place ? `${nameOf(lab)}, ${hex}` : 'Outside this photo. Use the arrow keys to pick a color.');
    }
    dialog.querySelectorAll('.mine .chip').forEach((button, i) => button.setAttribute('aria-pressed', String(i === chip)));
    if (picture.kind === 'chart' && place) drawLevels();
  }
  // Beside the chart, the same hue from almost grey to as strong as a screen can show.
  function drawLevels() {
    const [x, y] = chosen.place, L = lightOf(y), hue = hueOf(x), most = strongest(L, hue);
    dialog.querySelectorAll('.mine .chip').forEach((button, i) => {
      const chroma = most * LEVELS[i][1];
      button.style.cssText = wallStyle({ hex: labToHex([L, chroma * Math.cos(hue), chroma * Math.sin(hue)]) });
    });
  }
  const notice = (text, wrong = false) => {
    const hint = find('.yours-hint');
    hint.textContent = text;
    hint.classList.toggle('is-wrong', wrong);
  };
  const hint = () => notice(isPhoto() ? 'Touch the photo anywhere to try another color.' : 'Touch the chart, or type a color you already know.');

  function hang(next) {
    const replacing = !!picture;
    release();
    if (replacing) {
      dialog.scrollTop = 0;
      find('#yours-title').focus({ preventScroll: true });
    }
    picture = next;
    whole = false;
    const art = find('.picker');
    picture.canvas.className = 'picture';
    picture.canvas.setAttribute('aria-hidden', 'true');
    art.querySelector('.picture')?.remove();
    art.prepend(picture.canvas);
    const hung = find('.mine .hung');
    hung.style.setProperty('--ratio', picture.canvas.width / picture.canvas.height);
    // Colors go beside an upright photo on every screen and below a very wide one, so
    // that each stays large enough to touch.
    hung.classList.toggle('is-upright', picture.canvas.height > picture.canvas.width);
    hung.classList.toggle('is-wide', picture.canvas.width > picture.canvas.height * 2.3);
    hung.hidden = false;
    const photo = isPhoto();
    dialog.classList.toggle('has-photo', photo);
    art.setAttribute('aria-label', photo ? 'Your photo' : 'Color chart');
    find('[data-axis=x]').setAttribute('aria-label', photo ? 'Move across the photo' : 'Hue');
    find('[data-axis=y]').setAttribute('aria-label', photo ? 'Move down the photo' : 'Light to dark');
    find('.chips').setAttribute('aria-label', photo ? 'Colors in your photo' : 'How strong the color is');
    find('.chips').innerHTML = (photo ? picture.colors.map(({ lab }) => [nameOf(lab), labToHex(lab)]) : LEVELS.map(([name]) => [name, '#808080']))
      .map(([name, hex], i) => `<li><button class="chip" type="button" data-chip="${i}" aria-pressed="false" style="${wallStyle({ hex })}"><span class="unseen">${escape(name)}</span></button></li>`).join('');
    find('.yours-photo').textContent = photo ? 'Choose another photo' : 'Choose a photo';
    find('.yours-chart').hidden = !photo;
    find('.yours-by').hidden = !photo || picture.colors.length < 2;
    find('[value=color]').checked = true;
    hint();
  }
  // Lets go of the picture on the wall and everything measured from it.
  function release() {
    motion++;
    clear();
    clearTimeout(resting);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (held) {
      const { art, id } = held;
      held = null;
      art.classList.remove('is-touched', 'by-hand');
      if (art.hasPointerCapture(id)) art.releasePointerCapture(id);
    }
    if (picture) picture.canvas.width = picture.canvas.height = 0;
    picture = chosen = match = null;
    matches = [];
  }

  /* The painting's wall */

  function drawTheirs(live) {
    const { painting } = match, { lab } = foundOf(match);
    const { points, colors } = shelved.find(entry => entry.painting === painting);
    const hex = labToHex(lab), wall = theirs();
    const amount = amountOf(points, lab);
    wall.style.cssText = wallStyle({ hex });
    if (wall.dataset.painting !== painting.id) {
      wall.dataset.painting = painting.id;
      wall.querySelector('.wall-body')?.remove();
      find('.yours-looking')?.remove();
      wall.insertAdjacentHTML('beforeend', `<div class="wall-body">
        <h3 class="wall-name"></h3>
        <div class="hung" style="--ratio:${painting.image.width / painting.image.height}">
          <div class="art">${pictureHTML(painting, { sizes: '(max-width: 760px) calc(100vw - 48px), 440px' })}</div>
          <ul class="chips" aria-label="Follow a color of ${escape(painting.title)}">${colors.map(color =>
    `<li><button class="chip" type="button" data-follow="${color.id}" style="${wallStyle(color)}"><span class="unseen">${escape(color.name)}</span></button></li>`).join('')}</ul>
        </div>
        <p class="wall-caption"><b>${escape(painting.title)}</b><br>${escape(painting.artist)}, ${painting.year}<br><span class="amount"></span></p>
      </div>`);
    }
    wall.querySelector('.wall-body').classList.toggle('is-new', !live);
    wall.querySelector('.wall-name').textContent = paintName(lab, amount);
    wall.querySelector('.amount').textContent = `${shareText(amount)}.`;
    // The route runs on a painting's four colors. When this is none of them, say that
    // the painting is what will be followed.
    const near = colors[closestColor(colors, lab)], shared = difference(near.lab, lab) <= .06 && difference(chosen.lab, lab) <= .09;
    wall.querySelectorAll('.chip').forEach(chip => chip.toggleAttribute('data-near', shared && chip.dataset.follow === near.id));
    const on = find('.follow');
    on.hidden = false;
    on.dataset.follow = near.id;
    on.querySelector('.follow-text').textContent = shared ? 'Follow this color' : 'Follow this painting';
    find('#yours-title').textContent = verdict();
  }

  // The photo's four colors above, and the paint nearest to each of them below.
  function drawMeeting() {
    const meet = find('.meet');
    meet.hidden = !whole;
    if (!whole) return;
    meet.innerHTML = `<ul aria-label="Your colors beside the painting’s">${picture.colors.map(({ lab }, i) => {
      const own = labToHex(lab), paint = labToHex(match.held[i].lab);
      return `<li${i === chosen.chip ? ' class="is-chosen"' : ''}><span style="${wallStyle({ hex: own })}">${escape(nameOf(lab))}</span><span style="${wallStyle({ hex: paint })}"><span class="unseen">beside ${escape(inWords(nameOf(match.held[i].lab)))} in the painting</span></span></li>`;
    }).join('')}</ul><p>Your colors above, the nearest paint below. Where the line disappears, they’re the same.</p>`;
  }

  function drawRail() {
    const rail = find('.yours-rail');
    rail.hidden = false;
    rail.querySelector('ol').innerHTML = matches.slice(0, RAIL).map((option, i) => {
      const { painting } = option;
      const { src } = document.getElementById(painting.id).querySelector('.strip img');
      return `<li><button type="button" data-hang="${i}" aria-pressed="${option === match}" style="${wallStyle({ hex: labToHex(foundOf(option).lab) })}"><img src="${src}" width="${painting.image.width}" height="${painting.image.height}" alt="" draggable="false"><span><b>${escape(painting.title)}</b>${escape(painting.artist)}, ${painting.year}</span></button></li>`;
    }).join('');
  }

  /* Choosing */

  const rank = () => { matches = whole ? picture.ranked ??= rankByPalette(shelved, picture.colors, picture.points) : rankByColor(shelved, chosen.lab); };
  // `live` is a finger still moving. The painting only changes for a clear reason, so
  // it doesn't flicker, and nothing is announced until the finger lifts.
  function take({ lab, hex = labToHex(lab), place = null, chip = -1 }, { live = false, keep = false } = {}) {
    motion++;
    clear();
    chosen = { lab, hex, place, chip };
    if (whole && chip < 0) {
      whole = false;
      find('[value=color]').checked = true;
    }
    dialog.classList.toggle('is-live', live);
    drawMine(live);
    if (!shelved) return;
    const before = match?.painting;
    rank();
    match = matches[0];
    const same = matches.find(({ painting }) => painting === before);
    if (same && (keep || (live && same.score - match.score < .012))) match = same;
    drawTheirs(live);
    if (live) return;
    drawMeeting();
    drawRail();
    settle();
  }
  function settle() {
    const { painting } = match;
    find('.only').disabled = false;
    // The collection can arrive after a photo has failed. Don't talk over the reason.
    const wrong = find('.yours-hint.is-wrong');
    say(`${wrong ? `${wrong.textContent} ` : ''}${nameOf(chosen.lab)}. ${verdict()} ${find('.theirs .wall-name').textContent}, ${painting.title}, ${painting.artist}, ${painting.year}. ${find('.amount').textContent}`);
    reveal();
  }
  function show(option) {
    match = option;
    motion++;
    clear();
    dialog.classList.remove('is-live');
    drawTheirs(false);
    drawMeeting();
    dialog.querySelectorAll('[data-hang]').forEach((button, i) => button.setAttribute('aria-pressed', String(matches[i] === match)));
    settle();
  }

  const takeChip = (i, options) => {
    const { lab } = picture.colors[i];
    take({ lab, chip: i, place: picture.colors[i].place ??= placeOf(picture, lab) }, options);
  };
  function takePlace(x, y, live) {
    const lab = colorAt(picture, x, y);
    if (lab) take({ lab, place: [x, y], chip: isPhoto() ? -1 : picture.level }, { live });
  }
  function takeCode(hex, live) {
    const lab = hexToLab(hex);
    if (picture.kind === 'chart') {
      const level = levelOf(lab);
      if (level !== picture.level) redraw(level);
      return take({ lab, hex, place: placeOnChart(lab), chip: level }, { live });
    }
    // Point at it when it is somewhere in the photo.
    const place = placeOf(picture, lab), there = colorAt(picture, ...place);
    take({ lab, hex, place: there && difference(there, lab) < .08 ? place : null }, { live });
  }
  function redraw(level) {
    const { canvas } = picture;
    const next = chart(level);
    canvas.getContext('2d').drawImage(next.canvas, 0, 0);
    next.canvas.width = next.canvas.height = 0;
    Object.assign(picture, { labs: next.labs, level });
  }

  /* One color at a time, as on the pair */

  function clear() {
    for (const { canvas } of sheets) {
      canvas.remove();
      canvas.width = canvas.height = 0;
    }
    sheets = [];
  }
  async function reveal() {
    const token = ++motion;
    clear();
    if (!isolated && reducedMotion.matches) return;
    const holds = () => token === motion;
    const found = foundOf(match), art = find('.theirs .art');
    let paint;
    try { paint = await sample(match.painting); } catch { return; }
    if (!holds() || !art.isConnected) return;
    sheets = [sheetOver(picture, chosen), sheetOver(paint, { lab: found.lab, hex: labToHex(found.lab) })];
    find('.picture').after(sheets[0].canvas);
    art.append(sheets[1].canvas);
    const settings = { duration: reducedMotion.matches ? 0 : 900, holds };
    if (!isolated) await wait(350);
    if (!holds()) return;
    await drain(sheets, 1, settings);
    if (isolated || !holds()) return;
    await wait(1100);
    if (!holds()) return;
    await drain(sheets, 0, settings);
    if (holds()) clear();
  }
  async function isolate() {
    isolated = !isolated;
    find('.only').setAttribute('aria-pressed', String(isolated));
    if (!sheets.length) return isolated && reveal();
    const token = ++motion;
    const holds = () => token === motion;
    await drain(sheets, isolated ? 1 : 0, { duration: reducedMotion.matches ? 0 : 900, holds });
    if (!isolated && holds()) clear();
  }

  /* Opening and closing */

  const failed = error => (error instanceof Problem ? error.message : problems.broken);
  let fetching = false, returning = false;
  function markOpen() {
    if (!history.state?.yours) history.pushState({ ...history.state, yours: true }, '');
  }
  function enter() {
    if (dialog.open) return;
    // The close event is queued. A replacement can arrive before it does.
    if (dialog.childNodes.length) reset();
    isolated = false;
    dialog.innerHTML = layout();
    dialog.classList.remove('has-photo', 'is-live');
    dialog.style.removeProperty('--mine');
    dialog.showModal();
    dialog.scrollTop = 0;
    // Going back, or swiping back on a phone, leaves here before it leaves the route.
    // The entry says that something was open and nothing about what.
    if (!returning) markOpen();
    find('#yours-title').focus({ preventScroll: true });
    if (!shelved && !fetching) {
      fetching = true;
      collection(paintings, swatches).then(all => {
        fetching = false;
        shelved = all;
        if (chosen && dialog.open) take(chosen, { keep: true });
      });
    }
  }
  function pick(hex = START) {
    enter();
    loading++;
    dialog.removeAttribute('aria-busy');
    const lab = hexToLab(hex), level = levelOf(lab);
    hang({ ...chart(level), kind: 'chart', level });
    take({ lab, hex, place: placeOnChart(lab), chip: level });
  }
  async function bring(file) {
    enter();
    const job = ++loading;
    dialog.setAttribute('aria-busy', 'true');
    notice('Hanging your photo…');
    let canvas, error;
    try {
      canvas = await read(file);
      if (job === loading) {
        const { width, height } = canvas;
        const measured = pixels(canvas, width, height, Math.min(1, MEASURE / Math.max(width, height)));
        const points = tally(measured, { focus: .6 });
        const colors = palette(points);
        if (!colors.length) throw new Problem('empty');
        hang({ ...measured, canvas, points, colors, kind: 'photo' });
        canvas = null;
        takeChip(colors.indexOf(signature(colors)));
      }
    } catch (reason) { error = reason; }
    if (canvas) canvas.width = canvas.height = 0;
    if (job !== loading) return;
    dialog.removeAttribute('aria-busy');
    if (!error) return;
    // Whatever was on the wall stays there. With nothing there yet, the chart steps in.
    if (!picture) pick();
    notice(failed(error), true);
    say(failed(error));
  }
  function leave() { dialog.close(); }
  function reset() {
    loading++;
    release();
    picker.value = '';
    dialog.replaceChildren();
    dialog.removeAttribute('aria-busy');
  }
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    reset();
    if (history.state?.yours && !returning) {
      returning = true;
      history.back();
    }
  });
  addEventListener('popstate', event => {
    if (returning) {
      returning = false;
      if (dialog.open) markOpen();
    } else if (dialog.open && !event.state?.yours) dialog.close();
  });
  async function go(id) {
    const back = history.state?.yours && new Promise(resolve => addEventListener('popstate', resolve, { once: true }));
    leave();
    await back;
    if (!dialog.open) follow(id);
  }

  /* Hands and keys */

  picker.addEventListener('change', () => {
    const [file] = picker.files;
    // The browser would otherwise keep the choice, and ignore the same photo twice.
    if (file) bring(file);
    picker.value = '';
  });
  door.querySelector('.bring-photo').addEventListener('click', () => picker.click());
  door.querySelector('.bring-color').addEventListener('click', () => pick());

  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { chip, hang: at, follow: to } = button.dataset;
    if (button.matches('.yours-close')) leave();
    else if (button.matches('.yours-photo')) picker.click();
    else if (button.matches('.yours-chart')) pick(chosen?.hex);
    else if (button.matches('.only')) isolate();
    else if (to) {
      // The page listens for its own walls too. This one is spoken for.
      event.preventDefault();
      go(to);
    } else if (at) {
      show(matches[at]);
      const box = theirs().getBoundingClientRect();
      if (box.top < 0 || box.top > innerHeight / 2) theirs().scrollIntoView({ block: 'start', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    } else if (chip) {
      if (isPhoto()) return takeChip(+chip, { keep: whole });
      redraw(+chip);
      takePlace(...chosen.place, false);
    }
  });
  dialog.addEventListener('change', event => {
    if (event.target.name === 'yours-by') {
      whole = event.target.value === 'whole';
      // A color touched somewhere else is not one of the four, so begin with the nearest.
      const chip = chosen.chip >= 0 || !whole ? chosen.chip
        : picture.colors.reduce((best, { lab }, i) => (difference(lab, chosen.lab) < difference(picture.colors[best].lab, chosen.lab) ? i : best), 0);
      if (chip >= 0) takeChip(chip); else take(chosen);
    } else if (event.target.matches('.code input')) {
      const hex = readColor(event.target.value) ?? cssColor(event.target.value);
      if (!hex) {
        event.target.setAttribute('aria-invalid', 'true');
        notice('Try a code like #9dac8c, or a name like sage.', true);
        return say('Try a code like #9dac8c, or a name like sage.');
      }
      hint();
      takeCode(hex);
    }
  });
  dialog.addEventListener('keydown', event => {
    if (event.target.matches('.code input') && event.key === 'Enter' && !event.isComposing) { event.target.blur(); event.target.focus(); }
    const { axis } = event.target.dataset;
    if (axis && !event.metaKey && !event.ctrlKey && !event.altKey && ['PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      find('.picker').classList.remove('by-hand');
      const next = [...place()], index = axis === 'x' ? 0 : 1;
      const delta = event.key === 'PageUp' ? -.1 : .1;
      next[index] = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : between(0, next[index] + delta, 1);
      return nudge(...next);
    }
    // Both handles take all four arrows, so one Tab stop is enough to go anywhere.
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!by || !event.target.dataset.axis || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    find('.picker').classList.remove('by-hand');
    const size = event.shiftKey ? .1 : .01;
    nudge(between(0, place()[0] + by[0] * size, 1), between(0, place()[1] + by[1] * size, 1));
  });
  // The gestures of a screen reader arrive as input.
  dialog.addEventListener('input', event => {
    const { axis } = event.target.dataset;
    if (axis) nudge(axis === 'x' ? event.target.value / 100 : place()[0], axis === 'y' ? event.target.value / 100 : place()[1]);
    else if (event.target.matches('.code input') && /^#[0-9a-f]{6}$/i.test(event.target.value.trim())) takeCode(readColor(event.target.value), true);
  });
  const place = () => chosen.place ?? [.5, .5];
  let resting;
  function nudge(x, y) {
    clearTimeout(resting);
    takePlace(x, y, true);
    const { lab } = chosen;
    resting = setTimeout(() => { if (chosen?.lab === lab) take(chosen, { keep: true }); }, 450);
  }

  let held = null, frame;
  const at = ({ clientX, clientY }) => {
    const box = find('.picture').getBoundingClientRect();
    return [between(0, (clientX - box.left) / box.width, 1), between(0, (clientY - box.top) / box.height, 1)];
  };
  dialog.addEventListener('focusout', event => { if (event.target.dataset.axis) find('.picker')?.classList.remove('by-hand'); });
  dialog.addEventListener('pointerdown', event => {
    const art = event.target.closest('.picker');
    if (!art || !picture || event.button || held) return;
    event.preventDefault();
    clearTimeout(resting);
    held = { id: event.pointerId, art, to: at(event) };
    art.setPointerCapture(event.pointerId);
    art.classList.toggle('is-touched', event.pointerType !== 'mouse');
    art.classList.add('by-hand');
    takePlace(...held.to, true);
    find('[data-axis=x]').focus({ preventScroll: true });
  });
  dialog.addEventListener('pointermove', event => {
    if (event.pointerId !== held?.id) return;
    held.to = at(event);
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      if (held && picture) takePlace(...held.to, true);
    });
  });
  dialog.addEventListener('lostpointercapture', event => {
    if (event.pointerId !== held?.id) return;
    const { art, to } = held;
    held = null;
    art.classList.remove('is-touched');
    if (picture) takePlace(...to, false);
  });

  // A photo can also be dropped anywhere on the page, or pasted.
  const root = document.documentElement;
  const busy = () => document.querySelector('dialog[open]:not(.yours)');
  let within = false, depth = 0;
  const brings = event => !within && !busy() && event.dataTransfer?.types.includes('Files');
  const settleDrop = () => { depth = 0; root.classList.remove('atlas-dropping'); };
  document.addEventListener('dragstart', () => { within = true; });
  document.addEventListener('dragend', () => { within = false; settleDrop(); });
  addEventListener('blur', settleDrop);
  addEventListener('keydown', event => { if (event.key === 'Escape') settleDrop(); });
  document.addEventListener('dragenter', event => { if (brings(event)) { depth++; root.classList.add('atlas-dropping'); } });
  document.addEventListener('dragleave', event => { if (!event.relatedTarget || (brings(event) && --depth <= 0)) settleDrop(); });
  document.addEventListener('dragover', event => {
    if (!brings(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('drop', event => {
    if (!brings(event)) return;
    event.preventDefault();
    settleDrop();
    const [file] = event.dataTransfer.files;
    if (file) bring(file);
  });
  document.addEventListener('paste', event => {
    if (busy()) return;
    const file = [...event.clipboardData?.files ?? []].find(({ type }) => type.startsWith('image/'));
    if (file) { event.preventDefault(); return bring(file); }
    if (!dialog.open || !picture || event.target.closest?.('input, textarea')) return;
    const hex = readColor(event.clipboardData.getData('text/plain'));
    if (hex) { event.preventDefault(); takeCode(hex); }
  });

  door.hidden = false;
}
