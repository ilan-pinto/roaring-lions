// tools/factory/project-sync.mjs, its config and its workflow: the lead's Project board Status follows the labels, one
// way (the lead, 29 Nov 2026). Every input is a literal; the config and the workflow are read as text.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG_PATH, configProblems, planSync, statusFor, type BoardItem, type Rule } from '../../factory/project-sync.mjs';

const RULES: Rule[] = [
  { status: 'Done', closed: true },
  { status: 'Done', labels: ['status:done'] },
  { status: 'In review', labels: ['factory:in-review', 'factory:approved'] },
  { status: 'In progress', labels: ['factory:building', 'status:in-progress'] },
  { status: 'Ready', labels: ['factory:ready-to-build'] },
  { status: 'Backlog', labels: ['factory:intake'] },
];

describe('statusFor', () => {
  it('takes the first matching rule, top to bottom', () => {
    expect(statusFor({ state: 'OPEN', labels: ['factory:in-review', 'status:in-progress'] }, RULES)).toBe('In review');
    expect(statusFor({ state: 'OPEN', labels: ['status:in-progress'] }, RULES)).toBe('In progress');
    expect(statusFor({ state: 'OPEN', labels: ['factory:ready-to-build'] }, RULES)).toBe('Ready');
  });
  it('a closed item is Done, whatever its labels say', () => {
    expect(statusFor({ state: 'CLOSED', labels: ['factory:building'] }, RULES)).toBe('Done');
    expect(statusFor({ state: 'MERGED', labels: [] }, RULES)).toBe('Done');
  });
  it('an open item no rule names is left alone (null), never forced to Backlog', () => {
    expect(statusFor({ state: 'OPEN', labels: ['lane:A'] }, RULES)).toBeNull();
  });
});

describe('planSync', () => {
  const OPTIONS = [
    { id: 'o1', name: 'Backlog' },
    { id: 'o2', name: 'In progress' },
    { id: 'o3', name: 'Done' },
  ];
  const item = (number: number, labels: string[], status: string | null, extra: Partial<BoardItem> = {}): BoardItem => ({
    itemId: `i${number}`,
    repo: 'ilan-pinto/roaring-lions',
    number,
    state: 'OPEN',
    labels,
    status,
    ...extra,
  });
  it('moves an in-work issue off Backlog (GH-1873, 29 Nov), and leaves a right one alone', () => {
    const plan = planSync([item(1873, ['status:in-progress'], 'Backlog'), item(1, ['status:in-progress'], 'In progress')], OPTIONS, { repo: 'ilan-pinto/roaring-lions', rules: RULES });
    expect(plan).toEqual({ set: [{ itemId: 'i1873', number: 1873, from: 'Backlog', to: 'In progress', optionId: 'o2' }], unchanged: 1, missing: [] });
  });
  it('matches option names without case, sets an empty Status, and sorts by number', () => {
    const plan = planSync([item(9, [], null, { state: 'CLOSED' }), item(3, ['factory:intake'], 'backlog')], OPTIONS, { repo: 'ilan-pinto/roaring-lions', rules: RULES });
    expect(plan.set).toEqual([{ itemId: 'i9', number: 9, from: null, to: 'Done', optionId: 'o3' }]);
    expect(plan.unchanged).toBe(1);
  });
  it('reports a Status the board has no option for, and touches items of another repo never', () => {
    const plan = planSync([item(5, ['factory:approved'], 'Backlog'), item(6, ['status:in-progress'], 'Backlog', { repo: 'someone/else' })], OPTIONS, {
      repo: 'ilan-pinto/roaring-lions',
      rules: RULES,
    });
    expect(plan).toEqual({ set: [], unchanged: 0, missing: ['In review'] });
  });
});

describe('configProblems', () => {
  const good = { owner: 'ilan-pinto', number: 3, repo: 'ilan-pinto/roaring-lions', field: 'Status', rules: RULES };
  it('passes a well-formed config', () => {
    expect(configProblems(good)).toEqual([]);
  });
  it('refuses a rule with both or neither of closed and labels, a bad number and a link', () => {
    expect(configProblems({ ...good, number: 0, rules: [{ status: 'Done', closed: true, labels: ['x'] }, { status: 'Ready' }] })).toEqual([
      '"number" must be the project number',
      'rules[0] needs exactly one of "closed": true or a non-empty "labels" list',
      'rules[1] needs exactly one of "closed": true or a non-empty "labels" list',
    ]);
    expect(configProblems({ ...good, field: 'https://github.com/x' })).toEqual(['the config must carry no link, token or secret']);
  });
});

describe('the shipped config', () => {
  const cfg = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as { repo: string; rules: Rule[] };
  it('has no problems, and names this repository', () => {
    expect(configProblems(cfg)).toEqual([]);
    expect(cfg.repo).toBe('ilan-pinto/roaring-lions');
  });
  it('closes first, so a closed item can never read as in work', () => {
    expect(cfg.rules[0]).toEqual({ status: 'Done', closed: true });
  });
  it('shows an issue merged to dev as Ready for release, before any in-work status (the lead, 2 Dec)', () => {
    expect(statusFor({ state: 'open', labels: ['status:in-dev', 'factory:approved', 'status:in-progress'] }, cfg.rules)).toBe('Ready for release');
    expect(statusFor({ state: 'closed', labels: ['status:in-dev'] }, cfg.rules)).toBe('Done');
    expect(statusFor({ state: 'open', labels: ['status:done', 'status:in-dev'] }, cfg.rules)).toBe('Done');
  });
  it('shows as Ready only what a builder can pick up: ready-to-build, not awaiting a ruling or blocked (the lead, 15 Dec)', () => {
    expect(statusFor({ state: 'open', labels: ['factory:ready-to-build', 'lane:A'] }, cfg.rules)).toBe('Ready');
    expect(statusFor({ state: 'open', labels: ['factory:ready-to-build', 'factory:awaiting-ruling'] }, cfg.rules)).toBe('Backlog');
    expect(statusFor({ state: 'open', labels: ['factory:ready-to-build', 'factory:blocked'] }, cfg.rules)).toBe('Backlog');
    expect(statusFor({ state: 'open', labels: ['factory:ruled'] }, cfg.rules)).toBe('Backlog');
    expect(statusFor({ state: 'open', labels: ['factory:ruled', 'factory:triaged'] }, cfg.rules)).toBe('Backlog');
  });
  it('keeps work in hand in progress even when it also awaits a ruling', () => {
    expect(statusFor({ state: 'open', labels: ['factory:building', 'factory:awaiting-ruling'] }, cfg.rules)).toBe('In progress');
    expect(statusFor({ state: 'open', labels: ['factory:in-review', 'factory:blocked'] }, cfg.rules)).toBe('In review');
  });
  it('names only labels the factory defines', () => {
    const labels = new Set((JSON.parse(readFileSync(new URL('../../../.github/factory-labels.json', import.meta.url), 'utf8')) as { labels: { name: string }[] }).labels.map((l) => l.name));
    const named = cfg.rules.flatMap((r) => r.labels ?? []);
    expect(named.length).toBeGreaterThan(5);
    expect(named.filter((l) => !labels.has(l))).toEqual([]);
  });
});

describe('factory-project-sync.yml', () => {
  const text = readFileSync(new URL('../../../.github/workflows/factory-project-sync.yml', import.meta.url), 'utf8');
  const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  it('runs on issue label changes, on a 30-minute schedule and by hand; never on a pull_request event', () => {
    expect(code).toMatch(/^on:\n {2}issues:\n {4}types: \[labeled, unlabeled, closed, reopened\]\n {2}schedule:\n {4}- cron: '17,47 \* \* \* \*'\n {2}workflow_dispatch:/m);
    expect(code).not.toMatch(/pull_request/);
  });
  it('reads only the repo with the run token, and keeps the project token to one step', () => {
    expect(code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1]).toBe('  contents: read\n');
    expect(code.match(/secrets\.FACTORY_PROJECT_TOKEN/g)).toHaveLength(1);
    expect(code).not.toMatch(/secrets\.(?!FACTORY_PROJECT_TOKEN)/);
  });
  it('runs main\'s code, installs nothing, and dry-runs a manual run unless ticked', () => {
    expect(code).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(code).not.toMatch(/\b(pnpm|npm|npx|yarn)\b/);
    expect(code).toContain("APPLY: ${{ github.event_name != 'workflow_dispatch' && 'true' || inputs.apply }}");
    const run = code.split(/\n {8}run: \|\n/)[1] ?? '';
    expect(run).toContain('node tools/factory/project-sync.mjs --apply');
    expect(run).not.toContain('${{');
  });
});
