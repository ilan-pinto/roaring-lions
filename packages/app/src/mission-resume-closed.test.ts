/**
 * GH-1384, GH-2682: the mid-mission resume record with the branch switch CLOSED (`BRANCHES_OPEN` mocked false; it ships open since
 * GH-2682, and closing it again is a rollback with a design of its own). This file keeps that closed world under test. Closed, a
 * branched tier plays as its envelope whatever the picks, so a record is written and read exactly as before branched tiers: no `picks`
 * key written, any `picks` ignored on read and read back as `{}`, and a record that owns a branched tier resumes.
 * `mission-resume.test.ts` holds the open (shipped) build.
 */
import { describe, expect, it, vi } from 'vitest';
import { BRANCHES_OPEN } from '@lions/data';
import type { CampaignLedger } from './ledger-store';
import { parseStartInputs, startInputsJson } from './mission-resume';

vi.mock('../../data/src/branches-open', () => ({ BRANCHES_OPEN: false }));

describe('the start inputs, switch closed', () => {
  it('the switch is closed (the mock reached this module graph)', () => {
    expect(BRANCHES_OPEN).toBe(false);
  });

  it('writes no `picks` key, even when picks are held', () => {
    const j = startInputsJson({ ledger: {} as CampaignLedger, tiers: {}, picks: { mbt_lavi: { firepower: 2 } }, unlocks: [], deploy: null });
    expect(Object.keys(j as object)).toEqual(['ledger', 'tiers', 'unlocks', 'deploy']);
  });

  it('reads a record that owns a branched tier with no picks, and ignores any picks it carries (even a bad one)', () => {
    const before = { ledger: { 'campaign.mission_results': {} }, tiers: { mbt_lavi: { firepower: 3 } }, unlocks: [], deploy: null };
    expect(parseStartInputs(before)).toEqual({ ...before, picks: {} });
    expect(parseStartInputs({ ...before, picks: { mbt_lavi: { firepower: 3 } } })?.picks).toEqual({});
    expect(parseStartInputs({ ...before, picks: { mbt_lavi: { firepower: 1 } } })?.picks).toEqual({});
  });
});
