// The fleet-supervisor dry run (report only). Literal fixtures; expected values are written out by hand.
import { describe, expect, it } from 'vitest';
import { fleetReport, greenSince, holdReasons } from '../../factory/fleet.mjs';
import type { FleetPr, FleetWorker } from '../../factory/fleet.mjs';

const NOW = Date.parse('2026-11-24T12:00:00Z');
const ok = (at: string) => ({ status: 'completed', conclusion: 'success', completed_at: at });
const pr = (over: Partial<FleetPr>): FleetPr => ({ number: 1, title: 'a change', draft: false, user: 'dev1', labels: [], base: 'dev', checks: [ok('2026-11-24T09:00:00Z')], ...over });
const worker = (over: Partial<FleetWorker>): FleetWorker => ({ name: 'w1', status_bucket: 'working', updated_at: '2026-11-24T11:59:00Z', ...over });
const report = (workers: FleetWorker[], prs: FleetPr[], opts = {}) => fleetReport({ workers, prs, nowMs: NOW, opts });

describe('green pull requests', () => {
  it('flags a PR green for 3 hours and not one green for 30 minutes', () => {
    const r = report([], [pr({ number: 1 }), pr({ number: 2, checks: [ok('2026-11-24T11:30:00Z')] })]);
    expect(r.greenUnmergedPrs.map((p) => p.number)).toEqual([1]);
    expect(r.greenUnmergedPrs[0]).toMatchObject({ greenSince: '2026-11-24T09:00:00.000Z', greenMinutes: 180, holds: [] });
  });

  it('measures from the NEWEST completed check and flags only past the limit', () => {
    const checks = [ok('2026-11-24T08:00:00Z'), ok('2026-11-24T11:00:00Z')];
    expect(report([], [pr({ checks })]).greenUnmergedPrs).toEqual([]); // 60 minutes is not more than 60
    expect(report([], [pr({ checks })], { greenMin: 59 }).greenUnmergedPrs).toHaveLength(1);
  });

  it('treats skipped and neutral as green', () => {
    const checks = [ok('2026-11-24T09:00:00Z'), { status: 'completed', conclusion: 'skipped', completed_at: '2026-11-24T09:05:00Z' }, { status: 'completed', conclusion: 'neutral', completed_at: '2026-11-24T09:10:00Z' }];
    expect(greenSince(checks)).toBe(Date.parse('2026-11-24T09:10:00Z'));
  });

  it('is not green with one failed, one cancelled or one in-progress check', () => {
    const bad = [
      { status: 'completed', conclusion: 'failure', completed_at: '2026-11-24T09:01:00Z' },
      { status: 'completed', conclusion: 'cancelled', completed_at: '2026-11-24T09:01:00Z' },
      { status: 'in_progress', conclusion: null, completed_at: null },
    ];
    for (const one of bad) {
      expect(greenSince([ok('2026-11-24T09:00:00Z'), one])).toBeNull();
      expect(report([], [pr({ checks: [ok('2026-11-24T09:00:00Z'), one] })]).greenUnmergedPrs).toEqual([]);
    }
  });

  it('is not green with zero check runs (an empty list must not pass vacuously)', () => {
    expect(greenSince([])).toBeNull();
    expect(report([], [pr({ checks: [] })]).greenUnmergedPrs).toEqual([]);
  });

  it('never flags a draft', () => {
    expect(report([], [pr({ draft: true })]).greenUnmergedPrs).toEqual([]);
  });

  it('flags a HOLD FOR LEAD PR AND marks it, rather than dropping it', () => {
    const r = report([], [pr({ number: 9, title: 'HOLD FOR LEAD: promote' })]);
    expect(r.greenUnmergedPrs.map((p) => p.number)).toEqual([9]);
    expect(r.greenUnmergedPrs[0]?.holds).toEqual(['title says HOLD FOR LEAD or NEXT RELEASE']);
    expect(r.markdown).toContain('PR 9 "HOLD FOR LEAD: promote": green for 180 minutes');
    expect(r.markdown).toContain('DO NOT AUTO-MERGE (title says HOLD FOR LEAD or NEXT RELEASE)');
  });

  it('marks each other kind of hold', () => {
    expect(holdReasons({ title: 'x', labels: ['factory:awaiting-ruling'], user: 'a', base: 'dev' })).toEqual(['label factory:awaiting-ruling']);
    expect(holdReasons({ title: 'x', labels: [], user: 'github-actions[bot]', base: 'dev' })).toEqual(['bot author']);
    expect(holdReasons({ title: 'x', labels: [], user: 'a', base: 'main' })).toEqual(['promotion PR (base main)']);
    expect(holdReasons({ title: 'HOLD FOR LEADERS', labels: ['area:ui'], user: 'a', base: 'dev' })).toEqual(['title says HOLD FOR LEAD or NEXT RELEASE']);
    expect(holdReasons({ title: 'plain', labels: ['area:ui'], user: 'a', base: 'dev' })).toEqual([]);
  });
});

describe("holdReasons follows the gatekeeper's rules (GH-2407)", () => {
  const held = (title: string, labels: string[] = []) => holdReasons({ title, labels, user: 'a', base: 'dev' });

  it('a HOLD FOR LEAD at the end of a title holds it', () => {
    expect(held('app: the deploy screen (GH-12) [HOLD FOR LEAD: copy]')).toEqual(['title says HOLD FOR LEAD or NEXT RELEASE']);
    expect(held('tools: a thing (hold for lead)')).toEqual(['title says HOLD FOR LEAD or NEXT RELEASE']);
  });

  it('NEXT RELEASE at the start of a title holds it', () => {
    expect(held('NEXT RELEASE: the night map')).toEqual(['title says HOLD FOR LEAD or NEXT RELEASE']);
  });

  it('PARKED in the middle of a title holds it', () => {
    expect(held('render: grass PARKED until the budget fits')).toEqual(['title says PARKED']);
  });

  it('every blocking label holds it, each named', () => {
    expect(held('x', ['factory:blocked'])).toEqual(['label factory:blocked']);
    expect(held('x', ['parked'])).toEqual(['label parked']);
    expect(held('x', ['plan:gate'])).toEqual(['label plan:gate']);
    expect(held('x', ['factory:awaiting-ruling', 'factory:blocked'])).toEqual(['label factory:awaiting-ruling', 'label factory:blocked']);
  });

  it('a plain title with ordinary labels is not held', () => {
    expect(held('app: the deploy screen (GH-12)', ['factory:approved', 'lane:A', 'risk:R1-app'])).toEqual([]);
  });

  it('the fleet report marks a PR held at the end of its title', () => {
    const r = report([], [pr({ number: 4, title: 'data: a map (GH-5) [HOLD FOR LEAD: copy]' })]);
    expect(r.markdown).toContain('DO NOT AUTO-MERGE (title says HOLD FOR LEAD or NEXT RELEASE)');
  });
});

describe('workers', () => {
  const flagged = (w: FleetWorker, opts = {}) => report([w], [], opts).idleWorkers;

  it('flags a failed worker and a disconnected one', () => {
    expect(flagged(worker({ status_bucket: 'failed' }))).toEqual([{ name: 'w1', reason: 'failed: its last turn errored' }]);
    expect(flagged(worker({ connection_status: 'disconnected' }))).toEqual([{ name: 'w1', reason: 'disconnected: its worker died and it is doing no work' }]);
  });

  it('flags blocked only past 30 minutes, and names what it needs', () => {
    expect(flagged(worker({ status_bucket: 'blocked', updated_at: '2026-11-24T11:30:00Z' }))).toEqual([]);
    expect(flagged(worker({ status_bucket: 'blocked', updated_at: '2026-11-24T11:29:00Z', needs_action: 'a ruling' }))).toEqual([
      { name: 'w1', reason: 'blocked for 31 minutes (limit 30); needs: a ruling' },
    ]);
  });

  it('flags idle past 60 minutes only while holding an issue', () => {
    const old = '2026-11-24T10:00:00Z';
    expect(flagged(worker({ status_bucket: 'completed', updated_at: old }))).toEqual([]); // no holds_issue
    expect(flagged(worker({ status_bucket: 'review_ready', updated_at: old, holds_issue: 'GH-12' }))).toEqual([
      { name: 'w1', reason: 'idle for 120 minutes (limit 60) while holding GH-12' },
    ]);
    expect(flagged(worker({ status_bucket: 'completed', updated_at: '2026-11-24T11:00:00Z', holds_issue: 'GH-12' }))).toEqual([]); // exactly 60
  });

  it('leaves a working worker alone, however old', () => {
    expect(flagged(worker({ updated_at: '2026-11-20T00:00:00Z', holds_issue: 'GH-1' }))).toEqual([]);
  });

  it('writes a report with both sections and counts', () => {
    const r = report([worker({ status_bucket: 'failed' }), worker({ name: 'w2' })], [pr({})]);
    expect(r.markdown).toContain('## Workers to look at (1 of 2)');
    expect(r.markdown).toContain('## Green pull requests not merged (1 of 1 open)');
  });
});
