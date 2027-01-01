// GH-3508 (the lead, 31 Dec 2026: "by default there should be a medic at every mission").
// Every shipped mission starts with a medic team, so a new mission cannot forget one. "Medic" is what
// the unit can do, the app's own `isMedicUnit` (it rescues the wounded), so the deploy screen and this
// test cannot disagree about which card leads the force strip.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { isMedicUnit } from '../../packages/app/src/attached-force';

const DIR = fileURLToPath(new URL('../../data/missions/', import.meta.url));

interface Placement {
  unit: string;
  count?: number;
  from_ledger?: boolean;
  gate_only?: boolean;
}

/** Missions that start without one, by name. Whether the tutorial gets one is the lead's to decide. */
const NO_MEDIC: Readonly<Record<string, string>> = {
  beit_sahwan_0_tutorial: 'the training range; the lead has not ruled on it',
};

const missions = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(DIR + f, 'utf8')) as { id: string; starting_force?: Placement[] });

const medicsOf = (force: readonly Placement[]): Placement[] =>
  force.filter((p) => isMedicUnit((units as Record<string, { abilities?: readonly string[] }>)[p.unit]) && (p.count ?? 1) > 0);

describe('every mission starts with a medic team (GH-3508)', () => {
  it('reads the shipped missions, and every name on the exception list is one of them', () => {
    expect(missions.length).toBeGreaterThanOrEqual(49);
    const ids = missions.map((m) => m.id);
    for (const id of Object.keys(NO_MEDIC)) expect(ids).toContain(id);
  });

  for (const m of missions) {
    const medics = medicsOf(m.starting_force ?? []);
    if (m.id in NO_MEDIC) {
      // When this fails the mission has one now: delete its line from NO_MEDIC.
      it(`${m.id}: starts without one, as the list says`, () => {
        expect(medics).toEqual([]);
      });
      continue;
    }
    it(`${m.id}: starts with a medic team that is the mission's own`, () => {
      expect(medics.length).toBeGreaterThan(0);
      // Its own, not the roster's and not behind a gate: the deploy screen leads with the mission's
      // fixed cards, and a `gate_only` row is dropped for a player who has not earned the upgrade.
      for (const p of medics) expect([p.from_ledger === true, p.gate_only === true]).toEqual([false, false]);
    });
  }
});
