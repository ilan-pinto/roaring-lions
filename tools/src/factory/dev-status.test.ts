// The issue-status flip at a merge into dev (the lead, 2 Dec 2026). Literal fixtures; the expected plans are written out.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { planDevFlip } from '../../factory/dev-status.mjs';
import type { IssueNow } from '../../factory/promote-status.mjs';

const open = (number: number, labels: string[]): IssueNow => ({ number, state: 'open', labels });

describe('planDevFlip', () => {
  it('marks each open in-progress issue the body closes as in dev', () => {
    const plan = planDevFlip({ number: 50, body: 'Closes GH-1. Fixes GH-2' }, new Map([[1, open(1, ['status:in-progress'])], [2, open(2, ['status:in-progress', 'risk:R7-ci'])]]));
    expect(plan).toEqual({ flip: [{ issue: 1, addInDev: true, removeWork: [] }, { issue: 2, addInDev: true, removeWork: [] }], skipped: [] });
  });

  it('skips, and names, every issue it must not flip', () => {
    const plan = planDevFlip(
      { number: 60, body: 'Closes GH-3. Closes GH-4. Closes GH-5. Closes GH-6. Closes GH-7. Closes GH-8. Closes GH-60' },
      new Map<number, IssueNow>([
        [3, open(3, ['factory:triaged', 'lock:main-ts'])],
        [4, open(4, ['status:in-dev'])],
        [5, open(5, ['status:done', 'status:in-progress'])],
        [6, { number: 6, state: 'closed', labels: ['status:in-progress'] }],
        [8, { number: 8, state: 'open', labels: ['status:in-progress'], isPr: true }],
      ])
    );
    expect(plan.flip).toEqual([]);
    expect(plan.skipped).toEqual([
      { issue: 3, why: 'no factory work label and not status:in-progress (label it by hand if it is done)' },
      { issue: 4, why: 'already status:in-dev' },
      { issue: 5, why: 'already status:done' },
      { issue: 6, why: 'already closed' },
      { issue: 7, why: 'not found' },
      { issue: 8, why: 'is a pull request, not an issue' },
    ]);
  });

  it('finishes a swap a failed run left half done (both labels): removes in-progress, adds nothing', () => {
    const plan = planDevFlip({ number: 80, body: 'Closes GH-12' }, new Map([[12, open(12, ['status:in-dev', 'status:in-progress'])]]));
    expect(plan).toEqual({ flip: [{ issue: 12, addInDev: false, removeWork: [] }], skipped: [] });
  });

  it('takes every factory work label off the issue it flips, and nothing else (the lead, 17 Dec)', () => {
    const labels = ['status:in-progress', 'factory:building', 'factory:in-review', 'factory:approved', 'factory:verifying', 'factory:on-train', 'factory:ready-to-build', 'lock:main-ts', 'risk:R1-app', 'factory:blocked'];
    const plan = planDevFlip({ number: 90, body: 'Closes GH-13' }, new Map([[13, open(13, labels)]]));
    expect(plan).toEqual({
      flip: [{ issue: 13, addInDev: true, removeWork: ['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train'] }],
      skipped: [],
    });
  });

  it('finishes an issue already in dev that still says building (a run before 17 Dec), adding nothing', () => {
    const plan = planDevFlip({ number: 91, body: 'Closes GH-14' }, new Map([[14, open(14, ['status:in-dev', 'factory:building'])]]));
    expect(plan).toEqual({ flip: [{ issue: 14, addInDev: false, removeWork: ['factory:building'] }], skipped: [] });
  });

  // GH-2959: builders label a slice `factory:building` alone, and the merge used to skip it, leaving it in progress for good.
  it('flips an open issue that carries a work label alone, any of them; one with no work label stays skipped', () => {
    const work = ['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train'];
    for (const label of work) {
      const plan = planDevFlip({ number: 95, body: 'Closes GH-15' }, new Map([[15, open(15, [label])]]));
      expect(plan, label).toEqual({ flip: [{ issue: 15, addInDev: true, removeWork: [label] }], skipped: [] });
    }
    const none = planDevFlip({ number: 96, body: 'Closes GH-16' }, new Map([[16, open(16, ['factory:ruled', 'risk:R7-ci'])]]));
    expect(none.flip).toEqual([]);
    expect(none.skipped.map((s) => s.issue)).toEqual([16]);
  });

  it('reads no claim from code, a negation or a title', () => {
    const plan = planDevFlip({ number: 70, body: 'This does not close GH-9.\n```\nCloses GH-10\n```' }, new Map([[9, open(9, ['status:in-progress'])], [10, open(10, ['status:in-progress'])]]));
    expect(plan).toEqual({ flip: [], skipped: [] });
  });
});

describe('factory-dev-status.yml', () => {
  const text = readFileSync(new URL('../../../.github/workflows/factory-dev-status.yml', import.meta.url), 'utf8');
  const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  it('runs when a PR into dev closes, and only for a merged PR from this repository', () => {
    expect(code).toMatch(/^on:\n {2}pull_request:\n {4}types: \[closed\]\n {4}branches: \[dev\]\n/m);
    expect(code).not.toContain('pull_request_target');
    expect(code).toContain("if: github.event.pull_request.merged == true && github.event.pull_request.head.repo.full_name == github.repository");
  });
  it('runs dev\'s reviewed code, never the PR head, and keeps no credentials', () => {
    expect([...code.matchAll(/\n {10}ref: dev\n/g)].length).toBe(2);
    expect(code).not.toMatch(/head\.sha|head\.ref|github\.head_ref/);
    expect([...code.matchAll(/persist-credentials: false/g)].length).toBe(2);
  });
  it('holds only the permissions it needs, and no secret but the run token', () => {
    const block = code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1] ?? '';
    expect(block).toBe('  contents: read\n  issues: write\n  pull-requests: read\n');
    expect(code).not.toMatch(/secrets\./);
  });
  it('gives each flip its own group, and shares the milestone group with the weekly workflow', () => {
    expect(code).toContain('group: factory-dev-status-${{ github.run_id }}');
    expect(code).toContain('group: factory-weekly-milestone\n');
    expect(code).toMatch(/milestone:\n {4}needs: flip\n/);
  });
  it('applies, installs nothing, has timeouts and keeps every expression out of the run lines', () => {
    expect(code).toContain('run: node tools/factory/dev-status.mjs --pr="$PR" --apply');
    expect(code).toContain('run: node tools/factory/weekly-milestone.mjs --apply');
    for (const line of code.split('\n').filter((l) => l.trim().startsWith('run:'))) expect(line).not.toContain('${{');
    expect(code).not.toMatch(/\b(pnpm|npm|npx|yarn)\b/);
    expect([...code.matchAll(/timeout-minutes: 10/g)].length).toBe(2);
  });
});
