#!/usr/bin/env node
// Generates a high-resolution visual contact sheet and 4K/phone benchmarks for
// docs/pigment-print.js using a locally installed Playwright + Chromium binary.
//
// Usage:
//   PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
//     node Tools/Atlas/print-sheet.mjs [output.jpg] [inspect-dir]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outPath = process.argv[2] ?? join(root, 'output/pigment-experiments.jpg');
const inspectDir = process.argv[3] ?? null;

const playwrightPath = process.env.PLAYWRIGHT ?? '/home/youssef/Programming/llmchat/node_modules/playwright/index.mjs';
const chromePath = process.env.CHROME
  ?? join(process.env.HOME ?? '', '.cache/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-linux64/chrome-headless-shell');

const { chromium } = await import(playwrightPath);
const pigments = JSON.parse(await readFile(join(root, 'Gallery Glow/Pigments.json'), 'utf8'));
const engineSource = await readFile(join(root, 'docs/pigment-print.js'), 'utf8');

const showcasePalettes = [
  { key: 'Hopper/Nighthawks', name: 'Nighthawks (Hopper)', seed: 'midnight-diner' },
  { key: 'Hokusai/Fine_Wind_Clear_Weather', name: 'Fine Wind (Hokusai)', seed: 'red-fuji-dawn' },
  { key: 'Hiroshige/Eight_Views_of_Kanazawa_at_Night', name: 'Kanazawa at Night (Hiroshige)', seed: 'harbor-lantern' },
  { key: 'Klimt/curled_up_girl_on_bed_1974.83.1', name: 'Curled-Up Girl (Klimt, low contrast)', seed: 'linen-morning' },
  { key: 'Cropsey/Autumn_On_the_Hudson_River', name: 'Autumn on the Hudson (Cropsey)', seed: 'october-ridge' },
  { key: 'Munch/Linde_Frieze', name: 'Linde Frieze (Munch)', seed: 'fjord-dusk' }
].map(item => ({ ...item, colors: pigments[item.key].colors }));

const seedVariations = {
  paletteName: 'Cliffs at Pourville (Monet)',
  colors: pigments['Monet/Cliffs_at_Pourville'].colors,
  seeds: ['pourville-01', 'sea-mist-08', 'chalk-cliff-19', 'evening-tide-42']
};

const phoneShowcase = [
  { style: 'woodblock', key: 'Hokusai/Fine_Wind_Clear_Weather', label: 'Woodblock · Hokusai', seed: 'mobile-ridge-3' },
  { style: 'woodblock', key: 'Hopper/Nighthawks', label: 'Woodblock · Hopper', seed: 'mobile-dusk-9' },
  { style: 'veil', key: 'Munch/Linde_Frieze', label: 'Light Veil · Munch', seed: 'mobile-beam-4' },
  { style: 'veil', key: 'Cropsey/Autumn_On_the_Hudson_River', label: 'Light Veil · Cropsey', seed: 'mobile-tide-8' },
  { style: 'marbled', key: 'Hiroshige/Eight_Views_of_Kanazawa_at_Night', label: 'Marbled · Hiroshige', seed: 'mobile-comb-2' },
  { style: 'marbled', key: 'Botticelli/Birth_of_Venus', label: 'Marbled · Botticelli', seed: 'mobile-ring-6' }
].map(item => ({ ...item, colors: pigments[item.key].colors }));

const crops4k = [
  { style: 'woodblock', key: 'Hiroshige/Eight_Views_of_Kanazawa_at_Night', label: '4K 1:1 Crop · Woodblock', seed: 'harbor-lantern', cx: 0.45, cy: 0.56 },
  { style: 'veil', key: 'Hopper/Nighthawks', label: '4K 1:1 Crop · Light Veil', seed: 'midnight-diner', cx: 0.36, cy: 0.54 },
  { style: 'marbled', key: 'Hokusai/Fine_Wind_Clear_Weather', label: '4K 1:1 Crop · Marbled', seed: 'red-fuji-dawn', cx: 0.62, cy: 0.50 }
].map(item => ({ ...item, colors: pigments[item.key].colors }));

const browser = await chromium.launch({
  executablePath: chromePath,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.setContent('<!doctype html><meta charset="utf-8"><body style="margin:0;background:#141412"></body>');
  await page.addScriptTag({ content: engineSource });

  // Run the full contact sheet & 4K/Phone/Desktop benchmark inside Chromium.
  const result = await page.evaluate(({ showcasePalettes, seedVariations, phoneShowcase, crops4k, wantInspect }) => {
    const GP = window.GlowPrint;
    if (!GP || !Array.isArray(GP.styles) || typeof GP.draw !== 'function') {
      throw new Error('window.GlowPrint API missing');
    }

    const styles = GP.styles;
    const sheetW = 2400;
    const pad = 48;
    const gap = 24;

    // Layout measurements
    const s1Top = 104;
    const s1Cols = styles.length;
    const s1CardW = Math.floor((sheetW - pad * 2 - gap * (s1Cols - 1)) / s1Cols);
    const s1ImgH = Math.round(s1CardW * 9 / 16);
    const s1RowH = s1ImgH + 34;
    const s1Height = showcasePalettes.length * s1RowH + 28;

    const s2Top = s1Top + s1Height + 56;
    const s2Cols = 4;
    const s2CardW = Math.floor((sheetW - pad * 2 - gap * (s2Cols - 1)) / s2Cols);
    const s2ImgH = Math.round(s2CardW * 9 / 16);
    const s2RowH = s2ImgH + 28;
    const s2Height = styles.length * s2RowH + 28;

    const s3Top = s2Top + s2Height + 56;
    const phoneCols = 6;
    const phoneW = Math.floor((sheetW - pad * 2 - gap * (phoneCols - 1)) / phoneCols);
    const phoneH = Math.round(phoneW * 19.5 / 9);
    const s3Height = phoneH + 46;

    const s4Top = s3Top + s3Height + 56;
    const cropCols = 3;
    const cropW = Math.floor((sheetW - pad * 2 - gap * (cropCols - 1)) / cropCols);
    const cropH = 440;
    const s4Height = cropH + 54;

    const sheetH = s4Top + s4Height + pad;
    const sheet = document.createElement('canvas');
    sheet.width = sheetW;
    sheet.height = sheetH;
    const sctx = sheet.getContext('2d');

    // Museum archival dark-slate contact sheet background.
    sctx.fillStyle = '#141412';
    sctx.fillRect(0, 0, sheetW, sheetH);

    function drawHeader(y, title, subtitle) {
      sctx.fillStyle = '#f2f0e8';
      sctx.font = '600 28px system-ui, -apple-system, sans-serif';
      sctx.fillText(title, pad, y);
      if (subtitle) {
        sctx.fillStyle = '#9c9a90';
        sctx.font = '400 16px system-ui, -apple-system, sans-serif';
        sctx.fillText(subtitle, pad, y + 24);
      }
    }

    function drawSwatches(x, y, colors) {
      for (let i = 0; i < colors.length; i++) {
        sctx.fillStyle = colors[i];
        sctx.fillRect(x + i * 16, y, 13, 13);
      }
    }

    drawHeader(54, 'Gallery Glow — Pigment Print Contact Sheet',
      `Styles: ${styles.map(s => `${s.label} (${s.id})`).join('  ·  ')}  ·  4 pigments + deterministic seed`);

    // Reusable work canvas for thumbnails (keeps memory tight).
    const work = document.createElement('canvas');

    // Section 1: 6 Palettes x 3 Styles (16:9 Desktop)
    work.width = s1CardW;
    work.height = s1ImgH;
    for (let r = 0; r < showcasePalettes.length; r++) {
      const pal = showcasePalettes[r];
      const y = s1Top + r * s1RowH;
      for (let c = 0; c < styles.length; c++) {
        const st = styles[c];
        const x = pad + c * (s1CardW + gap);
        GP.draw(work, { colors: pal.colors, seed: pal.seed, style: st.id });
        sctx.drawImage(work, x, y);
        sctx.strokeStyle = 'rgba(255,255,255,0.10)';
        sctx.lineWidth = 1;
        sctx.strokeRect(x + 0.5, y + 0.5, s1CardW - 1, s1ImgH - 1);

        drawSwatches(x, y + s1ImgH + 9, pal.colors);
        sctx.fillStyle = '#d8d6cc';
        sctx.font = '500 13px system-ui, -apple-system, sans-serif';
        sctx.fillText(`${st.label} — ${pal.name}`, x + 72, y + s1ImgH + 20);
      }
    }

    // Section 2: Seed Variation Study (same palette, 4 seeds x 3 styles)
    drawHeader(s2Top - 20, `Seed Variation — ${seedVariations.paletteName}`,
      'Four distinct seeds per style using the same four pigments');
    work.width = s2CardW;
    work.height = s2ImgH;
    for (let r = 0; r < styles.length; r++) {
      const st = styles[r];
      const y = s2Top + 20 + r * s2RowH;
      for (let c = 0; c < seedVariations.seeds.length; c++) {
        const seed = seedVariations.seeds[c];
        const x = pad + c * (s2CardW + gap);
        GP.draw(work, { colors: seedVariations.colors, seed, style: st.id });
        sctx.drawImage(work, x, y);
        sctx.strokeStyle = 'rgba(255,255,255,0.10)';
        sctx.strokeRect(x + 0.5, y + 0.5, s2CardW - 1, s2ImgH - 1);

        sctx.fillStyle = '#c8c6bc';
        sctx.font = '400 13px system-ui, -apple-system, sans-serif';
        sctx.fillText(`${st.label} · seed "${seed}"`, x, y + s2ImgH + 18);
      }
    }

    // Section 3: Phone Portrait (9:19.5 aspect ratio)
    drawHeader(s3Top - 20, 'Phone Portrait Framing (9:19.5)',
      'Aspect-aware layouts with open lock-screen breathing room');
    work.width = phoneW;
    work.height = phoneH;
    for (let i = 0; i < phoneShowcase.length; i++) {
      const item = phoneShowcase[i];
      const x = pad + i * (phoneW + gap);
      const y = s3Top + 20;
      GP.draw(work, { colors: item.colors, seed: item.seed, style: item.style });
      sctx.drawImage(work, x, y);
      sctx.strokeStyle = 'rgba(255,255,255,0.12)';
      sctx.strokeRect(x + 0.5, y + 0.5, phoneW - 1, phoneH - 1);

      drawSwatches(x, y + phoneH + 10, item.colors);
      sctx.fillStyle = '#d8d6cc';
      sctx.font = '500 13px system-ui, -apple-system, sans-serif';
      sctx.fillText(item.label, x + 70, y + phoneH + 21);
    }

    // Section 4: Real 4K (3840x2160) Benchmarks & 1:1 Pixel Detail Crops + Phone/Desktop timings
    const benchmarks = [];
    const benchCanvas = document.createElement('canvas');

    // Measure Desktop (2560x1440) and Phone (1290x2796)
    const testPal = showcasePalettes[0].colors;
    for (const [label, w, h] of [['Phone 1290x2796', 1290, 2796], ['Desktop 2560x1440', 2560, 1440]]) {
      benchCanvas.width = w;
      benchCanvas.height = h;
      for (const st of styles) {
        const t0 = performance.now();
        GP.draw(benchCanvas, { colors: testPal, seed: 'bench-seed', style: st.id });
        const ms = Math.round(performance.now() - t0);
        benchmarks.push({ target: label, style: st.id, ms });
      }
    }

    // Render real 4K (3840x2160) for each crop and paste 1:1 central crop into contact sheet!
    drawHeader(s4Top - 20, 'True 4K (3840×2160) 1:1 Pixel Detail Crops',
      'Unscaled 1:1 excerpts from live 4K renders showing fine paper tooth, bokashi edges & AA');
    benchCanvas.width = 3840;
    benchCanvas.height = 2160;
    const inspectImages = [];

    for (let i = 0; i < crops4k.length; i++) {
      const item = crops4k[i];
      const t0 = performance.now();
      GP.draw(benchCanvas, { colors: item.colors, seed: item.seed, style: item.style });
      const ms = Math.round(performance.now() - t0);
      benchmarks.push({ target: '4K 3840x2160', style: item.style, ms });

      const x = pad + i * (cropW + gap);
      const y = s4Top + 20;
      // Extract 1:1 feature detail crop from the 4K canvas.
      const sx = Math.max(0, Math.min(3840 - cropW, Math.floor(3840 * (item.cx ?? 0.5) - cropW * 0.5)));
      const sy = Math.max(0, Math.min(2160 - cropH, Math.floor(2160 * (item.cy ?? 0.5) - cropH * 0.5)));
      sctx.drawImage(benchCanvas, sx, sy, cropW, cropH, x, y, cropW, cropH);
      sctx.strokeStyle = 'rgba(255,255,255,0.12)';
      sctx.strokeRect(x + 0.5, y + 0.5, cropW - 1, cropH - 1);

      drawSwatches(x, y + cropH + 10, item.colors);
      sctx.fillStyle = '#d8d6cc';
      sctx.font = '500 13px system-ui, -apple-system, sans-serif';
      sctx.fillText(`${item.label}  (${ms} ms at 4K)`, x + 72, y + cropH + 21);

      if (wantInspect) {
        // Also save a clean 1280x720 preview of each 4K render for close visual review.
        const prev = document.createElement('canvas');
        prev.width = 1280;
        prev.height = 720;
        prev.getContext('2d').drawImage(benchCanvas, 0, 0, 1280, 720);
        inspectImages.push({
          name: `4k-full-${item.style}.jpg`,
          dataUrl: prev.toDataURL('image/jpeg', 0.92)
        });
      }
    }

    // Release 4K buffer before encoding final sheet.
    benchCanvas.width = 1;
    benchCanvas.height = 1;

    return {
      width: sheetW,
      height: sheetH,
      benchmarks,
      sheetDataUrl: sheet.toDataURL('image/jpeg', 0.92),
      inspectImages
    };
  }, {
    showcasePalettes,
    seedVariations,
    phoneShowcase,
    crops4k,
    wantInspect: Boolean(inspectDir)
  });

  if (pageErrors.length) {
    throw new Error(`Page errors:\n${pageErrors.join('\n')}`);
  }

  await mkdir(dirname(outPath), { recursive: true });
  const jpgBytes = Buffer.from(result.sheetDataUrl.split(',')[1], 'base64');
  await writeFile(outPath, jpgBytes);
  console.log(`Wrote contact sheet: ${outPath} (${result.width}x${result.height}, ${(jpgBytes.length / 1024).toFixed(0)} KB)`);

  if (inspectDir) {
    await mkdir(inspectDir, { recursive: true });
    for (const img of result.inspectImages) {
      const buf = Buffer.from(img.dataUrl.split(',')[1], 'base64');
      await writeFile(join(inspectDir, img.name), buf);
    }
    console.log(`Wrote ${result.inspectImages.length} inspection previews to ${inspectDir}`);
  }

  console.log('\nRender Benchmarks (headless Chromium):');
  for (const b of result.benchmarks) {
    console.log(`  ${b.target.padEnd(20)} ${b.style.padEnd(12)} ${String(b.ms).padStart(5)} ms`);
  }
} finally {
  await browser.close();
}
