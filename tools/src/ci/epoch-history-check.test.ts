// GH-2278: sim-epoch.ts's history is append-only. The verdict on constructed edits of the REAL file, the CLI, a real git repository
// (the merge-base, and a base that moved after the branch was cut), and the ci.yml step itself, run through bash with `pnpm` stubbed.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EPOCH_FILE, historyLines, historyVerdict, realIo, runEpochHistoryCheck, type EpochHistoryIo } from './epoch-history-check';

const real = readFileSync(new URL('../../../packages/sim/src/sim-epoch.ts', import.meta.url), 'utf8');
const lines = real.split('\n');
const lastAt = lines.findIndex((l) => l.startsWith('export const SIM_EPOCH_RECORD')) - 1; // the last history line
const withLines = (f: (ls: string[]) => void): string => { const ls = [...lines]; f(ls); return ls.join('\n'); };
/** The real file with the first number in its last history line changed: the edit F2 is about. */
const editedLast = withLines((ls) => { ls[lastAt] = (ls[lastAt] ?? '').replace(/\d+/, (n) => String(Number(n) + 1)); });
const NEW_LINE = '// Epoch 9, fingerprint 123: a constructed line, appended.';
const appended = withLines((ls) => { ls.splice(lastAt + 1, 0, NEW_LINE); });

describe('historyVerdict (GH-2278)', () => {
  it('reads the real history: from "// History." to the line before the record, every line a comment', () => {
    const h = historyLines(real);
    expect(h).not.toBeNull();
    expect(h?.[0]).toMatch(/^\/\/ History\. Epoch 1, fingerprint /);
    expect(h?.at(-1)).toBe(lines[lastAt]);
    expect(h?.length).toBeGreaterThan(40);
  });

  it('the history against itself passes, with nothing appended', () => {
    expect(historyVerdict(real, real)).toEqual({ problems: [], appended: 0 });
  });

  it('RED: the number in the last history line edited', () => {
    expect(editedLast).not.toBe(real);
    const v = historyVerdict(real, editedLast);
    expect(v?.problems).toHaveLength(1);
    expect(v?.problems[0]).toMatch(new RegExp(`^history line ${lastAt - lines.findIndex((l) => l.startsWith('// History.')) + 1} was changed`));
  });

  it('an appended line passes, and so does a new record with its new line (what a pull request that moves the epoch writes)', () => {
    expect(historyVerdict(real, appended)).toEqual({ problems: [], appended: 1 });
    const moved = appended.replace(/export const SIM_EPOCH_RECORD = \{ epoch: \d+, fingerprint: \d+ \}/, 'export const SIM_EPOCH_RECORD = { epoch: 9, fingerprint: 123 }');
    expect(moved).not.toBe(appended);
    expect(historyVerdict(real, moved)).toEqual({ problems: [], appended: 1 });
  });

  it('RED: a line removed, a line inserted above the end, a line re-wrapped, a trailing space', () => {
    const first = lines.findIndex((l) => l.startsWith('// History.'));
    const removed = withLines((ls) => { ls.splice(lastAt, 1); });
    const inserted = withLines((ls) => { ls.splice(first + 1, 0, '// an inserted line'); });
    const rewrapped = withLines((ls) => { ls[lastAt - 1] = `${ls[lastAt - 1] ?? ''} ${(ls[lastAt] ?? '').slice(3)}`; ls.splice(lastAt, 1); });
    const spaced = withLines((ls) => { ls[first + 3] = `${ls[first + 3] ?? ''} `; });
    for (const head of [removed, inserted, rewrapped, spaced]) expect(historyVerdict(real, head)?.problems.length).toBeGreaterThan(0);
  });

  it('fails closed: a file whose markers cannot be found, or with a non-comment line inside the block, has no verdict', () => {
    expect(historyVerdict(real.replace('// History.', '// Hist.'), real)).toBeNull();
    expect(historyVerdict(real, real.replace('export const SIM_EPOCH_RECORD', 'const SIM_EPOCH_RECORD'))).toBeNull();
    expect(historyVerdict(real, withLines((ls) => { ls.splice(lastAt, 0, 'const sneaky = 1;'); }))).toBeNull();
  });
});

/** An io over fixed texts: `mergeBase` maps the ref, `show` returns the base text. */
function fakeIo(base: string | Error, head: string): EpochHistoryIo & { out: string[] } {
  const out: string[] = [];
  return {
    root: '/nowhere',
    out,
    log: (l) => out.push(l),
    err: (l) => out.push(l),
    mergeBase: (ref) => `mb(${ref})`,
    show: () => { if (base instanceof Error) throw base; return base; },
    read: () => head,
  };
}

describe('runEpochHistoryCheck (GH-2278)', () => {
  it('exit 1 on the edited last line, 0 on an appended one', () => {
    expect(runEpochHistoryCheck(['--base=origin/dev'], fakeIo(real, editedLast))).toBe(1);
    const io = fakeIo(real, appended);
    expect(runEpochHistoryCheck(['--base=origin/dev'], io)).toBe(0);
    expect(io.out.at(-1)).toBe('[epoch-history] PASS: the base\'s history is unchanged; 1 line(s) appended');
  });

  it('RED: the last line extended rather than a new line appended, and the FAIL line says to append a new // line', () => {
    const extended = withLines((ls) => { ls[lastAt] = `${ls[lastAt] ?? ''} And one more clause.`; });
    const io = fakeIo(real, extended);
    expect(runEpochHistoryCheck(['--base=origin/dev'], io)).toBe(1);
    expect(io.out.at(-1)).toMatch(/append a new \/\/ line after the last one; do not extend the last one\.$/);
  });

  it('no base (a push): skipped, out loud, as a notice on the run', () => {
    const io = fakeIo(real, editedLast); // even an edited file: there is nothing to compare it with
    expect(runEpochHistoryCheck(['--base='], io)).toBe(0);
    expect(io.out[0]).toMatch(/^::notice::epoch history check skipped: no pull request base/);
  });

  it('exit 2 with no --base at all, an unreadable base, or no history block', () => {
    expect(runEpochHistoryCheck([], fakeIo(real, real))).toBe(2);
    expect(runEpochHistoryCheck(['--base=origin/dev'], fakeIo(new Error('no such ref'), real))).toBe(2);
    expect(runEpochHistoryCheck(['--base=origin/dev'], fakeIo(real, 'export const SIM_EPOCH = 1;'))).toBe(2);
  });
});

describe('on a real git repository (GH-2278)', () => {
  const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  function repo(): { dir: string; write: (text: string) => void; commit: (msg: string) => void } {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'epoch-history-'));
    git(dir, 'init', '-q', '-b', 'dev');
    git(dir, 'config', 'user.email', 'test@example.invalid');
    git(dir, 'config', 'user.name', 'test');
    git(dir, 'config', 'commit.gpgsign', 'false');
    mkdirSync(path.join(dir, path.dirname(EPOCH_FILE)), { recursive: true });
    const write = (text: string): void => writeFileSync(path.join(dir, EPOCH_FILE), text);
    const commit = (msg: string): void => { git(dir, 'add', EPOCH_FILE); git(dir, 'commit', '-q', '-m', msg); };
    write(real);
    commit('base');
    return { dir, write, commit };
  }
  const quiet = (root: string): EpochHistoryIo => ({ ...realIo, root, log: () => undefined, err: () => undefined });

  it('RED on a branch that edits the last line; green on one that appends', () => {
    const r = repo();
    git(r.dir, 'checkout', '-q', '-b', 'edit');
    r.write(editedLast);
    r.commit('edit the last line');
    expect(runEpochHistoryCheck(['--base=dev'], quiet(r.dir))).toBe(1);
    git(r.dir, 'checkout', '-q', '-b', 'append', 'dev');
    r.write(appended);
    r.commit('append a line');
    expect(runEpochHistoryCheck(['--base=dev'], quiet(r.dir))).toBe(0);
  });

  it('a base that appended its own line after the branch was cut is not charged to the branch: the merge-base is the base', () => {
    const r = repo();
    git(r.dir, 'checkout', '-q', '-b', 'branch');
    r.write(appended);
    r.commit('the branch appends');
    git(r.dir, 'checkout', '-q', 'dev');
    r.write(withLines((ls) => { ls.splice(lastAt + 1, 0, '// a line dev appended meanwhile'); }));
    r.commit('dev appends');
    git(r.dir, 'checkout', '-q', 'branch'); // the PR head, as twin-check's GH-1939 fallback leaves it
    expect(runEpochHistoryCheck(['--base=dev'], quiet(r.dir))).toBe(0);
  });
});

describe('the ci.yml step (GH-2278)', () => {
  const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const at = ci.split('\n').findIndex((l) => l.trim() === '- name: Epoch history (append-only)');
  const step = ci.split('\n').slice(at, at + 4);

  it('runs on every event (no `if:`), after the twin check has fetched the base', () => {
    expect(at).toBeGreaterThan(0);
    expect(step.some((l) => l.trim().startsWith('if:'))).toBe(false);
    expect(ci.indexOf('- name: Twin check (same-PR rule)')).toBeLessThan(ci.indexOf('- name: Epoch history (append-only)'));
  });

  it('hands the tool origin/<base> on a pull request and an empty base on a push (its run line, through bash, pnpm stubbed)', () => {
    const run = step.find((l) => l.trim().startsWith('run: '))?.trim().slice('run: '.length);
    expect(run).toBeDefined();
    const bin = mkdtempSync(path.join(os.tmpdir(), 'epoch-step-'));
    writeFileSync(path.join(bin, 'pnpm'), '#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a"; done\n');
    chmodSync(path.join(bin, 'pnpm'), 0o755);
    const argsWith = (baseRef: string): string[] =>
      execFileSync('bash', ['-c', run ?? ''], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, BASE_REF: baseRef } }).trim().split('\n');
    expect(argsWith('dev').at(-1)).toBe('--base=origin/dev');
    expect(argsWith('').at(-1)).toBe('--base=');
    expect(argsWith('dev')).toContain('src/ci/epoch-history-check.ts');
  });
});
