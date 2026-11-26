// The merge train for declared stacks (docs/superpowers/specs/2026-11-24-code-factory-design.md, S7, ruling Q1).
//
// A stack is collapsed the way this repository already does it: each upper PR is merged into its base branch with a
// merge commit, top-down, and the bottom PR lands in `dev` as one PR with one CI run and one review. This script
// automates the PLAN and the in-stack merges. It never merges into `dev`: that stays the gatekeeper's.
//
//   node tools/factory/train.mjs --name=<n>           # dry run: print the plan (needs GITHUB_TOKEN and GITHUB_REPOSITORY to read)
//   node tools/factory/train.mjs --name=<n> --apply   # the in-stack merges, then label and comment the landing PR
//
// The train is the PRs labelled `train:<name>`, at most 4 (Q1). Node built-ins only.

import { fileURLToPath } from 'node:url';

/** The branch the landing PR targets, and the one this script never merges into. */
export const DEV_BRANCH = 'dev';
/**
 * Branches no train may ever touch: `dev` (the gatekeeper's) and `main` (production: every push deploys). The repo's
 * default branch, read at run time, is added in main(). Steward review of PR 1764: a back-merge PR (head main, base
 * dev, like PR 1758) carrying a train label made a PR based on main a legal step, and main deploys on push.
 */
export const PROTECTED_BRANCHES = ['dev', 'main'];

/** Q1: a train carries at most this many PRs. */
export const MAX_TRAIN = 4;
/** Labels that exclude a PR from any train (the gatekeeper's blocking set, design Q2). */
export const EXCLUDING_LABELS = ['factory:blocked', 'parked', 'factory:awaiting-ruling'];
/** Title markers that exclude a PR; matched anywhere in the title, without case. */
export const EXCLUDING_TITLE = /HOLD FOR LEAD|NEXT RELEASE/i;
export const ON_TRAIN_LABEL = 'factory:on-train';

/**
 * @typedef {{number: number, title: string, baseRef: string, headRef: string, labels: readonly string[], draft: boolean, state: string}} TrainPr
 * @typedef {{merge: number, into: string}} TrainStep
 * @typedef {{ok: boolean, reasons: string[], order: number[], steps: TrainStep[], landing: number | null}} TrainPlan
 */

/**
 * Plan a declared stack. The train is every PR carrying the label `train:<name>` (a closed one is refused, not skipped).
 * @param {string} name
 * @param {readonly TrainPr[]} prs any PRs; only those labelled `train:<name>` are taken
 * @returns {TrainPlan}
 */
export function planTrain(name, prs, opts = {}) {
  const protectedSet = new Set([...PROTECTED_BRANCHES, ...(opts.protectedBranches ?? [])]);
  const label = `train:${name}`.toLowerCase();
  const train = prs.filter((pr) => pr.labels.some((l) => l.toLowerCase() === label));
  /** @type {string[]} */
  const reasons = [];
  if (train.length === 0) reasons.push(`no PR carries the label train:${name}`);
  if (train.length > MAX_TRAIN) reasons.push(`the train has ${train.length} PRs; the most is ${MAX_TRAIN} (Q1)`);
  for (const pr of train) {
    if (pr.draft) reasons.push(`PR ${pr.number} is a draft`);
    if (pr.state !== 'open') reasons.push(`PR ${pr.number} is ${pr.state}, not open`);
    if (EXCLUDING_TITLE.test(pr.title)) reasons.push(`PR ${pr.number} is marked HOLD FOR LEAD or NEXT RELEASE in its title`);
    for (const l of pr.labels) {
      if (EXCLUDING_LABELS.includes(l.toLowerCase())) reasons.push(`PR ${pr.number} carries the label ${l}`);
    }
    // Nothing on a train may touch a protected branch: not as a head (a back-merge from main, or dev itself), and not
    // as a base, except the bottom PR's base, which must be dev and lands through the gatekeeper.
    if (protectedSet.has(pr.headRef)) reasons.push(`PR ${pr.number} has the protected branch ${pr.headRef} as its head`);
    if (pr.baseRef !== DEV_BRANCH && protectedSet.has(pr.baseRef)) reasons.push(`PR ${pr.number} is based on the protected branch ${pr.baseRef}`);
  }

  // The chain: exactly one PR on dev, every other PR based on another train PR's head, nobody sharing a base.
  /** @type {number[]} */
  let order = [];
  if (train.length > 0) {
    const bottoms = train.filter((pr) => pr.baseRef === DEV_BRANCH);
    if (bottoms.length !== 1) reasons.push(`exactly one PR must be based on ${DEV_BRANCH}; ${bottoms.length} are`);
    const heads = new Set(train.map((pr) => pr.headRef));
    for (const pr of train) {
      if (pr.baseRef !== DEV_BRANCH && !heads.has(pr.baseRef)) reasons.push(`PR ${pr.number} is based on ${pr.baseRef}, which is not the head of another train PR`);
    }
    const byBase = new Map();
    for (const pr of train) byBase.set(pr.baseRef, [...(byBase.get(pr.baseRef) ?? []), pr.number]);
    for (const [base, numbers] of byBase) {
      if (numbers.length > 1) reasons.push(`PRs ${numbers.join(' and ')} share the base ${base}: the stack forks`);
    }
    if (bottoms.length === 1 && reasons.every((r) => !r.includes('forks') && !r.includes('not the head'))) {
      // Walk up from the bottom; every PR must be reached, or part of the set is a cycle apart from the chain.
      /** @type {TrainPr[]} */
      const walked = [bottoms[0]];
      for (;;) {
        const next = train.find((pr) => pr.baseRef === walked[walked.length - 1].headRef);
        if (!next || walked.includes(next)) break;
        walked.push(next);
      }
      if (walked.length !== train.length) reasons.push('the PRs do not form one chain from the bottom PR up');
      else order = walked.map((pr) => pr.number).reverse();
    }
  }

  const ok = reasons.length === 0;
  if (!ok) return { ok, reasons, order: [], steps: [], landing: null };
  const byNumber = new Map(train.map((pr) => [pr.number, pr]));
  const steps = order.slice(0, -1).map((n) => ({ merge: n, into: /** @type {TrainPr} */ (byNumber.get(n)).baseRef }));
  return { ok, reasons, order, steps, landing: order[order.length - 1] };
}

/**
 * The in-stack-only guard: a step may never merge into `dev`. Called before every merge request.
 * @param {TrainStep} step
 */
/**
 * The extra protected branches main() passes on: the repo's default branch, read from GET /repos/{repo}. FAILS
 * CLOSED: a missing or empty `default_branch` throws, so the train refuses to run rather than protect less.
 */
export function guardListOf(repoInfo) {
  const name = repoInfo?.default_branch;
  if (typeof name !== 'string' || name.trim() === '') throw new Error('the repository reported no default branch; refusing to run');
  return [name];
}

export function assertInStack(step, extraProtected = []) {
  const protectedSet = new Set([...PROTECTED_BRANCHES, ...extraProtected]);
  if (protectedSet.has(step.into)) {
    throw new Error(`refusing to merge PR ${step.merge} into ${step.into}: a protected branch (dev is the gatekeeper's; main is production)`);
  }
}

/** The plan as the text printed and commented: PR numbers and branch names only. */
export function describePlan(name, plan) {
  if (!plan.ok) return [`train ${name}: refused`, ...plan.reasons.map((r) => `- ${r}`)].join('\n');
  const lines = [`train ${name}: ${plan.order.length} PR(s), top to bottom: ${plan.order.map((n) => `PR ${n}`).join(', ')}`];
  for (const s of plan.steps) lines.push(`- merge PR ${s.merge} into ${s.into} (merge commit)`);
  lines.push(`- then PR ${plan.landing} lands in ${DEV_BRANCH} through the gatekeeper, as one PR with one CI run and one review`);
  return lines.join('\n');
}

async function github(method, path, token, body) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

const toPr = (raw) => ({
  number: raw.number,
  title: raw.title,
  baseRef: raw.base.ref,
  headRef: raw.head.ref,
  labels: raw.labels.map((l) => l.name),
  draft: Boolean(raw.draft),
  state: raw.state,
});

async function main(argv) {
  const name = argv.find((a) => a.startsWith('--name='))?.slice(7);
  const apply = argv.includes('--apply');
  if (!name) {
    console.error('train: --name=<n> is required');
    process.exit(2);
  }
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log('train: no GITHUB_TOKEN/GITHUB_REPOSITORY, so nothing was read or changed.');
    if (apply) process.exit(1);
    return;
  }
  const raws = [];
  for (let page = 1; ; page++) {
    const batch = await github('GET', `/repos/${repo}/pulls?state=open&per_page=100&page=${page}`, token);
    raws.push(...batch);
    if (batch.length < 100) break;
  }
  // The repo's default branch is protected too, whatever it is named.
  const extra = guardListOf(await github('GET', `/repos/${repo}`, token));
  const plan = planTrain(name, raws.map(toPr), { protectedBranches: extra });
  const text = describePlan(name, plan);
  console.log(text);
  if (!plan.ok) process.exit(1);
  if (!apply) {
    console.log('train: dry run (pass --apply to merge in-stack and label the landing PR).');
    return;
  }
  for (const step of plan.steps) {
    assertInStack(step, extra);
    // Each merge moves its base branch, which is the next PR's head: read the live head sha every time.
    const live = await github('GET', `/repos/${repo}/pulls/${step.merge}`, token);
    if (live.draft || live.state !== 'open' || live.base.ref !== step.into) throw new Error(`PR ${step.merge} changed since the plan; stopping`);
    await github('PUT', `/repos/${repo}/pulls/${step.merge}/merge`, token, { merge_method: 'merge', sha: live.head.sha });
    console.log(`train: merged PR ${step.merge} into ${step.into}`);
  }
  await github('POST', `/repos/${repo}/issues/${plan.landing}/labels`, token, { labels: [ON_TRAIN_LABEL] });
  await github('POST', `/repos/${repo}/issues/${plan.landing}/comments`, token, { body: text });
  console.log(`train: PR ${plan.landing} labelled ${ON_TRAIN_LABEL}; it goes through the gatekeeper.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`train: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
