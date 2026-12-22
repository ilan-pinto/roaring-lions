// ci.yml's `changes` job decides whether a pull request runs the macOS and
// Windows determinism legs (lead, 17 Nov 2026: the macOS runners are the
// bottleneck). These pins read the filter straight out of ci.yml, so the
// globs tested are the globs CI runs, and the paths are LITERALS: a path the
// sim reads that the filter misses would let a PR skip the cross-platform
// replay it needed.
//
// The matcher is node's `path.posix.matchesGlob` (minimatch semantics);
// dorny/paths-filter uses picomatch with `dot: true`. The two agree on every
// pattern in the list, none of which puts a wildcard over a dot segment.
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, job } from './ci-yml';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

/** The `sim:` filter's globs, in order. Empty if the block is not found. */
function simGlobs(text: string): string[] {
  const lines = text.split('\n');
  const job = lines.findIndex((l) => l === '  changes:');
  if (job < 0) return [];
  const head = lines.findIndex((l, i) => i > job && l.trim() === 'sim:');
  if (head < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(head + 1)) {
    const m = /^\s+- '([^']+)'$/.exec(l);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

const globs = simGlobs(ci);
const counts = (path: string) => globs.some((g) => posix.matchesGlob(path, g));

describe('the determinism path filter (ci.yml `changes`)', () => {
  it('is found, and is not vacuous', () => {
    expect(globs.length).toBeGreaterThanOrEqual(10);
    expect(globs).toContain('.github/workflows/ci.yml');
  });

  it.each([
    'packages/sim/src/x.ts',
    'packages/sim/src/tuning.ts',
    'packages/sim/src/determinism.test.ts',
    'packages/sim/src/snapshot-witness.test.ts',
    'packages/sim/src/snapshot-witness-runtime.test.ts',
    'packages/sim/package.json',
    'data/units/a.json',
    'data/structures.json',
    'data/formations/attack.json',
    'packages/data/src/y.ts',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'patches/three@0.186.1.patch',
    'vitest.config.ts',
    'vitest.setup.ts',
    'tsconfig.base.json',
    '.github/workflows/ci.yml',
  ])('runs every leg for %s', (path) => {
    expect(counts(path)).toBe(true);
  });

  it.each([
    'packages/worker/src/z.ts',
    'docs/a.md',
    'packages/app/src/ui/b.ts',
    'packages/render/src/three/x.ts',
    'packages/net/src/x.ts',
    'tools/src/ci/x.ts',
    'packages/app/package.json',
    'packages/simulator/x.ts',
    '.github/workflows/visual-baseline.yml',
    'CLAUDE.md',
  ])('runs Linux only for %s', (path) => {
    expect(counts(path)).toBe(false);
  });
});

describe('the determinism job reads the filter one way', () => {
  // runs-on picks the runner and RUN_LEG gates the steps. If the two
  // conditions drift apart, a macOS leg can run the replay on Linux and report
  // it as macOS, or queue a macOS runner to do nothing.
  const runsOn = /^ {4}runs-on: \$\{\{ \((.+)\) && matrix\.os \|\| 'ubuntu-latest' \}\}$/m.exec(ci)?.[1];
  const runLeg = /^ {6}RUN_LEG: \$\{\{ (.+) \}\}$/m.exec(ci)?.[1];

  it('uses the same condition for the runner and the steps', () => {
    expect(runsOn).toBeDefined();
    expect(runLeg).toBe(runsOn);
  });

  it('runs all three off a pull request, Linux always, and fails safe on an empty filter; a draft runs none (GH-2546 round 2)', () => {
    expect(runLeg).toBe(
      "github.event.pull_request.draft != true && (github.event_name != 'pull_request' || matrix.os == 'ubuntu-latest' || needs.changes.result != 'success' || needs.changes.outputs.sim != 'false')",
    );
  });
});

// GH-2548 (2): a `changes` job that fails must not skip the legs. Before, the job had no `if`, so a failed `needs` skipped all three
// (a skipped required check reads as passing); and `sim` comes from ONE step, so a run that failed after the filter step could
// still say 'false' and send macOS and Windows home. Evaluated, not spelled.
describe('the determinism legs after a `changes` job that did not succeed', () => {
  const jobIf = /\n {4}if: (.+)\n/.exec(job('determinism'))?.[1] ?? '';
  const runLeg = /^ {6}RUN_LEG: \$\{\{ (.+) \}\}$/m.exec(ci)?.[1] ?? '';
  const ctx = (result: string, sim: string | undefined, os: string) => ({
    github: { event_name: 'pull_request', event: { pull_request: { number: 7, draft: false } } },
    needs: { changes: { result, outputs: sim === undefined ? {} : { sim } } },
    matrix: { os },
  });
  it('the job runs unless the run was cancelled, so a failed `needs` cannot skip it', () => {
    expect(jobIf).toBe('${{ !cancelled() }}');
    const cond = jobIf.replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
    expect(evaluate(cond, ctx('failure', undefined, 'macos-latest'))).toBe(true);
    expect(evaluate(cond, ctx('failure', undefined, 'macos-latest'), true)).toBe(false);
  });
  it.each(['ubuntu-latest', 'macos-latest', 'windows-latest'])('%s runs its replay when `changes` failed, whatever `sim` says', (os) => {
    for (const sim of ['false', '', undefined]) expect(evaluate(runLeg, ctx('failure', sim, os)), String(sim)).toBe(true);
    // and only a successful `changes` that said exactly 'false' sends a macOS or Windows leg home
    expect(evaluate(runLeg, ctx('success', 'false', os))).toBe(os === 'ubuntu-latest');
  });
});
