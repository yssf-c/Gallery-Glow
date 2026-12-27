const formats = [
  { id: 'phone', label: 'Phone', width: 1440, height: 3120 },
  { id: 'wide', label: 'Desktop', width: 3840, height: 2160 },
  { id: 'square', label: 'Square', width: 2160, height: 2160 },
];

function render(width, height, options) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  window.GlowPrint.draw(canvas, options);
  return new Promise(resolve => canvas.toBlob(blob => {
    canvas.width = canvas.height = 0;
    resolve(blob);
  }, 'image/png'));
}

// Return both the result and the means to stop it. Closing the dialog must
// release a full-size renderer even if its image hasn't been encoded yet.
function printFile(format, options) {
  let worker, stop;
  const { width, height } = format;
  const result = new Promise((resolve, reject) => {
    stop = () => { worker?.terminate(); resolve(null); };
    const fallback = () => {
      worker?.terminate();
      try { resolve(render(width, height, options)); } catch (error) { reject(error); }
    };
    if (!window.Worker || !window.OffscreenCanvas) return fallback();
    try {
      worker = new Worker(new URL('./pigment-worker.js?v=1', import.meta.url));
      worker.onmessage = ({ data }) => {
        worker.terminate();
        if (data) resolve(data);
        else fallback();
      };
      worker.onerror = event => { event.preventDefault(); fallback(); };
      worker.postMessage({ width, height, options });
    } catch { fallback(); }
  });
  return { result, stop };
}

function stripes(element, colors) {
  element.replaceChildren(...colors.map(({hex}) => {
    const ink = document.createElement('i');
    ink.style.backgroundColor = hex;
    return ink;
  }));
}

function choices(field, items, selected) {
  field.querySelectorAll('label').forEach(node => node.remove());
  for (const {id, label, colors} of items) {
    const option = document.createElement('label');
    const name = document.createElement('span');
    name.textContent = label;
    const input = Object.assign(document.createElement('input'), {
      type: 'radio', name: field.id, value: id, checked: id === selected,
    });
    option.append(input);
    if (colors) {
      const sample = document.createElement('span');
      sample.className = 'inks';
      stripes(sample, colors);
      option.append(sample);
    }
    option.append(name);
    field.append(option);
  }
}

export function mountPrints(getStep) {
  const open = document.querySelector('.make-print');
  const room = document.querySelector('.print-room');
  if (!room?.showModal || !window.GlowPrint || !open) return () => {};
  const canvas = room.querySelector('canvas');
  const palette = room.querySelector('#print-palette');
  const technique = room.querySelector('#print-technique');
  const shape = room.querySelector('#print-shape');
  const save = room.querySelector('.print-save');
  const status = room.querySelector('[role=status]');
  const styles = window.GlowPrint.styles;
  let variation = 1, paints, job, frame;
  const checked = field => field.querySelector(':checked').value;
  const format = () => formats.find(option => option.id === checked(shape));
  const painting = () => paints.find(item => item.id === checked(palette));
  const options = () => ({
    colors: painting().colors.map(({hex}) => hex),
    style: checked(technique),
    seed: painting().id + '-' + variation,
  });

  choices(technique, styles, styles[0].id);
  choices(shape, formats, matchMedia('(max-width: 700px)').matches ? 'phone' : 'wide');

  function cancel() {
    cancelAnimationFrame(frame);
    job?.stop();
    job = null;
    save.removeAttribute('aria-busy');
  }

  function preview() {
    cancel();
    save.disabled = true;
    const {width, height} = format();
    room.querySelector('output').textContent = 'Variation ' + String(variation).padStart(2, '0');
    save.textContent = 'Save PNG · ' + width + ' × ' + height;
    status.textContent = 'Made on this device.';
    canvas.width = width / 5;
    canvas.height = height / 5;
    const style = styles.find(item => item.id === checked(technique));
    canvas.setAttribute('aria-label', style.label + ' in the colors of ' + painting().title + ', variation ' + variation);
    frame = requestAnimationFrame(() => {
      try {
        window.GlowPrint.draw(canvas, options());
        save.disabled = false;
      } catch {
        status.textContent = 'Couldn’t draw this print. Try another technique.';
      }
    });
  }
  open.addEventListener('click', () => {
    const {from, to} = getStep();
    paints = [from.painting, to.painting];
    choices(palette, paints.map(p => ({...p, label: p.title})), paints[0].id);
    variation = 1;
    room.showModal();
    room.scrollTop = 0;
    preview();
  });
  room.addEventListener('close', () => {
    cancel();
    canvas.width = canvas.height = 0;
  });
  room.addEventListener('change', preview);
  room.querySelectorAll('.edition button').forEach((button, index) => {
    button.addEventListener('click', () => {
      variation = 1 + (variation + (index ? 0 : 97)) % 99;
      preview();
    });
  });
  save.addEventListener('click', async () => {
    if (job || save.disabled) return;
    const art = painting(), screen = format(), design = options();
    save.setAttribute('aria-busy', 'true');
    save.disabled = true;
    status.textContent = 'Preparing the full-size image…';
    const pending = job = printFile(screen, design);
    try {
      const blob = await pending.result;
      if (job !== pending || !room.open) return;
      if (!blob?.size) throw new Error('Empty image');
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      link.href = url;
      link.download = ['Gallery-Glow', art.id, design.style, variation, screen.id].join('-') + '.png';
      link.click();
      status.textContent = 'Your PNG is ready.';
    } catch {
      if (job === pending) status.textContent = 'Couldn’t save this size. Try a different screen.';
    } finally {
      if (job === pending) {
        job = null;
        save.removeAttribute('aria-busy');
        save.disabled = false;
      }
    }
  });
  open.hidden = false;
  return () => stripes(open.querySelector('span'), getStep().from.painting.colors);
}
