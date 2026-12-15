// One version on every surface (code factory design §9.6; agent .claude/agents/release-manager.md).
//
//   node tools/ci/release-align.mjs [--remote=origin] [--version=X.Y.Z]
//
// The caller fetches first (`git fetch -q origin main dev --tags`). The version X defaults to origin/main's root
// package.json. GITHUB_TOKEN and GITHUB_REPOSITORY (optional) let it read the GitHub release; without them that line is
// "not checked", which never fails the run. Exit 1 if any line is false.
//
// The pure half, `alignReport(facts)`, is tested on literal fixtures in tools/src/ci/release-align.test.ts. The facts
// are gathered by `gather()`, a thin shell over git and the GitHub REST API. Nothing here writes, tags, pushes or deploys.
//
// What the `version` job in .github/workflows/ci.yml makes, which is what each line checks:
//   - the bump commit `chore(release): v<X> [skip ci]` (root package.json + v<X>.json + a fresh next.json), tagged by
//     an ANNOTATED `v<X>` on that commit;
//   - the GitHub release `v<X>`, its body `renderMarkdown(v<X>.json)` (tools/ci/release-notes-md.mjs);
//   - an ANNOTATED `cut/v<X>` (tools/ci/cut-tag.mjs) on the promoted dev commit, the SECOND parent of the promotion
//     merge, which is the first parent of the bump commit. A hotfix has no promotion merge, so no second parent is asked of it.

import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { renderMarkdown } from './release-notes-md.mjs';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The text each derived file must still contain: it reads the ROOT package.json version. */
export const DERIVED = [
  { surface: 'packages/app/vite.config.ts', patterns: [/\.\.\/\.\.\/package\.json/, /\bpkg\.version\b/] },
  { surface: 'tools/desktop/build-local.mjs', patterns: [/path\.join\(ROOT,\s*'package\.json'\)/, /\brootPkg\.version\b/] },
];

/** @param {string} x */
export const bumpSubject = (x) => `chore(release): v${x} [skip ci]`;

/**
 * @typedef {{ exists: boolean, type?: string, commit?: string, unknown?: boolean }} TagFact
 * @typedef {{
 *   version: string,
 *   mainVersion: string | null,
 *   tag: TagFact,
 *   cutTag: TagFact,
 *   bumpSubject: string | null,
 *   promoted: string | null,
 *   release: null | { error: string } | { found: boolean, body?: string },
 *   releaseNotes: { exists: boolean, version?: string, raw?: unknown } ,
 *   next: { exists: boolean, doc?: unknown, fragments?: string[] },
 *   derived: Record<string, string | null>,
 *   devVersion: string | null,
 *   tip: { subject: string | null, ahead: number | null },
 * }} Facts
 * @typedef {{ surface: string, ok: boolean | null, detail: string }} Line
 */

/** @param {string | undefined} s */
const short = (s) => (s ? s.slice(0, 9) : '(none)');

/**
 * @param {Facts} f
 * @returns {{ lines: Line[], ok: boolean }}
 */
export function alignReport(f) {
  const x = f.version;
  /** @type {Line[]} */
  const lines = [];
  /** @param {string} surface @param {boolean | null} ok @param {string} detail */
  const add = (surface, ok, detail) => lines.push({ surface, ok, detail });

  add('package.json on main', f.mainVersion === x,
    f.mainVersion === x ? `version ${x}` : `origin/main says ${f.mainVersion ?? '(unreadable)'}, expected ${x}`);

  const bump = f.tag.commit;
  if (f.tag.unknown) add(`tag v${x}`, null, 'not checked: the remote tags could not be read (git ls-remote failed)');
  else if (!f.tag.exists) add(`tag v${x}`, false, 'missing');
  else if (f.tag.type !== 'tag') add(`tag v${x}`, false, `is ${f.tag.type ?? 'unknown'}, not annotated (--follow-tags drops it)`);
  else if (f.bumpSubject !== bumpSubject(x)) {
    add(`tag v${x}`, false, `annotated, but its commit ${short(bump)} is "${f.bumpSubject ?? ''}", not the bump commit`);
  } else add(`tag v${x}`, true, `annotated, on the bump commit ${short(bump)}`);

  const cutName = `cut/v${x}`;
  if (f.cutTag.unknown) add(`tag ${cutName}`, null, 'not checked: the remote tags could not be read (git ls-remote failed)');
  else if (!f.cutTag.exists) add(`tag ${cutName}`, false, 'missing');
  else if (f.cutTag.type !== 'tag') add(`tag ${cutName}`, false, `is ${f.cutTag.type ?? 'unknown'}, not annotated`);
  else if (f.promoted && f.cutTag.commit !== f.promoted) {
    add(`tag ${cutName}`, false, `on ${short(f.cutTag.commit)}, but the promoted dev commit is ${short(f.promoted)}`);
  } else {
    add(`tag ${cutName}`, true, f.promoted ? `annotated, on the promoted dev commit ${short(f.promoted)}`
      : `annotated, on ${short(f.cutTag.commit)} (no promotion merge before the bump: a hotfix, so the commit is not checked)`);
  }

  if (f.release === null) add(`GitHub release v${x}`, null, 'not checked: no GITHUB_TOKEN or GITHUB_REPOSITORY');
  else if ('error' in f.release) add(`GitHub release v${x}`, null, `not checked: ${f.release.error}`);
  else if (!f.release.found) add(`GitHub release v${x}`, false, 'missing');
  else if (f.releaseNotes.exists && f.releaseNotes.raw !== undefined) {
    let want;
    try { want = renderMarkdown(f.releaseNotes.raw).trim(); } catch { want = null; }
    const got = (f.release.body ?? '').trim();
    if (want === null) add(`GitHub release v${x}`, true, 'exists; body not compared (v<X>.json does not render)');
    else if (want === got) add(`GitHub release v${x}`, true, 'exists, body is the render of the notes file');
    else add(`GitHub release v${x}`, false, 'exists, but its body differs from the render of the notes file');
  } else add(`GitHub release v${x}`, true, 'exists; body not compared (no notes file to render)');

  const n = f.releaseNotes;
  const fragments = f.next.fragments ?? [];
  const nextOk = f.next.exists && isEmptyNotes(f.next.doc) && fragments.length === 0;
  const noteName = `data/release-notes/v${x}.json`;
  const nextDetail = !f.next.exists ? 'next.json is missing on main' : nextOk ? '' : fragments.length > 0 && f.next.exists && isEmptyNotes(f.next.doc)
        ? `next.d still has ${fragments.length} fragment${fragments.length === 1 ? '' : 's'} on main (${fragments.join(', ')})`
        : 'next.json is not empty on main';
  if (!n.exists) add('release notes', false, `${noteName} is missing${nextDetail ? `; ${nextDetail}` : ''}`);
  else if (n.version !== x) add('release notes', false, `${noteName} says version ${n.version ?? '(none)'}, expected ${x}`);
  else if (!nextOk) add('release notes', false, `${noteName} is ${x}, but ${nextDetail}`);
  else add('release notes', true, `${noteName} is ${x}; next.json is empty and next.d has no fragments`);

  for (const d of DERIVED) {
    const text = f.derived[d.surface];
    if (text == null) add(d.surface, false, 'unreadable');
    else if (d.patterns.every((p) => p.test(text))) add(d.surface, true, 'still reads the root package.json version');
    else add(d.surface, false, 'no longer reads the root package.json version (the pattern is in tools/ci/release-align.mjs)');
  }

  add('dev after the back-merge', f.devVersion === x,
    f.devVersion === x ? `origin/dev is ${x}` : `origin/dev says ${f.devVersion ?? '(unreadable)'}, expected ${x}: main is not merged back`);

  if (f.tip.subject === bumpSubject(x)) add("main's tip", true, 'is the bump commit; nothing landed unreleased');
  else {
    const count = f.tip.ahead === null ? 'an unknown number of commits' : `${f.tip.ahead} commit${f.tip.ahead === 1 ? '' : 's'}`;
    add("main's tip", false, `is "${f.tip.subject ?? ''}", not the bump commit: ${count} after it`);
  }

  add('deployed build', null, `the lead deploys by hand: expected v${x} at ${short(bump)}; confirm after deploy`);
  return { lines, ok: lines.every((l) => l.ok !== false) };
}

/** @param {unknown} doc */
function isEmptyNotes(doc) {
  if (typeof doc !== 'object' || doc === null) return false;
  const r = /** @type {Record<string, unknown>} */ (doc);
  return ['units', 'rules', 'fixes'].every((k) => Array.isArray(r[k]) && /** @type {unknown[]} */ (r[k]).length === 0);
}

/** @param {{ lines: Line[] }} report */
export function formatReport(report) {
  return report.lines
    .map((l) => `${l.ok === true ? '✓' : l.ok === false ? '✗' : '–'} ${l.surface}: ${l.ok === null && !l.detail.startsWith('not checked') ? 'not checked: ' : ''}${l.detail}`)
    .join('\n');
}

// ---- the shell: git and the GitHub REST API ----

/** @param {string[]} args @returns {string | null} */
function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

/**
 * The REMOTE's tags, from `git ls-remote --tags` text: `<sha>\trefs/tags/<name>` and, for an annotated tag, a second
 * `<sha>\trefs/tags/<name>^{}` line with the commit it points at. Local tags are not read: a remote tag that was re-pointed
 * would still read as its old self here and report a false failure.
 * @param {string} text
 * @returns {Map<string, { tagSha: string, peeled?: string }>}
 */
export function parseLsRemoteTags(text) {
  /** @type {Map<string, { tagSha: string, peeled?: string }>} */
  const out = new Map();
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{40,64})\s+refs\/tags\/(.+?)(\^\{\})?$/.exec(line.trim());
    if (!m) continue;
    const [, sha, name, peel] = m;
    const e = out.get(name) ?? { tagSha: '' };
    if (peel) e.peeled = sha;
    else e.tagSha = sha;
    out.set(name, e);
  }
  return out;
}

/**
 * @param {Map<string, { tagSha: string, peeled?: string }> | null} tags null when ls-remote failed: the answer is unknown, never "missing"
 * @param {string} name
 * @returns {TagFact}
 */
export function tagFactFrom(tags, name) {
  if (tags === null) return { exists: false, unknown: true };
  const e = tags.get(name);
  if (!e) return { exists: false };
  return e.peeled ? { exists: true, type: 'tag', commit: e.peeled } : { exists: true, type: 'commit', commit: e.tagSha };
}

/** @param {string} remote @returns {Map<string, { tagSha: string, peeled?: string }> | null} */
function remoteTags(remote) {
  const out = git(['ls-remote', '--tags', remote]);
  return out === null ? null : parseLsRemoteTags(out);
}

/** @param {string} ref @param {string} path */
const show = (ref, path) => git(['show', `${ref}:${path}`]);

/** @param {string | null} raw @returns {unknown} */
function parse(raw) {
  try { return raw === null ? undefined : JSON.parse(raw); } catch { return undefined; }
}

/** @param {string} remote @param {string} x @returns {Promise<Facts>} */
export async function gather(remote, x) {
  const main = `${remote}/main`;
  const dev = `${remote}/dev`;
  const tags = remoteTags(remote);
  const tag = tagFactFrom(tags, `v${x}`);
  const bump = tag.commit;
  const notesRaw = parse(show(main, `data/release-notes/v${x}.json`));
  const nextRaw = show(main, 'data/release-notes/next.json');
  const versionOf = (/** @type {string} */ ref) => {
    const v = parse(show(ref, 'package.json'));
    return v && typeof v === 'object' && typeof (/** @type {any} */ (v)).version === 'string' ? /** @type {any} */ (v).version : null;
  };
  const ahead = bump ? git(['rev-list', '--count', `${bump}..${main}`]) : null;
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  /** @type {Facts['release']} */
  let release = null;
  if (token && repo) {
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/v${x}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      });
      if (res.status === 404) release = { found: false };
      else if (res.ok) release = { found: true, body: String(((await res.json()) ?? {}).body ?? '') };
      else release = { error: `the GitHub API answered ${res.status}` };
    } catch (e) {
      release = { error: `the GitHub API did not answer (${e instanceof Error ? e.message : String(e)})` };
    }
  }
  return {
    version: x,
    mainVersion: versionOf(main),
    tag,
    cutTag: tagFactFrom(tags, `cut/v${x}`),
    bumpSubject: bump ? git(['log', '-1', '--format=%s', bump]) : null,
    promoted: bump ? git(['rev-parse', '--verify', '--quiet', `${bump}^1^2^{commit}`]) : null,
    release,
    releaseNotes: notesRaw === undefined ? { exists: false }
      : { exists: true, version: /** @type {any} */ (notesRaw).version, raw: notesRaw },
    next: {
      ...(nextRaw === null ? { exists: false } : { exists: true, doc: parse(nextRaw) }),
      // Q8: the per-PR fragments still on main (the cut deletes them; a leftover means the fold did not happen).
      fragments: (git(['ls-tree', '--name-only', `${main}:data/release-notes/next.d`]) ?? '')
        .split('\n').map((n) => n.trim()).filter((n) => n.endsWith('.json')),
    },
    derived: Object.fromEntries(DERIVED.map((d) => [d.surface, show(main, d.surface)])),
    devVersion: versionOf(dev),
    tip: { subject: git(['log', '-1', '--format=%s', main]), ahead: ahead === null ? null : Number(ahead) },
  };
}

/** @param {string[]} argv */
async function main(argv) {
  /** @type {Record<string, string>} */
  const args = {};
  for (const a of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(a);
    if (!m) throw new Error(`release-align: unknown argument ${a}`);
    args[m[1]] = m[2];
  }
  const remote = args.remote ?? 'origin';
  let x = args.version;
  if (x === undefined) {
    const v = parse(show(`${remote}/main`, 'package.json'));
    x = v && typeof v === 'object' ? /** @type {any} */ (v).version : undefined;
  }
  if (typeof x !== 'string' || !SEMVER.test(x)) throw new Error(`release-align: no X.Y.Z version (got "${x ?? ''}"); fetch ${remote} first or pass --version=`);
  const report = alignReport(await gather(remote, x));
  console.log(formatReport(report));
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(2); });
}
