// tools/factory/label-hygiene.mjs and its workflow (the lead, 17 Dec 2026): a finished issue carries no label saying work is
// in hand. Literal fixtures; the expected removals are written out.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SWEEP_QUERIES, hygieneOf, planSweep } from '../../factory/label-hygiene.mjs';

const ALL_WORK = ['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train'];
const KEEP = ['lock:main-ts', 'risk:R1-app', 'prio:p1', 'lane:A', 'factory:blocked', 'factory:awaiting-ruling'];

describe('hygieneOf', () => {
  it('closed: removes every work label and in-progress, and keeps every other label', () => {
    expect(hygieneOf({ state: 'closed', labels: [...KEEP, ...ALL_WORK, 'status:in-progress'] })).toEqual([...ALL_WORK, 'status:in-progress']);
  });
  it('closed by hand as GH-2341 was: building and in-progress both go', () => {
    expect(hygieneOf({ state: 'closed', labels: ['lane:C', 'factory:building', 'risk:R0-docs', 'prio:p2', 'status:in-progress'] })).toEqual(['factory:building', 'status:in-progress']);
  });
  it('closed and done, but a cut-short run left in-dev (GH-2617): in-dev goes too', () => {
    expect(hygieneOf({ state: 'closed', labels: ['status:done', 'status:in-dev', 'factory:building'] })).toEqual(['factory:building', 'status:in-dev']);
  });
  it('closed with in-dev but NOT done keeps in-dev: the promotion step finishes that one, not this', () => {
    expect(hygieneOf({ state: 'closed', labels: ['status:in-dev', 'factory:building'] })).toEqual(['factory:building']);
  });
  it('open but merged to dev (GH-2620): the work label goes, in-dev stays', () => {
    expect(hygieneOf({ state: 'open', labels: ['status:in-dev', 'factory:building', 'lock:main-ts'] })).toEqual(['factory:building']);
    expect(hygieneOf({ state: 'open', labels: ['status:done', 'factory:in-review', 'status:in-progress'] })).toEqual(['factory:in-review', 'status:in-progress']);
  });
  it('an open issue still in work is left alone, labels and all', () => {
    expect(hygieneOf({ state: 'open', labels: ['factory:building', 'status:in-progress', 'lock:main-ts'] })).toEqual([]);
    expect(hygieneOf({ state: 'open', labels: ['factory:ready-to-build'] })).toEqual([]);
  });
  it('a closed issue with nothing to remove gives an empty list', () => {
    expect(hygieneOf({ state: 'closed', labels: ['status:done', ...KEEP] })).toEqual([]);
  });
});

describe('planSweep', () => {
  it('drops PRs and duplicates, keeps only issues with something to remove, sorted', () => {
    const plan = planSweep([
      { number: 9, state: 'closed', labels: ['factory:building'] },
      { number: 3, state: 'open', labels: ['status:in-dev', 'factory:approved'] },
      { number: 9, state: 'closed', labels: ['factory:building'] },
      { number: 5, state: 'closed', labels: ['factory:building'], isPr: true },
      { number: 7, state: 'open', labels: ['factory:building', 'status:in-progress'] },
    ]);
    expect(plan).toEqual([
      { issue: 3, remove: ['factory:approved'] },
      { issue: 9, remove: ['factory:building'] },
    ]);
  });
  it('reads every label hygieneOf can remove (so a sweep cannot miss one), and the merged states open', () => {
    const closed = SWEEP_QUERIES.filter((q) => q.state === 'closed').map((q) => q.label);
    for (const l of [...ALL_WORK, 'status:in-progress', 'status:in-dev']) expect(closed).toContain(l);
    expect(SWEEP_QUERIES.filter((q) => q.state === 'open').map((q) => q.label).sort()).toEqual(['status:done', 'status:in-dev']);
  });
});

describe('the labels it names exist', () => {
  const defined = (JSON.parse(readFileSync(new URL('../../../.github/factory-labels.json', import.meta.url), 'utf8')) as { labels: { name: string }[] }).labels.map((l) => l.name);
  it('every work label and status label is defined in factory-labels.json', () => {
    for (const l of [...ALL_WORK, 'status:in-progress', 'status:in-dev', 'status:done']) expect(defined).toContain(l);
  });
});

describe('factory-label-hygiene.yml', () => {
  const text = readFileSync(new URL('../../../.github/workflows/factory-label-hygiene.yml', import.meta.url), 'utf8');
  const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  it('runs when an issue is closed, daily, and by hand', () => {
    expect(code).toMatch(/^on:\n {2}issues:\n {4}types: \[closed\]\n {2}schedule:\n {4}- cron: '41 3 \* \* \*'\n {2}workflow_dispatch:/m);
    expect(code).not.toMatch(/pull_request/);
  });
  it('holds only issue labels, no secret but the run token, and runs main\'s code', () => {
    const block = code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1] ?? '';
    expect(block).toBe('  contents: read\n  issues: write\n');
    expect(code).not.toMatch(/secrets\./);
    expect(code).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(code).toContain('persist-credentials: false');
  });
  it('applies on an event, dry-runs a manual run unless ticked, installs nothing and keeps expressions out of the run block', () => {
    expect(code).toContain("APPLY: ${{ github.event_name != 'workflow_dispatch' && 'true' || inputs.apply }}");
    const run = code.split(/\n {8}run: \|\n/)[1] ?? '';
    expect(run).toContain('node tools/factory/label-hygiene.mjs "$SCOPE" --apply');
    expect(run).toContain('SCOPE="--issue=$ISSUE"');
    expect(run).toContain('SCOPE="--sweep"');
    expect(run).not.toContain('${{');
    expect(code).not.toMatch(/\b(pnpm|npm|npx|yarn)\b/);
    expect(code).toContain('timeout-minutes: 30');
  });
});
