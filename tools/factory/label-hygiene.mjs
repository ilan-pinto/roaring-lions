// Label hygiene for finished issues (the lead, 17 Dec 2026: "in progress labels have not been removed after a task has
// been completed"). On that day 187 closed issues still said factory:building, 46 still said factory:in-review, 8 closed by
// hand still said status:in-progress, and 9 merged ones still said building, holding their `lock:` and the builder count.
//
// One rule, applied to one issue at a time: an issue that is FINISHED carries no label saying someone is working on it.
//   - closed (by anyone, for any reason)            -> no work label (WORK_LABELS) and no status:in-progress;
//                                                      closed AND status:done also drops status:in-dev (a cut-short run);
//   - open but merged (status:in-dev or status:done) -> no work label and no status:in-progress.
// It only ever REMOVES those labels. It never adds a label, closes, reopens, comments or touches any other label
// (lock:, risk:, prio:, lane:, factory:blocked, factory:awaiting-ruling stay), so it cannot mark work done that is not.
//
// Run by `.github/workflows/factory-label-hygiene.yml`:
//   node tools/factory/label-hygiene.mjs --issue=<n> [--apply]   # one issue, when it is closed
//   node tools/factory/label-hygiene.mjs --sweep [--apply]       # every finished issue still carrying such a label
// Dry run without --apply. Needs GITHUB_TOKEN and GITHUB_REPOSITORY. Node built-ins only.

import { appendFileSync } from 'node:fs';
import { DONE, IN_DEV, IN_PROGRESS, WORK_LABELS, github, removeLabel, workLabelsOf } from './promote-status.mjs';
import { isMain } from '../is-main.mjs';

/**
 * The labels to take off one issue, or [] when it is consistent. Pure.
 * @param {{ state: string, labels: readonly string[] }} issue
 * @returns {string[]}
 */
export function hygieneOf(issue) {
  const has = (l) => issue.labels.includes(l);
  const finished = issue.state === 'closed' || has(IN_DEV) || has(DONE);
  if (!finished) return [];
  const remove = [...workLabelsOf(issue.labels)];
  if (has(IN_PROGRESS)) remove.push(IN_PROGRESS);
  if (issue.state === 'closed' && has(DONE) && has(IN_DEV)) remove.push(IN_DEV);
  return remove;
}

/** The labels a sweep lists issues by: everything hygieneOf may remove, read closed, plus the merged states read open. */
export const SWEEP_QUERIES = [
  ...[...WORK_LABELS, IN_PROGRESS].map((label) => ({ state: 'closed', label })),
  { state: 'closed', label: IN_DEV },
  { state: 'open', label: IN_DEV },
  { state: 'open', label: DONE },
];

/**
 * Plan a sweep over the issues the queries returned (duplicates allowed). Pure.
 * @param {readonly { number: number, state: string, labels: readonly string[], isPr?: boolean }[]} issues
 * @returns {{ issue: number, remove: string[] }[]}
 */
export function planSweep(issues) {
  const seen = new Map();
  for (const i of issues) if (!i.isPr && !seen.has(i.number)) seen.set(i.number, i);
  return [...seen.values()]
    .map((i) => ({ issue: i.number, remove: hygieneOf(i) }))
    .filter((p) => p.remove.length > 0)
    .sort((a, b) => a.issue - b.issue);
}

async function listIssues(repo, token, state, label) {
  const all = [];
  for (let page = 1; ; page++) {
    const batch = (await github('GET', `/repos/${repo}/issues?state=${state}&labels=${encodeURIComponent(label)}&per_page=100&page=${page}`, token)) ?? [];
    for (const i of batch) all.push({ number: i.number, state: i.state, labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)), isPr: Boolean(i.pull_request) });
    if (batch.length < 100) return all;
  }
}

function summary(lines) {
  console.log(lines.join('\n'));
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  } catch {
    // the summary is a report; the console has it too
  }
}

async function main(argv) {
  const apply = argv.includes('--apply');
  const issueArg = argv.find((a) => a.startsWith('--issue='))?.slice('--issue='.length);
  const sweep = argv.includes('--sweep');
  const one = Number(issueArg);
  if (sweep === (issueArg !== undefined) || (!sweep && (!Number.isInteger(one) || one < 1))) {
    console.error('label-hygiene: give exactly one of --issue=<number> or --sweep');
    process.exit(1);
  }
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log('label-hygiene: no GITHUB_TOKEN/GITHUB_REPOSITORY, so nothing was read or changed.');
    if (apply) process.exit(1);
    return;
  }
  let plan;
  if (sweep) {
    const found = [];
    for (const q of SWEEP_QUERIES) found.push(...(await listIssues(repo, token, q.state, q.label)));
    plan = planSweep(found);
  } else {
    const i = await github('GET', `/repos/${repo}/issues/${one}`, token);
    plan = i && !i.pull_request ? planSweep([{ number: one, state: i.state, labels: i.labels.map((l) => l.name) }]) : [];
  }
  summary([
    `### Label hygiene (${sweep ? 'sweep' : `GH-${one}`})`,
    '',
    `${plan.length} issue(s) carry a label saying work is in hand although the issue is finished. ${apply ? 'Removing.' : 'Dry run: nothing changed.'}`,
    '',
    ...plan.map((p) => `- GH-${p.issue}: remove ${p.remove.join(', ')}`),
  ]);
  if (!apply) return;
  const failed = [];
  for (const p of plan) {
    try {
      for (const l of p.remove) await removeLabel(repo, p.issue, l, token);
    } catch (err) {
      failed.push(`GH-${p.issue}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    }
  }
  summary(['', `Done: ${plan.length - failed.length} of ${plan.length} issue(s) tidied.`]);
  if (failed.length) {
    summary(['', 'Writes that failed (the next run finishes them):', ...failed.map((f) => `- ${f}`)]);
    process.exit(1);
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`label-hygiene: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
