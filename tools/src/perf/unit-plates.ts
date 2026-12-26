/**
 * Engine-rendered unit plates for the garage: one JPEG per KDF unit type,
 * photographed through the running game itself -- the same camera, sun and
 * tone mapping a mission uses -- rather than a sprite-sheet frame the way
 * `packages/app/src/ui/portrait.ts`'s cropped icons are. `pnpm plates:units`.
 *
 *   pnpm plates:units
 *   pnpm plates:units --only=mbt_lavi
 *   (one name only: `--only=mbt_lavi,ifv_namer` is refused. It ran both in one browser, where the second shot is
 *   where the capture breaks; see "One process per unit" below and `onlyRefusal` in `plate-manifest.ts`)
 *   pnpm plates:units --out=assets/ui/plates/units
 *   pnpm plates:units --port=5180
 *   pnpm plates:units --kit --metal --port=5234
 *
 * ## `--kit`: the kitted plates (GH-238, plan 3 Task 9)
 *
 * The same capture, for the eight kitted vehicles (`KIT_VEHICLE_TYPES`,
 * `packages/app/src/ui/garage-model.ts`) only, each wearing EVERY track it
 * declares at that track's top tier (3; the D9 has two tracks), into
 * `assets/ui/plates/units/kit/<id>.jpg` with a `manifest.json` of its own in
 * the base manifest's shape, extent included. Parent spec §3.1: a kitted
 * plate replaces the base one at kit level 2 and above
 * (`ui/portrait.ts`'s `unitPlate`), and the bay's no-WebGL2 fallback is its
 * only reader.
 *
 * The tiers reach the renderer the way a player's do: every page is seeded
 * with a brigade account (`ui-review/garage-seed.ts`'s `garageSeedScript`)
 * holding those tiers, and the sandbox boots WITHOUT `&kit` -- whose ladder
 * (`SANDBOX_KIT_LEVELS`) is not the top tier on every vehicle -- so they
 * travel `bootTiers` -> `upgradePrepass` -> `RendererOptions.unitKitTiers`.
 * Before a kitted capture is trusted, the renderer itself is asked: the tiers
 * it received for the type must be the seeded ones, and the type's template
 * must carry kit triangles (`rlKitBaseCount`, `three/units/vehicle-kit.ts`).
 * Either missing refuses the capture, loudly -- a seed that never arrived
 * would otherwise photograph a perfectly good BASE plate and file it as kit.
 *
 * Manages its own dev server, the way `host-plate-capture.ts` does (never a
 * human's `pnpm dev`, never a port another tool already owns -- see that
 * file's own comment for the ledger: 5173 human, 5174 golden-diff, 5175
 * three-baseline, 5176 ui:shots, 5177 ui:routes, 5183 plate:host; this one
 * defaults to 5179, the next free self-managed slot -- 5178 was the OTHER
 * convention, "point me at a server you already started", used by
 * `wreck-captures.ts`/`gait-captures.ts` until they too started their own
 * (2026-10-14; `--attach` is how they reach a caller's server now). `--port` (or
 * PLATES_UNITS_PORT) overrides it, and a port something already holds is
 * refused rather than shared; `--port` is also how a spawned child is told
 * which server its parent already started -- see "One process per unit" below).
 *
 * ## Hardware GPU: tried, and rejected as the default (fix round 1, item 1)
 *
 * `docs/PERFORMANCE.md` and `backend-curve-gate.ts` record that headless
 * Chromium renders WebGL through SwiftShader (software) by default, and that
 * `['--use-angle=metal', '--ignore-gpu-blocklist', '--use-gl=angle',
 * '--enable-gpu-rasterization', '--disable-gpu-sandbox']` switches it to the
 * real Metal backend on this Mac, clearing multi-second per-frame stalls
 * measured elsewhere. Tested here directly: the monolithic all-seventeen
 * loop (this file's shape before the fix-round split below) was rerun
 * unchanged except for those launch args. It did NOT clear this file's own
 * crash -- `apc_eitan` captured correctly (`747x549`, matching the
 * SwiftShader run's `744x549` within noise), then the SAME failure hit on
 * the very next unit's `removeFromPlay` call: `TypeError: Cannot read
 * properties of undefined (reading 'sim')`, i.e. `window.__lions` itself was
 * gone -- a WebGL context loss, not a slow frame. The one thing Metal
 * changed was speed: total wall time to that crash was **14.88s**, against
 * SwiftShader's multi-minute stalls before its own equivalent failure. So
 * the crash is not a SwiftShader-speed problem this file can launch its way
 * out of -- it reproduces, faster, on real hardware -- and per the fix
 * round's own instruction the default STAYS SwiftShader. `--metal` is an
 * explicit opt-in for anyone who wants the faster (still fundamentally
 * fragile, in a single long-lived session) path; `readUnmaskedRenderer`
 * (`golden-diff/browser.ts`, the same `WEBGL_debug_renderer_info` read
 * `backend-curve-gate.ts` uses) confirms and logs whichever backend actually
 * launched, and the string lands on each plate it photographed
 * (`plates[id].gpu`, GH-2876; `plate-manifest.ts`). `camera.gpu` is only a
 * summary now -- the GPU every plate shares, or "mixed" -- so a one-unit
 * `--only=` run never relabels a plate it did not shoot.
 *
 * ## One process per unit, not one browser for all seventeen (fix round 1, item 2)
 *
 * The crash above is not GPU-backend-specific, and two SwiftShader runs of
 * the old monolithic loop reproduced it independently (see task-15-report.md
 * for both). What DOES avoid it, reliably, across eighteen real captures
 * (the seventeen KDF types plus the falsification run): giving each unit its
 * own browser, so no session ever asks a second `page.screenshot` of a page
 * that already produced one. `wanted.length > 1 && !isChild` is therefore
 * the ORCHESTRATOR path: it starts the dev server once, then spawns one
 * `tsx` CHILD process per id (`--only=<id> --child --port=<port>
 * --out=<outDir>`, `--metal` forwarded if the parent got it), each with its
 * own fresh `chromium.launch`, waited on SEQUENTIALLY (not in parallel --
 * running several headless Chromiums against one software/hardware
 * rasteriser at once would reproduce exactly the resource pressure this
 * split exists to avoid). `ensureDevServer` already treats "a server is
 * already listening on this port" as "reuse it, never manage it"
 * (`golden-diff/browser.ts`), which is the entire mechanism that lets every
 * child share the parent's server for free -- no special-casing needed here.
 *
 * A child does the exact same capture this file always did (spawn, settle,
 * screenshot, measure, strike), but writes its own result as a FRAGMENT file
 * under `<outDir>/.fragments/<id>.json` instead of touching the shared
 * `manifest.json` itself -- only the orchestrator (one process, one writer)
 * ever merges into that file, which is what makes "a child failure is
 * reported by id and the run exits non-zero with the others still written"
 * true without a write race: a failed child simply leaves no fragment, the
 * orchestrator notices, and every OTHER id's fragment still merges in.
 * `--only=<one id>` with no `--child` is UNCHANGED from before this fix
 * round -- still a direct, single-session capture that merges straight into
 * `manifest.json` itself -- so the fast interactive `--only=mbt_lavi`
 * falsification workflow this file's own Step 2 depends on still works
 * exactly as documented below.
 *
 * ## One parade tile, spawned and struck one type at a time
 *
 * Every KDF type is spawned at the SAME tile -- found once, at boot, by
 * scanning `sim.blocked` outward from `town_center` for the nearest tile
 * whose own 13x13 (Chebyshev radius 6) neighbourhood is entirely open
 * ground, the in-page equivalent of the fixed "rows 0-7 are open end to
 * end" parade `wreck-captures.ts` hardcodes for the same map, done as a
 * live search instead of a literal so a future map edit cannot silently
 * point this at a tile beside a building. A squad or a crew-served team is
 * ONE sim entity whose own GLB carries every figure (CLAUDE.md's "Mesh
 * units" section: a rig is authored per TEAM, not per soldier), so one
 * `sim.spawn` per type is the whole placement -- there is no group to
 * scatter across tiles the way a mission's `starting_force` would.
 *
 * The camera is set ONCE, centred on that tile, and never moves again --
 * `worldToScreen(tileX, tileY)` therefore lands on the same screen point
 * for every type, so the capture clip is one fixed 900x600 CSS-pixel
 * rectangle around it, computed once and reused, rather than recomputed
 * per unit from a per-unit position (the brief's own wording -- "worldToScreen
 * to centre a clip on the unit" -- reads as per-unit only because a mission
 * placement would scatter units across tiles; a shared parade tile makes
 * that computation idempotent, not per-unit).
 *
 * Sequence per type: spawn at the tile, `step(2)` to let the pose settle,
 * a zero-time `frame(1, 0)` repaint (matching `capture-protocol.ts`'s own
 * `REPAINT_SCRIPT` convention -- every clock the renderer owns, from a
 * mixer to a particle age, is handed 0 ms so two otherwise-identical
 * captures are bit-for-bit reproducible), screenshot, `removeFromPlay`
 * (never `debugKill` -- that leaves a persistent `MeshWreck` standing on
 * the empty-ground reference tile for every capture after the first one it
 * kills; `removeFromPlay` is "an abduction, not a kill", the same choice
 * `gait-captures.ts` documents for its own walking sheet), one more repaint
 * to clear the mesh before the next spawn.
 *
 * ## Pre-warming every mesh before any capture (a deliberate addition)
 *
 * The brief's own sequence captures the empty-ground reference before the
 * per-type loop with no warm-up step. Left that way, a KDF type absent from
 * this sandbox's own roster (`mesh-catalogue.ts` is roster-driven; `/free-play`
 * with no flags fields only `SANDBOX_KDF`) would still be waiting on
 * `main.ts`'s 1 Hz "unknown living type" sweep and its GLB fetch at the
 * moment `step(2)` and one repaint call for its capture -- the same race
 * `wreck-captures.ts`'s own top comment names for its two unrostered
 * vehicles, and the failure mode is silent: an empty tile, which this
 * script's own extent gate would then (correctly, but for the wrong
 * reason) refuse to ship. So every wanted type is spawned once, stacked on
 * the parade tile, BEFORE the reference frame is taken; `step(20)` arms the
 * sweep, a wall-clock wait lets every fetch land (network I/O is not tied
 * to the frame loop this script freezes below), and every pre-warm spawn is
 * then struck before the reference itself is captured. This changes no
 * measured pixel -- every mesh is cached in the loader the same way a
 * second mission using it would find it -- it only removes a source of
 * flakiness the brief's own literal sequence does not protect against. In
 * the orchestrator's per-child path this pre-warms exactly one mesh, which
 * costs a few idle seconds per child rather than saving them -- kept anyway,
 * because the two GLB-less billboard types (below) and any future roster gap
 * still need the same settle, and a single code path with no `wanted.length`
 * special case is worth more than shaving a handful of seconds seventeen times.
 *
 * ## Extent: a diff, not an alpha channel
 *
 * A JPEG plate carries no alpha, so "the unit's own pixel footprint" is
 * measured the only way that is left: `pixelmatch` (already a dependency,
 * the same tool `golden-diff/diff.ts` uses) against the empty-ground
 * reference, at the SAME clip, with `diffMask: true` so only genuine
 * differences are drawn into the output buffer -- the bounding box of
 * those pixels is `extent`. Diffed as PNG (lossless, captured in the same
 * breath as the shipped JPEG, never decoded FROM the JPEG this script also
 * writes), because JPEG's own DCT ringing would inflate the measured
 * footprint by however many blocks a real edge bleeds into.
 *
 * A self-diff (comparing a capture with itself) is pixel-identical, so
 * `pixelmatch` takes its fast "images are identical" path and reports zero
 * differing pixels -- `measureExtent` then returns `[0, 0]` for the same
 * reason a diff against a capture where the unit never actually spawned
 * would: neither case has anything to measure, and this script refuses to
 * write a manifest entry for either, loudly, rather than shipping a plate
 * with no known footprint. See task-15-report.md for the falsification run
 * that proved this refusal actually fires.
 *
 * ## Aircraft
 *
 * `heli_peten`/`recon_drone`/`attack_drone` fly at a real render-side world
 * height (`AIR_LIFT_PX`, `packages/render/src/three/units/frame-state.ts` --
 * untouchable, read only), but `Renderer.worldToScreen(wx, wy)` is
 * deliberately lift-blind (`api.ts`'s own comment: "no lift parameter" is
 * the public seam's contract, not an oversight) and this script has no
 * other way to ask the renderer where a specific unit's own mesh landed on
 * screen. The clip is therefore centred on the FLAT ground projection of
 * the parade tile, same as every ground unit; the lift raises an airborne
 * type a modest amount on screen (well inside the clip's own margin at this
 * zoom), so it still sits in frame, but not perfectly centred the way a
 * ground unit is. Recorded in the task report from an actual look at the
 * drone and the helicopter plates, not assumed.
 *
 * `attack_drone`/`recon_drone` once carried no GLB and were loaded here as
 * billboard sheets through `renderer.loadSprites`. Both have GLBs since B0a
 * (2026-09-30), and the sprite loaders are retired (WP-A3.3): a type the
 * boot roster did not field is picked up by `main.ts`'s 1 Hz mesh sweep, and
 * the pre-warm below waits long enough for it.
 */
import { glbSha256 } from './glb-hash';
import { assertShotFull, serveFullVehicles } from './full-vehicles';
import {
  extentRefusal,
  mergePlateManifest,
  onlyRefusal,
  parsePlateManifest,
  serialisePlateManifest,
  type PlateManifest,
  type PlateManifestEntry,
} from './plate-manifest';
import { chromium, type Browser, type Page } from 'playwright';
import { spawn as spawnProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { ensureDevServer, stopDevServer, readUnmaskedRenderer } from '../golden-diff/browser';
import { FREEZE_FRAME_LOOP_SCRIPT, hideHudExceptCanvas } from '../golden-diff/capture-protocol';
import { musicOffInitScript } from '../ui-review/music-off';
import { claimPort } from '../ui-review/port';
import { garageSeedScript, GARAGE_SEED_LEDGER } from '../ui-review/garage-seed';
import { KIT_VEHICLE_TYPES } from '../../../packages/app/src/ui/garage-model';
import type { BrigadeAccount } from '../../../packages/app/src/brigade-account';
import { ACCOUNT_VERSION } from '../../../packages/app/src/brigade-account';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const TOOLS_DIR = path.join(REPO_ROOT, 'tools');
const TAG = 'unit-plates';
const MAP_ID = 'beit_sahwan_outskirts';
const VIEWPORT = { width: 1400, height: 900 } as const;
const DPR = 2;
const CLIP_W = 900;
const CLIP_H = 600;
const JPEG_QUALITY = 90;
// The brief's own starting point was 3; measured too tight (mbt_lavi read
// 596px wide, just under the required 600) and raised to 3.2, which clears
// it with margin -- see the task report for the measured run.
const ZOOM = 3.2;
// Chebyshev radius the parade tile's own neighbourhood must be entirely open
// ground for -- "6 tiles from any building" read as a half-width, so the
// nearest blocked tile ends up strictly further than 6 away.
const CLEAR_RADIUS = 6;
// SwiftShader by default -- see this file's own top comment ("Hardware GPU:
// tried, and rejected as the default") for the measured reason. `--metal`
// opts in per invocation; the orchestrator forwards it to every child.
const SWIFTSHADER_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const METAL_ARGS = [
  '--use-angle=metal',
  '--ignore-gpu-blocklist',
  '--use-gl=angle',
  '--enable-gpu-rasterization',
  '--disable-gpu-sandbox',
];

interface LionsWindow {
  __lions: {
    step(n: number): number;
    goto(where: string | number, y?: number): [number, number] | null;
    sim: {
      width: number;
      height: number;
      blocked: Uint8Array;
      entityCount: number;
      state: { alive: Uint8Array; side: Uint8Array };
      unitTypes: { id: string }[];
      spawn(typeIdx: number, side: number, x: number, y: number): number;
      removeFromPlay(id: number): void;
    };
    renderer: {
      camera: { x: number; y: number; zoom: number };
      setDebugLayerVisible(name: string, visible: boolean): number;
      setDebugHoldStanding?(on: boolean): number;
      frame(alpha: number, dtMs: number): void;
      worldToScreen(wx: number, wy: number): { x: number; y: number };
      // Read only by `--kit`'s merge check (ThreeRenderer internals, reached
      // the way `kit-captures.ts`' own `readMerge` reaches them).
      opts?: { unitKitTiers?: Record<string, Record<string, number>> };
      vehicleMeshTemplates?: Map<
        string,
        { geometries: { index: { count: number } | null; attributes: { position: { count: number } }; userData: Record<string, unknown> }[] }
      >;
    };
  };
}

/** `main.ts`'s 1 Hz sweep, on a type that reached the field with no mesh asked for (`e6-captures.ts` reads the same line). */
const STAGED_BY_PREWARM = /reached the field with no mesh queued/i;

function arg(name: string, fallback: string): string {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

// Every flag this file reads, and nothing else: a typo (`--kits`) used to be
// ignored, which for `--kit` means photographing the BASE set into the base
// directory while the caller believes otherwise.
{
  const known = /^--(only|out|port)=|^--(child|metal|kit)$|^--$/;
  const bad = process.argv.slice(2).filter((a) => !known.test(a));
  if (bad.length > 0) {
    console.error(`[unit-plates] unknown argument(s): ${bad.join(' ')}`);
    console.error('[unit-plates] usage: pnpm plates:units -- [--kit] [--only=<one id>] [--out=<dir>] [--port=<n>] [--metal]');
    process.exit(2);
  }
}

const only = arg('only', '');
// Before the port is claimed or a server started: a refused run starts nothing.
{
  const refusal = onlyRefusal(only);
  if (refusal !== null) {
    console.error(`[unit-plates] ${refusal}`);
    process.exit(2);
  }
}
const isKit = process.argv.includes('--kit');
const outDir = path.resolve(REPO_ROOT, arg('out', isKit ? 'assets/ui/plates/units/kit' : 'assets/ui/plates/units'));
const isChild = process.argv.includes('--child');
// The orchestrator and the direct path START the server, so they claim the
// port: `--port=<n>`, else PLATES_UNITS_PORT, else 5179, and a port something
// already holds is refused (exit 2, `ui-review/port.ts`) instead of attached
// to. A `--child` is the one caller that must attach -- its parent has just
// started the server on the `--port` it was handed -- so it takes that as given.
const PORT = isChild ? Number(arg('port', '5179')) : await claimPort(TAG, 'PLATES_UNITS_PORT', 5179);
const useMetal = process.argv.includes('--metal');

/** `--kit`: every track `id` declares, at that track's top tier. */
function topTiers(id: string): Record<string, number> {
  const unit = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data/units/kdf', `${id}.json`), 'utf8')) as {
    upgrades?: Record<string, { tiers: unknown[] }>;
  };
  const out: Record<string, number> = {};
  for (const [track, t] of Object.entries(unit.upgrades ?? {})) out[track] = t.tiers.length;
  return out;
}

/** `--kit`: the brigade account every page boots from -- the eight kitted
 *  vehicles bought, each at `topTiers`. `garage-seed.ts`'s shape, including
 *  the `granted` entry that keeps `balance` a fixed point of
 *  `migrateAccount`. */
function kitAccount(): BrigadeAccount {
  const upgrades: Record<string, Record<string, number>> = {};
  for (const id of KIT_VEHICLE_TYPES) upgrades[id] = topTiers(id);
  return {
    version: ACCOUNT_VERSION,
    balance: 2400,
    earned_total: 0,
    paid: {},
    campaign_paid: {},
    unlocks: [...KIT_VEHICLE_TYPES],
    upgrades,
    grants: [{ source: 'granted', amount: 5000, at: 1 }],
    coupons: [],
    // GH-1384: a seeded branched tier 3 takes branch 1 (and a legacy marker) on the app's first read.
    picks: {},
    legacy: {},
  };
}
const LAUNCH_ARGS = useMetal ? METAL_ARGS : SWIFTSHADER_ARGS;

/** What a child writes for the orchestrator to collect -- see this file's
 *  own top comment ("One process per unit") for why a fragment file, not a
 *  direct write into the shared `manifest.json`. */
interface PlateFragment {
  entry: PlateManifestEntry;
  zoom: number;
  dpr: number;
  gpu: string;
}

/** Bounding box of every pixel `pixelmatch` counts as a genuine difference
 *  between the empty-ground reference and one unit's own capture -- see this
 *  file's own top comment ("Extent: a diff, not an alpha channel") for why a
 *  diff stands in for an alpha channel a JPEG does not carry.
 *
 *  `diffMask: true` leaves every matching AND every anti-aliased-only pixel
 *  untouched (alpha 0) in the output buffer, so the scan below only has to
 *  test alpha, never decode a colour. Two identical inputs take
 *  `pixelmatch`'s own "images are identical" fast path, which never writes
 *  the output buffer at all -- the scan then finds nothing and this returns
 *  `[0, 0]`, the exact shape Step 2's falsification run exercises on
 *  purpose. */
function measureExtent(reference: PNG, candidate: PNG): { extent: [number, number]; diffPixels: number } {
  if (reference.width !== candidate.width || reference.height !== candidate.height) {
    throw new Error(
      `measureExtent: dimension mismatch -- reference ${reference.width}x${reference.height}, ` +
        `candidate ${candidate.width}x${candidate.height}`
    );
  }
  const { width, height } = reference;
  const out = Buffer.alloc(width * height * 4);
  const diffPixels = pixelmatch(reference.data, candidate.data, out, width, height, {
    threshold: 0.1,
    diffMask: true,
  });
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (out[(y * width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return { extent: [0, 0], diffPixels };
  return { extent: [maxX - minX + 1, maxY - minY + 1], diffPixels };
}

/** Retries a `page.screenshot` call up to `attempts` times on ANY failure
 *  (Playwright's own timeout included), waiting `delayMs` between tries.
 *  There is nothing to re-derive between attempts -- the frame loop is
 *  frozen and nothing on the page has changed -- so a retry is exactly the
 *  same request against exactly the same picture, not a second guess. Does
 *  NOT recover from the WebGL-context-loss failure this file's own top
 *  comment measures (that one takes `window.__lions` down with it, so a
 *  retried `page.evaluate` fails identically) -- it exists for the merely
 *  slow case, which is real and separate (`GL Driver Message ... GPU stall
 *  due to ReadPixels`). */
async function captureWithRetry<T>(take: () => Promise<T>, label: string, attempts = 3, delayMs = 5000): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await take();
    } catch (err) {
      lastErr = err;
      console.warn(`[${TAG}] ${label}: capture attempt ${attempt}/${attempts} failed: ${(err as Error).message}`);
      if (attempt < attempts) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

fs.mkdirSync(outDir, { recursive: true });

const kdfDir = path.join(REPO_ROOT, 'data/units/kdf');
const allIds = fs
  .readdirSync(kdfDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.slice(0, -'.json'.length))
  .sort();
const onlySet = only.length > 0 ? new Set(only.split(',')) : null;
const pool = isKit ? allIds.filter((id) => KIT_VEHICLE_TYPES.has(id)) : allIds;
if (isKit && pool.length !== KIT_VEHICLE_TYPES.size) {
  throw new Error(`--kit: KIT_VEHICLE_TYPES names ${KIT_VEHICLE_TYPES.size} types, data/units/kdf/ holds ${pool.length} of them`);
}
const wanted = onlySet ? pool.filter((id) => onlySet.has(id)) : pool;
if (wanted.length === 0) {
  throw new Error(`--only=${only} names no unit under data/units/kdf/${isKit ? ' that is a kitted vehicle' : ''}`);
}

/** Spawns one child `tsx` process for a single id, inheriting stdio (so its
 *  output streams straight into the parent's, unbuffered and in real time --
 *  the ordering that makes "record the output" meaningful) and resolving
 *  with its exit code (never rejecting: a failed spawn resolves 1, exactly
 *  like a failed capture, so the orchestrator's loop needs only one branch). */
function spawnChild(id: string): Promise<number> {
  return new Promise((resolve) => {
    const args = ['tsx', 'src/perf/unit-plates.ts', `--only=${id}`, '--child', `--port=${PORT}`, `--out=${outDir}`];
    if (useMetal) args.push('--metal');
    if (isKit) args.push('--kit');
    const child = spawnProcess('npx', args, { cwd: TOOLS_DIR, stdio: 'inherit' });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', (err) => {
      console.error(`[${TAG}] ${id}: failed to spawn child -- ${err.message}`);
      resolve(1);
    });
  });
}

/** Reads whatever `manifest.json` already has, tolerating an absent or
 *  unparseable file (a first run has neither). Used by both the direct path
 *  (merging its own capture straight in) and the orchestrator (merging every
 *  child's fragment in at the end); both then merge through
 *  `mergePlateManifest`, one rule, so it cannot drift between the two callers
 *  (and GH-2876: neither can relabel a plate it did not photograph). */
function readPriorManifest(manifestPath: string): PlateManifest | null {
  if (!fs.existsSync(manifestPath)) return null;
  const prior = parsePlateManifest(fs.readFileSync(manifestPath, 'utf8'));
  if (prior === null) console.warn(`[${TAG}] ${manifestPath} exists but did not parse as a manifest -- starting fresh`);
  return prior;
}

/**
 * The orchestrator: one dev server, one child `tsx` process per id, run
 * SEQUENTIALLY (see this file's own top comment for why not in parallel).
 * Collects every child's fragment, merges into `manifest.json` once, and
 * reports failures by id without losing the successes -- a child's own
 * `process.exitCode` becomes this run's floor, never silently swallowed.
 */
async function runOrchestrator(): Promise<void> {
  console.log(`[${TAG}] orchestrating ${wanted.length} child capture(s) on :${PORT}, one process per id...`);
  const startedAt = Date.now();
  const devServer = await ensureDevServer(PORT, REPO_ROOT, TAG);
  const fragmentsDir = path.join(outDir, '.fragments');
  fs.mkdirSync(fragmentsDir, { recursive: true });
  const succeeded: string[] = [];
  const failed: string[] = [];
  try {
    for (const id of wanted) {
      console.log(`[${TAG}] --- ${id} ---`);
      const code = await spawnChild(id);
      const fragPath = path.join(fragmentsDir, `${id}.json`);
      if (code === 0 && fs.existsSync(fragPath)) {
        succeeded.push(id);
      } else {
        failed.push(id);
        console.error(`[${TAG}] ${id}: child exited ${code}${fs.existsSync(fragPath) ? '' : ' with no fragment'} -- treating as failed`);
      }
    }
  } finally {
    stopDevServer(devServer, TAG);
  }

  const manifestPath = path.join(outDir, 'manifest.json');
  const prior = readPriorManifest(manifestPath);
  const fresh: Record<string, PlateManifestEntry> = {};
  let zoom = prior?.camera.zoom ?? ZOOM;
  for (const id of succeeded) {
    const frag = JSON.parse(fs.readFileSync(path.join(fragmentsDir, `${id}.json`), 'utf8')) as PlateFragment;
    fresh[id] = frag.entry;
    zoom = frag.zoom;
  }
  const manifest = mergePlateManifest(prior, fresh, { zoom, dpr: DPR });
  const plates = manifest.plates;
  // No capture and a manifest already on disk: nothing to write.
  if (succeeded.length > 0 || prior === null) fs.writeFileSync(manifestPath, serialisePlateManifest(manifest));
  fs.rmSync(fragmentsDir, { recursive: true, force: true });

  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(
    `[${TAG}] ${succeeded.length}/${wanted.length} succeeded in ${seconds}s, ${Object.keys(plates).length} total ` +
      `in manifest.json under ${outDir}`
  );
  if (failed.length > 0) {
    console.error(`[${TAG}] FAILED: ${failed.join(', ')}`);
    process.exitCode = 1;
  }
}

/**
 * The capture itself -- unchanged in shape from before the fix round, run
 * either directly (a human's `--only=<one id>`, no `--child`: merges
 * straight into `manifest.json`) or as one of the orchestrator's children
 * (`--child`: writes a fragment per id instead, see this file's own top
 * comment).
 */
async function runCapture(): Promise<void> {
  const BASE = `http://localhost:${PORT}`;
  const devServer = await ensureDevServer(PORT, REPO_ROOT, TAG);
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    const gpu = await readUnmaskedRenderer(browser);
    console.log(`[${TAG}] GPU: ${gpu}`);

    const page: Page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: DPR });
    // Music off before boot (`ui-review/music-off.ts`: the one seed; a hand-written
    // object without `version: 1` is discarded by `settings.ts`).
    await page.addInitScript(musicOffInitScript());
    if (isKit) await page.addInitScript(garageSeedScript(GARAGE_SEED_LEDGER, kitAccount()));
    // Generous, not the family's usual 30s: under software SwiftShader a
    // `page.screenshot` measured well past 90s once several GLBs were
    // resident (`GL Driver Message ... GPU stall due to ReadPixels`, this
    // file's own top comment) -- a timeout here is a false failure, not a
    // real one, the capture just needs more wall clock.
    page.setDefaultTimeout(180000);
    page.on('console', (msg) => {
      if (msg.type() !== 'error' && msg.type() !== 'warning') return;
      // The pre-warm (this file's header) spawns each wanted type by hand. A type the sandbox's own force does not field (the
      // Sniper Team; not the Anti-Tank or the Mortar Team) is then loaded by the app's 1 Hz sweep, which warns that "its roster
      // missed it". Here that is this harness's own doing, and no roster in `mesh-catalogue.ts` is wrong.
      const staged = STAGED_BY_PREWARM.test(msg.text()) ? ' [expected here: the plates pre-warm spawned it, no roster is at fault]' : '';
      console.log(`  page ${msg.type()}: ${msg.text()}${staged}`);
    });
    page.on('pageerror', (err) => console.log(`  page error: ${err.message}`));

    // GH-3179: a sandbox is a mission and loads vehicle pictures at half size; a plate stands in the Garage, which draws full.
    const servedFull = await serveFullVehicles(page, REPO_ROOT);
    console.log(`[${TAG}] booting /free-play/${MAP_ID} at ${VIEWPORT.width}x${VIEWPORT.height}, DPR ${DPR}`);
    await page.goto(`${BASE}/free-play/${MAP_ID}`, { waitUntil: 'load' });
    await page.waitForFunction(() => !!(window as unknown as LionsWindow).__lions?.renderer, null, {
      timeout: 30000,
    });
    await page.evaluate(() => document.fonts.ready);
    // Time for the roster-driven mesh loader's own boot fetches, the same
    // margin the Phase 0 key-art plate capture (since retired) used to give
    // it.
    await page.waitForTimeout(3000);

    // Hide the HUD by containment -- see `hideHudExceptCanvas`'s own doc
    // comment (`golden-diff/capture-protocol.ts`, written for the Phase 0
    // key-art plate capture and reused here since fix round 1) for why.
    await page.evaluate(hideHudExceptCanvas);

    await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.setDebugLayerVisible('overlays', false));
    await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.setDebugLayerVisible('fog', false));
    // Foliage at rest. Sway runs on the SIM clock (`terrain/sway.ts`), and
    // every capture below steps the sim between the empty-ground reference
    // and the unit's own frame -- so with sway on, every grass tuft in the
    // clip moved between the two, and the extent was the bounding box of the
    // tufts rather than of the unit: 1315-1441 x 778-787 px on all five
    // infantry plates re-shot on 6 Oct, against 143-280 x 163-240 before
    // sway shipped. Hiding `wind` drives `uSwayAmp` to 0, both frames.
    await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.setDebugLayerVisible('wind', false));
    // Standing, by the lead's choice (6 Oct): since #402 a stationary man
    // takes a knee within one tick, and the plates show him upright. A
    // renderer-side, capture-only override (`ThreeRenderer.debugHoldStanding`)
    // -- the sim still braces; nothing here writes sim state. Refused rather
    // than skipped when the renderer lacks it: a kneeling plate would ship
    // looking plausible.
    await page.evaluate(() => {
      const r = (window as unknown as LionsWindow).__lions.renderer;
      if (typeof r.setDebugHoldStanding !== 'function') throw new Error('renderer has no setDebugHoldStanding');
      r.setDebugHoldStanding(true);
    });

    // Strip EVERY unit `showSandbox` fields by default (`sandbox-force.ts`'s
    // `SANDBOX_KDF` and `SANDBOX_ENEMY`) before anything else runs -- both
    // sides, not only the hostile one. Found the hard way, not anticipated:
    // an early run put the parade tile at (20, 11), only ~7 tiles from a
    // default `militia_cell` at (27, 12), and an `apc_eitan` in the per-type
    // loop found it and opened fire -- a muzzle flash, a tracer and an
    // explosion burst that blew its own measured extent out to 1186x1083
    // (see the task report for that screenshot). A parade tile chosen only
    // for "open ground, clear of buildings" says nothing about combat
    // safety, and the fix is not a smarter tile search (any tile this
    // sandbox's own roster ships could in principle be within someone's
    // weapon range) -- it is removing every possible shooter, and every
    // possible target, before the first spawn. `removeFromPlay`, not
    // `debugKill`: an abduction, never a kill that would leave a wreck
    // sitting on the parade tile's own empty-ground reference.
    await page.evaluate(() => {
      const L = (window as unknown as LionsWindow).__lions;
      const n = L.sim.entityCount;
      for (let i = 0; i < n; i++) {
        if (L.sim.state.alive[i] === 1) L.sim.removeFromPlay(i);
      }
    });

    // Freeze the app's own rAF loop before anything below reads or writes a
    // frame -- every capture from here on is driven entirely by explicit
    // `step()`/`frame()` calls, never by real time.
    await page.evaluate(FREEZE_FRAME_LOOP_SCRIPT);

    const townCenter = await page.evaluate(() => (window as unknown as LionsWindow).__lions.goto('town_center'));
    if (!townCenter) throw new Error(`map "${MAP_ID}" has no "town_center" marker`);

    // No named `const f = (...) => {}` in here: `tsx` compiles with esbuild's
    // `keepNames`, which rewrites one into `__name(f, "f")` -- a helper that
    // exists in the Node module scope this file runs in, not in the page this
    // callback is serialised into. Inline the clear-radius check rather than
    // naming it (`gait-captures.ts`'s own top comment names the exact
    // failure: `ReferenceError: __name is not defined`).
    const paradeTile = await page.evaluate(
      ([tcx, tcy, radius]) => {
        const sim = (window as unknown as LionsWindow).__lions.sim;
        const w = sim.width;
        const h = sim.height;
        const blocked = sim.blocked;
        const maxR = w + h;
        for (let r = 0; r <= maxR; r++) {
          for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
              if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
              const tx = tcx + dx;
              const ty = tcy + dy;
              if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
              if (tx - radius < 0 || ty - radius < 0 || tx + radius >= w || ty + radius >= h) continue;
              let clear = true;
              for (let ny = -radius; ny <= radius && clear; ny++) {
                for (let nx = -radius; nx <= radius; nx++) {
                  if (blocked[(ty + ny) * w + (tx + nx)] !== 0) {
                    clear = false;
                    break;
                  }
                }
              }
              if (clear) return [tx, ty] as [number, number];
            }
          }
        }
        return null;
      },
      [townCenter[0], townCenter[1], CLEAR_RADIUS]
    );
    if (!paradeTile) throw new Error(`no tile on "${MAP_ID}" has a clear ${CLEAR_RADIUS}-tile radius`);
    console.log(`[${TAG}] parade tile (${paradeTile[0]}, ${paradeTile[1]}), ${CLEAR_RADIUS}-tile clear radius`);

    const [tileX, tileY] = paradeTile;
    const actualZoom = await page.evaluate(
      ([x, y, z]) => {
        const c = (window as unknown as LionsWindow).__lions.renderer.camera;
        c.x = x;
        c.y = y;
        c.zoom = z;
        return c.zoom;
      },
      [tileX, tileY, ZOOM]
    );
    if (actualZoom !== ZOOM) {
      throw new Error(`camera.zoom read back ${actualZoom} after being set to ${ZOOM} -- something is clamping it`);
    }
    console.log(`[${TAG}] camera at (${tileX}, ${tileY}), zoom ${actualZoom} (read back, unclamped)`);
    await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.frame(1, 0));

    const screenPoint = await page.evaluate(
      ([x, y]) => (window as unknown as LionsWindow).__lions.renderer.worldToScreen(x, y),
      [tileX, tileY]
    );
    const clip = {
      x: screenPoint.x - CLIP_W / 2,
      y: screenPoint.y - CLIP_H / 2,
      width: CLIP_W,
      height: CLIP_H,
    };
    if (clip.x < 0 || clip.y < 0 || clip.x + clip.width > VIEWPORT.width || clip.y + clip.height > VIEWPORT.height) {
      throw new Error(
        `${JSON.stringify(clip)} falls outside the ${VIEWPORT.width}x${VIEWPORT.height} viewport -- ` +
          `the parade tile's screen point is not where the camera was expected to centre it`
      );
    }
    console.log(`[${TAG}] clip ${JSON.stringify(clip)} (${CLIP_W * DPR}x${CLIP_H * DPR} capture px)`);

    const FIXED = 65536;
    const spawnAt = async (id: string): Promise<number> => {
      return page.evaluate(
        ([unitId, x, y]) => {
          const L = (window as unknown as LionsWindow).__lions;
          const typeIdx = L.sim.unitTypes.findIndex((t) => t.id === unitId);
          if (typeIdx < 0) throw new Error(`no unit type "${unitId}" in this build`);
          return L.sim.spawn(typeIdx, 0, x, y);
        },
        [id, tileX * FIXED, tileY * FIXED] as [string, number, number]
      );
    };
    const remove = async (entity: number): Promise<void> => {
      await page.evaluate((e) => (window as unknown as LionsWindow).__lions.sim.removeFromPlay(e), entity);
    };

    // --- pre-warm: see this file's own top comment for why this is not in
    // the brief's literal sequence and why it changes no measured pixel.
    console.log(`[${TAG}] pre-warming ${wanted.length} mesh(es)...`);
    const warm: number[] = [];
    for (const id of wanted) warm.push(await spawnAt(id));
    await page.evaluate(() => (window as unknown as LionsWindow).__lions.step(20));
    await page.waitForTimeout(6000);
    for (let i = 0; i < 4; i++) await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.frame(1, 0));
    for (const e of warm) await remove(e);
    await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.frame(1, 0));

    // --- `--kit`: the merge, asked of the renderer itself (see the header).
    if (isKit) {
      for (const id of wanted) {
        const want = topTiers(id);
        const got = await page.evaluate((typeId) => {
          const r = (window as unknown as LionsWindow).__lions.renderer;
          const tiers = r.opts?.unitKitTiers?.[typeId] ?? null;
          const tpl = r.vehicleMeshTemplates?.get(typeId);
          let kitTris = 0;
          for (const g of tpl?.geometries ?? []) {
            const base = g.userData.rlKitBaseCount;
            if (typeof base !== 'number') continue;
            const count = g.index ? g.index.count : g.attributes.position.count;
            kitTris += (count - base) / 3;
          }
          return { tiers: tiers ? { ...tiers } : null, loaded: tpl !== undefined, kitTris };
        }, id);
        const tiersOk = got.tiers !== null && Object.entries(want).every(([k, v]) => got.tiers?.[k] === v);
        if (!tiersOk || !got.loaded || got.kitTris <= 0) {
          throw new Error(
            `${id}: --kit refused -- the renderer holds tiers ${JSON.stringify(got.tiers)} (seeded ${JSON.stringify(want)}), ` +
              `template ${got.loaded ? 'loaded' : 'NOT loaded'}, ${got.kitTris} kit triangle(s)`
          );
        }
        console.log(`[${TAG}] ${id}: kit merged, tiers ${JSON.stringify(got.tiers)}, ${got.kitTris} kit triangles`);
      }
    }

    // --- the empty-ground reference, captured once, after every mesh is warm
    // and every pre-warm spawn has been struck.
    const referenceBuf = await page.screenshot({ clip, type: 'png' });
    const reference = PNG.sync.read(referenceBuf);
    console.log(`[${TAG}] reference frame captured (${reference.width}x${reference.height})`);

    // Direct mode only: starts from whatever is already on disk, not an
    // empty object, so a human's `--only=` run adds its entries rather than
    // clobbering every id a fuller run already wrote. Child mode never reads
    // or writes this file at all -- it writes a fragment per id instead (see
    // this file's own top comment, "One process per unit").
    const manifestPath = path.join(outDir, 'manifest.json');
    const prior = isChild ? null : readPriorManifest(manifestPath);
    const captured: Record<string, PlateManifestEntry> = {};
    let total = Object.keys(prior?.plates ?? {}).length;
    const fragmentsDir = path.join(outDir, '.fragments');
    if (isChild) fs.mkdirSync(fragmentsDir, { recursive: true });
    const writeManifest = (): void => {
      const manifest = mergePlateManifest(prior, captured, { zoom: actualZoom, dpr: DPR });
      total = Object.keys(manifest.plates).length;
      fs.writeFileSync(manifestPath, serialisePlateManifest(manifest));
    };

    const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-plate-shot-'));
    for (const id of wanted) {
      const entity = await spawnAt(id);
      await page.evaluate(() => (window as unknown as LionsWindow).__lions.step(2));
      await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.frame(1, 0));

      // Retried, not a bare call: measured under SwiftShader with several
      // GLBs resident, an individual `page.screenshot` can stall well past a
      // minute -- and unlike a real rendering problem, a second attempt on
      // the identical, still-frozen frame has nothing to disagree with the
      // first about. Does NOT recover from a WebGL context loss (this
      // file's own top comment); that failure surfaces as an uncaught
      // exception below, which is exactly what should mark this id/process
      // as failed to a parent orchestrator.
      const candidateBuf = await captureWithRetry(() => page.screenshot({ clip, type: 'png' }), `${id} (png)`);
      const candidate = PNG.sync.read(candidateBuf);
      const file = `${id}.jpg`;
      // Not over the plate: the plate on disk is replaced only once this capture's extent is accepted below. Outside the
      // repository, so the dev server's asset watch sees one write to the plates directory, as before.
      const shot = path.join(shotDir, file);
      await captureWithRetry(() => page.screenshot({ clip, type: 'jpeg', quality: JPEG_QUALITY, path: shot }), `${id} (jpeg)`);

      await remove(entity);
      await page.evaluate(() => (window as unknown as LionsWindow).__lions.renderer.frame(1, 0));

      const { extent, diffPixels } = measureExtent(reference, candidate);
      const refused = extentRefusal(extent, [candidate.width, candidate.height]);
      if (refused !== null) {
        fs.rmSync(shot, { force: true });
        throw new Error(`${id}: ${refused}. The plate on disk is untouched.`);
      }
      fs.copyFileSync(shot, path.join(outDir, file));
      fs.rmSync(shot, { force: true });
      assertShotFull(id, servedFull, REPO_ROOT);
      // GH-2876: the GPU goes on the plate it photographed, never on the manifest as a whole.
      const entry: PlateManifestEntry = {
        file,
        width: candidate.width,
        height: candidate.height,
        extent,
        glb_sha256: glbSha256(id),
        gpu,
      };
      console.log(`[${TAG}] ${id}: extent ${extent[0]}x${extent[1]} (${diffPixels} differing px)`);

      if (isChild) {
        const fragment: PlateFragment = { entry, zoom: actualZoom, dpr: DPR, gpu };
        fs.writeFileSync(path.join(fragmentsDir, `${id}.json`), JSON.stringify(fragment));
      } else {
        captured[id] = entry;
        // Written after every unit, not only at the end: a later unit's own
        // failure must not cost an already-valid capture its manifest entry.
        writeManifest();
      }
    }

    if (!isChild) {
      console.log(
        `[${TAG}] captured ${wanted.length} plate(s) this run, ${total} total in ` +
          `manifest.json under ${outDir}`
      );
    }
  } finally {
    if (browser) await browser.close();
    stopDevServer(devServer, TAG);
  }
}

if (!onlySet && !isChild) {
  await runOrchestrator();
} else {
  await runCapture();
}
