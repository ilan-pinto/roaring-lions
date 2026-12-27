// GH-3031 S1, the pass bar for the dead-ground rule. Report-only: it prints tables and decides nothing.
// Run: pnpm --filter @lions/tools exec tsx src/backtest/breach-probes.ts [--seeds=20] [--first=301] [--clock=5] [--unit=tzinah|demo] [--verbose]
//
// One 2x2 `house` on open ground with one `sarim_rifles` confirmed inside; the breaching unit is the Tzinah team
// (`breach_team`, given the ability S4 will author) or the shipped demo squad (`--unit=demo`), at `--clock` seconds
// (default 5, the lead's ruling of 22 Dec 2026); 20 seeds an arm, 60 s cap. "Set" is the `structureBreached` event. Every run records why it ended as it did,
// and what each enemy cell fired at the team, so an arm cannot pass for the wrong reason.
import { Sim, fx, TICKS_PER_SECOND, type UnitTypeJson } from '@lions/sim';
import { structures, units } from '@lions/data';
import { isMain } from '../../is-main.mjs';

const W = 40;
const CAP_TICKS = 60 * TICKS_PER_SECOND;
const HOUSE: readonly [number, number] = [20, 20]; // the held house: tiles 20..21 x 20..21, centroid (21, 21)
const NEXT: readonly [number, number] = [15, 20]; // "the next house": 3 open tiles of street (x 17..19) between
const SMOKE_AT: readonly [number, number] = [18.5, 21]; // the middle of that street

/** A second cell: in a 2x2 house whose top-left tile is given, or in the open at a point (hold stance). */
type Second = { house: readonly [number, number] } | { open: readonly [number, number] };
interface Arm {
  name: string;
  start: readonly [number, number];
  nextHouse: boolean;
  smoke: boolean;
  second: readonly Second[];
}

const BEHIND: readonly [number, number] = [14.5, 21];
const OPEN8: readonly [number, number] = [12, 21];
const S4: Second = { house: [18, 25] }; // the street's south end: its north wall is 3 tiles from where the team stops
const S2: Second = { house: [18, 24] }; // one tile nearer
const S7: Second = { house: [18, 28] };
const N4: Second = { house: [18, 16] };
const OPEN_N: Second = { open: [18.5, 15.5] };
const OPEN_S: Second = { open: [18.5, 25.5] };
const ARMS: readonly Arm[] = [
  { name: 'A  behind the next house, own smoke, 1 cell', start: BEHIND, nextHouse: true, smoke: true, second: [] },
  { name: 'A- behind the next house, NO smoke, 1 cell', start: BEHIND, nextHouse: true, smoke: false, second: [] },
  { name: 'B  open ground, 8 tiles, no smoke, 1 cell', start: OPEN8, nextHouse: false, smoke: false, second: [] },
  { name: 'B+ open ground, 8 tiles, own smoke, 1 cell', start: OPEN8, nextHouse: false, smoke: true, second: [] },
  { name: 'C1 A + 2nd cell, house 3 tiles south', start: BEHIND, nextHouse: true, smoke: true, second: [S4] },
  { name: 'C2 A + 2nd cell, house 2 tiles south', start: BEHIND, nextHouse: true, smoke: true, second: [S2] },
  { name: 'C3 A + 2nd cell, house 6 tiles south', start: BEHIND, nextHouse: true, smoke: true, second: [S7] },
  { name: 'C4 A + 2nd cell in the open, 6 tiles north', start: BEHIND, nextHouse: true, smoke: true, second: [OPEN_N] },
  { name: 'C5 A + 2nd cell in the open, 3 tiles south', start: BEHIND, nextHouse: true, smoke: true, second: [OPEN_S] },
  { name: 'C6 A + cells in houses south AND north', start: BEHIND, nextHouse: true, smoke: true, second: [S4, N4] },
  { name: 'C7 B+ (open, smoke) + 2nd cell, house 3 south', start: OPEN8, nextHouse: false, smoke: true, second: [S4] },
  { name: 'C1- as C1 with NO smoke', start: BEHIND, nextHouse: true, smoke: false, second: [S4] },
];

interface Run {
  set: boolean;
  reached: boolean;
  why: 'set' | 'killed' | 'routed' | 'pinned' | 'never reached' | 'timeout at the wall';
  killer: 'inside' | 'second' | '-';
  arriveTick: number;
  setTick: number;
  shotsInside: number; // fire events by the cell inside, at the team
  shotsInsideOnClock: number; // ... while the team's breach clock was running (must be 0 with the rule)
  shotsSecond: number;
  houseStands: boolean;
}

function block(sim: Sim, type: number, [x, y]: readonly [number, number]): number {
  return sim.addStructure(type, [y * W + x, y * W + x + 1, (y + 1) * W + x, (y + 1) * W + x + 1]);
}

type Breacher = 'tzinah' | 'demo';

function run(arm: Arm, seed: number, clockS: number, unit: Breacher): Run {
  const sim = new Sim({ seed, width: W, height: W, capacity: 32, breach: true });
  const house = sim.addStructureType(structures.house as Parameters<typeof sim.addStructureType>[0]);
  // The shipped Tzinah team plus what S4 will author (the `breach` ability and its clock), or the shipped demo squad, which
  // already carries the ability, at the clock under test.
  const breacher: UnitTypeJson =
    unit === 'demo'
      ? { ...units.demo_squad, breach_time_s: clockS }
      : { ...units.breach_team, abilities: [...units.breach_team.abilities, 'breach'], breach_time_s: clockS };
  const team = sim.addUnitType(breacher);
  const rifles = sim.addUnitType(units.sarim_rifles);
  const target = block(sim, house, HOUSE);
  if (arm.nextHouse) block(sim, house, NEXT);

  const inside = sim.spawn(rifles, 1, fx.from(22.5), fx.from(20.5));
  sim.queueCommand({ kind: 'garrison', ids: [inside], structure: target });
  const seconds: number[] = [];
  const secondHouses: number[] = [];
  for (const sec of arm.second) {
    if ('house' in sec) {
      const h = block(sim, house, sec.house);
      const id = sim.spawn(rifles, 1, fx.from(sec.house[0] + 2.5), fx.from(sec.house[1] + 0.5));
      sim.queueCommand({ kind: 'garrison', ids: [id], structure: h });
      seconds.push(id);
      secondHouses.push(h);
    } else {
      const id = sim.spawn(rifles, 1, fx.from(sec.open[0]), fx.from(sec.open[1]));
      sim.queueCommand({ kind: 'setStance', ids: [id], stance: 'hold' });
      seconds.push(id);
      secondHouses.push(-1);
    }
  }
  const allIn = (): boolean =>
    sim.state.garrisonedIn[inside] === target && seconds.every((id, k) => secondHouses[k] < 0 || sim.state.garrisonedIn[id] === secondHouses[k]);
  for (let k = 0; k < 400 && !allIn(); k++) sim.tick();
  if (!allIn()) throw new Error(`${arm.name} seed ${seed}: a cell never got inside`);

  const t = sim.spawn(team, 0, fx.from(arm.start[0]), fx.from(arm.start[1]));
  if (arm.smoke) sim.queueCommand({ kind: 'smoke', ids: [t], x: fx.from(SMOKE_AT[0]), y: fx.from(SMOKE_AT[1]) });
  sim.queueCommand({ kind: 'demolish', ids: [t], structure: target, mode: 'breach' });

  const r: Run = {
    set: false, reached: false, why: 'never reached', killer: '-', arriveTick: -1, setTick: -1,
    shotsInside: 0, shotsInsideOnClock: 0, shotsSecond: 0, houseStands: true,
  };
  let routed = false;
  for (let k = 0; k < CAP_TICKS; k++) {
    const clockBefore = sim.demolitionProgress(t) > 0;
    const events = sim.tick();
    for (const e of events) {
      if (e.kind === 'fire' && e.target === t) {
        if (e.shooter === inside) {
          r.shotsInside++;
          if (clockBefore) r.shotsInsideOnClock++;
        } else if (seconds.includes(e.shooter)) r.shotsSecond++;
      } else if (e.kind === 'destroyed' && e.entity === t) {
        r.killer = e.by === inside ? 'inside' : seconds.includes(e.by) ? 'second' : '-';
      } else if (e.kind === 'routed' && e.entity === t) routed = true;
      else if (e.kind === 'structureBreached' && e.structure === target && e.by === t) {
        r.set = true;
        r.setTick = k;
      } else if (e.kind === 'structureDestroyed' && e.structure === target) r.houseStands = false;
    }
    if (!r.reached && sim.state.alive[t] === 1) {
      // As the sim measures reach: 2 tiles from the centre of the nearest tile of the footprint (centres at 20.5 and 21.5).
      const px = sim.state.posX[t] / 65536;
      const py = sim.state.posY[t] / 65536;
      const dx = Math.min(Math.abs(px - 20.5), Math.abs(px - 21.5));
      const dy = Math.min(Math.abs(py - 20.5), Math.abs(py - 21.5));
      // The sim compares in fixed point, which truncates: a team it stopped reads up to 4.002 here, so allow 4.01.
      if (dx * dx + dy * dy <= 4.01) {
        r.reached = true;
        r.arriveTick = k;
      }
    }
    if (r.set || sim.state.alive[t] !== 1) break;
  }
  if (r.set) r.why = 'set';
  else if (sim.state.alive[t] !== 1) r.why = 'killed';
  else if (routed) r.why = 'routed';
  else if (sim.state.pinned[t] === 1) r.why = 'pinned';
  else if (r.reached) r.why = 'timeout at the wall';
  return r;
}

function median(xs: number[]): string {
  if (xs.length === 0) return '-';
  const s = [...xs].sort((a, b) => a - b);
  return (s[s.length >> 1] / TICKS_PER_SECOND).toFixed(1) + ' s';
}

function main(): void {
  const seedsArg = process.argv.find((a) => a.startsWith('--seeds='));
  const n = seedsArg === undefined ? 20 : Number(seedsArg.slice(8));
  const verbose = process.argv.includes('--verbose');
  const arg = (name: string, d: number): number => {
    const a = process.argv.find((x) => x.startsWith(`--${name}=`));
    return a === undefined ? d : Number(a.slice(name.length + 3));
  };
  const clockS = arg('clock', 5);
  const unit: Breacher = process.argv.includes('--unit=demo') ? 'demo' : 'tzinah';
  const first = arg('first', 301);
  console.log(`breach pass bar: ${n} seeds an arm (seeds ${first}..${first + n - 1}), 60 s cap, ${unit === 'demo' ? 'demo squad' : 'Tzinah team'} at ${clockS} s, sarim_rifles`);
  for (const arm of ARMS) {
    const rs = Array.from({ length: n }, (_, i) => run(arm, first + i, clockS, unit));
    const count = (f: (r: Run) => boolean): number => rs.filter(f).length;
    const whys = ['killed', 'routed', 'pinned', 'never reached', 'timeout at the wall'] as const;
    console.log(
      `${arm.name.padEnd(48)} reached ${String(count((r) => r.reached)).padStart(2)}, SET ${String(count((r) => r.set)).padStart(2)} of ${n}` +
        ` | not set: ${whys.map((w) => `${w} ${count((r) => r.why === w)}`).join(', ')}` +
        ` | killed by inside ${count((r) => r.killer === 'inside')}, by second ${count((r) => r.killer === 'second')}` +
        ` | shots at the team: inside ${rs.reduce((a, r) => a + r.shotsInside, 0)} (on the clock ${rs.reduce((a, r) => a + r.shotsInsideOnClock, 0)})` +
        `, second ${rs.reduce((a, r) => a + r.shotsSecond, 0)} in ${count((r) => r.shotsSecond > 0)} runs` +
        ` | median arrive ${median(rs.filter((r) => r.reached).map((r) => r.arriveTick))}, set ${median(rs.filter((r) => r.set).map((r) => r.setTick))}` +
        ` | house stands ${count((r) => r.houseStands)}`
    );
    if (verbose) for (const [i, r] of rs.entries()) console.log(`    seed ${first + i}: ${JSON.stringify(r)}`);
  }
}

if (isMain(import.meta.url, process.argv[1])) main();
