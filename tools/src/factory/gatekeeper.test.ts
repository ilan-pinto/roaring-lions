// The gatekeeper's decision (docs/superpowers/specs/2026-11-24-code-factory-design.md, §0.1 step 2). Literal fixtures:
// each refusal changes ONE thing from the clean PR, so each test fails if that one rule is removed.
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { appJwt, commitBody, commitHeadline, decide, type Pr } from '../../factory/gatekeeper.mjs';

const CLEAN: Pr = {
  number: 1761, title: 'app: fix (GH-12)', body: null, state: 'open', draft: false, baseRef: 'dev', headRef: 'claude/fix',
  headRepo: 'lead/roaring-lions', repo: 'lead/roaring-lions', author: 'lead', labels: ['factory:approved'], changedFiles: 1,
};
const FILES = ['packages/app/src/x.ts'];
const LABELED = { action: 'labeled', label: 'factory:approved' };
const EDITED = { action: 'edited' };

describe('decide: enable', () => {
  it('enables an approved clean PR on the label event', () => {
    expect(decide(LABELED, CLEAN, FILES)).toEqual({ action: 'enable', reasons: ['The PR is approved and no exclusion applies.'], unlabel: false });
  });
  it('enables on another event while the PR carries the label', () => {
    expect(decide({ action: 'ready_for_review' }, CLEAN, FILES).action).toBe('enable');
  });
});

describe('decide: each exclusion alone refuses (and removes the label on the label event)', () => {
  const cases: [string, Partial<Pr>, string[] | null][] = [
    ['HOLD FOR LEAD title', { title: 'hold for lead: rename' }, FILES],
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
    ['the gatekeeper itself', {}, ['tools/factory/gatekeeper.mjs']],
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
      const d = decide(LABELED, { ...CLEAN, ...change }, files);
      expect(d.action).toBe('disable');
      expect(d.unlabel).toBe(true);
      expect(d.reasons.length).toBeGreaterThan(0);
    });
  }
  it('an exclusion that appears later disables but keeps the label', () => {
    const d = decide(EDITED, { ...CLEAN, title: 'HOLD FOR LEAD: x' }, FILES);
    expect(d.action).toBe('disable');
    expect(d.unlabel).toBe(false);
  });
});

describe('decide: withdrawing and doing nothing', () => {
  it('synchronize disables and unlabels', () => {
    const d = decide({ action: 'synchronize' }, CLEAN, FILES);
    expect(d).toEqual({ action: 'disable', reasons: ['New commits were pushed after approval, so the PR needs a fresh review.'], unlabel: true });
  });
  it('converted_to_draft disables and unlabels', () => {
    const d = decide({ action: 'converted_to_draft' }, { ...CLEAN, draft: true }, FILES);
    expect(d.action).toBe('disable');
    expect(d.unlabel).toBe(true);
  });
  it('removing the approval label disables without unlabelling', () => {
    const d = decide({ action: 'unlabeled', label: 'factory:approved' }, { ...CLEAN, labels: [] }, FILES);
    expect(d).toEqual({ action: 'disable', reasons: ['The factory:approved label was removed, so auto-merge is turned off.'], unlabel: false });
  });
  it('an unrelated label event on an unapproved PR does nothing', () => {
    const d = decide({ action: 'labeled', label: 'area:ui' }, { ...CLEAN, labels: ['area:ui'] }, FILES);
    expect(d.action).toBe('none');
    expect(d.unlabel).toBe(false);
  });
  it('a push to an unapproved PR does nothing', () => {
    expect(decide({ action: 'synchronize' }, { ...CLEAN, labels: [] }, FILES).action).toBe('none');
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
