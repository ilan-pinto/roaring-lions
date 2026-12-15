/**
 * The one projection of the server-held credits onto a brigade account (GH-1680 C5, the approved design §3 and §4).
 *
 * While `flags.credits` is open and a member has a `brigade_state` row, the credit fields of their brigade are that row's
 * and nothing else's. Two readers lay the row over an account and must agree byte for byte:
 *   - the app's `readAccount` (account-store.ts, `withServerCredits`, since C4), over the campaign's brigade;
 *   - the Worker's answers and its rollback MIRROR (`campaign_state.brigade`, written in the same batch as every credit
 *     write, so closing the flag or reverting the Worker reads what the row held).
 * The version, `grants` and `coupons` stay the account's: they are not credit fields. `picks` and `legacy` are laid on
 * only where the account already carries the key or the row holds one, so a build with branching closed keeps dev's
 * shape (no `picks` key at all).
 */
import type { CreditsView } from './account-wire';
import type { BrigadeAccount } from './brigade';

/** A `brigade_state` row's state: a `CreditsView` without its revision. */
export type CreditFields = Omit<CreditsView, 'revision'>;

export function projectCredits(a: BrigadeAccount, c: CreditFields): BrigadeAccount {
  const branchy = (k: 'picks' | 'legacy'): boolean => k in a || Object.keys(c[k]).length > 0;
  return {
    ...a,
    balance: c.balance,
    earned_total: c.earned_total,
    paid: c.paid,
    campaign_paid: c.campaign_paid,
    unlocks: c.unlocks,
    upgrades: c.upgrades,
    ...(branchy('picks') ? { picks: c.picks } : {}),
    ...(branchy('legacy') ? { legacy: c.legacy } : {}),
  };
}
