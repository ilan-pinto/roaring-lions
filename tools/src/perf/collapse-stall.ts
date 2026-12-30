// GH-3327 (GH-161, bigger maps): a report-only measurement. How long does the game step take when a building falls while
// many flow fields are followed? `map64-spike.ts` saw one such step take 14-17 ms on the 64x64 world: every followed field
// is repaired in that one step (`Sim.recomputeFields`, `FlowField.repair`). This reads it on both worlds, one standing
// structure at a time, on the spike's own roster, maps and orders.
//
// One reading is: a fresh world at --target units, the map's tunnels registered, --warmup ticks, the order, --settle ticks
// (the fields are built and followed by then), then the STEP: `sim.debugDestroyStructure(s)` and the next `sim.tick()`,
// timed together. The CONTROL is the same step in the same world with nothing removed. Two orders:
//   scatter -- every living ground unit to a goal of its own (`orderScatter`): the most fields, the issue's scene.
//   group   -- one plain group move a side (`orderGroups`): what a box-select and a right-click do.
//
// Every reading is taken twice, BARE (nothing wrapped; the step times printed come from here) and WRAPPED (`FlowField.repair`
// and `FlowField.compute` wrapped from outside, for the counts and the repair time), and the two must end on the same
// `sim.hash()`. No sim
// edit: everything is read through the public class and two prototype wraps that are put back.
//
// It REFUSES to print a table (exit 1) when a removal repaired no field, when the two hashes differ, or when the worlds are
// not 48x48 and 64x64.
//
// Usage (from tools/; CPU only, no browser, no graphics card):
//   npx tsx src/perf/collapse-stall.ts [--target=300] [--runs=5] [--warmup=5] [--settle=10]

import { FlowField, type Sim } from '@lions/sim';
import type { MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { MAP_ID, buildWorld, computeAnchors, createSpawner, livingCount, spawnUpTo } from './three-units';
import { orderGroups, orderScatter, registerTunnels } from './map64-spike';
import { refuseUnlessBaseline, refuseUnlessSpikeSize, scratchMap64 } from './map64-spike-map';
import { NODE_ENV, conditionsBlock, formatLoad, readConditions } from './capture-conditions';
import { isMain } from '../../is-main.mjs';

export const ORDERS = ['scatter', 'group'] as const;
export type Order = (typeof ORDERS)[number];

export interface StallArgs {
  target: number;
  runs: number;
  warmup: number;
  settle: number;
}

export function parseArgs(argv: readonly string[]): StallArgs {
  const known = ['target', 'runs', 'warmup', 'settle'] as const;
  const flags = new Map(
    argv
      .filter((a) => a.startsWith('--'))
      .map((a) => {
        const [k, v] = a.slice(2).split('=');
        return [k, v ?? 'true'] as const;
      })
  );
  for (const k of flags.keys()) if (!(known as readonly string[]).includes(k)) throw new Error(`collapse-stall: unknown flag --${k} (known: ${known.map((n) => `--${n}`).join(', ')})`);
  const int = (name: (typeof known)[number], fallback: number, min: number): number => {
    const raw = flags.get(name);
    const n = raw === undefined ? fallback : Number(raw);
    if (!Number.isInteger(n) || n < min) throw new Error(`collapse-stall: --${name}="${raw}" must be an integer >= ${min}`);
    return n;
  };
  return { target: int('target', 300, 2), runs: int('runs', 5, 1), warmup: int('warmup', 5, 0), settle: int('settle', 10, 1) };
}

/** What the wraps saw during one step. */
export interface StepCounts {
  /** `FlowField.repair` calls: one per followed field the change touched. */
  repaired: number;
  /** Of those, the ones that returned -1: the repair gave up and rebuilt the whole field. */
  rebuilt: number;
  /** `FlowField.compute` calls outside any repair: whole builds (a new goal, or a field the change could not repair). */
  builds: number;
  /** Time inside `FlowField.repair`, ms. */
  repairMs: number;
}

/** Wraps `FlowField.prototype.repair` and `.compute`; `restore` puts the originals back. */
export function instrumentFields(): { counts: StepCounts; reset(): void; restore(): void } {
  const proto = FlowField.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const repair = proto.repair;
  const compute = proto.compute;
  const counts: StepCounts = { repaired: 0, rebuilt: 0, builds: 0, repairMs: 0 };
  let inRepair = 0;
  proto.repair = function (this: unknown, ...args: unknown[]): unknown {
    const t0 = performance.now();
    inRepair++;
    try {
      const r = repair.apply(this, args);
      counts.repaired++;
      if (r === -1) counts.rebuilt++;
      return r;
    } finally {
      inRepair--;
      counts.repairMs += performance.now() - t0;
    }
  };
  proto.compute = function (this: unknown, ...args: unknown[]): unknown {
    if (inRepair === 0) counts.builds++;
    return compute.apply(this, args);
  };
  return {
    counts,
    reset(): void {
      counts.repaired = 0;
      counts.rebuilt = 0;
      counts.builds = 0;
      counts.repairMs = 0;
    },
    restore(): void {
      proto.repair = repair;
      proto.compute = compute;
    },
  };
}

interface Reading {
  stepMs: number;
  flipped: number;
  living: number;
  fields: number;
  hash: number;
  width: number;
  height: number;
  structures: number;
}

/** Tiles whose passability differs, on either ground mask. */
function flips(sim: Sim, foot: Uint8Array, vehicle: Uint8Array): number {
  let n = 0;
  for (let t = 0; t < foot.length; t++) if (foot[t] !== sim.blocked[t] || vehicle[t] !== sim.blockedVehicle[t]) n++;
  return n;
}

/** One fresh world, one order, one step. `structure` null is the control: the same step with nothing removed. */
function takeStep(json: MapJson, order: Order, structure: number | null, args: StallArgs, before: () => void = () => {}): Reading {
  const { sim, map, typeOf } = buildWorld(args.target + 100, MAP_ID, json);
  registerTunnels(sim, map);
  const a = computeAnchors(map);
  spawnUpTo(sim, createSpawner(sim, typeOf, a.friendly, a.hostile), args.target);
  for (let i = 0; i < args.warmup; i++) sim.tick();
  if (order === 'scatter') orderScatter(sim);
  else orderGroups(sim);
  for (let i = 0; i < args.settle; i++) sim.tick();
  const living = livingCount(sim);
  const foot = new Uint8Array(sim.blocked);
  const vehicle = new Uint8Array(sim.blockedVehicle);
  before();
  const t0 = performance.now();
  if (structure !== null) sim.debugDestroyStructure(structure);
  sim.tick();
  const stepMs = performance.now() - t0;
  return { stepMs, flipped: flips(sim, foot, vehicle), living, fields: sim.flowFieldCount, hash: sim.hash(), width: sim.width, height: sim.height, structures: sim.structureCount };
}

/** One structure's readings, medians over the runs. */
export interface StructureRow {
  structure: number;
  stepMs: number;
  counts: StepCounts;
  flipped: number;
}

export interface OrderReport {
  order: Order;
  living: number;
  fields: number;
  controlMs: number;
  rows: StructureRow[];
}

export interface MapReport {
  mapId: string;
  width: number;
  height: number;
  structures: number;
  orders: OrderReport[];
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Refuses a table in which any removal repaired nothing: it would be timing something else. */
export function refuseUnlessRepaired(reports: readonly MapReport[]): void {
  for (const m of reports) {
    for (const o of m.orders) {
      if (o.rows.length === 0) throw new Error(`collapse-stall: ${m.width}x${m.height} ${o.order}: no structure was removed, so no field was repaired`);
      for (const r of o.rows) {
        if (r.counts.repaired === 0) {
          throw new Error(`collapse-stall: ${m.width}x${m.height} ${o.order} structure ${r.structure}: no field was repaired, so this is not the step in question`);
        }
      }
    }
  }
}

/** The bare and wrapped readings of one step must end in the same state, or the wrap changed the game. */
export function refuseUnlessSameHash(bare: number, wrapped: number, where: string): void {
  if (bare !== wrapped) throw new Error(`collapse-stall: ${where}: the wrapped run ended on hash ${wrapped}, the bare run on ${bare}`);
}

/**
 * The whole measurement over `jsons` (base first). `remove` false leaves the removal out: the refusal's red case.
 *
 * Every BARE reading is taken before anything is wrapped: swapping a method on the class throws optimised code away, so
 * a time read after a swap is of a colder game. Each pass goes round every map and order once, so a slow spell on the
 * machine lands on all of them and not on one row.
 */
export function measure(jsons: readonly MapJson[], args: StallArgs, opts: { remove?: boolean; structures?: number } = {}): MapReport[] {
  const remove = opts.remove ?? true;
  // Warm the JIT once on every (map, order) before anything is kept.
  for (const json of jsons) for (const order of ORDERS) takeStep(json, order, remove ? 0 : null, args);
  const reports: MapReport[] = [];
  const cells = jsons.flatMap((json) => {
    const first = takeStep(json, 'scatter', null, args);
    const count = Math.min(first.structures, opts.structures ?? first.structures);
    reports.push({ mapId: json.id, width: first.width, height: first.height, structures: first.structures, orders: [] });
    const map = reports[reports.length - 1];
    return ORDERS.map((order) => ({
      json,
      map,
      order,
      control: [] as number[],
      bare: Array.from({ length: count }, () => [] as Reading[]),
      wrapped: Array.from({ length: count }, () => [] as StepCounts[]),
    }));
  });
  for (let run = 0; run < args.runs; run++) {
    for (const c of cells) {
      c.control.push(takeStep(c.json, c.order, null, args).stepMs);
      for (let s = 0; s < c.bare.length; s++) c.bare[s].push(takeStep(c.json, c.order, remove ? s : null, args));
    }
  }
  const wrap = instrumentFields();
  try {
    for (const c of cells) takeStep(c.json, c.order, remove ? 0 : null, args);
    for (let run = 0; run < args.runs; run++) {
      for (const c of cells) {
        for (let s = 0; s < c.bare.length; s++) {
          const reading = takeStep(c.json, c.order, remove ? s : null, args, () => wrap.reset());
          refuseUnlessSameHash(c.bare[s][run].hash, reading.hash, `${c.map.width}x${c.map.height} ${c.order} structure ${s}`);
          c.wrapped[s].push({ ...wrap.counts });
        }
      }
    }
  } finally {
    wrap.restore();
  }
  for (const c of cells) {
    c.map.orders.push({
      order: c.order,
      living: c.bare[0]?.[0].living ?? 0,
      fields: c.bare[0]?.[0].fields ?? 0,
      controlMs: median(c.control),
      rows: c.bare.map((readings, s) => ({
        structure: s,
        stepMs: median(readings.map((r) => r.stepMs)),
        counts: { ...c.wrapped[s][0], repairMs: median(c.wrapped[s].map((w) => w.repairMs)) },
        flipped: readings[0].flipped,
      })),
    });
  }
  return reports;
}

/** The tables: a summary row per map and order, then every structure. */
export function reportLines(reports: readonly MapReport[], args: StallArgs): string[] {
  const out: string[] = [];
  out.push(`Target ${args.target} spawned, ${args.warmup} warmup ticks, the order, ${args.settle} ticks, then the step (remove one structure + 1 tick).`);
  out.push(`Times are the bare run's, median of ${args.runs} fresh worlds; counts are the wrapped run's. Budget: 50 ms a step.`);
  out.push('');
  out.push('| map | order | living | fields | structures | quiet step ms | step ms, median structure | step ms, worst | routes repaired, worst | full rebuilds, worst | whole builds, max | repair ms, worst | tiles flipped, max |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const m of reports) {
    for (const o of m.orders) {
      const max = (f: (r: StructureRow) => number): number => Math.max(...o.rows.map(f));
      out.push(
        `| ${m.width}x${m.height} | ${o.order} | ${o.living} | ${o.fields} | ${m.structures} | ${o.controlMs.toFixed(2)} | ` +
          `${median(o.rows.map((r) => r.stepMs)).toFixed(2)} | ${max((r) => r.stepMs).toFixed(2)} | ${max((r) => r.counts.repaired)} | ` +
          `${max((r) => r.counts.rebuilt)} | ${max((r) => r.counts.builds)} | ${max((r) => r.counts.repairMs).toFixed(2)} | ${max((r) => r.flipped)} |`
      );
    }
  }
  out.push('');
  out.push('| map | order | structure | step ms | routes repaired | rebuilt | whole builds | repair ms | tiles flipped |');
  out.push('|---|---|---|---|---|---|---|---|---|');
  for (const m of reports) {
    for (const o of m.orders) {
      for (const r of o.rows) {
        out.push(
          `| ${m.width}x${m.height} | ${o.order} | ${r.structure} | ${r.stepMs.toFixed(2)} | ${r.counts.repaired} | ${r.counts.rebuilt} | ${r.counts.builds} | ${r.counts.repairMs.toFixed(2)} | ${r.flipped} |`
        );
      }
    }
  }
  return out;
}

export const COLLAPSE_STALL_BACKEND = 'CPU only (Node, no browser, no renderer, no GPU)';

function main(): void {
  for (const line of conditionsBlock(readConditions(COLLAPSE_STALL_BACKEND, NODE_ENV))) console.log(line);
  console.log('');
  const base = maps[MAP_ID] as MapJson;
  try {
    const args = parseArgs(process.argv.slice(2));
    const spike = scratchMap64(base);
    refuseUnlessBaseline(buildWorld(2, MAP_ID, base).map);
    refuseUnlessSpikeSize(buildWorld(2, MAP_ID, spike).map);
    const reports = measure([base, spike], args);
    refuseUnlessRepaired(reports);
    for (const line of reportLines(reports, args)) console.log(line);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
    return;
  }
  console.log('');
  console.log(`Load at end: ${formatLoad(NODE_ENV)}`);
}

if (isMain(import.meta.url, process.argv[1])) main();
