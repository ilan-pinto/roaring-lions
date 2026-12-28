/**
 * GH-3187: one way of drawing a map's land, photographed as a calm frame, in ONE Metal browser page.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/land-captures.ts -- --port=5191 --tag=<name> --out=<dir>
 *       [--root=<another checkout>] [--query=<extra URL flags>] [--same-as=<an earlier run's json>] [--program=<suffix>]
 *       [--ticks=4000] [--tod=dusk] [--tod-of=<map>:<tod>[;...]] [--stage=no] [--medium=<views>] [--low=<views>] [--close=<x>,<y>[,<zoom>]] [--also=<map>:<x>,<y>[,<zoom>][;<map>:...]]
 *       [--today=<map>:<x>,<y>[,<zoom>][;...] --today-rev=<git revision>]
 *       [--plain=<map>:<x>,<y>[,<zoom>][;...]]
 *       [--medium=<map>:<x>,<y>[,<zoom>][;...]] [--low=<map>:<x>,<y>[,<zoom>][;...]]
 *       [--alt=<views> --alt-query=<URL flags>] [--today-medium=<views>] [--today-low=<views>]     (GH-3248, the Beit Sahwan mock)
 *       [--walk=<map>:<x>,<y>[;...]]     (GH-3248: a Sarim rifle squad walks to that tile on every page of the map; see WALK)
 *
 * WHAT IT BOOTS. `?sandbox=tel_marum&sur<query>` on the High preset under the capture freeze (`__lionsFreezeLoop`, so the page
 * holds tick 0 until this tool steps it), 1440x900 CSS at DPR 2, hardware GPU only (exit 2 on a software adapter). The dev
 * server is started from `--root` (this tree when absent): that is how the approved mock, which lives on another branch, is
 * photographed by the same tool, from its own checkout, with its own URL flags. A tree whose map file carries the `land` block
 * needs no flag.
 *
 * THE SCENE is the one the lead approved the mock on (`land-mock-captures.ts` on the mock branch; the staging below is that
 * file's, unchanged): a Lavi, a KDF rifle squad, a Sarim rifle squad and a Sarim pickup standing at the foot of the big south
 * cliff, nobody firing and nobody hurt, staged with `Command`s and the two debug hooks `debugDisableFirepower` and
 * `debugKill` and nothing else. The rest of the other side walks to the far north-east corner, which no view shows. Fifteen
 * seconds of frames are painted and thrown away before the first picture, because effects run on the frame clock.
 *
 * THE VIEWS. `play`: zoom 1 on the cliff foot (33, 22), the approved picture's own view. `wide`: zoom 0.6 on (19, 27), which
 * shows the 48x48 map but its north-east side, where the rest of the other side waits (they stand 96 px or more outside
 * the frame), and the tips of its west and south corners.
 *
 * OTHER MAPS (`--also`). After tel_marum's pictures its page is closed and, in the SAME browser on the same dev server, each
 * map named is booted in turn (`?sandbox=<map>&sur`, High, frozen) and photographed at each tile given: `<tag>-<map>-<n>.png`,
 * zoom 1 unless one is given. Nothing is staged and no tick is stepped there: the page stays at tick 0, the task force stands
 * where the sandbox put it and nobody has fired. These are pictures of the LAND of a map (its cut cliffs, its trees), not of
 * a calm fight. The same refusals hold for them, but the units' ones.
 *
 * TODAY'S LAND OF THE SAME PLACE (`--today`, with `--today-rev`). Last, in the same browser and on the same dev server, each
 * map named is booted once more with its map file as revision `--today-rev` of this repository holds it, which must carry
 * no `land` block: the page's request for `data/maps/<map>.json` is answered with that committed text and nothing else is
 * changed. `<tag>-today-<map>-<n>.png`. It is how a land picture is compared with today's picture of the same tile in one
 * run when the tree served carries the block. A revision whose file carries a block, or holds no such file, is refused
 * before a browser is started (exit 2). REFUSED for these pages: a page that never asked for the file, a ground program
 * whose key ends `-land` (the block was drawn after all). A refusal of a page does not lose the pictures taken before it:
 * the JSON is written, with the reason, and the exit code is 3.
 *
 * THE PLAIN GROUND OF THE SAME PLACE (`--plain`). After the `--also` maps and before today's, each map named is booted once
 * more with `&terrain2=0` added: the map's own land block with the calm TONES on today's ground program, which is what the
 * Low preset draws, here on High. `<tag>-plain-<map>-<n>.png`. It is how the two ways of drawing a land map's ground are
 * compared in one run. REFUSED for these pages, as for today's: a ground program whose key ends `-land` (the flag did
 * nothing); the JSON is still written and the exit code is 3.
 *
 * REFUSED: with `--program`, a page whose ground program's key does not end with it (`-t2-soft-land` is the land ground: the
 * calm ground was really drawn); a page that was not frozen at tick 0; a unit off its mark, hurt or missing; a staging that did not settle; any
 * other unit of the other side inside a view; a console error; with `--same-as`, units that ended anywhere but where that
 * earlier run's ended (so three ways are three pictures of one moment). Music off (`musicOffInitScript`). The port is claimed
 * (never 5177, refused if held); the dev server is started and stopped by this process alone.
 */
import { chromium, type Page } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerStopper, ensureDevServer } from '../golden-diff/browser';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';

const argv = process.argv.slice(2);
const arg = (n: string, d: string): string => (argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
/** The checkout the dev server is started from. */
const root = path.resolve(arg('root', REPO_ROOT));
/** A relative `--out` is read from the repo root, wherever the tool is run from (GH-2681); an absolute one is kept. */
const out = path.resolve(REPO_ROOT, arg('out', 'dist-land'));
const TAG = arg('tag', 'land');
const QUERY = arg('query', '');
const SAME_AS = arg('same-as', '');
/** The ending the ground program's cache key must have, or '' to accept any. */
const PROGRAM = arg('program', '');
/** `--close=<x>,<y>[,<zoom>]` adds a third picture, `<tag>-close.png`, centred on that tile at zoom 2.2 unless one is given:
 *  a cut cliff and a tree from near, for the rock, the trunk and the joins. */
const CLOSE = arg('close', '').split(',').filter((v) => v !== '').map(Number);
if (CLOSE.length !== 0 && (CLOSE.length < 2 || CLOSE.length > 3 || CLOSE.some((v) => !Number.isFinite(v)))) {
  console.error('land: --close takes <x>,<y> or <x>,<y>,<zoom>');
  process.exit(2);
}
interface LandView {
  map: string;
  x: number;
  y: number;
  zoom: number;
}
function landViews(name: string): LandView[] {
  return arg(name, '')
    .split(';')
    .filter((v) => v !== '')
    .map((v) => {
      const [map, at] = v.split(':');
      const n = (at ?? '').split(',').map(Number);
      if (map === undefined || !/^[a-z0-9_]+$/.test(map) || n.length < 2 || n.length > 3 || n.some((k) => !Number.isFinite(k))) {
        console.error(`land: --${name} takes <map>:<x>,<y>[,<zoom>] entries joined by ';', not "${v}"`);
        process.exit(2);
      }
      return { map, x: n[0] as number, y: n[1] as number, zoom: n[2] ?? 1 };
    });
}
/** `--also=<map>:<x>,<y>[,<zoom>];...`: land pictures of other maps, taken in the same browser after tel_marum's. */
const ALSO = landViews('also');
/** `--plain=<map>:<x>,<y>[,<zoom>];...`: the same, with `&terrain2=0`: the calm tones on today's ground program. */
const PLAIN = landViews('plain');
/** `--medium=...` and `--low=...`: the same, booted on that quality preset and not on High. `<tag>-<preset>-<map>-<n>.png`.
 *  A preset that did not reach the page would photograph High under another name, so each page is asked for its shadow
 *  map's size, which the preset alone sets (`packages/render/src/quality.ts`), and the pass is refused on any other size. */
const PRESET_VIEWS = { medium: landViews('medium'), low: landViews('low') } as const;
/** LITERALS, typed from `QUALITY_PRESETS` and not imported: the size each preset gives the sun's shadow map. */
const PRESET_SHADOW_MAP = { medium: 2048, low: 1024 } as const;
/** The flag that draws a land map's ground with today's program (`land-ground.ts`). */
const PLAIN_QUERY = '&terrain2=0';
/** GH-3248: `--alt=<views>` with `--alt-query=<flags>`: the same once more with those URL flags added. `<tag>-alt-<map>-<n>.png`.
 *  Run 14: `--alt2`, `--alt3` and `--alt4` are three more such sets, each with its own `--altN-query` and its own file names. */
const ALTS = (['alt', 'alt2', 'alt3', 'alt4'] as const).map((name) => ({ name, views: landViews(name), query: arg(`${name}-query`, '') }));
for (const a of ALTS) {
  if (a.views.length > 0 && a.query === '') {
    console.error(`land: --${a.name} needs --${a.name}-query=<URL flags>`);
    process.exit(2);
  }
}
/** GH-3248: `--today-medium`, `--today-low`: today's land on those presets, as `--today` is on High. `<tag>-today-<preset>-<map>-<n>.png`. */
const TODAY_PRESETS = { medium: landViews('today-medium'), low: landViews('today-low') } as const;
/** `--today=<map>:<x>,<y>[,<zoom>];...`: the same, with the map's file as `--today-rev` holds it (no land block). */
const TODAY = landViews('today');
const TODAY_REV = arg('today-rev', '');
if (TODAY.length + TODAY_PRESETS.medium.length + TODAY_PRESETS.low.length > 0 && TODAY_REV === '') {
  console.error('land: --today needs --today-rev=<git revision whose map files carry no land block>');
  process.exit(2);
}
/** Each `--today` map's file as `--today-rev` holds it, read and checked BEFORE a browser is started: a revision that
 *  cannot be read, or whose file carries a `land` block, is refused here (exit 2) and nothing is photographed. */
const TODAY_TEXT = new Map<string, string>();
for (const map of new Set([...TODAY, ...TODAY_PRESETS.medium, ...TODAY_PRESETS.low].map((a) => a.map))) {
  let text = '';
  try {
    text = execFileSync('git', ['-C', REPO_ROOT, 'show', `${TODAY_REV}:data/maps/${map}.json`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    console.error(`land: --today-rev=${TODAY_REV} holds no data/maps/${map}.json`);
    process.exit(2);
  }
  if ((JSON.parse(text) as { land?: unknown }).land !== undefined) {
    console.error(`land: data/maps/${map}.json carries a land block at ${TODAY_REV}: that is not today's land`);
    process.exit(2);
  }
  TODAY_TEXT.set(map, text);
}
/** `--tod=dusk` photographs the dusk land (`&tod=`, sandbox only). */
const TOD = arg('tod', '');
/** `--tod-of=<map>:<tod>[;<map>:<tod>]`: one map's own time of day, for a map whose mission plays at dusk, in a run whose
 *  other maps are day. It wins over `--tod` for that map, in the extra, preset, plain and today passes (not for `--map` itself).
 *  Each picture records the time of day its page was handed; nothing refuses a pass on it, so read the record. */
const TOD_OF = new Map<string, string>();
for (const v of arg('tod-of', '').split(';').filter((e) => e !== '')) {
  const [map, tod] = v.split(':');
  if (map === undefined || tod === undefined || !/^[a-z0-9_]+$/.test(map) || !/^[a-z]+$/.test(tod)) {
    console.error(`land: --tod-of takes <map>:<tod> entries joined by ';', not "${v}"`);
    process.exit(2);
  }
  TOD_OF.set(map, tod);
}
/** The `&tod=` part of a map's page: its own, or the run's. */
function todQuery(map: string): string {
  const tod = TOD_OF.get(map) ?? TOD;
  return tod === '' ? '' : `&tod=${tod}`;
}
/** The most ticks the staging may take before the page is refused. */
const TICKS = Number(arg('ticks', '4000'));
const DPR = 2;
const MAP = 'tel_marum';
/** `&sur` on every page: it is what places a Sarim rifle squad on the map. */
const BASE = '&sur';
/** Where the four units stand: open ground two to five tiles south of the big ridge's south face (its foot is row 18). */
const MARKS = { tank: [33.5, 21], squad: [36, 20.5], sarim: [35, 23], pickup: [37.5, 23.5] } as const;
/** Where the two Sarim units wait, north of the ridge and out of every line of sight from the south, while the Lavi drives in. */
const HIDES = { sarim: [30.5, 9.5], pickup: [36.5, 8.5] } as const;
/** Where the rest of the other side stands, a tile each: the far north-east corner, right of every view's right edge. */
const AWAY: [number, number][] = [];
for (let x = 41.5; x >= 36.5; x--) for (let y = 0.5; y <= 3.5; y++) if (x - y >= 36) AWAY.push([x, y]);
/** The types that dive on a target whatever their firepower: removed once they stand in the corner. */
const DIVERS = ['charge_squad', 'loiter_drone'];
/** Frames painted and discarded after the staging, and their length: the frame clock runs every effect out. */
const SETTLE_FRAMES = 300;
const SETTLE_FRAME_MS = 50;
/** How far outside the canvas, CSS px, every other unit of the other side must be in every view. */
const AWAY_MARGIN_PX = 40;
const WHO = ['tank', 'squad', 'sarim', 'pickup'] as const;
type Who = (typeof WHO)[number];
const NAMES: Record<Who, string> = { tank: 'Lavi', squad: 'KDF squad', sarim: 'Sarim squad', pickup: 'Sarim pickup' };
/** How far around its centre a unit's silhouette is looked for, in tiles. */
const VIEWS: readonly { id: string; label: string; zoom: number; at: readonly [number, number] }[] = [
  { id: 'play', label: 'play zoom (1)', zoom: 1, at: [33, 22] },
  { id: 'wide', label: 'wide (0.6)', zoom: 0.6, at: [19, 27] },
  ...(CLOSE.length === 0 ? [] : [{ id: 'close', label: `close (${CLOSE[2] ?? 2.2})`, zoom: CLOSE[2] ?? 2.2, at: [CLOSE[0] as number, CLOSE[1] as number] as const }]),
];
mkdirSync(out, { recursive: true });

const port = await claimPort('land', 'LAND_PORT', 5191);
const stop = devServerStopper(await ensureDevServer(port, root, 'land'), 'land');
const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle', '--enable-gpu-rasterization', '--disable-gpu-sandbox'],
});

async function fail(msg: string, code: number): Promise<never> {
  console.error(`land: ${msg}`);
  await browser.close();
  stop();
  process.exit(code);
}

interface Booted {
  page: Page;
  gpu: string;
  errors: string[];
  warnings: string[];
}

async function boot(query: string, preset: 'high' | 'medium' | 'low', map: string = MAP, before?: (page: Page) => Promise<void>): Promise<Booted> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR });
  if (before) await before(page);
  await page.addInitScript(musicOffInitScript({}, { quality: preset }));
  await page.addInitScript('window.__name = (f) => f; window.__lionsFreezeLoop = true;');
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(`[page error] ${e.message}`);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.error(`[console error] ${m.text()}`);
    } else if (m.type() === 'warning' && m.text().startsWith('[lions]')) warnings.push(m.text());
  });
  await page.goto(`http://localhost:${port}/?sandbox=${map}${BASE}${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!(window as unknown as { __lions?: { renderer?: unknown } }).__lions?.renderer, null, { timeout: 180000 });
  await page.waitForTimeout(7000); // textures and GLBs land
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  if (/swiftshader|llvmpipe|software/i.test(gpu) || gpu === 'unknown') await fail(`refusing to capture on "${gpu}" (need hardware Metal)`, 2);
  return { page, gpu, errors, warnings };
}

interface UnitAt {
  id: number;
  type: string;
  x: number;
  y: number;
  /** Hit points now and at tick 0, as the sim holds them: a calm frame's units are unhurt. */
  hp: number;
  hp0: number;
}
interface Staged {
  tick: number;
  startTick: number;
  units: Record<Who, UnitAt | null>;
  /** The living units of the other side besides the two staged ones, where they stand. */
  away: { id: number; type: string; x: number; y: number }[];
  /** Units of the other side with no corner tile to stand on, or not on it when the staging went on. */
  astray: number;
  removed: number;
  phases: string[];
  canvas: [number, number];
}

/** Installs the page helpers, stages the calm frame (see THE SCENE) and reports where the four units ended. */
async function stage(page: Page): Promise<Staged> {
  return page.evaluate(
    ([marks, hides, maxTicks, away, divers, settleFrames, settleMs]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const L = (window as any).__lions;
      const r = L.renderer;
      const sim = L.sim;
      const st = sim.state;
      const startTick = sim.tickCount as number;
      const FX = 65536;
      const typeOf = (i: number): string => String(sim.unitTypes[st.typeIdx[i]]?.id ?? '?');
      const pos = (i: number): [number, number] => [st.posX[i] / FX, st.posY[i] / FX];
      const far = (i: number, at: readonly number[]): number => Math.hypot(pos(i)[0] - (at[0] as number), pos(i)[1] - (at[1] as number));
      const firstOf = (type: string, side: number): number => {
        for (let i = 0; i < sim.entityCount; i++) if (st.alive[i] === 1 && st.side[i] === side && typeOf(i) === type) return i;
        return -1;
      };
      const own = L.units() as { id: number; type: string }[];
      const ownSide = st.side[(own[0] ?? { id: 0 }).id] as number;
      const other = ownSide === 0 ? 1 : 0;
      const tank = firstOf('mbt_lavi', ownSide);
      const squad = firstOf('inf_squad', ownSide);
      const sarim = firstOf('sarim_rifles', other);
      // The pickup that already stands nearest its mark.
      let pickup = -1;
      let best = Infinity;
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.alive[i] !== 1 || st.side[i] !== other || typeOf(i) !== 'technical') continue;
        const d = far(i, marks.pickup);
        if (d < best) {
          best = d;
          pickup = i;
        }
      }
      const ids = { tank, squad, sarim, pickup };
      const phases: string[] = [];
      let removed = 0;
      let astray = 0;
      const others: number[] = [];
      const hp0: Record<string, number> = {};
      if (tank >= 0 && squad >= 0 && sarim >= 0 && pickup >= 0) {
        for (const [k, i] of Object.entries(ids)) hp0[k] = st.hp[i];
        const move = (i: number, at: readonly number[]): void =>
          sim.queueCommand({ kind: 'move', ids: [i], x: Math.round((at[0] as number) * FX), y: Math.round((at[1] as number) * FX) });
        const cold = (list: number[]): void => sim.queueCommand({ kind: 'setStance', ids: list, stance: 'ambush', radius: Math.round(0.5 * FX) });
        const parked: number[] = [];
        for (let i = 0; i < sim.entityCount; i++) {
          if (st.alive[i] !== 1) continue;
          if (st.side[i] === ownSide) {
            if (i !== squad) parked.push(i);
          } else if (i !== sarim && i !== pickup) {
            others.push(i);
          }
        }
        others.forEach((i, n) => {
          sim.debugDisableFirepower(i);
          const slot = away[n];
          if (slot === undefined) astray++;
          else move(i, slot);
        });
        sim.debugDisableFirepower(squad);
        sim.debugDisableFirepower(sarim);
        cold(parked); // the whole KDF force but the squad, the Lavi included: weapons cold where it stands
        move(pickup, hides.pickup);
        move(sarim, hides.sarim);
        let phase = 1;
        let settle = -1;
        const order = [tank, squad, sarim, pickup];
        let last = order.map(pos);
        let lastOthers = others.map(pos);
        while ((sim.tickCount as number) - startTick < maxTicks) {
          L.step(10, { paint: false });
          const tick = (sim.tickCount as number) - startTick;
          const now = order.map(pos);
          const still = (n: number): boolean => Math.hypot((now[n] as number[])[0]! - (last[n] as number[])[0]!, (now[n] as number[])[1]! - (last[n] as number[])[1]!) < 1e-6;
          const nowOthers = others.map(pos);
          const othersIn = others.every((i, n) => {
            const slot = away[n];
            const was = lastOthers[n] as number[];
            const is = nowOthers[n] as number[];
            return slot !== undefined && far(i, slot) < 1.5 && Math.hypot((is[0] as number) - (was[0] as number), (is[1] as number) - (was[1] as number)) < 1e-6;
          });
          lastOthers = nowOthers;
          if (phase === 1 && othersIn && far(pickup, hides.pickup) < 1.5 && far(sarim, hides.sarim) < 1.5 && still(3) && still(2)) {
            for (const i of others) {
              if (!divers.includes(typeOf(i))) continue;
              sim.debugKill(i);
              removed++;
            }
            move(tank, marks.tank);
            phase = 2;
            phases.push(`lavi-drives@${tick}`);
          } else if (phase === 2 && far(tank, marks.tank) < 0.6 && still(0)) {
            cold([tank]);
            move(pickup, marks.pickup);
            move(sarim, marks.sarim);
            phase = 3;
            phases.push(`lavi-cold@${tick}`);
          } else if (phase === 3 && far(pickup, marks.pickup) < 0.8 && still(3)) {
            cold([pickup]);
            move(squad, marks.squad);
            phase = 4;
            phases.push(`pickup-cold@${tick}`);
          } else if (phase === 4 && far(squad, marks.squad) < 0.8 && far(sarim, marks.sarim) < 0.8 && still(1) && still(2)) {
            phase = 5;
            settle = tick + 100;
            phases.push(`all-in@${tick}`);
          } else if (phase === 5 && tick >= settle) {
            phases.push(`settled@${tick}`);
            break;
          }
          last = now;
        }
      }
      const at = (k: string, i: number): { id: number; type: string; x: number; y: number; hp: number; hp0: number } | null =>
        i >= 0 && st.alive[i] === 1 ? { id: i, type: typeOf(i), x: pos(i)[0], y: pos(i)[1], hp: st.hp[i], hp0: hp0[k] ?? -1 } : null;
      const units = { tank: at('tank', tank), squad: at('squad', squad), sarim: at('sarim', sarim), pickup: at('pickup', pickup) };
      const awayNow: { id: number; type: string; x: number; y: number }[] = [];
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.alive[i] === 1 && st.side[i] !== ownSide && i !== sarim && i !== pickup) awayNow.push({ id: i, type: typeOf(i), x: pos(i)[0], y: pos(i)[1] });
      }
      // Effects run on the frame clock, and nothing has been painted since tick 0: run them out before the first picture.
      for (let f = 0; f < settleFrames; f++) L.paint(1, settleMs);

      const canvas: HTMLCanvasElement = r.canvas;
      const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
      const px = new Uint8Array(4);
      const sync = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const info = r.renderer.info;
      const gm = r.groundMat;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const suns: any[] = [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      r.scene.traverse((o: any) => {
        if (o.isDirectionalLight && o.castShadow) suns.push(o);
      });
      const draw = (n = 4): void => {
        for (let i = 0; i < n; i++) r.frame(1, 0);
        sync();
      };
      const helpers = {
        setView(zoom: number, x: number, y: number): void {
          r.selection = [];
          r.camera.x = x;
          r.camera.y = y;
          r.camera.zoom = zoom;
        },
        draw,
        hideHud(): void {
          const keep = new Set<Element>();
          for (let e: Element | null = canvas; e; e = e.parentElement) keep.add(e);
          for (const e of Array.from(document.body.querySelectorAll('*'))) {
            if (!keep.has(e) && !e.contains(canvas) && e !== canvas) (e as HTMLElement).style.visibility = 'hidden';
          }
          canvas.style.visibility = 'visible';
          r.setDebugLayerVisible('fog', false);
        },
        layer(name: string, visible: boolean): void {
          r.setDebugLayerVisible(name, visible);
        },
        shadows(on: boolean): number {
          for (const s of suns) s.castShadow = on;
          return suns.length;
        },
        screen(wx: number, wy: number): { x: number; y: number } {
          return r.worldToScreen(wx, wy);
        },
        time(n: number): number {
          const t: number[] = [];
          for (let i = 0; i < n; i++) {
            const t0 = performance.now();
            r.frame(1, 0);
            sync();
            t.push(performance.now() - t0);
          }
          t.sort((a, b) => a - b);
          const mid = t.slice(Math.floor(t.length / 4), Math.ceil((t.length * 3) / 4));
          return mid.reduce((a, b) => a + b, 0) / mid.length;
        },
        facts(): Record<string, unknown> {
          info.autoReset = false;
          info.reset();
          r.frame(1, 0);
          const calls = info.render.calls as number;
          const triangles = info.render.triangles as number;
          info.autoReset = true;
          const u = gm.uniforms;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const texBytes = (t: any): number => {
            const img = t?.image;
            const w = img?.width ?? 0;
            const h = img?.height ?? 0;
            return w > 1 && h > 1 ? Math.round(w * h * 4 * (t.generateMipmaps === false ? 1 : 4 / 3)) : 0;
          };
          let groundTex = 0;
          const seenTex = new Set<unknown>();
          for (const k of ['uSand', 'uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil', 'uMottle']) {
            const t = u[k]?.value;
            if (!t || seenTex.has(t)) continue;
            seenTex.add(t);
            groundTex += texBytes(t);
          }
          let geomBytes = 0;
          const seen = new Set<unknown>();
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          r.scene.traverse((o: any) => {
            const g = o.geometry;
            if (!g || seen.has(g)) return;
            seen.add(g);
            for (const a of Object.values(g.attributes ?? {}) as { array?: ArrayBufferView }[]) geomBytes += a.array?.byteLength ?? 0;
            if (g.index?.array) geomBytes += g.index.array.byteLength as number;
          });
          const p = r.renderer.properties.get(gm).currentProgram;
          return {
            key: String(p?.cacheKey ?? '').slice(-40),
            calls,
            triangles,
            textures: info.memory.textures,
            geometries: info.memory.geometries,
            geometryBytes: geomBytes,
            groundTextureBytes: groundTex,
          };
        },
      };
      (window as unknown as { __lm: unknown }).__lm = helpers;
      helpers.hideHud();
      return { tick: sim.tickCount as number, startTick, units, away: awayNow, astray, removed, phases, canvas: [canvas.width, canvas.height] as [number, number] };
    },
    [MARKS, HIDES, TICKS, AWAY, DIVERS, SETTLE_FRAMES, SETTLE_FRAME_MS] as const
  );
}

type Lm = {
  setView(z: number, x: number, y: number): void;
  draw(n?: number): void;
  layer(name: string, visible: boolean): void;
  shadows(on: boolean): number;
  screen(wx: number, wy: number): { x: number; y: number };
  time(n: number): number;
  facts(): Record<string, unknown>;
};
const lm = <T>(p: Page, fn: (a: Lm, x: never) => T, x?: unknown): Promise<T> =>
  p.evaluate(([src, a]) => new Function('a', 'x', `return (${src})(a, x)`)((window as unknown as { __lm: Lm }).__lm, a), [fn.toString(), x] as const) as Promise<T>;

async function shot(p: Page, file: string): Promise<string> {
  await p.locator('canvas').first().screenshot({ path: file });
  return file;
}

/** Refuses a page that is not the calm frame: a unit off its mark or hurt, or another unit of the other side with no corner tile. */
async function placed(tag: string, s: Staged): Promise<void> {
  if (s.astray > 0) await fail(`${tag}: ${s.astray} units of the other side have no tile in the far corner (${AWAY.length} tiles)`, 1);
  for (const who of WHO) {
    const u = s.units[who];
    if (u === null) await fail(`${tag}: no living ${NAMES[who]} (phases: ${s.phases.join(' ')})`, 1);
    else if (Math.hypot(u.x - MARKS[who][0], u.y - MARKS[who][1]) > 1) await fail(`${tag}: the ${NAMES[who]} is not on its mark (${JSON.stringify(u)}; phases: ${s.phases.join(' ')})`, 1);
    else if (u.hp !== u.hp0) await fail(`${tag}: the ${NAMES[who]} was hurt on the way (${u.hp} of ${u.hp0})`, 1);
  }
  if (!s.phases.some((p) => p.startsWith('settled@'))) await fail(`${tag}: the staging did not settle within ${TICKS} ticks (phases: ${s.phases.join(' ')})`, 1);
}

/**
 * GH-3248: `--walk=<map>:<x>,<y>[;...]`. On EVERY page of that map (the mock's, today's, each preset, the alt), before its
 * pictures, the first Sarim rifle squad of the other side walks to that tile, beside the own force, so that a unit of the
 * other side an own unit SEES is in the picture (run 12 had none: a unit nobody sees is not drawn). Nobody can fire: every
 * living unit's firepower is switched off first (`debugDisableFirepower`), the types that dive whatever their firepower
 * (`DIVERS`) are removed at tick 0 (`debugKill`), and the squad goes by a `move` Command. The page
 * then stands at a tick above 0, the same on every page of the map (the sim is deterministic and no picture reads back into
 * it): a page that ends at another tick or place is refused.
 */
const WALK = new Map<string, readonly [number, number]>();
for (const part of arg('walk', '').split(';').filter((v) => v !== '')) {
  const [map, at] = part.split(':');
  const n = (at ?? '').split(',').map(Number);
  if (map === undefined || !/^[a-z0-9_]+$/.test(map) || n.length !== 2 || n.some((k) => !Number.isFinite(k))) {
    console.error(`land: --walk takes <map>:<x>,<y> entries joined by ';', not "${part}"`);
    process.exit(2);
  }
  WALK.set(map, [n[0] as number, n[1] as number]);
}
interface Walked {
  tick: number;
  arrived: number;
  at: [number, number];
  hp: number;
  hp0: number;
  /** Tiles from the squad to the nearest living own unit on the ground. */
  nearestOwn: number;
  /** Units of the other side removed at tick 0 because they dive whatever their firepower (`DIVERS`). */
  removed: number;
  /** Units that lived after that removal and died on the way; -1 when none died but some health was lost. */
  hurt: number;
  error: string;
}
const walks = new Map<string, Walked>();
const walkWrong = new Map<string, string>();
/** Walks the map's squad in (see `--walk`) and returns the tick the page then stands at: 0 for a map with no walk. */
async function walkIn(page: Page, map: string, tag: string): Promise<number> {
  const mark = WALK.get(map);
  if (mark === undefined) return 0;
  const got: Walked = await page.evaluate(
    ([mark, maxTicks, divers]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const L = (window as any).__lions;
      const sim = L.sim;
      const st = sim.state;
      const FX = 65536;
      const typeOf = (i: number): string => String(sim.unitTypes[st.typeIdx[i]]?.id ?? '?');
      const pos = (i: number): [number, number] => [st.posX[i] / FX, st.posY[i] / FX];
      const own = L.units() as { id: number }[];
      const ownSide = st.side[(own[0] ?? { id: 0 }).id] as number;
      let squad = -1;
      for (let i = 0; i < sim.entityCount && squad < 0; i++) if (st.alive[i] === 1 && st.side[i] !== ownSide && typeOf(i) === 'sarim_rifles') squad = i;
      const none = { tick: sim.tickCount as number, arrived: -1, at: [0, 0] as [number, number], hp: 0, hp0: 0, nearestOwn: -1, removed: 0, hurt: 0 };
      if (squad < 0) return { ...none, error: 'no living sarim_rifles of the other side on this map' };
      // The types that dive on a target whatever their firepower are removed at tick 0, as the staged frame removes them.
      // Run 13 had none of this: a Lavi burned on one map and a Namer was hit on the other, in every picture.
      let removed = 0;
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.alive[i] !== 1) continue;
        if (st.side[i] !== ownSide && divers.includes(typeOf(i))) {
          sim.debugKill(i);
          removed++;
        } else sim.debugDisableFirepower(i);
      }
      const living: number[] = [];
      let hpAll0 = 0;
      for (let i = 0; i < sim.entityCount; i++) {
        if (st.alive[i] !== 1) continue;
        living.push(i);
        hpAll0 += st.hp[i] as number;
      }
      const hp0 = st.hp[squad] as number;
      sim.queueCommand({ kind: 'move', ids: [squad], x: Math.round(mark[0] * FX), y: Math.round(mark[1] * FX) });
      const start = sim.tickCount as number;
      let last = pos(squad);
      let arrived = -1;
      while ((sim.tickCount as number) - start < maxTicks) {
        L.step(10, { paint: false });
        const now = pos(squad);
        const still = Math.hypot(now[0] - last[0], now[1] - last[1]) < 1e-6;
        last = now;
        if (still && Math.hypot(now[0] - mark[0], now[1] - mark[1]) < 0.8) {
          arrived = (sim.tickCount as number) - start;
          break;
        }
      }
      if (arrived >= 0) L.step(100, { paint: false });
      const at = pos(squad);
      let nearestOwn = Infinity;
      for (const u of own) if (st.alive[u.id] === 1) nearestOwn = Math.min(nearestOwn, Math.hypot(pos(u.id)[0] - at[0], pos(u.id)[1] - at[1]));
      // Every unit that lived after the removal must still live with the health it had: nobody was hit on the way.
      let hpAll = 0;
      let hurt = 0;
      for (const i of living) {
        if (st.alive[i] !== 1) hurt++;
        else hpAll += st.hp[i] as number;
      }
      if (hurt === 0 && hpAll !== hpAll0) hurt = -1;
      return { tick: sim.tickCount as number, arrived, at, hp: st.alive[squad] === 1 ? (st.hp[squad] as number) : 0, hp0, nearestOwn, removed, hurt, error: '' };
    },
    [mark, TICKS, DIVERS] as const
  );
  console.log(`[walk] ${TAG} ${tag} ${map}: ${JSON.stringify(got)}`);
  // A walk that went wrong does not stop the pictures (the land is still worth them): it is said here and in the record,
  // and the map's Sarim step is then not measured. Two pages of one map that disagree are refused below: that is a real fault.
  const wrong =
    got.error !== ''
      ? got.error
      : got.arrived < 0
        ? `the squad did not reach ${mark.join(',')} within ${TICKS} ticks (it stands at ${got.at.join(',')})`
        : got.hp !== got.hp0
          ? `the squad was hurt on the way (${got.hp} of ${got.hp0})`
          : got.hurt !== 0
            ? `${got.hurt > 0 ? `${got.hurt} unit(s) died` : 'a unit lost health'} while the squad walked: the frame is not calm`
            : !(got.nearestOwn <= WALK_SEEN_TILES)
            ? `the squad stands ${got.nearestOwn.toFixed(1)} tiles from the nearest own unit, over ${WALK_SEEN_TILES}: it may not be seen, so not drawn`
            : '';
  if (wrong !== '') {
    console.error(`[walk] ${TAG} ${tag} ${map}: WRONG: ${wrong}`);
    walkWrong.set(map, wrong);
  }
  const earlier = walks.get(map);
  if (earlier === undefined) walks.set(map, got);
  else if (earlier.tick !== got.tick || earlier.at[0] !== got.at[0] || earlier.at[1] !== got.at[1]) {
    throw new Error(`walk ${map}: this page ended at tick ${got.tick} at ${got.at.join(',')}, an earlier page of the map at tick ${earlier.tick} at ${earlier.at.join(',')}`);
  }
  return got.tick;
}
/** A walked squad must end this near an own unit, in tiles: well inside every own unit's sight on open ground. */
const WALK_SEEN_TILES = 5;

// -- the run ----------------------------------------------------------------------------------------------------------------------
/** `--stage=no` skips the staged frame of `--map` (its play, wide and close pictures): a run of the extra passes alone. */
const NO_STAGE = arg('stage', 'yes') === 'no';
/** The GPU the pictures were drawn on: the staged page's, or the first extra page's when there is no staged frame. */
let gpu = '';
let stagedFrame: Staged | null = null;
const shots: Record<string, string> = {};
const facts: Record<string, unknown> = {};
if (!NO_STAGE) {
  const b = await boot(`${TOD === '' ? '' : `&tod=${TOD}`}${QUERY}`, 'high');
  gpu = b.gpu;
  const staged = await stage(b.page);
  stagedFrame = staged;
  console.log(`[stage] ${TAG}: ${JSON.stringify(staged)}`);
  if (staged.startTick !== 0) await fail(`${TAG}: the page was not frozen at tick 0 (it was at ${staged.startTick})`, 1);
  await placed(TAG, staged);
  if (SAME_AS !== '') {
    const earlier = JSON.parse(readFileSync(SAME_AS, 'utf8')) as { staged: Staged };
    if (JSON.stringify([earlier.staged.units, earlier.staged.tick]) !== JSON.stringify([staged.units, staged.tick])) {
      await fail(`${TAG}: the units did not end where ${SAME_AS}'s ended, so this is not a picture of the same moment`, 1);
    }
  }
  for (const v of VIEWS) {
    await lm(b.page, (a, x) => {
      const [z, cx, cy] = x as [number, number, number];
      a.setView(z, cx, cy);
      a.draw(8);
    }, [v.zoom, v.at[0], v.at[1]]);
    shots[v.id] = await shot(b.page, path.join(out, `${TAG}-${v.id}.png`));
    // Nobody else of the other side may stand in this picture: each must be outside the canvas by a margin.
    const seen = await lm(b.page, (a, x) => {
      const [list, margin] = x as [{ id: number; type: string; x: number; y: number }[], number];
      const inView: string[] = [];
      for (const u of list) {
        const p = a.screen(u.x, u.y);
        if (p.x > -margin && p.x < window.innerWidth + margin && p.y > -margin && p.y < window.innerHeight + margin) inView.push(`${u.type} at ${u.x.toFixed(1)},${u.y.toFixed(1)}`);
      }
      return inView;
    }, [staged.away, AWAY_MARGIN_PX]);
    if (seen.length > 0) await fail(`${TAG} ${v.id}: other units of the other side are in the picture: ${seen.join('; ')}`, 1);
    facts[v.id] = await lm(b.page, (a) => a.facts());
    console.log(`[facts] ${TAG} ${v.id}: ${JSON.stringify(facts[v.id])}`);
    const key = String((facts[v.id] as { key?: unknown }).key ?? '');
    if (PROGRAM !== '' && !key.endsWith(PROGRAM)) await fail(`${TAG} ${v.id}: the ground program is ...${key}, not ...${PROGRAM}`, 1);
  }
  if (b.errors.length > 0) await fail(`${TAG}: ${b.errors.length} console error(s): ${b.errors[0]}`, 1);
  for (const w of b.warnings) console.log(`[warn] ${TAG}: ${w}`);
  await b.page.close();
}

// -- the other maps: land pictures at tick 0, one page at a time in the same browser ------------------------------------------------
interface LandShot extends LandView {
  file: string;
  key: string;
  tick: number;
  /** The strength the page draws its open-ground image at (`uSandStrength`), read after the frame settled. */
  sand: number;
  /** The time of day the page's renderer was handed (`RendererOptions.timeOfDay`; `day` when it was handed none). */
  tod: string;
  /** Run 14: how the page's renderer was told to draw a one-tile ridge (`TerrainTones.ribs`; `shipped` when told nothing). */
  ribs: string;
  /** GH-3248: every living unit inside the picture, with its place in the PICTURE's pixels (`px`, `py`), so a unit's
   *  brightness step from the ground it stands on can be measured on today's picture and on the mock's at the same spot.
   *  LISTED IS NOT DRAWN: hiding the `fog` layer lifts the shroud and nothing else, so a unit of the other side that no
   *  own unit sees is in this list and absent from the picture (run 12 measured bare sand at both Sarim squads of Beit
   *  Sahwan). The staged frame, which walks a squad of the other side up to the own force, shows one, and so does a map
 *  named in `--walk`. */
  units: { type: string; side: number; x: number; y: number; px: number; py: number }[];
  /** GH-3248: one frame of this view, counted: draw calls, triangles, and what the renderer holds. */
  facts: { calls: number; triangles: number; textures: number; geometries: number; groundTextureBytes: number };
}
/** One land picture of the page as it stands: the camera on the view's tile, the chrome hidden, the frame settled. */
async function landShot(page: Page, view: LandView, file: string): Promise<LandShot> {
  const seen = await page.evaluate(
    ([zoom, x, y, frames, ms]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const L = (window as any).__lions;
      const r = L.renderer;
      const canvas: HTMLCanvasElement = r.canvas;
      const keep = new Set<Element>();
      for (let e: Element | null = canvas; e; e = e.parentElement) keep.add(e);
      for (const e of Array.from(document.body.querySelectorAll('*'))) {
        if (!keep.has(e) && !e.contains(canvas) && e !== canvas) (e as HTMLElement).style.visibility = 'hidden';
      }
      canvas.style.visibility = 'visible';
      r.setDebugLayerVisible('fog', false);
      r.selection = [];
      r.camera.x = x;
      r.camera.y = y;
      r.camera.zoom = zoom;
      for (let f = 0; f < frames; f++) L.paint(1, ms);
      const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
      for (let i = 0; i < 8; i++) r.frame(1, 0);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const p = r.renderer.properties.get(r.groundMat).currentProgram;
      const st = L.sim.state;
      const units: { type: string; side: number; x: number; y: number; px: number; py: number }[] = [];
      const box = canvas.getBoundingClientRect();
      for (let i = 0; i < L.sim.entityCount; i++) {
        if (st.alive[i] !== 1) continue;
        const wx = (st.posX[i] as number) / 65536;
        const wy = (st.posY[i] as number) / 65536;
        const at = r.worldToScreen(wx, wy);
        if (at.x < 0 || at.y < 0 || at.x >= box.width || at.y >= box.height) continue;
        units.push({ type: String(L.sim.unitTypes[st.typeIdx[i]].id), side: st.side[i] as number, x: wx, y: wy, px: (at.x * canvas.width) / box.width, py: (at.y * canvas.height) / box.height });
      }
      const info = r.renderer.info;
      info.autoReset = false;
      info.reset();
      r.frame(1, 0);
      const calls = info.render.calls as number;
      const triangles = info.render.triangles as number;
      info.autoReset = true;
      let groundTextureBytes = 0;
      const held = new Set<unknown>();
      for (const k of ['uSand', 'uRock', 'uScrub', 'uGrove', 'uKnoll', 'uSoil', 'uMottle']) {
        const t = r.groundMat.uniforms[k]?.value;
        const w = t?.image?.width ?? 0;
        const h = t?.image?.height ?? 0;
        if (!t || held.has(t) || !(w > 1 && h > 1)) continue;
        held.add(t);
        groundTextureBytes += Math.round(w * h * 4 * (t.generateMipmaps === false ? 1 : 4 / 3));
      }
      const facts = { calls, triangles, textures: info.memory.textures as number, geometries: info.memory.geometries as number, groundTextureBytes };
      return { tick: L.sim.tickCount as number, key: String(p?.cacheKey ?? '').slice(-40), sand: Number(r.groundMat.uniforms.uSandStrength?.value ?? -1), tod: String(r.opts?.timeOfDay ?? 'day'), ribs: String(r.opts?.terrainTones?.ribs ?? 'shipped'), units, facts };
    },
    [view.zoom, view.x, view.y, 20, SETTLE_FRAME_MS] as const
  );
  return { ...view, file: await shot(page, file), ...seen };
}

const also: LandShot[] = [];
for (const map of [...new Set(ALSO.map((a) => a.map))]) {
  const o = await boot(`${todQuery(map)}${QUERY}`, 'high', map);
  if (gpu === '') gpu = o.gpu;
  let n = 0;
  let want = 0;
  try {
    want = await walkIn(o.page, map, 'also');
  } catch (e) {
    await fail(`${TAG} ${map}: ${e instanceof Error ? e.message : String(e)}`, 1);
  }
  for (const view of ALSO.filter((a) => a.map === map)) {
    const seen = await landShot(o.page, view, path.join(out, `${TAG}-${map}-${++n}.png`));
    if (seen.tick !== want) await fail(`${TAG} ${map}: the page was not frozen at tick ${want} (it was at ${seen.tick})`, 1);
    if (PROGRAM !== '' && !seen.key.endsWith(PROGRAM)) await fail(`${TAG} ${map}: the ground program is ...${seen.key}, not ...${PROGRAM}`, 1);
    also.push(seen);
    console.log(`[also] ${TAG} ${map} ${n}: ${JSON.stringify(seen)}`);
  }
  if (o.errors.length > 0) await fail(`${TAG} ${map}: ${o.errors.length} console error(s): ${o.errors[0]}`, 1);
  for (const w of o.warnings) console.log(`[warn] ${TAG} ${map}: ${w}`);
  await o.page.close();
}

// -- the same land on Medium and on Low: each map booted on that preset, each tried by itself -----------------------------------
const presetShots: (LandShot & { preset: string; shadowMap: number })[] = [];
let presetRefused = '';
for (const preset of ['medium', 'low'] as const) {
  for (const map of [...new Set(PRESET_VIEWS[preset].map((a) => a.map))]) {
    try {
      const o = await boot(`${todQuery(map)}${QUERY}`, preset, map);
      const shadowMap = await o.page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const scene = (window as any).__lions.renderer.scene;
        let size = 0;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        scene.traverse((n: any) => {
          if (n.isDirectionalLight && n.castShadow) size = Math.max(size, n.shadow.mapSize.x as number);
        });
        return size;
      });
      if (shadowMap !== PRESET_SHADOW_MAP[preset]) throw new Error(`${preset} ${map}: the shadow map is ${shadowMap}, not ${PRESET_SHADOW_MAP[preset]}: the preset did not reach the page`);
      let n = 0;
      const want = await walkIn(o.page, map, preset);
      for (const view of PRESET_VIEWS[preset].filter((a) => a.map === map)) {
        const seen = await landShot(o.page, view, path.join(out, `${TAG}-${preset}-${map}-${++n}.png`));
        if (seen.tick !== want) throw new Error(`${preset} ${map}: the page was not frozen at tick ${want} (it was at ${seen.tick})`);
        presetShots.push({ ...seen, preset, shadowMap });
        console.log(`[${preset}] ${TAG} ${map} ${n}: ${JSON.stringify({ ...seen, shadowMap })}`);
      }
      if (o.errors.length > 0) throw new Error(`${preset} ${map}: ${o.errors.length} console error(s): ${o.errors[0]}`);
      for (const w of o.warnings) console.log(`[warn] ${TAG} ${preset} ${map}: ${w}`);
      await o.page.close();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      presetRefused = presetRefused === '' ? why : `${presetRefused}; ${why}`;
      console.error(`[${preset}] ${TAG}: REFUSED: ${why}`);
    }
  }
}

// -- today's land of the same places: the map file as `--today-rev` holds it, in the same browser -------------------------------
const today: LandShot[] = [];
const plain: LandShot[] = [];
let todayRefused = '';
let plainRefused = '';
// Each plain map is tried by itself, and today's pictures after them whatever happened: one refused page loses only its own.
for (const map of [...new Set(PLAIN.map((a) => a.map))]) {
  try {
    const o = await boot(`${todQuery(map)}${QUERY}${PLAIN_QUERY}`, 'high', map);
    let n = 0;
    const want = await walkIn(o.page, map, 'plain');
    for (const view of PLAIN.filter((a) => a.map === map)) {
      const seen = await landShot(o.page, view, path.join(out, `${TAG}-plain-${map}-${++n}.png`));
      if (seen.tick !== want) throw new Error(`plain ${map}: the page was not frozen at tick ${want} (it was at ${seen.tick})`);
      if (seen.key.endsWith('-land')) throw new Error(`plain ${map}: the ground program is ...${seen.key}: ${PLAIN_QUERY} did nothing`);
      plain.push(seen);
      console.log(`[plain] ${TAG} ${map} ${n}: ${JSON.stringify(seen)}`);
    }
    if (o.errors.length > 0) throw new Error(`plain ${map}: ${o.errors.length} console error(s): ${o.errors[0]}`);
    for (const w of o.warnings) console.log(`[warn] ${TAG} plain ${map}: ${w}`);
    await o.page.close();
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    plainRefused = plainRefused === '' ? why : `${plainRefused}; ${why}`;
    console.error(`[plain] ${TAG}: REFUSED: ${why}`);
  }
}
const alts: { name: string; query: string; shots: LandShot[]; refused?: string }[] = [];
for (const set of ALTS) {
  if (set.views.length === 0) continue;
  const shotsOf: LandShot[] = [];
  let refused = '';
  for (const map of [...new Set(set.views.map((a) => a.map))]) {
    try {
      const o = await boot(`${todQuery(map)}${QUERY}${set.query}`, 'high', map);
      let n = 0;
      const want = await walkIn(o.page, map, set.name);
      for (const view of set.views.filter((a) => a.map === map)) {
        const seen = await landShot(o.page, view, path.join(out, `${TAG}-${set.name}-${map}-${++n}.png`));
        if (seen.tick !== want) throw new Error(`${set.name} ${map}: the page was not frozen at tick ${want} (it was at ${seen.tick})`);
        // A rib flag that did not reach the renderer would photograph the shipped rib under another name.
        const rib = /[&?]rib=([ab])\b/.exec(set.query)?.[1];
        const wantRibs = rib === 'a' ? 'beds' : rib === 'b' ? 'smooth' : 'shipped';
        if (seen.ribs !== wantRibs) throw new Error(`${set.name} ${map}: the renderer draws its ribs as "${seen.ribs}", not "${wantRibs}"`);
        shotsOf.push(seen);
        console.log(`[${set.name}] ${TAG} ${map} ${n}: ${JSON.stringify(seen)}`);
      }
      for (const w of o.warnings) console.log(`[warn] ${TAG} ${set.name} ${map}: ${w}`);
      if (o.errors.length > 0) throw new Error(`${set.name} ${map}: ${o.errors.length} console error(s): ${o.errors[0]}`);
      await o.page.close();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      refused = refused === '' ? why : `${refused}; ${why}`;
      console.error(`[${set.name}] ${TAG}: REFUSED: ${why}`);
    }
  }
  alts.push({ name: set.name, query: set.query, shots: shotsOf, ...(refused === '' ? {} : { refused }) });
}
const todayPresets: (LandShot & { preset: string })[] = [];
try {
 for (const [preset, views] of [['high', TODAY], ['medium', TODAY_PRESETS.medium], ['low', TODAY_PRESETS.low]] as const) {
  for (const map of [...new Set(views.map((a) => a.map))]) {
    const text = TODAY_TEXT.get(map) ?? '';
    let asked = 0;
    const o = await boot(`${todQuery(map)}${QUERY}`, preset, map, async (page) => {
      await page.route(new RegExp(`/data/maps/${map}\\.json(\\?|$)`), async (route) => {
        asked++;
        await route.fulfill({ status: 200, contentType: 'text/javascript', body: `export default ${text};\n` });
      });
    });
    if (asked === 0) throw new Error(`${map}: the page never asked for data/maps/${map}.json, so it drew the tree's own file`);
    let n = 0;
    const want = await walkIn(o.page, map, `today ${preset}`);
    for (const view of views.filter((a) => a.map === map)) {
      const seen = await landShot(o.page, view, path.join(out, `${TAG}-today-${preset === 'high' ? '' : `${preset}-`}${map}-${++n}.png`));
      if (seen.tick !== want) throw new Error(`${map}: the page was not frozen at tick ${want} (it was at ${seen.tick})`);
      if (seen.key.endsWith('-land')) throw new Error(`${map}: the ground program is ...${seen.key}: the land block was drawn after all`);
      if (preset === 'high') today.push(seen);
      else todayPresets.push({ ...seen, preset });
      console.log(`[today${preset === 'high' ? '' : ` ${preset}`}] ${TAG} ${map} ${n}: ${JSON.stringify({ ...seen, asked, rev: TODAY_REV })}`);
    }
    if (o.errors.length > 0) throw new Error(`${map}: ${o.errors.length} console error(s): ${o.errors[0]}`);
    for (const w of o.warnings) console.log(`[warn] ${TAG} today ${map}: ${w}`);
    await o.page.close();
  }
 }
} catch (e) {
  todayRefused = e instanceof Error ? e.message : String(e);
  console.error(`[today] ${TAG}: REFUSED: ${todayRefused}`);
}
const file = path.join(out, `${TAG}.json`);
writeFileSync(
  file,
  JSON.stringify(
    {
      conditions: { map: MAP, query: `${BASE}${TOD === '' ? '' : `&tod=${TOD}`}${QUERY}`, root, preset: 'high', dpr: DPR, viewport: '1440x900', gpu, canvas: stagedFrame?.canvas ?? null, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model },
      views: VIEWS,
      staged: stagedFrame,
      walks: Object.fromEntries(walks),
      walkWrong: Object.fromEntries(walkWrong),
      facts,
      shots,
      also,
      plain: { query: PLAIN_QUERY, shots: plain, ...(plainRefused === '' ? {} : { refused: plainRefused }) },
      presets: { shots: presetShots, ...(presetRefused === '' ? {} : { refused: presetRefused }) },
      today: { rev: TODAY_REV, shots: today, presets: todayPresets, ...(todayRefused === '' ? {} : { refused: todayRefused }) },
      alts,
    },
    null,
    2
  )
);
console.log(`[done] ${file} (load average ${os.loadavg()[0]?.toFixed(2)})`);
await browser.close();
stop();
process.exit(todayRefused === '' && plainRefused === '' && presetRefused === '' && alts.every((a) => a.refused === undefined) ? 0 : 3);
