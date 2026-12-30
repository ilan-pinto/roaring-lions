# GH-3286: the weekly check's flag rows read a fight, not flag play

No map, rule, seat or start position changes here.

## Was it known? Yes

- The GH-976 flag audit (11 Nov) used a stronger scripted attacker (mass, flank feint, combined arms, smoke,
  re-target, defenders on posts) that is **not in this repository**. In it the flag decided 1% (Wadi Tarfan) to 29%
  (Milh Flats large) of games. It called Wadi Tarfan "a poor test of balance".
- A GH-976 comment of 13 Nov says it outright: "Goal share is not meaningful for flag here. Both probe scripts end
  almost every flag game by wipe" (0.0 to 15.1% for attack-move and `--script=massed`).
- The drift check's own notes (the header of `tools/src/backtest/versus-drift.ts`, and
  `docs/agent-notes/sim-and-orders.md`) say it measures "the ground, the seats and the two forces, never skill". They
  did not say its flag rows are hardly ever decided by the flag. They do now.

## The four flag rooms, both scripts, the same seeds

dev 1676c8bc8, KDF mirrors, `seedOf(n)` for n 630000 to 630383 (384 games a cell), the room the lobby opens (set-up,
Ready at 20 s). One standard error is about 2.5 points.

```bash
pnpm versus:probe -- --mode=flag --maps=<map> --script=<attack-move|massed> --seeds=384 --seed-from=630000 --passive=off
```

| Flag room | Today's script (attack-move): flag decided | West / east | `--script=massed`: flag decided | West / east |
|---|---:|---:|---:|---:|
| Wadi Tarfan | 0 (0%) | 164 / 220, east 57.3% | 67 (17.4%) | 153 / 231, **east 60.2%** |
| Rujm Sawda | 0 (0%) | 158 / 226, east 58.9% | 204 (53.1%) | 203 / 181, west 52.9% |
| Wadi Tarfan (large) | 0 (0%) | 196 / 188, west 51.0% | 0 (0%) | 180 / 204, east 53.1% |
| Milh Flats (large) | 0 (0%) | 188 / 196, east 51.0% | 0 (0%) | 195 / 189, west 50.8% |

**One reading past the bar: Wadi Tarfan under `massed`, east 60.2%**, over by one game. A second set (n 640000 to
640383, `massed` only) read east 59.5% (155 / 228, one drawn, flag decided 78). Together: east 59.8% of 767 decided
games. It is on the line, not clearly outside; a GH-976 comment of 13 Nov read the script as it is now at 57.4% east
on 384 other seeds.

## What the check does now

`--script=massed` is not a script in which the flag decides games: no room reaches the probe's 70% bar, and two rooms
stay at none. So the check keeps attack-move and **names the row**. Each flag game records whether the flag decided it;
a flag row under 70% of games played is marked `(plain fight)` in the table, with its count below. Its share is still
read and still warns. A row that does not say how its games ended is unread.

Shown red first: with a stand-in that never goes for the flag, four new tests in `versus-drift.test.ts` failed before
the change. The check run on its own four flag rows (seed block 300000, 192 games each) marks all four, with the flag
deciding 0, 1, 0 and 0 games.

**What a plain fight row is not:** evidence that the flag room is fair to play for the flag. No script in this
repository plays it that way on every room.
