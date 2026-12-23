// Task B3.11 -- the 300-unit gate.
//
// This decides whether the three.js migration's core promise (larger maps,
// far more units) is true. It is pass/fail, and the number is allowed to be
// bad -- see the task brief for the "do not tune quietly" instruction this
// file is built to honour.
//
// Two execution modes share everything except the last few lines:
//
//   1. Node CLI (`npx tsx tools/src/perf/three-units.ts`): builds a real
//      `Sim` on a real map, spawns a real (mixed-type, two-sided, in-contact)
//      roster, and times `sim.tick()` alone -- no renderer, no browser, no
//      GPU. This is the authoritative SIM TICK COST number: it cannot be
//      contaminated by anything a renderer does, because there is no
//      renderer in this process at all.
//
//   2. Browser (dynamically imported from a page the real Vite dev server
//      is serving, e.g. `import('/@fs/<abs path to this file>')` from the
//      console of a tab navigated to the app): builds the identical world
//      (same seed, same pure spawn/placement functions) against a REAL
//      `ThreeRenderer` (with every roster type's real GLB) -- it cannot be
//      constructed under `environment: 'node'`, per the brief, which is
//      exactly why mode 1 does not attempt it. `runBackendCurve` is the
//      browser entry point; it also re-times `sim.tick()` locally as a
//      cross-check against mode 1's numbers, and separately times
//      `renderer.frame()` with the sim held still, so a slow tick is never
//      mistaken for a slow renderer (the brief's own warning).
//
// Both modes build the world through the SAME pure functions
// (`buildWorld`, `computeAnchors`, `createSpawner`, `spawnUpTo`,
// `measureTicks`) so the two processes' numbers describe the same world
// rather than two different ones that happen to share a unit count.
//
// Nothing here touches `ThreeRenderer.ts` or `terrain/dirty.ts` -- it only
// imports from them (relative paths, since
// `@lions/render` is not a declared dependency of `@lions/tools` and adding
// one was judged not worth the package.json churn for a perf tool; Node's
// module resolution does not care how a file is reached, only what is at the
// end of the path).

import {
  Sim,
  fx,
  DOMAIN_VEHICLE,
  HALF_TURN,
  TICKS_PER_SECOND,
  type SimConfig,
  type UnitTypeJson,
} from '@lions/sim';
import {
  units,
  structures as structureCatalogue,
  parseMap,
  applyTerrain,
  CIVILIAN_COLOR_KEY,
  paletteColor,
  vfxEmitters,
  type MapJson,
  type ParsedMap,
} from '@lions/data';
import { maps } from '@lions/data/content';
import { refuseUnlessSpikeSize, scratchMap64 } from './map64-spike-map';

// Renderer-side imports are all relative paths INTO packages/render/src --
// never through `@lions/render`'s package specifier (tools/ does not depend
// on it) and never through a barrel `ThreeRenderer` is required to stay out
// of.
import type { Renderer, RendererOptions, TerrainTones } from '../../../packages/render/src/api';
import type { EmitterSpec } from '../../../packages/render/src/vfx';
import { QUALITY_PRESETS } from '../../../packages/render/src/quality';
import { longFrames, type LongFrame } from './long-frames';

/** A shipped quality preset by name (`packages/render/src/quality.ts`). */
export type BenchQuality = keyof typeof QUALITY_PRESETS;
export const BENCH_QUALITIES: readonly BenchQuality[] = ['high', 'medium', 'low'];

// ============================================================================
// World construction -- pure enough to run in Node, reused by the browser.
// ============================================================================

/** Fixed so every run (Node tick pass, three.js browser pass) spawns the identical world. Not a determinism guarantee across
 *  processes (RNG streams are per-entity but nothing here reads them before
 *  combat starts) -- just a fixed starting point so "same N" means the same
 *  roster in the same places every time this file runs. */
const SEED = 20260827;

/** The map this gate measures against. `beit_sahwan_outskirts` is the M0
 *  sandbox default, flat (no elevation milestone interactions to confound
 *  a units-only measurement), and already exercises both the terrain
 *  builder's normal path and real structures (parseMap derives them from
 *  the `#`/`=` grid; nothing in the raw JSON needs to say "structures"). */
export const MAP_ID: keyof typeof maps = 'beit_sahwan_outskirts';

export interface WorldSetup {
  sim: Sim;
  map: ParsedMap;
  typeOf: Map<string, number>;
}

/** Builds a `Sim` on `MAP_ID` with terrain, structures and every unit TYPE
 *  (not yet any unit) registered -- exactly `main.ts`'s and `playtest.ts`'s
 *  own world-setup sequence, so this measures the real pipeline rather than
 *  a simplified stand-in for it. `capacity` is the caller's budget: `spawn`
 *  never reuses a dead slot (CLAUDE.md), so it must cover every unit that
 *  will ever be spawned across every checkpoint, not merely the peak living
 *  count. */
export function buildWorld(capacity: number, mapId: keyof typeof maps = MAP_ID, json: MapJson = maps[mapId]): WorldSetup {
  // `json` (GH-2766) is the bigger-maps spike's scratch map (`map64-spike-map.ts`); absent, the shipped map by id.
  const map = parseMap(json);
  const config: SimConfig = { seed: SEED, width: map.width, height: map.height, capacity };
  const sim = new Sim(config);
  applyTerrain(map, sim);

  const structTypeIdx = new Map<string, number>();
  for (const [id, spec] of Object.entries(structureCatalogue)) {
    structTypeIdx.set(id, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  }
  for (const b of map.structures) {
    const t = structTypeIdx.get(b.type);
    if (t === undefined) throw new Error(`map references unknown structure type ${b.type}`);
    sim.addStructure(t, b.tiles);
  }

  const typeOf = new Map<string, number>();
  // `PERF_NO_WOUNDS=1` registers every type without `hull.wounds`/`hull.figures` (GH-707 P3): the
  // wounds-off arm of the tick-cost comparison in docs/PERFORMANCE.md. Unset, the shipped data.
  // Read through `globalThis`: this function also runs in the browser (`runBackendCurve`), where there is no `process`.
  // A bare `process.env` here threw `ReferenceError: process is not defined` in `backend-curve-gate.ts`'s page (seen on
  // 7a268db89; the read arrived in GH-707 P3, d2c73e9c0). The webgpu harnesses never hit it: they shim `window.process`.
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const noWounds = env?.PERF_NO_WOUNDS === '1';
  for (const u of Object.values(units) as UnitTypeJson[]) {
    let reg = u;
    if (noWounds && (u.hull.wounds !== undefined || u.hull.figures !== undefined)) {
      const { wounds: _w, figures: _f, ...hull } = u.hull;
      void _w;
      void _f;
      reg = { ...u, hull };
    }
    typeOf.set(u.id, sim.addUnitType(reg));
  }

  return { sim, map, typeOf };
}

export type TileXY = readonly [number, number];

/** Two anchors close enough that the nearest ranks of each side start
 *  within sight AND weapon range at spawn -- `stepCombat` auto-selects and
 *  auto-fires at any detected target in range with zero orders queued
 *  (`sim.ts`'s `stepCombat`), so no move/attack command is needed to get a
 *  real firefight going. Contact-range placement (`sandbox-anchors.ts`'s
 *  ~0.6x-the-map-edge convention, used for the actual sandbox) is
 *  deliberately NOT reused here: it is tuned for a player who will close
 *  the distance, and this harness issues no orders at all, so it would spawn
 *  a mission-sized crowd that never fires a shot. Every authored unit's
 *  sight/weapon range sits in 3.5-12 tiles (checked against the real JSON);
 *  16 tiles apart puts only the two anchors' OWN nearest ranks inside that
 *  band immediately -- close enough for a real, sustained firefight (not a
 *  token shot or two) but far enough that the bulk of a large formation's
 *  reserve rank sits outside every weapon's range and is not mutually
 *  grinding itself down before there is anything to measure. (10 tiles was
 *  tried first and measured ~35% attrition by the 400 checkpoint, cumulative
 *  across checkpoints sharing one continuous sim -- an honest number, but
 *  a confound this task does not need: it is fixed regardless of N either
 *  way, so "does combat start" still does not vary between checkpoints.) */
export function computeAnchors(map: ParsedMap): { friendly: TileXY; hostile: TileXY } {
  const cy = Math.round(map.height / 2);
  const cx = Math.round(map.width / 2);
  return { friendly: [cx - 8, cy], hostile: [cx + 8, cy] };
}

/** Tiles at increasing Chebyshev distance from an anchor, skipping blocked
 *  ground and anything already claimed by a caller-shared `taken` set.
 *  Deterministic, collision-free regardless of how many units land near the
 *  same anchor, and shared between both sides' generators via one `taken`
 *  set so the two formations cannot spawn on top of each other as their
 *  rings grow into the middle at high N. */
export function* ringTiles(
  sim: Pick<Sim, 'width' | 'height' | 'blocked'>,
  cx: number,
  cy: number,
  taken: Set<number>
): Generator<TileXY> {
  const maxR = sim.width + sim.height;
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = cx + dx;
        const ty = cy + dy;
        if (tx < 0 || ty < 0 || tx >= sim.width || ty >= sim.height) continue;
        const key = ty * sim.width + tx;
        if (sim.blocked[key] !== 0) continue;
        if (taken.has(key)) continue;
        taken.add(key);
        yield [tx, ty];
      }
    }
  }
}

/** Type ids only -- every one of these has a shipped GLB
 *  (`tools/src/mesh_roster.test.ts`), so the browser half loads the same
 *  meshes a real mission does, not a placeholder. This is the SAME 20-type roster the app's own `?sandbox` already spawns
 *  (`SANDBOX_KDF`/`SANDBOX_ENEMY` in `main.ts`, deduplicated to unique
 *  types) -- deliberately not invented for this harness, so "a 300-unit
 *  fight fields more types than a small mission" is measured against
 *  content that already ships, not a roster picked to make a number look a
 *  particular way. */
export const FRIENDLY_ROSTER: readonly string[] = [
  'mbt_lavi',
  'ifv_namer',
  'apc_eitan',
  'inf_squad',
  'at_team',
  'mortar_team',
  'jeep_shoded',
  'recon_drone',
  'dozer_d9',
  'heli_peten',
];

export const HOSTILE_ROSTER: readonly string[] = [
  'militia_cell',
  'rpg_team',
  'atgm_cell',
  'technical',
  'mortar_crew',
  'gun_truck',
  'charge_squad',
  'loiter_drone',
  'moto_rpg',
  'paramotor',
];

export interface Spawner {
  /** Spawns one more unit of the given side, cycling through that side's
   *  roster in order, and returns its entity id. */
  spawnOne(side: 0 | 1): number;
}

/** Builds a spawner that places units in expanding rings around each side's
 *  anchor, cycling through that side's roster. `taken` is shared across both
 *  rings (see `ringTiles`'s own doc comment) so the two formations cannot
 *  collide once they grow into each other at high N. */
export function createSpawner(
  sim: Sim,
  typeOf: Map<string, number>,
  friendlyAnchor: TileXY,
  hostileAnchor: TileXY
): Spawner {
  const taken = new Set<number>();
  const friendlyRing = ringTiles(sim, friendlyAnchor[0], friendlyAnchor[1], taken);
  const hostileRing = ringTiles(sim, hostileAnchor[0], hostileAnchor[1], taken);
  let fCount = 0;
  let hCount = 0;
  return {
    spawnOne(side) {
      const roster = side === 0 ? FRIENDLY_ROSTER : HOSTILE_ROSTER;
      const ring = side === 0 ? friendlyRing : hostileRing;
      const anchor = side === 0 ? friendlyAnchor : hostileAnchor;
      const idx = side === 0 ? fCount++ : hCount++;
      const typeId = roster[idx % roster.length];
      const t = typeOf.get(typeId);
      if (t === undefined) throw new Error(`unknown unit type ${typeId}`);
      const next = ring.next();
      const [tx, ty] = next.done ? anchor : next.value;
      const facing = side === 0 ? 0 : HALF_TURN;
      return sim.spawn(t, side, fx.from(tx + 0.5), fx.from(ty + 0.5), facing);
    },
  };
}

/** Spawns alternately from each side until `sim.entityCount` (the LIFETIME
 *  spawn count -- see `buildWorld`'s doc comment) reaches `target`. Called
 *  repeatedly across ascending checkpoints on the SAME sim, so a checkpoint
 *  spawns only the delta since the last one.
 *
 *  Task C3: does NOT "top the living count back up" -- `entityCount` counts
 *  lifetime spawns and never decreases as units die, and this loop's own
 *  condition reads that same never-decreasing counter, so a casualty
 *  between two checkpoints is never replaced: once `entityCount` reaches
 *  `target`, the loop exits regardless of how many of those spawns are
 *  still alive. In the browser harness, where real combat can kill units
 *  between checkpoints, the LIVING count at a later checkpoint can end up
 *  strictly below `target`. */
export function spawnUpTo(sim: Sim, spawner: Spawner, target: number): void {
  while (sim.entityCount < target) {
    const side: 0 | 1 = sim.entityCount % 2 === 0 ? 0 : 1;
    spawner.spawnOne(side);
  }
}

export function livingCount(sim: Sim): number {
  let n = 0;
  for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] === 1) n++;
  return n;
}

// ============================================================================
// Timing
// ============================================================================

export interface SampleStats {
  samples: number;
  avgMs: number;
  /** The median (GH-1411: the 10-13 Nov ABBA figures are medians, the curve's are p95s; print both so neither is compared with the other by accident). */
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  totalMs: number;
}

export function summarize(samples: readonly number[]): SampleStats {
  const sorted = [...samples].sort((a, b) => a - b);
  const totalMs = samples.reduce((a, b) => a + b, 0);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    samples: samples.length,
    avgMs: samples.length > 0 ? totalMs / samples.length : 0,
    medianMs: sorted.length > 0 ? sorted[Math.floor((sorted.length - 1) / 2)] : 0,
    p95Ms: sorted.length > 0 ? sorted[p95Idx] : 0,
    maxMs: sorted.length > 0 ? sorted[sorted.length - 1] : 0,
    totalMs,
  };
}

/** Times `ticks` calls to `sim.tick()` alone -- no renderer, no `onEvents`,
 *  no `snapshot`. This is the function both the Node CLI and the browser
 *  harness call; in Node it is the only cost in the process, in the browser
 *  it is a same-process cross-check against Node's numbers. */
export function measureTicks(sim: Sim, ticks: number): SampleStats {
  const samples: number[] = new Array<number>(ticks);
  for (let i = 0; i < ticks; i++) {
    const t0 = performance.now();
    sim.tick();
    samples[i] = performance.now() - t0;
  }
  return summarize(samples);
}

// ============================================================================
// Node CLI -- tick cost only, no renderer, no browser, no GPU.
//
// Task B4.4: this mode is the half of the renderer perf claim (then
// three-vs-Pixi; Pixi is retired, WP-A3.3) that CAN join CI, because it is the half with no browser/GPU in it -- `measureTicks`
// times `sim.tick()` alone, and `sim.tick()` runs identically under `tsx` in
// a GitHub Actions runner as it does in a real browser tab. So this mode now
// ASSERTS a budget per checkpoint and sets a non-zero exit code on breach,
// exactly like `pnpm balance`'s `report(...)` -> `process.exit(ok ? 0 : 1)`
// -- the precedent this file follows, wired the same way into `ci.yml`'s
// `gates` job.
//
// Be precise about what this guards and what it does not (a fix-round on
// this task's own report corrected an earlier version of this comment that
// overclaimed the second point):
//
//   - It only exercises `@lions/sim`. `packages/sim/` is frozen for the
//     whole three.js migration, so NOTHING under `packages/render/src/
//     three/**` -- the code this migration is actually about -- can ever
//     trip this gate. It is not a guard on the render-cost claim this task
//     re-measured; it guards one specific, already-documented sim-side
//     failure mode: CLAUDE.md's scaling-debt entry names detection as O(N^2)
//     per tick and flags it "real at the GDD's 300-unit target," and that is
//     exactly the number this mode times.
//   - The thresholds carry 5-9x headroom over currently-measured cost (see
//     the constants' own doc comment), so a regression smaller than roughly
//     3x passes silently. It is a coarse trip-wire, not a tight one.
//   - An EARLIER version of this comment claimed a tick-cost regression
//     caught here "would have shown up in the browser run too," reasoning
//     that the browser harness's own `measureCheckpoint` re-times
//     `sim.tick()` as a cross-check against these same Node numbers. A
//     fix-round on this task found that claim unsupported: an in-browser
//     tab running Pixi's `renderer.frame()` measured its OWN renderer-free
//     `sim.tick()` cost 5-8x higher than this Node CLI reports for the
//     identical world (2.18ms node vs ~14.5ms in-tab; 4.00ms vs ~12.9ms) --
//     i.e. sharing a tab with a GPU-heavy renderer inflates tick timing by
//     itself, which means this Node number and an in-tab number are NOT
//     interchangeable cross-checks the way the old comment claimed. This
//     gate's real justification is the bullet above: it is a first,
//     narrowly-scoped automated guard on one named sim-side debt, not a
//     stand-in for the browser measurement.
//   - Actually wiring the RENDER-cost claim into an automated gate would
//     need a real headless-browser-in-CI setup (e.g. Playwright driving an
//     actual Chromium with a real or software GL context) -- nothing of the
//     kind exists in this repo today, and building one is a bigger change
//     than this task's "wire an entry point" scope. Until then the render
//     comparison stays a manual browser gate, the same debt shape CLAUDE.md
//     already records for `playtest.ts`.
//   - GH-1411 (2026-11-19): the browser half now has a CI gate, but on a
//     COUNT, not a time: `pnpm perf:census` (`draw-census.ts`) runs this
//     file's `measureThreeMesh` in census mode on SwiftShader and gates the
//     300-unit draw calls per living unit. Frame TIME stays a manual Metal
//     reading (`backend-curve-gate.ts`; docs/PERFORMANCE.md, R1).
// ============================================================================

const CHECKPOINTS: readonly number[] = [65, 150, 300, 400];
const WARMUP_TICKS = 5;
const TIMED_TICKS = 40;

/** Fractions of the real 20 Hz tick budget (50 ms). Measured today (task
 *  B4.4, fog live) via THIS Node CLI -- no browser, no renderer, no tab --
 *  avg 0.21-2.84 ms, p95 0.72-3.79 ms, max 0.88-6.68 ms across the four
 *  checkpoints, so these thresholds carry roughly 5-9x headroom over the
 *  current worst case: enough to absorb CI-runner-vs-dev-laptop variance
 *  without being so wide a real O(N^2)-style regression (a 5-10x jump is the
 *  shape CLAUDE.md's detection-debt entry describes) could still slip under
 *  it -- though anything under ~3x still would (see the block comment
 *  above). Tighten only alongside a real re-measurement, the same rule
 *  `tuning.ts` follows for combat constants. Do NOT compare these numbers
 *  against an in-browser tick measurement from this file's browser mode --
 *  see that mode's own doc comment: a tab running a renderer measures a
 *  materially different (and, for Pixi, much higher) tick cost than this
 *  isolated Node process does, for the identical world. */
const MAX_AVG_TICK_MS = 20;
const MAX_P95_TICK_MS = 30;
const MAX_MAX_TICK_MS = 40;

async function runNodeCli(): Promise<void> {
  const capacity = CHECKPOINTS[CHECKPOINTS.length - 1] + 100;
  const { sim, map, typeOf } = buildWorld(capacity);
  const anchors = computeAnchors(map);
  const spawner = createSpawner(sim, typeOf, anchors.friendly, anchors.hostile);

  console.log(`[three-units] map=${MAP_ID} seed=${SEED} capacity=${capacity} tick=${TICKS_PER_SECOND}Hz`);
  console.log(
    `[three-units] regression budget: avg<${MAX_AVG_TICK_MS}ms p95<${MAX_P95_TICK_MS}ms max<${MAX_MAX_TICK_MS}ms ` +
      `(hard tick budget is ${(1000 / TICKS_PER_SECOND).toFixed(1)}ms)`
  );
  console.log('units_target | living | avg_ms | p95_ms | max_ms | budget_ms(1/20s)');
  let ok = true;
  for (const target of CHECKPOINTS) {
    spawnUpTo(sim, spawner, target);
    for (let i = 0; i < WARMUP_TICKS; i++) sim.tick();
    const stats = measureTicks(sim, TIMED_TICKS);
    const living = livingCount(sim);
    const budgetMs = 1000 / TICKS_PER_SECOND;
    console.log(
      `${target} | ${living} | ${stats.avgMs.toFixed(3)} | ${stats.p95Ms.toFixed(3)} | ` +
        `${stats.maxMs.toFixed(3)} | ${budgetMs.toFixed(3)}`
    );
    if (stats.avgMs >= MAX_AVG_TICK_MS || stats.p95Ms >= MAX_P95_TICK_MS || stats.maxMs >= MAX_MAX_TICK_MS) {
      ok = false;
      console.error(
        `[three-units] REGRESSION at units_target=${target} (living=${living}): ` +
          `avg=${stats.avgMs.toFixed(3)}ms p95=${stats.p95Ms.toFixed(3)}ms max=${stats.maxMs.toFixed(3)}ms ` +
          `exceeds budget avg<${MAX_AVG_TICK_MS} p95<${MAX_P95_TICK_MS} max<${MAX_MAX_TICK_MS}`
      );
    }
  }
  if (!ok) {
    console.error(
      '[three-units] sim tick cost regressed past this gate\'s budget -- see CLAUDE.md\'s ' +
        'detection-is-O(N^2) scaling debt before assuming the threshold is merely stale.'
    );
    process.exitCode = 1;
  }
}

// ============================================================================
// Browser harness -- a real ThreeRenderer, every roster type's real GLB.
//
// Not imported at module scope: the browser-only imports below (`three`'s
// two doors, and DOM types) only resolve, and only execute, when this
// module runs in a browser. Under Node, `isNode` is true and `runNodeCli`
// is the only thing that runs -- the functions below are still parsed
// (harmless) but never called, so `new THREE.WebGLRenderer(...)` (inside
// `ThreeRenderer`'s own constructor, not this file) never executes.
//
// Until WP-A3.3 this half also drove `PixiRenderer` and a billboard-only
// three curve, through a literal copy of `main.ts`'s `SPRITE_MAP`. Both
// backends' billboard paths are deleted, so the curve is meshes only; the
// historical curves are in `docs/PERFORMANCE.md`.
// ============================================================================

/** `TERRAIN_THEMES.arid` from `packages/app/src/terrain-themes.ts`, copied
 *  rather than imported: `MAP_ID` (`beit_sahwan_outskirts`) defaults to the
 *  arid theme (`parseMap`'s own default), and this harness has no other use
 *  for `packages/app/src` -- keeping it self-contained in `tools/` avoids a
 *  reach into a sibling package's app-shell-internal module for one object
 *  literal. Values are real palette keys, not invented ones. */
function aridTerrainTones(): TerrainTones {
  return {
    open: paletteColor('limestone.3'),
    cover: [paletteColor('limestone.2'), paletteColor('dust.1'), paletteColor('dust.0')],
    blocked: paletteColor('limestone.4'),
    underBuilding: paletteColor('shadow.0'),
    road: paletteColor('dust.3'),
    rut: paletteColor('dust.5'),
    rock: paletteColor('limestone.6'),
    rockLit: paletteColor('limestone.3'),
    earth: paletteColor('terracotta.2'),
    low: paletteColor('olive.1'),
    trunk: paletteColor('dust.5'),
    trunkLit: paletteColor('dust.3'),
    leafDark: paletteColor('olive.2'),
    leafMid: paletteColor('olive.1'),
    leafLit: paletteColor('olive.0'),
    bladeLit: paletteColor('limestone.2'),
    bladeShade: paletteColor('limestone.5'),
    spoil: paletteColor('terracotta.1'),
    crownRatio: 0.52,
    scatter: 'stone',
    groveFamily: 'desert_tree',
    haze: paletteColor('dust.0'),
  };
}

/** `quality`, when given, is passed EXPLICITLY, as `main.ts` does from the player's settings (default `high`,
 *  `settings.ts`); `runBackendCurve` always gives one (GH-1411). With none, every read site maps to `high` except one:
 *  `opts.quality?.physics?.ragdolls ?? 0` reads 0 ragdolls, where `high` asks for some, so a bench that leaves it out
 *  measures a frame no player draws. Left optional so `webgpu-page.ts`'s callers keep exactly the options they had. */
export function buildRendererOptions(quality?: BenchQuality, maxPixelRatio?: number): RendererOptions {
  return {
    ...(quality === undefined ? {} : { quality: QUALITY_PRESETS[quality] }),
    ...(maxPixelRatio === undefined ? {} : { maxPixelRatio }),
    background: paletteColor('shadow.1'),
    teamColors: [paletteColor('team.kedem'), paletteColor('team.hostile'), paletteColor(CIVILIAN_COLOR_KEY)],
    hullColors: [paletteColor('olive.1'), paletteColor('dust.2'), paletteColor('limestone.1')],
    infantryColors: [paletteColor('olive.0'), paletteColor('dust.0'), paletteColor('limestone.1')],
    groupColors: [
      paletteColor('group.g1'),
      paletteColor('group.g2'),
      paletteColor('group.g3'),
      paletteColor('group.g4'),
      paletteColor('group.g5'),
      paletteColor('group.g6'),
      paletteColor('group.g7'),
      paletteColor('group.g8'),
      paletteColor('group.g9'),
    ],
    terrainTones: aridTerrainTones(),
    tracerColors: [paletteColor('vfx.tracer'), paletteColor('vfx.ember')],
    shellColors: [paletteColor('vfx.fire'), paletteColor('vfx.ember')],
    flashColor: paletteColor('vfx.fire'),
    nearMissColor: paletteColor('dust.0'),
    interceptColor: paletteColor('vfx.interceptor'),
    resolveColor: paletteColor,
  };
}

export function createHost(): HTMLElement {
  const host = document.createElement('div');
  host.id = 'three-units-perf-host';
  host.style.position = 'fixed';
  host.style.left = '0';
  host.style.top = '0';
  host.style.width = '1280px';
  host.style.height = '720px';
  document.body.appendChild(host);
  return host;
}

/** Where a unit type's GLB lives, by the `art/meshes` layout
 *  `mesh-catalogue.ts` also follows: a rigged team at `<id>.glb`, a vehicle
 *  at `vehicles/<id>.glb`. Every roster type has one
 *  (`tools/src/mesh_roster.test.ts` holds that against the disk). */
const VEHICLE_ROSTER = new Set([
  'mbt_lavi',
  'ifv_namer',
  'apc_eitan',
  'jeep_shoded',
  'recon_drone',
  'dozer_d9',
  'heli_peten',
  'technical',
  'gun_truck',
  'loiter_drone',
  'paramotor',
]);

interface MeshCapableRenderer {
  loadMeshUnit(unitTypeId: string, glbUrl: string, faction: 'kdf' | 'enemy'): Promise<void>;
  loadVehicleMesh(unitTypeId: string, glbUrl: string): Promise<void>;
  loadBuildingMesh(structureId: string, idleUrl: string, wreckUrl: string | null): Promise<void>;
}

/** Loads every roster type's GLB, and every structure type the map places,
 *  onto a `ThreeRenderer` the way `main.ts` does -- through a structural
 *  cast, because the mesh loaders are backend-only members the `Renderer`
 *  interface deliberately does not name. Runs once, BEFORE any unit is
 *  spawned, so fetch/parse latency never lands inside a timed phase.
 *
 *  URLs go through Vite dev's `/@fs/` (the same convention
 *  `measureSkinnedInfantry`'s `SPIKE_GLB_PATH` uses): `art/meshes/` is not
 *  under `vite.config.ts`'s `publicDir`, and this file does not share
 *  `main.ts`'s module location, so `new URL(relative, import.meta.url)`
 *  would resolve somewhere else. */
export async function loadAllMeshes(renderer: Renderer, map: ParsedMap): Promise<void> {
  const meshBase = `/@fs${repoRootFromModuleUrl()}/art/meshes/`;
  const r = renderer as unknown as MeshCapableRenderer;
  await Promise.all(
    [...FRIENDLY_ROSTER, ...HOSTILE_ROSTER].map((typeId) => {
      if (VEHICLE_ROSTER.has(typeId)) return r.loadVehicleMesh(typeId, `${meshBase}vehicles/${typeId}.glb`);
      // The mesh ramp pair is KDF or enemy (`mesh-catalogue.ts`'s
      // `MeshFactionName`); every hostile faction (ashwar, rif, sarim) wears
      // the enemy ramps.
      const faction = (units as Record<string, { faction: string } | undefined>)[typeId]?.faction;
      if (faction === undefined || faction === 'civilian') throw new Error(`no fighting faction for roster type ${typeId}`);
      return r.loadMeshUnit(typeId, `${meshBase}${typeId}.glb`, faction === 'kdf' ? 'kdf' : 'enemy');
    })
  );
  const structureTypes = new Set(map.structures.map((s) => s.type));
  await Promise.all(
    [...structureTypes].map((typeId) =>
      r.loadBuildingMesh(typeId, `${meshBase}buildings/${typeId}.glb`, `${meshBase}buildings/${typeId}_wreck.glb`)
    )
  );
}

export interface CheckpointReport {
  target: number;
  livingAtMeasure: number;
  /** `sim.tickCount` when the frames below were drawn (GH-1411: every figure states its tick). */
  tickCount: number;
  tick: SampleStats;
  /** `frame()` alone, no GPU sync: the time to SUBMIT a frame. The figure every curve in docs/PERFORMANCE.md before
   *  GH-1411 quotes. Null in a census-only run, which draws no timed frames (SwiftShader takes seconds a frame). */
  render: SampleStats | null;
  /** `frame()` then a 1x1 `readPixels`, which cannot return before every command writing the default framebuffer has
   *  run (`fx-cost.ts`: `gl.finish()` does not wait on ANGLE/Metal). Serialised CPU + GPU wall of one frame: the figure
   *  to read against a 16.7 ms frame. Added by GH-1411; null in a census-only run. */
  synced: SampleStats | null;
  /** The draw-call census of `CENSUS_FRAMES` consecutive frames, read by hand (`readCensus`). */
  census: DrawCensus;
  /** GH-2067: the same checkpoint read again with the camera zoomed out to `FAR_CENSUS_ZOOM`, where foot figures leave the
   *  sun's shadow pass. Census-only runs, at `FAR_CENSUS_TARGET` alone (a SwiftShader frame costs seconds). */
  farCensus?: DrawCensus;
  /** GH-2215: every timed frame over `LONG_FRAME_MS`, both phases, with the programs it compiled. Report-only. Absent in a
   *  census-only run, which draws no timed frames. */
  longFrames?: LongFrame[];
  /** GH-2215: programs the renderer had compiled by the end of this checkpoint (`programCount`): the reader of `newPrograms`
   *  above is live only when this is above 0. */
  programsCompiled?: number;
  /** GH-2215: the one readPixels between the submit phase and the synced phase, which waits for whatever the submit phase left
   *  queued on the GPU. Reported apart so it is never read as synced frame 0. */
  syncDrainMs?: number;
  /** GH-2215 (`traceDrawStates`): each timed frame that drew a state never drawn before, and how many. */
  firstDrawFrames?: { frame: string; draws: number; labels: string[] }[];
  /** GH-2217: every timed frame, long or not, that compiled a program, with each program's label (`programsSince`). The
   *  sim is held still while frames are timed, so a compile here is the frame clock reaching something never drawn before:
   *  a death playing out into a wreck. Empty when everything a checkpoint can show was warmed. */
  compiledFrames?: { frame: string; programs: string[] }[];
  /** GH-2217: what the renderer's program warm-up has compiled by the end of this checkpoint, and its main-thread cost, summed
   *  (`ThreeRenderer.programWarmStats`), and the blast pools' share (`fx`, absent before it existed). Absent on a renderer without it. */
  programWarm?: { programs: number; ms: number; fx?: { programs: number; ms: number } };
  /** GH-2069: the post chain's cost, pass by pass, at the checkpoint `BenchOptions.passBreakdownAt` names (absent elsewhere). */
  passes?: PassBreakdown;
}

/**
 * GH-2069 (Performance C5): what each pass of the legacy post chain costs at this checkpoint, so a pixel-ratio cap is chosen
 * from data. Arm `all` is the chain as built; `-<Pass>` disables that one composer pass (`pass.enabled = false`); `-post`
 * disables every pass after `RenderPass`, so it is the scene (shadow map, AO normal pre-pass excepted, colour) drawn
 * straight to the screen. Arms are interleaved round by round, the order rotated each round, and each round's arm reading
 * is the median of `frames` readPixels-synced frames, so `paired` (arm minus `all`, the same round) is what that pass costs.
 */
export interface PassBreakdown {
  /** The composer's passes in chain order (`PostChain.passNames`). */
  passNames: string[];
  rounds: number;
  frames: number;
  arms: PassArm[];
  /** A `--burn-pass` falsification, when one ran: `ms` of busy-wait inside that pass's `render()`. */
  burn: { pass: string; ms: number } | null;
}

export interface PassArm {
  name: string;
  /** The synced median of each round, ms. */
  medians: number[];
  /** Calls of one frame of this arm: a toggle that moves no call and no time is a broken hide. */
  calls: number;
  /** Every pass this arm turned off was still off after its timed frames (nothing re-asserted it). */
  held: boolean;
}

/** GH-2067: the zoom of the far census, below `FAR_SHADOW_ZOOM` (0.6) with room to spare, and the one checkpoint it is read at. */
export const FAR_CENSUS_ZOOM = 0.5;
export const FAR_CENSUS_TARGET = 300;

/** One frame's submissions: `renderer.info.render` summed over every pass of one `frame()` (shadow, AO pre-pass, scene,
 *  post), with `autoReset` off -- the method `low-end.ts` and `fx-cost.ts` use. three's default auto-reset zeroes the
 *  counter at every `render()` call, so the default reading is the LAST pass alone (a post quad). */
export interface DrawCensus {
  /** Calls a frame, one entry per census frame (they must agree: a census that moves with no tick is a defect). */
  calls: number[];
  triangles: number[];
  /** Of `calls`, those submitted INSIDE `shadowMap.render` (the sun's depth pass), one per census frame. Read by
   *  wrapping that one method for the length of the census (`readCensus`), so the colour passes are the remainder. */
  shadowCalls: number[];
  /** GH-2004: frame 0's draws, one key per pass, object and material (`drawKey`), counted. When two pages disagree the gate
   *  prints the per-object diff of these (`censusRepeatsAgree`), which names the object a count alone cannot. */
  drawList?: Record<string, number>;
  /** GH-2004: every census frame's draw list, one per entry of `calls` (`drawList` is the first). When the count moves
   *  between frames of one page, `censusFrameDiffs` names the object that moved it. */
  drawLists?: Record<string, number>[];
}

/** What the canvas really was, read from the WebGLRenderer, not assumed from the host's CSS size. */
export interface CanvasConditions {
  cssWidth: number;
  cssHeight: number;
  pixelRatio: number;
  bufferWidth: number;
  bufferHeight: number;
  /** GH-2069: the post chain's own target, which must match the buffer at a fractional ratio too (0 without a chain). */
  composerWidth?: number;
  composerHeight?: number;
}

export interface BenchOptions {
  quality?: BenchQuality;
  /** Draw `CENSUS_FRAMES` frames a checkpoint and no timed ones: the CI gate's mode (`backend-curve-gate.ts --only=census`). */
  censusOnly?: boolean;
  /** GH-2295: the REPORT-ONLY moving-force reading. The curve walks 65, 150 and 300 with ticks alone (no frames), then orders every
   *  living hull to move and draws a census of the force on the move (`measureMovingCensus`); it never reaches the 400 checkpoint.
   *  Read in a page of its own, so no parked page's world is touched. Needs `censusOnly`. */
  movingCensus?: boolean;
  /** Override both timed frame counts (default 180 submit, 90 synced): a smoke run on SwiftShader, `--frames=`. */
  timedFrames?: number;
  /** GH-2215 (`--trace-draw-states`): note every draw STATE seen for the first time since boot, and name those a long frame
   *  drew. Off by default: it costs a lookup a draw inside the timed frames. */
  traceDrawStates?: boolean;
  /** GH-2766, REPORT-ONLY: build the world on the bigger-maps spike's 64x64 scratch map (`MAP_ID` mirror-extended,
   *  `map64-spike-map.ts`) instead of `MAP_ID`. Never with the census gate: its budget is the 48x48 world's. */
  map64?: boolean;
  /** GH-2069: run the per-pass breakdown (`PassBreakdown`) at this checkpoint target (`--passes-at=`). */
  passBreakdownAt?: number;
  /** Rounds of the breakdown (`--pass-rounds=`, default `PASS_ROUNDS`). */
  passRounds?: number;
  /** The breakdown's falsification (`--burn-pass=<Pass>:<ms>`): busy-wait `ms` inside that pass's `render()`, in every arm
   *  that draws it. Only that pass's `-<Pass>` arm (and `-post`) may move by about `ms`. */
  burnPass?: { pass: string; ms: number };
  /** GH-2069: passed to the renderer as `RendererOptions.maxPixelRatio`, which overrides the preset's pixel budget
   *  (`--pixel-budget=off` passes `PIXEL_RATIO_CAP`, the pre-GH-2069 ratio, so a before arm runs on the same tree). */
  maxPixelRatio?: number;
}

const SETTLE_WARMUP_TICKS = 5;
// 2 sim-seconds at 20 Hz -- enough for a real, sustained firefight to be in
// progress (tracers in flight, turrets tracking) without letting attrition
// compound checkpoint over checkpoint the way 60 first did (see
// `computeAnchors`'s doc comment: living count undershot target by ~35% at
// the top checkpoint before this and the anchor separation were both tuned).
const SETTLE_TIMED_TICKS = 40;
const RENDER_WARMUP_FRAMES = 10;
const RENDER_TIMED_FRAMES = 180; // 3 seconds at 60 fps
const SYNCED_TIMED_FRAMES = 90;
/** GH-2069: the per-pass breakdown's rounds and synced frames per arm and round. */
const PASS_ROUNDS = 6;
const PASS_FRAMES = 30;
/** Census frames a checkpoint, drawn after the warm-up frames: three, so a count that moves frame to frame shows. */
export const CENSUS_FRAMES = 3;

interface InfoLike {
  autoReset: boolean;
  reset(): void;
  render: { calls: number; triangles: number };
  /** three's program cache: one entry per compiled GPU program (GH-2215 counts it per timed frame). */
  programs?: readonly unknown[] | null;
}
interface GlRendererLike {
  info: InfoLike;
  /** three's `WebGLShadowMap`: `render` is an own-property function, so a perf tool can wrap it. */
  shadowMap: { render: (...args: unknown[]) => unknown };
  /** Every draw of every pass goes through this own-property function (`camera, scene, geometry, material, object, group`). */
  renderBufferDirect: (...args: unknown[]) => unknown;
  getPixelRatio(): number;
  /** GH-2215: three's per-object property store (`currentProgram` is the program a material last drew with). */
  properties?: { get(o: object): { currentProgram?: { id?: number } } };
  /** GH-2215: the bound target, null for the canvas. */
  getRenderTarget?(): { samples?: number; texture?: { format?: number; type?: number } } | null;
  /** The canvas: its `width`/`height` are the drawing buffer, in device pixels. */
  domElement: { width: number; height: number; getContext(kind: 'webgl2'): WebGL2RenderingContext | null };
}

/** The legacy `WebGLRenderer` behind a `ThreeRenderer` (a private getter there; a perf tool may reach it, `low-end.ts`
 *  does the same). Null on a node (WebGPU) boot, which this bench never asks for. */
function glRendererOf(renderer: Renderer): GlRendererLike | null {
  const r = (renderer as unknown as { renderer?: GlRendererLike }).renderer;
  return r !== undefined && r !== null && typeof r.info === 'object' ? r : null;
}

/**
 * GH-2215: how many GPU programs the legacy renderer has COMPILED so far: the highest `WebGLProgram.id` in its cache (three numbers
 * every program it creates, from 0, and never reuses an id), plus one. Not `info.programs.length`: a frame that deletes a program
 * and compiles another (a material disposed, then drawn again) leaves the length where it was and would read as no compile.
 * 0 when it cannot be read.
 */
function programCount(renderer: Renderer): number {
  const programs = glRendererOf(renderer)?.info.programs;
  if (!programs) return 0;
  let top = -1;
  for (const p of programs) {
    const id = (p as { id?: unknown }).id;
    if (typeof id === 'number' && id > top) top = id;
  }
  return top + 1;
}

/** GH-2217: the renderer's warm-up totals, as a spread (`{}` on a renderer without `programWarmStats`). */
function programWarmOf(renderer: Renderer): { programWarm?: { programs: number; ms: number; fx?: { programs: number; ms: number } } } {
  const stats = (renderer as unknown as { programWarmStats?: () => { programs: number; ms: number; fx?: { programs: number; ms: number } } })
    .programWarmStats;
  return typeof stats === 'function' ? { programWarm: stats.call(renderer) } : {};
}

/** GH-2215: a short label for every program in the cache whose id is `fromId` or above (compiled since that count): its material
 *  name, its shader id and the tail of its cache key (where `customProgramCacheKey` lands), so a hitch names what it compiled. */
function programsSince(renderer: Renderer, fromId: number): string[] {
  const programs = glRendererOf(renderer)?.info.programs;
  if (!programs) return [];
  const out: string[] = [];
  for (const p of programs) {
    const prog = p as { id?: unknown; name?: unknown; cacheKey?: unknown };
    if (typeof prog.id !== 'number' || prog.id < fromId) continue;
    const key = typeof prog.cacheKey === 'string' ? prog.cacheKey : '';
    const shaderId = key.split(',', 1)[0];
    const tail = key.length > 40 ? key.slice(-40) : key;
    out.push(`${String(prog.name ?? '') || '(unnamed)'}:${shaderId}:...${tail}`);
  }
  return out;
}

/**
 * GH-2215: notes each draw STATE the first time the renderer submits it -- the program, the blend (opaque, or the blending
 * mode when transparent), the colour write, the geometry's vertex layout and the target's format. A GPU driver builds a
 * pipeline object per such combination (ANGLE on Metal: one `MTLRenderPipelineState`), off the CPU thread this page times,
 * so a frame that pays for one shows up when the frame is synced and compiles no new three.js program. Wraps
 * `renderBufferDirect` for the whole run, from before the first frame, so "first" means first since boot; `readCensus`'s own
 * wrap chains through it.
 */
export interface DrawStateTracer {
  /** The first-seen states since the last call, labelled, and clears them. */
  take(): string[];
  restore(): void;
}

function installDrawStateTracer(renderer: Renderer): DrawStateTracer | null {
  const gl = glRendererOf(renderer);
  if (gl === null || gl.properties === undefined) return null;
  const props = gl.properties;
  const original = gl.renderBufferDirect;
  const layouts = new WeakMap<object, string>();
  const seen = new Set<string>();
  let fresh: string[] = [];
  const layoutOf = (geometry: { attributes?: Record<string, { itemSize?: number; normalized?: boolean; array?: { constructor: { name: string } } }>; index?: unknown } | undefined): string => {
    if (geometry === undefined) return '?';
    const known = layouts.get(geometry);
    if (known !== undefined) return known;
    const attrs = geometry.attributes ?? {};
    const sig =
      Object.keys(attrs)
        .sort()
        .map((n) => `${n}:${attrs[n].itemSize ?? '?'}${attrs[n].normalized === true ? 'n' : ''}:${attrs[n].array?.constructor.name ?? '?'}`)
        .join(' ') + (geometry.index ? ' idx' : '');
    layouts.set(geometry, sig);
    return sig;
  };
  gl.renderBufferDirect = function (this: unknown, ...args: unknown[]): unknown {
    const out = original.apply(this, args);
    const material = args[3] as { transparent?: boolean; blending?: number; colorWrite?: boolean; type?: string } | undefined;
    if (material === undefined || material === null) return out;
    const program = props.get(material).currentProgram?.id ?? -1;
    const rt = gl.getRenderTarget?.() ?? null;
    const target = rt === null ? 'canvas' : `rt${rt.texture?.format ?? '?'}/${rt.texture?.type ?? '?'}x${rt.samples ?? 0}`;
    const blend = material.transparent === true ? `blend${material.blending ?? '?'}` : 'opaque';
    const key = `${program}|${blend}|${material.colorWrite === false ? 'nocolour' : 'colour'}|${target}|${layoutOf(args[2] as never)}`;
    if (!seen.has(key)) {
      seen.add(key);
      fresh.push(`${drawKey('colour', (args[4] ?? {}) as DrawnObject, material).slice(7)} | p${program} ${blend} ${target}`);
    }
    return out;
  };
  return {
    take() {
      const t = fresh;
      fresh = [];
      return t;
    },
    restore() {
      gl.renderBufferDirect = original;
    },
  };
}

function readCanvas(renderer: Renderer, host: HTMLElement): CanvasConditions {
  const gl = glRendererOf(renderer);
  return {
    cssWidth: host.clientWidth,
    cssHeight: host.clientHeight,
    pixelRatio: gl?.getPixelRatio() ?? Number.NaN,
    bufferWidth: gl?.domElement.width ?? 0,
    bufferHeight: gl?.domElement.height ?? 0,
    composerWidth: composerTargetOf(renderer)?.width ?? 0,
    composerHeight: composerTargetOf(renderer)?.height ?? 0,
  };
}

function composerTargetOf(renderer: Renderer): { width: number; height: number } | null {
  const post = (renderer as unknown as { post?: { composer?: { renderTarget1?: { width: number; height: number } } } | null }).post;
  return post?.composer?.renderTarget1 ?? null;
}

interface DrawnObject {
  name?: string;
  type?: string;
  isInstancedMesh?: boolean;
  count?: number;
  parent?: DrawnObject | null;
}

/** GH-2004: the seed `runBackendCurve` gives the page's `Math.random` once every load has landed (reseeded per checkpoint as
 *  this plus the target). Any fixed value does; changing it moves which particles are alive at the census, and the pinned
 *  count may move with it by a call or two. */
export const CENSUS_RANDOM_SEED = 0x2004;

/** mulberry32: a 32-bit seeded generator in [0, 1). Plain integer maths, so it reproduces on every engine. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * GH-2004: the census bench's staging fix. Presentation draws from `Math.random` (`vfx/particles.ts` rolls every particle's life
 * from it, and three's uuids use it), so which particles are alive at the census frame varied by page, and an emptied soft
 * tier took its draw and the soft-depth sentinel's with it: 3391 or 3393 on the same code. The bench replaces the page's
 * `Math.random` with a seeded stream after every load has landed (so async loads cannot interleave their draws), reseeds it
 * per checkpoint, and puts the original back. Bench-only: the renderer is unchanged and a player's FX stay random.
 */
export function installSeededRandom(seed: number, host: { random: () => number } = Math): { reseed(seed: number): void; restore(): void } {
  const original = host.random;
  host.random = seededRandom(seed);
  return {
    reseed: (s: number): void => {
      host.random = seededRandom(s);
    },
    restore: (): void => {
      host.random = original;
    },
  };
}

/** GH-2004: the renderer's four particle tiers, by their field names. Their meshes are unnamed in the renderer, so a draw key read
 *  `(unnamed)/Mesh xN ShaderMaterial`; the bench names any that has no name of its own, so the census says which tier. Bench-only:
 *  a mesh's `name` changes no draw. */
export const PARTICLE_TIER_FIELDS = [
  'particleInstancerBelow',
  'particleInstancerAbove',
  'particleInstancerBelowAdditive',
  'particleInstancerAboveAdditive',
] as const;

export function nameParticleTiers(renderer: Renderer): number {
  const r = renderer as unknown as Partial<Record<(typeof PARTICLE_TIER_FIELDS)[number], { mesh?: { name: string } }>>;
  let named = 0;
  for (const field of PARTICLE_TIER_FIELDS) {
    const mesh = r[field]?.mesh;
    if (mesh !== undefined && mesh.name === '') {
      mesh.name = field;
      named++;
    }
  }
  return named;
}

/** GH-2004: one draw's key: its pass, the object (or its nearest named ancestor and its own type), its instance count when
 *  instanced, and the material type. */
export function drawKey(pass: 'shadow' | 'colour', object: DrawnObject, material: { type?: string } | null | undefined): string {
  let label = object.name ?? '';
  if (label === '') {
    let up = object.parent ?? null;
    while (up !== null && (up.name ?? '') === '') up = up.parent ?? null;
    label = `${up === null ? '(unnamed)' : up.name}/${object.type ?? '?'}`;
  }
  const inst = object.isInstancedMesh === true ? ` x${object.count ?? '?'}` : '';
  return `${pass} ${label}${inst} ${material?.type ?? '?'}`;
}

/** `frames` frames, each counted on its own with the auto-reset off and put back after. Every frame's draws are also listed
 *  by object (`DrawCensus.drawLists`, frame 0's as `drawList`, GH-2004). */
export function readCensus(renderer: Renderer, frames: number, dtMs: number): DrawCensus {
  const gl = glRendererOf(renderer);
  if (gl === null) throw new Error('three-units: no WebGLRenderer behind this renderer, so no draw census');
  const info = gl.info;
  const census: DrawCensus = { calls: [], triangles: [], shadowCalls: [] };
  // The seam (GH-1411 follow-up): the shadow pass is one call to `shadowMap.render`, so the calls it adds are the
  // counter's difference across it. Wrapped for the census only and put back in `finally`.
  const sm = gl.shadowMap;
  const original = sm.render;
  let shadow = 0;
  let inShadow = false;
  sm.render = function (this: unknown, ...args: unknown[]): unknown {
    const before = info.render.calls;
    inShadow = true;
    try {
      return original.apply(this, args);
    } finally {
      inShadow = false;
      shadow += info.render.calls - before;
    }
  };
  // GH-2004: each frame's draw list, read at the one seam every draw passes through; wrapped for the census frames only.
  const originalDraw = gl.renderBufferDirect;
  const drawLists: Record<string, number>[] = [];
  let drawList: Record<string, number> = {};
  const listing = function (this: unknown, ...args: unknown[]): unknown {
    const key = drawKey(inShadow ? 'shadow' : 'colour', (args[4] ?? {}) as DrawnObject, args[3] as { type?: string } | undefined);
    drawList[key] = (drawList[key] ?? 0) + 1;
    return originalDraw.apply(this, args);
  };
  try {
    for (let i = 0; i < frames; i++) {
      const auto = info.autoReset;
      info.autoReset = false;
      info.reset();
      shadow = 0;
      drawList = {};
      drawLists.push(drawList);
      gl.renderBufferDirect = listing;
      try {
        renderer.frame(1, dtMs);
      } finally {
        gl.renderBufferDirect = originalDraw;
      }
      census.calls.push(info.render.calls);
      census.triangles.push(info.render.triangles);
      census.shadowCalls.push(shadow);
      info.autoReset = auto;
    }
  } finally {
    sm.render = original;
    gl.renderBufferDirect = originalDraw;
  }
  census.drawLists = drawLists;
  census.drawList = drawLists[0] ?? {};
  return census;
}

/** The settle half of a checkpoint: `SETTLE_WARMUP_TICKS` untimed ticks, then `SETTLE_TIMED_TICKS` timed ones, each followed by
 *  the renderer's `snapshot` and `onEvents`. Returns the timed ticks' samples. Shared by `measureCheckpoint` and the moving
 *  pass's walk to the 300 checkpoint (`runBackendCurve`, `movingCensus`), so both advance the sim by the same ticks. */
function settleTicks(renderer: Renderer, sim: Sim): number[] {
  for (let i = 0; i < SETTLE_WARMUP_TICKS; i++) {
    const events = sim.tick();
    renderer.snapshot();
    renderer.onEvents(events);
  }
  const tickSamples: number[] = new Array<number>(SETTLE_TIMED_TICKS);
  for (let i = 0; i < SETTLE_TIMED_TICKS; i++) {
    const t0 = performance.now();
    const events = sim.tick();
    tickSamples[i] = performance.now() - t0;
    renderer.snapshot();
    renderer.onEvents(events);
  }
  return tickSamples;
}

/** One checkpoint: settle (timed ticks, sim state advances -- this is the
 *  in-browser cross-check of `measureTicks`'s Node numbers) then render
 *  (timed frames, sim state held FIXED). The two phases never overlap, so
 *  "render cost" cannot include a tick and "tick cost" cannot include a
 *  frame -- the brief's "separate the two clocks" requirement, structurally
 *  rather than by convention. The census frames come after the warm-up
 *  frames and before the timed ones, so they never land inside a timed sample. */
async function measureCheckpoint(
  renderer: Renderer,
  sim: Sim,
  target: number,
  censusOnly: boolean,
  timedFrames: number | undefined,
  tracer: DrawStateTracer | null = null,
  breakdown: { rounds: number; burn: { pass: string; ms: number } | null } | null = null
): Promise<CheckpointReport> {
  const tickSamples = settleTicks(renderer, sim);

  const livingAtMeasure = livingCount(sim);
  const dtMs = 1000 / 60;
  const warmup = censusOnly ? 2 : RENDER_WARMUP_FRAMES;
  for (let i = 0; i < warmup; i++) renderer.frame(1, dtMs);
  const census = readCensus(renderer, CENSUS_FRAMES, dtMs);
  let farCensus: DrawCensus | undefined;
  if (censusOnly && target === FAR_CENSUS_TARGET) {
    // The same world, only the camera pulled back; put it back afterwards so the next checkpoint reads at play zoom.
    const cam = renderer.camera;
    const zoom = cam.zoom;
    cam.zoom = FAR_CENSUS_ZOOM;
    for (let i = 0; i < 2; i++) renderer.frame(1, dtMs);
    farCensus = readCensus(renderer, CENSUS_FRAMES, dtMs);
    cam.zoom = zoom;
    for (let i = 0; i < 2; i++) renderer.frame(1, dtMs);
  }
  let render: SampleStats | null = null;
  let synced: SampleStats | null = null;
  let long: LongFrame[] | undefined;
  let syncDrainMs: number | undefined;
  const compiledIn = new Map<string, string[]>();
  const firstDraws = new Map<string, string[]>();
  let firstDrawFrames: { frame: string; draws: number; labels: string[] }[] | undefined;
  let compiledFrames: { frame: string; programs: string[] }[] | undefined;
  // Everything first seen in the settle and warm-up frames is not a timed frame's: drop it before timing.
  tracer?.take();
  if (!censusOnly) {
    const renderFrames = timedFrames ?? RENDER_TIMED_FRAMES;
    const syncedFrames = timedFrames ?? SYNCED_TIMED_FRAMES;
    tracer?.take();
    const renderSamples: number[] = new Array<number>(renderFrames);
    const renderPrograms: number[] = [programCount(renderer)];
    for (let i = 0; i < renderFrames; i++) {
      const t0 = performance.now();
      renderer.frame(1, dtMs);
      renderSamples[i] = performance.now() - t0;
      renderPrograms.push(programCount(renderer));
      if (renderPrograms[i + 1] > renderPrograms[i]) compiledIn.set(`render#${i}`, programsSince(renderer, renderPrograms[i]));
      const fresh = tracer?.take() ?? [];
      if (fresh.length > 0) firstDraws.set(`render#${i}`, fresh);
    }
    render = summarize(renderSamples);
    const gl = glRendererOf(renderer)?.domElement.getContext('webgl2') ?? null;
    if (gl === null) throw new Error('three-units: no webgl2 context to sync on');
    const px = new Uint8Array(4);
    // GH-2215: the submit loop above never waits on the GPU, so work can still be queued when it ends. One untimed-into-the-
    // samples readPixels drains it here and is reported on its own (`syncDrainMs`), so it never lands in synced frame 0.
    const d0 = performance.now();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    syncDrainMs = performance.now() - d0;
    tracer?.take();
    const syncedSamples: number[] = new Array<number>(syncedFrames);
    const syncedPrograms: number[] = [programCount(renderer)];
    for (let i = 0; i < syncedFrames; i++) {
      const t0 = performance.now();
      renderer.frame(1, dtMs);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      syncedSamples[i] = performance.now() - t0;
      syncedPrograms.push(programCount(renderer));
      if (syncedPrograms[i + 1] > syncedPrograms[i]) compiledIn.set(`synced#${i}`, programsSince(renderer, syncedPrograms[i]));
      const fresh = tracer?.take() ?? [];
      if (fresh.length > 0) firstDraws.set(`synced#${i}`, fresh);
    }
    synced = summarize(syncedSamples);
    long = [...longFrames('render', renderSamples, renderPrograms), ...longFrames('synced', syncedSamples, syncedPrograms)].map((f) => {
      const id = `${f.phase}#${f.index}`;
      const compiled = compiledIn.get(id);
      const fresh = firstDraws.get(id);
      return {
        ...f,
        ...(compiled !== undefined && compiled.length > 0 ? { compiled } : {}),
        ...(fresh !== undefined ? { firstDraws: fresh } : {}),
      };
    });
    compiledFrames = [...compiledIn.entries()].map(([frame, programs]) => ({ frame, programs }));
    if (tracer !== null) firstDrawFrames = [...firstDraws.entries()].map(([frame, draws]) => ({ frame, draws: draws.length, labels: draws }));
  }
  const passes = breakdown === null || censusOnly ? undefined : measurePasses(renderer, breakdown.rounds, PASS_FRAMES, breakdown.burn, dtMs);

  return {
    target,
    livingAtMeasure,
    tickCount: sim.tickCount,
    tick: summarize(tickSamples),
    render,
    synced,
    census,
    ...(farCensus === undefined ? {} : { farCensus }),
    ...(long !== undefined ? { longFrames: long, programsCompiled: programCount(renderer) } : {}),
    ...(syncDrainMs !== undefined ? { syncDrainMs } : {}),
    ...(firstDrawFrames !== undefined ? { firstDrawFrames } : {}),
    ...(compiledFrames !== undefined ? { compiledFrames } : {}),
    ...programWarmOf(renderer),
    ...(passes === undefined ? {} : { passes }),
  };
}

/** GH-2295: the force on the move, read at `MOVING_CENSUS_TARGET` after every living ground hull (air excluded) was ordered to move. Report-only. */
export interface MovingCensusReport {
  target: number;
  /** Living ground hulls (`moveDomain === DOMAIN_VEHICLE`, not air) when the orders were issued, and the orders queued. */
  hullsOrdered: number;
  /** Of those hulls, the living ones whose renderer `entitySpeed` is above 0 at the census frame. */
  hullsMoving: number;
  /** Of the same hulls, those the sim's last tick displaced, read from the sim's own positions: the cross-check on `hullsMoving`. */
  hullsDisplaced: number;
  /** Living hulls at the census frame (a hull can die in the settle ticks). */
  hullsLiving: number;
  livingAtMeasure: number;
  tickCount: number;
  /** Ticks run between the orders and the census frames. */
  ticksAfterOrder: number;
  census: DrawCensus;
  /** GH-2651: the running-gear counts the gear witness (`moving-census.ts`, `gearWitness`) reads. Absent on a report from before it. */
  gear?: MovingGearCounts;
}

/** GH-2651: what the renderer's gear sets drew at the census frame, beside the hulls that should have put it there. Every hull count
 *  is over the renderer's vehicle entities, read after the census frames. */
export interface MovingGearCounts {
  /** The gear instances the renderer's sets hold for the frame (`VehicleInstances.gearInstances`): what it drew, not a recount. */
  instances: number;
  /** Drawn hulls (`root.visible`) whose renderer state has `moved` and that carry at least one visible running-gear part, and those parts. */
  hullsMoved: number;
  partsMoved: number;
  /** Of those, the ones with `entitySpeed` above 0 at the census frame (the moving hulls), and their parts. */
  hullsMoving: number;
  partsMoving: number;
  /** Moved hulls with gear kept on their own clone (`vehicleKeepsGearOnClone`): drawn per entity, never an instance. Not in the counts above. */
  hullsOnClone: number;
  /** Moved hulls with gear that were not drawn at the frame (fog, a tunnel): they push nothing. Not in the counts above. */
  hullsUndrawn: number;
  /** Whether the renderer's vehicle instancing was on (`VehicleInstances.isEnabled`): off, no part is an instance. */
  instancing: boolean;
}

/** The renderer-side helpers the gear count reads, from `units/vehicle-instances.ts` (the module the renderer uses, so its parts table). */
export interface GearCountHelpers {
  vehiclePartsOf(entity: unknown): readonly { gear: boolean; baseVisible: boolean }[];
  vehicleKeepsGearOnClone(entity: unknown): boolean;
}

/** GH-2651: the gear counts, read from the renderer's private state the way `entitySpeed` is (a perf tool may reach it). Throws if a
 *  field is gone, never a silent zero: the moving page then fails, and the witness prints "unavailable, the page failed: ..." and,
 *  on purpose, votes nothing (an instrument that cannot read is not a frozen gear path). A rename silences the vote with only that
 *  line, so read it after a renderer refactor. */
function readGearCounts(renderer: Renderer, speed: Float64Array, helpers: GearCountHelpers): MovingGearCounts {
  const r = renderer as unknown as {
    vehicleInstances?: { gearInstances: number; isEnabled: boolean };
    vehicleMeshEntities?: Map<number, { root: { visible: boolean } }>;
    runningGear?: { moved: Uint8Array };
  };
  if (r.vehicleInstances === undefined || r.vehicleMeshEntities === undefined || r.runningGear === undefined) {
    throw new Error('three-units: the renderer has no vehicleInstances, vehicleMeshEntities or runningGear, so no gear can be counted');
  }
  const out: MovingGearCounts = {
    instances: r.vehicleInstances.gearInstances,
    hullsMoved: 0,
    partsMoved: 0,
    hullsMoving: 0,
    partsMoving: 0,
    hullsOnClone: 0,
    hullsUndrawn: 0,
    instancing: r.vehicleInstances.isEnabled,
  };
  for (const [id, entity] of r.vehicleMeshEntities) {
    if (r.runningGear.moved[id] !== 1) continue;
    let parts = 0;
    for (const part of helpers.vehiclePartsOf(entity)) if (part.gear && part.baseVisible) parts++;
    if (parts === 0) continue;
    if (helpers.vehicleKeepsGearOnClone(entity)) {
      out.hullsOnClone++;
      continue;
    }
    if (!entity.root.visible) {
      out.hullsUndrawn++;
      continue;
    }
    out.hullsMoved++;
    out.partsMoved += parts;
    if (speed[id] > 0) {
      out.hullsMoving++;
      out.partsMoving += parts;
    }
  }
  return out;
}

/** The checkpoint the moving pass reads: the one the gate reads (`CENSUS_BUDGET.target`). */
export const MOVING_CENSUS_TARGET = 300;
/** Two sim seconds at 20 Hz. Measured in Node on this world (300 spawned, tick 135): after the orders only about 30 of 111 hulls are
 *  displaced a tick for the first 20 ticks, then about 100 from the 21st on and for 120 ticks after (a second of the hulls turning
 *  or waiting for their field); so the frames are drawn at tick 40 after the orders, well inside the steady 100. */
export const MOVING_SETTLE_TICKS = 40;
/** How far (tiles) along the map's short axis each hull is sent: past the settle ticks' reach, so it is still on its way. */
export const MOVING_ORDER_TILES = 20;

/** Pure: the tile a hull at (x, y) is sent to, `MOVING_ORDER_TILES` along y toward the edge it has more room to, clamped inside the
 *  map. Orders go to distinct, far goals so no crowd forms at one point and no hull arrives inside the settle ticks. */
export function movingGoalY(y: number, height: number): number {
  const down = height - 1 - y;
  const dest = down >= y ? y + MOVING_ORDER_TILES : y - MOVING_ORDER_TILES;
  return Math.min(height - 1.5, Math.max(1.5, dest));
}

/** Orders every living ground hull to move (through `sim.queueCommand`, a `move` Command each: the sim API every order here
 *  uses), runs `MOVING_SETTLE_TICKS`, then draws `CENSUS_FRAMES` frames. The sim is held still across the frames, as the parked
 *  census holds it, so `entitySpeed` (set per tick from the last tick's displacement) is what the frames drew. */
function measureMovingCensus(renderer: Renderer, sim: Sim, target: number, gearHelpers: GearCountHelpers): MovingCensusReport {
  const st = sim.state;
  const hulls: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    if (st.alive[i] !== 1) continue;
    const ut = sim.unitTypes[st.typeIdx[i]];
    if (!ut.isAir && ut.moveDomain === DOMAIN_VEHICLE) hulls.push(i);
  }
  for (const id of hulls) {
    const y = fx.toNumber(st.posY[id]);
    sim.queueCommand({ kind: 'move', ids: [id], x: st.posX[id], y: fx.from(movingGoalY(y, sim.height)) });
  }
  const beforeX = new Float64Array(hulls.length);
  const beforeY = new Float64Array(hulls.length);
  for (let i = 0; i < MOVING_SETTLE_TICKS; i++) {
    if (i === MOVING_SETTLE_TICKS - 1) {
      hulls.forEach((id, k) => {
        beforeX[k] = fx.toNumber(st.posX[id]);
        beforeY[k] = fx.toNumber(st.posY[id]);
      });
    }
    const events = sim.tick();
    renderer.snapshot();
    renderer.onEvents(events);
  }
  // The sim's own answer, apart from the renderer's: which hulls the LAST tick displaced (what `entitySpeed` reads).
  let hullsDisplaced = 0;
  hulls.forEach((id, k) => {
    if (st.alive[id] === 1 && (fx.toNumber(st.posX[id]) !== beforeX[k] || fx.toNumber(st.posY[id]) !== beforeY[k])) hullsDisplaced++;
  });
  const dtMs = 1000 / 60;
  for (let i = 0; i < 2; i++) renderer.frame(1, dtMs);
  const census = readCensus(renderer, CENSUS_FRAMES, dtMs);
  const speed = (renderer as unknown as { entitySpeed?: Float64Array }).entitySpeed;
  if (speed === undefined) throw new Error('three-units: the renderer has no entitySpeed, so no hull can be called moving');
  let hullsMoving = 0;
  let hullsLiving = 0;
  for (const id of hulls) {
    if (st.alive[id] !== 1) continue;
    hullsLiving++;
    if (speed[id] > 0) hullsMoving++;
  }
  const gear = readGearCounts(renderer, speed, gearHelpers);
  return {
    target,
    hullsOrdered: hulls.length,
    hullsMoving,
    hullsDisplaced,
    hullsLiving,
    livingAtMeasure: livingCount(sim),
    tickCount: sim.tickCount,
    ticksAfterOrder: MOVING_SETTLE_TICKS,
    census,
    gear,
  };
}

interface ComposerPassLike {
  enabled: boolean;
  render: (...args: unknown[]) => unknown;
}

/** The legacy chain's composer passes and their names (`PostChain`), or null on a renderer without one. */
function composerPassesOf(renderer: Renderer): { names: string[]; passes: ComposerPassLike[] } | null {
  const post = (renderer as unknown as { post?: { composer?: { passes?: ComposerPassLike[] }; passNames?: readonly string[] } | null }).post;
  const passes = post?.composer?.passes;
  if (!passes || !post?.passNames || post.passNames.length !== passes.length) return null;
  return { names: [...post.passNames], passes };
}

/** GH-2069: the per-pass breakdown (`PassBreakdown`). The sim is held still, as for every timed frame here. */
export function measurePasses(
  renderer: Renderer,
  rounds: number,
  frames: number,
  burn: { pass: string; ms: number } | null,
  dtMs: number
): PassBreakdown {
  const chain = composerPassesOf(renderer);
  const glr = glRendererOf(renderer);
  const gl = glr?.domElement.getContext('webgl2') ?? null;
  if (chain === null || glr === null || gl === null) throw new Error('three-units: the per-pass breakdown needs the legacy post chain');
  const { names, passes } = chain;
  if (names[0] !== 'RenderPass') throw new Error(`three-units: the chain does not start with RenderPass (${names.join('>')})`);
  const unburn: (() => void)[] = [];
  if (burn !== null) {
    const i = names.indexOf(burn.pass);
    if (i < 0) throw new Error(`three-units: --burn-pass ${burn.pass} is not in the chain (${names.join('>')})`);
    const p = passes[i] as ComposerPassLike;
    const own = Object.prototype.hasOwnProperty.call(p, 'render');
    const orig = p.render;
    p.render = function (this: unknown, ...a: unknown[]) {
      const end = performance.now() + burn.ms;
      while (performance.now() < end) {
        /* the falsification's busy-wait */
      }
      return orig.apply(this, a);
    };
    unburn.push(() => {
      if (own) p.render = orig;
      else delete (p as { render?: unknown }).render;
    });
  }
  // Arm `all`, then one arm per pass after RenderPass, then every one of them at once.
  const arms: { name: string; off: number[] }[] = [{ name: 'all', off: [] }];
  for (let i = 1; i < names.length; i++) arms.push({ name: `-${names[i]}`, off: [i] });
  arms.push({ name: '-post', off: names.map((_n, i) => i).slice(1) });
  const out: PassArm[] = arms.map((a) => ({ name: a.name, medians: [], calls: 0, held: true }));
  const was = passes.map((p) => p.enabled);
  const px = new Uint8Array(4);
  try {
    for (let round = 0; round < rounds; round++) {
      for (let k = 0; k < arms.length; k++) {
        const ai = (round + k) % arms.length;
        const arm = arms[ai] as { name: string; off: number[] };
        const rec = out[ai] as PassArm;
        for (const i of arm.off) (passes[i] as ComposerPassLike).enabled = false;
        for (let i = 0; i < 4; i++) renderer.frame(1, dtMs);
        if (round === 0) {
          glr.info.autoReset = false;
          glr.info.reset();
          renderer.frame(1, dtMs);
          rec.calls = glr.info.render.calls;
          glr.info.autoReset = true;
        }
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const w: number[] = new Array<number>(frames);
        for (let i = 0; i < frames; i++) {
          const t0 = performance.now();
          renderer.frame(1, dtMs);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          w[i] = performance.now() - t0;
        }
        w.sort((a, b) => a - b);
        rec.medians.push(w[Math.floor(frames / 2)] as number);
        if (arm.off.some((i) => (passes[i] as ComposerPassLike).enabled)) rec.held = false;
        passes.forEach((p, i) => {
          p.enabled = was[i] as boolean;
        });
      }
    }
  } finally {
    passes.forEach((p, i) => {
      p.enabled = was[i] as boolean;
    });
    for (const u of unburn) u();
  }
  return { passNames: names, rounds, frames, arms: out, burn };
}

export interface BackendReport {
  backend: 'three';
  quality: BenchQuality;
  canvas: CanvasConditions;
  /** The census of the loaded, EMPTY scene (no unit spawned, no tick): the control every checkpoint's census is read
   *  against, so the gate's per-unit figure is the units' own submissions, not the map's. */
  emptyCensus: DrawCensus;
  checkpoints: CheckpointReport[];
  /** GH-2295: present only on a `movingCensus` page. Report-only. */
  movingCensus?: MovingCensusReport;
}

/** Runs the full curve: one world, one renderer, one mesh load, `CHECKPOINTS.length` measured checkpoints, then dispose. Reusing
 *  one `Sim`/`Renderer` pair across all four checkpoints (rather than
 *  rebuilding at each N) means mesh loading -- the expensive part, by far
 *  -- happens exactly once rather than once per count, and it means unit count grows the way a real mission's
 *  does (reinforcement, not reset-and-replay). `capacity` is sized for the
 *  top checkpoint plus headroom for whatever combat attrition costs between
 *  checkpoints (`spawn` never reuses a dead slot, so a top-up after losses
 *  consumes fresh capacity).
 *
 *  GH-1411: the empty-scene census is drawn BEFORE the first spawn and ticks nothing, so the world every checkpoint
 *  reads is the same one the curves in docs/PERFORMANCE.md read. */
export async function runBackendCurve(
  makeRenderer: (sim: Sim, opts: RendererOptions) => Renderer,
  onProgress?: (msg: string) => void,
  bench: BenchOptions = {}
): Promise<BackendReport> {
  const backend = 'three' as const;
  const quality = bench.quality ?? 'high';
  const censusOnly = bench.censusOnly === true;
  const capacity = CHECKPOINTS[CHECKPOINTS.length - 1] + 150;
  const { sim, map, typeOf } = bench.map64 === true ? buildWorld(capacity, MAP_ID, scratchMap64(maps[MAP_ID])) : buildWorld(capacity);
  if (bench.map64 === true) refuseUnlessSpikeSize(map);
  const opts = buildRendererOptions(quality, bench.maxPixelRatio);
  const renderer = makeRenderer(sim, opts);
  renderer.setDecor(map.decor);
  renderer.setElevation(map.elevation);
  const host = createHost();
  onProgress?.(`[${backend}] init() quality=${quality}${censusOnly ? ' census-only' : ''}`);
  await renderer.init(host);
  renderer.useEmitters(vfxEmitters as EmitterSpec[], paletteColor);
  if (nameParticleTiers(renderer) !== PARTICLE_TIER_FIELDS.length) {
    onProgress?.(`[${backend}] note: not every particle tier was found to name (a renamed field); the census keys stay unnamed for it`);
  }

  onProgress?.(`[${backend}] loading meshes (roster + map structures)...`);
  await loadAllMeshes(renderer, map);

  const anchors = computeAnchors(map);
  const spawner = createSpawner(sim, typeOf, anchors.friendly, anchors.hostile);
  renderer.camera.x = (anchors.friendly[0] + anchors.hostile[0]) / 2;
  renderer.camera.y = (anchors.friendly[1] + anchors.hostile[1]) / 2;

  // GH-2004: every load above has landed; from here the page's presentation randomness is a seeded stream.
  const random = installSeededRandom(CENSUS_RANDOM_SEED);
  const tracer = bench.traceDrawStates === true ? installDrawStateTracer(renderer) : null;
  if (bench.traceDrawStates === true && tracer === null) onProgress?.(`[${backend}] note: no WebGLRenderer to trace draw states on`);
  try {
    const dtMs = 1000 / 60;
    renderer.snapshot();
    for (let i = 0; i < 2; i++) renderer.frame(1, dtMs);
    const emptyCensus = readCensus(renderer, CENSUS_FRAMES, dtMs);
    const canvas = readCanvas(renderer, host);

    const checkpoints: CheckpointReport[] = [];
    if (bench.movingCensus === true) {
      // GH-2295: the same world as the parked pages up to the 300 checkpoint (same spawns, same ticks), reached with ticks alone.
      if (!censusOnly) throw new Error('three-units: movingCensus needs censusOnly');
      // GH-2651: the parts table the renderer filled (the same module instance, so the same WeakMap), for the gear witness's count.
      const gearHelpers = (await import('../../../packages/render/src/three/units/vehicle-instances')) as unknown as GearCountHelpers;
      let moving: MovingCensusReport | undefined;
      for (const target of CHECKPOINTS) {
        random.reseed(CENSUS_RANDOM_SEED + target);
        spawnUpTo(sim, spawner, target);
        onProgress?.(`[${backend}] moving pass: settling at target=${target} living=${livingCount(sim)}...`);
        settleTicks(renderer, sim);
        if (target === MOVING_CENSUS_TARGET) {
          moving = measureMovingCensus(renderer, sim, target, gearHelpers);
          break;
        }
      }
      if (moving === undefined) throw new Error(`three-units: no checkpoint at ${MOVING_CENSUS_TARGET} for the moving pass`);
      tracer?.restore();
      (renderer as unknown as { dispose(): void }).dispose();
      host.remove();
      return { backend, quality, canvas, emptyCensus, checkpoints, movingCensus: moving };
    }
    for (const target of CHECKPOINTS) {
      random.reseed(CENSUS_RANDOM_SEED + target);
      spawnUpTo(sim, spawner, target);
      onProgress?.(`[${backend}] measuring at target=${target} living=${livingCount(sim)}...`);
      const breakdown = bench.passBreakdownAt === target ? { rounds: bench.passRounds ?? PASS_ROUNDS, burn: bench.burnPass ?? null } : null;
      const report = await measureCheckpoint(renderer, sim, target, censusOnly, bench.timedFrames, tracer, breakdown);
      checkpoints.push(report);
    }

    tracer?.restore();
    (renderer as unknown as { dispose(): void }).dispose();
    host.remove();

    return { backend, quality, canvas, emptyCensus, checkpoints };
  } finally {
    random.restore();
  }
}

/** Convenience entry point for the browser console: dynamically import this
 *  module from a page the app's own Vite dev server is serving (so
 *  `@lions/render/three`'s own transitive `three` import resolves through
 *  `packages/render/node_modules`), then:
 *
 *    const mod = await import('/@fs/<absolute path>/tools/src/perf/three-units.ts');
 *    const report = await mod.measureThreeMesh();
 *
 *  Kept as a named export rather than auto-run on import so a stray dynamic
 *  import (e.g. from a devtools autocomplete probe) cannot kick off a
 *  multi-minute mesh-loading run by accident.
 *
 *  The name is kept from when a billboard curve (`measureThree`) and a Pixi
 *  curve (`measurePixi`) stood beside it (WP-A3.3 deleted both). Their
 *  numbers, and the finding that Pixi's render/tick cost was strongly
 *  load-sensitive where three's was not, stay in `docs/PERFORMANCE.md`. */
export async function measureThreeMesh(onProgress?: (msg: string) => void, bench: BenchOptions = {}): Promise<BackendReport> {
  const { ThreeRenderer } = await import('../../../packages/render/src/three/ThreeRenderer');
  return runBackendCurve((sim, opts) => new ThreeRenderer(sim, opts), onProgress, bench);
}

// ============================================================================
// Skinned-mesh infantry -- f-scaling-report.md, "can skinned mesh infantry
// reach the GDD's 300-unit target". `three.js SkinnedMesh does not instance`
// (InstancedMesh and skinning do not compose), so this is a SEPARATE cost
// shape from `runBackendCurve` above -- N independent draw calls, N
// AnimationMixers, N bone-matrix computations -- rather than the flat,
// shared-template mesh cost that function measures. Reuses this file's own
// `summarize`/`SampleStats`/`createHost` rather than a second
// timing utility, per the task's "do not write a second harness" instruction.
//
// STAND-IN, stated plainly: no Phase F team GLB exists yet (`art/meshes/` is
// unpopulated -- the export side owns it and has not run). This loads the
// ONE real skinned artefact that exists, R0's throwaway spike
// (`art/spike/inf_squad_rigged.glb`, commit `0d6eab2`): one unarmed KDF
// figure, 13 bones, 4230 vertices, clips `idle`/`move`, and -- confirmed by
// reading the file's own glTF JSON, not assumed -- 56 meshes (one per
// `kit.figure()` part) each carrying a real `extras.rl_role` spanning 6
// distinct roles (`uniform`, `webbing`, `boot`, `face`, `skin_shadow`,
// `metal`). That 56-mesh shape is exactly R0's finding #1 -- the thing Phase
// F's contract commits to fixing by merging parts sharing a role into one
// mesh -- so `loadRoleMergedTemplate` below performs that merge itself, at
// load time, out of R0's real geometry (`BufferGeometryUtils.mergeGeometries`
// grouped by the real `rl_role` tags; every mesh-node in the spike carries an
// identity local transform -- checked against the raw glTF JSON, not
// assumed -- so concatenating POSITION/NORMAL/JOINTS_0/WEIGHTS_0 needs no
// per-part matrix bake first). What this stand-in does NOT do: merge ACROSS
// multiple figures in one team the way the pinned contract's `f0_`/`f1_`
// bone-name prefixing describes (`2026-08-28-mesh-unit-contract.md`) --
// R0 built exactly one figure, so there is only one to merge. Multiplying
// this figure's real per-instance cost by a team's figure count (`teams.py`)
// is therefore a CONSERVATIVE stand-in for a team: draw calls scale with
// figure count here where the real contract would merge same-role parts
// across figures too and use fewer, larger meshes for the same vertex/bone
// total -- so every draw-call number this produces is an upper bound on
// what Phase F ships, never an underestimate.
//
// No weapon geometry (R0's own "what R0 did NOT establish"), so vertex/tri
// counts are a lower bound; bone/skin cost is unaffected by that omission
// (a rigidly-bound rifle would add one more role-mesh and negligible bones).
//
// Imports below reach `three` and its addons via a RELATIVE PATH into
// `packages/render`'s own `node_modules`, not the bare `three`/`three/addons`
// specifiers `skinned-toon.ts` uses. Bare specifiers resolve relative to the
// IMPORTING FILE's own location -- Vite's dev-server resolution walks up
// from wherever the module actually lives, exactly like Node's algorithm --
// and this file lives under `tools/`, which (like this file's own top
// comment already says about `@lions/render`) declares no dependency on
// `three` at all. `packages/render/package.json` does, so its
// `node_modules/three` is the one real, already-installed copy this repo
// has; reaching it by relative path costs three extra `../` segments and
// buys a working import with no new `package.json` dependency anywhere.
// Confirmed necessary, not assumed: the bare-specifier version of this
// section failed to even load, with Vite's own error naming exactly this --
// `Failed to resolve import "three/addons/utils/BufferGeometryUtils.js" from
// ".../tools/src/perf/three-units.ts"` -- before the relative-path fix.
//
// The same reasoning applies to TYPES: `@types/three` is not reachable from
// `tools/` either (checked -- it is not hoisted to the workspace root), so
// this section does not import three.js's own type declarations at all.
// The interfaces below describe only the subset of the real runtime API
// actually called below, checked structurally against real objects by every
// number this section produces -- a mismatch here is a crash, not a silent
// wrong measurement.
// ============================================================================

const THREE_CORE_PATH = '../../../packages/render/node_modules/three/build/three.module.js';
const THREE_GLTF_LOADER_PATH =
  '../../../packages/render/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
const THREE_BUFFER_GEOMETRY_UTILS_PATH =
  '../../../packages/render/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';
const THREE_SKELETON_UTILS_PATH =
  '../../../packages/render/node_modules/three/examples/jsm/utils/SkeletonUtils.js';

const SPIKE_GLB_PATH = 'art/spike/inf_squad_rigged.glb';

/** Figures, not units -- see `FRIENDLY_ROSTER`/`HOSTILE_ROSTER` above for the
 *  distinction the report converts through. Checkpoints bracket rather than
 *  equal the GDD's 300-unit target because "units" and "figures" are not the
 *  same count once infantry teams field 2-3 figures per sim entity: 300 is
 *  close to this harness's OWN measured figure count at 300 units (roughly
 *  half the roster is an infantry team, averaging ~2.2 figures/team -- see
 *  the report for the exact roster-weighted arithmetic), 900 is the "every
 *  one of 300 units is a 3-man squad" upper bound, and 1350 goes past that to
 *  find where the curve actually bends rather than stopping exactly at the
 *  number this task happens to ask about. */
const FIGURE_CHECKPOINTS: readonly number[] = [100, 300, 600, 900, 1350];
const SKIN_WARMUP_FRAMES = 10;
// 90 (1.5s at 60fps), shorter than the backend curve's 180: N independent
// draw calls and N mixer updates per frame is far more GC/driver-noise-prone
// than one instanced draw call, and this measures FOUR isolated phases per
// checkpoint rather than one, so the manual-run wall-clock budget is shared
// five ways instead of one.
const SKIN_TIMED_FRAMES = 90;

// --- minimal structural types for the three.js subset this section touches ---

interface Object3DLike {
  name: string;
  position: { set(x: number, y: number, z: number): void };
  add(child: Object3DLike): unknown;
  traverse(fn: (o: Object3DLike) => void): void;
  userData: Record<string, unknown>;
  isMesh?: true;
  isSkinnedMesh?: true;
  isBone?: true;
}

interface SkeletonLike {
  bones: { length: number };
  update(): void;
}

interface MeshLike extends Object3DLike {
  geometry: { attributes: { position: { count: number } } };
  material: unknown;
  frustumCulled: boolean;
  skeleton: SkeletonLike;
  bindMatrix: unknown;
  bind(skeleton: SkeletonLike, bindMatrix: unknown): void;
}

interface SceneLike extends Object3DLike {
  matrixWorldAutoUpdate: boolean;
  updateMatrixWorld(force: boolean): void;
}

interface AnimationClipLike {
  name: string;
  duration: number;
}

interface AnimationActionLike {
  play(): AnimationActionLike;
}

interface AnimationMixerLike {
  update(dt: number): void;
  clipAction(clip: AnimationClipLike): AnimationActionLike;
}

interface RendererInfoLike {
  render: { calls: number; triangles: number };
  memory: { textures: number };
  programs?: unknown[];
}

interface WebGLRendererLike {
  setPixelRatio(r: number): void;
  setSize(w: number, h: number, updateStyle?: boolean): void;
  domElement: HTMLCanvasElement;
  render(scene: SceneLike, camera: unknown): void;
  info: RendererInfoLike;
  dispose(): void;
}

interface ThreeModuleLike {
  Group: new () => SceneLike;
  Scene: new () => SceneLike;
  AmbientLight: new (color: number, intensity: number) => Object3DLike;
  OrthographicCamera: new (
    left: number,
    right: number,
    top: number,
    bottom: number,
    near: number,
    far: number
  ) => { position: { set(x: number, y: number, z: number): void }; lookAt(x: number, y: number, z: number): void };
  WebGLRenderer: new (opts: { antialias: boolean; powerPreference: string }) => WebGLRendererLike;
  AnimationMixer: new (root: Object3DLike) => AnimationMixerLike;
  SkinnedMesh: new (geometry: unknown, material: unknown) => MeshLike;
  MeshBasicMaterial: new () => unknown;
  Color: new () => ColorLike;
  Vector3: new (x: number, y: number, z: number) => { normalize(): unknown };
  ShaderMaterial: new (params: {
    uniforms: Record<string, { value: unknown }>;
    vertexShader: string;
    fragmentShader: string;
  }) => unknown;
}

interface ColorLike {
  setStyle(hex: string): ColorLike;
  clone(): ColorLike;
}

interface GLTFLoaderLike {
  loadAsync(url: string): Promise<{ scene: SceneLike; animations: AnimationClipLike[] }>;
}

/** Recovers the repo's absolute filesystem root from this module's OWN dev
 *  URL. Works because this file, per its own top comment, is only ever
 *  reached in the browser via Vite's `/@fs/<absolute path>` dev endpoint --
 *  so `import.meta.url` in that context already IS this file's absolute
 *  path with an origin prefix, and trimming this file's own known suffix
 *  recovers the root without hard-coding a machine-specific path (which
 *  would silently break on every checkout but this one). */
function repoRootFromModuleUrl(): string {
  const url = new URL(import.meta.url);
  const marker = '/@fs';
  const suffix = '/tools/src/perf/three-units.ts';
  if (!url.pathname.startsWith(marker)) {
    throw new Error(
      `measureSkinnedInfantry: expected a Vite /@fs/ dev import, got path ${url.pathname}. ` +
        'Load this module the way this file\'s own top comment documents.'
    );
  }
  const abs = url.pathname.slice(marker.length);
  if (!abs.endsWith(suffix)) {
    throw new Error(`measureSkinnedInfantry: unexpected module path ${abs}`);
  }
  return abs.slice(0, -suffix.length);
}

interface RoleMergedTemplate {
  /** Never added to the live scene -- cloned per instance via
   *  `SkeletonUtils.clone`, the same pattern `rig-scene.ts` uses for exactly
   *  this "one skinned rig, many independent instances" shape. */
  root: SceneLike;
  meshesPerFigure: number;
  bonesPerFigure: number;
  verticesPerFigure: number;
  roles: readonly string[];
}

/** Loads R0's spike GLB and merges its 56 per-part meshes into one
 *  `THREE.SkinnedMesh` per `rl_role`, out of the file's own real geometry --
 *  see this section's top comment for why that is a faithful (if
 *  single-figure) stand-in for Phase F's contracted merge. */
async function loadRoleMergedTemplate(THREE: ThreeModuleLike, glbUrl: string): Promise<RoleMergedTemplate> {
  const { GLTFLoader } = (await import(/* @vite-ignore */ THREE_GLTF_LOADER_PATH)) as {
    GLTFLoader: new () => GLTFLoaderLike;
  };
  const { mergeGeometries } = (await import(/* @vite-ignore */ THREE_BUFFER_GEOMETRY_UTILS_PATH)) as {
    mergeGeometries: (geometries: unknown[], useGroups: boolean) => unknown | null;
  };

  const gltf = await new GLTFLoader().loadAsync(glbUrl);

  const partsByRole = new Map<string, MeshLike[]>();
  let sharedSkeleton: SkeletonLike | null = null;
  let verticesPerFigure = 0;
  gltf.scene.traverse((o) => {
    const mesh = o as MeshLike;
    if (!mesh.isMesh) return;
    if (!mesh.isSkinnedMesh) {
      throw new Error(`measureSkinnedInfantry: ${mesh.name} is not skinned -- spike GLB changed shape`);
    }
    const role = mesh.userData.rl_role as string | undefined;
    if (!role) throw new Error(`measureSkinnedInfantry: mesh ${mesh.name} carries no rl_role`);
    if (!partsByRole.has(role)) partsByRole.set(role, []);
    partsByRole.get(role)!.push(mesh);
    verticesPerFigure += mesh.geometry.attributes.position.count;
    sharedSkeleton ??= mesh.skeleton;
  });
  if (!sharedSkeleton) throw new Error('measureSkinnedInfantry: no skinned mesh found in spike GLB');
  // Aliased to a fresh `const` rather than read narrowed straight off
  // `sharedSkeleton`: it was reassigned inside the `traverse` closure above,
  // and TS does not carry a callback's narrowing back out to the enclosing
  // scope, so a re-alias is what actually fixes the type here (the guard
  // above is still load-bearing at RUNTIME -- it is what confirms one was
  // found -- it just is not what TS uses to type the next line).
  const skeleton: SkeletonLike = sharedSkeleton;
  const bonesPerFigure = skeleton.bones.length;

  // The bone hierarchy's root -- the one child of the loaded scene's "rig"
  // node that is itself a Bone, per the spike's own layout (56 mesh-part
  // siblings plus one root bone under `rig`; checked against the raw glTF
  // JSON, not assumed). Reused directly (not cloned) as this template's own
  // skeleton root: this template is never rendered itself, only cloned.
  let boneRoot: Object3DLike | null = null;
  gltf.scene.traverse((o) => {
    if (boneRoot) return;
    if (o.isBone) boneRoot = o;
  });
  if (!boneRoot) throw new Error('measureSkinnedInfantry: no Bone found in spike GLB');

  const root = new THREE.Group();
  root.name = 'inf_squad_role_merged_template';
  root.add(boneRoot);

  const roles = [...partsByRole.keys()].sort();
  for (const role of roles) {
    const parts = partsByRole.get(role)!;
    const geometries = parts.map((m) => m.geometry);
    const merged = mergeGeometries(geometries, false);
    if (!merged) throw new Error(`measureSkinnedInfantry: mergeGeometries failed for role ${role}`);
    const mesh = new THREE.SkinnedMesh(merged, new THREE.MeshBasicMaterial());
    mesh.name = role;
    mesh.bind(skeleton, parts[0].bindMatrix);
    root.add(mesh);
  }

  return { root, meshesPerFigure: roles.length, bonesPerFigure, verticesPerFigure, roles };
}

export interface SkinnedCheckpoint {
  figures: number;
  /** `renderer.info.render.calls` after a real, warmed-up frame -- MEASURED,
   *  not `figures * meshesPerFigure` arithmetic, though the two should (and
   *  do, per the report) agree. */
  drawCalls: number;
  triangles: number;
  /** `renderer.info.memory.textures` -- every unique `Skeleton` owns one
   *  `DataTexture` bone texture, and nothing else in this scene creates a
   *  texture, so this is a direct count of bone-texture uploads. */
  boneTextures: number;
  programs: number;
  /** N x `AnimationMixer#update(dt)`, isolated -- no renderer call in the
   *  timed loop. */
  mixerUpdate: SampleStats;
  /** `scene.updateMatrixWorld(true)`, isolated by setting
   *  `matrixWorldAutoUpdate = false` and calling it by hand -- the local ->
   *  world matrix propagation down every bone's hierarchy, which is the part
   *  of "bone matrix computation" actually dominated by 4x4 multiplies. */
  matrixWorldPropagate: SampleStats;
  /** N x `Skeleton#update()`, isolated -- the offset-matrix multiply against
   *  each bone's inverse bind matrix, flattened into the skeleton's
   *  `Float32Array` and marking its bone texture dirty. A second, smaller
   *  matrix pass distinct from `matrixWorldPropagate` above. */
  skeletonUpdate: SampleStats;
  /** `renderer.render(scene, camera)`, real end to end: frustum test (though
   *  every mesh here sets `frustumCulled = false`, matching this repo's own
   *  flat-baseline convention -- see `phase-b3-outcome.md`'s `isVisible()`
   *  note), the internal (deduplicated-per-frame) `skeleton.update()` call,
   *  and actual GL draw submission + bone-texture upload. Mixer update is
   *  NOT included -- in real per-frame use it is a separate call before
   *  `render()`, exactly as `measureCheckpoint` above times tick and render
   *  as two non-overlapping phases. */
  fullRender: SampleStats;
}

export interface SkinnedInfantryReport {
  glb: string;
  meshesPerFigure: number;
  bonesPerFigure: number;
  verticesPerFigure: number;
  roles: readonly string[];
  checkpoints: SkinnedCheckpoint[];
}

interface SkinnedInstance {
  mixer: AnimationMixerLike;
  skeleton: SkeletonLike;
}

/** A byte-for-byte copy of R0's `toonRampSkinnedMaterial`
 *  (`packages/render/src/three/spike/skinned-toon.ts`, commit `0d6eab2`) --
 *  same quantization, same skinning chunks, same uniform shape -- inlined
 *  HERE rather than imported, because a concurrent Phase F implementation
 *  stream deleted the original mid-investigation (`git status` showed
 *  `packages/render/src/three/spike/skinned-toon.ts` as `D` while this file
 *  was being written -- this worktree is shared, per this repo's own
 *  concurrent-session note). Depending on a file another in-flight session
 *  can delete out from under a "read-only outside tools/src/perf" harness
 *  would make this section's numbers non-reproducible on the next run for a
 *  reason that has nothing to do with scale. `RAMP_MAX` is copied too
 *  (`palette-material.ts`'s own constant) rather than imported, for the same
 *  reason. */
const RAMP_MAX = 8;

function toonRampSkinnedMaterialInline(THREE: ThreeModuleLike, rampHexes: readonly string[]): unknown {
  if (rampHexes.length === 0 || rampHexes.length > RAMP_MAX) {
    throw new Error(`toonRampSkinnedMaterialInline: ramp must have 1-${RAMP_MAX} colours`);
  }
  const padded = rampHexes.map((hex) => new THREE.Color().setStyle(hex));
  const last = padded[padded.length - 1];
  while (padded.length < RAMP_MAX) padded.push(last.clone());

  return new THREE.ShaderMaterial({
    uniforms: {
      uRamp: { value: padded },
      uSteps: { value: rampHexes.length },
      uLightDir: { value: new THREE.Vector3(0.5, 1, 0.3).normalize() },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 vNormal;
      void main() {
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>
        vNormal = normalize( transformedNormal );
        #include <begin_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uRamp[${RAMP_MAX}];
      uniform int uSteps;
      uniform vec3 uLightDir;
      varying vec3 vNormal;
      void main() {
        float nl = max(dot(normalize(vNormal), normalize(uLightDir)), 0.0);
        int band = int(floor((1.0 - nl) * float(uSteps)));
        band = min(band, uSteps - 1);
        vec3 outColor = uRamp[0];
        for (int i = 0; i < ${RAMP_MAX}; i++) {
          if (i == band) { outColor = uRamp[i]; }
        }
        gl_FragColor = vec4(outColor, 1.0);
      }
    `,
  });
}

/** Placeholder materials, one per role, SHARED across every clone of that
 *  role -- matching the pinned contract's "each role already wants its own
 *  material" and, more importantly, matching how Phase F will actually ship
 *  it: one `Material` per role per team TYPE, not one per living unit. 1350
 *  independent `ShaderMaterial` instances (one per figure per role) would
 *  measure a program-churn cost no real build produces. Colours are
 *  deliberately plain grays, not the real toon ramp -- R0 already answered
 *  whether the palette survives skinning (`2026-08-28-phase-r0-verdict.md`,
 *  Q1); this section answers a scale question and must not re-litigate a
 *  closed one. Uses the SHIPPED skinning vertex chunks
 *  (`skinbase_vertex`/`skinnormal_vertex`/`skinning_vertex`), so the
 *  fragment/vertex cost measured here is the real shape, not a cheaper
 *  stand-in shader. */
function buildRoleMaterials(THREE: ThreeModuleLike, roles: readonly string[]): Map<string, unknown> {
  const GRAY_RAMP = ['#9a9a9a', '#7a7a7a', '#5a5a5a', '#3a3a3a'];
  const materials = new Map<string, unknown>();
  for (const role of roles) materials.set(role, toonRampSkinnedMaterialInline(THREE, GRAY_RAMP));
  return materials;
}

/** Task B(f-scaling): can skinned-mesh infantry reach the GDD's 300-unit
 *  target? Answers the draw-call and CPU-cost halves of that question by
 *  actually instancing N independent, role-merged, skinned, animated
 *  figures in a real `THREE.WebGLRenderer` (headless Chrome over CDP in
 *  practice, but nothing here is headless-specific) and timing four
 *  isolated phases per checkpoint. See this section's top comment for what
 *  the GLB stands in for and why the draw-call count it reports is an upper
 *  bound, never an underestimate, on what Phase F ships. */
export async function measureSkinnedInfantry(
  onProgress?: (msg: string) => void
): Promise<SkinnedInfantryReport> {
  const THREE = (await import(/* @vite-ignore */ THREE_CORE_PATH)) as unknown as ThreeModuleLike;
  const { clone: cloneSkinned } = (await import(/* @vite-ignore */ THREE_SKELETON_UTILS_PATH)) as {
    clone: (source: SceneLike) => SceneLike;
  };

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  const host = createHost();
  renderer.setSize(host.clientWidth, host.clientHeight, false);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1));
  const camera = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 1000);
  camera.position.set(0, 80, 0);
  camera.lookAt(0, 0, 0);

  const glbUrl = `/@fs${repoRootFromModuleUrl()}${SPIKE_GLB_PATH.startsWith('/') ? '' : '/'}${SPIKE_GLB_PATH}`;
  onProgress?.(`[skinned] loading + role-merging ${glbUrl}...`);
  const template = await loadRoleMergedTemplate(THREE, glbUrl);
  onProgress?.(
    `[skinned] template: ${template.meshesPerFigure} meshes/figure (roles: ${template.roles.join(', ')}), ` +
      `${template.bonesPerFigure} bones/figure, ${template.verticesPerFigure} vertices/figure`
  );

  const materials = buildRoleMaterials(THREE, template.roles);

  // The clip lives on the ORIGINAL (unmerged) scene's animations array --
  // merging geometry does not touch `gltf.animations` -- so it is fetched
  // once more here rather than threaded through `loadRoleMergedTemplate`'s
  // return type for one array. Costs one extra parse of an already-cached
  // 258 KB file, not one extra network fetch.
  const { GLTFLoader } = (await import(/* @vite-ignore */ THREE_GLTF_LOADER_PATH)) as {
    GLTFLoader: new () => GLTFLoaderLike;
  };
  const gltfForClip = await new GLTFLoader().loadAsync(glbUrl);
  const foundMoveClip = gltfForClip.animations.find((c) => c.name === 'move');
  if (!foundMoveClip) throw new Error('measureSkinnedInfantry: spike GLB has no "move" clip');
  // Aliased for the same reason `sharedSkeleton` above is: `addFigures`
  // below is a closure declared after this guard, and TS does not carry the
  // guard's narrowing into it.
  const moveClip: AnimationClipLike = foundMoveClip;

  const instances: SkinnedInstance[] = [];
  const GRID_SPACING = 2.2;
  const maxCheckpoint = FIGURE_CHECKPOINTS[FIGURE_CHECKPOINTS.length - 1];
  const cols = Math.ceil(Math.sqrt(maxCheckpoint));

  function addFigures(count: number): void {
    const startIdx = instances.length;
    for (let i = 0; i < count; i++) {
      const idx = startIdx + i;
      const clone = cloneSkinned(template.root);
      const gx = idx % cols;
      const gz = Math.floor(idx / cols);
      clone.position.set((gx - cols / 2) * GRID_SPACING, 0, (gz - cols / 2) * GRID_SPACING);

      // REAL FINDING, not a stand-in artefact: `SkeletonUtils.clone` clones a
      // `Skeleton` PER `SkinnedMesh` it visits, even when every mesh in the
      // source shared exactly one. All 6 role-meshes here originate from one
      // shared skeleton (`loadRoleMergedTemplate`'s `mesh.bind(skeleton, ...)`
      // call, same skeleton object for every role), but a naive
      // `SkeletonUtils.clone()` call produces SIX independent bone-identical
      // `Skeleton` instances per figure, not one -- confirmed by measurement,
      // not inferred: `renderer.info.memory.textures` read 600 at 100 figures
      // (6/figure) before this re-bind existed. Each owns its own bone
      // texture and its own `Skeleton#update()` call every frame Three
      // dedupes by SKELETON OBJECT IDENTITY (`WebGLObjects.js`), not by bone
      // content, so the naive path pays 6x the real skinning/bone-texture
      // cost. This re-share is exactly the fix a real runtime needs: bind
      // every role-mesh in a clone back to ONE of its own six (bone-content-
      // identical) skeletons before use. `f-scaling-report.md` reports BOTH
      // numbers -- the naive 6x and this corrected 1x -- because the naive
      // one is a real trap the next implementer can fall into by calling
      // `SkeletonUtils.clone` the obvious way.
      let skeleton: SkeletonLike | undefined;
      const meshes: MeshLike[] = [];
      clone.traverse((o) => {
        const m = o as MeshLike;
        if (!m.isMesh) return;
        m.frustumCulled = false;
        m.material = materials.get(m.name) ?? m.material;
        if (m.isSkinnedMesh) {
          skeleton ??= m.skeleton;
          meshes.push(m);
        }
      });
      if (!skeleton) throw new Error('measureSkinnedInfantry: clone produced no skeleton');
      for (const m of meshes) {
        if (m.skeleton !== skeleton) m.bind(skeleton, m.bindMatrix);
      }
      scene.add(clone);
      const mixer = new THREE.AnimationMixer(clone);
      const action = mixer.clipAction(moveClip);
      action.play();
      // Deterministic per-instance phase stagger (not random) so bone poses
      // actually differ instance to instance, the same reason this file's
      // own `computeAnchors` avoids a coincidental starting state.
      mixer.update((idx * 0.137) % moveClip.duration);
      instances.push({ mixer, skeleton });
    }
  }

  const dt = 1 / 60;
  const checkpoints: SkinnedCheckpoint[] = [];

  for (const target of FIGURE_CHECKPOINTS) {
    const toAdd = target - instances.length;
    onProgress?.(`[skinned] growing to ${target} figures (+${toAdd})...`);
    addFigures(toAdd);

    for (let w = 0; w < SKIN_WARMUP_FRAMES; w++) {
      for (const inst of instances) inst.mixer.update(dt);
      renderer.render(scene, camera);
    }

    // 1) AnimationMixer#update alone.
    const mixerSamples: number[] = new Array<number>(SKIN_TIMED_FRAMES);
    for (let i = 0; i < SKIN_TIMED_FRAMES; i++) {
      const t0 = performance.now();
      for (const inst of instances) inst.mixer.update(dt);
      mixerSamples[i] = performance.now() - t0;
    }

    // 2) scene.updateMatrixWorld(true) alone -- bones keep moving between
    // samples (mixer update outside the timed span) so this measures real,
    // changing work rather than a cached no-op.
    scene.matrixWorldAutoUpdate = false;
    const mwSamples: number[] = new Array<number>(SKIN_TIMED_FRAMES);
    for (let i = 0; i < SKIN_TIMED_FRAMES; i++) {
      for (const inst of instances) inst.mixer.update(dt);
      const t0 = performance.now();
      scene.updateMatrixWorld(true);
      mwSamples[i] = performance.now() - t0;
    }

    // 3) Skeleton#update alone (offset-matrix + flatten), matrixWorld fresh
    // from the same per-sample pattern.
    const skelSamples: number[] = new Array<number>(SKIN_TIMED_FRAMES);
    for (let i = 0; i < SKIN_TIMED_FRAMES; i++) {
      for (const inst of instances) inst.mixer.update(dt);
      scene.updateMatrixWorld(true);
      const t0 = performance.now();
      for (const inst of instances) inst.skeleton.update();
      skelSamples[i] = performance.now() - t0;
    }
    scene.matrixWorldAutoUpdate = true;

    // 4) Full render, real end to end.
    for (let w = 0; w < SKIN_WARMUP_FRAMES; w++) {
      for (const inst of instances) inst.mixer.update(dt);
      renderer.render(scene, camera);
    }
    const renderSamples: number[] = new Array<number>(SKIN_TIMED_FRAMES);
    for (let i = 0; i < SKIN_TIMED_FRAMES; i++) {
      for (const inst of instances) inst.mixer.update(dt);
      const t0 = performance.now();
      renderer.render(scene, camera);
      renderSamples[i] = performance.now() - t0;
    }

    checkpoints.push({
      figures: instances.length,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      boneTextures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length ?? -1,
      mixerUpdate: summarize(mixerSamples),
      matrixWorldPropagate: summarize(mwSamples),
      skeletonUpdate: summarize(skelSamples),
      fullRender: summarize(renderSamples),
    });
    onProgress?.(
      `[skinned] ${instances.length} figures: drawCalls=${renderer.info.render.calls} ` +
        `tris=${renderer.info.render.triangles} textures=${renderer.info.memory.textures}`
    );
  }

  renderer.dispose();
  host.remove();

  return {
    glb: SPIKE_GLB_PATH,
    meshesPerFigure: template.meshesPerFigure,
    bonesPerFigure: template.bonesPerFigure,
    verticesPerFigure: template.verticesPerFigure,
    roles: template.roles,
    checkpoints,
  };
}

// ============================================================================
// Entry point selection
// ============================================================================

// True only when THIS FILE is the direct `tsx` entry point (`process.argv[1]`
// names it), not merely when something under Node happens to import it for
// its pure functions -- a cross-check script that imports `buildWorld`/
// `spawnUpTo`/`measureTicks` directly (as this file's own doc comment
// invites) would otherwise trigger a second, uncontrolled CLI run as an
// import side effect, sharing the process with whatever the importer does
// next and producing exactly the contaminated, GC-noisy timings that side
// effect caused the first time this was tried. The browser has no `process`
// global at all, so this stays false there unconditionally regardless --
// nothing above runs `new THREE.WebGLRenderer(...)` (or even imports the
// module that would) unless `measureThreeMesh`/`measureSkinnedInfantry` is
// explicitly called, which only the browser console path above does.
//
// The entry test is tools/is-main.mjs's (GH-2576): a hand-built `file://${argv[1]}` never matched under a space, a
// hash or a symlinked folder, and the CLI exited 0 having measured nothing. It is loaded by a dynamic import that
// only Node ever runs, so the browser never fetches it (it reads node:fs).
const underNode =
  typeof process !== 'undefined' &&
  typeof process.versions?.node === 'string' &&
  Array.isArray(process.argv);

if (underNode) {
  void import('../../is-main.mjs').then(({ isMain }) => {
    if (!isMain(import.meta.url, process.argv[1])) return;
    runNodeCli().catch((err: unknown) => {
      console.error(err);
      process.exitCode = 1;
    });
  });
}
