// node Tools/Atlas/portable.mjs, then node Tools/Atlas/wallpaper-smoke.mjs [portable file] [sample directory]
import { strict as assert } from 'node:assert';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile, mkdir } from 'node:fs/promises';
const {chromium} = await import(process.env.PLAYWRIGHT ?? 'playwright');
const file = pathToFileURL(resolve(process.argv[2] || 'output/Follow-a-color.html')).href;
const out = process.argv[3];
if (out) await mkdir(out, {recursive:true});
const browser = await chromium.launch({executablePath:process.env.CHROME, args:['--disable-dev-shm-usage']});
try {
  for (const [width,height] of [[1120,748],[360,760],[320,568]]) {
    const page = await browser.newPage({viewport:{width,height},reducedMotion:'reduce',colorScheme:width===360?'dark':'light'});
    const errors=[];
    page.on('pageerror', err=>errors.push(err.message));
    page.on('console', m=>{if(m.type()==='error')errors.push(m.text().slice(0,170))});
    page.on('request', r=>{if(!/^(file|data|blob):/.test(r.url())) errors.push(r.url())});
    page.setDefaultTimeout(12000);
    if(width===320)await page.addInitScript(()=>{window.Worker=undefined});
    await page.goto(file);
    try {
      const open = page.getByRole('button',{name:'Make a wallpaper'});
      await open.click();
      const save = page.locator('.print-save');
      await page.waitForSelector('.print-save:enabled');
      const canvas = page.locator('.print-wall canvas');
      const print = () => canvas.evaluate(c=>c.toDataURL());
      const original = await print();
      const next=page.getByRole('button',{name:'Next variation'});
      const previous=page.getByRole('button',{name:'Previous variation'});
      await previous.click();
      await page.waitForSelector('.print-save:enabled');
      assert.match(await page.locator('.edition output').innerText(),/99/);
      assert.notEqual(await print(), original);
      await next.click();
      await page.waitForSelector('.print-save:enabled');
      assert.equal(await print(), original);
      if (out) await page.screenshot({path:join(out,'Wallpaper-'+width+'.png')});
      assert.equal(await page.locator('.print-room').evaluate(e=>e.scrollWidth-e.clientWidth),0);
      await page.locator('#print-palette input').last().check();
      await page.waitForSelector('.print-save:enabled');
      assert.notEqual(await print(), original);
      if(width===1120){
        // Finish resizing while a full-size print is being rendered.
        await save.click();
        await page.locator('#print-shape input').first().check();
        await page.waitForSelector('.print-save:enabled');
      }
      const [style,screen,w,h]=width===1120?['woodblock','wide',3840,2160]:width===360?['veil','phone',1440,3120]:['marbled','square',2160,2160];
      await page.locator('#print-technique input[value="'+style+'"]').check();
      await page.locator('#print-shape input[value="'+screen+'"]').check();
      const before=Date.now();
      const downloading = page.waitForEvent('download',{timeout:90000});
      await save.click();
      const download=await downloading;
      assert(download.suggestedFilename().endsWith(style+'-1-'+screen+'.png'));
      const bytes=await readFile(await download.path());
      assert.equal(bytes.subarray(1,4).toString(),'PNG');
      assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[w,h]);
      if(out)await download.saveAs(join(out,download.suggestedFilename()));
      console.log(width,style,screen,w,h,bytes.length,'bytes',Date.now()-before,'ms');
      await page.keyboard.press('Escape');
      await page.locator('.print-room').waitFor({state:'hidden'});
      assert(await open.evaluate(button=>document.activeElement===button));
      assert.equal(await canvas.evaluate(c=>c.width),0);
      await page.locator('.walls').evaluate(node=>node.scrollIntoView({block:'center'}));
      await page.locator('.only').click();
      await page.waitForSelector('.wall .art canvas');
      assert.deepEqual(errors,[]);
    } catch (error) {
      if(out)await page.screenshot({path:join(out,'Failed-'+width+'.png')});
      console.log(errors.slice(0,3)); throw error;
    } finally {
      await page.close();
    }
  }
}finally{
  await browser.close();
}
