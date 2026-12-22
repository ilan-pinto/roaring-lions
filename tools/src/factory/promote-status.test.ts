// tools/factory/promote-status.mjs and its workflow: an issue is status:done, and closed, only once its change reaches main
// (the lead's rule of 27 Nov 2026). Every input is a literal; nothing here reads the code it checks for its expectations.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DONE, GITHUB_MAX_WAIT_MS, GITHUB_TRIES, IN_PROGRESS, WORK_LABELS, closingRefsOf, markerOf, notOnMainProblem, parseRange, planFlip, prNumbersOf, retryDelayMs, stripCode, titleRefsOf, workLabelsOf, type IssueNow } from '../../factory/promote-status.mjs';

describe('prNumbersOf', () => {
  it('reads a gatekeeper squash, a GitHub squash and a merge commit, once each', () => {
    expect(
      prNumbersOf([
        'render: a vehicle flash starts at the end of its gun barrel (GH-1820) (PR 1821)',
        'ci: split the visual job into parallel slices behind a `visual` aggregate (#1771)',
        'Merge pull request #1779 from ilan-pinto/claude/factory-manager-skill',
        'docs: the same PR twice (PR 1821)',
      ])
    ).toEqual([1771, 1779, 1821]);
  });
  it('ignores a GH ref, a PR named mid-subject and a bare number', () => {
    expect(prNumbersOf(['factory: heartbeat title holds (PR 1773 follow-up)', 'sim: refuse a site (GH-1798)', 'v0.136.0', 'chore: 1814'])).toEqual([]);
  });
});

describe('closingRefsOf', () => {
  it('reads the template line and the other closing keywords, in either ref form', () => {
    expect(closingRefsOf('## Summary\n\nCloses GH-1822\n\nAlso fixes #1830, and Resolved: GH-1797.')).toEqual([1797, 1822, 1830]);
  });
  it('ignores a ref inside code, fenced or inline, and a negated one (steward review of PR 1865)', () => {
    expect(closingRefsOf('Template:\n```\nCloses GH-1\n```\nand `Fixes GH-2` inline. Closes GH-3')).toEqual([3]);
    expect(closingRefsOf('This does not close GH-12, never fixes GH-13, and doesn\'t resolve GH-14. Closes GH-15')).toEqual([15]);
    expect(stripCode('a `b` c')).toBe('a   c');
  });
  it('ignores a mention with no closing keyword (a parent named in passing is not closed)', () => {
    expect(closingRefsOf('R4-F1 of GH-559; follows PR 1793; see GH-1780. Closing remarks: none.')).toEqual([]);
    expect(closingRefsOf(null)).toEqual([]);
  });
});

describe('titleRefsOf', () => {
  it('lists each GH ref in a title once, in order, for the summary only', () => {
    expect(titleRefsOf('worker: a ticket names the room (GH-1797, R4-F1 of GH-559) GH-1797')).toEqual([1797, 559]);
    expect(titleRefsOf('ci: split the visual job (#1771)')).toEqual([]);
  });
});

describe('planFlip', () => {
  const open = (number: number, labels: string[] = [IN_PROGRESS]): IssueNow => ({ number, state: 'open', labels });
  it('flips an open in-progress issue, closing it and removing in-progress; lists a PR that closes nothing', () => {
    const plan = planFlip(
      [
        { number: 1821, body: 'Closes GH-1820' },
        { number: 1854, title: 'tools: a probe (GH-1819 step 1, part of GH-913)', body: 'no closing line' },
        { number: 1855, title: 'factory: no issue', body: null },
      ],
      new Map([[1820, open(1820)]])
    );
    expect(plan).toEqual({
      flip: [{ issue: 1820, prs: [1821], close: true, removeInProgress: true, removeInDev: false, removeWork: [] }],
      unlinked: [
        { pr: 1854, titleRefs: [1819, 913] },
        { pr: 1855, titleRefs: [] },
      ],
      skipped: [],
    });
  });
  it('flips an in-progress issue a dev merge already closed, and never one the factory has not marked in progress', () => {
    const plan = planFlip(
      [{ number: 10, body: 'Closes GH-1 and closes GH-2' }],
      new Map<number, IssueNow>([
        [1, { number: 1, state: 'closed', labels: [IN_PROGRESS] }],
        [2, open(2, ['factory:triaged', 'lock:main-ts'])],
      ])
    );
    expect(plan.flip).toEqual([{ issue: 1, prs: [10], close: false, removeInProgress: true, removeInDev: false, removeWork: [] }]);
    expect(plan.skipped).toEqual([{ issue: 2, why: 'no factory work label and not status:in-progress or status:in-dev (flip by hand if it should be done)' }]);
  });
  // GH-2959: the same slice label alone, at the promotion.
  it('flips and closes an open issue that carries factory:building alone; one with no work label stays skipped', () => {
    const plan = planFlip(
      [{ number: 41, body: 'Closes GH-12. Closes GH-13' }],
      new Map<number, IssueNow>([[12, open(12, ['factory:building'])], [13, open(13, ['factory:ruled'])]])
    );
    expect(plan.flip).toEqual([{ issue: 12, prs: [41], close: true, removeInProgress: false, removeInDev: false, removeWork: ['factory:building'] }]);
    expect(plan.skipped.map((s) => s.issue)).toEqual([13]);
  });
  it('flips an issue merged to dev (status:in-dev), removing that label', () => {
    const plan = planFlip([{ number: 40, body: 'Closes GH-11' }], new Map<number, IssueNow>([[11, open(11, ['status:in-dev'])]]));
    expect(plan.flip).toEqual([{ issue: 11, prs: [40], close: true, removeInProgress: false, removeInDev: true, removeWork: [] }]);
  });
  it('closes an issue labelled done but left open: "already done" means done AND closed', () => {
    const plan = planFlip([{ number: 30, body: 'Closes GH-9' }], new Map<number, IssueNow>([[9, { number: 9, state: 'open', labels: [DONE] }]]));
    expect(plan.flip).toEqual([{ issue: 9, prs: [30], close: true, removeInProgress: false, removeInDev: false, removeWork: [] }]);
    expect(plan.skipped).toEqual([]);
  });
  it('takes the work labels off as it flips, and finishes a done issue a cut-short run left half-labelled (17 Dec)', () => {
    const plan = planFlip(
      [{ number: 50, body: 'Closes GH-21. Closes GH-22. Closes GH-23' }],
      new Map<number, IssueNow>([
        [21, open(21, ['status:in-dev', 'factory:building', 'lock:main-ts'])],
        [22, { number: 22, state: 'closed', labels: [DONE, 'status:in-dev', 'factory:in-review'] }],
        [23, { number: 23, state: 'closed', labels: [DONE, 'lock:en-json'] }],
      ])
    );
    expect(plan.flip).toEqual([
      { issue: 21, prs: [50], close: true, removeInProgress: false, removeInDev: true, removeWork: ['factory:building'] },
      { issue: 22, prs: [50], close: false, removeInProgress: false, removeInDev: true, removeWork: ['factory:in-review'] },
    ]);
    expect(plan.skipped).toEqual([{ issue: 23, why: 'already done' }]);
  });
  it('gathers every PR that closes one issue, and skips done, missing, PR-numbered and self refs', () => {
    const plan = planFlip(
      [
        { number: 20, body: 'Closes GH-5. Closes GH-6. Closes GH-7. Closes GH-8. Closes GH-20' },
        { number: 21, body: 'Fixes GH-5' },
      ],
      new Map<number, IssueNow>([
        [5, open(5)],
        [6, { number: 6, state: 'closed', labels: [DONE] }],
        [8, { number: 8, state: 'open', labels: [], isPr: true }],
      ])
    );
    expect(plan.flip).toEqual([{ issue: 5, prs: [20, 21], close: true, removeInProgress: true, removeInDev: false, removeWork: [] }]);
    expect(plan.skipped).toEqual([
      { issue: 6, why: 'already done' },
      { issue: 7, why: 'not found' },
      { issue: 8, why: 'is a pull request, not an issue' },
    ]);
    expect(plan.unlinked).toEqual([]);
  });
});

describe('notOnMainProblem and markerOf', () => {
  const sha = 'c'.repeat(40);
  it('applies only a range whose end is on origin/main, asking git exactly that', () => {
    const calls: string[][] = [];
    expect(notOnMainProblem(sha, (args) => (calls.push(args), 0))).toBeNull();
    expect(calls).toEqual([['merge-base', '--is-ancestor', sha, 'origin/main']]);
    expect(notOnMainProblem(sha, () => 1)).toBe('ccccccccc is not on origin/main, so nothing is applied');
    expect(notOnMainProblem(sha, () => 128)).toBe('git could not compare ccccccccc with origin/main (exit 128)');
  });
  it('marks a comment per range end, so a re-run does not comment twice', () => {
    expect(markerOf(sha)).toBe(`<!-- factory-promote-status: ${sha} -->`);
  });
});

describe('parseRange', () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  it('takes two full shas', () => {
    expect(parseRange(`${a}..${b}`)).toEqual({ before: a, after: b });
  });
  it('refuses a short sha, a missing value and a new-branch push (all-zero before)', () => {
    expect(parseRange(`abc..${b}`)).toHaveProperty('problem');
    expect(parseRange(undefined)).toHaveProperty('problem');
    expect(parseRange(`${'0'.repeat(40)}..${b}`)).toHaveProperty('problem');
  });
});

describe('retryDelayMs: a refused call waits and is tried again (17 Dec: a promotion ran out its time)', () => {
  const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
  it('waits what a rate limit asks, capped at a minute', () => {
    expect(retryDelayMs(429, h({ 'retry-after': '7' }), 1, 0)).toBe(7000);
    expect(retryDelayMs(403, h({ 'retry-after': '3' }), 1, 0)).toBe(3000);
    expect(retryDelayMs(403, h({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '100' }), 1, 90_000)).toBe(10_000);
    expect(retryDelayMs(429, h({ 'retry-after': '600' }), 1, 0)).toBe(GITHUB_MAX_WAIT_MS);
    expect(GITHUB_MAX_WAIT_MS).toBe(60_000);
  });
  it('backs off 2, 4, 8, 16 s on a 5xx or a bare 429, and gives up at the fifth try', () => {
    expect([1, 2, 3, 4].map((a) => retryDelayMs(502, h({}), a, 0))).toEqual([2000, 4000, 8000, 16_000]);
    expect(retryDelayMs(429, h({}), 2, 0)).toBe(4000);
    expect(GITHUB_TRIES).toBe(5);
    expect(retryDelayMs(502, h({}), 5, 0)).toBeNull();
  });
  it('never retries a refusal that is not a limit: a plain 403, a 422, a 401', () => {
    expect(retryDelayMs(403, h({ 'x-ratelimit-remaining': '4000' }), 1, 0)).toBeNull();
    expect(retryDelayMs(422, h({}), 1, 0)).toBeNull();
    expect(retryDelayMs(401, h({}), 1, 0)).toBeNull();
  });
});

describe('WORK_LABELS', () => {
  it('names the six states that mean a builder holds the slice, and finds them in order', () => {
    expect(WORK_LABELS).toEqual(['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train']);
    expect(workLabelsOf(['factory:approved', 'lock:main-ts', 'factory:building', 'factory:blocked', 'status:in-dev'])).toEqual(['factory:building', 'factory:approved']);
  });
});

describe('factory-promote-status.yml', () => {
  const text = readFileSync(new URL('../../../.github/workflows/factory-promote-status.yml', import.meta.url), 'utf8');
  const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  it('runs on a push to main (every promotion and hotfix), and by hand', () => {
    expect(code).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:/m);
    expect(code).not.toMatch(/pull_request_target|pull_request:/);
  });
  it('the job runs on main only, however it was started (steward review of PR 1865)', () => {
    expect(code).toMatch(/\n {2}flip:\n {4}if: github\.ref == 'refs\/heads\/main'\n/);
  });
  it('gives every push its own run, so no promotion waits behind a pending one and is dropped', () => {
    expect(code).toContain('group: factory-promote-status-${{ github.run_id }}');
  });
  it('holds only the permissions it needs, and no secret but the run token', () => {
    const block = code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1] ?? '';
    expect(block).toBe('  contents: read\n  issues: write\n  pull-requests: read\n');
    expect(code).not.toMatch(/secrets\./);
    expect(code).toContain('GITHUB_TOKEN: ${{ github.token }}');
  });
  it('reads the full history (the range needs both ends), installs nothing and has a timeout', () => {
    expect(code).toContain('fetch-depth: 0');
    expect(code).not.toMatch(/\b(pnpm|npm|npx|yarn)\b/);
    expect(code).toContain('timeout-minutes: 30');
  });
  it('applies on a push, dry-runs a manual run unless ticked, and keeps every expression out of the run block', () => {
    expect(code).toContain("APPLY: ${{ github.event_name == 'push' && 'true' || inputs.apply }}");
    const run = code.split(/\n {8}run: \|\n/)[1] ?? '';
    expect(run).toContain('node tools/factory/promote-status.mjs --range="$BEFORE..$AFTER" --apply');
    expect(run).not.toContain('${{');
  });
});
