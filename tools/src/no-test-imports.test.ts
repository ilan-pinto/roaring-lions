/**
 * GH-2411: no tracked source file under packages/ or tools/ imports a test file. A test file that
 * exports a helper registers its tests again in every importer: decor-heights' 15 tests ran three
 * times, once in their own file and once in each of props-contract and wetland_p3_art. Shared code
 * goes in a plain module that registers nothing (`glb-readers.ts`, `*.test-helper.ts`,
 * `*.test-support.ts`).
 *
 * `import type` from a test file is refused too, though it is erased and registers nothing: it still
 * makes a test file an API, and one edit (dropping `type`, or adding a value to the braces) turns it
 * into the trap with no other signal. None exists today, so the stricter rule costs nothing.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findTestImports, formatTestImport, namesTestFile } from './test-imports';

const ROOT = join(__dirname, '..', '..');

const tracked = (): string[] =>
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'packages', 'tools'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(ts|mts|mjs)$/.test(f) && existsSync(join(ROOT, f)));

const one = (text: string, path = 'tools/src/a.test.ts') => findTestImports([{ path, text }]);

// GH-2570: the whole-tree walk reads every tracked source; 2.4 s alone, 5.5 s with 8 runs at once and 8.1 s on CI, past
// vitest's 5 s default. 60 s is that worst case with margin; nothing below asserts on time.
const TREE_WALK_TIMEOUT_MS = 60_000;

describe('the matcher, on literal fixtures', () => {
  it('refuses a static import, a side-effect import and an import type', () => {
    expect(one("import { a } from './x.test';")).toEqual([
      { path: 'tools/src/a.test.ts', line: 1, kind: 'import', specifier: './x.test' },
    ]);
    expect(one("import './x.test.ts';").map((t) => t.kind)).toEqual(['import']);
    // NodeNext-style specifiers name the emitted file (GH-2411 review: the extension list was unpinned).
    expect(one("import './x.test.js';").map((t) => t.kind)).toEqual(['import']);
    expect(one("import { a } from './x.test.mts';").map((t) => t.kind)).toEqual(['import']);
    expect(one("import type { T } from '../y/x.test';").map((t) => t.kind)).toEqual(['import type']);
  });

  it('refuses a re-export', () => {
    expect(one("export { a } from './x.test.ts';").map((t) => [t.kind, t.specifier])).toEqual([
      ['export from', './x.test.ts'],
    ]);
    expect(one("export * from './x.test.mjs';").map((t) => t.kind)).toEqual(['export from']);
  });

  it('refuses a dynamic import, quoted or templated, and a typeof import()', () => {
    expect(one("const m = await import('./x.test.mjs');").map((t) => [t.kind, t.specifier])).toEqual([
      ['import()', './x.test.mjs'],
    ]);
    expect(one('const m = await import(`./x.test`);').map((t) => t.kind)).toEqual(['import()']);
    expect(one("type M = typeof import('./x.test');").map((t) => t.kind)).toEqual(['typeof import()']);
  });

  it('refuses a multi-line import, at the line the statement starts', () => {
    const text = ["// a comment", 'import {', '  a,', '  b,', "} from './x.test';"].join('\n');
    expect(one(text)).toEqual([{ path: 'tools/src/a.test.ts', line: 2, kind: 'import', specifier: './x.test' }]);
  });

  it('allows the helper module names in use today', () => {
    const text = [
      "import { a } from './economy-stream.test-helper';",
      "import { b } from '../units/unit-twin.test-support';",
      "const c = await import('./claim-budget.test-helper');",
      "import { d } from 'vitest';",
    ].join('\n');
    expect(namesTestFile('./economy-stream.test-helper')).toBe(false);
    expect(one(text)).toEqual([]);
  });

  it('allows a non-test file named contest.ts', () => {
    const text = "import { c } from './contest';\nexport * from './contest.ts';\n";
    expect(namesTestFile('./contest')).toBe(false);
    expect(one(text, 'tools/src/contest.ts')).toEqual([]);
  });

  it('does not read a comment or a string as an import', () => {
    const text = [
      "// import { a } from './x.test';",
      "/* export * from './x.test'; */",
      'const s = "import { a } from \'./x.test\'";',
    ].join('\n');
    expect(one(text)).toEqual([]);
  });
});

describe('the tree, tracked and not yet added (GH-2411)', { timeout: TREE_WALK_TIMEOUT_MS }, () => {
  it('walks every tracked .ts, .mts and .mjs file under packages/ and tools/', () => {
    const files = tracked();
    expect(files.length).toBeGreaterThan(1000);
    expect(files).toContain('tools/src/decor-heights.test.ts');
    expect(files).toContain('packages/sim/src/determinism.test.ts');
    expect(files.some((f) => f.endsWith('.mts'))).toBe(true);
    expect(files.some((f) => f.endsWith('.mjs'))).toBe(true);
  });

  it('has no file that imports, re-exports or dynamically imports a test file', () => {
    const found = findTestImports(tracked().map((path) => ({ path, text: readFileSync(join(ROOT, path), 'utf8') })));
    expect(found.map(formatTestImport)).toEqual([]);
  });
});
