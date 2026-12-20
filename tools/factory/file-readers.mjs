// The tests that read a repo file BY PATH (GH-2747), so `pnpm factory:verify` can run them when only that file changed.
//
// PR 2745 changed README.md alone: factory:verify planned no gate, the branch was pushed, and
// tools/src/readme_claims.test.ts (which reads README.md with readFileSync) failed on CI twice. A test that reads a file
// by path is a gate on that file, but the gate matrix maps paths to gates by glob and cannot know it. This module finds
// those tests from the tests' own source, every run, so a new one is never missed and there is no list to keep.
//
// It is a static read of the source, not a trace: every string literal in a test (and the literal arguments of a
// join()/resolve() call joined with "/", and the fixed prefix of a template literal) that names a tracked file or a
// tracked directory, taken from the repo root and from the test's own directory, counts as a read. That over-counts
// (a test that merely names a path is run too, which costs time, never a false green) and under-counts a path built
// from variables alone; `census` lists every test that calls the file system but names no tracked path, so that blind
// spot is visible rather than silent. A test that reads a file THROUGH what it imports (a module that reads it, or
// `@lions/data`'s JSON) names no path and is not found either; that list cannot show it, and CI still runs it. A directory a test names covers every file under it; a one-segment directory
// ("docs", "data") is too wide to mean anything and is not counted.
//
// `node tools/factory/file-readers.mjs` prints the census; `node tools/factory/file-readers.mjs <path>...` prints the tests that
// read those paths.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { isMain } from '../is-main.mjs';

const LIT = /'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\\n]*)`/g;
const JOIN = /\b(?:join|resolve)\(([^()]*)\)/g;
const FS_CALL = /\b(?:readFileSync|readdirSync|existsSync|statSync|readFile|readdir|createReadStream)\b/;

/** A path whose change already runs code gates (lint, typecheck, the colocated test): the readers gate skips it. */
export function isCode(path) {
  return /\.(?:ts|tsx|mts|cts|mjs|cjs|js)$/.test(path);
}

/** Every string a test's source could use as a path: literals, a template's fixed prefix, join()/resolve() literal args. */
export function pathCandidates(src) {
  const out = new Set();
  for (const m of src.matchAll(LIT)) {
    const s = m[1] ?? m[2] ?? m[3] ?? '';
    const dollar = m[3] === undefined ? -1 : s.indexOf('${');
    if (dollar < 0) out.add(s);
    else if (s.slice(0, dollar).includes('/')) out.add(s.slice(0, s.lastIndexOf('/', dollar)));
  }
  for (const m of src.matchAll(JOIN)) {
    const lits = [];
    for (const l of m[1].matchAll(LIT)) {
      const s = l[1] ?? l[2] ?? l[3] ?? '';
      if (l[3] !== undefined && s.includes('${')) break;
      lits.push(s);
    }
    if (lits.length > 1) out.add(lits.join('/'));
  }
  out.delete('');
  return [...out];
}

/**
 * Repo path (a tracked file, or a directory of two or more segments) -> the tests that name it, sorted.
 * @param {{ path: string, src: string }[]} tests
 * @param {readonly string[]} tracked  `git ls-files`
 */
export function readersIndex(tests, tracked) {
  const files = new Set(tracked);
  const dirs = new Set();
  for (const f of tracked) {
    const parts = f.split('/');
    for (let i = 2; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const index = new Map();
  for (const t of tests) {
    const here = posix.dirname(t.path);
    for (const c of pathCandidates(t.src)) {
      if (c.length > 300 || c.startsWith('/') || /^[a-z]+:/i.test(c)) continue;
      const tries = new Set([posix.normalize(posix.join(here, c))]);
      if (!c.startsWith('.')) tries.add(posix.normalize(c));
      for (let p of tries) {
        p = p.replace(/\/+$/, '');
        if (p === t.path || p.startsWith('..') || !(files.has(p) || dirs.has(p))) continue;
        if (!index.has(p)) index.set(p, new Set());
        index.get(p).add(t.path);
      }
    }
  }
  return new Map([...index.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, s]) => [p, [...s].sort()]));
}

/**
 * The index factory:verify plans from: the tracked paths plus the changed ones, because a path the branch deletes (or
 * the old name of a rename) is no longer tracked, and the tests that read it are the ones its removal breaks.
 * @param {{ path: string, src: string }[]} tests
 * @param {readonly string[]} tracked
 * @param {readonly string[]} changed
 */
export function changedIndex(tests, tracked, changed) {
  return readersIndex(tests, [...new Set([...tracked, ...changed])]);
}

/** The tests that read `path`: those naming it, or naming a directory it is under. Sorted, de-duplicated. */
export function readersOf(path, index) {
  const out = new Set();
  for (const [p, ts] of index) if (path === p || path.startsWith(`${p}/`)) for (const t of ts) out.add(t);
  return [...out].sort();
}

/**
 * The census: every test that reads a repo path, with the paths it names; and every test that calls the file system
 * but names no tracked path (the scanner's blind spot, listed so it is seen).
 * @param {Map<string, string[]>} index
 * @param {{ path: string, src: string }[]} tests
 */
export function census(index, tests) {
  const byTest = new Map();
  for (const [p, ts] of index) for (const t of ts) (byTest.get(t) ?? byTest.set(t, []).get(t)).push(p);
  const readers = [...byTest.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([test, paths]) => ({ test, paths }));
  const unresolved = tests.filter((t) => !byTest.has(t.path) && FS_CALL.test(t.src)).map((t) => t.path).sort();
  return { readers, unresolved };
}

// ---- the thin shell ----
/** The tracked test files and the tracked paths, read from the working tree at `cwd`. */
export function loadRepo(cwd = '.') {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\0').filter((f) => f !== '');
  const tests = tracked.filter((f) => f.endsWith('.test.ts')).map((path) => ({ path, src: readFileSync(posix.join(cwd, path), 'utf8') }));
  return { tracked, tests };
}

export function main(argv) {
  const { tracked, tests } = loadRepo();
  const index = readersIndex(tests, tracked);
  const asked = argv.filter((a) => !a.startsWith('--'));
  if (asked.length > 0) {
    for (const p of asked) {
      const ts = readersOf(p, index);
      console.log(`${p}: ${ts.length === 0 ? 'no test reads it by path' : `${ts.length} test(s)`}${isCode(p) ? ' (code: factory:verify runs its colocated test, not these)' : ''}`);
      for (const t of ts) console.log(`  ${t}`);
    }
    return 0;
  }
  const c = census(index, tests);
  console.log(`file-readers: ${tests.length} test files; ${c.readers.length} read ${index.size} repo paths by path; ${c.unresolved.length} call the file system but name no tracked path`);
  console.log('\n## Tests that read repo paths');
  for (const r of c.readers) console.log(`${r.test}: ${r.paths.join(' ')}`);
  console.log('\n## Tests that call the file system but name no tracked path (built from variables, or a temp dir)');
  for (const t of c.unresolved) console.log(t);
  return 0;
}

if (isMain(import.meta.url, process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}
