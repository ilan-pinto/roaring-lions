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
    expect(code).not.toMatch(/pnpm|npm (ci|install)|yarn/);
  });
  it('holds read-only permissions', () => {
    const block = code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1] ?? '';
    expect(block).toBe('  contents: read\n  pull-requests: read\n');
  });
  it('reads the app id and key, serialises per PR and has a timeout', () => {
    expect(code).toContain('STEWARD_APP_ID: ${{ vars.STEWARD_APP_ID }}');
    expect(code).toContain('STEWARD_APP_PRIVATE_KEY: ${{ secrets.STEWARD_APP_PRIVATE_KEY }}');
    expect(code).toContain('group: factory-gatekeeper-${{ github.event.pull_request.number }}');
    expect(code).toContain('cancel-in-progress: false');
    expect(code).toContain('timeout-minutes: 5');
  });
});
