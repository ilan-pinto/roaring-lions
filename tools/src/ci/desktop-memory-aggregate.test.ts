// GH-2155: `tab-memory-gate`, the aggregate over desktop.yml's path-filtered per-tab memory walk (tools/ci/desktop-memory-aggregate.mjs). The walk
// skips on a pull request that touches no desktop path, and a skipped job is no verdict, so this job is the one that always reports and can be
// required. Every case is a literal `needs` document; the CLI cases run the real script with a real NEEDS_JSON, so the exit code the workflow sees is
// the one asserted. The workflow pins read desktop.yml off disk, so the text tested is the text CI runs.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NEEDS, decide } from '../../ci/desktop-memory-aggregate.mjs';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../ci/desktop-memory-aggregate.mjs', import.meta.url));
const workflow = readFileSync(new URL('../../../.github/workflows/desktop.yml', import.meta.url), 'utf8');

const needs = (desktop: string | undefined, walk: string | undefined, changes = 'success') => ({
  changes: { result: changes, outputs: desktop === undefined ? {} : { desktop } },
  ...(walk === undefined ? {} : { 'tab-memory': { result: walk, outputs: {} } }),
});

describe('decide: green only for a walk that passed, or one skipped because the PR touches no desktop path', () => {
  it('a walk that succeeded is green, whatever the filter said', () => {
    for (const d of ['true', 'false', '', undefined]) expect(decide(needs(d, 'success')).ok, String(d)).toBe(true);
  });
  it('a walk skipped when the filter said exactly false is green', () => {
    expect(decide(needs('false', 'skipped'))).toEqual({ ok: true, reason: 'tab-memory skipped: this pull request touches none of the desktop paths' });
  });
  it('a walk skipped when the filter said anything else is red: true, empty (a push or a dispatch), missing, or a spelling that is not false', () => {
    for (const d of ['true', '', undefined, 'False', 'no']) expect(decide(needs(d, 'skipped')).ok, String(d)).toBe(false);
  });
  it('a walk that failed, was cancelled or is missing from needs is red, even when the filter said false', () => {
    for (const w of ['failure', 'cancelled', undefined]) {
      expect(decide(needs('true', w)).ok, String(w)).toBe(false);
      expect(decide(needs('false', w)).ok, String(w)).toBe(false);
    }
  });
  it('a `changes` job that did not succeed is red, even over a skipped walk: nobody knows whether the walk was needed', () => {
    for (const c of ['failure', 'cancelled', 'skipped']) expect(decide(needs('false', 'skipped', c)).ok, c).toBe(false);
    expect(decide({ 'tab-memory': { result: 'skipped' } }).ok).toBe(false);
    expect(decide(null).ok).toBe(false);
  });
});

describe('the script: its exit code is the verdict', () => {
  const run = (env: Record<string, string>) => spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...env } });
  it('exits 0 on a passing walk and on a filtered-out PR', () => {
    expect(run({ NEEDS_JSON: JSON.stringify(needs('true', 'success')) }).status).toBe(0);
    const skipped = run({ NEEDS_JSON: JSON.stringify(needs('false', 'skipped')) });
    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toContain('tab-memory-gate: pass');
  });
  it('exits 1 on a failed walk, a skip nobody asked for, and a NEEDS_JSON that is missing or not JSON', () => {
    const failed = run({ NEEDS_JSON: JSON.stringify(needs('true', 'failure')) });
    expect(failed.status).toBe(1);
    expect(failed.stdout).toContain('tab-memory-gate: FAIL: tab-memory did not succeed (failure)');
    expect(run({ NEEDS_JSON: JSON.stringify(needs('true', 'skipped')) }).status).toBe(1);
    expect(run({}).status).toBe(1);
    expect(run({ NEEDS_JSON: '{not json' }).status).toBe(1);
  });
});

describe('desktop.yml: the aggregate always reports, and the filter is a job, not the trigger', () => {
  const jobs = workflow.split('\njobs:\n')[1] ?? '';
  const job = (id: string): string => new RegExp(`^ {2}${id}:\\n((?: {4}[^\\n]*\\n|\\n)+)`, 'm').exec(jobs)?.[1] ?? '';
  const gate = job('tab-memory-gate');
  it('needs exactly the two jobs the script reads, runs on always(), and runs the script with toJSON(needs)', () => {
    expect(gate).not.toBe('');
    expect(gate).toContain(`    needs: [${NEEDS.join(', ')}]\n`);
    expect(NEEDS).toEqual(['changes', 'tab-memory']);
    // `always()`: a skipped required check counts as passing, so `!cancelled()` or `success()` here would let a cancelled run through
    expect(gate.match(/^ {4}if:.*$/gm)).toEqual(['    if: always()']);
    expect(gate).toContain('NEEDS_JSON: ${{ toJSON(needs) }}');
    expect(gate).toContain('run: node tools/ci/desktop-memory-aggregate.mjs\n');
    expect(gate).not.toMatch(/continue-on-error|\|\|/);
    expect(gate).toMatch(/^ {4}timeout-minutes: \d+/m);
  });
  it('the pull_request trigger has no paths filter: a filtered trigger reports nothing, and then no job of this workflow can be required', () => {
    const on = (workflow.split('\non:\n')[1]?.split('\npermissions:')[0] ?? '')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('#'))
      .join('\n');
    expect(on).toMatch(/^ {2}pull_request: \{\}$/m);
    expect(on).not.toMatch(/paths/);
  });
  it('the two real jobs need the filter and skip only when it says exactly false', () => {
    for (const id of ['package', 'tab-memory']) {
      const body = job(id);
      expect(body, id).toContain('    needs: changes\n');
      expect(body.match(/^ {4}if:.*$/gm), id).toEqual(["    if: needs.changes.outputs.desktop != 'false'"]);
    }
  });
  it('the filter lists what the trigger listed before GH-2155, and runs only on a pull request', () => {
    const changes = job('changes');
    expect(changes).toContain("if: github.event_name == 'pull_request'");
    expect(changes).toContain('desktop: ${{ steps.filter.outputs.desktop }}');
    const listed = [...changes.matchAll(/^ {14}- '([^']+)'$/gm)].map((m) => m[1]);
    expect(listed).toEqual([
      'tools/desktop/**',
      '.github/workflows/desktop.yml',
      'package.json',
      'pnpm-lock.yaml',
      'packages/app/vite.config.ts',
      'packages/app/vite-plugin-*.ts',
      'tools/src/ci/desktop-workflow.test.ts',
      'tools/src/perf/memory*.ts',
    ]);
  });
});
