/**
 * The explosive-device hero sheet (GH-7 S6, GH-2829): what the tech-artist judges before devices ship in a mission.
 * A found device and a suspected one at play zoom and close up, under each of the four colour-vision settings (the four
 * team-colour sets, `reserved.team.variants`), a team defusing one, and a detonation in the pilot's own dusk light -- all on the REAL mission,
 * `beit_sahwan_4_subterranean`, whose `devices` block places the belt this photographs.
 *
 *   cd tools && npx tsx src/perf/device-captures.ts <out dir> [--only=marks,house,defuse,blast] [--cvd=default] [--gpu=metal|swiftshader] [--port=5251] [--attach]
 *
 * It serves its own tree on `--port=<n>` (else DEVICE_CAPTURE_PORT, else 5251; never 5177, the lead's) or drives one you
 * started (`--attach`). Music is off before boot (`musicOffInitScript`), one browser, headless, Metal by default on macOS.
 *
 * Staging, all through the sim's own rules (nothing here sets a contact level by hand: `revealDevice` is load-time only):
 * the frame loop is frozen and the sim stepped by hand; every enemy is removed as it appears (`debugKill`, a
 * scene-setting shortcut, so no firefight stands in the picture); a Yahalom team placed 3 tiles from device 0
 * FINDS it with its search, and a rifle squad 2 tiles from device 1 SUSPECTS it with its eyes. The pit-gate device (2)
 * stays unknown and draws nothing. The defuse is that Yahalom team under a real `defuse` order, half way through its clock. The blast is device 1 going off under a carrier driven onto it, photographed on a
 * frame ladder with the sim stepped in lockstep (one tick every third 60 fps frame), its fireball frame at play zoom and close up too.
 * Two more pictures put a suspected UNIT beside the suspected device, since both wear a hollow diamond: one in the open (`marks`),
 * and one inside the building beside the road (`house`), where a unit has neither body nor ring. Its diamond stands over the roof, but
 * only while the building's middle tile is in sight, so a recon drone hangs over it; from the road there is only the wall banner.
 *
 * Every subject sits in the middle of the ground the store panel and the minimap leave free (`SUBJECT`), and every picture is saved twice:
 * the whole frame, and a crop round the subject (`<name>-crop.png`), which is what the sheet shows, a play-zoom crop at twice its size.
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
/** Where the subject stands in the 1440x900 frame: half way between the store panel's edge (x 324) and the right edge, mid height. */
const SUBJECT = { x: 882, y: 430 } as const;
/** A cell of the sheet, pixels. A crop is this size, or half of it at play zoom, where the sheet doubles it. */
const CELL = { w: 480, h: 300 } as const;

interface LionsWindow {
  __lions: {
    step(n: number): number;
    renderer: { camera: { x: number; y: number; zoom: number }; frame(a: number, dt: number): void; isVisible(x: number, y: number): boolean; worldToScreen(wx: number, wy: number): { x: number; y: number } };
    sim: {
      entityCount: number;
      unitTypes: { id: string; hp: number; defuseTicks: number }[];
      defuseTicks: Int32Array;
      defuseTarget(id: number): number;
      queueCommand(c: { kind: 'defuse'; ids: number[]; device: number } | { kind: 'garrison'; ids: number[]; structure: number }): void;
      structureCount: number;
      structures: { cx: Int32Array; cy: Int32Array };
      state: { garrisonedIn: Int32Array; alive: Uint8Array; hp: Int32Array; side: Uint8Array; typeIdx: Uint16Array; posX: Int32Array; posY: Int32Array };
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      debugKill(id: number): void;
      deviceAlive(d: number): boolean;
      contactLevel(side: number, id: number): number;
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
  console.error('usage: device-captures.ts <out dir> [--only=marks,house,defuse,blast] [--cvd=default] [--gpu=metal|swiftshader] [--port=<n>] [--attach]');
  process.exit(2);
}
const out = path.resolve(outArg);
const only = argv.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? '';
const cvdArg = argv.find((a) => a.startsWith('--cvd='))?.slice('--cvd='.length);
const cvdKinds = cvdArg === undefined ? CVD_KINDS : CVD_KINDS.filter((k) => k === cvdArg);
if (cvdKinds.length === 0) {
  console.error(`--cvd=${cvdArg}: want one of ${CVD_KINDS.join(', ')}`);
  process.exit(2);
}
const wants = (job: string): boolean => only === '' || only.split(',').includes(job);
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

/** Spawns `typeId` for `side` (0, the player) at tile (x, y). */
async function spawn(page: Page, typeId: string, x: number, y: number, side = 0): Promise<number> {
  return page.evaluate(
    ([t, px, py, f, sd]) => {
      const L = (window as unknown as W).__lions;
      const idx = L.sim.unitTypes.findIndex((u) => u.id === t);
      if (idx < 0) throw new Error(`no unit type ${t}`);
      return L.sim.spawn(idx, sd as number, (px as number) * (f as number), (py as number) * (f as number));
    },
    [typeId, x, y, FIXED, side] as const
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

/** Kills every enemy alive now. Called before each step of a scene, because the mission keeps bringing them on (tunnel mouths, waves):
 *  a firefight shot the engineers down to a fifth of their health, and its explosions stood beside the device's. */
async function clearEnemies(page: Page): Promise<void> {
  await page.evaluate(() => {
    const { sim } = (window as unknown as W).__lions;
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] === 1 && sim.state.side[i] === 1) sim.debugKill(i);
  });
}

/** Steps the sim alone, then draws a few lockstep ticks: a long wait costs no frames (a software renderer draws about one a second). */
async function skip(page: Page, ticks: number): Promise<void> {
  await clearEnemies(page);
  await page.evaluate((n) => void (window as unknown as W).__lions.step(n), ticks);
}

/** Puts the camera at (cx, cy), draws, and answers where tile (x, y) is in the frame. No inner function in the callback: the
 *  TypeScript runner would wrap a named one in a `__name` call, which the page does not have. */
async function project(page: Page, cx: number, cy: number, zoom: number, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([camX, camY, camZoom, tx, ty]) => {
      const { renderer: R } = (window as unknown as W).__lions;
      R.camera.x = camX;
      R.camera.y = camY;
      R.camera.zoom = camZoom;
      for (let f = 0; f < 3; f++) R.frame(1, 0);
      return R.worldToScreen(tx, ty);
    },
    [cx, cy, zoom, x, y]
  );
}

/** Puts tile (x, y) at `SUBJECT` in the frame: the camera goes to the tile, then a tile along each axis to read back what a step
 *  moves in the frame, and then by the difference. Refuses if the subject did not land there. */
async function cam(page: Page, x: number, y: number, zoom: number): Promise<void> {
  const p0 = await project(page, x, y, zoom, x, y);
  const px = await project(page, x + 1, y, zoom, x, y);
  const py = await project(page, x, y + 1, zoom, x, y);
  const [a, b, c, d] = [px.x - p0.x, py.x - p0.x, px.y - p0.y, py.y - p0.y];
  const [ex, ey] = [SUBJECT.x - p0.x, SUBJECT.y - p0.y];
  const det = a * d - b * c;
  const at = await project(page, x + (ex * d - b * ey) / det, y + (a * ey - ex * c) / det, zoom, x, y);
  if (!(Math.hypot(at.x - SUBJECT.x, at.y - SUBJECT.y) < 3)) throw new Error(`tile (${x}, ${y}) landed at (${at.x.toFixed(0)}, ${at.y.toFixed(0)}), wanted (${SUBJECT.x}, ${SUBJECT.y})`);
}

const sheet: { row: string; label: string; file: string }[] = [];

/** Photographs the frame, and the subject's crop; the crop goes on the sheet. `zoom` is the camera's: 1 is play zoom, cropped at half size. */
async function shot(page: Page, name: string, zoom: number, row: string, label: string): Promise<void> {
  const file = path.join(out, `${name}.png`);
  const crop = path.join(out, `${name}-crop.png`);
  const k = zoom <= 1 ? 0.5 : 1;
  const [w, h] = [CELL.w * k, CELL.h * k];
  // The mission's title card (`titleCard`, ui/motion.ts) leaves on a real-time timer, and on Metal the first scenes are staged before it goes.
  await page.waitForFunction(() => document.querySelector('.rl-titlecard') === null, null, { timeout: 60_000 });
  // 3 minutes: Playwright's 30 s ran out on SwiftShader with the CPU shared (GH-2829).
  await page.screenshot({ path: file, timeout: 180_000 });
  await page.screenshot({ path: crop, timeout: 180_000, clip: { x: SUBJECT.x - w / 2, y: SUBJECT.y - h / 2, width: w, height: h } });
  console.log('saved', file, 'and its crop');
  sheet.push({ row, label, file: crop });
}

/** Clears the map of enemies, then stages one found and one suspected device through the sim's own contact ladder. Returns the engineers. */
async function stageBelt(page: Page): Promise<number> {
  await clearEnemies(page);
  const team = await spawn(page, 'yahalom_squad', BELT[0].x - 3, BELT[0].y); // 3 tiles: inside the 4-tile search
  await spawn(page, 'inf_squad', BELT[1].x - 2, BELT[1].y); // 2 tiles: inside the 3-tile eyes, no search
  for (let n = 0; n < 40; n++) {
    await skip(page, 5);
    const lv = await page.evaluate(() => [0, 1].map((d) => (window as unknown as W).__lions.sim.deviceContactLevel(0, d)));
    if (lv[0] === 2 && lv[1] >= 1) {
      console.log(`  belt staged after ${(n + 1) * 5} ticks: device 0 level ${lv[0]}, device 1 level ${lv[1]}`);
      await lockstep(page, 4);
      return team;
    }
  }
  throw new Error('the belt never reached found + suspected in 200 ticks');
}

/** A suspected enemy unit three tiles from the suspected device, photographed on the tick it becomes suspected (a second later it is
 *  identified). An air-defence team: it has nothing to fire at the ground with. */
async function besideAUnit(page: Page): Promise<void> {
  const unit = await spawn(page, 'manpad_team', BELT[1].x + 3, BELT[1].y, 1);
  for (let n = 0; n < 200; n++) {
    await page.evaluate(() => void (window as unknown as W).__lions.step(1));
    const lv = await page.evaluate((id) => (window as unknown as W).__lions.sim.contactLevel(0, id), unit);
    if (lv === 2) throw new Error('the enemy team went from unseen to identified in one tick');
    if (lv === 1) {
      console.log(`  the enemy team is suspected ${n + 1} ticks after it came`);
      for (const z of [1.0, 2.5]) {
        await cam(page, BELT[1].x + 1.5, BELT[1].y, z);
        await shot(page, `marks-unit-beside-z${z}`, z, 'suspected device (left), suspected unit (right)', `z${z}`);
      }
      return;
    }
  }
  throw new Error('the enemy team was never suspected in 200 ticks');
}

/** The building beside device 1, by its centre: `s` tiles 35 to 37 by 18 to 20 of `beit_sahwan_4`. */
const HOUSE = { x: 36.5, y: 19.5 } as const;

/** A suspected enemy team INSIDE the building beside the suspected device. Our squad suspects the device from its far side and is taken
 *  away; only then does the team come, behind the building, and go in, and a recon drone over the roof. Photographed on the first tick
 *  the team is suspected with the building's middle in sight (a second later it is identified). */
async function insideTheHouse(page: Page): Promise<void> {
  await clearEnemies(page);
  const scout = await spawn(page, 'inf_squad', BELT[1].x + 2, BELT[1].y);
  let device = 0;
  for (let n = 0; n < 40 && device === 0; n++) {
    await skip(page, 5);
    device = await page.evaluate(() => (window as unknown as W).__lions.sim.deviceContactLevel(0, 1));
  }
  if (device !== 1) throw new Error(`the device is at level ${device}, wanted suspected (1)`);
  await page.evaluate((id) => (window as unknown as W).__lions.sim.debugKill(id), scout);
  const unit = await spawn(page, 'rpg_team', HOUSE.x - 2.5, HOUSE.y, 1);
  await page.evaluate(
    ([id, x, y]) => {
      const { sim } = (window as unknown as W).__lions;
      let house = -1;
      for (let s = 0; s < sim.structureCount; s++) if (Math.hypot(sim.structures.cx[s] / 65536 - x, sim.structures.cy[s] / 65536 - y) < 1.1) house = s;
      if (house < 0) throw new Error(`no building at (${x}, ${y})`);
      sim.queueCommand({ kind: 'garrison', ids: [id], structure: house });
    },
    [unit, HOUSE.x, HOUSE.y] as const
  );
  let drone = false;
  for (let n = 0; n < 400; n++) {
    const at = await page.evaluate(([id, hx, hy]) => {
      const L = (window as unknown as W).__lions;
      const st = L.sim.state;
      for (let i = 0; i < L.sim.entityCount; i++) if (i !== id && st.alive[i] === 1 && st.side[i] === 1) L.sim.debugKill(i);
      L.step(1);
      L.renderer.frame(1, 1000 / 60);
      return { inside: L.sim.state.garrisonedIn[id] >= 0, unit: L.sim.contactLevel(0, id), device: L.sim.deviceContactLevel(0, 1), seen: L.renderer.isVisible(hx, hy) };
    }, [unit, HOUSE.x, HOUSE.y] as const);
    if (at.unit === 2) throw new Error(`the enemy team was identified after ${n + 1} ticks, inside: ${at.inside}`);
    if (at.inside && !drone) {
      await spawn(page, 'recon_drone', HOUSE.x - 1, HOUSE.y - 1);
      drone = true;
    }
    if (!at.inside || at.unit !== 1 || !at.seen) continue;
    if (at.device !== 1) throw new Error(`the device is at level ${at.device}, wanted suspected (1)`);
    console.log(`  device suspected, and the enemy team suspected inside the building ${n + 1} ticks after it came`);
    for (const z of [1.0, 2.5]) {
      await cam(page, HOUSE.x - 0.1, HOUSE.y - 1.4, z);
      await shot(page, `house-z${z}`, z, 'suspected unit in the building, suspected device beside it', `z${z}`);
    }
    return;
  }
  throw new Error('the enemy team was never suspected inside the building in 400 ticks');
}

if (wants('house')) {
  const page = await boot('default');
  await insideTheHouse(page);
  await page.close();
}

if (wants('marks')) {
  for (const kind of cvdKinds) {
    const page = await boot(kind);
    await stageBelt(page);
    await cam(page, 38.5, 20, 1.0);
    await shot(page, `marks-${kind}-z1`, 1, `marks ${kind}`, 'found (left), suspected (right), z1');
    for (const b of BELT) {
      await cam(page, b.x, b.y, 2.5);
      await shot(page, `marks-${kind}-d${b.d}-z2.5`, 2.5, `marks ${kind}`, `${b.d === 0 ? 'found' : 'suspected'} z2.5`);
    }
    if (kind === 'default') await besideAUnit(page);
    await page.close();
  }
}

if (wants('defuse')) {
  const page = await boot('default');
  const team = await stageBelt(page);
  let share = 0;
  for (let n = 0; n < 200 && share < 0.5; n++) {
    // Ordered again whenever the team holds no order, as a player clicks again: on the way it finds device 1, and a find halts it
    // and ends its order (D14), so one order alone never reaches the charge here.
    await page.evaluate((id) => {
      const s = (window as unknown as W).__lions.sim;
      if (s.defuseTarget(id) !== 0) s.queueCommand({ kind: 'defuse', ids: [id], device: 0 });
    }, team);
    await skip(page, 5);
    share = await page.evaluate((id) => {
      const s = (window as unknown as W).__lions.sim;
      return s.defuseTicks[id] / s.unitTypes[s.state.typeIdx[id]].defuseTicks;
    }, team);
  }
  if (!(share >= 0.5 && share < 1)) throw new Error(`the engineers are ${share} of the way through the defuse, wanted about half`);
  console.log(`  defusing device 0: ${(share * 100).toFixed(0)}% of the clock`);
  const hp = await page.evaluate(
    (id) => {
      const s = (window as unknown as W).__lions.sim;
      return s.state.hp[id] / s.unitTypes[s.state.typeIdx[id]].hp;
    },
    team
  );
  if (hp < 1) throw new Error(`the engineers are at ${(hp * 100).toFixed(0)}% health: something is still shooting at the scene`);
  await lockstep(page, 6);
  for (const z of [1.0, 2.5]) {
    await cam(page, BELT[0].x, BELT[0].y, z);
    await shot(page, `defuse-z${z}`, z, 'being defused', `half way, z${z}`);
  }
  await page.close();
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
      if (frame % 3 === 0) await clearEnemies(page);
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
    await shot(page, `blast-${String(ms).padStart(4, '0')}ms`, 1.6, 'blast (dusk) z1.6', `+${ms} ms`);
    // The same instant at play zoom and close up (`cam` draws at zero elapsed time, so the blast does not age).
    if (want === 6) {
      for (const z of [1.0, 2.5]) {
        await cam(page, BELT[1].x, BELT[1].y, z);
        await shot(page, `blast-0100ms-z${z}`, z, 'blast, +100 ms', `z${z}`);
      }
      await cam(page, BELT[1].x, BELT[1].y, 1.6);
    }
  }
  await cam(page, BELT[1].x, BELT[1].y, 1.0);
  await shot(page, 'blast-after-z1', 1, 'blast, +100 ms', '+4 s, z1');
  await page.close();
}

// The contact sheet: one row a scene, laid out by the browser and photographed once.
const rows = [...new Set(sheet.map((s) => s.row))]
  .map(
    (row) =>
      `<tr><th style="text-align:left;padding:4px">${row}</th>` +
      sheet
        .filter((s) => s.row === row)
        .map((s) => `<td><img src="${pathToFileURL(s.file).href}" style="width:${CELL.w}px;height:${CELL.h}px;image-rendering:pixelated"><div>${s.label}</div></td>`)
        .join('') +
      '</tr>'
  )
  .join('');
const sheetHtml = path.join(out, 'device-sheet.html');
fs.writeFileSync(
  sheetHtml,
  `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#111;color:#ddd;font:12px sans-serif"><div style="padding:6px">GH-7 S6 devices, ${MISSION}, gpu ${gpu} (${gpuString}), 1440x900 DPR 1, music off; crops, z1 shown at twice its size</div><table style="border-collapse:collapse">${rows}</table>`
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
