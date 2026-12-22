// GH-2546 round 2, item 2: finer path scoping of the held-out gate, the sim part of gates-core and `memory`. Each is a pair of
// filters in ci.yml's `changes` job, read straight out of the file (tools/src/ci/ci-yml.ts):
//
//   <scope> = (a changed file is in the `filter` step's <scope> list)          -- the files in the safe set the job DOES read
//          OR (a changed file is outside every glob of the `unsafe` step's     -- predicate-quantifier: every, all negated
//              <scope> list)
//
// so a path nobody listed RUNS the job: each safe set names what is safe (docs and the like, plus whole packages and tools/ that
// the job does not import), never what is read. The danger is the other way: a file the job reads that sits in its safe set
// and is missing from its reads list. Three guards, each fails on its own:
//   1. the static import closure of every entry file the job runs (tools/src/ci/import-closure.ts) must run the job, file by
//      file, so a new import from a safe package turns this red until the reads list names it;
//   2. the files the jobs were seen to read at RUN time (traced once, GH-2546 round 2: every fs call of `pnpm balance`,
//      `pnpm snapshot:witness -- --self-check`, `pnpm perf:units` and the held-out vitest file) are pinned as literals;
//   3. literal positives and negatives per scope, so a glob that widens or narrows by accident is seen.
// The job wiring is pinned last: each job reads its OWN output, `!= 'false'`, so an empty output (a skipped or failed `changes`)
// runs it.
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changesStep, evaluate, filterGlobs, job, scopeRuns } from './ci-yml';
import { importClosure } from './import-closure';

/** Each scope: the job and env var that read it, and the entry files of what that job runs. */
const SCOPES = {
  heldout: {
    job: 'gates-heldout',
    env: 'RUN_SLOW',
    // `pnpm exec vitest run tools/src/tel_marum_heldout.test.ts`: the test, and the vitest config and setup it runs under
    entries: ['tools/src/tel_marum_heldout.test.ts', 'vitest.config.ts', 'vitest.setup.ts'],
  },
  simgates: {
    job: 'gates-core',
    env: 'RUN_SIM',
    // tools/package.json: balance -> src/balance/cli.ts, snapshot:witness -> src/net/snapshot-witness.ts, perf:units ->
    // src/perf/three-units.ts; and the six `python tools/validate_balance.py` runs (stdlib only: no import closure)
    entries: ['tools/src/balance/cli.ts', 'tools/src/net/snapshot-witness.ts', 'tools/src/perf/three-units.ts', 'tools/validate_balance.py'],
  },
  memory: {
    job: 'memory',
    env: 'RUN_SLOW',
    // perf:census -> src/perf/backend-curve-gate.ts, perf:memory -> src/perf/memory.ts; both boot the app through vite, whose
    // config and sources are outside the memory safe set (only packages/worker and tools/ are in it beyond the runtime set)
    entries: ['tools/src/perf/backend-curve-gate.ts', 'tools/src/perf/memory.ts', 'packages/app/vite.config.ts'],
  },
} as const;
type Scope = keyof typeof SCOPES;
const KEYS = Object.keys(SCOPES) as Scope[];

describe('the three scoped filters are found, and each is at least the runtime filter', () => {
  const runtimeReads = filterGlobs(changesStep('filter'), 'runtime');
  const runtimeSafe = filterGlobs(changesStep('unsafe'), 'runtime');
  it.each(KEYS)('%s: a reads list and an all-negated safe set, holding the runtime ones', (key) => {
    const reads = filterGlobs(changesStep('filter'), key);
    const safe = filterGlobs(changesStep('unsafe'), key);
    expect(reads.length).toBeGreaterThanOrEqual(runtimeReads.length + 2);
    expect(safe.length).toBeGreaterThanOrEqual(runtimeSafe.length + 2);
    expect(safe.every((g) => g.startsWith('!'))).toBe(true);
    expect(reads.some((g) => g.startsWith('!'))).toBe(false);
    for (const g of runtimeReads) expect(reads, `${key} reads lost ${g}`).toContain(g);
    for (const g of runtimeSafe) expect(safe, `${key} safe set lost ${g}`).toContain(g);
    expect(reads).toContain('.github/workflows/ci.yml');
  });
});

describe('guard 1: every file in the static import closure of what the job runs, runs the job', () => {
  it.each(KEYS)('%s', (key) => {
    const { files } = importClosure(SCOPES[key].entries);
    expect(files.length).toBeGreaterThan(20);
    const missed = files.filter((f) => !scopeRuns(key, [f]));
    expect(missed, `${key}: these files are read by the job but would not run it; add them to the \`${key}\` list of the \`filter\` step`).toEqual([]);
  });
  // GH-2548 (8): memory too, which this once left out; its closure runs through the app's vite config.
  it.each(KEYS)('the %s closure resolves every import (nothing it reads escapes the walk)', (key) => {
    expect(importClosure(SCOPES[key].entries).unresolved, key).toEqual([]);
  });
  it('every entry file exists', () => {
    for (const key of KEYS) for (const e of SCOPES[key].entries) expect(existsSync(new URL(`../../../${e}`, import.meta.url)), e).toBe(true);
  });
  // A vitest file's snapshot is read by vitest, not imported.
  it('the held-out test snapshot, if one is ever written, runs the held-out gate', () => {
    expect(scopeRuns('heldout', ['tools/src/__snapshots__/tel_marum_heldout.test.ts.snap'])).toBe(true);
  });
});

describe('guard 2: the files the jobs were seen to read at run time run them', () => {
  // From the trace (every fs call, all processes): the unit, doctrine and versus data the sims load by path, the workspace's
  // package manifests pnpm reads before it runs anything, and the root configs.
  it.each([
    'data/units/kdf/inf_squad.json',
    'data/units/enemy/sarim_rifles.json',
    'data/units/civilians.json',
    'data/versus/modes/x.json',
    'data/doctrines/picks/x.json',
    'data/maps/tel_marum.json',
    'packages/app/package.json',
    'packages/render/package.json',
    'packages/worker/package.json',
    'packages/economy/package.json',
    'tools/package.json',
    'tools/tsconfig.json',
    'packages/app/tsconfig.json',
    'package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    '.npmrc',
    'tsconfig.base.json',
    'vitest.config.ts',
    'patches/three@0.186.1.patch',
  ])('%s', (path) => {
    for (const key of KEYS) expect(scopeRuns(key, [path]), key).toBe(true);
  });
  it.each(['docs/campaign/special_units/e5/unit.json', 'docs/campaign/special_units/gh709/numbers.md', 'tools/validate_balance.py'])(
    'the sim part runs for %s (validate_balance.py reads the staged units)',
    (path) => {
      expect(scopeRuns('simgates', [path])).toBe(true);
    },
  );
});

describe('guard 3: literal paths', () => {
  // Every scope runs for the sim, the data, the net layer and the root install.
  it.each([
    'packages/sim/src/tuning.ts',
    'packages/data/src/index.ts',
    'packages/net/src/protocol.ts',
    'data/structures.json',
    'pnpm-lock.yaml',
    '.github/workflows/ci.yml',
    'packages/app/src/net/versus-roster.ts',
    'packages/app/src/i18n/en.json',
    'packages/app/src/map-sim.ts',
    'a-new-top-level-dir/x.ts',
    'packages/a-new-package/src/x.ts',
  ])('all three run for %s', (path) => {
    for (const key of KEYS) expect(scopeRuns(key, [path]), key).toBe(true);
  });
  it.each(['packages/worker/src/index.ts', 'docs/agent-notes/x.md', 'tools/factory/queue.mjs', 'tools/src/ci/x.test.ts', 'tools/src/accounts/x.ts', '.github/workflows/desktop.yml'])(
    'none of the three runs for %s',
    (path) => {
      for (const key of KEYS) expect(scopeRuns(key, [path]), key).toBe(false);
    },
  );
  it.each([
    ['packages/render/src/three/ThreeRenderer.ts', { heldout: false, simgates: true, memory: true }],
    ['packages/app/src/ui/hud.ts', { heldout: false, simgates: false, memory: true }],
    ['packages/app/src/main.ts', { heldout: false, simgates: false, memory: true }],
    ['packages/economy/src/index.ts', { heldout: false, simgates: false, memory: true }],
    ['art/meshes/units/mbt_lavi.glb', { heldout: false, simgates: false, memory: true }],
    ['assets/meshes/manifest.json', { heldout: false, simgates: false, memory: true }],
    ['tools/src/backtest/versus-probe.ts', { heldout: true, simgates: true, memory: false }],
    ['tools/src/balance/cli.ts', { heldout: false, simgates: true, memory: false }],
    ['tools/src/net/snapshot-witness.ts', { heldout: false, simgates: true, memory: false }],
    ['tools/src/perf/memory-budgets.ts', { heldout: false, simgates: true, memory: true }],
    ['tools/src/golden-diff/browser.ts', { heldout: false, simgates: false, memory: true }],
    ['tools/src/ui-review/music-off.ts', { heldout: false, simgates: false, memory: true }],
    ['tools/validate_balance.py', { heldout: false, simgates: true, memory: false }],
    ['tools/validate_mesh_assets.py', { heldout: false, simgates: false, memory: false }],
    ['docs/ASSET_PROVENANCE.md', { heldout: true, simgates: true, memory: true }],
  ] as const)('%s', (path, want) => {
    for (const key of KEYS) expect(scopeRuns(key, [path]), key).toBe(want[key]);
  });
  it('a whole PR runs a scope when any one file does; an empty PR runs none', () => {
    expect(scopeRuns('heldout', ['packages/worker/src/index.ts', 'docs/x.md'])).toBe(false);
    expect(scopeRuns('heldout', ['packages/worker/src/index.ts', 'packages/sim/src/x.ts'])).toBe(true);
    for (const key of KEYS) expect(scopeRuns(key, [])).toBe(false);
  });
});

describe('each output fails toward running, and each job reads its own', () => {
  const outputExpr = (key: string) => new RegExp(`\\n {6}${key}: \\$\\{\\{ (.+) \\}\\}\\n`).exec(job('changes'))?.[1] ?? '';
  const out = (key: string, filter: string, unsafe: string) =>
    String(evaluate(outputExpr(key), { steps: { filter: { outputs: { [key]: filter } }, unsafe: { outputs: { [key]: unsafe } } } }));
  it.each(KEYS)('%s: "false" only when both steps say exactly "false"', (key) => {
    expect(outputExpr(key)).not.toBe('');
    expect(out(key, 'false', 'false')).toBe('false');
    expect(out(key, 'true', 'false')).toBe('true');
    expect(out(key, 'false', 'true')).toBe('true');
    expect(out(key, '', '')).toBe('true');
    expect(out(key, 'false', '')).toBe('true');
  });
  it.each(KEYS)('%s: its job gates on its own output, and runs on every push, dispatch and empty output', (key) => {
    const { job: id, env } = SCOPES[key];
    const expr = new RegExp(`\\n {6}${env}: \\$\\{\\{ (.+) \\}\\}\\n`).exec(job(id))?.[1] ?? '';
    expect(expr).toContain(`needs.changes.outputs.${key} != 'false'`);
    const run = (event: string, output: string) =>
      evaluate(expr, { github: { event_name: event, event: event === 'pull_request' ? { pull_request: { draft: false } } : {} }, needs: { changes: { outputs: { [key]: output } } } });
    expect(run('pull_request', 'false')).toBe(false);
    expect(run('pull_request', 'true')).toBe(true);
    expect(run('pull_request', '')).toBe(true);
    expect(run('push', 'false')).toBe(true);
    expect(run('workflow_dispatch', '')).toBe(true);
  });
  it('gates-core gates the sim part on RUN_SIM and the audio part on RUN_AUDIO (the runtime output), nothing else on either', () => {
    const core = job('gates-core');
    const sim = core.slice(core.indexOf('# ---- sim part'), core.indexOf('# ---- twin check'));
    const audio = core.slice(core.indexOf('# ---- audio part'), core.indexOf('# ---- sim part'));
    expect(sim.length).toBeGreaterThan(200);
    expect(audio.length).toBeGreaterThan(200);
    const conds = (text: string) => [...text.matchAll(/(?:^|\n) {6}- if: (.+)|\n {8}if: (.+)/g)].map((m) => m[1] ?? m[2]);
    expect(conds(sim).length).toBeGreaterThanOrEqual(9);
    for (const c of conds(sim)) expect(c).toBe("${{ !cancelled() && env.RUN_SIM == 'true' }}");
    expect(conds(audio).length).toBeGreaterThanOrEqual(8);
    for (const c of conds(audio)) expect(c.startsWith("${{ !cancelled() && env.RUN_AUDIO == 'true'")).toBe(true);
    expect(core).toContain("\n      RUN_AUDIO: ${{ github.event_name != 'pull_request' || needs.changes.outputs.runtime != 'false' }}\n");
  });
});
