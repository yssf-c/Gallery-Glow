// Proof every palette, format and technique. Optional argument 1..99 controls
// how many variations to render. No image files are written to disk.
// PLAYWRIGHT=... CHROME=... node Tools/Atlas/proof.mjs output/Follow-a-color.html 1
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const {chromium} = await import(process.env.PLAYWRIGHT ?? 'playwright');
const file = pathToFileURL(resolve(process.argv[2] ?? 'output/Follow-a-color.html')).href;
const limit = Number(process.argv[3] ?? 1);
const start = Number(process.argv[4] ?? 1);
assert(Number.isInteger(limit) && limit >= 1 && limit <= 99);
assert(Number.isInteger(start) && start >= 1 && start <= limit);
const browser = await chromium.launch({ executablePath:process.env.CHROME, args:['--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage({ reducedMotion:'reduce' });
  await page.route(/^https?:/, route => route.abort());
  await page.goto(file);
  const catalog = await page.evaluate(() => ({
    paintings: JSON.parse(document.querySelector('#atlas-data').textContent).paintings,
    styles: window.GlowPrint.styles.map(item => item.id),
  }));
  const formats = [[1440, 3120], [3840, 2160], [2160, 2160]];
  const seen = new Set();
  let done = 0, minContrast, maxDifference;
  for (let edition = start; edition <= limit; ++edition) {
    for (const {id, colors} of catalog.paintings) {
      for (const style of catalog.styles) {
        for (const [width, height] of formats) {
          const seed = id + '-' + edition;
          const options = {colors: colors.map(item => item.hex), style, seed};
          const result = await page.evaluate(async ({options, width, height}) => {
            const canvas = new OffscreenCanvas(width, height);
            const proof = new OffscreenCanvas(32, 32);
            const ctx = proof.getContext('2d', {willReadFrequently:true});
            const sample = source => {
              ctx.drawImage(source, 0, 0, 32, 32);
              return ctx.getImageData(0, 0, 32, 32).data;
            };
            const before = performance.now();
            window.GlowPrint.draw(canvas, options);
            const blob = await canvas.convertToBlob({type:'image/png'});
            const ms = Math.round(performance.now() - before);
            // A browser must be able to decode the exported PNG at its exact
            // dimensions. Drop the full-size buffer before decoding it.
            canvas.width = width / 5;
            canvas.height = height / 5;
            const decoded = await createImageBitmap(blob);
            if (decoded.width !== width || decoded.height !== height || blob.type !== 'image/png') {
              throw new Error('Unexpected PNG dimensions or type');
            }
            const full = sample(decoded);
            decoded.close();
            window.GlowPrint.draw(canvas, options);
            const small = sample(canvas);
            canvas.width = canvas.height = 0;
            let error = 0, sum = 0, squares = 0, key = 0;
            for (let p = 0; p < full.length; p += 4) {
              if (full[p+3] !== 255 || small[p+3] !== 255) throw new Error('Transparent area');
              const luminance = (full[p] * 54 + full[p+1] * 183 + full[p+2] * 19) / 256;
              sum += luminance;
              squares += luminance * luminance;
              for (let c = p; c < p+3; ++c) {
                error += Math.abs(full[c] - small[c]);
                key = (Math.imul(key, 31) + full[c]) >>> 0;
              }
            }
            const n = full.length / 4;
            return {ms, bytes: blob.size, contrast: +Math.sqrt(squares/n - (sum/n)**2).toFixed(2),
              difference: +(error / (n*3)).toFixed(2), key};
          }, {options, width, height});
          const record = {seed, style, width, ...result};
          assert(result.contrast > 0 && result.bytes > 0, 'Blank print ' + JSON.stringify(record));
          const signature = [id, style, width, result.key].join('/');
          assert(!seen.has(signature), 'Repeated composition ' + JSON.stringify(record));
          seen.add(signature);
          if (!minContrast || minContrast.contrast > result.contrast) minContrast = record;
          if (!maxDifference || maxDifference.difference < result.difference) maxDifference = record;
          console.log(JSON.stringify(record));
          if (++done % 63 === 0) console.log(JSON.stringify({at:new Date(),done,edition,minContrast,maxDifference}));
        }
      }
    }
  }
  console.log('Verified', done, 'wallpapers, from variation',start,'to',limit);
} finally {
  await browser.close();
}
