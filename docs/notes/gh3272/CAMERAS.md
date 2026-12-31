# Cameras for the lead's pictures and the frame cost (GH-3272)

For a Mac on Metal. Every shot is the sandbox by day (`/?sandbox=<map>`), 1440x900 at 2x, `high`, music off, frame loop frozen, HUD hidden. Take each one twice: this branch, and `origin/dev` as "before".

Set the camera from the console, in map tiles:

```js
const r = __lions.renderer; Object.assign(r.camera, { x: 32, y: 1.5, zoom: 0.7 }); r.frame(1, 0); r.frame(1, 0);
```

| Map | Skyline: x, y, zoom | What it shows | Grass at the edge: x, y, zoom |
|---|---|---|---|
| `wadi_halam_basin` (I) | 32, 1.5, 0.7 | the side valley, late in the north wall | 1.5, 24, 1 |
| `wadi_halam_2` (II) | 1.5, 16, 0.7 | the side valley, early in the west wall | 1.5, 34, 1 |
| `wadi_halam_3` (III) | 1.5, 1.5, 0.7 | unbroken, high walls: no side valley | 1.5, 30, 1 |
| `wadi_halam_5` (V) | 1.5, 32, 0.7 | low walls, the side valley late in the west | 1.5, 40, 1 |
| `tile_green` | 1.5, 1.5, 0.5 | two side valleys, west and north | 1.5, 14, 1 |
| `ein_qasab` | 1.5, 1.5, 0.5 | the lowest walls, two side valleys, in rain | 1.5, 36, 1 |
| `ein_qasab_3` | 1.5, 1.5, 0.5 | two side valleys, west late and north early, in rain (hills already shipped, now its own) | 1.5, 34, 1 |
| `jebel_matar` | 1.5, 1.5, 0.5 | two side valleys, both late, in rain (hills already shipped, now its own) | 1.5, 24, 1 |
| `wadi_halam_4` (IV) | 16, 1.5, 0.7 | the control: the same as before but for one wall piece (no black slab at tile 24) | 1.5, 24, 1 |

For every map, also one shot fully zoomed out (24, 24, 0.35) and one at the south edge (24, 46.5, 1), the side that faces away from the sun.

**Frame cost.** Zoom 1 and 2.5 at each map's "grass at the edge" camera, before and after on the same machine. The issue's limit is 0.6 ms. The edge tint is a few extra shader lines on the ground outside, so the zoom 1 shots, where most of the frame can be outside, are where it would show. `wadi_halam_4` runs without it.
