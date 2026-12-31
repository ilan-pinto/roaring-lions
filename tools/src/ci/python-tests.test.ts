// GH-3315: every `tools/**/test_*.py` is run by a CI job, or is a named local-only exemption. Ten were run by nothing, two
// of them red on dev for weeks. What counts is what a ci.yml step RUNS (its `run:` text, with `pnpm <script>` followed into
// package.json), never a mention in a comment or a script nothing calls.
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CI_YML, job, jobIds, steps } from './ci-yml';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPTS = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;

/** Kept out of CI on purpose; each is run by the named package.json script, by hand. */
const LOCAL_ONLY: Readonly<Record<string, { script: string; why: string }>> = {
  'tools/backdrop/test_build_kit.py': { script: 'backdrop:test', why: 'the kit build tools: numpy only but minutes long, and kits are built locally' },
};

/** Every `test_*.py` under tools/, as a repo path. */
function pythonTests(dir = 'tools'): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = posix.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === '__pycache__' ? [] : pythonTests(path);
    return /^test_.*\.py$/.test(e.name) ? [path] : [];
  });
}

/** The shell text a step runs: the value of its `run:`, block or one line. Comment lines are not commands. */
function runText(step: string): string {
  const lines = step.split('\n').filter((l) => !/^\s*#/.test(l));
  const at = lines.findIndex((l) => /^ {6}(?:- | {2})run:/.test(l));
  if (at < 0) return '';
  const value = lines[at].replace(/^.*?run:\s*/, '');
  if (!/^[|>]-?$/.test(value)) return value;
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== '' && !l.startsWith('          ')) break;
    body.push(l);
  }
  return body.join('\n');
}

/** `command`, with every `pnpm <script>` of the root package.json followed into the script it runs. */
function expand(command: string, scripts: Readonly<Record<string, string>>, seen: ReadonlySet<string> = new Set()): string {
  const called = [...command.matchAll(/\bpnpm (?:run )?([A-Za-z][\w:-]*)/g)].map((m) => m[1]).filter((n) => n in scripts && !seen.has(n));
  return [command, ...called.map((n) => expand(scripts[n], scripts, new Set([...seen, n])))].join('\n');
}

/** Which of `files` the commands run: named after `python`/`python3`, or found by a `unittest discover -s <dir>`. */
function ranBy(files: readonly string[], commands: string): string[] {
  const direct = new Set([...commands.matchAll(/\bpython3? (?:-[A-Za-z] )*(tools\/[\w./-]+\.py)\b/g)].map((m) => m[1]));
  const discovered = [...commands.matchAll(/unittest discover -s (tools\/[\w./-]+)/g)].map((m) => `${m[1]}/`);
  return files.filter((f) => direct.has(f) || discovered.some((d) => f.startsWith(d)));
}

const CI_COMMANDS = expand(jobIds().flatMap((id) => steps(job(id)).map(runText)).join('\n'), SCRIPTS);

describe('the Python tests are run', () => {
  const files = pythonTests();

  it('the walk finds them, in tools/ and below it', () => {
    expect(files).toContain('tools/test_dimetric.py');
    expect(files).toContain('tools/textures/test_author_wetland_tiles.py');
    expect(files.length).toBeGreaterThan(30);
  });

  it('each is run by a CI job or is a named local-only exemption', () => {
    const run = new Set(ranBy(files, CI_COMMANDS));
    expect(files.filter((f) => !run.has(f) && !(f in LOCAL_ONLY))).toEqual([]);
  });

  it('an exemption lasts only while CI does not run the file and its script does', () => {
    for (const [file, { script }] of Object.entries(LOCAL_ONLY)) {
      expect(files, file).toContain(file);
      expect(ranBy([file], CI_COMMANDS), `${file} runs in CI now: delete its exemption`).toEqual([]);
      expect(ranBy([file], expand(SCRIPTS[script] ?? '', SCRIPTS)), `${script} no longer runs ${file}`).toEqual([file]);
    }
  });

  it('a mention is not a run', () => {
    const file = ['tools/test_x.py'];
    expect(ranBy(file, runText('      # python3 tools/test_x.py\n      - run: pnpm lint'))).toEqual([]);
    expect(ranBy(file, expand('pnpm lint', { lint: 'eslint .', unused: 'python3 tools/test_x.py' }))).toEqual([]);
    expect(ranBy(file, expand('pnpm validate:x -- --check', { 'validate:x': 'pnpm inner', inner: 'python3 tools/test_x.py' }))).toEqual(file);
    expect(ranBy(file, runText('      - name: a block\n        run: |\n          python3 tools/test_x.py\n'))).toEqual(file);
  });

  it('the step that runs them installs scipy, pinned, for itself', () => {
    const all = steps(job('gates-core'));
    const at = all.findIndex((s) => runText(s) === 'pnpm test:py');
    expect(at).toBeGreaterThan(0);
    expect(runText(all[at - 1])).toBe('pip install -r tools/ci/requirements-py-tests.txt');
    // No `if:`: they run whenever gates-core does, not behind a path filter.
    expect(all[at]).not.toMatch(/\bif:/);
    const pins = readFileSync(join(ROOT, 'tools/ci/requirements-py-tests.txt'), 'utf8').split('\n').filter((l) => l !== '' && !l.startsWith('#'));
    expect(pins).toEqual([expect.stringMatching(/^scipy==\d+\.\d+\.\d+$/)]);
    expect(CI_YML).not.toMatch(/pip install (?!-r )/);
  });
});
