// GH-1927: tools/ci/bless-scoped.mjs, the narrow write the bless workflow makes onto dev's tip. Every case is a literal directory pair (the capture and dev's tree);
// the workflow step that calls it is run for real in bless-commit-step.test.ts.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyScopedBless, blessedSet, changedPaths, main } from '../../ci/bless-scoped.mjs';
import { fileURLToPath } from 'node:url';

const ENV = 'linux-x64-swiftshader';

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'bless-scoped-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const read = (root: string, rel: string): string => readFileSync(path.join(root, rel), 'utf8');
const man = (header: Record<string, string>, scenarios: Record<string, string>): string =>
  JSON.stringify({ version: 1, envKey: ENV, ...header, scenarios: Object.fromEntries(Object.entries(scenarios).map(([k, v]) => [k, { sha256: v }])) }, null, 2) + '\n';

describe('changedPaths reads `git status --porcelain` lines under the baselines root', () => {
  it('modified, untracked, renamed and quoted lines, nothing outside the root', () => {
    const porcelain = [
      ` M tools/golden-baselines/${ENV}/aftermath.png`,
      `?? tools/golden-baselines/${ENV}/new.png`,
      `R  tools/golden-baselines/${ENV}/old.png -> tools/golden-baselines/${ENV}/renamed.png`,
      ` M "tools/golden-baselines/${ENV}/manifest.json"`,
      ' M packages/app/src/other.ts',
      '',
    ].join('\n');
    expect(changedPaths(porcelain)).toEqual([`${ENV}/aftermath.png`, `${ENV}/new.png`, `${ENV}/renamed.png`, `${ENV}/manifest.json`]);
  });
});

describe('blessedSet: the PNGs the capture changed, plus the scenarios the dispatcher named', () => {
  const stashFiles = [`${ENV}/aftermath.png`, `${ENV}/rubble.png`, `${ENV}/quiet.png`, `${ENV}/manifest.json`];
  it('the changed PNGs alone when the scenario input is blank', () => {
    expect(blessedSet({ changed: [`${ENV}/aftermath.png`, `${ENV}/manifest.json`], scenario: '', stashFiles })).toEqual({ pngs: [`${ENV}/aftermath.png`], envs: [ENV], missing: [] });
  });
  it('a named scenario whose picture is UNCHANGED against the ref is still blessed (the dispatcher asked for it)', () => {
    const r = blessedSet({ changed: [`${ENV}/manifest.json`], scenario: 'rubble, quiet', stashFiles });
    expect(r.pngs).toEqual([`${ENV}/quiet.png`, `${ENV}/rubble.png`]);
  });
  it('a named scenario the capture has no picture for is reported, never invented', () => {
    expect(blessedSet({ changed: [`${ENV}/manifest.json`], scenario: 'nope', stashFiles }).missing).toEqual(['nope']);
  });
});

describe('applyScopedBless writes only the blessed set onto dev', () => {
  // dev moved on: it holds a NEWER rubble than the capture's (the ref's) copy. The capture blessed aftermath.
  const captureFiles = {
    [`${ENV}/aftermath.png`]: 'aftermath-NEW',
    [`${ENV}/rubble.png`]: 'rubble-OLD',
    [`${ENV}/quiet.png`]: 'quiet-1',
    [`${ENV}/manifest.json`]: man({ commit: 'prsha', blessedAt: 'T2', reason: 'craters' }, { quiet: 'q1', aftermath: 'a-new', rubble: 'r-old' }),
  };
  const devFiles = {
    [`${ENV}/aftermath.png`]: 'aftermath-OLD',
    [`${ENV}/rubble.png`]: 'rubble-DEV',
    [`${ENV}/quiet.png`]: 'quiet-1',
    [`${ENV}/manifest.json`]: man({ commit: 'devsha', blessedAt: 'T1', reason: 'stones' }, { quiet: 'q1', aftermath: 'a-old', rubble: 'r-dev' }),
  };

  it('copies the blessed PNG and merges its manifest entry and the header; dev\'s other picture and entry are untouched', () => {
    const stash = tree(captureFiles);
    const target = tree(devFiles);
    const r = applyScopedBless({ stash, target, changed: [`${ENV}/aftermath.png`, `${ENV}/manifest.json`], scenario: 'aftermath' });
    expect(r.written).toEqual([`${ENV}/aftermath.png`]);
    expect(read(target, `${ENV}/aftermath.png`)).toBe('aftermath-NEW');
    expect(read(target, `${ENV}/rubble.png`)).toBe('rubble-DEV');
    expect(read(target, `${ENV}/quiet.png`)).toBe('quiet-1');
    const m = JSON.parse(read(target, `${ENV}/manifest.json`));
    expect(m.commit).toBe('prsha');
    expect(m.reason).toBe('craters');
    expect(m.scenarios.aftermath.sha256).toBe('a-new');
    expect(m.scenarios.rubble.sha256).toBe('r-dev');
    expect(Object.keys(m.scenarios)).toEqual(['quiet', 'aftermath', 'rubble']); // dev's order
    expect(read(target, `${ENV}/manifest.json`).endsWith('}\n')).toBe(true);
  });

  it('warns, and does not refuse, that rubble differs from dev outside the blessed set', () => {
    const r = applyScopedBless({ stash: tree(captureFiles), target: tree(devFiles), changed: [`${ENV}/aftermath.png`, `${ENV}/manifest.json`], scenario: 'aftermath' });
    expect(r.behind).toEqual([`${ENV}/rubble.png`]);
    expect(r.warnings.join('\n')).toContain('rubble.png');
    expect(r.warnings.join('\n')).toContain('exactly as dev has them');
  });

  it('an environment dev does not have is written whole', () => {
    const stash = tree({ [`${ENV}/a.png`]: 'a', [`${ENV}/b.png`]: 'b', [`${ENV}/manifest.json`]: man({ commit: 'c', blessedAt: 'T', reason: 'first' }, { a: 'sa', b: 'sb' }) });
    const target = tree({ 'README.md': 'x' });
    const r = applyScopedBless({ stash, target, changed: [`${ENV}/a.png`, `${ENV}/b.png`, `${ENV}/manifest.json`], scenario: '' });
    expect(r.wroteWhole).toEqual([ENV]);
    expect(read(target, `${ENV}/b.png`)).toBe('b');
    expect(read(target, `${ENV}/manifest.json`)).toBe(read(stash, `${ENV}/manifest.json`));
    expect(read(target, 'README.md')).toBe('x');
  });

  it('a header-only bless (no picture changed) writes the header and no picture', () => {
    const stash = tree({ ...captureFiles, [`${ENV}/rubble.png`]: 'rubble-OLD' });
    const target = tree(devFiles);
    const r = applyScopedBless({ stash, target, changed: [`${ENV}/manifest.json`], scenario: '' });
    expect(r.written).toEqual([]);
    expect(read(target, `${ENV}/rubble.png`)).toBe('rubble-DEV');
    const m = JSON.parse(read(target, `${ENV}/manifest.json`));
    expect(m.reason).toBe('craters');
    expect(m.scenarios.aftermath.sha256).toBe('a-old'); // dev's entry: nothing was blessed
  });

  it('a second environment the capture did not touch is never read or written', () => {
    const other = 'darwin-arm64-swiftshader';
    const stash = tree({ ...captureFiles, [`${other}/vehicle.png`]: 'ref-copy', [`${other}/manifest.json`]: man({ commit: 'x', blessedAt: 'T', reason: 'old' }, { vehicle: 'v-ref' }) });
    const target = tree({ ...devFiles, [`${other}/vehicle.png`]: 'dev-copy', [`${other}/manifest.json`]: man({ commit: 'y', blessedAt: 'T', reason: 'dev' }, { vehicle: 'v-dev' }) });
    applyScopedBless({ stash, target, changed: [`${ENV}/aftermath.png`, `${ENV}/manifest.json`], scenario: 'aftermath' });
    expect(read(target, `${other}/vehicle.png`)).toBe('dev-copy');
    expect(JSON.parse(read(target, `${other}/manifest.json`)).reason).toBe('dev');
  });
});

describe('the CLI as an entry point and its refusals (GH-1927 review follow-up)', { timeout: 60_000 }, () => {
  const REAL_DIR = path.dirname(fileURLToPath(new URL('../../ci/bless-scoped.mjs', import.meta.url)));
  it('runs when invoked through a symlinked path (macOS /var -> /private/var): with no arguments it prints the usage and exits 1, it does not fall silent with 0', () => {
    const link = path.join(mkdtempSync(path.join(os.tmpdir(), 'bless-link-')), 'ci-link');
    symlinkSync(REAL_DIR, link);
    const r = spawnSync(process.execPath, [path.join(link, 'bless-scoped.mjs')], { encoding: 'utf8' });
    expect(`${r.stdout}${r.stderr}`).toContain('usage: bless-scoped.mjs');
    expect(r.status).toBe(1);
  });
  it('fails when the changes file names paths but nothing was written (a path outside any environment): never a silent success', () => {
    const dir = tree({ 'stash/README.md': 'a', 'target/README.md': 'b', 'c.txt': ' M tools/golden-baselines/README.md\n' });
    const lines: string[] = [];
    const code = main([`--stash=${path.join(dir, 'stash')}`, `--target=${path.join(dir, 'target')}`, `--changes-file=${path.join(dir, 'c.txt')}`], { log: (l) => lines.push(l), err: (l) => lines.push(l) });
    expect(code).toBe(1);
    expect(lines.join('\n')).toContain('wrote nothing');
    expect(read(path.join(dir, 'target'), 'README.md')).toBe('b');
  });
});

describe('the CLI', () => {
  const quiet = () => {
    const lines: string[] = [];
    return { lines, io: { log: (l: string) => lines.push(l), err: (l: string) => lines.push(l) } };
  };
  it('refuses a missing argument, and a changes file that names nothing: it never widens a bless to the whole directory', () => {
    const a = quiet();
    expect(main([], a.io)).toBe(1);
    const dir = tree({ 'changes.txt': ' M packages/app/src/other.ts\n' });
    const b = quiet();
    expect(main([`--stash=${dir}`, `--target=${dir}`, `--changes-file=${path.join(dir, 'changes.txt')}`], b.io)).toBe(1);
    expect(b.lines.join('\n')).toContain('never silently widened');
  });
  it('prints workflow commands: a warning for the picture dev is ahead on', () => {
    const stash = tree({ [`${ENV}/aftermath.png`]: 'n', [`${ENV}/rubble.png`]: 'old', [`${ENV}/manifest.json`]: man({ commit: 'c', blessedAt: 'T', reason: 'r' }, { aftermath: 'a', rubble: 'ro' }) });
    const target = tree({ [`${ENV}/aftermath.png`]: 'o', [`${ENV}/rubble.png`]: 'dev', [`${ENV}/manifest.json`]: man({ commit: 'd', blessedAt: 'T0', reason: 'dr' }, { aftermath: 'ao', rubble: 'rd' }) });
    const changes = tree({ 'c.txt': ` M tools/golden-baselines/${ENV}/aftermath.png\n M tools/golden-baselines/${ENV}/manifest.json\n` });
    const c = quiet();
    expect(main([`--stash=${stash}`, `--target=${target}`, `--changes-file=${path.join(changes, 'c.txt')}`, '--named=aftermath'], c.io)).toBe(0);
    expect(c.lines.some((l) => l.startsWith('::warning title=Bless scoped::') && l.includes('rubble.png'))).toBe(true);
    expect(c.lines.some((l) => l.startsWith('bless-scoped: wrote 1 picture(s)'))).toBe(true);
  });
});
