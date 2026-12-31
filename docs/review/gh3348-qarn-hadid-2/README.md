# GH-3348: the bigger Qarn Hadid II, today beside new

`sheet-qarn-hadid-2.jpg`: today's 48x48 map on the left, the new 124x124 map on the right. Five views: the whole map at one scale, the gate, the shoulder, where the battery goes, the notch.

New is `01b13f793` for the whole map, the shoulder and the notch. The gate and "where the battery goes" keep their pictures from `6c937bbda`, where the raised rock by the gate was still larger. Today is the map file of `eacd35119`, drawn by the same build in the same browser, so the land is the only difference.

Metal on an M3 Pro, High, 1440x900 at 2x (each picture 2880x1800, half size in the sheet), by day, music off, tick 0. Taken with `tools/src/perf/land-captures.ts`; the tool's own sandbox flags, so the mission's gate and enemy are not on the map.

First drive, from where the mission puts each to the shoulder gate, measured in the sim on both map files with nothing else in the world (builder-g's numbers):

| | today, 48x48 | new, 124x124 |
|---|---|---|
| Lavi | 40 s | 40 s |
| Namer | 32 s | 32 s |
| Eitan | 24 s | 24 s |
| Rifle Squad | 47 s | 47 s |
