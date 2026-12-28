// The browser's copy of the clock and format must agree with the app's files.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { activity, before, crc32, decode, draws, keeping, position, settling } from './player/film.mjs';

const folder = new URL('../../Gallery Glow/Canvases/', import.meta.url);
const names = (await readdir(folder)).filter(n => n.endsWith('.bin') && n !== 'Canvas_Brush.bin');
const load = async name => { const b = await readFile(new URL(name, folder)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

test('checksum', () => assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926));

test('there are eight films and a brush', async () => {
  assert.equal(names.length, 8);
  assert.equal((await readFile(new URL('Canvas_Brush.bin', folder))).length, 512 * 512 * 4);
});

for (const name of names) {
  test(name, async () => {
    const bytes = await load(name), film = decode(bytes);
    assert.equal(`Canvas_${film.id.replaceAll('/', '_')}.bin`, name);
    assert.ok(bytes.byteLength < 5e6);
    assert.ok(film.values.every(Number.isFinite));
    assert.deepEqual(position(film, 0, 3600), { stroke: 0, part: 0 });
    assert.deepEqual(position(film, 1, 3600), { stroke: film.count, part: 0 });
    // Any series of frames paints every stroke exactly once.
    const done = new Float64Array(film.count);
    let here = { stroke: 0, part: 0 };
    for (let i = 1; i <= 300; i++) {
      const goal = position(film, i / 300, 90);
      while (before(here, goal)) {
        const work = draws(film, here, goal, 3);
        assert.ok(before(here, work.reached));
        for (const d of work.draws) for (let s = d.first; s < d.first + d.count; s++) { assert.equal(done[s], d.from); done[s] = d.to; }
        here = work.reached;
      }
    }
    assert.ok(done.every(v => v === 2));
    assert.equal(settling(film, film.settle), 0);
    assert.equal(settling(film, 1), 1);
    assert.equal(activity(film, 1), 'Finished');
    assert.equal(activity(film, (film.settle + 1) / 2), 'Letting the paint settle');
  });
}

test('damage is noticed', async () => {
  const bytes = new Uint8Array(await load(names[0]));
  bytes[bytes.length >> 1] ^= 1;
  assert.throws(() => decode(bytes.buffer), /damaged/);
  assert.throws(() => decode(bytes.buffer.slice(0, 5000)), /cut short/);
  assert.throws(() => decode(new ArrayBuffer(40)), /not a stroke file/);
  // Sizes that would take gigabytes, or make every stroke read the next one.
  for (const [offset, value] of [[6, 20], [8, 0], [8, 4e9], [12, 4e9]]) {
    const header = bytes.slice(0, 5000), view = new DataView(header.buffer);
    offset === 6 ? view.setUint16(offset, value, true) : view.setUint32(offset, value, true);
    assert.throws(() => decode(header.buffer), /impossible sizes/);
  }
});

test('a film the app would refuse is refused here', async () => {
  const film = await load(names[0]), head = 16 + new DataView(film).getUint32(12, true), id = 17 + new Uint8Array(film)[16];
  const damage = [v => v.setUint8(17, 0xFF), v => v.setFloat32(id, NaN, true), v => v.setUint16(head + 16, 0, true),
    v => v.setUint16(head + 32, v.getUint16(head + 32, true) + 1, true), v => v.setUint32(id + 22, 1, true)];
  for (const change of damage) {
    const copy = film.slice(0), view = new DataView(copy);
    change(view);
    view.setUint32(copy.byteLength - 4, crc32(new Uint8Array(copy, 0, copy.byteLength - 4)), true);
    assert.throws(() => decode(copy));
  }
});

test('a change of pace keeps the paint', () => {
  const at = (stroke, part = 0) => ({ stroke, part });
  assert.deepEqual(keeping(at(11, .9), at(12, .3)), at(12, .3));
  assert.deepEqual(keeping(at(4), at(12, .3)), at(4));
  assert.deepEqual(keeping(at(0), at(1)), at(0));
});
