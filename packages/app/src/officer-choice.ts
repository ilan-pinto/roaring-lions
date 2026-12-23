/**
 * GH-2847 (officers S11): who may be sent into a mission's officer slot, and who is picked when the deploy screen opens. Pure: the
 * row that draws it is `ui/officer-row.ts`. Its own field beside the roster pick, never a permutation of the pool.
 */
import { unlockReason, type LedgerData, type MissionOfficer, type UnlockGate } from '@lions/sim';
import type { CampaignLedger } from './ledger-store';
import type { StorageLike } from './telemetry/identity';

/** The unit an officer takes a place from (design N-2, D12): the armour commander fights from one of the force's own tanks. */
const REPLACES: Readonly<Record<string, string>> = { officer_armour: 'mbt_lavi' };

export interface OfficerOption {
  readonly id: string;
  /** The first name, as the HUD card and the feed use it. */
  readonly name: string;
  /** Missions served. */
  readonly missions: number;
  /** Null when he is fit; else where he fell (`''` when an old record does not say). */
  readonly woundedIn: string | null;
  /** He takes a place from a unit of the force instead of coming on top. */
  readonly takesPlace: boolean;
}

export interface OfficerRowView {
  /** The officers the campaign has opened and this mission can take, wounded ones included. */
  readonly options: readonly OfficerOption[];
  /** The names of those it cannot take, because the force has no tank to give up. */
  readonly noPlace: readonly string[];
  /** Who is picked when the screen opens: the last one sent in when he is fit, else the first fit one, else nobody. */
  readonly chosen: string | null;
}

interface PlacementLike {
  readonly unit: string;
  readonly count: number;
  readonly from_ledger?: boolean;
  readonly tag?: string;
  readonly group?: unknown;
}

/** Would the runtime take `replaces` out of this force? The rule is `MissionRuntime.officerReplaces`'s and `start()`'s (a free
 *  placement, and not the only body); `officer-choice.test.ts` runs the two side by side. */
export function hasPlace(replaces: string, force: readonly PlacementLike[], ledger: LedgerData): boolean {
  const p = force.find((x) => x.unit === replaces && x.tag === undefined && x.group === undefined);
  if (p === undefined) return false;
  if (force.length > 1) return true;
  const pool = ledger['roster.surviving_units'];
  if (p.from_ledger !== true || pool === undefined) return p.count > 1;
  return Math.min(p.count, pool.filter((r) => r.type === p.unit).length) > 1;
}

/** The row, or null when the mission has no slot or the campaign has opened no officer: then there is nothing to choose. */
export function officerRow(o: {
  /** The RESOLVED mission: `upgrades_to` and `gate_only` decide which tanks the force really has. */
  readonly mission: { readonly officer_slots?: number; readonly starting_force?: readonly PlacementLike[] };
  readonly ledger: CampaignLedger;
  readonly officers: readonly { readonly id: string; readonly name: string; readonly unlock?: UnlockGate }[];
  readonly last: string | null;
}): OfficerRowView | null {
  if ((o.mission.officer_slots ?? 0) < 1) return null;
  const options: OfficerOption[] = [];
  const noPlace: string[] = [];
  for (const u of o.officers) {
    if (unlockReason(u.unlock, o.ledger) !== null) continue;
    const name = u.name.split(' ')[0];
    const replaces = REPLACES[u.id];
    if (replaces !== undefined && !hasPlace(replaces, o.mission.starting_force ?? [], o.ledger)) {
      noPlace.push(name);
      continue;
    }
    const r = o.ledger['roster.officers']?.find((x) => x.id === u.id);
    options.push({ id: u.id, name, missions: r?.missions ?? 0, woundedIn: r?.out === 1 ? (r.wounded_in ?? '') : null, takesPlace: replaces !== undefined });
  }
  if (options.length === 0 && noPlace.length === 0) return null;
  const fit = options.filter((x) => x.woundedIn === null);
  return { options, noPlace, chosen: (fit.find((x) => x.id === o.last) ?? fit[0])?.id ?? null };
}

/** The pick as the runtime takes it. */
export function officerSent(id: string | null): MissionOfficer | null {
  if (id === null) return null;
  const replaces = REPLACES[id];
  return replaces === undefined ? { unit: id } : { unit: id, replaces };
}

/**
 * The last officer sent in, on this browser. A preference: a lost mission writes nothing to the campaign, so the campaign cannot
 * remember it. Not one of the three campaign keys, in no save slot, and `?fresh` leaves it alone. This module is its only reader and
 * writer. With storage blocked nothing is remembered, and the first fit officer is picked.
 */
export const LAST_OFFICER_KEY = 'lions.officer.last';

export function lastOfficer(store: StorageLike | null): string | null {
  try {
    return store?.getItem(LAST_OFFICER_KEY) ?? null;
  } catch {
    return null;
  }
}

export function rememberOfficer(store: StorageLike | null, id: string): void {
  try {
    store?.setItem(LAST_OFFICER_KEY, id);
  } catch {
    // Blocked or full: the next deploy screen picks the first fit officer.
  }
}
