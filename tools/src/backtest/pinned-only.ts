// Labels that end in one of these are replays held on the pinned seed only: `(max tier)` since the brigade economy's Task 5, and `(track replay)`
// (GH-1144), the nine bought units' tracks one at a time. The 30-seed plan sweep and the intel gate leave them out: a replay is judged against its
// own plain line, not swept. (`(known passive win)`, GH-1385, was retired by GH-1378 Q12: no control is expected to win now.) A module of its own so the intel gate (tests import it) does not load the harness to read one list.
export const PINNED_ONLY_SUFFIXES = ['(max tier)', '(track replay)'] as const;
export const isPinnedOnly = (label: string): boolean => PINNED_ONLY_SUFFIXES.some((suffix) => label.endsWith(suffix));

/** GH-1384: the label of a plain victory's branch-2 max-tier replay (`<id> branch 2 (max tier)`). It still ends in `(max tier)`, so it
 *  is pinned-only like the branch-1 one. */
export const branchTwoMaxTierLabel = (id: string): string => `${id} branch 2 (max tier)`;
/** Which maxed player a replay fields (GH-1384): every branched track on branch 1 or 2, or `owner`, who held every top tier before
 *  the choice (today's values where owners keep them, the lead, 27 Dec 2026; pick 1 elsewhere). */
export type MaxVector = 1 | 2 | 'owner';
/** The max-tier replays of one plain victory: one while the branch switch is closed, all three once it is open. */
export const maxTierVectors = (open: boolean): readonly MaxVector[] => (open ? [1, 2, 'owner'] : [1]);
const ownerMaxTierLabel = (id: string): string => `${id} kept owner (max tier)`;
export const maxTierLabel = (id: string, v: MaxVector): string => (v === 1 ? `${id} (max tier)` : v === 2 ? branchTwoMaxTierLabel(id) : ownerMaxTierLabel(id));
/** GH-1384, the lead's ruling on PR 1584: the replays a branched tier ADDS are REPORT-ONLY for the win floor (`min_win_seconds`). The floor
 *  counts the runs it counted before branched tiers, the branch-1 `(max tier)` replay included, so the floors stay as they are. */
export const isFloorReportOnly = (label: string): boolean => label.endsWith(' branch 2 (max tier)') || label.endsWith(' kept owner (max tier)');
