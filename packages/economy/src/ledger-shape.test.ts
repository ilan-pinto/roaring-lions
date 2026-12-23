/**
 * GH-298 (S11b, GH-2848): the shape check knows `roster.officers` (field-commanders design §1.5:
 * `{ id, missions, out: 0 | 1, wounded_in? }`). Every record below is a literal.
 */
import { describe, expect, it } from 'vitest';
import type { LedgerData } from '@lions/sim';
import { sanitiseLedger } from './ledger-shape';

const MAYA = { id: 'officer_infantry', missions: 3, out: 0 };
const SAGI = { id: 'officer_fires', missions: 0, out: 1, wounded_in: 'tel_marum_1_recon' };

const officersOf = (records: unknown): unknown => sanitiseLedger({ 'roster.officers': records } as unknown as LedgerData)['roster.officers'];

describe('sanitiseLedger and roster.officers (GH-298 S11b)', () => {
  it('returns a well-formed officers record as the SAME object (nothing to fix writes nothing)', () => {
    const ledger = { 'roster.officers': [MAYA, SAGI], 'campaign.completed_missions': ['beit_sahwan_1'] } as unknown as LedgerData;
    expect(sanitiseLedger(ledger)).toBe(ledger);
  });

  it.each([
    ['no id', { missions: 1, out: 0 }],
    ['an empty id', { id: '', missions: 1, out: 0 }],
    ['a numeric id', { id: 7, missions: 1, out: 0 }],
    ['an id outside the unit id grammar', { id: 'Officer Infantry', missions: 1, out: 0 }],
    ['the id __proto__', JSON.parse('{"id":"__proto__","missions":1,"out":0,"__proto__":{"polluted":1}}')],
    ['the id constructor', { id: 'constructor', missions: 1, out: 0 }],
    ['no missions', { id: 'officer_armour', out: 0 }],
    ['negative missions', { id: 'officer_armour', missions: -1, out: 0 }],
    ['fractional missions', { id: 'officer_armour', missions: 1.5, out: 0 }],
    ['missions past a safe integer', { id: 'officer_armour', missions: 2 ** 53, out: 0 }],
    ['missions as a string', { id: 'officer_armour', missions: '3', out: 0 }],
    ['out of 2', { id: 'officer_armour', missions: 1, out: 2 }],
    ['out as true', { id: 'officer_armour', missions: 1, out: true }],
    ['no out', { id: 'officer_armour', missions: 1 }],
    ['an array', [1, 2]],
    ['null', null],
  ])('drops a record with %s and keeps the good ones', (_why, bad) => {
    expect(officersOf([MAYA, bad, SAGI])).toEqual([MAYA, SAGI]);
  });

  it.each([
    ['a number', 12],
    ['markup', '<img src=x onerror=alert(1)>'],
  ])('drops a wounded_in that is %s, alone, and keeps the record', (_why, bad) => {
    expect(officersOf([{ ...SAGI, wounded_in: bad }])).toEqual([{ id: 'officer_fires', missions: 0, out: 1 }]);
  });

  it('keeps a record with a field it does not know, and the ledger stays the SAME object', () => {
    const ledger = { 'roster.officers': [{ ...MAYA, note: 'x' }] } as unknown as LedgerData;
    expect(sanitiseLedger(ledger)).toBe(ledger);
  });

  it('drops a malformed first record for an id before it counts, so a good second one stands', () => {
    expect(officersOf([{ id: 'officer_armour', missions: -1, out: 0 }, { id: 'officer_armour', missions: 2, out: 0 }])).toEqual([
      { id: 'officer_armour', missions: 2, out: 0 },
    ]);
  });

  it('keeps the first record for an id and drops a second', () => {
    expect(officersOf([MAYA, { id: 'officer_infantry', missions: 40, out: 0 }])).toEqual([MAYA]);
  });

  it('removes a container that is not an array', () => {
    const out = sanitiseLedger({ 'roster.officers': { officer_infantry: MAYA } } as unknown as LedgerData);
    expect(Object.hasOwn(out, 'roster.officers')).toBe(false);
  });
});

describe('sanitiseLedger and prisoners.taken (GH-18 B2)', () => {
  const takenOf = (v: unknown): unknown => sanitiseLedger({ 'prisoners.taken': v } as unknown as LedgerData)['prisoners.taken'];

  it('keeps a well-formed count by mission id as the SAME ledger', () => {
    const ledger = { 'prisoners.taken': { tel_marum_1_recon: 3, wadi_halam_1_fords: 0 } } as unknown as LedgerData;
    expect(sanitiseLedger(ledger)).toBe(ledger);
  });

  it('drops an entry that is not a count, and a container that is not a record', () => {
    expect(takenOf({ a: 2, b: -1, c: 1.5, d: '4' })).toEqual({ a: 2 });
    expect(takenOf([1, 2])).toBeUndefined();
  });
});
