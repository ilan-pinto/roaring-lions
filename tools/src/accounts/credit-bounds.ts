// GENERATED OUTPUT, NEVER HAND-EDITED: this file writes data/accounts/credit_bounds.json (`pnpm credit:bounds`).
// JSON carries no comment, so this header is the "do not edit" note, and tools/src/credit_bounds.test.ts
// regenerates and compares (GH-1680 C2, design section 2).
//
// For every mission whose `ledger.produces` is non-empty (the tutorial's is empty, so it is absent and pays 0), the
// bounds the Worker clamps a victory's client-reported credit facts to, and the most that mission can ever pay:
//   carrying  the secondaries flagged `carries: true` (all of them complete is the most a run can report);
//   force     the most bodies the authored `starting_force` can field: every placement at its full `count`, each
//             passenger on each carrier counted, a `gate_only` placement included. This is the bound on the runtime's
//             `startingCount` (the "fielded" fact): a `from_ledger` draw fields at most `count`, `resolveUpgrades` only
//             swaps a unit or drops a `gate_only` entry, and no posture overlay adds a starting body (`remove_starting`
//             only takes some away; relief arrives by trigger, after the snapshot). `playtest.ts` checks every ladder
//             run's credits against the ceiling, which is where a drift between this count and the runtime's shows;
//   failBelow the mission's authored `roe.fail_below`, or null (an overlay only raises it, which lowers the pay);
//   ceiling   `creditsFor(victory, carrying complete, force fielded, 0 lost, roe 100)`, through the sim's own rule.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { missions } from '@lions/data/content';
import { creditsFor } from '../../../packages/sim/src/credits';
import type { MissionJson, PlacementJson } from '../../../packages/sim/src/mission';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const CREDIT_BOUNDS_PATH = resolve(ROOT, 'data/accounts/credit_bounds.json');

export interface CreditBound {
  carrying: number;
  force: number;
  failBelow: number | null;
  ceiling: number;
}

/** The most bodies one placement fields: its count, and on each of them every passenger placement's count. */
function bodies(p: PlacementJson): number {
  let riders = 0;
  for (const q of p.passengers ?? []) riders += bodies(q);
  return p.count * (1 + riders);
}

export function creditBoundOf(m: MissionJson): CreditBound {
  const carrying = m.objectives.filter((o) => !o.primary && o.carries === true).length;
  let force = 0;
  for (const p of m.starting_force ?? []) force += bodies(p);
  const failBelow = m.roe?.fail_below;
  const ceiling = creditsFor({ result: 'victory', carryingComplete: carrying, fielded: force, lost: 0, roe: 100, failBelow });
  return { carrying, force, failBelow: failBelow ?? null, ceiling };
}

/** Every paying mission's bounds, keyed by id in id order (the file is diffed, so its order is fixed). */
export function buildCreditBounds(all: Readonly<Record<string, MissionJson>> = missions as unknown as Record<string, MissionJson>): {
  credit_bounds: Record<string, CreditBound>;
} {
  const out: Record<string, CreditBound> = {};
  for (const id of Object.keys(all).sort()) {
    const m = all[id];
    if (m === undefined || m.ledger.produces.length === 0) continue;
    out[id] = creditBoundOf(m);
  }
  return { credit_bounds: out };
}

export const creditBoundsText = (): string => JSON.stringify(buildCreditBounds(), null, 2) + '\n';

const invoked = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const text = creditBoundsText();
  writeFileSync(CREDIT_BOUNDS_PATH, text);
  console.log(`wrote ${CREDIT_BOUNDS_PATH} (${Object.keys(JSON.parse(text).credit_bounds as object).length} missions)`);
}
