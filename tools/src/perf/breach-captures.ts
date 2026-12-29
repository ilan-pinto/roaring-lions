/**
 * The breach's picture, before and after (GH-3031 slice 3): the door cut and the dust a team's breach leaves in a held
 * house, photographed through the live renderer. Slice 3's hole and dust are presentation, and no golden scenario
 * breaches, so this is the only place anybody sees them.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/breach-captures.ts <out dir> [--port=5191] [--gpu=metal|swiftshader] [--attach] [--no-look]
 *
 * After its first picture (the house whole, the team at the wall) it WAITS, up to ten minutes, for a file named `go` in
 * the out dir, and stops without a breach on a file named `stop` or on no answer (exit 3). `--no-look` skips the wait.
 *
 * It serves its own tree on `--port=<n>` (else BREACH_CAPTURE_PORT, else 5191), and refuses a port something already
 * holds (`ui-review/port.ts`). One dev server, one browser, music off before boot. Metal on macOS; a software GPU is
 * refused, because these pictures go to the lead.
 *
 * What it does, on `?sandbox=beit_sahwan_outskirts&sur` (a sandbox is open to the breach; no versus room is):
 *  1. kills the sandbox's own enemy, so nothing but the subject fights;
 *  2. spawns one enemy rifle cell beside the house and sends it inside, then one demo squad at the foot of the south wall,
 *     the face this camera sees. The demo squad is the one shipped unit with the `breach` ability today (the Breach Team
 *     gets it in slice 4). It is given the breach through the sim's own order (`demolish` with `mode: 'breach'`) on the
 *     tick it spawns: left idle beside a house, a demolisher levels it;
 *  3. photographs BEFORE two ticks into the 7 s clock (the team at the wall, the house whole), the team halfway through
 *     the clock, and steps the sim until the cell is out of the house;
 *  4. photographs the dust at three moments, the squad going in at two, and the settled hole (AFTER), each at zoom 2.5 and 1;
 *  5. last, levels the same house (`debugDestroyStructure`) and photographs the wreck, for scale against what the
 *     breach left standing. A failure there is reported and does not void the pictures already taken.
 *
 * It REFUSES (exit 1) when the breach did not happen as the pictures claim: no cell inside before, no clock running,
 * the cell still inside after, the house down, or no hole on the renderer's own list for that building. The hole count
 * is read off the renderer's private `buildingHoles` map; if that map is renamed the count reads -1 and the run fails
 * loudly, which is the point.
 */
import { chromium, type Page } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPortOrAttach } from '../ui-review/port';

const TAG = 'breach-captures';
const FIXED = 65536;
const ZOOMS = [2.5, 1.0] as const;
/** How long the run waits, after its first picture, to be told to go on. */
const LOOK_WAIT_S = 600;
/** The south-east house: footprint x 36..39, y 30..32, centre (38, 31.5). Nothing stands between it and the camera, which looks
 *  along +x +y and never turns. The damage sheet's house (28..31, 10..12) has the apartment block at (34..38, 16..19) in
 *  front of it: the first run from this script photographed that block's roof, with the team and the hole behind it. */
const HOUSE_TILE: readonly [number, number] = [36, 30];
const HOUSE_CENTRE: readonly [number, number] = [38.0, 31.5];
/** South of the south wall (+y, the face down-left on screen), inside the 2-tile reach. */
const TEAM_AT: readonly [number, number] = [38.0, 34.2];
/** Beside the east wall: the cell walks in from here. */
const CELL_AT: readonly [number, number] = [41.0, 31.5];
const TEAM_TYPE = 'demo_squad';
const CELL_TYPE = 'sarim_rifles';

interface LionsWindow {
  __lions: {
    step(n: number): number;
    units(side?: number): { id: number; type: string; x: number; y: number }[];
    renderer: {
      canvas: HTMLCanvasElement;
      camera: { x: number; y: number; zoom: number };
      frame(a: number, dt: number): void;
      buildingHoles?: Map<number, { holes: unknown[] }>;
    };
    wrecksReady?: () => boolean;
    sim: {
      tickCount: number;
      unitTypes: { id: string }[];
      structureTypes: { id: string }[];
      structures: { typeIdx: Int32Array | number[]; alive: Uint8Array | number[] };
      state: { garrisonedIn: Int32Array | number[]; alive: Uint8Array | number[] };
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      structureAt(x: number, y: number): number;
      queueCommand(c: unknown): void;
      demolitionProgress(id: number): number;
      debugKill(id: number): void;
      debugDestroyStructure(id: number): void;
    };
  };
}

const argv = process.argv.slice(2);
const [outArg] = argv.filter((a) => !a.startsWith('--'));
if (!outArg) {
  console.error('usage: breach-captures.ts <out dir> [--port=<n>] [--gpu=metal|swiftshader] [--attach]');
  process.exit(2);
}
const out = path.resolve(outArg);
const { port } = await claimPortOrAttach(TAG, 'BREACH_CAPTURE_PORT', 5191);
fs.mkdirSync(out, { recursive: true });
const stopServer = devServerStopper(
  await ensureDevServer(port, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'), TAG),
  TAG
);

const backend = resolveGpuBackend(process.argv, process.platform);
const browser = await chromium.launch({ headless: true, args: gpuLaunchArgs(backend) });
const page: Page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await page.addInitScript(musicOffInitScript());

const log: string[] = [];
const failures: string[] = [];
const say = (s: string): void => {
  console.log(s);
  log.push(s);
};
page.on('pageerror', (e) => say(`pageerror ${e.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') say(`page error: ${msg.text()}`);
});

async function finish(code: number): Promise<never> {
  fs.writeFileSync(path.join(out, 'run.log'), log.join('\n') + '\n');
  await browser.close();
  stopServer();
  process.exit(code);
}

async function cam(x: number, y: number, zoom: number): Promise<void> {
  await page.evaluate(
    ([cx, cy, cz]) => {
      const c = (window as unknown as LionsWindow).__lions.renderer.camera;
      c.x = cx;
      c.y = cy;
      c.zoom = cz;
    },
    [x, y, zoom]
  );
}

/** Presentation frames pumped by hand: a headless tab throttles its own. `dt` is per frame. */
async function frames(n: number, dtMs = 1000 / 60): Promise<void> {
  await page.evaluate(
    ([count, dt]) => {
      const r = (window as unknown as LionsWindow).__lions.renderer;
      for (let i = 0; i < count; i++) r.frame(1, dt);
    },
    [n, dtMs]
  );
}

/** One picture at each zoom, repainted at zero elapsed time so the two show the same instant. */
async function both(name: string): Promise<void> {
  for (const zoom of ZOOMS) {
    await cam(HOUSE_CENTRE[0], HOUSE_CENTRE[1] + 1, zoom);
    await page.evaluate(() => {
      const r = (window as unknown as LionsWindow).__lions.renderer;
      r.frame(1, 0);
      r.frame(1, 0);
    });
    const file = path.join(out, `${name}-z${zoom}.png`);
    await page.screenshot({ path: file });
    say(`saved ${file}`);
  }
}

const read = (): Promise<{ tick: number; cellIn: boolean; houseUp: boolean; teamAlive: boolean; teamIn: boolean; clock: number; holes: number }> =>
  page.evaluate(
    ([s, team, cell]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const map = L.renderer.buildingHoles;
      return {
        tick: L.sim.tickCount,
        cellIn: L.sim.state.garrisonedIn[cell] === s,
        houseUp: L.sim.structures.alive[s] === 1,
        teamAlive: L.sim.state.alive[team] === 1,
        teamIn: L.sim.state.garrisonedIn[team] === s,
        clock: L.sim.demolitionProgress(team),
        holes: map instanceof Map ? (map.get(s)?.holes.length ?? 0) : -1,
      };
    },
    [ids.house, ids.team, ids.cell] as const
  );

// --- boot ---------------------------------------------------------------------
await page.goto(`http://localhost:${port}/?sandbox=beit_sahwan_outskirts&sur`, { waitUntil: 'load' });
await page.waitForFunction(() => !!(window as unknown as LionsWindow).__lions?.renderer, null, { timeout: 120_000 });
await page.waitForTimeout(4000);
const gpu = await page.evaluate(() => {
  const gl = (window as unknown as LionsWindow).__lions.renderer.canvas.getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
});
say(`${TAG}: gpu ${gpu}; backend asked ${backend}; viewport 1440x900 at DPR 2; port ${port}`);
if (/SwiftShader/i.test(gpu)) {
  say('software GPU: refusing (these pictures are judged on Metal)');
  await finish(1);
}
// The frame loop off: every frame from here is pumped by hand, so a picture is of a moment this script chose.
await page.evaluate(async () => {
  const w = window as unknown as { requestAnimationFrame: (f: FrameRequestCallback) => number };
  const raf = w.requestAnimationFrame.bind(window);
  w.requestAnimationFrame = () => 0;
  await new Promise((r) => raf(() => raf(() => r(null))));
});
await page.addStyleTag({ content: '.rl-feed{display:none !important}' });

// --- the scene ----------------------------------------------------------------
const ids = await page.evaluate(
  ([tile, teamAt, cellAt, teamType, cellType, fixed]) => {
    const L = (window as unknown as LionsWindow).__lions;
    for (const u of L.units(1)) L.sim.debugKill(u.id);
    const [tx, ty] = tile as readonly [number, number];
    const house = L.sim.structureAt(tx, ty);
    const houseType = house >= 0 ? L.sim.structureTypes[L.sim.structures.typeIdx[house]].id : 'nothing';
    // No named helper in here: tsx wraps one in `__name(...)`, which the page does not have.
    const cellTypeIdx = L.sim.unitTypes.findIndex((t) => t.id === cellType);
    const teamTypeIdx = L.sim.unitTypes.findIndex((t) => t.id === teamType);
    if (cellTypeIdx < 0 || teamTypeIdx < 0) throw new Error(`this sandbox lacks "${cellTypeIdx < 0 ? cellType : teamType}"`);
    const [cellX, cellY] = cellAt as readonly [number, number];
    const [teamX, teamY] = teamAt as readonly [number, number];
    const cell = L.sim.spawn(cellTypeIdx, 1, Math.round(cellX * (fixed as number)), Math.round(cellY * (fixed as number)));
    L.sim.queueCommand({ kind: 'garrison', ids: [cell], structure: house });
    return {
      house,
      houseType,
      cell,
      team: -1,
      teamAt: [Math.round(teamX * (fixed as number)), Math.round(teamY * (fixed as number))] as [number, number],
      teamTypeIdx,
    };
  },
  [HOUSE_TILE, TEAM_AT, CELL_AT, TEAM_TYPE, CELL_TYPE, FIXED] as const
);
if (ids.house < 0 || ids.houseType !== 'house') {
  say(`expected a house at (${HOUSE_TILE.join(',')}), found ${ids.houseType}`);
  await finish(1);
}
// The cell walks in.
for (let k = 0; k < 40; k++) {
  const inside = await page.evaluate(([s, cell]) => {
    const L = (window as unknown as LionsWindow).__lions;
    L.step(10);
    return L.sim.state.garrisonedIn[cell] === s;
  }, [ids.house, ids.cell] as const);
  if (inside) break;
}
// Fifteen seconds for the sandbox's own enemy, killed above, to finish burning: BEFORE should hold no blast of theirs.
await page.evaluate(() => (window as unknown as LionsWindow).__lions.step(300));
await frames(240);
// The team is spawned and ordered in one go: a demolisher left idle beside a house levels it by its own rule, and a
// breach order is what switches that off. So BEFORE is taken two ticks into the clock: the team at the wall, the house whole.
ids.team = await page.evaluate(
  ([typeIdx, x, y, s]) => {
    const L = (window as unknown as LionsWindow).__lions;
    const team = L.sim.spawn(typeIdx, 0, x, y);
    L.sim.queueCommand({ kind: 'demolish', ids: [team], structure: s, mode: 'breach' });
    L.step(2);
    return team;
  },
  [ids.teamTypeIdx, ids.teamAt[0], ids.teamAt[1], ids.house] as const
);
let r = await read();
say(`scene: house #${ids.house}, cell #${ids.cell} (${CELL_TYPE}) inside ${r.cellIn}, team #${ids.team} (${TEAM_TYPE}) at (${TEAM_AT.join(', ')}), tick ${r.tick}`);
if (!r.cellIn) failures.push('the cell never got inside the house: there is nothing to breach');

// --- BEFORE, the order, the dust, AFTER ----------------------------------------
await frames(30);
r = await read();
say(`before: tick ${r.tick}, house up ${r.houseUp}, cell inside ${r.cellIn}, holes ${r.holes}, clock ${r.clock.toFixed(2)}`);
if (r.holes > 0) failures.push(`the house already carries ${r.holes} hole(s) before the breach`);
await both('1-before');

// --- the look -------------------------------------------------------------------
// The sim is stepped by hand, so the run can wait here at no cost. Somebody looks at 1-before (the wall, the team and the
// ground in front of them, all in view?) and then makes a file `go` in the out dir, or `stop`. No answer in time is a stop.
if (!process.argv.includes('--no-look')) {
  const go = path.join(out, 'go');
  const stop = path.join(out, 'stop');
  say(`look: 1-before is written. Waiting up to ${LOOK_WAIT_S} s for ${go} (or ${stop})`);
  let answer = 'no answer';
  for (let k = 0; k < LOOK_WAIT_S && answer === 'no answer'; k++) {
    if (fs.existsSync(stop)) answer = 'stop';
    else if (fs.existsSync(go)) answer = 'go';
    else await new Promise((res) => setTimeout(res, 1000));
  }
  say(`look: ${answer}`);
  if (answer !== 'go') {
    say(`${TAG}: stopped after the first picture; nothing was breached`);
    await finish(3);
  }
}

let sawClock = r.clock > 0;
let breachTick = -1;
for (let k = 0; k < 400 && breachTick < 0; k++) {
  const now = await page.evaluate(([s, team, cell]) => {
    const L = (window as unknown as LionsWindow).__lions;
    L.step(1);
    return { tick: L.sim.tickCount, cellIn: L.sim.state.garrisonedIn[cell] === s, clock: L.sim.demolitionProgress(team) };
  }, [ids.house, ids.team, ids.cell] as const);
  if (now.clock > 0) sawClock = true;
  if (k === 70) {
    // Halfway through the 7 s clock: the team setting the charge.
    await frames(6);
    await both('2-setting-the-charge');
  }
  if (!now.cellIn) breachTick = now.tick;
}
if (!sawClock) failures.push("the team's clock never ran: the breach order was not taken");
if (breachTick < 0) failures.push('the cell was still inside after 400 ticks: no breach');
say(`breach: tick ${breachTick}, clock seen ${sawClock}`);

// The dust on the frame clock: 0.1 s, 0.4 s and 1.0 s after the breach, with the sim held.
await frames(6);
await both('3-dust-0.1s');
await frames(18);
await both('4-dust-0.4s');
await frames(36);
await both('5-dust-1.0s');
// The squad going through: the sim a quarter of a second on, then a second on, with what the sim says of the team each time.
for (const [ticks, name] of [[5, '6-squad-going-in-0.25s'], [15, '7-squad-going-in-1.0s']] as const) {
  await page.evaluate((n) => (window as unknown as LionsWindow).__lions.step(n), ticks);
  await frames(6);
  r = await read();
  say(`${name}: tick ${r.tick}, team inside ${r.teamIn}, cell inside ${r.cellIn}`);
  await both(name);
}
// Settled: two more seconds of sim (the cell runs) and four of presentation.
await page.evaluate(() => (window as unknown as LionsWindow).__lions.step(40));
await frames(240);
r = await read();
say(`after: tick ${r.tick}, house up ${r.houseUp}, cell inside ${r.cellIn}, team alive ${r.teamAlive}, team inside ${r.teamIn}, holes ${r.holes}`);
if (!r.houseUp) failures.push('the house is down: that is a demolition, not a breach');
if (r.cellIn) failures.push('the cell is inside the house after the breach');
if (r.holes < 1) failures.push(`the renderer lists ${r.holes} hole(s) on the house: no cut was drawn (or the list could not be read)`);
await both('8-after');

// --- for scale: the same house levelled ----------------------------------------
try {
  const ready = await page.evaluate(() => (window as unknown as LionsWindow).__lions.wrecksReady?.() ?? true);
  if (!ready) throw new Error('a building wreck failed to load');
  await page.evaluate((s) => (window as unknown as LionsWindow).__lions.sim.debugDestroyStructure(s), ids.house);
  await page.evaluate(() => (window as unknown as LionsWindow).__lions.step(20));
  await page.waitForTimeout(500);
  await frames(240);
  await both('9-levelled-for-scale');
} catch (err) {
  say(`the levelled picture was not taken: ${err instanceof Error ? err.message : String(err)}`);
}

if (failures.length > 0) {
  say(`${TAG}: FAIL\n  ${failures.join('\n  ')}`);
  await finish(1);
}
say(`${TAG}: ok`);
await finish(0);
