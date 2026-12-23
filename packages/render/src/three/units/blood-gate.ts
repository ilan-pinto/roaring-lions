/**
 * GH-3103: WHO MAY BLEED. The one gate for blood and injuries (the lead's ruling of 23 Dec 2026: soldiers of both sides, civilians never).
 * Every blood effect (the body rule, the ground pool, the hit spatter) asks this function and nothing else. Pure: no `three`, no sim.
 *
 * Default-deny: an unknown faction is not a soldier, side 2 (the civilians' side) never bleeds whatever the type says, and a
 * `civilian` faction never bleeds whatever side it was placed on. `tools/src/blood_gate.test.ts` holds the whole unit catalogue to it
 * (every type the data calls a civilian, every catalogue entry that says `civilian`, and that the two agree).
 *
 * Presentation only. Nothing here is read by the sim.
 */

/** 0 = off, 1 = strong, 2 = stronger (the `&blood` flag; the setting is on/off and picks the default strength). */
export type BloodStrength = 0 | 1 | 2;

/** The mesh catalogue's faction names (`MeshFactionName`, `packages/app/src/mesh-catalogue.ts`). */
export type BloodFaction = 'kdf' | 'enemy' | 'civilian';

export function bloodAllowed(strength: BloodStrength, faction: string | undefined, side: number): boolean {
  if (strength === 0) return false;
  if (side === 2) return false;
  return faction === 'kdf' || faction === 'enemy';
}
