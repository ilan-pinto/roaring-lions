// The budgets `pnpm perf:memory -- --gate` judges a walk against, and the
// judging itself -- pure, so `memory-budgets.test.ts` can drive it with
// hand-built readings and watch every check go red.
//
// Budgets are keyed by CAPTURE ENVIRONMENT, for the visual gate's reason
// (`golden-diff/baseline.ts`): the same walk reads differently on SwiftShader
// and on a GPU -- the process total most of all, since a software rasteriser
// keeps every texture in the GPU process's own heap -- so a number measured on
// one is not a budget for the other. A missing environment is exit 3, never a
// silent pass.
import type { MemoryInventory } from '../../../packages/render/src/three/memory-inventory';
import type { LedgerReadout } from './memory-ledger';

export interface Reading {
  label: string;
  atS: number;
  js: { used: number; total: number; backing: number; embedder: number; jsTotal: number };
  dom: { nodes: number; documents: number; listeners: number };
  gpu: { liveBytes: number; liveContexts: number; retainedLostContexts: number; ledger: LedgerReadout };
  process: { total: number; byType: Record<string, number>; method: string };
  inventory: MemoryInventory | null;
  sim: { entityCount: number; tick: number; flowFields: number | null; width: number; height: number } | null;
  uasm: number | string | null;
}

/** Ceilings in MiB for one kind of checkpoint. */
export interface Ceiling {
  jsTotalMiB: number;
  gpuMiB: number;
  processMiB: number;
  /** Decoded ImageBitmaps still reachable (the ledger's `bitmaps`). Logical
   *  bytes like the GPU ledger, so the same on every machine and run -- the
   *  one reading that locks GH-469 savings 1 and 2 in: the process total's
   *  1.25 margin is wider than either saving. */
  bitmapsMiB: number;
}

/** What the walk served (GH-2905): `preview`, the production bundle (`vite build` + `vite preview`, minified, no comments), or
 *  `dev`, the Vite dev server's unbundled module text, which V8 keeps alive with every comment in it. */
export type ServeBasis = 'dev' | 'preview';

export interface MemoryBudget {
  /** How the measurements behind these numbers were taken -- printed with every verdict. */
  conditions: string;
  /** The basis these numbers were measured on (GH-2905). A budget only ever judges a walk made on its own basis. */
  basis: ServeBasis;
  /** Whether the walks behind these numbers had the browser's network inspector on (GH-3071). The inspector keeps a copy of every download, about 200
   *  MiB of the process total after a mission, so a budget only ever judges a walk made the way it was measured. The dev budgets were read with it on. */
  inspector: 'on' | 'off';
  menu: Ceiling;
  /** The JS (heap + ArrayBuffers) ceiling for a menu reached AFTER leaving a mission, when it differs from `menu`'s;
   *  every other ceiling of that reading is `menu`'s. */
  menuAfterJsTotalMiB?: number;
  /** The all-Chromium-processes ceiling for a menu reached AFTER leaving a mission, when it differs from `menu`'s (GH-2905: on the
   *  production bundle the service worker's renderer and Cache Storage cost lands there, and the first menu stays tighter). */
  menuAfterProcessMiB?: number;
  board: Ceiling;
  /** Applied to every mission checkpoint. With `missionJsBySize`, its `jsTotalMiB` is the ceiling for a mission whose
   *  map size is unknown (no `sim` reading), so an unread size is held to the strictest number, never the loosest. */
  mission: Ceiling;
  /** GH-1818: the mission JS ceiling by map SIZE CLASS, ascending by `maxTiles` (width x height of the map the sim
   *  loaded, read from the reading's `sim`, never from a map id). A mission takes the first class whose `maxTiles` its
   *  map fits; a map larger than the last class FAILS, naming its size, so a bigger map needs a ruling rather than
   *  inheriting the loosest number. Absent: every mission is held to `mission.jsTotalMiB`. */
  missionJsBySize?: readonly MissionSizeClass[];
  leak: {
    /** A menu reached AFTER leaving a mission may hold at most this many
     *  PERCENT more JS (heap + ArrayBuffers) than the FIRST menu reading. */
    jsOverMenuPct: number;
    /** ...and at most this many percent more GPU (ledger) than the first menu. */
    gpuOverMenuPct: number;
    /** WebGL contexts that are lost yet still reachable after a forced GC --
     *  a renderer something still holds after its screen was left. */
    maxRetainedLostContexts: number;
    /** DOM nodes alive after a forced GC beyond the first menu's count --
     *  a left screen's detached DOM that something still references. */
    maxExtraNodes: number;
  };
}

export interface MissionSizeClass {
  /** The largest map, in tiles (width x height), this class covers. */
  maxTiles: number;
  jsTotalMiB: number;
  /** How the class is named in a verdict, e.g. `up to 48x48`. */
  name: string;
}

export interface Verdict {
  ok: boolean;
  detail: string;
}

const MiB = 1048576;
const f = (b: number): string => (b / MiB).toFixed(1);

/** `darwin-arm64-metal`, `linux-x64-swiftshader`, ... from the unmasked GL
 *  renderer string the browser actually reported. */
export function envKeyFor(platform: string, arch: string, unmaskedRenderer: string): string {
  const r = unmaskedRenderer.toLowerCase();
  const backend = r.includes('swiftshader') ? 'swiftshader' : r.includes('metal') || r.includes('apple') ? 'metal' : 'gpu';
  return `${platform}-${arch}-${backend}`;
}

/** `c.jsTotalMiB` null: no JS check (a map with no size class, whose JS verdict is the size failure itself). */
function ceilingChecks(r: Reading, c: Omit<Ceiling, 'jsTotalMiB'> & { jsTotalMiB: number | null }, kind: string): Verdict[] {
  const js = c.jsTotalMiB;
  return [
    ...(js === null ? [] : [{ ok: r.js.jsTotal <= js * MiB, detail: `${r.label}: JS heap + ArrayBuffers ${f(r.js.jsTotal)} MiB <= ${js} (${kind})` }]),
    { ok: r.gpu.liveBytes <= c.gpuMiB * MiB, detail: `${r.label}: GPU ledger ${f(r.gpu.liveBytes)} MiB <= ${c.gpuMiB} (${kind})` },
    { ok: r.process.total <= c.processMiB * MiB, detail: `${r.label}: all Chromium processes ${f(r.process.total)} MiB <= ${c.processMiB} (${kind})` },
    {
      ok: r.gpu.ledger.bitmaps.bytes <= c.bitmapsMiB * MiB,
      detail: `${r.label}: decoded ImageBitmaps ${f(r.gpu.ledger.bitmaps.bytes)} MiB <= ${c.bitmapsMiB} (${kind})`,
    },
  ];
}

/** The mission checks, with the JS ceiling of the map's size class when the budget has classes (GH-1818). */
function missionChecks(r: Reading, b: MemoryBudget): Verdict[] {
  const classes = b.missionJsBySize;
  if (classes === undefined || classes.length === 0) return ceilingChecks(r, b.mission, 'mission');
  if (r.sim === null) return ceilingChecks(r, b.mission, 'mission, map size unread: the strictest class');
  const tiles = r.sim.width * r.sim.height;
  const size = `${r.sim.width}x${r.sim.height}`;
  const cls = classes.find((c) => tiles <= c.maxTiles);
  if (cls === undefined) {
    const last = classes[classes.length - 1];
    return [
      { ok: false, detail: `${r.label}: map ${size} (${tiles} tiles) is larger than every mission size class (the last, ${last.name}, is ${last.maxTiles} tiles): no JS ceiling for it` },
      ...ceilingChecks(r, { ...b.mission, jsTotalMiB: null }, `mission, map ${size}`),
    ];
  }
  return ceilingChecks(r, { ...b.mission, jsTotalMiB: cls.jsTotalMiB }, `mission, map ${size}: class ${cls.name}`);
}

/** The leak checks: every menu reached AFTER leaving a mission, against the FIRST menu. Shared by `judge` (the dev-server walk)
 *  and `judgeTab` (the desktop walk), so one rule judges both. */
function leakChecks(menu: Reading, afters: readonly Reading[], leak: MemoryBudget['leak']): Verdict[] {
  const out: Verdict[] = [];
  for (const r of afters) {
    const dj = r.js.jsTotal - menu.js.jsTotal;
    const dg = r.gpu.liveBytes - menu.gpu.liveBytes;
    const pj = (100 * dj) / menu.js.jsTotal;
    const pg = menu.gpu.liveBytes > 0 ? (100 * dg) / menu.gpu.liveBytes : dg > 0 ? Infinity : 0;
    const sign = (x: number): string => (x >= 0 ? '+' : '');
    out.push({
      ok: pj <= leak.jsOverMenuPct,
      detail:
        `${r.label}: JS ${sign(dj)}${f(dj)} MiB (${sign(pj)}${pj.toFixed(1)}%) over the first menu's ` +
        `${f(menu.js.jsTotal)} <= +${leak.jsOverMenuPct}% (leak)`,
    });
    out.push({
      ok: pg <= leak.gpuOverMenuPct,
      detail:
        `${r.label}: GPU ${sign(dg)}${f(dg)} MiB (${sign(pg)}${pg.toFixed(1)}%) over the first menu's ` +
        `${f(menu.gpu.liveBytes)} <= +${leak.gpuOverMenuPct}% (leak)`,
    });
    out.push({
      ok: r.gpu.liveContexts <= menu.gpu.liveContexts,
      detail: `${r.label}: ${r.gpu.liveContexts} live WebGL context(s) <= the menu's ${menu.gpu.liveContexts} (leak)`,
    });
    out.push({
      ok: r.dom.nodes - menu.dom.nodes <= leak.maxExtraNodes,
      detail: `${r.label}: ${r.dom.nodes} DOM nodes, ${r.dom.nodes - menu.dom.nodes} over the first menu's ${menu.dom.nodes} <= ${leak.maxExtraNodes} (leak)`,
    });
    out.push({
      ok: r.gpu.retainedLostContexts <= leak.maxRetainedLostContexts,
      detail: `${r.label}: ${r.gpu.retainedLostContexts} released context(s) still reachable after GC <= ${leak.maxRetainedLostContexts} (leak)`,
    });
  }
  return out;
}

/** Every check, in walk order. A walk with no `menu` reading, or with no
 *  mission at all, is not judged as a pass: it fails, naming what is missing. */
export function judge(readings: readonly Reading[], b: MemoryBudget): Verdict[] {
  const out: Verdict[] = [];
  const menu = readings.find((r) => r.label === 'menu');
  if (!menu) return [{ ok: false, detail: 'no "menu" reading -- the leak baseline is missing' }];
  const missions = readings.filter((r) => r.label.startsWith('mission '));
  const afters = readings.filter((r) => r.label.startsWith('menu after '));
  if (missions.length === 0 || afters.length !== missions.length) {
    return [{ ok: false, detail: `${missions.length} mission reading(s) and ${afters.length} after-leave reading(s): nothing to judge` }];
  }
  for (const [kind, what] of [
    ['start', 'the heaviest mission was not read (GH-3173)'],
    ['late', 'the heaviest mission was not read (GH-3173)'],
    ['orders', 'the mission with the dearest vehicle orders was not read (GH-3179)'],
    ['mixed', 'the mission with vehicles and infantry ordered together was not read (GH-3179)'],
  ]) {
    if (!readings.some((r) => r.label.startsWith(`${kind} `))) out.push({ ok: false, detail: `no "${kind}" reading: ${what}` });
  }
  for (const r of readings) {
    // GH-3173: the graphics card only. The JS, process and bitmap ceilings were measured on the played reading, and `late` is a
    // mission no player has all at once (one of every vehicle, one of every building down). GH-3179: `orders` and `mixed` are
    // `late` in a mission whose brigade owns units it can pay for, and are judged the same way.
    if (['start ', 'late ', 'orders ', 'mixed '].some((kind) => r.label.startsWith(kind))) {
      out.push({ ok: r.gpu.liveBytes <= b.mission.gpuMiB * MiB, detail: `${r.label}: GPU ledger ${f(r.gpu.liveBytes)} MiB <= ${b.mission.gpuMiB} (mission)` });
      continue;
    }
    if (r.label.startsWith('menu after ') && (b.menuAfterJsTotalMiB !== undefined || b.menuAfterProcessMiB !== undefined)) {
      const after = { ...b.menu, jsTotalMiB: b.menuAfterJsTotalMiB ?? b.menu.jsTotalMiB, processMiB: b.menuAfterProcessMiB ?? b.menu.processMiB };
      out.push(...ceilingChecks(r, after, 'menu after a mission'));
    } else if (r.label === 'menu' || r.label.startsWith('menu ')) out.push(...ceilingChecks(r, b.menu, 'menu'));
    else if (r.label === 'board') out.push(...ceilingChecks(r, b.board, 'board'));
    else if (r.label.startsWith('mission ')) out.push(...missionChecks(r, b));
  }
  out.push(...leakChecks(menu, afters, b.leak));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// GH-2070: the desktop build's PER-TAB LOGICAL memory budget (V8 heap plus ArrayBuffers, the GL ledger and decoded bitmaps), measured in plain
// Chromium under Playwright, not in Electron's own processes (the menu leak baseline is the FIRST menu of the walk).
//
// The desktop build (GH-2079, `tools/desktop/`) is the production bundle in Electron's Chromium, one renderer for the whole
// session, so what matters is what ONE tab holds: the JS heap with its ArrayBuffers, the GPU ledger (every byte the page
// asked WebGL for) and the decoded ImageBitmaps still reachable. These three are logical bytes: the ledger and the bitmap
// count agree between Metal and SwiftShader to 0.1 MiB, and the JS heap is V8's own. The process total is NOT in this budget:
// it depends on the rasteriser (SwiftShader keeps every texture in the GPU process's heap) and on the OS's accounting, and
// `MEMORY_BUDGETS` already holds it for the dev walk.
//
// Why a second set of ceilings at all: `MEMORY_BUDGETS` judge the dev server, whose JS carries vite's module text, and its
// GPU ceiling (1,015 MiB) was set at x1.15 over a reading that has since grown to within 5.7% of it. The tab budget is
// measured on `--serve=preview`, the bundle the desktop ships, and it adds the one check no per-component ceiling makes: the
// TAB TOTAL (JS + GPU + bitmaps), so growth spread over all three, each under its own ceiling, still fails.
//
// Ceilings are the largest reading of each kind x a margin, rounded UP to a whole MiB (`TAB_MARGIN`). No ceiling here is
// looser than the one `MEMORY_BUDGETS` holds for the same kind and component.
export interface TabCeiling {
  jsTotalMiB: number;
  gpuMiB: number;
  bitmapsMiB: number;
  /** JS heap + ArrayBuffers + GPU ledger + decoded bitmaps, summed on the same reading. */
  tabMiB: number;
}

export interface DesktopTabBudget {
  conditions: string;
  menu: TabCeiling;
  /** A menu reached AFTER leaving a mission: its JS (the Rapier module, resident for the page once loaded) is higher. */
  menuAfter: TabCeiling;
  board: TabCeiling;
  /** Every mission checkpoint, for a map up to `MISSION_MAX_TILES`. */
  mission: TabCeiling;
  leak: MemoryBudget['leak'];
}

/** The largest map the mission ceilings were measured on (all three walked missions are 48x48). A bigger map grows JS about
 *  6 KiB a tile (GH-1816), so it is refused rather than judged against a number that never saw one. */
export const TAB_MISSION_MAX_TILES = 48 * 48;

/** The tab total of one reading, in bytes. */
export function tabBytes(r: Reading): number {
  return r.js.jsTotal + r.gpu.liveBytes + r.gpu.ledger.bitmaps.bytes;
}

function tabChecks(r: Reading, c: TabCeiling, kind: string): Verdict[] {
  return [
    { ok: r.js.jsTotal <= c.jsTotalMiB * MiB, detail: `${r.label}: JS heap + ArrayBuffers ${f(r.js.jsTotal)} MiB <= ${c.jsTotalMiB} (desktop tab, ${kind})` },
    { ok: r.gpu.liveBytes <= c.gpuMiB * MiB, detail: `${r.label}: GPU ledger ${f(r.gpu.liveBytes)} MiB <= ${c.gpuMiB} (desktop tab, ${kind})` },
    {
      ok: r.gpu.ledger.bitmaps.bytes <= c.bitmapsMiB * MiB,
      detail: `${r.label}: decoded ImageBitmaps ${f(r.gpu.ledger.bitmaps.bytes)} MiB <= ${c.bitmapsMiB} (desktop tab, ${kind})`,
    },
    { ok: tabBytes(r) <= c.tabMiB * MiB, detail: `${r.label}: tab total (JS + GPU + bitmaps) ${f(tabBytes(r))} MiB <= ${c.tabMiB} (desktop tab, ${kind})` },
  ];
}

/** The desktop tab budget against a walk made on the production bundle. Like `judge`, a walk with no baseline menu or no
 *  mission is not a pass; and the leak checks are `judge`'s, unchanged. */
export function judgeTab(readings: readonly Reading[], b: DesktopTabBudget): Verdict[] {
  const menu = readings.find((r) => r.label === 'menu');
  if (!menu) return [{ ok: false, detail: 'no "menu" reading -- the leak baseline is missing' }];
  const missions = readings.filter((r) => r.label.startsWith('mission '));
  const afters = readings.filter((r) => r.label.startsWith('menu after '));
  if (missions.length === 0 || afters.length !== missions.length) {
    return [{ ok: false, detail: `${missions.length} mission reading(s) and ${afters.length} after-leave reading(s): nothing to judge` }];
  }
  const out: Verdict[] = [];
  for (const r of readings) {
    if (r.label.startsWith('menu after ')) out.push(...tabChecks(r, b.menuAfter, 'menu after a mission'));
    else if (r.label === 'menu' || r.label.startsWith('menu ')) out.push(...tabChecks(r, b.menu, 'menu'));
    else if (r.label === 'board') out.push(...tabChecks(r, b.board, 'board'));
    else if (r.label.startsWith('mission ')) {
      const tiles = r.sim === null ? 0 : r.sim.width * r.sim.height;
      if (tiles > TAB_MISSION_MAX_TILES) {
        out.push({ ok: false, detail: `${r.label}: map ${r.sim?.width}x${r.sim?.height} (${tiles} tiles) is larger than the ${TAB_MISSION_MAX_TILES} tiles the desktop tab ceilings were measured on` });
      }
      out.push(...tabChecks(r, b.mission, 'mission'));
    }
  }
  out.push(...leakChecks(menu, afters, b.leak));
  return out;
}

/** Margins over the largest reading of each kind, for the desktop tab budget. The ledger and the bitmap count are exact
 *  (what was ASKED for, the same on every run and machine), so the ledger margin is the smallest; JS moves a MiB or so run to
 *  run; the tab total carries the ledger's, which is nearly all of it. */
export const TAB_MARGIN = { js: 1.1, gpu: 1.05, bitmaps: 1.15, tab: 1.05 } as const;

/** Margins over the largest reading of each kind: JS and the process total
 *  move run to run, the GL ledger does not (it counts what was ASKED for, so
 *  the same tree reads the same bytes on every run and every machine), so it
 *  gets the smallest margin. The leak budgets are percentages of the FIRST
 *  menu reading. Budgets round UP to a whole MiB. */
export const MARGIN = { js: 1.25, gpu: 1.15, process: 1.25, processOff: 1.07, bitmaps: 1.15 } as const;

/** A ceiling for a reading that is 0 today would be 0 x 1.15 = 0, and any one
 *  bitmap would fail it; this is the floor a bitmap ceiling is given instead. */
export const BITMAP_FLOOR_MIB = 16;

/** See docs/PERFORMANCE.md, "Memory", for every reading behind these. */
// GH-469 saving 1 (free each GLB texture's CPU copy after upload) LOWERED the
// process ceilings to its own readings x the same 1.25, never raising one:
// CI n=3 (run 37839390735, attempts 1-3) menu 1122-1198 / after a leave
// 1331-1437 / board 649-651 / mission 2296-2464 MiB; Metal n=3 menu-kind <=
// 1679.9 / board <= 546.1 / mission <= 2716.7. JS and GPU unchanged. And it
// ADDED the bitmap ceiling that actually locks it in: decoded bitmaps read
// 0 at the menu and board and 468 / 532 / 564 MiB at the three missions, the
// same bytes on CI (n=3) and Metal (n=3); x 1.15, with BITMAP_FLOOR_MIB for
// the zeroes. main read 184 / 64 / 888-1004 there, so a revert fails it.
// GH-469 saving 2 (don't decode textures for templates nobody draws), measured
// COMBINED with saving 1 after #478 landed: CI n=1 (run 37853799840) menu
// 1397 / board 648 / mission <= 2008 MiB process, decoded bitmaps 0 at the
// menu and board and 48 / 112 / 108 at the missions; Metal n=3 mission <=
// 2346, bitmaps 48 / 112 / 108-140. Process ceilings re-derived x 1.25 and
// only lowered (linux mission 3080 -> 2511, darwin 3396 -> 2933); the mission
// bitmap ceiling 649 -> 161 (140 x 1.15). Reverting either saving fails it:
// on Metal, saving 1 reverted reads 488-552 at the missions, saving 2
// reverted 500-564.
// GH-469 saving 3 (a lighter live menu backdrop), measured COMBINED with
// savings 1 and 2: CI n=1 (run 37880172368) the menu's GPU ledger 522.1 ->
// 230.8 MiB on every menu reading, process menu <= 1124.5, board 661.4,
// mission <= 2010.6; Metal n=3 menu-kind <= 1394.1, board 529.5, mission <=
// 2303.2. Menu GPU 601 -> 266 (230.8 x 1.15) -- the lock, since main's 522
// fails it -- and the process ceilings x 1.25, only lowered.
// #574 step 2 (vite 7 -> 8) RAISED the three JS ceilings, by the same rule
// (largest reading x 1.25, rounded up), and nothing else. Every JS reading
// moved by one constant, +16.2-18.7 MiB, the same at the menu, the board and
// the missions, and none of it ships: a production build (`--serve=preview`)
// reads the same before and after (Metal: menu 38.6 / 38.5, board 12.8 /
// 12.7 MiB). It is the dev server's script text the page keeps alive. Vite 8
// inlines the prebundled `three` chunk's source map as base64 (vite 7 left it
// in a `.map` file the page never fetched), its Oxc transform keeps comments
// esbuild dropped, and its inline maps are larger. Stripping every inline
// `sourceMappingURL=data:` from the served modules (a Playwright route, the
// menu's heap after two GCs, Metal, n=2 each) reads main 61.0 -> 42.6 and
// vite 8 77.2 -> 44.8 MiB: the maps are 14.0 MiB of the 16.2, and the
// remaining 2.2 is comment text. Not switchable in config: vite 8 forces
// `sourcemap: 'hidden'` on the dep optimizer and inlines the map when it
// serves the chunk, and Oxc has no option that drops comments. The browser-log
// forwarding vite 8 turns on under an AI agent is not it: CI, where it is off,
// moved by the same amount as Metal, where it was on.
// CI n=4 at vite 8 (run 38617289151; run 38626014915 attempts 1-3): menu
// 77.0-77.1, menu-kind <= 83.7, board 52.5-52.6, mission <= 153.1 MiB, against
// main's 60.7-60.9 / 66.7 / 36.2 / 134.4 (n=3, runs 38608056858, 38617193616,
// 38618354579). Metal n=3 at vite 8: menu-kind <= 85.0, board 52.7, mission
// <= 153.3, against main's 69.5 / 36.5 / 136.7 (n=3). After-leave JS stays
// <= +8.6% of the first menu on both, inside the unchanged leak percentages --
// which now resolve less: +20% of a 77 MiB menu is ~15 MiB, not ~11.
// The walk now STRIPS every inline source map from the scripts the dev server
// serves (`strip-inline-maps.ts`, a Playwright route; `--keep-source-maps`
// turns it off), and the three JS ceilings were LOWERED by the same rule to
// what is left. 16.3 MiB of map text comes off 642 of 655 scripts, and the
// heap reads ~32 MiB less at every checkpoint (the page held each map about
// twice). Metal n=3, interleaved with n=3 unstripped on the same tree: menu
// 46.4 (unstripped 78.7-78.8), menu-kind <= 54.0 (86.6), board 20.3 (52.8-52.9),
// mission <= 121.9 (154.9) MiB. After-leave JS is the SAME in MiB either way,
// +5.7-7.6 (+5.9-7.9 unstripped): none of it is map text, so as a percentage
// of the smaller menu it reads +12.2-16.4% (was +7.5-10.0%), inside the
// unchanged leak percentages -- which is the point: +30% of 46.4 MiB fails a
// walk at 13.9 MiB of after-leave growth where +30% of 78.8 let 23.6 through.
// GPU and bitmaps did not move; process moved DOWN (menu <= 1312 against
// <= 1413) and its ceilings are left alone.
// CI n=3 stripped (run 38650120593, attempts 1-3): menu 45.5-45.7, menu-kind
// <= 51.9, board 20.0-20.1, mission <= 122.5 MiB; after-leave +4.7-6.3 MiB
// (+10.4-13.7%), the three walks within 0.2 MiB of each other at every
// checkpoint. Linux JS ceilings: menu 105 -> 65, board 66 -> 26, mission
// 192 -> 154. GPU, bitmaps and process did not move (menu process <= 1124
// against 1406). The leak check now fails a walk at +9.1 MiB of after-leave
// growth on CI (+20% of 45.6), where #611's let +15.4 through.
export const MEMORY_BUDGETS: Readonly<Record<string, MemoryBudget>> = {
  // CI's `memory` job. ubuntu-latest, ANGLE/SwiftShader, 1400x900 @1x, dev
  // server, n=4 walks on four runners (2026-10-08, run 37826952688: the
  // `memory` job and three `memory-calibrate` runners). Largest readings:
  // menu-kind JS 59.7 / GPU 522.1 / process 1636.5; board 31.9 / 138.3 /
  // 750.7; mission 125.2 / 882.2 / 2927.0 MiB; after-leave JS +9.8% and GPU
  // +0.0% over the menu, DOM nodes +0, no released context reachable. A fifth
  // walk with 10 s play slices (run 37820472000) read inside these but for a
  // mission process total of 2946.7. Leak percentages are about twice the
  // largest measured, rounded up to 5.
  'linux-x64-swiftshader': {
    basis: 'dev',
    inspector: 'on',
    conditions: 'linux-x64-swiftshader: ubuntu-latest, SwiftShader, 1400x900 @1x, dev server, n=4 (process and bitmaps re-measured at GH-469 savings 1+2+3: CI n=1, Metal n=3; JS re-measured at vite 8 with inline source maps stripped: CI n=3, Metal n=3), margins JS x1.25 GPU x1.15 process x1.25 bitmaps x1.15',
    menu: { jsTotalMiB: 65, gpuMiB: 266, processMiB: 1406, bitmapsMiB: 16 },
    // lead ruling 10 Nov: Meshy Rifle Squad template +7.9 MiB, measured on CI run 42778024885: 68.2-68.9 MiB
    // (menu after leaving umm_zeitoun_4 / khan_rafid_3; locally 67.4-67.7, SwiftShader); the first menu stays at 65
    // lead ruling 10 Nov: GH-1197 P1 blast ring and munitions table, measured 70.1 on CI. Was 70.
    // lead ruling 20 Nov 2026 (GH-1400), ragdolls ON at `high`: 72 -> 78. The Rapier wasm module (about 5-9 MiB of
    // JS heap + ArrayBuffers, resident for the page once the first ragdoll loads it and never unloaded) is the whole
    // difference: CI run 44578814135 read 77.6 / 74.8 / 75.8 after leaving qarn_hadid_3 / umm_zeitoun_4 / khan_rafid_3
    // where the same base without it reads 68.8-70.8 (run 44579375242). Flat across missions, so no leak. Was 72.
    menuAfterJsTotalMiB: 78,
    // lead ruling 15 Nov 2026: board JS 26 -> 27. No leak: every main run through 9e9b10e read 25.9 MiB, and the
    // eager app code merged 15 Nov (telemetry client_error/perf/boot, PR 1427; the quality hint, PR 1430) added
    // ~44 KB of board heap, reading 26.0 on CI (runs 43719869311, 43717382552). PR 1449 lazy-loads the hint (-19 KB).
    // Was 26.
    // lead ruling 21 Dec 2026 (GH-73 fortification, B1+B2 on PR 2885): board JS 27 -> 28. No leak: the growth is the
    // statically imported sim and app source the dev server serves to every route. dev's push `memory` jobs read the
    // board at 26.92-26.94 MiB (e6f71dd4b 28,230,572 B; 17bbe3587 28,237,021; 7734dff68 28,244,662; 726551920
    // 28,249,031); B2 (fd2fffc55, run 50754691813) read 27.015 (28,327,586 B), +88.4 KiB over its base 17bbe3587, of
    // which +56.8 KB is backing store against +55.9 KB of added sim/app/net source. B3 adds ~17 KiB more. The
    // instrument (it counts comments a build strips) is GH-2905. No other limit moved. Was 27.
    board: { jsTotalMiB: 28, gpuMiB: 159, processMiB: 810, bitmapsMiB: 16 },
    // lead ruling 22 Nov 2026 (~15:00Z): mission JS 154 -> 160, trim later (GH-1739). dev read umm_zeitoun_4 at up to
    // 154.5 MiB (PR 1684's run, lobby code only); PR 1566 (ragdolls on at high) read qarn_hadid_3 156.6 and
    // umm_zeitoun_4 158.3. No other limit moved. Was 154.
    // GH-1739 R7, 26 Nov 2026: mission JS 160 -> 154 again, after the heap trim (PR 1794, a386847e0). Three
    // consecutive green dev `memory` jobs: run 45765636646 (job 139766903929), run 45784606810 (job 139788102760),
    // run 45789675144 (job 139810410817). Worst mission reading of the three: umm_zeitoun_4 138.2 MiB (qarn_hadid_3
    // 133.0-133.5, khan_rafid_3 128.7), 15.8 MiB under 154. No other limit moved. Was 160.
    // GH-2177 ratchet (R7), 11 Dec 2026, DOWN only, from ONE run: dev's push `memory` job on 6745f7ec5 (the geometry
    // hold, PR 2180; run 48703957421, job 149710301666). Worst mission reading of its three maps: JS 119.2 MiB
    // (umm_zeitoun_4; qarn_hadid_3 114.8, khan_rafid_3 110.2) and decoded bitmaps 128.0 (khan_rafid_3; 64.0 and 80.0).
    // The PR-event job on the same tree read 118.5 and the same bitmaps, so the one run is not an outlier. Margins are
    // `MARGIN` unchanged: JS x1.25 (119.2 -> 148.99, up to 149) and bitmaps x1.15 (128.0 -> 147.2, up to 148). Mission
    // JS 154 -> 149, mission bitmaps 161 -> 148. Not moved, because the same margin gives a number ABOVE today's:
    // menu / board / menu-after JS (53.5 x1.25 = 66.9 over 65; 26.5 x1.25 = 33.1 over 27; 62.9 x1.25 = 78.6 over 78),
    // every GPU and process ceiling, and the leak percentages. Was 154 and 161.
    mission: { jsTotalMiB: 149, gpuMiB: 1015, processMiB: 2511, bitmapsMiB: 148 },
    // lead ruling 20 Nov 2026 (GH-1400): the JS leak bound +20% -> +25%, for the same Rapier module (about 5-9 MiB
    // resident, one time): the three readings above are +24.8 / +20.3 / +21.9% over the first menu's 62.2 MiB. The GPU
    // bound (+2%), the live-context, DOM-node and released-context limits are unchanged. Was 20.
    // lead ruling 26 Nov 2026 (GH-1400, PR 1566): the JS leak bound +25% -> +27%. With the mission rows back at dev's
    // limits (154 and 78), CI run 45855445130 failed this row alone: menu after qarn_hadid_3 +15.8 MiB, +26.9% over a
    // first menu of 58.5 MiB (umm_zeitoun_4 +22.5%, khan_rafid_3 +23.8%). The only limit that moved. Was 25.
    leak: { jsOverMenuPct: 27, gpuOverMenuPct: 2, maxRetainedLostContexts: 0, maxExtraNodes: 50 },
  },
  // Local only -- CI never runs here. M3 Pro, ANGLE/Metal, 1400x900 @1x, dev
  // server, n=4 walks (2026-10-08). Largest readings: menu-kind JS 62.6 /
  // GPU 522.1 / process 1934.5; board 31.9 / 138.2 / 649.0; mission 128.9 /
  // 882.2 / 3207.3 MiB; after-leave JS +14.6% and GPU +0.0% over the menu,
  // DOM nodes +0.
  'darwin-arm64-metal': {
    basis: 'dev',
    inspector: 'on',
    conditions: 'darwin-arm64-metal: M3 Pro, ANGLE/Metal, 1400x900 @1x, dev server, n=4 (process and bitmaps re-measured at GH-469 savings 1+2+3: CI n=1, Metal n=3; JS re-measured at vite 8 with inline source maps stripped: CI n=3, Metal n=3), margins JS x1.25 GPU x1.15 process x1.25 bitmaps x1.15',
    menu: { jsTotalMiB: 68, gpuMiB: 266, processMiB: 1743, bitmapsMiB: 16 },
    board: { jsTotalMiB: 26, gpuMiB: 159, processMiB: 662, bitmapsMiB: 16 },
    mission: { jsTotalMiB: 153, gpuMiB: 1015, processMiB: 2880, bitmapsMiB: 161 },
    // GH-1818, the lead's ruling of 26 Nov 2026 (on GH-1816, set to 0.5 GB in the GH-1818 session): the mission JS
    // ceiling by map size. GH-1816 measured mission JS growing ~6.05 KiB a tile from map-sized arrays, on Metal:
    // milh_flats (48x48) 129.7-132.5, rujm_sawda (80x80) 153.8-157.2, milh_flats_l (96x96) 170.7-173.0,
    // wadi_tarfan_l (96x96) 170.9-174.0 MiB. 48x48 and below keep 153 (unchanged, it still gates every campaign
    // map). Above that, up to 128x128 (the size the lead is targeting), the ceiling is 512 MiB, the lead's number, not
    // a measured x1.25: the measured line puts 128x128 at ~214 MiB (extrapolated; no 128x128 map exists to measure),
    // so the class holds ~2.4x that and ~2.9x the largest 96x96 reading. A map above 128x128 has no class and fails.
    // Linux is not split: CI walks no large map.
    missionJsBySize: [
      { maxTiles: 48 * 48, jsTotalMiB: 153, name: 'up to 48x48' },
      { maxTiles: 128 * 128, jsTotalMiB: 512, name: 'up to 128x128' },
    ],
    leak: { jsOverMenuPct: 30, gpuOverMenuPct: 2, maxRetainedLostContexts: 0, maxExtraNodes: 50 },
  },
};

/**
 * GH-2905: the budgets the gate judges, on the PRODUCTION bundle. The dev-server walk counted module source: V8 keeps every
 * module's text alive as an external string, comments and all (sim.ts is ~349 KB of comments in 762 KB), so a comment added
 * to sim code could trip a JS budget that no player's tab ever pays, and a deleted one could hide a real gain. The production
 * bundle is minified and carries no comments: what the gate now judges is what a player downloads. CI builds it in the
 * `memory` job and walks it with `--serve=preview`; `MEMORY_BUDGETS` above stay as the dev-server basis for a local
 * `--serve=dev` walk, and neither set ever judges the other's walk (`memoryBudgetFor`).
 *
 * JS, GPU and bitmaps: the SEED numbers, which the lead accepted on PR 2913 (22 Dec). Each is the LOWER of (a) today's dev-basis ceiling for the same check and (b) the production-bundle reading GH-2070 walked on
 * 8 Dec (`DESKTOP_TAB_BUDGETS`' comment: SwiftShader in one Linux container, and RL Old Mac's Metal, n=3 each) x `MARGIN`,
 * rounded up. So none of those is looser than the dev one it replaces. The leak bounds are the dev budget's.
 *   linux  JS  menu 50.47 x1.25 = 63.1 -> 64 (dev 65); menu after 59.83 -> 74.8 -> 75 (dev 78); board 15.91 -> 19.9 -> 20 (dev 28);
 *              mission 135.36 -> 169.2 (dev 149: 149)
 *          GPU menu 239.35 x1.15 = 275.3 (dev 266: 266); board 138.25 -> 159.0 -> 159 (dev 159); mission 960.44 -> 1104.5 (dev 1015: 1015)
 *   darwin JS  menu 52.10 -> 65.1 -> 66 (dev 68); menu after 60.82 -> 76.0 -> 77 (dev: the menu's 68: 68); board 16.37 -> 20.5 -> 21
 *              (dev 26); mission 131.95 -> 164.9 (dev 153: 153), size classes the dev ones
 *          GPU menu 239.35 -> 266 (dev); board 138.22 -> 159 (dev); mission 960.44 -> 1015 (dev)
 *   bitmaps: the dev numbers, both environments.
 * PROCESS (all Chromium processes), the lead's ruling (a) on PR 2913, 22 Dec: measure what ships. A production build registers the
 * service worker (`packages/app/src/service-worker.ts`, PROD only), and it costs process memory the dev server never showed: on
 * Metal, one walk each, blocking it took 111-290 MiB off (renderer 90-252, browser 21-63, the browser share about the 49.7 MiB it
 * cached, since the walk's context is off-the-record and keeps Cache Storage in memory). The gate keeps the worker on.
 *   linux  the largest reading of CI run 50863353431 (PR 2913, n=1, ONE run: re-derive at the next re-measure) x MARGIN.process,
 *          rounded up. menu 1038.76 -> 1299 (dev 1406, so lower); menu after a mission 1566.52 -> 1959 (dev: the menu's 1406),
 *          its own field so the first menu stays at 1299; board 680.23 -> 851, kept at the dev 810 by the seed rule; mission
 *          2428.86 -> 3037 (dev 2511). The menu-after and mission ceilings are the two LOOSER than dev, by the ruling.
 *   darwin the dev numbers, none moved. Re-read on GH-3174 (27 Dec, M3 Pro, a7046a608, n=3, `docs/PERFORMANCE.md`), largest MiB,
 *          inspected (`--inspector=on`) / uninspected: menu 1272 / 1211, board 670 / 683, mission 3018 / 2400, menu after a mission 2050 / 1401.
 *          board 662 is crossed both ways, and is not raised until the 140 MiB over the 529.5 reading behind it is understood.
 *          mission and menu after are over only by the inspected browser's download copies (GH-3180). Not gated in CI.
 * GH-3071: the LINUX process ceilings above are the inspector-ON ones, kept as `PREVIEW_INSPECTOR_ON_BUDGETS`. The ones in the table below are CI's own, read
 * with the inspector off, on a disk profile in the default browser context (Playwright's `newContext()` is off-the-record: its in-memory cache and Cache
 * Storage were part of what the old walk read, about 46 MiB of the network service, measured). `docs/PERFORMANCE.md`, "The browser's network inspector".
 * `memory-budgets.test.ts` recomputes every one of these from literals.
 */
export const PREVIEW_MEMORY_BUDGETS: Readonly<Record<string, MemoryBudget>> = {
  'linux-x64-swiftshader': {
    basis: 'preview',
    inspector: 'off',
    conditions:
      'linux-x64-swiftshader: ubuntu-latest, SwiftShader, 1400x900 @1x, production bundle (vite build + vite preview) with its service worker, ' +
      'browser driven over the DevTools protocol with the Network domain never enabled (GH-3071), ' +
      'JS/GPU/bitmaps min(dev ceiling, GH-2070 production reading of 8 Dec x margin), process CI run 51234202386 (PR 3079, GH-3071) attempts 1-3, n=3 walks of 3 missions, x1.07; ' +
      'JS x1.25 GPU x1.15 bitmaps x1.15; leak bounds the dev budget\'s',
    menu: { jsTotalMiB: 64, gpuMiB: 266, processMiB: 898, bitmapsMiB: 16 },
    menuAfterJsTotalMiB: 75,
    menuAfterProcessMiB: 981,
    board: { jsTotalMiB: 20, gpuMiB: 159, processMiB: 601, bitmapsMiB: 16 },
    mission: { jsTotalMiB: 149, gpuMiB: 1015, processMiB: 2004, bitmapsMiB: 148 },
    leak: MEMORY_BUDGETS['linux-x64-swiftshader'].leak,
  },
  'darwin-arm64-metal': {
    basis: 'preview',
    inspector: 'on',
    conditions:
      'darwin-arm64-metal: M3 Pro, ANGLE/Metal, 1400x900 @1x, production bundle (vite build + vite preview), JS/GPU/bitmaps min(dev ceiling, ' +
      'GH-2070 production reading of 8 Dec x margin), process the dev numbers (re-read on GH-3174, none moved), margins JS x1.25 GPU x1.15 process x1.25 bitmaps x1.15; leak bounds the dev budget\'s',
    menu: { jsTotalMiB: 66, gpuMiB: 266, processMiB: 1743, bitmapsMiB: 16 },
    menuAfterJsTotalMiB: 68,
    board: { jsTotalMiB: 21, gpuMiB: 159, processMiB: 662, bitmapsMiB: 16 },
    mission: { jsTotalMiB: 153, gpuMiB: 1015, processMiB: 2880, bitmapsMiB: 161 },
    missionJsBySize: MEMORY_BUDGETS['darwin-arm64-metal'].missionJsBySize,
    leak: MEMORY_BUDGETS['darwin-arm64-metal'].leak,
  },
};

/**
 * GH-3071: the production-bundle budgets of the Linux runner AS THEY WERE before the inspector was taken out: every process ceiling read with
 * Playwright's network inspector on, so each carries about 200 MiB (after a mission) to 750 MiB (the third leave) of the browser's own copies of
 * every download. Kept, unchanged, so that `--inspector=on` still judges the walk it was measured on and so that the comparison against the
 * inspector-off ceilings above is a test, not a memory (`memory-budgets.test.ts`: the same injected leak, judged by both).
 * Do not lower these: nothing gates on them in CI.
 */
export const PREVIEW_INSPECTOR_ON_BUDGETS: Readonly<Record<string, MemoryBudget>> = {
  'linux-x64-swiftshader': {
    basis: 'preview',
    inspector: 'on',
    conditions:
      'linux-x64-swiftshader: ubuntu-latest, SwiftShader, 1400x900 @1x, production bundle (vite build + vite preview) with its service worker, ' +
      'JS/GPU/bitmaps min(dev ceiling, GH-2070 production reading of 8 Dec x margin), process PR 2913 CI n=1 x margin (lead, 22 Dec), ' +
      'margins JS x1.25 GPU x1.15 process x1.25 bitmaps x1.15; leak bounds the dev budget\'s',
    menu: { jsTotalMiB: 64, gpuMiB: 266, processMiB: 1299, bitmapsMiB: 16 },
    menuAfterJsTotalMiB: 75,
    menuAfterProcessMiB: 1959,
    board: { jsTotalMiB: 20, gpuMiB: 159, processMiB: 810, bitmapsMiB: 16 },
    mission: { jsTotalMiB: 149, gpuMiB: 1015, processMiB: 3037, bitmapsMiB: 148 },
    leak: MEMORY_BUDGETS['linux-x64-swiftshader'].leak,
  },
};

/** The budget for a walk made in capture environment `env` on `serve`: never one measured on the other basis. Undefined: no
 *  budget for that pair, which the gate reports as exit 3 ("nothing was judged"), never a pass. */
export function memoryBudgetFor(env: string, serve: ServeBasis, inspector: 'on' | 'off'): MemoryBudget | undefined {
  const tables = serve === 'preview' ? [PREVIEW_MEMORY_BUDGETS, PREVIEW_INSPECTOR_ON_BUDGETS] : [MEMORY_BUDGETS];
  for (const t of tables) {
    const b = t[env];
    if (b !== undefined && b.basis === serve && b.inspector === inspector) return b;
  }
  return undefined;
}

/** GH-2070, PROPOSED (the lead rules on a ceiling): SwiftShader, 1400x900 @1x, `--serve=preview` (the production bundle the desktop
 *  ships), `qarn_hadid_3_clearance` / `umm_zeitoun_4_clearance` / `khan_rafid_3_clearance` at 120 s of play, n=3 walks (2026-12-08,
 *  one container; docs/PERFORMANCE.md, "The desktop tab budget"). Largest reading of each kind over the three walks, MiB:
 *    menu       JS 50.47  GPU 239.35  bitmaps 0    tab 289.83
 *    menu after JS 59.83  GPU 239.35  bitmaps 0    tab 299.18
 *    board      JS 15.91  GPU 138.25  bitmaps 0    tab 154.16
 *    mission    JS 135.36 GPU 960.44  bitmaps 128  tab 1175.80   (JS: umm_zeitoun_4; GPU: umm_zeitoun_4; bitmaps: khan_rafid_3)
 *  The GPU ledger and the bitmaps read the same bytes in all three walks. Each ceiling = that x `TAB_MARGIN`, rounded up
 *  (`memory-tab-budget.test.ts` recomputes all sixteen from these literals).
 *
 *  `darwin-arm64-metal`, PROPOSED, walked by RL Old Mac the same day: ANGLE Metal on an M3 Pro, 1400x900 @1x, `vite preview` of the production
 *  bundle at e5cdd8f0f, 120 s a mission, n=3, music off. Largest readings (MiB; JS / GPU / bitmaps / tab):
 *    menu 52.10 / 239.35 / 0 / 291.45;  menu after 60.82 / 239.35 / 0 / 300.17;  board 16.37 / 138.22 / 0 / 154.59;
 *    mission 131.95 (umm_zeitoun_4) / 960.44 (umm_zeitoun_4) / 128 (khan_rafid_3) / 1,172.40 (umm_zeitoun_4)
 *  The ledger and the bitmaps match SwiftShader (board GPU 138.22 against 138.25); the JS is a little higher at the menu and board and
 *  lower in a mission, and spread 1 MiB or less run to run. The same margins, so the same arithmetic. */
export const DESKTOP_TAB_BUDGETS: Readonly<Record<string, DesktopTabBudget>> = {
  'linux-x64-swiftshader': {
    conditions:
      'linux-x64-swiftshader: SwiftShader, 1400x900 @1x, production bundle (vite preview), n=3 walks of qarn_hadid_3 / umm_zeitoun_4 / khan_rafid_3 at 120 s; ' +
      'margins JS x1.10 GPU x1.05 bitmaps x1.15 tab total x1.05; leak bounds are the dev budget\'s',
    menu: { jsTotalMiB: 56, gpuMiB: 252, bitmapsMiB: 16, tabMiB: 305 },
    menuAfter: { jsTotalMiB: 66, gpuMiB: 252, bitmapsMiB: 16, tabMiB: 315 },
    board: { jsTotalMiB: 18, gpuMiB: 146, bitmapsMiB: 16, tabMiB: 162 },
    mission: { jsTotalMiB: 149, gpuMiB: 1009, bitmapsMiB: 148, tabMiB: 1235 },
    leak: MEMORY_BUDGETS['linux-x64-swiftshader'].leak,
  },
  'darwin-arm64-metal': {
    conditions:
      'darwin-arm64-metal: M3 Pro, ANGLE/Metal, 1400x900 @1x, production bundle (vite preview), n=3 walks of qarn_hadid_3 / umm_zeitoun_4 / khan_rafid_3 at 120 s; ' +
      'margins JS x1.10 GPU x1.05 bitmaps x1.15 tab total x1.05; leak bounds are the dev budget\'s',
    menu: { jsTotalMiB: 58, gpuMiB: 252, bitmapsMiB: 16, tabMiB: 307 },
    menuAfter: { jsTotalMiB: 67, gpuMiB: 252, bitmapsMiB: 16, tabMiB: 316 },
    board: { jsTotalMiB: 19, gpuMiB: 146, bitmapsMiB: 16, tabMiB: 163 },
    mission: { jsTotalMiB: 146, gpuMiB: 1009, bitmapsMiB: 148, tabMiB: 1232 },
    leak: MEMORY_BUDGETS['darwin-arm64-metal'].leak,
  },
};
