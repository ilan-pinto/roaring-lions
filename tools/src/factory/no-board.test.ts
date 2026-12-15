// The lead's ruling of 25 Nov 2026: there is no public factory board issue (the repo is public). Reports go to Actions summaries and
// artifacts, which the PM reads into the private plan page. This pins that the old switch is gone from every workflow and factory tool.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url);
const read = (dir: string, ok: (n: string) => boolean) =>
  readdirSync(new URL(dir, root)).filter(ok).map((n) => ({ n: `${dir}${n}`, text: readFileSync(new URL(`${dir}${n}`, root), 'utf8') }));

describe('no public factory board issue', () => {
  // Workflows, the factory tools AND their type files, and every agent doc (steward review of PR 1764: the var in an agent
  // doc or a .d.mts survived the narrower scan).
  const files = [
    ...read('.github/workflows/', () => true),
    ...read('tools/factory/', (n) => n.endsWith('.mjs') || n.endsWith('.d.mts')),
    ...read('.claude/agents/', (n) => n.endsWith('.md')),
  ];
  it('reads at least the factory workflows, tools, type files and agents (so the scan cannot pass vacuously)', () => {
    expect(files.some((f) => f.n.endsWith('factory-weekly-report.yml'))).toBe(true);
    expect(files.some((f) => f.n.endsWith('ci-watch.mjs'))).toBe(true);
    expect(files.some((f) => f.n.endsWith('ci-watch.d.mts'))).toBe(true);
    expect(files.some((f) => f.n.endsWith('devops-engineer.md'))).toBe(true);
  });
  it('names FACTORY_BOARD_ISSUE in no workflow, factory tool, type file or agent doc', () => {
    expect(files.filter((f) => f.text.includes('FACTORY_BOARD_ISSUE')).map((f) => f.n)).toEqual([]);
  });
});
