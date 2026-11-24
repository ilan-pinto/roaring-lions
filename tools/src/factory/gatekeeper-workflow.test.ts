// Pins .github/workflows/factory-gatekeeper.yml: a merge with no human present must run the BASE branch's workflow and
// never the PR's code. Reads the file as text; no YAML parser needed for these shapes.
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
    expect(code).not.toMatch(/\bref:/);
    expect(code).not.toMatch(/repository:\s*\$\{\{/);
    expect(code).not.toMatch(/\bpnpm\b|\bnpm\b|\bnpx\b|\byarn\b/);
  });
  it('checks out the base branch with no persisted credentials', () => {
    const step = code.match(/- uses: actions\/checkout@[^\n]*\n((?: {8,}.*\n)*)/)?.[1] ?? '';
    expect(step).toBe('        with:\n          persist-credentials: false\n');
  });
  it('keeps the app key in exactly one job, with no head checkout and no package manager', () => {
    const jobs = code.split(/^jobs:\n/m)[1] ?? '';
    const blocks = jobs.split(/^ {2}(?=[\w-]+:\n)/m).filter((b) => b.trim() !== '');
    expect(code.match(/secrets\.STEWARD_APP_PRIVATE_KEY/g)).toHaveLength(1);
    const holders = blocks.filter((b) => b.includes('STEWARD_APP_PRIVATE_KEY'));
    expect(holders).toHaveLength(1);
    expect(holders[0]).not.toMatch(/\b(pnpm|npm|npx)\b/);
    expect(holders[0]).not.toMatch(/\bref:|\.head\./);
  });
  it('holds read-only permissions', () => {
    const block = code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1] ?? '';
    expect(block).toBe('  contents: read\n  pull-requests: read\n  checks: read\n  statuses: read\n');
  });
  it('reads the app id and key, serialises per PR and has a timeout', () => {
    expect(code).toContain('STEWARD_APP_ID: ${{ vars.STEWARD_APP_ID }}');
    expect(code).toContain('STEWARD_APP_PRIVATE_KEY: ${{ secrets.STEWARD_APP_PRIVATE_KEY }}');
    expect(code).toContain('group: factory-gatekeeper-${{ github.event.pull_request.number }}');
    expect(code).toContain('cancel-in-progress: false');
    expect(code).toContain('timeout-minutes: 5');
  });
});
