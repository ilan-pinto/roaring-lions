// The barrier-line plans of the eight missions that offer barrier works (GH-73 B3, the sited-fortification design §7): the
// shipped winning plan, plus a sandbag line ordered at 0:00 and built before anything else the engineers do.
//
// Side-effect free, like the plans beside it: this module exports closures and runs nothing.
//
// How the shipped plan is reused without being copied: the engineers are the plan's own `demo_squad`, and they build the line
// first. Every opted-in plan uses its engineers early (Ein Qasab II raises its outpost at 1 s, Wadi Halam II burns a store), so
// what the shipped plan asks of them before the line has ended is not dropped but HELD: every `requestConstruct`, and the
// engineers' share of every command, replayed in order at the release. The player this plays is one who digs in first and then
// does everything the shipped plan did, late. (`forward_camp.ts` instead hands its plan an empty list filled later, which a
// plan that copies the list at its start never sees filled.)
//
// The site is found, never authored: the open run nearest the centroid of side 0's living units, east or south, that the
// runtime accepts (`constructReason`, the seal and the protected zones included). A refused order throws: a line plan that
// built no line would prove nothing.
import type { Command, MissionRuntime, Sim, SimEvent } from '@lions/sim';
import { runNotes, type Plan } from '../playtest-run';

export interface BarrierLineSpec {
  /** The run type: a `buildable.run` structure. */
  type: string;
  /** Tiles in the run (1..12, `MAX_RUN_TILES`). */
  len: number;
}

/** What a run of a line plan recorded. */
export interface BarrierLineRecord {
  ordered: boolean;
  /** Seconds from the start until the run ended `complete`; -1 if it never did. */
  doneS: number;
  /** How the run ended (`runEnded`'s reason), or '' if it had not by the release. */
  reason: string;
}

/** The longest a line may hold the engineers before they go back to the shipped plan, ended or not. */
export const LINE_RELEASE_S = 150;

/** The eight opted-in missions, each with a six-tile sandbag line (36 s of one builder's work); Jurf Nadi II's is four: its
 *  residents' clock leaves the engineers less to spare, and a six-tile line cost it seed 1 (GH-73 B3). */
export const BARRIER_LINE_SPECS: Readonly<Record<string, BarrierLineSpec>> = {
  beit_sahwan_2_foothold: { type: 'sandbag_wall', len: 6 },
  deir_amun_2_foothold: { type: 'sandbag_wall', len: 6 },
  ein_qasab_2_foothold: { type: 'sandbag_wall', len: 6 },
  jurf_nadi_2_foothold: { type: 'sandbag_wall', len: 4 },
  khan_rafid_2_foothold: { type: 'sandbag_wall', len: 6 },
  qarn_hadid_2_foothold: { type: 'sandbag_wall', len: 6 },
  tel_marum_2_foothold: { type: 'sandbag_wall', len: 6 },
  wadi_halam_2_laager: { type: 'sandbag_wall', len: 6 },
};

/** GH-73 (B4): the later runs, each laid by the same plan as a sandbag line, in two missions a type: wire (4 s a tile, blocks
 *  everyone) and the Jersey barrier (5 s a tile, blocks wheels). Six tiles each. The berm is offered in no mission (the lead's
 *  Q8 puts Build-ups later), so it has no line run; its blade rule is held by `packages/sim/src/blade-work.test.ts` and the
 *  works validator's rule 10. Judged by `barrierLineVerdict`, with no seed exempt. */
export const LATER_LINE_SPECS: readonly { mission: string; spec: BarrierLineSpec }[] = [
  { mission: 'deir_amun_2_foothold', spec: { type: 'concertina_wire', len: 6 } },
  { mission: 'khan_rafid_2_foothold', spec: { type: 'concertina_wire', len: 6 } },
  { mission: 'tel_marum_2_foothold', spec: { type: 'jersey_barrier', len: 6 } },
  { mission: 'qarn_hadid_2_foothold', spec: { type: 'jersey_barrier', len: 6 } },
];

/** The playtest label of a later line run. */
export function laterLineLabel(mission: string, spec: BarrierLineSpec): string {
  return `${mission} (${spec.type} line)`;
}

/** The open run of `spec` nearest the centroid of side 0's living units, east (dir 0) or south (dir 1), that the runtime
 *  would accept from `builders` now; null when there is none within 16 tiles. */
export function lineSite(
  sim: Sim,
  rt: Pick<MissionRuntime, 'constructReason'>,
  spec: BarrierLineSpec,
  builders: readonly number[]
): { x: number; y: number; dir: number } | null {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.side[i] !== 0 || sim.state.alive[i] !== 1) continue;
    sx += sim.state.posX[i] / 65536;
    sy += sim.state.posY[i] / 65536;
    n++;
  }
  if (n === 0) return null;
  const cx = sx / n;
  const cy = sy / n;
  const tiles: [number, number, number][] = [];
  for (let y = 0; y < sim.height; y++) {
    for (let x = 0; x < sim.width; x++) {
      const d = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2;
      if (d <= 16 * 16) tiles.push([d, x, y]);
    }
  }
  // Nearest first; ties by row then column, so the pick is the same on every machine.
  tiles.sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1]);
  for (const [, x, y] of tiles) {
    for (const dir of [0, 1]) {
      if (rt.constructReason(spec.type, x, y, builders, 0, dir, spec.len) === null) return { x, y, dir };
    }
  }
  return null;
}

export function barrierLinePlan(
  base: Plan,
  spec: BarrierLineSpec
): { plan: Plan; onEvents: (evs: readonly SimEvent[]) => void; record: BarrierLineRecord } {
  const record: BarrierLineRecord = { ordered: false, doneS: -1, reason: '' };
  let ended = false;
  const onEvents = (evs: readonly SimEvent[]): void => {
    for (const e of evs) {
      if (e.kind !== 'runEnded' || ended) continue;
      ended = true;
      record.reason = e.reason;
      if (e.reason === 'complete') record.doneS = e.tick / 20;
      runNotes.barrierLineDoneS = record.doneS;
    }
  };
  const plan: Plan = (sim, rt, ids, at) => {
    const real = ids('demo_squad');
    if (real.length === 0) throw new Error('the line plan found no demo_squad to build with');
    const engineers = new Set(real);
    let released = false;
    const held: (() => void)[] = [];
    // The line first, so its price comes off the purse before the shipped plan's t=0 purchase asks for the rest.
    at(0, () => {
      runNotes.barrierLineDoneS = -1;
      const site = lineSite(sim, rt, spec, real);
      if (site === null) throw new Error(`the line plan found no site for ${spec.len} tiles of ${spec.type}`);
      record.ordered = rt.requestConstruct(spec.type, site.x, site.y, real, 0, site.dir, spec.len);
      if (!record.ordered) throw new Error(`the line plan's order at (${site.x},${site.y}) dir ${site.dir} was refused`);
    });
    // Until the line has ended, every work the shipped plan orders (its builders are the engineers, named or chosen by the
    // runtime) and the engineers' share of every command are HELD, and replayed in order at the release. Everyone else's
    // orders go at once. The shipped plan sees the real engineers' ids, so a plan that copies them at the start (Wadi Halam
    // II keeps them in a Set) or orders its whole side by scanning the entities (Beit Sahwan II) is held the same way.
    const heldRt = new Proxy(rt, {
      get(target, p) {
        if (p === 'requestConstruct') {
          return (...a: Parameters<MissionRuntime['requestConstruct']>): boolean => {
            if (released) return target.requestConstruct(...a);
            held.push(() => void target.requestConstruct(...a));
            return true;
          };
        }
        const v: unknown = Reflect.get(target, p);
        return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(target) : v;
      },
    });
    const heldSim = new Proxy(sim, {
      get(target, p) {
        if (p === 'queueCommand') {
          return (cmd: Command): void => {
            if (released || !('ids' in cmd) || !Array.isArray(cmd.ids)) {
              target.queueCommand(cmd);
              return;
            }
            const all: readonly number[] = cmd.ids;
            const theirs = all.filter((i) => engineers.has(i));
            if (theirs.length === 0) {
              target.queueCommand(cmd);
              return;
            }
            const rest = all.filter((i) => !engineers.has(i));
            if (rest.length > 0) target.queueCommand({ ...cmd, ids: rest } as Command);
            held.push(() => target.queueCommand({ ...cmd, ids: theirs } as Command));
          };
        }
        const v: unknown = Reflect.get(target, p);
        return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(target) : v;
      },
    });
    base(heldSim, heldRt, ids, at);
    for (let s = 1; s <= LINE_RELEASE_S; s++)
      at(s, () => {
        if (released || (!ended && s < LINE_RELEASE_S)) return;
        released = true;
        for (const h of held.splice(0)) h();
      });
  };
  return { plan, onEvents, record };
}

/** One sweep seed of a mission: the shipped plan and the same plan with the line first. */
export interface BarrierLineSeed {
  /** The sweep seed (`SWEEP_SEEDS`). */
  seed: number;
  baseWon: boolean;
  baseMinutes: number;
  lineWon: boolean;
  lineMinutes: number;
  /** When the line completed (`BarrierLineRecord.doneS`), -1 if it never did. */
  doneS: number;
}

/** The median win with the line may sit this far either side of the median without it (the forward camp's band, gate 10, not
 *  tuned against a reading). */
export const BARRIER_LINE_MEDIAN_BAND = 0.15;

/**
 *  The seeds a mission's line plan may lose, each measured and named (the manager's ruling of 21 Dec 2026, option b). A named seed
 *  that WINS is a failure: the exemption is stale and must be deleted. Jurf Nadi II: the shipped plan's margin is thin (its posture
 *  variants already miss seed 1), and the loss moves between seeds with the line's length (six and five tiles lose seed 1, four
 *  loses seed 19, three loses none); the four-tile line is kept rather than the length that happens to pass these seeds.
 */
export const BARRIER_LINE_LOSS_EXEMPT: Readonly<Record<string, readonly number[]>> = {
  jurf_nadi_2_foothold: [19],
};

/**
 *  A barrier line is a choice, not a trap and not a walkover (GH-73 B3). Over the sweep: every seed ran both plans, the line
 *  plan won on every one, its median win is within `BARRIER_LINE_MEDIAN_BAND` of the shipped plan's, and the line completed on
 *  every seed before `LINE_RELEASE_S`. The seeds in `exempt` (`BARRIER_LINE_LOSS_EXEMPT`) must LOSE with the line instead: a named seed
 *  that wins fails the verdict, so the exemption is deleted when it goes stale. Returns one printable summary and a reason per failure
 *  (none when it passes).
 */
export function barrierLineVerdict(
  seeds: readonly BarrierLineSeed[],
  expectedSeeds: number,
  exempt: readonly number[] = []
): { summary: string; failures: string[] } {
  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length === 0 ? NaN : s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const base = seeds.filter((r) => r.baseWon).map((r) => r.baseMinutes);
  const lined = seeds.filter((r) => r.lineWon).map((r) => r.lineMinutes);
  const done = seeds.map((r) => r.doneS);
  const slowest = done.length === 0 ? -1 : Math.max(...done);
  const delta = (median(lined) - median(base)) / median(base);
  const failures: string[] = [];
  const lost = seeds.filter((r) => !r.lineWon).map((r) => r.seed);
  const unexpected = lost.filter((k) => !exempt.includes(k));
  if (seeds.length !== expectedSeeds || unexpected.length !== 0)
    failures.push(`${seeds.length} of ${expectedSeeds} seeds ran both plans, ${lined.length} won with the line (lost: ${lost.join(', ') || 'none'})`);
  const stale = exempt.filter((k) => !lost.includes(k));
  if (stale.length !== 0) failures.push(`seed ${stale.join(', ')} is exempt as a loss but won (or did not run): delete its exemption`);
  if (!(Math.abs(delta) <= BARRIER_LINE_MEDIAN_BAND))
    failures.push(`the median win moved ${(delta * 100).toFixed(1)}%, outside +-${BARRIER_LINE_MEDIAN_BAND * 100}%`);
  if (done.some((d) => d < 0) || !(slowest < LINE_RELEASE_S))
    failures.push(`the line was complete by ${slowest} s (a -1 is a seed where it never completed), the release is ${LINE_RELEASE_S} s`);
  const summary =
    `${lined.length}/${seeds.length} wins with the line against ${base.length}/${seeds.length} without, median ${median(lined).toFixed(2)} min ` +
    `against ${median(base).toFixed(2)} (${(delta * 100).toFixed(1)}%), line complete by ${slowest.toFixed(0)} s at the latest, ordered at 0:00`;
  return { summary, failures };
}
