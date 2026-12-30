// GH-2766 (GH-161, bigger maps): a report-only spike. What does a 64x64 map cost the sim against today's 48x48, at the
// GDD's 300-unit target? Tick time and flow-field pool use, in Node, on the same world the perf curves use
// (`three-units.ts`'s roster, spawner, anchors and seed on `MAP_ID`), against a throwaway 64x64 map built from that same
// map by mirror extension (`map64-spike-map.ts`; never written to data/maps/). The renderer's half, the draw-call census,
// is `backend-curve-gate.ts --only=census --map64`.
//
// Three scenes, each on FRESH worlds (one per --runs) built to --target units, with the map's own tunnels registered as
// `sim-scaling.ts` does:
//   parked   -- no orders: the two forces fight where they spawned. The steady tick.
//   converge -- every living ground unit ordered to one point (`sim-scaling.ts`'s GH-421 scene): one field per domain.
//   group    -- each side's living ground units given ONE plain group move (no `exact`, no formation: a box-select and
//               a right-click), KDF to 80% of the map's width and Sarim to 20%, both at mid height. The order's slots
//               give every unit a goal tile of its own (`formation.ts`), so it asks for about a field a unit: the case a
//               player meets.
//   scatter  -- every living ground unit ordered to a goal of its own, spread evenly over the map's open tiles: exactly
//               one field per unit, the flow-field pool's upper bound for an order tick.
// The last two are where a field's O(width x height) build shows.
// Each scene times the tick after a --warmup, splits out the ORDER tick (the first tick after the commands, where
// `applyCommands` builds the fields), counts and times `FlowField.compute`, and reads `sim.flowFieldCount` (the pool,
// which never shrinks) at the end. A field holds 5 bytes a tile (`dirs` Uint8 + `cost` Int32), so the pool's memory is
// fields x width x height x 5.
//
// The script REFUSES to report (exit 1, nothing printed after the conditions) if the scratch world is not 64x64
// (`refuseUnlessSpikeSize`, GH-2766's red-first acceptance).
//
// Usage (from tools/):
//   npx tsx src/perf/map64-spike.ts [--target=300] [--runs=3] [--ticks=100] [--warmup=5] [--side=64]
//
// GH-3348: `--side=<n>` (49 to 128, default 64) measures the same scenes on the base folded out to n x n, for the plan to
// draw every map at 124x124: `--side=96`, `--side=124`, `--side=128`. The refusal then holds the side that was asked for.
//
// The output opens with the capture-conditions block (GH-1411). Quote it with any figure.

import { FlowField, fx, type Sim, type TunnelRouteJson } from '@lions/sim';
import type { MapJson, ParsedMap } from '@lions/data';
import { maps } from '@lions/data/content';
import { MAP_ID, buildWorld, computeAnchors, createSpawner, livingCount, spawnUpTo, summarize, type SampleStats } from './three-units';
import { orderConverge } from './sim-scaling';
import { MAX_SIDE, SPIKE_SIZE, refuseUnlessBaseline, refuseUnlessSide, scratchMap64 } from './map64-spike-map';
import { NODE_ENV, conditionsBlock, formatLoad, readConditions } from './capture-conditions';
import { isMain } from '../../is-main.mjs';

export const SCENES = ['parked', 'converge', 'group', 'scatter'] as const;
export type Scene = (typeof SCENES)[number];

/** Bytes a flow field holds per tile: `dirs` (Uint8Array) and `cost` (Int32Array), `packages/sim/src/flowfield.ts`. */
export const FIELD_BYTES_PER_TILE = 5;

export interface SpikeArgs {
  target: number;
  runs: number;
  ticks: number;
  warmup: number;
  /** The scratch map's side (GH-3348). Absent means the spike's own 64. */
  side?: number;
}

export function parseArgs(argv: readonly string[]): SpikeArgs {
  const flags = new Map(
    argv
      .filter((a) => a.startsWith('--'))
      .map((a) => {
        const [k, v] = a.slice(2).split('=');
        return [k, v ?? 'true'] as const;
      })
  );
  const known = new Set(['target', 'runs', 'ticks', 'warmup', 'side']);
  for (const k of flags.keys()) if (!known.has(k)) throw new Error(`map64-spike: unknown flag --${k} (known: ${[...known].map((n) => `--${n}`).join(', ')})`);
  const int = (name: string, fallback: number, min: number): number => {
    const raw = flags.get(name);
    const n = raw === undefined ? fallback : Number(raw);
    if (!Number.isInteger(n) || n < min) throw new Error(`map64-spike: --${name}="${raw}" must be an integer >= ${min}`);
    return n;
  };
  const side = int('side', SPIKE_SIZE, 49);
  if (side > MAX_SIDE) throw new Error(`map64-spike: --side="${side}" must be at most ${MAX_SIDE} (the map schema's largest side)`);
  return { target: int('target', 300, 2), runs: int('runs', 3, 1), ticks: int('ticks', 100, 1), warmup: int('warmup', 5, 0), side };
}

/** Every living ground unit (air excluded), each ordered to an open tile of its own. Goals are spread evenly over the
 *  map's open tiles in row-major order (`k * open / n`), so they are distinct while there are fewer units than open
 *  tiles and cover the whole map whatever its size. Returns the goal tile of each order, for the spec. */
export function orderScatter(sim: Sim): number[] {
  const ids: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.alive[i] !== 1) continue;
    if (sim.unitTypes[sim.state.typeIdx[i]].isAir) continue;
    ids.push(i);
  }
  const open: number[] = [];
  for (let t = 0; t < sim.width * sim.height; t++) if (sim.blockedVehicle[t] === 0) open.push(t);
  const goals: number[] = [];
  for (let k = 0; k < ids.length; k++) {
    const tile = open[Math.floor((k * open.length) / ids.length)];
    goals.push(tile);
    const x = tile % sim.width;
    const y = Math.floor(tile / sim.width);
    sim.queueCommand({ kind: 'move', ids: [ids[k]], x: fx.from(x + 0.5), y: fx.from(y + 0.5), exact: true });
  }
  return goals;
}

/** The `group` scene: each side's living ground units (air excluded), one plain group move each (no `exact`, no
 *  formation), side 0 to 80% of the width and side 1 to 20%, both at mid height. Returns the units ordered. */
export function orderGroups(sim: Sim): number {
  let n = 0;
  for (const side of [0, 1] as const) {
    const ids: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) {
      if (sim.state.alive[i] !== 1 || sim.state.side[i] !== side) continue;
      if (sim.unitTypes[sim.state.typeIdx[i]].isAir) continue;
      ids.push(i);
    }
    const gx = Math.floor(sim.width * (side === 0 ? 0.8 : 0.2));
    if (ids.length > 0) sim.queueCommand({ kind: 'move', ids, x: fx.from(gx + 0.5), y: fx.from((sim.height >> 1) + 0.5) });
    n += ids.length;
  }
  return n;
}

function registerTunnels(sim: Sim, map: ParsedMap): number {
  const routes: TunnelRouteJson[] = map.tunnels.map((t) => ({ id: t.id, points: t.points, dig_tiles_per_s: t.digTilesPerS, pre_dug: t.preDug }));
  for (let i = 0; i < routes.length; i++) {
    const got = sim.addTunnel(routes[i]);
    if (got !== i) throw new Error(`map64-spike: tunnel ${routes[i].id} registered as route ${got}, expected ${i}`);
  }
  return routes.length;
}

/** `FlowField.prototype.compute`, wrapped to count and time every build; `restore` puts the original back. */
function instrumentCompute(): { calls: number; ms: number; reset(): void; restore(): void } {
  const proto = FlowField.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const original = proto.compute;
  const box = {
    calls: 0,
    ms: 0,
    reset(): void {
      box.calls = 0;
      box.ms = 0;
    },
    restore(): void {
      proto.compute = original;
    },
  };
  proto.compute = function (this: unknown, ...args: unknown[]): unknown {
    const t0 = performance.now();
    const r = original.apply(this, args);
    box.ms += performance.now() - t0;
    box.calls++;
    return r;
  };
  return box;
}

export interface SceneRun {
  living: number;
  /** Units the scene ordered (0 parked). */
  ordered: number;
  /** The first tick after the orders (parked: the first timed tick), ms. */
  orderTickMs: number;
  /** The --ticks after the order tick. */
  tick: SampleStats;
  /** `FlowField.compute` in the order tick alone. */
  orderComputeCalls: number;
  orderComputeMs: number;
  /** `FlowField.compute` over the order tick AND the --ticks after it. A structure change repairs fields
   *  (`FlowField.repair`) rather than computing them, and that cost is not in these columns. */
  computeCalls: number;
  computeMs: number;
  /** `sim.flowFieldCount` at the end: the pool never shrinks. */
  pool: number;
}

export interface ArmReport {
  mapId: string;
  width: number;
  height: number;
  blockedTiles: number;
  structures: number;
  tunnels: number;
  scenes: Record<Scene, SceneRun[]>;
}

interface WorldRun {
  arm: Omit<ArmReport, 'scenes'>;
  run: SceneRun;
}

/** One fresh world on `json`, one scene, timed. `check` sees the parsed map before anything is spawned or timed. */
function measureWorld(
  json: MapJson,
  scene: Scene,
  args: SpikeArgs,
  compute: ReturnType<typeof instrumentCompute>,
  check: (map: ParsedMap) => void
): WorldRun {
  const { sim, map, typeOf } = buildWorld(args.target + 100, MAP_ID, json);
  check(map);
  const tunnels = registerTunnels(sim, map);
  let blocked = 0;
  for (let t = 0; t < sim.width * sim.height; t++) if (sim.blocked[t] !== 0) blocked++;
  const a = computeAnchors(map);
  spawnUpTo(sim, createSpawner(sim, typeOf, a.friendly, a.hostile), args.target);
  for (let i = 0; i < args.warmup; i++) sim.tick();
  const living = livingCount(sim);
  const ordered =
    scene === 'converge'
      ? (({ foot, vehicle }) => foot + vehicle)(orderConverge(sim))
      : scene === 'group'
        ? orderGroups(sim)
        : scene === 'scatter'
          ? orderScatter(sim).length
          : 0;
  compute.reset();
  let t0 = performance.now();
  sim.tick();
  const orderTickMs = performance.now() - t0;
  const orderComputeCalls = compute.calls;
  const orderComputeMs = compute.ms;
  const samples: number[] = [];
  for (let i = 0; i < args.ticks; i++) {
    t0 = performance.now();
    sim.tick();
    samples.push(performance.now() - t0);
  }
  return {
    arm: { mapId: map.id, width: map.width, height: map.height, blockedTiles: blocked, structures: map.structures.length, tunnels },
    run: { living, ordered, orderTickMs, tick: summarize(samples), orderComputeCalls, orderComputeMs, computeCalls: compute.calls, computeMs: compute.ms, pool: sim.flowFieldCount },
  };
}

/** Both arms, every scene, `runs` fresh worlds each. A discarded pass of every (arm, scene) first, so neither arm pays
 *  the JIT's first compile; then the runs INTERLEAVED, the order of the two arms alternating run by run (ABBA), so a
 *  drift in the machine's load lands on both. `check` sees every parsed map of the `spike` arm, and `checkBase` every
 *  one of the base arm, as each world is built; the spike's first world is the first world built of all, so a refusal
 *  comes before anything is timed. */
export function measureArms(
  base: MapJson,
  spike: MapJson,
  args: SpikeArgs,
  check: (map: ParsedMap) => void,
  checkBase: (map: ParsedMap) => void = () => {}
): [ArmReport, ArmReport] {
  const compute = instrumentCompute();
  try {
    const empty = (): Record<Scene, SceneRun[]> => ({ parked: [], converge: [], group: [], scatter: [] });
    const out: [ArmReport | undefined, ArmReport | undefined] = [undefined, undefined];
    const scenes = [empty(), empty()] as const;
    const jsons = [base, spike] as const;
    const checks = [checkBase, check] as const;
    // The discarded warm pass: the spike arm's world is built first, so its check runs before anything is timed.
    for (const scene of SCENES) for (const i of [1, 0] as const) measureWorld(jsons[i], scene, { ...args, ticks: Math.min(args.ticks, 5) }, compute, checks[i]);
    for (let run = 0; run < args.runs; run++) {
      const order = run % 2 === 0 ? ([0, 1] as const) : ([1, 0] as const);
      for (const scene of SCENES) {
        for (const i of order) {
          const w = measureWorld(jsons[i], scene, args, compute, checks[i]);
          out[i] ??= { ...w.arm, scenes: scenes[i] };
          scenes[i][scene].push(w.run);
        }
      }
    }
    if (out[0] === undefined || out[1] === undefined) throw new Error('map64-spike: no world was built');
    return [out[0], out[1]];
  } finally {
    compute.restore();
  }
}

/** The pool's memory: fields x tiles x `FIELD_BYTES_PER_TILE`, in KiB. */
export function poolKiB(fields: number, width: number, height: number): number {
  return (fields * width * height * FIELD_BYTES_PER_TILE) / 1024;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** The report's table rows: one per arm and scene, medians over the runs. */
export function reportLines(arms: readonly ArmReport[], args: SpikeArgs): string[] {
  const out: string[] = [];
  out.push(`Target ${args.target} spawned, ${args.warmup} warmup ticks, then 1 order tick + ${args.ticks} timed ticks; median over ${args.runs} fresh worlds per row (after one discarded warm world per row; the two maps' runs interleaved, ABBA).`);
  out.push('Budget: 50 ms a tick (20 Hz, invariant 1).');
  out.push('');
  for (const a of arms) {
    out.push(`${a.mapId}: ${a.width}x${a.height} = ${a.width * a.height} tiles, ${a.blockedTiles} blocked, ${a.structures} structures, ${a.tunnels} tunnel routes.`);
  }
  out.push('');
  out.push('Field builds: `FlowField.compute`, in the order tick alone and over the order tick plus the timed ticks (a structure');
  out.push('change REPAIRS fields, `FlowField.repair`, and that cost is in no builds column). Pool: `sim.flowFieldCount` at the end.');
  out.push('');
  out.push('| map | scene | living | ordered | order tick ms | order-tick builds | order-tick build ms | tick avg ms | tick p95 ms | tick max ms | builds, all ticks | build ms, all ticks | us per build | pool (fields) | pool KiB |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const a of arms) {
    for (const scene of SCENES) {
      const rs = a.scenes[scene];
      const m = (f: (r: SceneRun) => number): number => median(rs.map(f));
      const calls = m((r) => r.computeCalls);
      const ms = m((r) => r.computeMs);
      const pool = m((r) => r.pool);
      out.push(
        `| ${a.width}x${a.height} | ${scene} | ${m((r) => r.living)} | ${m((r) => r.ordered)} | ${m((r) => r.orderTickMs).toFixed(2)} | ` +
          `${m((r) => r.orderComputeCalls)} | ${m((r) => r.orderComputeMs).toFixed(2)} | ` +
          `${m((r) => r.tick.avgMs).toFixed(2)} | ${m((r) => r.tick.p95Ms).toFixed(2)} | ${m((r) => r.tick.maxMs).toFixed(2)} | ` +
          `${calls} | ${ms.toFixed(2)} | ${calls > 0 ? ((1000 * ms) / calls).toFixed(1) : '-'} | ${pool} | ` +
          `${poolKiB(pool, a.width, a.height).toFixed(0)} |`
      );
    }
  }
  return out;
}

/** The whole measurement. Refuses (throws, having printed no table) unless every world built on `scratch` parses to
 *  the side asked for (`args.side`, 64x64 when absent) and every world built on `base` to 48x48: the guards read the PARSED maps, and the first spike world is built
 *  before any tick is timed. `main` prints the capture-conditions block before it calls this. */
export function measureSpike(base: MapJson, scratch: MapJson, args: SpikeArgs, log: (line: string) => void): ArmReport[] {
  const side = args.side ?? 64; // a literal of its own, as `REQUIRED_SIDE` is: it must not follow `SPIKE_SIZE` down
  const arms = measureArms(base, scratch, args, (m) => refuseUnlessSide(m, side), refuseUnlessBaseline);
  for (const line of reportLines(arms, args)) log(line);
  return arms;
}

/** This tool runs `sim.tick()` in Node alone. */
export const MAP64_SPIKE_BACKEND = 'CPU only (Node, no browser, no renderer, no GPU)';

function main(): void {
  for (const line of conditionsBlock(readConditions(MAP64_SPIKE_BACKEND, NODE_ENV))) console.log(line);
  console.log('');
  const args = parseArgs(process.argv.slice(2));
  const base = maps[MAP_ID] as MapJson;
  try {
    measureSpike(base, scratchMap64(base, args.side), args, (line) => console.log(line));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }
  console.log('');
  console.log(`Load at end: ${formatLoad(NODE_ENV)}`);
}

if (isMain(import.meta.url, process.argv[1])) main();
