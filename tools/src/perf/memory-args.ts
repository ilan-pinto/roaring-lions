// The arguments of `perf:memory` (`memory.ts`) and the one place a walk's budget is picked from them (GH-2905). Split out of
// `memory.ts`, which runs its walk on import, so a test can drive argv -> budget without a browser.
import path from 'node:path';
import { DESKTOP_TAB_BUDGETS, judge, judgeTab, memoryBudgetFor, type Reading, type Verdict } from './memory-budgets';

/** The three heaviest missions by what they make the renderer hold, measured
 *  2026-10-08 (see docs/PERFORMANCE.md, "Memory"): every map is 48x48, so the
 *  separator is the mesh payload a mission's roster, structures and decor
 *  plan (`meshPlanFor`) -- 26.0 / 24.5 / 24.4 MiB of GLB on disk, the top
 *  three of 27 -- and among those, the most units and unit types. */
export const DEFAULT_MISSIONS = ['qarn_hadid_3_clearance', 'umm_zeitoun_4_clearance', 'khan_rafid_3_clearance'];

/** The most any mission puts on the graphics card once everything it loads has been seen, of all 49 read (GH-3173, 24 Dec 2026,
 *  docs/notes/gh3173-graphics-memory). Read in a page of its own after the walk, for the card alone: the browser's own total grows
 *  by about 100 MiB a mission played in one tab, whichever it is, and the walk's ceilings were measured over three. */
export const HEAVIEST_MISSION = 'beit_sahwan_3_clearance';

/** GH-3179: the dearest vehicles a player can order on top of what a mission fields. The set is the most graphics memory
 *  `mina_sahil_1`'s logistics pay for by its 14th minute (both income zones held), chosen with the full-size pictures; the
 *  brigade account that reads it owns these nine. A page of its own loads the mission with that account, puts every loaded
 *  type in view (`memory-late.ts`) and is judged on the card against the mission ceiling. With the pictures at full size it
 *  read 1,314 MiB. It spawns the units rather than queueing them, and it orders no infantry: `MIXED_ORDERS_READING` does. */
export const ORDERS_READING = {
  mission: 'mina_sahil_1_buildup',
  vehicles: [
    'aa_remetz',
    'air_medevac_heli',
    'apc_kipod',
    'heli_yanshuf',
    'recon_drone',
    'scout_shachaf',
    'spg_cluster',
    'spg_long_range',
    'veh_ambulance',
  ],
} as const;

/** Whether a fetch is a unit's full-size file (a foot team or a wounded figure at the root, a civilian, a vehicle), which a
 *  mission must never ask for (GH-3179). Buildings, decor and the rest have no half set and load from `meshes/` rightly. */
export const isFullUnitFile = (url: string): boolean => /\/meshes\/(?:vehicles\/|civilians\/)?[^/]+\.glb(?:\?|$)/.test(url);

/** One fetch of a page, as its own resource timing has it: the address, and when it started (ms since the document). */
export interface Fetched {
  url: string;
  at: number;
}
/** GH-3179: what the page has fetched since its document loaded. Read in the page because the raw walk never enables the
 *  Network domain (GH-3071), so nothing outside the page hears a request. An entry is there whoever answered the fetch
 *  (the server, the HTTP cache or the service worker). */
export const FETCHED_SCRIPT = '(() => performance.getEntriesByType("resource").map((e) => ({ url: e.name, at: e.startTime })))()';
/** The page keeps 250 entries unless told otherwise, and a mission fetches more: past the limit the later ones are DROPPED,
 *  which would read as "nothing fetched". Run before any of the page's scripts. */
export const RESOURCE_BUFFER_INIT_SCRIPT = 'try { performance.setResourceTimingBufferSize(50000); } catch (e) {}';
/** Empties the page's storage before anything reads it: a page that carries a brigade account starts from that alone. */
export const CLEAR_STORAGE_INIT_SCRIPT = 'try { localStorage.clear(); } catch (e) {}';
/** The full-size unit files among `fetched` that started at or after `since`, as paths under `base`. */
export function fullUnitFiles(fetched: readonly Fetched[], since: number, base: string): string[] {
  return fetched.filter((f) => f.at >= since && isFullUnitFile(f.url)).map((f) => f.url.replace(base, ''));
}

/** GH-3179: the dearest set of vehicles and foot teams ordered together that the money buys (3,705 of the 3,720 the mission
 *  pays by minute 14), so the case closest to the ceiling: 821.7 MiB on Metal with half-size pictures (26 Dec 2026). It is
 *  mostly vehicles, which cost the most graphics memory now that foot teams are halved too. Read the way `ORDERS_READING` is,
 *  and judged against the same ceiling; a mission that fetches any of them full size fails the walk. */
export const MIXED_ORDERS_READING = {
  mission: 'mina_sahil_1_buildup',
  vehicles: ['aa_remetz', 'air_medevac_heli', 'attack_drone', 'heli_peten_gunship', 'heli_yanshuf', 'recon_drone', 'scout_shachaf', 'spg_cluster', 'spg_long_range'],
  infantry: ['ugv_recon_dog', 'yahalom_squad'],
} as const;

/** The readings of ordered units, in walk order. `label` starts the reading's name, which is how the judge finds it. */
export const ORDERED_READINGS: readonly { label: 'orders' | 'mixed'; mission: string; vehicles: readonly string[]; infantry: readonly string[] }[] = [
  { label: 'orders', ...ORDERS_READING, infantry: [] },
  { label: 'mixed', ...MIXED_ORDERS_READING },
];

/** Bad arguments, a boot that never finished, a readback that came back empty: exit 2, never a verdict. */
export class InstrumentError extends Error {}

export interface Args {
  missions: string[];
  /** `--sandbox=<map>,...`: free-play maps walked like missions (`/free-play/<map>`, labelled
   *  `mission sandbox:<map>` so the mission ceiling judges them). Given on its own it REPLACES the
   *  default missions: a walk of one big map has no use for three others. */
  sandboxes: string[];
  /** Read `start` and `late` in a page of their own, after the walk: `HEAVIEST_MISSION` on a default walk and on every gated one,
   *  but not under `--desktop`, whose per-tab budget has no such reading. */
  apart: string[];
  /** `--late` (GH-3173): read `start` and `late` for every mission of the walk too, in the walk. For a sweep, not for the gate. */
  late: boolean;
  playS: number;
  /** Sim seconds per `__lions.step` call; see `playMission`. */
  sliceS: number;
  gate: boolean;
  out: string | null;
  /** `preview` (default; what CI runs, GH-2905) -- the production build in
   *  `dist/`, served by `vite preview`, which is what a player downloads; run
   *  `pnpm build` first -- or `dev`, the Vite dev server. */
  serve: 'dev' | 'preview';
  /** Cut inline source maps off every served script (dev only; a preview
   *  build has none). Default on with `--serve=dev`; `--keep-source-maps` turns it off, and means nothing on preview. */
  stripMaps: boolean;
  /** CSS viewport and device pixel ratio. Every full-screen target scales
   *  with width x height x dpr^2, so a number without these is half a number. */
  width: number;
  height: number;
  dpr: number;
  /** `--heap-snapshots=<dir>`: also write a V8 heap snapshot at every menu checkpoint (`menu.heapsnapshot`,
   *  `menu-after-<id>.heapsnapshot`), after the same forced GC, for a retainer diff (GH-1874). Off by default: a
   *  snapshot stalls the page and the readings are taken first. */
  heapSnapshots: string | null;
  /** `--desktop` (GH-2070): judge the walk against the desktop build's PER-TAB LOGICAL memory budget (`DESKTOP_TAB_BUDGETS`: V8 heap plus
   *  ArrayBuffers, the GL ledger, decoded bitmaps and their sum; plain Chromium under Playwright, not Electron's processes) instead of `PREVIEW_MEMORY_BUDGETS`. It is a walk of the PRODUCTION bundle, the code
   *  the desktop ships, so it implies `--serve=preview` and refuses a dev server. */
  desktop: boolean;
  /** `--inspector=off` (default) or `on` (GH-3071). Playwright turns on the browser's network inspector in every page and service worker it drives,
   *  and the inspector keeps a copy of every download: about 200 MiB in the renderer after a mission, +64 MiB in the service worker (GH-2933). `off`
   *  drives the browser over the DevTools protocol itself and never enables the Network domain (`raw-cdp.ts`), so the process total is the
   *  game's. `on` is the Playwright walk every figure in docs/PERFORMANCE.md before GH-3071 was read with. */
  inspector: 'on' | 'off';
  /** `--inject-leak-mib=N` (GH-3071): after the first mission is left, the page holds N MiB of canvas pixels it never lets go of, in native memory --
   *  the process total grows, the JS heap and the GL ledger do not. The falsification input for the process ceilings: the leak a ceiling that
   *  carries 200 MiB of the browser's own inspector copies cannot see. 0 (default) injects nothing. */
  injectLeakMiB: number;
  /** `--part=walk|orders` (GH-3430): read only that half of the default walk and write it with `--out`, unjudged. `all` (default): the whole walk. */
  part: 'all' | 'walk' | 'orders';
  /** `--judge=<walk.json>,<orders.json>` (GH-3430): no browser; judge the two parts together, with `--gate`. */
  judgeFiles: string[];
}

/** The walk's arguments. `repoRoot` resolves `--out` and `--heap-snapshots` (the npm script's cwd is tools/). */
export function parseArgs(argv: string[], repoRoot: string): Args {
  const get = (k: string): string | undefined => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const sandboxes = get('sandbox')?.split(',').filter(Boolean) ?? [];
  const missions = get('missions')?.split(',').filter(Boolean) ?? (sandboxes.length > 0 ? [] : DEFAULT_MISSIONS);
  const chosen = sandboxes.length > 0 || get('missions') !== undefined;
  const playS = Number(get('play-s') ?? 120);
  if (!Number.isFinite(playS) || playS < 0) throw new InstrumentError(`--play-s must be a number of seconds, got ${get('play-s')}`);
  const sliceS = Number(get('slice-s') ?? 30);
  if (!(sliceS > 0)) throw new InstrumentError(`--slice-s must be a positive number of seconds, got ${get('slice-s')}`);
  const [w, h] = (get('viewport') ?? '1400x900').split('x').map(Number);
  const dpr = Number(get('dpr') ?? 1);
  if (!(w > 0 && h > 0 && dpr > 0)) throw new InstrumentError(`--viewport=<w>x<h> and --dpr=<n> must be positive, got ${get('viewport')} / ${get('dpr')}`);
  const injectLeakMiB = Number(get('inject-leak-mib') ?? 0);
  if (!Number.isFinite(injectLeakMiB) || injectLeakMiB < 0) throw new InstrumentError(`--inject-leak-mib must be a number of MiB, got ${get('inject-leak-mib')}`);
  const desktop = argv.includes('--desktop');
  const inspector = get('inspector') ?? 'off';
  if (inspector !== 'on' && inspector !== 'off') throw new InstrumentError(`--inspector must be on or off, got ${inspector}`);
  // GH-2905: the production bundle by default, for every walk; `--desktop` refuses anything else (the desktop ships it).
  const serve = get('serve') ?? 'preview';
  if (serve !== 'dev' && serve !== 'preview') throw new InstrumentError(`--serve must be dev or preview, got ${serve}`);
  if (desktop && serve !== 'preview') throw new InstrumentError('--desktop judges the production bundle the desktop ships: it needs --serve=preview (the default with --desktop), not the dev server');
  // Against the repo root, not the cwd: the npm script runs under
  // `pnpm --filter @lions/tools`, whose cwd is tools/ (the golden gate's
  // `--out-dir` was bitten by exactly this).
  const out = get('out');
  const part = get('part') ?? 'all';
  if (part !== 'all' && part !== 'walk' && part !== 'orders') throw new InstrumentError(`--part must be walk or orders, got ${part}`);
  // A part is half of the walk CI gates: it is judged only beside its other half, and only the default missions have one.
  if (part !== 'all' && (argv.includes('--gate') || desktop || chosen)) throw new InstrumentError('--part reads half of the default walk: it takes no --gate, --desktop, --missions or --sandbox');
  const judgeFiles = get('judge')?.split(',').filter(Boolean).map((f) => path.resolve(repoRoot, f)) ?? [];
  if (get('judge') !== undefined && (!argv.includes('--gate') || judgeFiles.length === 0 || part !== 'all')) {
    throw new InstrumentError('--judge=<walk.json>,<orders.json> needs --gate and takes no --part');
  }
  return {
    missions,
    sandboxes,
    apart: desktop || (chosen && !argv.includes('--gate')) ? [] : [HEAVIEST_MISSION],
    late: argv.includes('--late'),
    playS,
    sliceS,
    gate: argv.includes('--gate'),
    out: out ? path.resolve(repoRoot, out) : null,
    serve,
    stripMaps: serve === 'dev' && !argv.includes('--keep-source-maps'),
    width: w,
    height: h,
    dpr,
    heapSnapshots: get('heap-snapshots') ? path.resolve(repoRoot, get('heap-snapshots') as string) : null,
    desktop,
    inspector,
    injectLeakMiB,
    part,
    judgeFiles,
  };
}

/** What `--gate` judges a walk by: the desktop per-tab budget under `--desktop`, else the memory budget measured on the walk's own
 *  `--serve` basis (`memoryBudgetFor`, never the other basis's). Undefined: no budget for this environment and basis, which the
 *  gate reports as exit 3 ("nothing was judged"), never a pass. */
export function gateFor(env: string, args: Pick<Args, 'desktop' | 'serve' | 'inspector'>): { conditions: string; judge: (rs: readonly Reading[]) => Verdict[] } | undefined {
  if (args.desktop) {
    const tab = DESKTOP_TAB_BUDGETS[env];
    return tab && { conditions: tab.conditions, judge: (rs) => judgeTab(rs, tab) };
  }
  const b = memoryBudgetFor(env, args.serve, args.inspector);
  return b && { conditions: b.conditions, judge: (rs) => judge(rs, b) };
}
