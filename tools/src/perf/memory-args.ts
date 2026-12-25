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
 *  read 1,314 MiB. It spawns the units rather than queueing them, and it orders no infantry: vehicles and infantry ordered
 *  within the same money read 1,010.5 MiB at half size on Metal, 4.5 under the ceiling, and nothing watches that case. */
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

/** Seconds between two samples of the `--quiet-s` period. */
export const QUIET_STEP_S = 30;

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
  /** `--quiet-s=<n>` (GH-3180): after the walk, leave the menu alone for n seconds, sampling the process total every
   *  `QUIET_STEP_S` with NO forced GC, then take one full reading. 0 (default): no quiet period. */
  quietS: number;
  /** `--pressure` (GH-3180): at the end, tell Chromium memory pressure is critical (CDP
   *  `Memory.simulatePressureNotification`) and read again. A cache gives back here; a leak does not. */
  pressure: boolean;
  /** `--disk-profile` (GH-3180): a persistent profile in a temporary directory, removed after. The default context is
   *  off-the-record, so the HTTP cache and Cache Storage sit in memory; a player's profile has them on disk. */
  diskProfile: boolean;
  /** `--footprints=<dir>` (GH-3180): at every menu checkpoint, write `footprint`'s per-category table of every
   *  Chromium process there (macOS only). */
  footprints: string | null;
  /** `--memory-dumps=<dir>` (GH-3180): at every menu checkpoint, a detailed Chromium memory-infra dump, written as each
   *  process's allocator sizes: which part of a process holds its memory. */
  memoryDumps: string | null;
  /** `--desktop` (GH-2070): judge the walk against the desktop build's PER-TAB LOGICAL memory budget (`DESKTOP_TAB_BUDGETS`: V8 heap plus
   *  ArrayBuffers, the GL ledger, decoded bitmaps and their sum; plain Chromium under Playwright, not Electron's processes) instead of `PREVIEW_MEMORY_BUDGETS`. It is a walk of the PRODUCTION bundle, the code
   *  the desktop ships, so it implies `--serve=preview` and refuses a dev server. */
  desktop: boolean;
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
  const quietS = Number(get('quiet-s') ?? 0);
  if (!Number.isInteger(quietS) || quietS < 0 || quietS % QUIET_STEP_S !== 0) {
    throw new InstrumentError(`--quiet-s must be a whole number of ${QUIET_STEP_S} s steps, got ${get('quiet-s')}`);
  }
  const desktop = argv.includes('--desktop');
  // The budgets were measured on an off-the-record walk: a disk profile reads differently and is for reporting only.
  if (argv.includes('--disk-profile') && argv.includes('--gate')) throw new InstrumentError('--disk-profile is a report: the budgets were not measured with it, so it cannot --gate');
  // GH-2905: the production bundle by default, for every walk; `--desktop` refuses anything else (the desktop ships it).
  const serve = get('serve') ?? 'preview';
  if (serve !== 'dev' && serve !== 'preview') throw new InstrumentError(`--serve must be dev or preview, got ${serve}`);
  if (desktop && serve !== 'preview') throw new InstrumentError('--desktop judges the production bundle the desktop ships: it needs --serve=preview (the default with --desktop), not the dev server');
  // Against the repo root, not the cwd: the npm script runs under
  // `pnpm --filter @lions/tools`, whose cwd is tools/ (the golden gate's
  // `--out-dir` was bitten by exactly this).
  const out = get('out');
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
    quietS,
    pressure: argv.includes('--pressure'),
    diskProfile: argv.includes('--disk-profile'),
    footprints: get('footprints') ? path.resolve(repoRoot, get('footprints') as string) : null,
    memoryDumps: get('memory-dumps') ? path.resolve(repoRoot, get('memory-dumps') as string) : null,
  };
}

/** What `--gate` judges a walk by: the desktop per-tab budget under `--desktop`, else the memory budget measured on the walk's own
 *  `--serve` basis (`memoryBudgetFor`, never the other basis's). Undefined: no budget for this environment and basis, which the
 *  gate reports as exit 3 ("nothing was judged"), never a pass. */
export function gateFor(env: string, args: Pick<Args, 'desktop' | 'serve'>): { conditions: string; judge: (rs: readonly Reading[]) => Verdict[] } | undefined {
  if (args.desktop) {
    const tab = DESKTOP_TAB_BUDGETS[env];
    return tab && { conditions: tab.conditions, judge: (rs) => judgeTab(rs, tab) };
  }
  const b = memoryBudgetFor(env, args.serve);
  return b && { conditions: b.conditions, judge: (rs) => judge(rs, b) };
}
