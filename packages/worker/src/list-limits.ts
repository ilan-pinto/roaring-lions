/** GH-3004: the most rows each list of the /stats page shows. A read asks for one row more than its limit, and hands it over: past
 *  `limit` rows the page shows the limit's and says there are more. */
export const LIST_MAX = { days: 400, steps: 100, testers: 500, accounts: 500, errors: 30, groups: 30, timeline: 200 } as const;
