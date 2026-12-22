// GH-2456: the structure-fire and first-contact probes' id guard and the structure-fire exit decision, on literals.
// No mission runs here.
import { describe, expect, it } from 'vitest';
import { firstContactExitCode, probeMissionIds, structureFireExitCode } from './probe-guards';

const SHIPPED = ['wadi_halam_basin', 'beit_sahwan_outskirts', 'tel_marum', 'khan_rafid'];

describe('probeMissionIds (GH-2456)', () => {
  it('runs every shipped mission, sorted, when none is named', () => {
    expect(probeMissionIds([], SHIPPED)).toEqual(['beit_sahwan_outskirts', 'khan_rafid', 'tel_marum', 'wadi_halam_basin']);
  });
  it('runs the named ones, sorted', () => {
    expect(probeMissionIds(['tel_marum', 'khan_rafid'], SHIPPED)).toEqual(['khan_rafid', 'tel_marum']);
  });
  it('refuses a misspelt id with the passive probe message instead of running nothing', () => {
    expect(() => probeMissionIds(['tel_maurm'], SHIPPED)).toThrow(new Error('no shipped mission "tel_maurm"'));
  });
  it('refuses an unknown id named beside a good one', () => {
    expect(() => probeMissionIds(['khan_rafid', 'khan_rafid_9'], SHIPPED)).toThrow(new Error('no shipped mission "khan_rafid_9"'));
  });
});

describe('structureFireExitCode (GH-2456)', () => {
  it('is 0 for no rows, and for neutral and enemy rows only', () => {
    expect(structureFireExitCode([])).toBe(0);
    expect(structureFireExitCode([{ cls: 'neutral' }, { cls: 'enemy' }])).toBe(0);
  });
  it('is 1 for an own row and for a protected row', () => {
    expect(structureFireExitCode([{ cls: 'enemy' }, { cls: 'own' }])).toBe(1);
    expect(structureFireExitCode([{ cls: 'protected' }])).toBe(1);
  });
  it('is 1 for a world that did not build, even when every other row is clean', () => {
    expect(structureFireExitCode([{ cls: 'neutral' }, { cls: 'unbuilt' }, { cls: 'enemy' }])).toBe(1);
  });
});

describe('firstContactExitCode (GH-2456)', () => {
  it('is 0 on a clean run', () => {
    expect(firstContactExitCode({ early: 0, mismatch: 0, unbuilt: 0 })).toBe(0);
  });
  it('is 1 on an early trigger, a mismatch, or a world that did not build, each alone', () => {
    expect(firstContactExitCode({ early: 1, mismatch: 0, unbuilt: 0 })).toBe(1);
    expect(firstContactExitCode({ early: 0, mismatch: 1, unbuilt: 0 })).toBe(1);
    expect(firstContactExitCode({ early: 0, mismatch: 0, unbuilt: 1 })).toBe(1);
  });
});
