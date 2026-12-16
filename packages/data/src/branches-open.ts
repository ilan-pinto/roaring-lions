/**
 * GH-1384, GH-2248: THE switch for branched upgrade tiers. It is OPEN (the lead's ruling of 27 Nov 2026, GH-1384): a unit's
 * top Garage tier that forks is a choice between two branches, and a pick decides which branch's numbers play.
 *
 *   - `applyUpgrades` and `tierPatch` resolve a branched tier from the player's pick (branch 1 or 2); a branched tier with
 *     no pick, or a pick that is not 1 or 2, is not applied (the track resolves as owned to the tier under it);
 *   - `@lions/economy`'s shipped branched table is the roster's (`shippedBranched`): a buy of a branched tier names its
 *     branch, the migration writes pick 1 and a legacy marker for what an older store already owned, and the stored account
 *     and wallet carry `picks` and `legacy` (`ACCOUNT_VERSION` 3, `ROAR_VERSION` 2);
 *   - mid-mission resume, the replay start and the room path carry the picks; the member's Switch and Return routes are
 *     registered, the spend and credit Buy routes read `branch` and `pick`, and `settleRow` settles an older row.
 *
 * Closed, a branched tier plays as its ENVELOPE (the per-path maximum of the two branches, which the validator's B6 and the
 * guard test's case 7 hold equal, to the digit, to the old linear tier 3) and the shipped branched table is empty. That path
 * is kept and covered: the `*-closed.test.ts` files and the closed pins mock this module false (`vi.mock` of
 * `branches-open`), so turning the switch back off is a one-line change (but see `branchesOneWay` in the Worker's
 * `account/credit.ts`: a member row written while it was open refuses every write once it is closed, GH-1680 C10). A module
 * of its own so a test can flip it for every reader at once.
 */
export const BRANCHES_OPEN: boolean = true;
