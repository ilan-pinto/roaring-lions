// GH-1384 slice 1: every upgrade choice changes something against some enemy.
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
      };
    })
  )
);

/** Choices measured to do nothing (GH-1384, 26 Dec 2026). The lead ruled they are fixed before the switch opens.
 *  An entry that starts to change something fails below: delete it then. Never add one to get a new choice through. */
const KNOWN_DEAD = new Set([
  'mbt_lavi.long_rod',
  'ifv_namer.tungsten_belt',
  'apc_eitan.ap_belt',
  'inf_squad.steel_core',
  'sniper_team.tungsten_core',
  'heli_peten.heavy_rounds',
  'jeep_shoded.frontal_plate',
]);

describe('an upgrade choice does something against some enemy (GH-1384)', () => {
  it('reads real enemies and real choices', () => {
    expect(foes.length).toBeGreaterThanOrEqual(15);
    expect(choices.length).toBeGreaterThanOrEqual(2);
    for (const name of KNOWN_DEAD) expect(choices.map((c) => c.name)).toContain(name);
  });

  it.each(choices)('$name', ({ name, below, upgraded }) => {
    const found = firstDifference(below, upgraded, foes);
    if (KNOWN_DEAD.has(name)) expect(found, `${name} changes a fight now: take it off KNOWN_DEAD`).toBeNull();
    else expect(found, `${name} changes nothing against any enemy`).not.toBeNull();
  }, 60_000);
});
