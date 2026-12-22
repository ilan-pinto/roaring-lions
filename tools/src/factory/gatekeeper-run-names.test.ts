// GH-2405: the gatekeeper refuses a merge when any run it requires (REQUIRED_RUNS) or lets be skipped (SKIPPABLE_RUNS) is
// missing from the head's check runs, and nothing else ties those names to ci.yml: rename a job there and it refuses every
// PR, silently. This reads ci.yml, derives the check-run names its jobs produce, and holds every listed name to one of them.
//
// The derivation follows GitHub's naming, as dev's own check runs show it (e.g. `gates-test (1/4)`, `visual-scenes (1)`,
// `determinism (macos-latest)`):
//   - a job's check run is its `name:` when set, else its key;
//   - a matrix job gives one run per combination. If the name references `matrix.*` it is evaluated and used as is;
//     otherwise GitHub appends the combination's values, `<name or key> (<v1>, <v2>)`, in the matrix's key order;
//   - `${{ matrix.<key> }}` and `${{ strategy.job-total }}` are evaluated in a name.
// Out of scope, and REFUSED (it throws) rather than guessed: `include`/`exclude`, a matrix or matrix value given by an
// expression or as a mapping, any other expression in a name, a block-scalar name, anchors. A job that calls a reusable
// workflow (`caller / callee`) is not modelled, and neither is the single unexpanded run a matrix job skipped by its own
// `if:` reports. There is no YAML parser in the repository, so this reads the text, as the other workflow pins do.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REQUIRED_RUNS, SKIPPABLE_RUNS } from '../../factory/gatekeeper.mjs';

const CI = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

interface Job { key: string; name: string | null; matrix: [string, string[]][] | null }

/** A plain YAML scalar: quotes removed, a trailing comment dropped. Block scalars and empty values are refused. */
function scalar(raw: string, where: string): string {
  const v = raw.trim();
  const quoted = /^(['"])(.*)\1(\s+#.*)?$/.exec(v);
  if (quoted) return quoted[1] === "'" ? quoted[2].replace(/''/g, "'") : quoted[2];
  const plain = v.replace(/\s+#.*$/, '');
  if (plain === '' || /^[|>&*]/.test(plain)) throw new Error(`${where}: unsupported value ${JSON.stringify(v)}`);
  return plain;
}

/** The jobs of a workflow, read from its text: key, `name:` and a flow- or block-sequence matrix. */
function workflowJobs(text: string): Job[] {
  const lines = text.replace(/\r/g, '').split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
  if (start < 0) throw new Error('no top-level jobs: block');
  const jobs: Job[] = [];
  let job: Job | null = null;
  let inStrategy = false;
  let inMatrix = false;
  let listKey: string | null = null;
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (/^\S/.test(line)) break; // the next top-level key ends the jobs block
    const head = /^ {2}([A-Za-z_][\w-]*):\s*(#.*)?$/.exec(line);
    if (head) {
      job = { key: head[1], name: null, matrix: null };
      jobs.push(job);
      inStrategy = inMatrix = false;
      listKey = null;
      continue;
    }
    if (!job) throw new Error(`a line before any job: ${line}`);
    const at4 = /^ {4}([^\s:#][^:]*):(.*)$/.exec(line);
    if (at4) {
      inStrategy = at4[1] === 'strategy';
      inMatrix = false;
      listKey = null;
      if (at4[1] === 'name') job.name = scalar(at4[2], `${job.key}.name`);
      continue;
    }
    const at6 = /^ {6}([^\s:#-][^:]*):(.*)$/.exec(line);
    if (at6 && inStrategy) {
      inMatrix = at6[1] === 'matrix';
      listKey = null;
      if (inMatrix) {
        if (at6[2].replace(/\s+#.*$/, '').trim() !== '') throw new Error(`${job.key}: a matrix given by an expression is out of scope`);
        job.matrix = [];
      }
      continue;
    }
    if (!inMatrix || !job.matrix) continue;
    const at8 = /^ {8}([^\s:#-][^:]*):(.*)$/.exec(line);
    if (at8) {
      const key = at8[1];
      if (key === 'include' || key === 'exclude') throw new Error(`${job.key}: matrix ${key} is out of scope`);
      const value = at8[2].replace(/\s+#.*$/, '').trim();
      if (value === '') {
        job.matrix.push([key, []]);
        listKey = key;
        continue;
      }
      const flow = /^\[(.*)\]$/.exec(value);
      if (!flow || /[[\]{}]|\$\{\{/.test(flow[1])) throw new Error(`${job.key}: matrix.${key} is not a flat list of scalars`);
      const where = `${job.key}.matrix.${key}`;
      job.matrix.push([key, flow[1].split(',').map((s) => scalar(s, where))]);
      listKey = null;
      continue;
    }
    const item = /^ {10}- (.*)$/.exec(line);
    if (item && listKey) {
      if (/^[[{]|\$\{\{/.test(item[1].trim())) throw new Error(`${job.key}: matrix.${listKey} is not a flat list of scalars`);
      job.matrix[job.matrix.length - 1][1].push(scalar(item[1], `${job.key}.matrix.${listKey}`));
      continue;
    }
    if (/^ {8}/.test(line)) throw new Error(`${job.key}: unreadable matrix line ${JSON.stringify(line)}`);
  }
  return jobs;
}

/** Every combination of a matrix, its first key varying slowest. */
function combinations(matrix: [string, string[]][]): [string, string][][] {
  return matrix.reduce<[string, string][][]>((acc, [k, vs]) => acc.flatMap((c) => vs.map((v): [string, string][] => [...c, [k, v]])), [[]]);
}

/** Evaluate the two expressions a run name may hold here; anything else is refused. */
function interpolate(name: string, combo: [string, string][], total: number, key: string): string {
  return name.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expr: string) => {
    if (expr === 'strategy.job-total') return String(total);
    const m = /^matrix\.([\w-]+)$/.exec(expr);
    const hit = m ? combo.find(([k]) => k === m[1]) : undefined;
    if (!hit) throw new Error(`${key}: name expression \${{ ${expr} }} is out of scope`);
    return hit[1];
  });
}

/** The check-run names one job produces. */
function runNamesOf(job: Job): string[] {
  const base = job.name ?? job.key;
  if (!job.matrix) return [interpolate(base, [], 1, job.key)];
  const combos = combinations(job.matrix);
  const named = /\$\{\{[^}]*\bmatrix\./.test(base);
  return combos.map((c) => (named ? interpolate(base, c, combos.length, job.key) : `${interpolate(base, c, combos.length, job.key)} (${c.map(([, v]) => v).join(', ')})`));
}

/** The check-run names a workflow's jobs produce, in file order. */
function checkRunNames(text: string): string[] {
  return workflowJobs(text).flatMap(runNamesOf);
}

/** The names the gatekeeper requires or lets be skipped that `text` produces no run for. */
function missingRuns(text: string): string[] {
  const names = new Set(checkRunNames(text));
  return [...REQUIRED_RUNS, ...SKIPPABLE_RUNS].filter((n) => !names.has(n));
}

describe('checkRunNames (literal fixtures)', () => {
  it('a named job runs under its name, and a step name or a later top-level key does not leak in', () => {
    const wf = 'on: push\njobs:\n  build:\n    name: Build it  # a comment\n    runs-on: ubuntu-latest\n    steps:\n      - name: not a job\n        run: echo\npermissions:\n  name: nope\n';
    expect(checkRunNames(wf)).toEqual(['Build it']);
  });
  it('an unnamed job runs under its key', () => {
    expect(checkRunNames('jobs:\n  # a comment\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm lint\n')).toEqual(['lint']);
  });
  it('an unnamed matrix job with two values gives one run per value, its key and the value', () => {
    const wf = 'jobs:\n  test:\n    strategy:\n      fail-fast: false\n      matrix:\n        os: [ubuntu-latest, macos-latest]\n    runs-on: ${{ matrix.os }}\n';
    expect(checkRunNames(wf)).toEqual(['test (ubuntu-latest)', 'test (macos-latest)']);
  });
  it('a name that references the matrix is evaluated and gets no suffix (strategy.job-total too)', () => {
    const wf = 'jobs:\n  t:\n    name: shard (${{ matrix.shard }}/${{ strategy.job-total }})\n    strategy:\n      matrix:\n        shard: [1, 2]\n';
    expect(checkRunNames(wf)).toEqual(['shard (1/2)', 'shard (2/2)']);
  });
  it('a name that does not reference the matrix gets every value appended, first key slowest', () => {
    const wf = 'jobs:\n  t:\n    name: "Leg"\n    strategy:\n      matrix:\n        os:\n          - a\n          - \'b\'\n        node: [1, 2]\n';
    expect(checkRunNames(wf)).toEqual(['Leg (a, 1)', 'Leg (a, 2)', 'Leg (b, 1)', 'Leg (b, 2)']);
  });
  it('refuses the forms it does not model rather than guessing a name', () => {
    expect(() => checkRunNames('jobs:\n  t:\n    strategy:\n      matrix:\n        os: [a]\n        include:\n          - os: b\n')).toThrow(/include/);
    expect(() => checkRunNames('jobs:\n  t:\n    strategy:\n      matrix: ${{ fromJSON(needs.x.outputs.m) }}\n')).toThrow(/expression/);
    expect(() => checkRunNames('jobs:\n  t:\n    name: ${{ github.ref }}\n')).toThrow(/out of scope/);
    expect(() => checkRunNames('jobs:\n  t:\n    strategy:\n      matrix:\n        os: [${{ x }}]\n')).toThrow(/flat list/);
    expect(() => checkRunNames('on: push\n')).toThrow(/jobs/);
  });
});

describe('the gatekeeper\'s run names against ci.yml', () => {
  it('the lists are not empty (an empty list would pass anything)', () => {
    expect(REQUIRED_RUNS.length).toBeGreaterThan(0);
    expect(SKIPPABLE_RUNS.length).toBeGreaterThan(0);
  });
  it('every name the gatekeeper requires or lets be skipped is a check run some ci.yml job produces', () => {
    expect(missingRuns(CI)).toEqual([]);
  });
  // The falsifications, kept: an in-memory rename of a job in a copy of ci.yml (the file is never touched) must surface.
  it('renaming the determinism job is caught, all three legs', () => {
    const renamed = CI.replace(/^ {2}determinism:$/m, '  determinism-legs:');
    expect(renamed).not.toBe(CI);
    expect(missingRuns(renamed)).toEqual(['determinism (ubuntu-latest)', 'determinism (macos-latest)', 'determinism (windows-latest)']);
  });
  it('renaming gates is caught', () => {
    const renamed = CI.replace(/^ {2}gates:$/m, '  gates-all:');
    expect(renamed).not.toBe(CI);
    expect(missingRuns(renamed)).toEqual(['gates']);
  });
});
