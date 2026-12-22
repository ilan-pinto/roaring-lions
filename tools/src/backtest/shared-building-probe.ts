// GH-3032: how often do two enemy sides share a building, and how often do routed men sit inside one?
//
// REPORT-ONLY. It changes no rule. It wraps `Sim.prototype.tick` and, every 20 ticks (1 s), reads the garrison
// table of the sim that just ticked:
//   mixed    structures that hold a living side-0 man AND a living side-1 man at once;
//   routed   living men that are routed and still garrisoned;
// and counts the SECONDS each held, per sim. A sim is one run; the label is the run's id.
//
//   tsx src/backtest/shared-building-probe.ts missions            the shipped missions, each played by its scripted plan (the `pnpm playtest` plans)
//   tsx src/backtest/shared-building-probe.ts versus [seeds=8]    placed-force versus, every fair map, KDF/KDF, KDF/Sarim, Sarim/KDF
//
// What it cannot say: no scripted plan issues a `garrison` command, so the MIXED figure is zero by construction there; the ROUTED figure is a real measurement. A versus figure is two
// attack-moving blobs, which garrison nothing, so a versus figure is zero by construction and only shows the sampler runs on those worlds.
import { fx, Sim, TICKS_PER_SECOND, type UnitTypeJson } from '@lions/sim';

interface Tally {
  /** The mission id, read from the runtime on the first mission event; '' for a sim no runtime drives. */
  label: string;
  seconds: number;
  mixedSeconds: number;
  mixedMax: number;
  mixedStructures: Set<number>;
  routedInSeconds: number;
  routedInMax: number;
  routedIds: Set<number>;
}
const tallies = new Map<Sim, Tally>();
const order: Sim[] = [];
const proto = Sim.prototype as unknown as { tick: (this: Sim) => unknown };
const realTick = proto.tick;
proto.tick = function (this: Sim) {
  const out = realTick.call(this);
  if (this.tickCount % TICKS_PER_SECOND === 0) sample(this);
  return out;
};

function sample(sim: Sim): void {
  let t = tallies.get(sim);
  if (t === undefined) {
    t = { label: '', seconds: 0, mixedSeconds: 0, mixedMax: 0, mixedStructures: new Set(), routedInSeconds: 0, routedInMax: 0, routedIds: new Set() };
    tallies.set(sim, t);
    order.push(sim);
  }
  t.seconds++;
  const st = sim.state;
  const seen = new Map<number, number>(); // structure -> bit0 side 0, bit1 side 1
  let routedIn = 0;
  for (let i = 0; i < sim.entityCount; i++) {
    if (st.alive[i] === 0) continue;
    const s = st.garrisonedIn[i];
    if (s < 0) continue;
    const side = st.side[i];
    if (side <= 1) seen.set(s, (seen.get(s) ?? 0) | (1 << side));
    if (st.routed[i] === 1) {
      routedIn++;
      t.routedIds.add(i);
    }
  }
  let mixed = 0;
  for (const [s, bits] of seen) {
    if (bits === 3) {
      mixed++;
      t.mixedStructures.add(s);
    }
  }
  if (mixed > 0) t.mixedSeconds++;
  if (mixed > t.mixedMax) t.mixedMax = mixed;
  if (routedIn > 0) t.routedInSeconds++;
  if (routedIn > t.routedInMax) t.routedInMax = routedIn;
}


/** The probe's own self-check (exit 2): a house built to hold both sides, and one built to hold a routed man, must
 *  read as such. A table of zeros from a sampler that cannot see either case would look exactly like "never happens". */
function selfCheck(): void {
  const weapon = { id: 'rifles', type: 'small_arms', range_tiles: 8, effective_range_tiles: 6.4, accuracy: 0.6, penetration: 8, damage: 15, suppression: 50, rof_per_min: 300 };
  const rifles: UnitTypeJson = {
    id: 'pc_rifles', role: 'infantry', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } }, mobility: { speed_tiles_s: 1.6 },
    sensors: { optics: 1, sight_tiles: 10, signature: 0.6 }, abilities: ['garrison'], weapons: [weapon],
  };
  const sim = new Sim({ seed: 3, width: 48, height: 32, capacity: 16 });
  const house = sim.addStructureType({ id: 'pc_house', name: 'House', hp_per_tile: 260, garrison_slots: 2, rubble_cover: 2 });
  const u = sim.addUnitType(rifles);
  const s = sim.addStructure(house, [10, 11].flatMap((y) => [20, 21].map((x) => y * sim.width + x)));
  const a = sim.spawn(u, 0, fx.from(17.5), fx.from(10.5));
  const b = sim.spawn(u, 1, fx.from(24.5), fx.from(10.5));
  for (const id of [a, b]) {
    sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
    for (let k = 0; k < 400 && sim.state.garrisonedIn[id] !== s; k++) sim.tick();
  }
  for (let k = 0; k < 5 * TICKS_PER_SECOND; k++) sim.tick();
  const t = tallies.get(sim);
  if (t === undefined || t.mixedSeconds < 3 || t.mixedStructures.size !== 1) throw new Error(`self-check: a house holding both sides did not read as mixed (${JSON.stringify(t && { m: t.mixedSeconds, h: t.mixedStructures.size })})`);
  const sim2 = new Sim({ seed: 3, width: 48, height: 32, capacity: 16 });
  const h2 = sim2.addStructureType({ id: 'pc_house', name: 'House', hp_per_tile: 260, garrison_slots: 2, rubble_cover: 2 });
  const u2 = sim2.addUnitType(rifles);
  const s2 = sim2.addStructure(h2, [10, 11].flatMap((y) => [20, 21].map((x) => y * sim2.width + x)));
  const holder = sim2.spawn(u2, 1, fx.from(24.5), fx.from(10.5));
  const foe = sim2.spawn(u2, 0, fx.from(14.5), fx.from(10.5));
  sim2.debugDisableFirepower(foe);
  sim2.queueCommand({ kind: 'garrison', ids: [holder], structure: s2 });
  for (let k = 0; k < 400 && sim2.state.garrisonedIn[holder] !== s2; k++) sim2.tick();
  for (let k = 0; k < 40 * TICKS_PER_SECOND; k++) {
    sim2.identifyTo(1, foe);
    sim2.debugSuppress(holder, 0x7fffffff);
    sim2.tick();
  }
  const t2 = tallies.get(sim2);
  if (t2 === undefined || t2.routedInSeconds < 3) throw new Error(`self-check: a routed man inside a house did not read (${t2?.routedInSeconds})`);
  if (t2.mixedSeconds !== 0) throw new Error('self-check: a house holding one side read as mixed');
  tallies.delete(sim);
  tallies.delete(sim2);
  order.splice(0, order.length);
}

async function missionsArm(): Promise<void> {
  const { tapMissionEvents } = await import('./playtest-run');
  // Every sim a mission run drives, the scripted plans AND the seed sweeps (passive, naive, sensible and optimal rungs).
  tapMissionEvents((_evs, rt, sim) => {
    const t = tallies.get(sim);
    if (t !== undefined && t.label === '') t.label = (rt as unknown as { mission: { id: string } }).mission.id;
  });
  await import('./playtest'); // runs every scripted plan and sweep at import, as `pnpm playtest` does
  console.log('\n== shipped missions: every run `pnpm playtest` makes, grouped by mission ==');
  const by = new Map<string, { runs: number; mixed: number; routed: number; mixedSeconds: number; routedSeconds: number }>();
  let all = 0;
  for (const sim of order) {
    const t = tallies.get(sim);
    if (t === undefined || t.label === '') continue;
    all++;
    const r = by.get(t.label) ?? { runs: 0, mixed: 0, routed: 0, mixedSeconds: 0, routedSeconds: 0 };
    r.runs++;
    if (t.mixedSeconds > 0) r.mixed++;
    if (t.routedInSeconds > 0) r.routed++;
    r.mixedSeconds += t.mixedSeconds;
    r.routedSeconds += t.routedInSeconds;
    by.set(t.label, r);
  }
  let withMixed = 0;
  let withRouted = 0;
  for (const [id, r] of [...by].sort()) {
    console.log(`${id.padEnd(40)} runs ${String(r.runs).padStart(4)} | mixed in ${String(r.mixed).padStart(3)} (${r.mixedSeconds} s) | routed inside in ${String(r.routed).padStart(3)} (${r.routedSeconds} s)`);
    if (r.mixed > 0) withMixed++;
    if (r.routed > 0) withRouted++;
  }
  console.log(`\nmissions ${by.size}, runs ${all} (of ${order.length} sims sampled): missions with two sides in one house ${withMixed}, with routed men inside ${withRouted}`);
}

async function versusArm(seeds: number): Promise<void> {
  const { play, seedOf } = await import('./versus-probe');
  const { VERSUS_FAIR_MAPS } = await import('@lions/net');
  console.log(`\n== versus placed-force, ${seeds} seeds a cell, 10-minute cap ==`);
  for (const map of VERSUS_FAIR_MAPS) {
    for (const arr of [['kdf', 'kdf'], ['kdf', 'sarim'], ['sarim', 'kdf']] as const) {
      const first = order.length;
      for (let n = 0; n < seeds; n++) play(map as never, arr, seedOf(n));
      const ts = order.slice(first).map((s) => tallies.get(s)).filter((t): t is Tally => t !== undefined);
      const m = ts.filter((t) => t.mixedSeconds > 0).length;
      const r = ts.filter((t) => t.routedInSeconds > 0).length;
      const ms = ts.reduce((a, t) => a + t.mixedSeconds, 0);
      const rs = ts.reduce((a, t) => a + t.routedInSeconds, 0);
      console.log(`${(map + ' ' + arr.join('/')).padEnd(34)} games ${ts.length}: mixed in ${m}, routed inside in ${r} | mixed ${ms} s, routed-inside ${rs} s`);
    }
  }
}

const arm = process.argv[2];
if (arm === 'missions' || arm === 'versus') {
  try {
    selfCheck();
    console.log('self-check: a mixed house and a routed man inside both read');
  } catch (e) {
    console.log(String(e));
    process.exit(2);
  }
}
if (arm === 'missions') await missionsArm();
else if (arm === 'versus') await versusArm(Number(process.argv[3] ?? 8));
else {
  console.log('usage: shared-building-probe.ts missions | versus [seeds]');
  process.exitCode = 2;
}
