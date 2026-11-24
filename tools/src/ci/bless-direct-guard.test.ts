// Q6 (code factory design §0, the lead, 24 Nov 2026): the bless workflow's `direct: true` path commits a baseline to
// dev with no review PR, so it is lead-only. This reads the workflow file CI runs and pins the guard: a step that
// refuses when `direct` is set and the actor is not the repository owner, placed before any checkout, capture or
// commit. Line based, like job-timeouts.test.ts: the workflow is plain block YAML.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const WORKFLOW = readFileSync(new URL('../../../.github/workflows/visual-baseline-bless.yml', import.meta.url), 'utf8');

/** The `- name:` steps of the job, in order, each with its `if:` and `run:` text. */
function steps(text: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  for (const line of text.split('\n')) {
    const named = /^ {6}- (?:name: (.*)|uses: (.*))$/.exec(line);
    if (named) out.push({ name: (named[1] ?? named[2] ?? '').trim(), body: '' });
    else if (out.length > 0) out[out.length - 1].body += line + '\n';
  }
  return out;
}

describe('the bless workflow: direct is lead-only (Q6)', () => {
  const all = steps(WORKFLOW);
  const guardAt = all.findIndex((s) => /direct bless/i.test(s.name));

  it('has a guard step that refuses a direct bless from anyone but the repository owner', () => {
    expect(guardAt).toBeGreaterThanOrEqual(0);
    const guard = all[guardAt];
    expect(guard.body).toMatch(/if: \$\{\{ inputs\.direct && github\.actor != github\.repository_owner \}\}/);
    expect(guard.body).toMatch(/exit 1/);
  });

  it('runs the guard before the checkout, the capture and the commit', () => {
    const first = (re: RegExp) => all.findIndex((s) => re.test(s.name));
    const checkout = first(/^actions\/checkout@/);
    const commit = first(/^Commit the new baseline/);
    expect(checkout).toBeGreaterThan(guardAt);
    expect(commit).toBeGreaterThan(guardAt);
  });
});
