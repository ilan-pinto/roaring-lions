/**
 * GH-298 (officers S9b): THE switch for the field commanders on the player's screens. The four officer types are in `units` from
 * this slice on, so the sim, the saves and the art know them, but nothing can field one before the deploy row and the garage
 * section (S11) and the balance gate (S12). While it is false no screen lists an officer and nothing sells one: the Stores, the
 * Garage and the debrief's "now available" line all ask `listedUnit`, and so does the server, whose purchase check reads the
 * Stores' own catalogue. A module of its own so a test can flip it for every reader at once (`vi.mock`), as `branches-open.ts` is.
 *
 * It does NOT govern the build dock: an officer is never built at a camp, open or closed (he comes through a mission's officer
 * slot), so that is `isOfficerUnit` alone, and the runtime refuses the order itself (`MissionRuntime.canBuild`).
 */
export const OFFICERS_OPEN: boolean = false;

/** A field commander: a unit JSON entry with an `officer` block. */
export function isOfficerUnit(u: object): boolean {
  return 'officer' in u && u.officer !== undefined;
}

/** Is this a unit a player's screens list, sell and announce? A KDF type, not a casualty the sim makes (`wounded`, GH-707), and
 *  an officer only while `open`. */
export function listedUnit(u: { readonly faction: string; readonly role: string }, open: boolean = OFFICERS_OPEN): boolean {
  return u.faction === 'kdf' && u.role !== 'wounded' && (open || !isOfficerUnit(u));
}
