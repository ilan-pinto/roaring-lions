import type { AttachedUnit } from './ui/force-bar';

/** The slice of a `starting_force` placement the Field order reads. */
export interface ForcePlacement {
  unit: string;
  count: number;
  from_ledger?: boolean;
}

/** A medic, by what it can do and not by its id: the unit that can rescue the wounded. */
export const isMedicUnit = (u: { abilities?: readonly string[] } | undefined): boolean => u?.abilities?.includes('rescue') === true;

/**
 * The Field order's fixed cards: the mission's own (non-ledger) placements, one
 * entry per placement -- a placement of count 3 is one entry of count 3, never
 * three -- each marked `onLoan` when its index is in `loaned`, and `medic` when
 * `isMedic` says so (the force strip draws those first, GH-3508).
 *
 * `resolvedForce` MUST be the force `loanedPlacements` indexes: the RESOLVED
 * `starting_force`, after `resolveUpgrades`. An `upgrades_to` placement changes
 * its unit and a `gate_only` one is dropped, so indices into the authored array
 * would point at the wrong row. Filtering out `from_ledger` rows happens here,
 * after the indices are read, so a lent placement that follows a ledger one
 * still lands on its own index.
 */
export function attachedFor(
  resolvedForce: readonly ForcePlacement[],
  loaned: readonly number[] | undefined,
  unitName: (type: string) => string,
  isMedic: (type: string) => boolean
): AttachedUnit[] {
  const lent = new Set(loaned ?? []);
  const out: AttachedUnit[] = [];
  resolvedForce.forEach((p, i) => {
    if (p.from_ledger === true) return;
    out.push({ type: p.unit, name: unitName(p.unit), count: p.count, onLoan: lent.has(i), ...(isMedic(p.unit) ? { medic: true } : {}) });
  });
  return out;
}
