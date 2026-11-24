// factory:verify (code factory design §3.1 S5). Fixtures are literals written by hand; the expected plans are written
// out, never computed by the module under test. The last block reads the real matrix and checks every cmd is real.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MATRIX_PATH, addedPaths, changedPaths, falsificationProblem, globMatch, matrixProblems, planGates, releaseNoteProblem } from '../../factory/verify.mjs';
import type { Matrix } from '../../factory/verify.mjs';

const real = JSON.parse(readFileSync(MATRIX_PATH, 'utf8')) as Matrix;
const ids = (paths: string[], exists: (p: string) => boolean = () => false) => planGates(paths, real, exists).map((g) => g.id);

describe('globMatch', () => {
  it('handles **, * and literals', () => {
    expect(globMatch('**/*.ts', 'a.ts')).toBe(true);
    expect(globMatch('**/*.ts', 'packages/sim/src/a.ts')).toBe(true);
    expect(globMatch('**/*.ts', 'a.tsx')).toBe(false);
    expect(globMatch('packages/sim/**', 'packages/sim/src/a.ts')).toBe(true);
    expect(globMatch('packages/sim/**', 'packages/simx/a.ts')).toBe(false);
    expect(globMatch('data/*.json', 'data/a/b.json')).toBe(false);
    expect(globMatch('packages/sim/src/tuning.ts', 'packages/sim/src/tuningXts')).toBe(false);
  });
});

describe('changedPaths and addedPaths', () => {
  it('sees a new untracked file the diff cannot, and a rename target', () => {
    expect(changedPaths('data/units/a.json\n', '?? data/maps/new.json\n R old.ts -> new.ts\n M data/units/a.json\n')).toEqual([
      'data/maps/new.json', 'data/units/a.json', 'new.ts',
    ]);
  });
  it('lists additions from the diff filter, untracked and staged-new', () => {
    expect(addedPaths('tools/factory/x.mjs\n', '?? a.test.ts\nA  b.ts\n M c.ts\n')).toEqual(['a.test.ts', 'b.ts', 'tools/factory/x.mjs']);
  });
});

describe('planGates', () => {
  it('plans determinism for a sim path, with the sim tests', () => {
    expect(ids(['packages/sim/src/combat.ts'])).toEqual(['lint', 'typecheck', 'sim-tests', 'determinism']);
  });
  it('plans validate:data for a new data file and nothing else for json', () => {
    expect(ids(['data/formations/new.json'])).toEqual(['validate:data']);
  });
  it('plans nothing for a docs-only change', () => {
    expect(ids(['docs/GDD.md', 'README.md'])).toEqual([]);
  });
  it('orders by cost and de-duplicates, keeping the triggering paths', () => {
    const plan = planGates(['data/missions/a.json', 'data/units/b.json', 'data/units/c.json', 'packages/app/src/ui/x.ts'], real, () => false);
    expect(plan.map((g) => g.id)).toEqual(['validate:ui', 'validate:data', 'lint', 'typecheck', 'playtest', 'balance']);
    expect(plan.find((g) => g.id === 'balance')?.paths).toEqual(['data/units/b.json', 'data/units/c.json']);
  });
  it('finds the colocated test when it exists, and only then', () => {
    const exists = (p: string) => p === 'packages/app/src/a.test.ts';
    const withTest = planGates(['packages/app/src/a.ts', 'packages/app/src/b.ts'], real, exists).find((g) => g.id === 'tests:colocated');
    expect(withTest?.cmd).toBe('npx vitest run packages/app/src/a.test.ts');
    expect(withTest?.paths).toEqual(['packages/app/src/a.ts']);
    expect(ids(['packages/app/src/b.ts'])).toEqual(['lint', 'typecheck']);
  });
  it('runs a touched test file as itself', () => {
    const t = planGates(['tools/src/x.test.ts'], real, () => true).find((g) => g.id === 'tests:colocated');
    expect(t?.cmd).toBe('npx vitest run tools/src/x.test.ts');
  });
  it('marks the mesh gate as needing the Mac and Blender', () => {
    const g = planGates(['art/meshes/a.glb'], real, () => false)[0];
    expect([g.id, g.where, g.needs]).toEqual(['validate:meshes', 'mac', 'blender']);
  });
  it('plans workflow and agent gates', () => {
    expect(ids(['.github/workflows/ci.yml'])).toEqual(['workflow-tests']);
    expect(ids(['.claude/agents/playtest.md'])).toEqual(['agent-files']);
  });
});

describe('releaseNoteProblem', () => {
  const ui = ['packages/app/src/ui/x.ts'];
  it('wants next.json or a Release-notes line for a UI change', () => {
    expect(releaseNoteProblem(ui, ['fix a thing'], false)).toMatch(/next\.json/);
  });
  it('accepts the line, a changed next.json, and a docs change', () => {
    expect(releaseNoteProblem(ui, ['x\n\nRelease-notes: none (tooling)'], false)).toBeNull();
    expect(releaseNoteProblem(ui, ['x'], true)).toBeNull();
    expect(releaseNoteProblem(['docs/GDD.md'], ['x'], false)).toBeNull();
  });
  it('accepts a changed next.d fragment as the release note (Q8), but not another file there', () => {
    expect(releaseNoteProblem([...ui, 'data/release-notes/next.d/GH-1700.json'], ['x'], false)).toBeNull();
    expect(releaseNoteProblem([...ui, 'data/release-notes/next.d/.gitkeep'], ['x'], false)).toMatch(/next\.d/);
    expect(releaseNoteProblem([...ui, 'data/release-notes/next.d/notes.json'], ['x'], false)).not.toBeNull();
  });
  it('rejects a reason that is not on the list', () => {
    expect(releaseNoteProblem(ui, ['Release-notes: none (because)'], false)).not.toBeNull();
  });
});

describe('falsificationProblem', () => {
  it('wants a Falsified line when a test or factory file is added', () => {
    expect(falsificationProblem(['tools/src/a.test.ts'], ['add a test'])).toMatch(/Falsified/);
    expect(falsificationProblem(['tools/factory/n.mjs'], ['add'])).not.toBeNull();
    expect(falsificationProblem(['tools/src/ci/n.mjs'], ['add'])).not.toBeNull();
  });
  it('accepts the line in any case, and ignores other additions', () => {
    expect(falsificationProblem(['tools/src/a.test.ts'], ['add\n\nfalsified: a mutation, red, restored'])).toBeNull();
    expect(falsificationProblem(['data/units/a.json'], ['add'])).toBeNull();
  });
});

describe('matrixProblems', () => {
  const io = { rootScripts: ['lint'], toolsScripts: [], exists: () => true };
  it('refuses a gate that names a CI-only instrument', () => {
    for (const bad of ['pnpm ui:routes', 'node x.mjs golden-baseline', 'pnpm ui:shots']) {
      const m: Matrix = { gates: { g: { cmd: bad, cost: 1, where: 'any' } }, rows: [] };
      expect(matrixProblems(m, io).join('\n')).toMatch(/CI runs it/);
    }
  });
  it('names a missing script, a missing path and an unknown gate', () => {
    const m: Matrix = { gates: { g: { cmd: 'pnpm nope', cost: 1, where: 'any' } }, rows: [{ glob: 'a', gates: ['zz'], why: '' }] };
    expect(matrixProblems(m, io)).toEqual(['gate g: pnpm nope is in neither package.json', 'row a names unknown gate zz']);
    const p: Matrix = { gates: { g: { cmd: 'npx vitest run tools/src/gone.test.ts', cost: 1, where: 'any' } }, rows: [] };
    expect(matrixProblems(p, { ...io, exists: () => false })).toEqual(['gate g: path tools/src/gone.test.ts does not exist']);
  });
});

describe('the real matrix', () => {
  const scripts = (f: string) => Object.keys((JSON.parse(readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8')) as { scripts: object }).scripts);
  it('has no problem: every pnpm script and file path in every cmd exists', () => {
    const root = new URL('../../../', import.meta.url);
    const problems = matrixProblems(real, {
      rootScripts: scripts('package.json'),
      toolsScripts: scripts('tools/package.json'),
      exists: (p) => existsSync(new URL(p, root)),
    });
    expect(problems).toEqual([]);
    expect(Object.keys(real.gates).length).toBeGreaterThan(8);
  });
});
