// The rules of "Where is this?", without a page. Gallery Glow/Mystery.swift is the
// same game for Apple TV, and the tests of both check the same values.

export const REACH = 0.06;
export const LIGHT = 0.17;
export const STEP = 1 / 12;
/** Where the loupe rests at first. No piece is near it. */
export const REST = { x: 0.625, y: 0.78 };

// 32-bit FNV-1a, so the wall is hung in the same order everywhere.
export function scatter(text) {
  let hash = 2166136261;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  return hash;
}

export const lineup = mystery => [mystery.painting, ...mystery.suspects]
  .map(name => ({ name, at: scatter(`${mystery.id}/${name}`) }))
  .sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : 1))
  .map(({ name }) => name);
export const shortlist = mystery => new Set([mystery.painting, ...mystery.suspects.slice(0, 2)]);
export const reach = mystery => Math.max(mystery.r, REACH);

// Distances are shares of the width both ways, so a circle stays a circle.
export function answer(mystery, x, y, aspect) {
  const dx = mystery.x - x, dy = (mystery.y - y) / aspect;
  const away = Math.sqrt(dx * dx + dy * dy);
  if (away <= reach(mystery)) return { kind: 'here' };
  const way = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
  if (away <= reach(mystery) * 2.5) return { kind: 'close', way };
  return away <= 0.3 ? { kind: 'warm', way } : { kind: 'cold' };
}
export const say = ({ kind, way }) => ({
  here: 'There it is.',
  close: `Very close. A little further ${way}.`,
  warm: `Getting warmer. Try further ${way}.`,
  cold: 'Not in this part.'
})[kind];

const clamp = value => Math.min(1, Math.max(0, value));
export function light(mystery, aspect) {
  const turn = scatter(mystery.id) % 360 * Math.PI / 180;
  return { x: clamp(mystery.x + Math.cos(turn) * 0.08), y: clamp(mystery.y + Math.sin(turn) * 0.08 * aspect) };
}

/** Words for a screen reader, which cannot show where the loupe is. */
export function place(x, y) {
  const across = x < 1 / 3 ? 'left' : x > 2 / 3 ? 'right' : '';
  const down = y < 1 / 3 ? 'top' : y > 2 / 3 ? 'bottom' : '';
  if (down) return across ? `${down} ${across}` : `${down}, in the middle`;
  return across ? `${across}, halfway down` : 'center';
}

export const begin = mystery => ({ id: mystery.id, phase: 'painting', ruledOut: [], hints: 0, misses: 0, shown: false, step: 0 });

export function choose(mystery, round, name) {
  if (round.phase !== 'painting' || round.ruledOut.includes(name)) return round;
  if (name === mystery.painting) return { ...round, phase: 'spot', step: 0 };
  return { ...round, ruledOut: [...round.ruledOut, name], misses: round.misses + 1 };
}

export function point(mystery, round, x, y, aspect) {
  if (round.phase !== 'spot') return { round, result: null };
  const result = answer(mystery, x, y, aspect);
  return { result, round: result.kind === 'here' ? { ...round, phase: 'found' } : { ...round, misses: round.misses + 1 } };
}

// A sentence first, then a smaller place to look, and then the answer.
export function hint(mystery, round) {
  if (round.phase === 'found') return round;
  const next = { ...round, step: round.step + 1, hints: round.hints + 1 };
  if (round.phase === 'painting' && next.step === 2) {
    const keep = shortlist(mystery);
    next.ruledOut = [...new Set([...round.ruledOut, ...lineup(mystery).filter(name => !keep.has(name))])];
  } else if (round.phase === 'painting' && next.step > 2) {
    Object.assign(next, { phase: 'spot', step: 0, shown: true });
  } else if (round.phase === 'spot' && next.step > 2) {
    Object.assign(next, { phase: 'found', shown: true });
  }
  return next;
}
export const hintText = (mystery, round) => !round.step || round.phase === 'found' ? null
  : round.phase === 'painting' ? mystery.nudge : mystery.where;
export const isLit = round => round.phase === 'spot' && round.step >= 2;
export const hintLabel = ({ phase, step }) => step === 0 ? 'Hint' : step > 1 ? 'Show me' : phase === 'painting' ? 'Narrow it down' : 'Light the area';

export function summary({ shown, hints, misses }) {
  if (shown) return 'Now you know where to look.';
  if (!hints) return misses ? 'Found without a hint.' : 'Found at first glance.';
  return hints === 1 ? 'Found with one hint.' : `Found with ${hints} hints.`;
}

export function nextAfter(mysteries, id, solved) {
  const start = mysteries.findIndex(mystery => mystery.id === id) + 1;
  return mysteries.map((_, i) => mysteries[(i + start) % mysteries.length])
    .find(mystery => mystery.id !== id && !solved.has(mystery.id)) ?? null;
}
