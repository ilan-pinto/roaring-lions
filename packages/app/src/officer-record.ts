/**
 * GH-2847 (officers S11): the officer's record on the campaign ledger (`roster.officers`, field-commanders design 1.5), and what it
 * buys him. The one writer of that key, and the one reader the boot has.
 *
 * Victory only, and that is the CALLER's rule, as it is `applyRosterCarryover`'s: a defeat writes nothing at all.
 */
import { applyService, serviceReached, type ServiceStep } from '@lions/data';
import type { MissionOfficer } from '@lions/sim';
import type { CampaignLedger, OfficerRecord } from './ledger-store';
import type { GarageOfficer } from './ui/garage-officer';

/** The missions officer `id` has been fielded in and survived. */
export const officerService = (ledger: CampaignLedger, id: string): number => ledger['roster.officers']?.find((r) => r.id === id)?.missions ?? 0;

/** The unit types a mission is built from, each officer's with the steps his service has reached. Everyone else's by reference. */
export function withService<T extends { readonly id: string }>(types: readonly T[], ledger: CampaignLedger): T[] {
  return types.map((u) => ('officer' in u ? applyService(u, officerService(ledger, u.id)) : u));
}

/**
 * The ledger after a won mission. The officer who was sent in and lived has one mission more; one who fell is out, with where it
 * happened, and his count stays. Everyone else who was out has now missed his mission and is fit again. The SAME object when
 * nothing changes, so a campaign without officers is written byte for byte as before.
 *
 * A mission that writes nothing to the ledger (the tutorial, `produces` empty) is no campaign mission: it neither counts nor heals.
 *
 * `repeat`: the campaign had won this mission before. It still ends a wound, and one who falls in it is still out, but it is no
 * service: else one short mission, won six times, would earn all of it.
 */
export function recordOfficer(
  ledger: CampaignLedger,
  mission: { readonly id: string; readonly ledger: { readonly produces: readonly unknown[] } },
  sent: MissionOfficer | null,
  outcome: { readonly fielded: boolean; readonly alive: boolean },
  repeat: boolean
): CampaignLedger {
  if (mission.ledger.produces.length === 0) return ledger;
  const before = ledger['roster.officers'] ?? [];
  const id = outcome.fielded ? (sent?.unit ?? null) : null;
  let changed = false;
  const after = before.map((r): OfficerRecord => {
    if (r.out === 0) return r;
    changed = true;
    return { id: r.id, missions: r.missions, out: 0 };
  });
  if (id !== null) {
    changed = true;
    const at = after.findIndex((r) => r.id === id);
    const missions = at < 0 ? 0 : after[at].missions;
    const now: OfficerRecord = outcome.alive ? { id, missions: repeat ? missions : missions + 1, out: 0 } : { id, missions, out: 1, wounded_in: mission.id };
    if (at < 0) after.push(now);
    else after[at] = now;
  }
  return changed ? { ...ledger, 'roster.officers': after } : ledger;
}

/** What the debrief says about the officer who was sent in. */
export interface OfficerReport {
  readonly type: string;
  /** The first name, as the HUD card and the deploy row use it. */
  readonly name: string;
  readonly lived: boolean;
  /** His missions, this one counted. */
  readonly missions: number;
  /** The steps of service this mission reached. */
  readonly reached: readonly ServiceStep[];
}

/** `before` and `after` are the ledgers on either side of `recordOfficer`. Null when no officer took the field, and on a mission that
 *  writes nothing to the ledger: neither has anything to say. */
export function officerReport(
  unit: { readonly id: string; readonly name: string },
  mission: { readonly ledger: { readonly produces: readonly unknown[] } },
  outcome: { readonly fielded: boolean; readonly alive: boolean },
  before: CampaignLedger,
  after: CampaignLedger
): OfficerReport | null {
  if (!outcome.fielded || mission.ledger.produces.length === 0) return null;
  const was = officerService(before, unit.id);
  const missions = officerService(after, unit.id);
  return { type: unit.id, name: unit.name.split(' ')[0], lived: outcome.alive, missions, reached: serviceReached(unit, missions).filter((s) => s.missions > was) };
}

/** The Garage's view of an officer: his branch, his record in this campaign and what service gives him. Undefined for a unit. */
export function garageOfficer(u: { readonly id: string }, ledger: CampaignLedger): GarageOfficer | undefined {
  if (!('officer' in u)) return undefined;
  const r = ledger['roster.officers']?.find((x) => x.id === u.id);
  return {
    branch: (u.officer as { branch: string }).branch,
    missions: r?.missions ?? 0,
    woundedIn: r?.out === 1 ? (r.wounded_in ?? '') : null,
    service: serviceReached(u, Infinity),
  };
}
