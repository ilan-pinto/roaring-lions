// The tests that read a repo file by path (GH-2747). Fixtures are literals written by hand, and the expected readers
// are written out, never computed by the module under test. The last block reads the real tree: the test that failed
// on CI for PR 2745 must be found as a reader of the file it reads.
import { describe, expect, it } from 'vitest';
import { census, changedIndex, isCode, loadRepo, pathCandidates, readersIndex, readersOf } from '../../factory/file-readers.mjs';

const TRACKED = [
  'README.md',
  'CLAUDE.md',
  'docs/GDD.md',
  'data/missions/a.json',
  'data/missions/b.json',
  'data/missionsx/c.json',
  'packages/app/src/main.ts',
  'packages/app/src/main.test.ts',
  'tools/src/readme.test.ts',
];

describe('pathCandidates', () => {
  it('takes plain literals, joined join()/resolve() arguments and a template prefix', () => {
    const src = [
      "readFileSync(join(ROOT, 'docs', 'GDD.md'), 'utf8');",
      'const m = json(`data/missions/${f}`);',
      'const r = resolve(here, "../../README.md");',
      'const t = `${ROOT}/x`;',
    ].join('\n');
    expect(pathCandidates(src).sort()).toEqual(['../../README.md', 'GDD.md', 'data/missions', 'docs', 'docs/GDD.md', 'utf8'].sort());
  });
  it('drops a join whose literal run is cut by a template with a hole', () => {
    expect(pathCandidates('join(ROOT, `data/${x}`, "a.json")')).toEqual(['data', 'a.json']);
  });
});

describe('readersIndex and readersOf', () => {
  const index = readersIndex(
    [
      { path: 'tools/src/readme.test.ts', src: "const README = readFileSync(join(ROOT, 'README.md'), 'utf8');" },
      { path: 'tools/src/rel.test.ts', src: "readFileSync(new URL('../../CLAUDE.md', import.meta.url), 'utf8');" },
      { path: 'packages/app/src/main.test.ts', src: "readFileSync(join(__dirname, 'main.ts'), 'utf8'); readFileSync(join(__dirname, 'main.test.ts'));" },
      { path: 'tools/src/missions.test.ts', src: "for (const f of readdirSync(join(ROOT, 'data/missions'))) {}" },
      { path: 'tools/src/wide.test.ts', src: "walk(join(ROOT, 'docs')); readFileSync('docs/NOPE.md'); readFileSync('../../../../etc/passwd'); readFileSync('/abs/README.md');" },
    ],
    TRACKED,
  );
  it('finds a file named from the root, relative to the test, and bare beside the test', () => {
    expect(readersOf('README.md', index)).toEqual(['tools/src/readme.test.ts']);
    expect(readersOf('CLAUDE.md', index)).toEqual(['tools/src/rel.test.ts']);
    expect(readersOf('packages/app/src/main.ts', index)).toEqual(['packages/app/src/main.test.ts']);
  });
  it('a named directory covers every file under it, and only under it', () => {
    expect(readersOf('data/missions/b.json', index)).toEqual(['tools/src/missions.test.ts']);
    expect(readersOf('data/missionsx/c.json', index)).toEqual([]);
  });
  it('counts no one-segment directory, untracked path, path outside the repo, absolute path, or the test itself', () => {
    expect(readersOf('docs/GDD.md', index)).toEqual([]);
    expect([...index.keys()]).toEqual(['CLAUDE.md', 'README.md', 'data/missions', 'packages/app/src/main.ts']);
  });
});

describe('changedIndex: a deleted or renamed-away path is no longer tracked, and its readers still run', () => {
  it('finds the reader of a path the branch deletes', () => {
    const tests = [{ path: 'tools/src/gone.test.ts', src: "readFileSync(join(ROOT, 'docs/gone.md'))" }];
    expect(readersOf('docs/gone.md', readersIndex(tests, TRACKED))).toEqual([]);
    expect(readersOf('docs/gone.md', changedIndex(tests, TRACKED, ['docs/gone.md']))).toEqual(['tools/src/gone.test.ts']);
  });
});

describe('census', () => {
  it('lists each reader with its paths, and each file-system caller that names no tracked path', () => {
    const tests = [
      { path: 'a.test.ts', src: "readFileSync(join(ROOT, 'README.md'))" },
      { path: 'b.test.ts', src: 'readFileSync(join(dir, name))' },
      { path: 'c.test.ts', src: 'expect(1).toBe(1)' },
    ];
    expect(census(readersIndex(tests, TRACKED), tests)).toEqual({ readers: [{ test: 'a.test.ts', paths: ['README.md'] }], unresolved: ['b.test.ts'] });
  });
});

describe('isCode', () => {
  it('is code for the script extensions, and not for docs or data', () => {
    expect(['a.ts', 'a.tsx', 'a.mjs', 'a.d.mts', 'a.js', 'a.cjs'].map(isCode)).toEqual([true, true, true, true, true, true]);
    expect(['README.md', 'data/a.json', 'a.yml', 'a.png', 'a.tsv'].map(isCode)).toEqual([false, false, false, false, false]);
  });
});

describe('the real tree (PR 2745: a README-only change failed readme_claims.test.ts on CI)', () => {
  const repo = loadRepo();
  const index = readersIndex(repo.tests, repo.tracked);
  it('finds readme_claims.test.ts as a reader of README.md', () => {
    expect(readersOf('README.md', index)).toContain('tools/src/readme_claims.test.ts');
  });
  it('finds the readers of the mission files that the README counts', () => {
    expect(readersOf('data/missions/khan_rafid_4.json', index)).toContain('tools/src/readme_claims.test.ts');
  });
});
