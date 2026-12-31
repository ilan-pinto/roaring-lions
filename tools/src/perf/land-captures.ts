/**
 * GH-3187: one way of drawing a map's land, photographed as a calm frame, in ONE Metal browser page.
 *
 *   pnpm --filter @lions/tools exec tsx src/perf/land-captures.ts -- --port=5191 --tag=<name> --out=<dir>
 *       [--root=<another checkout>] [--query=<extra URL flags>] [--same-as=<an earlier run's json>] [--program=<suffix>]
 *       [--ticks=4000] [--tod=dusk] [--tod-of=<map>:<tod>[;...]] [--stage=no] [--medium=<views>] [--low=<views>] [--close=<x>,<y>[,<zoom>]] [--also=<map>:<x>,<y>[,<zoom>][;<map>:...]]
 *       [--today=<map>:<x>,<y>[,<zoom>][;...] --today-rev=<git revision>]
 *       [--plain=<map>:<x>,<y>[,<zoom>][;...]]
 *       [--medium=<map>:<x>,<y>[,<zoom>][;...]] [--low=<map>:<x>,<y>[,<zoom>][;...]]
 *       [--ringed=<map>:<x>,<y>[,<zoom>][;...]]
 *       [--soil=<map>:<x>,<y>[,<zoom>][;...] --soil-tone=<palette key> --soil-strength=<0..1>]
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
 * ANOTHER EARTH ON THE SAME PAGE (`--soil`, with `--soil-tone` and `--soil-strength`; GH-3389). LAST on an `--also` map's
 * page, the land program's two earth uniforms are set from here, `uSoilTone` to the palette key's colour (as linear light)
 * and `uLandEarthTone` to the strength, and each tile given is photographed: `<tag>-<map>-soil-<n>.png`. It is a look at
 * a candidate earth colour beside the built one in one run, with no change to the game: nothing in the tree reads these
 * flags. It moves EVERY earth that page draws: the cliff feet and the soil patches as well as a grove's tilled floor.
 * REFUSED (exit 2, before a browser starts): a tone that is no palette key, a strength outside 0..1, a map with no
 * `--also` view. REFUSED on the page (the JSON is still written, exit 3): a ground with no land program; uniforms that do
 * not hold the asked values after the frames were painted (something wrote them back); a picture that is byte for byte
 * the `--also` picture of the same view (the change drew nothing).
 *
 * THE CLIFFS' OUTLINE (`--outline=<map>:<x>,<y>[,<zoom>];...`). Each map named is booted three times in the same browser, its
 * committed file answered with the land block's `outline` taken out, then `gentle`, then `strong`, and nothing else changed:
 * `<tag>-outline-<none|gentle|strong>-<map>-<n>.png`. The map's `--squads` stand in all three, selected, so their rings are
 * drawn. REFUSED: a page whose renderer was not handed the outline asked for.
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
import { paletteColor } from '@lions/data';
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
/** `--outline=<map>:<x>,<y>[,<zoom>];...`: the map with its cliffs' outline straight, gentle and strong (see the header). */
const OUTLINE = landViews('outline');
const OUTLINES = ['none', 'gentle', 'strong'] as const;
/** `--ringed=<map>:<x>,<y>[,<zoom>];...`: more pictures of an `--also` or `--today` map's page, with the units the page
 *  had selected when it booted selected again (`<tag>-<map>-ringed-<n>.png`, `<tag>-today-<map>-ringed-<n>.png`): how a
 *  selection ring lies on the ground beside a ridge. Every other land picture is taken with nothing selected. Each shot
 *  records how many units were selected (`rings`); nothing is refused on it, so read the record. */
const RINGED = landViews('ringed');
/** `--squads=<map>:<unit id>,<side>,<x>,<y>;...`: units stood on an `--also` map's page AFTER its own pictures, and its first
 *  view taken again with them (`<tag>-<map>-squads-1.png`; on a `--today` page of the map too, `<tag>-today-<map>-squads-1.png`): whether what grows there hides a man (GH-3389, the orchard's
 *  crowns). They are spawned at tick 0 and nothing is stepped. The id must be one the sandbox page has registered. */
const SQUADS = arg('squads', '')
  .split(';')
  .filter((v) => v !== '')
  .map((v) => {
    const [map, rest] = v.split(':');
    const [type, ...numbers] = (rest ?? '').split(',');
    const n = numbers.map(Number);
    if (map === undefined || type === undefined || !/^[a-z0-9_]+$/.test(type) || n.length !== 3 || n.some((k) => !Number.isFinite(k))) {
      console.error(`land: --squads takes <map>:<unit id>,<side>,<x>,<y> entries joined by ';', not "${v}"`);
      process.exit(2);
    }
    return { map, type, side: n[0] as number, x: n[1] as number, y: n[2] as number };
  });
for (const u of SQUADS) {
  if (![...ALSO, ...OUTLINE].some((a) => a.map === u.map)) {
    console.error(`land: --squads names ${u.map}, which has no --also or --outline view: the squads stand on one of those pages`);
    process.exit(2);
  }
}
/** `--soil=<map>:<x>,<y>[,<zoom>];...`: more pictures of an `--also` map's page with another earth (see the header). */
const SOIL = landViews('soil');
const SOIL_TONE = arg('soil-tone', '');
const SOIL_STRENGTH = Number(arg('soil-strength', 'NaN'));
/** The tone as linear light, the form `uSoilTone` holds (`hexToLinear` in the renderer; restated, not imported). */
let soilLinear: [number, number, number] = [0, 0, 0];
if (SOIL.length > 0) {
  let hex = '';
  try {
    hex = paletteColor(SOIL_TONE);
  } catch {
    hex = '';
  }
  // `paletteColor` answers an unknown key with its magenta sentinel and does not throw.
  if (!/^#[0-9a-fA-F]{6}$/.test(hex) || hex.toUpperCase() === '#FF00FF') {
    console.error(`land: --soil needs --soil-tone=<a palette key>; '${SOIL_TONE}' is none`);
    process.exit(2);
  }
  if (!(SOIL_STRENGTH >= 0 && SOIL_STRENGTH <= 1)) {
    console.error(`land: --soil needs --soil-strength=<0..1>; got '${arg('soil-strength', '')}'`);
    process.exit(2);
  }
  for (const v of SOIL) {
    if (!ALSO.some((a) => a.map === v.map)) {
      console.error(`land: --soil names ${v.map}, which has no --also view: the earth is changed on an --also page`);
      process.exit(2);
    }
  }
  const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  soilLinear = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
}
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
/** `--today=<map>:<x>,<y>[,<zoom>];...`: the same, with the map's file as `--today-rev` holds it (no land block). */
const TODAY = landViews('today');
const TODAY_REV = arg('today-rev', '');
if (TODAY.length > 0 && TODAY_REV === '') {
  console.error('land: --today needs --today-rev=<git revision whose map files carry no land block>');
  process.exit(2);
}
/** Each `--today` map's file as `--today-rev` holds it, read and checked BEFORE a browser is started: a revision that
 *  cannot be read, or whose file carries a `land` block, is refused here (exit 2) and nothing is photographed. */
const TODAY_TEXT = new Map<string, string>();
for (const map of new Set(TODAY.map((a) => a.map))) {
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
  /** How many units were selected in the picture. */
  rings: number;
}
/** One land picture of the page as it stands: the camera on the view's tile, the chrome hidden, the frame settled.
 *  `ringed`: with the units the page had selected when it was first photographed selected again; else with none. */
async function landShot(page: Page, view: LandView, file: string, ringed: boolean = false): Promise<LandShot> {
  const seen = await page.evaluate(
    ([zoom, x, y, frames, ms, rings]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const w = window as any;
      const L = w.__lions;
      const r = L.renderer;
      if (w.__landSelected === undefined) w.__landSelected = Array.from(r.selection as number[]);
      const canvas: HTMLCanvasElement = r.canvas;
      const keep = new Set<Element>();
      for (let e: Element | null = canvas; e; e = e.parentElement) keep.add(e);
      for (const e of Array.from(document.body.querySelectorAll('*'))) {
        if (!keep.has(e) && !e.contains(canvas) && e !== canvas) (e as HTMLElement).style.visibility = 'hidden';
      }
      canvas.style.visibility = 'visible';
      r.setDebugLayerVisible('fog', false);
      r.selection = rings ? Array.from(w.__landSelected as number[]) : [];
      r.camera.x = x;
      r.camera.y = y;
      r.camera.zoom = zoom;
      for (let f = 0; f < frames; f++) L.paint(1, ms);
      const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
      for (let i = 0; i < 8; i++) r.frame(1, 0);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const p = r.renderer.properties.get(r.groundMat).currentProgram;
      return { tick: L.sim.tickCount as number, key: String(p?.cacheKey ?? '').slice(-40), sand: Number(r.groundMat.uniforms.uSandStrength?.value ?? -1), tod: String(r.opts?.timeOfDay ?? 'day'), rings: (r.selection as number[]).length };
    },
    [view.zoom, view.x, view.y, 20, SETTLE_FRAME_MS, ringed] as const
  );
  return { ...view, file: await shot(page, file), ...seen };
}

/** Stands the map's `--squads` on the page, at tick 0, and answers their entity ids. */
async function standSquads(page: Page, map: string): Promise<((typeof SQUADS)[number] & { id: number })[]> {
  const stood = await page.evaluate((list) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const L = (window as any).__lions;
    const out = list.map((u) => {
      const type = (L.sim.unitTypes as { id: string }[]).findIndex((t) => t.id === u.type);
      if (type < 0) return { ...u, id: -1 };
      return { ...u, id: L.sim.spawn(type, u.side, Math.round(u.x * 65536), Math.round(u.y * 65536)) as number };
    });
    L.renderer.snapshot();
    return out;
  }, SQUADS.filter((a) => a.map === map));
  const unknown = stood.filter((u) => u.id < 0);
  if (unknown.length > 0) await fail(`${TAG} ${map}: --squads names ${unknown.map((u) => u.type).join(', ')}, which this page has not registered`, 2);
  return stood;
}

/** `--squads`: stands the map's units on a page that has already taken its own pictures, and takes `first` again with them.
 *  Null for a map with none. */
async function squadsShot(page: Page, map: string, first: LandView, file: string): Promise<{ seen: LandShot; stood: ((typeof SQUADS)[number] & { id: number })[] } | null> {
  const units = SQUADS.filter((a) => a.map === map);
  if (units.length === 0) return null;
  const stood = await standSquads(page, map);
  const seen = await landShot(page, first, file);
  if (seen.tick !== 0) await fail(`${TAG} ${map}: the page was not frozen at tick 0 (it was at ${seen.tick})`, 1);
  return { seen, stood };
}

const also: LandShot[] = [];
/** The `--soil` pictures, each with the uniforms read back after its frames. */
const soil: (LandShot & { tone: string; strength: number; held: boolean; same: boolean })[] = [];
let soilRefused = '';
/** The `--ringed` pictures of the `--also` pages, then of today's. */
const ringed: LandShot[] = [];
const ringedToday: LandShot[] = [];
for (const map of [...new Set(ALSO.map((a) => a.map))]) {
  const o = await boot(`${todQuery(map)}${QUERY}`, 'high', map);
  if (gpu === '') gpu = o.gpu;
  let n = 0;
  for (const view of ALSO.filter((a) => a.map === map)) {
    const seen = await landShot(o.page, view, path.join(out, `${TAG}-${map}-${++n}.png`));
    if (seen.tick !== 0) await fail(`${TAG} ${map}: the page was not frozen at tick 0 (it was at ${seen.tick})`, 1);
    if (PROGRAM !== '' && !seen.key.endsWith(PROGRAM)) await fail(`${TAG} ${map}: the ground program is ...${seen.key}, not ...${PROGRAM}`, 1);
    also.push(seen);
    console.log(`[also] ${TAG} ${map} ${n}: ${JSON.stringify(seen)}`);
  }
  let m = 0;
  for (const view of RINGED.filter((a) => a.map === map)) {
    const seen = await landShot(o.page, view, path.join(out, `${TAG}-${map}-ringed-${++m}.png`), true);
    ringed.push(seen);
    console.log(`[ringed] ${TAG} ${map} ${m}: ${JSON.stringify(seen)}`);
  }
  const first = ALSO.find((a) => a.map === map);
  const squads = first === undefined ? null : await squadsShot(o.page, map, first, path.join(out, `${TAG}-${map}-squads-1.png`));
  if (squads !== null) {
    also.push(squads.seen);
    console.log(`[squads] ${TAG} ${map}: ${JSON.stringify({ ...squads.seen, stood: squads.stood })}`);
  }
  const soilViews = SOIL.filter((a) => a.map === map);
  if (soilViews.length > 0) {
    // Last on the page: nothing after it reads the ground's own earth.
    const set = await o.page.evaluate(
      ([rgb, strength]) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const u = (window as any).__lions.renderer.groundMat.uniforms;
        if (u.uSoilTone === undefined || u.uLandEarthTone === undefined) return false;
        u.uSoilTone.value.set(rgb[0], rgb[1], rgb[2]);
        u.uLandEarthTone.value = strength;
        return true;
      },
      [soilLinear, SOIL_STRENGTH] as const
    );
    let k = 0;
    for (const view of soilViews) {
      const seen = await landShot(o.page, view, path.join(out, `${TAG}-${map}-soil-${++k}.png`));
      const now = await o.page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const u = (window as any).__lions.renderer.groundMat.uniforms;
        return { tone: u.uSoilTone === undefined ? [] : (u.uSoilTone.value.toArray() as number[]), strength: Number(u.uLandEarthTone?.value ?? -1) };
      });
      const held = set && now.strength === SOIL_STRENGTH && now.tone.length === 3 && now.tone.every((c, i) => Math.abs(c - (soilLinear[i] as number)) < 1e-6);
      const twin = also.find((a) => a.map === map && a.x === view.x && a.y === view.y && a.zoom === view.zoom);
      const same = twin !== undefined && readFileSync(twin.file).equals(readFileSync(seen.file));
      soil.push({ ...seen, tone: SOIL_TONE, strength: SOIL_STRENGTH, held, same });
      console.log(`[soil] ${TAG} ${map} ${k}: ${JSON.stringify({ ...seen, tone: SOIL_TONE, strength: SOIL_STRENGTH, held, same })}`);
      const why = !seen.key.endsWith('-land') ? `the ground program is ...${seen.key}, which draws no land earth` : !held ? 'the earth uniforms did not hold the asked values' : same ? 'the picture is the --also picture of the same view, byte for byte' : '';
      if (why !== '') {
        soilRefused = soilRefused === '' ? `${map} ${k}: ${why}` : `${soilRefused}; ${map} ${k}: ${why}`;
        console.error(`[soil] ${TAG}: REFUSED: ${map} ${k}: ${why}`);
      }
    }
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
      for (const view of PRESET_VIEWS[preset].filter((a) => a.map === map)) {
        const seen = await landShot(o.page, view, path.join(out, `${TAG}-${preset}-${map}-${++n}.png`));
        if (seen.tick !== 0) throw new Error(`${preset} ${map}: the page was not frozen at tick 0 (it was at ${seen.tick})`);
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

// -- the cliffs' outline: one map file in three ways, in the same browser ----------------------------------------------------------
const outlined: (LandShot & { outline: string })[] = [];
let outlineRefused = '';
for (const map of [...new Set(OUTLINE.map((a) => a.map))]) {
  for (const outline of OUTLINES) {
    try {
      const json = JSON.parse(readFileSync(path.join(root, `data/maps/${map}.json`), 'utf8')) as { land?: Record<string, string> };
      if (json.land?.cliffs === undefined) throw new Error(`data/maps/${map}.json cuts no cliffs, so it has no outline to change`);
      delete json.land.outline;
      if (outline !== 'none') json.land.outline = outline;
      const o = await boot(`${todQuery(map)}${QUERY}`, 'high', map, async (page) => {
        await page.route(new RegExp(`/data/maps/${map}\\.json(\\?|$)`), async (route) => {
          await route.fulfill({ status: 200, contentType: 'text/javascript', body: `export default ${JSON.stringify(json)};\n` });
        });
      });
      if (gpu === '') gpu = o.gpu;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const handed = await o.page.evaluate(() => String((window as any).__lions.renderer.opts?.terrainTones?.cliffsRound ?? 'none'));
      if (handed !== outline) throw new Error(`${map}: the renderer was handed the outline "${handed}", not "${outline}"`);
      const stood = await standSquads(o.page, map);
      await o.page.evaluate((ids) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).__landSelected = ids;
      }, stood.map((u) => u.id));
      let n = 0;
      for (const view of OUTLINE.filter((a) => a.map === map)) {
        const seen = await landShot(o.page, view, path.join(out, `${TAG}-outline-${outline}-${map}-${++n}.png`), true);
        if (seen.tick !== 0) throw new Error(`${map}: the page was not frozen at tick 0 (it was at ${seen.tick})`);
        if (PROGRAM !== '' && !seen.key.endsWith(PROGRAM)) throw new Error(`${map}: the ground program is ...${seen.key}, not ...${PROGRAM}`);
        outlined.push({ ...seen, outline });
        console.log(`[outline] ${TAG} ${map} ${outline} ${n}: ${JSON.stringify(seen)}`);
      }
      if (o.errors.length > 0) throw new Error(`${map} ${outline}: ${o.errors.length} console error(s): ${o.errors[0]}`);
      for (const w of o.warnings) console.log(`[warn] ${TAG} outline ${outline} ${map}: ${w}`);
      await o.page.close();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      outlineRefused = outlineRefused === '' ? why : `${outlineRefused}; ${why}`;
      console.error(`[outline] ${TAG}: REFUSED: ${why}`);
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
    for (const view of PLAIN.filter((a) => a.map === map)) {
      const seen = await landShot(o.page, view, path.join(out, `${TAG}-plain-${map}-${++n}.png`));
      if (seen.tick !== 0) throw new Error(`plain ${map}: the page was not frozen at tick 0 (it was at ${seen.tick})`);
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
try {
  for (const map of [...new Set(TODAY.map((a) => a.map))]) {
    const text = TODAY_TEXT.get(map) ?? '';
    let asked = 0;
    const o = await boot(`${todQuery(map)}${QUERY}`, 'high', map, async (page) => {
      await page.route(new RegExp(`/data/maps/${map}\\.json(\\?|$)`), async (route) => {
        asked++;
        await route.fulfill({ status: 200, contentType: 'text/javascript', body: `export default ${text};\n` });
      });
    });
    if (asked === 0) throw new Error(`${map}: the page never asked for data/maps/${map}.json, so it drew the tree's own file`);
    let n = 0;
    for (const view of TODAY.filter((a) => a.map === map)) {
      const seen = await landShot(o.page, view, path.join(out, `${TAG}-today-${map}-${++n}.png`));
      if (seen.tick !== 0) throw new Error(`${map}: the page was not frozen at tick 0 (it was at ${seen.tick})`);
      if (seen.key.endsWith('-land')) throw new Error(`${map}: the ground program is ...${seen.key}: the land block was drawn after all`);
      today.push(seen);
      console.log(`[today] ${TAG} ${map} ${n}: ${JSON.stringify({ ...seen, asked, rev: TODAY_REV })}`);
    }
    // The same squads in today's land, so the two pictures of the first view differ in the land alone.
    const first = TODAY.find((a) => a.map === map);
    const squads = first === undefined ? null : await squadsShot(o.page, map, first, path.join(out, `${TAG}-today-${map}-squads-1.png`));
    if (squads !== null) {
      today.push(squads.seen);
      console.log(`[today squads] ${TAG} ${map}: ${JSON.stringify({ ...squads.seen, stood: squads.stood, rev: TODAY_REV })}`);
    }
    let m = 0;
    for (const view of RINGED.filter((a) => a.map === map)) {
      const seen = await landShot(o.page, view, path.join(out, `${TAG}-today-${map}-ringed-${++m}.png`), true);
      ringedToday.push(seen);
      console.log(`[ringed today] ${TAG} ${map} ${m}: ${JSON.stringify(seen)}`);
    }
    if (o.errors.length > 0) throw new Error(`${map}: ${o.errors.length} console error(s): ${o.errors[0]}`);
    for (const w of o.warnings) console.log(`[warn] ${TAG} today ${map}: ${w}`);
    await o.page.close();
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
      facts,
      shots,
      also,
      soil: { tone: SOIL_TONE, strength: SOIL_STRENGTH, shots: soil, ...(soilRefused === '' ? {} : { refused: soilRefused }) },
      ringed: { shots: ringed, today: ringedToday },
      plain: { query: PLAIN_QUERY, shots: plain, ...(plainRefused === '' ? {} : { refused: plainRefused }) },
      presets: { shots: presetShots, ...(presetRefused === '' ? {} : { refused: presetRefused }) },
      outline: { shots: outlined, ...(outlineRefused === '' ? {} : { refused: outlineRefused }) },
      today: { rev: TODAY_REV, shots: today, ...(todayRefused === '' ? {} : { refused: todayRefused }) },
    },
    null,
    2
  )
);
console.log(`[done] ${file} (load average ${os.loadavg()[0]?.toFixed(2)})`);
await browser.close();
stop();
process.exit(outlineRefused === '' && todayRefused === '' && plainRefused === '' && presetRefused === '' && soilRefused === '' ? 0 : 3);
