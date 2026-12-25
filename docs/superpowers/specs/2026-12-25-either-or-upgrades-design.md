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

## 7. Seven replacement choices, measured (design only)

**The question for you:** may these seven units get the choices below in place of today's, including replacing **both** choices on the Lavi?

| Unit | Choice A | Choice B | B better / A better (of 60 matchups) | What I would take, and when |
|---|---|---|---|---|
| Rifle Squad | Accuracy 66% → 70% | +50 health | 10 / 6 | Health when advancing or attacked. Accuracy is at least as good in a close stand-off. |
| Shoded Jeep | +52 more health (today's "Run-flat") | Steadier under fire (resists suppression 50% → 80%), replaces "Frontal plate" | 6 / 2 | Steadiness for long-range fights. Health otherwise. |
| Namer IFV | Accuracy 76% → 80% | Faster (20%) | 4 / 5 | Speed on an attack, accuracy to hold ground. |
| AH-64 Peten | Accuracy 66% → 70% | Faster (20%) | 7 / 2 | Speed, mostly for getting onto a target. |
| Eitan APC | Accuracy 66% → 70% | Steadier under fire (70% → 95%) | 4 / 2 | Weak pair: the difference is close to chance. Accuracy unless it is taking fire up close. |
| Lavi MBT | Faster (20%) | Steadier under fire (80% → 95%) | 3 / 9 | Speed on an attack, steadiness to hold against close infantry. |
| Sniper Team | Accuracy 94% → 98% | Reload 5% faster | 1 / 2 | No real difference. Accuracy. |

**How sure.** Rifle Squad, Jeep, Peten, Namer and Lavi each have matchups where each choice is better. Eitan and Sniper are too close to call, and I would not ship them as they are. Most of these differences are small: on the vehicles the choice changes the result in only a few matchups.

**The Lavi needs both choices replaced.** Its accuracy choice (91% → 95%) changed no matchup beyond chance.

**Reload is mostly unusable.** The game counts whole ticks between shots, so on fast guns a small increase does nothing or jumps 17% to 50% at once.

**Measured.** 15 armed enemy types x 4 situations (close, long range, advancing, attacked), enemy numbers picked to make each fight even. Score: health left on each side, averaged over 90 s. 60 seeds (89300000..89300059), a matchup counts when the gap is over 3 standard errors and over 0.02 (the sniper and the reload rows: same seeds). Candidates were first screened on seeds 89200000..89200029. Each unit was at full tiers elsewhere and two strong. Not measured: your own army around the unit, terrain and cover, real missions, or price.

**Build work this would need:** two new upgradeable stats (speed, rate of fire) in the allowed list and schema, the branch rules B3 and B4 loosened, and the balance gates run again.

## 8. Text that promises what the unit cannot do

**Visible to players today** (switch off):
- **"Penetration X → Y"** on the Firepower track of 21 units: Eitan APC, Kipod Screen Carrier, Zaron Missile Team, Spike AT Team, Loitering Munition, Tzinah Breach Team, Combat Engineers, Shiryonan Demolition Carrier, AH-64 Peten, Peten Gunship, UH-60 Yanshuf, Namer IFV, Chomet Grenadier Squad, Rifle Squad, Shoded Jeep, Lavi MBT, Lavi Ambush Tank, 60mm Mortar Team, Shachaf Scout Car, Sniper Team, Yahalom Engineers. No enemy can feel it. It only counts against your own side's armoured vehicles.
- **"Front / Side / Rear armour X → Y"** on the Armour track of 11 units that stay below the armour threshold: Zaron Missile Team, Spike AT Team, Tzinah Breach Team, Combat Engineers, Chomet Grenadier Squad, Nemala Medic Team, Rifle Squad, Shoded Jeep, 60mm Mortar Team, Sniper Team, Yahalom Engineers. It never counts against anything.

**Behind the switch:** the names "Long-rod round", "Tungsten belt", "Armour-piercing belt", "Tungsten-core round", "Heavy 30 mm rounds", "Steel-core ammunition", "Frontal plate", and each "Gives up: Penetration stays X (not Y)" line. The same keys exist in the fr, de, es-ES and ru catalogues.

The first list is a fault players can see now, whatever you decide about the switch.

## 9. The pairing script

Seeds 89300000 version. The screening run used N = 30, seed 89200000, 2 standard errors and arms `sight +2`, `suppression +0.15`, `rof x1.05/1.1/1.2`, `speed x1.2`, `hp x1.1`.

```ts
// Either/or second choices (GH-1384). Run from tools/: tsx src/backtest/<this> <unit id>
import { Sim, fx } from '@lions/sim';
import { units, applyUpgrades, maxTiers, branchedTracks } from '@lions/data';

const all = units as any;
const enemies = Object.values(all).filter((u: any) => u.faction !== 'kdf' && (u.weapons ?? []).length > 0) as any[];
const SCEN = ['close', 'long', 'advance', 'attacked'] as const;
const COUNTS = [1, 2, 4, 8, 16];
const N = 60, PICK_SEED = 89_100_000, SEED = 89_300_000, TICKS = 1800;

/** Time-averaged (my hp fraction - enemy hp fraction): a faster kill scores higher. */
function fight(mine: any, foe: any, scen: string, n: number, seed: number): number {
  const sim = new Sim({ seed, width: 48, height: 24, capacity: 24 });
  const a = sim.addUnitType(mine), b = sim.addUnitType(foe);
  const range = Math.max(...mine.weapons.map((w: any) => w.range_tiles));
  const d = scen === 'close' ? 5 : scen === 'long' ? Math.min(range - 0.5, 20) : 20;
  const x0 = 8.5, x1 = x0 + d;
  const ours = [sim.spawn(a, 0, fx.from(x0), fx.from(10.5)), sim.spawn(a, 0, fx.from(x0), fx.from(13.5))];
  const theirs: number[] = [];
  for (let i = 0; i < n; i++)
    theirs.push(sim.spawn(b, 1, fx.from(x1 + (i >> 3)), fx.from(8.5 + (i % 8)), 32768));
  if (scen === 'advance') sim.queueCommand({ kind: 'attackMove', ids: ours, x: fx.from(x1), y: fx.from(12.5) });
  if (scen === 'attacked') sim.queueCommand({ kind: 'attackMove', ids: theirs, x: fx.from(x0), y: fx.from(12.5) });
  const st = sim.state;
  const sum = (ids: number[]) => ids.reduce((s, i) => s + (st.alive[i] ? Math.max(st.hp[i], 0) : 0), 0);
  const h0 = sum(ours), h1 = sum(theirs);
  let acc = 0, samples = 0, last = 0;
  for (let t = 1; t <= TICKS; t++) {
    sim.tick();
    if (t % 20 !== 0) continue;
    const m = sum(ours) / h0, e = sum(theirs) / h1;
    last = m - e; acc += last; samples++;
    if (m === 0 || e === 0) break;
  }
  return (acc + last * (TICKS / 20 - samples)) / (TICKS / 20);
}

const id = process.argv[2]!;
const u = all[id];
const track = branchedTracks(u)[0]!;
const t2 = () => structuredClone(applyUpgrades(u, { ...maxTiers(u), [track]: 2 }, {}, true)) as any;
const make = (f: (x: any) => void) => { const x = t2(); f(x); return x; };
const jeep = id === 'jeep_shoded';
const A = make((x) => { if (jeep) x.hull.hp += 52; else x.weapons[0].accuracy += 0.04; });
const speed = (k: number) => make((x) => { x.mobility.speed_tiles_s *= k; });
const supp = (k: number) => make((x) => { x.hull.suppression_resistance = Math.min(0.95, x.hull.suppression_resistance + k); });
const sight = (k: number) => make((x) => { x.sensors.sight_tiles += k; });
const hp = (k: number) => make((x) => { x.hull.hp = Math.round(x.hull.hp * k); });
const rof = (k: number) => make((x) => { x.weapons[0].rof_per_min *= k; });
const Bs: Record<string, any> = ({
  inf_squad: { 'hp+10%': hp(1.1), 'sight+2': sight(2) },
  sniper_team: { 'reload+10%': rof(1.1), 'hp+10%': hp(1.1) },
  jeep_shoded: { 'speed+35%': speed(1.35), 'sight+4': sight(4), 'suppression+0.3': supp(0.3) },
  ifv_namer: { 'speed+20%': speed(1.2), 'suppression+0.15': supp(0.15) },
  apc_eitan: { 'suppression+0.25': supp(0.25), 'speed+35%': speed(1.35), 'sight+4': sight(4) },
  heli_peten: { 'speed+20%': speed(1.2), 'hp+20%': hp(1.2) },
  mbt_lavi: { 'speed+20%': speed(1.2), 'suppression+0.15': supp(0.15), 'reload+15%': rof(1.15) },
} as any)[id];

const base = t2();
const matchups: { foe: any; scen: string; n: number }[] = [];
for (const foe of enemies) for (const scen of SCEN) {
  let best = COUNTS[0]!, bestAbs = 9;
  for (const n of COUNTS) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += fight(base, foe, scen, n, PICK_SEED + k);
    if (Math.abs(s / 4) < bestAbs) { bestAbs = Math.abs(s / 4); best = n; }
  }
  matchups.push({ foe, scen, n: best });
}
const run = (x: any) => matchups.map((m) => Array.from({ length: N }, (_, k) => fight(x, m.foe, m.scen, m.n, SEED + k)));
const T = run(base), RA = run(A);
function cmp(p: number[][], q: number[][]) {
  const up: string[] = [], down: string[] = [];
  let sum = 0;
  p.forEach((row, i) => {
    const d = row.map((v, k) => v - q[i]![k]!);
    const mean = d.reduce((a, b) => a + b, 0) / N;
    const se = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / (N - 1) / N);
    sum += mean;
    if (Math.abs(mean) > 0.02 && Math.abs(mean) > 3 * se) (mean > 0 ? up : down).push(`${matchups[i]!.scen}:${matchups[i]!.foe.id}`);
  });
  return { up, down, mean: sum / p.length };
}
const tally = (l: string[]) => SCEN.map((s) => l.filter((x) => x.startsWith(s + ':')).length).join('/');
const a = cmp(RA, T);
console.log(JSON.stringify({ id, arm: 'A', vsT2: [a.up.length, a.down.length, +a.mean.toFixed(4)] }));
if (id === 'mbt_lavi') { const v = cmp(run(Bs['speed+20%']), run(Bs['suppression+0.15'])); console.log(JSON.stringify({ id, arm: 'speed vs suppression', bWins: v.up.length, aWins: v.down.length, bByScen: tally(v.up), aByScen: tally(v.down), mean: +v.mean.toFixed(4) })); }
for (const [name, x] of Object.entries(Bs)) {
  const R = run(x);
  const t = cmp(R, T), v = cmp(R, RA);
  console.log(JSON.stringify({ id, arm: name, vsT2: [t.up.length, t.down.length, +t.mean.toFixed(4)],
    bWins: v.up.length, aWins: v.down.length, of: matchups.length, bByScen: tally(v.up), aByScen: tally(v.down), mean: +v.mean.toFixed(4) }));
}
```
