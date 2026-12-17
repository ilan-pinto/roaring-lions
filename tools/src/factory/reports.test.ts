// The factory's report fetcher (design §0.1.1, step 5). Read only; literal fixtures, and a fake `gh` that records
// every call it is given.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPORTS, downloadArgs, latestRun, listArgs, section } from '../../factory/reports.mjs';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../../factory/reports.mjs', import.meta.url));
const WEEKLY = REPORTS[0];
const WATCH = REPORTS[1];

describe('the artifacts it reads are the ones the workflows upload', () => {
  for (const r of REPORTS) {
    it(`${r.workflow} uploads ${r.artifact} with ${r.file}`, () => {
      const yml = readFileSync(new URL(`../../../.github/workflows/${r.workflow}`, import.meta.url), 'utf8');
      expect(yml).toMatch(new RegExp(`uses: actions/upload-artifact@[0-9a-f]{40}[^\\n]*\\n\\s+with:\\n\\s+name: ${r.artifact}\\n\\s+path: ${r.file.replace('.', '\\.')}\\n`));
    });
  }
});

describe('the gh calls', () => {
  it('lists the latest successful run, with and without a repo', () => {
    expect(listArgs(WEEKLY)).toEqual(['run', 'list', '--workflow', 'factory-weekly-report.yml', '--status', 'success', '--limit', '1', '--json', 'databaseId,createdAt']);
    expect(listArgs(WATCH, 'o/r')).toEqual(['run', 'list', '--repo', 'o/r', '--workflow', 'factory-ci-watch.yml', '--status', 'success', '--limit', '1', '--json', 'databaseId,createdAt']);
  });

  it('downloads one named artifact of one run into a directory', () => {
    expect(downloadArgs(WATCH, 42, '/t/x', 'o/r')).toEqual(['run', 'download', '42', '--repo', 'o/r', '--name', 'factory-ci-watch', '--dir', '/t/x']);
  });

  it('takes the newest well-formed run, and null on anything else', () => {
    expect(latestRun('[{"databaseId":5,"createdAt":"2026-11-20T00:00:00Z"},{"databaseId":9,"createdAt":"2026-11-24T00:00:00Z"}]')).toEqual({ databaseId: 9, createdAt: '2026-11-24T00:00:00Z' });
    expect(latestRun('[{"databaseId":"9","createdAt":"2026-11-24T00:00:00Z"}]')).toBeNull();
    expect(latestRun('[]')).toBeNull();
    expect(latestRun('{}')).toBeNull();
    expect(latestRun('not json')).toBeNull();
  });

  it('writes a section for a report, a run with no artifact, and no run', () => {
    const run = { databaseId: 9, createdAt: '2026-11-24T00:00:00Z' };
    expect(section(WEEKLY, run, '# hi\n\n')).toBe('## Weekly CI report (report.md)\n\nrun 9 (2026-11-24T00:00:00Z)\n\n# hi\n');
    expect(section(WATCH, run, null)).toBe(
      '## CI watch (ci-watch.md)\n\nrun 9 (2026-11-24T00:00:00Z) has no factory-ci-watch artifact (it uploads only when it has something to say, and keeps it 7 days).\n',
    );
    expect(section(WATCH, null, null)).toBe('## CI watch (ci-watch.md)\n\nno successful run of factory-ci-watch.yml found.\n');
  });
});

describe('reports.mjs as a script, against a fake gh', () => {
  // The fake: logs its argv, answers `run list` per workflow, and on `run download` writes report.md (the weekly
  // artifact) or fails part way through the CI watch's, leaving a partial file that must not be printed.
  const fake = (dir: string, opts: { listFails?: boolean } = {}) => {
    const log = join(dir, 'calls.jsonl');
    const gh = join(dir, 'gh');
    writeFileSync(
      gh,
      `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
if (a[0] === 'run' && a[1] === 'list') {
  if (${opts.listFails ? 'true' : 'false'}) { process.stderr.write('HTTP 401'); process.exit(1); }
  const wf = a[a.indexOf('--workflow') + 1];
  process.stdout.write(JSON.stringify(wf === 'factory-weekly-report.yml' ? [{ databaseId: 11, createdAt: '2026-11-24T06:00:00Z' }] : [{ databaseId: 22, createdAt: '2026-11-25T08:00:00Z' }]));
  process.exit(0);
}
if (a[0] === 'run' && a[1] === 'download') {
  const d = a[a.indexOf('--dir') + 1];
  if (a[a.indexOf('--name') + 1] === 'factory-weekly-report') { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'report.md'), '# Weekly\\n\\nmain red share: low\\n'); process.exit(0); }
  // a download that fails part way: a partial file is left behind, and gh exits 1
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'ci-watch.md'), 'PARTIAL'); process.stderr.write('unexpected EOF'); process.exit(1);
}
process.exit(3);
`,
    );
    chmodSync(gh, 0o755);
    return { gh, log };
  };
  const calls = (log: string) => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[]);

  it('prints both sections, and calls only run list and run download', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reports-'));
    const { gh, log } = fake(dir);
    const tmpBefore = readdirSync(tmpdir()).filter((f) => f.startsWith('factory-reports-')).length;
    const r = spawnSync('node', [CLI, '--repo=o/r', `--gh=${gh}`], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(
      [
        '# Factory reports (read only)',
        '',
        '## Weekly CI report (report.md)',
        '',
        'run 11 (2026-11-24T06:00:00Z)',
        '',
        '# Weekly',
        '',
        'main red share: low',
        '',
        '## CI watch (ci-watch.md)',
        '',
        'run 22 (2026-11-25T08:00:00Z) has no factory-ci-watch artifact (it uploads only when it has something to say, and keeps it 7 days).',
        '',
      ].join('\n'),
    );
    const seen = calls(log);
    expect(seen.map((c) => c.slice(0, 2).join(' '))).toEqual(['run list', 'run download', 'run list', 'run download']);
    expect(seen[1].slice(0, 5)).toEqual(['run', 'download', '11', '--repo', 'o/r']);
    // its temporary directory is gone
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith('factory-reports-')).length).toBe(tmpBefore);
    expect(existsSync(join(dir, 'report.md'))).toBe(false);
    expect(r.stdout).not.toContain('PARTIAL');
  });

  it('exits 1, and prints no report, when gh cannot list', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reports-'));
    const { gh } = fake(dir, { listFails: true });
    const r = spawnSync('node', [CLI, `--gh=${gh}`], { encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('gh run list failed for factory-weekly-report.yml: HTTP 401');
  });

  it('runs no other gh subcommand, posts nothing and uses no shell', () => {
    const code = readFileSync(CLI, 'utf8')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    expect([...code.matchAll(/\bcall\(([a-zA-Z]+)\(/g)].map((m) => m[1]).sort()).toEqual(['downloadArgs', 'listArgs']);
    expect([...code.matchAll(/spawnSync\(/g)].length).toBe(1);
    expect(code).not.toMatch(/shell:|\bexec(Sync)?\(|\bfetch\(|'(issue|pr|api|comment|release|workflow)'|--method|POST|writeFileSync/);
    expect([...code.matchAll(/^\s*return \['run', '(\w+)'/gm)].map((m) => m[1])).toEqual(['list', 'download']);
  });
});
