// GH-2576 (follow-up to GH-2564): a script decides whether it is main, or finds its root, from a real path, so a repo
// path with a space, a hash or a symlink in it still runs the check instead of exiting 0 having checked nothing.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isMain } from '../is-main.mjs';
import { repoRootOf } from './art-inspector/palette';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const TSX = join(REPO, 'tools', 'node_modules', '.bin', 'tsx'); // pnpm's unix shim: CI runs these on ubuntu, and macOS has it too

describe('isMain (tools/is-main.mjs)', () => {
  it('reads a path with a space, and one with a hash, as the entry script', () => {
    expect(isMain('file:///work/my%20repo/tools/x.mjs', '/work/my repo/tools/x.mjs')).toBe(true);
    expect(isMain('file:///work/repo%232/tools/x.mjs', '/work/repo#2/tools/x.mjs')).toBe(true);
  });
  it('reads a path with a percent sign, and one with a non-ASCII letter, as the entry script (GH-2591)', () => {
    expect(isMain('file:///work/100%25/tools/x.mjs', '/work/100%/tools/x.mjs')).toBe(true);
    expect(isMain('file:///work/r%C3%A9po/tools/x.mjs', '/work/r\u00e9po/tools/x.mjs')).toBe(true);
    expect(isMain('file:///work/%D7%A9%D7%9C%D7%95%D7%9D/x.mjs', '/work/\u05e9\u05dc\u05d5\u05dd/x.mjs')).toBe(true);
  });
  it('reads another script, or no script, as not the entry', () => {
    expect(isMain('file:///work/repo/tools/x.mjs', '/work/repo/tools/y.mjs')).toBe(false);
    expect(isMain('file:///work/repo/tools/x.mjs', undefined)).toBe(false);
  });
  it('reads a script reached through a symlinked folder as the entry (node realpaths only import.meta.url)', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'rl-gh2576-')));
    try {
      const real = join(base, 'real repo #2');
      mkdirSync(real);
      writeFileSync(join(real, 'x.mjs'), '');
      symlinkSync(real, join(base, 'link #2'));
      // What node hands a script run as `node "<base>/link #2/x.mjs"`: the URL of the real file, argv[1] as typed.
      expect(isMain(pathToFileURL(join(real, 'x.mjs')).href, join(base, 'link #2', 'x.mjs'))).toBe(true);
      expect(isMain(pathToFileURL(join(real, 'x.mjs')).href, join(base, 'link #2', 'y.mjs'))).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('repoRootOf (art-inspector/palette.ts): the root is a path, not a percent-encoded URL pathname', () => {
  it('decodes a space and a hash', () => {
    expect(repoRootOf('file:///work/my%20repo%20%232/tools/src/art-inspector/palette.ts')).toBe('/work/my repo #2');
  });
});

// Every gate here is run through a symlink named with a space and a hash, onto this very repo: argv[1] then names a
// path import.meta.url never spells (node realpaths the module, not argv), which is the shape every one of these
// guards used to read as "not main", exiting 0 with nothing checked.
describe('each script runs its work when reached through a path with a space, a hash and a symlink', () => {
  let base = '';
  let link = '';
  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'rl-gh2576-')));
    link = join(base, 'link #2');
    symlinkSync(REPO, link);
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));
  const run = (cmd: string, script: string): { status: number | null; out: string } => {
    const r = spawnSync(cmd, [join(link, script)], { encoding: 'utf8', cwd: REPO });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };

  it('validate_ui_palette.mjs checks the tree', () => {
    const r = run(process.execPath, 'tools/validate_ui_palette.mjs');
    expect(r.out).toMatch(/UI palette gate: \d+ file\(s\) clean/); // was: exit 0, no output at all
    expect(r.status).toBe(0);
  });
  it('validate_i18n.mjs checks the tree', () => {
    const r = run(process.execPath, 'tools/validate_i18n.mjs');
    expect(r.out).toContain('validate:i18n OK --');
    expect(r.status).toBe(0);
  });
  it('ci/gates-aggregate.mjs (the required check, swept in GH-2591) runs its CLI: with no command it says how to call it and exits 2', () => {
    const r = run(process.execPath, 'tools/ci/gates-aggregate.mjs');
    expect(r.out).toContain('usage: gates-aggregate.mjs');
    expect(r.status).toBe(2); // was: realpath on both sides, so this one already ran; it now goes through the shared isMain
  });
  it('ci/epoch-history-check.ts (its own inline guard: CI runs the base copy, so it imports nothing) asks for its base and exits 2', () => {
    const r = run(TSX, 'tools/src/ci/epoch-history-check.ts');
    expect(r.out).toContain('[epoch-history] pass --base=<ref>');
    expect(r.status).toBe(2); // a guard that read "not main" would exit 0 with no output
  }, 30_000);
  it('net/relay-capacity.ts (a basename guard before GH-2591) prints its report', () => {
    const r = run(TSX, 'tools/src/net/relay-capacity.ts');
    expect(r.status).toBe(0);
    expect(r.out).toContain('net:capacity: per match');
  }, 30_000);
  it('golden-diff/diff.ts runs its CLI: with no images it says how to call it and exits 2', () => {
    const r = run(TSX, 'tools/src/golden-diff/diff.ts');
    expect(r.out).toContain('usage: tsx tools/src/golden-diff/diff.ts');
    expect(r.status).toBe(2); // was: exit 0, no output at all
  }, 30_000);
  it('perf/three-units.ts starts its Node benchmark (its first line, then this test stops it)', async () => {
    // The full benchmark runs for minutes, so read its opening line and kill the child this test started.
    const child = spawn(TSX, [join(link, 'tools/src/perf/three-units.ts')], { cwd: REPO });
    let out = '';
    const ended = await new Promise<string>((done) => {
      const timer = setTimeout(() => done('timeout'), 60_000);
      child.stdout.on('data', (b: Buffer) => {
        out += b.toString();
        if (out.includes('[three-units] map=')) { clearTimeout(timer); done('started'); }
      });
      child.on('exit', () => { clearTimeout(timer); done('exited'); }); // was: exit 0 at once, no output at all
    });
    child.kill();
    expect(ended).toBe('started');
  }, 70_000);
});
