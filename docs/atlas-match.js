// The rules behind "Start with a color of yours". Everything here is arithmetic on
// bytes and pixels the page already holds, so the tests run it without a browser.
import { CHROMA_WEIGHT, difference, hexToRgb, INNER, OUTER, rgbToLab } from './atlas-model.js?v=3';

// Paint has to cover this much of a painting before the page says it is there. That
// is the red coat of Cuyp's rider, but not a stray pixel.
export const PRESENT = 0.004;
// Half covered when a painting drains to one color, so a share counts what stays.
const VISIBLE = (INNER + OUTER) / 2;
// A color this close in plain OKLab can stand for the other one in a room.
export const CARRIED = 0.05;

const between = (low, value, high) => Math.min(high, Math.max(low, value));
// The distance the atlas already uses for pixels: hue counts twice as much as light.
const gap = (a, b) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * CHROMA_WEIGHT, (a[2] - b[2]) * CHROMA_WEIGHT);

/* Colors */

const linearRGB = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
};
const shows = lab => linearRGB(lab).every(v => v > -0.0005 && v < 1.0005);
// The nearest color a screen can show, keeping the lightness and the hue.
export function labToRgb([L, a, b]) {
  L = between(0, L, 1);
  let keep = 1;
  if (!shows([L, a, b])) {
    let high = 1;
    keep = 0;
    for (let i = 0; i < 14; i++) {
      const middle = (keep + high) / 2;
      if (shows([L, a * middle, b * middle])) keep = middle; else high = middle;
    }
  }
  return linearRGB([L, a * keep, b * keep]).map(v => {
    const c = between(0, v, 1);
    return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  });
}
// How vivid a color of this lightness and hue can be before a screen runs out.
export function strongest(L, hue) {
  const a = Math.cos(hue), b = Math.sin(hue);
  let low = 0, high = 0.4;
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2;
    if (shows([L, a * middle, b * middle])) low = middle; else high = middle;
  }
  return low;
}
export const rgbToHex = rgb => `#${rgb.map(v => v.toString(16).padStart(2, '0')).join('')}`;
export const labToHex = lab => rgbToHex(labToRgb(lab));

// Everyday names. They label what a visitor brings and can be typed instead of a code.
const NAMES = `Black 0e0e0f|Charcoal 36393c|Slate 5a6670|Grey 808080|Stone a39e93|Silver c3c6c8|Pale grey dcdcda|White fbfbf9|Ivory f6f1e1|Cream f4e8cb|Linen e6dccb|Beige d9c8ab|Sand d3b88d|Mushroom b3a496|Taupe 8b7d6f|Umber 5a4632|Espresso 32241c|Chocolate 5c3a26|Walnut 755237|Tan c19a6b|Camel b5894f|Khaki a89c6c|Bronze 7a5c2b
Brick 9c4030|Rust a8482a|Terracotta c5694a|Copper b0714a|Crimson a81c34|Scarlet d42a1e|Wine 5e1f2d|Mahogany 4a1d18|Coral ef7b62|Salmon f0a08a|Peach f6c6a4|Apricot f2aa6c|Blush ecc9c0|Clay c9a08c|Dusty rose bd8a8a|Rose d8647f|Pink f19fb8|Pale pink f7d8dd|Hot pink ea2e86|Magenta c2187a|Raspberry a8224f|Plum 5c2a4d|Mauve a9809b|Aubergine 35192f
Violet 6c3fa8|Purple 8b2fb0|Electric violet 9a2cff|Fuchsia e51fe0|Orchid cf6fce|Lavender b3a4dc|Lilac cfb6da|Pale lilac e4dcef|Amethyst 9469bd|Heather 8d7b9e|Indigo 35307c|Dusk 4c4663
Navy 1b2a4a|Midnight 0f1828|Ultramarine 2c2fa6|Cobalt 1f4fb0|Blue 2b6bd8|Electric blue 4b35ff|Azure 2a95e8|Cornflower 6f95dd|Sky blue 8fc1e8|Powder blue bcd3e2|Pale blue dbe8f0|Denim 466a92|Steel blue 6485a0|Dusty blue 90a5b8|Prussian blue 12395a|Periwinkle 9aa6e6
Teal 1f7a7a|Deep teal 114a4f|Petrol 24586a|Turquoise 35b9b5|Cyan 14c4dc|Aqua 86d8d6|Duck egg c3dad3|Sea green 3c9b7c|Mint b2e2c8|Eucalyptus 7c9a8b|Deep green 12372a
Forest green 24472a|Emerald 12915a|Green 3a9a3c|Bright green 45dc4a|Leaf green 6a9c3f|Fern 527e4a|Moss 727a3b|Olive 66652c|Dark olive 3b3b1e|Sage 9dac8c|Pale sage cdd6c3|Pistachio c3d99a|Lime a9d12f|Chartreuse d2da3c
Mustard cb9c28|Ochre b9822f|Honey dfa94c|Gold d6ae4e|Straw dcc789|Yellow f3d22e|Lemon f7ea6c|Butter f6e5a5|Amber eb9c18|Orange ee7d1c|Tangerine f7923c|Burnt orange c65a16`
  .split(/[|\n]/).map(entry => ({ name: entry.slice(0, -7), hex: `#${entry.slice(-6)}`, lab: rgbToLab(...hexToRgb(`#${entry.slice(-6)}`)) }));
export const colorNames = NAMES.map(({ name, hex }) => ({ name, hex }));
export const nameOf = lab => NAMES.reduce((best, entry) => (gap(entry.lab, lab) < gap(best.lab, lab) ? entry : best)).name;

// `#6b7f5a`, `6b7f5a`, `#abc`, `107, 127, 90` or one of the names above.
export function readColor(text) {
  const value = String(text).slice(0, 80).trim().toLowerCase();
  const code = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value)?.[1];
  if (code) return `#${code.length === 3 ? [...code].map(c => c + c).join('') : code}`;
  const parts = /^(?:rgb\()?\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)?$/.exec(value)?.slice(1).map(Number);
  if (parts) return parts.every(v => v < 256) ? rgbToHex(parts) : null;
  const plain = value.replace(/gray/g, 'grey').replace(/[\s_-]+/g, ' ');
  return NAMES.find(({ name }) => name.toLowerCase() === plain)?.hex ?? null;
}

/* Paint */

// A picture as weighted points: L, a, b and the share of the picture near them.
// `margin` leaves out the edges, where scans show frame and panel. `focus` counts the
// middle for more, because that is where people put what they are photographing.
export function tally({ labs, width, height }, { margin = 0, focus = 0 } = {}) {
  const cells = new Map();
  const mx = Math.round(width * margin), my = Math.round(height * margin);
  let total = 0;
  for (let y = my; y < height - my; y++) {
    for (let x = mx; x < width - mx; x++) {
      const p = (y * width + x) * 3;
      const L = labs[p], a = labs[p + 1], b = labs[p + 2];
      // Transparent pixels are stored as NaN and belong to nothing.
      if (!(L >= 0)) continue;
      const key = Math.round(L * 50) << 14 | Math.round((a + .5) * 80) << 7 | Math.round((b + .5) * 80);
      let cell = cells.get(key);
      if (!cell) cells.set(key, cell = [0, 0, 0, 0]);
      const u = (x + .5) / width * 2 - 1, v = (y + .5) / height * 2 - 1;
      const weight = 1 - focus * Math.min(1, (u * u + v * v) / 2);
      cell[0] += L * weight; cell[1] += a * weight; cell[2] += b * weight; cell[3] += weight;
      total += weight;
    }
  }
  const points = new Float32Array(cells.size * 4);
  let at = 0;
  for (const [L, a, b, n] of cells.values()) {
    points.set([L / n, a / n, b / n, n / total], at);
    at += 4;
  }
  return points;
}

// What a picture has to say to one color: the closest paint that covers at least
// `least` of it, how far away that is, and how much of the picture is like it.
const STEP = 0.008, STEPS = 256;
const ladder = new Float64Array(STEPS);
export function answer(points, lab, least = PRESENT) {
  const [L, a, b] = lab;
  const from = (i, L, a, b) => {
    const l = points[i] - L, u = (points[i + 1] - a) * CHROMA_WEIGHT, v = (points[i + 2] - b) * CHROMA_WEIGHT;
    return Math.sqrt(l * l + u * u + v * v);
  };
  ladder.fill(0);
  let share = 0;
  for (let i = 0; i < points.length; i += 4) {
    const d = from(i, L, a, b);
    ladder[Math.min(STEPS - 1, d / STEP | 0)] += points[i + 3];
    if (d < VISIBLE) share += points[i + 3];
  }
  let reach = 0, held = 0, away = 0;
  for (; reach < STEPS && held < least; reach++) {
    const take = Math.min(ladder[reach], least - held);
    away += take * (reach + .5) * STEP;
    held += take;
  }
  away /= held || 1;
  // Within that reach, settle on one patch of paint. An average of everything could
  // land between two colors and claim one that nobody painted.
  const near = Math.max(0.02, reach * STEP);
  let best = 0, most = -1;
  for (let i = 0; i < points.length; i += 4) {
    const d = from(i, L, a, b);
    // A fleck that ran out before there was enough paint to see must
    // not stand in for a much more distant, common color. At least one
    // point falls in the final bin. Keep its immediate neighbors too.
    if (d > near || d + 0.024 < near) continue;
    const weight = points[i + 3] * (1.1 - d / near) ** 3;
    if (weight > most) [best, most] = [i, weight];
  }
  const [bL, ba, bb] = points.subarray(best, best + 3);
  const found = [0, 0, 0];
  let sum = 0;
  for (let i = 0; i < points.length; i += 4) {
    if (from(i, bL, ba, bb) > 0.024) continue;
    for (let k = 0; k < 3; k++) found[k] += points[i + k] * points[i + 3];
    sum += points[i + 3];
  }
  const color = found.map(v => v / sum);
  // A headline about similarity requires both the displayed patch and
  // enough nearby paint. Convert the weighted distance conservatively.
  const apart = Math.max(difference(color, lab), away / CHROMA_WEIGHT);
  return { lab: color, apart, away, share };
}
// How much of a picture stays when it drains to a color.
export function amountOf(points, lab) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 4) if (gap([points[i], points[i + 1], points[i + 2]], lab) < VISIBLE) sum += points[i + 3];
  return sum;
}

// Closeness decides. Among paintings about as close, the one with more of the color
// goes first, because that is the one you would see it in from across a room.
const PLENTY = 0.2, PRESENCE = 0.03;
const reluctance = ({ away, share }) => away + PRESENCE * (1 - Math.sqrt(Math.min(1, share / PLENTY)));

// `shelf` lists { painting, points } for the collection.
export function rankByColor(shelf, lab) {
  return shelf.map(({ painting, points }) => ({ painting, ...answer(points, lab) }))
    .map(match => ({ ...match, score: reluctance(match) }))
    .sort((a, b) => a.score - b.score);
}

// For a whole photo, ask both ways. Does the painting hold each of the photo's
// colors? And would anything in the painting look foreign in the photo?
export function rankByPalette(shelf, palette, points) {
  const weights = palette.map(({ share }) => Math.sqrt(share) + 0.2);
  const all = weights.reduce((sum, w) => sum + w, 0);
  return shelf.map(({ painting, points: paint, pigments }) => {
    const held = palette.map(({ lab }) => answer(paint, lab));
    const missing = held.reduce((sum, match, i) => sum + reluctance(match) * weights[i], 0) / all;
    const foreign = pigments.reduce((sum, { lab, share }) => sum + answer(points, lab).away * share, 0);
    return { painting, held, carried: held.filter(({ apart }) => apart <= CARRIED).length, score: missing * .6 + foreign * .4 };
  }).sort((a, b) => a.score - b.score);
}

// Four colors that tell a photo apart, darkest first, the way each painting has four.
// Small, vivid things count for more than their size: a cushion, a flower, a thread.
export function palette(points, count = 4) {
  const size = points.length / 4;
  if (!size) return [];
  const point = i => [points[i * 4], points[i * 4 + 1], points[i * 4 + 2]];
  const weight = i => points[i * 4 + 3];
  let first = 0;
  for (let i = 1; i < size; i++) if (weight(i) > weight(first)) first = i;
  const centers = [point(first)];
  const least = Float64Array.from({ length: size }, (_, i) => gap(point(i), centers[0]));
  while (centers.length < Math.min(18, size)) {
    let next = -1, furthest = 0.02;
    for (let i = 0; i < size; i++) {
      const score = least[i] * weight(i) ** 0.125;
      if (score > furthest) [next, furthest] = [i, score];
    }
    if (next < 0) break;
    centers.push(point(next));
    for (let i = 0; i < size; i++) least[i] = Math.min(least[i], gap(point(i), centers.at(-1)));
  }
  let clusters;
  for (let round = 0; round < 12; round++) {
    clusters = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < size; i++) {
      let best = 0, near = Infinity;
      for (let k = 0; k < centers.length; k++) {
        const L = points[i * 4] - centers[k][0], a = (points[i * 4 + 1] - centers[k][1]) * CHROMA_WEIGHT, b = (points[i * 4 + 2] - centers[k][2]) * CHROMA_WEIGHT;
        const d = L * L + a * a + b * b;
        if (d < near) [best, near] = [k, d];
      }
      const w = weight(i), cluster = clusters[best];
      cluster[0] += points[i * 4] * w; cluster[1] += points[i * 4 + 1] * w; cluster[2] += points[i * 4 + 2] * w; cluster[3] += w;
    }
    clusters.forEach(([L, a, b, w], k) => { if (w) centers[k] = [L / w, a / w, b / w]; });
  }
  const options = clusters.map(([L, a, b, share]) => ({ lab: [L / share, a / share, b / share], share })).filter(({ share }) => share > 0);
  const chroma = ({ lab }) => Math.hypot(lab[1], lab[2]);
  options.sort((a, b) => b.share - a.share);
  const chosen = [options.shift()];
  while (chosen.length < count && options.length) {
    const score = option => {
      const apart = Math.min(...chosen.map(other => gap(other.lab, option.lab)));
      // A handful of stray pixels is noise, not a color.
      const real = Math.min(1, option.share / 0.004);
      return apart * (0.12 + chroma(option)) * Math.min(option.share, 0.1) ** 0.3 * real;
    };
    options.sort((a, b) => score(b) - score(a));
    const next = options.shift();
    // A plain cloth has one or two colors. Shades of the same one are not more.
    if (Math.min(...chosen.map(other => gap(other.lab, next.lab))) >= 0.085 && next.share > 0.0008) chosen.push(next);
  }
  return chosen.sort((a, b) => a.lab[0] - b.lab[0]);
}
// The one to begin with: vivid, not a speck, and unlike what surrounds it. That is the
// flower and not its leaves, or the cloth itself when it covers nearly everything.
export function signature(colors) {
  const all = colors.reduce((sum, { share }) => sum + share, 0);
  const middle = [0, 1, 2].map(k => colors.reduce((sum, { lab, share }) => sum + lab[k] * share, 0) / all);
  const chroma = ({ lab }) => Math.hypot(lab[1], lab[2]);
  // Only in hue. A dark floor is unlike a pale wall, but nobody photographs a floor.
  const unlike = ({ lab }) => CHROMA_WEIGHT * Math.hypot(lab[1] - middle[1], lab[2] - middle[2]);
  const score = color => (chroma(color) + 0.02) * Math.min(color.share, 0.2) ** 0.35 * (0.1 + unlike(color));
  const best = colors.reduce((a, b) => (score(b) > score(a) ? b : a));
  const most = colors.reduce((a, b) => (b.share > a.share ? b : a));
  // A cream stripe is no more telling than the cloth it runs through.
  return most.share / all > 0.7 && chroma(best) < 0.05 ? most : best;
}

// The color under a fingertip. The half of a small disc that agrees best is averaged,
// so weave, grain and a stray highlight don't decide it.
export function colorAt({ labs, width, height }, x, y, radius = Math.max(1.5, Math.max(width, height) * 0.012)) {
  const cx = between(0, Math.floor(x * width), width - 1), cy = between(0, Math.floor(y * height), height - 1);
  const found = [];
  const reach = Math.ceil(radius);
  for (let v = Math.max(0, cy - reach); v <= Math.min(height - 1, cy + reach); v++) {
    for (let u = Math.max(0, cx - reach); u <= Math.min(width - 1, cx + reach); u++) {
      const p = (v * width + u) * 3;
      if (Math.hypot(u - cx, v - cy) <= radius && labs[p] >= 0) found.push([labs[p], labs[p + 1], labs[p + 2]]);
    }
  }
  if (!found.length) return null;
  const mean = list => [0, 1, 2].map(k => list.reduce((sum, lab) => sum + lab[k], 0) / list.length);
  const rough = mean(found);
  return mean(found.sort((a, b) => gap(a, rough) - gap(b, rough)).slice(0, Math.ceil(found.length / 2)));
}

// Where to put the marker for a color: the patch, not the pixel, that is most like it.
export function placeOf(picture, lab) {
  const { labs, width, height } = picture;
  const across = Math.min(32, width), down = Math.min(32, height);
  let best = [.5, .5], least = Infinity;
  for (let row = 0; row < down; row++) {
    for (let column = 0; column < across; column++) {
      let sum = 0, count = 0;
      for (let j = 0; j < 5; j++) {
        for (let i = 0; i < 5; i++) {
          const x = Math.floor((column + (i + .5) / 5) / across * width), y = Math.floor((row + (j + .5) / 5) / down * height);
          const p = (y * width + x) * 3;
          if (!(labs[p] >= 0)) continue;
          sum += Math.min(0.4, gap([labs[p], labs[p + 1], labs[p + 2]], lab));
          count++;
        }
      }
      if (count > 12 && sum / count < least) [best, least] = [[(column + .5) / across, (row + .5) / down], sum / count];
    }
  }
  return best;
}

/* What the page says */

export function shareText(share) {
  if (share < 0.015) return 'There is only a touch of it';
  if (share < 0.045) return 'A little of the painting is this color';
  if (share > 0.55) return 'Most of the painting is this color';
  if (share > 0.45) return 'About half of the painting is this color';
  return `About ${Math.round(share * 100)}% of the painting is this color`;
}

/* Files */

export const LIMITS = { bytes: 60e6, pixels: 64e6, edge: 30_000 };

// The kind and size of a picture, read from its first bytes. The browser is only
// asked to unpack a file once its size is known. Returns null for anything else.
export function inspect(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = bytes.length;
  const text = (at, length) => (at + length <= size ? String.fromCharCode(...bytes.subarray(at, at + length)) : '');
  if (size < 26) return null;
  if (text(1, 3) === 'PNG' && bytes[0] === 0x89) return { type: 'png', width: view.getUint32(16), height: view.getUint32(20) };
  if (/^GIF8[79]a$/.test(text(0, 6))) return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (text(0, 2) === 'BM') return { type: 'bmp', width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) };
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP' && size >= 30) {
    const kind = text(12, 4);
    if (kind === 'VP8 ') return { type: 'webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    if (kind === 'VP8L') {
      const bits = view.getUint32(21, true);
      return { type: 'webp', width: (bits & 0x3fff) + 1, height: (bits >>> 14 & 0x3fff) + 1 };
    }
    if (kind === 'VP8X') return { type: 'webp', width: (view.getUint32(24, true) & 0xffffff) + 1, height: (view.getUint32(26, true) >>> 8) + 1 };
    return null;
  }
  if (text(4, 4) === 'ftyp') {
    const brands = text(8, Math.min(64, view.getUint32(0) - 8, size - 8));
    const type = /avi[fs]/.test(brands) ? 'avif' : /hei[cxms]|hev[cx]|mif1|msf1/.test(brands) ? 'heic' : null;
    if (!type) return null;
    // Spatial extents live in meta/iprp/ipco. Skip compressed image data,
    // which can contain the same four letters by chance. Stop at the end of
    // the prefix supplied by read() and ask once for more if needed.
    let width = 0, height = 0, more = false;
    const path = ['meta', 'iprp', 'ipco', 'ispe'];
    function boxes(start, end, depth) {
      for (let at = start; at + 8 <= end;) {
        if (at + 8 > size) { more = true; return; }
        const name = text(at + 4, 4);
        let length = view.getUint32(at), body = at + 8;
        if (length === 1) {
          if (body + 8 > size) { more = true; return; }
          if (view.getUint32(body)) return; // larger than the entire file limit
          length = view.getUint32(body + 4);
          body += 8;
        } else if (!length) length = end - at;
        const next = at + length;
        if (body > next || next > end) return;
        if (name === path[depth]) {
          if (name === 'ispe' && next - body === 12) {
            if (next > size) { more = true; return; }
            if (view.getUint32(body) === 0) {
              const w = view.getUint32(body + 4), h = view.getUint32(body + 8);
              if (w * h > width * height) [width, height] = [w, h];
            }
          } else if (name !== 'ispe') {
            boxes(body + (name === 'meta' ? 4 : 0), next, depth + 1);
          }
        }
        if (depth === 0 && name === 'meta') return;
        at = next;
      }
    }
    boxes(0, LIMITS.bytes, 0);
    return more ? { type, width, height, more } : { type, width, height };
  }
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? inspectJPEG(bytes, view) : null;
}

function inspectJPEG(bytes, view) {
  const found = { type: 'jpeg', width: 0, height: 0, orientation: 1, at: 0 };
  for (let i = 2; i + 9 < bytes.length;) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xda || marker === 0xd9) return null;
    const length = view.getUint16(i + 2);
    if (length < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { ...found, height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
    }
    if (marker === 0xe1 && !found.at) Object.assign(found, readOrientation(view, i + 4, Math.min(bytes.length, i + 2 + length)));
    i += 2 + length;
  }
  // The size comes after everything a camera adds. There may be more of the file to read.
  return { ...found, more: true };
}

// Which way up the camera was held, and where the file says so.
function readOrientation(view, start, end) {
  if (start + 14 > end || view.getUint32(start) !== 0x45786966 || view.getUint16(start + 4)) return null;
  const tiff = start + 6;
  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const little = order === 0x4949;
  const list = tiff + view.getUint32(tiff + 4, little);
  if (list + 2 > end) return null;
  const count = view.getUint16(list, little);
  for (let i = 0; i < count; i++) {
    const entry = list + 2 + i * 12;
    if (entry + 12 > end) return null;
    if (view.getUint16(entry, little) !== 0x0112) continue;
    const orientation = view.getUint16(entry + 8, little);
    return orientation >= 1 && orientation <= 8 ? { orientation, at: entry + 8 } : null;
  }
  return null;
}

// The transform that stands a picture of this size upright.
export const upright = (orientation, w, h) => ({
  2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, h], 4: [1, 0, 0, -1, 0, h],
  5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, h, 0], 7: [0, -1, -1, 0, h, w], 8: [0, -1, 1, 0, 0, w]
})[orientation] ?? [1, 0, 0, 1, 0, 0];
