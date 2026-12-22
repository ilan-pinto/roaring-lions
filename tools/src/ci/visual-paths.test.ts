// GH-2546 round 3 (the lead, 16 Dec, replacing his standing rule of `visual` on every PR): the three `visual` slices
// (visual-scenes, visual-engines, visual-routes) run on a pull request only when it changes something that can change a frame.
//   - ci.yml's `changes` job has a `visual` output, `(reads list) OR (a file outside the safe set)`, compared `!= 'false'`, so a
//     path nobody classified runs the slices, and an empty output (a failed or skipped `changes`) runs them;
//   - each slice is skipped at the job level when a pull request's output is exactly 'false' (and on a draft, as before);
//   - the required `visual` aggregate still runs and reports: `--frame=false` is green when every slice skipped or succeeded
//     (tools/ci/visual-aggregate.mjs's decideNoFrame); a draft stays red;
//   - a push (main, dev) and the nightly's dispatch run the full set.
// The reads list is held against what the slices' commands import (the static closure, tools/src/ci/import-closure.ts), so a
// capture tool that starts importing a file the filter calls safe turns this red.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SLICES, decideNoFrame, frameFlag } from '../../ci/visual-aggregate.mjs';
import { changesStep, evaluate, filterGlobs, job, scopeRuns } from './ci-yml';
import { importClosure } from './import-closure';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../ci/visual-aggregate.mjs', import.meta.url));

describe('the `visual` filter: what can change a frame runs the slices', () => {
  it('is found in both steps, its safe set all negated, its reads list holding the lead\'s frame paths', () => {
    const reads = filterGlobs(changesStep('filter'), 'visual');
    const safe = filterGlobs(changesStep('unsafe'), 'visual');
    expect(safe.length).toBeGreaterThanOrEqual(4);
    expect(safe.every((g) => g.startsWith('!'))).toBe(true);
    for (const g of [
      'packages/render/**',
      'packages/app/**',
      'packages/sim/**',
      'art/**',
      'assets/**',
      'pnpm-lock.yaml',
      'package.json',
      'packages/*/package.json',
      '.github/workflows/ci.yml',
      'tools/ci/**',
      'tools/golden-baselines/**',
      'tools/src/perf/**',
      'tools/src/golden-diff/**',
      'tools/src/ui-review/**',
    ])
      expect(reads, g).toContain(g);
  });
  it.each([
    'packages/render/src/three/ThreeRenderer.ts',
    'packages/render/src/three/terrain/mesh.ts',
    'packages/app/src/ui/hud.ts',
    'packages/app/vite.config.ts',
    'packages/app/index.html',
    'packages/sim/src/tuning.ts',
    'data/palette.json',
    'data/maps/tel_marum.json',
    'data/vfx/shell_impact.json',
    'art/meshes/units/mbt_lavi.glb',
    'assets/fonts/x.woff2',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'patches/three@0.186.1.patch',
    'package.json',
    'packages/worker/package.json',
    'tools/package.json',
    'tsconfig.base.json',
    '.github/workflows/ci.yml',
    'tools/ci/visual-shards.json',
    'tools/ci/visual-aggregate.mjs',
    'tools/golden-baselines/swiftshader-1280x720/manifest.json',
    'tools/src/perf/unit-footprints.ts',
    'tools/src/golden-diff/baseline.ts',
    'tools/src/ui-review/routes-check.ts',
    'tools/src/ci/three-baseline-gate.ts',
    'tools/src/net/two-engine.ts',
    // not on the lead's list, and not safe: the app imports them, so they run (fail closed)
    'packages/net/src/protocol.ts',
    'packages/economy/src/wallet.ts',
    'packages/data/src/index.ts',
    'a-new-top-level-dir/x.ts',
    'packages/a-new-package/src/x.ts',
    'vitest.config.ts',
    'eslint.config.mjs',
    // the lead's list names whole packages, so a README inside one runs them too
    'packages/render/README.md',
  ])('runs for %s', (path) => {
    expect(scopeRuns('visual', [path])).toBe(true);
  });
  it.each([
    'docs/agent-notes/renderer.md',
    'docs/campaign/storyline.md',
    'CLAUDE.md',
    '.claude/skills/x/SKILL.md',
    '.github/workflows/desktop.yml',
    '.github/workflows/visual-baseline-bless.yml',
    '.github/pull_request_template.md',
    'tools/factory/queue.mjs',
    'tools/src/ci/runtime-paths.test.ts',
    'tools/src/backtest/playtest.ts',
    'tools/src/balance/cli.ts',
    'tools/validate_balance.py',
    'tools/units/rig.py',
    'packages/worker/src/index.ts',
    'packages/worker/migrations-accounts/0001.sql',
  ])('skips for %s', (path) => {
    expect(scopeRuns('visual', [path])).toBe(false);
  });
  it('a whole PR runs them when any one file does', () => {
    expect(scopeRuns('visual', ['packages/worker/src/index.ts', 'docs/x.md', 'tools/factory/x.mjs'])).toBe(false);
    expect(scopeRuns('visual', ['packages/worker/src/index.ts', 'data/palette.json'])).toBe(true);
  });
});

// GH-2548 (11): the release-notes DRAFTS skip `visual`. The lead's `data/**` moved out of the reads list into the `unsafe` step,
// whose safe set names only data/release-notes/next.json and next.d/**: the app's What's new panel globs `v*.json` alone
// (packages/app/src/ui/whats-new-notes.ts), so a draft never reaches a frame, while a shipped v<X.Y.Z>.json, every other
// data/ file and any new data/ directory still run the slices.
describe('the release-notes drafts skip the slices, and nothing a frame reads does', () => {
  it.each(['data/release-notes/next.json', 'data/release-notes/next.d/GH-2548.json'])('skips for %s', (path) => {
    expect(scopeRuns('visual', [path])).toBe(false);
  });
  it.each([
    'data/release-notes/v0.138.0.json',
    'data/release-notes/next.d.json',
    'data/release-notes/README.md',
    'data/release-notes/x.json',
    'data/units/mbt_lavi.json',
    'data/locales/he/missions.json',
    'data/a-new-dir/x.json',
  ])('runs for %s', (path) => {
    expect(scopeRuns('visual', [path])).toBe(true);
  });
  it('a release-notes PR that also touches a unit runs them', () => {
    expect(scopeRuns('visual', ['data/release-notes/next.json', 'data/release-notes/next.d/GH-1.json'])).toBe(false);
    expect(scopeRuns('visual', ['data/release-notes/next.json', 'data/units/mbt_lavi.json'])).toBe(true);
  });
  it('the app loads only shipped notes: its one glob is `v*.json`, and no frame source names a draft', () => {
    const notes = readFileSync(new URL('../../../packages/app/src/ui/whats-new-notes.ts', import.meta.url), 'utf8');
    expect([...notes.matchAll(/import\.meta\.glob\(\s*'([^']+)'/g)].map((m) => m[1])).toEqual(['../../../../data/release-notes/v*.json']);
    // every tracked source the slices could bundle or run: the four app-side packages and the capture tools
    const sources = execFileSync('git', ['ls-files', '--', 'packages/app', 'packages/render', 'packages/sim', 'packages/data', 'packages/net', 'packages/economy',
      'tools/src/ui-review', 'tools/src/golden-diff', 'tools/src/perf', 'tools/src/ci/three-baseline-gate.ts', 'tools/src/net/two-engine.ts'],
    { cwd: new URL('../../..', import.meta.url), encoding: 'utf8' }).split('\n').filter((f) => /\.(ts|mts|mjs|js|html)$/.test(f) && !/\.test\.ts$/.test(f));
    expect(sources.length).toBeGreaterThan(200);
    const text = (f: string) => readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8');
    // a draft named in code (comments aside), outright or by a piece a path could be built from (`RELEASE_NOTES_DIR + 'next.json'`)
    const code = (f: string) => text(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(sources.filter((f) => /release-notes\/next|\bnext\.d\b|\bnext\.json\b/.test(code(f)))).toEqual([]);
    // and no glob anywhere in them that a draft would match (`data/**/*.json` would): each pattern resolved from its own file
    const globs = sources.flatMap((f) =>
      [...text(f).matchAll(/import\.meta\.glob(?:<[^>]*>)?\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`)/g)].flatMap((m) =>
        [...m[1].matchAll(/['"`]([^'"`]+)['"`]/g)].map((q) => ({ file: f, glob: posix.join(posix.dirname(f), q[1].replace(/^!/, '')) })),
      ),
    );
    expect(globs.length).toBeGreaterThanOrEqual(5);
    expect(globs).toContainEqual({ file: 'packages/app/src/ui/whats-new-notes.ts', glob: 'data/release-notes/v*.json' });
    const drafts = ['data/release-notes/next.json', 'data/release-notes/next.d/GH-2548.json'];
    expect(globs.filter(({ glob }) => drafts.some((d) => posix.matchesGlob(d, glob)))).toEqual([]);
  });
});

describe('the closure of what the slices run, runs the slices', () => {
  // golden-baseline -> tools/src/ci/three-baseline-gate.ts; net:engines -> tools/src/net/two-engine.ts; ui:routes ->
  // tools/src/ui-review/routes-check.ts; each boots the app through vite (its config and its entry); the scene shards call
  // tools/ci/visual-aggregate.mjs for their group and record.
  const ENTRIES = [
    'tools/src/ci/three-baseline-gate.ts',
    'tools/src/net/two-engine.ts',
    'tools/src/ui-review/routes-check.ts',
    'packages/app/vite.config.ts',
    'packages/app/src/main.ts',
    'tools/ci/visual-aggregate.mjs',
  ];
  const { files, unresolved } = importClosure(ENTRIES);
  it('is whole (a stylesheet is vite\'s to resolve, and sits under packages/app), and reaches the render, net and economy packages', () => {
    expect(unresolved.filter((u) => !/ -> \.{1,2}\/[^ ]+\.css$/.test(u))).toEqual([]);
    for (const u of unresolved) expect(scopeRuns('visual', [u.slice(0, u.indexOf(' -> '))]), u).toBe(true);
    expect(files.length).toBeGreaterThan(200);
    for (const dir of ['packages/render/', 'packages/net/', 'packages/economy/', 'tools/src/golden-diff/']) expect(files.some((f) => f.startsWith(dir)), dir).toBe(true);
  });
  it('every file in it runs the slices', () => {
    expect(files.filter((f) => !scopeRuns('visual', [f]))).toEqual([]);
  });
});

describe('the wiring, evaluated', () => {
  const outputExpr = /\n {6}visual: \$\{\{ (.+) \}\}\n/.exec(job('changes'))?.[1] ?? '';
  const out = (filter: string, unsafe: string) =>
    String(evaluate(outputExpr, { steps: { filter: { outputs: { visual: filter } }, unsafe: { outputs: { visual: unsafe } } } }));
  it('the output is "false" only when both steps say exactly "false"', () => {
    expect(outputExpr).not.toBe('');
    expect(out('false', 'false')).toBe('false');
    expect(out('true', 'false')).toBe('true');
    expect(out('false', 'true')).toBe('true');
    expect(out('', '')).toBe('true');
    expect(out('false', '')).toBe('true');
  });

  const ctx = (event: string, visual: string, draft?: boolean) => ({
    github: { event_name: event, ref: event === 'pull_request' ? 'refs/pull/7/merge' : 'refs/heads/dev', event: event === 'pull_request' ? { pull_request: { number: 7, draft: draft ?? false } } : {} },
    needs: { changes: { outputs: { visual } } },
  });
  it.each(SLICES)('%s needs `changes`, and is skipped only on a draft or a PR whose output is exactly "false"', (id) => {
    const text = job(id);
    expect(text).toContain('\n    needs: changes\n');
    const cond = (/\n {4}if: \$\{\{ (.+) \}\}\n/.exec(text)?.[1] ?? '');
    expect(cond).toContain("needs.changes.outputs.visual != 'false'");
    expect(evaluate(cond, ctx('pull_request', 'false'))).toBe(false);
    expect(evaluate(cond, ctx('pull_request', 'true'))).toBe(true);
    expect(evaluate(cond, ctx('pull_request', ''))).toBe(true);
    expect(evaluate(cond, ctx('pull_request', 'true', true))).toBe(false);
    // the nightly (a dispatch on dev) and every push run the full set, whatever the (empty) output says
    expect(evaluate(cond, ctx('workflow_dispatch', ''))).toBe(true);
    expect(evaluate(cond, ctx('push', ''))).toBe(true);
    expect(evaluate(cond, ctx('push', 'false'))).toBe(true);
    // a cancelled run stops them, as before
    expect(evaluate(cond, ctx('pull_request', 'true'), true)).toBe(false);
  });
  it('`visual` passes --frame from the same output: false only on a PR whose output is exactly "false"', () => {
    const v = job('visual');
    expect(v).toMatch(/\n {4}needs: \[changes, /);
    const expr = /--frame=\$\{\{ (.+?) \}\}/.exec(v)?.[1] ?? '';
    expect(expr).not.toBe('');
    expect(evaluate(expr, ctx('pull_request', 'false'))).toBe(false);
    expect(evaluate(expr, ctx('pull_request', 'true'))).toBe(true);
    expect(evaluate(expr, ctx('pull_request', ''))).toBe(true);
    expect(evaluate(expr, ctx('push', 'false'))).toBe(true);
    expect(evaluate(expr, ctx('workflow_dispatch', ''))).toBe(true);
  });
  it('the report-only visual jobs do not read the filter (they keep their own triggers)', () => {
    for (const id of ['visual-shots', 'visual-backends', 'visual-parity']) {
      expect(job(id), id).not.toBe('');
      expect(job(id), id).not.toContain('outputs.visual');
    }
  });
});

describe('the aggregate', () => {
  const SKIPPED = Object.fromEntries(SLICES.map((id) => [id, { result: 'skipped' }]));
  it('decideNoFrame: green when every slice skipped or succeeded; red on a failure, a cancel or a missing slice', () => {
    expect(decideNoFrame({ needs: SKIPPED })).toMatchObject({ ok: true, problems: [] });
    expect(decideNoFrame({ needs: { ...SKIPPED, 'visual-routes': { result: 'success' } } }).ok).toBe(true);
    expect(decideNoFrame({ needs: { ...SKIPPED, 'visual-routes': { result: 'failure' } } }).problems).toEqual([
      'visual-routes: failure (skipped or success expected when no frame path changed)',
    ]);
    expect(decideNoFrame({ needs: { ...SKIPPED, 'visual-engines': { result: 'cancelled' } } }).ok).toBe(false);
    const rest: Record<string, { result: string }> = { ...SKIPPED };
    delete rest['visual-scenes'];
    expect(decideNoFrame({ needs: rest }).ok).toBe(false);
  });
  it('frameFlag: false only for exactly `false`; absent or `true` is true; anything else is a usage error', () => {
    expect(frameFlag(['check', '--frame=false'])).toBe(false);
    expect(frameFlag(['check', '--frame=true'])).toBe(true);
    expect(frameFlag(['check'])).toBe(true);
    expect(frameFlag(['check', '--frame='])).toBeNull();
    expect(frameFlag(['check', '--frame=FALSE'])).toBeNull();
  });
  it('the CLI: all-skipped with no records is green only with --frame=false, never on a draft; a bad flag exits 2', () => {
    const run = (needs: object, ...extra: string[]) =>
      spawnSync('node', [SCRIPT, 'check', '--records-dir=/nonexistent-visual-records', ...extra], { env: { ...process.env, NEEDS_JSON: JSON.stringify(needs) }, encoding: 'utf8' });
    expect(run(SKIPPED, '--frame=false').status).toBe(0);
    expect(run(SKIPPED, '--frame=false').stdout).toContain('changes nothing that can change a frame');
    expect(run(SKIPPED).status).toBe(1);
    expect(run(SKIPPED, '--frame=true').status).toBe(1);
    expect(run(SKIPPED, '--frame=false', '--draft=true').status).toBe(1);
    expect(run({ ...SKIPPED, 'visual-scenes': { result: 'failure' } }, '--frame=false').status).toBe(1);
    expect(run(SKIPPED, '--frame=no').status).toBe(2);
  });
});
