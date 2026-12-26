# GH-3199: fireball end, today beside new

Start with `summary.jpg`: the worst frame of each blast, today beside new.

| File | What it shows |
|---|---|
| `summary.jpg` | eight frames: day at zoom 2.5 and dusk at zoom 1 |
| `pair-<day or dusk>-z<1 or 2.5>.jpg` | vehicle kill, shell, missile and air strike from 100 to 1800 ms |
| `more-<day or dusk>-z<1 or 2.5>.jpg` | barrage burst and the two gun muzzle flashes from 16 to 450 ms |
| `fleck-z1.jpg` | the vehicle kill's cook-off fleck, enlarged from zoom 1 |

**How they were taken.** Built game, `?sandbox=beit_sahwan_outskirts&tod=day` or `dusk`, WebGL2 (the renderer a mission
uses), Metal on an Apple M-series Mac, 1280 x 800 at device pixel ratio 1. The frame loop was frozen and frames were
pumped at 16.7 ms or less, so both builds are read at the same ages. The kill is a real vehicle destroyed in the sim;
the other blasts spawn their emitter's sprite recipe on open ground, without its particles, decals or blast light.
"today" is `dev` at a7046a608; "new" is `claude/gh3199-fireball-end`.

**What still reads as before.**

- Each gun muzzle flash is a flat one-colour disc for its first 33 ms or so (one or two frames). That is a muzzle
  flash, not an explosion, and it was left alone.
- A newborn flash, the main one and each cook-off fleck's, is still a whole white pop for under 90 ms.
- At zoom 1 the cook-off fleck is textured now but is still a small round blob on the smoke.
- Where the wreck hides part of a smoke puff, the puff still ends on a straight edge.
