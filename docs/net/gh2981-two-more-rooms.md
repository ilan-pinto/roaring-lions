# GH-2981: two more rooms that lean (Beit Sahwan annihilation, Wadi Tarfan flag)

Report only, 28 December 2026: no data is changed.

## Outcome: both rooms come back inside 60 to 40, so no change is proposed

- **Beit Sahwan annihilation: inside, but on the line.** Together west 59.7%, two games from the bar, with a 95%
  range of about 56 to 64. The two new sets alone read 57.3%. `gh2981-even-rooms.md` read it at 60.4% on 2,400 games
  (dev a7046a608), so this is inside by the rule asked for, not a room shown to be clear of the bar. That file's
  "Left" list still has "Cause, no fix yet" for it. No cause was looked for here. The room has no
  `data/versus/` rules file, and moving its points grounds changed no annihilation game, so a fix would be to the
  map or the start positions.
- **Wadi Tarfan flag: inside.** Together east 56.1%; the two new sets alone, 53.4%. The 61.5% was one set.
- **The control reads even** (west 48.8%).
- Set A is the set that picked these two rooms out, so counting it leans both totals toward what it found.
- **The flag row does not read flag play.** Under this script no game is decided by the flag (0 of 576), so it
  measures the fight from the flag room's start. The GH-976 flag audit used a stronger scripted
  attacker; `--script=massed` is the repo's reduced stand-in for it, and was not read here. The probe's own verdict on
  these runs also says goal share 0% against its 70% bar, and that a seat giving no orders does not always lose
  (it won 85 to 110 of 192 in the four passive runs). The weekly drift check plays flag rooms the same way. Not
  looked into, and not checked whether this is already known.

Both are KDF mirrors, read on dev 1676c8bc8 the way the drift check and `gh2981-even-rooms.md` play them: both
seats attack-move, the room's own cap, the aircraft-only end rule, starts as shipped. Tel Marum annihilation, a
room read as even, is the control. A room counts as inside if its three sets **together** are inside 60 to 40.

## Sets

- Set A: `seedOf(n)`, n 90000 to 90191. The GH-3191 reading's closed arm (branch
  `claude/gh3191-repair-versus-reading`, played on d59526ded; 1676c8bc8 adds release notes only).
- Sets B and C: n from 610000 and from 620000, 192 games each. Not used by any read recorded in the repository.
- Not read: the record's varied-start column. `--vary-start` is not on dev.

```bash
pnpm versus:probe -- --maps=beit_sahwan_outskirts --arr=kdf/kdf --air-only --cap=1500 --seeds=192 --seed-from=610000
pnpm versus:probe -- --mode=flag --maps=wadi_tarfan --seeds=192 --seed-from=610000
pnpm versus:probe -- --maps=tel_marum --arr=kdf/kdf --air-only --cap=1500 --seeds=192 --seed-from=610000
```

| Room (west / east wins) | Set A | Set B | Set C | Together | West share |
|---|---|---|---|---|---|
| Beit Sahwan annihilation | 124 / 68 | 106 / 86 | 114 / 78 | 344 / 232 | 59.7% |
| Wadi Tarfan flag | 74 / 118 | 85 / 106 (1 drawn) | 92 / 99 (1 drawn) | 251 / 323 (2 drawn) | 43.6% |
| Tel Marum annihilation (control) | 96 / 96 | 98 / 94 | 87 / 105 | 281 / 295 | 48.8% |
