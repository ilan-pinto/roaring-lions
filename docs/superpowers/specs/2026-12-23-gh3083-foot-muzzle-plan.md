# GH-3083: a foot unit's round starts at a man's rifle (plan only, no code)

Look first, then a plan. Instrument: `tools/src/perf/muzzle-look.ts` (SwiftShader, `beit_sahwan_outskirts`, one `digger_crew` five tiles off,
read back from the live renderer: the newest rifle round's origin lifted by `SHELL_PROFILES.rifle.baseLiftPx` (5), against each living man's
rifle tip, both projected through the live camera). Rifle tips are the rest-pose vertex furthest forward on each `f#_weapon` bone, carried
through the bone's world matrix this frame (`tips-*.json`, measured over `art/meshes/*.glb` by `muzzle-weapon-probe.mts`). Pictures:
`docs/agent-notes/gh3083-muzzle-look/*-marked.png` (red = where the round starts, blue = where the flash would stand at ground height, green = each man's rifle tip).

## What it looks like (px, one man is about 25 px tall at zoom 1 and 62 px at 2.5)

| team | posture | zoom | round to nearest man's muzzle | to farthest man's | flash (ground) to nearest |
|---|---|---|---|---|---|
| Rifle Squad | kneeling | 1 / 2.5 | 6.6 / 16.4 | 24.8 / 61.9 | 11.5 / 28.8 |
| Rifle Squad | standing, moving fire | 1 / 2.5 | 9.8 / 24.5 | 35.6 / 89.1 | 14.7 / 36.7 |
| Sarim Rifles | kneeling | 1 / 2.5 | 5.8 / 14.5 | 22.1 / 55.3 | 10.8 / 27.0 |
| Sarim Rifles | standing, moving fire | 1 / 2.5 | 11.6 / 29.1 | 33.9 / 84.8 | 15.0 / 37.6 |
| both | pinned | | no reading: a pinned shooter holds fire in the sim (`sim.ts` 8302, `holdingFire`), so there is no shot and no origin to draw | | |

Reading: at zoom 1 the start is a fraction of a man from the nearest rifle (a flash of 130 ms and a 5 px tracer: I would not call it visible) but a
whole man from the farthest. At zoom 2.5 it is visible: moving fire shows the tracer leaving empty ground between the men
(`inf_squad-standing-z2.5-marked.png`), kneeling shows it from the middle man while the two others recoil with nothing leaving them.
The flash starts at the ground point (blue), a body-height lower again. Real squads: the muzzle flash and the tracer both start at the man's own
muzzle, each man his own: [Suppressive Fire (US Army, Commons)](https://commons.wikimedia.org/wiki/File:Flickr_-_The_U.S._Army_-_Suppressive_Fire.jpg),
[Combined Resolve XIII live fire (Commons)](https://commons.wikimedia.org/wiki/File:Combined_Resolve_XIII_Live_Fire_200116-A-KF690-1046.jpg),
[Combined arms live fire exercise, Afghan Army (Commons)](https://commons.wikimedia.org/wiki/File:Combined_arms_live_fire_exercise_for_Afghan_Army_130512-A-QA210-889.jpg)
(titles from a web search; I have not opened them, the lead should look before quoting one).

## Plan (render-vfx), cheapest answer

1. **Who shoots.** `onFire` already picks the man: `pool[(shot + hash) % pool.length]` for the recoil kick. Hoist that `fig`. His muzzle is the origin, so the men take turns
   for nothing: no nearest-man search, no per-frame work, and the man who kicks is the man the round leaves.
2. **Where his muzzle is.** One bone-local rifle tip per weapon bone, a TABLE per team id measured from the GLB bytes (`tips-*.json`: Sarim's three bones are identical, the Rifle Squad's differ by 2 cm).
   Same approach as GH-1820 (`measureMuzzleTip`: measured, "the mesh pipeline is not touched"): no GLB re-export. A tools test re-measures the table from `art/meshes/*.glb` and goes red when the art moves (the `rl_gait` pattern).
   (If the template can still read positions at load, measure there instead, before GH-2177's CPU release; the table is the fallback that needs no ordering.) At fire time: `FigureRig.weapon` (the bone, found like `spine`) -> `bone.matrixWorld` applied to the tip, into the existing `scratchMuzzleWorld`.
   The bone matrix is as of the last render: at most one frame stale, as the vehicle path already accepts. The pose is the man's own, so kneeling, standing and (should it ever fire) pinned come out right.
3. **Wire.** A new branch in `onFire` between the crew `rl_fire.muzzle` branch and the last `else`: `mzX, mzY, mzZ` from the tip, `muzzleRaised = true`. Everything that reads `muzzleAt` follows with no further change: the round (`muzzleLiftOver`: about 10 px extra lift standing at zoom 1, less kneeling), the modelled flash, the flipbook ring, the light, the particles. Heading stays the bearing to the target.
4. **What stays byte-identical.** Vehicles and crew-served (their branches come first), launcher teams and any figure with no table entry (fall to today's `else`), a hidden or culled man (no fresh matrix: guard on the entity having been updated this frame, else today's), and every sim byte: nothing is read back, same `fire` events, same timing, same hits (invariant 4).
5. **Cost at 300 units.** Per shot: one matrix-vector product and a few stores into a scratch vector, no allocation. One per shot event (a squad's cadence is set by the weapon cooldown, not measured here), nothing per frame. No new draw call, mesh or light (the flash and round are the same objects at a different point): `perf:census` should read 7.764 / 2.221 unchanged, which the PR must show, not assume.
6. **Test red today.** (a) A pure `squadMuzzleWorld(bone, tip, out)` test on a hand-built bone: red today (no such function). (b) The harness as a report-only instrument: the metric becomes the distance from the round start to the SHOOTING man's tip (the one who kicked), today 6 to 90 px, after about 0; assert under 1 px on the Rifle Squad and Sarim Rifles kneeling and standing. (c) Falsify by one-line mutation: drop the tip offset (the round starts at the weapon bone, about 0.8 m back: red), and use `pool[0]` always (the kick man and the origin man differ: red).

## What it does to the pictures CI stores

I expect no GATED scenario to move: they freeze at tick 0 to a few hundred ticks and none holds a foot unit mid-shot that I know of, `ragdoll` stands renderer-only teams with no sim shot,
and `combat` (the one scene that fires) is captured and report-only. That is a reading of the manifest, not a measurement: the PR runs `golden-baseline` in CI and any moved gated picture is a stop, not a bless. A moved `combat` or any new
picture goes through `visual-baseline-bless` and is looked at, per the gate's rules. Nothing else is moved by this change: vehicles' and crews' shots are byte-identical by construction.

## Open

- Launcher teams, `mg` figures and the other 11 grafted infantry teams: a table row each once their tips are measured; start with the two teams here.
- A rifle tip is a rest-pose vertex; a shot fired in a posture that bends the rifle (aim lean) reads the bone, so it follows the aim. Not separately measured.
- The recoil kick runs 0 to 120 ms after the shot: the round leaves at the shot, the man's spine kicks after. Same as today.
