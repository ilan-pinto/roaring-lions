// GH-1384: the credit Buy's purchase telemetry names the branch through `tierLabel`, in main.ts. A source-level pin (the boot code is not run
// by a unit test): the purchase item of a credit tier is built by the helper, and by no hand-written template. Since GH-2444 the Buy itself
// is `garage-writes.ts`'s `creditTierBuy`, which sends `read.label(account)` for the account as written (its own test pins that); main.ts
// hands it the label and the event.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const main = readFileSync(fileURLToPath(new URL('../main.ts', import.meta.url)), 'utf8');
const writes = readFileSync(fileURLToPath(new URL('../garage-writes.ts', import.meta.url)), 'utf8');

describe('the credit tier purchase names its branch (GH-1384)', () => {
  it("main.ts builds the purchase item with tierLabel from the new account's pick", () => {
    expect(main).toContain('label: (account) => tierLabel(unitId, track, tier, account.picks?.[unitId]?.[track]),');
    expect(main).toContain("purchased: (account, item, price) => telemetry().account('purchase', account, { item, price }),");
    expect(writes).toContain('w.purchased(account, read.label(account), price);');
  });
  it('and writes no template of the form unit.track.tier for a purchase item', () => {
    expect(main).not.toMatch(/item: `\$\{unitId\}\.\$\{track\}\.\$\{tier\}`/);
  });
});
