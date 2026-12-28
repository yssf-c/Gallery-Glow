import { PaintedCanvas } from './canvas.mjs';
import { activity, decode } from './film.mjs';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const fail = error => { $('error').textContent = error.message ?? String(error); $('error').hidden = false; };
let canvas, film, tile, playing = !matchMedia('(prefers-reduced-motion: reduce)').matches && query.get('at') === null;
let progress = Number(query.get('at') ?? 0), last = 0, comparing = false, dirty = true, loading = 0;

const seconds = () => Number($('length').value);

async function open() {
  const turn = ++loading, work = works[$('work').selectedIndex];
  const [bytes, art] = await Promise.all([
    fetch(`films/Canvas_${work.file}.bin`).then(r => r.arrayBuffer()),
    fetch(`art/${work.file}.jpg`).then(r => r.blob()).then(b => createImageBitmap(b, { colorSpaceConversion: 'none' })),
  ]);
  if (turn !== loading) return;
  film = decode(bytes);
  canvas.open(film, art, tile, Number($('size').value));
  art.close();
  $('title').textContent = `${work.title}, ${work.artist}`;
  $('marks').replaceChildren(...film.chapters.filter((c, i, all) => !i || c.subject !== all[i - 1].subject || c.stage !== all[i - 1].stage).map((c, i, all) => {
    const mark = document.createElement('i');
    mark.style.left = `${c.start * 100}%`;
    mark.style.right = `calc(${(1 - (all[i + 1]?.start ?? film.settle)) * 100}% + 2px)`;
    mark.start = c.start;
    return mark;
  }));
  dirty = true;
}

function frame(time) {
  const gone = Math.min(0.25, (time - last) / 1000);
  last = time;
  if (film) {
    if (playing) { progress = Math.min(1, progress + gone / seconds()); dirty = true; if (progress === 1) toggle(false); }
    if (dirty) {
      const was = canvas.reached;
      dirty = !canvas.advance(progress, seconds());
      if (dirty || playing || was !== canvas.reached || true) canvas.show(progress, comparing ? 1 : undefined);
      $('scrub').value = progress;
      $('scrub').setAttribute('aria-valuetext', `${Math.round(progress * 100)} percent. ${activity(film, progress)}`);
      $('activity').textContent = `${activity(film, progress)} · ${Math.round(progress * 100)}%`;
      $('stats').textContent = `${canvas.reached.stroke.toLocaleString('en')} of ${film.count.toLocaleString('en')} strokes · ${(film.bytes / 1e6).toFixed(1)} MB`;
      let current;
      for (const mark of $('marks').children) { mark.className = ''; if (mark.start <= progress) current = mark; }
      if (current && progress < 1) current.className = 'on';
      document.body.dataset.ready = String(!dirty);
    }
  }
  requestAnimationFrame(frame);
}

function toggle(on = !playing) {
  if (on && progress >= 1) progress = 0;
  playing = on; dirty = true;
  $('play').textContent = on ? 'Pause' : 'Play';
}

$('play').onclick = () => toggle();
$('scrub').oninput = event => { toggle(false); progress = Number(event.target.value); dirty = true; };
$('work').onchange = $('size').onchange = () => open().catch(fail);
$('length').onchange = () => { dirty = true; };
$('compare').onclick = () => { comparing = !comparing; $('compare').setAttribute('aria-pressed', comparing); dirty = true; };
addEventListener('keydown', event => {
  if (event.target.matches('select, button')) return;
  if (event.key === ' ') { event.preventDefault(); toggle(); }
});

const works = await fetch('films.json').then(r => r.json()).catch(e => { fail(e); return []; });
try {
  if (!works.length) throw new Error('No stroke files yet. Paint one first: see Tools/Canvas/README.md.');
  $('work').append(...works.map(w => new Option(`${w.title}, ${w.artist}`, w.id, false, w.id === query.get('work'))));
  if (query.get('size')) $('size').value = query.get('size');
  if (query.get('length')) $('length').value = query.get('length');
  $('play').textContent = playing ? 'Pause' : 'Play';
  tile = new Uint8Array(await fetch('films/Canvas_Brush.bin').then(r => r.arrayBuffer()));
  canvas = new PaintedCanvas($('canvas'));
  $('canvas').addEventListener('webglcontextlost', () => fail('The graphics driver restarted. Reload the page.'));
  await open();
  requestAnimationFrame(frame);
} catch (error) { fail(error); }
