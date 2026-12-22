// factory:verify (code factory design §3.1 S5). Fixtures are literals written by hand; the expected plans are written
// out, never computed by the module under test. The last block reads the real matrix and checks every cmd is real.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MATRIX_PATH, addedPaths, baseProblem, emptyProblem, runGate, shellQuote, changedPaths, falsificationProblem, globMatch, matrixProblems, planGates, releaseNoteProblem, reviewsFor, skillsFor, skippedCodeReaders } from '../../factory/verify.mjs';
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
  it('plans validate:data for a new data file, and the epoch check for one the sim plays (GH-2254)', () => {
    expect(ids(['data/formations/new.json'])).toEqual(['validate:data', 'sim-epoch']);
    expect(ids(['data/vfx/new.json'])).toEqual(['validate:data']);
  });
  it('plans nothing for a docs-only change', () => {
    expect(ids(['docs/GDD.md', 'README.md'])).toEqual([]);
  });
  it('orders by cost and de-duplicates, keeping the triggering paths', () => {
    const plan = planGates(['data/missions/a.json', 'data/units/b.json', 'data/units/c.json', 'packages/app/src/ui/x.ts'], real, () => false);
    expect(plan.map((g) => g.id)).toEqual(['validate:ui', 'validate:data', 'sim-epoch', 'lint', 'typecheck', 'playtest', 'balance']);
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

describe('planGates: the tests that read a changed file by path (GH-2747)', () => {
  const readers = (p: string) => (p === 'README.md' ? ['tools/src/readme_claims.test.ts', 'tools/src/store_copy.test.ts'] : p === 'data/vfx/new.json' ? ['tools/src/vfx.test.ts'] : p.endsWith('.ts') ? ['tools/src/pin.test.ts'] : []);
  it('runs the README readers for a README-only change, and nothing for a doc no test reads', () => {
    const plan = planGates(['README.md', 'docs/GDD.md'], real, () => false, readers);
    expect(plan.map((g) => [g.id, g.cmd, g.paths])).toEqual([['tests:readers', 'npx vitest run tools/src/readme_claims.test.ts tools/src/store_copy.test.ts', ['README.md']]]);
    expect(plan[0]?.argv).toEqual(['npx', 'vitest', 'run', 'tools/src/readme_claims.test.ts', 'tools/src/store_copy.test.ts']);
    expect(planGates(['docs/GDD.md'], real, () => false, readers)).toEqual([]);
  });
  it('runs a data file\'s readers after its validator', () => {
    expect(planGates(['data/vfx/new.json'], real, () => false, readers).map((g) => g.id)).toEqual(['validate:data', 'tests:readers']);
  });
  it('skips the readers of a code path, which runs lint, typecheck and its colocated test', () => {
    expect(planGates(['packages/app/src/b.ts'], real, () => false, readers).map((g) => g.id)).toEqual(['lint', 'typecheck']);
  });
  it('says which readers of a changed code path it leaves to CI', () => {
    expect(skippedCodeReaders(['packages/app/src/b.ts', 'packages/app/src/c.ts', 'README.md', 'tools/x.mjs'], (p) => (p === 'tools/x.mjs' ? [] : p === 'README.md' ? ['tools/src/readme_claims.test.ts'] : ['tools/src/pin.test.ts']))).toEqual({
      paths: ['packages/app/src/b.ts', 'packages/app/src/c.ts'],
      tests: ['tools/src/pin.test.ts'],
    });
  });
  it('runs a test once: a reader the colocated gate already runs is dropped, and the gate with it when none is left', () => {
    const both = (p: string) => (p === 'README.md' ? ['tools/src/x.test.ts'] : []);
    expect(planGates(['tools/src/x.test.ts', 'README.md'], real, () => true, both).map((g) => g.id)).toEqual(['lint', 'tests:colocated', 'typecheck']);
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

describe('skillsFor (design §9.8: the domain skills on the line)', () => {
  const m = {
    gates: {},
    rows: [],
    skills: [
      { glob: 'art/**', skills: ['rts-art-direction'] },
      { glob: 'data/vfx/**', skills: ['explosion-physics'] },
      { glob: 'data/formations/**', skills: ['infantry-movement', 'vehicle-movement'] },
    ],
  };

  it('names each skill once, with its paths, sorted', () => {
    expect(skillsFor(['art/meshes/x.glb', 'art/src/y.blend', 'data/vfx/blast.json', 'data/formations/wedge.json'], m)).toEqual([
      { skill: 'explosion-physics', paths: ['data/vfx/blast.json'] },
      { skill: 'infantry-movement', paths: ['data/formations/wedge.json'] },
      { skill: 'rts-art-direction', paths: ['art/meshes/x.glb', 'art/src/y.blend'] },
      { skill: 'vehicle-movement', paths: ['data/formations/wedge.json'] },
    ]);
  });

  it('names none for a docs-only change, and copes with a matrix without skills', () => {
    expect(skillsFor(['docs/x.md'], m)).toEqual([]);
    expect(skillsFor(['art/x.glb'], { gates: {}, rows: [] })).toEqual([]);
  });

  it('refuses a skills row that names a skill which does not exist', () => {
    const io = { rootScripts: [], toolsScripts: [], exists: (p: string) => p !== '.claude/skills/naval-warfare/SKILL.md' };
    expect(matrixProblems({ gates: {}, rows: [], skills: [{ glob: 'x/**', skills: ['naval-warfare'] }] }, io)).toEqual([
      'skills row x/** names unknown skill naval-warfare',
    ]);
  });
});

describe('the shipped matrix: the domain skills', () => {
  const root = new URL('../../../', import.meta.url);
  const matrix = JSON.parse(readFileSync(MATRIX_PATH, 'utf8')) as { skills: { glob: string; skills: string[] }[] };
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const projectSkills = readdirSync(new URL('.claude/skills/', root), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

  it('every skills row matches at least one tracked file (a row that can never fire is vacuous)', () => {
    const dead = matrix.skills.filter((row) => !tracked.some((f) => globMatch(row.glob, f))).map((row) => row.glob);
    expect(dead).toEqual([]);
  });

  it('every project skill is reached by at least one row', () => {
    expect(projectSkills.length).toBeGreaterThanOrEqual(5);
    const reached = new Set(matrix.skills.flatMap((row) => row.skills));
    expect(projectSkills.filter((s) => !reached.has(s))).toEqual([]);
  });
});

describe('the base and the empty diff fail closed', () => {
  it('a base that does not resolve is a problem, and one that does is not', () => {
    const calls: string[][] = [];
    expect(baseProblem('origin/nope', (a) => { calls.push(a); return { status: 128 }; })).toContain('does not resolve');
    expect(calls[0]).toEqual(['rev-parse', '--verify', '--quiet', 'origin/nope^{commit}']);
    expect(baseProblem('origin/dev', () => ({ status: 0 }))).toBeNull();
    expect(baseProblem('origin/dev', () => ({ status: null }))).not.toBeNull();
  });
  it('zero changed paths is refused unless --allow-empty', () => {
    expect(emptyProblem([], false)).toContain('vacuous');
    expect(emptyProblem([], true)).toBeNull();
    expect(emptyProblem(['a.ts'], false)).toBeNull();
  });
});

describe('a path with shell syntax stays one literal argument', () => {
  const hostile = "tools/src/$(touch PWNED).test.ts";
  it('plans it as one argv entry and prints it quoted', () => {
    const g = planGates(['tools/src/$(touch PWNED).ts'], real, () => true).find((x) => x.id === 'tests:colocated');
    expect(g?.argv).toEqual(['npx', 'vitest', 'run', hostile]);
    expect(g?.cmd).toBe(`npx vitest run '${hostile}'`);
    expect(shellQuote("a'b")).toBe("'a'\\''b'");
  });
  it('runs with no shell, so nothing is executed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-'));
    try {
      const seen: unknown[][] = [];
      runGate({ cmd: 'x', argv: ['npx', 'vitest', 'run', hostile] }, (...a: unknown[]) => { seen.push(a); return { status: 0 }; });
      expect(seen[0]).toEqual(['npx', ['vitest', 'run', hostile], { shell: false, stdio: 'inherit' }]);
      const r = runGate({ cmd: 'x', argv: ['node', '-e', 'process.stdout.write(process.argv[1])', `$(touch ${dir}/PWNED)`] }, (f: string, a: string[], o: object) =>
        execFileSync(f, a, { ...o, stdio: 'pipe', cwd: dir }));
      expect(String(r)).toBe(`$(touch ${dir}/PWNED)`);
      expect(existsSync(join(dir, 'PWNED'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('reviewsFor (the physics review design, ruled 30 Nov: an advisory review on any art-related work)', () => {
  const m = {
    gates: {},
    rows: [],
    reviews: [
      { glob: 'art/**', reviewers: ['physics-reviewer'] },
      { glob: 'data/vfx/**', reviewers: ['physics-reviewer'] },
      { glob: 'packages/sim/src/formation-*.ts', reviewers: ['physics-reviewer'] },
    ],
  };

  it('names each reviewer once, with every path that called for it', () => {
    expect(reviewsFor(['art/meshes/x.glb', 'data/vfx/blast.json', 'packages/sim/src/formation-template.ts', 'docs/x.md'], m)).toEqual([
      { reviewer: 'physics-reviewer', paths: ['art/meshes/x.glb', 'data/vfx/blast.json', 'packages/sim/src/formation-template.ts'] },
    ]);
  });

  it('lists a path once when two rows both match it', () => {
    const overlap = { gates: {}, rows: [], reviews: [{ glob: 'art/**', reviewers: ['physics-reviewer'] }, { glob: 'art/meshes/**', reviewers: ['physics-reviewer'] }] };
    expect(reviewsFor(['art/meshes/x.glb'], overlap)).toEqual([{ reviewer: 'physics-reviewer', paths: ['art/meshes/x.glb'] }]);
  });

  it('names none for a change that touches no reviewed path, and copes with a matrix without reviews', () => {
    expect(reviewsFor(['docs/x.md', 'packages/app/src/ui/menu.ts'], m)).toEqual([]);
    expect(reviewsFor(['art/x.glb'], { gates: {}, rows: [] })).toEqual([]);
  });

  it('refuses a reviews row that names an agent which does not exist', () => {
    const io = { rootScripts: [], toolsScripts: [], exists: (p: string) => p !== '.claude/agents/naval-reviewer.md' };
    expect(matrixProblems({ gates: {}, rows: [], reviews: [{ glob: 'x/**', reviewers: ['naval-reviewer'] }] }, io)).toEqual([
      'reviews row x/** names unknown reviewer naval-reviewer',
    ]);
  });
});

describe('the shipped matrix: the physics review routing', () => {
  const matrix = JSON.parse(readFileSync(MATRIX_PATH, 'utf8')) as { gates: Record<string, never>; rows: never[]; reviews: { glob: string; reviewers: string[] }[] };
  const advised = (p: string) => reviewsFor([p], matrix).map((r) => r.reviewer);

  it('advises the physics review for every kind of art-related work the lead named, and for motion data and sim movement', () => {
    for (const p of [
      'art/meshes/mbt_lavi.glb',
      'tools/units/rig.py',
      'tools/vehicles/lavi_mark.py',
      'tools/backdrop/kit.py',
      'assets/meshes/mbt_lavi.glb',
      'packages/render/src/three/vehicle-tracks.ts',
      'data/vfx/munitions.json',
      'data/units/ifv_namer.json',
      'packages/sim/src/sim.ts',
      'packages/sim/src/flowfield.ts',
      'packages/sim/src/formation-template.ts',
      'packages/sim/src/tuning.ts',
    ]) {
      expect(advised(p), p).toEqual(['physics-reviewer']);
    }
  });

  it('advises nothing for work that is not art or motion', () => {
    for (const p of ['docs/GDD.md', 'packages/app/src/ui/menu.ts', 'packages/worker/src/index.ts', 'data/missions/x.json', 'packages/sim/src/credits.ts']) {
      expect(advised(p), p).toEqual([]);
    }
  });

  it('every reviews row matches at least one tracked file (a row that can never fire is vacuous)', () => {
    const root = new URL('../../../', import.meta.url);
    const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
    expect(matrix.reviews.filter((row) => !tracked.some((f) => globMatch(row.glob, f))).map((row) => row.glob)).toEqual([]);
  });
});

// GH-2254 (PR 2214's F3): a data-only PR must meet `tools/src/sim_epoch.test.ts` at the station, not first in CI. The epoch fingerprint
// folds every path in its `SIM_CONTENT_DIRS` (plus tuning and the golden pins), so each of those routes to the `sim-epoch` gate.
describe('the shipped matrix: the sim epoch gate (GH-2254)', () => {
  const EPOCH_TEST = 'tools/src/sim_epoch.test.ts';
  // Read from the epoch test's TEXT: importing a test file would run it. A new folded folder there is a new row here, or this is red.
  const folded = (): string[] => {
    const src = readFileSync(new URL(`../../../${EPOCH_TEST}`, import.meta.url), 'utf8');
    const list = /export const SIM_CONTENT_DIRS = \[([^\]]*)\] as const;/.exec(src);
    if (!list) throw new Error('SIM_CONTENT_DIRS is not where this test reads it');
    return [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  };
  it('the gate runs the epoch test, and costs less than balance and playtest (so a data PR meets it first)', () => {
    expect(real.gates['sim-epoch']?.cmd).toBe(`npx vitest run ${EPOCH_TEST}`);
    expect(real.gates['sim-epoch'].cost).toBeLessThan(real.gates.playtest.cost);
  });
  it('the list it reads is the real one: eleven entries, units and layouts among them', () => {
    expect(folded()).toHaveLength(11);
    expect(folded()).toEqual(expect.arrayContaining(['data/units', 'data/structures.json', 'data/layouts', 'data/versus']));
  });
  it('a one-field change in every folded path, and in tuning, the pins or the epoch record, plans the gate', () => {
    const inside = folded().map((d) => (d.endsWith('.json') ? d : `${d}/x.json`));
    for (const p of [...inside, 'data/units/kdf/inf_medic_squad.json', 'data/maps/sub/deep.json', 'packages/sim/src/tuning.ts', 'packages/sim/src/determinism.test.ts', 'packages/sim/src/sim-epoch.ts']) {
      expect(ids([p]), p).toContain('sim-epoch');
    }
  });
  it('a docs-only, render-only or presentation-data change does not', () => {
    for (const p of ['docs/GDD.md', 'packages/render/src/three/units/role-merge.ts', 'data/vfx/munitions.json', 'data/palette.json', 'data/locales/en/missions.json', 'data/structures.schema.json']) {
      expect(ids([p]), p).not.toContain('sim-epoch');
    }
  });
});
