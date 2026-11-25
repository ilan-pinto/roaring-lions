// release:align (design §9.6): one version on every surface. Every fixture is a literal written out by hand; each
// failure case changes ONE fact of the aligned release and expects exactly its own line to go false.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DERIVED, alignReport, formatReport, parseLsRemoteTags, tagFactFrom, type Facts } from '../../ci/release-align.mjs';

const BUMP = 'b'.repeat(40);
const CUT = 'c'.repeat(40);
const VITE = "const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));\nconst APP_BUILD = pkg.version;";
const DESKTOP = "const rootPkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));\nversion: rootPkg.version,";
const NOTES = { version: '0.135.0', units: [], rules: ['A rule.'], fixes: [] };
const BODY = '## Rules and features\n\n- A rule.\n';

const aligned = (): Facts => ({
  version: '0.135.0',
  mainVersion: '0.135.0',
  tag: { exists: true, type: 'tag', commit: BUMP },
  cutTag: { exists: true, type: 'tag', commit: CUT },
  bumpSubject: 'chore(release): v0.135.0 [skip ci]',
  promoted: CUT,
  release: { found: true, body: BODY },
  releaseNotes: { exists: true, version: '0.135.0', raw: NOTES },
  next: { exists: true, doc: { version: 'next', units: [], rules: [], fixes: [] } },
  derived: { 'packages/app/vite.config.ts': VITE, 'tools/desktop/build-local.mjs': DESKTOP },
  devVersion: '0.135.0',
  tip: { subject: 'chore(release): v0.135.0 [skip ci]', ahead: 0 },
});

const SURFACES = [
  'package.json on main', 'tag v0.135.0', 'tag cut/v0.135.0', 'GitHub release v0.135.0', 'release notes',
  'packages/app/vite.config.ts', 'tools/desktop/build-local.mjs', 'dev after the back-merge', "main's tip", 'deployed build',
];
/** The surfaces whose ok is false, in order. */
const failed = (f: Facts) => alignReport(f).lines.filter((l) => l.ok === false).map((l) => l.surface);

describe('alignReport', () => {
  it('gives every line ok for a fully aligned release, with the deployed line not checked', () => {
    const r = alignReport(aligned());
    expect(r.lines.map((l) => l.surface)).toEqual(SURFACES);
    expect(r.lines.map((l) => l.ok)).toEqual([true, true, true, true, true, true, true, true, true, null]);
    expect(r.ok).toBe(true);
    expect(r.lines[9].detail).toBe(
      'the lead deploys by hand: expected v0.135.0 at bbbbbbbbb; confirm after deploy');
  });

  it('flips only the tag line for a lightweight v<X> tag', () => {
    const f = aligned();
    f.tag = { exists: true, type: 'commit', commit: BUMP };
    expect(failed(f)).toEqual(['tag v0.135.0']);
    expect(alignReport(f).lines[1].detail).toBe('is commit, not annotated (--follow-tags drops it)');
  });

  it('flips only the tag line when v<X> is not on the bump commit', () => {
    const f = aligned();
    f.bumpSubject = 'feat: something else';
    expect(failed(f)).toEqual(['tag v0.135.0']);
  });

  it('flips only the cut line for a missing, lightweight or misplaced cut/v<X>', () => {
    const missing = aligned();
    missing.cutTag = { exists: false };
    expect(failed(missing)).toEqual(['tag cut/v0.135.0']);
    const light = aligned();
    light.cutTag = { exists: true, type: 'commit', commit: CUT };
    expect(failed(light)).toEqual(['tag cut/v0.135.0']);
    const wrong = aligned();
    wrong.cutTag = { exists: true, type: 'tag', commit: 'd'.repeat(40) };
    expect(failed(wrong)).toEqual(['tag cut/v0.135.0']);
  });

  it('flips only the release line for a missing release or a body that is not the render', () => {
    const missing = aligned();
    missing.release = { found: false };
    expect(failed(missing)).toEqual(['GitHub release v0.135.0']);
    const body = aligned();
    body.release = { found: true, body: '## Rules and features\n\n- Another rule.\n' };
    expect(failed(body)).toEqual(['GitHub release v0.135.0']);
  });

  it('flips only the notes line for a v<X>.json with the wrong version, or a next.json that is not empty', () => {
    const wrong = aligned();
    wrong.releaseNotes = { exists: true, version: '0.134.2', raw: NOTES };
    expect(failed(wrong)).toEqual(['release notes']);
    const next = aligned();
    next.next = { exists: true, doc: { version: 'next', units: [], rules: ['Left over.'], fixes: [] } };
    expect(failed(next)).toEqual(['release notes']);
  });

  it('flips only the notes line for a fragment left in next.d on main (Q8), and not for an empty next.d', () => {
    const left = aligned();
    left.next = { exists: true, doc: { version: 'next', units: [], rules: [], fixes: [] }, fragments: ['GH-5.json'] };
    expect(failed(left)).toEqual(['release notes']);
    const line = alignReport(left).lines.find((l) => l.surface === 'release notes');
    expect(line?.detail).toBe('data/release-notes/v0.135.0.json is 0.135.0, but next.d still has 1 fragment on main (GH-5.json)');
    const clean = aligned();
    clean.next = { exists: true, doc: { version: 'next', units: [], rules: [], fixes: [] }, fragments: [] };
    expect(failed(clean)).toEqual([]);
    expect(alignReport(clean).lines.find((l) => l.surface === 'release notes')?.detail).toBe(
      'data/release-notes/v0.135.0.json is 0.135.0; next.json is empty and next.d has no fragments',
    );
  });

  it('flips only the dev line when dev is behind main', () => {
    const f = aligned();
    f.devVersion = '0.134.2';
    expect(failed(f)).toEqual(['dev after the back-merge']);
  });

  it("flips only main's tip, and reports the count, when a commit landed after the bump", () => {
    const f = aligned();
    f.tip = { subject: 'feat: landed', ahead: 3 };
    expect(failed(f)).toEqual(["main's tip"]);
    expect(alignReport(f).lines[8].detail).toBe('is "feat: landed", not the bump commit: 3 commits after it');
  });

  it.each([
    ['packages/app/vite.config.ts', "const APP_BUILD = '0.135.0';"],
    ['tools/desktop/build-local.mjs', "const rootPkg = { version: '0.135.0' };"],
  ])('flips only %s when it no longer reads the root package.json', (surface, text) => {
    const f = aligned();
    f.derived = { ...f.derived, [surface]: text };
    expect(failed(f)).toEqual([surface]);
  });

  it('leaves the release line not checked, and the result passing, with no token', () => {
    const f = aligned();
    f.release = null;
    const r = alignReport(f);
    expect(r.lines[3].ok).toBeNull();
    expect(r.lines[3].detail).toBe('not checked: no GITHUB_TOKEN or GITHUB_REPOSITORY');
    expect(r.ok).toBe(true);
  });

  it('fails overall when any line is false, and prints one line per surface', () => {
    const f = aligned();
    f.devVersion = '0.134.2';
    f.release = null;
    const r = alignReport(f);
    expect(r.ok).toBe(false);
    const out = formatReport(r).split('\n');
    expect(out).toHaveLength(10);
    expect(out[3].startsWith('– GitHub release v0.135.0: not checked: no GITHUB_TOKEN')).toBe(true);
    expect(out[7]).toBe('✗ dev after the back-merge: origin/dev says 0.134.2, expected 0.135.0: main is not merged back');
  });
});

describe('the derived-surface patterns, against the real files', () => {
  it.each(DERIVED.map((d) => [d.surface, d.patterns] as const))('%s matches today\'s text', (surface, patterns) => {
    const text = readFileSync(new URL(`../../../${surface}`, import.meta.url), 'utf8');
    for (const p of patterns) expect(text).toMatch(p);
  });
});

describe('remote tags (a re-pointed remote tag is read as it is on the remote)', () => {
  const A = 'a'.repeat(40);
  const NEW = 'd'.repeat(40);
  const text = [
    `${A}\trefs/tags/v0.135.0`,
    `${BUMP}\trefs/tags/v0.135.0^{}`,
    `${NEW}\trefs/tags/cut/v0.135.0`,
    `${CUT}\trefs/tags/cut/v0.135.0^{}`,
    `${A}\trefs/tags/light`,
  ].join('\n');
  it('peels an annotated tag to its commit, and reads a lightweight one as a commit', () => {
    const tags = parseLsRemoteTags(text);
    expect(tagFactFrom(tags, 'v0.135.0')).toEqual({ exists: true, type: 'tag', commit: BUMP });
    expect(tagFactFrom(tags, 'cut/v0.135.0')).toEqual({ exists: true, type: 'tag', commit: CUT });
    expect(tagFactFrom(tags, 'light')).toEqual({ exists: true, type: 'commit', commit: A });
    expect(tagFactFrom(tags, 'v9.9.9')).toEqual({ exists: false });
  });
  it('a failed ls-remote is unknown (ok null), never a false failure', () => {
    const f = aligned();
    f.tag = tagFactFrom(null, 'v0.135.0');
    f.cutTag = tagFactFrom(null, 'cut/v0.135.0');
    expect(failed(f)).toEqual([]);
    const lines = alignReport(f).lines;
    expect([lines[1].ok, lines[2].ok]).toEqual([null, null]);
    expect(lines[1].detail).toContain('not checked');
  });
});
