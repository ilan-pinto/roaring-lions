# Foot teams, full pictures beside half-size ones (GH-3179, not for merge)

Two sheets, captured 26 Dec 2026: Metal, 1400x900 at pixel ratio 2, mission `umm_zeitoun_1` (day), one frozen frame,
interface hidden.

- `pushed-branch.png`: the code of the pushed branch (`ab45b4825`; a later commit there changes only notes).
- `joined-art.png`: the same branch with the art stack (`9294fab05`) merged in and the half-size copies cut again.

Each row is one team: play zoom (1) full then half, closest zoom (2.5) full then half. "Full" is the same build with every
half-size request answered by the full file; the capture stops unless all three teams' files were among them.

Pixels differing by more than 8 of 255, full against half (of 88,400 at play zoom, 456,000 at 2.5):

| team | pushed branch: play / 2.5 | joined art: play / 2.5 |
| --- | --- | --- |
| Rifle Squad | 4 / 31 | 5 / 31 |
| Rifle Squad with upgrade kit | 5 / 25 | 4 / 37 |
| Medic Squad | 0 / 5 | 0 / 5 |
| Sarim Rifles | 10 / 20 | 10 / 20 |

For scale, the Rifle Squad without and with its upgrade kit differs by 848 / 5,784 pixels (pushed branch). That shows the
count sees a change, not how much a blurrier picture would move it; an earlier capture with pictures at 1/32 size moved
80 to 1,917 pixels on every figure but the recon dog.

How the frame was staged: the teams were spawned on the player's side (so the Sarim team wears a blue ring), on the
barest ground of the map, with trees and bushes hidden so none stands in front of a team. The Medic Squad's figures
overlap in both arms. The Garage close-up is not here; it loads full pictures.
