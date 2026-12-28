// The exhibition poster: one band of wall color for each painting, in the order
// they hang. A4 at 300 dpi, and large enough to print at A3.
import { inkOn } from './atlas-model.js?v=2';
import { summaryOf, titleOf } from './atlas-room.js?v=1';

export const POSTER = { width: 2480, height: 3508 };
const MARGIN = 150, FOOT = 170;
const FONT = '"Avenir Next", Avenir, "Helvetica Neue", Helvetica, sans-serif';
const between = (low, value, high) => Math.min(high, Math.max(low, value));

// Lines no wider than `width`. A word that can't fit alone is divided.
export function wrap(text, width, measure) {
  const lines = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && measure(`${line} ${word}`) <= width) { line += ` ${word}`; continue; }
    if (line) lines.push(line);
    while (measure(word) > width && [...word].length > 1) {
      const letters = [...word];
      let n = letters.length - 1;
      while (n > 1 && measure(letters.slice(0, n).join('')) > width) n--;
      lines.push(letters.slice(0, n).join(''));
      word = letters.slice(n).join('');
    }
    line = word;
  }
  return line ? [...lines, line] : lines;
}

// The same number of lines, as even as they can be.
function balance(text, width, measure) {
  const lines = wrap(text, width, measure);
  let narrow = width;
  while (lines.length > 1 && wrap(text, narrow - 20, measure).length === lines.length
    && text.split(/\s+/).every(word => measure(word) <= narrow - 20)) narrow -= 20;
  return wrap(text, narrow, measure);
}

// Where everything goes, in poster pixels. `measure(text, size, weight, tracking)`
// is the width of a line, so the layout can be checked without a canvas.
export function posterLayout({ title, works }, measure) {
  const { width, height } = POSTER;
  const room = width - MARGIN * 2;
  const name = titleOf(title, works);
  // The more paintings there are, the more of the sheet they need.
  const tall = works.length < 4 ? 860 : 600;
  let size = 420, lines;
  for (; ; size -= 10) {
    lines = balance(name, room, text => measure(text, size, 600, -.058));
    const whole = name.split(/\s+/).every(word => measure(word, size, 600, -.058) <= room);
    if (size <= 130 || (whole && lines.length * size * .95 <= tall)) break;
  }
  const head = Math.round(MARGIN + lines.length * size * .95 + 190);
  const band = (height - head - FOOT) / works.length;
  const pad = between(9, band * .075, 120);
  // Few paintings get room around them, so a small public image is never stretched far.
  const frame = { width: 1100, height: band - pad * 2 };
  const nameSize = between(38, band * .17, 104), smallSize = between(27, band * .08, 42);
  return {
    head, size, lines, band,
    bands: works.map((work, i) => {
      const { width: w, height: h } = work.painting.image;
      const scale = Math.min(frame.width / w, frame.height / h);
      const picture = { width: Math.round(w * scale), height: Math.round(h * scale) };
      const top = head + band * i;
      picture.x = width - MARGIN - picture.width;
      picture.y = Math.round(top + (band - picture.height) / 2);
      const column = picture.x - MARGIN - 80;
      const words = balance(work.name, column, text => measure(text, nameSize, 500, -.042));
      const { title, artist, year } = work.painting;
      const small = band < 300 ? [`${title}, ${artist}, ${year}`] : [title, `${artist}, ${year}`];
      return { top, picture, words, small, nameSize, smallSize, column };
    })
  };
}

export function drawPoster(canvas, { title, works, images }) {
  const context = canvas.getContext('2d');
  const { width, height } = POSTER;
  context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  context.imageSmoothingQuality = 'high';
  const type = (size, weight, tracking = 0) => {
    context.font = `${weight} ${size}px ${FONT}`;
    if ('letterSpacing' in context) context.letterSpacing = `${size * tracking}px`;
  };
  const layout = posterLayout({ title, works }, (text, ...style) => { type(...style); return context.measureText(text).width; });
  // Each color runs to the foot of the sheet and the next one covers it, so no
  // hairline shows between two walls of the same color.
  const fill = (hex, top) => { context.fillStyle = hex; context.fillRect(0, top, width, height - top); };
  const text = (line, x, y) => context.fillText(line, x, y);

  // The title shares the first wall and the colophon the last, as in the room.
  fill(works[0].hex, 0);
  context.textBaseline = 'alphabetic';
  context.fillStyle = inkOn(works[0].hex);
  const rightToLeft = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(title);
  context.direction = rightToLeft ? 'rtl' : 'ltr';
  context.textAlign = 'start';
  type(layout.size, 600, -.058);
  layout.lines.forEach((line, i) => text(line, rightToLeft ? width - MARGIN : MARGIN - layout.size * .035, MARGIN + layout.size * (.76 + i * .95)));
  context.direction = 'ltr';
  type(50, 400);
  text(summaryOf(title, works), MARGIN, layout.head - 76);

  works.forEach((work, i) => {
    const { top, picture, words, small, nameSize, smallSize, column } = layout.bands[i];
    if (i) fill(work.hex, top);
    context.save();
    context.shadowColor = 'rgb(0 0 0 / 42%)';
    // Shadows ignore the transform, so they are scaled with the canvas here.
    context.shadowBlur = between(8, layout.band * .05, 44) * canvas.width / width;
    context.shadowOffsetY = between(3, layout.band * .022, 20) * canvas.width / width;
    context.fillStyle = work.hex;
    context.fillRect(picture.x, picture.y, picture.width, picture.height);
    context.restore();
    context.drawImage(images.get(work.painting.id), picture.x, picture.y, picture.width, picture.height);
    context.fillStyle = inkOn(work.hex);
    const gap = smallSize * .55;
    let y = top + (layout.band - words.length * nameSize * 1.08 - gap - small.length * smallSize * 1.42) / 2 + nameSize * .84;
    type(nameSize, 500, -.042);
    for (const line of words) { text(line, MARGIN - nameSize * .03, y); y += nameSize * 1.08; }
    y += gap + smallSize - nameSize * .84;
    type(smallSize, 400);
    for (const line of small) { context.fillText(line, MARGIN, y, column + 40); y += smallSize * 1.42; }
  });
  context.fillStyle = inkOn(works.at(-1).hex);
  type(34, 400);
  text('Found by following a color in Gallery Glow', MARGIN, height - 72);
}
