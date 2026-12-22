// GH-2448: no tool under tools/src writes into a path that only exists on one machine, and no relative `.superpowers` default
// lands wherever the tool happens to be run from. Two capture tools once hard-coded a home-directory folder inside ANOTHER
// worktree as their output root, and four resolved `.superpowers/...` against the current directory, so a run from tools/
// (which is where `pnpm --filter @lions/tools exec` runs) wrote into tools/.superpowers. The convention is
// `path.resolve(REPO_ROOT, ...)` or `path.join(REPO_ROOT, '.superpowers', ...)`, as atgm-captures.ts and ui-review/shoot.ts do.
//
// The census reads every non-test .ts under tools/src. Comment lines are skipped (a doc comment may quote a path); code is not.
//
// GH-2468 widened it from the literal `path.resolve(` to EVERY `.superpowers` literal in code, whatever holds it: a bare `resolve(`
// imported from node:path, a `path.join(process.cwd(), ...)`, a `?? '.superpowers/...'` default, a string constant. A literal is
// anchored only when it sits inside a `resolve(` or `join(` call, within its own statement, whose FIRST argument is a root constant;
// anything else resolves against the current directory. The walk that finds the enclosing calls reads the source with comments and
// string contents blanked, so a `(` in a string or a comment cannot open a call (one in `'(0, 2]'` once anchored the rest of a file).
// Known limits: a root constant is recognised by its NAME (`*ROOT`, `REPO`), not by where its value comes from; and a regex
// literal is read as code, so one holding `//` hides the rest of its line (19 such lines today, none with a literal after it) and
// one holding a quote or backtick can hide an anchor (a false finding, the safe way).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = path.dirname(fileURLToPath(import.meta.url));

/** A string literal (any quote) that starts with an absolute home or temp directory. */
const ABSOLUTE_HOME_OR_TEMP = /(['"`])(?:\/Users\/|\/home\/|\/root\/|\/tmp\/|\/private\/(?:tmp|var)\/|\/var\/folders\/)/;
/** A string literal that starts with `.superpowers`, after any `./` or `../` segments: a path relative to whatever directory resolves it. */
const SUPERPOWERS_LITERAL = /(['"`])(?:\.\.?\/)*\.superpowers\b/g;
/** A root constant, as the whole first argument of an enclosing `resolve(` or `join(`: what anchors a `.superpowers` literal. */
const ROOT_CONSTANT = /^(?:[A-Z_]*ROOT|REPO)$/;

/**
 * Named exemptions: a file that must hold such a string as an INPUT (a fixture), pinned by its path under tools/src and the exact
 * text. None today. An entry whose text is no longer in its file fails below, so a stale exemption is deleted, not carried.
 */
const EXEMPT: readonly { readonly file: string; readonly text: string }[] = [];

/**
 * GH-2681: tools that still resolve a relative `--out` from the current directory, named and left for a follow-up. They are not
 * the issue's ten capture tools: the webgpu probes default to an EMPTY `--out-dir` (the current directory itself, so anchoring the
 * flag alone would write into the repo root: each needs a `.superpowers` default first), and four take `--out=` with no default.
 * An entry whose text is no longer in its file fails below, so a fixed tool leaves this list in the same change.
 */
const RELATIVE_OUT_FOLLOW_UP: readonly { readonly file: string; readonly text: string }[] = [
  ...[
    'perf/gear-rows-probe.ts',
    'perf/webgpu-banding-probe.ts',
    'perf/webgpu-banding-sheet.ts',
    'perf/webgpu-grass-probe.ts',
    'perf/webgpu-grass-sheet.ts',
    'perf/webgpu-height-blend-probe.ts',
    'perf/webgpu-p1-sheet.ts',
    'perf/webgpu-p2-sheet.ts',
    'perf/webgpu-submit-probe.ts',
    'perf/webgpu-units-probe.ts',
  ].map((file) => ({ file, text: "path.resolve(arg('out-dir', ''))" })),
  { file: 'perf/antitile-spike.ts', text: "path.resolve(arg('out', path.join(root, 'dist-antitile')))" },
  { file: 'perf/gun-out-mock.ts', text: "path.resolve(a.slice('--out='.length))" },
  { file: 'ui-review/coin-wallet-check.ts', text: "path.resolve(outArg.slice('--out='.length))" },
  { file: 'ui-review/end-panel-check.ts', text: "path.resolve(outArg.slice('--out='.length))" },
];

/**
 * GH-2681: a resolve the census reads as relative that is in fact anchored, by a root whose NAME it does not know (the limit
 * above). noise-check resolves `--out-dir` against `TOOLS/..`, the repo root. Pinned by its exact text, like the follow-ups.
 */
const RELATIVE_OUT_ANCHORED_ELSEWHERE: readonly { readonly file: string; readonly text: string }[] = [
  { file: 'ci/noise-check.ts', text: "path.resolve(TOOLS, '..', arg('out-dir') ?? 'noise-check-output', arm)" },
];

/** The source with comment lines blanked (line numbers kept). A line comment after code is kept: it can only add a finding. */
function codeOnly(src: string): string {
  return src
    .split('\n')
    .map((l) => (/^\s*(?:\/\/|\/\*|\*)/.test(l) ? '' : l))
    .join('\n');
}

const lineOf = (src: string, at: number): number => src.slice(0, at).split('\n').length;

/**
 * `src` with every comment blanked and, with `strings`, the contents of every string and template blanked too. Quotes and
 * newlines stay, so offsets and line numbers hold. A `'` or `"` string ends at its line; a regex literal is read as code.
 */
function mask(src: string, strings: boolean): string {
  const out = src.split('');
  const blank = (a: number, b: number): void => {
    for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && (d === '/' || d === '*')) {
      const e = d === '/' ? src.indexOf('\n', i) : src.indexOf('*/', i + 2);
      const end = e === -1 ? src.length : d === '/' ? e : e + 2;
      blank(i, end);
      i = end;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c && !(c !== '`' && src[j] === '\n')) j += src[j] === '\\' ? 2 : 1;
      if (strings) blank(i + 1, Math.min(j, src.length));
      i = j + 1;
    } else i++;
  }
  return out.join('');
}

/**
 * The `(` of every call (or group) that encloses `at` inside its own statement, innermost first: a backward walk over `code`
 * (comments and strings blanked) that skips balanced pairs and stops at a `;`, `{` or `}` outside them.
 */
function enclosingOpens(code: string, at: number): number[] {
  const opens: number[] = [];
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const c = code[i];
    if (c === ')') depth++;
    else if (c === '(') {
      if (depth === 0) opens.push(i);
      else depth--;
    } else if (depth === 0 && (c === ';' || c === '{' || c === '}')) break;
  }
  return opens;
}

/** Where the first argument of the call whose `(` is at `open` ends: its first comma or close outside nested pairs. */
function firstArgEnd(code: string, open: number): number {
  let depth = 0;
  for (let i = open + 1; i < code.length; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return i;
      depth--;
    } else if (c === ',' && depth === 0) return i;
  }
  return code.length;
}

/** The first argument of the call whose `(` is at `open`, trimmed. */
const firstArg = (code: string, open: number): string => code.slice(open + 1, firstArgEnd(code, open)).trim();

/** Is the call whose `(` is at `open` a `resolve(` or `join(` (any receiver) whose first argument is a root constant? */
const anchors = (code: string, open: number): boolean =>
  /\b(?:resolve|join)\s*$/.test(code.slice(Math.max(0, open - 12), open)) && ROOT_CONSTANT.test(firstArg(code, open));

/** The shape a cwd-relative `.superpowers` literal takes, for the finding's text. */
function shapeOf(src: string, at: number, opens: readonly number[]): string {
  const before = (o: number): string => src.slice(Math.max(0, o - 12), o);
  if (opens.some((o) => src.slice(o, at).includes('process.cwd()'))) return 'joined on process.cwd()';
  if (opens.some((o) => /\bresolve$/.test(before(o)))) return 'resolved with no root';
  if (opens.some((o) => /\bjoin$/.test(before(o)))) return 'joined with no root';
  return 'a bare relative string';
}

/** Every finding in one file's source: `<line>: <reason>`. */
function findings(source: string): string[] {
  // Comments go first (a `/* */` block's inner lines and the code after its `*/` included), then lines that read as doc comments.
  const src = codeOnly(mask(source, false));
  const code = mask(src, true);
  const out: string[] = [];
  src.split('\n').forEach((l, i) => {
    if (ABSOLUTE_HOME_OR_TEMP.test(l)) out.push(`${i + 1}: absolute home or temp path literal: ${l.trim()}`);
  });
  for (const m of src.matchAll(SUPERPOWERS_LITERAL)) {
    const at = m.index ?? 0;
    const opens = enclosingOpens(code, at);
    if (opens.some((o) => anchors(code, o))) continue;
    const line = lineOf(src, at);
    out.push(`${line}: a .superpowers default not anchored on a root constant (${shapeOf(code, at, opens)}): ${source.split('\n')[line - 1]?.trim()}`);
  }
  return out;
}

/** GH-2681: a read of the `--out` (or `--out-dir`) flag: `arg('out', ...)`, `arg(argv, 'out', ...)`, `flag('out')`, or a `'--out='` slice. */
const OUT_READ = /\b(?:arg|flag)\(\s*(?:argv\s*,\s*)?['"]out(?:-dir)?['"]|(['"`])--out(?:-dir)?=\1/;

/** Where the call whose `(` is at `open` closes, outside nested pairs (comments and strings already blanked in `code`). */
function callEnd(code: string, open: number): number {
  let depth = 0;
  for (let i = open + 1; i < code.length; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return code.length;
}

/**
 * GH-2681: every `resolve(` call (any receiver) that reads the out flag in ANY argument but whose FIRST argument is not a root
 * constant. Such a call resolves what the user typed against the current directory, whatever its default is anchored on:
 * `path.resolve(flag('out') ?? path.join(REPO_ROOT, ...))` anchors the default and not the flag, and so does
 * `resolve(process.cwd(), flag('out'))`. The fix puts a root constant first: `path.resolve(REPO_ROOT, flag('out') ?? '...')`.
 * Known limits: an out flag read into a variable first and resolved later is not seen, nor is one that never reaches a
 * `resolve(` (a `path.join(flag('out'), ...)` alone); and a root constant is recognised by its name, as above.
 */
function relativeOut(source: string): string[] {
  const src = codeOnly(mask(source, false));
  const code = mask(src, true);
  const out: string[] = [];
  for (const m of code.matchAll(/\bresolve\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    if (!OUT_READ.test(src.slice(open + 1, callEnd(code, open))) || ROOT_CONSTANT.test(firstArg(code, open))) continue;
    const line = lineOf(src, open);
    out.push(`${line}: a relative --out resolved from the current directory: ${source.split('\n')[line - 1]?.trim()}`);
  }
  return out;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

const FILES = walk(SRC).map((p) => path.relative(SRC, p).split(path.sep).join('/')).sort();
const read = (rel: string): string => readFileSync(path.join(SRC, rel), 'utf8');

describe('the detector, on literal snippets', () => {
  it('flags an absolute home or temp literal in any quote, and not one in a comment or a relative path', () => {
    expect(findings(`const OUT_ROOT = '/Users/someone/dev/other-checkout/_coord/x';`)).toHaveLength(1);
    expect(findings(`const a = "/home/ci/out";`)).toHaveLength(1);
    expect(findings('const a = `/tmp/scratch/${label}`;')).toHaveLength(1);
    expect(findings(`const a = '/private/tmp/claude/x';`)).toHaveLength(1);
    expect(findings(`const a = '/var/folders/ab/T/x';`)).toHaveLength(1);
    expect(findings(`// see '/Users/someone/notes'\n * \`/private/tmp/x\`\nconst a = 1;`)).toEqual([]);
    expect(findings(`const a = 'tools/src/x'; const b = path.join(REPO_ROOT, 'assets/x');`)).toEqual([]);
  });

  it('flags path.resolve of a bare .superpowers default, and passes one anchored on a root constant', () => {
    expect(findings(`const out = path.resolve(flag('out', '.superpowers/wadi-look'));`)).toEqual([
      "1: a .superpowers default not anchored on a root constant (resolved with no root): const out = path.resolve(flag('out', '.superpowers/wadi-look'));",
    ]);
    expect(findings(`const out = path.resolve(\n  arg('out-dir', ".superpowers/x"),\n);`)).toHaveLength(1);
    // A root constant only anchors what comes after it: here the relative default is resolved first.
    expect(findings(`const out = path.resolve(arg('out', '.superpowers/a'), path.join(REPO_ROOT, 'b'));`)).toHaveLength(1);
    expect(findings(`const out = path.resolve(REPO_ROOT, arg('out', '.superpowers/ui-shots'));`)).toEqual([]);
    expect(findings(`const out = path.resolve(flag('out') ?? path.join(REPO_ROOT, '.superpowers/look'));`)).toEqual([]);
    expect(findings(`const out = path.resolve(REPO, arg(argv, 'out', path.join('.superpowers', 'art-captures', 'x')));`)).toEqual([]);
  });
});

describe('the detector, widened to every cwd-relative shape (GH-2468)', () => {
  it('flags each shape the five capture tools had, and names it', () => {
    // readability-captures, readability-gate-impact: `resolve` imported bare from node:path.
    expect(findings(`const OUT = resolve(arg('out', '.superpowers/readability'));`)).toEqual([
      "1: a .superpowers default not anchored on a root constant (resolved with no root): const OUT = resolve(arg('out', '.superpowers/readability'));",
    ]);
    // ground-captures: a bare string constant.
    expect(findings(`const DEFAULT_OUT = '.superpowers/ground/captures';`)).toEqual([
      "1: a .superpowers default not anchored on a root constant (a bare relative string): const DEFAULT_OUT = '.superpowers/ground/captures';",
    ]);
    // wreck-captures: a `??` default, outside any call.
    expect(findings(`const out = positional[0] ?? '.superpowers/wreck-captures';`)).toEqual([
      "1: a .superpowers default not anchored on a root constant (a bare relative string): const out = positional[0] ?? '.superpowers/wreck-captures';",
    ]);
    // death-captures: joined on the current directory.
    expect(findings(`const outRoot = arg('out', path.join(process.cwd(), '.superpowers', 'art-captures', 'x'));`)).toEqual([
      "1: a .superpowers default not anchored on a root constant (joined on process.cwd()): const outRoot = arg('out', path.join(process.cwd(), '.superpowers', 'art-captures', 'x'));",
    ]);
    expect(findings(`const a = join('.superpowers', 'x');`)).toEqual([
      "1: a .superpowers default not anchored on a root constant (joined with no root): const a = join('.superpowers', 'x');",
    ]);
    // dusk-read-captures: a `../` prefix, which assumed a run from tools/.
    expect(findings(`const OUT = path.resolve(arg('out', '../.superpowers/gh1403/run3'));`)).toHaveLength(1);
    expect(findings(`const a = './.superpowers/x';`)).toHaveLength(1);
    // Every quote, and a literal on a line of its own inside a call.
    expect(findings('const a = `.superpowers/${label}`;')).toHaveLength(1);
    expect(findings(`const a = f(\n  ".superpowers/x",\n);`)).toEqual([
      '2: a .superpowers default not anchored on a root constant (a bare relative string): ".superpowers/x",',
    ]);
  });

  it('passes each shape once it is anchored: a resolve or join enclosing the literal, with a root constant first', () => {
    expect(findings(`const OUT = resolve(ROOT, arg('out', '.superpowers/readability'));`)).toEqual([]);
    expect(findings(`const DEFAULT_OUT = path.join(REPO_ROOT, '.superpowers/ground/captures');`)).toEqual([]);
    expect(findings(`const out = path.resolve(REPO_ROOT, positional[0] ?? '.superpowers/wreck-captures');`)).toEqual([]);
    expect(findings(`const outRoot = path.resolve(REPO_ROOT, arg('out', path.join('.superpowers', 'art-captures', 'x')));`)).toEqual([]);
    // A root AFTER the literal anchors nothing; a root in a sibling call anchors nothing; parentheses closed before it do not count.
    expect(findings(`const a = path.join('.superpowers', REPO_ROOT);`)).toHaveLength(1);
    expect(findings(`f(REPO_ROOT); const a = g('.superpowers/x');`)).toHaveLength(1);
    expect(findings(`const a = g(h(REPO_ROOT), '.superpowers/x');`)).toHaveLength(1);
    // A root that is only somewhere in the call, not its first argument, or a call that is not resolve or join, anchors nothing.
    expect(findings(`const a = resolve(arg('root', ROOT_X), '.superpowers/x');`)).toHaveLength(1);
    expect(findings(`const a = f(REPO_ROOT, '.superpowers/x');`)).toHaveLength(1);
  });

  it('does not let a parenthesis in a string or a comment, or an enclosing function body, anchor a later literal', () => {
    // perf/value-census.ts and perf/backend-curve-gate.ts each hold an unbalanced `(` in a string: it once anchored the rest of the file.
    expect(findings(`const t = '(0, 2]';\nconst R = path.join(REPO_ROOT, 'a');\nconst B = '.superpowers/bad';`)).toHaveLength(1);
    expect(findings('const t = `(0-4]`;\nconst R = path.join(REPO_ROOT, "a");\nconst B = ".superpowers/bad";')).toHaveLength(1);
    expect(findings(`const a = 1; // (see\nconst R = path.join(REPO_ROOT, 'a'); const B = '.superpowers/b';`)).toHaveLength(1);
    expect(findings(`/*\n  (REPO_ROOT\n*/ const B = '.superpowers/b';`)).toHaveLength(1);
    expect(findings(`run(async () => { fs.mkdirSync(REPO_ROOT); const OUT = '.superpowers/x'; });`)).toHaveLength(1);
    expect(findings(`run(() => path.resolve(REPO_ROOT, '.superpowers/x'));`)).toEqual([]);
    // A `(` in a string that reads like an anchor, in the same call: only the masking stops it.
    expect(findings(`const B = f('path.join(REPO_ROOT, ', '.superpowers/x');`)).toHaveLength(1);
    // A literal in a callback body that is an argument of an anchoring join: the callback writes it, the join does not resolve it.
    expect(findings(`const o = path.join(REPO_ROOT, run(() => { fs.writeFileSync('.superpowers/x', d); return 'a'; }));`)).toHaveLength(1);
  });

  it('does not count a word that merely contains `.superpowers`, or one in a comment', () => {
    expect(findings(`const a = 'x.superpowers'; const b = 'my.superpowers/x';`)).toEqual([]);
    expect(findings(`// default '.superpowers/x'\n * '.superpowers/y'\nconst a = 1;`)).toEqual([]);
    expect(findings(`/*\n  default '.superpowers/x'\n*/ const a = 1; // or '.superpowers/y'`)).toEqual([]);
  });
});

describe('the census over tools/src (GH-2448)', () => {
  it('reads the whole tree, the anchored siblings included', () => {
    expect(FILES.length).toBeGreaterThan(400);
    for (const f of ['perf/atgm-captures.ts', 'perf/support-captures.ts', 'ui-review/shoot.ts', 'perf/aa-tracer-capture.ts', 'perf/grenade-captures.ts']) {
      expect(FILES).toContain(f);
    }
  });

  it('finds no absolute home or temp literal and no unanchored .superpowers default in any non-test file', () => {
    const exempt = new Set(EXEMPT.map((e) => `${e.file}\n${e.text}`));
    const found = FILES.flatMap((f) =>
      findings(read(f))
        .filter((line) => ![...exempt].some((k) => k.startsWith(`${f}\n`) && line.includes(k.slice(f.length + 1))))
        .map((line) => `${f}:${line}`),
    );
    expect(found).toEqual([]);
  });

  it('every named exemption still holds its text (a stale one is deleted)', () => {
    for (const e of EXEMPT) expect(read(e.file)).toContain(e.text);
  });
});

describe('a relative --out resolves from the repo root (GH-2681)', () => {
  it('flags every resolve whose first argument reads the out flag, whatever anchors the default', () => {
    // look-l1, look-l2, look-l3, key-art, defilade-25, hero-sheet, role-merge-ab, smoke-outline: the default anchored, the flag not.
    expect(relativeOut(`const OUT = path.resolve(flag('out') ?? path.join(REPO_ROOT, '.superpowers/look-l1'));`)).toEqual([
      "1: a relative --out resolved from the current directory: const OUT = path.resolve(flag('out') ?? path.join(REPO_ROOT, '.superpowers/look-l1'));",
    ]);
    // inf-kit-capture: a `--out=` slice.
    expect(relativeOut(`  else if (a.startsWith('--out=')) out = path.resolve(a.slice('--out='.length));`)).toHaveLength(1);
    // The seven scratch defaults: a bare `resolve` and a plain default; `arg(argv, ...)`; `--out-dir`; a call over two lines.
    expect(relativeOut(`const OUT = resolve(arg('out', 'tunnel-xray-out'));`)).toHaveLength(1);
    expect(relativeOut(`const o = resolve(arg(argv, "out", 'x'));`)).toHaveLength(1);
    expect(relativeOut(`const OUT = path.resolve(arg('out-dir', ''));`)).toHaveLength(1);
    expect(relativeOut(`const OUT = path.resolve(\n  flag('out') ?? 'x',\n);`)).toEqual([
      '1: a relative --out resolved from the current directory: const OUT = path.resolve(',
    ]);
  });

  it('passes the out flag once a root constant comes first, and ignores other flags, other roots, comments and strings', () => {
    expect(relativeOut(`const OUT = path.resolve(REPO_ROOT, flag('out') ?? '.superpowers/look-l1');`)).toEqual([]);
    expect(relativeOut(`const OUT = resolve(ROOT, arg('out', '.superpowers/tunnel-xray'));`)).toEqual([]);
    expect(relativeOut(`out = path.resolve(REPO_ROOT, a.slice('--out='.length));`)).toEqual([]);
    expect(relativeOut(`const p = path.resolve(arg('port', '5264')); const r = resolve(HERE, '../..');`)).toEqual([]);
    expect(relativeOut(`const r = path.resolve(arg('outline', 'x')); const q = resolve(flag('output'));`)).toEqual([]);
    expect(relativeOut(`// const OUT = path.resolve(flag('out'));\nconst a = 1;`)).toEqual([]);
    expect(relativeOut(`const s = "path.resolve(flag('out'))";`)).toEqual([]);
    // A root that is not the FIRST argument anchors nothing: resolve(a, b) resolves b against a. Nor does a non-root first.
    expect(relativeOut(`const OUT = path.resolve(flag('out') ?? 'x', REPO_ROOT);`)).toHaveLength(1);
    expect(relativeOut(`const OUT = resolve(process.cwd(), flag('out') ?? 'x');`)).toHaveLength(1);
    expect(relativeOut(`const OUT = path.resolve(HERE, '..', arg('out', 'x'));`)).toHaveLength(1);
    // The flag in a later argument, behind a root constant: anchored.
    expect(relativeOut(`const OUT = path.resolve(REPO_ROOT, 'tools', arg('out', 'x'));`)).toEqual([]);
  });

  it('the census: no tool under tools/src resolves a relative --out from the current directory, bar the named follow-ups', () => {
    const all = FILES.flatMap((f) => relativeOut(read(f)).map((line) => ({ f, line })));
    const named = [...RELATIVE_OUT_FOLLOW_UP, ...RELATIVE_OUT_ANCHORED_ELSEWHERE];
    const followed = (x: { f: string; line: string }): boolean => named.some((e) => e.file === x.f && x.line.includes(e.text));
    expect(all.filter((x) => !followed(x)).map((x) => `${x.f}:${x.line}`)).toEqual([]);
    // Not vacuous: the tree's findings are exactly the named entries, one each.
    expect(all.length).toBe(named.length);
  });

  it('every named follow-up still holds its text, and each is still a finding (a fixed one leaves the list)', () => {
    for (const e of [...RELATIVE_OUT_FOLLOW_UP, ...RELATIVE_OUT_ANCHORED_ELSEWHERE]) {
      expect(read(e.file)).toContain(e.text);
      expect(relativeOut(read(e.file)).some((l) => l.includes(e.text)), e.file).toBe(true);
    }
  });
});
