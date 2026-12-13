/**
 * The one replay the app holds (GH-2062): the last versus match (or, GH-2104, single-player mission) this page finished, kept in memory so the viewer
 * (`ui/replay-viewer.ts`) can play it back without a file. One slot, never written to storage: a reload forgets it,
 * which is right, because a recording only means something to the build that made it (`replay-file.ts`).
 *
 * Kept apart from the recorder so the viewer, which loads on demand, can read it without taking the recorder with it.
 */
import type { ReplayDoc } from './replay-file';

/** A versus match or (GH-2104) a single-player mission: whichever finished last on this page. */
let held: ReplayDoc | null = null;

/** Keep `file` as the replay the viewer opens, replacing any earlier one. */
export function holdReplay(file: ReplayDoc): void {
  held = file;
}

/** The held replay, or null when this page has finished no match (or a viewer file was dropped). */
export function heldReplay(): ReplayDoc | null {
  return held;
}

/** Forget the held replay. */
export function dropHeldReplay(): void {
  held = null;
}
