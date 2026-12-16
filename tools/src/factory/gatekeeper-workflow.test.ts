// Pins .github/workflows/factory-gatekeeper.yml: a merge with no human present must run the DEFAULT branch's workflow and
// code (pull_request_target sources both from main, whatever the PR's base) and never the PR's code. Reads the file as text; no YAML parser needed for these shapes.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const text = readFileSync(new URL('../../../.github/workflows/factory-gatekeeper.yml', import.meta.url), 'utf8');
const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');

describe('factory-gatekeeper.yml', () => {
  it('triggers on pull_request_target only, for dev', () => {
    expect(code).toMatch(/^on:\n {2}pull_request_target:\n/m);
    expect(code).not.toMatch(/^ {2}pull_request:/m);
    expect(code).toMatch(/branches: \[dev\]/);
    expect(code).toMatch(/types: \[labeled, unlabeled, synchronize, edited, ready_for_review, converted_to_draft\]/);
  });
  it('never checks out the PR head or installs', () => {
    expect(code).not.toMatch(/pull_request\.head/);
    // the one ref is the default branch, written out
    expect([...code.matchAll(/\bref:.*$/gm)].map((m) => m[0])).toEqual(['ref: ${{ github.event.repository.default_branch }}']);
    expect(code).not.toMatch(/repository:\s*\$\{\{/);
    expect(code).not.toMatch(/\bpnpm\b|\bnpm\b|\bnpx\b|\byarn\b/);
  });
  it('checks out the default branch, written out, with no persisted credentials', () => {
    const step = code.match(/- uses: actions\/checkout@[^\n]*\n((?: {8,}.*\n)*)/)?.[1] ?? '';
    expect(step).toBe('        with:\n          ref: ${{ github.event.repository.default_branch }}\n          persist-credentials: false\n');
  });
  it('keeps the app key in one step only: the last, which runs just the gatekeeper script', () => {
    expect(code.match(/secrets\.STEWARD_APP_PRIVATE_KEY/g)).toHaveLength(1);
    expect(code.match(/STEWARD_APP_PRIVATE_KEY/g)).toHaveLength(2); // the env name and its secret
    const jobs = code.split(/^jobs:\n/m)[1] ?? '';
    expect(jobs.split(/^ {4}steps:\n/m)[0]).not.toContain('STEWARD_APP');
    const steps = (jobs.split(/^ {4}steps:\n/m)[1] ?? '').split(/^ {6}- /m).filter((b) => b.trim() !== '');
    const holders = steps.filter((b) => b.includes('STEWARD_APP_PRIVATE_KEY'));
    expect(holders).toHaveLength(1);
    expect(steps[steps.length - 1]).toBe(holders[0]);
    expect(holders[0]).toMatch(/\n {8}run: node tools\/factory\/gatekeeper\.mjs\n$/);
    expect(holders[0]).not.toMatch(/\b(pnpm|npm|npx)\b|\bref:|\.head\./);
  });
  it('holds read-only permissions', () => {
    const block = (code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1] ?? '').replace(/^ {2}#.*\n/gm, '');
    expect(block).toBe('  contents: read\n  pull-requests: read\n  checks: read\n  statuses: read\n  actions: read\n');
  });
  it('reads the app id and key, serialises per PR and has a timeout', () => {
    expect(code).toContain('STEWARD_APP_ID: ${{ vars.STEWARD_APP_ID }}');
    expect(code).toContain('FACTORY_APPROVERS: ${{ vars.FACTORY_APPROVERS }}');
    expect(code).toContain('STEWARD_APP_PRIVATE_KEY: ${{ secrets.STEWARD_APP_PRIVATE_KEY }}');
    expect(code).toContain('group: factory-gatekeeper-${{ github.event.pull_request.number }}');
    expect(code).toContain('cancel-in-progress: false');
    expect(code).toContain('timeout-minutes: 5');
  });
  it('never puts a github.event expression inside a run block (it goes through env)', () => {
    for (const file of ['factory-gatekeeper.yml', 'visual-baseline-bless.yml']) {
      const lines = readFileSync(new URL(`../../../.github/workflows/${file}`, import.meta.url), 'utf8').split('\n');
      expect(runBlockExpressions(lines).filter((l) => /\$\{\{\s*github\.event/.test(l)), file).toEqual([]);
    }
  });
  it('the injection detector sees a run block holding a github.event expression', () => {
    const bad = ['      - name: x', '        run: |', '          echo "${{ github.event.pull_request.title }}"', '      - run: echo ${{ github.event.label.name }}'];
    expect(runBlockExpressions(bad).filter((l) => /\$\{\{\s*github\.event/.test(l))).toHaveLength(2);
  });
});

/** The lines of every `run:` (inline or block scalar) in a workflow. */
function runBlockExpressions(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (m[2] !== '' && !/^[|>]/.test(m[2])) out.push(m[2]);
    else {
      const indent = m[1].length;
      for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || lines[j].search(/\S/) > indent); j++) out.push(lines[j]);
    }
  }
  return out;
}
