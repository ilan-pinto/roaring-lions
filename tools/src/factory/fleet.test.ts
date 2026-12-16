// The fleet-supervisor dry run (report only). Literal fixtures; expected values are written out by hand.
import { describe, expect, it } from 'vitest';
import { ciRunsOf, fleetReport, greenSince, holdReasons, latestCiRun, rerunAttempt } from '../../factory/fleet.mjs';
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

describe('green on a re-run (GH-2408)', () => {
  const HEAD = 'c'.repeat(40);
  const OTHER = 'd'.repeat(40);
  const run = (created_at: string, run_attempt: number, over: Record<string, unknown> = {}) => ({ head_sha: HEAD, event: 'pull_request', created_at, run_attempt, ...over });

  it('attempt 1 is not flagged', () => {
    const runs = [run('2026-11-24T08:00:00Z', 1)];
    expect(latestCiRun(runs, HEAD)).toEqual(run('2026-11-24T08:00:00Z', 1));
    expect(rerunAttempt(runs, HEAD)).toBeNull();
  });

  it('attempt 2 is flagged, and so is attempt 3', () => {
    expect(rerunAttempt([run('2026-11-24T08:00:00Z', 2)], HEAD)).toBe(2);
    expect(rerunAttempt([run('2026-11-24T08:00:00Z', 3)], HEAD)).toBe(3);
  });

  it('an older re-run beside a newer first attempt is not flagged; the newest run is the one read', () => {
    const runs = [run('2026-11-24T07:00:00Z', 2), run('2026-11-24T08:30:00Z', 1), run('2026-11-24T08:00:00Z', 4)];
    expect(latestCiRun(runs, HEAD)).toEqual(run('2026-11-24T08:30:00Z', 1));
    expect(rerunAttempt(runs, HEAD)).toBeNull();
    // ...and the other way round, whatever order the API lists them in.
    expect(rerunAttempt([run('2026-11-24T09:00:00Z', 2), run('2026-11-24T07:00:00Z', 1)], HEAD)).toBe(2);
  });

  it("only the PR head's pull_request runs count", () => {
    expect(rerunAttempt([run('2026-11-24T08:00:00Z', 2, { head_sha: OTHER })], HEAD)).toBeNull();
    expect(rerunAttempt([run('2026-11-24T09:00:00Z', 2, { event: 'workflow_dispatch' }), run('2026-11-24T08:00:00Z', 1)], HEAD)).toBeNull();
  });

  it('no run, or no head, flags nothing', () => {
    expect(latestCiRun([], HEAD)).toBeNull();
    expect(rerunAttempt([], HEAD)).toBeNull();
    expect(rerunAttempt([run('2026-11-24T08:00:00Z', 2)], undefined)).toBeNull();
  });

  it('the report says so on the green PR, with the advice', () => {
    const r = report([], [pr({ number: 6, head_sha: HEAD, ciRuns: [run('2026-11-24T08:00:00Z', 2)] })]);
    expect(r.greenUnmergedPrs[0]?.rerunAttempt).toBe(2);
    expect(r.markdown).toContain(
      '- PR 6 "a change": green for 180 minutes (since 2026-11-24T09:00:00.000Z). Green on a re-run, attempt 2: a re-run tests the old merge ref, not today\'s dev; push an empty commit to test against today\'s dev.'
    );
  });

  it('a first-attempt PR and a PR with no ci.yml run read as before', () => {
    const r = report([], [pr({ number: 6, head_sha: HEAD, ciRuns: [run('2026-11-24T08:00:00Z', 1)] }), pr({ number: 7, head_sha: HEAD })]);
    expect(r.greenUnmergedPrs.map((p) => p.rerunAttempt)).toEqual([null, null]);
    expect(r.markdown).toContain('- PR 6 "a change": green for 180 minutes (since 2026-11-24T09:00:00.000Z).\n');
    expect(r.markdown).toContain('- PR 7 "a change": green for 180 minutes (since 2026-11-24T09:00:00.000Z).\n');
    expect(r.markdown).not.toContain('re-run');
  });
});

describe('reading the ci.yml runs never aborts the report (GH-2408)', () => {
  const SHA = 'e'.repeat(40);

  it('a 5xx, a 404 or a rate limit on one PR reads as no runs', async () => {
    for (const status of ['HTTP 502', 'HTTP 404', 'HTTP 403 rate limit exceeded']) {
      const get = async (): Promise<never> => {
        throw new Error(`GET /repos/o/r/actions/workflows/ci.yml/runs: ${status}`);
      };
      await expect(ciRunsOf(get, 'o/r', SHA)).resolves.toEqual([]);
    }
  });

  it('asks for the head sha on ci.yml, and keeps the four fields it reads', async () => {
    const asked: string[] = [];
    const get = async (path: string) => {
      asked.push(path);
      return { workflow_runs: [{ id: 9, head_sha: SHA, event: 'pull_request', created_at: '2026-11-24T08:00:00Z', run_attempt: 2, status: 'completed' }] };
    };
    await expect(ciRunsOf(get, 'o/r', SHA)).resolves.toEqual([{ head_sha: SHA, event: 'pull_request', created_at: '2026-11-24T08:00:00Z', run_attempt: 2 }]);
    expect(asked).toEqual([`/repos/o/r/actions/workflows/ci.yml/runs?head_sha=${SHA}&per_page=100`]);
  });

  it('an answer with no workflow_runs reads as no runs', async () => {
    await expect(ciRunsOf(async () => ({}), 'o/r', SHA)).resolves.toEqual([]);
  });

  it("latestCiRun's guard: no head sha, or runs that are not a list, read as no run", () => {
    const runs = [{ head_sha: SHA, event: 'pull_request', created_at: '2026-11-24T08:00:00Z', run_attempt: 2 }];
    expect(latestCiRun(runs, '')).toBeNull();
    expect(latestCiRun(runs, undefined)).toBeNull();
    // A run the API gave no head_sha must not match a PR whose head is unknown.
    expect(latestCiRun([{ event: 'pull_request', created_at: '2026-11-24T08:00:00Z', run_attempt: 2 }], undefined)).toBeNull();
    expect(latestCiRun(null as unknown as typeof runs, SHA)).toBeNull();
    expect(latestCiRun({} as unknown as typeof runs, SHA)).toBeNull();
  });
});
