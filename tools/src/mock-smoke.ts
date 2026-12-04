import { chromium } from 'playwright';
import { musicOffInitScript } from './ui-review/music-off';
const out = process.argv[2]!;
const variants = ['look=2', 'look=1', 'look=0&mark=stencil', 'look=0&mark=cloth'];
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
for (const v of variants) {
  const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(musicOffInitScript());
  const errs: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || /shader|GLSL|program/i.test(m.text())) errs.push(m.text().slice(0, 300)); });
  await page.goto(`http://localhost:5191/?sandbox=beit_sahwan_outskirts&${v}`);
  await page.waitForFunction(() => (window as any).__lions !== undefined, null, { timeout: 90000 });
  await page.evaluate(() => (window as any).__lions.step(5));
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${out}/smoke_${v.replace(/[=&]/g, '_')}.png` });
  console.log(v, 'errors:', errs.length, errs.slice(0, 3));
  await page.close();
}
await b.close();
