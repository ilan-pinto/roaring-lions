/**
 * The explosive-device hero sheet (GH-7 S6, GH-2829): what the tech-artist judges before devices ship in a mission.
 * A found device and a suspected one at play zoom and close up, under each of the four colour-vision settings (the four
 * team-colour sets, `reserved.team.variants`), and a detonation in the pilot's own dusk light -- all on the REAL mission,
 * `beit_sahwan_4_subterranean`, whose `devices` block places the belt this photographs.
 *
 *   cd tools && npx tsx src/perf/device-captures.ts <out dir> [--only=marks|blast] [--gpu=metal|swiftshader] [--port=5251] [--attach]
 *
 * It serves its own tree on `--port=<n>` (else DEVICE_CAPTURE_PORT, else 5251; never 5177, the lead's) or drives one you
 * started (`--attach`). Music is off before boot (`musicOffInitScript`), one browser, headless, Metal by default on macOS.
 *
 * Staging, all through the sim's own rules (nothing here sets a contact level by hand: `revealDevice` is load-time only):
 * the frame loop is frozen and the sim stepped by hand; enemies within 4 tiles of the belt are removed (`debugKill`, a
 * scene-setting shortcut, so the marks are not hidden behind a firefight); a Yahalom team placed 3 tiles from device 0
 * FINDS it with its search, and a rifle squad 2 tiles from device 1 SUSPECTS it with its eyes. The pit-gate device (2)
 * stays unknown and draws nothing. The blast is device 1 going off under a carrier driven onto it, photographed on a
 * frame ladder with the sim stepped in lockstep (one tick every third 60 fps frame).
 */
import { chromium, type Page } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { dismissDeployGate } from '../golden-diff/capture-guard';
import { FREEZE_FRAME_LOOP_SCRIPT } from '../golden-diff/capture-protocol';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPortOrAttach, refuseRetiredBaseUrl } from '../ui-review/port';

const MISSION = 'beit_sahwan_4_subterranean';
/** The belt, by device index, as the mission places it (tile centres). `bs4_devices.test.ts` pins the same three. */
const BELT = [
  { d: 0, x: 38.5, y: 21.5 },
  { d: 1, x: 38.5, y: 18.5 },
] as const;
const CVD_KINDS = ['default', 'deuteranopia', 'protanopia', 'tritanopia'] as const;
/** Frames after the trigger tick at which the blast is photographed: about 33 ms, 0.1 s, 0.25 s, 0.6 s, 1.5 s and 4 s. */
const BLAST_FRAMES = [2, 6, 15, 36, 90, 240] as const;
const FIXED = 65536;

interface LionsWindow {
  __lions: {
    step(n: number): number;
    renderer: { camera: { x: number; y: number; zoom: number }; frame(a: number, dt: number): void };
    sim: {
      entityCount: number;
      unitTypes: { id: string }[];
      state: { alive: Uint8Array; side: Uint8Array; posX: Int32Array; posY: Int32Array };
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      debugKill(id: number): void;
      deviceAlive(d: number): boolean;
      deviceContactLevel(side: number, d: number): 0 | 1 | 2;
    };
  };
}
type W = LionsWindow;

const TAG = 'device-captures';
const argv = process.argv.slice(2);
refuseRetiredBaseUrl(TAG, argv);
const [outArg] = argv.filter((a) => !a.startsWith('--'));
if (!outArg) {
  console.error('usage: device-captures.ts <out dir> [--only=marks|blast] [--gpu=metal|swiftshader] [--port=<n>] [--attach]');
  process.exit(2);
}
const out = path.resolve(outArg);
const only = argv.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? '';
const wants = (job: string): boolean => only === '' || only === job;
const { port } = await claimPortOrAttach(TAG, 'DEVICE_CAPTURE_PORT', 5251);
fs.mkdirSync(out, { recursive: true });
const stopServer = devServerStopper(
  await ensureDevServer(port, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'), TAG),
  TAG
);
const base = `http://localhost:${port}`;
const gpu = resolveGpuBackend(process.argv, process.platform);
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(gpu) });
console.log(`[${TAG}] gpu ${gpu}, 1440x900 DPR 1, mission ${MISSION}`);

/** `WEBGL_debug_renderer_info`'s renderer string, read on the first boot and printed in the sheet's conditions. */
let gpuString = '';

async function boot(colorVision: (typeof CVD_KINDS)[number]): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.addInitScript(musicOffInitScript({}, {}, { colorVision }));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('  page:', msg.text());
  });
  await page.goto(`${base}/?mission=${MISSION}`, { waitUntil: 'load', timeout: 120_000 });
  await dismissDeployGate(page, MISSION, { selectorTimeoutMs: 90_000 });
  await page.waitForFunction(() => !!(window as unknown as W).__lions?.renderer, null, { timeout: 90_000 });
  await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);
  if (gpuString === '') {
    gpuString = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
    });
    console.log(`[${TAG}] WEBGL_debug_renderer_info: ${gpuString}`);
    if (gpu === 'metal' && (/swiftshader|llvmpipe|software/i.test(gpuString) || gpuString === 'unknown')) {
      throw new Error(`asked for Metal, the page renders on "${gpuString}"`);
    }
  }
  const cvd = await page.evaluate(() => document.documentElement.dataset.cvd);
  if (cvd !== colorVision) throw new Error(`asked for colour vision ${colorVision}, the page reads ${cvd}`);
  return page;
}

/** Spawns `typeId` for side 0 at tile (x, y). */
async function spawn(page: Page, typeId: string, x: number, y: number): Promise<number> {
  return page.evaluate(
    ([t, px, py, f]) => {
      const L = (window as unknown as W).__lions;
      const idx = L.sim.unitTypes.findIndex((u) => u.id === t);
      if (idx < 0) throw new Error(`no unit type ${t}`);
      return L.sim.spawn(idx, 0, (px as number) * (f as number), (py as number) * (f as number));
    },
    [typeId, x, y, FIXED] as const
  );
}

/** Steps the sim `ticks` ticks, three presentation frames to a tick (20 Hz under 60 fps). */
async function lockstep(page: Page, ticks: number): Promise<void> {
  await page.evaluate((n) => {
    const L = (window as unknown as W).__lions;
    for (let t = 0; t < n; t++) {
      L.step(1);
      for (let f = 0; f < 3; f++) L.renderer.frame(1, 1000 / 60);
    }
  }, ticks);
}

async function cam(page: Page, x: number, y: number, zoom: number): Promise<void> {
  await page.evaluate(
    ([cx, cy, cz]) => {
      const L = (window as unknown as W).__lions;
      L.renderer.camera.x = cx;
      L.renderer.camera.y = cy;
      L.renderer.camera.zoom = cz;
      for (let f = 0; f < 3; f++) L.renderer.frame(1, 0);
    },
    [x, y, zoom]
  );
}

async function shot(page: Page, name: string): Promise<string> {
  const file = path.join(out, `${name}.png`);
  await page.screenshot({ path: file });
  console.log('saved', file);
  return file;
}

/** Clears the belt of enemies, then stages one found and one suspected device through the sim's own contact ladder. */
async function stageBelt(page: Page): Promise<void> {
  await page.evaluate(
    ([belt, f]) => {
      const L = (window as unknown as W).__lions;
      const s = L.sim.state;
      for (let i = 0; i < L.sim.entityCount; i++) {
        if (s.alive[i] !== 1 || s.side[i] !== 1) continue;
        const near = (belt as { x: number; y: number }[]).some((b) => Math.hypot(s.posX[i] / (f as number) - b.x, s.posY[i] / (f as number) - b.y) < 4);
        if (near) L.sim.debugKill(i);
      }
    },
    [BELT as unknown as { x: number; y: number }[], FIXED] as const
  );
  await spawn(page, 'yahalom_squad', BELT[0].x - 3, BELT[0].y); // 3 tiles: inside the 4-tile search
  await spawn(page, 'inf_squad', BELT[1].x - 2, BELT[1].y); // 2 tiles: inside the 3-tile eyes, no search
  for (let n = 0; n < 40; n++) {
    await lockstep(page, 5);
    const lv = await page.evaluate(() => [0, 1].map((d) => (window as unknown as W).__lions.sim.deviceContactLevel(0, d)));
    if (lv[0] === 2 && lv[1] >= 1) {
      console.log(`  belt staged after ${(n + 1) * 5} ticks: device 0 level ${lv[0]}, device 1 level ${lv[1]}`);
      return;
    }
  }
  throw new Error('the belt never reached found + suspected in 200 ticks');
}

const sheet: { row: string; label: string; file: string }[] = [];

if (wants('marks')) {
  for (const kind of CVD_KINDS) {
    const page = await boot(kind);
    await stageBelt(page);
    await cam(page, 38.5, 20, 1.0);
    sheet.push({ row: `marks ${kind}`, label: 'belt z1', file: await shot(page, `marks-${kind}-z1`) });
    for (const b of BELT) {
      await cam(page, b.x, b.y, 2.5);
      sheet.push({ row: `marks ${kind}`, label: `device ${b.d} z2.5`, file: await shot(page, `marks-${kind}-d${b.d}-z2.5`) });
    }
    await page.close();
  }
}

if (wants('blast')) {
  const page = await boot('default');
  await stageBelt(page);
  // A carrier set down ON device 1: the next tick it is a unit on the ground inside the trigger radius.
  await spawn(page, 'apc_eitan', BELT[1].x, BELT[1].y);
  await cam(page, BELT[1].x, BELT[1].y, 1.6);
  let frame = 0;
  let tick = 0;
  for (const want of BLAST_FRAMES) {
    while (frame < want) {
      await page.evaluate((stepNow) => {
        const L = (window as unknown as W).__lions;
        if (stepNow) L.step(1);
        L.renderer.frame(1, 1000 / 60);
      }, frame % 3 === 0);
      if (frame % 3 === 0) tick++;
      frame++;
    }
    const alive = await page.evaluate(() => (window as unknown as W).__lions.sim.deviceAlive(1));
    if (alive) throw new Error(`device 1 still armed ${tick} ticks after a carrier was set on it`);
    const ms = Math.round((frame * 1000) / 60);
    sheet.push({ row: 'blast (dusk)', label: `+${ms} ms`, file: await shot(page, `blast-${String(ms).padStart(4, '0')}ms`) });
  }
  await cam(page, BELT[1].x, BELT[1].y, 1.0);
  sheet.push({ row: 'blast (dusk)', label: 'after z1', file: await shot(page, 'blast-after-z1') });
  await page.close();
}

// The contact sheet: one row a scene, laid out by the browser and photographed once.
const rows = [...new Set(sheet.map((s) => s.row))]
  .map(
    (row) =>
      `<tr><th style="text-align:left;padding:4px">${row}</th>` +
      sheet
        .filter((s) => s.row === row)
        .map((s) => `<td><img src="${pathToFileURL(s.file).href}" style="width:432px;height:270px;object-fit:cover"><div>${s.label}</div></td>`)
        .join('') +
      '</tr>'
  )
  .join('');
const sheetHtml = path.join(out, 'device-sheet.html');
fs.writeFileSync(
  sheetHtml,
  `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111;color:#ddd;font:12px sans-serif"><div style="padding:6px">GH-7 S6 devices, ${MISSION}, gpu ${gpu} (${gpuString}), 1440x900 DPR 1, music off</div><table style="border-collapse:collapse">${rows}</table>`
);
// music-off: exempt -- a static file:// contact sheet, not the game.
const sheetPage = await browser.newPage({ viewport: { width: 1900, height: 1200 }, deviceScaleFactor: 1 });
await sheetPage.goto(pathToFileURL(sheetHtml).href, { waitUntil: 'load' });
await sheetPage.waitForTimeout(500);
await sheetPage.screenshot({ path: path.join(out, 'device-sheet.png'), fullPage: true });
console.log('saved', path.join(out, 'device-sheet.png'));
await sheetPage.close();

await browser.close();
stopServer();
