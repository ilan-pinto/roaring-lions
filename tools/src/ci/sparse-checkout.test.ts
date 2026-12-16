// GH-2546 round 2, item 1: gates-heldout, gates-playtest and the three determinism legs check out a SPARSE tree: everything but
// art/ (872 MB) and docs/ (327 MB), with docs/campaign/special_units/ and docs/campaign/staged_maps/ (the staged content the
// playtest's probes load) put back. actions/checkout fetches with `--filter=blob:none` for a sparse checkout, so only those blobs
// come down: 264 MB of the 1.46 GB tree.
//
// The risk is a job that reads a path the sparse tree leaves out and skips quietly instead of failing. What each job reads:
//   - its static import closure (tools/src/ci/import-closure.ts) holds no file the sparse tree leaves out;
//   - no string literal in that closure names a left-out path (a `join(ROOT, 'docs', ...)` is followed through its literal
//     segments), so a file read by path at run time is caught where it is spelled;
//   - measured once (GH-2546 round 2's commit message): the three jobs, run in a sparse clone with every fs call traced, read
//     nothing under art/ or docs/ outside the two staged folders, and passed (determinism 186 tests, held-out 3, playtest exit 0).
// Every other job keeps the full tree: gates-core's static part reads art/ (encode:meshes --check) and docs/ (the provenance
// register), and the visual and memory jobs serve the app, which loads GLBs from art/.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { job, steps } from './ci-yml';
import { REPO_ROOT, importClosure } from './import-closure';

const PATTERNS = ['/*', '!/art/', '!/docs/', '/docs/campaign/special_units/', '/docs/campaign/staged_maps/'];

/** Each sparse job, and the entry files of what it runs. */
const JOBS = {
  'gates-heldout': ['tools/src/tel_marum_heldout.test.ts', 'vitest.config.ts', 'vitest.setup.ts'],
  // tools/package.json: "playtest": "tsx src/backtest/playtest.ts"
  'gates-playtest': ['tools/src/backtest/playtest.ts'],
  // package.json: "test:determinism": "vitest run" over the three sim specs
  determinism: [
    'packages/sim/src/determinism.test.ts',
    'packages/sim/src/snapshot-witness.test.ts',
    'packages/sim/src/snapshot-witness-runtime.test.ts',
    'vitest.config.ts',
    'vitest.setup.ts',
  ],
} as const;

/**
 * Whether git's non-cone sparse checkout keeps `path` under `patterns`: the last pattern that matches decides, `!` excludes.
 * Only the forms ci.yml uses: `/*` (every top-level entry, and so everything) and an anchored directory `/a/b/`.
 */
function kept(path: string, patterns: readonly string[]): boolean {
  let keep = false;
  for (const raw of patterns) {
    const neg = raw.startsWith('!');
    const p = neg ? raw.slice(1) : raw;
    let hit: boolean;
    if (p === '/*') hit = true;
    else if (/^\/[^*?[\]]+\/$/.test(p)) hit = path.startsWith(p.slice(1));
    else throw new Error(`the sparse matcher does not know the pattern ${raw}`);
    if (hit) keep = !neg;
  }
  return keep;
}

/** The sparse patterns of the job's checkout step, or [] when its checkout is not sparse. */
function sparsePatterns(id: string): string[] {
  const co = steps(job(id)).find((s) => s.includes('uses: actions/checkout@'));
  if (!co || !co.includes('sparse-checkout: |')) return [];
  const lines = co.split('\n');
  const at = lines.findIndex((l) => l.trim() === 'sparse-checkout: |');
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (!/^ {12}\S/.test(l)) break;
    out.push(l.trim());
  }
  return out;
}

/**
 * Every path a string literal in `source` names under art/ or docs/: a literal that starts with `art/` or `docs/` (after any
 * `./` or `../`), and a bare `'art'` or `'docs'` segment followed by the literal segments of the same argument list
 * (`join(ROOT, 'docs', 'campaign', 'x')` -> `docs/campaign/x`). Comments are not tokens, so a path in a comment is not a read.
 */
function namedPaths(source: string): string[] {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source);
  const tokens: { kind: ts.SyntaxKind; text: string }[] = [];
  for (let k = scanner.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scanner.scan()) {
    tokens.push({ kind: k, text: k === ts.SyntaxKind.StringLiteral || k === ts.SyntaxKind.NoSubstitutionTemplateLiteral || k === ts.SyntaxKind.TemplateHead ? scanner.getTokenValue() : scanner.getTokenText() });
  }
  const isStr = (t: { kind: ts.SyntaxKind }) => t.kind === ts.SyntaxKind.StringLiteral || t.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral || t.kind === ts.SyntaxKind.TemplateHead;
  const out: string[] = [];
  tokens.forEach((t, i) => {
    if (!isStr(t)) return;
    const v = t.text.replace(/^(\.\.?\/)+/, '');
    if (/^(art|docs)\//.test(v)) out.push(v);
    else if (v === 'art' || v === 'docs') {
      const segs = [v];
      for (let j = i + 1; j + 1 < tokens.length && tokens[j].text === ',' && isStr(tokens[j + 1]); j += 2) segs.push(tokens[j + 1].text);
      out.push(segs.join('/'));
    }
  });
  return out;
}

describe('the sparse matcher (literal paths)', () => {
  it.each([
    ['packages/sim/src/sim.ts', true],
    ['README.md', true],
    ['data/units/kdf/inf_squad.json', true],
    ['assets/meshes/manifest.json', true],
    ['docs/campaign/special_units/e5/unit.json', true],
    ['docs/campaign/staged_maps/x/map.json', true],
    ['art/meshes/units/mbt_lavi.glb', false],
    ['docs/ASSET_PROVENANCE.md', false],
    ['docs/campaign/storyline.md', false],
    ['docs/campaign/special_units_extra/x.json', false],
  ] as const)('%s kept: %s', (path, want) => {
    expect(kept(path, PATTERNS)).toBe(want);
  });
  it('reads a path out of a join and out of a literal, and not out of a comment', () => {
    expect(namedPaths(`// docs/campaign/storyline.md\nconst a = join(ROOT, 'docs', 'campaign', 'special_units', 'e5');\nconst b = "art/meshes/x.glb";`)).toEqual([
      'docs/campaign/special_units/e5',
      'art/meshes/x.glb',
    ]);
  });
});

describe.each(Object.keys(JOBS) as (keyof typeof JOBS)[])('%s', (id) => {
  it('checks out exactly the sparse tree, non-cone', () => {
    expect(sparsePatterns(id)).toEqual(PATTERNS);
    const co = steps(job(id)).find((s) => s.includes('uses: actions/checkout@')) ?? '';
    expect(co).toContain('\n          sparse-checkout-cone-mode: false\n');
    // one checkout per job: a second, full one would undo the saving
    expect(steps(job(id)).filter((s) => s.includes('uses: actions/checkout@')).length).toBe(1);
  });
  const { files, unresolved } = importClosure(JOBS[id]);
  it('its static import closure is whole and lies inside the sparse tree', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(unresolved).toEqual([]);
    expect(files.filter((f) => !kept(f, PATTERNS))).toEqual([]);
  });
  it('no string literal in that closure names a path the sparse tree leaves out', () => {
    const named = files
      .filter((f) => /\.[cm]?[jt]sx?$/.test(f))
      .flatMap((f) => namedPaths(readFileSync(`${REPO_ROOT}/${f}`, 'utf8')).map((p) => `${f}: ${p}`));
    expect(named.filter((n) => !kept(n.slice(n.indexOf(': ') + 2), PATTERNS))).toEqual([]);
    // not vacuous: the playtest's probes do name the staged units, and the scan finds them
    if (id === 'gates-playtest') expect(named).toContain('tools/src/backtest/e5-probes.ts: docs/campaign/special_units/e5');
  });
});

it('no other job is sparse beyond the one-folder aggregates', () => {
  const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const jobsWithPatterns = [...ci.matchAll(/\n {2}([A-Za-z0-9_-]+):\n/g)].map((m) => m[1]).filter((id) => sparsePatterns(id).length > 0);
  expect(jobsWithPatterns.sort()).toEqual(Object.keys(JOBS).sort());
});
