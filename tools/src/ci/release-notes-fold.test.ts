// Q8 (24 Nov 2026): release-note fragments. The pure fold, the cut that folds and deletes them, and the validation of
// next.d/*.json. Every fixture is a literal; nothing is computed by the module under test.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { readNotes } from '../../decide_version.mjs';
import { foldNotes } from '../../ci/release-notes-fold.mjs';
import { releaseNotesFailures } from '../../validate_release_notes.mjs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ci/release-notes-md.mjs');
const NEXT = { version: 'next', units: ['Unit A.'], rules: ['Rule A.', 'Rule B.'], fixes: [] };
const frag = (name: string, doc: Record<string, unknown>) => ({ name, doc: { units: [], rules: [], fixes: [], ...doc } });

describe('foldNotes', () => {
  it('puts next.json first, then fragments by issue number, numerically (GH-9 before GH-10)', () => {
    const r = foldNotes(NEXT, [
      frag('GH-10.json', { rules: ['Rule from ten.'] }),
      frag('GH-9.json', { rules: ['Rule from nine.'], units: ['Unit from nine.'] }),
      frag('GH-100.json', { fixes: ['Fix from a hundred.'] }),
    ]);
    expect(r.rules).toEqual(['Rule A.', 'Rule B.', 'Rule from nine.', 'Rule from ten.']);
    expect(r.units).toEqual(['Unit A.', 'Unit from nine.']);
    expect(r.fixes).toEqual(['Fix from a hundred.']);
    expect(r.fromFragments).toBe(4);
    expect(r.duplicates).toEqual([]);
  });
  it('drops an exact duplicate within a section (the first stays) and reports it, text untouched', () => {
    const r = foldNotes(NEXT, [
      frag('GH-2.json', { rules: ['Rule B.', 'New  rule with  double spaces.'] }),
      frag('GH-3.json', { rules: ['New  rule with  double spaces.', 'Rule b.'], fixes: ['Rule A.'] }),
    ]);
    expect(r.rules).toEqual(['Rule A.', 'Rule B.', 'New  rule with  double spaces.', 'Rule b.']);
    expect(r.fixes).toEqual(['Rule A.']);
    expect(r.duplicates).toEqual([
      { section: 'rules', entry: 'Rule B.', from: 'GH-2.json' },
      { section: 'rules', entry: 'New  rule with  double spaces.', from: 'GH-3.json' },
    ]);
  });
  it('with no fragments, or empty ones, returns next.json unchanged', () => {
    expect(foldNotes(NEXT, [])).toEqual({ units: ['Unit A.'], rules: ['Rule A.', 'Rule B.'], fixes: [], duplicates: [], fromFragments: 0 });
    expect(foldNotes(NEXT, [frag('GH-1.json', {})]).rules).toEqual(['Rule A.', 'Rule B.']);
    expect(foldNotes(null, [frag('GH-1.json', { fixes: ['F.'] })]).fixes).toEqual(['F.']);
  });
  it('refuses a name that is not GH-<digits>.json, naming it', () => {
    expect(() => foldNotes(NEXT, [frag('notes.json', {})])).toThrow(/notes\.json/);
  });
});

describe('the cut with fragments', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'release-notes-fold-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = (d: string, v: string) => execFileSync('node', [SCRIPT, 'cut', `--version=${v}`, `--dir=${d}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  it('folds into vX.json, writes a fresh next.json, deletes the fragments and keeps .gitkeep', () => {
    mkdirSync(path.join(dir, 'next.d'), { recursive: true });
    writeFileSync(path.join(dir, 'v0.140.0.json'), '{\n  "version": "next",\n  "units": [],\n  "rules": ["Rule A."],\n  "fixes": []\n}\n');
    writeFileSync(path.join(dir, 'next.d', 'GH-10.json'), '{"rules":["Rule ten."],"units":[],"fixes":[]}');
    writeFileSync(path.join(dir, 'next.d', 'GH-9.json'), '{"$comment":"x","rules":["Rule A.","Rule nine."],"units":[],"fixes":["Fix nine."]}');
    run(dir, '0.140.0');
    expect(readFileSync(path.join(dir, 'v0.140.0.json'), 'utf8')).toBe(
      '{\n  "version": "0.140.0",\n  "units": [],\n  "rules": [\n    "Rule A.",\n    "Rule nine.",\n    "Rule ten."\n  ],\n  "fixes": [\n    "Fix nine."\n  ]\n}\n',
    );
    expect(readFileSync(path.join(dir, 'next.json'), 'utf8')).toBe('{\n  "version": "next",\n  "units": [],\n  "rules": [],\n  "fixes": []\n}\n');
    expect(readdirSync(path.join(dir, 'next.d'))).toEqual(['.gitkeep']);
  });
  it('with no fragments (even with next.d present) is byte-identical to the cut before Q8', () => {
    const d = path.join(dir, 'plain');
    mkdirSync(path.join(d, 'next.d'), { recursive: true });
    writeFileSync(path.join(d, 'next.d', '.gitkeep'), '');
    writeFileSync(path.join(d, 'v0.140.1.json'), '{\n  "version": "next",\n  "units": [],\n  "rules": [],\n  "fixes": ["Saves load faster."]\n}\n');
    run(d, '0.140.1');
    expect(readFileSync(path.join(d, 'v0.140.1.json'), 'utf8')).toBe(
      '{\n  "version": "0.140.1",\n  "units": [],\n  "rules": [],\n  "fixes": ["Saves load faster."]\n}\n',
    );
    expect(readFileSync(path.join(d, 'next.json'), 'utf8')).toBe('{\n  "version": "next",\n  "units": [],\n  "rules": [],\n  "fixes": []\n}\n');
    expect(existsSync(path.join(d, 'next.d', '.gitkeep'))).toBe(true);
  });
});

describe('validating fragments', () => {
  const next = { file: 'data/release-notes/next.json', doc: { version: 'next', units: [], rules: [], fixes: [] } };
  const fragFile = (name: string, doc: unknown) => ({ file: `data/release-notes/next.d/${name}`, doc });
  it('passes a good fragment, with or without "version": "next"', () => {
    expect(releaseNotesFailures([next, fragFile('GH-5.json', { units: [], rules: ['Smoke now blocks sight.'], fixes: [] })])).toEqual([]);
    expect(releaseNotesFailures([next, fragFile('GH-5.json', { version: 'next', units: [], rules: [], fixes: [] })])).toEqual([]);
  });
  it('names a bad file name', () => {
    const f = releaseNotesFailures([next, fragFile('fix-smoke.json', { units: [], rules: [], fixes: [] })]);
    expect(f).toEqual(['data/release-notes/next.d/fix-smoke.json: a release-notes fragment must be named GH-<issue>.json']);
  });
  it('names a fragment holding a filter-gate word, and a real version', () => {
    const f = releaseNotesFailures([next, fragFile('GH-6.json', { units: [], rules: ['The admin page is new.'], fixes: [] })]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/^data\/release-notes\/next\.d\/GH-6\.json: rules\[0\] holds the denylisted word "admin"/);
    expect(releaseNotesFailures([next, fragFile('GH-7.json', { version: '0.1.0', units: [], rules: [], fixes: [] })])[0]).toMatch(/GH-7\.json: "version" is "0\.1\.0"/);
  });
});

describe('the version decision reads the fold', () => {
  it('a fragment holding a rule makes the notes a minor, where next.json alone is empty', () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), 'release-notes-dv-'));
    try {
      mkdirSync(path.join(repo, 'data/release-notes/next.d'), { recursive: true });
      writeFileSync(path.join(repo, 'data/release-notes/next.json'), '{"version":"next","units":[],"rules":[],"fixes":[]}');
      writeFileSync(path.join(repo, 'data/release-notes/next.d/GH-3.json'), '{"units":[],"rules":["A rule."],"fixes":[]}');
      const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=n', ...a], { cwd: repo, stdio: 'ignore' });
      git('init', '-q');
      git('add', '.');
      git('commit', '-qm', 'x');
      expect(readNotes(repo, 'HEAD')).toEqual({ version: 'next', units: [], rules: ['A rule.'], fixes: [] });
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
