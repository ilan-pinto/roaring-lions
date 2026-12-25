# Either/or upgrades (GH-1384): what is built, and why the switch should wait

2026-12-25, read and measured on `origin/dev` `a7046a608`. No code, tuning or unit data changes.

The design asked for already exists: `2026-11-17-branched-upgrade-tiers-design.md`, ruled by the lead
(Q1 to Q11, R12, R13). This note does not replace it. It points to it, and adds one finding that
should be settled before `BRANCHES_OPEN` goes to true (the lead's ruling of 27 Nov: around 27 Dec).

## 1. The finding: seven of the thirteen units have a choice that does nothing

The sim reads armour and penetration only for a HARD target, one with 30 mm of frontal armour or
more (`SOFT_ARMOR_LIMIT`). All 15 armed enemy types are soft (15 mm at most). So against every
enemy in the game a penetration or face bonus has no effect.

| unit | choice that does nothing | the other choice |
|---|---|---|
| `mbt_lavi` | Long-rod round (`long_rod`) | `fire_control` |
| `ifv_namer` | `tungsten_belt` | `stabilised_sight` |
| `apc_eitan` | `ap_belt` | `gyro_mount` |
| `inf_squad` | `steel_core` | `red_dot` |
| `sniper_team` | `tungsten_core` | `match_optic` |
| `heli_peten` | `heavy_rounds` | `helmet_sight` |
| `jeep_shoded` | `frontal_plate` | `run_flat` |

**Measured.** Each unit at full tiers against each armed enemy type, 2 v 4, 10 seeds
(88000000..88000009), 1,200 ticks, 150 fights a choice. Compared tick by tick on alive, hp, position
and suppression with the same unit holding tier 2 only on that track. All seven choices above: **0 of
150 fights differ**. Their siblings differ in 5 to 150 of 150. (The sim's state hash is no use here:
it records each shot's penetration, so it differs with no effect on any unit.) The script is in §6.

**So the other choice is better in every campaign mission and against the computer**, which is what
the lead ruled out. A player can pay 950 credits for the Long-rod round and get nothing over tier 2.

**In a KDF v KDF room with brigade kit**, by the penetration formula: Long-rod, steel core and frontal
plate still do nothing (penetration already certain, or impossible, or the jeep is soft). The other
four help only against a few KDF vehicles.

**Why the gates passed.** Validator rule B5 compares the two patches, not their effect. The backtest
and cost curve check that a choice breaks no target, and a choice that does nothing breaks none.

**Not caused by branching.** Today's linear tier 3 already adds penetration that no enemy can feel.
Branching puts a price on it.

## 2. The other gates, run now

- `pnpm balance -- --branches`: all targets met in the base table, both uniform max-tier tables and
  every mixed vector it prints.
- `validate_balance.py --max-tier` on both branches, with and without the staged units: exit 0 on all
  four lines.
- The six other units (`at_team`, `mortar_team`, `dozer_d9`, `apc_kipod`, `scout_shachaf`,
  `recon_drone`): both choices are read by the sim. My fights are at about 6 tiles, so they cannot
  judge sight range against optics, and I make no claim that those two are balanced in play.

## 3. The five points of the brief

1. **Units and choices:** 13 units, numbers in the 17 Nov design §2.1. §1 above is what is wrong.
2. **Owners of today's tiers:** its §4. They keep branch 1, with one free Switch or a full Return.
   Branch 1 is the live choice on all seven, so nobody is defaulted onto a dead one. The free Switch
   would move them onto it.
3. **Schema, Garage, saves, rooms:** its §1, §3, §4, §4.5 and §4.3. Built, switched off (PRs 1584,
   1606, 1608; server side GH-1680).
4. **On the figure or vehicle:** its §3.3. Both choices draw today's tier-3 parts (Q6), and the icon
   has a split corner star (PR 2001). No new art.
5. **Slices and questions:** below.

## 4. Slices

| order | slice | size |
|---|---|---|
| 1 | A validator check that fails when a branch changes nothing against any enemy (the §6 measurement as a test) | 1 day |
| 2 | New second branches for the seven, on stats soft targets test, with the validator rules widened to allow it | 2 to 3 days |
| 3 | Balance gates, the dead-choice check, then the switch and its release line | 1 day |

For slice 2 the upgrade paths that can matter against soft targets are accuracy, hp, suppression
resistance, optics and sight. Candidates: firepower gets "accuracy or sight"; the jeep gets "hp or
suppression resistance". Numbers are not proposed here: they need a fit. Rules B3 and B4 (both
branches patch the tier below's paths) would have to change.

## 5. Questions for the lead

1. **Hold the switch?** Recommended: yes, until the seven are fixed.
2. **If it must go on now:** open only the six other units? Recommended: no. It is under the issue's
   ten, and it needs data work anyway.
3. **May the seven trade penetration for a different stat?** Recommended: yes. The other route, making
   armour matter for enemies, changes combat in every mission.

## 6. The measurement script

Put it in `tools/src/backtest/`, and run it with `tsx` from `tools/`.

```ts
import { Sim, fx } from '@lions/sim';
import { units, applyUpgrades, maxTiers, branchedTracks } from '@lions/data';

const enemies = Object.values(units).filter((u: any) => u.faction !== 'kdf' && (u.weapons ?? []).length > 0) as any[];
const SEEDS = 10;

function fight(mine: any, foe: any, seed: number, foes: number): number {
  const sim = new Sim({ seed, width: 32, height: 16, capacity: 16 });
  const a = sim.addUnitType(mine);
  const b = sim.addUnitType(foe);
  sim.spawn(a, 0, fx.from(4.5), fx.from(8.5));
  sim.spawn(a, 0, fx.from(4.5), fx.from(10.5));
  for (let i = 0; i < foes; i++) sim.spawn(b, 1, fx.from(10.5 + (i % 2)), fx.from(5.5 + i), 32768);
  let h = 0;
  const st = sim.state;
  for (let t = 0; t < 1200; t++) {
    sim.tick();
    for (let i = 0; i < sim.entityCount; i++)
      for (const v of [st.alive[i], st.hp[i], st.posX[i], st.posY[i], st.suppression[i]]) h = (Math.imul(h, 31) + (v | 0)) | 0;
  }
  return h;
}

console.log(`enemy types ${enemies.length}, seeds ${SEEDS}, 1200 ticks, 2 v 4`);
for (const u of Object.values(units) as any[]) {
  if (u.faction !== 'kdf') continue;
  for (const track of branchedTracks(u)) {
    const full = maxTiers(u);
    const t2 = applyUpgrades(u, { ...full, [track]: 2 }, {}, true);
    const last = u.upgrades[track].tiers[2];
    const out: string[] = [];
    for (const pick of [1, 2] as const) {
      const bx = applyUpgrades(u, full, { [track]: pick }, true);
      // only the branched track differs from t2; the others are at max in both
      let differ = 0, total = 0;
      for (const foe of enemies) for (let s = 0; s < SEEDS; s++) {
        total++;
        if (fight(bx, foe, 88_000_000 + s, 4) !== fight(t2, foe, 88_000_000 + s, 4)) differ++;
      }
      out.push(`${last.branches[pick - 1].id}: ${differ}/${total}`);
    }
    console.log(u.id.padEnd(14), 'fights that differ from tier 2 ->', out.join(' | '));
  }
}
```
