// The issue-status flip at a merge into dev (the lead, 2 Dec 2026): an issue whose PR is merged to dev is DONE for its
// week and READY FOR THE NEXT RELEASE, so it trades status:in-progress for status:in-dev. It stays open: only the
// promotion to main closes it (promote-status.mjs, which then trades status:in-dev for status:done).
//
// Run by `.github/workflows/factory-dev-status.yml` when a PR into dev is merged:
//   1. the issues the PR's BODY closes (`Closes GH-NNN`, the PR template's line; the same reader as promote-status);
//   2. each such open issue the factory marked as in work, by status:in-progress or by any factory work label (GH-2959:
//      a slice labelled factory:building alone was skipped for good), gets status:in-dev and loses status:in-progress (an
//      issue left with both by a partly failed run has the swap finished on a re-run);
//   3. and loses every factory work label (WORK_LABELS: building, verifying, in-review, approved, on-train,
//      ready-to-build; the lead, 17 Dec): merged work is no longer held by a builder, and a stale `building` held its
//      `lock:` and inflated the builder count.
// An issue not in work, already in dev, done, closed, missing or a PR is SKIPPED and listed, never guessed at.
//
//   node tools/factory/dev-status.mjs --pr=<n>            # dry run: print the plan, change nothing
//   node tools/factory/dev-status.mjs --pr=<n> --apply    # needs GITHUB_TOKEN and GITHUB_REPOSITORY
//
// Node built-ins only (fetch is global in Node 22), so the workflow needs no `pnpm install`.

import { appendFileSync } from 'node:fs';
import { DONE, IN_DEV, IN_PROGRESS, closingRefsOf, github, removeLabel, workLabelsOf } from './promote-status.mjs';
import { isMain } from '../is-main.mjs';

/**
 * What a dev merge flips. `pr` is the merged PR; `issues` maps each issue number the body closes to its state now. Pure.
 * @param {{ number: number, body?: string | null }} pr
 * @param {ReadonlyMap<number, { number: number, state: string, labels: string[], isPr?: boolean }>} issues
 */
export function planDevFlip(pr, issues) {
  const flip = [];
  const skipped = [];
  for (const n of closingRefsOf(pr.body).filter((x) => x !== pr.number)) {
    const issue = issues.get(n);
    if (!issue) skipped.push({ issue: n, why: 'not found' });
    else if (issue.isPr) skipped.push({ issue: n, why: 'is a pull request, not an issue' });
    else if (issue.state !== 'open') skipped.push({ issue: n, why: 'already closed' });
    else if (issue.labels.includes(DONE)) skipped.push({ issue: n, why: `already ${DONE}` });
    // A re-run after a partial write (in-dev added, in-progress not yet removed) finishes the swap rather than skipping it.
    else if (issue.labels.includes(IN_DEV)) {
      const removeWork = workLabelsOf(issue.labels);
      if (issue.labels.includes(IN_PROGRESS) || removeWork.length) flip.push({ issue: n, addInDev: false, removeWork });
      else skipped.push({ issue: n, why: `already ${IN_DEV}` });
    }
    // The same safety rule as promote-status (steward review of PR 1865): a PR body edited after the merge can name only
    // an issue that was already in work.
    else if (!issue.labels.includes(IN_PROGRESS) && workLabelsOf(issue.labels).length === 0)
      skipped.push({ issue: n, why: `no factory work label and not ${IN_PROGRESS} (label it by hand if it is done)` });
    else flip.push({ issue: n, addInDev: true, removeWork: workLabelsOf(issue.labels) });
  }
  return { flip, skipped };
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
  const prNumber = Number(argv.find((a) => a.startsWith('--pr='))?.slice('--pr='.length));
  if (!Number.isInteger(prNumber) || prNumber < 1) {
    console.error('dev-status: --pr=<number> is required');
    process.exit(1);
  }
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log('dev-status: no GITHUB_TOKEN/GITHUB_REPOSITORY, so nothing was read or changed.');
    if (apply) process.exit(1);
    return;
  }
  const pr = await github('GET', `/repos/${repo}/pulls/${prNumber}`, token);
  if (!pr) throw new Error(`PR ${prNumber} not found`);
  if (!pr.merged_at || pr.base?.ref !== 'dev') {
    console.log(`dev-status: PR ${prNumber} is not merged into dev; nothing to do.`);
    return;
  }
  const issues = new Map();
  for (const n of closingRefsOf(pr.body)) {
    const issue = await github('GET', `/repos/${repo}/issues/${n}`, token);
    if (issue) issues.set(n, { number: n, state: issue.state, labels: issue.labels.map((l) => l.name), isPr: Boolean(issue.pull_request) });
  }
  const plan = planDevFlip({ number: prNumber, body: pr.body }, issues);
  summary([
    `### Issue status after PR ${prNumber} merged into dev`,
    '',
    apply ? 'Applied.' : 'Dry run: nothing changed.',
    '',
    ...plan.flip.map((f) => `- GH-${f.issue} -> ${IN_DEV} (ready for the next release)${f.addInDev ? '' : ': finishing an earlier run'}${f.removeWork.length ? `, removing ${f.removeWork.join(', ')}` : ''}`),
    ...plan.skipped.map((s) => `- GH-${s.issue} skipped: ${s.why}`),
    ...(plan.flip.length + plan.skipped.length === 0 ? ['The PR body closes no issue, so nothing was flipped.'] : []),
  ]);
  if (!apply) return;
  const failed = [];
  for (const f of plan.flip) {
    try {
      if (f.addInDev) await github('POST', `/repos/${repo}/issues/${f.issue}/labels`, token, { labels: [IN_DEV] });
      await removeLabel(repo, f.issue, IN_PROGRESS, token);
      for (const l of f.removeWork) await removeLabel(repo, f.issue, l, token);
    } catch (err) {
      failed.push(`GH-${f.issue}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    }
  }
  if (failed.length) {
    summary(['', 'Writes that failed (re-run to finish them):', ...failed.map((f) => `- ${f}`)]);
    process.exit(1);
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`dev-status: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
