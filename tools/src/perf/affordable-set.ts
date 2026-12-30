// GH-3223: the units a mission's own logistics can pay for and field that the graphics-memory check never loads.
// Data only: no browser, no file. `affordable-set-report.ts` feeds it the shipped data.
//
// The question it answers: a brigade that has bought every type plays the mission on Standard, holds every income
// zone from the first second and spends on nothing but one of each unit the mission does not already load. Which
// set holds the most picture memory and is on the field by the horizon? So it is an upper bound.
//
// The camp: one line builds one unit at a time (`lines: 'unlimited'` shows whether a second camp would matter). No
// shipped camp limits what it builds (the test pins that), and the queue bound (16 waiting) is past anything a
// start purse pays for.
import { resolveUpgrades, unlockReason, type MissionJson, type UnlockGate } from '@lions/sim';
import { missionUnitTypes, withWoundedTypes } from '../../../packages/app/src/mesh-catalogue';

export interface UnitRow {
  readonly id: string;
  readonly faction: string;
  readonly role: string;
  readonly cost: { readonly logistics: number; readonly build_time_s?: number; readonly intel?: number };
  readonly hull?: { readonly wounds?: { readonly type: string } };
}

export interface AffordableInput {
  readonly mission: MissionJson;
  readonly units: readonly UnitRow[];
  /** A unit's unlock gate for a brigade that has bought `bought` (the app's `kdfUnlockGate`). */
  readonly gateOf: (id: string, bought: ReadonlySet<string>) => UnlockGate | undefined;
  /** The picture memory one type adds, MiB. Summed per type: no file shares a picture with another on the GPU. */
  readonly mib: (id: string) => number;
  readonly horizonS: number;
  readonly lines?: 'one' | 'unlimited';
}

export interface Order {
  readonly id: string;
  readonly logistics: number;
  readonly buildS: number;
  readonly mib: number;
  /** Closed to a fresh account: the brigade has to have bought it. */
  readonly needsBuying: boolean;
}

export interface AffordableSet {
  /** In the order they are queued. */
  readonly orders: readonly Order[];
  readonly ordersMiB: number;
  readonly budget: number;
  readonly spent: number;
  /** When the last order rolls out, seconds. */
  readonly finishS: number;
  /** Types the mission fields for this brigade and not for a fresh account (a bought upgrade), and the reverse. */
  readonly swappedIn: readonly string[];
  readonly swappedOut: readonly string[];
  /** What the brigade's mission holds over a fresh account's: orders, plus swapped in, less swapped out. */
  readonly netMiB: number;
}

interface State {
  readonly cost: number;
  readonly finish: number;
  readonly mib: number;
  readonly picks: readonly Order[];
}

/** A unit with no `build_time_s` takes this long, as `main.ts` builds it. */
const DEFAULT_BUILD_S = 20;

export function affordableSet(input: AffordableInput): AffordableSet {
  const { mission, units, gateOf, mib, horizonS, lines = 'one' } = input;
  const res = mission.resources;
  if (res === undefined) throw new Error(`${mission.id}: no resources, nothing can be ordered`);
  if (res.pop_cap !== undefined) throw new Error(`${mission.id}: resources.pop_cap is set and this does not count population`);
  const start = res.logistics_start ?? 0;
  const rate = (res.logistics_rate_per_min ?? 0) + (res.income_zones ?? []).reduce((n, z) => n + z.rate_per_min, 0);

  const byId = Object.fromEntries(units.map((u) => [u.id, u]));
  const all: ReadonlySet<string> = new Set(units.map((u) => u.id));
  const none: ReadonlySet<string> = new Set();
  const openTo = (id: string, bought: ReadonlySet<string>): boolean => unlockReason(gateOf(id, bought), {}) === null;
  // The roster `main.ts` queues at boot: its own three steps, so a type counts as loaded exactly when it is there.
  const loaded = (bought: ReadonlySet<string>): Set<string> =>
    withWoundedTypes(missionUnitTypes(resolveUpgrades(mission, {}, (id) => gateOf(id, bought)), all), byId);
  const fresh = loaded(none);
  const brigade = loaded(all);
  const swappedIn = [...brigade].filter((id) => !fresh.has(id)).sort();
  const swappedOut = [...fresh].filter((id) => !brigade.has(id)).sort();

  const candidates: Order[] = units
    .filter((u) => u.faction === 'kdf' && u.role !== 'wounded' && u.cost.logistics > 0 && !brigade.has(u.id) && openTo(u.id, all))
    .map((u) => {
      if (u.cost.intel !== undefined) throw new Error(`${u.id}: has an intel price and this does not count intel`);
      return {
        id: u.id,
        logistics: u.cost.logistics,
        buildS: u.cost.build_time_s ?? DEFAULT_BUILD_S,
        mib: mib(u.id),
        needsBuying: !openTo(u.id, none),
      };
    });

  // All times below are seconds x `unit` (the rate), so they stay whole numbers: the purse reaches `c` at
  // (c - start) x 60. With no income the start purse is all there is.
  const unit = rate || 1;
  const paidAt = (c: number): number => (c <= start ? 0 : rate === 0 ? Infinity : (c - start) * 60);
  const price = (o: Order): number => o.logistics * 60;
  const build = (o: Order): number => o.buildS * unit;
  // One order to queue in, fixed for every subset. One line: Johnson's rule for two machines (the income, then the
  // line). Unlimited lines: the longest build has the earliest deadline, so it is paid for first.
  const first = (o: Order): boolean => lines === 'one' && price(o) < build(o);
  candidates.sort(
    (a, b) =>
      Number(first(b)) - Number(first(a)) ||
      (first(a) ? price(a) - price(b) : build(b) - build(a)) ||
      a.id.localeCompare(b.id)
  );

  // By total cost, the states no other state of that cost beats on both finish time and memory.
  const states = new Map<number, State[]>([[0, [{ cost: 0, finish: 0, mib: 0, picks: [] }]]]);
  for (const o of candidates) {
    for (const s of [...states.values()].flat()) {
      const cost = s.cost + o.logistics;
      const paid = paidAt(cost);
      const done = (lines === 'one' ? Math.max(s.finish, paid) : paid) + build(o);
      if (done > horizonS * unit) continue;
      const next: State = { cost, finish: Math.max(s.finish, done), mib: s.mib + o.mib, picks: [...s.picks, o] };
      const held = states.get(cost) ?? [];
      if (held.some((h) => h.finish <= next.finish && h.mib >= next.mib)) continue;
      states.set(cost, [...held.filter((h) => !(next.finish <= h.finish && next.mib >= h.mib)), next]);
    }
  }
  // Heaviest, then cheapest, then soonest: a unit that adds nothing is never ordered.
  const best = [...states.values()].flat().sort((a, b) => b.mib - a.mib || a.cost - b.cost || a.finish - b.finish)[0];

  const sum = (ids: readonly string[]): number => ids.reduce((n, id) => n + mib(id), 0);
  return {
    orders: best.picks,
    ordersMiB: best.mib,
    budget: Math.floor(start + (rate * horizonS) / 60),
    spent: best.cost,
    finishS: best.finish / unit,
    swappedIn,
    swappedOut,
    netMiB: best.mib + sum(swappedIn) - sum(swappedOut),
  };
}
