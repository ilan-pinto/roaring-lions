// GH-2546 round 2: line-based readers for .github/workflows/ci.yml, shared by the tests that pin its path filters, its draft
// handling and its checkouts. ci.yml is plain block YAML: a job is a two-space key under `jobs:`, its fields sit at four
// spaces, its steps at six (`      - `). These read the file the tests import, so the text pinned is the text CI runs.
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';

export const CI_YML = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

/** The text of one top-level job of ci.yml (from its `  <id>:` line to the next job), or '' when there is none. */
export function job(id: string, ci: string = CI_YML): string {
  const at = ci.indexOf(`\n  ${id}:\n`);
  if (at < 0) return '';
  const next = ci.slice(at + 1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return ci.slice(at, next < 0 ? undefined : at + 1 + next);
}

/** Every job id under `jobs:`, in file order. */
export function jobIds(ci: string = CI_YML): string[] {
  const start = ci.indexOf('\njobs:\n');
  return [...ci.slice(start).matchAll(/\n {2}([A-Za-z0-9_-]+):\n/g)].map((m) => m[1]);
}

/** The job's steps, each as its own text, split at the six-space `- `. */
export function steps(jobText: string): string[] {
  const at = jobText.indexOf('\n    steps:\n');
  if (at < 0) return [];
  const body = jobText.slice(at + '\n    steps:\n'.length);
  return body.split(/\n(?= {6}- )/).filter((s) => s.startsWith('      - '));
}

/** The step of the `changes` job whose `- id:` is `id`, up to the next step or step comment. */
export function changesStep(id: string, ci: string = CI_YML): string {
  const text = job('changes', ci);
  const at = text.indexOf(`\n      - id: ${id}\n`);
  if (at < 0) return '';
  const next = text.slice(at + 1).search(/\n {6}(- |# )/);
  return text.slice(at, next < 0 ? undefined : at + 1 + next);
}

/** The globs of the filter `key:` inside one paths-filter step's `filters: |` block, in order; [] when absent. */
export function filterGlobs(stepText: string, key: string): string[] {
  const lines = stepText.split('\n');
  const head = lines.findIndex((l) => /^ {12}[a-z]+:$/.test(l) && l.trim() === `${key}:`);
  if (head < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(head + 1)) {
    const m = /^ {14}- '([^']+)'$/.exec(l);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

/**
 * One glob as dorny/paths-filter applies it: picomatch with `dot: true`, and a leading `!` inverts the match. node's
 * `path.posix.matchesGlob` (minimatch) agrees with it on every pattern ci.yml uses: the only dot segments (`.github`, `.claude`)
 * are named literally, never under a wildcard.
 */
export const globMatches = (path: string, glob: string): boolean =>
  glob.startsWith('!') ? !posix.matchesGlob(path, glob.slice(1)) : posix.matchesGlob(path, glob);

/**
 * Whether the `changes` job's output `key` reads 'true' for a pull request that changes `files`, as the output expression
 * combines its two steps: a file in the `filter` step's `key` list (dorny's default `some`), OR a file outside every glob of
 * the `unsafe` step's `key` list (`predicate-quantifier: every`, all negated).
 */
export function scopeRuns(key: string, files: readonly string[], ci: string = CI_YML): boolean {
  const reads = filterGlobs(changesStep('filter', ci), key);
  const safe = filterGlobs(changesStep('unsafe', ci), key);
  if (reads.length === 0 || safe.length === 0) throw new Error(`ci.yml has no \`${key}\` filter in both steps`);
  return files.some((f) => reads.some((g) => globMatches(f, g))) || files.some((f) => safe.every((g) => globMatches(f, g)));
}

/**
 * Evaluate a GitHub Actions expression (the text inside `${{ }}`) over a context, for the few operators ci.yml's conditions use:
 * `!=`, `==`, `&&`, `||`, `!`, parentheses, string literals, `true`/`false`/`null`, property paths and `cancelled()`.
 * Comparison is strict except that a missing property reads `null` (so `null != true`, as GitHub has it); `&&`/`||` return an
 * operand as GitHub does, so `a && 'true' || 'false'` reads as it does there.
 */
export function evaluate(expr: string, ctx: Record<string, unknown>, cancelled = false): unknown {
  const get = (p: string): unknown => {
    let v: unknown = ctx;
    for (const k of p.split('.')) {
      if (v === null || v === undefined || typeof v !== 'object') return null;
      v = (v as Record<string, unknown>)[k];
    }
    return v === undefined ? null : v;
  };
  const js = expr
    .replace(/cancelled\(\)/g, String(cancelled))
    .replace(/ != /g, ' !== ')
    .replace(/ == /g, ' === ')
    .replace(/\b(github|needs|env|matrix|steps)\.[A-Za-z0-9_.-]+/g, (m) => `__get(${JSON.stringify(m)})`);
  return new Function('__get', `return (${js});`)(get);
}
