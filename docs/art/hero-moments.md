# Hero moments: the ranked list (first edition)

**Status:** first edition, 25 Nov 2026. Written by the tech artist from `origin/dev` `f9a0b7c40`, as a desk analysis: **no capture
was taken** (this machine has no GPU), so every "gap" below is a claim from the code, the data and the skills' tables, to be
confirmed or killed by the captures listed at the end. The lead judges "wow"; this document ranks where to look first and says
what each brief would cost. Nothing here changes the sim, tuning or a baseline, and nothing here asks for a render or a Meshy
call: the capture list is for the Mac slot, batched by the PM.

**Goal (the lead, 24 Nov):** visuals and effects as realistic as possible, so the player says "wow". **Two guard rails, not
goals:** readability does not regress, and each quality preset's cost budget holds. A realism-versus-cost trade goes to the lead
with both numbers on one card.

## How to read it

- **Reference** cites the domain skills' tables (`explosion-physics`, `vehicle-movement`, `infantry-movement`, `levant-terrain`,
  `rts-art-direction`; source ids such as [S1] are the skills' own). Tags are the skills': *sourced*, *derived*, *estimate*.
  Where no skill table exists, the entry says so and the first brief is a research task, not a render.
- **Scale:** 1 tile = 3 m; at zoom 1 about 15 px per metre (45 px per tile along the ground); sim 20 Hz, frame 60 fps.
- **Owner** is who builds (`render-vfx` for effects and renderer code, `blender-art` for meshes and clips). The tech artist
  reviews. **Cost** is for `perf-analyst`; the preset budget is `packages/render/src/quality.ts`.
- **Ranking** is wow per effort: frequency (how often a player sees it, 1 to 5) times shortfall (how far it falls from the
  real thing, 1 to 5), over effort (1 = a switch or data edit, 2 = a small module, 3 = new art or sim). These are my judgement
  and are shown so the lead can re-rank.

## The budget the wow has to fit in

`docs/PERFORMANCE.md` R1: at 300 units, `high`, 1280x720 DPR 1, M3 Pro through ANGLE/Metal, **render p95 is 21.8 to 23.2 ms to
submit a frame against a 16.7 ms frame**, and the synced frame crosses 16.7 ms between 65 and 146 living. So `high` has little
room, and a hero effect is either almost free (data, shader terms, pooled draws that exist already) or gated to a preset and to
the moments it shows. The cost of any entry below is read against that, and "usually the answer is to gate it to `high`".

## The list

| # | Moment | Freq | Short | Effort | Wow per effort | Why this rank |
|---|---|---|---|---|---|---|
| 1 | Infantry thrown by a blast; smoke that is lit and soft (ragdolls and soft particles, built, **dark**) | 5 | 4 | 1 | 20 | Built and measured; waiting on a merge and a CI bless (PR 1566) |
| 2 | Tracer and muzzle light at dusk and dawn | 4 | 3 | 1.5 | 8.0 | 23 of 49 missions are not day; every firefight; mostly data and gain |
| 3 | A tank brewing up | 4 | 4 | 2.5 | 6.4 | Every vehicle kill; the emitter has no second act; no sourced reference yet |
| 4 | The 155 mm impact and its dust column | 3 | 2 | 1 | 6.0 | P1 shipped; what is left is column height, soil colour and a rim, mostly data |
| 5 | A missile or rocket launch and its trail | 3 | 2 | 1 | 6.0 | Cheap polish on an existing emitter family; ties with 4 and sits below it for lack of a sourced table |
| 6 | A building coming down | 4 | 4 | 3 | 5.3 | Debris and holes shipped; the structure itself still does not move |
| 7 | An infantry rush under smoke | 3 | 3 | 2 | 4.5 | Smoke exists; the men crossing it are the gap (prone, ramp dismount, crawl) |
| 8 | A Merkava firing on the move | 4 | 3 | 3 | 4.0 | Weight, tracks and dust shipped; the turret and the missing reverse gear are what read |
| 9 | Rain on the green maps | 2 | 2 | 1 | 4.0 | Shipped (GH-871); a polish pass, not a hero |
| 10 | A helicopter landing in its own dust | 2 | 3 | 2 | 3.0 | Rotor wash exists as puffs and vegetation bend; no brown-out |
| 11 | Dust days and sharav haze on the desert maps | 2 | 3 | 3 | 2.0 | Skill gap G9 (sharav and season); ambient, not a moment, but sets the whole frame |

Rows 4 and 5 tie on the score; 4 is placed first because it has a sourced table to hold it to, and 8 and 9 tie at 4.0 with the
vehicle placed first because it shows in every fight. The order of work I would take is the rank order, 1 to 8; 9 to 11 are
polish and wait for the first captures.

---

## 1. Infantry thrown by a blast, and soft, lit smoke (ragdolls and soft particles)

**Current state.** Both are built and shipped dark. `packages/render/src/three/physics/**` runs Rapier ragdolls on the sim clock
(`docs/agent-notes/renderer.md`, "Presentation-only physics"); each killer has its own push (`ragdollPushForKill`, and the
`ragdoll_push` rows in `data/vfx/munitions.json`: grenade 2.0 horizontal and 1.0 up m/s, mortar 3.0 and 1.6, direct HE 3.5 and
1.8, heavy artillery 5.0 and 2.8). `quality.ts` has `physics: { ragdolls: 0 }` on all three presets on `dev`. Soft particles
(GH-1227, a depth fade on the smoke pass) are behind `SOFT_PARTICLES_PRESET_LIVE`. **PR 1566 (open, HOLD FOR LEAD) switches
ragdolls on (high 16, medium 8, low off) by the lead's ruling of 18 Nov, and soft particles on at `high`.**

**Reference.** The 155's 10 psi radius is 7.5 m (`explosion-physics`, derived) and the game's inner ring is 7.2 m, so a man inside
the ring is inside the real lethal blast; **how far a body is pushed is not in any skill table**, and the `ragdoll_push` numbers
are craft values, not sourced ones (a candidate for R1's pack). Today's death is a clip (`fall` and `fallAlt`, `mesh-death.ts`),
the same whichever way the blast pushed. Soft particles: no skill table speaks to a depth fade; the case is PR 1566's
own read (the cost numbers below), not a skill's.

**The gap.** Today every infantry death in a blast plays the same fall clip whichever way the blast pushed. The physics that
would fix that exists and is off (to be confirmed on a capture: I have not seen either). This is the cheapest wow in the game because the work is done.

**Proposed change.** Merge PR 1566 after the lead's look, then bless the baselines from CI numbers only (the PR says the flip
moves every gated `high` frame with flipbook smoke on screen, most likely `aftermath`, which is gated; `combat` is report-only). Owner: the PR's author
(`render-vfx`); I review the two readings below. No new art.

**Cost risk.** From the PR, on an M3 Pro at `high`, DPR 2, 528 billows: soft particles **+0.2 ms median, +0.7 ms p95** against a
2 ms bar (passes). Ragdolls: every gated burst row passed, but the quiet control read **+0.75 ms at `high` and +0.55 ms at
`medium`**, over the 0.3 ms validity bound, so the A/B was inconclusive; the lead overrode it. That +0.75 ms with no death on
screen is the number to understand before this ships, because 21.8 ms p95 is already over the frame: `perf-analyst` should find
what the world costs while idle (a loaded WASM and an empty world should cost nothing). Never loaded on `low`.

**Readability.** A ragdoll that lands face down in a team colour must stay legible as a casualty and not as a live unit: check
the wounded and down read (`wounded-read.ts`) in all four team variants; and a ragdoll must not hide a living unit behind it.

**Capture.** C1 (below): `blast:capture`'s hero subjects `c1_ragdoll_155_*` and `c1_ragdoll_rpg_*` on `tel_marum` under
`&ragdoll` (the sandbox forces 16). A ragdoll is offered only when a whole unit dies, never for one man of a squad, so each
subject fires on a disarmed rifle section (`inf_squad`) until the section's own `destroyed`: one 155 at 6.5 tiles, and three
RPG-7 teams at 2 tiles (one RPG at 4 tiles killed on 1 seed of 5). Frames at the kill tick (the killing round coming down),
+250 ms, +1 s, and at rest (+5 s); zoom 1 and zoom 2.5 close up; `high` and `medium`. The world is pinned to an absolute
sim tick (PR 1832), so two runs stage the same kill on the same tick.

---

## 2. Tracer and muzzle light at dusk and dawn

**Current state.** 49 missions: 11 dusk, 10 dawn, 2 night, 10 day and 16 unset (day). So **23 of 49 are not day**. Each shot draws a
travelling round (`units/shells.ts`; the flat tracer ribbon of `units/tracers.ts` was replaced by projectiles for every class with a shell kind, GH-149), own
tracer `vfx.tracer` lime at about 0.82 linear luminance and a hostile gain (`hdr-gains.ts`, GH-941). Muzzle: `data/vfx/fire_small_arms.json`
is one 2 to 3 px additive dot for 60 to 110 ms and **no light**; `fire_hmg.json` light 0.6 over 1.2 tiles, 70 ms; `fire_apfsds.json`
light 1.8 over 5.5 tiles, 170 ms, plus a modelled flash mesh (`units/muzzle-flash.ts`). At dusk the figure read is lifted
(GH-1403: exposure 2, contrast 1, `dusk-read.ts`); the grade is `data/grades/dusk.json`.

**Reference.** `rts-art-direction` `references/game-mapping.md` (the D10 line, near line 178): "A real night needs local light sources (fires,
muzzle flashes, vehicle lights", and principle 10: lighting stays legible at every time of day. `readability-and-direction.md` makes weapon fire item 2 of its effects hierarchy, because it says who is shooting. There is **no skill table for tracer burn
brightness, burn time or visual persistence**: that is research task R2 below, before any number is chosen.

**The gap (to confirm).** A rifle section firing at dusk lights nothing: small arms has no light, so a night firefight is a field
of dots with no local glow on the ground or on the men firing. The tracer is present, but whether it reads as a streak with
persistence (the eye and the camera integrate a round over a frame or two) or as a moving dot is not known without a capture.

**Proposed change.** (a) A very short, low, warm ground light on small-arms and MG bursts, **only when the time of day is dusk,
dawn or night** (so day frames are byte-identical and the gated baselines do not move), pooled through the existing flash-light
path (`flash-light.test.ts`, `units/fx.ts`) rather than new draw calls; (b) tracer afterglow: a short additive trail behind the
round, gained through `hdr-gains.ts` so bloom takes it at `high`; (c) hostile fire at dusk reads from the unit's side as it does
now. Owner `render-vfx`. Review against the 22-step matching checklist §15 and the squint test.

**Cost risk.** Lights are pooled, and at dusk the cost is a few light slots; the risk is **how many shots land in one frame in a
big fight**, so cap the lights by distance and count (`perf:fx` per preset, `perf:census` for draws; target +0 draw calls). Gate
to `high`; `medium` keeps the dot, `low` nothing.

**Readability.** The danger is the "effects must not hide the fight" rule: a bright flash must leave units findable after its peak
(70 to 170 ms is short enough) and own-side tracers must stay distinguishable from hostile in all four team variants and with
colour-vision simulation (`tools/src/cvd.ts`).

**Capture.** C2: the dusk scenario of `dusk-read-captures.ts` and `aa-tracer-capture.ts`, a MG team and a rifle section firing at
a target 6 to 8 tiles away, plus a tank duel; zoom 1 and 2.5; frames at +0, +60, +150 ms of a burst; dawn and dusk.

---

## 3. A tank brewing up

**Current state.** A vehicle kill triggers `data/vfx/catastrophic_kill.json`: light 3.5 over 7 tiles, 500 ms; shake 9 px for 420 ms,
falloff 14 tiles; hit-stop 70 ms; flipbook: a 1.5 s fire billow, 6 radial fire lobes, 14 smoke, **10 fire spurts on a delay of 450 ms plus 300 ms each
(a train from 0.45 s to about 3.2 s)**, **24 oil-smoke billows, each rising 6 to 8 s, starting from 0.15 s and staggered about 5 s**, 36 sparks. `wreck_smoulder.json` adds smoke (2.8 to 3.8 s) and embers on the
same trigger. The wreck is a procedural twin of the live mesh (`units/mesh-vehicle-death.ts`, the wreck and damage passes) with
outline damage only, no holes. A mobility kill smokes (`vehicle_damaged_smoke.json`, 1.8 to 2.6 s puffs); a firepower kill has
`gun_out_*`. No turret leaves the hull; wreck tumble is in the presentation-physics design as a later slice and I found no consumer of it in
`packages/render` (a grep for "tumble" finds only the swarm batch and `ThreeRenderer.ts`).

**Reference.** **None in the skills.** `explosion-physics` covers munitions and structures, not ammunition cook-off or a fuel fire.
So the first brief is a sourced reference pack (research task R1): what ignites and when, what the visible sequence is on the
public record for the Merkava's published stowage layout against older designs, how long a hull burns, the colour and rise of
oil smoke. I will not choose sizes from memory. What the project already holds: the lead's ladder (`fx-ladder.test.ts`,
the lead's ruling of 8 Oct) keeps collapse > vehicle kill > shell landing, and `readability-and-direction.md` ranks a unit dying
in the top band of its effects hierarchy.

**The gap (to confirm).** The emitter is a single act (a fireball and a smoke column) with a 3 s train of fire spurts and a long oil column, but no distinct second act. A real brew-up
reads as a sequence: the hit, a pause, then the ignition, then a long fire with a dark column that keeps growing as fuel and
stowage burn. Whether the wreck then looks like it is burning (a glow from inside, flame licking from the hatches and engine deck)
or only smoking is a **close-up read the code cannot answer**.

**Proposed change.** After R1: a three-beat brew-up (strike, ignition, sustained burn) where the sustained burn is a pooled,
low-cost flame at the hatches and a darkening oil column that lasts as long as the wreck is on screen up to a cap, with a faint
orange light under the smoke for the first seconds. Optional later, behind the lead: a turret lift on the stowage designs where
it is true, through the Rapier wreck-tumble slice (presentation only, high only). Owner `render-vfx`; the flame glow needs a
`blender-art` pass on the wreck twin only if an emissive hatch mask is wanted.

**Cost risk.** The sustained burn is the cost: wrecks persist (the wreck cap), so N burning wrecks is N emitters for minutes.
Cap burning wrecks per scene (the nearest few), fade the rest to smoulder, and gate flame to `high`. Perf-analyst owns the
numbers; the ladder keeps a kill under a collapse.

**Readability.** A burning wreck must not hide living units behind it (cap the column height and density as the 155 does) and a
dead tank must never read as a live one: the wreck stays desaturated and low, the fire sits on top.

**Capture.** C3: `wreck-captures.ts` and `vehicle-damage-captures.ts` with a Lavi killed by an ATGM at the rear deck and a gun hit
on the front, camera 3 tiles away, frames at +0, +0.5, +1.5, +4, +10 s; and the same at zoom 1 with a squad nearby.

---

## 4. The 155 mm impact and its dust column

**Current state.** GH-1197 P1 shipped it (`data/vfx/munitions.json`, class `heavy_artillery`, also the Grad): fireball radius
1.2 tiles (`f` 0.5 of the 2.4-tile splash), a two-part ring (inner shock 0 to 2.4 tiles in 260 ms, outer wave to 3.84 tiles by
520 ms), 5 lobes, 36 clods and 18 chunks thrown 2.4 tiles, **a dust column 4.0 tiles high with 14 billows alpha 0.45 for 6 to 9 s**,
a skirt of 20 billows to 3.84 tiles for 3 to 4 s, crater `c` 0.4 (0.96 tiles) and scorch `s` 0.6, light 3.2 over 6 tiles for 450 ms,
shake 4 px for 360 ms. The pooled debris (P2) takes the ground's colour through the theme's own palette ramp (`debris-tone.ts`: a basalt map throws
near-black, a limestone map pale).

**Reference.** `munitions-table.md` §5 (the 155 against physics, M107, 6.86 kg TNT): fireball D 6.1 to 6.5 m [S1, derived]; game
D 7.2 m, so **+10 to 20%, realistic**. Dense dust column `10 W^(1/3)` about **19 m, estimate**, 10 to 30 m in the first 1 to 2 s;
game 12 m. Crater D 1.5 m [S7], DIRT live 155: 1.44 to 1.73 m [S15]; game 5.8 m, **exaggerated 3.5 to 4x** by choice for
readability. Scorch about the fireball footprint (r about 3 m); game 4.3 m, 1.4x. Lifetime compressed 5 to 10x by craft.

**The gap.** Size is right where it is physical and exaggerated where the ground record needs to read. What the table cannot
say, and a capture can: (a) the column is inside the skill's 10 to 30 m range but below its 19 m central estimate (12 m), so it may look squat beside the
building heights around it; (b) the clods and chunks take the ground's colour already (`debris-tone.ts`), but **the dust column uses a fixed soot tint**
(`COLUMN_TINT` 0.6 toward gunmetal, `three/munitions.ts`), not the ground's: on a basalt map or a terra rossa map the column
would be the same grey-brown as on limestone (`levant-terrain` G1, and the highland-earth palette fix, G5/G6); (c) a clean
dark rim at the crater edge would carry the ground record (rule 5: contrast before size).

**Proposed change.** All data in `munitions.json` plus one theme read: raise `dust.column_tiles` toward 6 (about 19 m) with the
alpha ceiling kept (rule 6: dust must stay thinner than the smoke screen, 0.45 against 0.72); tint the column and skirt from the ground's colour per theme if
a capture shows they do not already; add a darker rim to the crater decal. Owner `render-vfx`. The drawn damage
ring stays equal to `splash_tiles` (rule 1); I do not propose to touch it.

**Cost risk.** A taller column on the same 14 billows costs nothing; adding billows is bounded by `flipbook_cap` 76. `perf:fx` on
the three presets before and after.

**Readability.** A taller column must keep units findable after its peak: alpha 0.45 and 6 to 9 s are the existing caps; I would
not raise either without a capture of a squad 3 tiles from the blast.

**Capture.** C4: `blast:capture` with `howitzer_155` (it already reports both rings and the fireball), plus a basalt map and a
limestone map, at zoom 1 and 2.5, frames at +0.1, +0.26, +0.52 s, +1 s, +3 s, +8 s.

---

## 5. A missile or rocket launch and its trail

**Current state.** `rpg_backblast.json`: 3 to 5 additive streaks (90 to 160 ms) and 5 to 7 smoke puffs, light 0.8 over 2.5 tiles for
90 ms. `missile_trail.json`: two 16 ms dots and a smoke puff that lives 4.5 s. `missile_impact.json` is light 2.6, shake 2 px.
`atgm:capture` exists.

**Reference.** `explosion-physics`: the RPG-7 is 1.17 kg TNT and tank HE about 1.5 (estimate) on the calibration table; the
the backblast as a readable cue (a danger area behind the launcher) is general knowledge and **not in the skill**, so it is
unsourced here (a candidate for R2's pack).

**The gap.** Probably small: the pieces exist. Whether the trail persists long enough to be seen at zoom 1 and reads as a smoke
line and not a dotted line is a capture question.

**Proposed change.** Data only: trail puff cadence and lifetime; a short ground dust blow behind the launcher; let the backblast
streak take the HDR gain so bloom lifts it at `high`. Owner `render-vfx`.

**Cost risk.** Small and capped by the existing trail pool.

**Capture.** C5: `atgm-captures.ts`, a launch and a hit at 14 tiles, zoom 1 and 2.5, frames every 200 ms.

---

## 6. A building coming down

**Current state.** GH-1197 P3 to P5 shipped: hits throw chunks and dust from the hit face, walls take real holes, and the final
collapse keeps today's dense shroud (2.4 s, dense about 0.84 s, the mesh swap at 420 ms) and adds flying debris (40 chunks, 60/40
away from the last hit side, resting inside the rubble decal, fading at 90 s on the sim clock). `structure_collapse.json`: light
7.0 over 9 tiles for 600 ms, shake 12 px, hit-stop 90 ms, 14 to 22 shards, two classes of smoke. **Not built, by the coordinator's ruling Q1
(`renderer.md`): the band-2 partial-collapse sag.** The structure itself does not move: it is hidden by the shroud and swapped.

**Reference.** `explosion-physics` `physics.md` §7: a hit punches a hole and a whole building comes down only when supports fail
and the collapse **progresses**; walls fail away from the blast; masonry moves as whole bricks (0.24 m, 2.83 kg, 1 to 12 m/s
[S11]); the dust plume is about 25% above the roof and twice the building's width, dense for seconds to a minute [S26]. The game
shortens it 10 to 100x by ruling, for readability.

**The gap.** The ruling shortens the dust; it did not ask for the building to stay still. A player watches a house take hits, then
vanish into a cloud and reappear as rubble. The missing beat is the structure **moving**: leaning, a floor dropping, a wall
folding outward, seen through the first half second of the shroud.

**Proposed change.** A staged collapse of the mesh itself inside the existing shroud window: a sag and lean ease toward the side
away from the hit (the P5 plan already knows `lastHitFrom`), a sink of the upper floors, then the swap. Presentation only, on
the sim clock, no new shroud and no longer dust. Owner `render-vfx`; `blender-art` only if per-building fracture clips are wanted,
which I do not recommend (cost, and one clip per building type). The band-2 sag deferred in P5 (the coordinator's ruling Q1) is a half of this.

**Cost risk.** One transform ease per collapsing building and a bounded number alive at once: near zero. The risk is the
**gated baselines**: by the spec, no gated scenario frames a live collapse except the dated `rubble` showcase, so a bless is needed for that one.

**Readability.** The shroud already carries the cover; the sag must not extend the dense window.

**Capture.** C6: `building-captures.ts`, a house hit four times from the east then a final hit, camera at zoom 1 and 2, frames every
100 ms for the first 700 ms and then at +2.4 s; flip pages for motion.

---

## 7. An infantry rush under smoke

**Current state.** Smoke is a sim thing (`SMOKE_RADIUS` is 3 tiles, `tuning.ts`); the screen is a flipbook
billow family with a node twin; the discharge is `smoke_discharge.json` (4 to 6 puffs, 600 to 950 ms). Infantry move by one
locomotion clip scaled to speed; a kneel follows a halt; there is no prone for the living; a pinned unit under a move order
slides in the huddle pose; an APC dismount is instant beside the hull.

**Reference.** `infantry-movement`: the rush is 3 to 5 s up, then plant, fall forward, roll, prone; pinned men crawl at 0.1 to 0.3 m/s
(estimate); dismount by the ramp over 5 to 10 s at game scale; real spacing is a 10 m wedge on open ground and 3 to 5 m in
streets (the skill's G5 proposes widening the game's slots to 1.5 to 2.5 m inside the tile). The skill's ranked gaps G1,
G2, G4 and G7 are exactly this moment. Smoke itself: `perception-and-vfx.md` and the effects hierarchy; the lead's rule that smoke
is cover and dust is not.

**The gap.** The screen is fine; the people are not: a squad crossing smoke is a clump moving at one cadence and stopping into a
kneel. The pose changes are the read.

**Proposed change.** In the skill's own order: a crawl clip for the pinned-and-moving case (G1, presentation only), the ramp
dismount (G4), a drop-to-prone at the end of a bound in the open (G7, **revisits the lead's 7 Oct kneeling-huddle ruling, so it needs
a mock first**), wider figure slots on open ground (G5). Owner `blender-art` (clips) with `render-vfx` (selection and timing).

**Cost risk.** Clips cost a draw per rig as today; the risk is memory for the extra clips. `pnpm perf:memory`.

**Readability.** A prone figure in a team colour must not read as dead (the lead's stated reason for the huddle). The wounded and
down read and the four variants are the check; this is the reason it needs a mock.

**Capture.** C7: `gait-captures.ts` and `smoke-outline-captures.ts`, a section crossing 10 tiles under a smoke screen with a rifle squad
and an APC; frames every 0.5 s.

---

## 8. A Merkava firing on the move

**Current state.** Shipped: the weight model (pitch and settle on the frame clock, `vehicle-weight-params.ts`), running gear, track
and tyre marks stamped through the decal pool (`vehicle-tracks.ts`), pivot dust and clods (`pivotDustMagnitude`,
`vehicle_clods.json`), mud in rain, glint on the gun and glass (GH-1361), a muzzle-flash mesh for the sabot round. The skill's
ranked list (`vehicles-and-game.md` §8, written 10 Nov, GH-1200) still reads open for the movement itself, and a search of the sim finds
no `reverse_speed` or `accel_tiles_s2` consumer: **no reverse gear, translation not gated by heading error, and a turret spring
(`frame-state.ts`, 90/13) the skill measured at about 800 deg/s against 30 to 40 deg/s real**. The skill's gap 5 (pivot effects) has
shipped since it was written; its list needs a refresh.

**Reference.** `vehicle-movement`: MBT 0 to 32 km/h in 7 to 9 s (about 0.4 tiles/s^2), hard stop 0.4 to 0.6 g, nose dip 0.5 to 2.5
deg with one overshoot and a 1 to 2 s settle, turret 30 to 40 deg/s with the gun held on target by stabilisation, the Eitan 8x8
**cannot pivot**.

**The gap.** The read at RTS distance is dust and marks (shipped) and the barrel. A turret that snaps round in a tenth of a
second says "toy"; a tank that spins on the spot to retreat shows its rear. The first is presentation; the rest is sim.

**Proposed change.** **Presentation:** cap the turret's drawn slew near 60 to 90 deg/s (2x real, the skill's heuristic) **and hold
the shot visual until the barrel aligns** (`vehicle-movement` rule 3, or the shot leaves sideways), a barrel recoil and a ground dust kick in front of
the muzzle on the main gun, level the gun against hull pitch for stabilised types (gap 10). Owner `render-vfx`. **Sim (gaps 1, 2, 4):
reverse, turn-before-move, acceleration: the lead and `sim-guard`, `pnpm balance` and a golden-hash move; I do not propose them
here, I flag that they are the larger half of "a heavy tank moves like one" (the skill's calibration row is the Merkava 4 at 65 t; the roster's tank is the Lavi, `mbt_lavi`).**

**Cost risk.** The presentation items are per-vehicle arithmetic and one decal-class stamp per shot: negligible. The sim items are
balance work (parked).

**Readability.** A capped turret must not make a tank look as if it is not engaging; the existing aim rings and the fire-link flash
carry the "who is shooting" read.

**Capture.** C8: `weight-captures.ts` and `running-gear-captures.ts`, a Lavi crossing 12 tiles, stopping, traversing 120 deg to a
new target and firing; frames at the stop, +0.3, +0.6, +1.2 s.

---

## 9. Rain on the green maps

Shipped (GH-871, `docs/agent-notes/renderer.md`, "The rain and the wet light"): a rain batch on the sim clock, wet ground
and units, mud tracks. `levant-terrain` places the green theme at the south Golan or Yarmouk pasture in winter, and `levant-terrain`
game-mapping G7 says the green basin's grass is lawn-green and should move to `fen.0` (a **palette-only** fix: cheapest first). This is a
polish pass, not a hero: a capture (C9) is enough to decide whether it is "wow" already. Owner `render-vfx`; cost already
measured with the rain preset ladder.

## 10. A helicopter landing in its own dust

`rotor_wash.json` is 9 to 13 puffs of 380 to 600 ms; the vegetation bend (GH-984 N3) is shipped. A real landing in loose Negev
loess browns the pilot out: a sheet of dust rising to rotor height and lasting past touchdown. That is a ground-hugging dust
ring with a column, keyed on the landing zone's soil colour (`levant-terrain` loess and sand values). Owner `render-vfx`; cost is
a pooled ring for the landing seconds only. Needs a research line (R3: how big the disc and the dust are, from a source).
Capture C10.

## 11. Dust days and sharav haze

`levant-terrain` mistake 8 and gap G9: the day is razor clear on every map, where real days swing between that and a yellow-brown
dust pall. A sharav day flattens contrast and warms the sky: a per-mission weather value on the existing haze and grade, no new
effect. It sets the look of the whole frame rather than a moment, and it **must** be kept inside readability (contrast drops).
Owner `render-vfx`, with the lead on whether a mission may ask for it (it changes the mood of authored missions). Capture C11.

---

## What the references now get wrong (found while writing this)

- `vehicle-movement` `references/vehicles-and-game.md` §8 gap 5 (pivot dust and a scuff decal) has shipped
  (`pivotDustMagnitude`, the pivot wiring in `ThreeRenderer.ts`); track marks were already listed as shipped in its §7.3. Its "game now" lines need a refresh before they are quoted again.
- `units/tracers.ts`'s header describes the Pixi flat ribbon; the shipped tracer is the projectile in `units/shells.ts` for every weapon class that has a shell kind (the flat ribbon is still
  live for a class with none, `ThreeRenderer.ts` near line 7314).
- `docs/agent-notes/renderer.md` says `ragdolls` ship dark; PR 1566 (open) flips them. Re-read it when that merges.

## Research tasks (before any number is chosen)

- **R1: the brew-up reference pack.** Sourced: what burns and for how long, the visual sequence, oil-smoke colour and rise, which
  designs lose a turret. Output: a `references/` file for the `explosion-physics` skill, each number tagged.
- **R2: tracer and muzzle references.** Burn time and brightness of tracer rounds by calibre, muzzle flash duration, the
  integrated look of a round across a frame. Same format.
- **R3: helicopter brown-out.** Disc size, dust height and duration for the helicopters in the roster.

## Research status (25 Nov): what a first web pass found, and did not

A first pass of three searches, snippets only: **no number below is yet fit to size an effect**, and each source must be opened in
full (the PDFs) before the figure is quoted in a brief. What it did find:

- **R2, muzzle flash.** Small-arms flash has a primary flash at the muzzle and a secondary flash a few milliseconds later; one
  thermal high-speed study puts the change from primary to an established secondary flash at about **4 ms** (seven frames at
  1,200 fps) [Telops application note](https://www.telops.com/wp-content/uploads/2022/08/characterization-of-small-arms-muzzle-flash-using-high-speed-thermal-infrared-imaging.pdf).
  An army briefing says the **primary flash is consistent in duration and intensity while the secondary varies widely**
  [NDIA, Dye](https://ndia.dtic.mil/wp-content/uploads/2016/armament/18357_Dye.pdf). That supports the game's shape (a short,
  repeatable core flash; the long soft part is the variable one). **No total flash duration in milliseconds for a rifle or MG
  was found.**
- **R2, tracers.** A vendor lists a 12.7 mm tracer visible from under 200 m out to 1,500 m or more
  [Nammo](https://www.nammo.com/products/ammunition/small-caliber-ammunition/12-7mm-50-cal-series/12-7-mm-x-99-sg-t-ball-tracer-50-cal/);
  subdued tracers burn at full brightness only after a hundred yards or more, so a gunner is not given away
  [Wikipedia](https://www.Wikipedia.org/wiki/Tracer_round); and a DSIAC article warns that **static or spin tests do not give a
  realistic burn time or light output, only live fire does**
  [DSIAC](https://dsiac.dtic.mil/articles/a-multisensor-system-for-measuring-the-light-output-and-velocity-of-live-fired-red-light-emitting-pyrotechnic-tracers).
  **No burn time in seconds per calibre was found**; the DSIAC article and the NDIA 2017 tracer-composition slides
  ([Mansfield](https://ndia.dtic.mil/wp-content/uploads/2017/armament/Mansfield19420and19433.pdf)) are the ones to read in full.
  The practical reading for the game: a tracer is visible mostly late in flight and at range, so a tracer that is brightest at
  the muzzle end would be backwards.
- **R1, brew-up.** Current Western designs armour the ammunition stowage and fit blow-out panels that vent a cook-off outward
  instead of through the crew compartment (a general account, and a single commentary on an Iraqi M1A1 hit by a missile,
  [Funker530](https://funker530.com/video/iraqi-abrams-cooks-off-after-islamic-state-atgm-strike/)); other designs show a turret
  thrown clear. **No measured visual durations were found, and the cook-off papers on DTIC are about heating rates, not looks.**
  So R1 stays a research task: the usable source is the **documented footage itself**, studied frame by frame (the lead's Mac
  slot, not a search), with the blow-out-panel versus turret-toss split as the main fork the game needs to draw differently.

## Capture requests (for the Mac slot, batched by the PM; I do not run them)

Conditions for all: Metal (ANGLE), 1440x900 at DPR 2, music off, own port (never 5177), one browser at a time, the tick or time
offset stated with every image. Each is **before, after and the reference side by side, cropped at 1:1, at play zoom and close
up**; the lead answers "wow", "not yet" or "no". There is no "after" until an owner has built the brief, so the first
pass is the "before" frames and the references only.

| # | Moment | Instrument | Scenario and camera | Frames | Presets |
|---|---|---|---|---|---|
| C1 | Ragdolls and soft smoke | `blast:capture --only=c1_ragdoll_155_z1,...` under sandbox `&ragdoll` (on `dev`); `perf:fx --ragdoll-ab` for cost | a disarmed rifle section killed by a 155 (6.5 tiles) and by three RPG-7 teams (2 tiles), zoom 1 and 2.5 | the kill tick, +250 ms, +1 s, rest (+5 s) | high, medium |
| C2 | Dusk and dawn tracer, muzzle light | `dusk-read-captures.ts`, `aa-tracer-capture.ts` | MG team, rifle section and a tank duel, 6 to 8 tiles | 0, +60, +150 ms of a burst | high, medium |
| C3 | Brew-up | `wreck-captures.ts`, `vehicle-damage-captures.ts` | Lavi killed at the rear deck and at the front, 3 tiles | +0, 0.5, 1.5, 4, 10 s | high, medium |
| C4 | 155 impact | `blast:capture` (`howitzer_155`) | a limestone map and a basalt map, zoom 1 and 2.5 | +0.1, 0.26, 0.52, 1, 3, 8 s | high |
| C5 | Missile and rocket launch | `atgm-captures.ts` | launch and hit at 14 tiles | every 200 ms | high, medium |
| C6 | Building collapse | `building-captures.ts` | house hit four times then felled, zoom 1 and 2 | every 100 ms to 700 ms, then +2.4 s | high |
| C7 | Rush under smoke | `gait-captures.ts`, `smoke-outline-captures.ts` | section and APC crossing 10 tiles under screen | every 0.5 s | high |
| C8 | Tank on the move | `weight-captures.ts`, `running-gear-captures.ts` | Lavi 12 tiles, stop, traverse 120 deg, fire | stop, +0.3, 0.6, 1.2 s | high |
| C9 | Rain, green maps | instrument to confirm (`look-l1-captures.ts` or `nature-captures.ts`, whichever takes the rain flag) | Wadi Halam, rain on | one frame, three zooms | high |
| C10 | Helicopter landing | instrument to confirm (`support-captures.ts` or a sandbox look-dev boot) | landing on loess and on basalt | touchdown -2 to +6 s | high |
| C11 | Sharav haze | instrument to confirm (`look-l2-captures.ts` is the grade instrument) | an arid map, day, with and without a dust grade | one frame per grade | high |

The reference images and clips come from the skills' source lists (the [S] ids above); I will put the chosen ones beside each
capture when the Mac slot returns the "before" frames. The first batch I would ask the PM to book is **C1, C2, C3 and C4**.
