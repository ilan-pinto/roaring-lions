# The Combat Engineers' firing-cable reel, groin apron and plate bag: art numbers for the lead (GH-2659)

Refs: GH-2659 (this sheet), GH-1509 (where the sheet is posted), GH-1572 (RL Mac's below-ground numbers), GH-826 unit 1 and PR 1537 (the Combat Engineers' Meshy body and v7 kit, and the Metal garage reading that opened this issue).
Status: HOLD FOR LEAD. Numbers only, risk R6. Nothing here was rendered, built, exported or bought: no Blender run, no Meshy call, no GLB or code change.
Date: 2026-12-17. Author: RL Old Mac (Claude).

Tags used on every number:
- **[M] measured** from the repo's bytes. `art/meshes/demo_squad.glb` was read with a pure-Python glTF reader that skins every vertex at every key and at every midpoint between keys. It reproduces GH-1572's reading exactly: the spool at -353 mm at 1.12 s of `fall`.
- **[P] proxy-measured.** The same reader was run on `art/meshes/yahalom_squad.glb`, whose two men are the Combat Engineers' Meshy body at other scalings (yah_a 1.76 m / +6 %, yah_b 1.86 m / -2 %, against demo_b's 1.74 m / +8 %). Candidate parts were moved onto that skeleton, offset from the pelvis joint and scaled by the pelvis-height ratio.
- **[S] sourced** from a reference page I opened; **[s]** is from a search summary only, the page not opened.
- **[E] estimate.**

## 0. What the lead is asked to decide

| # | Decision | Recommendation |
|---|---|---|
| D1 | Reel size: R-a, a real 100/200 m firing-cable reel at 1.00x (flange 0.300 m, 0.125 m between flanges, frame 0.175 m deep), or R-b, the same reel at 0.87x (flange 0.26 m) | R-a. It is the real object; R-b only if the close-up reads it too big |
| D2 | Orientation: worn FLAT, axis fore-aft (a disc seen from behind, a 0.175 m slab from the side), or ON EDGE as today (a disc seen from the side) | Flat. It protrudes 0.21 m behind the buttocks, not 0.33 m, and its leg and pouch clashes are measured below; on edge was not measured for clashes |
| D3 | The ground. No reel worn on the back can stay above ground in today's BACKWARD fall (section 6). Choose: G1, demo_squad falls FORWARD on the Yahalom capture's forward fall; G2, the death solve counts the reel; G3, the reel is shed at death | **G1.** It also lifts the radio pack, panel and whips out of the ground (proxy); G2 fails the fall gate's "ends prone" bound; G3 makes gear vanish |
| D4 | The reel's colour: move it from the untextured `metal` primitive (gunmetal ramp, flat grey) to a `webbing` primitive on the team's one material with pinned texels, as Yahalom's pack is built | Yes. Draw calls are unchanged: `metal` goes, `webbing` comes |
| D5 | Triangles: the reel at 284 (16-sided), as part of demo_b's BODY, leaving about 10 of the 10,800 body cap; or 220 (12-sided), leaving about 74 | 284. The cap is a ruling, not a gate (section 5) |
| D6 | The apron and plate bag break-up are demo_squad's OWN builds of the shared v7 parts: a new demo_squad groin row (440); the plate bag fits under the existing carrier row (2,299). Does Yahalom (same body, same flags) follow? | demo_squad only now; Yahalom in a second pass if the lead likes the close-up |
| D7 | G1's price is the GUN. A forward corpse lies on its carbine: at rest, gun -74/-80 mm and suppressor -163/-186 mm (Yahalom's own corpse today), against demo_squad's backward corpse today at gun -6/+16 and suppressor -81/-39. Mid-fall, the apron (about -32) and plate bag (about -22) dip, then rest above ground. Accept G1 with the gun named for a later fix (the weapon is out of every captured team's death solve), or keep the backward fall and the buried back gear | Accept G1, and record the gun as its own item on GH-1572. The buried back gear (-229 to -282 at rest) is bigger, and is on the unit's most visible side |

## 1. Today, measured

**The spool** [M]. It is `kit.cable_spool`, worn by demo_b. It is built by `tools/units/import_meshy_skinned_team.py` (`_team_extras`), rigid on `demo_b_spine`, role `metal`, no material.
- **Shape and size:** an octagonal prism. Circumradius 0.26 m (0.52 m across), 0.14 m thick, axis across the body (on edge), plus a 0.10 m hub box. Accessor bounds: 0.520 x 0.520 x 0.140 m. 40 triangles.
- **Placement:** centre at 0.80/1.78 of stature (0.782 m on demo_b). Hub 40 mm behind the back surface, measured in a 10 cm band at that height (`SPOOL_HUB_OUT_M`). The disc's front 0.22 m is therefore inside his torso; its rear rim stands 0.30 m behind his back.
- **Colour:** the `metal` role reads `gunmetal` slots 2-3 (`mesh-role.ts`). That is why the Metal garage read it as flat grey.
- **Clashes, living clips:** legs inside the disc up to 70 mm; the battle belt and the grenade pouches up to 70 mm; the carrier 35 mm.

**The apron** [M]: v7 `groin`, demo_b's node. 220 triangles (row 220), bind bounds 0.246 wide x 0.200 tall x 0.059 deep, `dust.5`. It is already real size (the parts table's real column is 0.25 x 0.20 x 0.012). What reads as a "flat plate" is one unbroken coyote face, not its size.

**The plate bag** [M]: the v7 `carrier`, cut by `carrier_trim` (half_w 0.13, drop 0.26) to a plate bag above the cummerbund. demo_b's node is 1,564 triangles (row 2,299).
- Height: from the collar (1.340 m, 40 mm under his shoulder joints) to the hem (0.995 m, 35 mm under his spine joint), 0.345 m.
- Width: 0.26 m, `dust.5`.
- It is the right size for a SAPI-M plate (0.241 x 0.318 m [S]). What it lacks is binding, webbing and any pocket: a flat coyote rectangle.

**Max kit drawn** [M]: demo_a 6,102, demo_b 6,196 of 7,200. File 13,804 of 23,200, 45 nodes.

**Body** [M]: demo_b about 10,542 triangles, the spool's 40 included (PR 1537 reads 10,546).

## 2. References (links only)

Firing-cable reels:
- Chemring CTS Firing Cable Reel datasheet (100/200/250/500 m) [S]: https://cdn.shopify.com/s/files/1/0405/0881/7558/files/Firing_Cable_100_200_250_500_V1_1.pdf
  - The reel is "sprayed NATO green". The cable is a black/brown twisted pair, 4.88 mm across.
  - Key dimensions for 100/200 m: A 300, B 130, C 125, F 264, H 360, T 175 mm. The column meanings are read off its drawing: A flange diameter, B drum, C between flanges, F foot spread, H overall height, T frame depth.
- ISSEE demolition firing cable [S]: https://issee.co.uk/equipment/firing-cable. Hard plastic or steel reel on a tubular steel frame with an insulated handle; brown/black or brown/blue cable.
- EOD Gear 250 ft firing wire with reel [S]: https://www.eod-gear.com/250-foot-firing-wire-with-reel/. Red and black leads; no dimensions given.
- EOD Gear firing-wire spool in a rip-away pouch [S]: https://eod-gear.com/firing-wire-spool-with-200ft-firing-wire-in-rip-away-pouch. Pouch-carried; no dimensions given.
- DR-8 reel listing [s]: https://m.made-in-china.com/product/Dr-8-a-Telephone-Wire-Communication-Electrical-Cable-Reel-884601415.html. Flange 9.0 in, drum 2.75 in, width 7.625 in.
  - The RL-39 / DR-8 is a FIELD-WIRE (telephone) reel, not a demolition firing-wire reel: kept as a size cross-check only.

Groin protectors:
- PIG/SKD D-Fender groin protector [S]: https://skdtac.com/pig-skd-armor-d-fender-groin-protector-iiia/. 11 x 9.75 in, tapered to the tip, hook-and-loop to the carrier.
- Prime Armor NIJ IIIA groin protection [S]: https://primearmor.us/product/prime-armor-nij-iiia-groin-protection/. Large is 10 in wide x 9.25 in tall; a "wide hook-and-loop flap" at the top and two backup MOLLE tie loops.
- Ferro Concepts groin panel [s]: https://ferroconcepts.com/products/groin-panel-molle. Laser-cut 6-column, 3-row MOLLE (search summary; the page answered 429).

Plate bags and webbing:
- SAPI plate sizes [S]: https://en.wikipedia.org/wiki/Small_Arms_Protective_Insert. Medium 241 x 318 mm (9.5 x 12.5 in).
- PALS webbing [S]: https://en.wikipedia.org/wiki/Pouch_Attachment_Ladder_System. 25 mm webbing, rows 25 mm apart, stitch points about 38 mm apart.

Not found: an Israeli engineers' firing-wire reel with published dimensions or a usable photo.

## 3. The reel (R-a; R-b in brackets)

| | Real (CTS 100/200 m) [S] | Today [M] | Proposed |
|---|---|---|---|
| Flange diameter | 0.300 | 0.52 (octagon) | **0.300** (0.260) |
| Drum (core) diameter | 0.130 | none | 0.130; the wound cable stands to 0.270, leaving a 15 mm flange lip |
| Between flanges | 0.125 | 0.14 | 0.125 (0.109); flanges 3 mm each |
| Frame | tubular steel U, handle over the top; depth 0.175 along the axis | none | the U and top handle, **no stand feet**; depth 0.175 (0.152); tube 20 mm |
| Orientation | — | on edge, axis across | **flat**, axis fore-aft (D2) |
| Cable | black/brown twisted pair | none | the 16 facets of the cable stack alternate `dust.6` / `shadow.0` |
| Flanges | NATO green | `gunmetal` 2-3 | `olive.2` faces, `olive.3` rolled rims |
| Frame and handle | dark steel (photo) | — | `shadow.0` |
| Hang | — | — | two 25 mm straps from the handle up to the belt, `olive.3` |
| Triangles | — | 40 | **284** (16-sided), or 220 (12-sided) |

**Triangle breakdown, 284.**
- Each flange 110:
  - outer face cap, 16-gon: 14;
  - rolled-rim bevel band: 32;
  - rim band: 32;
  - inner face annulus down to the cable: 32.
- Two flanges: 220.
- Cable stack band: 32.
- Frame, three 6-sided tubes with no caps: 24.
- Straps: 8.

Every element is geometry pinned to one texel. No stitching and no texture: the kit adds no texture or material.

**Mount, in the importer's terms.** Rigid, one part, one bone, weight 1.
- **Bone:** `demo_b_spine`, as today. The pelvis was measured and rejected: legs inside the reel up to 61 mm in `kneel`, against 21 mm on the spine (Ø0.30 at 0.78 m, the first grid).
- **Height:** centre at **0.402 of stature**, 0.700 m on demo_b. Today it is 0.449 (0.782 m). The reel spans 0.55-0.85 m, under the battle belt (bottom edge 0.938 m) and the baked web belt (0.965 m), so it hangs from the belt like a dump pouch.
- **Standoff:** the frame's front face **33 mm behind the rear-most body surface** measured over the reel's own height band (0.55-0.85 m) and 0.15 m either side of his centre line. That surface reads 0.232 m behind his origin [M]; the face stands 0.265 m behind it.
  - This replaces `SPOOL_HUB_OUT_M`'s 40 mm, which was measured in a 10 cm band at the centre.
  - 13 mm and 20 mm were tried: grenade pouches 16-27 mm inside, legs 4-15 mm.
- **Offset from the spine joint at bind** [M]: 0.285 m behind, 0.330 m below, 0 across.
- **Code:** a new `kit.firing_reel`, used by the skinned importer only. `kit.cable_spool` stays, because `rig.py`, `teams.py` and the old KDF importer still call it for the frozen rigid fixture.

**Living clips** [M]. Idle, fire, move, moveFire, kneel, kneelIn, kneelOut, pinned and work.
- **Sampling:** the lowest-point column reads every key and midpoint. The clash columns for the proposed reel read every second sample of that set, about every key.
- **Envelope:** the reel is a solid cylinder of flange diameter and frame depth. That overstates the open frame at its sides, but it leaves out the top handle. The handle stands about 0.03 m over the flange (to 0.88 m) and about 0.12 m across, at the centre line, 58 mm under the battle belt. The grenade pouches start 0.116 m to the side of centre at bind. **The handle was not measured for clash.**

| | Lowest point | Legs inside | Battle belt | Grenade pouches | Mag pouches | Radio pack / panel |
|---|---|---|---|---|---|---|
| Today | 128 mm (`down`), 152 (`kneel`) | 70 | 70 | 70 | 6 | 2 / 3 |
| R-a, flat, 0.700 m | 162 (`down`), 187 (`kneel`) | 6 | 0 | 14 (`kneel`) | 0 | 0 |
| R-b, flat, 0.700 m | 182, 207 | 0 | 0 | 7 | 0 | 0 |

The pouches' clearance search (`clear_pouches`, `pouch_turn_max` 40) sees the reel as body and will be re-run by the build, and the pierce ratchet re-read.

**Silhouette.** The 0.52 m disc on edge was chosen as "the engineers' silhouette tell" (the `kit.py` docstring). The proposed reel is a 0.30 m disc from behind and a 0.30 x 0.175 m slab from the side. The silhouette IoU gate was not run: demo_squad's worst pair today is 0.510 against breach_team, limit 0.88 (PR 1537).

## 4. The groin apron (demo_b and demo_a)

Real: 10 x 9.25 in wide x tall (Prime Armor L) and 11 x 9.75 in tapered to the tip (SKD), a hook-and-loop flap at the top, MOLLE tie loops [S]. Today: 0.246 x 0.200 m [M].
- **It keeps its size and fit**: the v7 `groin_wrap` hang, standoff median 33 mm against the 110 mm limit.
- **"Real size" rests on the approved parts table** (0.25 x 0.20). The two products I opened are 235-248 mm tall, so a 0.20 m apron is the short end; a taller one would reach further down the thighs in the kneel, and was not measured.
- What changes is break-up.

| Element | Number | Built as | Triangles |
|---|---|---|---|
| Outline | re-cut to a shield: 0.24 wide at the belt, 0.13 at the tip, corners radius 0.03, 0.20 tall | the existing shell, re-cut | 220 |
| Edge binding | 15 mm wide, 3 mm proud, all round | geometry ridge, `dust.6` | 80 |
| Top hang flap | 0.20 x 0.035 band with one fold groove | geometry, `dust.5`, groove `dust.6` | 40 |
| Laser-cut slots | 2 rows x 3, each 25 x 8 mm, 2 mm deep, 38 mm column pitch | geometry recesses, `dust.6` | 60 |
| Backup tie loops | 2, at the top corners | geometry, `olive.3` | 24 |
| **Total** | | | **424 (+204); row 440 (limit 484)** |

Stitching is not modelled. A 2-3 mm stitch is well under one texel at the garage's 2x plate [E], so it reads through the binding ridge and the slot recesses instead.

## 5. The plate bag (demo_b and demo_a)

Real: SAPI-M 0.241 x 0.318 m in a bag about 10 mm larger each way [S/E]; PALS rows 25 mm apart with bar tacks every 38 mm [S]. Today: 0.26 x 0.345 m, unbroken [M]. Size kept. Front, unless marked:

| Element | Number | Built as | Triangles |
|---|---|---|---|
| Edge binding | 15 mm wide, 3 mm proud, round the plate-bag outline | geometry ridge, `dust.6` | 128 |
| Lower flap (kangaroo or admin) | the lower 0.11 m, 0.24 wide, 15 mm proud, a 10 mm lip at its opening | geometry, `dust.5`, lip underside `dust.6` | 80 |
| PALS | 3 rows of 25 mm webbing, 2 mm proud, above the flap; bar-tack grooves every 38 mm | strips `dust.5`, sides and grooves `dust.6` | 80 |
| Loop panel | 0.10 x 0.05, 1 mm proud, top centre | geometry, `dust.6` | 10 |
| Back: drag handle | 0.12 x 0.03 loop at the top (hidden by the radio at tiers 2 and 3) | geometry, `olive.3` | 24 |
| **Total** | | | **+322; node 1,564 to about 1,886, under the existing 2,299 row** |

The lower flap is common on current carriers, but I opened no page that gives its size [E].

**Budgets**

| Budget | Where | Today [M] | After [E] |
|---|---|---|---|
| Kit, one figure at max kit | 7,200, `INFANTRY_KIT_FIGURE_TRIS` (`kit-contract.ts`, `validate_mesh_assets.py`) | demo_b 6,196, demo_a 6,102 | +526 each: demo_b 6,722, demo_a 6,628 |
| Kit file | 23,200, `INFANTRY_KIT_FILE_TRIS` | 13,804 | 14,856 |
| Per node | 1.10 x the row (`INFANTRY_KIT_PART_SLACK`) | groin 220, carrier 2,299 | a new demo_squad groin row of 440; carrier unchanged |
| Encoded kit growth, this team | 80 KiB = 81,920 B (`infantry-kit-shipped.test.ts`, the lead's 13 Nov ruling) | 1,633,800 - 1,559,820 = 73,980 B | +1,052 kit triangles at the file's mean 5.36 B a triangle (73,980 / 13,804): about 5.6 KB, so about 79,600 B (77.8 KiB), leaving about 2.3 KB. **Tight**, and only against today's base: the reel and the new fall keys change the pre-kit file, so the build re-measures `preKitEncodedBytes`. If it runs over, trim in this order: the back drag handle (24), the loop panel (10), the apron slots (60), the tie loops (24). A raise of the 80 KiB row is the lead's call |
| Body, one figure | 10,800 (the GH-746 ruling, cited in `2026-11-01-look-uplift-design.md` and PR 1537; **no gate enforces it**) | demo_b about 10,542-10,546 | +244: about 10,786-10,790 |

The shared v7 parts are not edited. The Rifle Squad's kit file is at 23,177 of 23,200 and cannot take a triangle.

## 6. The ground

**Cause** [M, from the code].
- `tools/units/mocap.py` solves every death clip so the lowest point of the figure's BODY is planted. `HELD_ROLES` (`weapon`, `metal`, `webbing`) are skipped, so the `metal` spool is not part of what touches the ground.
- The kit is grafted after the motion pass, so it is not in the solve either.
- The ground census in `tools/src/mesh_gait.test.ts` reads `LIVING_CLIPS` only. Nothing gates `fall`, `wreck` or `down`.
- demo_squad plays the KDF soldier capture's `fall`. demo_b falls on his BACK: in `wreck` his pelvis is at 0.223 m and his head 0.63 m behind his pelvis, the way he faced.

**Today, worst frame** [M]. Values are lowest points in mm.

| | `fall` | `wreck` |
|---|---|---|
| spool | -353 (1.12 s) | -282 |
| radio pack (tier 3) | -231 | -229 |
| radio panel (tier 2) | -130 | -127 |
| long whip | -460 | -49 |
| short whip | -280 | +16 |
| carrier | -44 | -31 |
| grenade pouches | -28 | +19 |
| body itself | -19 | -11 |

The Rifle Squad's leader reads -408 for the long whip in `fall` [M]. My inference, not checked against GH-1572's text: its "410 to 460" is inf_squad 408 and demo_squad 460.

The gun is under too [M]. Mid-fall: gun -148/-160, suppressor -215/-249, LPVO -167/-181. At rest: gun +16/-6, suppressor -39/-81, foregrip -3/-29 (demo_b/demo_a).

**Why no reel on the back can fix a backward fall** [M + arithmetic].
- A man on his back is planted with his back near 0. A part standing p behind his back lies near -p.
- Today the rim is 40 + 260 = 300 mm behind the back, and `wreck` reads -282.
- The proposed reel is 33 + 175 = 208 mm behind, and `wreck` reads -233. The reel hangs at the buttock crease, where the corpse lies slightly lower.
- Mid-fall is worse. At 1.12 s he sits back onto the buttocks, where the reel hangs: -370 (R-a) and -340 (R-b).
- Every BACK placement tried stayed under: size, height, bone and standoff. The best was -173 mm in `fall` (a 0.20 x 0.10 m reel over the belt, on the pelvis). For a back mount, smaller, flatter, lower or closer changes the depth, never the sign.
- **Off the back, the thigh works without a clip change** [M]. A 0.20 x 0.09 m pouch-class reel drop-legged on the left thigh (`thigh_L`) reads -11 mm in `fall` and +22 in `wreck`. A centimetre higher would clear 0.
  - It does not replace G1: the radio pack and whips stay at -231 and -460.
  - It also gives up the back tell, and I found no source showing a firing-wire reel worn drop-leg.
  - It is the fallback if the lead keeps the backward fall.

**The options, measured:**
- **G1, a forward fall (recommended).** demo_squad's `fall` and `wreck` come from the Yahalom engineer capture's `fallAlt` and `wreckAlt`, its forward fall. It is the same Meshy body, and Yahalom ships it today.
  - Proxy [P], worst frame over both Yahalom skeletons (mm):

    | | `fall` | `wreck` |
    |---|---|---|
    | R-a reel | +72 | +417 |
    | R-b reel | +89 | +428 |
    | today's on-edge disc | -7 | +220 |
    | Yahalom's pack, in the radio's place | +55 | +172 |
    | Yahalom's whips | +498 | +644 |

  - **The back gear's lowest point is at or above 0 in the worst frame.** The radio pack and panel are estimated from Yahalom's deeper pack [E].
  - **Cost, mid-fall** [P]: the apron -28/-29, the carrier -7/-8 and the battle belt -1 mm, under only during `fallAlt`. With the apron's binding (+3 mm) and the plate bag's flap (+15 mm) that is about -32 and -22 [E].
  - **Cost, at rest** [P]: none of the front gear is under in `wreckAlt`. **The gun is.** Gun -74/-80, suppressor -163/-186, foregrip -78/-94, weapon light -40/-58.
    - Against demo_squad's backward corpse today: gun +16/-6, suppressor -39/-81, foregrip -3/-29, light +72/+35.
    - So at rest G1 trades the back gear for the gun: spool -282, pack -229, panel -127, long whip -49, swapped for suppressor -186 and gun -80. Mid-fall the gun is better than today (suppressor -186 against -249).
    - The weapon is a held role, out of the death solve on every captured team, and Yahalom's corpse already lies like this. That is D7.
  - Code: a per-clip source in `CAPTURED["demo_squad"]` that maps `fall` to the capture's `fallAlt`. A source-clip name is a small extension of today's `(source, figures)` override.
  - The fall gate (0.5-5.0 s; opens at 0.75 of idle's hip height or more; ends at 0.35 m or lower; less than 0.05 m drift; `wreck` equals the last frame) already passes on Yahalom's `fallAlt` (2.29 s). Not run for demo_squad.
- **G2, the solve counts the reel.** The corpse is lifted onto it.
  - Lift [M]: 222 mm (R-a) or 196 mm (R-b) at rest, and up to 394 mm mid-fall.
  - Pelvis at rest: 0.223 + 0.196 to 0.222 = **0.42-0.45 m, over the fall gate's 0.35 m "ends prone"**. The gate goes red.
  - The radio pack, panel and whips stay under, because the kit is not in the solve. Rejected.
- **G3, shed the reel.** `prop_away` hides it in `down`, `fall` and `wreck`, or it moves on a bone of its own as `yah_b_charge` does. It fixes the reel alone, and gear that vanishes on death is the kind of fudge the lead has refused before. Not recommended.

**Residuals named, not fixed here.**
- The body itself dips 11-19 mm between keys in the death clips.
- The Rifle Squad's own leader is under too (pack -218, long whip -408, backward fall). It is the same decision for that team, on GH-1572.
- The gun in a forward corpse (above, D7). A fix is the weapon in the death solve or a carbine laid flat on its own key, out of this sheet's scope.
- **Fit.** The flat face is 33 mm off the body where the buttocks bulge (0.83 m). It hangs plumb, so the air gap grows with the body's own curve: about 72 mm at the reel's centre (0.70 m) and about 114 mm at its bottom (0.55 m) [M]. That is how a reel hung from a belt by its handle hangs.
  - Tilting it about 15 degrees, bottom in, would close the bottom gap. That was not measured for clash, and the bottom rim is where the legs come closest.

## 7. What is measured, and what could not be verified

Measured from the repo's bytes:
- every today number in sections 1 and 6;
- every candidate reading on demo_b's own skeleton (living clips, the backward fall, the clashes, the pelvis height);
- the budgets' current readings.

Proxy (Yahalom's bytes): every forward-fall number.

Estimates:
- every "after" triangle and byte figure;
- the front-gear dips after the break-up;
- the pre-kit base and so the real encoded headroom;
- the radio gear in a forward fall;
- stitch visibility.

Not verified:
- the bodies of GH-2659, GH-1572 and GH-1509 (`gh` is not authenticated here; the brief's text and the repo were used);
- an Israeli reel;
- the Ferro Concepts and DR-8 pages (search summaries only);
- the lower flap's size;
- the IoU gate, `clear_pouches`, the pierce ratchet and the fall gate on a build (none was run);
- the reel's top handle and any tilt, for clash;
- a picture of any of it: no render was made.

## 8. Sheet text (for GH-1509)

**Combat Engineers: a real firing-cable reel, apron and plate bag (GH-2659). Numbers only, no render yet.**

| Part | Real (sourced) | Today | Proposed |
|---|---|---|---|
| Reel | CTS 100/200 m: flange 300, drum 130, 125 between flanges, frame 175 deep; NATO green, black/brown cable | 0.52 m grey octagon on edge, 40 tris | **flange 0.30, 0.125 wide, U-frame and handle (no feet), worn flat below the belt; flanges olive.2/olive.3, frame shadow.0, cable dust.6/shadow.0; 284 tris** |
| Reel mount | — | spine, 0.449 of stature, hub 4 cm off the back | spine, rigid; centre 0.402 of stature (0.70 m); frame face 33 mm behind the back; two straps to the belt |
| Groin apron | 10 x 9.25 in to 11 x 9.75 in, tapered, top flap, tie loops | 0.246 x 0.200, one flat coyote face, 220 tris | same size, shield outline, 15 mm binding, top flap, 2x3 slots, 2 tie loops: 440 tris |
| Plate bag | SAPI-M 241 x 318 mm; PALS 1 in rows, tacks 1.5 in | 0.26 x 0.345, flat coyote | same size, binding, lower flap, 3 PALS rows, loop panel, back drag handle: +322 tris, under its current row |

Budgets: kit per figure 6,722 of 7,200 at max kit; kit file 14,856 of 23,200; encoded kit growth about 77.8 of 80 KiB (tight, estimate); demo_b's body about 10,790 of the 10,800 ruling.

The ground: no reel worn on the back can stay above ground while the man falls on his back. Today the spool reaches -353 mm, the radio pack -231 and the long whip -460. The fix is the clip: the Combat Engineers fall FORWARD on the Yahalom capture's forward fall (same body, already shipped). Measured on that fall: the reel +72 mm or higher at its worst frame, Yahalom's whips +498. In exchange, the corpse lies on its carbine: suppressor -186 mm and gun -80 mm at rest (as on Yahalom today), against -81 and -6 in today's backward corpse. A drop-leg reel on the thigh (-11 / +22 mm) is the fallback if the backward fall stays; it leaves the radio gear buried.

References:
- https://cdn.shopify.com/s/files/1/0405/0881/7558/files/Firing_Cable_100_200_250_500_V1_1.pdf
- https://issee.co.uk/equipment/firing-cable
- https://skdtac.com/pig-skd-armor-d-fender-groin-protector-iiia/
- https://primearmor.us/product/prime-armor-nij-iiia-groin-protection/
- https://en.wikipedia.org/wiki/Small_Arms_Protective_Insert
- https://en.wikipedia.org/wiki/Pouch_Attachment_Ladder_System

Decisions for the lead:
1. Reel size: real 0.30 (recommended) or 0.26.
2. Flat on the back (recommended) or on edge as today.
3. Forward fall (recommended), or lift the corpse onto the reel (fails the "ends prone" gate), or drop the reel at death.
4. The reel onto the team material with pinned texels (no extra draw call).
5. 284 tris for the reel inside the body cap, or 220 for room.
6. The apron and plate bag break-up for the Combat Engineers only, or Yahalom too.
7. Accept the forward corpse lying on its carbine (recorded as a separate item), or keep the backward fall.
