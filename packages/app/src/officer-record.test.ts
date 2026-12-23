// GH-2847 (officers S11): the record a won mission writes, and what the next one fields of it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { missions } from '@lions/data/content';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { sanitiseLedger } from '@lions/economy';
import type { CampaignLedger, OfficerRecord } from './ledger-store';
import { garageOfficer, officerReport, recordOfficer, withService } from './officer-record';

const MISSION = { id: 'qarn_hadid_2', ledger: { produces: ['roster.surviving_units'] } };
const MAYA = { unit: 'officer_infantry' };
const LIVED = { fielded: true, alive: true };
const FELL = { fielded: true, alive: false };
const NOBODY = { fielded: false, alive: false };
const led = (...rows: OfficerRecord[]): CampaignLedger => ({ 'campaign.completed_missions': ['a'], 'roster.officers': rows });
const rows = (l: CampaignLedger): unknown => l['roster.officers'];

describe('what a won mission writes on an officer', () => {
  it('he came through: one mission more, from none and from some', () => {
    expect(rows(recordOfficer({}, MISSION, MAYA, LIVED, false))).toEqual([{ id: 'officer_infantry', missions: 1, out: 0 }]);
    expect(rows(recordOfficer(led({ id: 'officer_infantry', missions: 3, out: 0 }), MISSION, MAYA, LIVED, false))).toEqual([{ id: 'officer_infantry', missions: 4, out: 0 }]);
  });
  it('he fell: out, with where, and his count neither grows nor is lost', () => {
    expect(rows(recordOfficer({}, MISSION, MAYA, FELL, false))).toEqual([{ id: 'officer_infantry', missions: 0, out: 1, wounded_in: 'qarn_hadid_2' }]);
    expect(rows(recordOfficer(led({ id: 'officer_infantry', missions: 3, out: 0 }), MISSION, MAYA, FELL, false))).toEqual([{ id: 'officer_infantry', missions: 3, out: 1, wounded_in: 'qarn_hadid_2' }]);
  });
  it('one who was out has missed his mission and is fit, whoever else went, and the wait does not count as service', () => {
    const before = led({ id: 'officer_engineer', missions: 2, out: 1, wounded_in: 'x' }, { id: 'officer_infantry', missions: 1, out: 0 });
    expect(rows(recordOfficer(before, MISSION, null, NOBODY, false))).toEqual([{ id: 'officer_engineer', missions: 2, out: 0 }, { id: 'officer_infantry', missions: 1, out: 0 }]);
    expect(rows(recordOfficer(before, MISSION, MAYA, FELL, false))).toEqual([{ id: 'officer_engineer', missions: 2, out: 0 }, { id: 'officer_infantry', missions: 1, out: 1, wounded_in: 'qarn_hadid_2' }]);
    expect(rows(before)).toEqual([{ id: 'officer_engineer', missions: 2, out: 1, wounded_in: 'x' }, { id: 'officer_infantry', missions: 1, out: 0 }]);
  });
  it('a mission the campaign had won before is no service, and still ends a wound or gives one', () => {
    const before = led({ id: 'officer_infantry', missions: 3, out: 0 }, { id: 'officer_engineer', missions: 2, out: 1, wounded_in: 'x' });
    expect(rows(recordOfficer(before, MISSION, MAYA, LIVED, true))).toEqual([{ id: 'officer_infantry', missions: 3, out: 0 }, { id: 'officer_engineer', missions: 2, out: 0 }]);
    expect(rows(recordOfficer(before, MISSION, MAYA, FELL, true))).toMatchObject([{ missions: 3, out: 1, wounded_in: 'qarn_hadid_2' }, { missions: 2, out: 0 }]);
  });
  it('a campaign without officers is written as before: the same object, no new key', () => {
    const plain: CampaignLedger = { 'campaign.completed_missions': ['a'] };
    expect(recordOfficer(plain, MISSION, null, NOBODY, false)).toBe(plain);
    const fit = led({ id: 'officer_infantry', missions: 1, out: 0 });
    expect(recordOfficer(fit, MISSION, null, NOBODY, false)).toBe(fit);
  });
  it('the tutorial neither counts nor heals', () => {
    const out = led({ id: 'officer_infantry', missions: 1, out: 1, wounded_in: 'x' });
    expect(recordOfficer(out, { id: 'beit_sahwan_0_tutorial', ledger: { produces: [] } }, null, NOBODY, false)).toBe(out);
  });
  it('the server\'s shape check takes every record this writes, unchanged, over a whole campaign', () => {
    const ids = Object.values(units).filter((u) => 'officer' in u).map((u) => u.id);
    let l: CampaignLedger = {};
    const seen = new Set<string>();
    Object.keys(missions).forEach((id, i) => {
      const mission = { id, ledger: { produces: ['roster.surviving_units'] } };
      // Each in turn, every third one falls, every seventh mission is a replay, and now and then nobody goes.
      const unit = i % 9 === 8 ? null : { unit: ids[i % ids.length] };
      l = recordOfficer(l, mission, unit, unit === null ? NOBODY : i % 3 === 1 ? FELL : LIVED, i % 7 === 6);
      expect(sanitiseLedger(l), id).toBe(l);
      for (const r of l['roster.officers'] ?? []) seen.add(`${r.id} ${r.out === 1 ? `out ${r.wounded_in === id}` : 'fit'}${r.missions >= 6 ? ' full service' : ''}`);
    });
    // Not vacuous: all four were written fit and wounded where they fell, and service reached its last step.
    expect(ids).toHaveLength(4);
    for (const id of ids) expect([...seen]).toEqual(expect.arrayContaining([`${id} fit`, `${id} out true`]));
    expect([...seen].some((x) => x.endsWith('full service'))).toBe(true);
  });
});

describe('what the debrief is told', () => {
  const maya = { ...Object.values(units).find((u) => u.id === 'officer_infantry')!, name: 'Maya Pereg' };
  const report = (missions: number, outcome = LIVED, mission = MISSION) => {
    const before = missions === 0 ? {} : led({ id: 'officer_infantry', missions, out: 0 });
    return officerReport(maya, mission, outcome, before, recordOfficer(before, mission, MAYA, outcome, false));
  };
  it('the count with this mission in it, and only the step this mission reached', () => {
    expect(report(0)).toEqual({ type: 'officer_infantry', name: 'Maya', lived: true, missions: 1, reached: [] });
    expect(report(2)).toMatchObject({ missions: 3, reached: [{ missions: 3 }] });
    expect(report(3)).toMatchObject({ missions: 4, reached: [] });
    expect(report(5)).toMatchObject({ missions: 6, reached: [{ missions: 6 }] });
  });
  it('one who fell has earned nothing by it', () => expect(report(2, FELL)).toMatchObject({ lived: false, missions: 2, reached: [] }));
  it('nothing without an officer on the field, or on a mission that writes nothing', () => {
    expect(report(2, NOBODY)).toBeNull();
    expect(report(2, LIVED, { id: 'beit_sahwan_0_tutorial', ledger: { produces: [] } })).toBeNull();
  });
});

describe('what the Garage is told', () => {
  const of = (id: string, l: CampaignLedger) => garageOfficer(Object.values(units).find((u) => u.id === id)!, l);
  it('his branch, his record and every step ahead of him; nothing for a unit', () => {
    expect(of('officer_infantry', {})).toMatchObject({ branch: 'infantry', missions: 0, woundedIn: null, service: [{ missions: 3 }, { missions: 6 }] });
    expect(of('officer_infantry', led({ id: 'officer_infantry', missions: 3, out: 1, wounded_in: 'q' }))).toMatchObject({ missions: 3, woundedIn: 'q' });
    expect(of('officer_infantry', led({ id: 'officer_infantry', missions: 3, out: 0, wounded_in: 'q' }))?.woundedIn).toBeNull();
    expect(of('officer_fires', {})?.service).toEqual([]);
    expect(of('inf_squad', {})).toBeUndefined();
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
    expect(main).toMatch(/const updatedLedger = mev\.result === 'victory' && runtime \? recordOfficer\(settledLedger, mission, officer, runtime\.officerOutcome\(\), ledger\['campaign\.completed_missions'\]\?\.includes\(mission\.id\) === true\) : settledLedger;/);
    expect(main.split('settledLedger')).toHaveLength(5); // the fourth: the debrief's before and after (`officerReport`)
  });
});
