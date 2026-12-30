// GH-2353: deploy-reason.ts's pure functions. force-bar.test.ts and loading.test.ts already cover the wording in the
// DOM; this file pins openSlots against hand-counted literals and checks the module header's claim -- openSlots is
// zero exactly when deploy-select's isComplete is true -- over EVERY selection of a small fixture, enumerated.
//
// The fixtures are built by hand (literal demand and eligible pools), never through deployRosterView, and every
// expected count is a literal counted from the fixture in the comment beside it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import { setCatalogue } from '../i18n/t';
import type { DeployEntry, DeployRosterView } from './deploy-roster';
import { deployLockReason, fullRowReason, openSlots } from './deploy-reason';
import { isComplete, type DeploySelection } from './deploy-select';

const entry = (poolIndex: number, type: string): DeployEntry => ({
  poolIndex,
  type,
  typeName: `${type} name`,
  veterancy: 0,
  missions: 0,
  kills: 0,
});

const sel = (...chosen: number[]): DeploySelection => ({ chosen: new Set(chosen) });

/**
 * Pool, in order: 0 inf, 1 tank, 2 inf, 3 inf, 4 jeep (no demand: undrawable), 5 tank.
 * Demand: inf 2 (3 bodies), tank 3 (only 2 bodies: open slots exceed the pool), mortar 1 (no bodies at all).
 */
const VIEW: DeployRosterView = {
  eligible: [entry(0, 'inf'), entry(1, 'tank'), entry(2, 'inf'), entry(3, 'inf'), entry(5, 'tank')],
  demand: new Map([
    ['inf', 2],
    ['tank', 3],
    ['mortar', 1],
  ]),
  undrawable: [entry(4, 'jeep')],
  cap: null,
};
const POOL_SIZE = 6;

describe('openSlots: hand-counted (GH-2353)', () => {
  it('counts each demanded type, capped by the unchosen bodies it has', () => {
    // inf min(2, 3) = 2; tank min(3, 2) = 2 (capped by the pool, not 3); mortar min(1, 0) = 0.
    expect(openSlots(VIEW, sel())).toBe(4);
    // inf min(1, 2) = 1; tank min(3, 2) = 2.
    expect(openSlots(VIEW, sel(0))).toBe(3);
    // inf min(0, 1) = 0; tank min(3, 2) = 2.
    expect(openSlots(VIEW, sel(0, 2))).toBe(2);
    // inf 0; tank min(2, 1) = 1.
    expect(openSlots(VIEW, sel(0, 2, 1))).toBe(1);
    // inf 0; tank min(1, 0) = 0 -- one tank slot is open, but there is no body left to put in it.
    expect(openSlots(VIEW, sel(0, 2, 1, 5))).toBe(0);
    // inf min(2, 3) = 2; tank min(1, 0) = 0.
    expect(openSlots(VIEW, sel(1, 5))).toBe(2);
  });

  it('a type over-chosen past its demand adds nothing, never a negative', () => {
    // inf: all three chosen against a demand of 2, slotsLeft -1 -> max(0, min(-1, 0)) = 0; tank min(3, 2) = 2.
    expect(openSlots(VIEW, sel(0, 2, 3))).toBe(2);
  });

  it('an undrawable or out-of-range index in the selection changes nothing', () => {
    expect(openSlots(VIEW, sel(4))).toBe(4);
    expect(openSlots(VIEW, sel(4, 99, -1))).toBe(4);
  });

  it('a view with no demand has no open slots', () => {
    const empty: DeployRosterView = { eligible: [], demand: new Map(), undrawable: [entry(0, 'jeep')], cap: null };
    expect(openSlots(empty, sel())).toBe(0);
  });
});

describe('openSlots is 0 exactly when isComplete (GH-2353)', () => {
  /** Every subset of the pool's indices, undrawable one included: 2^6 = 64 selections. */
  function everySelection(size: number): DeploySelection[] {
    const out: DeploySelection[] = [];
    for (let mask = 0; mask < 1 << size; mask++) {
      const chosen: number[] = [];
      for (let i = 0; i < size; i++) if ((mask & (1 << i)) !== 0) chosen.push(i);
      out.push(sel(...chosen));
    }
    return out;
  }

  it('over all 64 selections of the fixture, both sides agree', () => {
    const all = everySelection(POOL_SIZE);
    expect(all.length).toBe(64);
    let complete = 0;
    for (const s of all) {
      const done = isComplete(VIEW, s);
      if (done) complete++;
      expect({ chosen: [...s.chosen], zero: openSlots(VIEW, s) === 0 }).toEqual({ chosen: [...s.chosen], zero: done });
    }
    // Complete iff at least two of the three inf (0, 2, 3) are chosen -- 4 ways -- and both tanks (1, 5) are, with
    // the jeep (4) either way: 4 x 1 x 2 = 8. Both sides of the "iff" are therefore exercised.
    expect(complete).toBe(8);
  });
});

describe('deployLockReason and fullRowReason (GH-2353)', () => {
  beforeEach(() =>
    setCatalogue('en', {
      'deploy.locked': '<deploy.locked n={n}>',
      'deploy.row.full': '<deploy.row.full type={type}>',
    })
  );
  afterEach(() => setCatalogue('en', en));

  it('the stand-in keys are real catalogue keys', () => {
    expect(Object.keys(en)).toEqual(expect.arrayContaining(['deploy.locked', 'deploy.row.full']));
  });

  it('is null for a null view', () => {
    expect(deployLockReason(null, sel())).toBeNull();
  });

  it('is null for a complete selection', () => {
    expect(deployLockReason(VIEW, sel(0, 2, 1, 5))).toBeNull();
  });

  it('otherwise is the deploy.locked string carrying n', () => {
    expect(deployLockReason(VIEW, sel())).toBe('<deploy.locked n=4>');
    expect(deployLockReason(VIEW, sel(0, 2, 1))).toBe('<deploy.locked n=1>');
  });

  it('fullRowReason is the deploy.row.full string carrying the type name', () => {
    expect(fullRowReason(entry(1, 'tank'))).toBe('<deploy.row.full type=tank name>');
  });
});
