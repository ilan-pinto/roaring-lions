// GH-2546 cut 3: a pull request that changes only docs, factory or CI tooling, or other workflows skips the steps of the slow
// gates (since round 2: gates-meshes, gates-playtest and gates-core's audio part read this filter; gates-heldout, gates-core's sim
// part and memory read finer ones, tools/src/ci/scoped-paths.test.ts), and each job still reports success under its own name,
// because `gates` and `memory` are required checks. The decision is ci.yml's `changes` job's `runtime` output:
//
//   runtime = (a changed file is in the `filter` step's `runtime` list)        -- safe-set files a skipped gate does read
//          OR (a changed file is outside every glob of the `unsafe` step)      -- predicate-quantifier: every, all negated
//
// so a path nobody listed RUNS. These pins read both lists and the output expression straight out of ci.yml and classify LITERAL
// paths, as tools/src/ci/determinism-paths.test.ts does for the `sim` list.
//
// The matcher is node's `path.posix.matchesGlob` (minimatch semantics); dorny/paths-filter uses picomatch with `dot: true` and, for a
// pattern with a leading `!`, the inverse of the pattern. The two agree on every pattern here: the only dot segments (`.github`,
// `.claude`) are named literally, never under a wildcard.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

/** The text of one top-level job of ci.yml. */
function job(id: string): string {
  const at = ci.indexOf(`\n  ${id}:\n`);
  if (at < 0) return '';
  const next = ci.slice(at + 1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return ci.slice(at, next < 0 ? undefined : at + 1 + next);
}

/** The step of the `changes` job whose `- id:` is `id`, up to the next step. */
function step(id: string): string {
  const text = job('changes');
  const at = text.indexOf(`\n      - id: ${id}\n`);
  if (at < 0) return '';
  const next = text.slice(at + 1).search(/\n {6}(- |# )/);
  return text.slice(at, next < 0 ? undefined : at + 1 + next);
}

/** The `runtime:` filter's globs in one step, in order. Empty if not found. */
function runtimeGlobs(stepText: string): string[] {
  const lines = stepText.split('\n');
  const head = lines.findIndex((l) => l.trim() === 'runtime:');
  if (head < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(head + 1)) {
    const m = /^\s+- '([^']+)'$/.exec(l);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

const reads = runtimeGlobs(step('filter'));
const safe = runtimeGlobs(step('unsafe'));
const matches = (path: string, glob: string) => (glob.startsWith('!') ? !posix.matchesGlob(path, glob.slice(1)) : posix.matchesGlob(path, glob));
/** dorny's `some` over the `filter` step, and its `every` over the `unsafe` step, then the output's OR. */
const runtime = (files: readonly string[]) =>
  files.some((f) => reads.some((g) => matches(f, g))) || files.some((f) => safe.every((g) => matches(f, g)));

describe('the runtime filter (ci.yml `changes`) is found and is not vacuous', () => {
  it('reads both lists, and the second is an all-negated `every` filter', () => {
    expect(reads.length).toBeGreaterThanOrEqual(3);
    expect(safe.length).toBeGreaterThanOrEqual(5);
    expect(safe.every((g) => g.startsWith('!'))).toBe(true);
    expect(step('unsafe')).toMatch(/\n {10}predicate-quantifier: every\n/);
    // the first step keeps dorny's default (`some`): the `sim` list depends on it
    expect(step('filter')).not.toContain('predicate-quantifier');
  });
  it('re-includes ci.yml itself, so a CI edit runs everything', () => {
    expect(reads).toContain('.github/workflows/ci.yml');
  });
});

// GH-2548 (1): the literal positives above named only app and worker among the packages, so a mutation that put `packages/render/**`
// into the safe set survived. Two pins close that: the safe set is EXACTLY this list (a new safe glob is a deliberate edit here),
// and every tracked top-level entry and every package, swept from git, runs the gates unless it is one of the named skips below.
const RUNTIME_SAFE = ['!docs/**', '!*.md', '!.claude/**', '!.github/**', '!tools/factory/**', '!tools/ci/**', '!tools/src/ci/**'];
const SKIPS = new Set(['.claude', '.github', 'docs', 'CLA.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'README.md', 'SECURITY.md']);
/** The tracked entries directly under `dir` (the root when absent), each with whether it is a directory: one `git ls-tree`. */
const entries = (dir?: string) =>
  execFileSync('git', ['ls-tree', 'HEAD', ...(dir ? [`${dir}/`] : [])], { cwd: new URL('../../..', import.meta.url), encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((l) => ({ isDir: l.split(/\s+/)[1] === 'tree', name: l.slice(l.indexOf('\t') + 1) }));
const tree = (dir?: string) => entries(dir).map((e) => e.name);

describe('the runtime safe set is exactly the named list, and nothing else in the tree skips', () => {
  it('the `unsafe` step\'s runtime globs are exactly these', () => {
    expect(safe).toEqual(RUNTIME_SAFE);
  });
  const topEntries = entries();
  const top = topEntries.map((e) => e.name);
  const packages = tree('packages');
  const toolDirs = tree('tools').filter((t) => !['tools/factory', 'tools/ci', 'tools/src'].includes(t));
  it('the sweep found the tree (not vacuous)', () => {
    expect(top.length).toBeGreaterThan(20);
    expect(packages).toEqual(expect.arrayContaining(['packages/app', 'packages/render', 'packages/sim', 'packages/net', 'packages/economy', 'packages/data']));
    expect(toolDirs.length).toBeGreaterThan(10);
  });
  it('every tracked top-level entry runs the gates, but the named skips', () => {
    expect(topEntries.filter((e) => e.isDir).map((e) => e.name)).toEqual(expect.arrayContaining(['art', 'data', 'docs', 'packages', 'tools']));
    for (const { name, isDir } of topEntries) {
      const path = isDir ? `${name}/x.ts` : name;
      expect(runtime([path]), path).toBe(!SKIPS.has(name));
    }
  });
  it.each([...packages, ...toolDirs])('%s/ runs the gates', (dir) => {
    expect(runtime([`${dir}/x.ts`])).toBe(true);
    expect(runtime([`${dir}/src/deep/y.json`])).toBe(true);
  });
});

describe('a file the slow gates read RUNS them', () => {
  it.each([
    'packages/app/src/ui/x.ts',
    'packages/worker/src/index.ts',
    'packages/app/package.json',
    'packages/app/README.md',
    'data/units/a.json',
    'data/release-notes/next.json',
    'art/meshes/units/mbt_lavi.glb',
    'assets/audio/ui/click.ogg',
    'tools/src/backtest/playtest.ts',
    'tools/src/tel_marum_heldout.test.ts',
    'tools/src/perf/memory-budgets.ts',
    'tools/validate_mesh_assets.py',
    'tools/validate_balance.py',
    'tools/package.json',
    'docs/campaign/special_units/e5/unit.json',
    'docs/campaign/staged_maps/x/map.json',
    'docs/ASSET_PROVENANCE.md',
    '.github/workflows/ci.yml',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'patches/three@0.186.1.patch',
    'vitest.config.ts',
    'vitest.setup.ts',
    'tsconfig.json',
    'tsconfig.base.json',
    'eslint.config.mjs',
    'wrangler.jsonc',
    'LICENSE',
    'a-new-top-level-dir/x.ts',
  ])('%s', (path) => {
    expect(runtime([path])).toBe(true);
  });
});

describe('a file no slow gate reads skips them', () => {
  it.each([
    'docs/agent-notes/x.md',
    'docs/campaign/storyline.md',
    'docs/superpowers/specs/x.md',
    'CLAUDE.md',
    'README.md',
    '.claude/agents/backend-engineer.md',
    '.claude/skills/x/SKILL.md',
    '.github/workflows/desktop.yml',
    '.github/workflows/factory-gatekeeper.yml',
    '.github/pull_request_template.md',
    'tools/factory/queue.mjs',
    'tools/factory/gate-matrix.json',
    'tools/ci/dev-nightly.mjs',
    'tools/src/ci/runtime-paths.test.ts',
  ])('%s', (path) => {
    expect(runtime([path])).toBe(false);
  });
});

describe('whole pull requests', () => {
  it('a docs-and-factory PR skips', () => {
    expect(runtime(['docs/agent-notes/sim-and-orders.md', 'CLAUDE.md', 'tools/factory/verify.mjs', '.github/workflows/factory-labels.yml'])).toBe(false);
  });
  it('the same PR plus one file under packages/ runs everything', () => {
    expect(runtime(['docs/agent-notes/sim-and-orders.md', 'CLAUDE.md', 'tools/factory/verify.mjs', 'packages/sim/src/tuning.ts'])).toBe(true);
  });
  it('a CI-tooling PR that also edits ci.yml runs everything', () => {
    expect(runtime(['tools/ci/gates-aggregate.mjs', 'tools/src/ci/gates-aggregate.test.ts', '.github/workflows/ci.yml'])).toBe(true);
  });
  it('an empty file list skips (nothing changed that anything reads)', () => {
    expect(runtime([])).toBe(false);
  });
});

describe('every path that runs the cross-platform replay also runs the slow gates', () => {
  // The determinism `sim` list's own positives (tools/src/ci/determinism-paths.test.ts): a sim or data change must never skip a gate.
  it.each([
    'packages/sim/src/x.ts',
    'packages/sim/src/determinism.test.ts',
    'data/structures.json',
    'packages/data/src/y.ts',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'patches/x.patch',
    'vitest.config.ts',
    'tsconfig.base.json',
    '.github/workflows/ci.yml',
  ])('%s', (path) => {
    expect(runtime([path])).toBe(true);
  });
});

// The job output, as GitHub evaluates it: `!=` on strings, and `a && 'true' || 'false'`. An output is '' when its step was skipped
// (every push and dispatch) or failed.
const outputExpr = /\n {6}runtime: \$\{\{ (.+) \}\}\n/.exec(job('changes'))?.[1];
function output(filterRuntime: string, unsafeRuntime: string): string {
  if (!outputExpr) throw new Error('no runtime output');
  const js = outputExpr
    .replace(/steps\.filter\.outputs\.runtime/g, JSON.stringify(filterRuntime))
    .replace(/steps\.unsafe\.outputs\.runtime/g, JSON.stringify(unsafeRuntime))
    .replace(/ != /g, ' !== ');
  return String(new Function(`return (${js});`)());
}

describe('the `runtime` output fails toward running', () => {
  it('is "false" only when both filters say exactly "false"', () => {
    expect(output('false', 'false')).toBe('false');
    expect(output('true', 'false')).toBe('true');
    expect(output('false', 'true')).toBe('true');
  });
  it('is "true" when a step was skipped or failed (an empty output)', () => {
    expect(output('', '')).toBe('true');
    expect(output('false', '')).toBe('true');
    expect(output('', 'false')).toBe('true');
  });
});

// GH-2546 round 2: gates-meshes and gates-playtest still read `runtime`; gates-heldout and memory read finer filters of their own
// (tools/src/ci/scoped-paths.test.ts), and gates-audio and gates-sim are parts of gates-core (its audio part reads `runtime`,
// its sim part `simgates`). All four jobs keep the shape pinned here: they always run, and skip steps, never themselves.
const SLOW = {
  'gates-heldout': { output: 'heldout', jobIf: '${{ !cancelled() && github.event.pull_request.draft != true }}' },
  'gates-meshes': { output: 'runtime', jobIf: '${{ !cancelled() && github.event.pull_request.draft != true }}' },
  'gates-playtest': { output: 'runtime', jobIf: '${{ !cancelled() && github.event.pull_request.draft != true }}' },
  // GH-3430: `memory` judges what `memory-parts` read, and like `gates` it must not be left `skipped` by a cancelled run.
  memory: { output: 'memory', jobIf: "${{ !cancelled() || github.event_name == 'pull_request' || github.ref != 'refs/heads/dev' }}", needs: '[changes, memory-parts]' },
} as const;
const runSlowFor = (output: string) => `github.event_name != 'pull_request' || needs.changes.outputs.${output} != 'false'`;

/** The job's steps, each as its own text, split at the 6-space `- `. */
function steps(text: string): string[] {
  const body = text.slice(text.indexOf('\n    steps:\n') + '\n    steps:\n'.length);
  return body.split(/\n(?= {6}- )/).filter((s) => s.startsWith('      - '));
}

describe.each(Object.keys(SLOW) as (keyof typeof SLOW)[])('`%s` skips its steps, never itself', (id) => {
  const text = job(id);
  const { output, jobIf } = SLOW[id];
  const needs = 'needs' in SLOW[id] ? (SLOW[id] as { needs: string }).needs : 'changes';
  it('needs `changes`, runs unless the run was cancelled (or, for a slice, the PR is a draft), and reads its output one way', () => {
    expect(text).not.toBe('');
    expect(text).toContain(`\n    needs: ${needs}\n`);
    expect(text).toContain(`\n    if: ${jobIf}\n`);
    const runSlow = /\n {6}RUN_SLOW: \$\{\{ (.+) \}\}\n/.exec(text)?.[1] ?? '';
    // memory also folds in the draft check (it is a required check, so it runs on a draft and skips its steps)
    expect(runSlow === runSlowFor(output) || runSlow === `github.event.pull_request.draft != true && (${runSlowFor(output)})`, runSlow).toBe(true);
  });
  it('its first step always runs and says why; every other step is gated on RUN_SLOW', () => {
    const all = steps(text);
    expect(all.length).toBeGreaterThanOrEqual(5);
    expect(all[0]).toContain('- name: Is this job needed?');
    expect(all[0]).not.toMatch(/\n {8}if:/);
    for (const s of all.slice(1)) {
      const cond = /(?:^ {6}- |\n {8})if: (.+)/.exec(s)?.[1] ?? '';
      expect(cond, s.split('\n')[0]).toContain("env.RUN_SLOW == 'true'");
    }
  });
});

describe('RUN_SLOW', () => {
  const RUN_SLOW = runSlowFor('runtime');
  const evaluate = (event: string, out: string) =>
    Boolean(new Function('github', 'needs', `return (${RUN_SLOW.replace(/ != /g, ' !== ')});`)({ event_name: event }, { changes: { outputs: { runtime: out } } }));
  it('is false only on a pull request whose filter said "false"', () => {
    expect(evaluate('pull_request', 'false')).toBe(false);
    expect(evaluate('pull_request', 'true')).toBe(true);
    expect(evaluate('pull_request', '')).toBe(true);
    expect(evaluate('push', 'false')).toBe(true);
    expect(evaluate('workflow_dispatch', '')).toBe(true);
  });
});

describe('what the filter does not touch', () => {
  it.each(['gates-test', 'visual-scenes', 'visual-engines', 'visual-routes', 'determinism', 'gates', 'visual'])('`%s` never reads it', (id) => {
    const text = job(id);
    expect(text).not.toBe('');
    expect(text).not.toContain('RUN_SLOW');
    expect(text).not.toContain('outputs.runtime');
  });
  it("gates-core's static part (what was gates-static) is gated on nothing: every step before the audio part runs", () => {
    const core = job('gates-core');
    const head = core.slice(0, core.indexOf('# ---- audio part'));
    const all = steps(head);
    expect(all.length).toBeGreaterThanOrEqual(15);
    const gated = all.filter((s) => /(?:^ {6}- |\n {8})if: /.test(s));
    expect(gated).toEqual([]);
    expect(head).toContain('run: pnpm lint');
    expect(head).toContain('run: pnpm typecheck');
  });
  // The twin check's GH-1939 fallback may check out the PR head, which must not change what the audio and sim parts test,
  // so nothing but ONE named step may follow it: the epoch-history check (GH-2278), which reads the merge-base the twin
  // check has just fetched. Under the fallback that step reads the PR head against merge-base(base, PR head), the same
  // "what did this PR change" the twin check itself diffs, so its verdict on an append-only history does not move.
  it("gates-core's twin check is last but for the epoch-history check, on a pull request, unless cancelled (its fallback may check out the PR head)", () => {
    const all = steps(job('gates-core'));
    const at = all.findIndex((s) => s.includes('- name: Twin check (same-PR rule)'));
    expect(at).toBeGreaterThan(0);
    const twin = all[at];
    expect(twin).toContain("\n        if: ${{ !cancelled() && github.event_name == 'pull_request' }}\n");
    expect(all.filter((s) => s.includes('twin-check.ts')).length).toBe(1);
    const after = all.slice(at + 1).map((s) => /- name: ([^\n]*)/.exec(s)?.[1] ?? s);
    expect(after).toEqual(['Epoch history (append-only)']);
    const epoch = all[at + 1];
    // GH-2570: it runs the base's copy of the checker, written out beside the original (epoch-history-check.test.ts runs the step).
    expect(epoch).toContain('\n          pnpm --filter @lions/tools exec tsx src/ci/.epoch-history-check.run.ts --base="$base"\n');
    expect(epoch).not.toMatch(/\n {8}if: /);
  });
  it('the required aggregate `gates` still needs every slow slice by name', () => {
    const needs = /\n {4}needs: \[([^\]]*)\]\n/.exec(job('gates'))?.[1].split(',').map((s) => s.trim()) ?? [];
    for (const id of ['gates-core', 'gates-heldout', 'gates-meshes', 'gates-playtest']) expect(needs).toContain(id);
  });
});
