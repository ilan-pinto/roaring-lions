// `pnpm versus:twin` (GH-1807): is the sim half-turn equivariant on a symmetric versus map? REPORT ONLY.
//
// Two worlds play the lane game: A with the splitter at the west seat, B with it at the east seat. Both spawn the
// splitter first with side index 0, so entity ids and every per-entity RNG stream are the same in both. Only A
// decides orders; B is fed the exact half-turn image of each of A's commands, (x, y) -> (W - x, H - y). An
// equivariant sim keeps B's state the half-turn image of A's for ever. The tool names the first tick, entity and
// field at which it stops being one: positions must sum to the map size (within --tol raw Q16.16 units), and
// alive, hp, moving, curTarget and suppression must be equal. Facing is not compared.
//
// GH-1807 reading on Rujm Sawda (seeds 80000-80001): the sim is not equivariant from tick 1 (a Lavi's posX off
// its image by one raw unit, the floor in fx.mul); at --tol=256 the first divergence is at tick 188. The tool is a
// witness for a future rounding fix, not a gate: it exits 0 whatever it reads, unless its own setup is wrong.
//
//   pnpm versus:twin -- --maps=rujm_sawda --lanes=ford_ne,ford_sw --seeds=2 --seed-from=80000 --tol=256 --ticks=3000
import { fileURLToPath } from 'node:url';
import { fx, type Command } from '@lions/sim';
import type { MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { seedOf, ORDER_EVERY_TICKS } from './versus-probe';
import { buildFactorWorld, lanePoints, orderRound, type FactorWorld } from './versus-factor';
import type { Point } from './lane-probe';

export const TWIN_FIELDS = ['posX', 'posY', 'alive', 'hp', 'moving', 'curTarget', 'suppression'] as const;
export type TwinField = (typeof TWIN_FIELDS)[number];

export interface Mismatch {
  entity: number;
  field: TwinField;
  a: number;
  b: number;
}

type StateLike = Readonly<Record<TwinField, ArrayLike<number>>>;

/** The first entity and field at which state B is not the half-turn image of state A, or null. Positions are raw
 *  Q16.16: B's must be (W - a) and (H - a) within `tol`; every other field must be equal. */
export function imageMismatch(a: StateLike, b: StateLike, count: number, W: number, H: number, tol: number): Mismatch | null {
  for (let i = 0; i < count; i++) {
    for (const field of TWIN_FIELDS) {
      const va = a[field][i];
      const vb = b[field][i];
      const ok = field === 'posX' ? Math.abs(va + vb - W) <= tol : field === 'posY' ? Math.abs(va + vb - H) <= tol : va === vb;
      if (!ok) return { entity: i, field, a: va, b: vb };
    }
  }
  return null;
}

/** How a command of world A is shown to world B. The default is the exact half-turn image. */
export type CommandImage = (c: Command, W: number, H: number) => Command;

/** The lane game issues only move orders, so only those are imaged; any other kind throws rather than reach B
 *  un-turned (a patrol's waypoints or a structure id would need their own image). */
export const halfTurn: CommandImage = (c, W, H) => {
  if (c.kind !== 'move' && c.kind !== 'attackMove') throw new Error(`versus:twin cannot image a "${c.kind}" command`);
  return { ...c, x: W - c.x, y: H - c.y };
};

export interface TwinOptions {
  mapId: MapId;
  seed: number;
  lanes: readonly [Point, Point];
  armourLeft: boolean;
  ticks: number;
  tol: number;
  image?: CommandImage;
}

export interface TwinDivergence extends Mismatch {
  tick: number;
  unitType: string;
}

/** Play the twin game for up to `ticks` ticks and return its first divergence, or null if it never diverged. */
export function runTwin(o: TwinOptions): TwinDivergence | null {
  const image = o.image ?? halfTurn;
  const A: FactorWorld = buildFactorWorld(o.mapId, o.seed, { seat: 'W', first: true, side: 0 }, o.lanes, o.armourLeft);
  const B: FactorWorld = buildFactorWorld(o.mapId, o.seed, { seat: 'E', first: true, side: 0 }, o.lanes, o.armourLeft);
  if (A.mismatches !== 0 || B.mismatches !== 0) throw new Error(`${o.mapId}: the two forces do not start as half-turn images (${A.mismatches} / ${B.mismatches})`);
  const W = fx.from(A.sim.width);
  const H = fx.from(A.sim.height);
  const recorded: Command[] = [];
  const queueA = A.sim.queueCommand.bind(A.sim);
  A.sim.queueCommand = (c: Command): void => {
    recorded.push(c);
    queueA(c);
  };
  for (let t = 0; t < o.ticks; t++) {
    if (t % ORDER_EVERY_TICKS === 0) {
      recorded.length = 0;
      orderRound(A);
      for (const c of recorded) B.sim.queueCommand(image(c, W, H));
    }
    A.sim.tick();
    B.sim.tick();
    const m = imageMismatch(A.sim.state, B.sim.state, A.sim.entityCount, W, H, o.tol);
    if (m !== null) return { ...m, tick: A.sim.tickCount, unitType: A.sim.unitTypes[A.sim.state.typeIdx[m.entity]].id };
  }
  return null;
}

export function main(args: readonly string[] = process.argv.slice(2)): number {
  const arg = (n: string, d: string): string => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
  const mapId = arg('maps', 'rujm_sawda') as MapId;
  if (!(mapId in maps)) {
    console.error(`versus:twin: no map "${mapId}"`);
    return 2;
  }
  const names = arg('lanes', 'ford_ne,ford_sw').split(',');
  const lanes = lanePoints(mapId, names);
  const from = Number(arg('seed-from', '0'));
  const n = Number(arg('seeds', '2'));
  const ticks = Number(arg('ticks', '3000'));
  const tol = Number(arg('tol', '0'));
  const armourLeft = arg('armour-left', 'true') === 'true';
  console.log(`versus:twin (report only): ${mapId}, lanes ${names.join('/')}, armour ${armourLeft ? 'left' : 'right'}, tol ${tol} raw, up to ${ticks} ticks`);
  for (let k = 0; k < n; k++) {
    const d = runTwin({ mapId, seed: seedOf(from + k), lanes, armourLeft, ticks, tol });
    const where = d === null ? `no divergence in ${ticks} ticks` : `first divergence at tick ${d.tick} (${(d.tick / 20).toFixed(1)} s): entity ${d.entity} (${d.unitType}) ${d.field} A ${d.a} B ${d.b}`;
    console.log(`  seed ${from + k}: ${where}`);
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main();
