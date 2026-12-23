// The civilian same-burst probe (GH-2975): a civilian a blast puts down IN PLACE keeps his id, so a later pass of the SAME blast used to reach
// him and destroy a man who was already down. On the shipped `civilians` JSON, over 17 seeds, how many of the civilians a round put down
// did that same round then destroy?
//
//   pnpm civilian-burst:probe [-- --seeds=17]
//
// REPORT-ONLY: it prints a table and exits 0 whatever it says. Five hand-placed worlds, one per splash path that can down a man in place,
// each on the shipped unit JSON (`civilians`, `spg_cluster`, `mortar_crew`, `technical`, `loiter_drone`, `roadside_charge`, the infantry caller):
//   salvo     a `spg_cluster` fires one bomblet salvo at a tank with eight civilians (30 hp each) standing round it;
//   kamikaze  a `loiter_drone` strikes a `technical` (30 hp) with three civilians (30 hp) aboard: the bail-out downs them, then the splash;
//   device    a `technical` (30 hp) with three civilians aboard drives onto a `roadside_charge`;
//   shell     a `mortar_crew` fires a shell at a `technical` (30 hp) with three civilians (30 hp) aboard: an ordinary direct hit, the splash after it;
//   strike    a called air strike on a `technical` (30 hp) carrying three civilians (30 hp), the carrier first in id order.
// "Own round" is the same tick: each world holds one round, so a civilian destroyed on the tick he went down was destroyed by the round that
// put him there. A man the round never put down is not counted; a seed where nobody went down reads 0 down and 0 killed.
import { deviceTypes, units } from '@lions/data';
import { Sim, type SimEvent, type UnitTypeJson } from '@lions/sim';
import { isMain } from '../../is-main.mjs';

const at = (n: number): number => Math.round(n * 65536);
const U = (id: keyof typeof units): UnitTypeJson => units[id] as unknown as UnitTypeJson;

export interface Burst {
  /** Civilians put down in place. */
  readonly down: number;
  /** Of those, destroyed on the very tick they went down. */
  readonly sameRound: number;
}

/** Reads `woundedDown` and `destroyed` events of the civilians `ids` into a `Burst`. */
export function readBurst(events: readonly SimEvent[], ids: ReadonlySet<number>): Burst {
  const down = new Map<number, number>();
  let sameRound = 0;
  for (const e of events) {
    if (e.kind === 'woundedDown' && ids.has(e.entity)) down.set(e.entity, e.tick);
    else if (e.kind === 'destroyed' && ids.has(e.entity) && down.get(e.entity) === e.tick) sameRound++;
  }
  return { down: down.size, sameRound };
}

function runTicks(sim: Sim, ticks: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) for (const e of sim.tick()) out.push(e);
  return out;
}

/** Eight civilians round a tank, a bomblet salvo on it. */
export function salvo(seed: number): Burst {
  const sim = new Sim({ seed, width: 40, height: 16, capacity: 64 });
  const civ = sim.addUnitType(U('civilians'));
  const lavi = sim.addUnitType(U('mbt_lavi'));
  const gun = sim.addUnitType(U('spg_cluster'));
  const tank = sim.spawn(lavi, 0, at(20.5), at(8.5));
  sim.spawn(gun, 1, at(34.5), at(8.5));
  sim.identifyTo(1, tank); // an indirect gun fires at what its side has identified
  const ids = new Set<number>();
  for (let k = 0; k < 8; k++) {
    const id = sim.spawn(civ, 0, at(19.5 + (k % 4) * 0.7), at(7.5 + Math.floor(k / 4) * 0.7));
    sim.state.hp[id] = at(30);
    ids.add(id);
  }
  return readBurst(runTicks(sim, 1500), ids);
}

/** A weak carrier (30 hp) holding three hurt civilians (30 hp): the bail-out of its destruction downs them. */
function loadedCarrier(sim: Sim, side: number, x: number, y: number): { carrier: number; ids: Set<number> } {
  const tech = sim.addUnitType(U('technical'));
  const civ = sim.addUnitType(U('civilians'));
  const carrier = sim.spawn(tech, side, at(x), at(y));
  sim.state.hp[carrier] = at(30);
  const ids = new Set<number>();
  for (let k = 0; k < 3; k++) {
    const id = sim.spawn(civ, side, at(x), at(y));
    if (sim.embarkAtSpawn(carrier, id)) {
      sim.state.hp[id] = at(30);
      ids.add(id);
    }
  }
  return { carrier, ids };
}

export function kamikaze(seed: number): Burst {
  const sim = new Sim({ seed, width: 40, height: 16, capacity: 64 });
  const { ids } = loadedCarrier(sim, 0, 20.5, 8.5);
  sim.spawn(sim.addUnitType(U('loiter_drone')), 1, at(30.5), at(8.5));
  return readBurst(runTicks(sim, 400), ids);
}

export function shell(seed: number): Burst {
  const sim = new Sim({ seed, width: 40, height: 16, capacity: 64 });
  const { carrier, ids } = loadedCarrier(sim, 0, 20.5, 8.5);
  sim.spawn(sim.addUnitType(U('mortar_crew')), 1, at(30.5), at(8.5));
  sim.identifyTo(1, carrier);
  return readBurst(runTicks(sim, 900), ids);
}

export function device(seed: number): Burst {
  const sim = new Sim({ seed, width: 24, height: 12, capacity: 32 });
  for (const t of deviceTypes) sim.addDeviceType(t);
  sim.addDevice('roadside_charge', 8, 3, 1);
  const { carrier, ids } = loadedCarrier(sim, 0, 5.5, 3.5);
  sim.tick();
  sim.queueCommand({ kind: 'move', ids: [carrier], x: at(14.5), y: at(3.5) });
  return readBurst(runTicks(sim, 400), ids);
}

export function strike(seed: number): Burst {
  const sim = new Sim({ seed, width: 48, height: 32, capacity: 32 });
  const { ids } = loadedCarrier(sim, 1, 24.5, 16.5);
  const caller = sim.spawn(sim.addUnitType(U('inf_squad')), 0, at(5.5), at(5.5));
  sim.queueCommand({ kind: 'callStrike', caller, x: at(24.5), y: at(16.5) });
  return readBurst(runTicks(sim, 400), ids);
}

const WORLDS: readonly [string, (seed: number) => Burst][] = [
  ['salvo', salvo],
  ['kamikaze', kamikaze],
  ['shell', shell],
  ['device', device],
  ['strike', strike],
];

export function main(argv: readonly string[], out: (line: string) => void): 0 {
  const n = Number(argv.find((a) => a.startsWith('--seeds='))?.slice(8) ?? 17);
  const seeds = Array.from({ length: n }, (_, k) => k + 1);
  out(`civilian same-burst probe: ${n} seeds, shipped unit JSON, report-only`);
  out('world     down  killed by own round  seeds with one');
  for (const [name, world] of WORLDS) {
    let down = 0;
    let killed = 0;
    let seedsHit = 0;
    for (const s of seeds) {
      const b = world(s);
      down += b.down;
      killed += b.sameRound;
      if (b.sameRound > 0) seedsHit++;
    }
    out(`${name.padEnd(9)} ${String(down).padStart(4)}  ${String(killed).padStart(18)}  ${seedsHit}/${n}`);
  }
  return 0;
}

if (isMain(import.meta.url, process.argv[1])) {
  process.exitCode = main(process.argv.slice(2), (line) => console.log(line));
}
