// GH-2448: no tool under tools/src writes into a path that only exists on one machine, and no relative `.superpowers` default
// lands wherever the tool happens to be run from. Two capture tools once hard-coded a home-directory folder inside ANOTHER
// worktree as their output root, and four resolved `.superpowers/...` against the current directory, so a run from tools/
// (which is where `pnpm --filter @lions/tools exec` runs) wrote into tools/.superpowers. The convention is
// `path.resolve(REPO_ROOT, ...)` or `path.join(REPO_ROOT, '.superpowers', ...)`, as atgm-captures.ts and ui-review/shoot.ts do.
//
// The census reads every non-test .ts under tools/src. Comment lines are skipped (a doc comment may quote a path); code is not.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = path.dirname(fileURLToPath(import.meta.url));

/** A string literal (any quote) that starts with an absolute home or temp directory. */
const ABSOLUTE_HOME_OR_TEMP = /(['"`])(?:\/Users\/|\/home\/|\/root\/|\/tmp\/|\/private\/(?:tmp|var)\/|\/var\/folders\/)/;
/** A string literal that starts with `.superpowers`: a path relative to whatever directory resolves it. */
const SUPERPOWERS_LITERAL = /(['"`])\.superpowers\b/g;
/** A root constant. A `.superpowers` literal after one of these, inside the same call, is anchored. */
const ROOT_CONSTANT = /\b(?:[A-Z_]*ROOT|REPO)\b/;

/**
 * Named exemptions: a file that must hold such a string as an INPUT (a fixture), pinned by its path under tools/src and the exact
 * text. None today. An entry whose text is no longer in its file fails below, so a stale exemption is deleted, not carried.
 */
const EXEMPT: readonly { readonly file: string; readonly text: string }[] = [];

/** The source with comment lines blanked (line numbers kept). A line comment after code is kept: it can only add a finding. */
function codeOnly(src: string): string {
  return src
    .split('\n')
    .map((l) => (/^\s*(?:\/\/|\/\*|\*)/.test(l) ? '' : l))
    .join('\n');
}

const lineOf = (src: string, at: number): number => src.slice(0, at).split('\n').length;

/** The text of the call whose `(` is at `open`, up to its balancing `)`. */
function callText(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}

/** Every finding in one file's source: `<line>: <reason>`. */
function findings(source: string): string[] {
  const src = codeOnly(source);
  const out: string[] = [];
  src.split('\n').forEach((l, i) => {
    if (ABSOLUTE_HOME_OR_TEMP.test(l)) out.push(`${i + 1}: absolute home or temp path literal: ${l.trim()}`);
  });
  for (let at = src.indexOf('path.resolve('); at !== -1; at = src.indexOf('path.resolve(', at + 1)) {
    const call = callText(src, at + 'path.resolve'.length);
    for (const m of call.matchAll(SUPERPOWERS_LITERAL)) {
      if (!ROOT_CONSTANT.test(call.slice(0, m.index))) {
        out.push(`${lineOf(src, at)}: path.resolve of a .superpowers default not anchored on a root constant: ${call.split('\n')[0]?.trim()}`);
      }
    }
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
      "1: path.resolve of a .superpowers default not anchored on a root constant: (flag('out', '.superpowers/wadi-look'))",
    ]);
    expect(findings(`const out = path.resolve(\n  arg('out-dir', ".superpowers/x"),\n);`)).toHaveLength(1);
    // A root constant only anchors what comes after it: here the relative default is resolved first.
    expect(findings(`const out = path.resolve(arg('out', '.superpowers/a'), path.join(REPO_ROOT, 'b'));`)).toHaveLength(1);
    expect(findings(`const out = path.resolve(REPO_ROOT, arg('out', '.superpowers/ui-shots'));`)).toEqual([]);
    expect(findings(`const out = path.resolve(flag('out') ?? path.join(REPO_ROOT, '.superpowers/look'));`)).toEqual([]);
    expect(findings(`const out = path.resolve(REPO, arg(argv, 'out', path.join('.superpowers', 'art-captures', 'x')));`)).toEqual([]);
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
