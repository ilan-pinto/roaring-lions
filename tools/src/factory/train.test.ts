// The merge train for declared stacks (design S7, Q1). Literal fixtures: a stack of three is 301 on dev, 302 on 301's
// head, 303 on 302's head.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertInStack, describePlan, guardListOf, planTrain, type TrainPr } from '../../factory/train.mjs';

const pr = (number: number, baseRef: string, headRef: string, over: Partial<TrainPr> = {}): TrainPr => ({
  number,
  title: `slice ${number}`,
  baseRef,
  headRef,
  labels: ['train:alpha'],
  draft: false,
  state: 'open',
  ...over,
});
const STACK3 = [pr(301, 'dev', 'c1'), pr(302, 'c1', 'c2'), pr(303, 'c2', 'c3')];

describe('planTrain', () => {
  it('plans a valid 3-stack top-down, landing the bottom', () => {
    expect(planTrain('alpha', STACK3)).toEqual({
      ok: true,
      reasons: [],
      order: [303, 302, 301],
      steps: [
        { merge: 303, into: 'c2' },
        { merge: 302, into: 'c1' },
      ],
      landing: 301,
    });
  });

  it('orders the steps from the top whatever order the PRs arrive in', () => {
    const plan = planTrain('alpha', [STACK3[1], STACK3[2], STACK3[0]]);
    expect(plan.steps.map((s) => s.merge)).toEqual([303, 302]);
  });

  it('takes only the labelled PRs, and a single PR is a train with no steps', () => {
    const other = pr(400, 'dev', 'x', { labels: ['train:beta'] });
    expect(planTrain('alpha', [...STACK3, other]).order).toEqual([303, 302, 301]);
    expect(planTrain('alpha', [pr(301, 'dev', 'c1')])).toEqual({ ok: true, reasons: [], order: [301], steps: [], landing: 301 });
  });

  it('refuses 5 PRs, and accepts exactly 4', () => {
    const four = [...STACK3, pr(304, 'c3', 'c4')];
    expect(planTrain('alpha', four).ok).toBe(true);
    const five = [...four, pr(305, 'c4', 'c5')];
    const plan = planTrain('alpha', five);
    expect(plan.ok).toBe(false);
    expect(plan.reasons.join('\n')).toMatch(/5 PRs; the most is 4/);
    expect(plan.steps).toEqual([]);
  });

  it('refuses a fork in the chain', () => {
    const plan = planTrain('alpha', [...STACK3, pr(304, 'c1', 'c4')]);
    expect(plan.ok).toBe(false);
    expect(plan.reasons.join('\n')).toMatch(/PRs 302 and 304 share the base c1: the stack forks/);
  });

  it('refuses a train with no PR based on dev, and one with two', () => {
    const none = planTrain('alpha', [pr(302, 'c1', 'c2'), pr(303, 'c2', 'c3')]);
    expect(none.ok).toBe(false);
    expect(none.reasons.join('\n')).toMatch(/exactly one PR must be based on dev; 0 are/);
    const two = planTrain('alpha', [pr(301, 'dev', 'c1'), pr(305, 'dev', 'c5')]);
    expect(two.ok).toBe(false);
    expect(two.reasons.join('\n')).toMatch(/exactly one PR must be based on dev; 2 are/);
  });

  it('refuses a PR based on something that is not a train head', () => {
    const plan = planTrain('alpha', [pr(301, 'dev', 'c1'), pr(302, 'feature/elsewhere', 'c2')]);
    expect(plan.ok).toBe(false);
    expect(plan.reasons.join('\n')).toMatch(/PR 302 is based on feature\/elsewhere/);
  });

  it('refuses a missing train, a draft and a closed PR', () => {
    expect(planTrain('gamma', STACK3).reasons.join('\n')).toMatch(/no PR carries the label train:gamma/);
    expect(planTrain('alpha', [STACK3[0], pr(302, 'c1', 'c2', { draft: true })]).reasons).toEqual(['PR 302 is a draft']);
    expect(planTrain('alpha', [STACK3[0], pr(302, 'c1', 'c2', { state: 'closed' })]).reasons).toEqual(['PR 302 is closed, not open']);
  });

  it('refuses a HOLD or NEXT RELEASE title, even mid-title and in lower case', () => {
    for (const title of ['HOLD FOR LEAD: slice', 'slice (hold for lead)', 'ship it, NEXT RELEASE only']) {
      const plan = planTrain('alpha', [STACK3[0], pr(302, 'c1', 'c2', { title })]);
      expect(plan.ok, title).toBe(false);
      expect(plan.reasons.join('\n')).toMatch(/PR 302 is marked HOLD FOR LEAD or NEXT RELEASE/);
    }
  });

  it('refuses each excluding label', () => {
    for (const label of ['factory:blocked', 'parked', 'factory:awaiting-ruling', 'Parked']) {
      const plan = planTrain('alpha', [STACK3[0], pr(302, 'c1', 'c2', { labels: ['train:alpha', label] })]);
      expect(plan.ok, label).toBe(false);
      expect(plan.reasons.join('\n')).toContain(`PR 302 carries the label ${label}`);
    }
  });
});

describe('the dev guard', () => {
  it('refuses any step into dev, and allows an in-stack one', () => {
    expect(() => assertInStack({ merge: 301, into: 'dev' })).toThrow(/gatekeeper's/);
    expect(() => assertInStack({ merge: 303, into: 'c2' })).not.toThrow();
  });

  it('never plans a merge into dev, for any stack length', () => {
    for (const n of [1, 2, 3, 4]) {
      const stack = [pr(301, 'dev', 'c1'), pr(302, 'c1', 'c2'), pr(303, 'c2', 'c3'), pr(304, 'c3', 'c4')].slice(0, n);
      const plan = planTrain('alpha', stack);
      expect(plan.ok).toBe(true);
      expect(plan.steps).toHaveLength(n - 1);
      for (const step of plan.steps) expect(step.into).not.toBe('dev');
    }
  });
});

describe('describePlan', () => {
  it('names the merges and the landing PR, with numbers and branches only', () => {
    expect(describePlan('alpha', planTrain('alpha', STACK3))).toBe(
      [
        'train alpha: 3 PR(s), top to bottom: PR 303, PR 302, PR 301',
        '- merge PR 303 into c2 (merge commit)',
        '- merge PR 302 into c1 (merge commit)',
        '- then PR 301 lands in dev through the gatekeeper, as one PR with one CI run and one review',
      ].join('\n'),
    );
  });
});

describe('no train ever touches main (the PR 1758 back-merge shape, steward review of PR 1764)', () => {
  it('refuses a train holding a back-merge PR (head main, base dev) and a PR based on main', () => {
    const plan = planTrain('t', [pr(1, 'dev', 'main', { labels: ['train:t'] }), pr(2, 'main', 'feat', { labels: ['train:t'] })]);
    expect(plan.ok).toBe(false);
    expect(plan.steps).toEqual([]);
    expect(plan.reasons.join('\n')).toMatch(/PR 1 has the protected branch main as its head/);
    expect(plan.reasons.join('\n')).toMatch(/PR 2 is based on the protected branch main/);
  });
  it('refuses a head of main even alone at the bottom, and a head of dev', () => {
    expect(planTrain('t', [pr(1, 'dev', 'main', { labels: ['train:t'] })]).ok).toBe(false);
    expect(planTrain('t', [pr(1, 'dev', 'a', { labels: ['train:t'] }), pr(2, 'a', 'dev', { labels: ['train:t'] })]).ok).toBe(false);
  });
  it('refuses a repo default branch read at run time (not only the literal main)', () => {
    const plan = planTrain('t', [pr(1, 'dev', 'a', { labels: ['train:t'] }), pr(2, 'a', 'trunk', { labels: ['train:t'] })], { protectedBranches: ['trunk'] });
    expect(plan.ok).toBe(false);
    expect(plan.reasons.join('\n')).toMatch(/protected branch trunk/);
  });
  it('the guard refuses a step into main, dev or a named default branch', () => {
    expect(() => assertInStack({ merge: 2, into: 'main' })).toThrow(/refusing to merge PR 2 into main/);
    expect(() => assertInStack({ merge: 2, into: 'dev' })).toThrow(/refusing/);
    expect(() => assertInStack({ merge: 2, into: 'trunk' }, ['trunk'])).toThrow(/refusing/);
    expect(() => assertInStack({ merge: 2, into: 'feat' }, ['trunk'])).not.toThrow();
  });
});

describe("main()'s guard list fails closed on the repo's default branch", () => {
  it('protects the default branch the repo reports', () => {
    expect(guardListOf({ default_branch: 'main' })).toEqual(['main']);
    expect(guardListOf({ default_branch: 'trunk' })).toEqual(['trunk']);
  });

  it('refuses to run when the default branch is missing, empty or not a string', () => {
    for (const info of [{}, { default_branch: '' }, { default_branch: '  ' }, { default_branch: 7 }, null, undefined]) {
      expect(() => guardListOf(info as { default_branch?: unknown })).toThrow(/no default branch; refusing to run/);
    }
  });

  it('main() plans and merges with that list, and nothing else', () => {
    const src = readFileSync(new URL('../../factory/train.mjs', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('async function main('));
    expect(body).toMatch(/const extra = guardListOf\(await github\('GET', `\/repos\/\$\{repo\}`, token\)\);/);
    expect(body).toContain('planTrain(name, raws.map(toPr), { protectedBranches: extra })');
    expect(body).toContain('assertInStack(step, extra)');
    expect(body).not.toMatch(/default_branch/);
  });
});
