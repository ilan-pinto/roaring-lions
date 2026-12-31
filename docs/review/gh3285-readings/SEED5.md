# GH-3285: is the missile limit what loses seed 5?

The plan is `ein_qasab_3_buildup (no marks)`, Standard. `7ecd387bf` switches the missile limit on; `7e554f627` is the commit just before it.

| Commit | Missiles | Seed 5 | All 30 seeds |
|---|---|---|---|
| `7e554f627` | no limit | victory at 392.3 s | 30 of 30 |
| `7ecd387bf` | 4, the last 2 saved | defeat at 325.4 s | 29 of 30 |

So yes: the limit is the only difference, and seed 5 is won without it.

**No missile team runs out in the lost game.** The lowest any team reaches is 1 left.

**How the two games part.** They are the same until 56.5 s. By then the AT Team has fired twice, has 2 left (the saved ones), and dies to the gun truck in both games, 0.1 s later in the limited one.

- No limit: the Eitan destroys the gun truck at 66.1 s, and Hallaq's man dies at 123.9 s.
- Limit: the gun truck is never destroyed. The Eitan falls at 196.7 s and the Namer at 261.6 s, both to a motorcycle RPG team. A technical then kills the last four AT Teams between 297.5 and 318.8 s; they had 2, 2, 1 and 2 missiles left.

**Left standing in the lost game:** the gun truck (at 30.5, 12.5, 550 hp), Hallaq's man himself and his technical (both at 18.5, 0.5, unhurt), and the technical that killed the AT Teams (at 15.0, 39.1, 600 hp). `kill_hallaqs_man` and `hold_the_head` were still open.

**Not shown:** why saving the last 2 changes the 0.1 s, and whether other seeds are close to losing. A tiny early difference decides this one game; the records do not show a team standing idle with an empty launcher.

Files: `gh3285-seed5-limit.txt`, `gh3285-seed5-nolimit.txt` (every missile, loss and objective, then who is alive at the end), `gh3285-30-seeds-nolimit.txt`, and `gh3285-one-seed.ts.txt`, the scratch script that printed them.
