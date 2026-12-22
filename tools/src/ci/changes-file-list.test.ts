// GH-2548 (3, 7 and 12): the file list ci.yml's `changes` job classifies, and the two ways it could be short.
//
// RENAMES (3 and 7). The review of PR 2547 feared a rename out of a run path (or from an unsafe path to a safe one) would show
// only its new name. It does not with the pinned action: on a pull request, dorny/paths-filter v4.0.3 lists the files through the
// API whenever it has a token (its `token` input defaults to the workflow's), and its getChangedFilesFromApi turns a `renamed` row
// into TWO files, the new name as added and `previous_filename` as deleted (src/main.ts, at commit ceb8a2b8, lines 226-239). So
// the old path is classified like any other changed file. What keeps that true is the pin: the same commit in both steps, and no
// `token` or `base` input, which would switch it to its git-diff path. A version bump turns this red, and must re-read that code.
//
// TRUNCATION (12). GitHub's list-files API returns at most 3,000 files. On a pull request whose own count (the payload's
// `changed_files`, which the cap does not touch) is 3,000 or more, both steps skip, so every output reads '' (never 'false')
// and every scoped job runs.
import { describe, expect, it } from 'vitest';
import { changesStep, evaluate, job, scopeRuns, steps } from './ci-yml';

const PATHS_FILTER = 'dorny/paths-filter@ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d # v4.0.3';
const STEPS = ['filter', 'unsafe'] as const;
const strip = (cond: string) => cond.trim().replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');

describe('renames: the pinned action lists a rename under both names, and nothing switches that off', () => {
  it.each(STEPS)('the `%s` step uses the pinned commit, with no `token` or `base` input', (id) => {
    const text = changesStep(id);
    expect(text).toContain(`\n        uses: ${PATHS_FILTER}\n`);
    expect(text).not.toMatch(/\n {10}(token|base|ref):/);
  });
  it('the `changes` job has only those two steps and the log line (no checkout, so nothing else to diff against)', () => {
    const all = steps(job('changes'));
    expect(all.length).toBe(3);
    expect(all.slice(0, 2).every((s) => s.includes(`uses: ${PATHS_FILTER}`))).toBe(true);
    expect(all[2]).toMatch(/^ {6}- id: cut\n/);
    expect(all[2]).not.toMatch(/\buses:/);
  });
  // A rename as v4.0.3 lists it: [new name, old name]. Each moves a file the scope reads to a path the scope calls safe.
  it.each([
    ['runtime', 'packages/render/src/three/x.ts', 'docs/attic/x.ts'],
    ['runtime', 'packages/app/src/ui/hud.ts', 'tools/factory/hud.ts'],
    ['heldout', 'tools/src/backtest/playtest.ts', 'docs/attic/playtest.ts'],
    ['simgates', 'tools/src/balance/cli.ts', 'tools/src/ci/cli.ts'],
    ['memory', 'tools/src/perf/memory.ts', 'docs/attic/memory.ts'],
    ['visual', 'packages/render/src/three/ThreeRenderer.ts', 'tools/src/attic/ThreeRenderer.ts'],
    ['visual', 'data/units/mbt_lavi.json', 'data/release-notes/next.d/mbt_lavi.json'],
  ])('%s: renaming %s to %s runs it', (key, from, to) => {
    expect(scopeRuns(key, [to])).toBe(false); // the new name alone would skip ...
    expect(scopeRuns(key, [to, from])).toBe(true); // ... and the old one, listed too, runs it
  });
});

describe('truncation: 3,000 changed files or more runs everything', () => {
  const ctx = (changed: number | undefined, event = 'pull_request') => ({
    github: { event_name: event, event: { pull_request: changed === undefined ? { number: 7 } : { number: 7, changed_files: changed } } },
  });
  it.each(STEPS)('the `%s` step classifies a list it has whole, and skips one the API may have cut', (id) => {
    const cond = /\n {8}if: (.+)\n/.exec(changesStep(id))?.[1] ?? '';
    expect(cond).toBe("github.event_name == 'pull_request' && github.event.pull_request.changed_files < 3000");
    expect(evaluate(cond, ctx(1))).toBe(true);
    expect(evaluate(cond, ctx(2999))).toBe(true);
    expect(evaluate(cond, ctx(3000))).toBe(false);
    expect(evaluate(cond, ctx(12000))).toBe(false);
    expect(evaluate(cond, ctx(5, 'push'))).toBe(false);
  });
  // GH-2570 (item 3): the `cut` step logs why, on exactly the pull requests the two steps skip, and nowhere else.
  it('the `cut` step runs exactly when the two steps skip on a pull request, and logs the count', () => {
    const text = changesStep('cut');
    const cut = /\n {8}if: (.+)\n/.exec(text)?.[1] ?? '';
    const filter = /\n {8}if: (.+)\n/.exec(changesStep('filter'))?.[1] ?? '';
    for (const n of [0, 1, 2999, 3000, 3001, 12000]) {
      expect(evaluate(cut, ctx(n)), `cut at ${n}`).toBe(n >= 3000);
      expect(evaluate(cut, ctx(n)), `exactly one of cut and filter at ${n}`).toBe(!evaluate(filter, ctx(n)));
    }
    expect(evaluate(cut, ctx(5000, 'push'))).toBe(false);
    expect(text).toContain('\n          CHANGED: ${{ github.event.pull_request.changed_files }}\n');
    expect(text).toMatch(/\n {8}run: echo "::notice title=changes::[^"]*\$\{CHANGED\} files[^"]*every scoped job runs"\n/);
  });
  // With both steps skipped every step output is '' (null to the evaluator, as GitHub reads a missing output).
  const SKIPPED = { steps: { filter: { outputs: {} }, unsafe: { outputs: {} } } };
  it.each(['runtime', 'heldout', 'simgates', 'memory', 'visual', 'sim'])('the `%s` output then reads anything but "false"', (key) => {
    const expr = new RegExp(`\\n {6}${key}: (.+)\\n`).exec(job('changes'))?.[1] ?? '';
    expect(expr).not.toBe('');
    const v = evaluate(strip(expr), SKIPPED);
    expect(v === null ? '' : String(v)).not.toBe('false');
  });
  it('and every job that reads one runs: each gate compares `!= \'false\'`', () => {
    const consumers = [
      ['gates-heldout', 'RUN_SLOW', 'heldout'],
      ['gates-meshes', 'RUN_SLOW', 'runtime'],
      ['gates-playtest', 'RUN_SLOW', 'runtime'],
      ['memory', 'RUN_SLOW', 'memory'],
      ['gates-core', 'RUN_AUDIO', 'runtime'],
      ['gates-core', 'RUN_SIM', 'simgates'],
    ] as const;
    const pr = { github: { event_name: 'pull_request', event: { pull_request: { number: 7, draft: false, changed_files: 4000 } } }, needs: { changes: { result: 'success', outputs: {} } } };
    for (const [id, env, key] of consumers) {
      const expr = new RegExp(`\\n {6}${env}: (.+)\\n`).exec(job(id))?.[1] ?? '';
      expect(expr, `${id} ${env}`).toContain(`needs.changes.outputs.${key} != 'false'`);
      expect(evaluate(strip(expr), pr), `${id} ${env}`).toBe(true);
    }
    for (const id of ['visual-scenes', 'visual-engines', 'visual-routes']) {
      const cond = /\n {4}if: (.+)\n/.exec(job(id))?.[1] ?? '';
      expect(evaluate(strip(cond), pr), id).toBe(true);
    }
    const runLeg = /\n {6}RUN_LEG: (.+)\n/.exec(job('determinism'))?.[1] ?? '';
    for (const os of ['ubuntu-latest', 'macos-latest', 'windows-latest']) expect(evaluate(strip(runLeg), { ...pr, matrix: { os } }), os).toBe(true);
  });
});
