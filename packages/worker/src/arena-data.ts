/**
 * The ONE place the Worker learns what arena results are bundled (GH-954 P3, P4). The first publication (P4, the
 * lead's ruling of 27 Nov 2026, merged only by the lead, D-P2) bundles `data/arena/results.json`. If that file is ever
 * reverted (D-P9: a revert PR, never a redaction) this line goes back to `null` in the same PR, and the page says so
 * honestly. `arena-results.test.ts` goes red if the file exists while this says `null`, and the reverse.
 */
import results from '../../../data/arena/results.json';
import type { ArenaResults } from '../../../tools/src/net/arena-publish';

export const ARENA_RESULTS: ArenaResults | null = results as unknown as ArenaResults;
