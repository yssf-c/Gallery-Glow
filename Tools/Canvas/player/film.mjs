// The stroke format and the clock, matching Gallery Glow/StrokeFilm.swift.
export const FLOATS = 28;
const UNITS = 3840, TICKS = 4_000_000;
/** The most whole strokes in one draw. */
const STROKES = 4096;
const text = new TextDecoder('utf-8', { fatal: true });

export function crc32(bytes) {
  const table = crc32.table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xEDB88320 : n >>> 1;
    return n;
  });
  let crc = ~0;
  for (const b of bytes) crc = (crc >>> 8) ^ table[(crc ^ b) & 255];
  return ~crc >>> 0;
}

export function decode(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  if (bytes.length < 20 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'GGBC') throw new Error('This is not a stroke file.');
  if (view.getUint16(4, true) !== 1) throw new Error(`Unknown version ${view.getUint16(4, true)}.`);
  const stride = view.getUint16(6, true), count = view.getUint32(8, true), head = view.getUint32(12, true);
  // Nothing is allocated for a file that could not hold what it promises.
  if (stride < 36 || !count || count > 1_000_000 || head > 65_536) throw new Error('This stroke file has impossible sizes.');
  if (bytes.length !== 16 + head + count * stride + 4) throw new Error('The stroke file is cut short.');
  if (crc32(bytes.subarray(0, -4)) !== view.getUint32(bytes.length - 4, true)) throw new Error('The stroke file is damaged.');
  let at = 16;
  const word = () => { const n = bytes[at]; const s = text.decode(bytes.subarray(at + 1, at + 1 + n)); at += 1 + n; return s; };
  const id = word();
  const frame = [0, 4, 8, 12].map(i => view.getFloat32(at + i, true));
  const settle = view.getFloat32(at + 16, true);
  const [fx, fy, fw, fh] = frame;
  if (!(fx >= 0 && fy >= 0 && fw > 0 && fh > 0 && fx + fw <= 1.0001 && fy + fh <= 1.0001 && settle > 0.5 && settle < 1)) throw new Error('The stroke file is damaged.');
  const chapters = Array.from({ length: bytes[at + 20] });
  at += 21;
  for (let i = 0; i < chapters.length; i++) {
    const stage = bytes[at], first = view.getUint32(at + 1, true);
    at += 5;
    if (stage > 7 || first >= count || first < (chapters[i - 1]?.first ?? 0)) throw new Error('The stroke file is damaged.');
    chapters[i] = { stage, first, subject: word() };
  }
  if (chapters[0]?.first !== 0 || at > 16 + head) throw new Error('The stroke file is damaged.');
  const values = new Float32Array(count * FLOATS), starts = new Float64Array(count), ends = new Float64Array(count), coverage = new Float64Array(count + 1);
  let ticks = 0;
  for (let i = 0; i < count; i++) {
    const o = 16 + head + i * stride, v = i * FLOATS;
    const place = k => (view.getUint16(o + k, true) / 65535 * 1.25 - 0.125) * UNITS;
    const reach = k => view.getInt16(o + k, true) / 32767 * UNITS;
    const x = place(0), y = place(2);
    values.set([x, y, x + reach(4), y + reach(6), x + reach(8), y + reach(10), x + reach(12), y + reach(14)], v);
    const width = view.getUint16(o + 16, true) / 65535 / 8 * UNITS;
    if (!width) throw new Error('The stroke file is damaged.');
    let length = 0, px = x, py = y;
    for (let k = 1; k <= 24; k++) {
      const t = k / 24, u = 1 - t, [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      const nx = a * values[v] + b * values[v + 2] + c * values[v + 4] + d * values[v + 6];
      const ny = a * values[v + 1] + b * values[v + 3] + c * values[v + 5] + d * values[v + 7];
      length += Math.hypot(nx - px, ny - py); px = nx; py = ny;
    }
    length = Math.max(1, length);
    const s = k => bytes[o + k] / 255;
    values.set([width, s(18), s(19), length, s(20), s(21), s(22), s(23), s(24), s(25), s(26), s(27), s(28), s(29), bytes[o + 30], (bytes[o + 31] >> 4) / 15 * 0.6, (bytes[o + 31] & 15) / 15], v + 8);
    starts[i] = (ticks += view.getUint16(o + 32, true)) / TICKS * settle;
    ends[i] = (ticks += view.getUint16(o + 34, true)) / TICKS * settle;
    coverage[i + 1] = coverage[i] + 2 * width * (length + 2 * width) / (3840 * 2160);
  }
  if (ticks !== TICKS) throw new Error('The stroke file is damaged.');
  for (const c of chapters) c.start = starts[c.first];
  return { id, frame, settle, chapters, count, values, starts, ends, coverage, bytes: bytes.length };
}

export function position(film, progress, seconds) {
  let low = 0, high = film.count;
  while (low < high) { const m = (low + high) >> 1; if (film.starts[m] <= progress) low = m + 1; else high = m; }
  if (!low) return { stroke: 0, part: 0 };
  const now = low - 1;
  const end = Math.min(film.ends[now], film.starts[now] + (0.35 + film.values[now * FLOATS + 11] / 1400) / Math.max(1, seconds));
  if (progress >= end) return { stroke: low, part: 0 };
  const share = (progress - film.starts[now]) / (end - film.starts[now]);
  return { stroke: now, part: share * (0.6 + share * (1.2 - 0.8 * share)) };
}

/** Changing the pace mid-stroke must not start the canvas again. */
export const keeping = (goal, painted) => before(goal, painted) && painted.stroke - goal.stroke <= 1 && (goal.stroke || goal.part) ? painted : goal;

export const before = (a, b) => a.stroke < b.stroke || (a.stroke === b.stroke && a.part < b.part);

export function draws(film, from, to, screens = Infinity) {
  if (!before(from, to)) return { draws: [], reached: from };
  if (from.stroke === to.stroke) return { draws: [{ first: from.stroke, count: 1, from: from.part, to: to.part }], reached: to };
  const list = [];
  let next = from.stroke;
  if (from.part > 0) list.push({ first: next++, count: 1, from: from.part, to: 2 });
  let last = Math.min(to.stroke, next + STROKES);
  const limit = film.coverage[next] + screens;
  if (film.coverage[last] > limit) {
    let low = next, high = last;
    while (low < high) { const m = (low + high) >> 1; if (film.coverage[m + 1] > limit) high = m; else low = m + 1; }
    last = Math.max(low, Math.min(next + 1, to.stroke));
  }
  if (last > next) list.push({ first: next, count: last - next, from: 0, to: 2 });
  if (last !== to.stroke) return { draws: list, reached: { stroke: last, part: 0 } };
  if (to.part > 0) list.push({ first: last, count: 1, from: 0, to: to.part });
  return { draws: list, reached: to };
}

export function settling(film, progress) {
  const t = Math.min(1, Math.max(0, (progress - film.settle) / (1 - film.settle)));
  return t * t * (3 - 2 * t);
}

export function activity(film, progress) {
  if (progress >= 1) return 'Finished';
  if (progress < film.starts[0]) return 'A bare canvas';
  if (progress >= film.settle) return 'Letting the paint settle';
  const chapter = film.chapters.findLast(c => c.start <= progress), subject = chapter.subject || 'the picture';
  return ['Toning the canvas', 'Sketching the main lines', `A first thin layer for ${subject}`, `Building up ${subject}`, `Shaping ${subject}`, `Painting ${subject}`, `Going over ${subject}`, 'The last lights and darks'][chapter.stage];
}
