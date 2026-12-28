# GH-2981: two more rooms that lean (Beit Sahwan annihilation, Wadi Tarfan flag)

Report only: no data is changed. In progress (28 December 2026).

Both are KDF mirrors, read on dev 1676c8bc8 the way the drift check and `gh2981-even-rooms.md` play them: both
seats attack-move, the room's own cap, the aircraft-only end rule, starts as shipped. Tel Marum annihilation, a
room read as even, is the control. A room counts as inside if its three sets **together** are inside 60 to 40.

## Sets

- Set A: `seedOf(n)`, n 90000 to 90191. The GH-3191 reading's closed arm (branch
  `claude/gh3191-repair-versus-reading`, played on d59526ded; 1676c8bc8 adds release notes only).
- Sets B and C: n from 610000 and from 620000, 192 games each. Not used by any earlier read.

```bash
pnpm versus:probe -- --maps=beit_sahwan_outskirts --arr=kdf/kdf --air-only --cap=1500 --seeds=192 --seed-from=610000
pnpm versus:probe -- --mode=flag --maps=wadi_tarfan --seeds=192 --seed-from=610000
pnpm versus:probe -- --maps=tel_marum --arr=kdf/kdf --air-only --cap=1500 --seeds=192 --seed-from=610000
```

| Room (west / east wins) | Set A | Set B | Set C | Together |
|---|---|---|---|---|
| Beit Sahwan annihilation | 124 / 68 | | | |
| Wadi Tarfan flag | 74 / 118 | | | |
| Tel Marum annihilation (control) | 96 / 96 | | | |
