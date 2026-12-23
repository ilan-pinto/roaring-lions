/**
 * GH-2847 (officers S11): what an officer's service has earned him. A unit JSON's `service` is a list of steps, each reached by a
 * count of missions fielded and survived, and each a DELTA of its own on a narrow whitelist (unlike an upgrade tier, whose patch is
 * cumulative over base). Applied to the type before `@lions/sim` registers it, as `applyUpgrades` is, so the sim never learns
 * that service exists.
 *
 * The count lives on the campaign ledger (`roster.officers`), written by the app. A leaf, like the module it borrows from.
 */
import { addDeltaAlongPath, readPath, type UpgradableUnit } from './upgrades';

export interface ServiceStep {
  readonly missions: number;
  readonly patch: Readonly<Record<string, number>>;
}

/** The paths a step may patch, mirrored from `unit.schema.json`'s `service[].patch.propertyNames.pattern` (pinned by the spec). */
export const SERVICE_PATH = /^(aura\.area\[0\]\.radius|orders\.[a-z_]+\.(charges|radius))$/;

/** The steps of `unit` that `missions` has reached, in order; none for a unit with no service. */
export function serviceReached(unit: object, missions: number): readonly ServiceStep[] {
  const steps = 'service' in unit && Array.isArray(unit.service) ? (unit.service as readonly ServiceStep[]) : [];
  return steps.filter((s) => missions >= s.missions);
}

/** `unit` with every step it has reached applied. The SAME object when it has reached none. */
export function applyService<T extends { readonly id: string }>(unit: T, missions: number): T {
  const reached = serviceReached(unit, missions);
  if (reached.length === 0) return unit;
  const out: Record<string, unknown> = { ...unit };
  for (const step of reached) {
    for (const [path, delta] of Object.entries(step.patch)) {
      // The validator refuses both, so either is a programming error, never data to paper over.
      if (!SERVICE_PATH.test(path)) throw new Error(`applyService: ${unit.id} patches "${path}", which service may not touch`);
      if (readPath(out as unknown as UpgradableUnit, path) === undefined) throw new Error(`applyService: ${unit.id} has no ${path}`);
      addDeltaAlongPath(out, path, delta, unit.id);
    }
  }
  return out as T;
}
