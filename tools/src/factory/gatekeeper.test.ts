// The gatekeeper's decision (docs/superpowers/specs/2026-11-24-code-factory-design.md, §0.1 step 2). Literal fixtures:
// each refusal changes ONE thing from the clean PR, so each test fails if that one rule is removed.
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  APP_LOGIN, APPROVED, MARK_DISABLED, MARK_ENABLED, SIM_GUARD, appJwt, approvedShaFrom, approvedShaOf, checkRunOf, checkRunsFrom, checksVerdict, commitBody,
  commitHeadline, decide, fetchAllComments, labelAppliedBy, latestRuns, mergeMutation, parseApprovers, repeatsLastWord, runIdOf,
  type CheckRun, type GateEvent, type Pr, type Who,
} from '../../factory/gatekeeper.mjs';

const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const CLEAN: Pr = {
  number: 1761, title: 'app: fix (GH-12)', body: null, state: 'open', draft: false, baseRef: 'dev', headRef: 'claude/fix',
  headRepo: 'lead/roaring-lions', repo: 'lead/roaring-lions', author: 'lead', labels: ['factory:approved'], changedFiles: 1,
  headSha: SHA,
};
const FILES = ['packages/app/src/x.ts'];
const LABELED: GateEvent = { action: 'labeled', label: 'factory:approved', sender: 'lead', sha: SHA };
const EDITED: GateEvent = { action: 'edited', sender: 'lead', sha: SHA };
const WHO: Who = { approvers: ['lead'], simGuardBy: 'lead', approvedSha: SHA };

const run = (name: string, conclusion: string | null = 'success', status = 'completed'): CheckRun => ({ name, status, conclusion });
/** The gatekeeper's own run as the API reports it: a GitHub Actions job, so the app is `github-actions`. */
const own = (conclusion: string | null = 'success', status = 'completed', name = 'gatekeeper'): CheckRun => ({ name, status, conclusion, app: 'github-actions' });
const GREEN_RUNS: CheckRun[] = [
  run('gates'), run('memory'), run('visual'), run('determinism (ubuntu-latest)'),
  run('determinism (macos-latest)'), run('determinism (windows-latest)'), run('lint'),
];
const without = (name: string) => GREEN_RUNS.filter((r) => r.name !== name);
const swap = (name: string, r: CheckRun) => GREEN_RUNS.map((x) => (x.name === name ? r : x));
const GREEN = checksVerdict(GREEN_RUNS);
const decideG = (event: GateEvent, pr: Pr, files: string[] | null, who: Who = WHO) => decide(event, pr, files, GREEN, who);

describe('checksVerdict', () => {
  it('is ok when everything finished green', () => {
    expect(checksVerdict(GREEN_RUNS)).toEqual({ ok: true, reasons: [] });
  });
  it('accepts a skipped macos or windows leg and a neutral extra run', () => {
    expect(checksVerdict(swap('determinism (macos-latest)', run('determinism (macos-latest)', 'skipped'))).ok).toBe(true);
    expect(checksVerdict(swap('determinism (windows-latest)', run('determinism (windows-latest)', 'skipped'))).ok).toBe(true);
    expect(checksVerdict(swap('lint', run('lint', 'neutral'))).ok).toBe(true);
  });
  it('refuses a run that is still running', () => {
    expect(checksVerdict(swap('visual', run('visual', null, 'in_progress')))).toEqual({ ok: false, reasons: ['visual is still running.'] });
  });
  it('refuses a red memory', () => {
    expect(checksVerdict(swap('memory', run('memory', 'failure')))).toEqual({ ok: false, reasons: ['memory failed.'] });
  });
  it('refuses a red visual', () => {
    expect(checksVerdict(swap('visual', run('visual', 'failure')))).toEqual({ ok: false, reasons: ['visual failed.'] });
  });
  it('refuses a cancelled or timed-out extra run', () => {
    expect(checksVerdict(swap('lint', run('lint', 'cancelled'))).reasons).toEqual(['lint ended as cancelled.']);
  });
  it('refuses a missing visual', () => {
    expect(checksVerdict(without('visual'))).toEqual({ ok: false, reasons: ['visual is missing.'] });
  });
  it('refuses a missing memory, gates or ubuntu determinism run', () => {
    expect(checksVerdict(without('memory')).reasons).toEqual(['memory is missing.']);
    expect(checksVerdict(without('gates')).reasons).toEqual(['gates is missing.']);
    expect(checksVerdict(without('determinism (ubuntu-latest)')).reasons).toEqual(['determinism (ubuntu-latest) is missing.']);
  });
  it('refuses a missing macos leg', () => {
    expect(checksVerdict(without('determinism (macos-latest)')).reasons).toEqual(['determinism (macos-latest) is missing.']);
  });
  it('refuses a required run that was skipped', () => {
    expect(checksVerdict(swap('gates', run('gates', 'skipped'))).reasons).toEqual(['gates did not succeed (skipped).']);
  });
  it("ignores the gatekeeper's own in-progress run", () => {
    expect(checksVerdict([...GREEN_RUNS, own(null, 'in_progress')])).toEqual({ ok: true, reasons: [] });
  });
  it("ignores the gatekeeper's own failed runs", () => {
    expect(checksVerdict([...GREEN_RUNS, own('failure'), own('failure'), own(null, 'in_progress')])).toEqual({ ok: true, reasons: [] });
  });
  it('still refuses a red visual beside a green gatekeeper, and a CI job merely named like it', () => {
    expect(checksVerdict([...swap('visual', run('visual', 'failure')), own()])).toEqual({ ok: false, reasons: ['visual failed.'] });
    expect(checksVerdict([...GREEN_RUNS, run('gatekeeper-foo', 'failure')]).reasons).toEqual(['gatekeeper-foo failed.']);
  });
  it('refuses a head that carries only gatekeeper runs (skipping them must not make an empty set pass)', () => {
    const v = checksVerdict([own(), own(null, 'in_progress')]);
    expect(v.ok).toBe(false);
    expect(v.reasons).toContain('gates is missing.');
  });
  // GH-1813: the skip is the gatekeeper's OWN run, matched by its exact name and its app, never by name alone.
  it("counts a case or whitespace variant of the gatekeeper's name, even from the Actions app", () => {
    expect(checksVerdict([...GREEN_RUNS, own(null, 'in_progress', 'Gatekeeper')]).reasons).toEqual(['Gatekeeper is still running.']);
    expect(checksVerdict([...GREEN_RUNS, own('failure', 'completed', ' gatekeeper')]).reasons).toEqual([' gatekeeper failed.']);
    expect(checksVerdict([...GREEN_RUNS, own('failure', 'completed', 'gatekeeper ')]).reasons).toEqual(['gatekeeper  failed.']);
    expect(checksVerdict([...GREEN_RUNS, own('failure', 'completed', 'GATEKEEPER')]).reasons).toEqual(['GATEKEEPER failed.']);
  });
  it("counts a check named exactly 'gatekeeper' from another app, red or still running", () => {
    const other = (conclusion: string | null, status = 'completed'): CheckRun => ({ name: 'gatekeeper', status, conclusion, app: 'some-other-app' });
    expect(checksVerdict([...GREEN_RUNS, other('failure')]).reasons).toEqual(['gatekeeper failed.']);
    expect(checksVerdict([...GREEN_RUNS, other(null, 'in_progress')]).reasons).toEqual(['gatekeeper is still running.']);
    expect(checksVerdict([...GREEN_RUNS, other('success')])).toEqual({ ok: true, reasons: [] });   // counted, and green
  });
  it("counts a 'gatekeeper' run the API gave no app for, and a commit status of that name (fail closed)", () => {
    expect(checksVerdict([...GREEN_RUNS, run('gatekeeper', 'failure')]).reasons).toEqual(['gatekeeper failed.']);
    expect(checksVerdict([...GREEN_RUNS, { name: 'gatekeeper', status: 'in_progress', conclusion: null, app: null }]).reasons).toEqual(['gatekeeper is still running.']);
  });
  it("reads the app from a run as the API returns it, and skips only the Actions app's gatekeeper", () => {
    const api = (app: { slug?: string } | null, name = 'gatekeeper', conclusion: string | null = 'failure') => checkRunOf({ name, status: 'completed', conclusion, app });
    expect(api({ slug: 'github-actions' })).toEqual({ name: 'gatekeeper', status: 'completed', conclusion: 'failure', app: 'github-actions', run: null });
    expect(api(null).app).toBeNull();
    expect(checksVerdict([...GREEN_RUNS, api({ slug: 'github-actions' })])).toEqual({ ok: true, reasons: [] });
    expect(checksVerdict([...GREEN_RUNS, api({ slug: 'another-app' })]).reasons).toEqual(['gatekeeper failed.']);
    // The dry-run payload may carry the API's own shape (`app: { slug }`): the verdict reads it the same way.
    expect(checksVerdict([...GREEN_RUNS, { name: 'gatekeeper', status: 'in_progress', conclusion: null, app: { slug: 'github-actions' } }])).toEqual({ ok: true, reasons: [] });
  });
  it('refuses zero check runs (an empty list must not pass)', () => {
    const v = checksVerdict([]);
    expect(v.ok).toBe(false);
    expect(v.reasons[0]).toBe('There are no check runs on the head commit yet.');
  });
});

describe('decide: merge', () => {
  it('merges an approved, clean, green PR on the label event', () => {
    expect(decideG(LABELED, CLEAN, FILES)).toEqual({ action: 'merge', reasons: ['The PR is approved, no exclusion applies and CI is finished and green.'], unlabel: false });
  });
  it('never merges on any event but the labeling one (pinned)', () => {
    for (const action of ['ready_for_review', 'edited', 'opened', 'reopened', 'synchronize', 'unlabeled', 'converted_to_draft']) {
      expect(decideG({ action, sender: 'lead', sha: SHA }, CLEAN, FILES).action, action).not.toBe('merge');
    }
    expect(decideG({ action: 'labeled', label: 'area:ui', sender: 'lead', sha: SHA }, CLEAN, FILES).action).not.toBe('merge');
  });
  it('refuses and unlabels when visual is red', () => {
    const d = decide(LABELED, CLEAN, FILES, checksVerdict(swap('visual', run('visual', 'failure'))), WHO);
    expect(d).toEqual({ action: 'none', reasons: ['visual failed.'], unlabel: true });
  });
  it('refuses and unlabels when CI is still running', () => {
    const d = decide(LABELED, CLEAN, FILES, checksVerdict(swap('memory', run('memory', null, 'queued'))), WHO);
    expect(d).toEqual({ action: 'none', reasons: ['memory is still running.'], unlabel: true });
  });
  it('refuses and unlabels when there are no checks at all', () => {
    const d = decide(LABELED, CLEAN, FILES, checksVerdict([]), WHO);
    expect(d.action).toBe('none');
    expect(d.unlabel).toBe(true);
  });
});

describe('decide: who applied the label, and which commit', () => {
  it('refuses a sender who is not an approver, and removes the label', () => {
    const d = decideG({ ...LABELED, sender: 'mallory' }, CLEAN, FILES);
    expect(d.action).toBe('disable');
    expect(d.unlabel).toBe(true);
    expect(d.reasons[0]).toContain('FACTORY_APPROVERS');
  });
  it('compares logins without case', () => {
    expect(decideG({ ...LABELED, sender: 'LEAD' }, CLEAN, FILES).action).toBe('merge');
  });
  it('fails closed when FACTORY_APPROVERS is empty', () => {
    const d = decideG(LABELED, CLEAN, FILES, { ...WHO, approvers: [] });
    expect(d).toEqual({ action: 'disable', reasons: ['FACTORY_APPROVERS is not set: no one may approve yet.'], unlabel: true });
  });
  it('refuses when the live head is not the labelled sha', () => {
    const d = decideG(LABELED, { ...CLEAN, headSha: OTHER_SHA }, FILES);
    expect(d).toEqual({ action: 'disable', reasons: ['New commits since approval; re-review and re-label.'], unlabel: true });
  });
  it('a labelling event whose label is gone from the live PR does not merge (GH-2403: an un-approve before a queued run starts)', () => {
    const d = decide(LABELED, { ...CLEAN, labels: [] }, FILES, GREEN, WHO);
    expect(d).toEqual({ action: 'disable', reasons: ['The factory:approved label is no longer on the PR (it was removed after this labelling event), so the event does not count.'], unlabel: false });
  });
  it('refuses when the event carries no sha', () => {
    expect(decideG({ ...LABELED, sha: undefined }, CLEAN, FILES).action).toBe('disable');
  });
  it('a non-labeled event on a moved head (lost synchronize) removes the label', () => {
    const d = decideG(EDITED, { ...CLEAN, headSha: OTHER_SHA }, FILES);
    expect(d.action).toBe('disable');
    expect(d.unlabel).toBe(true);
  });
  it('a non-labeled event with no recorded approval removes the label', () => {
    expect(decideG(EDITED, CLEAN, FILES, { ...WHO, approvedSha: null }).unlabel).toBe(true);
  });
  // GH-2404: no marker at all and a marker for another sha are two different facts, so they get two different reasons
  // (the action and the unlabel are the same). Literal strings: the oracle does not import the wording it checks.
  it('with no approved marker at all, says the gatekeeper has no record of deciding the approval', () => {
    expect(decideG(EDITED, CLEAN, FILES, { ...WHO, approvedSha: null })).toEqual({
      action: 'disable',
      reasons: ['The gatekeeper has no record of deciding this approval (its labelling run may not have run); label the PR factory:approved again.'],
      unlabel: true,
    });
  });
  it('with a marker for another sha, keeps the new-commits wording', () => {
    expect(decideG(EDITED, CLEAN, FILES, { ...WHO, approvedSha: OTHER_SHA })).toEqual({
      action: 'disable',
      reasons: ['The head commit is not the one that was approved (new commits since approval; re-review and re-label).'],
      unlabel: true,
    });
  });
  it('a non-labeled event on the approved head does nothing', () => {
    expect(decideG({ action: 'ready_for_review', sha: SHA }, CLEAN, FILES)).toEqual({ action: 'none', reasons: ['Only the factory:approved labeling event can merge.'], unlabel: false });
  });
});

describe('parseApprovers and labelAppliedBy', () => {
  it('splits, trims and lower-cases', () => {
    expect(parseApprovers(' Lead, bob ,,')).toEqual(['lead', 'bob']);
    expect(parseApprovers(undefined)).toEqual([]);
    expect(parseApprovers('')).toEqual([]);
  });
  const evs = [
    { event: 'labeled', label: { name: 'sim-guard:approved' }, actor: { login: 'agent' } },
    { event: 'labeled', label: { name: 'other' }, actor: { login: 'x' } },
    { event: 'labeled', label: { name: 'sim-guard:approved' }, actor: { login: 'lead' } },
    { event: 'unlabeled', label: { name: 'other' }, actor: { login: 'y' } },
  ];
  it('returns the LAST applier of the label', () => {
    expect(labelAppliedBy(evs, 'sim-guard:approved')).toBe('lead');
    expect(labelAppliedBy(evs.slice(0, 1), 'sim-guard:approved')).toBe('agent');
  });
  it('returns null when it was never applied or the actor is gone', () => {
    expect(labelAppliedBy(evs, 'nope')).toBeNull();
    expect(labelAppliedBy([{ event: 'labeled', label: { name: 'a' }, actor: null }], 'a')).toBeNull();
  });
});

describe('mergeMutation', () => {
  it('pins the squash to the labelled sha through expectedHeadOid', () => {
    const m = mergeMutation({ nodeId: 'PR_node' }, SHA, 'head (PR 1)', 'body');
    expect(m.query).toContain('expectedHeadOid:$sha');
    expect(m.query).toContain('mergeMethod:SQUASH');
    expect(m.variables).toEqual({ id: 'PR_node', h: 'head (PR 1)', b: 'body', sha: SHA });
  });
});

describe('the labels the gatekeeper names exist', () => {
  it('exports the literal label names', () => {
    expect(APPROVED).toBe('factory:approved');
    expect(SIM_GUARD).toBe('sim-guard:approved');
  });
});

describe('decide: the sim needs sim-guard:approved', () => {
  const SIM = ['packages/sim/src/combat.ts'];
  it('refuses a sim change without the label', () => {
    const d = decideG(LABELED, CLEAN, SIM);
    expect(d.action).toBe('disable');
    expect(d.unlabel).toBe(true);
    expect(d.reasons[0]).toContain('sim-guard:approved');
  });
  const withGuard = { ...CLEAN, labels: ['factory:approved', 'sim-guard:approved'] };
  it('merges a sim change that carries the label, applied by an approver', () => {
    expect(decideG(LABELED, withGuard, SIM).action).toBe('merge');
  });
  it('refuses a sim-guard label applied by someone who is not an approver, or unreadable', () => {
    expect(decideG(LABELED, withGuard, SIM, { ...WHO, simGuardBy: 'mallory' }).action).toBe('disable');
    expect(decideG(LABELED, withGuard, SIM, { ...WHO, simGuardBy: null }).unlabel).toBe(true);
    expect(decideG(LABELED, withGuard, SIM, { ...WHO, simGuardBy: undefined }).action).toBe('disable');
  });
  it('a sim PR needs the macos and windows determinism legs to be success, not skipped', () => {
    const skipped = swap('determinism (windows-latest)', run('determinism (windows-latest)', 'skipped'));
    expect(checksVerdict(skipped, true).reasons[0]).toContain('determinism (windows-latest) did not succeed (skipped)');
    expect(checksVerdict(skipped, true).ok).toBe(false);
    expect(checksVerdict(skipped, false).ok).toBe(true);
    expect(checksVerdict(GREEN_RUNS, true).ok).toBe(true);
    const mac = swap('determinism (macos-latest)', run('determinism (macos-latest)', 'skipped'));
    expect(checksVerdict(mac, true).ok).toBe(false);
  });
  it('does not treat packages/simulator as the sim', () => {
    expect(decideG(LABELED, CLEAN, ['packages/simulator/x.ts']).action).toBe('merge');
  });
});

describe('decide: each exclusion alone refuses (and removes the label on the label event)', () => {
  const cases: [string, Partial<Pr>, string[] | null][] = [
    ['HOLD FOR LEAD title', { title: 'hold for lead: rename' }, FILES],
    ['HOLD FOR LEAD at the end after a dash', { title: 'desktop: the demo build (GH-1418) — HOLD FOR LEAD: demo content cut' }, FILES],
    ['HOLD FOR LEAD in a trailing bracket', { title: 'economy: branch the upgrade tiers (GH-1384 design, HOLD FOR LEAD)' }, FILES],
    ['HOLD FOR LEAD in a leading bracket', { title: '[HOLD FOR LEAD] x' }, FILES],
    ['Next Release mixed case', { title: 'Next Release: chat safety' }, FILES],
    ['NEXT RELEASE title', { title: 'NEXT RELEASE notes' }, FILES],
    ['PARKED title', { title: 'app: thing (parked)' }, FILES],
    ['parked label', { labels: ['factory:approved', 'parked'] }, FILES],
    ['plan:gate label', { labels: ['factory:approved', 'plan:gate'] }, FILES],
    ['awaiting-ruling label', { labels: ['factory:approved', 'factory:awaiting-ruling'] }, FILES],
    ['blocked label', { labels: ['factory:approved', 'factory:blocked'] }, FILES],
    ['github-actions bot author', { author: 'github-actions[bot]' }, FILES],
    ['any other bot author', { author: 'renovate[bot]' }, FILES],
    ['head main', { headRef: 'main' }, FILES],
    ['visual-bless head', { headRef: 'visual-bless/2026-11-24' }, FILES],
    ['workflow file', {}, ['.github/workflows/ci.yml']],
    ['factory labels file', {}, ['.github/factory-labels.json']],
    ['arena results', {}, ['data/arena/results.json']],
    // GH-2591: every factory tool and the required aggregates take their entry test from this helper, so an edit to it can
    // make a gate a silent no-op. It is protected as tools/factory/ is, which is what such a no-op needed before the sweep.
    ['the shared entry test', {}, ['tools/is-main.mjs']],
    ['its type declaration', {}, ['tools/is-main.d.mts']],
    ['the gatekeeper itself', {}, ['tools/factory/gatekeeper.mjs']],
    ['an issue form', {}, ['.github/ISSUE_TEMPLATE/factory-feature.yml']],
    ['any other .github file', {}, ['.github/CODEOWNERS']],
    ['another factory tool', {}, ['tools/factory/labels.mjs']],
    ['a rename away from a workflow', {}, ['.github/workflows/x.yml']],
    ['a fork', { headRepo: 'someone/roaring-lions' }, FILES],
    ['a deleted head repo', { headRepo: null }, FILES],
    ['a draft', { draft: true }, FILES],
    ['base main', { baseRef: 'main' }, FILES],
    ['a closed PR', { state: 'closed' }, FILES],
    ['over 3000 files', { changedFiles: 3001 }, null],
    ['an unknown file list', {}, null],
  ];
  for (const [name, change, files] of cases) {
    it(name, () => {
      const d = decideG(LABELED, { ...CLEAN, ...change }, files);
      expect(d.action).toBe('disable');
      expect(d.unlabel).toBe(true);
      expect(d.reasons.length).toBeGreaterThan(0);
    });
  }
  it('a held title refuses in the same words as before the title rule became a table (GH-2407)', () => {
    expect(decideG(LABELED, { ...CLEAN, title: 'app: a thing [HOLD FOR LEAD: copy]' }, FILES).reasons).toEqual([
      'The title says HOLD FOR LEAD or NEXT RELEASE (anywhere in it), so only the lead merges it.',
    ]);
    expect(decideG(LABELED, { ...CLEAN, title: 'app: a thing (parked)' }, FILES).reasons).toEqual(['The title says PARKED.']);
    expect(decideG(LABELED, { ...CLEAN, title: 'NEXT RELEASE: parked work' }, FILES).reasons).toEqual([
      'The title says HOLD FOR LEAD or NEXT RELEASE (anywhere in it), so only the lead merges it.',
      'The title says PARKED.',
    ]);
  });
  it('an exclusion that appears later disables but keeps the label', () => {
    const d = decideG(EDITED, { ...CLEAN, title: 'HOLD FOR LEAD: x' }, FILES);
    expect(d.action).toBe('disable');
    expect(d.unlabel).toBe(false);
  });
});

describe('decide: withdrawing and doing nothing', () => {
  it('synchronize disables and unlabels', () => {
    const d = decideG({ action: 'synchronize' }, CLEAN, FILES);
    expect(d).toEqual({ action: 'disable', reasons: ['New commits were pushed after approval, so the PR needs a fresh review.'], unlabel: true });
  });
  it('converted_to_draft disables and unlabels', () => {
    const d = decideG({ action: 'converted_to_draft' }, { ...CLEAN, draft: true }, FILES);
    expect(d.action).toBe('disable');
    expect(d.unlabel).toBe(true);
  });
  it('removing the approval label disables without unlabelling', () => {
    const d = decideG({ action: 'unlabeled', label: 'factory:approved' }, { ...CLEAN, labels: [] }, FILES);
    expect(d).toEqual({ action: 'disable', reasons: ['The factory:approved label was removed, so auto-merge is turned off.'], unlabel: false });
  });
  it('an unrelated label event on an unapproved PR does nothing', () => {
    const d = decideG({ action: 'labeled', label: 'area:ui' }, { ...CLEAN, labels: ['area:ui'] }, FILES);
    expect(d.action).toBe('none');
    expect(d.unlabel).toBe(false);
  });
  it('a push to an unapproved PR does nothing', () => {
    expect(decideG({ action: 'synchronize' }, { ...CLEAN, labels: [] }, FILES).action).toBe('none');
  });
});

describe('commitHeadline and commitBody', () => {
  it('appends the PR number', () => {
    expect(commitHeadline({ title: 'app: fix (GH-12)', number: 1761 })).toBe('app: fix (GH-12) (PR 1761)');
  });
  it('drops a hash-plus-digits from the title', () => {
    expect(commitHeadline({ title: 'app: fix #561 colour', number: 7 })).toBe('app: fix colour (PR 7)');
  });
  it('takes the first paragraph, without hash refs, or nothing', () => {
    expect(commitBody({ body: 'First line, see #12.\nSecond line.\n\nSecond paragraph.' })).toBe('First line, see .\nSecond line.');
    expect(commitBody({ body: null })).toBe('');
  });
});

describe('appJwt', () => {
  it('is three base64url parts whose signature verifies with the public key', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwt = appJwt('12345', privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), 1_000_000);
    const parts = jwt.split('.');
    expect(parts).toHaveLength(3);
    for (const p of parts) expect(p).toMatch(/^[A-Za-z0-9_-]+$/);
    const dec = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
    expect(dec(parts[0])).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(dec(parts[1])).toEqual({ iat: 999_940, exp: 1_000_540, iss: '12345' });
    const ok = createVerify('RSA-SHA256').update(`${parts[0]}.${parts[1]}`).verify(publicKey, Buffer.from(parts[2], 'base64url'));
    expect(ok).toBe(true);
  });
});

describe('approvedShaFrom: only the app own marker counts', () => {
  const sha = (c: string) => c.repeat(40);
  it('reads the last marker the app wrote', () => {
    const comments = [
      { user: { login: 'lions-gatekeeper[bot]' }, body: `<!-- factory-gatekeeper:approved sha=${sha('a')} -->` },
      { user: { login: 'lions-gatekeeper[bot]' }, body: `<!-- factory-gatekeeper:approved sha=${sha('b')} -->` },
    ];
    expect(APP_LOGIN).toBe('lions-gatekeeper[bot]');
    expect(approvedShaFrom(comments)).toBe(sha('b'));
  });
  it('ignores a marker from another bot or a person, even when it is the latest', () => {
    const comments = [
      { user: { login: 'lions-gatekeeper[bot]' }, body: `<!-- factory-gatekeeper:approved sha=${sha('a')} -->` },
      { user: { login: 'github-actions[bot]' }, body: `<!-- factory-gatekeeper:approved sha=${sha('c')} -->` },
      { user: { login: 'someone' }, body: `<!-- factory-gatekeeper:approved sha=${sha('d')} -->` },
    ];
    expect(approvedShaFrom(comments)).toBe(sha('a'));
    expect(approvedShaFrom(comments.slice(1))).toBeNull();
  });
});

// GH-2548 (5): a head commit can carry two runs of one check name, one per workflow run (the check-runs API's `filter=latest` is
// per check suite: a commit with a push run and a pull_request run returned both `gates`). A draft PR's run reports a RED `gates`
// and `visual` on purpose (ci.yml, GH-2546 round 2), and marking it ready runs ci.yml again on the same sha. Only the newest run
// of each name, per app and workflow file, counts, as it does for GitHub's own required checks; a run with no id or no known
// workflow is never dropped (fail closed).
const CI = '.github/workflows/ci.yml';
describe('latestRuns: the newest run of each name, by id', () => {
  const at = (id: number, name: string, conclusion: string | null = 'success', status = 'completed', app: string | null = 'github-actions', workflow: string | undefined = CI): CheckRun =>
    ({ id, name, status, conclusion, app, workflow });
  /** The draft run's required names (ids 100-105, red aggregates), then the ready run's (ids 200-205, all green). */
  const DRAFT_RUN = [at(100, 'gates', 'failure'), at(101, 'visual', 'failure'), at(102, 'memory'), at(103, 'determinism (ubuntu-latest)'),
    at(104, 'determinism (macos-latest)'), at(105, 'determinism (windows-latest)')];
  const READY_RUN = [at(200, 'gates'), at(201, 'visual'), at(202, 'memory'), at(203, 'determinism (ubuntu-latest)'),
    at(204, 'determinism (macos-latest)'), at(205, 'determinism (windows-latest)')];

  it('a draft PR marked ready: the ready run supersedes the draft run\'s red placeholders, in either order in the list', () => {
    expect(checksVerdict([...DRAFT_RUN, ...READY_RUN])).toEqual({ ok: true, reasons: [] });
    expect(checksVerdict([...READY_RUN, ...DRAFT_RUN])).toEqual({ ok: true, reasons: [] });
  });
  it('the draft red still refuses until the ready run\'s check exists, and while it runs', () => {
    expect(checksVerdict(DRAFT_RUN).reasons).toEqual(['gates failed.', 'visual failed.']);
    const pending = READY_RUN.map((r) => (r.name === 'gates' ? at(200, 'gates', null, 'in_progress') : r));
    expect(checksVerdict([...DRAFT_RUN, ...pending]).reasons).toEqual(['gates is still running.']);
  });
  it('a newer red run is not hidden by an older green one', () => {
    expect(checksVerdict([...READY_RUN, at(300, 'gates', 'failure')]).reasons).toEqual(['gates failed.']);
  });
  it('keeps one run per name AND app: another app\'s run of the same name still counts', () => {
    expect(checksVerdict([...READY_RUN, at(150, 'gates', 'failure', 'completed', 'another-app')]).reasons).toEqual(['gates failed.']);
    expect(latestRuns([at(1, 'x'), at(2, 'x', 'success', 'completed', 'other'), at(3, 'x')]).map((r) => r.id)).toEqual([2, 3]);
  });
  it('keeps one run per workflow: another workflow\'s newer `visual` (visual-baseline.yml has a job of that name) does not stand in for ci.yml\'s', () => {
    const nightly = at(900, 'visual', 'success', 'completed', 'github-actions', '.github/workflows/visual-baseline.yml');
    expect(checksVerdict([...READY_RUN.map((r) => (r.name === 'visual' ? at(201, 'visual', 'failure') : r)), nightly]).reasons).toEqual(['visual failed.']);
    expect(latestRuns([at(1, 'x'), at(2, 'x', 'success', 'completed', 'github-actions', '.github/workflows/other.yml'), at(3, 'x')]).map((r) => r.id)).toEqual([2, 3]);
  });
  it('a run whose workflow is unknown is never dropped and never drops another', () => {
    const unknown: CheckRun = { ...at(999, 'gates'), workflow: undefined };
    expect(checksVerdict([...DRAFT_RUN.map((r) => ({ ...r, workflow: undefined })), ...READY_RUN]).reasons).toEqual(['gates failed.', 'visual failed.']);
    expect(latestRuns([at(5, 'gates', 'failure'), unknown]).map((r) => r.id)).toEqual([5, 999]);
    // two runs whose workflows could not be read are not ordered against each other either: the older red still counts
    const noWorkflow = (r: CheckRun): CheckRun => ({ ...r, workflow: undefined });
    expect(checksVerdict([...DRAFT_RUN.map(noWorkflow), ...READY_RUN.map(noWorkflow)]).reasons).toEqual(['gates failed.', 'visual failed.']);
  });
  it('a run with no id (a commit status, a dry-run fixture) is never dropped and never drops another', () => {
    const status: CheckRun = { name: 'gates', status: 'completed', conclusion: 'failure' };
    expect(checksVerdict([...READY_RUN, status]).reasons).toEqual(['gates failed.']);
    expect(latestRuns([status, at(5, 'gates')])).toEqual([status, at(5, 'gates')]);
  });
  it('checkRunOf keeps the id the API returns, and the Actions run its details_url names', () => {
    const r = checkRunOf({ id: 42, name: 'gates', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' },
      details_url: 'https://github.com/o/r/actions/runs/49428989273/job/152170471279' });
    expect(r.id).toBe(42);
    expect(r.run).toBe(49428989273);
  });
  it('the event is not in the key (GH-2570 item 2): a newer green push or dispatch run of ci.yml supersedes an older red pull_request one, as GitHub\'s required checks read it', () => {
    // The two runs differ only in the event that made them, which no CheckRun carries: what they share is the whole key. The
    // newer run stands for a push run or a workflow_dispatch run of ci.yml on the head sha alike.
    const prRun = at(100, 'gates', 'failure');
    const pushRun = at(200, 'gates');
    expect(latestRuns([prRun, pushRun])).toEqual([pushRun]);
    expect(checksVerdict([...READY_RUN.filter((r) => r.name !== 'gates'), prRun, pushRun])).toEqual({ ok: true, reasons: [] });
  });
  it('runIdOf reads only an Actions job url', () => {
    expect(runIdOf('https://github.com/o/r/actions/runs/7/job/8')).toBe(7);
    expect(runIdOf('https://coderabbit.ai/x/runs/7/job/8')).toBeNull();
    expect(runIdOf('https://github.com/o/r/actions/runs/7')).toBeNull();
    expect(runIdOf(null)).toBeNull();
  });
});

// GH-2404: main() read only the first 100 comments, so on a long thread the approved marker and the last word were missed.
// Literal pages: 100 comments on page 1, the one that matters on page 2 (comment 101).
describe('every page of the comments is read', () => {
  const sha = (c: string) => c.repeat(40);
  type Row = { user: { login: string }; body: string };
  const chatter = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ user: { login: 'someone' }, body: `comment ${i + 1}` }));
  const stub = (pages: Record<number, Row[]>, asked: string[] = []) => async (p: string) => {
    asked.push(p);
    return pages[Number(/&page=(\d+)/.exec(p)?.[1])] ?? [];
  };
  it('fetchAllComments keeps each comment whole (the author too) and asks for page 2 after a full page', async () => {
    const pages = { 1: chatter(100), 2: [{ user: { login: 'lions-gatekeeper[bot]' }, body: 'x' }] };
    const asked: string[] = [];
    const rows = await fetchAllComments(stub(pages, asked), 'o/r', 9);
    expect(asked).toEqual(['/repos/o/r/issues/9/comments?per_page=100&page=1', '/repos/o/r/issues/9/comments?per_page=100&page=2']);
    expect(rows).toHaveLength(101);
    expect(rows[100]).toEqual({ user: { login: 'lions-gatekeeper[bot]' }, body: 'x' });
  });
  it('finds the app approved marker on comment 101 of a two-page thread', async () => {
    const pages = {
      1: [{ user: { login: 'lions-gatekeeper[bot]' }, body: `<!-- factory-gatekeeper:approved sha=${sha('a')} -->` }, ...chatter(99)],
      2: [{ user: { login: 'lions-gatekeeper[bot]' }, body: `<!-- factory-gatekeeper:approved sha=${sha('c')} -->\nApproved at ${sha('c')}.` }],
    };
    expect(await approvedShaOf(stub(pages), 'o/r', 9)).toBe(sha('c'));
  });
  it('the dedupe sees a last word on page two, so the same word is not posted twice', async () => {
    const pages = {
      1: [...chatter(99), { user: { login: 'lions-gatekeeper[bot]' }, body: '<!-- factory-gatekeeper:disabled -->\nNot merged. An older word.' }],
      2: [{ user: { login: 'lions-gatekeeper[bot]' }, body: '<!-- factory-gatekeeper:disabled -->\nNot merged. The newest word.' }, ...chatter(1)],
    };
    const rows = await fetchAllComments(stub(pages), 'o/r', 9);
    expect(repeatsLastWord(rows, MARK_DISABLED, 'Not merged. The newest word.')).toBe(true);
    expect(repeatsLastWord(rows, MARK_DISABLED, 'Not merged. An older word.')).toBe(false);
    expect(repeatsLastWord(rows, MARK_ENABLED, 'Not merged. The newest word.')).toBe(false);
  });
  it('stops after a short page, and an empty thread is [] with no marker', async () => {
    let n = 0;
    const empty = async () => { n++; return []; };
    expect(await fetchAllComments(empty, 'o/r', 1)).toEqual([]);
    expect(n).toBe(1);
    expect(await approvedShaOf(empty, 'o/r', 1)).toBeNull();
    expect(repeatsLastWord([], MARK_DISABLED, 'Not merged.')).toBe(false);
  });
});

// GH-2570 item 1: the run-path step of checkRunsFrom (each Actions run's workflow file), with the API injected. Literal responses:
// the draft run (Actions run 11) and the ready run (Actions run 22) of ci.yml on the same head sha, as on a draft marked ready.
describe('checkRunsFrom: each Actions run\'s workflow file is read, once, and a read that fails keeps none', () => {
  const REPO = 'o/r';
  const job = (id: number, name: string, conclusion: string, actionsRun: number) => ({
    id, name, status: 'completed', conclusion, app: { slug: 'github-actions' },
    details_url: `https://github.com/o/r/actions/runs/${actionsRun}/job/${id + 1000}`,
  });
  const REQUIRED = ['gates', 'visual', 'memory', 'determinism (ubuntu-latest)', 'determinism (macos-latest)', 'determinism (windows-latest)'];
  const DRAFT = REQUIRED.map((n, i) => job(100 + i, n, n === 'gates' || n === 'visual' ? 'failure' : 'success', 11));
  const READY = REQUIRED.map((n, i) => job(200 + i, n, 'success', 22));
  const fake = (paths: Record<number, string | Error>, statuses: unknown[] = []) => {
    const calls: string[] = [];
    const getJson = async (path: string): Promise<unknown> => {
      calls.push(path);
      if (path === `/repos/${REPO}/commits/${SHA}/check-runs?per_page=100&page=1`) return { check_runs: [...DRAFT, ...READY] };
      if (path === `/repos/${REPO}/commits/${SHA}/status`) return { statuses };
      const m = /^\/repos\/o\/r\/actions\/runs\/(\d+)$/.exec(path);
      const got = m ? paths[Number(m[1])] : undefined;
      if (got instanceof Error) throw got;
      if (got !== undefined) return { path: got };
      throw new Error(`unexpected GET ${path}`);
    };
    return { getJson, calls };
  };

  it('a draft PR marked ready: both runs read as ci.yml, so the ready run supersedes the draft run\'s red placeholders', async () => {
    const { getJson, calls } = fake({ 11: CI, 22: CI });
    const runs = await checkRunsFrom(getJson, REPO, SHA);
    expect(runs.filter((r) => r.run === 11).map((r) => r.workflow)).toEqual(REQUIRED.map(() => CI));
    expect(runs.filter((r) => r.run === 22).map((r) => r.workflow)).toEqual(REQUIRED.map(() => CI));
    expect(checksVerdict(runs)).toEqual({ ok: true, reasons: [] });
    // one GET per Actions run, not one per check run
    expect(calls.filter((c) => c.includes('/actions/runs/'))).toEqual([`/repos/${REPO}/actions/runs/11`, `/repos/${REPO}/actions/runs/22`]);
  });
  it('a run whose workflow cannot be read keeps none, so the draft red still refuses (fail closed)', async () => {
    const { getJson } = fake({ 11: new Error('404'), 22: CI });
    const runs = await checkRunsFrom(getJson, REPO, SHA);
    expect(runs.filter((r) => r.run === 11).every((r) => r.workflow === undefined)).toBe(true);
    expect(checksVerdict(runs).reasons).toEqual(['gates failed.', 'visual failed.']);
  });
  it('an empty or missing path is no workflow either', async () => {
    const { getJson } = fake({ 11: '', 22: CI });
    const runs = await checkRunsFrom(getJson, REPO, SHA);
    expect(runs.filter((r) => r.run === 11).every((r) => r.workflow === undefined)).toBe(true);
    expect(checksVerdict(runs).reasons).toEqual(['gates failed.', 'visual failed.']);
  });
  it('two different workflow files are never ordered against each other', async () => {
    const { getJson } = fake({ 11: CI, 22: '.github/workflows/visual-baseline.yml' });
    expect(checksVerdict(await checkRunsFrom(getJson, REPO, SHA)).reasons).toEqual(['gates failed.', 'visual failed.']);
  });
  it('commit statuses follow the check runs, in the same shape', async () => {
    const { getJson } = fake({ 11: CI, 22: CI }, [{ context: 'ext/ci', state: 'pending' }, { context: 'ext/lint', state: 'error' }]);
    const runs = await checkRunsFrom(getJson, REPO, SHA);
    expect(runs.slice(-2)).toEqual([
      { name: 'ext/ci', status: 'in_progress', conclusion: null },
      { name: 'ext/lint', status: 'completed', conclusion: 'failure' },
    ]);
  });
});
