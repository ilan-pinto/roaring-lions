// Pins .github/workflows/factory-gatekeeper.yml: a merge with no human present must run the DEFAULT branch's workflow and
// code (pull_request_target sources both from main, whatever the PR's base) and never the PR's code. Reads the file as text; no YAML parser needed for these shapes.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const text = readFileSync(new URL('../../../.github/workflows/factory-gatekeeper.yml', import.meta.url), 'utf8');
const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
// Written out as literals (oracles take literals, never the file under test's own text).
const APPROVAL_IF = "github.event.label.name == 'factory:approved' || contains(github.event.pull_request.labels.*.name, 'factory:approved')";
const APPROVAL_GROUP =
  "${{ github.event.action == 'labeled' && github.event.label.name == 'factory:approved' && format('factory-gatekeeper-approval-{0}', github.event.pull_request.number) || format('factory-gatekeeper-{0}', github.event.pull_request.number) }}";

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
    expect(code).toContain("format('factory-gatekeeper-{0}', github.event.pull_request.number)");
    expect(code).toContain('cancel-in-progress: false');
    expect(code).toContain('timeout-minutes: 5');
  });
  // GH-2403. GitHub keeps at most one PENDING run per concurrency group and cancels the older pending one when a newer
  // event arrives, so with every event of a PR in one group a pending approval run was lost to a later lane, status or
  // project label, or an edit. Two halves: an event that cannot concern an approval starts no job, and the approval's
  // own labelling event queues in a group no other event enters.
  it('starts no job for an event that cannot concern an approval, and never filters on the event type', () => {
    const job = code.split(/^jobs:\n {2}gatekeeper:\n/m)[1] ?? '';
    const ifs = [...job.matchAll(/^ {4}if: (.*)$/gm)].map((m) => m[1]);
    expect(ifs).toEqual([APPROVAL_IF]);
    // No event type is filtered out: a synchronize, draft or edit on an approved PR must still reach decide() to withdraw.
    expect(ifs.join('\n')).not.toMatch(/github\.event\.action/);
    // A workflow-level group is entered by a run whose only job is skipped, so the group lives on the job alone.
    expect(code).not.toMatch(/^concurrency:/m);
  });
  it('queues the factory:approved labelling event in a concurrency group no other event shares', () => {
    const block = code.match(/^ {4}concurrency:\n((?: {6}.*\n)+)/m)?.[1] ?? '';
    expect(block).toBe(`      group: ${APPROVAL_GROUP}\n      cancel-in-progress: false\n`);
    expect(code.match(/^\s*concurrency:/gm)).toHaveLength(1);
    // The two keys the expression can produce: the approval's own, then the one every other admitted event shares.
    const keys = [...APPROVAL_GROUP.matchAll(/format\('([^']*)'/g)].map((m) => m[1]);
    expect(keys).toEqual(['factory-gatekeeper-approval-{0}', 'factory-gatekeeper-{0}']);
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
