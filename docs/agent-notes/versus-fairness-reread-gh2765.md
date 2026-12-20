# Versus fairness re-read: Milh Flats (large) and Rujm Sawda on unseen seeds (GH-2765, 19 Dec 2026)

**Report only.** Nothing here opens, closes or changes a map, a rules file, a mode or a tuning value. The readings
are for the lead's call. GH-974 (the Milh Flats (large) redo) and GH-2358 (the lane probe's spawn-order arm) came first; this
re-reads both maps with every arm of `pnpm versus:probe` that can take unseen seeds, and the S4 gate.

## Out of band

Every cell outside 60/40 is named here with its lean. **Offered** means a room a player can host today:
- both maps are mirror-only, with KDF v KDF the offered mirror (`FACTION_MATCHUP_MAPS` holds neither);
- `points` is offered on both maps (`WIN_MODE_FAIR_MAPS`);
- `flag` is offered on both, in the mirror, with the set-up rules (`FLAG_SETUP_MAPS`).

| Map | Cell | Offered? | Reading (pooled where two sets were played) | Lean |
|---|---|---|---|---|
| milh_flats_l | Sarim v Sarim, placed | no (report-only mirror) | 235 / 149 over 384 (A 55.2%, B 67.2%) | west 61.2% |
| milh_flats_l | KDF friendly (KDF west, Sarim east), placed | no | Sarim 232 of 384 | Sarim 60.4% |
| milh_flats_l | Sarim friendly (Sarim west, KDF east), placed | no | Sarim 275 of 384 | Sarim 71.6% |
| milh_flats_l | KDF friendly, economy | no | Sarim 125 of 192 | Sarim 65.1% |
| milh_flats_l | Sarim friendly, economy | no | Sarim 147 of 192 | Sarim 76.6% |
| rujm_sawda | tunnel cells 2, 3 and 4, both spawn orders | no (faction cells) | KDF 158 to 179 of 192 | KDF 82.3% to 93.2% |
| milh_flats_l (staged redo) | Sarim v Sarim, placed | not shipped | 308 / 76 over 384 | west 80.2% |
| milh_flats_l (staged redo) | KDF friendly, placed | not shipped | Sarim 280 of 384 | Sarim 72.9% |
| rujm_sawda (staged redo) | KDF friendly, placed | not shipped | KDF 273 of 384 | KDF 71.1% |
| rujm_sawda (staged redo) | Sarim friendly, placed | not shipped | A KDF 62.0%, B 55.7% | KDF 58.9% pooled (inside) |

Formations (S4 gate): one **TRIP**, on `milh_flats_l` KDF friendly, placed, both ends in Attack. The base is Sarim 59.9% and the arm
Sarim 68.8%, on 45 seeds toward Sarim against 28 away (p 0.060). It is a faction cell, so not offered. Every other cell passes, at
192 or 384 seeds.

**The offered annihilation mirror (KDF v KDF) is inside on both maps:**
- `milh_flats_l` east 51.0%, pooled over 384;
- `rujm_sawda` west 52.9%.

So are both offered `points` rooms, read with the probe's fixed aim (GH-2778), pooled over 384:
- `milh_flats_l` west 46.9% (A 48.4%, B 45.3%);
- `rujm_sawda` 50.0% (A west 54.2%, B east 54.2%).

**No offered room is out of band.** This note first recorded `points` on `milh_flats_l` at west 68.2%, out of band, and Rujm at
54.7%. Both readings were the probe's, not the room's: its points bot aimed a tile off the mirror image of the other seat's aim on
every even-sized zone (`points-aim-gh2778.md`). The lead keeps the Milh points room open (GH-2777, closed).

## Conditions

- **Tree.** `origin/dev` at 89584730d. The probe reads the SHIPPED data:
  - `data/maps/milh_flats_l.json` is still the first build (GH-920 B3, sha256 a4a67539...); the redo is staged;
  - `data/maps/rujm_sawda.json` (sha256 ff8e4ead...);
  - the rules files `data/versus/milh_flats_l.json` (7b045989...) and `data/versus/rujm_sawda.json` (1266a060...).
- **Seeds nobody had used.**
  - Set A: n = 27650..27841. Set B: n = 27200..27391, 192 each, `seedOf(n)` = 1000 + 7919 n.
  - Neither range appears in `docs/` or in a commit message before this read. The nearest used ranges are 28000-28191 and 29000-29383.
  - Set B was played where the S4 gate asked for it, and for the plain cells and the staged redos beside it.
- **Cap and seats.** `--cap=2100` (35 minutes, both maps' `cap_minutes`). The room seat table (`humanHeld [true, true]`). Every
  self-check passed.
- **Commands, from `tools/`.** `$M` = `milh_flats_l,rujm_sawda`, `$C` = `kdf/kdf,sarim/sarim,kdf/sarim,sarim/kdf`,
  `$A` = `--seeds=192 --seed-from=27650`, `$B` = `--seeds=192 --seed-from=27200`.
  ```
  tsx src/backtest/versus-probe.ts --maps=$M --arr=$C --cap=2100 $A --per-seed=placed.json              (and $B)
  tsx src/backtest/versus-probe.ts --maps=$M --arr=$C --cap=2100 $A --formation=attack [--formation-end=friendly|hostile] --per-seed=...
  tsx src/backtest/versus-probe.ts --maps=$M --economy --cap=2100 $A
  tsx src/backtest/versus-probe.ts --maps=rujm_sawda --tunnels --cap=2100 $A
  tsx src/backtest/versus-probe.ts --maps=$M --mode=points $A                                            (and $B, and --seed-from=0 on milh_flats_l)
  tsx src/backtest/versus-probe.ts --maps=$M --mode=flag $A
  tsx src/backtest/versus-probe.ts --maps=$M --arr=$C --cap=2100 $A --air-only
  tsx src/backtest/s4-gate.ts --end=<both|friendly|hostile> --base-a=placed.json --arm-a=<arm>.json [--base-b=placed-b.json --arm-b=<arm>-b.json]
  ```
- **The staged redos.**
  - They were played through a scratch wrapper, never committed. It calls `registerStaged('<id>_redo')` (`staged-map.ts`, GH-2358)
    and then the probe's own `main` with the same flags.
  - The staged files: `milh_flats_l_redo/map.json` e5fdefab..., `rujm_sawda_redo/map.json` 91746071....
- **Not read.**
  - The field-works arm: `versus-works.ts` has no `--seed-from` and always plays seeds 0..n-1, which are used.
  - The camp mode: neither map has one.
  - The tunnel arm on `milh_flats_l`: the map has no routes.

## Placed forces, shipped maps

West and east are by END (west is the friendly anchor, seat 0); a faction cell's lean is by faction.

| Map | Cell | Set A (west / east) | Set B | Pooled 384 |
|---|---|---|---|---|
| milh_flats_l | KDF v KDF | 97 / 95, west 50.5% | 91 / 101, east 52.6% | east 51.0% |
| milh_flats_l | Sarim v Sarim | 106 / 86, west 55.2% | 129 / 63, **west 67.2%** | **west 61.2%** |
| milh_flats_l | KDF friendly | 77 / 115, Sarim 59.9% | 75 / 117, **Sarim 60.9%** | **Sarim 60.4%** |
| milh_flats_l | Sarim friendly | 138 / 54, **Sarim 71.9%** | 137 / 55, **Sarim 71.4%** | **Sarim 71.6%** |
| rujm_sawda | KDF v KDF | 103 / 89, west 53.6% | 100 / 92, west 52.1% | west 52.9% |
| rujm_sawda | Sarim v Sarim | 82 / 110, east 57.3% | 100 / 92, west 52.1% | east 52.6% |
| rujm_sawda | KDF friendly | 94 / 98, Sarim 51.0% | 90 / 102, Sarim 53.1% | Sarim 52.1% |
| rujm_sawda | Sarim friendly | 90 / 102, KDF 53.1% | 93 / 99, KDF 51.6% | KDF 52.3% |

Every game ended by annihilation inside the cap. The `milh_flats_l` KDF mirror matches B4's first-build read (50.5% / 49.7%).
B4 called the Sarim mirror report-only; it is now over the bar on set B and pooled.

The aircraft-only arm (`--air-only`) reads game for game the same as this table: no placed force ends with aircraft alone, so the
rule decided nothing.

## Economy and tunnel arms (faction cells, set A)

| Map | Cell | Economy | Tunnels: 1 off / 2 Sarim tunnels / 3 v the KDF answer / 4 turtle |
|---|---|---|---|
| milh_flats_l | KDF friendly | 67 / 125, **Sarim 65.1%** | no routes |
| milh_flats_l | Sarim friendly | 147 / 45, **Sarim 76.6%** | no routes |
| rujm_sawda | KDF friendly | 105 / 87, KDF 54.7% | KDF 54.7% / **82.3%** / **83.9%** / **93.2%** |
| rujm_sawda | Sarim friendly | 84 / 108, KDF 56.3% | KDF 56.3% / **82.8%** / **85.4%** / **92.7%** |

Rujm Sawda's tunnel bar fails as written: cell 3 is outside, and cell 2 shows no Sarim edge over cell 1. The turtle does not win.
The Sarim tunnel plan loses ground to the plain economy game, by about 30 points. Neither map offers a faction room, so no player
plays these cells today.

## Win modes (set A, and set B for points)

| Map | Mode | Active seats | Goal share | Passive seat |
|---|---|---|---|---|
| milh_flats_l | points (fixed aim, GH-2778) | A 93 / 99 west 48.4%; B 87 / 105 west 45.3%; pooled west 46.9% | 99.5% / 99.0% | loses every game, from either end |
| rujm_sawda | points (fixed aim, GH-2778) | A 104 / 88 west 54.2%; B 88 / 104 west 45.8%; pooled 50.0% | 99.5% / 97.9% | loses every game |
| milh_flats_l | flag | 93 / 99, 51.6% | 0.0% (every game a wipe) | does not always lose |
| rujm_sawda | flag | 94 / 98, 51.0% | 0.5% | does not always lose |

- **The points rows were first read with the probe's old aim**, and are replaced above. The old aim read Milh A 128 / 64 (66.7%),
  B 134 / 58 (69.8%), pooled west 68.2%; and Rujm A 109 / 83 (56.8%), B 101 / 91 (52.6%), pooled 54.7%.
- **The 25 Nov to 20 Dec drift of `points` on `milh_flats_l` was the probe's.**
  - The 25 Nov note read the shipped mode file at 53.6%; today's tree with the old aim read west 69.3% on seeds 0..191.
  - GH-2773 (`milh-points-bisect-gh2773.md`) bisected the move to PR 1893, the assembly start layout.
  - GH-2778 (`points-aim-gh2778.md`) found the cause: the probe's points aim landed a tile off its mirror on even-sized zones. The
    assembly start made that tile decide the game; the room itself did not change.
  - With the fixed aim, the room reads west 45-49% on five seed ranges.
- **The flag rows are not the relist's evidence.** The relist (GH-976) read a scripted attacker. This arm's attack-move blob never
  takes the flag, so its goal share says nothing about the room.

## Formations: the S4 gate

The base is the plain placed games on the same seeds; the arm puts `formation: 'attack'` on both ends (b) or one end (c).
RERUN cells were judged on A+B pooled.

| Arm | Cells | Verdicts |
|---|---|---|
| (b) both ends | 8 | 6 PASS, 1 PASS (baseline outside, not worse: `milh_flats_l` Sarim friendly, 71.9% to 69.8%), **1 TRIP** |
| (c) friendly end | 8 | 7 PASS, 1 PASS (baseline outside, not worse: `milh_flats_l` Sarim friendly, pooled 71.6% to 67.2%) |
| (c) hostile end | 8 | 8 PASS |

- **The TRIP** is `milh_flats_l` KDF friendly, (b): base Sarim 59.9%, arm Sarim 68.8%, 45 seeds toward Sarim and 28 away, p 0.060.
  The baseline clause cannot save it, because the base is under 60%.
- **The offered KDF mirror is level under formations on both maps:**
  - `milh_flats_l`: 50.0% (b); 54.7% and 56.3% (c);
  - `rujm_sawda`: 52.1% (b); 50.5% and 55.2% (c).
- `milh_flats_l`'s Sarim mirror moves east under (b): base east 44.8%, arm 58.3%, 54 seeds toward and 28 away. Pooled over 384 it
  is 57.8%, a PASS against the pooled bar of 60.

## The staged redos (not offered)

| Map | Cell | Set A | Set B | Pooled 384 |
|---|---|---|---|---|
| milh_flats_l redo | KDF v KDF | west 51.0% | west 50.5% | west 50.8% |
| milh_flats_l redo | Sarim v Sarim | **west 82.3%** | **west 78.1%** | **west 80.2%** |
| milh_flats_l redo | KDF friendly | **Sarim 72.9%** | **Sarim 72.9%** | **Sarim 72.9%** |
| milh_flats_l redo | Sarim friendly | Sarim 53.6% | Sarim 59.9% | Sarim 56.8% |
| rujm_sawda redo | KDF v KDF | west 51.6% | west 53.6% | west 52.6% |
| rujm_sawda redo | Sarim v Sarim | west 54.2% | east 53.1% | west 50.5% |
| rujm_sawda redo | KDF friendly | **KDF 72.9%** | **KDF 69.3%** | **KDF 71.1%** |
| rujm_sawda redo | Sarim friendly | **KDF 62.0%** | KDF 55.7% | KDF 58.9% |

- The `milh_flats_l` redo's KDF mirror, the cell it would be offered on, is level.
- Its Sarim mirror is far from B4's redo read of 3 Nov: west 44.3% on seeds 0-191 and 50.3% on 4000-4287. It reads 80% on both new
  sets, so the change is in the tree since 3 Nov or in the staging path, not in the seeds. Neither is chased here.
- The redo must be re-read on the tree it opens on in any case: its notes already require an S4 run before opening.

## Red first: the seats swapped

The mutation is one line in `play()`, `tools/src/backtest/versus-probe.ts`. It is run on both sets, then restored. It swaps the two
seats each end spawns on, and the deployment fronts with them:

```
- versusSpawns(sim, typeOf, opts.anchors ?? versusAnchors(map), factions, ...
+ versusSpawns(sim, typeOf, opts.anchors ?? (({ friendly, hostile, fronts }) => ({ friendly: hostile, hostile: friendly,
+   ...(fronts ? { fronts: { friendly: fronts.hostile, hostile: fronts.friendly } } : {}) }))(versusAnchors(map)), factions, ...
```

The swapped entry is a new object, so it loses any per-map force table keyed by the entry (`SARIM_BY_SEATS`). Only `tel_marum` has
one, so both maps play the same forces either way.

| Map | Cell | Normal, A / B | Seats swapped, A / B |
|---|---|---|---|
| milh_flats_l | Sarim v Sarim | **west 55.2%** / **west 67.2%** | **east 56.3%** / **east 53.6%** |
| milh_flats_l | KDF v KDF | west 50.5% / east 52.6% | east 55.7% / east 62.5% |
| milh_flats_l | KDF friendly | Sarim 59.9% / 60.9% | Sarim 51.0% / KDF 53.6% |
| milh_flats_l | Sarim friendly | Sarim 71.9% / 71.4% | Sarim 50.5% / KDF 55.2% |
| rujm_sawda | KDF v KDF | west 53.6% / 52.1% | east 54.7% / 52.6% |
| rujm_sawda | Sarim v Sarim | east 57.3% / west 52.1% | level / east 51.0% |

- **The mirror cell flips.** The `milh_flats_l` Sarim mirror's lean moves from west to east on both seed sets.
- **What it reveals.** Compare two games with the same sides on the same seats, where only the friendly end changes:
  - Normal "Sarim friendly": Sarim, side 1, at seat 0; KDF, side 0, at seat 1.
  - Swapped "KDF friendly": the same placement, with the KDF as the friendly end.
  - These differ only in which end is spawned and ordered first, and so in the entity ids and RNG streams.
  - On `milh_flats_l` Sarim wins 275 of 384 (71.6%) in the first and 187 of 384 (48.7%) in the second, a 22.9-point gap (z about 6.5).
  - The other pair moves 12.7 points: Sarim 60.4% normal against 47.7% swapped (z about 3.5).
  - On `rujm_sawda` both pairs move under 2.1 points.
- **So on `milh_flats_l` the faction cells' Sarim lean follows the END order, not the seats or the factions alone.**
  - The probe cannot say which part of the end order it is: spawn order, order dispatch, or the per-entity RNG streams.
  - GH-2358 asked this question of the lane probe and found no consistent sign; it remains open for this probe's faction cells.
  - This bears on how the out-of-band faction cells above should be read. None of them is offered.
