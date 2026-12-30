import {
  UNIT_ID_PATTERN,
  TIER_PATTERN,
  ITEM_PATTERN,
  MISSION_PATTERN as MISSION_RE,
  TELEMETRY_ORDER_VERBS,
  type AccountReason,
  type CountMap,
  type TelemetryEnvelope,
  type TelemetryBackend,
  type TelemetryEvent,
  type TelemetryOrderVerb,
  type TelemetryPreset,
  type TelemetryScreen,
} from '@lions/data/telemetry';
import { shippedBranched, type BranchedTable, type BranchPick } from '@lions/economy';
import type { DefeatCause } from '@lions/sim';
import type { PlayerIntent } from '../input/intents';
import { SUPPORT } from '../ui/support-kinds';

/** What the builders read from a live mission. Built by the caller from
 *  `MissionRuntime` and `sim.tickCount` -- a read, never a write (invariant 4). */
export interface RuntimeView {
  tick: number;
  result: 'ongoing' | 'victory' | 'defeat';
  defeatCause: DefeatCause | undefined;
  roe: number;
  fielded: number;
  lost: number;
  objectives: readonly { id: string; type: string; primary: boolean; status: 'active' | 'complete' | 'failed' }[];
  /** Living units of both sides (GH-1410 `perf_sample`). Optional: the callers that predate it omit it, and the sample then reads `fielded - lost`. */
  living?: number;
}

const int = (n: number): number => Math.max(0, Math.round(n));

/** What the account builders read from the brigade account. A read, never a
 *  write (invariant 4) -- the caller owns the real account shape. */
export interface AccountLike {
  readonly balance: number;
  readonly earned_total: number;
  readonly unlocks: readonly string[];
  readonly upgrades: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** GH-1384: the branch held on each branched (unit, track). Absent on an account from before branching. */
  readonly picks?: Readonly<Record<string, Readonly<Record<string, BranchPick>>>>;
}

/**
 * The telemetry string of a tier: `unit.track.N`, and on a BRANCHED tier `unit.track.Na` or `.Nb` (pick 1 or 2), so a /stats reader can tell the two
 * branches apart (GH-1384, design section 1.3). Keyed by (unit, track): a unit with two branched tracks names each on its own string. With no branched
 * table in force (the shipped one while branching is closed) or no pick, it is the plain string, byte for byte.
 */
export function tierLabel(unit: string, track: string, tier: number, pick?: BranchPick, branched: BranchedTable = shippedBranched()): string {
  const fork = branched[unit]?.[track];
  const suffix = fork !== undefined && tier === fork.tier && pick !== undefined ? (pick === 1 ? 'a' : 'b') : '';
  return `${unit}.${track}.${tier}${suffix}`;
}
export interface AccountSnapshot {
  credits: number;
  earned: number;
  unlocks: string[];
  tiers: string[];
}
export interface AccountExtra {
  mission?: string;
  item?: string;
  price?: number;
  paid?: number;
}
export interface Loadout {
  deployed: CountMap;
  fromRoster: CountMap;
}
export interface MissionCounts {
  bought: CountMap;
  orders: Partial<Record<TelemetryOrderVerb, number>>;
}

const MAX_UNLOCKS = 64;
const MAX_TIERS = 256;
const COUNT_MAX = 100_000;
const ORDER_VERB_SET = new Set<string>(TELEMETRY_ORDER_VERBS);

/** Which `AccountExtra` fields a reason may carry through at all -- anything
 *  else supplied is dropped rather than emitted (T2 fix round 2, item 1). */
const REASON_ALLOWED: Record<AccountReason, readonly (keyof AccountExtra)[]> = {
  mission_start: ['mission'],
  payout: ['mission', 'paid'],
  purchase: ['mission', 'item', 'price'],
  reset: [],
};

export function accountSnapshot(a: AccountLike, branched: BranchedTable = shippedBranched()): AccountSnapshot {
  const unlocks = [...new Set(a.unlocks)].filter((u) => UNIT_ID_PATTERN.test(u)).sort().slice(0, MAX_UNLOCKS);
  const tiers: string[] = [];
  for (const [unit, tracks] of Object.entries(a.upgrades)) {
    for (const [track, tier] of Object.entries(tracks)) {
      const s = tierLabel(unit, track, tier, a.picks?.[unit]?.[track], branched);
      if (TIER_PATTERN.test(s)) tiers.push(s); // tier 0, junk ids and tier >= 10 all fail the pattern
    }
  }
  tiers.sort();
  return { credits: int(a.balance), earned: int(a.earned_total), unlocks, tiers: tiers.slice(0, MAX_TIERS) };
}

/**
 * A purchase with no `item`, or no `price`, and a payout with no `paid`, are
 * caller bugs, not data the contract merely declines to send -- the schema
 * makes them optional (T1), but a reason that names its own required fields
 * and silently omits them would ship an `account` event that LOOKS like a
 * purchase and records no purchase at all. Throwing keeps `accountEvent`'s
 * return type `TelemetryEvent` (not `| null`), which Tasks 3 and 5 already
 * build against, and surfaces the mistake at the call site instead of in
 * `/stats` weeks later (T2 fix round 2, item 1).
 */
export function accountEvent(
  env: TelemetryEnvelope,
  reason: AccountReason,
  s: AccountSnapshot,
  extra: AccountExtra = {}
): TelemetryEvent {
  if (reason === 'purchase' && (extra.item === undefined || extra.price === undefined)) {
    throw new Error("accountEvent: reason 'purchase' requires both item and price");
  }
  if (reason === 'payout' && extra.paid === undefined) {
    throw new Error("accountEvent: reason 'payout' requires paid");
  }
  const allowed = new Set<keyof AccountExtra>(REASON_ALLOWED[reason]);
  const mission = allowed.has('mission') ? extra.mission : undefined;
  const item = allowed.has('item') ? extra.item : undefined;
  const price = allowed.has('price') ? extra.price : undefined;
  const paid = allowed.has('paid') ? extra.paid : undefined;
  return {
    ...env,
    type: 'account',
    reason,
    credits: Math.min(COUNT_MAX, s.credits),
    earned: Math.min(COUNT_MAX, s.earned),
    unlocks: s.unlocks,
    tiers: s.tiers,
    ...(mission !== undefined && MISSION_RE.test(mission) ? { mission } : {}),
    ...(item !== undefined && ITEM_PATTERN.test(item) ? { item } : {}),
    ...(price !== undefined ? { price: Math.min(COUNT_MAX, int(price)) } : {}),
    ...(paid !== undefined ? { paid: Math.min(COUNT_MAX, int(paid)) } : {}),
  };
}

export function orderVerbOf(i: PlayerIntent): TelemetryOrderVerb | null {
  switch (i.kind) {
    case 'order':
      return i.verb;
    case 'demolish':
      // GH-3031, GH-3252: a breach is not a demolition (the building stands), so it has its own count, the contract's
      // `breach` verb. Only a click that was sent gets here: a refused one resolves to no intent, and a room that drops the
      // order returns from `dispatch` before any observer.
      return i.mode === 'breach' ? 'breach' : i.kind;
    case 'attack':
    case 'garrison':
    case 'chargeTunnel':
    case 'mount':
    case 'dismount':
    case 'smoke':
    case 'halt':
      return i.kind;
    case 'support':
      return i.accepted ? SUPPORT[i.call].verb : null;
    case 'patrol': // Lane A mock: not one of the telemetry contract's verbs, so not counted
    case 'select':
    case 'group':
    case 'overlay':
    case 'rescue': // GH-707: not one of the telemetry contract's verbs, so not counted
    case 'tend': // GH-1946: nor the medic's tend order
    case 'repair': // GH-10 S4: nor the repair order
    case 'enterTunnel': // GH-681: nor these two, a versus seat's tunnel verbs
    case 'vent':
    case 'defuse': // GH-7 S3: not a contract verb yet; adding one is a telemetry schema change, with slice S5's button
      return null;
  }
}

/** `bought` counts a unit id; anything that does not match the unit-id
 *  pattern is refused rather than silently tallied under a key the contract
 *  would never recognise. */
export function tallyUnit(m: CountMap, id: string): void {
  if (!UNIT_ID_PATTERN.test(id)) return;
  m[id] = Math.min(COUNT_MAX, (m[id] ?? 0) + 1);
}

/** `orders` counts one of the `TelemetryOrderVerb`s (fourteen since S-F); anything else is
 *  refused rather than silently tallied under a key the contract would never
 *  recognise. Takes `string` (not `TelemetryOrderVerb`) so the runtime check
 *  stays load-bearing even if a caller's static typing is wrong or bypassed. */
export function tallyVerb(m: Partial<Record<TelemetryOrderVerb, number>>, verb: string): void {
  if (!ORDER_VERB_SET.has(verb)) return;
  const v = verb as TelemetryOrderVerb;
  m[v] = Math.min(COUNT_MAX, (m[v] ?? 0) + 1);
}

const nonZero = <K extends string>(m: Partial<Record<K, number>>): Record<K, number> =>
  Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v === 'number' && v > 0)) as Record<K, number>;

export function causeString(c: DefeatCause | undefined): string | undefined {
  if (c === undefined) return undefined;
  return typeof c === 'string' ? c : `objective:${c.objective}`;
}

export function screenFor(pathname: string, base: string, tutorialId: string): TelemetryScreen {
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : pathname.replace(/^\//, '');
  const [head, id] = rest.split('/');
  switch (head) {
    case '':
      return 'menu';
    case 'campaign':
      return 'campaign';
    case 'brigade':
      return 'brigade';
    case 'free-play':
      return 'sandbox';
    case 'mission':
      return id === tutorialId ? 'tutorial' : 'mission';
    default:
      return 'other';
  }
}

export const sessionStart = (
  env: TelemetryEnvelope,
  screen: TelemetryScreen,
  // Always 'three' since the Pixi backend was retired (WP-A3.3). The field
  // stays so old D1 rows and `packages/worker/QUERIES.sql` still group alike.
  renderer: 'three',
  viewport: [number, number],
  returning: boolean
): TelemetryEvent => ({ ...env, type: 'session_start', screen, renderer, viewport: [int(viewport[0]), int(viewport[1])], returning });

export const heartbeat = (env: TelemetryEnvelope, mission: string, tick: number): TelemetryEvent => ({
  ...env, type: 'heartbeat', mission, tick: int(tick),
});

export const tutorialStep = (
  env: TelemetryEnvelope,
  step: number,
  steps: number,
  prevMs: number,
  id?: string
): TelemetryEvent => ({
  ...env, type: 'tutorial_step', step: int(step), steps: int(steps), prevMs: int(prevMs), ...(id === undefined ? {} : { id }),
});

export const missionStart = (
  env: TelemetryEnvelope,
  mission: string,
  replay: boolean,
  loadout?: Loadout
): TelemetryEvent => ({
  ...env,
  type: 'mission_start',
  mission,
  replay,
  ...(loadout ? { deployed: nonZero(loadout.deployed), fromRoster: nonZero(loadout.fromRoster) } : {}),
});

export function objectiveEvent(
  env: TelemetryEnvelope,
  mission: string,
  view: RuntimeView,
  objectiveId: string,
  status: 'complete' | 'failed',
  tick: number
): TelemetryEvent | null {
  const o = view.objectives.find((x) => x.id === objectiveId);
  if (!o) return null;
  return { ...env, type: 'objective', mission, objective: o.id, objectiveType: o.type, primary: o.primary, status, tick: int(tick) };
}

export function missionEnd(
  env: TelemetryEnvelope,
  mission: string,
  view: RuntimeView,
  abandoned: boolean,
  counts?: MissionCounts
): TelemetryEvent {
  const result = abandoned || view.result === 'ongoing' ? 'abandoned' : view.result;
  const cause = result === 'defeat' ? causeString(view.defeatCause) : undefined;
  return {
    ...env,
    type: 'mission_end',
    mission,
    result,
    ...(cause === undefined ? {} : { cause }),
    tick: int(view.tick),
    roe: Math.min(100, int(view.roe)),
    fielded: int(view.fielded),
    lost: int(view.lost),
    objectivesDone: view.objectives.filter((o) => o.status === 'complete').length,
    objectivesTotal: view.objectives.length,
    ...(counts ? { bought: nonZero(counts.bought), orders: nonZero(counts.orders) } : {}),
  };
}

export const campaignProgress = (env: TelemetryEnvelope, mission: string, missionsWon: number): TelemetryEvent => ({
  ...env, type: 'campaign_progress', mission, missionsWon: int(missionsWon),
});

/** GH-1410. The three field-signal events. Each is built from already-clean values: `errors.ts` scrubs a message, `perf.ts` rounds a percentile. */
export function clientError(
  env: TelemetryEnvelope,
  e: { name: string; message: string; hash: string },
  where: { screen?: TelemetryScreen; mission?: string } = {}
): TelemetryEvent {
  return {
    ...env,
    type: 'client_error',
    name: e.name,
    message: e.message,
    hash: e.hash,
    ...(where.screen === undefined ? {} : { screen: where.screen }),
    ...(where.mission === undefined ? {} : { mission: where.mission }),
  };
}

export function perfSample(
  env: TelemetryEnvelope,
  mission: string,
  units: number,
  gear: { preset: TelemetryPreset; backend: TelemetryBackend; gpu: string | null },
  p: { frames: number; p50: number; p95: number; p99: number }
): TelemetryEvent {
  return {
    ...env,
    type: 'perf_sample',
    mission,
    units: int(units),
    preset: gear.preset,
    backend: gear.backend,
    ...(gear.gpu === null ? {} : { gpu: gear.gpu }),
    frames: p.frames,
    p50: p.p50,
    p95: p.p95,
    p99: p.p99,
  };
}

export function bootEvent(
  env: TelemetryEnvelope,
  ttffMs: number,
  gear: { preset: TelemetryPreset; backend: TelemetryBackend; gpu: string | null }
): TelemetryEvent {
  return {
    ...env,
    type: 'boot',
    ttffMs: Math.min(600_000, int(ttffMs)),
    backend: gear.backend,
    preset: gear.preset,
    ...(gear.gpu === null ? {} : { gpu: gear.gpu }),
  };
}
