// The code factory's report fetcher (design §0.1.1, step 5): READ ONLY. It downloads the latest weekly CI report and
// CI-watch artifacts through `gh` and prints them to stdout, so the PM can fold them into the private plan page.
//
//   node tools/factory/reports.mjs [--repo=<owner/name>] [--gh=<path to gh>]
//
// It runs exactly two gh subcommands, `gh run list` and `gh run download`, with fixed argv and no shell; a test pins
// that. It posts nothing, comments nowhere and writes no file but the artifacts, into a temporary directory that it
// removes before it exits. Without --repo, gh infers the repository from the checkout.
//
// Exit codes: 0 when it printed (a missing artifact is reported as a line, not a failure); 1 when gh cannot run.
//
// Node built-ins only.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The two artifacts, as the workflows upload them (pinned against the workflow files by a test). */
export const REPORTS = [
  { workflow: 'factory-weekly-report.yml', artifact: 'factory-weekly-report', file: 'report.md', title: 'Weekly CI report' },
  { workflow: 'factory-ci-watch.yml', artifact: 'factory-ci-watch', file: 'ci-watch.md', title: 'CI watch' },
];

const repoArgs = (repo) => (repo ? ['--repo', repo] : []);

/** argv for `gh run list`: the latest successful run of one workflow. */
export function listArgs(report, repo) {
  return ['run', 'list', ...repoArgs(repo), '--workflow', report.workflow, '--status', 'success', '--limit', '1', '--json', 'databaseId,createdAt'];
}

/** argv for `gh run download`: one named artifact of one run, into a directory. */
export function downloadArgs(report, runId, dir, repo) {
  return ['run', 'download', String(runId), ...repoArgs(repo), '--name', report.artifact, '--dir', dir];
}

/** The newest run from `gh run list --json databaseId,createdAt` output, or null. */
export function latestRun(stdout) {
  let runs;
  try {
    runs = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(runs)) return null;
  const ok = runs.filter((r) => Number.isInteger(r?.databaseId) && typeof r?.createdAt === 'string');
  ok.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok[0] ?? null;
}

/** One section of the output. */
export function section(report, run, body) {
  const head = `## ${report.title} (${report.file})`;
  if (!run) return `${head}\n\nno successful run of ${report.workflow} found.\n`;
  if (body === null) return `${head}\n\nrun ${run.databaseId} (${run.createdAt}) has no ${report.artifact} artifact (it uploads only when it has something to say, and keeps it 7 days).\n`;
  return `${head}\n\nrun ${run.databaseId} (${run.createdAt})\n\n${body.trimEnd()}\n`;
}

function main(argv) {
  const arg = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const repo = arg('repo');
  const gh = arg('gh') ?? 'gh';
  const call = (args) => spawnSync(gh, args, { encoding: 'utf8' });
  const dir = mkdtempSync(join(tmpdir(), 'factory-reports-'));
  const out = [];
  try {
    for (const report of REPORTS) {
      const list = call(listArgs(report, repo));
      if (list.error || list.status !== 0) {
        console.error(`reports: gh run list failed for ${report.workflow}: ${list.error ? list.error.message : (list.stderr ?? '').trim()}`);
        process.exitCode = 1;
        return;
      }
      const run = latestRun(list.stdout);
      let body = null;
      if (run) {
        const into = join(dir, report.artifact);
        const dl = call(downloadArgs(report, run.databaseId, into, repo));
        const file = join(into, report.file);
        if (dl.status === 0 && existsSync(file)) body = readFileSync(file, 'utf8');
      }
      out.push(section(report, run, body));
    }
    process.stdout.write(`# Factory reports (read only)\n\n${out.join('\n')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
