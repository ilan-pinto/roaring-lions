// tools/factory/pr-body.mjs and its workflow (the lead, 17 Dec 2026): a PR into dev names the issue it finishes, and the domain
// skills its paths call for. Literal bodies; the expected verdicts are written out.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { closingProblem, skillsProblem, skillsSection } from '../../factory/pr-body.mjs';

const TEMPLATE = readFileSync(new URL('../../../.github/pull_request_template.md', import.meta.url), 'utf8');

describe('closingProblem', () => {
  it('passes a body with a closing line, the template form and the others the status steps read', () => {
    expect(closingProblem('## Summary\n\nCloses GH-2620\n')).toBeNull();
    expect(closingProblem('Fixes GH-12 and resolves GH-13')).toBeNull();
  });
  it('passes `Closes: none` with a reason, and refuses it without one', () => {
    expect(closingProblem('Closes: none (factory tooling the lead asked for in session)')).toBeNull();
    expect(closingProblem('Closes none: a dependency bump')).toBeNull();
    expect(closingProblem('Closes: none')).toMatch(/needs its reason/);
    expect(closingProblem('Closes: none ()')).toMatch(/needs its reason/);
    expect(closingProblem('Closes: none (deps)')).toBeNull();
    expect(closingProblem('Closes: none (ok)')).toMatch(/needs its reason/);
  });
  it('refuses "Part of" or "Refs" alone, naming why (GH-687 and its slices stayed in progress)', () => {
    expect(closingProblem('Part of GH-2201')).toMatch(/"Part of" or "Refs"/);
    expect(closingProblem('Refs GH-687')).toMatch(/"Part of" or "Refs"/);
  });
  it('refuses an empty body, and the bare template (its "Closes GH-" has no number; its guidance is a comment)', () => {
    expect(closingProblem('')).toMatch(/no closing line/);
    expect(closingProblem(null)).toMatch(/no closing line/);
    expect(closingProblem(TEMPLATE)).toMatch(/no closing line/);
  });
  it('reads no claim from code or an HTML comment', () => {
    expect(closingProblem('```\nCloses GH-1\n```')).toMatch(/no closing line/);
    expect(closingProblem('<!-- Closes GH-1 -->')).toMatch(/no closing line/);
    expect(closingProblem('<!-- Closes: none (a long enough reason) -->')).toMatch(/no closing line/);
  });
});

describe('skillsSection and skillsProblem', () => {
  const body = (section: string) => `## Summary\n\nCloses GH-1\n\n## Domain skills consulted\n\n<!-- guidance -->\n${section}\n\n## Falsification\n\nx`;
  it('reads the section between its heading and the next, without the template comment', () => {
    expect(skillsSection(body('rts-art-direction: metal capped at 0.7'))).toBe('rts-art-direction: metal capped at 0.7');
    expect(skillsSection('## Summary\n\nno section')).toBeNull();
    expect(skillsSection(TEMPLATE)).toBe('');
  });
  it('asks nothing when no skill is advised', () => {
    expect(skillsProblem('no section at all', [])).toBeNull();
  });
  it('passes a section that names an advised skill', () => {
    expect(skillsProblem(body('levant-terrain: Golan basalt ramp'), ['levant-terrain', 'rts-art-direction'])).toBeNull();
  });
  it('passes "None:" with a reason, and refuses a bare "None." (the template default)', () => {
    expect(skillsProblem(body('None: a refactor of the loader; nothing drawn changes'), ['rts-art-direction'])).toBeNull();
    expect(skillsProblem(body('None.'), ['rts-art-direction'])).toMatch(/call for rts-art-direction/);
  });
  it('refuses a missing section, an empty one, and one that names only a skill not advised', () => {
    expect(skillsProblem('## Summary\n\nCloses GH-1', ['levant-terrain'])).toMatch(/no "## Domain skills consulted" section/);
    expect(skillsProblem(TEMPLATE, ['levant-terrain'])).toMatch(/call for levant-terrain/);
    expect(skillsProblem(body('vehicle-movement'), ['levant-terrain'])).toMatch(/call for levant-terrain/);
    expect(skillsProblem(body('not-levant-terrain-notes'), ['levant-terrain'])).toMatch(/call for levant-terrain/);
    expect(skillsProblem(body('Opened levant-terrain, basalt ramp'), ['levant-terrain'])).toBeNull();
  });
});

describe('factory-pr-body.yml', () => {
  const text = readFileSync(new URL('../../../.github/workflows/factory-pr-body.yml', import.meta.url), 'utf8');
  const code = text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  it('runs on a PR into dev, re-runs on an edit, and never on pull_request_target', () => {
    expect(code).toMatch(/^on:\n {2}pull_request:\n {4}types: \[opened, edited, synchronize, reopened, ready_for_review\]\n {4}branches: \[dev\]\n/m);
    expect(code).not.toContain('pull_request_target');
  });
  it('reads only, holds no secret but the run token, and keeps the body out of the run line', () => {
    const block = code.match(/^permissions:\n((?: {2}.*\n)+)/m)?.[1] ?? '';
    expect(block).toBe('  contents: read\n  pull-requests: read\n');
    expect(code).not.toMatch(/secrets\./);
    expect(code).toContain('PR_BODY: ${{ github.event.pull_request.body }}');
    for (const line of code.split('\n').filter((l) => l.trim().startsWith('run:'))) expect(line).not.toContain('${{');
    expect(code).toContain('persist-credentials: false');
    expect(code).not.toMatch(/\b(pnpm|npm|npx|yarn)\b/);
  });
  it('skips a draft, a bot and the main back-merge', () => {
    expect(code).toContain("if: github.event.pull_request.draft == false && github.event.pull_request.user.type != 'Bot' && github.event.pull_request.head.ref != 'main'");
  });
});
