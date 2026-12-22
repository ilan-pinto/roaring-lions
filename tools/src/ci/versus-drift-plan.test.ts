// GH-2950: when the weekly versus drift read runs, when it skips, and what its workflow may do. The skip is the dangerous half: a skip
// that should have been a read is a week of silence, so every doubt must come out as a read.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { changedSince, decide, lastRead, READ_PATHS, READ_PREFIX } from '../../ci/versus-drift-plan.mjs';
import { importClosure, REPO_ROOT } from './import-closure';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

describe('read or skip', () => {
  it('a scheduled run skips only when it knows nothing the check reads has changed', () => {
    expect(decide({ event: 'schedule', last: SHA, changed: [] }).run).toBe(false);
    expect(decide({ event: 'schedule', last: SHA, changed: ['data/units/mbt_lavi.json'] }).run).toBe(true);
  });
  it('no completed read, or a comparison that failed, is a read', () => {
    expect(decide({ event: 'schedule', last: null, changed: null }).run).toBe(true);
    expect(decide({ event: 'schedule', last: SHA, changed: null }).run).toBe(true);
  });
  it('a manual start always reads', () => {
    expect(decide({ event: 'workflow_dispatch', last: SHA, changed: [] }).run).toBe(true);
  });
  it('the skip names the read it stands on', () => {
    expect(decide({ event: 'schedule', last: SHA, changed: [], url: 'https://example.test/runs/2' }).reason).toMatch(/aaaaaaaaa.*warnings included.*https:\/\/example\.test\/runs\/2/);
  });
});

describe('the last completed read', () => {
  /** GitHub, as two lists: this workflow's successful runs, newest first, and each run's artifacts. */
  const github = (runs: { id: number; artifacts: string[] }[]) => {
    const asked: string[] = [];
    const get = (p: string): Promise<unknown> => {
      asked.push(p);
      const run = /\/actions\/runs\/(\d+)\/artifacts/.exec(p);
      return Promise.resolve(run ? { artifacts: runs.find((r) => r.id === Number(run[1]))?.artifacts.map((name) => ({ name })) ?? [] } : { workflow_runs: runs.map((r) => ({ id: r.id, html_url: `https://example.test/runs/${r.id}` })) });
    };
    return { get, asked };
  };
  it('is the newest run that left a read behind: a run that skipped left none', async () => {
    const g = github([{ id: 3, artifacts: [] }, { id: 2, artifacts: ['versus-drift-part-0', `versus-drift-read-${SHA}`] }, { id: 1, artifacts: [`versus-drift-read-${OTHER}`] }]);
    expect(await lastRead(g.get)).toEqual({ sha: SHA, url: 'https://example.test/runs/2' });
    expect(g.asked[0]).toBe('/actions/workflows/versus-drift.yml/runs?status=success&per_page=30');
  });
  it('is null when there is none, or when a name carries no full commit id', async () => {
    expect(await lastRead(github([]).get)).toBeNull();
    expect(await lastRead(github([{ id: 1, artifacts: ['versus-drift-read-abc', 'versus-drift-part-0'] }]).get)).toBeNull();
  });
});

describe('what counts as changed', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'versus-drift-plan-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]): string => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  const commit = (file: string, text: string): string => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
    git('add', '--', file);
    git('commit', '-q', '-m', file);
    return git('rev-parse', 'HEAD');
  };
  it('lists a sim, data or versus change since the read, and nothing else; an unknown commit is not an empty list', () => {
    git('init', '-q');
    const read = commit('packages/sim/src/tuning.ts', '1');
    commit('docs/a.md', '1');
    commit('packages/render/src/x.ts', '1');
    commit('packages/sim/src/tuning.test.ts', '1');
    commit('data/release-notes/next.json', '1');
    expect(changedSince(read, dir)).toEqual([]);
    commit('packages/sim/src/tuning.ts', '2');
    commit('data/versus/tel_marum.json', '1');
    expect(changedSince(read, dir)).toEqual(['data/versus/tel_marum.json', 'packages/sim/src/tuning.ts']);
    expect(changedSince(OTHER, dir)).toBeNull();
  }, 30_000);

  it('every file the check imports is on the list, but for words and one tool helper', () => {
    const listed = new Set(execFileSync('git', ['-C', REPO_ROOT, 'ls-files', '--', ...READ_PATHS], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n'));
    const closure = importClosure(['tools/src/backtest/versus-drift.ts']);
    expect(closure.unresolved).toEqual([]);
    expect(closure.files.length).toBeGreaterThan(200);
    // These reach the check through a shared module and carry text or markup, no rule of a game.
    expect(closure.files.filter((f) => !listed.has(f))).toEqual([
      'packages/app/src/i18n/en.json',
      'packages/app/src/i18n/format.ts',
      'packages/app/src/i18n/overlay-fetch.ts',
      'packages/app/src/i18n/t.ts',
      'packages/app/src/structure-text.ts',
      'packages/app/src/ui/escape-html.ts',
      'packages/app/src/ui/kit-sign.ts',
      'packages/app/src/unit-text.ts',
      'tools/is-main.d.mts',
    ]);
  }, 60_000);
});

describe('versus-drift.yml', () => {
  const text = readFileSync(new URL('../../../.github/workflows/versus-drift.yml', import.meta.url), 'utf8');
  const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  const job = (id: string): string => {
    const at = code.indexOf(`\n  ${id}:\n`);
    expect(at, id).toBeGreaterThan(0);
    const next = code.slice(at + 1).search(/\n {2}[a-z]+:\n/);
    return code.slice(at, next < 0 ? undefined : at + 1 + next);
  };
  it('runs on Wednesday night and by hand, and on no push or pull request, so it can block nothing', () => {
    expect(code).toMatch(/^on:\n {2}schedule:\n {4}- cron: '23 22 \* \* 3'\n {2}workflow_dispatch:\n/m);
    expect(code).not.toMatch(/^ {2}(push|pull_request|pull_request_target|workflow_run|merge_group):/m);
  });
  it('may read and nothing else, and holds no secret', () => {
    expect(code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1]).toBe('  contents: read\n  actions: read\n');
    expect(code.match(/permissions:/g)).toHaveLength(1);
    expect(code).not.toMatch(/secrets\./);
  });
  it('plays four parts of one commit, only when the plan says to read', () => {
    const play = job('play');
    expect(play).toContain("if: needs.plan.outputs.run == 'true'");
    expect(play).toContain('part: [0, 1, 2, 3]');
    expect(play).toContain('--shard=${{ matrix.part }}/4 ');
    expect(play).toContain('fail-fast: false');
    for (const id of ['play', 'read']) expect(job(id)).toContain('ref: ${{ needs.plan.outputs.sha }}');
  });
  it('judges after a failed part too, so a missing part is red, and records a read only when it finished', () => {
    const read = job('read');
    expect(read).toContain("if: ${{ !cancelled() && needs.plan.outputs.run == 'true' }}");
    expect(read).toContain('needs: [plan, play]');
    expect(read).toContain('--merge=drift-parts');
    expect(read).toContain('shell: bash');
    expect(read).toContain(`name: ${READ_PREFIX}\${{ needs.plan.outputs.sha }}`);
    expect(read).not.toMatch(/always\(\)|continue-on-error/);
    // Without it a re-run of the whole run fails on its first attempt's artifact.
    expect(code.match(/uses: actions\/upload-artifact/g)).toHaveLength(2);
    expect(code.match(/\n {10}overwrite: true\n/g)).toHaveLength(2);
  });
  /**
   * Every step's shell text: the rest of a `run:` line and, for a block (`run: |`), every line under it that is blank or
   * indented past the key. Both spellings of a step are read: `run:` under a named step and `- run:` as its first key.
   */
  const shellText = (yaml: string): string[] => {
    const lines = yaml.split('\n');
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const m = /^( *)(- )?run:(?: (.*))?$/.exec(lines[i] ?? '');
      if (!m) continue;
      const key = (m[1] ?? '').length + (m[2] ?? '').length;
      const body = [m[3] ?? ''];
      for (let k = i + 1; k < lines.length; k++) {
        const line = lines[k] ?? '';
        if (line.trim() !== '' && line.length - line.trimStart().length <= key) break;
        body.push(line);
      }
      out.push(body.join('\n'));
    }
    return out;
  };
  /** An expression that hands a shell an input or anything from the event, wherever in the expression it stands. */
  const TAINTED = /\$\{\{(?:(?!\}\}).)*\b(inputs|github)\./s;

  it('no input reaches a shell as text', () => {
    // The first lines, literal: the count is what says the reader still sees every step. Five steps, and the plan job's
    // output that happens to be called `run`.
    const runs = shellText(code);
    expect(runs.map((r) => r.split('\n')[0])).toEqual([
      '${{ steps.plan.outputs.run }}',
      'node tools/ci/versus-drift-plan.mjs',
      'pnpm install --frozen-lockfile',
      'pnpm versus:drift -- --shard=${{ matrix.part }}/4 --out=drift-part/part-${{ matrix.part }}.json --jobs=4',
      'pnpm install --frozen-lockfile',
      'pnpm versus:drift -- --merge=drift-parts | tee drift-read.txt',
    ]);
    for (const run of runs) expect(run).not.toMatch(TAINTED);
  });

  it('that check sees an input in every way a step can be written', () => {
    // The workflow with one more step put in after the first install, in each form. Exactly one step's text is refused
    // each time, and it is the new one; the file itself has none (above).
    const anchor = '      - run: pnpm install --frozen-lockfile\n';
    expect(code.split(anchor)).toHaveLength(3);
    const withStep = (step: string): string[] => shellText(code.replace(anchor, anchor + step)).filter((r) => TAINTED.test(r));
    const refused: Record<string, string> = {
      'a dash step': '      - run: echo ${{ inputs.ref }}\n',
      'a named step': '      - name: say\n        run: echo ${{ inputs.ref }}\n',
      'a dash block': '      - run: |\n          echo ok\n          echo ${{ inputs.ref }}\n',
      'a named block': '      - name: say\n        run: |\n          echo ok\n          echo ${{ inputs.ref }}\n',
      'a block with an empty line before it': '      - run: |\n          echo ok\n\n          echo ${{ inputs.ref }}\n',
      'a folded block': '      - run: >-\n          echo\n          ${{ inputs.ref }}\n',
      'the event spelling': '      - run: echo ${{ github.event.inputs.ref }}\n',
      'no spaces in the braces': '      - run: echo ${{inputs.ref}}\n',
      'inside a function call': "      - run: echo ${{ format('{0}', inputs.ref) }}\n",
    };
    for (const [name, step] of Object.entries(refused)) {
      const hit = withStep(step);
      expect(hit, name).toHaveLength(1);
      expect(hit[0], name).toMatch(/ref/);
    }
    // And it does not cry at what is not a shell: an input in `with:`, or in an `env:` a step reads by name.
    const allowed: Record<string, string> = {
      'an input under with': '      - uses: actions/checkout@v4\n        with:\n          ref: ${{ inputs.ref }}\n',
      'an input in env, read by name': '      - env:\n          REF: ${{ inputs.ref }}\n        run: echo "$REF"\n',
      'a step after a block is not part of it': '      - run: |\n          echo ok\n      - uses: x/y@v1\n        with:\n          ref: ${{ inputs.ref }}\n',
    };
    for (const [name, step] of Object.entries(allowed)) expect(withStep(step), name).toEqual([]);
  });
});
