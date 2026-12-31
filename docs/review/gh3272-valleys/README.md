# GH-3272: the valley beyond the edge, today beside new

Metal on an M3 Pro, 1440x900 at 2x, High, the sandbox with its fog as a player sees it. Cameras from `docs/notes/gh3272/CAMERAS.md`. Each sheet has four views: the skyline, the map's edge at play zoom, the south edge at play zoom, and fully zoomed out.

| Picture | Map | New | Today |
|---|---|---|---|
| `3` | Wadi Halam III | `acfa3c1b4` | `09be7051d` |
| `1`, `4` | Wadi Halam I and V | `80587b380` | `09be7051d` |
| `5` | the green ground map | `80587b380` | `09be7051d` |
| `7`, `8` | Ein Qasab III and Jebel Matar, in rain | `80587b380` | `09be7051d` |
| `2`, `6`, `9` | Wadi Halam II, Ein Qasab and Wadi Halam IV (the control) | `e5f29c187` | `6f887fff4` |

The last row was not taken again: those three maps have the same valley pieces in both versions. `acfa3c1b4` changes one wall piece on Wadi Halam III and nothing on the other maps, so only that sheet was taken again for it.

**Dark slab on the wall:** none on any of the six new sheets. Today's Ein Qasab III and Jebel Matar each show one, so the change also cures two shipped maps. Wadi Halam IV keeps its one slab, as approved.

**Repeated skyline**

| Map | What I see |
|---|---|
| Wadi Halam I | the same rockfall patch twice on the west wall, seen zoomed out |
| Wadi Halam III | the mirror image is gone. The same rockfall patch is there twice, on the west wall and on the north wall near the corner, at different distances from the corner |
| Wadi Halam V | the same rockfall patch twice on the north wall, seen zoomed out |
| Green ground map | no repeat on the map itself |
| Ein Qasab III | the mirror image is gone: one side valley is near the corner, the other far |
| Jebel Matar | both side valleys are the same distance from the corner, so the outline is even on both sides. The rockfall is on one side only, which keeps it from reading as a mirror image |

The rockfall belongs to one wall piece, `bd_wall_far_c`; each patch is one of that piece. The green ground map and Ein Qasab III use the same wall pieces in the same places, so their skylines are close to each other.

**Also there, as on Wadi Halam IV:** a paper-thin yellow terrace at the mouth of every side valley, and ground outside that is brighter than unseen ground inside and softer than the map at play zoom.
