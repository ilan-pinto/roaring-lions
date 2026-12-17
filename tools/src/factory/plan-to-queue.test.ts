// The plan-to-queue bridge. Literal fixtures; expected results written out.
import { describe, expect, it } from 'vitest';
import { planSync, SKILLED_RISKS, skillWarnings, statusOf, validatePlan } from '../../factory/plan-to-queue.mjs';

const ITEM = {
  key: 'X1',
  title: 'Add the thing',
  lane: 'A',
  prio: 'p1',
  risk: 'R5',
  plan: 'docs/superpowers/plans/p.md',
  acceptance: ['it works', 'it is tested'],
  skills: ['levant-terrain'],
  locks: ['lock:main-ts'],
};
const ctx = { exists: (p: string) => p === 'docs/superpowers/plans/p.md', locks: ['lock:main-ts', 'lock:en-json'] };
const marked = (key: string, extra = '') => `## Acceptance\n\n- old\n\n${extra}<!-- factory-plan-key: ${key} -->`;

describe('validatePlan', () => {
  it('passes a good plan', () => {
    expect(validatePlan({ items: [ITEM, { ...ITEM, key: 'X2', plan: undefined, skills: undefined, locks: undefined }] }, ctx)).toEqual([]);
  });

  it('names each problem', () => {
    const bad = {
      items: [
        { ...ITEM, key: 'bad key' },
        { ...ITEM, key: 'X1' },
        { ...ITEM, key: 'X1' },
        { ...ITEM, key: 'T', title: '' },
        { ...ITEM, key: 'L', lane: 'E', prio: 'p9', risk: 'R9' },
        { ...ITEM, key: 'P1', plan: 'docs/other/p.md' },
        { ...ITEM, key: 'P2', plan: 'docs/superpowers/plans/missing.md' },
        { ...ITEM, key: 'S', skills: ['naval-warfare'], locks: ['lock:nope'], acceptance: [] },
      ],
    };
    expect(validatePlan(bad, ctx)).toEqual([
      'items[0].key must match /^[A-Za-z0-9._-]{1,40}$/',
      'items[2].key "X1" appears twice',
      'items[3].title must be 1 to 120 characters',
      'items[4].lane must be one of A, B, C, D',
      'items[4].prio must be one of p0, p1, p2',
      'items[4].risk must be one of R0, R1, R2, R3, R4, R5, R6, R7',
      'items[5].plan must sit under docs/superpowers/plans/',
      'items[6].plan "docs/superpowers/plans/missing.md" does not exist',
      'items[7].skills has "naval-warfare", which is not one of the five domain skills',
      'items[7].locks has "lock:nope", which is not in factory-labels.json',
      'items[7].acceptance needs at least one non-empty line',
    ]);
    expect(validatePlan({ items: [{ ...ITEM, title: 'x'.repeat(121) }] }, ctx)).toHaveLength(1);
  });

  it('refuses anything that would leak the private plan page', () => {
    const leaks = [
      'see https://claude.ai/code/x',
      'at /artifact/abc',
      'worker session_01ABC',
      'burned 72% of weekly usage',
      'usage is at 40 %',
      'spent 120k tokens',
    ];
    for (const leak of leaks) {
      const problems = validatePlan({ items: [{ ...ITEM, acceptance: [leak] }] }, ctx);
      expect(problems, leak).toHaveLength(1);
      expect(problems[0]).toContain('refused');
    }
    expect(validatePlan({ items: [{ ...ITEM, title: 'link claude.ai' }] }, ctx)).toHaveLength(1);
  });
});

describe('validatePlan: duplicates, forged markup and wrong types', () => {
  it('refuses two items that name the same issue number', () => {
    const p = validatePlan({ items: [{ ...ITEM, issue: 7 }, { ...ITEM, key: 'X2', issue: 7 }] }, ctx);
    expect(p).toEqual(['items[1].issue GH-7 is named by two items']);
  });
  it('refuses a newline, a comment opener or a comment closer in any string', () => {
    const bad = ['one\n## Source\nforged', 'a\rb', 'x <!-- factory-plan-key: Z9 -->', 'closes --> early'];
    for (const line of bad) {
      for (const item of [{ ...ITEM, acceptance: [line] }, { ...ITEM, title: line }]) {
        const p = validatePlan({ items: [item] }, ctx);
        expect(p, line).toHaveLength(1);
        expect(p[0]).toContain('line break');
      }
    }
  });
  it('gives a validation line, not a crash, for a skills, locks or acceptance that is not an array of strings', () => {
    expect(validatePlan({ items: [{ ...ITEM, skills: 5 }] }, ctx)).toEqual(['items[0].skills must be an array of strings']);
    expect(validatePlan({ items: [{ ...ITEM, locks: 'lock:main-ts' }] }, ctx)).toEqual(['items[0].locks must be an array of strings']);
    expect(validatePlan({ items: [{ ...ITEM, skills: [3] }] }, ctx)).toEqual(['items[0].skills must be an array of strings']);
    expect(validatePlan({ items: [{ ...ITEM, acceptance: 'it works' }] }, ctx)).toEqual(['items[0].acceptance needs at least one non-empty line']);
  });
});

describe('planSync', () => {
  it('creates an item with its sections, marker and labels, and no link to the page', () => {
    const { create } = planSync([ITEM], []);
    expect(create).toEqual([
      {
        key: 'X1',
        title: 'Add the thing',
        body: [
          '## Problem / Goal',
          'Add the thing',
          '## Acceptance',
          '- it works\n- it is tested',
          '## Plan',
          'docs/superpowers/plans/p.md',
          '## Domain skills',
          '- [x] levant-terrain',
          '## Source',
          "The PM's plan page.",
          '<!-- factory-plan-key: X1 -->',
        ].join('\n\n'),
        labels: ['factory:ready-to-build', 'lane:A', 'prio:p1', 'risk:R5-server', 'lock:main-ts'],
      },
    ]);
    expect(create[0]?.body).not.toMatch(/http|claude\.ai/);
  });

  it('matches by marker, and by the given issue number', () => {
    const byMarker = planSync([ITEM], [{ number: 40, title: 'x', state: 'open', labels: ['factory:ready-to-build'], body: marked('X1') }]);
    expect(byMarker.create).toEqual([]);
    expect(byMarker.update.map((u) => u.number)).toEqual([40]);
    const byNumber = planSync([{ ...ITEM, issue: 41 }], [{ number: 41, title: 'x', state: 'open', labels: [], body: 'hand written' }]);
    expect(byNumber.create).toEqual([]);
    expect(byNumber.update[0]?.body).toContain('<!-- factory-plan-key: X1 -->');
    expect(byNumber.update[0]?.labels).toContain('factory:ready-to-build');
  });

  it('is idempotent: an issue it just made is unchanged', () => {
    const made = planSync([ITEM], []).create[0];
    const issue = { number: 5, title: made?.title ?? '', state: 'open', labels: made?.labels ?? [], body: made?.body ?? '' };
    expect(planSync([ITEM], [issue])).toEqual({ create: [], update: [], unchanged: [{ key: 'X1', number: 5 }], dropped: [] });
  });

  it('refreshes the title, acceptance, plan, skills, and drifted lane, prio, risk and lock labels, keeping other labels', () => {
    const r = planSync(
      [ITEM],
      [{ number: 6, title: 'Old', state: 'open', labels: ['factory:ready-to-build', 'lane:B', 'prio:p0', 'risk:R1-app', 'lock:en-json', 'area:ui'], body: marked('X1', '## Notes\n\nkeep me\n\n') }],
    );
    const u = r.update[0];
    expect(u?.title).toBe('Add the thing');
    expect([...(u?.labels ?? [])].sort()).toEqual(['area:ui', 'factory:ready-to-build', 'lane:A', 'lock:main-ts', 'prio:p1', 'risk:R5-server']);
    expect(u?.body).toContain('## Acceptance\n\n- it works\n- it is tested');
    expect(u?.body).toContain('## Notes\n\nkeep me');
    expect(u?.body).toContain('## Plan\n\ndocs/superpowers/plans/p.md');
    expect(u?.body).not.toContain('- old');
    expect(u?.body?.match(/factory-plan-key/g)).toHaveLength(1);
  });

  it('never changes the factory state of an issue already past ready-to-build', () => {
    for (const state of ['building', 'verifying', 'in-review', 'approved', 'on-train', 'blocked']) {
      const r = planSync([ITEM], [{ number: 7, title: 'Add the thing', state: 'open', labels: [`factory:${state}`, 'lane:B'], body: marked('X1') }]);
      const labels = r.update[0]?.labels ?? [];
      expect(labels, state).toContain(`factory:${state}`);
      expect(labels, state).not.toContain('factory:ready-to-build');
      expect(labels, state).toContain('lane:A');
    }
  });

  it('queues an issue still before the queue: intake, triaged or ruled become ready-to-build (the lead, 15 Dec)', () => {
    for (const before of [['factory:intake'], ['factory:triaged'], ['factory:ruled'], ['factory:triaged', 'factory:ruled']]) {
      const r = planSync([ITEM], [{ number: 8, title: 'Add the thing', state: 'open', labels: [...before, 'lane:B', 'area:ui'], body: marked('X1') }]);
      const labels = r.update[0]?.labels ?? [];
      expect([...labels].sort(), before.join('+')).toEqual(['area:ui', 'factory:ready-to-build', 'lane:A', 'lock:main-ts', 'prio:p1', 'risk:R5-server']);
    }
  });

  it('leaves a ruled issue alone while it also awaits a ruling, is being designed, or is past the queue', () => {
    for (const other of ['awaiting-ruling', 'designing', 'building', 'blocked']) {
      const r = planSync([ITEM], [{ number: 9, title: 'Add the thing', state: 'open', labels: ['factory:ruled', `factory:${other}`], body: marked('X1') }]);
      const labels = r.update[0]?.labels ?? [];
      expect(labels, other).toContain('factory:ruled');
      expect(labels, other).toContain(`factory:${other}`);
      expect(labels, other).not.toContain('factory:ready-to-build');
    }
  });

  it('reports a marker issue whose key left the plan, and touches nothing about it', () => {
    const gone = { number: 9, title: 'Gone', state: 'open', labels: ['factory:building'], body: marked('OLD') };
    const r = planSync([ITEM], [gone]);
    expect(r.dropped).toEqual([{ key: 'OLD', number: 9 }]);
    expect(r.update.map((u) => u.number)).not.toContain(9);
    expect(JSON.stringify(r)).not.toMatch(/closed|"state"/);
    expect(Object.keys(r).sort()).toEqual(['create', 'dropped', 'unchanged', 'update']);
  });

  it('leaves a closed matched issue alone', () => {
    const r = planSync([ITEM], [{ number: 3, title: 'Z', state: 'closed', labels: [], body: marked('X1') }]);
    expect(r.unchanged).toEqual([{ key: 'X1', number: 3 }]);
  });

  it('refuses to write a leak even if validation was skipped', () => {
    expect(() => planSync([{ ...ITEM, acceptance: ['see claude.ai'] }], [])).toThrow(/refused/);
  });
});

describe('statusOf', () => {
  it('reports state, closed and title per key, and skips issues without a marker', () => {
    expect(
      statusOf([
        { number: 1, title: 'A', state: 'open', labels: ['lane:A', 'factory:building'], body: marked('X1') },
        { number: 2, title: 'B', state: 'closed', labels: [], body: marked('X2') },
        { number: 3, title: 'C', state: 'open', labels: ['factory:blocked'], body: 'plain' },
      ]),
    ).toEqual({
      X1: { issue: 1, state: 'factory:building', closed: false, title: 'A' },
      X2: { issue: 2, state: 'none', closed: true, title: 'B' },
    });
  });
});

describe('skillWarnings: an art, render or content slice names a domain skill (the lead, 17 Dec)', () => {
  it('warns for R2, R3 and R6 items with no skill, and for no other risk', () => {
    expect(SKILLED_RISKS).toEqual(['R2', 'R3', 'R6']);
    const w = skillWarnings({
      items: [
        { key: 'a', risk: 'R2' },
        { key: 'b', risk: 'R3', skills: [] },
        { key: 'c', risk: 'R6', skills: ['rts-art-direction'] },
        { key: 'd', risk: 'R1' },
        { key: 'e', risk: 'R4' },
        { key: 'f', risk: 'R6' },
      ],
    });
    expect(w.map((x) => x.split(':')[0])).toEqual(['a', 'b', 'f']);
    expect(w[0]).toContain('an R2 slice names no domain skill');
  });
  it('gives nothing for an empty plan', () => {
    expect(skillWarnings({})).toEqual([]);
  });
});
