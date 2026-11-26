/**
 * GH-1752 gap 1 (GH-1680 C5, PR 1721): while the server holds a member's credits, the debrief's credit row is the LIVE line
 * (`victoryCreditLine`, `debriefOpts.credits`), and the after-action report carries NO static `{ paid, balance }` row, or the
 * player reads two credit rows, one of them the local estimate. The choice is one expression inside main.ts's victory
 * handler, which no unit test can reach (it is a closure over the running mission), so nothing held it: keeping the static
 * row visible left every test green. This reads the source, as `branch_switch_wiring.test.ts` reads main.ts's replay start.
 *
 * The oracle is literal text, never imported. The after-action renders a static row whenever `credits` is set
 * (`ui/after-action.ts`, `if (i.credits)`), so the gate is the whole guarantee.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const MAIN = readFileSync(join(ROOT, 'packages/app/src/main.ts'), 'utf8');

describe('the static credit row hides while the live credit line shows (GH-1680 C5, GH-1752)', () => {
  it('the report takes creditsInfo only when there is no live line, and in exactly one place', () => {
    // Every property that hands the report the local `{ paid, balance }` estimate.
    const rows = [...MAIN.matchAll(/\bcredits:\s*([^,\n]*\bcreditsInfo\b[^,\n]*)/g)].map((m) => m[1]?.trim());
    expect(rows).toEqual(['creditLineFeed === undefined ? creditsInfo : undefined']);
  });

  it('the debrief gets the live line exactly when it exists', () => {
    expect(MAIN.match(/\.\.\.\(creditLineFeed !== undefined \? \{ credits: creditLineFeed \} : \{\}\)/g)).toHaveLength(1);
  });

  it('the after-action draws a static row from any `credits` it is given (why the gate above is the guarantee)', () => {
    const aar = readFileSync(join(ROOT, 'packages/app/src/ui/after-action.ts'), 'utf8');
    expect(aar).toMatch(/if \(i\.credits\) \{/);
  });
});
