// GH-1387 S3: side 1's catalogue answer. Literal oracles: the costs below are written out, never read from the code under test.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { enemyUnitInfo } from './enemy-unit-info';

const rifles = { faction: 'sarim', role: 'infantry', cost: { logistics: 340, build_time_s: 26, population: 2 } };

describe('enemyUnitInfo', () => {
  it("answers a unit of the mission's enemy faction at its JSON cost, ungated", () => {
    expect(enemyUnitInfo(rifles, 'sarim')).toEqual({ logistics: 340, buildTimeS: 26, population: 2, role: 'infantry' });
  });
  it('defaults build time and population as the unit schema does', () => {
    expect(enemyUnitInfo({ faction: 'sarim', cost: { logistics: 100 } }, 'sarim')).toEqual({ logistics: 100, buildTimeS: 20, population: 1 });
  });
  it('carries an intel price so the runtime can refuse it', () => {
    expect(enemyUnitInfo({ faction: 'sarim', cost: { logistics: 100, intel: 5 } }, 'sarim')?.intel).toBe(5);
  });
  it("refuses a KDF unit, another faction's unit, an unknown unit, and a mission with no enemy faction", () => {
    // mutation: drop the faction test -> the KDF squad and the ashwar unit are answered
    expect(enemyUnitInfo({ faction: 'kdf', cost: { logistics: 264 } }, 'sarim')).toBeNull();
    expect(enemyUnitInfo({ faction: 'ashwar', cost: { logistics: 200 } }, 'sarim')).toBeNull();
    expect(enemyUnitInfo(undefined, 'sarim')).toBeNull();
    expect(enemyUnitInfo(rifles, undefined)).toBeNull();
    expect(enemyUnitInfo({ faction: 'kdf', cost: { logistics: 264 } }, 'kdf')).toBeNull();
  });
  it('answers the shipped Sarim roster from @lions/data (non-vacuous: at least the two Tel Marum III menu units)', () => {
    const data = units as unknown as Record<string, Parameters<typeof enemyUnitInfo>[0]>;
    expect(enemyUnitInfo(data.sarim_rifles, 'sarim')).toEqual({ logistics: 340, buildTimeS: 26, population: 2, role: 'infantry' });
    expect(enemyUnitInfo(data.atgm_cell, 'sarim')?.logistics).toBe(235);
    expect(enemyUnitInfo(data.inf_squad, 'sarim')).toBeNull();
  });
});
