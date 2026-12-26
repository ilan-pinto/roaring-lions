// GH-1384: every upgrade choice changes something against some enemy, and so does what it has over its sibling. The
// tier below alone is not enough: a pick that carries all of today's tier 3 differs from it whatever its new stat does.
import { describe, expect, it } from 'vitest';
import { applyUpgrades, branchedTracks, branchOf, maxTiers, units, type UpgradableUnit } from '@lions/data';
import type { UnitTypeJson } from '@lions/sim';
import { firstDifference } from './backtest/branch-effect';

const roster = Object.values(units) as unknown as (UnitTypeJson & UpgradableUnit & { faction: string })[];
const foes = roster.filter((u) => u.faction !== 'kdf' && (u.weapons ?? []).length > 0);

/** Every choice on the shipped roster, as `<unit>.<branch id>`. */
const choices = roster.flatMap((u) =>
  branchedTracks(u).flatMap((track) =>
    ([1, 2] as const).map((pick) => {
      const tiers = maxTiers(u);
      return {
        name: `${u.id}.${branchOf(u, track)![pick - 1].id}`,
        below: applyUpgrades(u, { ...tiers, [track]: tiers[track] - 1 }, {}, true),
        upgraded: applyUpgrades(u, tiers, { [track]: pick }, true),
        own: withoutOwnGains(u, track, pick),
      };
    })
  )
);

/** The unit with pick `pick` of `track` stripped of what it has over its sibling: each path it ends higher on is set to
 *  where the sibling ends (the sibling's delta, else the tier below's, else none). `gains` names those paths. */
function withoutOwnGains(u: (typeof roster)[number], track: string, pick: 1 | 2) {
  const copy = structuredClone(u);
  const tiers = copy.upgrades![track]!.tiers;
  const last = tiers[tiers.length - 1] as unknown as { branches: { patch: Record<string, number> }[] };
  const below = (tiers[tiers.length - 2] as { patch: Record<string, number> } | undefined)?.patch ?? {};
  const mine = last.branches[pick - 1]!.patch;
  const theirs = last.branches[2 - pick]!.patch;
  const gains = Object.keys(mine).filter((path) => mine[path]! > (theirs[path] ?? below[path] ?? 0));
  for (const path of gains) {
    const level = theirs[path] ?? below[path];
    if (level === undefined) delete mine[path];
    else mine[path] = level;
  }
  return { gains, unit: applyUpgrades(copy, maxTiers(copy), { [track]: pick }, true) };
}
describe('an upgrade choice does something against some enemy (GH-1384)', () => {
  it('reads real enemies and real choices', () => {
    expect(foes.length).toBeGreaterThanOrEqual(15);
    expect(choices.length).toBeGreaterThanOrEqual(2);
  });

  // Seven choices did nothing until 26 Dec 2026 (every penetration one, and the jeep's frontal plate). There is no
  // list of exceptions: a new dead choice is a red test.
  it.each(choices)('$name', ({ name, below, upgraded }) => {
    expect(firstDifference(below, upgraded, foes), `${name} changes nothing against any enemy`).not.toBeNull();
  }, 60_000);

  it.each(choices)('$name: what it has over its sibling', ({ name, upgraded, own }) => {
    expect(own.gains.length, `${name} has nothing its sibling lacks`).toBeGreaterThan(0);
    expect(firstDifference(own.unit, upgraded, foes), `${name}: its ${own.gains.join(', ')} changes nothing against any enemy`).not.toBeNull();
  }, 60_000);
});
