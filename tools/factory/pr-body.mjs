// The PR-body check (the lead, 17 Dec 2026: labels were left on finished work, and slices skipped their domain skills).
// A PR into dev must say two things in its body, because the factory's status steps read only the body:
//
//   1. WHICH ISSUE IT FINISHES: a closing line (`Closes GH-NNN`, the template's line; the same reader as dev-status and
//      promote-status), or, when it finishes none, `Closes: none (<why>)`. A PR that said only "Part of GH-N" or
//      "Refs GH-N" left its slice in progress for good: no step ever flipped it (GH-687, 1889, 1946, 2046, 2176 ...).
//   2. THE DOMAIN SKILLS, when its paths call for any (gate-matrix.json's `skills`, the advice factory:verify prints):
//      the template's "Domain skills consulted" section names at least one of them, or says `None: <why>`. On 17 Dec, 5
//      of 6 sampled merged render and data PRs had no such section at all.
//
// Run by `.github/workflows/factory-pr-body.yml` on a PR into dev; red until the body is fixed (an edit re-runs it).
//   PR=<n> PR_BODY=<body> node tools/factory/pr-body.mjs     # needs GITHUB_TOKEN and GITHUB_REPOSITORY for the paths
// Node built-ins only.

import { appendFileSync, readFileSync } from 'node:fs';
import { closingRefsOf, github, stripCode } from './promote-status.mjs';
import { MATRIX_PATH, skillsFor } from './verify.mjs';
import { isMain } from '../is-main.mjs';

/** A body with its HTML comments (the template's guidance) and its code removed, so neither counts as a claim. Pure. */
export const plainBody = (body) => stripCode(String(body ?? '').replace(/<!--[\s\S]*?-->/g, ''));

/** `Closes: none (why)` with a reason of at least four letters or digits ("deps" is enough). */
export const CLOSES_NONE = /^[ \t]*closes:?[ \t]+none\b[^\n]*$/im;

/**
 * Null when the body names the issue it finishes (or says it finishes none, with a reason); else the problem. Pure.
 * @param {string | null | undefined} body
 */
export function closingProblem(body) {
  const text = plainBody(body);
  if (closingRefsOf(text).length > 0) return null;
  const none = text.match(CLOSES_NONE)?.[0] ?? null;
  if (none && none.replace(/^[ \t]*closes:?[ \t]+none\b/i, '').replace(/[^a-z0-9]/gi, '').length >= 4) return null;
  if (none) return 'Closes: none needs its reason, e.g. "Closes: none (tooling asked for in session; no issue)".';
  const part = /\b(?:part of|refs?|towards?|step \d+ of)\b[^\n]*GH-\d+/i.test(text);
  return part
    ? 'The body says "Part of" or "Refs" but closes nothing, so the status steps never flip any issue. Add `Closes GH-<slice>` for the slice this PR finishes, or `Closes: none (<why>; the parent stays open)`.'
    : 'The body has no closing line. Add `Closes GH-<issue>` for the issue this PR finishes, or `Closes: none (<why>)`.';
}

/** The text of the template's "Domain skills consulted" section, comments removed and trimmed; null when absent. Pure. */
export function skillsSection(body) {
  const text = plainBody(body);
  const m = /^##[ \t]+Domain skills consulted[ \t]*$/im.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const end = rest.search(/^##[ \t]/m);
  return (end === -1 ? rest : rest.slice(0, end)).trim();
}

/**
 * Null when no skill is advised, or the section names one of the advised skills, or says `None: <why>`; else the problem.
 * @param {string | null | undefined} body
 * @param {readonly string[]} advised the skills factory:verify names for the changed paths
 */
export function skillsProblem(body, advised) {
  if (advised.length === 0) return null;
  const list = advised.join(', ');
  const section = skillsSection(body);
  if (section === null) return `The paths call for ${list}, and the body has no "## Domain skills consulted" section.`;
  if (advised.some((s) => new RegExp(`(^|[^a-z-])${s}($|[^a-z-])`, 'i').test(section))) return null;
  const none = /^none\b[\s:.,;—-]*(.*)$/is.exec(section);
  if (none && none[1].replace(/[^a-z0-9]/gi, '').length >= 12) return null;
  return `The paths call for ${list}. Name the one(s) you opened and the numbers you took in "Domain skills consulted", or write "None: <why none applies>".`;
}

async function changedFiles(repo, pr, token) {
  const files = [];
  for (let page = 1; page <= 30; page++) {
    const batch = (await github('GET', `/repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`, token)) ?? [];
    files.push(...batch.map((f) => f.filename));
    if (batch.length < 100) break;
  }
  return files;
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

async function main() {
  const pr = Number(process.env.PR);
  const body = process.env.PR_BODY ?? '';
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!Number.isInteger(pr) || pr < 1 || !token || !repo) {
    console.error('pr-body: PR, GITHUB_TOKEN and GITHUB_REPOSITORY are required');
    process.exit(1);
  }
  const matrix = JSON.parse(readFileSync(MATRIX_PATH, 'utf8'));
  const advised = skillsFor(await changedFiles(repo, pr, token), matrix).map((s) => s.skill);
  const problems = [closingProblem(body), skillsProblem(body, advised)].filter((p) => p !== null);
  summary([
    `### PR ${pr}: what the body tells the factory`,
    '',
    `- closing line: ${closingProblem(body) ?? 'ok'}`,
    `- domain skills: ${advised.length ? `${advised.join(', ')} advised; ${skillsProblem(body, advised) ?? 'ok'}` : 'none advised for these paths'}`,
    ...(problems.length ? ['', 'Edit the PR description; the edit re-runs this check.'] : []),
  ]);
  if (problems.length) process.exit(1);
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((err) => {
    console.error(`pr-body: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
