// The promotion PR's changelog and its "is it already current" rule, on literal fixtures (B5-1).
//
// Every subject below is a literal copied from `git log origin/main..origin/dev` on 17 Nov 2026 or written by hand for
// its case; nothing is computed by the module under test and then asserted back against it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  END,
  MARKER,
  ciLine,
  deployStepsSection,
  mainLine,
  decide,
  entriesOf,
  entryOf,
  groupOf,
  mergeConflicts,
  neutralise,
  notesLine,
  parseLog,
  renderBody,
  splitBody,
  titleOf,
  withTail,
  type Commit,
} from '../../ci/promotion-pr.mjs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ci/promotion-pr.mjs');

const c = (sha: string, subject: string, parents = ['p'], body = ''): Commit => ({ sha, parents, subject, body });

// Newest first, as `git log` prints them: the real dev range of 17 Nov 2026.
const REAL: Commit[] = [
  c('f9b59a582aaaa', 'tools: report what a commercial build would leave out (GH-1415 c, report only) (PR 1547)'),
  c('f7de12777aaaa', 'ci + CLAUDE.md: PRs merge into dev; main moves only by promotion (#1544)'),
  c('c880317b8aaaa', "fonts: Cyrillic companions for Barlow and Big Shoulders Display, the lead's option B (GH-1407) (#1541)"),
  c('a00000001aaaa', 'content: held-ground income on four clearances, batch 2 of GH-1386 (#1498)'),
  c('a00000002aaaa', 'app: review notes on the save/resume follow-ups (GH-1393) (#1497)'),
  c('a00000003aaaa', 'i18n: stale-translation guard, a source-text hash per overlay entry (GH-1406 part 5) (#1468)'),
  c('a00000004aaaa', 'art: the Combat Engineers (demo_squad) figure, Meshy body + fitted kit (GH-826 unit 1) (#1537)'),
];

// GH-2570: these build real git repositories: up to 4.6 s a test alone, so near vitest's 5 s default, and past it under load
// (a full `pnpm test`; 8 runs at once measured up to 10.7 s). 60 s is that worst case with margin; nothing below asserts on time.
const GIT_REPO_TIMEOUT_MS = 60_000;

describe('neutralise', () => {
  it('rewrites a trailing (#NNN) as (PR NNN)', () => {
    expect(neutralise('app: thing (#1497)')).toBe('app: thing (PR 1497)');
  });
  it('keeps a trailing (PR NNN) as it is', () => {
    expect(neutralise('tools: thing (PR 1547)')).toBe('tools: thing (PR 1547)');
  });
  it('rewrites an inline #NNN as GH-NNN', () => {
    expect(neutralise('fix: the regression from #568 (#569)')).toBe('fix: the regression from GH-568 (PR 569)');
  });
  it('wraps an @handle so the body notifies nobody', () => {
    expect(neutralise('chore(deps-dev): bump @types/node, thanks @someone (#12)')).toBe(
      'chore(deps-dev): bump `@types/node`, thanks `@someone` (PR 12)',
    );
  });
  it('leaves an e-mail address alone', () => {
    expect(neutralise('docs: write to a@b.example (#3)')).toBe('docs: write to a@b.example (PR 3)');
  });
});

describe('groupOf', () => {
  it('reads the first word of the prefix', () => {
    expect(groupOf('ci + CLAUDE.md: PRs merge into dev')).toBe('ci');
    expect(groupOf('docs(campaign): a page')).toBe('docs');
    expect(groupOf('fix(ui)!: a break')).toBe('fix');
    expect(groupOf('tools, economy, net: three at once')).toBe('tools');
    expect(groupOf('App: capitalised')).toBe('app');
  });
  it('sends a subject with no prefix to other', () => {
    expect(groupOf('Show why a unit died (#900)')).toBe('other');
    expect(groupOf('a sentence that mentions 12:30 later')).toBe('other');
  });
});

describe('entryOf', () => {
  it('reads a squash subject in either spelling', () => {
    expect(entryOf(REAL[0])).toEqual({
      pr: 1547,
      sha: 'f9b59a582',
      group: 'tools',
      line: 'tools: report what a commercial build would leave out (GH-1415 c, report only) (PR 1547)',
    });
    expect(entryOf(REAL[1])).toEqual({
      pr: 1544,
      sha: 'f7de12777',
      group: 'ci',
      line: 'ci + CLAUDE.md: PRs merge into dev; main moves only by promotion (PR 1544)',
    });
  });
  it('reads a merge-commit PR from its body, not its subject', () => {
    const merged = c('b1', 'Merge pull request #1600 from ilan-pinto/some-branch', ['p1', 'p2'], 'app: the PR title (GH-12)\n\nmore');
    expect(entryOf(merged)).toEqual({ pr: 1600, sha: 'b1', group: 'app', line: 'app: the PR title (GH-12) (PR 1600)' });
  });
  it('lists a two-parent merge commit titled with its PR, like a squash commit (PR 1721)', () => {
    const titled = c(
      'd37927849aaaa',
      'worker, app: server credits C5..C10, flags.credits closed, BRANCHES_OPEN false (GH-1680) (PR 1721)',
      ['f74253056', 'a1b2c3d4e'],
      'the merge body',
    );
    expect(entryOf(titled)).toEqual({
      pr: 1721,
      sha: 'd37927849',
      group: 'worker',
      line: 'worker, app: server credits C5..C10, flags.credits closed, BRANCHES_OPEN false (GH-1680) (PR 1721)',
    });
    expect(entryOf(c('m2', 'app: a titled merge in the hash spelling (#1722)', ['p1', 'p2']))).toEqual({
      pr: 1722,
      sha: 'm2',
      group: 'app',
      line: 'app: a titled merge in the hash spelling (PR 1722)',
    });
  });
  it('skips a two-parent merge of a branch, and a two-parent subject with no trailing ref', () => {
    expect(entryOf(c('m3', "Merge branch 'dev' into claude/some-branch", ['p1', 'p2']))).toBeNull();
    expect(
      entryOf(
        c('f74253056aaaa', 'Merge C6 (PR 1725, carrying C7, C9 and C10) into the C5 branch: the one-time credits migrate (GH-1680)', [
          'p1',
          'p2',
        ]),
      ),
    ).toBeNull();
  });
  it('skips a back-merge of main however it is titled (PR 1638, PR 1702, PR 1758)', () => {
    expect(entryOf(c('9f02a0e84aaaa', 'Back-merge main into dev after v0.134.1 (PR 1638)', ['7a5434987', 'f38cdac30']))).toBeNull();
    expect(entryOf(c('e326dea1daaaa', 'Back-merge main (v0.134.2) into dev (PR 1702)', ['4ea2c4769', 'f74227a3a']))).toBeNull();
    expect(
      entryOf(
        c('d8f90926faaaa', 'Merge pull request #1758 from ilan-pinto/main', ['d37927849', 'fff9269e3'], 'a title that does not say so'),
      ),
    ).toBeNull();
    expect(
      entryOf(
        c('m4', 'Merge pull request #1759 from ilan-pinto/claude/sync', ['p1', 'p2'], 'Back-merge main into dev after v0.135.0'),
      ),
    ).toBeNull();
  });
  it('skips a back-merge of main and a release bump', () => {
    expect(entryOf(c('b2', "Merge branch 'main' into dev", ['p1', 'p2']))).toBeNull();
    expect(entryOf(c('b3', 'chore(release): v0.133.13 [skip ci]'))).toBeNull();
  });
  it('lists a commit with no ref as a direct commit', () => {
    expect(entryOf(c('d0000000099', 'hotfix straight onto dev'))).toEqual({
      pr: null,
      sha: 'd00000000',
      group: 'other',
      line: 'hotfix straight onto dev',
    });
  });
});

describe('entriesOf', () => {
  it('lists oldest first, one per PR', () => {
    const dup = c('e1', 'art: the Combat Engineers again (#1537)');
    const out = entriesOf([dup, ...REAL]);
    expect(out.map((e) => e.pr)).toEqual([1537, 1468, 1497, 1498, 1541, 1544, 1547]);
  });
  it('lists a PR once when a titled merge and a default merge commit both carry it', () => {
    const out = entriesOf([
      c('t2', 'Merge pull request #1721 from ilan-pinto/c5', ['p1', 'p2'], 'worker: the PR title'),
      c('t1', 'worker, app: server credits (GH-1680) (PR 1721)', ['p1', 'p2']),
      c('t0', "Merge branch 'dev' into c5", ['p1', 'p2']),
    ]);
    expect(out).toEqual([{ pr: 1721, sha: 't1', group: 'worker', line: 'worker, app: server credits (GH-1680) (PR 1721)' }]);
  });
});

describe('ciLine', () => {
  it('reports the run on the tip', () => {
    expect(
      ciLine('f9b59a582aaaa', {
        tip: { status: 'completed', conclusion: 'success', html_url: 'https://github.com/o/r/actions/runs/7' },
        latest: null,
      }),
    ).toBe('**Latest dev CI:** **success** on `f9b59a582`, the dev tip: https://github.com/o/r/actions/runs/7');
  });
  it('says a run is unfinished rather than calling it a result', () => {
    expect(ciLine('f9b59a582aaaa', { tip: { status: 'in_progress', conclusion: null, html_url: 'u' } })).toBe(
      '**Latest dev CI:** **in_progress** (not finished) on `f9b59a582`, the dev tip: u',
    );
  });
  it('falls back to the newest dev run and names its sha', () => {
    expect(
      ciLine('f9b59a582aaaa', {
        tip: null,
        latest: { status: 'completed', conclusion: 'failure', html_url: 'u2', head_sha: 'c880317b8bbbb' },
      }),
    ).toBe('**Latest dev CI:** no `ci` run found for the dev tip `f9b59a582`. The newest `ci` run on dev is **failure** on `c880317b8`: u2');
  });
  it('says unknown when there is nothing', () => {
    expect(ciLine('f9b59a582aaaa', null)).toBe(
      '**Latest dev CI:** unknown. No `ci` push run on dev was found for `f9b59a582` or before it.',
    );
  });
});

describe('titleOf', () => {
  it('counts PRs and direct commits, and carries no date', () => {
    expect(titleOf(entriesOf(REAL))).toBe('promote: dev to main (7 PRs)');
    expect(titleOf(entriesOf([c('d1', 'x'), REAL[0]]))).toBe('promote: dev to main (1 PR, 1 direct commit)');
  });
});

describe('renderBody', () => {
  const body = renderBody({
    entries: entriesOf([c('d1aaaaaaaaaa', 'straight onto dev'), c('o1aaaaaaaaaa', 'Show why a unit died (#900)'), ...REAL]),
    headSha: 'd1aaaaaaaaaa',
    baseSha: '0123456789ab',
    ci: { tip: { status: 'completed', conclusion: 'success', html_url: 'https://github.com/o/r/actions/runs/7' } },
    compareUrl: 'https://github.com/o/r/compare/0123456789ab...d1aaaaaaaaaa',
  });

  it('groups alphabetically with other after them, one line per PR, and lists direct commits last', () => {
    const changelog = body.slice(body.indexOf('## Changelog'), body.indexOf(MARKER));
    expect(changelog).toBe(
      [
        '## Changelog',
        '',
        '### app (1)',
        '',
        '- app: review notes on the save/resume follow-ups (GH-1393) (PR 1497)',
        '',
        '### art (1)',
        '',
        '- art: the Combat Engineers (demo_squad) figure, Meshy body + fitted kit (GH-826 unit 1) (PR 1537)',
        '',
        '### ci (1)',
        '',
        '- ci + CLAUDE.md: PRs merge into dev; main moves only by promotion (PR 1544)',
        '',
        '### content (1)',
        '',
        '- content: held-ground income on four clearances, batch 2 of GH-1386 (PR 1498)',
        '',
        '### fonts (1)',
        '',
        "- fonts: Cyrillic companions for Barlow and Big Shoulders Display, the lead's option B (GH-1407) (PR 1541)",
        '',
        '### i18n (1)',
        '',
        '- i18n: stale-translation guard, a source-text hash per overlay entry (GH-1406 part 5) (PR 1468)',
        '',
        '### tools (1)',
        '',
        '- tools: report what a commercial build would leave out (GH-1415 c, report only) (PR 1547)',
        '',
        '### other (1)',
        '',
        '- Show why a unit died (PR 900)',
        '',
        '### Direct commits, no PR (1)',
        '',
        '- `d1aaaaaaa` straight onto dev',
        '',
        '',
      ].join('\n'),
    );
  });
  it('carries the dev CI result, the GITHUB_TOKEN note and the marker', () => {
    expect(body).toContain('**Latest dev CI:** **success** on `d1aaaaaaa`, the dev tip: https://github.com/o/r/actions/runs/7');
    expect(body).toContain('**This PR has no `ci` run of its own.**');
    expect(body).toContain('merge commit');
    expect(body).toContain(MARKER);
    expect(body.endsWith(END)).toBe(true);
  });
  it('holds no hash followed by a digit anywhere', () => {
    expect(body).not.toMatch(/#[0-9]/);
  });
  it('cuts an over-long changelog under the limit and says so', () => {
    const many = Array.from({ length: 400 }, (_, i) => c(`s${i}`, `app: change number ${i} with a long subject line to fill (#${i + 1})`));
    const cut = renderBody({ entries: entriesOf(many), headSha: 'h', baseSha: 'b', ci: null, limit: 8000 });
    expect(cut.length).toBeLessThanOrEqual(8000);
    expect(cut).toContain('The changelog is cut here');
    expect(cut).toContain(MARKER);
    expect(cut.endsWith(END)).toBe(true);
  });
});

// GH-1622: the release notes line. The texts are literal next.json files, as a drafter would commit them.
describe('notesLine', () => {
  const EMPTY = '{\n  "version": "next",\n  "units": [],\n  "rules": [],\n  "fixes": []\n}\n';
  const DRAFTED = JSON.stringify({
    version: 'next',
    units: ['The Namer carrier joins the camp menu.'],
    rules: ['Smoke now blocks sight for 30 seconds.', 'Mortars can fire from inside a house.'],
    fixes: [],
  });
  it('counts the fold of next.json and next.d fragments, and says how many came from fragments (Q8)', () => {
    const frags = [
      { name: 'GH-10.json', raw: '{"units":[],"rules":["Ten."],"fixes":["Fix ten."]}' },
      { name: 'GH-9.json', raw: '{"units":["Unit nine."],"rules":["Smoke now blocks sight for 30 seconds."],"fixes":[]}' },
    ];
    expect(notesLine(DRAFTED, [], false, frags)).toBe(
      '**Release notes:** `data/release-notes/next.json` holds 2 new units, 3 rules and features, 1 fix ' +
        '(3 of them from 2 fragments in `data/release-notes/next.d`). ' +
        "The lead approves the wording in this PR's diff before merging.",
    );
    // fragments alone, next.json absent
    expect(notesLine(null, [], false, [frags[0]])).toContain('holds 0 new units, 1 rule or feature, 1 fix (2 of them from 1 fragment');
    // an empty next.json and no fragments is still "empty"; a bad fragment name is named
    expect(notesLine(EMPTY, [], false, [])).toContain('is empty: draft it');
    expect(notesLine(EMPTY, [], false, [{ name: 'x.json', raw: '{}' }])).toContain('"x.json" must be named GH-<issue>.json');
  });
  it('says a missing file must be created before promoting', () => {
    expect(notesLine(null)).toBe(
      '**Release notes:** `data/release-notes/next.json` does not exist on `dev`: create and draft it before promoting ' +
        '(guide: `docs/agent-notes/release-notes.md`).',
    );
  });
  it('says an empty file must be drafted before promoting', () => {
    expect(notesLine(EMPTY)).toBe(
      '**Release notes:** `data/release-notes/next.json` is empty: draft it before promoting ' +
        '(guide: `docs/agent-notes/release-notes.md`). A release cut from it says "No player-facing changes".',
    );
  });
  it('counts the entries per section, singular and plural', () => {
    expect(notesLine(DRAFTED)).toBe(
      '**Release notes:** `data/release-notes/next.json` holds 1 new unit, 2 rules and features, 0 fixes. ' +
        "The lead approves the wording in this PR's diff before merging.",
    );
    expect(notesLine('{"version":"next","units":[],"rules":["A."],"fixes":["B.","C."]}')).toBe(
      '**Release notes:** `data/release-notes/next.json` holds 0 new units, 1 rule or feature, 2 fixes. ' +
        "The lead approves the wording in this PR's diff before merging.",
    );
  });
  it('says a file that does not parse must be fixed', () => {
    expect(notesLine('{"version": "next", ')).toBe(
      '**Release notes:** `data/release-notes/next.json` on `dev` is not valid JSON: fix it before promoting ' +
        '(guide: `docs/agent-notes/release-notes.md`).',
    );
  });
  it('flags an entry a release on main already shipped (main not merged back into dev)', () => {
    const shipped = [
      { version: '0.135.0', raw: '{"version":"0.135.0","units":[],"rules":["Smoke now blocks sight for 30 seconds."],"fixes":[]}' },
      { version: '0.134.0', raw: '{"version":"0.134.0","units":["The Namer carrier joins the camp menu."],"rules":[],"fixes":[]}' },
      { version: '0.133.0', raw: 'not json' },
    ];
    expect(notesLine(DRAFTED, shipped)).toBe(
      '**Release notes:** `data/release-notes/next.json` holds 1 new unit, 2 rules and features, 0 fixes. ' +
        "The lead approves the wording in this PR's diff before merging. **2 of them already shipped** " +
        '(v0.134.0, v0.135.0 on `main`): merge `main` into `dev` and drop them before promoting.',
    );
    expect(notesLine(DRAFTED, [shipped[0]])).toContain('**1 of them already shipped** (v0.135.0 on `main`): merge `main` into `dev` and drop it');
    expect(notesLine(EMPTY, shipped)).toContain('is empty');
  });
  it('sits under the CI line in the body, and the body still holds no hash and digits', () => {
    const notes = notesLine(DRAFTED);
    const body = renderBody({ entries: entriesOf(REAL), headSha: 'h'.repeat(12), baseSha: 'b'.repeat(12), ci: null, notes });
    const ci = body.indexOf('**Latest dev CI:**');
    expect(ci).toBeGreaterThan(0);
    expect(body.indexOf(notes)).toBeGreaterThan(ci);
    expect(body.indexOf(notes)).toBeLessThan(body.indexOf('**This PR has no `ci` run of its own.**'));
    expect(body).not.toMatch(/#[0-9]/);
    // Idempotence: the same inputs write the same body; a changed next.json writes a different one.
    expect(renderBody({ entries: entriesOf(REAL), headSha: 'h'.repeat(12), baseSha: 'b'.repeat(12), ci: null, notes })).toBe(body);
    expect(renderBody({ entries: entriesOf(REAL), headSha: 'h'.repeat(12), baseSha: 'b'.repeat(12), ci: null, notes: notesLine(EMPTY) })).not.toBe(body);
  });
});

describe('mergeConflicts and the conflict sentence', () => {
  it('read git merge-tree --name-only --no-messages: 0 clean, 1 the names after the tree id, else unknown', () => {
    expect(mergeConflicts('224a11843926feba06ab4d93d5e154bcd5dbdd74\n', 0)).toEqual([]);
    expect(mergeConflicts('224a11843926feba06ab4d93d5e154bcd5dbdd74\ndata/release-notes/next.json\npackage.json\n', 1)).toEqual([
      'data/release-notes/next.json',
      'package.json',
    ]);
    // Without --no-messages, the messages follow a blank line; they are not paths.
    expect(mergeConflicts('224a118\nn.json\n\nAuto-merging n.json\nCONFLICT (content): Merge conflict in n.json\n', 1)).toEqual(['n.json']);
    expect(mergeConflicts('', 128)).toBeNull();
    expect(mergeConflicts('', null)).toBeNull();
  });
  const DRAFT = '{"version":"next","units":[],"rules":["B."],"fixes":[]}';
  it('names the conflict and the back-merge as its fix', () => {
    expect(notesLine(DRAFT, [], true)).toBe(
      '**Release notes:** `data/release-notes/next.json` holds 0 new units, 1 rule or feature, 0 fixes. ' +
        "The lead approves the wording in this PR's diff before merging. **It conflicts between `main` and `dev`**: " +
        "`main`'s release emptied it after `dev` last merged `main`. Fix: back-merge `main` into `dev` with a merge commit " +
        "(the steward's main to dev PR, merged with a merge commit and never a squash, which would not move the merge base; " +
        'or the lead fast-forwards dev), keep only the new entries, then promote.',
    );
    expect(notesLine(DRAFT, [], false)).not.toContain('conflicts');
    expect(notesLine(DRAFT)).not.toContain('conflicts');
  });
  it('says when the check could not run, never that it is clean', () => {
    expect(notesLine(DRAFT, [], null)).toContain('(Could not check whether `data/release-notes/next.json` conflicts with `main`: `git merge-tree` failed.)');
  });
});

describe('decide', () => {
  const entries = entriesOf(REAL);
  const title = 'promote: dev to main (7 PRs)';
  const body = `intro\n${MARKER}`;

  it('creates when nothing is open', () => {
    expect(decide({ entries, title, body, open: [] })).toEqual({ action: 'create', number: null });
  });
  it('does nothing when the open PR already says exactly this, CRLF and a trailing newline aside', () => {
    expect(decide({ entries, title, body, open: [{ number: 9, title, body: `intro\r\n${MARKER}\r\n` }] })).toEqual({
      action: 'none',
      number: 9,
    });
  });
  it('updates when the body differs', () => {
    expect(decide({ entries, title, body, open: [{ number: 9, title, body: `older\n${MARKER}` }] })).toEqual({
      action: 'update',
      number: 9,
    });
  });
  it('updates when only the title differs', () => {
    expect(decide({ entries, title, body, open: [{ number: 9, title: 'promote: dev to main (6 PRs)', body }] })).toEqual({
      action: 'update',
      number: 9,
    });
  });
  it('never touches a PR a person opened', () => {
    expect(decide({ entries, title, body, open: [{ number: 9, title: 'my promotion', body: 'hand-written' }] })).toEqual({
      action: 'foreign',
      number: 9,
    });
  });
  it('opens nothing when dev holds nothing new', () => {
    expect(decide({ entries: [], title, body, open: [] })).toEqual({ action: 'empty', number: null });
  });

  // A review bot appends its summary below the body (it did on the hand-opened PR 1553).
  const ours = `intro\n${MARKER}\n${END}`;
  const bot = '<!-- an auto-generated comment: release notes -->\n## Summary\n\n* a feature';
  it('ignores what another writer appended after the end line', () => {
    expect(decide({ entries, title, body: ours, open: [{ number: 9, title, body: `${ours}\n\n${bot}\n` }] })).toEqual({
      action: 'none',
      number: 9,
    });
  });
  it('but still updates when our part above the end line differs', () => {
    expect(
      decide({ entries, title, body: ours, open: [{ number: 9, title, body: `older\n${MARKER}\n${END}\n\n${bot}` }] }),
    ).toEqual({ action: 'update', number: 9 });
  });
});

describe('splitBody and withTail', () => {
  const ours = `intro\n${MARKER}\n${END}`;
  it('split at the end line', () => {
    expect(splitBody(`${ours}\n\nbot text`)).toEqual({ ours, tail: '\n\nbot text' });
    expect(splitBody('no end line here')).toEqual({ ours: 'no end line here', tail: '' });
  });
  it('keep the appended tail on an update, after a blank line', () => {
    expect(withTail('new body', `old body\r\n${END}\r\n\r\nbot text\r\n`)).toBe('new body\n\nbot text');
  });
  it('add nothing when nothing was appended', () => {
    expect(withTail('new body', `old body\n${END}\n`)).toBe('new body');
    expect(withTail('new body', '')).toBe('new body');
  });
});

describe('parseLog', () => {
  it('splits the record and unit separators', () => {
    const raw = 'aaa\x1fp1\x1fapp: one (#1)\x1f\x1e\nbbb\x1fp1 p2\x1fMerge pull request #2 from o/b\x1fapp: two\n\x1e\n';
    expect(parseLog(raw)).toEqual([
      { sha: 'aaa', parents: ['p1'], subject: 'app: one (#1)', body: '' },
      { sha: 'bbb', parents: ['p1', 'p2'], subject: 'Merge pull request #2 from o/b', body: 'app: two' },
    ]);
  });
});

// The wiring: a throwaway repository where `dev` holds a squash commit, a merge-commit PR (whose second-parent commits
// must NOT be listed one by one) and a back-merge of main, and `main` holds a release bump dev never saw.
// The lead's ruling of 23 Nov 2026 (GH-1680): pending production deploy steps are the FIRST thing in the body. The
// texts are literal deploy-steps.json files, as a person would commit them.
describe('deployStepsSection (pending production deploy steps, first in the body)', () => {
  const TWO = JSON.stringify({
    steps: [
      { id: 'gh1680-d1-0005', issue: 'GH-1680', text: 'Apply migration 0005 to the PRODUCTION accounts D1. Then deploy.' },
      { id: 'gh9-flag', issue: 'GH-9', text: 'Open `flags.thing`.' },
    ],
  });
  const STEP_ONE = '- [ ] **GH-1680:** Apply migration 0005 to the PRODUCTION accounts D1. Then deploy.';
  const STEP_TWO = '- [ ] **GH-9:** Open `flags.thing`.';
  const base = { entries: entriesOf(REAL), headSha: 'h'.repeat(12), baseSha: 'b'.repeat(12) };

  it('renders the heading and one unchecked box per step, carrying its issue, in file order', () => {
    expect(deployStepsSection(TWO)).toBe(['**Deploy steps, do these first:**', '', STEP_ONE, STEP_TWO].join('\n'));
  });
  it('is the first thing in the body, above the summary, the CI lines, the notes line and the changelog', () => {
    const notes = notesLine('{"version":"next","units":[],"rules":["A."],"fixes":[]}');
    const body = renderBody({ ...base, ci: { tip: { status: 'completed', conclusion: 'success', html_url: 'u' } }, notes, deploy: deployStepsSection(TWO) });
    expect(body.startsWith(`**Deploy steps, do these first:**\n\n${STEP_ONE}\n${STEP_TWO}\n\n**Promotion: \`dev\` to \`main\`.**`)).toBe(true);
    const first = body.indexOf(STEP_ONE);
    for (const later of ['**Promotion:', '**Latest dev CI:**', '**Main CI:**', notes, '## Changelog', '- app: review notes', MARKER]) {
      expect(body.indexOf(later)).toBeGreaterThan(first);
    }
    expect(body).not.toMatch(/#[0-9]/);
  });
  it('renders nothing for a missing file or an empty list, and the body is then unchanged', () => {
    expect(deployStepsSection(null)).toBeNull();
    expect(deployStepsSection('{\n  "steps": []\n}\n')).toBeNull();
    const plain = renderBody({ ...base, ci: null });
    expect(renderBody({ ...base, ci: null, deploy: deployStepsSection(null) })).toBe(plain);
    expect(renderBody({ ...base, ci: null, deploy: deployStepsSection('{"steps":[]}') })).toBe(plain);
    expect(plain).not.toContain('Deploy steps');
  });
  it('turns a file that does not parse into a visible warning at the top, never silence', () => {
    const warning = deployStepsSection('{"steps": [ {"issue": "GH-1680", ');
    expect(warning).toBe(
      '**Deploy steps: WARNING.** `data/release/deploy-steps.json` on `dev` is not valid JSON: read it by hand before ' +
        'merging, a pending production step may be in it, and fix it on `dev`.',
    );
    const body = renderBody({ ...base, ci: null, deploy: warning });
    expect(body.startsWith('**Deploy steps: WARNING.**')).toBe(true);
  });
  it('warns on a file with no steps list, and on a step with no issue or text, keeping the good steps', () => {
    expect(deployStepsSection('[]')).toContain('has no `steps` list');
    expect(deployStepsSection('{"step": []}')).toContain('has no `steps` list');
    const mixed = deployStepsSection('{"steps":[{"issue":"GH-9","text":"Open `flags.thing`."},{"issue":"GH-10"},"x"]}');
    expect(mixed).toBe(
      [
        '**Deploy steps, do these first:**',
        '',
        STEP_TWO,
        '',
        '**Deploy steps: WARNING.** `data/release/deploy-steps.json` on `dev` holds 2 steps with no `issue` or `text`: ' +
          'read it by hand before merging, a pending production step may be in it, and fix it on `dev`.',
      ].join('\n'),
    );
  });
  // GH-687: a step the deploy does not need (a feature that ships dark) is `when: "deferred"`. It must never be listed under
  // "do these first", or the lead is told to open a queue before its follow-ups have landed.
  const MIXED_WHEN = JSON.stringify({
    steps: [
      { id: 'gh687-d1-0008', issue: 'GH-687', text: 'Apply migration 0008 when the lead chooses.', when: 'deferred' },
      { id: 'gh1680-d1-0005', issue: 'GH-1680', text: 'Apply migration 0005 to the PRODUCTION accounts D1. Then deploy.' },
      { id: 'gh9-flag', issue: 'GH-9', text: 'Open `flags.thing`.', when: 'before-deploy' },
      { id: 'gh687-open', issue: 'GH-687', text: 'Open the queue to testers.', when: 'deferred' },
    ],
  });
  const LATER_ONE = '- [ ] **GH-687:** Apply migration 0008 when the lead chooses.';
  const LATER_TWO = '- [ ] **GH-687:** Open the queue to testers.';
  it('lists a deferred step under its own heading, after the steps due first, never under "do these first"', () => {
    expect(deployStepsSection(MIXED_WHEN)).toBe(
      [
        '**Deploy steps, do these first:**',
        '',
        STEP_ONE,
        STEP_TWO,
        '',
        '**Later, when the lead chooses (not needed for this deploy):**',
        '',
        LATER_ONE,
        LATER_TWO,
      ].join('\n'),
    );
    const out = deployStepsSection(MIXED_WHEN) ?? '';
    const later = out.indexOf('**Later, when the lead chooses');
    expect(later).toBeGreaterThan(0);
    for (const line of [LATER_ONE, LATER_TWO]) expect(out.indexOf(line)).toBeGreaterThan(later);
  });
  it('omits a heading that has no steps: only deferred steps print no "do these first"', () => {
    const only = JSON.stringify({ steps: [{ id: 'gh687-open', issue: 'GH-687', text: 'Open the queue to testers.', when: 'deferred' }] });
    expect(deployStepsSection(only)).toBe(['**Later, when the lead chooses (not needed for this deploy):**', '', LATER_TWO].join('\n'));
    expect(deployStepsSection(TWO)).not.toContain('Later, when the lead chooses');
  });
  it('lists a step with an unknown `when` as due first, the safe side, and warns about it', () => {
    const typo = deployStepsSection('{"steps":[{"issue":"GH-9","text":"Open `flags.thing`.","when":"defered"}]}');
    expect(typo).toBe(
      [
        '**Deploy steps, do these first:**',
        '',
        STEP_TWO,
        '',
        '**Deploy steps: WARNING.** `data/release/deploy-steps.json` on `dev` holds 1 step whose `when` is neither ' +
          '`before-deploy` nor `deferred` (listed as due first): read it by hand before merging, a pending production step ' +
          'may be in it, and fix it on `dev`.',
      ].join('\n'),
    );
  });
  it('takes only the exact string "deferred": a padded, cased or non-string `when` is due first, counted in a plural warning, before the missing-field one', () => {
    const raw = JSON.stringify({
      steps: [
        { issue: 'GH-9', text: 'Open `flags.thing`.', when: ' deferred ' },
        { issue: 'GH-9', text: 'Open `flags.thing`.', when: 'Deferred' },
        { issue: 'GH-9', text: 'Open `flags.thing`.', when: null },
        { issue: 'GH-9', text: 'Open `flags.thing`.', when: 5 },
        { issue: 'GH-10', when: 'deferred' },
      ],
    });
    expect(deployStepsSection(raw)).toBe(
      [
        '**Deploy steps, do these first:**',
        '',
        STEP_TWO,
        STEP_TWO,
        STEP_TWO,
        STEP_TWO,
        '',
        '**Deploy steps: WARNING.** `data/release/deploy-steps.json` on `dev` holds 4 steps whose `when` is neither ' +
          '`before-deploy` nor `deferred` (listed as due first): read it by hand before merging, a pending production step ' +
          'may be in it, and fix it on `dev`.',
        '',
        '**Deploy steps: WARNING.** `data/release/deploy-steps.json` on `dev` holds 1 step with no `issue` or `text`: ' +
          'read it by hand before merging, a pending production step may be in it, and fix it on `dev`.',
      ].join('\n'),
    );
  });
  it('a step moving to "deferred" changes the body, so an open promotion PR is updated, not left as current', () => {
    const before = JSON.stringify({ steps: [{ id: 'gh687-open', issue: 'GH-687', text: 'Open the queue to testers.' }] });
    const after = JSON.stringify({ steps: [{ id: 'gh687-open', issue: 'GH-687', text: 'Open the queue to testers.', when: 'deferred' }] });
    const old = renderBody({ ...base, ci: null, deploy: deployStepsSection(before) });
    const now = renderBody({ ...base, ci: null, deploy: deployStepsSection(after) });
    const open = [{ number: 9, title: 't', body: old }];
    expect(decide({ entries: base.entries, title: 't', body: old, open })).toEqual({ action: 'none', number: 9 });
    expect(decide({ entries: base.entries, title: 't', body: now, open })).toEqual({ action: 'update', number: 9 });
  });
  it('neutralises a hash and digits in a step, so the body never throws on one', () => {
    expect(deployStepsSection('{"steps":[{"issue":"GH-1","text":"After #1680 lands, ping @lead first."}]}')).toContain(
      '- [ ] **GH-1:** After GH-1680 lands, ping `@lead` first.',
    );
  });
});

describe('the CLI on a real repository', { timeout: GIT_REPO_TIMEOUT_MS }, () => {
  it('lists first-parent PRs only and prints the action', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'promotion-pr-'));
    const git = (...a: string[]) =>
      execFileSync('git', a, {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
      });
    const commit = (file: string, msg: string) => {
      writeFileSync(path.join(dir, file), msg);
      git('add', file);
      git('commit', '-q', '-m', msg);
    };
    git('init', '-q', '-b', 'main');
    commit('a', 'init');
    git('checkout', '-q', '-b', 'dev');
    commit('b', 'app: squashed change (#10)');
    // GH-1622: dev's notes, read from the dev ref (not the working tree), and main has no release-notes directory yet.
    mkdirSync(path.join(dir, 'data', 'release-notes'), { recursive: true });
    writeFileSync(path.join(dir, 'data', 'release-notes', 'next.json'), '{"version":"next","units":[],"rules":["A."],"fixes":[]}');
    git('add', 'data/release-notes/next.json');
    // The lead's ruling of 23 Nov 2026: dev's pending deploy steps, read from the dev ref like next.json.
    mkdirSync(path.join(dir, 'data', 'release'), { recursive: true });
    writeFileSync(path.join(dir, 'data', 'release', 'deploy-steps.json'), '{"steps":[{"id":"s","issue":"GH-1680","text":"Apply 0005 first."}]}');
    git('add', 'data/release/deploy-steps.json');
    git('commit', '-q', '-m', 'data: the release notes (#12)');
    git('checkout', '-q', '-b', 'feature');
    commit('c', 'wip one');
    commit('d', 'wip two');
    git('checkout', '-q', 'dev');
    git('merge', '-q', '--no-ff', 'feature', '-m', 'Merge pull request #11 from o/feature\n\nsim: merged change');
    git('checkout', '-q', 'main');
    // The release on main shipped "A." already (v1.0.1.json), so dev's next.json repeating it is flagged.
    mkdirSync(path.join(dir, 'data', 'release-notes'), { recursive: true });
    writeFileSync(path.join(dir, 'data', 'release-notes', 'v1.0.1.json'), '{"version":"1.0.1","units":[],"rules":["A."],"fixes":[]}');
    git('add', 'data/release-notes/v1.0.1.json');
    commit('v', 'chore(release): v1.0.1 [skip ci]');
    git('checkout', '-q', 'dev');
    git('merge', '-q', '--no-ff', 'main', '-m', "Merge branch 'main' into dev");

    const out = path.join(dir, 'body.md');
    const printed = execFileSync('node', [SCRIPT, '--base=main', '--head=dev', `--out=${out}`], { cwd: dir, encoding: 'utf8' });
    expect(printed).toBe('action=create\nnumber=\ntitle=promote: dev to main (3 PRs)\n');
    const body = readFileSync(out, 'utf8');
    expect(body.startsWith('**Deploy steps, do these first:**\n\n- [ ] **GH-1680:** Apply 0005 first.\n\n**Promotion:')).toBe(true);
    expect(body).toContain('- app: squashed change (PR 10)');
    expect(body).toContain('- sim: merged change (PR 11)');
    expect(body).not.toContain('wip');
    expect(body).not.toContain('Merge branch');
    expect(body).toContain('**Release notes:** `data/release-notes/next.json` holds 0 new units, 1 rule or feature, 0 fixes.');
    expect(body).toContain('**1 of them already shipped** (v1.0.1 on `main`)');

    // The same range against an open PR of ours that a bot has appended to: an update that keeps the bot's text.
    const open = path.join(dir, 'open.json');
    writeFileSync(open, JSON.stringify([{ number: 5, title: 'old', body: `stale\n${MARKER}\n${END}\n\nbot summary` }]));
    const again = execFileSync('node', [SCRIPT, '--base=main', '--head=dev', `--open=${open}`, `--out=${out}`], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(again).toBe('action=update\nnumber=5\ntitle=promote: dev to main (3 PRs)\n');
    const updated = readFileSync(out, 'utf8');
    expect(updated.startsWith(body.trimEnd())).toBe(true);
    expect(updated.endsWith(`${END}\n\nbot summary\n`)).toBe(true);

    // GH-1409 (c): with no --ci the body says main's result is unknown; with a failed main run in --ci it says NOT GREEN, and still exits 0.
    expect(body).toContain('**Main CI:** unknown.');
    const ci = path.join(dir, 'ci.json');
    writeFileSync(ci, JSON.stringify({ tip: null, latest: null, main: { status: 'completed', conclusion: 'failure', html_url: 'https://x/9', head_sha: 'abcdef1234567' } }));
    execFileSync('node', [SCRIPT, '--base=main', '--head=dev', `--ci=${ci}`, `--out=${out}`], { cwd: dir, encoding: 'utf8' });
    expect(readFileSync(out, 'utf8')).toContain('**Main CI: NOT GREEN.** The newest `ci` run on `main` is **failure** on `abcdef123`: https://x/9');
  });
});

// GH-1622: the conflict every promotion after a release hits unless main was merged back into dev first. main's release
// emptied next.json; dev drafted new entries on the old base. The line names it; after the back-merge it is gone.
describe('the CLI: next.json conflicting after a release', { timeout: GIT_REPO_TIMEOUT_MS }, () => {
  it('reports the conflict, and nothing once main is merged back into dev', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'promotion-pr-conflict-'));
    const git = (...a: string[]) =>
      execFileSync('git', a, {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
      });
    const notes = path.join(dir, 'data', 'release-notes');
    const write = (name: string, text: string) => {
      writeFileSync(path.join(notes, name), text);
      git('add', `data/release-notes/${name}`);
    };
    git('init', '-q', '-b', 'main');
    mkdirSync(notes, { recursive: true });
    write('next.json', '{\n  "version": "next",\n  "units": [],\n  "rules": ["A."],\n  "fixes": []\n}\n');
    git('commit', '-q', '-m', 'promote (#1)');
    git('branch', 'dev');
    // The release on main: next.json shipped as v1.0.0.json and emptied.
    write('v1.0.0.json', '{\n  "version": "1.0.0",\n  "units": [],\n  "rules": ["A."],\n  "fixes": []\n}\n');
    write('next.json', '{\n  "version": "next",\n  "units": [],\n  "rules": [],\n  "fixes": []\n}\n');
    git('commit', '-q', '-m', 'chore(release): v1.0.0 [skip ci]');
    // dev drafts the next release WITHOUT the back-merge, dropping the shipped entry as the guide says.
    git('checkout', '-q', 'dev');
    write('next.json', '{\n  "version": "next",\n  "units": [],\n  "rules": ["B."],\n  "fixes": []\n}\n');
    git('commit', '-q', '-m', 'data: notes (#2)');

    const out = path.join(mkdtempSync(path.join(os.tmpdir(), 'promotion-pr-body-')), 'body.md');
    execFileSync('node', [SCRIPT, '--base=main', '--head=dev', `--out=${out}`], { cwd: dir, encoding: 'utf8' });
    expect(readFileSync(out, 'utf8')).toContain('**It conflicts between `main` and `dev`**');

    // The fix: main merged back into dev (resolved to dev's draft), and the line no longer reports a conflict.
    try {
      git('merge', '-q', '--no-ff', 'main', '-m', "Merge branch 'main' into dev");
    } catch {
      write('next.json', '{\n  "version": "next",\n  "units": [],\n  "rules": ["B."],\n  "fixes": []\n}\n');
      git('commit', '-q', '--no-edit');
    }
    execFileSync('node', [SCRIPT, '--base=main', '--head=dev', `--out=${out}`], { cwd: dir, encoding: 'utf8' });
    const after = readFileSync(out, 'utf8');
    expect(after).toContain('holds 0 new units, 1 rule or feature, 0 fixes.');
    expect(after).not.toContain('conflicts');
    expect(after).not.toContain('already shipped');
    // No deploy-steps.json on dev: no section, the body opens with the summary as it always did.
    expect(after.startsWith('**Promotion: `dev` to `main`.**')).toBe(true);
    // Read-only: the check moved no ref and left the working tree clean.
    expect(git('status', '--porcelain')).toBe('');
    expect(git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('dev');
  });
});

describe('mainLine (GH-1409 c: main green before a promotion, report-only)', () => {
  const run = (status: string, conclusion: string | null) => ({ status, conclusion, html_url: 'https://github.com/o/r/actions/runs/9', head_sha: 'a1b2c3d4e5f6' });
  it('green only for a completed success', () => {
    expect(mainLine({ main: run('completed', 'success') })).toBe(
      '**Main CI:** green. The newest `ci` run on `main` is **success** on `a1b2c3d4e`: https://github.com/o/r/actions/runs/9',
    );
  });
  it('failure, timed_out and cancelled are each NOT GREEN, name the conclusion, and say it is a report', () => {
    for (const c of ['failure', 'timed_out', 'cancelled']) {
      const line = mainLine({ main: run('completed', c) });
      expect(line).toContain('**Main CI: NOT GREEN.**');
      expect(line).toContain(`**${c}**`);
      expect(line).toContain('docs/agent-notes/main-green.md');
      expect(line).toContain('it does not block the merge');
    }
  });
  it('a run still going is not green and says to wait', () => {
    const line = mainLine({ main: run('in_progress', null) });
    expect(line).toContain('**in_progress** (not finished)');
    expect(line).toContain('Wait for it before merging.');
    expect(line).not.toContain('green');
  });
  it('a completed run with no conclusion is not green', () => {
    expect(mainLine({ main: run('completed', null) })).toContain('NOT GREEN');
  });
  it('unknown when nothing could be read, including no ci at all', () => {
    const unknown = '**Main CI:** unknown. No `ci` push run on `main` could be read. Check main before merging.';
    expect(mainLine({ main: null })).toBe(unknown);
    expect(mainLine({})).toBe(unknown);
    expect(mainLine(null)).toBe(unknown);
  });
  it('the body carries the line right after the dev CI line, and still without a main run', () => {
    const base = { entries: entriesOf(REAL), headSha: 'h'.repeat(12), baseSha: 'b'.repeat(12) };
    const body = renderBody({ ...base, ci: { tip: { status: 'completed', conclusion: 'success', html_url: 'u' }, main: run('completed', 'failure') } });
    const dev = body.indexOf('**Latest dev CI:**');
    const main = body.indexOf('**Main CI: NOT GREEN.**');
    expect(dev).toBeGreaterThan(0);
    expect(main).toBeGreaterThan(dev);
    expect(main).toBeLessThan(body.indexOf('**This PR has no `ci` run of its own.**'));
    expect(renderBody({ ...base, ci: null })).toContain('**Main CI:** unknown.');
  });
});

describe('the promotion workflow reads main\'s own ci run (GH-1409 c)', () => {
  const wf = readFileSync(new URL('../../../.github/workflows/promotion-pr.yml', import.meta.url), 'utf8');
  it('queries ci.yml push runs on main and hands them to the body as `main`', () => {
    expect(wf).toContain('ci.yml/runs?branch=main&event=push&per_page=1');
    expect(wf).toContain("'{tip: $t[0], latest: $l[0], main: $m[0]}'");
  });

  // The two strings above stay true if `main` is fed dev's newest run (`--slurpfile m ".../latest.json"`), and the body
  // would then report dev's run as main's. So pin the plumbing end to end: main's query writes main.json, and `m` reads
  // main.json and nothing else.
  it('writes the main-branch query to main.json, and `m` is slurped from main.json alone', () => {
    const lines = wf.split('\n');
    const at = lines.findIndex((l) => l.includes('ci.yml/runs?branch=main&event=push&per_page=1'));
    expect(at, 'the main-branch query').toBeGreaterThanOrEqual(0);
    // The query's whole command: its line and every continuation (a trailing backslash) after it.
    let end = at;
    while (lines[end].trimEnd().endsWith('\\')) end++;
    const query = lines.slice(at, end + 1).join('\n');
    // Every file the command writes (the query's own redirect and the "unknown" fallback's) is main.json.
    expect(query.match(/> "\$RUNNER_TEMP\/[^"]*"/g)).toEqual(['> "$RUNNER_TEMP/main.json"', '> "$RUNNER_TEMP/main.json"']);
    expect(query).not.toMatch(/(tip|latest)\.json/);
    expect(wf).toContain('--slurpfile m "$RUNNER_TEMP/main.json"');
    expect(wf.match(/--slurpfile m "[^"]*"/g)).toEqual(['--slurpfile m "$RUNNER_TEMP/main.json"']);
    // And dev's two files are still dev's: t from tip.json, l from latest.json.
    expect(wf).toContain('--slurpfile t "$RUNNER_TEMP/tip.json" --slurpfile l "$RUNNER_TEMP/latest.json"');
  });
});
