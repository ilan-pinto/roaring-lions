// GH-1384: the credit Buy's purchase telemetry names the branch through `tierLabel`, in main.ts. A source-level pin (the boot code is not run
// by a unit test): the purchase item of a credit tier is built by the helper, and by no hand-written template.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const main = readFileSync(fileURLToPath(new URL('../main.ts', import.meta.url)), 'utf8');

describe('the credit tier purchase names its branch (GH-1384)', () => {
  it("main.ts builds the purchase item with tierLabel from the new account's pick", () => {
    expect(main).toContain("telemetry().account('purchase', account, { item: tierLabel(unitId, track, tier, account.picks?.[unitId]?.[track]), price });");
  });
  it('and writes no template of the form unit.track.tier for a purchase item', () => {
    expect(main).not.toMatch(/item: `\$\{unitId\}\.\$\{track\}\.\$\{tier\}`/);
  });
});
