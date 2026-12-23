# GH-3088 on Metal, third round: the same moment of each hit (23 Dec 2026)

`b287660fd` (PR 3090). M3 Pro, ANGLE/Metal, 1280x720, DPR 1, quality high. Rifle, 30 mm, 120 mm and Kornet, each counted from the moment its own first round lands.

- `landing-z1.jpg`, `landing-z2.5.jpg`: `pnpm hit-sheet:capture -- --label=after --landing`, every 50 ms from 0 to 300 ms.
- `to-5s-z1.jpg`, `to-5s-z2.5.jpg`: the same script with longer times (a local copy, not committed): 0.05, 0.3, 0.5, 1 and 5 s. A second run.

**Is the 120 mm the stronger hit to the eye? Yes, with one gap.**
- 0 to 0.15 s: the shell. Its burst sits on the wall that was hit and lights the ground in front of it.
- 0.2 to 0.3 s: the Kornet. The shell's fire is gone after about 0.15 s; the missile's fireball still stands at 0.3 s.
- From 0.5 s on: the shell. Its dust cloud is clearly larger, and so is its burn mark. The rubble is about the same in both.

| Pixels changed against the picture at 5 s, zoom 2.5 | 0 | 50 | 100 | 150 | 200 | 250 | 300 ms |
|---|---|---|---|---|---|---|---|
| 120 mm | 59,342 | 129,051 | 145,608 | 107,469 | 15,736 | 10,615 | 11,799 |
| Kornet | 56,251 | 98,386 | 55,583 | 41,135 | 24,933 | 25,037 | 26,217 |

Also seen, not new in this commit: the Kornet's fireball stands over the roof, away from the end of its own smoke trail at the wall; and the pieces of both weapons rise as one narrow
column of stones (0.2 to 0.5 s) before they spread. The rifle's puff is small and soft now and no longer comes before the round.
