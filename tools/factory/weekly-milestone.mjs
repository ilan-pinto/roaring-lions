// The weekly milestone (the lead, 2 Dec 2026). The factory's week runs from Sunday 06:00 to the next Sunday 06:00, Israel
// time (the lead's answer: the week starts Sunday 06:00), and each week has a
// GitHub milestone titled `Week of YYYY-MM-DD` (its Sunday). This keeps it in step with the labels, idempotently:
//
//   - the current week's milestone exists (created, or reopened, with its Saturday as the due date);
//   - every open issue in ACTIVE work (ready to build, building, verifying, in review, approved, on a train, or
//     status:in-progress) and every open issue merged to dev (status:in-dev) that has no milestone joins the current week;
//   - an open issue left in an EARLIER week's milestone carries over to the current week, unless it is status:in-dev:
//     merged to dev is done for its week (the lead's ruling), so it stays where it was finished;
//   - every earlier week's milestone that is still open is closed, keeping its finished issues.
//
// Issues with any other milestone are never touched, nor are backlog issues, PRs or closed issues. Run by
// `.github/workflows/factory-weekly-milestone.yml` daily just after 06:00 Israel time, so the Sunday run is the rollover, and
// after every dev merge (factory-dev-status.yml), so an issue joins its week the day it becomes active.
//
//   node tools/factory/weekly-milestone.mjs            # dry run: print the plan, change nothing
//   node tools/factory/weekly-milestone.mjs --apply    # needs GITHUB_TOKEN and GITHUB_REPOSITORY
//
// Node built-ins only (fetch is global in Node 22), so the workflow needs no `pnpm install`.

import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TIME_ZONE = 'Asia/Jerusalem';
export const WEEK_PREFIX = 'Week of ';
export const WEEK_RE = /^Week of (\d{4}-\d{2}-\d{2})$/;
/** The hour, Israel time, at which Sunday starts a new week (the lead, 2 Dec): before it, Sunday is still last week. */
export const WEEK_START_HOUR = 6;
export const IN_DEV = 'status:in-dev';
export const ACTIVE = ['factory:ready-to-build', 'factory:building', 'factory:verifying', 'factory:in-review', 'factory:approved', 'factory:on-train', 'status:in-progress'];

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ymd = (d) => d.toISOString().slice(0, 10);

/**
 * The factory week holding `now` (ms since the epoch): its Sunday and Saturday as Israel calendar dates, and its title.
 * Sunday before WEEK_START_HOUR still belongs to the week before. Read from the Israel wall clock, so the hour holds
 * across both daylight-saving switches. Pure.
 */
export function weekOf(now) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value])
  );
  const day = DAYS.indexOf(parts.weekday);
  if (day < 0) throw new Error(`unexpected weekday "${parts.weekday}"`);
  const dow = day === 0 && Number(parts.hour) < WEEK_START_HOUR ? 7 : day;
  const local = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  const sunday = new Date(local - dow * 86_400_000);
  const saturday = new Date(sunday.getTime() + 6 * 86_400_000);
  return { title: `${WEEK_PREFIX}${ymd(sunday)}`, start: ymd(sunday), end: ymd(saturday) };
}

/**
 * The plan for `now`. `milestones` are the repo's milestones (open and closed); `issues` its OPEN issues, PRs included
 * (they are skipped). Pure.
 * @param {{ now: number,
 *   milestones: readonly { number: number, title: string, state: string }[],
 *   issues: readonly { number: number, labels: string[], milestone: string | null, isPr?: boolean }[] }} input
 */
export function planWeek({ now, milestones, issues }) {
  const current = weekOf(now);
  const existing = milestones.find((m) => m.title === current.title);
  const assign = [];
  for (const issue of issues) {
    if (issue.isPr) continue;
    const done = issue.labels.includes(IN_DEV);
    const active = issue.labels.some((l) => ACTIVE.includes(l));
    const week = issue.milestone === null ? null : WEEK_RE.exec(issue.milestone)?.[1];
    if (issue.milestone === null) {
      if (active || done) assign.push({ issue: issue.number, from: null, why: done ? 'merged to dev this week' : 'active' });
    } else if (week && week < current.start && !done) {
      assign.push({ issue: issue.number, from: issue.milestone, why: 'not finished: carried over' });
    }
  }
  const close = milestones
    .filter((m) => m.state === 'open' && (WEEK_RE.exec(m.title)?.[1] ?? '9999') < current.start)
    .map((m) => ({ number: m.number, title: m.title }))
    .sort((a, b) => a.title.localeCompare(b.title));
  return {
    current,
    create: !existing,
    reopen: existing?.state === 'closed' ? existing.number : null,
    assign: assign.sort((a, b) => a.issue - b.issue),
    close,
  };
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

async function all(path, token) {
  const out = [];
  for (let page = 1; ; page++) {
    const batch = await github('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, token);
    out.push(...batch);
    if (batch.length < 100) return out;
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
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log(`weekly-milestone: this week is "${weekOf(Date.now()).title}"; no GITHUB_TOKEN/GITHUB_REPOSITORY, so nothing was read or changed.`);
    if (apply) process.exit(1);
    return;
  }
  const milestones = (await all(`/repos/${repo}/milestones?state=all`, token)).map((m) => ({ number: m.number, title: m.title, state: m.state }));
  const issues = (await all(`/repos/${repo}/issues?state=open`, token)).map((i) => ({
    number: i.number,
    labels: i.labels.map((l) => (typeof l === 'string' ? l : l.name)),
    milestone: i.milestone?.title ?? null,
    isPr: Boolean(i.pull_request),
  }));
  const plan = planWeek({ now: Date.now(), milestones, issues });
  summary([
    `### ${plan.current.title} (to ${plan.current.end}, ${TIME_ZONE})`,
    '',
    apply ? 'Applied.' : 'Dry run: nothing changed.',
    '',
    ...(plan.create ? [`- create the milestone "${plan.current.title}"`] : []),
    ...(plan.reopen !== null ? [`- reopen the milestone "${plan.current.title}"`] : []),
    ...plan.assign.map((a) => `- GH-${a.issue} -> ${plan.current.title}${a.from ? ` (from ${a.from})` : ''}: ${a.why}`),
    ...plan.close.map((c) => `- close the milestone "${c.title}"`),
    ...(plan.create || plan.reopen !== null || plan.assign.length || plan.close.length ? [] : ['Nothing to change.']),
  ]);
  if (!apply) return;
  let number = milestones.find((m) => m.title === plan.current.title)?.number ?? null;
  if (plan.create) {
    const made = await github('POST', `/repos/${repo}/milestones`, token, {
      title: plan.current.title,
      due_on: `${plan.current.end}T20:00:00Z`,
      description: `The factory week, Sunday ${plan.current.start} to Saturday ${plan.current.end} (${TIME_ZONE}). Done means merged to dev (status:in-dev). Kept by tools/factory/weekly-milestone.mjs.`,
    });
    number = made.number;
  }
  if (plan.reopen !== null) await github('PATCH', `/repos/${repo}/milestones/${plan.reopen}`, token, { state: 'open' });
  if (number === null) throw new Error(`no milestone "${plan.current.title}" to assign to`);
  // One issue's write error never stops the others; old weeks close only once every carry-over has landed.
  const failed = [];
  for (const a of plan.assign) {
    try {
      await github('PATCH', `/repos/${repo}/issues/${a.issue}`, token, { milestone: number });
    } catch (err) {
      failed.push(`GH-${a.issue}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    }
  }
  if (failed.length) {
    summary(['', 'Writes that failed, so no earlier week was closed (re-run to finish):', ...failed.map((f) => `- ${f}`)]);
    process.exit(1);
  }
  for (const c of plan.close) await github('PATCH', `/repos/${repo}/milestones/${c.number}`, token, { state: 'closed' });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`weekly-milestone: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
