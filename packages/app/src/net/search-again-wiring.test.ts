// "Find another opponent" and the no-result panel, as `main.ts` wires them. The battlefield is not a function a unit test can boot, so,
// as the other wiring specs here do, this reads its text: the pieces themselves are tested where they live (`net-end.test.ts`,
// `outcome.test.ts`, `versus-routes.test.ts`, `versus-public.test.ts`).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
const part = (from: string, to: string): string => {
  const a = main.indexOf(from);
  const b = main.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`main.ts no longer holds "${from}" ... "${to}"`);
  return main.slice(a, b);
};

describe('the end panel, wired', () => {
  it('only a public match asks for a search, and only it goes to the queue; both panels take the same exits', () => {
    const exits = part('const endExits = ()', 'const showNoResult = ');
    expect(exits).toContain('if (match.publicRoom === true) askSearch();');
    expect(exits).toContain('req.navigate(match.publicRoom === true ? routes.versusPublic() : routes.versus());');
    expect(main.match(/askSearch\(\)/g)).toHaveLength(1);
    expect(main.match(/\.\.\.endExits\(\),/g)).toHaveLength(2);
  });

  it('a match with no result gets its panel once the frames have run out, never over a result and never for a spectator', () => {
    const run = part('const runRoomFrames = ', 'const loop = ');
    expect(run).toContain('const none = result === null && ran === 0 ? rk().noResultOf(transport.status()) : null;');
    expect(run.indexOf('if (result !== null) showMatchEnd(result);')).toBeLessThan(run.indexOf('else if (none !== null && !spectating) showNoResult(none);'));
    const panel = part('const showNoResult = ', 'const showMatchEnd = ');
    expect(panel).toContain('if (netEnd !== null || spectating) return;');
    // The status line would say the same thing under the panel.
    expect(panel).toContain('netStatus?.dispose();');
  });
});
