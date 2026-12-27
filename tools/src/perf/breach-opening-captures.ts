/**
 * The breach's opening, for size (GH-3031 slice 3): the man-sized cut a breach leaves, on two buildings, with a rifle
 * squad standing beside it and the thrown charge's smaller cut next to it. For the lead's look at the bigger opening.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/breach-opening-captures.ts <out dir> [--port=5191] [--gpu=metal|swiftshader] [--attach] [--no-look] [--only=<scene>[,<scene>]]
 *
 * It serves its own tree on `--port=<n>` (else BREACH_OPENING_CAPTURE_PORT, else 5191), and refuses a port something already
 * holds (`ui-review/port.ts`). One dev server, one browser, music off before boot. Metal on macOS; a software GPU is
 * refused, because these pictures go to the lead.
 *
 * What it does, on `?sandbox=beit_sahwan_outskirts&sur`, for each building in `SCENES` until two are photographed:
 *  1. sends one enemy rifle cell inside and puts a demo squad at the foot of a wall this camera sees, with a breach order
 *     (the sim's own `demolish` with `mode: 'breach'`);
 *  2. photographs BEFORE and, for every building after the first, WAITS for a file `go-<scene>` in the out dir (or
 *     `skip-<scene>`, which moves on to the next candidate; no answer in ten minutes is a skip). The first building is the
 *     one the earlier set was taken on and is not asked about. `--no-look` takes the candidates in order;
 *  3. steps the sim until the cell is out (the breach), kills the cell so nobody fights in the picture, and lets the dust go;
 *  4. STAGES two things, which the captions must say: the thrown charge's cut, placed 1.1 tiles along the same wall by
 *     the renderer's own door cut with the demolition class's row (what a thrown charge cuts today, and what a breach cut
 *     before it had a row of its own); and a rifle squad of ours spawned beside the opening, for size;
 *  5. photographs the wall at zoom 1 (play zoom), 2.5 and 4.
 *
 * `--only=<scene>[,<scene>]` photographs the named buildings and no other, in `SCENES`' order (the first is not asked
 * about; pass `--no-look` for the rest): for a building an earlier run did not reach, or two in one run. A name that
 * is not in `SCENES` is refused before anything starts.
 *
 * The breach's opening has its heap of twelve stones at its foot (`layBreachStones`); the staged thrown charge's cut has
 * none, because a thrown charge lays none.
 *
 * It REFUSES (exit 1) when a picture would not show what it claims: no breach, the building down, not exactly two cuts
 * on the renderer's own list, cuts whose sizes are not the two rows', or not exactly one heap of twelve stones on the
 * building (all read off the renderer's own records, so a renamed one fails loudly).
 */
import { chromium, type Page } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { gpuLaunchArgs, resolveGpuBackend } from '../ui-review/gpu';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPortOrAttach } from '../ui-review/port';

const TAG = 'breach-opening-captures';
const FIXED = 65536;
const ZOOMS = [1.0, 2.5, 4.0] as const;
const LOOK_WAIT_S = 600;
/** Buildings photographed in a full run. `--only` photographs the ones it names. */
const WANTED_FULL = 2;
const TEAM_TYPE = 'demo_squad';
const CELL_TYPE = 'sarim_rifles';
const SIZE_TYPE = 'inf_squad';
/** How far along the wall the thrown charge's cut is placed from the breach's: past the distance at which a second
 *  cut would widen the first (1.2 x 0.317 tiles) and inside every wall here. */
const OLD_CUT_ALONG = 1.1;
/** The two rows, as literals: the breach's own opening and the demolition class's cut (half extents, tiles). */
const NEW_CUT: readonly [number, number] = [0.167, 0.317];
/** No stone farther than this from the drawn wall, tiles: a literal, not the renderer's constant. */
const STONE_REACH_TILES = 0.25;
/** Pieces in a breach's heap: a literal, not the renderer's constant. */
const STONES = 12;
const OLD_CUT: readonly [number, number] = [0.13, 0.21];

interface Scene {
  name: string;
  /** What `structureAt` must find at `tile`. */
  type: string;
  tile: readonly [number, number];
  /** The demo squad, outside the wall it breaches and inside its 2-tile reach. */
  teamAt: readonly [number, number];
  /** The cell walks in from here. */
  cellAt: readonly [number, number];
  /** Unit vector along the breached wall, and the wall's outward normal. */
  along: readonly [number, number];
  outward: readonly [number, number];
}

/** The camera looks along +x +y and never turns: it sees a building's south and east faces, and anything tall a few
 *  tiles down that diagonal stands in front. The north house (28..31, 10..12) is behind the apartment block and is not here. */
const SCENES: readonly Scene[] = [
  { name: 'house', type: 'house', tile: [36, 30], teamAt: [38.0, 34.2], cellAt: [41.0, 31.5], along: [1, 0], outward: [0, 1] },
  // The clinic's EAST wall: its south wall is behind its porch (seen in the run of 23 Dec).
  { name: 'clinic', type: 'clinic', tile: [30, 24], teamAt: [35.2, 25.5], cellAt: [31.5, 29.5], along: [0, 1], outward: [1, 0] },
  // The shanty's SOUTH wall: the apartment block south-east of it hides the foot of its east wall (same run).
  { name: 'shanty', type: 'shanty', tile: [22, 30], teamAt: [23.5, 34.2], cellAt: [26.5, 31.5], along: [1, 0], outward: [0, 1] },
];

interface HoleRead {
  c: readonly [number, number, number];
  hw: number;
  hh: number;
}

interface LionsWindow {
  __lions: {
    step(n: number): number;
    units(side?: number): { id: number; type: string; x: number; y: number }[];
    renderer: {
      canvas: HTMLCanvasElement;
      camera: { x: number; y: number; zoom: number };
      frame(a: number, dt: number): void;
      buildingHoles?: Map<number, { holes: HoleRead[] }>;
      breachStones?: { heapsOf(s: number): readonly (readonly { x: number; z: number; size: number }[])[] } | null;
      /** Private in the renderer; called here to stage the comparison cut, and missing is a loud failure. */
      cutDoorHole?: (structure: number, m: { cls: string; splash: number }, from: number, px: number, py: number, tick: number) => void;
    };
    sim: {
      tickCount: number;
      unitTypes: { id: string }[];
      structureTypes: { id: string }[];
      structures: { typeIdx: Int32Array | number[]; alive: Uint8Array | number[] };
      state: { garrisonedIn: Int32Array | number[]; alive: Uint8Array | number[] };
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      structureAt(x: number, y: number): number;
      queueCommand(c: unknown): void;
      debugKill(id: number): void;
    };
  };
}

const argv = process.argv.slice(2);
const [outArg] = argv.filter((a) => !a.startsWith('--'));
if (!outArg) {
  console.error('usage: breach-opening-captures.ts <out dir> [--port=<n>] [--gpu=metal|swiftshader] [--attach] [--no-look] [--only=<scene>[,<scene>]]');
  process.exit(2);
}
const only = argv.find((a) => a.startsWith('--only='))?.slice('--only='.length);
const names = only?.split(',');
const scenes = names === undefined ? SCENES : SCENES.filter((q) => names.includes(q.name));
const unknown = (names ?? []).filter((n) => !SCENES.some((q) => q.name === n));
if (scenes.length === 0 || unknown.length > 0) {
  console.error(`${TAG}: --only=${only} names no scene${unknown.length > 0 ? ` for "${unknown.join('", "')}"` : ''}; the scenes are ${SCENES.map((q) => q.name).join(', ')}`);
  process.exit(2);
}
const WANTED = names === undefined ? WANTED_FULL : scenes.length;
const out = path.resolve(outArg);
const { port } = await claimPortOrAttach(TAG, 'BREACH_OPENING_CAPTURE_PORT', 5191);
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

/** One picture at each zoom, centred on (`x`, `y`), repainted at zero elapsed time so they show the same instant. */
async function shots(name: string, x: number, y: number, zooms: readonly number[]): Promise<void> {
  for (const zoom of zooms) {
    await page.evaluate(
      ([cx, cy, cz]) => {
        const r = (window as unknown as LionsWindow).__lions.renderer;
        r.camera.x = cx;
        r.camera.y = cy;
        r.camera.zoom = cz;
        r.frame(1, 0);
        r.frame(1, 0);
      },
      [x, y, zoom]
    );
    const file = path.join(out, `${name}-z${zoom}.png`);
    await page.screenshot({ path: file });
    say(`saved ${file}`);
  }
}

/** Wait for `go-<scene>` or `skip-<scene>` in the out dir. No answer in time is a skip. */
async function look(scene: string): Promise<boolean> {
  const go = path.join(out, `go-${scene}`);
  const skip = path.join(out, `skip-${scene}`);
  say(`look: ${scene}-1-before is written. Waiting up to ${LOOK_WAIT_S} s for ${go} (or ${skip})`);
  for (let k = 0; k < LOOK_WAIT_S; k++) {
    if (fs.existsSync(skip)) {
      say(`look: ${scene}: skip`);
      return false;
    }
    if (fs.existsSync(go)) {
      say(`look: ${scene}: go`);
      return true;
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  say(`look: ${scene}: no answer, skipped`);
  return false;
}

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

// The sandbox's own enemy goes, and fifteen seconds pass for what it left burning.
await page.evaluate(() => {
  const L = (window as unknown as LionsWindow).__lions;
  for (const u of L.units(1)) L.sim.debugKill(u.id);
  L.step(300);
});
await frames(240);

let done = 0;
for (const [n, scene] of scenes.entries()) {
  if (done >= WANTED) break;
  // --- the scene: a cell inside, the squad at the wall with its order -----------------
  const ids = await page.evaluate(
    ([tile, teamAt, cellAt, teamType, cellType, fixed]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const [tx, ty] = tile as readonly [number, number];
      const house = L.sim.structureAt(tx, ty);
      const houseType = house >= 0 ? L.sim.structureTypes[L.sim.structures.typeIdx[house]].id : 'nothing';
      // No named helper in here: tsx wraps one in `__name(...)`, which the page does not have.
      const cellTypeIdx = L.sim.unitTypes.findIndex((t) => t.id === cellType);
      const teamTypeIdx = L.sim.unitTypes.findIndex((t) => t.id === teamType);
      if (cellTypeIdx < 0 || teamTypeIdx < 0) throw new Error(`this sandbox lacks "${cellTypeIdx < 0 ? cellType : teamType}"`);
      const [cellX, cellY] = cellAt as readonly [number, number];
      const [teamX, teamY] = teamAt as readonly [number, number];
      const cell = house >= 0 ? L.sim.spawn(cellTypeIdx, 1, Math.round(cellX * (fixed as number)), Math.round(cellY * (fixed as number))) : -1;
      if (cell >= 0) L.sim.queueCommand({ kind: 'garrison', ids: [cell], structure: house });
      let inside = false;
      for (let k = 0; k < 400 && cell >= 0 && !inside; k++) {
        L.step(1);
        inside = L.sim.state.garrisonedIn[cell] === house;
      }
      let team = -1;
      if (inside) {
        // Spawned and ordered in one go: a demolisher left idle beside a building levels it by its own rule.
        team = L.sim.spawn(teamTypeIdx, 0, Math.round(teamX * (fixed as number)), Math.round(teamY * (fixed as number)));
        L.sim.queueCommand({ kind: 'demolish', ids: [team], structure: house, mode: 'breach' });
        L.step(2);
      }
      return { house, houseType, cell, team, inside };
    },
    [scene.tile, scene.teamAt, scene.cellAt, TEAM_TYPE, CELL_TYPE, FIXED] as const
  );
  say(`scene ${scene.name}: structure #${ids.house} (${ids.houseType}) at (${scene.tile.join(',')}), cell #${ids.cell} inside ${ids.inside}, team #${ids.team} at (${scene.teamAt.join(', ')})`);
  if (ids.house < 0 || ids.houseType !== scene.type) {
    say(`scene ${scene.name}: expected a ${scene.type} at (${scene.tile.join(',')}), found ${ids.houseType}; skipped`);
    if (ids.cell >= 0) await page.evaluate((c) => (window as unknown as LionsWindow).__lions.sim.debugKill(c), ids.cell);
    continue;
  }
  if (!ids.inside) {
    say(`scene ${scene.name}: the cell never got inside; skipped`);
    await page.evaluate((c) => (window as unknown as LionsWindow).__lions.sim.debugKill(c), ids.cell);
    continue;
  }
  const viewX = scene.teamAt[0] + scene.along[0] * (OLD_CUT_ALONG / 2) - scene.outward[0] * 0.6;
  const viewY = scene.teamAt[1] + scene.along[1] * (OLD_CUT_ALONG / 2) - scene.outward[1] * 0.6;
  await frames(30);
  await shots(`${scene.name}-1-before`, viewX, viewY, [1.0, 2.5]);
  const wanted = n === 0 || process.argv.includes('--no-look') || (await look(scene.name));
  if (!wanted) {
    // Leave the building as it was found: the order withdrawn, both units gone.
    await page.evaluate(([team, cell]) => {
      const L = (window as unknown as LionsWindow).__lions;
      L.sim.queueCommand({ kind: 'halt', ids: [team] });
      L.step(1);
      L.sim.debugKill(team);
      L.sim.debugKill(cell);
      L.step(40);
    }, [ids.team, ids.cell] as const);
    await frames(120);
    continue;
  }

  // --- the breach -----------------------------------------------------------------
  const breach = await page.evaluate(([s, cell]) => {
    const L = (window as unknown as LionsWindow).__lions;
    let tick = -1;
    for (let k = 0; k < 400 && tick < 0; k++) {
      L.step(1);
      if (L.sim.state.garrisonedIn[cell] !== s) tick = L.sim.tickCount;
    }
    // Nobody fights in the picture: the cell put out is removed, and the squad has two seconds to go in.
    if (tick >= 0) L.sim.debugKill(cell);
    L.step(40);
    return tick;
  }, [ids.house, ids.cell] as const);
  if (breach < 0) {
    failures.push(`${scene.name}: the cell was still inside after 400 ticks: no breach`);
    continue;
  }
  await frames(360);

  // --- staged: the squad for size, and the thrown charge's cut along the wall -------
  // The squad first, and a second of frames, so the renderer has drawn it where it stands before a cut is placed from its side.
  const squad = await page.evaluate(
    ([s, sizeType, along, outward, fixed]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const [ax, ay] = along as readonly [number, number];
      const [ox, oy] = outward as readonly [number, number];
      const map = L.renderer.buildingHoles;
      const first = map instanceof Map ? map.get(s as number)?.holes[0] : undefined;
      const sizeIdx = L.sim.unitTypes.findIndex((t) => t.id === sizeType);
      if (first === undefined || sizeIdx < 0) return -1;
      // 0.75 tiles along the wall on the side away from the old cut, half a tile out from the wall.
      const id = L.sim.spawn(sizeIdx, 0, Math.round((first.c[0] - ax * 0.75 + ox * 0.5) * (fixed as number)), Math.round((first.c[2] - ay * 0.75 + oy * 0.5) * (fixed as number)));
      L.step(2);
      return id;
    },
    [ids.house, SIZE_TYPE, scene.along, scene.outward, FIXED] as const
  );
  await frames(60);
  const staged = await page.evaluate(
    ([s, squadId, along, oldAlong]) => {
      const L = (window as unknown as LionsWindow).__lions;
      const [ax, ay] = along as readonly [number, number];
      const map = L.renderer.buildingHoles;
      const first = map instanceof Map ? map.get(s as number)?.holes[0] : undefined;
      if (first === undefined) return { ok: false as const, why: 'the renderer lists no cut on the building after the breach (or the list could not be read)' };
      if ((squadId as number) < 0) return { ok: false as const, why: 'the squad for size could not be spawned' };
      if (typeof L.renderer.cutDoorHole !== 'function') return { ok: false as const, why: 'the renderer has no cutDoorHole to stage the comparison cut with' };
      // The wall point of the breach: the cut's centre, on the ground plane (x, z).
      const wx = first.c[0];
      const wy = first.c[2];
      // The thrown charge's cut: the renderer's own door cut with the demolition class's row, from the squad's side.
      L.renderer.cutDoorHole(s as number, { cls: 'demolition', splash: 0 }, squadId as number, wx + ax * (oldAlong as number), wy + ay * (oldAlong as number), L.sim.tickCount);
      const holes = (map as Map<number, { holes: { c: readonly [number, number, number]; hw: number; hh: number }[] }>).get(s as number)?.holes ?? [];
      return {
        ok: true as const,
        wall: [wx, wy] as [number, number],
        up: L.sim.structures.alive[s as number] === 1,
        squadAlive: L.sim.state.alive[squadId as number] === 1,
        heaps: (L.renderer.breachStones?.heapsOf(s as number) ?? []).map((h) => h.map((p) => ({ x: p.x, z: p.z, size: p.size }))),
        holes: holes.map((h) => ({ c: [h.c[0], h.c[1], h.c[2]] as [number, number, number], hw: h.hw, hh: h.hh })),
      };
    },
    [ids.house, squad, scene.along, OLD_CUT_ALONG] as const
  );
  if (!staged.ok) {
    failures.push(`${scene.name}: ${staged.why}`);
    continue;
  }
  say(
    `${scene.name}: breach at tick ${breach}; building up ${staged.up}; wall point (${staged.wall.map((v) => v.toFixed(2)).join(', ')}); cuts ` +
      staged.holes.map((h) => `${(h.hw * 2 * 3).toFixed(2)} x ${(h.hh * 2 * 3).toFixed(2)} m at (${h.c[0].toFixed(2)}, ${h.c[2].toFixed(2)}), centre ${(h.c[1] * 3).toFixed(2)} m up`).join('; ')
  );
  if (!staged.up) failures.push(`${scene.name}: the building is down: that is a demolition, not a breach`);
  if (!staged.squadAlive) failures.push(`${scene.name}: the squad for size is not alive`);
  say(`${scene.name}: stones ` + staged.heaps.map((h) => `${h.length} (${h.map((p) => `${(p.size * 3).toFixed(2)} m at (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).join('; ')})`).join(' | '));
  // At the foot of the DRAWN wall (the cut's own centre), not at the plot's edge: the run of 23 Dec put the shanty's
  // stones 0.65 to 0.73 tiles out, because the shanty is drawn half a tile inside its plot.
  for (const p of staged.heaps[0] ?? []) {
    const away = (p.x - staged.wall[0]) * scene.outward[0] + (p.z - staged.wall[1]) * scene.outward[1];
    if (away < -0.01 || away > STONE_REACH_TILES + 0.01) failures.push(`${scene.name}: a stone lies ${away.toFixed(2)} tiles from the drawn wall, not within ${STONE_REACH_TILES}`);
  }
  if (staged.heaps.length !== 1 || staged.heaps[0].length !== STONES) failures.push(`${scene.name}: the renderer lists ${staged.heaps.length} heap(s) of stones, not one of ${STONES} (or its record could not be read)`);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.002;
  if (staged.holes.length !== 2) failures.push(`${scene.name}: the renderer lists ${staged.holes.length} cut(s), not the breach's and the thrown charge's`);
  else {
    const [a, b] = staged.holes;
    if (!near(a.hw, NEW_CUT[0]) || !near(a.hh, NEW_CUT[1])) failures.push(`${scene.name}: the breach's cut is ${a.hw} x ${a.hh} half-tiles, not ${NEW_CUT.join(' x ')}`);
    if (!near(b.hw, OLD_CUT[0]) || !near(b.hh, OLD_CUT[1])) failures.push(`${scene.name}: the thrown charge's cut is ${b.hw} x ${b.hh} half-tiles, not ${OLD_CUT.join(' x ')}`);
  }
  await frames(60);
  const midX = staged.wall[0] + scene.along[0] * (OLD_CUT_ALONG / 2);
  const midY = staged.wall[1] + scene.along[1] * (OLD_CUT_ALONG / 2);
  await shots(`${scene.name}-2-opening`, midX, midY, ZOOMS);
  done++;
}

if (done < WANTED) failures.push(`${done} of ${WANTED} buildings were photographed`);
if (failures.length > 0) {
  say(`${TAG}: FAIL\n  ${failures.join('\n  ')}`);
  await finish(1);
}
say(`${TAG}: ok`);
await finish(0);
