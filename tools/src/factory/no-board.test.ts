// The lead's ruling of 25 Nov 2026: there is no public factory board issue (the repo is public). Reports go to Actions summaries and
// artifacts, which the PM reads into the private plan page. This pins that the old switch is gone from every workflow and factory tool.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url);
const read = (dir: string, ok: (n: string) => boolean) =>
  readdirSync(new URL(dir, root)).filter(ok).map((n) => ({ n: `${dir}${n}`, text: readFileSync(new URL(`${dir}${n}`, root), 'utf8') }));

describe('no public factory board issue', () => {
  const files = [...read('.github/workflows/', () => true), ...read('tools/factory/', (n) => n.endsWith('.mjs'))];
  it('reads at least the factory workflows and tools (so the scan cannot pass vacuously)', () => {
    expect(files.some((f) => f.n.endsWith('factory-weekly-report.yml'))).toBe(true);
    expect(files.some((f) => f.n.endsWith('ci-watch.mjs'))).toBe(true);
  });
  it('names FACTORY_BOARD_ISSUE in no workflow and no factory tool', () => {
    expect(files.filter((f) => f.text.includes('FACTORY_BOARD_ISSUE')).map((f) => f.n)).toEqual([]);
  });
});
