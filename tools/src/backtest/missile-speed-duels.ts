// GH-3507: the small fights of `missile-speed.ts`, and the recorder that says what became of each missile. REPORT-ONLY.
//
// What a faster missile can and cannot change, from `sim.ts`: the hit is rolled on the tick it is FIRED (`fireAt`: smoke on the line and
// the target's motion are factors of that roll), so neither smoke laid later nor driving off later makes a missile miss. What the flight
// time decides (`resolveProjectile`): whether the target is dead or underground when it lands, which plate it shows then, and how close
// together the arrivals fall for active protection (`APS_SAT_WINDOW`). The `late` arms below hold the first half of that as a reading.

import { Sim, TICKS_PER_SECOND, WEAPON_CLASS, fx, type UnitTypeJson } from '@lions/sim';
import { units } from '@lions/data';
import { APS_SAT_WINDOW } from '../../../packages/sim/src/tuning';
import { TRIAL_CLASSES, type TrialClass } from './missile-speed-preload';

/** What became of every missile of one class that landed. */
export interface Fate {
  landed: number;
  atBuilding: number;
  /** The target died while it flew. */
  tooLate: number;
  /** The target went underground while it flew. */
  under: number;
  /** Active protection fired at it; of those, the ones it fired at within its window of an earlier one; and the ones it stopped. */
  aps: number;
  apsBusy: number;
  stopped: number;
  /** Rounds rolled a hit at a unit still alive, and the tiles that unit had moved since the launch, summed. */
  onTarget: number;
  movedSum: number;
  /** Launches by whole tiles of range, 0 to 39. */
  byTile: number[];
}
export type Fates = Record<TrialClass, Fate>;

const noFate = (): Fate => ({ landed: 0, atBuilding: 0, tooLate: 0, under: 0, aps: 0, apsBusy: 0, stopped: 0, onTarget: 0, movedSum: 0, byTile: new Array<number>(40).fill(0) });
export const noFates = (): Fates => ({ atgm: noFate(), rpg: noFate(), rocket: noFate() });

export function addFates(into: Fates, from: Fates): Fates {
  for (const c of TRIAL_CLASSES) {
    const a = into[c];
    const b = from[c];
    for (const k of ['landed', 'atBuilding', 'tooLate', 'under', 'aps', 'apsBusy', 'stopped', 'onTarget', 'movedSum'] as const) a[k] += b[k];
    b.byTile.forEach((n, i) => (a.byTile[i] += n));
  }
  return into;
}

/** The range below which `share` of the launches fell, as the top of its one-tile bucket. */
export function rangeAt(f: Fate, share: number): number {
  const total = f.byTile.reduce((s, n) => s + n, 0);
  let seen = 0;
  for (let i = 0; i < f.byTile.length; i++) {
    seen += f.byTile[i];
    if (total > 0 && seen >= share * total) return i + 1;
  }
  return 0;
}

/** The private columns the recorder reads. It writes none of them. */
interface Inside {
  prCls: ArrayLike<number>;
  prTarget: ArrayLike<number>;
  prStructure: ArrayLike<number>;
  prWillHit: ArrayLike<number>;
  prOriginX: ArrayLike<number>;
  prOriginY: ArrayLike<number>;
  prAimX: ArrayLike<number>;
  prAimY: ArrayLike<number>;
  tunnelIn: ArrayLike<number>;
  apsRecent: ArrayLike<number>;
  apsLastTick: ArrayLike<number>;
  pendingEvents: { kind: string; intercepted?: boolean }[];
  layScreen(x: number, y: number, by: number): void;
}
const inside = (sim: Sim): Inside => sim as unknown as Inside;

/** Listens at every missile's landing until `stop`. Reads before the sim resolves it, then what the sim said; changes nothing. */
export function recordFates(): { fates: Fates; stop: () => void } {
  const fates = noFates();
  const proto = Sim.prototype as unknown as { resolveProjectile: (this: Sim, pr: number) => void };
  const original = proto.resolveProjectile;
  if (typeof original !== 'function') throw new Error('missile-speed: Sim.resolveProjectile is gone; the recorder hears nothing');
  proto.resolveProjectile = function (this: Sim, pr: number): void {
    const it = inside(this);
    const cls = TRIAL_CLASSES.find((c) => WEAPON_CLASS[c] === it.prCls[pr]);
    if (cls === undefined) return original.call(this, pr);
    const f = fates[cls];
    f.landed++;
    const ax = it.prAimX[pr];
    const ay = it.prAimY[pr];
    f.byTile[Math.min(39, Math.floor(Math.hypot(ax - it.prOriginX[pr], ay - it.prOriginY[pr]) / 65536))]++;
    if (it.prStructure[pr] >= 0) {
      f.atBuilding++;
      return original.call(this, pr);
    }
    const target = it.prTarget[pr];
    const s = this.state;
    if (s.alive[target] !== 1) f.tooLate++;
    else if (it.tunnelIn[target] >= 0) f.under++;
    else if (it.prWillHit[pr] === 1) {
      f.onTarget++;
      f.movedSum += Math.hypot(s.posX[target] - ax, s.posY[target] - ay) / 65536;
    }
    const busy = it.apsRecent[target] > 0 && this.tickCount - it.apsLastTick[target] < APS_SAT_WINDOW;
    const from = it.pendingEvents.length;
    original.call(this, pr);
    for (const e of it.pendingEvents.slice(from)) {
      if (e.kind !== 'aps') continue;
      f.aps++;
      if (busy) f.apsBusy++;
      if (e.intercepted === true) f.stopped++;
    }
  };
  return { fates, stop: () => void (proto.resolveProjectile = original) };
}

export interface DuelRow {
  duel: string;
  runs: number;
  /** Mean seconds to the first shot. */
  firstShotS: number;
  /** Percent of the runs whose FIRST missile struck its target. */
  firstHitPct: number;
  /** Percent of the runs in which every target was destroyed, and the mean seconds that took. */
  clearedPct: number;
  clearedS: number;
  missiles: number;
  tooLatePct: number;
  apsBusyPct: number;
  stoppedPct: number;
  moved: number;
}

interface Duel {
  name: string;
  cls: TrialClass;
  seconds: number;
  /** Puts both sides down: the launchers' ids, the targets', and what to do before each tick. */
  lay: (sim: Sim, seed: number) => { launchers: number[]; targets: number[]; before?: () => void };
}

const WEST = 32768;
const duelSim = (seed: number): Sim => new Sim({ seed, width: 40, height: 21, capacity: 16 });
const bare = (u: UnitTypeJson): UnitTypeJson => ({ ...u, id: `${u.id}_bare`, hull: { ...u.hull, aps: undefined }, weapons: [] }) as UnitTypeJson;
const unarmed = (u: UnitTypeJson): UnitTypeJson => ({ ...u, id: `${u.id}_unarmed`, weapons: [] }) as UnitTypeJson;
const at = (v: number): number => fx.from(v);
const U = units as unknown as Record<string, UnitTypeJson>;

/** Launchers of `id` at `ranges` tiles west of (24.5, 10.5), two tiles apart. */
function launchers(sim: Sim, id: string, ranges: readonly number[]): number[] {
  const type = sim.addUnitType(U[id]);
  return ranges.map((r, k) => sim.spawn(type, 1, at(24.5 - r), at(10.5 + 2 * (k - (ranges.length - 1) / 2)), 0));
}

/** A cell against one bare hull 8.5 tiles off. `screen` and `drive`: when smoke is laid on the line and when the hull drives off, in seconds
 *  from the shot the same seed fires with neither. It is rehearsed and not guessed: a screen hides the hull whole and is gone in 13 s, so one
 *  laid at the start had cleared before the cell had even found its target, and read as "smoke does nothing". */
function lone(name: string, opts: { screen?: number; drive?: number }): Duel {
  const put = (sim: Sim): { launchers: number[]; targets: number[] } => ({
    launchers: launchers(sim, 'atgm_cell', [8.5]),
    targets: [sim.spawn(sim.addUnitType(bare(U.mbt_lavi)), 0, at(24.5), at(10.5), WEST)],
  });
  return {
    name,
    cls: 'atgm',
    seconds: 40,
    lay: (sim, seed) => {
      const w = put(sim);
      if (opts.screen === undefined && opts.drive === undefined) return w;
      const open = duelSim(seed);
      put(open);
      let shot = -1;
      while (shot < 0 && open.tickCount < 40 * TICKS_PER_SECOND) shot = open.tick().find((e) => e.kind === 'fire')?.tick ?? -1;
      if (shot < 0) throw new Error(`missile-speed: "${name}", seed ${seed}: the rehearsal never fired`);
      const [tank] = w.targets;
      const due = (s: number): number => shot + Math.round(s * TICKS_PER_SECOND);
      return {
        ...w,
        before: () => {
          if (opts.screen !== undefined && sim.tickCount === due(opts.screen)) inside(sim).layScreen(at(20.5), at(10.5), tank);
          if (opts.drive !== undefined && sim.tickCount === due(opts.drive)) sim.queueCommand({ kind: 'move', ids: [tank], x: at(24.5), y: at(1.5) });
        },
      };
    },
  };
}

/** `ranges` of `id` against targets of `target` round (24.5, 10.5). `spotted`: an unarmed squad stands 7 tiles off and sees for them. */
function group(name: string, cls: TrialClass, id: string, ranges: readonly number[], target: UnitTypeJson, count: number, seconds: number, spotted = false): Duel {
  return {
    name,
    cls,
    seconds,
    lay: (sim) => {
      const from = launchers(sim, id, ranges);
      const type = sim.addUnitType(target);
      const targets = Array.from({ length: count }, (_, k) => sim.spawn(type, 0, at(24.5), at(10.5 + 2.5 * (k - (count - 1) / 2)), WEST));
      if (spotted) sim.spawn(sim.addUnitType(unarmed(U.sarim_rifles)), 1, at(17.5), at(10.5), 0);
      return { launchers: from, targets };
    },
  };
}

export const DUELS: readonly Duel[] = [
  group('active protection: 3 Kornet cells, all at 8 tiles', 'atgm', 'atgm_cell', [8, 8, 8], unarmed(U.mbt_lavi), 1, 60),
  group('active protection: 3 Kornet cells, at 5, 8 and 11 tiles', 'atgm', 'atgm_cell', [5, 8, 11], unarmed(U.mbt_lavi), 1, 60),
  group('active protection: 3 RPG teams, at 3, 4 and 5 tiles', 'rpg', 'rpg_team', [3, 4, 5], unarmed(U.mbt_lavi), 1, 60),
  lone('one cell, one bare hull: in the open', {}),
  lone('one cell, one bare hull: smoke 1 s before the launch', { screen: -1 }),
  lone('one cell, one bare hull: smoke 0.25 s after the launch', { screen: 0.25 }),
  lone('one cell, one bare hull: drives off 1 s before the launch', { drive: -1 }),
  lone('one cell, one bare hull: drives off 0.25 s after the launch', { drive: 0.25 }),
  group('wasted shots: 4 Kornet cells at 2 jeeps', 'atgm', 'atgm_cell', [6, 8, 8, 10], unarmed(U.jeep_shoded), 2, 60),
  group('wasted shots: 4 RPG teams at 2 light carriers', 'rpg', 'rpg_team', [3, 4, 4, 5], unarmed(U.apc_kipod), 2, 90),
  group('2 shoulder missile teams at a gunship, 9 tiles', 'atgm', 'manpad_team', [9, 9], unarmed(U.heli_peten), 1, 60),
  group('2 rocket batteries at 3 rifle squads, 12 tiles', 'rocket', 'rocket_battery', [12, 12], unarmed(U.inf_squad), 3, 120, true),
];

export function playDuel(d: Duel, runs: number): DuelRow {
  let firstHit = 0;
  let firstTicks = 0;
  let cleared = 0;
  let clearedTicks = 0;
  let missiles = 0;
  const { fates, stop } = recordFates();
  try {
    for (let n = 0; n < runs; n++) {
      const seed = 350700 + n * 7;
      const sim = duelSim(seed);
      const w = d.lay(sim, seed);
      let first: number | undefined;
      const down = (): boolean => w.targets.every((t) => sim.state.alive[t] === 0);
      for (let t = 0; t < d.seconds * TICKS_PER_SECOND; t++) {
        w.before?.();
        for (const e of sim.tick()) {
          if (e.kind !== 'fire' || !w.launchers.includes(e.shooter)) continue;
          missiles++;
          if (first === undefined) {
            first = e.tick;
            firstTicks += e.tick;
            if (e.willHit) firstHit++;
          }
        }
        if (down()) {
          cleared++;
          clearedTicks += t + 1;
          // Let what is still flying land, so a shot that came too late is counted.
          for (let k = 0; k < 5 * TICKS_PER_SECOND; k++) sim.tick();
          break;
        }
      }
      if (first === undefined) throw new Error(`missile-speed: "${d.name}", seed ${n}: nobody fired, so the duel measured nothing`);
    }
  } finally {
    stop();
  }
  const f = fates[d.cls];
  const pct = (a: number, b: number): number => (b === 0 ? 0 : (100 * a) / b);
  return {
    duel: d.name,
    runs,
    firstShotS: firstTicks / runs / TICKS_PER_SECOND,
    firstHitPct: pct(firstHit, runs),
    clearedPct: pct(cleared, runs),
    clearedS: cleared === 0 ? 0 : clearedTicks / cleared / TICKS_PER_SECOND,
    missiles: missiles / runs,
    tooLatePct: pct(f.tooLate, f.landed),
    apsBusyPct: pct(f.apsBusy, f.aps),
    stoppedPct: pct(f.stopped, f.aps),
    moved: f.onTarget === 0 ? 0 : f.movedSum / f.onTarget,
  };
}
