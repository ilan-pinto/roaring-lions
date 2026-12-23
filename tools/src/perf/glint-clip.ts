/**
 * GH-1361 slice 2: the sun glitter on water in motion, without | with, side by side (report-only).
 *
 * The frame loop is dropped at boot; the sim is stepped at its 20 Hz and the renderer drawn at 60 frames a second on the sim clock, so
 * the clip runs at real speed whatever the machine does. Each moment is drawn TWICE: first with the water glitter's gain at 0, then the
 * same instant again (zero elapsed time) with it. Only the water glitter differs: the metal's glint is on in both.
 * One device pixel of a DPR 2 canvas is one pixel of the clip; nothing is scaled.
 *
 *   cd tools && npx tsx src/perf/glint-clip.ts --out=<dir> --port=5264 [--test] [--seconds=9]
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { ensureDevServer, readUnmaskedRenderer, stopDevServer } from '../golden-diff/browser';
import { BOOT_FREEZE_INIT_SCRIPT, BOOT_SETTLE_SCRIPT, FREEZE_FRAME_LOOP_SCRIPT, hideHudExceptCanvas, INSIGNIA_READY_SCRIPT, WRECKS_READY_SCRIPT } from '../golden-diff/capture-protocol';
import { musicOffInitScript } from '../ui-review/music-off';

const arg = (n: string, d: string): string => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const OUT = path.resolve(arg('out', 'dist-glint'));
const PORT = Number(arg('port', '5264'));
const SECONDS = Number(arg('seconds', '9'));
const TEST = process.argv.includes('--test');
/** Camera centre in tiles, zoom, and the crop's top left corner in CSS pixels of the 1440x900 canvas. */
const VIEWS = [
  { id: 'z1', x: 17, y: 39, zoom: 1, left: Number(arg('l1', '560')), top: Number(arg('t1', '200')) },
  { id: 'z2.5', x: 16, y: 42, zoom: 2.5, left: Number(arg('l2', '480')), top: Number(arg('t2', '180')) },
];
const W = 960, H = 1080;

fs.mkdirSync(OUT, { recursive: true });
const server = await ensureDevServer(PORT, path.resolve(process.cwd(), '..'), 'glint-clip');
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--disable-gpu-sandbox'] });
try {
  const gpu = await readUnmaskedRenderer(browser);
  if (!/Metal/i.test(gpu)) throw new Error(`asked for Metal, got ${gpu}`);
  console.log(gpu);
  for (const v of VIEWS) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
    page.setDefaultTimeout(120_000);
    await page.addInitScript(musicOffInitScript({}, { quality: 'high' }));
    await page.addInitScript(BOOT_FREEZE_INIT_SCRIPT);
    await page.goto(`http://localhost:${PORT}/?sandbox=ein_qasab`, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof (window as unknown as { __lions?: unknown }).__lions !== 'undefined');
    await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
    await page.evaluate(() => document.fonts.ready);
    console.log(v.id, await page.evaluate(INSIGNIA_READY_SCRIPT), await page.evaluate(WRECKS_READY_SCRIPT), await page.evaluate(BOOT_SETTLE_SCRIPT));
    await page.evaluate(hideHudExceptCanvas);
    const info = await page.evaluate(`(() => {
      const L = window.__lions, r = L.renderer; L.sel([]);
      const g = r.groundMat.uniforms.uGlitterGain; if (!g) throw new Error('this ground has no water glitter');
      const real = r.writeGlitterGain.bind(r); let on = true;
      r.writeGlitterGain = () => { real(); if (!on) g.value = 0; };
      L.step(100 - L.sim.tickCount);
      Object.assign(r.camera, { x: ${v.x}, y: ${v.y}, zoom: ${v.zoom} });
      for (let i = 0; i < 20; i++) r.frame(1, 50);
      const c = document.createElement('canvas'); c.width = ${W * 2}; c.height = ${H}; const x = c.getContext('2d');
      const label = (t, at) => { x.font = '600 26px Helvetica'; const w = x.measureText(t).width; x.fillStyle = 'rgba(0,0,0,.62)'; x.fillRect(at + 16, 16, w + 28, 42); x.fillStyle = '#fff'; x.fillText(t, at + 30, 46); };
      const arm = (want, alpha, dt, at) => { on = want; r.frame(alpha, dt); if ((g.value > 0) !== want) throw new Error('gain ' + g.value + ', wanted ' + want); x.drawImage(r.canvas, ${v.left * 2}, ${v.top * 2}, ${W}, ${H}, at, 0, ${W}, ${H}); };
      window.__clip = (k) => { if (k % 3 === 0) L.step(1); const alpha = (k % 3) / 3;
        arm(false, alpha, 1000 / 60, 0); arm(true, alpha, 0, ${W});
        label('without', 0); label('with, zoom ${v.zoom}', ${W}); x.fillStyle = '#111'; x.fillRect(${W - 2}, 0, 4, ${H});
        return c.toDataURL('image/png').split(',')[1]; };
      window.__full = (want) => { on = want; r.frame(1, 0); return r.canvas.toDataURL('image/png').split(',')[1]; };
      on = true; r.frame(1, 0); return { tick: L.sim.tickCount, gain: g.value, canvas: [r.canvas.width, r.canvas.height] };
    })()`);
    console.log(v.id, JSON.stringify(info));
    if (TEST) {
      for (const want of [false, true]) fs.writeFileSync(path.join(OUT, `test-${v.id}-${want ? 'with' : 'without'}.png`), Buffer.from((await page.evaluate(`window.__full(${want})`)) as string, 'base64'));
    } else {
      const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '60', '-c:v', 'png', '-i', '-', '-c:v', 'libx264rgb', '-qp', '0', '-preset', 'ultrafast', path.join(OUT, `raw-${v.id}.mkv`)], { stdio: ['pipe', 'inherit', 'inherit'] });
      const t = Date.now();
      for (let k = 0; k < SECONDS * 60; k++) {
        const ok = ff.stdin.write(Buffer.from((await page.evaluate(`window.__clip(${k})`)) as string, 'base64'));
        if (!ok) await once(ff.stdin, 'drain');
        if (k % 120 === 0) console.log(v.id, k, `${((Date.now() - t) / 1000).toFixed(0)} s`);
      }
      ff.stdin.end();
      const [code] = (await once(ff, 'close')) as [number];
      if (code !== 0) throw new Error(`ffmpeg exit ${code}`);
    }
    console.log(v.id, 'page errors:', errs.length, errs.slice(0, 3));
    await page.close();
  }
} finally {
  await browser.close();
  stopDevServer(server, 'glint-clip');
}
process.exit(0);
