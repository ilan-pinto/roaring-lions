// GH-298 (officers S6, from the steward's read of PR 2894): a snapshot that carries an impossible officer column is refused, never
// restored. Two peers that took such bytes could part unseen: with `officerLive` false, hash() does not fold the officer block, and a
// `dugIn` above 3 reads past the end of the cover tables.
import { describe, expect, it } from 'vitest';
import { officerWorld } from './officer-world.test-helper';
import type { Sim } from './sim';
import { SnapshotRefused, encodeSim, restoreSim } from './snapshot';

type Cols = Record<string, unknown>;
const internals = (sim: Sim): Cols => sim as unknown as Cols;
const set = (s: Cols, name: string, i: number, v: number): void => {
  const arr = s[name] as Int32Array;
  arr[i] = v;
  expect(arr[i], `${name} holds ${v}`).toBe(v);
};
/** A world past its orders: aura columns written, Dalia's unit dug in. */
function source(): Sim {
  const w = officerWorld();
  w.sim.queueCommand({ kind: 'digIn', officer: w.dalia });
  for (let t = 0; t < 60; t++) w.sim.tick();
  expect(w.sim.digSettleOf(w.dalia), 'Dalia digs').toBeGreaterThan(0);
  return w.sim;
}
const restored = (from: Sim): (() => Sim) => () => {
  const to = officerWorld().sim;
  restoreSim(to, encodeSim(from, {}));
  return to;
};

describe('a restore refuses an impossible officer column', () => {
  it('the untouched world restores to the same hash', () => {
    const from = source();
    expect(restored(from)().hash()).toBe(from.hash());
  });

  // Mutation: delete any one check in snapshot.ts (its case then restores).
  const cases: readonly [string, (s: Cols) => void, RegExp][] = [
    ['the latch off and a cover cap of 200', (s) => { s.officerLive = false; set(s, 'dugIn', 1, 200); }, /officerLive false/],
    ['the latch off in a world with a living officer', (s) => { s.officerLive = false; }, /unit \d+: a living officer with officerLive false/],
    ['a scrape past heavy cover', (s) => set(s, 'dugIn', 1, 4), /unit 1: dig-in cover cap 4 is outside 0\.\.3/],
    ['a settle below zero', (s) => set(s, 'digSettle', 1, -1), /unit 1: dig-in settle -1 is negative/],
    ['a fallen man of an officer below -1', (s) => set(s, 'bornOfOfficer', 1, -2), /unit 1: fallen from officer -2/],
    ['a fallen man of an officer past the unit count', (s) => set(s, 'bornOfOfficer', 1, s.count as number), /unit 1: fallen from officer \d+/],
  ];
  it.each(cases)('%s', (_name, poke, msg) => {
    const from = source();
    poke(internals(from));
    expect(restored(from)).toThrow(SnapshotRefused);
    expect(restored(from)).toThrow(msg);
  });

  // With no officer alive the living-officer check says nothing, so each column must answer for itself.
  const COLUMNS: readonly [string, number][] = [
    ['auraSuppDecay', 64802], ['auraRoutTicks', 300], ['auraDistribute', 1], ['auraWorkRate', 93622], ['auraBuildRate', 87381], ['auraSigMult', 131072],
    ['ordCharges', 1], ['ordCooldown', 700], ['sigBoostUntil', 700], ['assaultUntil', 700], ['recoverUntil', 700], ['digSettle', 5], ['dugIn', 1], ['bornOfOfficer', 0],
  ];
  it.each(COLUMNS)('the latch off and %s set to %d', (name, v) => {
    const plain = officerWorld().sim;
    const s = internals(plain);
    // The world as a match with no officer has it: nobody alive, the latch off, every officer column at its resting value.
    (s.alive as Uint8Array).fill(0);
    s.officerLive = false;
    (s.ordCharges as Uint8Array).fill(0);
    expect(restored(plain), 'at rest').not.toThrow();
    set(s, name, 2, v);
    expect(restored(plain)).toThrow(SnapshotRefused);
    expect(restored(plain)).toThrow(new RegExp(`${name}\\[2\\] is ${v} with officerLive false`));
  });
});
