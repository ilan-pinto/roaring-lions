// GH-2847 (officers S11): the record a won mission writes, and what the next one fields of it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { sanitiseLedger } from './ledger-shape';
import type { CampaignLedger, OfficerRecord } from './ledger-store';
import { recordOfficer, withService } from './officer-record';

const MISSION = { id: 'qarn_hadid_2', ledger: { produces: ['roster.surviving_units'] } };
const MAYA = { unit: 'officer_infantry' };
const LIVED = { fielded: true, alive: true };
const FELL = { fielded: true, alive: false };
const NOBODY = { fielded: false, alive: false };
const led = (...rows: OfficerRecord[]): CampaignLedger => ({ 'campaign.completed_missions': ['a'], 'roster.officers': rows });
const rows = (l: CampaignLedger): unknown => l['roster.officers'];

describe('what a won mission writes on an officer', () => {
  it('he came through: one mission more, from none and from some', () => {
    expect(rows(recordOfficer({}, MISSION, MAYA, LIVED))).toEqual([{ id: 'officer_infantry', missions: 1, out: 0 }]);
    expect(rows(recordOfficer(led({ id: 'officer_infantry', missions: 3, out: 0 }), MISSION, MAYA, LIVED))).toEqual([{ id: 'officer_infantry', missions: 4, out: 0 }]);
  });
  it('he fell: out, with where, and his count neither grows nor is lost', () => {
    expect(rows(recordOfficer({}, MISSION, MAYA, FELL))).toEqual([{ id: 'officer_infantry', missions: 0, out: 1, wounded_in: 'qarn_hadid_2' }]);
    expect(rows(recordOfficer(led({ id: 'officer_infantry', missions: 3, out: 0 }), MISSION, MAYA, FELL))).toEqual([{ id: 'officer_infantry', missions: 3, out: 1, wounded_in: 'qarn_hadid_2' }]);
  });
  it('one who was out has missed his mission and is fit, whoever else went, and the wait does not count as service', () => {
    const before = led({ id: 'officer_engineer', missions: 2, out: 1, wounded_in: 'x' }, { id: 'officer_infantry', missions: 1, out: 0 });
    expect(rows(recordOfficer(before, MISSION, null, NOBODY))).toEqual([{ id: 'officer_engineer', missions: 2, out: 0 }, { id: 'officer_infantry', missions: 1, out: 0 }]);
    expect(rows(recordOfficer(before, MISSION, MAYA, FELL))).toEqual([{ id: 'officer_engineer', missions: 2, out: 0 }, { id: 'officer_infantry', missions: 1, out: 1, wounded_in: 'qarn_hadid_2' }]);
    expect(rows(before)).toEqual([{ id: 'officer_engineer', missions: 2, out: 1, wounded_in: 'x' }, { id: 'officer_infantry', missions: 1, out: 0 }]);
  });
  it('a campaign without officers is written as before: the same object, no new key', () => {
    const plain: CampaignLedger = { 'campaign.completed_missions': ['a'] };
    expect(recordOfficer(plain, MISSION, null, NOBODY)).toBe(plain);
    const fit = led({ id: 'officer_infantry', missions: 1, out: 0 });
    expect(recordOfficer(fit, MISSION, null, NOBODY)).toBe(fit);
  });
  it('the tutorial neither counts nor heals', () => {
    const out = led({ id: 'officer_infantry', missions: 1, out: 1, wounded_in: 'x' });
    expect(recordOfficer(out, { id: 'beit_sahwan_0_tutorial', ledger: { produces: [] } }, null, NOBODY)).toBe(out);
  });
  it('the shape check takes every record this writes, unchanged', () => {
    for (const l of [recordOfficer({}, MISSION, MAYA, LIVED), recordOfficer({}, MISSION, MAYA, FELL)]) expect(sanitiseLedger(l)).toBe(l);
  });
});

describe('what the next mission fields of it', () => {
  const roster = Object.values(units) as unknown as UnitTypeJson[];
  it('the sim gets Maya with a presence of 6 and a third rally after six missions, and every other type as it was', () => {
    const fielded = withService(roster, led({ id: 'officer_infantry', missions: 6, out: 0 }));
    expect(fielded.filter((u, i) => u !== roster[i]).map((u) => u.id)).toEqual(['officer_infantry']);
    const read = (u: UnitTypeJson): number[] => {
      const sim = new Sim({ seed: 1, width: 16, height: 16, capacity: 4 });
      const o = sim.spawn(sim.addUnitType(u), 0, fx.from(4), fx.from(4));
      return [fx.toNumber(sim.unitTypes[0].aura?.[0].radiusSq ?? 0), sim.officerOrderOf(o, 'rally')?.charges ?? -1];
    };
    const maya = roster.findIndex((u) => u.id === 'officer_infantry');
    expect([read(roster[maya]), read(fielded[maya])]).toEqual([[25, 2], [36, 3]]);
  });
  it('a new campaign starts him at the beginning', () => {
    expect(withService(roster, {})).toEqual(roster);
  });
});

describe('the boot and the victory write (main.ts cannot be booted by a unit test)', () => {
  const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');
  it('a mission registers the serviced types, from the ledger the run was sent in with, and the card reads the same ones', () => {
    expect(main).toMatch(/const fieldedTypes = mission === null \? prepass\.registered : withService\(prepass\.registered, ledger\);\s*if \(versusWorld === null\) \{\s*for \(const registered of fieldedTypes\) \{\s*typeOf\.set\(registered\.id, sim\.addUnitType\(localizedUnit\(registered\)\)\);/);
    expect(main).toMatch(/officerInfoFrom\(Object\.fromEntries\(fieldedTypes\./);
  });
  it('only a victory records him, inside the one victory write', () => {
    expect(main).toMatch(/const updatedLedger = mev\.result === 'victory' && runtime \? recordOfficer\(settledLedger, mission, officer, runtime\.officerOutcome\(\)\) : settledLedger;/);
    expect(main.split('settledLedger')).toHaveLength(4);
  });
});
