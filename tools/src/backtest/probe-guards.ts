// GH-2456: the pure parts of the structure-fire and first-contact probes, kept here so a test can call them without
// running a mission (both probes run their whole sweep at import time).
//
// A misspelt `--missions` id used to be filtered away silently: the probe ran nothing and exited 0. And
// structure-fire-probe skipped a mission whose world failed to build (catch, continue), so its exit code, read only
// from own or protected rows, said clean; first-contact-probe printed that row but exited 0 on it too. passive-probe.ts
// already refuses an unknown id; these use its message.

/** The ids a probe runs, sorted: every shipped mission when `only` is empty, else those named. An id that is not a
 *  shipped mission throws `no shipped mission "<id>"`, the passive probe's message. */
export function probeMissionIds(only: readonly string[], shipped: readonly string[]): string[] {
  const known = new Set(shipped);
  for (const id of only) if (!known.has(id)) throw new Error(`no shipped mission "${id}"`);
  return shipped.filter((id) => only.length === 0 || only.includes(id)).sort();
}

/** The structure-fire classes that fail the run: a shot at the shooter's own or a protected structure, and a world
 *  that did not build (a mission the probe could not read at all). */
export const STRUCTURE_FIRE_FAILING = ['own', 'protected', 'unbuilt'] as const;

/** The structure-fire probe's exit code over its rows: 1 when any row is in a failing class, else 0. */
export function structureFireExitCode(rows: readonly { cls: string }[]): 0 | 1 {
  const failing: readonly string[] = STRUCTURE_FIRE_FAILING;
  return rows.some((r) => failing.includes(r.cls)) ? 1 : 0;
}

/** The first-contact probe's exit code: 1 when a trigger fired early, the probe disagreed with the runtime, or a world
 *  did not build (the probe already printed that row; it no longer passes for clean). */
export function firstContactExitCode(counts: { early: number; mismatch: number; unbuilt: number }): 0 | 1 {
  return counts.early > 0 || counts.mismatch > 0 || counts.unbuilt > 0 ? 1 : 0;
}
