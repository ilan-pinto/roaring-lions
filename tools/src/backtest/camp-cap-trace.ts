// A cap-game tracer for the camp win mode (GH-2376, part of GH-1626). REPORT-ONLY, changes nothing.
//
// The versus probe's passive cell ("the passive seat must lose, before the cap") reads a game that ran to the cap with the
// camp still standing as `by: 'cap'`. This replays ONE such game with the probe's own loop (the same `campOrder` every
// ORDER_EVERY_TICKS, the same `matchTick`, the same decision cadence and `outcomeOf`) and answers, from the sim's own
// events and arrays: which attacker units got within reach of the camp and when, who died when and to whom, what the camp
// lost, and the tick the attacker had no armed unit left (the wipe).
//
//   npx tsx tools/src/backtest/camp-cap-trace.ts --map=wadi_tarfan --scan=42000:192      list the cap seeds of a block
//   npx tsx tools/src/backtest/camp-cap-trace.ts --map=wadi_tarfan --seed=42005          trace one seed (the n of `seedOf(n)`)
//   flags: --passive=<0|1> the END that issues no order (0 = west/friendly, default); --reach=<tiles> default 8
//
// The loop is the same as `playMode`'s, pinned against it: `traceCampGame` returns the finish `playMode` returns for the same
// seeds (the test compares them). It skips `playMode`'s post-loop `outcomeOf`, which is safe only while the cap is a multiple of
// DECIDE_EVERY_TICKS (the loop's last tick is then a decision tick); `traceCampGame` throws if it is not.
import { fileURLToPath } from 'node:url';
import { versusModes, type MapId } from '@lions/data';
import { matchCapTicksOf } from '@lions/net';
import { fx } from '@lions/sim';
import { armedStanding, effectiveCapTicks, goalsOf, outcomeOf, unitCost } from '../../../packages/app/src/net/outcome';
import { buildMatchWorld, matchTick } from '../../../packages/app/src/net/match-world';
import { campOrder, modeConfig, playMode, type ModeFinish } from './versus-modes';
import { DECIDE_EVERY_TICKS, ORDER_EVERY_TICKS, seedOf } from './versus-probe';

export interface DeathRow { tick: number; id: number; side: 0 | 1; type: string; by: number; byType: string; weapon: string; atX: number; atY: number }
export interface ArrivalRow { id: number; type: string; tick: number }
export interface CampTrace {
  seedIndex: number;
  seed: number;
  /** The finish, as the probe's `playMode` reads it. */
  by: ModeFinish;
  winner: 0 | 1 | null;
  ticks: number;
  /** The first decision tick on which a side had no armed unit (the probe's own `wipeTick`), or null. */
  wipeTick: number | null;
  /** Which side was wiped on that tick: the attacker (the side that took orders) or the passive side. */
  wipedSide: 0 | 1 | null;
  /** Attacker units that came within `reach` tiles of the passive camp's exit, in arrival order. */
  arrivals: ArrivalRow[];
  /** Attacker units that never got there before they died or the game ended. */
  neverArrived: ArrivalRow[];
  deaths: DeathRow[];
  /** The camp: max hp, the lowest it reached and where it ended; the hits it took by attacker type and the tick of the last one. */
  camp: { maxHp: number; minHp: number; endHp: number; hitsByType: Record<string, number>; lastHitTick: number | null };
  /** The first tick any unit of either side held a target (`curTarget` set). */
  firstContactTick: number | null;
  /** Orders the attacker was given (one per ORDER_EVERY_TICKS while it had a living unit) and how many ticks the game ran after the wipe. */
  orderRounds: number;
  ticksAfterWipe: number | null;
}

export interface TraceOptions { passive?: 0 | 1; reach?: number }

/** A casualty on the ground is a unit type of its own (`hull.wounds`); it is not part of the force that marched. */
const WOUNDED = 'wounded_kdf';
const tiles = (v: number): number => fx.toNumber(v);

/** Replays one camp game with the passive END issuing no order, and reads it back. */
export function traceCampGame(mapId: MapId, seedIndex: number, opts: TraceOptions = {}): CampTrace {
  const passive = opts.passive ?? 0;
  const reach = opts.reach ?? 8;
  const config = modeConfig(mapId, 'camp', seedOf(seedIndex));
  const w = buildMatchWorld(config);
  const sim = w.sim;
  const st = sim.state;
  const goals = goalsOf(w);
  const sideOfEnd: [0 | 1, 0 | 1] = [w.endOfSide[0] === 'friendly' ? 0 : 1, w.endOfSide[0] === 'friendly' ? 1 : 0];
  const passiveSide = sideOfEnd[passive];
  const attackerSide: 0 | 1 = passiveSide === 0 ? 1 : 0;
  const campEnd = passive === 0 ? 'friendly' : 'hostile';
  const campFile = versusModes[mapId]?.camps?.[campEnd];
  if (campFile === undefined) throw new Error(`camp-cap-trace: ${mapId} has no camp at its ${campEnd} end`);
  const camp = sim.structureAt(campFile.at[0], campFile.at[1]);
  if (camp < 0) throw new Error('camp-cap-trace: no structure stands on the camp');
  const [ex, ey] = sim.structureExit(camp).map(tiles);
  const maxHp = sim.structures.maxHp[camp] / 65536;
  const cap = matchCapTicksOf(config);
  if (cap % DECIDE_EVERY_TICKS !== 0) throw new Error('camp-cap-trace: the cap is not a decision tick, so playMode\'s post-loop outcomeOf would differ');
  const typeOf = (i: number): string => sim.unitTypes[st.typeIdx[i]].id;

  const arrived = new Map<number, ArrivalRow>();
  const arrivals: ArrivalRow[] = [];
  const deaths: DeathRow[] = [];
  const hitsByType: Record<string, number> = {};
  let minHp = maxHp;
  let lastHitTick: number | null = null;
  let firstContactTick: number | null = null;
  let wipeTick: number | null = null;
  let wipedSide: 0 | 1 | null = null;
  let orderRounds = 0;
  let by: ModeFinish = 'cap';
  let winner: 0 | 1 | null = null;
  let ticks = cap;
  const attackers = (): number[] => {
    const out: number[] = [];
    for (let i = 0; i < sim.entityCount; i++) if (st.alive[i] === 1 && st.side[i] === attackerSide && typeOf(i) !== WOUNDED) out.push(i);
    return out;
  };
  const initial = attackers().map((id) => ({ id, type: typeOf(id), tick: -1 }));
  const reachSq = reach * reach;

  for (let t = 0; t < cap; t++) {
    if (t % ORDER_EVERY_TICKS === 0) {
      if (attackers().length > 0) orderRounds++;
      campOrder(w, mapId, passiveSide);
    }
    const ev = matchTick(w).sim;
    for (const e of ev) {
      if (e.kind === 'destroyed') {
        const side = st.side[e.entity] as 0 | 1;
        if (side !== 0 && side !== 1) continue;
        deaths.push({ tick: e.tick, id: e.entity, side, type: typeOf(e.entity), by: e.by, byType: e.by >= 0 ? typeOf(e.by) : '-', weapon: e.weaponId ?? '-', atX: Math.round(tiles(st.posX[e.entity])), atY: Math.round(tiles(st.posY[e.entity])) });
      } else if (e.kind === 'structureHit' && e.structure === camp) {
        const k = e.by >= 0 ? typeOf(e.by) : '-';
        hitsByType[k] = (hitsByType[k] ?? 0) + 1;
        lastHitTick = e.tick;
      }
    }
    const hp = sim.structures.hp[camp] / 65536;
    if (hp < minHp) minHp = hp;
    for (let i = 0; i < sim.entityCount; i++) {
      if (st.alive[i] !== 1) continue;
      if (firstContactTick === null && st.curTarget[i] >= 0) firstContactTick = sim.tickCount;
      if (st.side[i] !== attackerSide || arrived.has(i) || typeOf(i) === WOUNDED) continue;
      const dx = tiles(st.posX[i]) - ex;
      const dy = tiles(st.posY[i]) - ey;
      if (dx * dx + dy * dy <= reachSq) {
        const row = { id: i, type: typeOf(i), tick: sim.tickCount };
        arrived.set(i, row);
        arrivals.push(row);
      }
    }
    if (sim.tickCount % DECIDE_EVERY_TICKS === 0) {
      if (wipeTick === null) {
        const a = armedStanding(sim, attackerSide);
        const p = armedStanding(sim, passiveSide);
        if (!a || !p) { wipeTick = sim.tickCount; wipedSide = !a ? attackerSide : passiveSide; }
      }
      const o = outcomeOf(sim, sim.tickCount, unitCost, undefined, effectiveCapTicks(config, sim, cap), goals);
      if (o.kind !== 'ongoing') {
        by = o.by === 'objective' || o.by === 'annihilation' || o.by === 'mutual' || o.by === 'stalemate' ? o.by : 'cap';
        winner = o.kind === 'won' ? (sideOfEnd.indexOf(o.side) as 0 | 1) : null;
        ticks = sim.tickCount;
        break;
      }
    }
  }
  return {
    seedIndex, seed: seedOf(seedIndex), by, winner, ticks, wipeTick, wipedSide, arrivals,
    neverArrived: initial.filter((u) => !arrived.has(u.id)),
    deaths, camp: { maxHp, minHp, endHp: sim.structures.hp[camp] / 65536, hitsByType, lastHitTick },
    firstContactTick, orderRounds, ticksAfterWipe: wipeTick === null ? null : ticks - wipeTick,
  };
}

/** The seeds of `from .. from+n-1` whose passive-END game the probe reads as `by: 'cap'`. Uses the probe's own `playMode`. */
export function scanCapSeeds(mapId: MapId, from: number, n: number, passive: 0 | 1 = 0): number[] {
  const out: number[] = [];
  for (let k = from; k < from + n; k++) if (playMode(mapId, 'camp', seedOf(k), { passive }).by === 'cap') out.push(k);
  return out;
}

export function describeTrace(t: CampTrace): string {
  const s = (v: number): string => (v / 20).toFixed(0);
  const lines = [
    `seed index ${t.seedIndex} (seed ${t.seed}): by ${t.by}, winner end ${t.winner}, ${t.ticks} ticks (${s(t.ticks)} s)`,
    `first contact (any unit holds a target): tick ${t.firstContactTick}; attacker order rounds ${t.orderRounds}`,
    `camp ${t.camp.maxHp} hp: lowest ${t.camp.minHp.toFixed(0)}, at the end ${t.camp.endHp.toFixed(0)}, last hit tick ${t.camp.lastHitTick}, hits by type ${JSON.stringify(t.camp.hitsByType)}`,
    `wipe: ${t.wipeTick === null ? 'none' : `side ${t.wipedSide} had no armed unit at tick ${t.wipeTick}; the game ran ${t.ticksAfterWipe} ticks more`}`,
    `attackers within reach of the camp exit: ${t.arrivals.map((a) => `${a.type}#${a.id}@${a.tick}`).join(' ') || 'none'}`,
    `never within reach: ${t.neverArrived.map((a) => `${a.type}#${a.id}`).join(' ') || 'none'}`,
    'deaths (tick id type side <- killer, weapon, at tile):',
    ...t.deaths.map((d) => `  ${d.tick} #${d.id} ${d.type} side ${d.side} <- ${d.byType}#${d.by} ${d.weapon} @${d.atX},${d.atY}`),
  ];
  return lines.join('\n');
}

function flag(args: readonly string[], name: string): string | undefined {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a === undefined ? undefined : a.slice(name.length + 3);
}

export function main(args: readonly string[] = process.argv.slice(2)): number {
  const mapId = (flag(args, 'map') ?? 'wadi_tarfan') as MapId;
  const passive = Number(flag(args, 'passive') ?? 0) === 1 ? 1 : 0;
  const scan = flag(args, 'scan');
  if (scan !== undefined) {
    const [from, n] = scan.split(':').map(Number);
    if (!Number.isInteger(from) || !Number.isInteger(n) || n < 1) throw new Error('--scan=<from>:<n>');
    const caps = scanCapSeeds(mapId, from, n, passive);
    console.log(`${mapId} camp, passive end ${passive}, seeds ${from}..${from + n - 1}: ${caps.length} of ${n} ran to the cap`);
    console.log(caps.join(' '));
    return 0;
  }
  const seed = Number(flag(args, 'seed'));
  if (!Number.isInteger(seed)) throw new Error('--seed=<n> or --scan=<from>:<n>');
  const reach = flag(args, 'reach');
  console.log(describeTrace(traceCampGame(mapId, seed, { passive, ...(reach === undefined ? {} : { reach: Number(reach) }) })));
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main();
