// `pnpm versus:factor` (GH-1807): the lane probe's game with its three confounded labels pulled apart. REPORT ONLY.
//
// In the lane probe, the splitter's seat, which side spawns first and the side index always move together, so a
// lean that follows "the west seat" could equally follow spawn order (entity ids, every id-keyed tie-break) or the
// side index. Here a cell names each label on its own: <W|E><F|S><0|1>, the splitter at the west (friendly anchor)
// or east (hostile anchor) seat, spawned first or second, with side index 0 or 1. The splitter is always ORDERED
// first, as in `playLane`. On an exactly half-turn symmetric map an equivariant sim reads the same share in every
// cell; GH-1807 used it to show the Market Town's village lean follows the seat, not the spawn order or the side.
//
//   pnpm versus:factor -- --maps=rujm_sawda --lanes=ford_ne,ford_sw --cells=WF0,EF0 --seeds=192 --seed-from=70000
//   flags: --armour-left=false, --drop=heli_peten,recon_drone (leave types out of both forces), --cap=<seconds>
//
// Every game checks that the two forces start as exact half-turn images (placement index by placement index) and
// prints the count of mismatches; a nonzero count means the read is not a seat read at all.
import { fileURLToPath } from 'node:url';
import { fx, type Sim } from '@lions/sim';
import { parseMap, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { matchCapTicks } from '@lions/net';
import { versusAnchors } from '../../../packages/app/src/net/versus-seats';
import { versusForceOf } from '../../../packages/app/src/net/versus-force';
import { hostileFacing } from '../../../packages/app/src/sandbox-facing';
import { placeOnOpen } from '../../../packages/app/src/sandbox-place';
import { outcomeOf, unitCost } from '../../../packages/app/src/net/outcome';
import { DECIDE_EVERY_TICKS, ORDER_EVERY_TICKS, centroid, humanHeldOf, seedOf, world } from './versus-probe';
import { laneFor, lanesOf, splitOrders, type Point, type Splitter } from './lane-probe';

export interface FactorCell {
  /** The splitter's seat: W the friendly anchor, E the hostile one. */
  seat: 'W' | 'E';
  /** Whether the splitter's force is spawned before the blob's (lower entity ids). */
  first: boolean;
  /** The splitter's side index; the blob takes the other. */
  side: 0 | 1;
}

export function parseCell(code: string): FactorCell {
  const m = /^([WE])([FS])([01])$/.exec(code);
  if (m === null) throw new Error(`bad cell "${code}": want <W|E><F|S><0|1>, e.g. WF0`);
  return { seat: m[1] as 'W' | 'E', first: m[2] === 'F', side: Number(m[3]) as 0 | 1 };
}

export const cellCode = (c: FactorCell): string => `${c.seat}${c.first ? 'F' : 'S'}${c.side}`;

export interface FactorWorld {
  sim: Sim;
  splitIds: number[];
  blobIds: number[];
  splitSide: 0 | 1;
  blobSide: 0 | 1;
  splitter: Splitter;
  /** Placement pairs (west index i, east index i) whose start positions are not exact half-turn images. */
  mismatches: number;
}

/** Count the placement pairs whose raw start positions do not sum to the map size on both axes. */
export function halfTurnMismatches(sim: Sim, westIds: readonly number[], eastIds: readonly number[]): number {
  const W = fx.from(sim.width);
  const H = fx.from(sim.height);
  let bad = 0;
  for (let i = 0; i < westIds.length; i++) {
    if (sim.state.posX[westIds[i]] + sim.state.posX[eastIds[i]] !== W || sim.state.posY[westIds[i]] + sim.state.posY[eastIds[i]] !== H) bad++;
  }
  return bad + Math.abs(westIds.length - eastIds.length);
}

/** The lane game's world for one cell: both KDF forces placed, the splitter's lanes chosen from its own seat. */
export function buildFactorWorld(mapId: MapId, seed: number, cell: FactorCell, lanes: readonly [Point, Point], armourLeft: boolean, drop: readonly string[] = []): FactorWorld {
  const { sim, typeOf, map } = world(mapId, seed, humanHeldOf('room', mapId, ['kdf', 'kdf'], seed));
  const anchors = versusAnchors(map);
  const west = anchors.friendly;
  const east = anchors.hostile;
  const place = placeOnOpen(sim, typeOf);
  const force = versusForceOf('kdf').filter(([id]) => !drop.includes(id));
  const faceW = hostileFacing(east[0], east[1], west[0], west[1]);
  const faceE = hostileFacing(west[0], west[1], east[0], east[1]);
  // The east force is the west one turned through the map centre: offset (dx, dy) from the west anchor becomes
  // (-dx, -dy) from the east one, so placement i of each force are twins.
  const spawn = (atWest: boolean, side: 0 | 1): number[] =>
    force.map(([id, dx, dy]) => (atWest ? place(id, side, west[0] + dx, west[1] + dy, faceW) : place(id, side, east[0] - dx, east[1] - dy, faceE)));
  const splitAtWest = cell.seat === 'W';
  const splitSide = cell.side;
  const blobSide = (1 - cell.side) as 0 | 1;
  let splitIds: number[];
  let blobIds: number[];
  if (cell.first) {
    splitIds = spawn(splitAtWest, splitSide);
    blobIds = spawn(!splitAtWest, blobSide);
  } else {
    blobIds = spawn(!splitAtWest, blobSide);
    splitIds = spawn(splitAtWest, splitSide);
  }
  const mismatches = splitAtWest ? halfTurnMismatches(sim, splitIds, blobIds) : halfTurnMismatches(sim, blobIds, splitIds);
  const own = splitAtWest ? west : east;
  const enemy = splitAtWest ? east : west;
  const { left, right } = lanesOf(own, enemy, lanes[0], lanes[1]);
  const splitter: Splitter = { lane: laneFor(armourLeft, left, right), passed: { armour: false, foot: false } };
  return { sim, splitIds, blobIds, splitSide, blobSide, splitter, mismatches };
}

/** One order round, the lane probe's: the splitter's groups to their lanes (or the blob), the blob onto the splitter. */
export function orderRound(w: FactorWorld): void {
  const toBlob = centroid(w.sim, w.blobSide);
  const toSplit = centroid(w.sim, w.splitSide);
  if (toBlob) splitOrders(w.sim, w.splitIds, w.splitter, toBlob);
  if (toSplit) {
    const ids = w.blobIds.filter((id) => w.sim.state.alive[id] === 1);
    if (ids.length > 0) w.sim.queueCommand({ kind: 'attackMove', ids, x: toSplit[0], y: toSplit[1] });
  }
}

export type FactorResult = 'split' | 'blob' | 'draw';

export function playFactor(w: FactorWorld, mapId: MapId, capTicks: number): FactorResult {
  const roomCap = matchCapTicks(mapId);
  const of = (o: ReturnType<typeof outcomeOf>): FactorResult => (o.kind === 'won' ? (o.side === w.splitSide ? 'split' : 'blob') : 'draw');
  for (let t = 0; t < capTicks; t++) {
    if (t % ORDER_EVERY_TICKS === 0) orderRound(w);
    w.sim.tick();
    if (w.sim.tickCount % DECIDE_EVERY_TICKS === 0) {
      const o = outcomeOf(w.sim, w.sim.tickCount, unitCost, undefined, roomCap);
      if (o.kind !== 'ongoing') return of(o);
    }
  }
  return of(outcomeOf(w.sim, roomCap, unitCost, undefined, roomCap));
}

export function lanePoints(mapId: MapId, names: readonly string[]): [Point, Point] {
  if (names.length !== 2) throw new Error(`--lanes wants two marker names, got ${names.length}`);
  const markers = parseMap(maps[mapId]).markers as Record<string, readonly [number, number] | undefined>;
  const pts = names.map((nm) => {
    const at = markers[nm];
    if (at === undefined) throw new Error(`${mapId} has no marker "${nm}"`);
    return [at[0], at[1]] as Point;
  });
  return [pts[0], pts[1]];
}

export function main(args: readonly string[] = process.argv.slice(2)): number {
  const arg = (n: string, d: string): string => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
  const mapId = arg('maps', 'rujm_sawda') as MapId;
  if (!(mapId in maps)) {
    console.error(`versus:factor: no map "${mapId}"`);
    return 2;
  }
  const names = arg('lanes', 'ford_ne,ford_sw').split(',');
  const lanes = lanePoints(mapId, names);
  const from = Number(arg('seed-from', '0'));
  const n = Number(arg('seeds', '48'));
  const capTicks = Number(arg('cap', '2100')) * 20;
  const armourLeft = arg('armour-left', 'true') === 'true';
  const drop = arg('drop', '').split(',').filter((x) => x !== '');
  const cells = arg('cells', 'WF0,EF0,WS0,ES0').split(',').map(parseCell);
  console.log(`versus:factor (report only): ${mapId}, lanes ${names.join('/')}, armour ${armourLeft ? 'left' : 'right'}, seeds ${from}..${from + n - 1}${drop.length > 0 ? `, without ${drop.join(',')}` : ''}`);
  let mismatches = 0;
  for (const cell of cells) {
    const tally: Record<FactorResult, number> = { split: 0, blob: 0, draw: 0 };
    for (let k = 0; k < n; k++) {
      const w = buildFactorWorld(mapId, seedOf(from + k), cell, lanes, armourLeft, drop);
      mismatches += w.mismatches;
      tally[playFactor(w, mapId, capTicks)]++;
    }
    const share = (100 * tally.split) / Math.max(1, tally.split + tally.blob);
    console.log(`  ${cellCode(cell)} (splitter ${cell.seat === 'W' ? 'west' : 'east'}, spawned ${cell.first ? 'first' : 'second'}, side ${cell.side}): splitter ${tally.split} / blob ${tally.blob} / draw ${tally.draw}, share ${share.toFixed(1)}%`);
  }
  console.log(`placement half-turn mismatches: ${mismatches}`);
  return mismatches === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main();
