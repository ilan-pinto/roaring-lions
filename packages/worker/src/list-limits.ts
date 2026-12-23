/** GH-3004: the most rows each list of the /stats page shows. A read asks for one row more than its limit, and hands it over: past
 *  `limit` rows the page shows the limit's and says there are more. */
export const LIST_MAX = { days: 400, steps: 100, testers: 500, accounts: 500, errors: 30, groups: 30, timeline: 200 } as const;

/** GH-3004: how much of an account's two stored lists the page is sent: the names that fit whole in this many characters of each. Every
 *  unit and every upgrade the game has fits (`stats-account.test.ts`); past that the page says how many more there are. */
export const ACCOUNT_TEXT = { unlocks: 600, tiers: 2_500 } as const;
