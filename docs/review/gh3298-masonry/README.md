# GH-3298: the same house hit by each weapon, today beside new

`0cba961ac` against its branch point `1676c8bc8`. Metal on an M3 Pro, 1280x720 at 2x, day, High, fog hidden so the wall can be seen.

| Picture | What it shows |
|---|---|
| `1-close.jpg` | zoom 2.5: 0.2 s after the round lands, and settled (2.5 s after the shot) |
| `2-play-zoom.jpg` | zoom 1, enlarged: the same moments |
| `3-swarm-drone.jpg` | a swarm drone's hit, both zooms, in a real attack on a house a squad holds |

- **Changed:** the Hellfire and the motorcycle's RPG now throw the same pieces as the Kornet and the RPG-7. The swarm drone's hit loses the large flash on the wall; the drone's own burst stays.
- **Same:** Kornet, RPG-7, 120 mm, 30 mm and rifles look alike in both columns.
- **How the shots were made:** pictures 1 and 2 play the shot and the hit into the renderer (`hit-sheet-captures.ts`). Picture 3 does not: the sim makes every shot. A swarm fed by hand on that map draws a missile's burst instead, because its model is not loaded, so do not add a swarm row to the hit sheet as it stands.
- **To know, on dev too:** the drone's own burst is drawn over the middle of the roof, about 0.15 s after the wall breaks, not at the hole. The cracked line beside the house is the map's tunnel, seen because fog is hidden.
