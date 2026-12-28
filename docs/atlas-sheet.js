// A sheet over a picture that hides everything except one color. The pair of walls
// and "Start with a color of yours" both use it, so a photo drains like a painting.
import { cover, distanceMap, edgeOf, hexToRgb, inkOn, rgbToLab } from './atlas-model.js?v=3';

// Lab values for every pixel of an image or a canvas, scaled to fit `edge`.
export function pixels(source, sourceWidth, sourceHeight, scale) {
  const width = Math.max(1, Math.round(sourceWidth * scale)), height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const labs = new Float32Array(width * height * 3);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 3) {
    // Nothing is there to match where a picture is see-through.
    if (data[i + 3] < 128) labs.fill(NaN, p, p + 3);
    else labs.set(rgbToLab(data[i], data[i + 1], data[i + 2]), p);
  }
  canvas.width = canvas.height = 0;
  return { width, height, labs };
}

const samples = new Map();
// Rejects when a browser will not let the page read its own images, in which case
// the paintings simply stay whole.
export function sample(painting) {
  if (!samples.has(painting.id)) samples.set(painting.id, (async () => {
    const image = new Image();
    image.src = painting.image.srcset?.split(' ')[0] ?? painting.image.src;
    await image.decode();
    return pixels(image, image.naturalWidth, image.naturalHeight, Math.min(1, 640 / image.naturalWidth));
  })());
  return samples.get(painting.id);
}

export function sheetOver({ width, height, labs }, { lab, hex }) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('2d');
  const sheet = context.createImageData(width, height);
  const map = distanceMap(labs, lab);
  // Pale colors read against ink and dark colors against paper, like a print.
  const [r, g, b] = hexToRgb(inkOn(hex) === '#000000' ? '#131311' : inkOn(hex));
  const data = sheet.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
  const edge = edgeOf(map);
  let furthest = edge;
  for (let i = 0; i < map.length; i++) if (map[i] > furthest) furthest = map[i];
  const separation = {
    canvas,
    amount: 0,
    draw(amount) {
      // Close in quickly on the color, then slowly where the shapes appear.
      const reach = edge + (furthest / 0.58 - edge) * (1 - amount) ** 2.2;
      for (let i = 0, p = 3; i < map.length; i++, p += 4) data[p] = amount && 255 * cover(map[i], reach);
      context.putImageData(sheet, 0, 0);
      separation.amount = amount;
    }
  };
  return separation;
}

// `holds` says whether this is still the movement anyone is waiting for.
export async function drain(sheets, target, { duration = 900, holds = () => true } = {}) {
  const starts = sheets.map(sheet => sheet.amount);
  const begun = performance.now();
  for (;;) {
    const t = duration ? Math.min(1, (performance.now() - begun) / duration) : 1;
    const eased = t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
    sheets.forEach((sheet, i) => sheet.draw(starts[i] + (target - starts[i]) * eased));
    if (t === 1) return;
    await new Promise(requestAnimationFrame);
    if (!holds()) return;
  }
}
