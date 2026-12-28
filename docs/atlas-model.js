// The color rules behind atlas.html. Tools/Atlas/build.mjs writes the page with
// this file and atlas.js runs it in the browser, so both follow the same path.

// Two colors closer than NEAR are hard to tell apart side by side. The page then
// prefers the painting furthest away in time over the smallest difference.
export const NEAR = 0.03;
// Tools/Art/pigments.py weights hue over lightness by the same amount.
export const CHROMA_WEIGHT = 2;
// Pixels fade out between these distances when a painting shows one color.
export const INNER = 0.055;
export const OUTER = 0.095;
// Tools/Art/pigments.py trims the same margin, where scans show frame and panel.
const MARGIN = 0.015;

const linear = Float64Array.from({ length: 256 }, (_, value) => {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

export function rgbToLab(red, green, blue) {
  const r = linear[red], g = linear[green], b = linear[blue];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ];
}

export const hexToRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const hexToLab = hex => rgbToLab(...hexToRgb(hex));
export const difference = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
}
export function contrast(a, b) {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}
// The site's ink or paper, whichever reads best on a color. Some mid-tones need
// true black or white to stay above 4.5:1.
export function inkOn(hex) {
  const best = options => options.slice().sort((a, b) => contrast(b, hex) - contrast(a, hex))[0];
  const ink = best(['#131311', '#f6f5ef']);
  return contrast(ink, hex) >= 4.5 ? ink : best(['#000000', '#ffffff']);
}

export function indexSwatches(paintings) {
  const swatches = new Map();
  for (const painting of paintings) {
    painting.colors.forEach((color, i) => {
      const id = `${painting.id}-${i + 1}`;
      swatches.set(id, { ...color, id, number: i + 1, painting, lab: hexToLab(color.hex) });
    });
  }
  return swatches;
}

// Where a color leads. `seen` holds the ids of paintings already on the route.
export function findMatch(swatches, from, seen = new Set()) {
  let nearest, furthest;
  for (const to of swatches.values()) {
    if (to.painting === from.painting || seen.has(to.painting.id)) continue;
    const step = { from, to, apart: difference(from.lab, to.lab), years: Math.abs(to.painting.year - from.painting.year) };
    if (!nearest || step.apart < nearest.apart) nearest = step;
    if (step.apart <= NEAR && (!furthest || step.years > furthest.years
      || (step.years === furthest.years && step.apart < furthest.apart))) furthest = step;
  }
  return furthest ?? nearest ?? null;
}

export function headline({ apart, years, left }) {
  const match = apart <= 0.015 ? 'Almost the same color' : apart <= 0.035 ? 'A close match' : left ? 'The nearest one left' : 'The nearest match';
  const gap = years === 0 ? 'painted the same year' : years === 1 ? 'one year apart' : `${years} years apart`;
  return `${match}, ${gap}.`;
}

// `route` lists the swatches followed so far; the last one hangs on the first wall.
export const seenOn = (swatches, route) => new Set(route.map(id => swatches.get(id).painting.id));
export function stepOn(swatches, route) {
  const from = swatches.get(route.at(-1));
  const step = findMatch(swatches, from, seenOn(swatches, route));
  // Say so when a closer painting has already been seen.
  return step && { ...step, left: findMatch(swatches, from).apart < step.apart };
}

// Which of a painting's four colors a pixel belongs to.
export function closestColor(colors, lab) {
  let best = 0, least = Infinity;
  colors.forEach((color, i) => {
    const d = Math.hypot(color.lab[0] - lab[0], (color.lab[1] - lab[1]) * CHROMA_WEIGHT, (color.lab[2] - lab[2]) * CHROMA_WEIGHT);
    if (d < least) [best, least] = [i, d];
  });
  return best;
}

// How far each pixel is from a color. `labs` is a flat list of L, a, b.
export function distanceMap(labs, target) {
  const map = new Float32Array(labs.length / 3);
  for (let i = 0, p = 0; i < map.length; i++, p += 3) {
    const l = labs[p] - target[0];
    const a = (labs[p + 1] - target[1]) * CHROMA_WEIGHT;
    const b = (labs[p + 2] - target[2]) * CHROMA_WEIGHT;
    map[i] = Math.sqrt(l * l + a * a + b * b);
  }
  return map;
}
// Thin pencil lines never reach their full color in a small image, so the edge
// moves out until at least 2% of the painting stays visible.
export function edgeOf(map) {
  // Distances are nonnegative Float32 values. Their unsigned bit patterns
  // sort in numeric order. Select just the 2nd percentile, 11 bits at a
  // time, without copying or rearranging the map needed for every frame.
  const bits = new Uint32Array(map.buffer, map.byteOffset, map.length);
  const bins = new Uint32Array(2048);
  let count = 0, inside = 0;
  for (let i = 0; i < map.length; i++) {
    if (!Number.isFinite(map[i])) continue; // transparent cutout
    count++;
    if (map[i] <= OUTER) inside++;
    else bins[bits[i] >>> 22]++;
  }
  let rank = Math.floor(count / 50) - inside;
  if (!count || rank < 0) return OUTER;
  function select() {
    let i = 0;
    while (rank >= bins[i]) rank -= bins[i++];
    return i;
  }
  let prefix = select();
  for (const shift of [11, 0]) {
    bins.fill(0);
    for (let i = 0; i < bits.length; i++) {
      const word = bits[i];
      if ((word >>> (shift + 11)) === prefix && map[i] > OUTER) bins[(word >>> shift) & 2047]++;
    }
    prefix = (prefix << 11) | select();
  }
  return new Float32Array(Uint32Array.of(prefix).buffer)[0];
}
// 0 leaves the painting alone, 1 covers a pixel. `edge` closes in from the
// furthest pixel to `edgeOf(map)` while the painting drains.
export function cover(distance, edge) {
  if (!Number.isFinite(distance)) return 1;
  const inner = edge * INNER / OUTER;
  const t = Math.min(1, Math.max(0, (distance - inner) / (edge - inner)));
  return t * t * (3 - 2 * t);
}

// Place a crop so that a point of interest sits as near the middle as the
// painting's edges allow. Percentages of a window with the given shape. This is
// CloseLook.transform from the app, limited to what a web image can show sharply.
export function closeLook({ x, y, zoom }, { width, height }, shape = 16 / 9, sharpAt = 620) {
  const fill = Math.max(1, (width / height) / shape);
  const scale = Math.min(zoom, Math.max(1, width / sharpAt / fill));
  const w = fill * scale, h = fill * scale * shape / (width / height);
  const shift = (focus, size) => {
    const spare = Math.min(MARGIN * size, (size - 1) / 2);
    return Math.min(-spare, Math.max(1 - size + spare, 0.5 - focus * size));
  };
  const left = shift(x, w), top = shift(y, h);
  return {
    width: w, left, top,
    // The same crop, as fractions of the painting.
    box: { left: -left / w, top: -top / h, width: 1 / w, height: 1 / h }
  };
}

const words = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
export const spell = n => words[n] ?? (n < 30 ? `Twenty${n % 10 ? `-${words[n % 10].toLowerCase()}` : ''}` : String(n));
export const escape = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const paint = hex => `--c:${hex};--on:${inkOn(hex)}`;

export function pictureHTML(painting, { lazy = false, sizes } = {}) {
  const { src, srcset, width, height } = painting.image;
  return `<img src="${src}"${srcset ? ` srcset="${srcset}" sizes="${sizes}"` : ''} width="${width}" height="${height}"`
    + `${lazy ? ' loading="lazy"' : ''} alt="${escape(painting.alt)}">`;
}

// One wall of the pair: a color, and the painting it came from.
export function wallHTML(swatch, link) {
  const { painting } = swatch;
  const chips = painting.colors.map((color, i) => {
    const id = `${painting.id}-${i + 1}`;
    const current = i + 1 === swatch.number;
    return `<li><a class="chip" href="#${link(id)}" data-swatch="${id}" style="${paint(color.hex)}"${current ? ' aria-current="true"' : ''}>`
      + `<span class="unseen">${escape(color.name)}</span></a></li>`;
  }).join('');
  return `<div class="wall-paint"></div>
<div class="wall-body">
  <h3 class="wall-name">${escape(swatch.name)}</h3>
  <div class="hung">
    <div class="art" data-painting="${painting.id}">${pictureHTML(painting, { sizes: '(max-width: 760px) calc(100vw - 48px), 440px' })}</div>
    <ul class="chips" aria-label="Colors in ${escape(painting.title)}">${chips}</ul>
  </div>
  <p class="wall-caption"><a href="#${painting.id}">${escape(painting.title)}</a><br>${escape(painting.artist)}, ${painting.year}</p>
</div>`;
}
export const wallStyle = swatch => paint(swatch.hex);
