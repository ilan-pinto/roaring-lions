// The code factory's pacing governor (docs/superpowers/specs/2026-11-24-code-factory-design.md, S0 and rulings Q5, Q7, Q17).
//
// Pure arithmetic over a usage reading and the weekly reset: no I/O, no judgement, so it can run on a schedule.
//
//   node tools/factory/pace.mjs --used=<n> [--now=<ISO>] [--reset=<ISO>]
//
// PRIVACY (this repository and its issues are public). The PM reads usage privately and passes it here as `--used`.
// The reading is never posted, never written to a file and never printed: the CLI prints ONLY the decision and the
// builder cap, and the module writes nothing. Only that decision may be shared.
//
// Node built-ins only.

import { fileURLToPath } from 'node:url';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const WEEK_MS = 7 * DAY_MS;
const RESET_WEEKDAY = 3; // Wednesday, getUTCDay()
const RESET_HOUR = 11; // 11:00 UTC

/**
 * The next Wednesday 11:00 UTC at or after `nowMs` (exactly at the reset returns that same instant).
 * @param {number} nowMs
 * @returns {number}
 */
export function nextResetMs(nowMs) {
  if (!Number.isFinite(nowMs)) throw new Error('nowMs must be a finite number');
  const d = new Date(nowMs);
  const todayAtReset = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), RESET_HOUR);
  const daysAhead = (RESET_WEEKDAY - d.getUTCDay() + 7) % 7;
  let reset = todayAtReset + daysAhead * DAY_MS;
  if (reset < nowMs) reset += WEEK_MS;
  return reset;
}

/**
 * The pacing decision and the parallel-builder cap.
 *
 * The builder cap (Q7: BUILDER_CAP, auto-lowered) steps down 7, 7, 1, 0: the same 7 on, behind or ahead of pace, 1 when
 * Opus is held, 0 when stopped (the lead, 15 Dec). The cap and the two thresholds (Q5) are his.
 * @param {{usedPct: number, nowMs: number, resetMs: number, opusAheadLimit?: number, hardStopPct?: number}} input
 * @returns {{decision: 'ok' | 'no-new-opus' | 'stop-all', builders: number}}
 */
/** The parallel-builder cap on or behind pace (Q7). The lead raised it from 4 to 7 on 15 Dec. */
export const BUILDER_CAP = 7;
/** The cap when ahead of pace but under the Opus limit: 7, the same as on pace (the lead, 15 Dec). */
export const AHEAD_CAP = 7;

export function paceDecision({ usedPct, nowMs, resetMs, opusAheadLimit = 5, hardStopPct = 90 }) {
  if (typeof usedPct !== 'number' || !Number.isFinite(usedPct) || usedPct < 0 || usedPct > 100) {
    throw new Error('usedPct must be a finite number from 0 to 100');
  }
  if (!Number.isFinite(nowMs) || !Number.isFinite(resetMs)) throw new Error('nowMs and resetMs must be finite numbers');
  if (nowMs > resetMs || nowMs < resetMs - WEEK_MS) throw new Error('nowMs must fall in the 7 days ending at resetMs');
  const expectedPct = ((nowMs - (resetMs - WEEK_MS)) / WEEK_MS) * 100;
  const ahead = usedPct - expectedPct;
  if (usedPct >= hardStopPct) return { decision: 'stop-all', builders: 0 };
  if (ahead > opusAheadLimit) return { decision: 'no-new-opus', builders: 1 };
  return { decision: 'ok', builders: ahead <= 0 ? BUILDER_CAP : AHEAD_CAP };
}

function main(argv) {
  const arg = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const used = arg('used');
  if (used === undefined || used === '') {
    console.error('pace: usage reading required (the PM passes it privately)');
    process.exit(2);
  }
  const nowMs = arg('now') === undefined ? Date.now() : Date.parse(arg('now'));
  const resetMs = arg('reset') === undefined ? nextResetMs(nowMs) : Date.parse(arg('reset'));
  const { decision, builders } = paceDecision({ usedPct: Number(used), nowMs, resetMs });
  console.log(`pace: ${decision}; builders: ${builders}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    // The message never carries the reading: paceDecision's messages name no value.
    console.error(`pace: ${err instanceof Error ? err.message : 'bad input'}`);
    process.exit(1);
  }
}
