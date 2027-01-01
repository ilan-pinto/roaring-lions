// GH-3507: a preload for `missile-speed.ts`. It writes one trial set of missile speeds into the sim's own table IN MEMORY, before the
// tool that follows runs a tick. `packages/sim/src/tuning.ts` is not edited, and with no `MISSILE_SPEED` set nothing here does anything.
//
//   cd tools; MISSILE_SPEED=8,10,9 npx tsx --import ./src/backtest/missile-speed-preload.ts src/balance/cli.ts
//
// The three numbers are the guided missile (`atgm`), the shoulder rocket (`rpg`) and the rocket battery (`rocket`), in tiles a second.
// The sim reads `PROJ_SPEED` at each shot, so the table is live. A tool that starts children with `process.execArgv` passes this on.
//
// `MISSILE_SPEED_PROOF=<file>`: each process adds one line, its arguments and the speeds it really holds. The caller refuses a run whose
// processes did not all hold the set it asked for: a trial that quietly ran at today's speeds would read as "no change".

import { appendFileSync } from 'node:fs';
import { WEAPON_CLASS } from '@lions/sim';
import { PROJ_SPEED } from '../../../packages/sim/src/tuning';

export const TRIAL_CLASSES = ['atgm', 'rpg', 'rocket'] as const;
export type TrialClass = (typeof TRIAL_CLASSES)[number];

/** The speeds the sim holds now, tiles a second, in `TRIAL_CLASSES`' order. */
export const heldSpeeds = (): number[] => TRIAL_CLASSES.map((c) => PROJ_SPEED[WEAPON_CLASS[c]] / 65536);

/** `text` ("8,10,9") as three speeds: quarters of a tile a second, above zero. */
export function parseSpeeds(text: string): number[] {
  const out = text.split(',').map(Number);
  if (out.length !== TRIAL_CLASSES.length || !out.every((v) => v > 0 && Number.isInteger(v * 4))) {
    throw new Error(`missile-speed: "${text}" is not three speeds (${TRIAL_CLASSES.join(', ')})`);
  }
  return out;
}

export function holdSpeeds(speeds: readonly number[]): void {
  TRIAL_CLASSES.forEach((c, i) => {
    PROJ_SPEED[WEAPON_CLASS[c]] = speeds[i] * 65536;
  });
}

const asked = process.env.MISSILE_SPEED;
if (asked !== undefined && asked !== '') holdSpeeds(parseSpeeds(asked));
const proof = process.env.MISSILE_SPEED_PROOF;
if (proof !== undefined && proof !== '') appendFileSync(proof, `${JSON.stringify({ pid: process.pid, args: process.argv.slice(2), speeds: heldSpeeds() })}\n`);
