/**
 * GH-1384, the lead's ruling of 27 Dec 2026, "Yes, keep them": a player who owns today's top tier of the branched track on these
 * six units keeps today's full values; new buyers choose one of the two. "Owns it and has no recorded pick" is that player: every
 * buy of a branched tier records a pick (`buyBranch`, `buyBranchWithCoins`, and the plain buys refuse the tier), so only a tier held
 * from before the choice has none. The free Switch or the full Return stays open to them (`@lions/economy`'s `branch-legacy.ts`).
 *
 * A list in code, not a flag in the unit JSON: it is about past purchases, not about a unit, and a key under `data/units` moves the
 * sim-epoch fingerprint.
 */
/** Unit -> the track whose top tier its owners keep. */
export const OWNERS_KEEP_TIER: Readonly<Record<string, string>> = {
  at_team: 'sensors',
  mortar_team: 'sensors',
  recon_drone: 'sensors',
  scout_shachaf: 'sensors',
  dozer_d9: 'armour',
  apc_kipod: 'armour',
};

export function ownersKeepTier(unitId: string, track: string): boolean {
  return Object.hasOwn(OWNERS_KEEP_TIER, unitId) && OWNERS_KEEP_TIER[unitId] === track;
}
