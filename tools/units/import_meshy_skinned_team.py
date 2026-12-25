"""import_meshy_skinned_team.py -- a Meshy figure, generated POSED with its hands closed on its weapon, fitted to
this project's infantry skeleton by SMOOTH SKINNING (the lead's ruling, 1 Nov 2026: "skin it, keep our motion").

This is the one importer that does not bind rigidly. `rig.py`'s "one part to one bone, no weight painting" rule stands
for every kit figure and every cut Meshy body; a figure built here is a single welded shell (arms on the ribs, fingers
fused to the carbine), so it is weighted to the same bones instead -- Blender's bone-heat weights, then corrected in
code where they must be exact:

  * the weapon is RIGID: every vertex of it on one bone (`{p}_forearm_R` at export; the motion pass moves it to
    `{p}_weapon`), so the carbine never deforms;
  * the hands are RIGID on `{p}_hand_{L|R}`: every glove vertex past the wrist plane carries weight 1.0 there, so the
    sculpted closed fists keep their shape and the motion pass puts hand = weapon x H_rest in every clip (the
    stations in `extras.rl_hands`, measured here from the rest pose);
  * the cuff blends hand -> forearm over `CUFF_BLEND_M`;
  * the torso core carries no arm weight (bone heat leaks through the welded armpit).

Nothing here is hand-posed or weight-painted in a .blend: the weights are a function of the bytes and the literals
below, and the importer prints its census. The clips are `rig.build_clips`' own (the mocap retarget for inf_squad),
then `pnpm motion:meshes` (the hold, the kneel, the wedge, the stride) as for every other team.

usage: Blender -b --factory-startup -P tools/units/import_meshy_skinned_team.py -- <team> [--out path.glb]
       teams: inf_squad (the pilot, GH-746), demo_squad (infantry upgrade unit 1, GH-826),
              yahalom_squad (infantry upgrade unit "Yahalom", GH-826: demo_squad's body, its own two scalings),
              mortar_team (the Mortar + Spike uplift, 20 Nov 2026: the pilot's body, three scalings, the raised mortar),
              at_team (GH-2955, 22 Dec 2026: the pilot's body from the Rifle Squad's SAVED scene, two scalings, the
                       code-built Spike, CLU and tripod)

The three figures of the pilot are ONE Meshy body (f1, task 01a197a3): f0 and f2 are its measured scalings
(stature 1.84 / 1.72, girth -2 % / +8 %), the design's 0-credit fallback, until their own bodies are bought.
demo_squad's two men are ONE Meshy combat-engineer body (task 01a1d151) the same way: demo_a 1.84 m / -2 %, the leader
demo_b 1.74 m / +8 % (the lead's numbers, 12 Nov 2026), with the team's satchel charge on its `prop` bone and the
leader's cable spool on his spine (`_team_extras`).
yahalom_squad's two men are that SAME combat-engineer body (the lead's ruling of 15 Nov 2026: the approved fallback, after
the unit's own two Meshy previews failed the pose gate at 40 of 140 credits): yah_a 1.76 m / +6 %, the leader, and
yah_b 1.86 m / -2 %, with an assault pack on each back, the collapsed mine detector on the leader's, and the charge
on yah_b's own `yah_b_charge` bone (`yahalom_gear.py`, `_team_extras`).

A team is one row of `SOURCES`. Every constant below is the PILOT's, tuned on the Rifle Squad's bake; a constant that
has to move for another body goes in that team's `constants`, replaces the module's value for that team's build only
(`_team_constants`) and is printed. Nothing here assumes a figure prefix has no underscore, that the first figure is
`f1`, or that a team has no bone of its own beside its figures' (`prop`).
No mathutils.noise anywhere (Blender 5.2 reseeds it per process).
"""
import glob
import json
import math
import os
import struct
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(TOOLS)
sys.path.insert(0, TOOLS)
sys.path.insert(0, HERE)
import kit  # noqa: E402
import rig  # noqa: E402
from mesh_ownership import require_owner  # noqa: E402

OUT_DIR = os.path.join(REPO, "art", "meshes")
TEXTURE_PX = 2048
JPEG_QUALITY = 85

#: Anatomical side -> rig.py bone side. rig.py's `_L` bones sit at -Y (glTF +Z), the figure's anatomical RIGHT:
#: the firing side. Every literal below is keyed by ANATOMICAL side.
RIG_SIDE = {"R": "L", "L": "R"}

#: The source per team, and what was measured on it. Positions are metres in the normalised frame (feet on z = 0,
#: stature S, the figure facing +X, the ankles' mean xy at the origin): the SEEDS the measurement refines on the
#: vertex data (`_measure`), read off `_coord/inf-meshy-pilot/tools/probe_render.py`'s views and checked with its
#: markers. Everything else (crotch, legs, head, shoulders, gun axis, fists, elbows) is measured from the bytes.
SOURCES = {
    "inf_squad": dict(
        glob=os.path.join(REPO, "art", "meshy", "inf-squad-f1-*-01a197a3", "model.glb"),
        task=dict(preview="01a19787-765a-76f3-bdd4-0d668a3d1f23", refine="01a1979f-ddee-74c0-bd28-518e149fff14",
                  remesh="01a197a3-c729-7075-a09d-0b4f0949c88b"),
        stature=1.78,
        #: yaw about Z that turns the remesh to face +X: the hip/knee line's normal (-117 deg), which the chest's
        #: minor axis (-122), the feet (-93 / -158, splayed) and the face (-105) agree with to within 12 deg.
        yaw_deg=117.0,
        seeds=dict(fist={"R": (0.15, -0.05, 1.15), "L": (0.18, 0.31, 1.03)},
                   gun=dict(butt=(0.04, -0.17, 1.30), muzzle=(0.29, 0.40, 0.81)),
                   elbow={"R": (-0.12, -0.31, 1.12), "L": (-0.04, 0.33, 1.17)}),
        #: f0 / f2 as scalings of the one bought body (design 6, the 0-credit fallback): (z scale, xy scale).
        bodies={"f0": (1.84 / 1.78, 0.98), "f1": (1.0, 1.0), "f2": (1.72 / 1.78, 1.08)},
    ),
    # Infantry upgrade unit 1 (GH-826; the lead's approval of 12 Nov 2026): the Combat Engineers, one bought body.
    "demo_squad": dict(
        glob=os.path.join(REPO, "art", "meshy", "demo-squad-body-*-01a1d151", "model.glb"),
        task=dict(preview="01a1d14c-7e15-76f3-a5fd-974ddd514a3b", refine="01a1d14f-f163-70cd-ad35-63974b6f0f65",
                  remesh="01a1d151-ef1e-7367-8496-de718e0a7907"),
        #: the prompt's 1.79 m, to the top of the helmet as the pilot's 1.78 is (Meshy hands every figure back 1.897
        #: tall, so the height itself cannot be measured; what was measured at 1.79 is in the build log: crotch,
        #: knee, chin, shoulders)
        stature=1.79,
        #: yaw about Z that turns the remesh to face +X, measured as the pilot's: the hip/knee line's normal -74.1 deg,
        #: the pelvis's minor axis -85.0, the feet -104.5 / -64.8 (mean -84.7, splayed 20 either side), the face -74.7.
        #: Their mean is -79.6 and every one of the four is within 6 deg of it (the pilot took its hip/knee reading,
        #: with the others within 12). The chest's minor axis does not read on this body: the vest is round in plan
        #: (sd 0.087 x 0.111) and the carbine is held a hand's width in front of it.
        yaw_deg=80.0,
        seeds=dict(fist={"R": (0.19, -0.03, 1.245), "L": (0.30, 0.14, 1.235)},
                   gun=dict(butt=(0.06, -0.14, 1.37), muzzle=(0.50, 0.30, 1.27)),
                   elbow={"R": (-0.11, -0.29, 1.18), "L": (-0.05, 0.32, 1.13)},
                   #: the hip joint's height. The pilot's scan (the first 2 cm band in which the legs are two bodies
                   #: 7 cm apart) does not read this body: its trouser legs touch down to the fork at z 0.77, and the
                   #: one band it finds higher (0.913-0.933) is 45 sparse vertices, not a gap. 0.93 is the trochanter's
                   #: height, 0.52 of the stature, which gives a 0.42 thigh over a 0.42 shin.
                   crotch=0.93),
        #: the lead's two men (12 Nov): demo_a 1.84 m and 2 % leaner, the leader demo_b 1.74 m and 8 % rounder
        bodies={"demo_a": (1.84 / 1.79, 0.98), "demo_b": (1.74 / 1.79, 1.08)},
        #: What moves for THIS bake (CIE L*a*b*, read off the remesh's vertex texels; the pilot's value is printed
        #: beside each at build). Meshy painted this figure's gloves the dark brown the prompt asked for (L* 13-30,
        #: C* 8-17, hue 26-52) where the pilot's were a saturated orange-brown (C* 34-53), its uniform a lighter,
        #: stronger khaki (L* 37-58, C* 19-30), and its carbine, plate carrier and knee pads ONE dark blue-grey
        #: (L* 3-28, C* 3-12, hue -80) where the pilot's vest was a neutral black apart from a grey-blue gun.
        constants=dict(
            # the glove: low chroma, so the floor comes down; the face (C* 29-37, the same hue) is kept out by a ceiling
            GLOVE_C_MIN=6.5, GLOVE_C_MAX=20.0, GLOVE_HUE=(15.0, 62.0),
            BROWN_C_MIN=5.5, BROWN_C_MAX=20.0, BROWN_HUE=(15.0, 62.0),
            # ...and the skin class starts above the glove's chroma (the pilot's 12 took 40 % of this glove as skin)
            SKIN_C_MIN=20.0,
            # the uniform, and the helmet's cover with it (L* 38, C* 9, hue 90: a duller khaki). With the pilot's C* floor
            # of 12 the cover was khaki in patches only, and the olive re-tint left it blotched like a camouflage print
            # (and up to C* 40: the cover's sunlit facets are L* 54, C* 34)
            KHAKI_L=(20.0, 62.0), KHAKI_C=(6.0, 40.0),
            GUN_L=(2.0, 30.0), GUN_C_MAX=13.0,
            # the carrier's texels are blue-grey, not black: lighter and stronger than the pilot's (14, 8)
            VEST_L_MAX=32.0, VEST_C_MAX=14.0,
            # its shoulder straps go over the top of the shoulders, 1.47-1.50 against joints at 1.42
            VEST_TOP_ABOVE_SHOULDER_M=0.10,
            # the fists are held a hand's width in front of the chest: with the pilot's rule the cuffs' olive painted a
            # leaf-shaped patch on the carrier's front, behind both wrists, bare as soon as the carbine came up
            CUFF_TAKES_VEST=False,
            # no orange was bled up these sleeves (the gloves are brown), and this khaki's own hue starts at 67: an
            # "orange" that stops at 75 would re-tint half of every sleeve a second time, by a different rule
            ORANGE_HUE=(15.0, 64.0),
            # The carbine is held a hand's width IN FRONT of the vest, not sunk in it: read on the shell, the gun spans
            # 6 cm either side of the bore across it and the vest starts 14 cm toward the torso (6 cm at the butt, where
            # the gun is its bare buffer tube, 2.7 cm in radius). So the body side starts further out than on the pilot
            # (2.8 cm, a stock lying in the vest), there is no stock pocket in the vest to take, the optic and the
            # receiver reach 10 cm off the bore, and the magazine hangs clear of the body, both halves.
            GUN_BODY_SIDE_M=0.05, STOCK_POCKET_M=-1.0, GUN_NEAR_M=0.11, GUN_REAR_FRAC=0.32, GUN_REAR_NEAR_M=0.045,
            # (from 0.12 of the bore: the pistol grip's foot under the firing fist is the gun's too)
            MAG_E_FRAC=(0.12, 0.62), MAG_DEPTH_MAX_M=0.05,
            # The remesh left two thin triangles at the firing cuff, 60 and 101 mm long and 2.7 and 3.5 mm high: over
            # the cleaner's 2.5 mm at rest, under it as soon as the wrist turns (read in move and every aimed clip by
            # the N1 census, whose bar is 40 mm). The cleaner takes them at 4 mm.
            SLIVER_THIN_M=0.004,
            # ...and so are the forearms: both are held in the air in front of the chest, so the whole of each capsule is
            # sleeve. With the pilot's outer half only, the inner half of both sleeves (136 khaki vertices) lost its arm
            # weight to the chest zone and fell to the spine.
            FOREARM_INNER_M=-1.0,
            # a looser sleeve about a forearm bone whose elbow end was moved 5-6 cm (the real-size forearm): its cloth
            # lies 6-9 cm off the bone, past the pilot's 6.2 cm (66 khaki vertices fell to the spine)
            # (11.5 cm; its core, 0.45 of that, then holds the gloves' black wrist straps, 4.4-5 cm off the bone)
            ARM_CAPSULE_R={"upper": 0.075, "fore": 0.115},
            # NO shrink: Meshy sculpted this body's fists at real size. The pilot's were 0.157-0.183 m long and went to
            # x0.80 / x0.86; with those factors these read 0.098-0.111 m long on the hand gate (`mesh_hands.ts`, band
            # 0.115-0.16) and 0.059-0.066 across the palm: a child's fist on a man's forearm (13 Nov, stage C's first run of
            # the fused-hand rows). As sculpted they are 0.116-0.129 long.
            FIST_SCALE={"R": 1.0, "L": 1.0},
        ),
        #: The aimed butt pocket (`hold.ts` REST_CARRY_RIFLE_POCKET, the pilot's (0.03, 0.02, 0.05): forward of, above and
        #: in from the humeral head), stamped as `rl_hands.pocket`. This figure's face stands 0.193 above its shoulder
        #: joint and 0.132 above its neck joint, 1 cm ahead of it; the pilot's 0.150, 0.182 and 4 cm. With the pilot's
        #: pocket the cheek weld had to drop the eye 10.5 cm on a 13 cm lever that starts vertical: 73 deg of neck, the
        #: helmet's crown toward the target (rendered, 12 Nov). At 0.09 above the joint -- the tube's end on the top of
        #: the collarbone, the bore beside the jaw -- the weld asks the 37 deg it asks of the pilot.
        #: Round 2 (13 Nov, with the grafted stock; the Opus review: the head stood off the stock, the face's centroid 141 /
        #: 161 mm beside the bore against the Rifle Squad's 106-121, and the plate 8 / 21 mm off the shoulder): the butt 1 cm
        #: further in toward the neck, 0.06. Read on five trials (`_coord/infantry-upgrade/demo-squad/fitV2/tune*.log`):
        #: the face 129-130 / 148-149 mm beside the bore, the plate 2-4 mm from the shoulder. Further in (0.065-0.075) the
        #: stock goes into the neck (weapon samples inside the body 115 -> 370-690); higher (0.095) demo_b's cheek weld
        #: throws his head back.
        pocket=(0.03, 0.09, 0.06),
        #: The lead's ruling of 13 Nov: the fists stay real size, and the support hand's target goes up into the handguard
        #: as it rolls round it in the aim (`hold.ts`, `supportInset`). 20 mm: the rolled support palm within 8 mm of the
        #: gun goes from 9-18 % to 25-26 % (the floor is 20).
        support_inset=0.02,
        #: The lead's ruling of 13 Nov 2026 (GH-826, unit 1): Meshy sculpted this carbine with a BARE buffer tube (no
        #: stock: 0.625 m cap to muzzle, under the 0.72 floor). A collapsed stock is grafted onto the tube here, in code
        #: (`_graft_stock`): 0 credits, every fit already made on the Meshy bytes kept (the bore, the stations and the
        #: gun's classes are measured BEFORE the graft and do not see it). The sections are in the bore's own frame on the
        #: base body: (e along the bore from the Meshy butt, negative behind it; top and bottom about the tube's centre
        #: line; half width; corner cut), metres, front to rear. Measured on the remesh: the tube's rear cap is at e 0,
        #: its centre 4 mm under and 2 mm beside the bore, its radius 27 mm, the receiver's rear at e +0.16; the firing
        #: sleeve lies against the tube's underside from e +0.02 forward, so the stock's toe drops only BEHIND the cap;
        #: behind the cap the nearest body (the deltoid's front) is 67 mm off the extended bore as far back as e -0.18.
        #: A collapsed M4-class stock stands 3-5 cm behind its tube and its plate is about 12 cm high: +55 mm here.
        #: Round 2 (the Opus review of 13 Nov: "boxy"): a real collapsed stock's side profile -- a straight comb over the
        #: tube, the underside falling from the latch to the toe, an upright pad -- on a section that narrows under the tube
        #: (the tube's own width over it, 34 mm under it) with every corner cut: twelve points a ring, seven rings, 164
        #: triangles. A section is (e, top, bottom, half width at the tube, half width under it, corner cut).
        stock=dict(centre=(-0.004, -0.002),
                   sections=((0.098, 0.029, -0.029, 0.029, 0.027, 0.011),
                             (0.088, 0.034, -0.033, 0.031, 0.027, 0.011),
                             (0.050, 0.035, -0.038, 0.031, 0.020, 0.011),
                             (0.012, 0.035, -0.058, 0.031, 0.017, 0.010),
                             (-0.018, 0.035, -0.080, 0.029, 0.017, 0.009),
                             (-0.045, 0.033, -0.095, 0.026, 0.017, 0.008),
                             (-0.055, 0.027, -0.090, 0.021, 0.013, 0.007))),
        #: ...and the team's OWN gun-length band, a ratchet at the grafted length (the same ruling: "a real engineer's
        #: short carbine"; a Mk18-class carbine is 0.68-0.72 m collapsed). The base body's grafted carbine is 0.680 m;
        #: the import refuses this team outside 0.670-0.690. The global GUN_LEN_BAND stays for every other team, and
        #: `tools/src/mesh_gun_length.test.ts` reads each man's length off the shipped bytes.
        gun_len_band=(0.670, 0.690),
        #: Meshy also sculpted a sight unit on the receiver (e 0.225-0.385 from the Meshy butt, its top 52 mm over the rail)
        #: and a fixed front sight (e 0.49-0.545, 31 mm over the handguard). The kit's optics seat on the HIGHEST gun surface
        #: under them, so on this carbine the tier-1 red dot stood on the baked sight and the tier-2 scope and the laser
        #: rode 5 cm and 3 cm over the rail. The lead's ruling of 13 Nov: tier 0 is a clean flat-top. Both are DELETED
        #: (`_flatten_gun_top`: round 1 folded them to 15 % of their height, which read as crumpled foil): every gun vertex
        #: over the rail in a span goes down to it, the faces that leaves flat on the rail are removed, and a plain rail
        #: plate closes the top. (span e0, e1, the rail's height over the bore there), the base body's metres.
        #: Round 3 (the second Opus review, 13 Nov: "the rail plate's blades / fins"): no plate. The lowered vertices come in
        #: to the receiver's own width, the hole is filled along its outline, and a Picatinny rail bar stands on it
        #: (MIL-STD-1913: 21.2 mm wide; 4 mm of it shows over this receiver, its top edges chamfered 1.2 mm).
        flat_top=dict(spans=((0.225, 0.385, 0.036), (0.490, 0.545, 0.025)), half_w=0.05, plate=0.0015,
                      rail=dict(width=0.0212, height=0.004, chamfer=0.0012)),
        #: ...and one triangle of the carbine hung 10 cm under the receiver's rear, joined to nothing: deleted.
        weapon_scrap_tris=3,
        #: ...and the flat tab Meshy sculpted on the receiver's side, 25 mm under the rail, comes in to a boss on its wall.
        gun_side_clamp=((0.305, 0.338, 0.005, 0.022, 0.022), (0.338, 0.350, 0.005, 0.022, 0.036)),   # the receiver's wall, then the handguard's own width where the tab runs onto it
        #: The skirt faces that go to the weapon mesh with the gun are the VEST's only (the Opus review of 13 Nov, B3): a
        #: face with one gun vertex and its others on a sleeve, a cuff or a glove carried the sleeve's olive and the glove's
        #: brown onto the `weapon` mesh (17 faces, 74-82 cm2 a man), and stood by the firing fist as a pale blade in every
        #: aimed clip, where the hands are 8-9 cm from where they were sculpted. They stay on the uniform alone.
        gun_skirt_vest_only=True,
        #: A man's head does not widen with his girth: demo_b's face came out 0.183 m wide against 0.166 (x1.08). Above the
        #: chin the xy scale is 1 about the head's own centre, blended in over the neck.
        head_keeps_width=True,
        #: The same ruling, item 3: Meshy baked a dark patch with a round emblem on the left upper arm (and its pair, a
        #: dark-blue patch with a yellow chevron, on the right) against the prompt's "no insignia". Every texel of an
        #: upper arm that is not the sleeve's own khaki goes to the sleeve's olive (`RETINT["sleeve_patch"]`).
        sleeve_patch=True,
        #: ...and what was still left of the bake at tier 0 (the review, major 3): blue-slate triangles on the straps and the
        #: collar, coyote shards on the shoulder caps, the ghost of the right-arm patch. A last pass over the FINISHED atlas
        #: (`_sweep_bake_leftovers`): above the belt, off the gun, the gloves, the skin and the boots, a texel that is still
        #: the bake's blue-slate goes to the olive on the arms, the shoulders and the collar and to the carrier's coyote on
        #: the trunk; and a coyote texel on an arm or a shoulder cap goes to the olive.
        sweep_leftovers=True, sweep_navy=True,
        #: Round 4 (the lead's L5, 16 Nov): the yellow sawtooth at the baked vest's hem, seen from behind in `pinned`
        #: (`_sweep_hem`: a colour sweep, no geometry).
        sweep_hem=True,
    ),
}
# Infantry upgrade unit "Yahalom" (GH-826; the lead's approval of 15 Nov 2026, all 13 decisions, and his ruling of the same
# day after the Meshy stage's systematic stop at 40 of 140 credits): "the approved fallback (decision 2). `yahalom_squad`
# uses the `demo_squad` body at 0 further credits, scaled to `yah_a` 1.76 m (+6 % girth) and `yah_b` 1.86 m (-2 %). Its
# grafted 0.68 m carbine is accepted as this team's own gun band (a ratchet, under decision 10)."
# So the row IS demo_squad's -- the same remesh, the same seeds, the same constants, the same graft, flat top, clamp and
# sweeps, the same pocket and support inset (each a literal the lead ruled on for this body on 13 and 16 Nov), and the
# same band on the base body's grafted carbine, 0.670-0.690 -- with two things of its own: the scalings, and the gear.
SOURCES["yahalom_squad"] = dict(
    SOURCES["demo_squad"],
    #: the lead's two men (15 Nov, decision 3): yah_a 1.76 m and 6 % rounder, the leader; yah_b 1.86 m and 2 % leaner
    bodies={"yah_a": (1.76 / 1.79, 1.06), "yah_b": (1.86 / 1.79, 0.98)},
)

# The Mortar + Spike uplift, stage 0 (the lead's approval of 20 Nov 2026, plan section 5 and its Q6 (a)): the 60 mm Mortar
# Team are the Rifle Squad's ONE bought body (f1, remesh 01a197a3) in three measured scalings of their own, at 0 credits:
# the gunner mtr_crew0 1.75 m and 8 % heavier, the assistant gunner mtr_crew1 1.83 m and 2 % leaner, the ammunition bearer
# (the leader) mtr_no3 1.78 m with his shoulders 4 % broader -- the plan's numbers. So the row IS inf_squad's (the same
# remesh, seeds and constants: the fists, the glove, the retint), with:
#   bodies      the three scalings (z scale, xy scale);
#   shoulders   a figure's lateral warp of the trunk between the belt and the neck (`_shoulder_warp`): the bearer's
#               shoulders and chest 7 % broader (the lead's L1 ruling, 21 Nov 2026: "a 6-8 % shoulder/chest warp", so the
#               crew meets crew_builds' 3 % bar; the plan's 4 % read the loader and the bearer 2.8 % apart);
#   head_keeps_width  the lead's ruling for demo_squad (13 Nov): a head does not widen with a man's girth;
#   mortar      the team's props and its one atlas (`mortar_team_gear.py`): the raised Meshy mortar and its carried halves
#               (`mortar_team_part.py`), two rounds, the round bag; atlas 2048 x 2048, the body 2048 x 1536 in it.
SOURCES["mortar_team"] = dict(
    SOURCES["inf_squad"],
    bodies={"mtr_crew0": (1.75 / 1.78, 1.08), "mtr_crew1": (1.83 / 1.78, 0.98), "mtr_no3": (1.0, 1.0)},
    shoulders={"mtr_no3": 1.07},
    head_keeps_width=True,
    # (not `gun_skirt_vest_only`, the Combat Engineers' row: on this body the firing fist then keeps 22 exposed open edges
    # within 6 cm, against the 4 the importer allows -- the pilot's skirt closes its rim)
    mortar=dict(atlas_px=2048),
)

# The Spike Anti-Tank Team (GH-2955; the lead's rulings of 22 Dec 2026, docs/superpowers/plans/2026-12-22-at-team-kit-plan.md):
# two men on the Rifle Squad's ONE bought body (f1, remesh 01a197a3) at 0 Meshy credits -- the gunner at_fire 1.80 m and 6 %
# heavier, the observer and team leader at_spot 1.76 m and 2 % leaner. The Meshy `model.glb` of that body is on no machine
# (the plan's 3.1), so this row has NO `glob`: its source is the man SAVED in the Rifle Squad's own scene,
#   blend       `art/src/units/inf_squad.blend`, figure `f1` (the body at scale 1, already weighted, its fists shrunk, its
#               seams cut, its roles split and its bake retinted by this importer when the Rifle Squad was built);
# `_build_from_blend` cuts him out by his vertex groups and scales him with this importer's own `_figure_shell`,
# `_scale_joints` and `_bone_table`. The lead accepted the measured rebuild (98.887 % of drawn vertices within 2 mm of the
# Meshy path's surface, every joint within 0.05 mm: `from_blend_proof.py`); the 1.1 % it missed is held by three gates on
# the shipped bytes instead (`tools/src/at_team_refit.test.ts`).
#   head_keeps_width  a head does not widen with a man's girth (the lead, 13 Nov);
#   cut_armpits  each upper arm is parted from the ribs it was sculpted against, and both sides closed (`_cut_armpits`):
#               the saved man holds a carbine and his upper arms hardly leave his sides, so their weld to the ribs was left
#               a blend (`_cut_seams`); this team's arms hold a launcher and raise binoculars, and that weld stretched
#               into sheets (46-105 triangles a clip, edges to 0.5 m: round 1's review, 22 Dec);
#   gear        the team's props and its one atlas (`at_team_gear.py`): the code-built Spike, CLU and tripod on the gunner's
#               own bones, the observer's binoculars and strap; atlas 2048 x 2048, the body 2048 x 1536 in it.
SOURCES["at_team"] = dict(
    blend=os.path.join("art", "src", "units", "inf_squad.blend"), figure="f1",
    task=SOURCES["inf_squad"]["task"],
    stature=1.78,
    bodies={"at_fire": (1.80 / 1.78, 1.06), "at_spot": (1.76 / 1.78, 0.98)},
    head_keeps_width=True,
    gear=dict(atlas_px=2048),
    cut_armpits=True,
    # the four scraps about the saved man's carbine (9, 14, 17 and 22 triangles): loose in the air once it hangs
    drop_islands=30,
    # ...and the sleeve cloth Meshy fused to the carbine: ribbons off it once it hangs
    strip_gun_cloth=True,
    # ...and the needles of its fists, which the glasses' barrels do not hide
    drop_hand_spikes=True,
    # ...the cuffs on the observer alone: on the gunner the same cut takes a vertex of his right wrist's seam, which
    # the refit gate (c) counts (39 groups against its floor of 40), and nothing of his cuffs was seen standing out
    drop_hand_cuffs=("at_spot",),
)

#: A constant a team's row moved, as it was (the pilot's), while that team builds: `_team_constants` puts it back.
# GH-3164 (the plan of 22 Dec 2026, route B): the Recon Team is the pilot's body in the pilot's own three scalings, the
# men keyed by role. The 0.98-wide man is `rig.TEAM_FIGURES`'s first (the glove's texels are read off him).
SOURCES["recon_zikit"] = dict(
    SOURCES["inf_squad"],
    bodies={"zk_spot": (1.84 / 1.78, 0.98), "zk_rifle": (1.0, 1.0), "zk_radio": (1.72 / 1.78, 1.08)},
)

_MOVED_CONSTANTS = {}


def _team_constants(team_id):
    """The module's constants for `team_id`'s build: the pilot's, with the row's `constants` in their place. Restores
    whatever the previous team of this process moved, so `-- inf_squad demo_squad` builds each with its own."""
    g = globals()
    for k, v in _MOVED_CONSTANTS.items():
        g[k] = v
    _MOVED_CONSTANTS.clear()
    for k, v in SOURCES[team_id].get("constants", {}).items():
        if not k.isupper() or k not in g:
            raise SystemExit(f"{team_id}: constants names {k!r}, which is not a constant of this importer")
        _MOVED_CONSTANTS[k] = g[k]
        g[k] = v
        log(f"{team_id}: constant {k} = {v!r} (the pilot's {_MOVED_CONSTANTS[k]!r})")

#: Colour classes of the bake, CIE L*a*b* (the design's own instrument for the glove, spec 1.5).
GLOVE_C_MIN, GLOVE_HUE = 18.0, (20.0, 75.0)
BROWN_C_MIN, BROWN_HUE = 16.0, (15.0, 80.0)   # the glove in shadow is C* 34; the vest's brownish greys are under 12
GLOVE_C_MAX = BROWN_C_MAX = float("inf")      # no ceiling on the pilot's orange-brown; a team whose glove is a dull brown sets one
FIST_CORE_M = 0.05            # within this of the fist's centre is the fist, whatever the bake says
WRIST_FREE_M = 0.07           # the sleeve within this of a wrist is a smooth blend to the hand, never a cut seam
CAP_INSET_M = 0.015           # a gun's or a fist's collar goes this deep into its own side
CAP_INSET_BODY_M = 0.025      # the body's collar goes this deep into the vest
SMALL_ISLAND_VERTS = 80
BODY_ISLAND_VERTS = 1500      # an island this big is the body (a figure's shell is ~5,000 welded vertices)
ISLAND_FOLLOW_VERTS = 150     # an island smaller than this (not the gun, not a fist) moves as one piece with the body under it
#: The fists and forearms to real size (the review of 9 Nov, the lead's ruling the same day). Meshy sculpted the closed
#: fists 0.157-0.183 m long and the firing forearm 0.32-0.35 m (elbow to wrist): about 1.4x a gloved fist (~0.115-0.12,
#: ANSUR II hand length 0.19 closed to ~0.6) and past the 99th percentile forearm (radiale-stylion ~0.153 S, 0.27 at 1.78).
FIST_SCALE = {"R": 0.80, "L": 0.86}   # by anatomical side: each fist shrinks about the part of the gun it holds, so it stays
                              # closed on it. The SUPPORT fist (L) 0.86: at 0.80 it showed in 3 of 8 game-camera facings
                              # in idle (the lead's real-size bar is 4) and measured 0.134-0.146 long; at 0.86 it is
                              # 0.144-0.157, inside the 0.115-0.16 band
FIST_GRIP_REACH_M = 0.05      # the gun vertices within this of the fist's centre are what it holds (the scale's centre)
FOREARM_F = 0.153             # elbow to wrist as a fraction of stature: the elbow joint is placed there along the forearm
FOREARM_MOVE_MAX_M = 0.06     # ...and moves at most this far from where the sleeve's bend was measured
FIRING_FIST_OUT_M = 0.0       # (round 3 stood the firing fist 10 mm off the gun sideways; a wrapped fist cannot come off a grip that
                              # way: 21 mm stayed inside. Round 4 opens the wrap instead, `_open_fist_wrap`)
WRAP_REACH_M, WRAP_CLEAR_M = 0.03, 0.001   # a glove vertex inside the gun within this goes to its surface plus this
#: OFF (round 4, 9 Nov): opening the wrap moved 46-55 glove vertices up to 30 mm and left the instrument's reading where it
#: was (21.4 / 20.9 / 19.9 mm): Meshy's fist is SOLID round the grip (fused), so the grip runs through the fist's closed
#: volume whatever the fingers do. The fix is a channel carved through the fist for the grip; not done this round.
OPEN_FIST_WRAP = False
DEBRIS_GAP_M = 0.03           # a small island this far from everything at rest is Meshy's loose debris: deleted       # a separate shell piece smaller than this near the bore is the gun's (a loop, a buckle)
ISLAND_NEAR_BORE_M = 0.14     # ...within this of the bore: the stock's rear loop sat 0.10 off it and stayed at the chest in fire
GUN_L, GUN_C_MAX = (9.0, 28.0), 7.0
KHAKI_L, KHAKI_C, KHAKI_HUE = (26.0, 48.0), (12.0, 26.0), (60.0, 100.0)
SKIN_C_MIN, SKIN_L_MIN, SKIN_A_MIN = 12.0, 20.0, 5.0
BOOT_C_MIN, BOOT_Z_MAX, BOOT_TOP_M = 25.0, 0.27, 0.20

KNEE_F, ANKLE_M, BELT_ABOVE_CROTCH = 0.285, 0.09, 0.13
SHOULDER_Z, SHOULDER_IN = 1.42, 0.055
WRIST_BACK_M = 0.06           # the wrist crease sits this far behind the closed fist's centre (ANSUR: hand 0.19, fist ~0.11)
CUFF_BLEND_M = 0.06           # hand -> forearm blend behind the wrist plane (0.03 tore at the cuff when the support fist rolled round the handguard: review, 9 Nov, N1)
CUFF_HAND_MAX = 0.45          # the hand's weight at the wrist plane: the cuff stays forearm-dominant
GUN_NEAR_M = 0.075            # a gun-coloured vertex this close to the bore is the gun
GUN_REAR_FRAC, GUN_REAR_NEAR_M = 0.0, float("inf")   # behind this fraction of the bore the gun is a thinner thing (a bare
                              # buffer tube): within GUN_REAR_NEAR_M of the bore only. The pilot's: no such rear part
GUN_BODY_SIDE_M = 0.028       # across the bore toward the torso: past this a vertex is the vest the gun lies on
MAG_E_FRAC, MAG_DEPTH_MAX_M = (0.30, 0.60), 0.0   # the magazine: along the bore, and how far toward the torso it may reach
                              # (the pilot's lies against the vest: its outer half only)
STOCK_POCKET_M = 0.12         # the rear of the stock whose vest pocket goes with it
GUN_LEN_BAND = (0.72, 0.98)   # a Meshy carbine must be within 15 % of 0.85 m, or the import refuses
TORSO_HALF_W = 0.25           # the chest, its side pouches and the shoulder caps: inside it, off the arms' own sleeves, is torso
HIP_HALF_W = 0.36             # the hips and what hangs from the belt (holster, pouches), which an elbow rested on
HIP_KIT_ABOVE_CROTCH = 0.18   # ...up to the belt: the holster beside it kept forearm 0.15-0.33 from bone heat and tore in fire
ARM_CAPSULE_R = {"upper": 0.075, "fore": 0.062}   # an arm's own radius about its bone, sleeve included
ARM_LATERAL_M = 0.19          # outboard of this from the spine, an upper arm's capsule is all arm
FOREARM_INNER_M = -0.01       # a forearm's sleeve is its capsule no further than this toward the spine (the pilot's lies ON the
                              # belly: the outer half); a forearm held clear of the body is its whole capsule (-1.0)
MAX_INFLUENCES = 4            # glTF's limit, pruned here (deterministically) rather than by the exporter


def log(msg):
    print(f"[skinned] {msg}", flush=True)


# ---------------------------------------------------------------------------
# the bake, as colour classes
# ---------------------------------------------------------------------------

def _lab(rgb):
    x = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    X = (0.4124 * x[..., 0] + 0.3576 * x[..., 1] + 0.1805 * x[..., 2]) / 0.95047
    Y = 0.2126 * x[..., 0] + 0.7152 * x[..., 1] + 0.0722 * x[..., 2]
    Z = (0.0193 * x[..., 0] + 0.1192 * x[..., 1] + 0.9505 * x[..., 2]) / 1.08883
    f = lambda t: np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16 / 116)  # noqa: E731
    return np.stack([116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))], -1)


def _vertex_lab(ob, img):
    me = ob.data
    uv = np.zeros((len(me.vertices), 2))
    lv = np.empty(len(me.loops), np.int64); me.loops.foreach_get("vertex_index", lv)
    uvd = np.empty(len(me.loops) * 2); me.uv_layers.active.data.foreach_get("uv", uvd)
    uv[lv] = uvd.reshape(-1, 2)
    W, H = img.size
    px = np.empty(W * H * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(H, W, 4)
    ix = np.clip((uv[:, 0] * W).astype(int), 0, W - 1); iy = np.clip((uv[:, 1] * H).astype(int), 0, H - 1)
    return _lab(px[iy, ix, :3].astype(np.float64)), uv


def _classes(co, lab):
    L, a, b = lab[:, 0], lab[:, 1], lab[:, 2]
    C = np.hypot(a, b); hue = np.degrees(np.arctan2(b, a))
    z = co[:, 2]
    # the glove with its shadows: any brown, however dark, against the vest's neutral black (C* under 5)
    brown = (C > BROWN_C_MIN) & (C < BROWN_C_MAX) & (hue > BROWN_HUE[0]) & (hue < BROWN_HUE[1]) & (L > 6)
    return dict(
        L=L, C=C,
        glove=(C > GLOVE_C_MIN) & (C < GLOVE_C_MAX) & (hue > GLOVE_HUE[0]) & (hue < GLOVE_HUE[1]) & (L > 12),
        brown=brown,
        # never a brown: where a team's gun class and its dull-brown glove overlap in chroma, the hue parts them (on the
        # pilot the two cannot meet: its gun is C* under 7, its brown over 16)
        gun=(L > GUN_L[0]) & (L < GUN_L[1]) & (C < GUN_C_MAX) & ~brown,
        khaki=(L > KHAKI_L[0]) & (L < KHAKI_L[1]) & (C > KHAKI_C[0]) & (C < KHAKI_C[1]) & (hue > KHAKI_HUE[0]) & (hue < KHAKI_HUE[1]),
        skin=(C > SKIN_C_MIN) & (L > SKIN_L_MIN) & (a > SKIN_A_MIN),
        # the boot: its tan leather by colour up to the trouser's blouse, and EVERYTHING under the boot's top whatever
        # the bake says (the dark rubber sole is not tan; left on the shin it dipped under the ground when the ankle flexed)
        boot=((C > BOOT_C_MIN) & (z < BOOT_Z_MAX)) | (z < BOOT_TOP_M),
    )


# ---------------------------------------------------------------------------
# the figure's joints, measured on the normalised shell
# ---------------------------------------------------------------------------

#: A REVIEW build of a body whose gun reads outside GUN_LEN_BAND: `SKINNED_GUN_LEN_REVIEW=<team>` in the environment.
#: The band does not move and the import still refuses by default. The switch exists so a short or long gun can be
#: SHOWN to the lead on the figure, in motion, before he rules on it (re-roll the body, or accept it as a named item);
#: the file it writes says so (`extras.rl_skinned.gun_len_review`), and `pnpm validate:meshes` refuses a file that
#: carries that stamp, so a review build cannot ship.
GUN_LEN_REVIEW_ENV = "SKINNED_GUN_LEN_REVIEW"


def _stock_extension(row):
    """How far a row's grafted stock stands behind the Meshy butt, metres on the base body (0 with no graft)."""
    return -min(sec[0] for sec in row["stock"]["sections"]) if "stock" in row else 0.0


def _stock_mesh(g, row):
    """The grafted stock of `row` on the base body: (vertices (N, 3), triangles (T, 3)) in the normalised frame, from the
    measured bore `g` (butt, axis, up). Each section is a twelve-point ring: the tube's width over the tube, a narrower web
    under it, every corner cut; the sections are lofted front to rear and capped at both ends. Every triangle is wound
    outward (checked against the loft's own centre line, not assumed)."""
    b, ax, up = g["butt"], g["axis"], g["up"]; side = np.cross(ax, up)
    cu, cs = row["stock"]["centre"]
    rings, mids = [], []
    for e, top, bot, hw, hwb, ch in row["stock"]["sections"]:
        neck = max(min(-0.030, top - 2 * ch - 0.012), bot + ch + 0.004)     # where the section narrows, under the tube
        right = [(top, hw - ch), (top - ch, hw), (neck, hw), (max(neck - 0.006, bot + ch + 0.001), hwb), (bot + ch, hwb), (bot, hwb - ch)]
        pts = right + [(u_, -s_) for u_, s_ in reversed(right)]             # twelve points, down the right side and up the left
        rings.append([b + ax * e + up * (cu + u_) + side * (cs + s_) for u_, s_ in pts])
        mids.append(b + ax * e + up * (cu + (top + bot) / 2) + side * cs)
    n = len(rings[0]); R = len(rings)
    V = np.array(rings).reshape(-1, 3)
    tris, ref = [], []
    for r in range(R - 1):
        for k in range(n):
            a_, b_, c_, d_ = r * n + k, r * n + (k + 1) % n, (r + 1) * n + (k + 1) % n, (r + 1) * n + k
            tris += [(a_, b_, c_), (a_, c_, d_)]; ref += [(mids[r] + mids[r + 1]) / 2] * 2
    for r, inside in ((0, mids[1]), (R - 1, mids[R - 2])):
        for k in range(1, n - 1):
            tris.append((r * n, r * n + k, r * n + k + 1)); ref.append(inside)
    T = np.array(tris)
    nrm = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    out = V[T].mean(1) - np.array(ref)
    flip = (nrm * out).sum(1) < 0
    T[flip] = T[flip][:, [0, 2, 1]]
    return V, T


def _graft_stock(part, prefix, g0, row, uv_at, sz, sxy, dx, dy):
    """The row's stock, added to a figure's `weapon` mesh: scaled and placed as the figure's shell was, every vertex on
    the gun's own bone at weight 1 (the carbine is rigid, its stock with it), every uv on one texel of the tube it stands
    on (`uv_at`), flat-shaded. Returns the triangles added."""
    V, T = _stock_mesh(g0, row)
    V = V * np.array([sxy, sxy, sz]) + np.array([dx, dy, 0.0])
    me = part.data
    gi = part.vertex_groups[f"{prefix}_forearm_R"].index
    bm = bmesh.new(); bm.from_mesh(me)
    uvl = bm.loops.layers.uv.verify(); dl = bm.verts.layers.deform.verify()
    vs = []
    for p_ in V:
        v = bm.verts.new(p_.tolist()); v[dl][gi] = 1.0; vs.append(v)
    for t in T:
        f = bm.faces.new([vs[int(i)] for i in t]); f.smooth = False; f.material_index = 0
        for l in f.loops:
            l[uvl].uv = (float(uv_at[0]), float(uv_at[1]))
    bm.to_mesh(me); bm.free(); me.update()
    return len(T)


def _drop_weapon_scraps(part, max_tris, prefix):
    """A row's `weapon_scrap_tris`: an island of the weapon mesh (welded by position) of at most this many triangles is
    deleted. Round 3 (GH-826): one triangle of the Combat Engineers' carbine, 1.0 cm2, hung 10 cm under the receiver's
    rear, joined to nothing (a skirt face the seam cut left behind). Returns the triangles removed."""
    me = part.data
    bm = bmesh.new(); bm.from_mesh(me)
    key, par = {}, {}

    def find(x):
        while par[x] != x:
            par[x] = par[par[x]]; x = par[x]
        return x
    rep = {}
    for v in bm.verts:
        k = (round(v.co.x, 5), round(v.co.y, 5), round(v.co.z, 5))
        rep[v.index] = key.setdefault(k, v.index); par.setdefault(rep[v.index], rep[v.index])
    for f in bm.faces:
        r = [find(rep[v.index]) for v in f.verts]
        for q in r[1:]:
            par[find(q)] = find(r[0])
    comp = {}
    for f in bm.faces:
        comp.setdefault(find(rep[f.verts[0].index]), []).append(f)
    dead = [f for fs in comp.values() if len(fs) <= max_tris for f in fs]
    n = len(dead)
    if n:
        bmesh.ops.delete(bm, geom=dead, context="FACES")
        bm.to_mesh(me); me.update()
    bm.free()
    if n:
        log(f"{prefix}: {n} triangle(s) of the weapon mesh in islands of {max_tris} or fewer deleted (scraps joined to nothing)")
    return n


def _clamp_gun_sides(part, g0, row, prefix, sz, sxy, dx, dy):
    """A row's `gun_side_clamp` = ((e0, e1, u0, u1, half_w), ...): a weapon vertex in a window of the bore frame (e along the
    bore from the Meshy butt, u over it; the base body's metres) that stands further than `half_w` to either side of the bore
    is brought in to it. Round 3 (GH-826): Meshy sculpted a flat tab on the Combat Engineers' receiver, 8 mm thick and
    standing 40 mm out to one side 25 mm under the rail (57 mm off the centre line of a 35 mm receiver): from the rear and
    from above a fin. Brought in, it is a boss on the receiver's wall. Returns the vertices moved."""
    b, ax, up = g0["butt"], g0["axis"], g0["up"]; side = np.cross(ax, up)
    k = np.array([sxy, sxy, sz]); shift = np.array([dx, dy, 0.0])
    me = part.data
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    base = (co - shift) / k
    r = base - b; e = r @ ax; u = r @ up; s_ = r @ side
    moved = 0
    for e0, e1, u0, u1, hw in row["gun_side_clamp"]:
        m = (e >= e0) & (e <= e1) & (u >= u0) & (u <= u1) & (np.abs(s_) > hw)
        if not m.any():
            raise SystemExit(f"{prefix}: no gun vertex beyond {1000 * hw:.0f} mm of the bore in the window e {e0}-{e1}, u {u0}-{u1}: the tab is not where the row says")
        log(f"{prefix}: {int(m.sum())} gun vertices of a side tab (e {e[m].min():.3f}-{e[m].max():.3f}, u {u[m].min():.3f}-{u[m].max():.3f}, "
            f"{1000 * np.abs(s_[m]).max():.1f} mm off the bore) brought in to {1000 * hw:.0f} mm")
        base[m] += np.outer(np.clip(s_[m], -hw, hw) - s_[m], side)
        moved += int(m.sum())
    me.vertices.foreach_set("co", (base * k + shift).reshape(-1)); me.update()
    # what the clamp leaves (round 4): the widest point per 10 mm station from the first window to 5 cm ahead of the last,
    # between the windows' own heights over the bore and as far under it (the receiver and the handguard, not the grip or
    # the magazine). Read here, in the bore frame the windows are written in, so a spur is named in the row's own numbers.
    r = base - b; e = r @ ax; u = r @ up; s_ = r @ side
    e_lo = min(w[0] for w in row["gun_side_clamp"]); e_hi = max(w[1] for w in row["gun_side_clamp"]) + 0.05
    u_hi = max(w[3] for w in row["gun_side_clamp"])
    st = []
    for e0 in np.arange(e_lo, e_hi, 0.01):
        m = (e >= e0) & (e < e0 + 0.01) & (np.abs(u) <= u_hi)
        if m.any():
            j = int(np.argmax(np.abs(s_[m])))
            st.append(f"e {e0:.3f}: {1000 * abs(s_[m][j]):.1f} mm at u {1000 * u[m][j]:+.1f}")
    log(f"{prefix}: after the side clamp, the gun's widest point off the bore per station (base metres): " + "; ".join(st))
    return moved


def _flatten_gun_top(part, g0, row, uv_at, prefix, sz, sxy, dx, dy):
    """A row's `flat_top`: the sights sculpted on the gun's rail are removed. Every weapon vertex over the rail in a span
    goes down to the rail; a face whose three vertices all went down lies flat on it (the sight's own top and sides,
    folded) and is deleted; the faces that joined the sight to the receiver stay, now ending at the rail.

    Round 2 closed the top with a plain plate `plate` metres over the rail, as long and as wide as the sight's footprint
    (two triangles): 44 mm wide on a 35 mm receiver and standing proud of it with no thickness, it read from the front,
    the rear and every quarter as a blade, and the lowered vertices that had been the sight's wings stayed as wide as
    they were, fins at the rail's height (the second Opus review, 13 Nov). With a row's `flat_top["rail"]` (round 3):

      * a lowered vertex is brought in to the RECEIVER's own width at the rail (the 5th-95th percentile of the gun's
        vertices in the span within 12 mm under the rail that did not move), so nothing overhangs it;
      * the hole the deleted faces leave is filled along its own outline, at the rail's height (the receiver's flat top);
      * and a Picatinny rail stands on it: `width` wide (MIL-STD-1913: 21.2 mm), `height` high, its top edges chamfered
        by `chamfer`, closed at both ends, centred on the receiver. A solid bar, no thin plate.

    Read in the base body's bore frame (the part is the figure's: scaled and at its slot).
    Returns (vertices lowered, faces deleted, triangles added)."""
    ft = row["flat_top"]; rl = ft.get("rail")
    b, ax, up = g0["butt"], g0["axis"], g0["up"]; side = np.cross(ax, up)
    k = np.array([sxy, sxy, sz]); shift = np.array([dx, dy, 0.0])
    me = part.data
    gi = part.vertex_groups[f"{prefix}_forearm_R"].index
    bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
    uvl = bm.loops.layers.uv.verify(); dl = bm.verts.layers.deform.verify()
    co = np.array([v.co[:] for v in bm.verts])
    base = (co - shift) / k
    r = base - b; e = r @ ax; u = r @ up; s_ = r @ side
    lowered = np.zeros(len(co), bool)
    plates = []
    over = [(e >= e0) & (e <= e1) & (np.abs(s_) < ft["half_w"]) & (u > rail) for e0, e1, rail in ft["spans"]]
    any_over = np.any(over, 0)
    for (e0, e1, rail), m in zip(ft["spans"], over):
        if not m.any():
            raise SystemExit(f"{prefix}: no gun vertex over the rail in the span e {e0}-{e1}: the sight is not where the row says")
        s0, s1 = float(s_[m].min()), float(s_[m].max())
        if rl:
            wall = (e >= e0) & (e <= e1) & (np.abs(s_) < ft["half_w"]) & (u <= rail) & (u > rail - 0.012) & ~any_over
            if wall.sum() < 8:
                raise SystemExit(f"{prefix}: {int(wall.sum())} receiver vertices under the rail in the span e {e0}-{e1}: its width is not measured")
            s0, s1 = (float(x) for x in np.percentile(s_[wall], [5, 95]))
            base[m] += np.outer(np.clip(s_[m], s0, s1) - s_[m], side)
        plates.append((float(e[m].min()), float(e[m].max()), s0, s1, rail))
        base[m] -= np.outer(u[m] - rail, up)
        lowered |= m
    new = base * k + shift
    for v in bm.verts:
        if lowered[v.index]:
            v.co = new[v.index].tolist()
    dead = [f for f in bm.faces if all(lowered[v.index] for v in f.verts)]
    n_dead = len(dead)
    bmesh.ops.delete(bm, geom=dead, context="FACES")
    n_before = len(bm.faces)
    upv = Vector(up.tolist())

    def paint(f):
        f.smooth = False; f.normal_update()
        for l in f.loops:
            l[uvl].uv = (float(uv_at[0]), float(uv_at[1]))

    def face(pts, want):
        """A triangle on the gun's bone at the stock texel, wound to face `want` (a base-frame direction)."""
        vs = []
        for p_ in pts:
            v = bm.verts.new((np.asarray(p_) * k + shift).tolist()); v[dl][gi] = 1.0; vs.append(v)
        f = bm.faces.new(vs); f.normal_update()
        if f.normal.dot(Vector(np.asarray(want).tolist())) < 0:
            f.normal_flip()
        paint(f)
    if rl:
        # the receiver's flat top: the hole's own outline, filled
        low_ids = {v.index for v in bm.verts if v.index < len(lowered) and lowered[v.index]}
        rim = [ed for ed in bm.edges if len(ed.link_faces) == 1 and ed.verts[0].index in low_ids and ed.verts[1].index in low_ids]
        if rim:
            res = bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=rim, normal=upv)
            for f in [g_ for g_ in res["geom"] if isinstance(g_, bmesh.types.BMFace)]:
                f.normal_update()
                if f.normal.dot(upv) < 0:
                    f.normal_flip()
                paint(f)
        # degenerate leavings of the pull-in (a face whose vertices now share a line)
        thin = [f for f in bm.faces if f.calc_area() < 1e-10]
        if thin:
            bmesh.ops.delete(bm, geom=thin, context="FACES")
        for e0, e1, s0, s1, rail in plates:
            w = min(rl["width"], (s1 - s0) - 0.004); h = rl["height"]; c_ = rl["chamfer"]; sc = 0.5 * (s0 + s1)
            if w < 0.012:
                raise SystemExit(f"{prefix}: the receiver is {1000 * (s1 - s0):.1f} mm wide at the rail in the span e {e0:.3f}-{e1:.3f}: no room for a rail")
            prof = [(-w / 2, -0.0005), (-w / 2, h - c_), (-w / 2 + c_, h), (w / 2 - c_, h), (w / 2, h - c_), (w / 2, -0.0005)]   # (s, u over the rail)
            P = lambda ee, q: b + ax * ee + side * (sc + q[0]) + up * (rail + q[1])  # noqa: E731
            for i in range(len(prof) - 1):
                q0, q1 = prof[i], prof[i + 1]
                nrm = side * (q1[1] - q0[1]) * -1.0 + up * (q1[0] - q0[0])       # outward of the profile's walk (left wall, top, right wall)
                face([P(e0, q0), P(e1, q0), P(e1, q1)], nrm); face([P(e0, q0), P(e1, q1), P(e0, q1)], nrm)
            for ee, nrm in ((e0, -ax), (e1, ax)):
                for i in range(1, len(prof) - 1):
                    face([P(ee, prof[0]), P(ee, prof[i]), P(ee, prof[i + 1])], nrm)
    else:
        for e0, e1, s0, s1, rail in plates:
            quad = [b + ax * ee + up * (rail + ft["plate"]) + side * ss for ee, ss in ((e0, s0), (e1, s0), (e1, s1), (e0, s1))]
            for tri in ((0, 1, 2), (0, 2, 3)):
                face([quad[i] for i in tri], up)
    n_added = len(bm.faces) - n_before
    bm.to_mesh(me); bm.free(); me.update()
    return int(lowered.sum()), n_dead, n_added


def _stock_texel(co, cls, lab, uv, g, row):
    """The uv the grafted stock is painted with: the RECEIVER vertex whose baked colour is nearest the receiver's own
    median (round 2: the tube's own tone, L* 21, read lighter than the gun beside it under the sun; the receiver is
    L* 16). One texel, so it is one flat tone and no bake detail is stretched over it."""
    b, ax, up = g["butt"], g["axis"], g["up"]; side = np.cross(ax, up); cu, cs = row["stock"]["centre"]
    r = co - b; e = r @ ax; rad = np.hypot(r @ up - cu, r @ side - cs)
    tube = cls["gun"] & (e > 0.165) & (e < 0.235) & (rad < 0.045)
    if tube.sum() < 20:
        raise SystemExit(f"the receiver reads {int(tube.sum())} vertices: no texel to paint the stock with")
    med = np.median(lab[tube], 0)
    idx = np.nonzero(tube)[0]
    i = idx[int(np.argmin(np.linalg.norm(lab[idx] - med, axis=1)))]
    return uv[i].copy(), lab[i].copy(), med


def _measure(co, cls, S, seeds, team_id=None):
    z = co[:, 2]
    J = {"S": S, "sxy": 1.0, "sz": 1.0}
    near = lambda p, r, m: (np.linalg.norm(co - np.asarray(p), axis=1) < r) & m  # noqa: E731
    # crotch: the first 2 cm band, scanning down from 0.58 S, in which the legs are two bodies
    crotch = 0.47 * S
    for lo in np.arange(0.58, 0.36, -0.01):
        m = (z > lo * S) & (z < lo * S + 0.02); ys = co[m, 1]; pos, neg = ys[ys > 0], ys[ys < 0]
        if len(pos) and len(neg) and pos.min() - neg.max() > 0.04 * S:
            crotch = float(lo * S + 0.02); break
    if "crotch" in seeds:
        # a body the scan cannot read (its legs touch below the hips): the row's own hip height, with the scan's printed
        log(f"  hip height {seeds['crotch']:.3f} from the row (the leg-gap scan read {crotch:.3f})")
        crotch = float(seeds["crotch"])
    J["crotch"], J["belt"], J["knee"], J["ankle"] = crotch, crotch + BELT_ABOVE_CROTCH, KNEE_F * S, ANKLE_M
    m = (z > J["knee"] - 0.05) & (z < J["knee"] + 0.05); P = co[m]
    J["leg"] = {"R": P[P[:, 1] < 0, :2].mean(0), "L": P[P[:, 1] > 0, :2].mean(0)}
    m = (z > 0.06) & (z < 0.12); P = co[m]
    J["ankle_xy"] = {"R": P[P[:, 1] < 0, :2].mean(0), "L": P[P[:, 1] > 0, :2].mean(0)}
    hm = (z > 1.50 / 1.78 * S) & (z < 1.70 / 1.78 * S); J["head_xy"] = co[hm, :2].mean(0)
    skin = cls["skin"] & (z > 1.40 / 1.78 * S) & (z < 1.70 / 1.78 * S) & (co[:, 0] > J["head_xy"][0]) & ~cls["glove"]
    J["chin"] = float(np.percentile(z[skin], 4)); J["neck"] = J["chin"] - 0.06
    J["rim"] = float(np.percentile(z[skin], 98))      # the top of the face's skin: the helmet's front rim
    # fists: the glove-coloured blob about each seed
    J["fist"] = {}
    for side, seed in seeds["fist"].items():
        p = np.asarray(seed, float)
        for _ in range(4):
            m = near(p, 0.09, cls["glove"]); p = co[m].mean(0)
        J["fist"][side] = p
    # the gun: gun-coloured vertices along the seeded bore, PCA, iterated
    b = np.asarray(seeds["gun"]["butt"], float); mz = np.asarray(seeds["gun"]["muzzle"], float)
    for _ in range(6):
        ax = (mz - b) / np.linalg.norm(mz - b); e = (co - b) @ ax
        rr = np.linalg.norm(co - b - np.outer(e, ax), axis=1)
        m = cls["gun"] & (rr < 0.06) & (e > -0.08) & (e < np.linalg.norm(mz - b) + 0.08)
        P = co[m]; c = P.mean(0); w, v = np.linalg.eigh(np.cov((P - c).T)); a2 = v[:, 2]
        a2 = a2 if a2 @ ax > 0 else -a2
        e2 = (P - c) @ a2; b = c + a2 * e2.min(); mz = c + a2 * e2.max()
    length = float(np.linalg.norm(mz - b))
    # the length that ships: the Meshy gun, plus the stock grafted behind its butt for a team whose row has one. A team
    # with a band of its own (a lead's ruling, in its row) is held to that; every other team to GUN_LEN_BAND.
    row = SOURCES.get(team_id, {})
    graft = _stock_extension(row)
    band = row.get("gun_len_band", GUN_LEN_BAND)
    if not (band[0] <= length + graft <= band[1]):
        what = f"the Meshy gun measures {length:.3f} m" + (f" and {length + graft:.3f} m with its grafted stock" if graft else "")
        if team_id is None or os.environ.get(GUN_LEN_REVIEW_ENV) != team_id:
            raise SystemExit(f"{what}, outside {band}" + (" (0.85 m +-15 %)" if band is GUN_LEN_BAND else f" ({team_id}'s own band)") + ": refused")
        log(f"{team_id}: REVIEW BUILD -- {what}, outside {band}; built only because "
            f"{GUN_LEN_REVIEW_ENV}={team_id} is set, stamped rl_skinned.gun_len_review, and refused by validate:meshes")
        J["gun_len_review"] = dict(length=round(length + graft, 4), band=list(band))
    up = np.array([0.0, 0.0, 1.0]); up = up - a2 * (up @ a2); up /= np.linalg.norm(up)
    J["gun"] = dict(butt=b, muzzle=mz, axis=a2, up=up, length=length, centre=(b + mz) / 2, n=int(m.sum()))
    # shoulders: the shoulder band's outer surface, SHOULDER_IN inside it, at the deltoid's own x
    J["shoulder"] = {}
    for side, sgn in (("R", -1), ("L", 1)):
        m = (z > SHOULDER_Z - 0.02) & (z < SHOULDER_Z + 0.02) & (sgn * co[:, 1] > 0); P = co[m]; w = (sgn * P[:, 1]).max()
        outer = P[sgn * P[:, 1] > w - 0.10]
        J["shoulder"][side] = np.array((outer[:, 0].mean(), sgn * (w - SHOULDER_IN), SHOULDER_Z))
    # elbows: the sleeve's farthest point from the shoulder-to-fist chord near the seed, pulled 4.5 cm in
    J["elbow"] = {}
    for side, seed in seeds["elbow"].items():
        sD, fD = J["shoulder"][side], J["fist"][side]
        m = near(seed, 0.10, cls["khaki"]); P = co[m]
        d = fD - sD; d /= np.linalg.norm(d); t = (P - sD) @ d; dist = np.linalg.norm(P - sD - np.outer(t, d), axis=1)
        tip = P[dist >= np.percentile(dist, 85)].mean(0)
        chord = sD + d * ((tip - sD) @ d); inward = (chord - tip) / np.linalg.norm(chord - tip)
        J["elbow"][side] = tip + inward * 0.045
    J["wrist"] = {}
    for side in ("R", "L"):
        d = J["fist"][side] - J["elbow"][side]; d /= np.linalg.norm(d)
        J["wrist"][side] = J["fist"][side] - d * WRIST_BACK_M
    return J


def _real_size_hands(co, cls, J):
    """The fists to real size, the JOINTS half: each fist's new centre and wrist (FIST_SCALE about the part of the gun it
    holds), each elbow placed FOREARM_F x S from its wrist, and the scale's pivot kept as J["fist_pivot"]. The geometry is
    scaled later, per figure, by each vertex's own HAND-bone weight (`_shrink_fists`): a colour mask left glove vertices
    outside it at full size, and the faces between them tore into slivers once the fist rolled (review, 9 Nov, N1)."""
    J["fist_pivot"] = {}
    for side in ("R", "L"):
        fist, wr = J["fist"][side], J["wrist"][side]
        d = (fist - wr) / np.linalg.norm(fist - wr)
        dist = np.linalg.norm(co - fist, axis=1)
        gm = cls["gun"] & (dist < FIST_GRIP_REACH_M)
        G = co[gm].mean(0) if gm.sum() >= 8 else fist.copy()
        J["fist_pivot"][side] = G
        J["fist"][side] = G + (fist - G) * FIST_SCALE[side]
        J["wrist"][side] = J["fist"][side] - d * WRIST_BACK_M * FIST_SCALE[side]
        e0 = J["elbow"][side]; u = (e0 - J["wrist"][side]) / np.linalg.norm(e0 - J["wrist"][side])
        e1 = J["wrist"][side] + u * FOREARM_F * J["S"]
        mv = e1 - e0
        if np.linalg.norm(mv) > FOREARM_MOVE_MAX_M:
            e1 = e0 + mv / np.linalg.norm(mv) * FOREARM_MOVE_MAX_M
        J["elbow"][side] = e1
        log(f"  real-size hands {side}: pivot {np.round(G, 3)}; elbow moved {np.linalg.norm(e1 - e0) * 100:.1f} cm, "
            f"forearm {np.linalg.norm(e0 - wr):.3f} -> {np.linalg.norm(e1 - J['wrist'][side]):.3f} m")


def _open_fist_wrap(ob, prefix, out, w, gun):
    """The firing fist's wrap, opened where the gun is inside it (review, 9 Nov: the gun 20.3-21.3 mm inside the fist, the
    grip faces Meshy fused to it): every glove vertex the hand owns (weight >= 0.5) that lies INSIDE the gun's surface,
    within WRAP_REACH_M of it, moves out to that surface plus WRAP_CLEAR_M along its normal. The gun is not moved."""
    from mathutils.bvhtree import BVHTree
    polys = np.array([p.vertices[:] for p in ob.data.polygons if len(p.vertices) == 3 or True], dtype=object)
    gf = [tuple(p) for p in polys if all(gun[i] for i in p)]
    if not gf:
        return out
    bvh = BVHTree.FromPolygons([Vector(v) for v in out], gf)
    moved, deepest = 0, 0.0
    for i in np.nonzero((w >= 0.5) & ~gun)[0]:
        v = Vector(out[i])
        loc, nor, _idx, dist = bvh.find_nearest(v, WRAP_REACH_M)
        if loc is None or (v - loc).dot(nor) >= 0.0:
            continue
        out[i] = np.array(loc + nor * WRAP_CLEAR_M)
        moved += 1; deepest = max(deepest, dist)
    log(f"{prefix}: firing fist's wrap opened: {moved} glove vertices out of the gun (deepest {deepest * 1000:.1f} mm)")
    return out


def _shrink_fists(ob, prefix, J, W, names, roles, co):
    """The fists to real size, the GEOMETRY half: every vertex moves toward its side's pivot by (1 - FIST_SCALE) x its
    weight on that hand bone, so the rigid fist scales by FIST_SCALE and the cuff's blend scales in proportion: no
    vertex of a glove is left at full size beside a scaled neighbour. The firing fist then stands FIRING_FIST_OUT_M off the
    gun's rigid surface it holds (along the gun-to-fist direction): the sculpted grip faces kept on the hand had the
    gun 16.7-21.4 mm inside the fist (review, 9 Nov). Returns the new coordinates (written to the mesh)."""
    gi = {n: i for i, n in enumerate(names)}
    out = co.copy()
    gun = roles["gun"]
    for side in ("R", "L"):
        col = gi.get(f"{prefix}_hand_{RIG_SIDE[side]}")
        if col is None:
            continue
        w = W[:, col]
        G = J["fist_pivot"][side]
        k = 1.0 - (1.0 - FIST_SCALE[side]) * w
        out = out + 0.0
        out[w > 0] = G + (out[w > 0] - G) * k[w > 0, None]
        if side == "R" and OPEN_FIST_WRAP:
            out = _open_fist_wrap(ob, prefix, out, w, gun)
        if side == "R" and FIRING_FIST_OUT_M > 0:
            fist = J["fist"][side]
            near = gun & (np.linalg.norm(co - fist, axis=1) < 0.08)
            if near.sum() >= 8:
                n_ = fist - co[near].mean(0); n_ /= np.linalg.norm(n_)
                out[w > 0] += np.outer(w[w > 0], n_ * FIRING_FIST_OUT_M)
                log(f"{prefix}: firing fist stood {FIRING_FIST_OUT_M * 1000:.0f} mm off the gun ({int(near.sum())} gun vertices it holds)")
        log(f"{prefix}: fist {side} scaled x{FIST_SCALE[side]} by hand weight ({int((w > 0.999).sum())} rigid + {int(((w > 0) & (w < 0.999)).sum())} blended vertices)")
    ob.data.vertices.foreach_set("co", out.reshape(-1)); ob.data.update()
    return out


def _shoulder_warp(J, k):
    """A figure's broader shoulders (a row's `shoulders`): every point between the belt and the chin moves out from the
    body's centre line in y by up to `k`, blended in from the belt to the chest and out just over the chin, so the head,
    the hips and the legs do not move. One function for the vertices (`_figure_shell`) and the joints
    (`_scale_joints`), on the figure's own SCALED frame (before its slot), so the bones stay where the skin is."""
    cy = float((J["leg"]["R"][1] + J["leg"]["L"][1]) / 2)
    # full from the chest up through the shoulder caps (the joints stand at 1.42 of 1.78, over the measured neck, 1.39), out
    # over the chin: the first cut faded from the neck (1.35) and left the shoulder caps partly unwidened
    z_belt, z_chest = float(J["belt"]), float(J["belt"] + 0.6 * (J["neck"] - J["belt"]))
    z_n0, z_n1 = float(J["chin"] - 0.02), float(J["chin"] + 0.04)

    def ss(x):
        x = np.clip(x, 0.0, 1.0)
        return x * x * (3 - 2 * x)

    def warp(P):
        P = np.array(P, float)
        z = P[..., 2]
        w = ss((z - z_belt) / (z_chest - z_belt)) * (1.0 - ss((z - z_n0) / (z_n1 - z_n0)))
        P[..., 1] = cy + (P[..., 1] - cy) * (1.0 + (k - 1.0) * w)
        return P
    return warp


def _scale_joints(J, sz, sxy, warp=None):
    """The joints of a figure scaled (xy about the origin, z about the ground), then a row's warp (`_shoulder_warp`)."""
    def s(p):
        p = np.asarray(p, float)
        if p.shape[-1] == 3:
            q = p * np.array([sxy, sxy, sz])
            return warp(q) if warp is not None else q
        return p * sxy
    out = dict(J, sxy=sxy, sz=sz)
    for k in ("S", "crotch", "belt", "knee", "ankle", "chin", "neck", "rim"):
        out[k] = J[k] * sz
    out["head_xy"] = s(J["head_xy"])
    for k in ("leg", "ankle_xy", "fist", "shoulder", "elbow", "wrist") + (("fist_pivot",) if "fist_pivot" in J else ()):
        out[k] = {side: s(v) for side, v in J[k].items()}
    g = J["gun"]
    out["gun"] = dict(butt=s(g["butt"]), muzzle=s(g["muzzle"]))
    ax = out["gun"]["muzzle"] - out["gun"]["butt"]; L = float(np.linalg.norm(ax)); ax /= L
    up = np.array([0.0, 0.0, 1.0]); up = up - ax * (up @ ax); up /= np.linalg.norm(up)
    out["gun"].update(axis=ax, up=up, length=L, centre=(out["gun"]["butt"] + out["gun"]["muzzle"]) / 2)
    return out


# ---------------------------------------------------------------------------
# the bone table (rig.py's names and parents, this figure's joints)
# ---------------------------------------------------------------------------

def _bone_table(prefix, J, dx, dy):
    hx, hy = J["head_xy"]
    px, py = (J["leg"]["R"] + J["leg"]["L"]) / 2
    z_sh = max(J["shoulder"][s][2] for s in ("R", "L"))
    table = [
        ("root", None, (0.0, 0.0, 0.0), (0.0, 0.0, 0.15)),
        ("pelvis", "root", (px, py, J["crotch"] - 0.05), (px, py, J["belt"])),
        # vertical, as rig.py's: the mocap retarget adds the capture's lean to the rest, and a spine resting 10 deg
        # forward (pelvis to head) put `fire` at 55 deg where the shipped rig leans 44, with the eye under the bore
        ("spine", "pelvis", (px, py, J["belt"]), (px, py, z_sh - 0.02)),
        ("neck", "spine", (hx, hy, J["neck"]), (hx, hy, J["chin"])),
        ("head", "neck", (hx, hy, J["chin"]), (hx, hy, J["S"])),
    ]
    for side in ("R", "L"):
        r = RIG_SIDE[side]
        table.append((f"upperarm_{r}", "spine", tuple(J["shoulder"][side]), tuple(J["elbow"][side])))
        table.append((f"forearm_{r}", f"upperarm_{r}", tuple(J["elbow"][side]), tuple(J["wrist"][side])))
        # the hand bone: wrist -> toward the fist's centre, 0.08 long (hands-pass convention: y distal)
        d = J["fist"][side] - J["wrist"][side]; d = d / np.linalg.norm(d)
        table.append((f"hand_{r}", f"forearm_{r}", tuple(J["wrist"][side]), tuple(J["wrist"][side] + d * 0.08)))
        lx, ly = J["leg"][side]; ax_, ay_ = J["ankle_xy"][side]
        table.append((f"thigh_{r}", "pelvis", (lx, ly, J["crotch"]), (lx, ly, J["knee"])))
        table.append((f"shin_{r}", f"thigh_{r}", (lx, ly, J["knee"]), (ax_, ay_, J["ankle"])))
    out = rig._translate(table, dx, dy, prefix)
    for side in ("R", "L"):
        r = RIG_SIDE[side]; lx, ly = J["leg"][side]
        out.append((f"{prefix}_hip_{r}", f"{prefix}_pelvis", (lx + dx, ly + dy, J["crotch"]),
                    (lx + dx, ly + dy, J["crotch"] - 0.15 * (J["crotch"] - J["knee"]))))
    out.append(rig._death_root_bone(prefix, dx, dy))
    return out


# ---------------------------------------------------------------------------
# the shell: load, normalise, weight, split by role
# ---------------------------------------------------------------------------

def _load(team_id):
    cfg = SOURCES[team_id]
    paths = sorted(glob.glob(cfg["glob"]))
    if not paths:
        raise SystemExit(f"{team_id}: no remesh at {cfg['glob']} (gitignored; restore it from the art backup)")
    bpy.ops.import_scene.gltf(filepath=paths[0])
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if len(meshes) != 1:
        raise SystemExit(f"{team_id}: expected one mesh, found {[o.name for o in meshes]}")
    ob = meshes[0]
    bpy.ops.object.select_all(action="DESELECT"); ob.select_set(True); bpy.context.view_layer.objects.active = ob
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for other in list(bpy.data.objects):
        if other is not ob:
            bpy.data.objects.remove(other, do_unlink=True)
    # the bake: one material, its base colour image kept and named `base_color`; the other maps dropped
    mats = [m for m in ob.data.materials if m is not None]
    mat = mats[0]; tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    link = next(l for l in tree.links if l.to_node == bsdf and l.to_socket.name == "Base Color")
    base = link.from_node.image
    for node in list(tree.nodes):
        if node.type == "TEX_IMAGE" and node.image is not base:
            tree.nodes.remove(node)
    for img in list(bpy.data.images):
        if img is not base and img.users == 0:
            bpy.data.images.remove(img)
    base.name = "base_color"
    bsdf.inputs["Roughness"].default_value = 0.85; bsdf.inputs["Metallic"].default_value = 0.0
    me = ob.data
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    zmin = co[:, 2].min(); k = cfg["stature"] / (co[:, 2].max() - zmin)
    M = Matrix.Rotation(math.radians(cfg["yaw_deg"]), 4, "Z") @ Matrix.Scale(k, 4) @ Matrix.Translation((0, 0, -zmin))
    co = np.array([(M @ Vector(v))[:] for v in co])
    sh = co[co[:, 2] < 0.12][:, :2].mean(0)
    co[:, :2] -= sh
    me.vertices.foreach_set("co", co.reshape(-1))
    me.update()
    log(f"{team_id}: {os.path.relpath(paths[0], REPO)} -> stature {cfg['stature']} (scale {k:.4f}, yaw {cfg['yaw_deg']}), "
        f"{len(me.polygons)} tris, {len(me.vertices)} verts, bake {base.size[0]}x{base.size[1]}")
    return ob, base, co


HEAD_R_M, HEAD_R_BLEND_M = 0.135, 0.03   # the neck's reach about the head's centre line under the chin, and the blend past it


def _figure_shell(src, prefix, sz, sxy, dx, dy, head=None, warp=None):
    ob = src.copy(); ob.data = src.data.copy(); ob.name = f"{prefix}_shell"
    bpy.context.collection.objects.link(ob)
    me = ob.data
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    if head is not None:
        # a row's `head_keeps_width`: (head centre xy, neck z, chin z) on the base body. Above the chin a vertex keeps its
        # own distance from the head's centre (xy scale 1 about it); the blend runs over the neck
        (hx, hy), z0, z1 = head
        t = np.clip((co[:, 2] - z0) / (z1 - z0), 0.0, 1.0); t = t * t * (3 - 2 * t)
        c = np.array([hx, hy])
        # ...and under the chin only the neck itself: the tops of the shoulders and the carrier's straps stand as high as
        # the neck's base, 0.17-0.24 from the head's centre (183 vertices), and they are the body's (HEAD_R_M, blended over
        # HEAD_R_BLEND_M). Above the chin everything is the head's, the helmet's rails and shroud included.
        r_ = np.linalg.norm(co[:, :2] - c, axis=1)
        t = t * np.where(co[:, 2] >= z1, 1.0, np.clip((HEAD_R_M + HEAD_R_BLEND_M - r_) / HEAD_R_BLEND_M, 0.0, 1.0))
        kxy = sxy + (1.0 - sxy) * t
        co[:, :2] = c * sxy + (co[:, :2] - c) * kxy[:, None]
        co[:, 2] *= sz
    else:
        co = co * np.array([sxy, sxy, sz])
    if warp is not None:
        # a row's shoulders (`_shoulder_warp`): after the scaling, before the slot -- the order `_scale_joints` takes
        co = warp(co)
    co = co + np.array([dx, dy, 0.0])
    me.vertices.foreach_set("co", co.reshape(-1)); me.update()
    return ob, co


def _auto_weights(ob, arm_obj):
    """Blender's bone-heat weights, solved on a WELDED copy of the shell and copied back by position.

    The Meshy GLB stores the remesh split at every UV seam (17,182 vertices for 10,405 triangles, every edge a
    boundary), and bone heat fails outright on it ("failed to find solution for one or more bones", every weight 0).
    Welded at 10 um it is one closed shell of 5,153 vertices and the solve succeeds; each split vertex then takes
    the weight of the welded vertex at its position, so the UVs ship untouched."""
    w = ob.copy(); w.data = ob.data.copy(); w.name = f"{ob.name}_welded"
    bpy.context.collection.objects.link(w)
    bm = bmesh.new(); bm.from_mesh(w.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(w.data); bm.free()
    bpy.ops.object.select_all(action="DESELECT")
    w.select_set(True); arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    bpy.ops.object.select_all(action="DESELECT")
    names, Ww = _weights(w)
    if (Ww.sum(1) < 1e-6).any():
        raise SystemExit(f"{ob.name}: bone heat left {int((Ww.sum(1) < 1e-6).sum())} welded vertices unweighted")
    pw = np.empty(len(w.data.vertices) * 3); w.data.vertices.foreach_get("co", pw); pw = pw.reshape(-1, 3)
    po = np.empty(len(ob.data.vertices) * 3); ob.data.vertices.foreach_get("co", po); po = po.reshape(-1, 3)
    key = {tuple(np.round(v, 5)): i for i, v in enumerate(pw)}
    idx = np.array([key[tuple(np.round(v, 5))] for v in po])
    W = Ww[idx]
    for name in names:
        ob.vertex_groups.new(name=name)
    _set_weights(ob, names, W)
    mod = ob.modifiers.new(name="Armature", type="ARMATURE"); mod.object = arm_obj; mod.use_vertex_groups = True
    ob.parent = arm_obj; ob.matrix_parent_inverse = arm_obj.matrix_world.inverted()
    bpy.data.objects.remove(w, do_unlink=True)
    log(f"{ob.name}: bone heat on the welded shell ({len(pw)} verts) copied to {len(po)} split verts")


def _weights(ob):
    names = [g.name for g in ob.vertex_groups]
    W = np.zeros((len(ob.data.vertices), len(names)))
    for v in ob.data.vertices:
        for g in v.groups:
            W[v.index, g.group] = g.weight
    return names, W


def _set_weights(ob, names, W):
    for gi, name in enumerate(names):
        vg = ob.vertex_groups[name]
        vg.remove(list(range(len(ob.data.vertices))))
        idx = np.nonzero(W[:, gi] > 1e-4)[0]
        for i in idx:
            vg.add([int(i)], float(W[i, gi]), "REPLACE")


def _fix_weights(ob, prefix, J, cls, co):
    """The corrections bone heat cannot know: a rigid gun, rigid fists, a cuff blend, and no arm on the torso core."""
    names, W = _weights(ob)
    # Bone heat was solved against the whole team's armature: a figure's shell took weight from its NEIGHBOUR's bones
    # (f1's back pouch carried f2_upperarm_L 0.10 + f2_forearm_L 0.10 and flew off behind him in fire: the "floating
    # black piece" of the 1 Nov renders). Nothing of a figure rides another figure's bone.
    foreign = [i for i, n in enumerate(names) if not n.startswith(prefix + "_")]
    if foreign:
        took = int((W[:, foreign].sum(1) > 1e-4).sum())
        W[:, foreign] = 0.0
        log(f"{prefix}: {took} vertices had weight on another figure's bones ({len(foreign)} groups): removed")
    gi = {n: i for i, n in enumerate(names)}
    def col(bone):
        key = f"{prefix}_{bone}"
        if key not in gi:
            names.append(key); gi[key] = len(names) - 1
            ob.vertex_groups.new(name=key)
            return np.zeros(len(co)), gi[key]
        return W[:, gi[key]], gi[key]
    g = J["gun"]; ax = g["axis"]; e = (co - g["butt"]) @ ax
    radial = co - g["butt"] - np.outer(e, ax)
    rr = np.linalg.norm(radial, axis=1)
    along = (e > -0.03) & (e < g["length"] + 0.03)
    # The gun lies ON the vest, and the bake paints both near-black, so colour cannot part them (measured: 1,540 black
    # vertices within 7.5 cm of the bore against 383 grey-blue ones). Geometry does: the torso is on ONE side of the bore.
    # From each bore station, the direction to the torso's centre (across the bore); a vertex further than
    # GUN_BODY_SIDE_M toward the torso is the vest, whatever its colour.
    spine_xy = (J["leg"]["R"] + J["leg"]["L"]) / 2
    toward = np.zeros_like(co)
    toward[:, 0] = spine_xy[0] - (g["butt"][0] + e * ax[0]); toward[:, 1] = spine_xy[1] - (g["butt"][1] + e * ax[1])
    toward -= np.outer(toward @ ax, ax)
    tn = np.linalg.norm(toward, axis=1); tn[tn < 1e-9] = 1.0
    depth_to_body = (radial * toward).sum(1) / tn          # + toward the torso, - away from it
    on_body_side = depth_to_body > GUN_BODY_SIDE_M
    on_body_side_deep = depth_to_body > 0.10          # the chest plate proper, behind the pocket
    gun = along & (rr < GUN_NEAR_M) & ~cls["brown"] & ~cls["khaki"] & ~cls["skin"] & ~on_body_side
    gun &= (e >= GUN_REAR_FRAC * g["length"]) | (rr < GUN_REAR_NEAR_M)
    # the stock's pocket: Meshy shaped the vest around the butt, and parted from it that black cup stood 10 cm proud of
    # the chest in fire and pinned, reading as a piece floating by the shoulder (40 vertices, L* 2, 0.05-0.125 off the
    # bore, 1-8 cm ahead of the butt). It is the fusion's remnant and goes with the stock.
    black = (cls["L"][: len(co)] <= 9.0) & (cls["C"][: len(co)] < 5.0)
    pocket = (e > -0.03) & (e < STOCK_POCKET_M) & (rr < 0.125) & black & ~on_body_side_deep
    gun |= pocket
    # ...and the gun's own black parts that the bake did not paint grey-blue (the magazine's underside between the
    # fists, L* 2): bone heat gave them the two hands' weights and they tore 40 cm in pinned
    gun |= along & (rr < 0.09) & black & ~on_body_side
    if pocket.any():
        log(f"{prefix}: {int(pocket.sum())} vertices of the vest's stock pocket go with the stock")
    # the magazine: below the bore, ahead of the grip, away from the body
    gun |= along & cls["gun"] & (rr < 0.20) & ((co - g["butt"]) @ g["up"] < -0.03) & (e > MAG_E_FRAC[0] * g["length"]) & (e < MAG_E_FRAC[1] * g["length"]) & (depth_to_body < MAG_DEPTH_MAX_M)
    # a small island of the shell (a sling loop, a buckle) inside the gun's corridor is the gun's, whatever its
    # colour: left on the spine, the stock's rear loop stayed at the chest when the carbine came up to the shoulder
    # (a 45-vertex piece floating beside the figure in `fire`, 1 Nov)
    me_ = ob.data
    polys_ = np.empty(len(me_.polygons) * 3, np.int64); me_.polygons.foreach_get("vertices", polys_); polys_ = polys_.reshape(-1, 3)
    parent = np.arange(len(co))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    weld = {}
    for i, pos in enumerate(np.round(co, 5)):
        k = tuple(pos)
        if k in weld:
            parent[find(i)] = find(weld[k])
        else:
            weld[k] = i
    for t in polys_:
        parent[find(t[0])] = find(t[1]); parent[find(t[1])] = find(t[2])
    comp = np.array([find(i) for i in range(len(co))])
    sizes = np.bincount(comp)
    small = sizes[comp] < SMALL_ISLAND_VERTS
    island_gun = small & along & (rr < ISLAND_NEAR_BORE_M) & ~cls["brown"] & ~cls["skin"]
    if island_gun.any():
        log(f"{prefix}: {int(island_gun.sum())} vertices of small islands in the gun's corridor taken as the gun")
    gun |= island_gun
    hands = {}
    for side in ("R", "L"):
        wr, fist = J["wrist"][side], J["fist"][side]
        d = (fist - wr) / np.linalg.norm(fist - wr)
        t = (co - wr) @ d
        # the glove, by its brown (shadowed texels included) within a hand's reach of the fist's centre, plus the fist's
        # own core whatever the bake says; the vest behind the fist is black (C* under 5) and stays with the torso
        dist = np.linalg.norm(co - fist, axis=1)
        blob = (((dist < 0.12) & cls["brown"]) | ((dist < FIST_CORE_M) & ~small)) & ~(cls["gun"] & (rr < GUN_NEAR_M))
        hand = blob & (t > 0.0)
        cuff = blob & (t <= 0.0) & (t > -CUFF_BLEND_M)
        hands[side] = (hand, cuff, t)
        gun &= ~hand & ~cuff
    # Meshy's loose debris: a small island that touches nothing at rest (a strap's end, a scrap of the stock's pocket),
    # 3.5-6 cm off the body in the bind pose and swinging with the spine in fire (12-69 vertices each, the census of
    # 1 Nov: three in idle, twelve in fire). Not the gun's, not a fist's: the role split deletes it.
    hand_any = np.zeros(len(co), bool)
    for h_, c_, _t in hands.values():
        hand_any |= h_ | c_
    debris = np.zeros(len(co), bool)
    body_co = co[~small & ~gun & ~hand_any]
    for c_id in np.unique(comp[small & ~gun & ~hand_any]):
        idx = np.nonzero(comp == c_id)[0]
        if gun[idx].any() or hand_any[idx].any():
            continue
        gap = min(np.sqrt(((body_co[None] - co[idx[i:i + 32], None]) ** 2).sum(-1)).min() for i in range(0, len(idx), 32))
        if gap > DEBRIS_GAP_M:
            debris[idx] = True
    if debris.any():
        log(f"{prefix}: {int(debris.sum())} vertices of {len(np.unique(comp[debris]))} loose islands (over {DEBRIS_GAP_M * 100:.0f} cm from the body at rest) marked as debris")
    if W.shape[1] < len(names):
        W = np.pad(W, ((0, 0), (0, len(names) - W.shape[1])))
    # the gun: everything on forearm_R (the motion pass rebinds it to the weapon bone)
    W[gun, :] = 0.0
    W[gun, gi[f"{prefix}_forearm_R"]] = 1.0
    # the hands
    for side, (hand, cuff, t) in hands.items():
        r = RIG_SIDE[side]
        hb, fb = gi[f"{prefix}_hand_{r}"], gi[f"{prefix}_forearm_{r}"]
        W[hand, :] = 0.0; W[hand, hb] = 1.0
        # 0 at the sleeve end, just under a half at the wrist plane: the cuff is the SLEEVE's (olive, round 3), and the
        # hand-dominant surface -- what the glove gate samples as the glove -- is the glove alone
        k = CUFF_HAND_MAX * np.clip((t[cuff] + CUFF_BLEND_M) / CUFF_BLEND_M, 0.0, 1.0)
        W[cuff, :] = 0.0; W[cuff, hb] = k; W[cuff, fb] = 1.0 - k
    # the torso: no arm or hand weight on the vest and the chest. Bone heat leaks through the welded armpit and
    # under the forearm that lies on the vest; posed, that tore the plate carrier into shards (pose probe, 1 Nov).
    # A vertex in the torso band, inside the shoulders' width, that lies in neither arm's capsule is the torso.
    spine_xy = (J["leg"]["R"] + J["leg"]["L"]) / 2
    z = co[:, 2]
    arm_cols = [gi[f"{prefix}_{b}"] for b in ("upperarm_L", "forearm_L", "hand_L", "upperarm_R", "forearm_R", "hand_R") if f"{prefix}_{b}" in gi]
    def capsule(a, b, r):
        a = np.asarray(a); b = np.asarray(b); d = b - a; L2 = d @ d
        t = np.clip(((co - a) @ d) / L2, 0.0, 1.0)
        return np.linalg.norm(co - a - np.outer(t, d), axis=1) < r
    # an arm's capsule protects its SLEEVE and glove (khaki, brown) and its own core; the black vest a forearm lies on
    # is torso however close it is to the bone
    # ...and, where a forearm lies ON the belly (the firing forearm does, at rest), only the OUTER half of its capsule
    # is the sleeve: the inner half is the trousers and the vest under it, khaki too. Measured in fire: 209 triangles
    # stretched 10-28 cm between the belly (forearm_L 0.5-0.98 from bone heat) and the arm that had left it.
    def outer_half(a, b, r):
        a = np.asarray(a); b = np.asarray(b); d = b - a; L2 = d @ d
        t = np.clip(((co - a) @ d) / L2, 0.0, 1.0); q = a + np.outer(t, d)
        radial = co - q
        outward = q - np.array([spine_xy[0], spine_xy[1], 0.0]); outward[:, 2] = 0.0
        outward /= np.maximum(np.linalg.norm(outward, axis=1), 1e-9)[:, None]
        return (np.linalg.norm(radial, axis=1) < r) & ((radial * outward).sum(1) > FOREARM_INNER_M)
    near_arm = np.zeros(len(co), bool); arm_core = np.zeros(len(co), bool)
    for side in ("R", "L"):
        near_arm |= capsule(J["shoulder"][side], J["elbow"][side], ARM_CAPSULE_R["upper"])
        near_arm |= outer_half(J["elbow"][side], J["wrist"][side], ARM_CAPSULE_R["fore"])
        arm_core |= capsule(J["shoulder"][side], J["elbow"][side], ARM_CAPSULE_R["upper"] * 0.5)
        arm_core |= capsule(J["elbow"][side], J["wrist"][side], ARM_CAPSULE_R["fore"] * 0.45)
    # ...and out at the arm's own lateral position, whatever the bake says (the black elbow pad, the strap over the
    # upper arm): cleared, they tore 12-17 cm off the sleeve in pinned and moveFire
    lateral = np.abs(co[:, 1] - spine_xy[1]) > ARM_LATERAL_M * J["sxy"]
    upper_any = np.zeros(len(co), bool)
    for side in ("R", "L"):
        upper_any |= capsule(J["shoulder"][side], J["elbow"][side], ARM_CAPSULE_R["upper"])
    near_arm = (near_arm & (cls["khaki"] | cls["brown"])) | arm_core | (upper_any & lateral)
    # an arm's capsule carries no weight of the OTHER arm: bone heat put the firing hand's weight (0.26) on the support
    # arm's sleeve across the chest, which stretched 25 cm in pinned
    for side in ("R", "L"):
        r_, o_ = RIG_SIDE[side], RIG_SIDE["L" if side == "R" else "R"]
        mine = capsule(J["shoulder"][side], J["elbow"][side], ARM_CAPSULE_R["upper"]) | capsule(J["elbow"][side], J["wrist"][side], ARM_CAPSULE_R["fore"] + 0.03)
        other_cols = [gi[f"{prefix}_{b}_{o_}"] for b in ("upperarm", "forearm", "hand") if f"{prefix}_{b}_{o_}" in gi]
        for h in hands.values():
            mine &= ~h[0] & ~h[1]
        W[np.ix_(mine & ~gun, other_cols)] = 0.0
    # the trunk from the crotch to the shoulder cap, hung kit included (the hip holster the firing elbow rested on took
    # arm weights from bone heat and flew up with the arm in `fire`, trailing slivers from the belt), as wide as the
    # elbows: whatever in it is neither an arm's own sleeve or glove nor the gun is the body
    chest = (z > J["belt"] - 0.06) & (z < J["shoulder"]["R"][2] + 0.10) & (np.abs(co[:, 1] - spine_xy[1]) < TORSO_HALF_W * J["sxy"])
    hips = (z > J["crotch"] - 0.12) & (z < J["crotch"] + HIP_KIT_ABOVE_CROTCH) & (np.abs(co[:, 1] - spine_xy[1]) < HIP_HALF_W * J["sxy"])
    core = (chest | hips) & ~near_arm & ~gun
    for h in hands.values():
        core &= ~h[0] & ~h[1]
    W[np.ix_(core, arm_cols)] = 0.0
    # the legs do not own the belly: above the belt, bone heat's thigh weight (up to 0.4 at the belt line) made the
    # vest's lower edge follow the squat
    leg_cols = [gi[f"{prefix}_{b}"] for b in ("thigh_L", "shin_L", "thigh_R", "shin_R") if f"{prefix}_{b}" in gi]
    # ...faded out over the 8 cm under the belt rather than cut at it (a hard cut left the belt's pouches half on the
    # thigh and half not, 10 cm apart in fire)
    trunk_wide = (z > J["belt"] - 0.08) & (z < J["shoulder"]["R"][2] + 0.10) & (np.abs(co[:, 1] - spine_xy[1]) < HIP_HALF_W * J["sxy"]) & ~gun & ~near_arm
    fade = np.clip((z - (J["belt"] - 0.08)) / 0.08, 0.0, 1.0)
    for c_ in leg_cols:
        W[trunk_wide, c_] *= (1.0 - fade[trunk_wide])
    # where a forearm meets the trunk, the boundary is HARD: a vertex that is mostly forearm is all forearm, one that
    # is mostly trunk has none of it (bone heat's soft falloff across the belly tore 11 cm in fire, forearm 0.46 against
    # a neighbour at 0.81). The hand and the elbow blends are untouched: only the trunk's share moves.
    trunk_cols = [gi[f"{prefix}_{b}"] for b in ("spine", "pelvis", "thigh_L", "thigh_R") if f"{prefix}_{b}" in gi]
    for side in ("R", "L"):
        fcol = gi[f"{prefix}_forearm_{RIG_SIDE[side]}"]
        zone = capsule(J["elbow"][side], J["wrist"][side], ARM_CAPSULE_R["fore"] + 0.03)
        fw = W[:, fcol]
        mostly = zone & (fw >= 0.5)
        W[np.ix_(mostly, trunk_cols)] = 0.0
        barely = zone & (fw > 0.0) & (fw < 0.5)
        W[barely, fcol] = 0.0
    below_neck = (z < J["neck"] - 0.02) & ~cls["skin"]
    for b in ("neck", "head"):
        if f"{prefix}_{b}" in gi:
            W[below_neck, gi[f"{prefix}_{b}"]] = 0.0
    # at most MAX_INFLUENCES per vertex (the smallest dropped), then normalise; a vertex left with nothing falls to the spine
    if W.shape[1] > MAX_INFLUENCES:
        order = np.argsort(W, axis=1)[:, :-MAX_INFLUENCES]
        np.put_along_axis(W, order, 0.0, axis=1)
    tot = W.sum(1)
    orphan = tot < 1e-6
    W[orphan, gi[f"{prefix}_spine"]] = 1.0
    if os.environ.get("SKINNED_DEBUG") and orphan.any():
        # SKINNED_DEBUG=1: where the vertices that lost every weight are, and what the bake says they are (how the demo
        # body's constants were found: a vertex that falls to the spine here is a gun part, a sleeve or a strap the
        # pilot's capsules and classes did not reach)
        P_ = co[orphan]
        log(f"  {prefix}: orphans x {P_[:, 0].min():+.3f}..{P_[:, 0].max():+.3f} y {P_[:, 1].min():+.3f}..{P_[:, 1].max():+.3f} "
            f"z {P_[:, 2].min():.3f}..{P_[:, 2].max():.3f}; " + ", ".join(f"{k} {int(cls[k][: len(co)][orphan].sum())}" for k in ("gun", "brown", "khaki", "skin"))
            + f"; within 15 cm of the bore {int((orphan & along & (rr < 0.15)).sum())}, near an arm {int((orphan & near_arm).sum())}")
        def seg_d(a, b):
            a = np.asarray(a); b = np.asarray(b); d_ = b - a
            t_ = np.clip(((co - a) @ d_) / (d_ @ d_), 0.0, 1.0)
            return np.linalg.norm(co - a - np.outer(t_, d_), axis=1), t_
        for k_ in ("gun", "khaki", "skin"):
            m_ = orphan & cls[k_][: len(co)]
            if not m_.any():
                continue
            dR, tR = seg_d(J["elbow"]["R"], J["wrist"]["R"]); dL, tL = seg_d(J["elbow"]["L"], J["wrist"]["L"])
            uR, _ = seg_d(J["shoulder"]["R"], J["elbow"]["R"]); uL, _ = seg_d(J["shoulder"]["L"], J["elbow"]["L"])
            log(f"    {k_}: e/L {np.round(np.percentile(e[m_] / g['length'], [0, 50, 100]), 2)} rr {np.round(np.percentile(rr[m_], [0, 50, 100]), 3)} "
                f"depth {np.round(np.percentile(depth_to_body[m_], [0, 50, 100]), 3)} up {np.round(np.percentile(((co - g['butt']) @ g['up'])[m_], [0, 50, 100]), 3)}; "
                f"to forearm R {np.round(np.percentile(dR[m_], [0, 50, 100]), 3)} (t {np.round(np.percentile(tR[m_], [0, 50, 100]), 2)}) L {np.round(np.percentile(dL[m_], [0, 50, 100]), 3)} "
                f"(t {np.round(np.percentile(tL[m_], [0, 50, 100]), 2)}); to upper R {np.round(uR[m_].min(), 3)} L {np.round(uL[m_].min(), 3)}")
    tot = W.sum(1)
    W /= tot[:, None]
    _set_weights(ob, names, W)
    for g in [g for g in ob.vertex_groups if not g.name.startswith(prefix + "_")]:
        ob.vertex_groups.remove(g)
    log(f"{prefix}: weights fixed -- gun {int(gun.sum())} verts rigid on forearm_R, hands "
        f"{' / '.join(f'{s}:{int(h[0].sum())}+{int(h[1].sum())} cuff' for s, h in hands.items())}, torso core cleared of arm weight on "
        f"{int(core.sum())} verts, {int(orphan.sum())} orphans to the spine")
    # `glove` is the hand proper (ahead of the wrist plane): the texels that go dark brown. The cuff behind it is the
    # sleeve's, olive (the lead's ruling, round 3), so the hand-dominant surface the glove gate samples is all glove and
    # the forearm-dominant surface behind the wrist is all sleeve.
    roles = dict(gun=gun, hand={s: h[0] | h[1] for s, h in hands.items()}, glove={s: h[0].copy() for s, h in hands.items()}, debris=debris)
    me = ob.data
    polys = np.empty(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", polys); polys = polys.reshape(-1, 3)
    roles["hand_tris"] = {s: int((h[0][polys].sum(1) >= 2).sum()) for s, h in hands.items()}
    log(f"{prefix}: hand triangles R {roles['hand_tris']['R']} L {roles['hand_tris']['L']} (design band 200 to 450)")
    return names, W, roles


def _census(ob, prefix, W, names):
    gi = {n: i for i, n in enumerate(names)}
    nz = (W > 1e-4).sum(1)
    lines = [f"{prefix}: influences per vertex: 1:{int((nz == 1).sum())} 2:{int((nz == 2).sum())} 3:{int((nz == 3).sum())} 4+:{int((nz >= 4).sum())}"]
    dom = W.argmax(1)
    per = {}
    for i, n in enumerate(names):
        c = int((dom == i).sum())
        if c:
            per[n[len(prefix) + 1:]] = c
    lines.append(f"{prefix}: dominant bone census {per}")
    for l in lines:
        log(l)


def _cut_seams(ob, prefix, J, roles, co, uv_src, cls):
    """Part the gun and the fists from the body they were sculpted against, and cap both sides.

    Meshy fuses whatever touches: the stock lies in the vest, the firing fist rests on it. The faces that straddle such a
    line (one vertex on the gun or a fist, one on the body) stretch into slivers the moment the weapon leaves the
    chest: 0.3 m long in `fire`, as rendered 1 Nov. The design's answer (section 2, steps 2 and 3) was a capped fist
    and a patched shoulder; this is that, in code, on the skinned shell:

      * S = the gun and the two fists; the cuff and the sleeve within WRIST_FREE_M of a wrist are NOT body (the
        wrist is a smooth blend, never cut);
      * every face with a vertex in S and a vertex in the body is a seam face: deleted;
      * each side's open boundary is capped by a fan to its own centroid, pushed CAP_INSET_M inward (into the vest for
        the body, toward the bore for the gun, toward the palm for a fist), carrying the boundary's mean weights and
        mean UV. At rest the caps sit inside the fused volume, unseen; moved apart, each side is closed.

    Returns the sets the role split needs (the caps' vertices classed with their side)."""
    me = ob.data
    nV = len(me.vertices)
    gun = roles["gun"]
    hand_all = np.zeros(nV, bool)
    for s_, h in roles["hand"].items():
        hand_all |= h
    # the forearms too (the firing forearm lies along the belly at rest: 163 triangles stretched 10-28 cm between it and
    # the belly in fire): by dominant weight, so the sleeve the arm's capsule kept is the arm's and the trunk (spine,
    # pelvis, legs, neck, head) is the trunk's
    names_ = [g.name for g in ob.vertex_groups]
    Wd = np.zeros((nV, len(names_)))
    for v in me.vertices:
        for g in v.groups:
            Wd[v.index, g.group] = g.weight
    dom = np.array([names_[i][len(prefix) + 1:] if Wd[i_].max() > 0 else "" for i_, i in enumerate(Wd.argmax(1))])
    fore = np.isin(dom, ("forearm_L", "forearm_R"))
    trunk = np.isin(dom, ("spine", "pelvis", "thigh_L", "thigh_R", "shin_L", "shin_R", "neck", "head"))
    S = gun | hand_all | fore
    free = np.zeros(nV, bool)
    for side in ("R", "L"):
        a, b = J["elbow"][side], J["wrist"][side]
        d = b - a; t = np.clip(((co - a) @ d) / (d @ d), 0.0, 1.0)
        in_fore = np.linalg.norm(co - a - np.outer(t, d), axis=1) < ARM_CAPSULE_R["fore"]
        free |= in_fore & (np.linalg.norm(co - b, axis=1) < WRIST_FREE_M)
    free &= (cls["khaki"] | cls["brown"]) & ~trunk   # the sleeve and the glove blend; the trousers beside a wrist are cut
    body = trunk & ~S & ~free                     # the upper arm is neither: its weld to the ribs stays a smooth blend
    polys = np.empty(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", polys); polys = polys.reshape(-1, 3)
    inS = S[polys]; inB = body[polys]
    seam = inS.any(1) & inB.any(1)
    if not seam.any():
        return np.zeros(0, np.int64), np.zeros(0, np.int64)
    # boundary edges per side: edges of seam faces whose two ends lie on the same side
    # the shell is split at every UV seam (17,182 vertices for 5,153 positions): chains are joined by POSITION
    weld = {}
    wid = np.empty(nV, np.int64)
    for i, pos in enumerate(np.round(co, 5)):
        k = tuple(pos)
        wid[i] = weld.setdefault(k, i)
    def chains(side_mask):
        edges = set()
        for f in polys[seam]:
            for a, b in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0])):
                if side_mask[a] and side_mask[b]:
                    edges.add((min(a, b), max(a, b)))
        # connected components of the edge graph, welded
        adj = {}
        for a, b in edges:
            wa, wb = wid[a], wid[b]
            adj.setdefault(wa, set()).add(wb); adj.setdefault(wb, set()).add(wa)
            adj.setdefault(wa, set()).add(a); adj.setdefault(a, set()).add(wa)
            adj.setdefault(wb, set()).add(b); adj.setdefault(b, set()).add(wb)
        seen, comps = set(), []
        for v in adj:
            if v in seen:
                continue
            stack, comp = [v], []
            seen.add(v)
            while stack:
                x = stack.pop(); comp.append(x)
                for y in adj[x]:
                    if y not in seen:
                        seen.add(y); stack.append(y)
            comps.append(comp)
        return edges, comps
    # weights per vertex (for the caps' means)
    names = [g.name for g in ob.vertex_groups]
    W = np.zeros((nV, len(names)))
    for v in me.vertices:
        for g in v.groups:
            W[v.index, g.group] = g.weight
    uvl = me.uv_layers.active.data
    lv = np.empty(len(me.loops), np.int64); me.loops.foreach_get("vertex_index", lv)
    uvd = np.empty(len(me.loops) * 2); uvl.foreach_get("uv", uvd); uvd = uvd.reshape(-1, 2)
    vuv = np.zeros((nV, 2)); vuv[lv] = uvd
    spine_xy = (J["leg"]["R"] + J["leg"]["L"]) / 2
    g = J["gun"]
    new_verts, new_faces, new_class = [], [], []   # class: 0 gun cap, 1 hand cap (side), 3 body cap
    new_w, new_uv = [], []
    # B3 (round 5): a collar quad's loops took its two rim vertices' own uvs -- a ZERO-AREA strip in the atlas along the
    # island's edge, so its texels were the bake's padding (23% of the support glove read the gun's black, L* 0-12). Each
    # collar quad now takes one uv, the centroid of the kept face across its rim edge: that face's own colour.
    loop_start = np.empty(len(me.polygons), np.int64); me.polygons.foreach_get("loop_start", loop_start)
    kept_edge_uv = {}
    for pi in np.nonzero(~seam)[0]:
        f = polys[pi]
        cuv = uvd[loop_start[pi]:loop_start[pi] + 3].mean(0)
        for a_, b_ in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0])):
            kept_edge_uv.setdefault((min(a_, b_), max(a_, b_)), cuv)
    new_face_uv = []
    def inward(c, side_tag):
        if side_tag == "body":
            d = np.array([spine_xy[0] - c[0], spine_xy[1] - c[1], 0.0])
        elif side_tag == "gun":
            e = (c - g["butt"]) @ g["axis"]; d = (g["butt"] + g["axis"] * e) - c
        elif side_tag in ("fore_R", "fore_L"):
            a_, b_ = J["elbow"][side_tag[-1]], J["wrist"][side_tag[-1]]; dd = b_ - a_
            t_ = np.clip(((c - a_) @ dd) / (dd @ dd), 0.0, 1.0); d = (a_ + dd * t_) - c
        else:
            d = J["fist"][side_tag] - c
        n = np.linalg.norm(d)
        return d / n if n > 1e-9 else np.zeros(3)
    def cap(comp, edges, side_tag, cls_id):
        """Close an open boundary with an inward COLLAR, not a fan: every boundary vertex gets a twin pushed into its
        own side (into the vest, toward the bore, toward the palm) and each boundary edge a quad to the twins. The
        collar starts ON the surface and goes in, so it cannot poke through a curved chest the way a flat fan did
        (the olive and orange polygons on the vest, 1 Nov); parted, it reads as the pocket the gun or the fist sat in.
        Each twin keeps its vertex's own weights and uv, so the collar continues the surface's own texel inward."""
        if len(comp) < 3:
            return
        cset = set(comp)
        depth = CAP_INSET_BODY_M if side_tag == "body" else CAP_INSET_M
        twin = {}
        for v in comp:
            c = co[v]
            twin[v] = nV + len(new_verts)
            new_verts.append(c + inward(c, side_tag) * depth); new_class.append(cls_id)
            new_w.append(W[v]); new_uv.append(vuv[v])
        for a, b in edges:
            if a in cset and b in cset:
                fuv = kept_edge_uv.get((min(a, b), max(a, b)))
                if fuv is None:
                    fuv = (vuv[a] + vuv[b]) / 2
                new_faces.append((a, b, twin[b]))
                new_faces.append((a, twin[b], twin[a]))
                new_face_uv.extend([fuv, fuv])
    edgesS, compsS = chains(S)
    for comp in compsS:
        # a component is a gun chain, a fist chain or a forearm chain by its majority
        if gun[comp].mean() >= 0.5:
            cap(comp, edgesS, "gun", 0)
        elif hand_all[comp].mean() >= 0.5:
            side = max(("R", "L"), key=lambda s_: roles["hand"][s_][comp].sum())
            cap(comp, edgesS, side, 1)
        else:
            # the anatomical side of a forearm chain: rig _L is the figure's right
            side = "R" if (dom[comp] == "forearm_L").sum() >= (dom[comp] == "forearm_R").sum() else "L"
            cap(comp, edgesS, f"fore_{side}", 3)
    edgesB, compsB = chains(body)
    for comp in compsB:
        cap(comp, edgesB, "body", 3)
    # rebuild the mesh: drop the seam faces, append the caps
    keep_faces = polys[~seam]
    all_faces = np.concatenate([keep_faces, np.array(new_faces, np.int64).reshape(-1, 3)]) if new_faces else keep_faces
    V = np.concatenate([co, np.array(new_verts).reshape(-1, 3)]) if new_verts else co
    old_uv_per_face = vuv  # per vertex; the caps' loops take their vertex's mean uv
    bm = bmesh.new()
    # layers FIRST: adding one after the vertices exist invalidates every BMVert reference held in Python
    uv_layer = bm.loops.layers.uv.new("UVMap")
    dl = bm.verts.layers.deform.new()
    verts = [bm.verts.new(tuple(v)) for v in V]
    bm.verts.ensure_lookup_table(); bm.verts.index_update()
    # per-vertex weights: old ones as they were, caps as means
    for i, v in enumerate(verts):
        row = W[i] if i < nV else new_w[i - nV]
        for gi_, wv in enumerate(row):
            if wv > 1e-5:
                v[dl][gi_] = float(wv)
    # faces: old faces keep their per-loop uvs; caps take the per-vertex uv
    loop_uv = {}
    for pi, f in enumerate(polys):
        if seam[pi]:
            continue
        li = me.polygons[pi].loop_start
        for k in range(3):
            loop_uv[(pi, int(f[k]))] = uvd[li + k]
    made = 0
    for fi, f in enumerate(all_faces):
        try:
            face = bm.faces.new([verts[int(i)] for i in f])
        except ValueError:
            continue   # a duplicate cap face (a boundary edge shared by two caps): one is enough
        made += 1
        src_pi = int(np.nonzero(~seam)[0][fi]) if fi < len(keep_faces) else None
        for loop in face.loops:
            vi = loop.vert.index
            if src_pi is not None and (src_pi, vi) in loop_uv:
                loop[uv_layer].uv = tuple(loop_uv[(src_pi, vi)])
            elif src_pi is None:
                loop[uv_layer].uv = tuple(new_face_uv[fi - len(keep_faces)])
            else:
                loop[uv_layer].uv = tuple(vuv[vi] if vi < nV else new_uv[vi - nV])
    bm.to_mesh(me); bm.free()
    me.update()
    cap_idx = np.arange(nV, nV + len(new_verts))
    log(f"{prefix}: seams cut -- {int(seam.sum())} seam faces removed ({len(compsS)} gun/fist chains, {len(compsB)} body chains), "
        f"{len(new_verts)} collar twins, {len(new_faces)} collar faces ({made - len(keep_faces)} kept)")
    return cap_idx, np.array(new_class, np.int8)


#: `_cut_armpits`: a face within this far of the joint is the joint's own blend and is never cut, metres: the shoulder,
#: and the elbow.
ARMPIT_FREE_M = 0.065
ELBOW_FREE_M = 0.045
#: ...and each side's collar goes this deep into its own side before its lid.
ARMPIT_INSET_M = 0.015
#: ...a cap face keeps its neighbour's texel only within this of its cap's median L*.
ARMPIT_CAP_TONE_L = 10.0
#: ...the trunk's own, under the arm, this deep.
ARMPIT_POCKET_M = 0.04
#: ...and a vertex this much further out carries nothing of the other side.
ARMPIT_BLEND_M = 0.04
_TRUNK = ("spine", "pelvis", "neck", "head", "thigh_L", "thigh_R")


#: `_strip_gun_cloth`: a carbine face is cloth when its texels are this olive (CIE L*a*b*: L* at least, chroma over, hue in).
GUN_CLOTH_L_MIN, GUN_CLOTH_C_MIN, GUN_CLOTH_HUE = 18.0, 8.0, (85.0, 150.0)
#: ...and a scrap of at most this many faces that the cut leaves loose goes with it.
GUN_SCRAP_FACES = 12
_FACE_BARY = np.array([[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]])


def _strip_gun_cloth(ob, prefix, image):
    """Take the sleeve's cloth off the carbine (GH-2955, round 3).

    Meshy fused the cloth that lay on the saved man's carbine to it: about a hundred faces of the `weapon` shell are the
    uniform's olive (L* 34, hue 123 against the gun's L* 5). On a rifleman they lie along his sleeves and chest. Where
    the carbine hangs on its sling they hang off it as ribbons, in front of both men's chests in the kneel and by the
    gunner's hip in the carry. A face is cloth by its OWN texels (four samples inside it); a scrap the cut leaves loose
    (GUN_SCRAP_FACES or fewer) goes too, and so does the 4-face sliver that already lay loose at its sling swivel. The gun's dark faces are not read by anything but colour:
    a face of it lit to the same olive would go as well, and none is (the diagnostic that also cut every face of L* 18
    or more holed the receiver; this one does not)."""
    me = ob.data
    W_, H_ = image.size
    px = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(H_, W_, 4)
    bm = bmesh.new(); bm.from_mesh(me)
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    uvl = bm.loops.layers.uv.verify()
    key = lambda v: tuple(round(c, 4) for c in v.co)                       # noqa: E731
    cloth = []
    for f in bm.faces:
        uv = _FACE_BARY @ np.array([l[uvl].uv[:] for l in f.loops][:3])
        ix = np.clip((uv[:, 0] % 1.0 * W_).astype(int), 0, W_ - 1); iy = np.clip((uv[:, 1] % 1.0 * H_).astype(int), 0, H_ - 1)
        L, a_, b_ = _lab(px[iy, ix, :3].astype(np.float64).mean(0))
        hue = math.degrees(math.atan2(b_, a_)) % 360.0
        if L >= GUN_CLOTH_L_MIN and math.hypot(a_, b_) > GUN_CLOTH_C_MIN and GUN_CLOTH_HUE[0] < hue < GUN_CLOTH_HUE[1]:
            cloth.append(f)
    cloth_set = set(cloth)
    ids = {}
    wid = [ids.setdefault(key(v), len(ids)) for v in bm.verts]
    parent = list(range(len(ids)))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]; x = parent[x]
        return x
    kept = [f for f in bm.faces if f not in cloth_set]
    for f in kept:
        r = find(wid[f.verts[0].index])
        for v in f.verts[1:]:
            parent[find(wid[v.index])] = r
    comps = {}
    for f in kept:
        comps.setdefault(find(wid[f.verts[0].index]), []).append(f)
    scraps = [fs for fs in comps.values() if len(fs) <= GUN_SCRAP_FACES]
    n_before = len(bm.faces)
    bmesh.ops.delete(bm, geom=cloth + [f for fs in scraps for f in fs], context="FACES")
    bm.to_mesh(me); bm.free(); me.update()
    log(f"{prefix}: carbine -- {len(cloth)} cloth-coloured faces and {len(scraps)} loose scraps ({sum(len(fs) for fs in scraps)} faces) taken off; "
        f"{n_before} -> {len(me.polygons)} faces")


#: `_drop_hand_spikes`: a hand's face is a spike when its longest edge is over this, metres, its height under an eighth of
#: that edge, and it reaches past nine tenths of the hand's own vertices from the hand's centre.
HAND_SPIKE_EDGE_M, HAND_SPIKE_SLENDER, HAND_SPIKE_REACH = 0.025, 8.0, 0.9
#: ...and any face of a hand that reaches further than this from the hand's centre on the WRIST's side: the glove's cuff.
HAND_CUFF_REACH_M = 0.075
#: ...and, with the cuffs, any that reaches further than this on the FINGERS' side: the last needle (round 5).
HAND_TIP_REACH_M = 0.09
#: a face of the observer's carbine is glove, not gun, when its texel is this much redder than blue (0..1, the bake's own
#: values: the glove reads 72, 49, 33 of 255 and the carbine 17 grey)
GLOVE_FRAGMENT_WARM = 25.0 / 255.0


def _drop_hand_spikes(ob, prefix, J, slot, cuffs=True):
    """Delete the slivers that stand out of the saved man's fists (GH-2955, round 4).

    Five faces of f1's hands are needles 26 to 78 mm long reaching 56 to 109 mm from the hand's centre (the same in
    `inf_squad.glb`): Meshy's fingers run into the carbine there, and a rifleman's carbine hides them. On the observer's
    glasses they stood out past the barrels' ends as spikes.

    The spikes the review saw at the far end of the glasses were not those but the glove's cuff: about ten faces a hand
    that reach more than HAND_CUFF_REACH_M back from the hand's centre toward the wrist, standing off the sleeve. They go
    too (found by hiding parts in a still: with the far hand's wrist-side faces past 75 mm gone the spikes are gone, with
    those past 90 mm one is left; the faces on the fingers' side were not the cause)."""
    me = ob.data
    bm = bmesh.new(); bm.from_mesh(me)
    dl = bm.verts.layers.deform.verify()
    doomed, notes, cuff, tips = [], [], 0, 0
    for side in ("L", "R"):
        sd = RIG_SIDE[side]
        wrist = Vector(J["wrist"][side]) + slot
        g = ob.vertex_groups.get(f"{prefix}_hand_{sd}")
        if g is None:
            continue
        own = {v for v in bm.verts if v[dl].get(g.index, 0.0) >= 0.5}
        if len(own) < 50:
            continue
        c = sum((v.co for v in own), Vector()) / len(own)
        ds = sorted((v.co - c).length for v in own)
        reach = ds[int(len(ds) * HAND_SPIKE_REACH)]
        mine = []
        for f in bm.faces:
            if not all(v in own for v in f.verts):
                continue
            L = max(e.calc_length() for e in f.edges)
            if L > HAND_SPIKE_EDGE_M and 2.0 * f.calc_area() / L < L / HAND_SPIKE_SLENDER and max((v.co - c).length for v in f.verts) > reach:
                mine.append(f); notes.append(f"{sd} {L * 1000:.0f} mm")
            elif cuffs and any((v.co - c).length > HAND_CUFF_REACH_M and (v.co - c).dot(c - wrist) < 0 for v in f.verts):
                mine.append(f); cuff += 1
            elif cuffs and any((v.co - c).length > HAND_TIP_REACH_M and (v.co - c).dot(c - wrist) > 0 for v in f.verts):
                # (one needle stood out of the observer's near fist past the glasses, seen from 230 degrees alone: with
                # the faces past 92 mm gone it is gone, with those past 98 mm it stays; the wrist is not touched)
                mine.append(f); tips += 1
        doomed += mine
    if doomed:
        bmesh.ops.delete(bm, geom=doomed, context="FACES")
        bm.to_mesh(me); me.update()
    bm.free()
    log(f"{prefix}: {len(doomed)} spikes off the hands ({', '.join(notes)}; {cuff} of the cuffs, {tips} of the fingers' tips)")


def _drop_islands(ob, prefix, max_faces):
    """Delete the uniform shell's loose islands of at most `max_faces` faces (GH-2955, round 3).

    The saved man carries four scraps Meshy left about his carbine, 9 to 22 triangles and 4 to 8 cm each, three bound to
    his spine and one to his left forearm (the Rifle Squad's own f1 has the same four). They touch the gun at rest, so
    the first import's debris sweep (DEBRIS_GAP_M) kept them, and across the chest of a rifleman they are hidden behind
    it. Where the carbine hangs on its sling they are left in the air in front of his chest. An island is found by
    POSITION: the shell is split at its uv seams."""
    me = ob.data
    bm = bmesh.new(); bm.from_mesh(me)
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    ids = {}
    wid = [ids.setdefault(tuple(round(c, 4) for c in v.co), len(ids)) for v in bm.verts]
    parent = list(range(len(ids)))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]; x = parent[x]
        return x
    for f in bm.faces:
        r = find(wid[f.verts[0].index])
        for v in f.verts[1:]:
            parent[find(wid[v.index])] = r
    comps = {}
    for f in bm.faces:
        comps.setdefault(find(wid[f.verts[0].index]), []).append(f)
    doomed = [fs for fs in comps.values() if len(fs) <= max_faces]
    if doomed:
        bmesh.ops.delete(bm, geom=[f for fs in doomed for f in fs], context="FACES")
        bm.to_mesh(me); me.update()
    bm.free()
    log(f"{prefix}: {len(doomed)} loose islands dropped ({sorted(len(fs) for fs in doomed)} faces)")


def _cut_armpits(ob, prefix, J, slot, image=None):
    """Part each upper arm from the trunk it was sculpted against, and each forearm from its own upper arm, and close
    both sides of each cut (GH-2955).

    Meshy fuses whatever touches. The saved man's upper arms lie against his ribs and his forearms are folded up against
    them: the faces that straddle such a line (a vertex one side carries, a vertex the other carries) stretch into a
    sheet when the limb leaves it. `_cut_seams` left the upper arm's, as a blend, because a rifleman's upper arm hardly
    moves. Here, for a pair of sides A and B about a joint:

      * A is every vertex A's bones carry by half or more; B every other vertex B's bones carry by half or more;
      * a face with a vertex on each side, some vertex of it further than the joint's FREE radius from the joint, is a
        seam face: deleted (nearer the joint the faces are the joint itself, and stay);
      * each side's open edges get an inward COLLAR (a twin of each vertex, ARMPIT_INSET_M into its own side, toward its
        own bone or the trunk's axis) and a LID, a fan from the twins to their centroid. A twin keeps its vertex's
        weights less whatever the OTHER side gave it; a lid's centre takes the mean of its chain's twins. Every new face
        takes one uv, the centroid of the kept face across its edge: that face's own colour;
      * past the free radius neither side carries the other: a vertex of A loses what B's bones gave it and the reverse,
        in full ARMPIT_BLEND_M further out and by a smooth step between.

    The pairs: the arm (upper arm, forearm, hand) against the trunk about the shoulder; the forearm and hand against the
    upper arm about the elbow. At rest the collars and lids sit inside the fused volume, unseen; with the limb moved
    each side is closed."""
    me = ob.data
    bm = bmesh.new(); bm.from_mesh(me)
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    dl = bm.verts.layers.deform.verify(); uvl = bm.loops.layers.uv.verify()
    gi = {g.name[len(prefix) + 1:]: g.index for g in ob.vertex_groups if g.name.startswith(prefix + "_")}
    key = lambda v: tuple(round(c, 5) for c in v.co)                       # noqa: E731
    axis_xy = (Vector((*J["leg"]["R"], 0.0)) + Vector((*J["leg"]["L"], 0.0))) / 2 + slot
    report = []
    doomed = set()
    px = None
    if image is not None:
        W_, H_ = image.size
        px = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(H_, W_, 4)

    def tone(uv):
        return _lab(px[min(H_ - 1, int(uv[1] % 1.0 * H_)), min(W_ - 1, int(uv[0] % 1.0 * W_)), :3].astype(np.float64))[0]

    def toward_segment(a, b):
        def f(c):
            d = b - a; t = max(0.0, min(1.0, (c - a).dot(d) / d.dot(d)))
            v = (a + d * t) - c
            return v.normalized() if v.length > 1e-9 else Vector()
        return f

    def to_trunk(c):
        v = Vector((axis_xy.x - c.x, axis_xy.y - c.y, 0.0))
        return v.normalized() if v.length > 1e-9 else Vector()

    def part(tag, a_names, b_names, joint, free, inward_a, inward_b, inset_b=ARMPIT_INSET_M, band_over=None):
        a_gi = [gi[n] for n in a_names if n in gi]; b_gi = [gi[n] for n in b_names if n in gi]
        wa = lambda v: sum(v[dl].get(g_, 0.0) for g_ in a_gi)              # noqa: E731
        wb = lambda v: sum(v[dl].get(g_, 0.0) for g_ in b_gi)              # noqa: E731
        A = {v for v in bm.verts if wa(v) >= 0.5}
        B = {v for v in bm.verts if v not in A and wb(v) >= 0.5}
        straddle = [f for f in bm.faces if f not in doomed and any(v in A for v in f.verts) and any(v in B for v in f.verts)
                    and max((v.co - joint).length for v in f.verts) > free]
        # all round the joint: a face left over it (round 3 tried leaving the shoulder's cap whole) has a vertex on the
        # cut's rim, which rides its own side alone, and so steps from arm to trunk inside itself: 7 such faces a side
        # drew out to 0.22 m when the gunner reached for his grip
        seam = straddle
        if not seam:
            return
        seam_set = set(seam)
        # the kept face across each edge, by POSITION (the shell is split at uv seams)
        kept = {}
        for f in bm.faces:
            if f in seam_set or f in doomed:
                continue
            for e in f.edges:
                kept.setdefault(frozenset((key(e.verts[0]), key(e.verts[1]))), f)

        tally = {}

        def close(S, inward, lose, inset=ARMPIT_INSET_M, other=None, loose=False):
            # an edge is this side's when both its ends are, or (round 3) when one is and the other is NEITHER side's
            # (a vertex no side carries by half), or, for the arm (`loose`), when both are neither's: left out, those
            # edges stayed open, and the arm let down showed the sky through the top of the observer's right shoulder
            edges = []
            for f in seam:
                vs = list(f.verts)
                for a, b in ((vs[0], vs[1]), (vs[1], vs[2]), (vs[2], vs[0])):
                    mine = (a in S) + (b in S); theirs = (a in other) + (b in other)
                    if frozenset((key(a), key(b))) in kept and key(a) != key(b) and S is A:
                        kind = "".join(sorted(("A" if v in A else "B" if v in B else "N") for v in (a, b)))
                        tally[kind] = tally.get(kind, 0) + 1
                    if theirs == 0 and (mine == 2 or mine == 1 or (loose and mine == 0)) and key(a) != key(b):
                        k = frozenset((key(a), key(b)))
                        if k in kept:
                            edges.append((a, b, kept[k]))
            if not edges:
                return 0, 0
            parent = {}

            def find(x):
                while parent.setdefault(x, x) != x:
                    parent[x] = parent[parent[x]]; x = parent[x]
                return x
            for a, b, _f in edges:
                parent[find(key(a))] = find(key(b))

            def own_only(v):
                for g_ in lose:
                    if g_ in v[dl]:
                        del v[dl][g_]
                tot = sum(v[dl].values())
                for g_ in list(v[dl].keys()):
                    v[dl][g_] = v[dl][g_] / tot
            twin = {}
            # the cut's own rim rides its own side alone, wherever it is (a rim vertex inside the joint's free radius
            # kept 45 % of the other side, and its collar drew out 0.12 m)
            rim = {key(v) for a, b, _f in edges for v in (a, b)}
            for v in bm.verts:
                if key(v) in rim and v in S:
                    own_only(v)
            for a, b, _f in edges:
                for v in (a, b):
                    if key(v) not in twin:
                        twin[key(v)] = bm.verts.new(v.co + inward(v.co) * inset, v)
                        own_only(twin[key(v)])
            comps = {}
            for a, b, f in edges:
                comps.setdefault(find(key(a)), []).append((a, b, f))
            made = 0
            recolour = 0
            for comp in comps.values():
                ks = {key(v) for a, b, _f in comp for v in (a, b)}
                if len(ks) < 3:
                    continue
                c = bm.verts.new(sum((twin[k].co for k in ks), Vector()) / len(ks), twin[next(iter(ks))])
                tot = {}
                for k in ks:
                    for g_, w_ in twin[k][dl].items():
                        tot[g_] = tot.get(g_, 0.0) + w_ / len(ks)
                c[dl].clear()
                for g_, w_ in tot.items():
                    if w_ > 1e-5:
                        c[dl][g_] = w_
                uvs = [sum((l[uvl].uv for l in f.loops), Vector((0.0, 0.0))) / len(f.loops) for _a, _b, f in comp]
                if px is not None:
                    # one tone a cap (round 4): a cap face coloured from a neighbour on the carrier's black strap drew
                    # a black patch 2.5 x 5 cm in the crease of the observer's shoulder. A face whose texel is more
                    # than ARMPIT_CAP_TONE_L from its cap's median L* takes the median face's uv
                    Ls = [tone(uv) for uv in uvs]
                    mid = sorted(range(len(Ls)), key=lambda i_: Ls[i_])[len(Ls) // 2]
                    for i_ in range(len(uvs)):
                        if abs(Ls[i_] - Ls[mid]) > ARMPIT_CAP_TONE_L:
                            uvs[i_] = uvs[mid]; recolour += 1
                for (a, b, f), uv in zip(comp, uvs):
                    ta, tb = twin[key(a)], twin[key(b)]
                    for tri in ((a, b, tb), (a, tb, ta), (ta, tb, c)):
                        try:
                            nf = bm.faces.new(tri, f)
                        except ValueError:
                            continue
                        for l in nf.loops:
                            l[uvl].uv = uv
                        made += 1
            if recolour:
                report.append(f"{tag}: {recolour} cap edges recoloured to their cap's median tone")
            return len(twin), made
        banded = 0
        if band_over is not None:
            # over the joint the cut faces STAY, as the trunk's: a copy of each with its arm-side vertices doubled and
            # given the weights of that face's nearest trunk vertex. Without them the arm let down from the sculpt's
            # raised hold opened a mouth between the collar and the shoulder that showed the sky (the "white patch" on
            # the observer's right shoulder, rounds 2 and 3): a cut along a line of contact has two open ends, and no
            # collar or lid closes those. The copies ride the trunk alone, so they do not stretch.
            dup = {}
            for f in seam:
                if sum((v.co.z for v in f.verts), 0.0) / len(f.verts) < band_over:
                    continue
                own = [v for v in f.verts if v in B]
                if not own:
                    continue
                vs = []
                for v in f.verts:
                    if v in B:
                        vs.append(v)
                    else:
                        if key(v) not in dup:
                            dup[key(v)] = bm.verts.new(v.co, min(own, key=lambda b_: (b_.co - v.co).length))
                        vs.append(dup[key(v)])
                try:
                    nf = bm.faces.new(vs, f)
                except ValueError:
                    continue
                for l_new, l_old in zip(nf.loops, f.loops):
                    l_new[uvl].uv = l_old[uvl].uv
                banded += 1
            report.append(f"{tag}: {banded} cut faces over the joint kept as the trunk's")
        ta_, fa_ = close(A, inward_a, b_gi, other=B, loose=True)
        tb_, fb_ = close(B, inward_b, a_gi, inset_b, other=A)
        report.append(f"{tag}: cut edges by their ends' sides {dict(sorted(tally.items()))}")
        doomed.update(seam)
        parted = 0
        for v in bm.verts:
            a_w, b_w = wa(v), wb(v)
            if a_w <= 1e-5 or b_w <= 1e-5:
                continue
            x = min(1.0, max(0.0, ((v.co - joint).length - free) / ARMPIT_BLEND_M))
            k = 1.0 - x * x * (3.0 - 2.0 * x)
            if k >= 1.0:
                continue
            for g_ in (b_gi if a_w >= b_w else a_gi):
                if g_ in v[dl]:
                    v[dl][g_] = v[dl][g_] * k
            tot = sum(v[dl].values())
            for g_ in list(v[dl].keys()):
                v[dl][g_] = v[dl][g_] / tot
            parted += 1
        report.append(f"{tag}: {len(seam)} seam faces, {ta_} + {tb_} twins, {fa_} + {fb_} faces, {parted} vertices parted")

    for side in ("R", "L"):
        r = RIG_SIDE[side]
        sh = Vector(J["shoulder"][side]) + slot; el = Vector(J["elbow"][side]) + slot; wr = Vector(J["wrist"][side]) + slot
        # the trunk's lid goes ARMPIT_POCKET_M in, a hollow the arm's own closed end turns in (at 15 mm that end stood
        # inside the trunk)
        part(f"armpit {side}", (f"upperarm_{r}", f"forearm_{r}", f"hand_{r}"), _TRUNK, sh, ARMPIT_FREE_M, toward_segment(sh, el), to_trunk,
             inset_b=ARMPIT_POCKET_M, band_over=sh.z)
        part(f"elbow {side}", (f"forearm_{r}", f"hand_{r}"), (f"upperarm_{r}",), el, ELBOW_FREE_M, toward_segment(el, wr), toward_segment(sh, el))
    if doomed:
        bmesh.ops.delete(bm, geom=list(doomed), context="FACES")
    bm.normal_update()
    bm.to_mesh(me); bm.free()
    me.update()
    log(f"{prefix}: armpits cut -- " + "; ".join(report))


def _split_roles(ob, prefix, cls, roles, co, vest_skirt_only=False):
    """One object per role: `weapon` (the gun), `boot`, `face`, `uniform` (everything else, the hands included).

    The gun is fused to the vest and the fists, so the faces along that line (one gun vertex, one not) belong to both
    surfaces. They go to the WEAPON mesh whole, where every vertex rides the gun's bone (the carbine is rigid, skirt
    included: no sliver stretches when it leaves the vest), and to the UNIFORM mesh as well, with each gun-side vertex
    collapsed onto its face's nearest body vertex: the vest stays closed where the gun was, and at rest the two copies
    coincide exactly, same bytes, same texels, so nothing shows. Measured need: with the skirt left in `uniform`, the
    first motion-pass run tore it 0.75 m; with the skirt rigid on the gun and no copy, `fire` opened a one-ring hole."""
    me = ob.data
    nV = len(me.vertices)
    vclass = np.full(nV, 3, np.int8)   # 0 weapon 1 boot 2 face 3 uniform
    vclass[cls["boot"]] = 1
    face = cls["skin"] & (co[:, 2] > 1.40 / 1.78 * co[:, 2].max())
    vclass[face] = 2
    gun = roles["gun"]
    vclass[gun] = 0
    polys = np.empty(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", polys); polys = polys.reshape(-1, 3)
    fc = vclass[polys]
    any_gun = (fc == 0).any(1); all_gun = (fc == 0).all(1)
    # the body roles: the majority of a face's NON-gun vertices
    body_major = np.array([np.bincount(f[f != 0], minlength=4).argmax() if (f != 0).any() else 0 for f in fc])
    # The cut's leavings: a small island on the BODY side that the seam cut set loose (a scrap of the stock's pocket, a
    # strap's end on the fist) sits on the gun or the fist at rest, 3.5-6 cm from the body it is skinned to, and swings
    # with the spine when the rifle leaves (the census of 1 Nov: 12-69 vertices each, three in idle, twelve in fire).
    loose = roles["debris"].copy()
    parent = list(range(nV))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    weld = {}
    for i, pos in enumerate(np.round(co, 5)):
        k = tuple(pos)
        if k in weld:
            parent[find(i)] = find(weld[k])
        else:
            weld[k] = i
    for t in polys:
        parent[find(t[0])] = find(t[1]); parent[find(t[1])] = find(t[2])
    comp = np.array([find(i) for i in range(nV)]); sizes = np.bincount(comp)
    hand_any_ = np.zeros(nV, bool)
    for h_ in roles["hand"].values():
        hand_any_ |= h_
    big_co = co[(sizes[comp] >= BODY_ISLAND_VERTS) & (vclass != 0) & ~hand_any_]   # the body: not the gun the scrap lies on
    for c_id in np.unique(comp[(sizes[comp] < SMALL_ISLAND_VERTS) & (vclass != 0) & ~hand_any_]):
        idx = np.nonzero(comp == c_id)[0]
        if gun[idx].any() or hand_any_[idx].any():
            continue
        gap = min(np.sqrt(((big_co[None] - co[idx[i:i + 32], None]) ** 2).sum(-1)).min() for i in range(0, len(idx), 32))
        if gap > DEBRIS_GAP_M:
            loose[idx] = True
    if loose.any():
        log(f"{prefix}: {int(loose.sum())} vertices of {len(np.unique(comp[loose]))} loose islands (over {DEBRIS_GAP_M * 100:.0f} cm from the body at rest) deleted")
    live = ~loose[polys].any(1)          # loose debris goes to no role: deleted
    weapon_faces = any_gun
    if vest_skirt_only:
        # a row's `gun_skirt_vest_only`: a skirt face with a sleeve, cuff, glove or skin vertex is not the weapon's
        cloth = cls["khaki"] | cls["brown"] | cls["glove"] | cls["skin"] | hand_any_
        weapon_faces = all_gun | (any_gun & ~cloth[polys].any(1))
        log(f"{prefix}: {int((any_gun & ~weapon_faces & live).sum())} skirt faces with a sleeve, glove or skin vertex kept off the weapon mesh")
    sets = {
        "weapon": np.nonzero(weapon_faces & live)[0],
        "boot": np.nonzero(~all_gun & live & (body_major == 1))[0],
        "face": np.nonzero(~all_gun & live & (body_major == 2))[0],
        "uniform": np.nonzero(~all_gun & live & (body_major == 3))[0],
    }
    gun_bone = f"{prefix}_forearm_R"
    parts = []
    for role in ("weapon", "boot", "face", "uniform"):
        keep = sets[role]
        if len(keep) == 0:
            continue
        part = ob.copy(); part.data = ob.data.copy(); part.name = f"{prefix}_{role}"
        bpy.context.collection.objects.link(part)
        pme = part.data
        if role == "weapon":
            # every vertex of the weapon mesh rides the gun's bone: rigid, the skirt and the fused finger faces included
            for vg in part.vertex_groups:
                vg.remove(list(range(nV)))
            part.vertex_groups[gun_bone].add(list(range(nV)), 1.0, "REPLACE")
        else:
            # a gun-side vertex of a skirt face takes its face's nearest body vertex: position and weights
            skirt = keep[any_gun[keep]]
            moved = kept = 0
            hand_any = np.zeros(nV, bool)
            for h in roles["hand"].values():
                hand_any |= h
            for fi in skirt:
                f = polys[fi]
                body = [v for v in f if vclass[v] != 0]
                on_hand = any(hand_any[v] for v in body)
                for v in f:
                    if vclass[v] != 0:
                        continue
                    tgt = min(body, key=lambda b: np.linalg.norm(co[v] - co[b]))
                    if on_hand:
                        # the fist's grip face: the gun-side vertex stays where it is, on the hand's bone, which the hold
                        # keeps exactly on the weapon; the face is the palm's contact and keeps the hand one piece
                        kept += 1
                    else:
                        pme.vertices[v].co = pme.vertices[tgt].co
                        moved += 1
                    for vg in part.vertex_groups:
                        vg.remove([int(v)])
                    for g in pme.vertices[tgt].groups:
                        part.vertex_groups[g.group].add([int(v)], g.weight, "REPLACE")
            if moved or kept:
                log(f"{prefix}: {role}: {moved} gun-side skirt vertices collapsed onto the body, {kept} kept in place on the fists")
        bm = bmesh.new(); bm.from_mesh(pme); bm.faces.ensure_lookup_table()
        keep_set = set(int(i) for i in keep)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in keep_set], context="FACES")
        bm.to_mesh(pme); bm.free()
        if role == "uniform":
            _islands_follow_body(part, prefix)
            _clean_fist_slivers(part, prefix)
        part["rl_role"] = role
        parts.append(part)
        log(f"{prefix}: role {role}: {len(pme.polygons)} tris")
    bpy.data.objects.remove(ob, do_unlink=True)
    return parts


SLIVER_LONG_M, SLIVER_THIN_M = 0.025, 0.0025   # a sliver: longest edge over 25 mm, height under 2.5 mm
SLIVER_NEAR_FIST_M = 0.12     # ...with a vertex this close to a fist's centre
SLIVER_COLLAPSE_M = 0.008     # a sliver's shortest edge under this is collapsed (a needle)
SLIVER_MAX_PER_FIST, SLIVER_MAX_LONG_M = 3, 0.040   # what is allowed to remain (the review of 9 Nov, N1): build refused
RIM_NEAR_FIST_M, RIM_MAX_OPEN = 0.06, 4   # B2 (round 5): welded EXPOSED open edges within this of a fist, at most this many
RIM_SEALED_M = 0.004          # ...an open edge inside the gun or this close to its surface is the parting line the gun closes


def _fist_slivers(bm, centres):
    """Faces of `bm` (triangles) within SLIVER_NEAR_FIST_M of any of `centres` that are slivers."""
    out = []
    for f in bm.faces:
        if len(f.verts) != 3:
            continue
        p = [v.co for v in f.verts]
        if min(min((q - c).length for q in p) for c in centres) > SLIVER_NEAR_FIST_M:
            continue
        L = [(p[1] - p[0]).length, (p[2] - p[1]).length, (p[0] - p[2]).length]
        area = (p[1] - p[0]).cross(p[2] - p[0]).length / 2
        if max(L) > SLIVER_LONG_M and 2 * area / max(L) < SLIVER_THIN_M:
            out.append(f)
    return out


def _clean_fist_slivers(part, prefix):
    """N1 (the review of 9 Nov): the fused grip, parted from the gun, left an OPEN rim of long thin triangles at each fist
    that tore into needles in close-up. Near each fist: the open rims are capped (holes filled, then beautified), then each
    remaining sliver goes -- a needle has its short edge collapsed, an interior one has its long edge flipped, and one on
    the rim has its apex welded onto its long edge; no face is ever deleted (round 5). The build is refused if a fist keeps more than SLIVER_MAX_PER_FIST slivers or one over SLIVER_MAX_LONG_M."""
    me = part.data
    names, W = _weights(part)
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    # the fists by ROLE (round 5): the firing fist holds the grip (anatomical R, so rig hand_L on this rig), the support
    # fist the handguard (anatomical L, rig hand_R) -- the order every reading below is logged and gated in
    centres, roles_ = [], []
    for role_, anat in (("firing", "R"), ("support", "L")):
        bone_ = f"{prefix}_hand_{RIG_SIDE[anat]}"
        if bone_ in names:
            dom_ = W[:, names.index(bone_)] >= 0.5
            if dom_.any():
                centres.append(Vector(co[dom_].mean(0))); roles_.append(f"{role_} (rig {bone_[-6:]})")
    if not centres:
        return
    bm = bmesh.new(); bm.from_mesh(me)
    near = lambda v: min((v.co - c).length for c in centres) <= SLIVER_NEAR_FIST_M  # noqa: E731
    before = len(_fist_slivers(bm, centres))
    # WELD first (round 5, the review of 9 Nov): the remesh is split at every UV seam, so a seam reads as two open edges.
    # UVs live on the loops in Blender, so the weld keeps them. Only coincident vertices whose SKIN WEIGHTS match are
    # merged (B4, the round-5 review): a blind weld re-bound 11-13 firing-hand vertices to the support forearm, and a
    # 75-86 mm spike stood off every support fist in the aimed clips. Twins with different weights stay apart (and count
    # as rim, which they are: they part when the pose moves the two bones).
    dl = bm.verts.layers.deform.active
    wkey = lambda v: tuple(sorted((g, round(w, 4)) for g, w in v[dl].items() if w > 1e-4)) if dl else ()  # noqa: E731
    pairs = bmesh.ops.find_doubles(bm, verts=list(bm.verts), dist=1e-5)["targetmap"]
    same = {v: t for v, t in pairs.items() if wkey(v) == wkey(t)}
    log(f"{prefix}: weld -- {len(same)} of {len(pairs)} coincident vertices merged ({len(pairs) - len(same)} kept apart: "
        f"their skin weights differ)")
    bmesh.ops.weld_verts(bm, targetmap=same)
    rim = [e for e in bm.edges if e.is_boundary and near(e.verts[0]) and near(e.verts[1])]
    if rim:
        filled = bmesh.ops.holes_fill(bm, edges=rim, sides=0)["faces"]
        if filled:
            tri = bmesh.ops.triangulate(bm, faces=filled)["faces"]
            inner = list({e for f in tri for e in f.edges if not e.is_boundary})
            bmesh.ops.beautify_fill(bm, faces=tri, edges=inner)
    for _ in range(6):
        sl = _fist_slivers(bm, centres)
        if not sl:
            break
        for f in sl:
            if not f.is_valid:
                continue
            edges = sorted(f.edges, key=lambda e: e.calc_length())
            # a rim face is never deleted (round 4 deleted them and widened the hole the lead saw): it is collapsed or left
            if edges[0].calc_length() < SLIVER_COLLAPSE_M:
                bmesh.ops.collapse(bm, edges=[edges[0]], uvs=True)
            elif edges[-1].is_manifold:
                bmesh.ops.rotate_edges(bm, edges=[edges[-1]], use_ccw=False)
            else:
                # a needle ON the rim, both short sides too long to collapse: its apex is under SLIVER_THIN_M off the
                # long edge, so the long edge is split under the apex and the apex welded there (moved by under 2.5 mm).
                # The face goes, and the rim runs through the apex instead: no hole opens.
                e = edges[-1]
                apex = next(v for v in f.verts if v not in e.verts)
                a_, b_ = e.verts
                ab = b_.co - a_.co
                t = max(0.05, min(0.95, (apex.co - a_.co).dot(ab) / ab.length_squared))
                _e2, mid = bmesh.utils.edge_split(e, a_, t)
                bmesh.ops.pointmerge(bm, verts=[apex, mid], merge_co=mid.co.copy())
                bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=list(bm.edges))
        bm.faces.ensure_lookup_table()
    left = _fist_slivers(bm, centres)
    per = [sum(1 for f in left if min((v.co - c).length for v in f.verts) <= SLIVER_NEAR_FIST_M) for c in centres]
    # an open edge that lies on the gun (inside it, or within RIM_SEALED_M of its surface) is the parting line the gun
    # closes; the rest are EXPOSED, what the lead saw torn
    from mathutils.bvhtree import BVHTree
    wob = bpy.data.objects.get(f"{prefix}_weapon")
    wbvh = BVHTree.FromPolygons([v.co.copy() for v in wob.data.vertices], [tuple(p_.vertices) for p_ in wob.data.polygons]) if wob else None

    def sealed(e):
        if wbvh is None:
            return False
        m_ = (e.verts[0].co + e.verts[1].co) / 2
        loc, nor, _i, d = wbvh.find_nearest(m_)
        return loc is not None and (d <= RIM_SEALED_M or (m_ - loc).dot(nor) < 0)
    open_ = [sum(1 for e in bm.edges if e.is_boundary and max((v.co - c).length for v in e.verts) <= RIM_NEAR_FIST_M and not sealed(e))
             for c in centres]
    if os.environ.get("RIM_DEBUG"):
        from mathutils.bvhtree import BVHTree
        wob = bpy.data.objects.get(f"{prefix}_weapon")
        if wob is not None:
            wbvh = BVHTree.FromPolygons([v.co.copy() for v in wob.data.vertices], [tuple(p_.vertices) for p_ in wob.data.polygons])
            for ci, c in enumerate(centres):
                es = [e for e in bm.edges if e.is_boundary and max((v.co - c).length for v in e.verts) <= RIM_NEAR_FIST_M]
                inside = near_g = 0
                for e in es:
                    m_ = (e.verts[0].co + e.verts[1].co) / 2
                    loc, nor, _i, d = wbvh.find_nearest(m_)
                    if loc is not None and (m_ - loc).dot(nor) < 0:
                        inside += 1
                    if loc is not None and d < 0.004:
                        near_g += 1
                log(f"  fist {ci}: {len(es)} open edges near it, {inside} inside the gun, {near_g} within 4 mm of its surface")
        bnd = [e for e in bm.edges if e.is_boundary and min(max((v.co - c).length for v in e.verts) for c in centres) <= RIM_NEAR_FIST_M]
        seen = set()
        for e0 in bnd:
            if e0 in seen:
                continue
            comp, stack = [], [e0]
            while stack:
                e = stack.pop()
                if e in seen:
                    continue
                seen.add(e); comp.append(e)
                for v in e.verts:
                    for e2 in v.link_edges:
                        if e2.is_boundary and e2 not in seen:
                            stack.append(e2)
            deg = {}
            for e in comp:
                for v in e.verts:
                    deg[v] = deg.get(v, 0) + 1
            far = max(min((v.co - c).length for c in centres) for v in deg)
            log(f"  rim component: {len(comp)} edges, closed {all(d == 2 for d in deg.values())}, farthest vertex {far * 100:.1f} cm, "
                f"length {sum(e.calc_length() for e in comp) * 100:.1f} cm")
    total_ = [sum(1 for e in bm.edges if e.is_boundary and max((v.co - c).length for v in e.verts) <= RIM_NEAR_FIST_M)
              for c in centres]
    log(f"{prefix}: open edges within {RIM_NEAR_FIST_M * 100:.0f} cm of each fist after the weld and the fill, EXPOSED of all: "
        + ", ".join(f"{r_} {x_} of {t_}" for r_, x_, t_ in zip(roles_, open_, total_)))
    for r_, x_ in zip(roles_, open_):
        if x_ > RIM_MAX_OPEN:
            raise SystemExit(f"{prefix}: the {r_} fist keeps {x_} exposed open edges within {RIM_NEAR_FIST_M} m "
                             f"(allowed {RIM_MAX_OPEN})")
    longest = max((max(e.calc_length() for e in f.edges) for f in left), default=0.0)
    _repair_bridged_uvs(bm, centres, prefix)
    bm.to_mesh(me); bm.free(); me.update()
    log(f"{prefix}: fist slivers {before} -> {len(left)} (per fist {per}, longest {longest * 1000:.0f} mm), {len(rim)} rim edges capped")
    if max(per) > SLIVER_MAX_PER_FIST or longest > SLIVER_MAX_LONG_M:
        raise SystemExit(f"{prefix}: a fist keeps {max(per)} slivers, the longest {longest * 1000:.0f} mm "
                         f"(allowed {SLIVER_MAX_PER_FIST}, {SLIVER_MAX_LONG_M * 1000:.0f} mm)")


UV_BRIDGE_RATIO = 4.0         # a face whose uv edge runs this many times the mesh's median uv-per-metre spans two islands


def _repair_bridged_uvs(bm, centres, prefix):
    """B3 (round 5): the weld before the rim fill joins the remesh's UV-seam twins, so a flipped edge, a collapsed needle
    or a filled hole near a fist can make a triangle whose three loops sit in DIFFERENT uv islands: its uv triangle spans
    the atlas, and its texels are whatever lies between (23% of the support glove read the gun's black, L* 0-12). Each
    such face (any uv edge over UV_BRIDGE_RATIO x the mesh's median uv length per metre) takes, on all three loops, the
    uv centroid of a neighbour that is not bridged: that neighbour's own colour."""
    uvl = bm.loops.layers.uv.active
    if uvl is None:
        return
    ratios = []
    for f in bm.faces:
        for lp in f.loops:
            l3 = (lp.vert.co - lp.link_loop_next.vert.co).length
            if l3 > 1e-5:
                ratios.append((lp[uvl].uv - lp.link_loop_next[uvl].uv).length / l3)
    med = float(np.median(ratios)) if ratios else 0.0
    near = lambda f: min(min((v.co - c).length for c in centres) for v in f.verts) <= SLIVER_NEAR_FIST_M * 1.5  # noqa: E731

    def bridged(f):
        for lp in f.loops:
            l3 = max((lp.vert.co - lp.link_loop_next.vert.co).length, 1e-4)
            if (lp[uvl].uv - lp.link_loop_next[uvl].uv).length / l3 > UV_BRIDGE_RATIO * med:
                return True
        return False
    bad = [f for f in bm.faces if near(f) and bridged(f)]
    badset = set(bad)
    fixed = 0
    for f in bad:
        nb = [g for e in f.edges for g in e.link_faces if g is not f and g not in badset]
        if not nb:
            continue
        g = max(nb, key=lambda g_: g_.calc_area())
        c = sum((lp[uvl].uv for lp in g.loops), Vector((0.0, 0.0))) / len(g.loops)
        for lp in f.loops:
            lp[uvl].uv = c
        fixed += 1
    log(f"{prefix}: {len(bad)} faces near the fists bridged two uv islands, {fixed} given a neighbour's uv")


def _islands_follow_body(part, prefix):
    """Every small island of the finished `uniform` mesh (welded by position) moves as ONE piece with the body vertex
    nearest it: one weight row, copied. The seam cuts set scraps loose that sit 1.2-2.0 cm off the body at rest with
    weights of their own (a belt pouch on the spine alone against a belt that follows the pelvis), and in fire and kneel
    they parted 7.9-8.4 cm: the floating olive specks beside the torso (the review of 9 Nov, B1; `probe_islands.py`).
    A fist (hand-dominant) keeps its own rigid weights."""
    me = part.data
    n = len(me.vertices)
    if n == 0:
        return
    co = np.empty(n * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    names, W = _weights(part)
    hand_cols = [i for i, nm in enumerate(names) if nm in (f"{prefix}_hand_L", f"{prefix}_hand_R")]
    dom_hand = np.isin(W.argmax(1), hand_cols) & (W.max(1) > 0)
    parent = np.arange(n)

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    key = {}
    for i, k in enumerate(map(tuple, np.round(co, 5))):
        if k in key:
            parent[find(i)] = find(key[k])
        else:
            key[k] = i
    polys = np.empty(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", polys); polys = polys.reshape(-1, 3)
    for t in polys:
        parent[find(t[0])] = find(t[1]); parent[find(t[1])] = find(t[2])
    comp = np.array([find(i) for i in range(n)]); sizes = np.bincount(comp)
    # the body an island may follow includes the fists: a scrap on a glove that followed the nearest SLEEVE vertex stayed
    # with the forearm when the fist rolled round the handguard, a sliver between them (review, 9 Nov, N1)
    body = np.nonzero(sizes[comp] >= BODY_ISLAND_VERTS)[0]
    if len(body) == 0:
        return
    moved = pieces = 0
    for c_id in np.unique(comp[sizes[comp] < ISLAND_FOLLOW_VERTS]):
        idx = np.nonzero(comp == c_id)[0]
        if dom_hand[idx].any():
            continue
        dmin, j = np.inf, -1
        for i in idx:
            d = np.linalg.norm(co[body] - co[i], axis=1); k = int(np.argmin(d))
            if d[k] < dmin:
                dmin, j = float(d[k]), int(body[k])
        W[idx, :] = W[j, :]
        moved += len(idx); pieces += 1
    if moved:
        _set_weights(part, names, W)
        log(f"{prefix}: uniform: {moved} vertices of {pieces} small islands follow the body vertex nearest them (one weight row each)")


# ---------------------------------------------------------------------------
# the hands' stations, written after the export from the file's own nodes
# ---------------------------------------------------------------------------

def _bl_to_gl(v):
    return np.array([v[0], v[2], -v[1]], float)


def _q_from_cols(x, y, z):
    M = Matrix(((x[0], y[0], z[0]), (x[1], y[1], z[1]), (x[2], y[2], z[2])))
    q = M.to_quaternion()
    return [q.x, q.y, q.z, q.w]


def _read_glb(path):
    with open(path, "rb") as fh:
        data = fh.read()
    magic, version, length = struct.unpack_from("<III", data, 0)
    jlen, jtype = struct.unpack_from("<II", data, 12)
    js = json.loads(data[20:20 + jlen])
    blen, btype = struct.unpack_from("<II", data, 20 + jlen)
    bin_ = data[28 + jlen:28 + jlen + blen]
    return js, bin_


def _write_glb(path, js, bin_):
    jb = json.dumps(js, separators=(",", ":")).encode()
    jb += b" " * ((4 - len(jb) % 4) % 4)
    bb = bin_ + b"\0" * ((4 - len(bin_) % 4) % 4)
    total = 12 + 8 + len(jb) + 8 + len(bb)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, total))
        fh.write(struct.pack("<II", len(jb), 0x4E4F534A)); fh.write(jb)
        fh.write(struct.pack("<II", len(bb), 0x004E4942)); fh.write(bb)


def _node_world(js, idx, cache):
    if idx in cache:
        return cache[idx]
    n = js["nodes"][idx]
    t = n.get("translation", [0, 0, 0]); r = n.get("rotation", [0, 0, 0, 1]); s = n.get("scale", [1, 1, 1])
    q = Quaternion((r[3], r[0], r[1], r[2]))
    local = Matrix.Translation(t) @ q.to_matrix().to_4x4() @ Matrix.Diagonal((*s, 1.0))
    parent = next((i for i, m in enumerate(js["nodes"]) if idx in m.get("children", [])), None)
    world = (_node_world(js, parent, cache) @ local) if parent is not None else local
    cache[idx] = world
    return world


def _stamp_extras(path, team_id, figures, gun_tris, hand_tris):
    """`extras.rl_hands` (the hold's contract, hands.ts) and `extras.rl_skinned`, from the exported file's own nodes."""
    js, bin_ = _read_glb(path)
    names = {n.get("name"): i for i, n in enumerate(js["nodes"])}
    cache = {}
    weapons, stations, figure_stations = {}, None, {}
    for prefix, J in figures.items():
        g = J["gun"]
        origin = _bl_to_gl(g["centre"]); ax = _bl_to_gl(g["axis"]); up = _bl_to_gl(g["up"]); side = np.cross(ax, up)
        q = _q_from_cols(ax, up, side)
        Wf = Matrix.Translation(origin.tolist()) @ Quaternion((q[3], q[0], q[1], q[2])).to_matrix().to_4x4()
        root = _node_world(js, names[f"{prefix}_root"], cache)
        rt = root.to_translation(); rq = root.to_quaternion()
        weapons[prefix] = dict(origin=[round(float(x), 6) for x in origin], q=[round(float(x), 8) for x in q],
                               root=dict(t=[round(float(x), 6) for x in rt], r=[round(float(x), 8) for x in (rq.x, rq.y, rq.z, rq.w)]))
        # GH-1573: every man's own stations (his fists are sculpted on HIS carbine, at his girth); `stations` stays the
        # first man's, as before, for a reader that predates `figure_stations` (hands.ts reads the man's own row first)
        own = {}
        for key, side_ in (("grip", "R"), ("support", "L")):
            hw = _node_world(js, names[f"{prefix}_hand_{RIG_SIDE[side_]}"], cache)
            want = _bl_to_gl(J["wrist"][side_] + np.array(J["slot"]))
            miss = float(np.linalg.norm(np.array(hw.to_translation()[:]) - want))
            log(f"{prefix} hand {side_}: exported node at {np.round(hw.to_translation()[:], 4)}, measured wrist {np.round(want, 4)}, miss {miss * 1000:.2f} mm")
            if miss > 0.002:
                raise SystemExit("the exported hand bone is not where the wrist was measured: the axis conversion is wrong")
            st = Wf.inverted() @ hw
            R = st.to_3x3(); t = st.to_translation()
            own[key] = dict(R=[[round(float(R[i][j]), 8) for j in range(3)] for i in range(3)],
                            t=[round(float(x), 6) for x in t], ref=[0.0, 0.0, 0.0], x_ref=0.0, bone_side=RIG_SIDE[side_])
        figure_stations[prefix] = own
        if stations is None:
            stations = own
    scene = js["scenes"][0]
    ex = scene.setdefault("extras", {})
    ex["rl_hands"] = dict(
        version=2, source="meshy", base="skinned-import", triangles={"living": hand_tris, "fist": None},
        glove=list(GLOVE_TEXEL[team_id]), stations=stations, figure_stations=figure_stations, weapons=weapons,
        part=dict(triangles=int(gun_tris), butt_x=round(-float(next(iter(figures.values()))["gun"]["length"]) / 2, 6)),
    )
    if "pocket" in SOURCES[team_id]:
        ex["rl_hands"]["pocket"] = [float(x) for x in SOURCES[team_id]["pocket"]]
    if "support_inset" in SOURCES[team_id]:
        ex["rl_hands"]["support_inset"] = float(SOURCES[team_id]["support_inset"])
    if team_id in GEAR_FRAMES:
        ex["rl_gear"] = dict(version=1, figures=GEAR_FRAMES[team_id])
    if team_id in AT_TEAM_POINTS:
        # what the motion pass (motion/at-team.ts) reads of the launcher, the tripod and the glasses (at_team_gear.extras)
        ex["rl_at_team"] = AT_TEAM_POINTS[team_id]
    if team_id in MORTAR_POINTS:
        # what the motion pass (motion/mortar-crew.ts) reads of the props: glTF metres, team frame for `set`, each
        # carried part's own frame otherwise (mortar_team_part.py's points.json), and the round's dimensions
        ex["rl_mortar"] = dict(version=1, **MORTAR_POINTS[team_id])
    ex["rl_skinned"] = dict(version=1, figures=sorted(figures), task=SOURCES[team_id]["task"], binding="smooth")
    review = next(iter(figures.values())).get("gun_len_review")
    if review:
        ex["rl_skinned"]["gun_len_review"] = review
    _write_glb(path, js, bin_)
    log(f"{team_id}: rl_hands (source meshy) and rl_skinned stamped; grip station t {stations['grip']['t']}, support t {stations['support']['t']}")




# --- the glove's tone (spec 1.5, the validator's rule: dE76 >= 15 to the sleeve, the vest and the weapon; L* 30-48;
# C* <= 30). Meshy baked "dark brown gloves" as a saturated orange-brown (lit L* 35 C* 53, shadow L* 18 C* 34; the
# fist's inside is baked dark, mean L* 14), and its uniform as khaki (L* 40, C* 20, hue 85) rather than the bible's
# olive. The approved coyote limestone.7 (L* 42, C* 16) sits dE 7 from that khaki, so it cannot pass here; a dark
# brown does: GLOVE_TARGET_LAB is dE 17 from the sleeve, 36 from the vest, 26 from the carbine. The glove texels keep
# GLOVE_KEEP of their own variation about that mean. Texture only: no vertex moves.
GLOVE_RETINT = True           # the lead's colours (1 Nov round 2): RETINT below. The stripes of the first try were the cap fans.


def _lab_to_rgb(lab):
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    fy = (L + 16) / 116; fx = fy + a / 500; fz = fy - b / 200
    finv = lambda t: np.where(t ** 3 > 0.008856, t ** 3, (t - 16 / 116) / 7.787)  # noqa: E731
    X = finv(fx) * 0.95047; Y = finv(fy); Z = finv(fz) * 1.08883
    r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z; g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z; bb = 0.0557 * X - 0.2040 * Y + 1.0570 * Z
    lin = np.clip(np.stack([r, g, bb], -1), 0, 1)
    return np.where(lin <= 0.0031308, 12.92 * lin, 1.055 * np.power(lin, 1 / 2.4) - 0.055)


def _face_mask(me, uv, vmask, W_, H_, min_verts=2):
    """Texels under the faces with at least `min_verts` vertices (a majority by default) in `vmask`, on a W_ x H_ atlas
    (Blender rows, v up)."""
    polys = np.empty(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", polys); polys = polys.reshape(-1, 3)
    faces = polys[vmask[polys].sum(1) >= min_verts]
    mask = np.zeros((H_, W_), bool)
    for f in faces:
        t = uv[f] * np.array([W_, H_])
        x0, y0 = np.floor(t.min(0)).astype(int); x1, y1 = np.ceil(t.max(0)).astype(int)
        x0, y0 = max(x0 - 1, 0), max(y0 - 1, 0); x1, y1 = min(x1 + 1, W_ - 1), min(y1 + 1, H_ - 1)
        if x1 <= x0 or y1 <= y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = t
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-9:
            continue
        l1 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / d
        l2 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / d
        l3 = 1 - l1 - l2
        mask[y0:y1 + 1, x0:x1 + 1] |= (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
    return mask


def _face_fields(me, uv, fields, W_, H_):
    """Every face of `me` rasterised on a W_ x H_ atlas (Blender rows, v up), each per-vertex array in `fields`
    interpolated across it by barycentric weight (B3, the review of 9 Nov): returns (covered (H_, W_) bool, [field (H_, W_)
    float32 per input]). A texel inside two faces takes the LARGER value of each field."""
    polys = np.empty(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", polys); polys = polys.reshape(-1, 3)
    return _raster(uv[polys], [fv[polys] for fv in fields], W_, H_)


def _raster(face_uv, face_vals, W_, H_):
    """`_face_fields` on explicit per-face corners: face_uv (F, 3, 2) in [0, 1], each of face_vals (F, 3). Overlaps take
    the larger value: Meshy's atlas maps some fist faces and the gun faces they were sculpted on to the same texels."""
    covered = np.zeros((H_, W_), bool)
    out = [np.full((H_, W_), -np.inf, np.float32) for _ in face_vals]
    for fi in range(len(face_uv)):
        t = face_uv[fi] * np.array([W_, H_])
        x0, y0 = np.floor(t.min(0)).astype(int); x1, y1 = np.ceil(t.max(0)).astype(int)
        x0, y0 = max(x0 - 1, 0), max(y0 - 1, 0); x1, y1 = min(x1 + 1, W_ - 1), min(y1 + 1, H_ - 1)
        if x1 <= x0 or y1 <= y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = t
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-9:
            continue
        l1 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / d
        l2 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / d
        l3 = 1 - l1 - l2
        ins = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
        if not ins.any():
            continue
        win = covered[y0:y1 + 1, x0:x1 + 1]
        win |= ins
        for k, fv in enumerate(face_vals):
            val = l1 * fv[fi][0] + l2 * fv[fi][1] + l3 * fv[fi][2]
            o = out[k][y0:y1 + 1, x0:x1 + 1]
            o[ins] = np.maximum(o[ins], val[ins])
    return covered, out


def _final_glove_texels(ob, Jw, W_, H_):
    """B3 (round 5): the glove's texels by the hand weight across the FINISHED `uniform` faces of every figure (per-loop
    uv): the fist cleaning collapses needles and flips edges, and a face it changed covers atlas texels no source face
    did -- 14% of the support glove's faces read the gun's black there. `Jw` maps a figure prefix to its two wrists and
    elbows at its slot. Same rule as `_glove_texels`: hand weight >= 0.5, no more than GLOVE_CUT_M proximal of the wrist."""
    me = ob.data
    names = [g.name for g in ob.vertex_groups]
    nV = len(me.vertices)
    co = np.empty(nV * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    hw = np.zeros(nV); tw = np.full(nV, -1.0)
    by_len = sorted(Jw, key=len, reverse=True)
    for v in me.vertices:
        pref = None
        for g in v.groups:
            nm = names[g.group]
            if pref is None and g.weight > 0:
                # the figure a bone belongs to: `demo_a_hand_L` is demo_a's, not `demo`'s (None for a team bone, `prop`)
                pref = next((p_ for p_ in by_len if nm.startswith(p_ + "_")), None)
            if "_hand_" in nm:
                hw[v.index] = max(hw[v.index], g.weight)
        if pref in Jw and hw[v.index] > 0:
            best = None
            for wr, el in Jw[pref]:
                ax_ = (wr - el) / np.linalg.norm(wr - el)
                d_ = np.linalg.norm(co[v.index] - wr)
                if best is None or d_ < best[0]:
                    best = (d_, float((co[v.index] - wr) @ ax_))
            tw[v.index] = best[1]
    lv = np.empty(len(me.loops), np.int64); me.loops.foreach_get("vertex_index", lv)
    luv = np.empty(len(me.loops) * 2); me.uv_layers.active.data.foreach_get("uv", luv); luv = luv.reshape(-1, 2)
    ls = np.empty(len(me.polygons), np.int64); me.polygons.foreach_get("loop_start", ls)
    lt = np.empty(len(me.polygons), np.int64); me.polygons.foreach_get("loop_total", lt)
    tri = ls[lt == 3]
    li = tri[:, None] + np.arange(3)[None, :]
    vi = lv[li]
    # a face whose uv runs far past the mesh's uv-per-metre spans two islands (`_repair_bridged_uvs`): its raster would
    # paint whatever lies between, so it is left out
    e3 = np.linalg.norm(co[vi] - co[np.roll(vi, -1, 1)], axis=2)
    eu = np.linalg.norm(luv[li] - luv[np.roll(li, -1, 1)], axis=2)
    ok3 = e3 > 1e-4
    med = float(np.median(eu[ok3] / e3[ok3]))
    bridged = ((eu / np.maximum(e3, 1e-4)) > UV_BRIDGE_RATIO * med).any(1)
    keep = (hw[vi] > 0).any(1) & ~bridged
    fu = luv[li[keep]]
    span = (fu.max(1) - fu.min(1)).max(1)
    log(f"final glove raster: {int(keep.sum())} hand faces ({int(((hw[vi] > 0).any(1) & bridged).sum())} bridging two uv "
        f"islands left out), uv span max {span.max():.4f}")
    covered, (h, t_) = _raster(fu, [hw[vi[keep]], tw[vi[keep]]], W_, H_)
    return covered & (h >= 0.5) & (t_ >= -GLOVE_CUT_M)


def _face_mask_any(me, uv, vmask, W_, H_):
    """Texels under every face with at least one vertex in `vmask` (`_face_mask` takes a majority)."""
    return _face_mask(me, uv, vmask, W_, H_, min_verts=1)


def _glove_texels(me, uv, hand_w, t_wrist, W_, H_):
    """B3 (the review of 9 Nov): the glove's TEXELS, by the hand weight interpolated across each face -- glove where it
    is at least 0.5 and the texel lies no more than GLOVE_CUT_M proximal of its wrist -- so a triangle spanning the cuff is
    split at the weight's iso-line instead of painted whole by its majority (round 4's wedges up the support sleeve).
    Returns (glove (H_, W_) bool, covered (H_, W_) bool, padding owned by the glove). The bake's padding (texels no face
    covers) goes to the nearer side, a tie to the sleeve: a 1-texel ring per step, RETINT_PAD_PX steps."""
    covered, (h, tw) = _face_fields(me, uv, [hand_w.astype(np.float32), t_wrist.astype(np.float32)], W_, H_)
    G = covered & (h >= 0.5) & (tw >= -GLOVE_CUT_M)
    N = covered & ~G
    U = ~covered
    pad = np.zeros_like(G)
    for _ in range(RETINT_PAD_PX):
        g_new = _dilate(G | pad, 1) & U
        n_new = _dilate(N, 1) & U
        pad |= g_new & ~n_new
        N |= n_new
        U &= ~(g_new | n_new)
    return G | pad, covered


GLOVE_CUT_M = 0.01            # B3: no glove texel more than this proximal of the wrist (the gate's line is 2 cm)


#: The lead's colours (1 Nov): each class's texels are moved so their MEAN lands on the target, keeping `keep` of their
#: own variation (shading, seams, dirt). CIE L*a*b*. The glove's target is dE 21 from the olive, 35 from the vest, 28
#: from the carbine; L* 33 and C* 21 inside the glove gate's bands.
RETINT = {
    "uniform": dict(target=(36.0, -6.0, 14.0), keep=1.0, orange_only=False),   # olive drab, from Meshy's khaki (40, 1, 20)
    # dark brown, every glove texel (the baked-dark inside of the fist too: with those left out the hand read L* 19-26)
    # (the validator reads the hand's vertex texels ~5 L* under this mask mean: at 34 it read 28-31 and dE 12-15)
    # a brown, not a pink: hue toward yellow (b over a); dE 17.5 to the olive; reads L* 31-33 at the hand's own texels
    # 9 Nov (round 3): the vest is now the carrier's coyote (Lab ~43, 7, 31), 9-13 dE from a (37, 11, 18) glove; a darker,
    # less yellow dark brown keeps 15+ from the coyote AND from the olive sleeve, inside the L* 30-48 band and the C* cap
    # round 4 (9 Nov): the lead asked for DARK BROWN; (34, 14, 6) rendered dusky rose, 11.4 dE from the face. Brown, dark
    # and low in chroma, the one region 15+ dE from the olive sleeve (36, -6, 14), the skin (40, 16, 20) and the coyote
    # vest (43, 7, 31) inside the L* 30-48 band
    # round 5, the lead's ruling (9 Nov, GH-746, B1): DARK BROWN sRGB (70, 48, 32), Lab (22.0, 7.8, 14.2), hue 61 deg; the
    # glove gate's L* floor for this one baked figure is 20 and its hue band 40-75 (round 4's (34, 12, 3) read hue 5: pink)
    "glove": dict(target=None, rgb=(70, 48, 32), keep=0.25, orange_only=False),
    "boot": dict(target=(50.0, 12.0, 26.0), keep=0.7, orange_only=True),       # tan leather, from Meshy's orange
    # the CUFFS (the lead's ruling, round 3): the sleeve within CUFF_RETINT_M of a wrist, where Meshy bled the glove's
    # orange, goes to the sleeve's olive, every texel -- so the dark-brown glove reads against an olive sleeve
    "cuff": dict(target=(38.0, -6.0, 14.0), keep=0.3, orange_only=False),
    # a team's baked sleeve insignia (a row's `sleeve_patch`): the uniform's olive, the emblem's own contrast nearly gone
    "sleeve_patch": dict(target=(36.0, -6.0, 14.0), keep=0.06, orange_only=False),
    # ...and the glove's orange Meshy bled further up the sleeves, ORANGE texels only, to the olive: the salmon streaks
    # along the forearms (review, 9 Nov), 6-8 cm bands once the fists were real size
    "sleeve_bleed": dict(target=(36.0, -6.0, 14.0), keep=0.5, orange_only=True),
    # The baked black plate carrier, toward the kit carrier's coyote (dust.5, #806032) (the lead, 9 Nov): a 2-3 cm kit
    # carrier over it can never show black through a gap. Texture only, as the glove's; the vest's own pouches and straps
    # keep part of their variation.
    "vest": dict(target=None, rgb=(0x80, 0x60, 0x32), keep=0.35, orange_only=False),
    "vest_stray": dict(target=None, rgb=(0x80, 0x60, 0x32), keep=0.35, orange_only=False),   # a row's `sleeve_patch`: the carrier's faces off its islands
}
SLEEVE_BLEED_M = 0.30         # the forearm's sleeve: uniform within this of a wrist
VEST_L_MAX, VEST_C_MAX = 14.0, 8.0   # a vest texel: near-black and neutral (the bake's carrier, its pouches and straps)
VEST_ISLAND_SHARE = 0.5       # a UV island is the carrier's when at least this share of its faces are vest faces
VEST_FLOOR_L = 25.0           # after the retint no carrier texel may stay darker than this (the coyote's mean is ~43)
VEST_TOP_ABOVE_SHOULDER_M = 0.06   # the carrier's vertices reach this far above the shoulder joints' height
CUFF_TAKES_VEST = True        # the cuff's olive takes every face within CUFF_RETINT_M of a wrist, the carrier's included (the
                              # pilot's fists lie ON the vest, under the forearms); False where the fists are held clear of it
CUFF_RETINT_M = 0.10
ORANGE_C_MIN, ORANGE_HUE = 18.0, (15.0, 75.0)
GLOVE_L_CLAMP = (21.0, 30.0)   # about the dark brown's L* 22 (the gate's floor for this figure is 20)


RETINT_PAD_PX = 4             # the bake's island padding is re-tinted with its island: a vertex's texel sits on it


SLEEVE_PATCH_R_M = 0.085      # the outer half of an upper arm's sleeve: within this of the shoulder-to-elbow line
SHOULDER_PATCH_R_M = 0.10     # the shoulder caps and the whole upper arm, less the carrier's islands
SLEEVE_PATCH_GROW_PX = 2      # the patch's soft edge on the 2048 atlas


def _sleeve_patch_texels(me, uv, zone, image):
    """A baked sleeve insignia, by TEXEL: under the faces most of whose vertices are `zone` (the vertices an upper-arm
    bone owns, less the gun, the gloves and the skin), every texel that is not the sleeve's khaki (the KHAKI_* class, read
    on the bake as it is before any retint). By WEIGHT, not by colour or place: the dark patch reads as carrier by both
    (the same blue-grey, inside the chest's width), and the carrier's shoulder straps lie within a hand of the joint; the
    weights already know which is which (`_fix_weights` clears the torso of arm weight)."""
    W_, H_ = image.size
    region = _face_mask(me, uv, zone, W_, H_)
    px = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(H_, W_, 4)
    lab = _lab(px[..., :3].astype(np.float64))
    C_ = np.hypot(lab[..., 1], lab[..., 2]); hue_ = np.degrees(np.arctan2(lab[..., 2], lab[..., 1]))
    khaki = ((lab[..., 0] >= KHAKI_L[0]) & (lab[..., 0] <= KHAKI_L[1]) & (C_ >= KHAKI_C[0]) & (C_ <= KHAKI_C[1])
             & (hue_ >= KHAKI_HUE[0]) & (hue_ <= KHAKI_HUE[1]))
    patch = region & ~khaki
    patch = _dilate(patch, SLEEVE_PATCH_GROW_PX) & _dilate(region, SLEEVE_PATCH_GROW_PX)
    # ...and the khaki INSIDE a patch (its chevron, its emblem's field: the sleeve's own khaki, on faces whose vertices
    # are the patch's dark ones, so the uniform's vertex mask never reached them and they stood out yellow on the olive)
    return patch, region & khaki & ~patch, int(region.sum())


def _repaint(image, mask, target, keep, what):
    """Texels of `mask` (H, W) to `target` (Lab), each keeping `keep` of its own offset from their mean. Logged."""
    if not mask.any():
        log(f"sweep {what}: no texels")
        return
    W_, H_ = image.size
    px = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(H_, W_, 4)
    lab = _lab(px[mask][:, :3].astype(np.float64)); mean = lab.mean(0)
    px[mask, :3] = _lab_to_rgb(np.array(target) + keep * (lab - mean)).astype(np.float32)
    image.pixels.foreach_set(px.reshape(-1)); image.update()
    log(f"sweep {what}: {int(mask.sum())} texels, mean Lab {np.round(mean, 1)} -> {np.round(np.array(target), 1)}")


#: `_sweep_hem` (round 4): a face is YELLOW when the middle texel of seven sampled across it is lighter than L* 38 and yellower
#: than b* 36. The carrier's coyote reads Lab (42, 7, 31) and its lightest band b* 35.1-35.5; the shards read b* 36.2-41.9.
HEM_YELLOW_L_MIN, HEM_YELLOW_B_MIN = 38.0, 36.0
#: ...and RAGGED when, of 28 points across it, 15-85 % read the carrier's coyote and at least 15 % the uniform's olive.
HEM_RAGGED_COYOTE, HEM_RAGGED_OLIVE_MIN = (0.15, 0.85), 0.15


def _sweep_hem(image, me, uv, co, low_v, band_v, never_tex):
    """A row's `sweep_hem` (round 4, the lead's L5 of 16 Nov 2026): the yellow sawtooth at the bought body's baked vest hem.

    Meshy's bake left some forty faces a man at the vest's hem a yellow the retints did not own: Lab about (45-54, 8, 36-42),
    with a* over the unshifted-khaki rule's 4.5 and inside the coyote rule, so the leftovers sweep took them for the carrier.
    At rest the vest's overhang hides them. In `pinned` the trunk folds, the hem faces stretch down over the seat of the
    trousers, and they stand out from behind as mustard teeth (at tier 0 too; at max kit the kit carrier's lifted hem frames
    them). No geometry moves: a colour sweep, as `sweep_navy`'s. Region: the faces `sweep_navy` does NOT read, every vertex at
    most 10 cm over the belt (that sweep's own number), off the arms, the gloves, the skin, the boots and the gun, and with a
    vertex in the baked vest's own band (`band_v`: from 6 cm under the belt up, the number the vest's class is cut at). The
    first build had no lower bound and its ragged pass took the trousers' cuffs at the boot tops for a hem (the boots' tan
    reads as coyote): 8 faces on a shin, 16.8 cm2, repainted olive. Bounded before the sheet was shot.
    A yellow face takes the colour it lies IN, not one colour for all: its edges are measured against the neighbours across
    them (welded by position: the remesh is split at every UV seam), olive against coyote by shared length; a tooth hanging
    over the trousers has its two long edges on olive and goes to the uniform's olive, a fleck inside the vest goes to the
    carrier's coyote. A yellow face among yellow faces takes what its resolved neighbours took; one that touches neither
    stays as it is and is counted. Returns (faces to olive, faces to coyote, faces left)."""
    W_, H_ = image.size
    px = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(H_, W_, 4)
    polys = np.empty(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", polys); polys = polys.reshape(-1, 3)
    t = uv[polys]                                                    # (F, 3, 2)
    c = t.mean(1, keepdims=True)
    pts = np.concatenate([c, c * 0.4 + t * 0.6, c * 0.7 + t * 0.3], 1)   # (F, 7, 2): the centre and six points toward the corners
    xi = np.clip((pts[..., 0] * W_).astype(int), 0, W_ - 1); yi = np.clip((pts[..., 1] * H_).astype(int), 0, H_ - 1)
    lab = np.median(_lab(px[yi, xi, :3].astype(np.float64)), 1)       # (F, 3)
    yellow = (lab[:, 0] > HEM_YELLOW_L_MIN) & (lab[:, 2] >= HEM_YELLOW_B_MIN)
    olive = (lab[:, 1] < -2.0) & (lab[:, 2] < 22.0)
    coyote = (lab[:, 1] > 2.5) & (lab[:, 2] > 20.0) & ~yellow
    in_band = low_v[polys].all(1) & band_v[polys].any(1)
    cand = yellow & in_band
    key = {}
    vid = np.array([key.setdefault(tuple(np.round(p, 5)), len(key)) for p in co[: len(uv)]])
    edges = {}
    for fi, f in enumerate(polys):
        for i in range(3):
            a_, b_ = int(vid[f[i]]), int(vid[f[(i + 1) % 3]])
            edges.setdefault((min(a_, b_), max(a_, b_)), []).append((fi, float(np.linalg.norm(co[f[i]] - co[f[(i + 1) % 3]]))))
    nb = {int(fi): [] for fi in np.nonzero(cand)[0]}
    for fl in edges.values():
        for fi, ln in fl:
            if fi in nb:
                nb[fi] += [(fj, ln) for fj, _ in fl if fj != fi]
    took = {}                                                        # face -> "olive" | "coyote"
    lab_tex = _lab(px[..., :3].astype(np.float64))
    yellow_tex = (lab_tex[..., 0] > HEM_YELLOW_L_MIN) & (lab_tex[..., 2] >= HEM_YELLOW_B_MIN)
    for _round in range(64):
        new_ = {}
        for fi, ns in nb.items():
            if fi in took:
                continue
            ol = sum(ln for fj, ln in ns if (olive[fj] and fj not in nb) or took.get(fj) == "olive")
            cy = sum(ln for fj, ln in ns if (coyote[fj] and fj not in nb) or took.get(fj) == "coyote")
            if ol > 0.0 or cy > 0.0:
                new_[fi] = "olive" if ol > cy else "coyote"
        if not new_:
            break
        took.update(new_)
    left = [fi for fi in nb if fi not in took]
    area = lambda fs: float(sum(0.5 * np.linalg.norm(np.cross(co[polys[f][1]] - co[polys[f][0]], co[polys[f][2]] - co[polys[f][0]])) for f in fs)) * 1e4  # noqa: E731
    for name, target, keep in (("olive", RETINT["sleeve_patch"]["target"], 0.1),
                               ("coyote", _lab(np.array([RETINT["vest"]["rgb"]], np.float64) / 255.0)[0], 0.3)):
        fs = sorted(fi for fi, v in took.items() if v == name)
        if not fs:
            log(f"sweep hem: no yellow face goes to the {name}")
            continue
        mask = _raster(uv[polys[fs]], [np.ones((len(fs), 3), np.float32)], W_, H_)[0] & ~never_tex
        if name == "coyote":
            # a fleck inside the vest: only its YELLOW texels move; the face's other texels are the carrier's coyote already
            mask &= yellow_tex
        log(f"sweep hem: {len(fs)} yellow faces ({area(fs):.1f} cm2, face Lab mean {np.round(lab[fs].mean(0), 1)}) at the baked vest's hem -> the {name}")
        _repaint(image, mask, target, keep, f"yellow at the baked vest's hem -> {name}")
    # ...and the RAGGED faces: a face the baked hem line runs THROUGH (coyote above, the trousers' olive below, in one face).
    # At rest that is the hem's own edge; in `pinned` the face stretches and its coyote half is a
    # smeared tooth. Its coyote texels go to the olive, so the hem ends on the edge of the last face that is the vest's all over.
    g = np.array([(i, j, 6 - i - j) for i in range(7) for j in range(7 - i)], np.float64) / 6.0     # 28 points across the face
    gp = np.einsum("gk,fkc->fgc", g, t)
    gx = np.clip((gp[..., 0] * W_).astype(int), 0, W_ - 1); gy = np.clip((gp[..., 1] * H_).astype(int), 0, H_ - 1)
    image.pixels.foreach_get(px.reshape(-1))
    gl = _lab(px[gy, gx, :3].astype(np.float64))                    # (F, 28, 3)
    g_coy = (gl[..., 1] > 2.5) & (gl[..., 2] > 20.0); g_ol = (gl[..., 1] < -2.0) & (gl[..., 2] < 22.0)
    fc, fo = g_coy.mean(1), g_ol.mean(1)
    ragged = in_band & (fc >= HEM_RAGGED_COYOTE[0]) & (fc <= HEM_RAGGED_COYOTE[1]) & (fo >= HEM_RAGGED_OLIVE_MIN)
    n_rag = int(ragged.sum())
    if n_rag:
        fs = np.nonzero(ragged)[0]
        lab_all = _lab(px[..., :3].astype(np.float64))
        coy_tex = (lab_all[..., 1] > 2.5) & (lab_all[..., 2] > 20.0)
        mask = _raster(uv[polys[fs]], [np.ones((len(fs), 3), np.float32)], W_, H_)[0] & coy_tex & ~never_tex
        log(f"sweep hem: {n_rag} ragged faces ({area(fs):.1f} cm2: {HEM_RAGGED_COYOTE[0]:.0%}-{HEM_RAGGED_COYOTE[1]:.0%} coyote, at least {HEM_RAGGED_OLIVE_MIN:.0%} olive) the baked hem line runs through")
        _repaint(image, mask, RETINT["sleeve_patch"]["target"], 0.1, "the coyote of the hem's ragged faces -> olive")
    zs = co[np.unique(polys[np.array(sorted(set(np.nonzero(ragged)[0]) | set(nb)), int)])][:, 2] if (n_rag or nb) else np.zeros(1)
    log(f"sweep hem: every face it read stands between z {zs.min():.3f} and {zs.max():.3f} m on the base body")
    log(f"sweep hem: {int(cand.sum())} yellow faces at most 10 cm over the belt (of {int(yellow.sum())} yellow faces on the body); "
        f"{sum(1 for v in took.values() if v == 'olive')} to olive, {sum(1 for v in took.values() if v == 'coyote')} to coyote, {len(left)} left (touching neither)")
    return sum(1 for v in took.values() if v == "olive"), sum(1 for v in took.values() if v == "coyote"), len(left)


def _dilate(mask, r):
    """`mask` grown by `r` texels (a square), clipped at the atlas edge."""
    out = mask.copy()
    H_, W_ = mask.shape
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx == 0 and dy == 0:
                continue
            sl = out[max(dy, 0):H_ + min(dy, 0), max(dx, 0):W_ + min(dx, 0)]
            sl |= mask[max(-dy, 0):H_ + min(-dy, 0), max(-dx, 0):W_ + min(-dx, 0)]
    return out


def _uv_islands(me):
    """Connected components of the shell's faces by shared VERTEX: the remesh is split at every UV seam, so these are its
    UV islands."""
    polys = np.empty(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", polys); polys = polys.reshape(-1, 3)
    parent = np.arange(len(me.vertices))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]; x = parent[x]
        return x
    for t in polys:
        a_, b_, c_ = find(t[0]), find(t[1]), find(t[2])
        parent[b_] = a_; parent[c_] = a_
    return np.array([find(i) for i in range(len(me.vertices))]), polys


def _carrier_texels(me, uv, vest_v, W_, H_):
    """The texels of the plate carrier's own UV ISLANDS (the lead's V1, 9 Nov): an island is the carrier's when most of its
    faces are vest faces (near-black, neutral, the trunk band); its whole raster is taken, and its padding grows into
    texels no other island's faces cover only. A per-face mask left black islands where a vest face straddled the class
    edge, and its padding painted coyote lines onto the helmet, the beard and the collar beside it in the atlas."""
    comp, polys = _uv_islands(me)
    fcomp = comp[polys[:, 0]]
    fvest = vest_v[polys].sum(1) >= 2
    carrier = np.zeros(len(me.vertices), bool)
    picked = []
    for c_ in np.unique(fcomp):
        sel = fcomp == c_
        if fvest[sel].mean() >= VEST_ISLAND_SHARE:
            carrier |= comp == c_
            picked.append(int(sel.sum()))
    own = _face_mask(me, uv, carrier, W_, H_)
    others = _face_mask(me, uv, ~carrier, W_, H_) & ~own
    mask = own | (_dilate(own, RETINT_PAD_PX) & ~others)
    log(f"vest: {len(picked)} carrier islands ({sum(picked)} faces) by majority, {int(own.sum())} texels + "
        f"{int((mask & ~own).sum())} padding")
    return mask


def _retint(image, src, uv, masks):
    """Shift the bake's texels per class (`RETINT`). Texture only: no vertex moves. Logs each class's mean before/after.

    Each class's face mask is grown by RETINT_PAD_PX: Meshy unwraps the bake per face with padding that repeats the
    face's edge colour, and a vertex's own UV (a face's corner) lands on that padding as often as inside the face. The
    glove gate samples the atlas at vertex UVs; with the padding left in the bake's colour, an olive cuff read 23-53%
    orange at its vertices (round 3). Later classes overwrite earlier ones where the grown masks overlap."""
    W_, H_ = image.size
    px = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(H_, W_, 4)
    out = px.copy()
    me = src.data
    for name, vmask in masks.items():
        spec = RETINT[name]
        # a class given as a TEXEL mask (2-D: the vest's carrier islands, `_carrier_texels`) is used as it is
        mask = vmask.copy() if vmask.ndim == 2 else _dilate(_face_mask(me, uv, vmask, W_, H_), RETINT_PAD_PX)
        before = out.copy() if name == "vest" else None
        if spec["orange_only"]:
            lab_all = _lab(px[..., :3].astype(np.float64))
            C_ = np.hypot(lab_all[..., 1], lab_all[..., 2]); hue_ = np.degrees(np.arctan2(lab_all[..., 2], lab_all[..., 1]))
            mask &= (C_ > ORANGE_C_MIN) & (hue_ > ORANGE_HUE[0]) & (hue_ < ORANGE_HUE[1])
        if not mask.any():
            log(f"retint {name}: no texels")
            continue
        lab = _lab(px[mask][:, :3].astype(np.float64))
        mean = lab.mean(0)
        target = spec["target"] if spec.get("target") is not None else _lab(np.array([spec["rgb"]], np.float64) / 255.0)[0]
        new = np.array(target) + spec["keep"] * (lab - mean)
        if name == "glove":
            new[:, 0] = np.clip(new[:, 0], *GLOVE_L_CLAMP)
        rgb = _lab_to_rgb(new)
        out[mask, :3] = rgb.astype(np.float32)
        if name == "vest":
            # the two-sided check (the lead's V1, 9 Nov): nothing inside the carrier's islands stays black, nothing outside
            # them changed
            lab_in = _lab(out[mask][:, :3].astype(np.float64))
            dark = int((lab_in[:, 0] < VEST_FLOOR_L).sum())
            outside = int((np.abs(out[~mask] - before[~mask]).max(1) > 1e-6).sum())
            if dark or outside:
                raise SystemExit(f"retint vest: {dark} texels inside the carrier's islands under L* {VEST_FLOOR_L}, "
                                 f"{outside} texels outside them changed")
        after = _lab(rgb).mean(0)
        log(f"retint {name}: {int(mask.sum())} texels, mean Lab {np.round(mean, 1)} -> {np.round(after, 1)} (C* {np.hypot(after[1], after[2]):.1f})")
    image.pixels.foreach_set(out.reshape(-1)); image.update()


#: A texel inside each team's glove on its atlas (u, v in pixels of the shipped 2048 bake), the hand gates' `rl_hands.glove`.
#: Found at export (`_glove_texel`): the UV centroid of the firing hand's vertices, snapped to the nearest glove-class
#: vertex UV. Filled per run.
GLOVE_TEXEL = {}


def _glove_texel(uv, hand_mask, W_px, H_px):
    u = uv[hand_mask]
    c = u.mean(0)
    i = int(np.argmin(((u - c) ** 2).sum(1)))
    # glTF's v runs down the image: Blender's uv v is flipped at export
    return int(round(u[i, 0] * W_px)), int(round((1.0 - u[i, 1]) * H_px))


# ---------------------------------------------------------------------------
# a team's own props
# ---------------------------------------------------------------------------

#: demo_squad's cable spool (`kit.cable_spool`: a disc of radius 0.26 on edge, 0.14 thick, its hub a 0.10 box) is worn
#: on the leader's back, as `import_meshy_kdf_team.py` hung it on the body this one replaces: the disc's centre
#: SPOOL_Z_F of his stature up, its hub SPOOL_HUB_OUT_M behind the back's own surface at that height. That importer set
#: the centre 0.16 behind the figure's origin at z 0.80 of 1.78 (0.449); this body stands further back over its feet
#: (the origin is the ankles' mean and its hips are 0.10 behind them), so the same literal would bury the disc to its
#: hub. The surface is measured on the shell instead, and the number is printed.
SPOOL_Z_F = 0.80 / 1.78
SPOOL_HUB_OUT_M = 0.04
SPOOL_HALF_W_M = 0.07         # the disc's half thickness: the band of the back it hangs on
#: The satchel charge on the ground ahead of demo_a: rig._demo_extras' own (0.76, -0.16), moved 14 cm forward and 4 cm
#: to his right. At (0.76, -0.16) this body's boots stood IN the box wherever the charge is drawn with a foot forward:
#: 348 boot vertices, 33 mm deep, in `fire` (the captured squat steps the right foot out; the rigid figure's procedural
#: fire did not: 0), and 206 at 32 mm in the kneel, the pinned huddle and `work` (the left foot's half-step; the rigid
#: figure's 45 at 56 mm). The two feet come at the box from its two sides, so neither a step forward alone (0.82: 18 mm
#: left in the kneel) nor a step aside alone (-0.21: 67 mm in `fire`) clears it. Every boot vertex of both men in every
#: clip that draws the charge, against a 4 cm grid of centres (`fitA/tools/charge_grid.ts`): the nearest centre with
#: none inside is this one. He still kneels over it: the box starts at his front toe.
CHARGE_AT = (0.90, -0.20, 0.0)


#: yahalom_squad's charge (the lead's decision 6, 15 Nov 2026: "both men kneel, carbines in both hands, the charge on the
#: ground"; the plan's table: unit 1's charge prop, `work` only, yah_b's, "on the ground at his knee"). It is bound to a
#: bone of yah_b's OWN, `yah_b_charge`, not to a team `prop`: the team is drawn as separate men (`rl_figures[].squad`), a
#: clip track that belongs to no figure would put it back on one team player (`squad-rig.ts`, `splitClips`), and a bone
#: named for the figure moves with his slot (`motion/teams.ts`, `companions`) and is his in the split.
#: Where: ahead of yah_b's slot by what demo_squad's charge stands ahead of demo_a's and to his right by the same
#: (CHARGE_AT less demo_a's slot: +0.56, -0.04), then moved to the nearest centre of the same 4 cm grid at which no boot
#: or uniform vertex of either man stands inside the box in `work` (the method of demo_squad's own move, read by
#: `_coord/infantry-upgrade/yahalom/tools/charge_grid.ts` on the file after the motion pass): at (+0.56, -0.04) yah_b's
#: raised shin and front boot stood 48 mm in it; two steps to his right, (+0.56, -0.12), nothing does. The box then lies
#: ahead of his grounded knee (0.10 to 0.50 m ahead of it, from 0.15 m to its right to 0.15 m to its left).
YAH_CHARGE_FROM_SLOT = (0.56, -0.12)
YAH_CHARGE_BONE = "yah_b_charge"
#: team -> figure -> where its base gear stands (`extras.rl_gear`), for the kit parts that stand on it
GEAR_FRAMES = {}
#: team -> the mortar's and the rounds' points for the motion pass (`extras.rl_mortar`; mortar_team_gear.extras)
MORTAR_POINTS = {}


def _yahalom_extras(figures, Js, co0, src):
    import yahalom_gear as yg
    me0 = src.data
    me0.calc_loop_triangles()
    tris = np.array([t.vertices[:] for t in me0.loop_triangles], int)
    mat = src.data.materials[0]
    parts, forced = [], {}
    # The kit's back plate (the lead's ruling of 17 Nov 2026: the pack is seated over the bare back AND the plate). The kit
    # is fitted AFTER this importer, on the file it writes, so the plate's rear face comes back as committed data:
    # `tools/units/yahalom_back_plate.json`, written by `tools/units/yahalom_back_plate.py` from the kit's own source
    # (`art/parts/inf_kit/yahalom_squad.glb`) and pinned to it by `tools/test_yahalom_back_plate.py` (the carrier is fitted
    # to the `uniform` skin alone: moving the pack does not move it, which that test's header shows). Without the table
    # the importer refuses, unless RL_YAH_PLATE_BOOTSTRAP=1 (the first build of a new body: seat on the bare back, export
    # the kit, write the table, build again).
    plate_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "yahalom_back_plate.json")
    if os.path.exists(plate_path) and not os.environ.get("RL_YAH_PLATE_BOOTSTRAP"):
        with open(plate_path) as fh:
            plates = json.load(fh)["figures"]
        if sorted(plates) != sorted(s_["prefix"] for s_ in figures):
            raise SystemExit(f"yahalom_squad: {plate_path} has rows for {sorted(plates)}, the team's men are {sorted(s_['prefix'] for s_ in figures)}")
    elif os.environ.get("RL_YAH_PLATE_BOOTSTRAP"):
        plates = {}
        log("yahalom_squad: RL_YAH_PLATE_BOOTSTRAP -- the packs are seated on the BARE back (no plate table read)")
    else:
        raise SystemExit(f"yahalom_squad: no {plate_path}: the pack's seat needs the kit's back plate (see the comment above)")
    for spec in figures:
        p = spec["prefix"]; J = Js[p]
        shift = np.array([spec["x"], spec["y"], 0.0])
        body = co0 * np.array([J["sxy"], J["sxy"], J["sz"]]) + shift
        cy = float((J["leg"]["R"][1] + J["leg"]["L"][1]) / 2) + spec["y"]
        z_sh = float(max(J["shoulder"][s_][2] for s_ in ("R", "L")))
        # the helmet's front rim: where the face's skin ends (the kit's own reading of it, `inf_kit_fit.Fit.hel_z0`)
        z_rim = float(J["rim"])
        cx = float((J["leg"]["R"][0] + J["leg"]["L"][0]) / 2) + spec["x"]
        built, read, frame = yg.build("yahalom_squad", p, body, tris, cx, cy, z_sh, z_rim, detector=spec["leader"],
                                      plate=yg.plate_reader(plates.get(p), shift))
        # relative to his slot: the motion pass moves a figure's root by a pure translation (the wedge), and the kit
        # reads the frame back about the root it finds (`inf_kit_yahalom.py`)
        frame["pack"]["origin"] = [round(float(a_ - b_), 5) for a_, b_ in zip(frame["pack"]["origin"], shift)]
        if "detector" in frame:
            frame["detector"]["head_centre"] = [round(float(a_ - b_), 5) for a_, b_ in zip(frame["detector"]["head_centre"], shift)]
        GEAR_FRAMES.setdefault("yahalom_squad", {})[p] = frame
        for name, me, n in built:
            me.materials.append(mat)
            ob = bpy.data.objects.new(name, me)
            bpy.context.collection.objects.link(ob)
            ob["rl_role"] = "webbing"
            parts.append(ob); forced[ob] = f"{p}_spine"
        log(f"yahalom_squad: {p} gear -- " + "; ".join(f"{k} {v}" for k, v in read.items()))
    b = next(s_ for s_ in figures if s_["prefix"] == "yah_b")
    at = (b["x"] + YAH_CHARGE_FROM_SLOT[0], b["y"] + YAH_CHARGE_FROM_SLOT[1], 0.0)
    charge = kit.demo_charge("yah_charge", at)
    forced.update({ob: YAH_CHARGE_BONE for ob in charge})
    parts += charge
    log(f"yahalom_squad: extras -- the charge at ({at[0]:.2f}, {at[1]:.2f}) on `{YAH_CHARGE_BONE}`")
    return parts, [(YAH_CHARGE_BONE, None, (at[0], at[1], 0.10), (at[0], at[1], 0.40))], forced


#: recon_zikit's own gear (GH-3164; the plan of 22 Dec 2026, section 2: what survives the body change as code is the radio
#: man's whip and the spotter's tripod scope). The whip is 0.90 m at 80 degrees, leaning back, from the rear-most surface of
#: zk_radio's own back at shoulder height (the body carries no radio pack; the plan's sensors tier 3 kit adds one). The
#: tripod stands RECON_TRIPOD_FROM_SLOT ahead of zk_spot on the team's `prop` bone, its scope at his KNEELING eye.
WHIP_LEN, WHIP_R, WHIP_PITCH_DEG = 0.90, 0.012, 100.0
RECON_TRIPOD_FROM_SLOT = (0.38, 0.0)
SCOPE_SIZE = (0.32, 0.09, 0.09)
LEG_R, LEG_SPLAY = 0.012, 0.22
#: his eyes over his chin (the figure's own `chin` landmark), and the kneeling eye is the standing eye less this share of
#: the crotch height (the motion pass's kneel drops the hips so)
RECON_EYE_ABOVE_CHIN = 0.11
RECON_KNEEL_DROP_F = 0.5


def _recon_extras(figures, Js, co0):
    by = {s["prefix"]: s for s in figures}
    radio, spot = by["zk_radio"], by["zk_spot"]
    J = Js["zk_radio"]
    body = co0 * np.array([J["sxy"], J["sxy"], J["sz"]])
    zc = float(max(J["shoulder"][s_][2] for s_ in ("R", "L"))) - 0.05
    cy = float((J["leg"]["R"][1] + J["leg"]["L"][1]) / 2) + 0.06
    band = (np.abs(body[:, 2] - zc) < 0.05) & (np.abs(body[:, 1] - cy) < 0.06)
    if band.sum() < 8:
        raise SystemExit(f"recon_zikit: {int(band.sum())} vertices of zk_radio's back at z {zc:.3f}: not measured")
    base = (radio["x"] + float(body[band, 0].min()) - WHIP_R, radio["y"] + cy, zc)
    pitch = math.radians(WHIP_PITCH_DEG)
    centre = (base[0] + math.cos(pitch) * WHIP_LEN / 2.0, base[1], base[2] + math.sin(pitch) * WHIP_LEN / 2.0)
    whip = kit.tube("zk_whip", WHIP_LEN, WHIP_R, centre, pitch=pitch, sides=6, role="metal")
    forced = {whip: "zk_radio_spine"}
    Jp = Js["zk_spot"]
    eye = float(Jp["chin"]) + RECON_EYE_ABOVE_CHIN - RECON_KNEEL_DROP_F * float(Jp["crotch"])
    z_top = eye - SCOPE_SIZE[2] / 2.0
    x0, y0 = spot["x"] + RECON_TRIPOD_FROM_SLOT[0], spot["y"] + RECON_TRIPOD_FROM_SLOT[1]
    tripod = [kit.box("zk_scope", SCOPE_SIZE, (x0, y0, z_top + SCOPE_SIZE[2] / 2.0), "metal")]
    for k in range(3):
        a = 2.0 * math.pi * k / 3.0 + math.pi / 3.0  # one leg straight back between his knees, two ahead of the scope
        foot = Vector((x0 + LEG_SPLAY * math.cos(a), y0 + LEG_SPLAY * math.sin(a), 0.0))
        head = Vector((x0, y0, z_top))
        leg_c = (foot + head) / 2.0
        # kit.tube runs along +x, pitched about y and yawed about z: from `foot` up to `head` is yaw toward the head, pitch up
        tripod.append(kit.tube(f"zk_leg{k}", (head - foot).length, LEG_R, tuple(leg_c),
                               yaw=math.atan2(head.y - foot.y, head.x - foot.x), pitch=math.atan2(z_top, LEG_SPLAY),
                               sides=6, role="metal"))
    forced.update({ob: "prop" for ob in tripod})
    log(f"recon_zikit: extras -- the whip from {tuple(round(c, 3) for c in base)} on zk_radio_spine; the tripod at "
        f"({x0:.2f}, {y0:.2f}) on `prop`, scope z {z_top + SCOPE_SIZE[2] / 2.0:.3f} (chin {float(Jp['chin']):.3f}, crotch {float(Jp['crotch']):.3f})")
    return [whip] + tripod, [rig._prop_bone((x0, y0, 0.10))], forced


def _team_extras(team_id, figures, Js, co0, src=None):
    """(parts, bones, forced bone per part) of a team's props: kit parts, rigidly bound (`rig.rig_parts`), no material
    (the runtime colours a bare role mesh from its role ramp, as it does for the same props on today's file) -- or, for
    yahalom_squad's pack and detector, the body's own material with pinned texels of its atlas."""
    if team_id == "yahalom_squad":
        return _yahalom_extras(figures, Js, co0, src)
    if team_id == "recon_zikit":
        return _recon_extras(figures, Js, co0)
    if team_id != "demo_squad":
        return [], [], {}
    spec = next(s for s in figures if s["leader"])
    p = spec["prefix"]; J = Js[p]
    # the leader's back at the spool's height: the rear-most surface in the disc's own band, at his slot
    zc = SPOOL_Z_F * J["S"]
    cy = float((J["leg"]["R"][1] + J["leg"]["L"][1]) / 2)
    body = co0 * np.array([J["sxy"], J["sxy"], J["sz"]])
    band = (np.abs(body[:, 2] - zc) < 0.05) & (np.abs(body[:, 1] - cy) < SPOOL_HALF_W_M)
    if band.sum() < 8:
        raise SystemExit(f"{team_id}: {int(band.sum())} vertices of {p}'s back at the spool's height z {zc:.3f}: not measured")
    rear = float(body[band, 0].min())
    cx = rear - SPOOL_HUB_OUT_M
    # kit.cable_spool draws its disc 0.30 above `at`
    spool = kit.cable_spool("demo_spool", (spec["x"] + cx, spec["y"] + cy, zc - 0.30))
    charge = kit.demo_charge("demo_charge", CHARGE_AT)
    forced = {ob: "prop" for ob in charge}
    forced.update({ob: f"{p}_spine" for ob in spool})
    log(f"{team_id}: extras -- the charge at {CHARGE_AT} on `prop`; the spool on {p}_spine, disc centre "
        f"({spec['x'] + cx:.3f}, {spec['y'] + cy:.3f}, {zc:.3f}): {p}'s back is at x {rear:+.3f} of his origin there, "
        f"the hub {SPOOL_HUB_OUT_M * 100:.0f} cm behind it")
    return charge + spool, [rig._prop_bone((CHARGE_AT[0], CHARGE_AT[1], 0.10))], forced


# ---------------------------------------------------------------------------
# build
# ---------------------------------------------------------------------------

#: team -> the gear's points for the motion pass (`extras.rl_at_team`; at_team_gear.extras)
AT_TEAM_POINTS = {}


def _blend_path(rel):
    """A team's saved scene. `art/src/units/*.blend` is TRACKED, so it is read from this tree, never from
    RL_BLEND_SOURCE_ROOT (that root is for the git-ignored `art/blend/` sources; another checkout's copy of a tracked
    scene may be another revision's)."""
    path = os.path.join(REPO, rel)
    if not os.path.isfile(path):
        raise SystemExit(f"no saved scene at {path} (tracked: restore it with git)")
    return path


def _build_from_blend(team_id, path):
    """A team built from a man SAVED in another team's scene (the row's `blend` and `figure`): GH-2955, at_team from the
    Rifle Squad's f1. Nothing is re-weighted, re-cut or re-tinted: each role mesh of the saved man is cut out by his vertex
    groups (a vertex weighted to two men, or a face that straddles two, is refused), moved back to the body's own frame,
    scaled by `_figure_shell` (the same function and the same order as the Meshy path) and bound to a new armature whose
    bones are `_bone_table`'s on joints read back off the saved man's own bones and scaled by `_scale_joints`. The joints'
    read-back is checked: rebuilt at scale 1 they must give the saved bones back within 0.01 mm."""
    cfg = SOURCES[team_id]
    base = cfg["figure"]
    bpy.ops.wm.open_mainfile(filepath=_blend_path(cfg["blend"]))
    _team_constants(team_id)
    sc = bpy.context.scene
    if "rl_hands" not in sc.keys():
        raise SystemExit(f"{team_id}: {cfg['blend']} carries no rl_hands on its scene")
    hands0 = sc["rl_hands"].to_dict()
    src_arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    src_meshes = {o["rl_role"]: o for o in bpy.data.objects if o.type == "MESH"}
    if sorted(src_meshes) != ["boot", "face", "uniform", "weapon"]:
        raise SystemExit(f"{team_id}: the saved scene's role meshes are {sorted(src_meshes)}")
    image = next(i for i in bpy.data.images if i.name == "base_color")
    mat = src_meshes["uniform"].data.materials[0]
    B = src_arm.data.bones
    slot0 = Vector((B[f"{base}_root"].head_local.x, B[f"{base}_root"].head_local.y, 0.0))
    o0 = np.array(slot0)
    h = lambda n: np.array(B[f"{base}_{n}"].head_local[:]) - o0      # noqa: E731
    t = lambda n: np.array(B[f"{base}_{n}"].tail_local[:]) - o0      # noqa: E731

    # ---- the saved man's joints, in the body's own frame (as `from_blend_proof.py` reads them)
    w0 = hands0["weapons"][base]
    q = Quaternion((w0["q"][3], w0["q"][0], w0["q"][1], w0["q"][2]))
    gl2bl = lambda v: np.array([v[0], -v[2], v[1]])                  # noqa: E731
    g_axis = gl2bl(q @ Vector((1, 0, 0))); g_centre = gl2bl(w0["origin"]) - o0
    g_len = -2.0 * float(hands0["part"]["butt_x"])
    J0 = dict(S=float(t("head")[2]), crotch=float(h("thigh_L")[2]), belt=float(t("pelvis")[2]), knee=float(h("shin_L")[2]),
              ankle=float(t("shin_L")[2]), chin=float(h("head")[2]), neck=float(h("neck")[2]), rim=float(h("head")[2]),
              head_xy=h("head")[:2], leg={}, ankle_xy={}, fist={}, shoulder={}, elbow={}, wrist={},
              gun=dict(butt=g_centre - g_axis * g_len / 2, muzzle=g_centre + g_axis * g_len / 2))
    for side, r in RIG_SIDE.items():
        J0["leg"][side] = h(f"thigh_{r}")[:2]
        J0["ankle_xy"][side] = t(f"shin_{r}")[:2]
        J0["shoulder"][side] = h(f"upperarm_{r}")
        J0["elbow"][side] = h(f"forearm_{r}")
        J0["wrist"][side] = h(f"hand_{r}")
        J0["fist"][side] = t(f"hand_{r}")          # the hand bone's tail: on the wrist -> fist line, which is all that is read
    if abs(J0["S"] - cfg["stature"]) > 1e-4:
        raise SystemExit(f"{team_id}: the saved {base} stands {J0['S']:.4f} m, the row says {cfg['stature']}")
    ctrl = _bone_table(base, _scale_joints(J0, 1.0, 1.0), slot0.x, slot0.y)
    worst = max(max(float(np.linalg.norm(np.array(hd) - B[n].head_local)), float(np.linalg.norm(np.array(tl) - B[n].tail_local)))
                for n, _p, hd, tl in ctrl)
    log(f"{team_id}: {cfg['blend']} {base} -- joints read back; rebuilt at scale 1 its {len(ctrl)} bones stand within {worst * 1000:.4f} mm of the saved ones; "
        f"carbine {g_len:.3f} m")
    if worst > 1e-5:
        raise SystemExit(f"{team_id}: the joints' read-back is {worst * 1000:.3f} mm off the saved bones")
    # the saved hand bones' roll: +Z away from the bore, as the Meshy path aligns it; kept as the saved one's own direction
    hand_z = {side: np.array(B[f"{base}_hand_{RIG_SIDE[side]}"].z_axis[:]) for side in ("R", "L")}

    # ---- the saved man's meshes, cut out and moved to the body's own frame
    def cut(ob):
        names = [g_.name for g_ in ob.vertex_groups]
        own = np.zeros(len(ob.data.vertices), bool); other = own.copy()
        for v in ob.data.vertices:
            for g_ in v.groups:
                if g_.weight > 1e-4:
                    if names[g_.group].startswith(base + "_"):
                        own[v.index] = True
                    else:
                        other[v.index] = True
        used = np.zeros(len(own), bool)
        for p_ in ob.data.polygons:
            used[list(p_.vertices)] = True
        if (own & other & used).any():
            raise SystemExit(f"{ob.name}: {int((own & other & used).sum())} drawn vertices are weighted to {base} and to another man")
        straddle = sum(1 for p_ in ob.data.polygons if 0 < sum(own[i] for i in p_.vertices) < len(p_.vertices))
        if straddle:
            raise SystemExit(f"{ob.name}: {straddle} faces straddle {base} and another man")
        new = ob.copy(); new.data = ob.data.copy(); new.name = f"{base}_{ob.name}_src"
        bpy.context.collection.objects.link(new)
        for m_ in list(new.modifiers):
            new.modifiers.remove(m_)
        new.parent = None
        bm = bmesh.new(); bm.from_mesh(new.data)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not (own[v.index] and used[v.index])], context="VERTS")
        bm.to_mesh(new.data); bm.free()
        new.data.transform(Matrix.Translation(-slot0))
        for g_ in list(new.vertex_groups):
            if not g_.name.startswith(base + "_"):
                new.vertex_groups.remove(g_)
        return new
    srcs = {role: cut(ob) for role, ob in src_meshes.items()}
    n_tri = {role: len(o.data.polygons) for role, o in srcs.items()}
    log(f"{team_id}: {base} cut out -- " + ", ".join(f"{r} {n} tris / {len(srcs[r].data.vertices)} verts" for r, n in sorted(n_tri.items()))
        + f"; {sum(n_tri.values())} triangles a man")
    for ob in list(src_meshes.values()) + [src_arm]:
        bpy.data.objects.remove(ob, do_unlink=True)
    for a_ in list(bpy.data.actions):
        bpy.data.actions.remove(a_)
    for k_ in ("rl_hands", "rl_skinned"):
        del sc[k_]

    # ---- the team's men
    figures = rig.TEAM_FIGURES[team_id]
    bones, Js, shells = [], {}, {}
    head = (tuple(J0["head_xy"]), J0["neck"] - 0.03, J0["chin"]) if cfg.get("head_keeps_width") else None
    for spec in figures:
        p = spec["prefix"]; sz, sxy = cfg["bodies"][p]
        Js[p] = _scale_joints(J0, sz, sxy)
        bones += _bone_table(p, Js[p], spec["x"], spec["y"])
        shells[p] = {}
        for role, src in srcs.items():
            ob, _co = _figure_shell(src, f"{p}_{role}", sz, sxy, spec["x"], spec["y"], head)
            ob.name = f"{p}_{role}"; ob["rl_role"] = role
            for g_ in ob.vertex_groups:
                g_.name = p + g_.name[len(base):]
            shells[p][role] = ob
        if cfg.get("cut_armpits"):
            _cut_armpits(shells[p]["uniform"], p, Js[p], Vector((spec["x"], spec["y"], 0.0)), image)
        if cfg.get("drop_hand_spikes"):
            _drop_hand_spikes(shells[p]["uniform"], p, Js[p], Vector((spec["x"], spec["y"], 0.0)), cuffs=p in cfg.get("drop_hand_cuffs", ()))
        if cfg.get("drop_islands"):
            _drop_islands(shells[p]["uniform"], p, cfg["drop_islands"])
        if cfg.get("strip_gun_cloth"):
            _strip_gun_cloth(shells[p]["weapon"], p, image)
        zs = [v.co.z for o in shells[p].values() for v in o.data.vertices]
        log(f"{p}: x{sz:.4f} tall, x{sxy} across -> stands {max(zs):.4f} m (feet at {min(zs) * 1000:+.1f} mm); "
            f"{sum(len(o.data.polygons) for o in shells[p].values())} triangles, carbine {Js[p]['gun']['length']:.3f} m")
        if not (GUN_LEN_BAND[0] <= Js[p]["gun"]["length"] <= GUN_LEN_BAND[1]):
            raise SystemExit(f"{p}: the carbine is {Js[p]['gun']['length']:.3f} m, outside {GUN_LEN_BAND}")
    for src in srcs.values():
        bpy.data.objects.remove(src, do_unlink=True)
    import at_team_gear as atg
    extra_parts, extra_bones, extra_forced, AT_TEAM_POINTS[team_id] = atg.extras(figures, Js, shells, mat, cfg["gear"]["atlas_px"])
    bones += extra_bones
    arm_obj = rig.build_armature(bones)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for spec in figures:
        p = spec["prefix"]
        for side in ("R", "L"):
            eb = arm_obj.data.edit_bones[f"{p}_hand_{RIG_SIDE[side]}"]
            # the saved bone's +Z, less what lies along THIS man's hand bone (a scaling turns the bone a little)
            y_ = np.array(eb.y_axis[:]); z_ = hand_z[side] - y_ * (hand_z[side] @ y_)
            eb.align_roll(Vector(z_.tolist()).normalized())
    bpy.ops.object.mode_set(mode="OBJECT")
    gear_bones = {eb[0] for eb in extra_bones}
    for b in arm_obj.data.bones:
        if b.name in gear_bones:
            continue
        if b.name.rsplit("_", 1)[-1] in ("root",) or b.name.endswith(("_death_root", "_hip_L", "_hip_R")):
            b.use_deform = False
    parts = []
    for spec in figures:
        for role, ob in shells[spec["prefix"]].items():
            mod = ob.modifiers.new(name="Armature", type="ARMATURE")
            mod.object = arm_obj; mod.use_vertex_groups = True
            ob.parent = arm_obj; ob.matrix_parent_inverse = arm_obj.matrix_world.inverted()
            names = {g_.name for g_ in ob.vertex_groups}
            missing = names - {b.name for b in arm_obj.data.bones}
            if missing:
                raise SystemExit(f"{ob.name}: vertex groups with no bone: {sorted(missing)}")
            parts.append(ob)
    rig.rig_parts(extra_parts, arm_obj, extra_forced, {s_["prefix"] for s_ in figures})
    # the gear's uv layer takes the NAME of the carbine's: a join keeps layers apart by name, and through round 4 the
    # launcher's uv went out as TEXCOORD_1 beside a TEXCOORD_0 of (0, 0), so every face of the Spike, the CLU, the tripod
    # and the glasses drew the atlas's bottom-left texel, sRGB (8, 5, 0): the "black bar" (round 5, G)
    uv_name = shells[figures[0]["prefix"]]["weapon"].data.uv_layers.active.name
    for ob in extra_parts:
        if len(ob.data.uv_layers) != 1:
            raise SystemExit(f"{ob.name}: {len(ob.data.uv_layers)} uv layers on a gear part, want 1")
        ob.data.uv_layers[0].name = uv_name
    parts += extra_parts
    # the texel blocks' tones, read off the body bake BEFORE the atlas is composed: the helmet's darker olive (the 0.2
    # luminance quantile of the head's own texels above the brow, GH-1706's rule) and the carbine's dark (its median)
    W0, H0 = image.size
    px = np.empty(W0 * H0 * 4, np.float32); image.pixels.foreach_get(px); px = px.reshape(H0, W0, 4)

    def texels(ob, keep):
        me = ob.data; uvl = me.uv_layers.active.data
        out = []
        for l in me.loops:
            if keep(me.vertices[l.vertex_index].co):
                u, v = uvl[l.index].uv
                out.append(px[min(H0 - 1, int(v * H0)), min(W0 - 1, int(u * W0)), :3])
        return np.array(out, np.float64)
    spot = figures[-1]["prefix"] if "at_spot" not in shells else "at_spot"
    crown = texels(shells[spot]["uniform"], lambda co: co.z > Js[spot]["S"] - 0.10)
    lum = crown @ np.array([0.2126, 0.7152, 0.0722])
    dark_olive = np.median(crown[np.argsort(lum)[int(0.15 * len(lum)): int(0.25 * len(lum)) + 1]], 0)
    gun = texels(shells[spot]["weapon"], lambda co: True)
    tones = {"binos": [float(x) for x in dark_olive], "strap": [float(x) for x in np.median(gun, 0)]}
    log(f"{team_id}: texel blocks -- binoculars sRGB {np.round(np.array(tones['binos']) * 255).astype(int).tolist()} (the helmet crown's darker olive, {len(crown)} texels), "
        f"strap {np.round(np.array(tones['strap']) * 255).astype(int).tolist()} (the carbine's median)")
    # The saved man's carbine carries pieces of his Meshy gloves (the bake painted the fists onto the gun they held, and
    # the cut left those faces with it). With the hands on the gun they sit under the fists; the observer takes his
    # hands OFF it to raise the glasses, and they hang on the slung carbine as brown fragments. Dropped on his copy
    # alone, by the texel at each face's centre: warm (red over blue by more than GLOVE_FRAGMENT_WARM, red over green),
    # which no part of the carbine is. The gunner's carbine and the Rifle Squad's own file are not touched.
    if "at_spot" in shells:
        ob = shells["at_spot"]["weapon"]; me = ob.data; uvl = me.uv_layers.active.data
        bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
        doomed = []
        for f, poly in zip(bm.faces, me.polygons):
            u = sum(uvl[li].uv[0] for li in poly.loop_indices) / poly.loop_total
            v = sum(uvl[li].uv[1] for li in poly.loop_indices) / poly.loop_total
            r_, g_, b_ = px[min(H0 - 1, int(v * H0)), min(W0 - 1, int(u * W0)), :3]
            if r_ - b_ > GLOVE_FRAGMENT_WARM and r_ > g_:
                doomed.append(f)
        n_all = len(bm.faces)
        if not 100 <= len(doomed) <= 260:
            raise SystemExit(f"{team_id}: {len(doomed)} glove-coloured faces on the observer's carbine, expected about 175 of {n_all}")
        bmesh.ops.delete(bm, geom=doomed, context="FACES")
        bm.to_mesh(me); bm.free(); me.update()
        log(f"{team_id}: the observer's carbine: {len(doomed)} glove-coloured faces of {n_all} dropped (the gunner's keeps its {len(shells[figures[0]['prefix']]['weapon'].data.polygons)})")
    gun_tris = len(shells[figures[0]["prefix"]]["weapon"].data.polygons)
    merged = rig.join_by_role(parts)
    for role, ob in merged.items():
        mod = next((m for m in ob.modifiers if m.type == "ARMATURE"), None)
        if mod is None or mod.object is not arm_obj:
            raise SystemExit(f"{role}: lost its armature modifier in the join")
        if len(ob.data.uv_layers) != 1:
            raise SystemExit(f"{role}: {[l.name for l in ob.data.uv_layers]} uv layers after the join, want one (the material reads the first)")
        # the mesh DATA is named for its role, as every other team's is: the saved blend's own `uniform`, `weapon` ...
        # datablocks are still loaded here, so the joined ones came out `uniform.002`, and a reader that goes by the
        # mesh's name (mesh_gait.test.ts's rest walk, GH-3014) did not find the team
        stale = bpy.data.meshes.get(role)
        if stale is not None and stale is not ob.data:
            stale.name = f"{role}_saved"
        ob.data.name = role
        if ob.data.name != role:
            raise SystemExit(f"{role}: its mesh data is named {ob.data.name!r}, want {role!r}")
    rig.build_clips(arm_obj, team_id)
    atg.compose_atlas(image, merged, cfg["gear"]["atlas_px"], tones)
    gx, gy = hands0["glove"]
    A_ = cfg["gear"]["atlas_px"]
    GLOVE_TEXEL[team_id] = (int(round(gx * A_ / W0)), int(round(gy * A_ * atg.BODY_V / W0)))
    log(f"{team_id}: glove texel ({gx}, {gy}) on the saved {W0} bake -> {GLOVE_TEXEL[team_id]} on the atlas")
    rig.export_glb(arm_obj, path, materials=True, jpeg_quality=JPEG_QUALITY)
    _stamp_extras(path, team_id, {s["prefix"]: dict(Js[s["prefix"]], gun=dict(Js[s["prefix"]]["gun"],
                  centre=Js[s["prefix"]]["gun"]["centre"] + np.array([s["x"], s["y"], 0.0])), slot=(s["x"], s["y"], 0.0)) for s in figures},
                  gun_tris, dict(hands0["triangles"]["living"]))
    blend_out = os.environ.get("SKINNED_BLEND_OUT")
    if blend_out:
        js, _bin = _read_glb(path)
        for k_, v_ in js["scenes"][0]["extras"].items():
            sc[k_] = v_
        for im in list(bpy.data.images):
            if not im.size[0]:
                continue
            w_, h_ = im.size
            px_ = np.empty(w_ * h_ * 4, np.float32); im.pixels.foreach_get(px_)
            new = bpy.data.images.new(im.name + "_atlas", w_, h_, alpha=True)
            new.pixels.foreach_set(px_)
            new.pack()
            im.user_remap(new)
            name_ = im.name
            bpy.data.images.remove(im)
            new.name = name_
        os.makedirs(os.path.dirname(blend_out), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=blend_out, copy=True)
        log(f"{team_id}: scene saved to {blend_out}")
    log(f"{team_id}: wrote {os.path.relpath(path, REPO)}")


def build_team(team_id, out_path=None):
    cfg = SOURCES[team_id]
    owned = os.path.join(OUT_DIR, f"{team_id}.glb")
    path = out_path or owned
    if require_owner(rig.TEAM_MESH_OWNER, team_id, "TEAM_MESH_OWNER") != os.path.relpath(os.path.abspath(__file__), REPO):
        raise SystemExit(f"{team_id}: TEAM_MESH_OWNER names another script; this importer does not own its file")
    if "blend" in cfg:
        return _build_from_blend(team_id, path)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _team_constants(team_id)
    src, image, co0 = _load(team_id)
    lab, uv = _vertex_lab(src, image)
    cls0 = _classes(co0, lab)
    if _MOVED_CONSTANTS:
        log(f"{team_id}: colour classes on {len(co0)} vertices -- " + ", ".join(
            f"{k} {int(cls0[k].sum())}" for k in ("glove", "brown", "gun", "khaki", "skin", "boot")))
    J0 = _measure(co0, cls0, cfg["stature"], cfg["seeds"], team_id)
    _real_size_hands(co0, cls0, J0)
    g = J0["gun"]
    log(f"{team_id}: joints -- crotch {J0['crotch']:.3f} knee {J0['knee']:.3f} chin {J0['chin']:.3f} head_xy {np.round(J0['head_xy'], 3)}")
    for side in ("R", "L"):
        log(f"  arm {side} (rig _{RIG_SIDE[side]}): shoulder {np.round(J0['shoulder'][side], 3)} elbow {np.round(J0['elbow'][side], 3)} "
            f"wrist {np.round(J0['wrist'][side], 3)} fist {np.round(J0['fist'][side], 3)}; upper {np.linalg.norm(J0['elbow'][side] - J0['shoulder'][side]):.3f} "
            f"fore {np.linalg.norm(J0['wrist'][side] - J0['elbow'][side]):.3f}")
    log(f"  gun: butt {np.round(g['butt'], 3)} muzzle {np.round(g['muzzle'], 3)} length {g['length']:.3f} ({g['n']} bore verts); "
        f"grip at s {((J0['fist']['R'] - g['butt']) @ g['axis']) / g['length']:.3f}, support at s {((J0['fist']['L'] - g['butt']) @ g['axis']) / g['length']:.3f} from the butt")

    figures = rig.TEAM_FIGURES[team_id]
    bones, parts, Js = [], [], {}
    # The gun as it SHIPS (`Jship`, what `rl_hands` is stamped from: the weapon's frame, its butt, its length): the Meshy
    # gun with the row's stock behind its butt. `Js` stays the Meshy gun: the weights, the seams and the classes are
    # fitted to the bytes Meshy made, and a stock that entered them would move the bore and every station on it.
    Jship = {}
    J0ship = dict(J0, gun=dict(J0["gun"], butt=J0["gun"]["butt"] - J0["gun"]["axis"] * _stock_extension(cfg)))
    if "stock" in cfg:
        stock_uv, stock_lab, tube_lab = _stock_texel(co0, cls0, lab, uv, J0["gun"], cfg)
        log(f"{team_id}: the stock's texel uv {np.round(stock_uv, 4)}, Lab {np.round(stock_lab, 1)} (the receiver's median {np.round(tube_lab, 1)}); "
            f"the carbine {J0['gun']['length']:.3f} -> {J0['gun']['length'] + _stock_extension(cfg):.3f} m on the base body")
    warps = {}
    for spec in figures:
        p = spec["prefix"]; sz, sxy = cfg["bodies"][p]
        if p in cfg.get("shoulders", {}):
            warps[p] = _shoulder_warp(_scale_joints(J0, sz, sxy), cfg["shoulders"][p])
            log(f"{p}: shoulders x{cfg['shoulders'][p]} (the trunk between the belt and the chin, laterally)")
        Js[p] = _scale_joints(J0, sz, sxy, warps.get(p))
        Jship[p] = _scale_joints(J0ship, sz, sxy, warps.get(p)) if "stock" in cfg else Js[p]
        bones += _bone_table(p, Js[p], spec["x"], spec["y"])
    # the team's own props (demo_squad's charge and spool): rigid kit parts on bones of their own or a figure's
    if "mortar" in cfg:
        import mortar_team_gear as mtg
        extra_parts, extra_bones, extra_forced, MORTAR_POINTS[team_id] = mtg.extras(
            figures, Js, co0, src.data.materials[0], cfg["mortar"]["atlas_px"])
    else:
        extra_parts, extra_bones, extra_forced = _team_extras(team_id, figures, Js, co0, src)
    bones += extra_bones
    arm_obj = rig.build_armature(bones)
    # a figure's bone, less its figure's prefix (`demo_a_root` -> `root`): the longest prefix a name starts with, never
    # what follows the first underscore; a team bone (`prop`) belongs to no figure and keeps its whole name
    by_len = sorted((s_["prefix"] for s_ in figures), key=len, reverse=True)

    def bone_suffix(name):
        p_ = next((q for q in by_len if name.startswith(q + "_")), None)
        return name[len(p_) + 1:] if p_ else name
    # (...and a prop's bone named for a figure, `yah_b_charge`: it is that figure's in the runtime's split, and a prop's here)
    team_bones = [b.name for b in arm_obj.data.bones if bone_suffix(b.name) == b.name or b.name in {eb[0] for eb in extra_bones}]
    # hand bones: +Z (the back of the hand) away from the bore; the rest keep rig.py's roll
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for spec in figures:
        p = spec["prefix"]; J = Js[p]; gaxis = J["gun"]["axis"]; gb = J["gun"]["butt"] + np.array([spec["x"], spec["y"], 0.0])
        for side in ("R", "L"):
            eb = arm_obj.data.edit_bones[f"{p}_hand_{RIG_SIDE[side]}"]
            fist = J["fist"][side] + np.array([spec["x"], spec["y"], 0.0])
            e = (fist - gb) @ gaxis; off = fist - gb - gaxis * e
            eb.align_roll(Vector(off.tolist()).normalized())
    bpy.ops.object.mode_set(mode="OBJECT")
    for b in arm_obj.data.bones:
        suffix = bone_suffix(b.name)
        if suffix in ("root", "death_root", "hip_L", "hip_R"):
            b.use_deform = False
    # ...and a team bone takes no part in a body's bone heat (it deforms again below, for the prop bound to it)
    for name in team_bones:
        arm_obj.data.bones[name].use_deform = False

    gun_tris = 0
    glove_texel = None
    hand_tris = {}
    for spec in figures:
        p = spec["prefix"]; sz, sxy = cfg["bodies"][p]
        head = (tuple(J0["head_xy"]), J0["neck"] - 0.03, J0["chin"]) if cfg.get("head_keeps_width") else None
        shell, co = _figure_shell(src, p, sz, sxy, spec["x"], spec["y"], head, warps.get(p))
        J = Js[p]
        Jt = dict(J)   # joints at the figure's slot
        shift = np.array([spec["x"], spec["y"], 0.0])
        Jt["gun"] = dict(J["gun"], butt=J["gun"]["butt"] + shift, muzzle=J["gun"]["muzzle"] + shift, centre=J["gun"]["centre"] + shift)
        for k in ("fist", "wrist", "elbow", "shoulder", "fist_pivot"):
            Jt[k] = {s: v + shift for s, v in J[k].items()}
        Jt["leg"] = {s: v + shift[:2] for s, v in J["leg"].items()}
        _auto_weights(shell, arm_obj)
        names, W, roles = _fix_weights(shell, p, Jt, cls0, co)
        co = _shrink_fists(shell, p, Jt, W, names, roles, co)
        _census(shell, p, W, names)
        cap_idx, cap_cls = _cut_seams(shell, p, Jt, roles, co, uv, cls0)
        # the shell grew: extend the per-vertex arrays the split reads (caps take their side's class)
        co = np.empty(len(shell.data.vertices) * 3); shell.data.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
        n_new = len(cap_idx)
        cls_sh = {k: np.concatenate([v, np.zeros(n_new, v.dtype)]) for k, v in cls0.items()}
        roles = dict(roles, gun=np.concatenate([roles["gun"], cap_cls == 0]), debris=np.concatenate([roles["debris"], np.zeros(n_new, bool)]),
                     hand={s_: np.concatenate([h, np.zeros(n_new, bool)]) for s_, h in roles["hand"].items()},
                     glove={s_: np.concatenate([h, np.zeros(n_new, bool)]) for s_, h in roles["glove"].items()})
        for s_ in ("R", "L"):
            # a fist cap belongs to the fist it closes
            pass
        roles["hand_cap"] = cap_cls == 1
        cls0_fig = cls_sh
        if glove_texel is None:
            # the source's own uv (the caps are appended after it): the firing fist's vertices of the source shell
            glove_texel = _glove_texel(uv, roles["glove"]["R"][: len(uv)], TEXTURE_PX, TEXTURE_PX)
            hand_tris = roles["hand_tris"]
            # the glove is every vertex the HAND bone owns (weight >= 0.5) as well as the glove blob ahead of the wrist: the
            # fist faces Meshy sculpted against the vest carried vest texels, and with the vest retinted coyote 26% of the
            # firing fist's own texels read yellow (b* +5 on the glove, 9 Nov round 4)
            gi_ = {n_: i_ for i_, n_ in enumerate(names)}
            hand_masks_f1 = {k: v.copy() for k, v in roles["glove"].items()}
            for k in hand_masks_f1:
                own_ = W[:, gi_[f"{p}_hand_{RIG_SIDE[k]}"]] >= 0.5
                hand_masks_f1[k][: len(own_)] |= own_
            gun_mask_f1 = roles["gun"].copy()
            # B3: the hand weight itself, per vertex, for the glove's texels (`_glove_texels`)
            hand_w_f1 = np.maximum(W[:, gi_[f"{p}_hand_L"]], W[:, gi_[f"{p}_hand_R"]])
            glove_blob_f1 = roles["glove"]["R"] | roles["glove"]["L"]
            # ...and the upper arms' own, for a row's sleeve patch
            arm_w_f1 = np.maximum(W[:, gi_[f"{p}_upperarm_L"]], W[:, gi_[f"{p}_upperarm_R"]])
        ps = _split_roles(shell, p, cls0_fig, roles, co, vest_skirt_only=bool(cfg.get("gun_skirt_vest_only")))
        if cfg.get("weapon_scrap_tris"):
            _drop_weapon_scraps(next(o for o in ps if o["rl_role"] == "weapon"), cfg["weapon_scrap_tris"], p)
        if cfg.get("gun_side_clamp"):
            _clamp_gun_sides(next(o for o in ps if o["rl_role"] == "weapon"), J0["gun"], cfg, p, sz, sxy, spec["x"], spec["y"])
        if "flat_top" in cfg:
            n_flat, n_dead, n_add = _flatten_gun_top(next(o for o in ps if o["rl_role"] == "weapon"), J0["gun"], cfg, stock_uv, p, sz, sxy, spec["x"], spec["y"])
            log(f"{p}: the baked sight unit and front sight deleted: {n_flat} weapon vertices lowered onto the rail, {n_dead} faces removed, {n_add} triangles added"
                + (" (the receiver's flat top filled along its outline, a rail bar on each span)" if cfg["flat_top"].get("rail") else " (two rail plates)"))
        if "stock" in cfg:
            added = _graft_stock(next(o for o in ps if o["rl_role"] == "weapon"), p, J0["gun"], cfg, stock_uv, sz, sxy, spec["x"], spec["y"])
            log(f"{p}: stock grafted behind the Meshy butt: {added} triangles, the carbine {Js[p]['gun']['length']:.3f} -> {Jship[p]['gun']['length']:.3f} m")
        gun_tris = max(gun_tris, next(len(o.data.polygons) for o in ps if o["rl_role"] == "weapon"))
        parts += ps
    GLOVE_TEXEL[team_id] = glove_texel
    src_for_uv = src.copy(); src_for_uv.data = src.data.copy()   # the source's faces and uv, for the glove re-tint
    bpy.data.objects.remove(src, do_unlink=True)

    if extra_parts:
        for name in team_bones:
            arm_obj.data.bones[name].use_deform = True
        rig.rig_parts(extra_parts, arm_obj, extra_forced, {s_["prefix"] for s_ in figures})
        parts += extra_parts
    merged = rig.join_by_role(parts)
    for role, ob in merged.items():
        mod = next((m for m in ob.modifiers if m.type == "ARMATURE"), None)
        if mod is None or mod.object is not arm_obj:
            raise SystemExit(f"{role}: lost its armature modifier in the join")
    rig.build_clips(arm_obj, team_id)
    before = tuple(image.size)
    if image.size[0] > TEXTURE_PX:
        image.scale(TEXTURE_PX, TEXTURE_PX)
    log(f"{team_id}: base_color {before[0]}x{before[1]} -> {image.size[0]}x{image.size[1]}")
    if GLOVE_RETINT:
        n0 = len(uv)
        glove = np.zeros(n0, bool)
        for h in hand_masks_f1.values():
            glove |= h[:n0]
        # cloth only: the skin (face, neck, any bare hand) keeps the bake's own tones (round 2's bleed pass had tinted
        # the face olive)
        # The skin is where skin is: the face and the neck, above the shoulders. The colour class alone also matches the
        # glove's orange bled onto the cuffs (L* 22, a* 14), which is cloth -- a gloved figure has no skin at the wrist.
        hx, hy = J0["head_xy"]
        skin = cls0["skin"][:n0] & ~glove & (co0[:, 2] > SHOULDER_Z - 0.12) & (np.hypot(co0[:, 0] - hx, co0[:, 1] - hy) < 0.25)
        # by GEOMETRY, every colour: a class mask leaves the faces that straddle a class edge untouched, and the gate's
        # sleeve sample (forearm-dominant, 6 cm behind the wrist) read 19-37% orange texels through those gaps
        cuff = np.zeros(n0, bool)
        for side_ in ("R", "L"):
            cuff |= np.linalg.norm(co0 - J0["wrist"][side_], axis=1) < CUFF_RETINT_M
        cuff &= ~glove & ~skin & ~gun_mask_f1[:n0]
        cuff_all = cuff.copy()
        sleeve = np.zeros(n0, bool)
        for side_ in ("R", "L"):
            sleeve |= np.linalg.norm(co0 - J0["wrist"][side_], axis=1) < SLEEVE_BLEED_M
        sleeve &= ~glove & ~skin & ~gun_mask_f1[:n0] & ~cls0["boot"][:n0]
        # the vest: near-black neutral texels of the trunk between the belt and the shoulders, inside the chest's width,
        # not the gun, the fists, the skin or the boots
        sxy0 = (J0["leg"]["R"] + J0["leg"]["L"]) / 2
        vest = ((cls0["L"][:n0] <= VEST_L_MAX) & (cls0["C"][:n0] < VEST_C_MAX) & (co0[:, 2] > J0["belt"] - 0.06)
                & (co0[:, 2] < SHOULDER_Z + VEST_TOP_ABOVE_SHOULDER_M) & (np.abs(co0[:, 1] - sxy0[1]) < TORSO_HALF_W)
                & ~glove & ~skin & ~gun_mask_f1[:n0] & ~cls0["boot"][:n0]
                # never a brown or a khaki (the pilot's black vest, C* under 8, cannot be either; a team whose carrier is
                # a dark blue-grey read by a wider band can: its gloves' dull-brown gauntlets and its shirt's shadows)
                & ~cls0["brown"][:n0] & ~cls0["khaki"][:n0])
        if not CUFF_TAKES_VEST:
            cuff = cuff_all & ~vest
            log(f"cuff: {int((cuff_all & vest).sum())} carrier vertices within {CUFF_RETINT_M * 100:.0f} cm of a wrist left to the carrier's coyote")
        # B3: the glove by TEXEL (the hand weight across each face, cut 1 cm proximal of the wrist); the glove blob ahead
        # of the wrist (Meshy's glove colour) counts as hand
        hw = np.maximum(hand_w_f1[:n0], glove_blob_f1[:n0].astype(float))
        tws = []
        for side_ in ("R", "L"):
            ax_ = J0["wrist"][side_] - J0["elbow"][side_]; ax_ = ax_ / np.linalg.norm(ax_)
            tws.append(((co0 - J0["wrist"][side_]) @ ax_, np.linalg.norm(co0 - J0["wrist"][side_], axis=1)))
        t_wrist = np.where(tws[0][1] <= tws[1][1], tws[0][0], tws[1][0])
        glove_tex, covered_ = _glove_texels(src_for_uv.data, uv, hw, t_wrist, image.size[0], image.size[1])
        Jw = {s_["prefix"]: [(Js[s_["prefix"]]["wrist"][sd] + np.array([s_["x"], s_["y"], 0.0]),
                              Js[s_["prefix"]]["elbow"][sd] + np.array([s_["x"], s_["y"], 0.0])) for sd in ("R", "L")]
              for s_ in figures}
        fin_ = _final_glove_texels(merged["uniform"], Jw, image.size[0], image.size[1])
        log(f"glove: {int((fin_ & ~glove_tex).sum())} more texels from the finished fist faces")
        glove_tex |= fin_
        # the cuff by texel: every texel of a face with a cuff vertex that is not the glove's, and its own padding
        cuff_raster = _face_mask_any(src_for_uv.data, uv, cuff, image.size[0], image.size[1])
        cuff_tex = (cuff_raster | (_dilate(cuff_raster, RETINT_PAD_PX) & ~covered_)) & ~glove_tex
        log(f"glove: {int(glove_tex.sum())} texels by interpolated hand weight (cut {GLOVE_CUT_M * 100:.0f} cm proximal), "
            f"cuff {int(cuff_tex.sum())} texels")
        patch = {}
        if cfg.get("sleeve_patch"):
            # the upper arms: what their bones own, and the OUTER half of each arm's capsule whatever owns it (the firing
            # arm hangs against the carrier's side, and the half of its patch nearest the chest is weighted to the spine)
            outer = np.zeros(n0, bool)
            for side_, sgn_ in (("R", -1.0), ("L", 1.0)):
                a_, b_ = J0["shoulder"][side_], J0["elbow"][side_]
                d_ = b_ - a_; L_ = float(np.linalg.norm(d_)); d_ = d_ / L_
                t_ = np.clip((co0 - a_) @ d_, 0.1 * L_, L_)
                off_ = co0 - a_ - np.outer(t_, d_)
                outer |= (np.linalg.norm(off_, axis=1) < SLEEVE_PATCH_R_M) & (sgn_ * off_[:, 1] > -0.01)
            patch_tex, arm_khaki_tex, zone_n = _sleeve_patch_texels(src_for_uv.data, uv, ((arm_w_f1[:n0] >= 0.5) | outer) & ~glove & ~skin & ~gun_mask_f1[:n0], image)
            # ...and the SHOULDERS, whatever owns them: within SHOULDER_PATCH_R_M of a shoulder joint or of the whole upper
            # arm's line, less the carrier's own islands. The bake left blue-grey shards with khaki triangles on the shoulder
            # caps and behind the firing arm (strap ends and the back of the right patch, weighted to the spine); in the
            # aimed clips the arm's web stretches them across the whole shoulder.
            carrier_tex = _carrier_texels(src_for_uv.data, uv, vest & ~glove, image.size[0], image.size[1])
            cap = np.zeros(n0, bool)
            for side_ in ("R", "L"):
                a_, b_ = J0["shoulder"][side_], J0["elbow"][side_]
                d_ = b_ - a_; L_ = float(np.linalg.norm(d_)); d_ = d_ / L_
                t_ = np.clip((co0 - a_) @ d_, 0.0, L_)
                cap |= np.linalg.norm(co0 - a_ - np.outer(t_, d_), axis=1) < SHOULDER_PATCH_R_M
            cap_tex, cap_khaki_tex, cap_n = _sleeve_patch_texels(src_for_uv.data, uv, cap & ~glove & ~skin & ~gun_mask_f1[:n0], image)
            patch_tex |= cap_tex & ~carrier_tex
            arm_khaki_tex |= cap_khaki_tex & ~carrier_tex
            patch_tex &= ~glove_tex
            # ...and never a texel under a face with a gun vertex (the gun's own island, which a skirt face rasters over)
            patch_tex &= ~_dilate(_face_mask(src_for_uv.data, uv, gun_mask_f1[:n0], image.size[0], image.size[1], min_verts=1), 2)
            log(f"sleeve patch: {int(patch_tex.sum())} of the upper arms' {zone_n} and the shoulders' {cap_n} texels are not the sleeve's khaki")
            patch = {"sleeve_patch": patch_tex}
            # the carrier's stray faces: a face most of whose vertices are carrier, on no carrier island (a strap's end on a
            # shirt island, the yoke between the straps), still the bake's blue-grey after the islands' retint
            W_, H_ = image.size
            px_ = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px_); px_ = px_.reshape(H_, W_, 4)
            lab_ = _lab(px_[..., :3].astype(np.float64))
            dark_ = (lab_[..., 0] <= VEST_L_MAX) & (np.hypot(lab_[..., 1], lab_[..., 2]) < VEST_C_MAX)
            stray = _face_mask(src_for_uv.data, uv, vest & ~glove, W_, H_) & dark_ & ~carrier_tex & ~patch_tex & ~glove_tex
            log(f"vest: {int(stray.sum())} blue-grey texels on carrier faces outside the carrier's islands")
            if stray.any():
                patch["vest_stray"] = stray
        uniform_v = cls0["khaki"][:n0] & ~glove & ~skin & (co0[:, 2] > BOOT_Z_MAX)
        if patch:
            # the uniform as `_retint` would raster it, and the upper arms' khaki texels it would have missed
            uniform_v = _dilate(_face_mask(src_for_uv.data, uv, uniform_v, image.size[0], image.size[1]), RETINT_PAD_PX) | (arm_khaki_tex & ~glove_tex)
        _retint(image, src_for_uv, uv, {
            "boot": cls0["boot"][:n0] & ~glove & ~skin,
            "uniform": uniform_v,
            # the carrier's islands, less the glove's own faces (a fist sculpted against the vest can share its island)
            "vest": _carrier_texels(src_for_uv.data, uv, vest & ~glove, image.size[0], image.size[1]) & ~glove_tex,
            # after the uniform (whose grown mask shifts a patch's rim with the khaki round it) and the carrier (whose
            # islands took the patch's chevron for their own), before the cuffs
            **patch,
            "cuff": cuff_tex,
            "sleeve_bleed": sleeve,
            # last, so nothing paints over the glove
            "glove": glove_tex,
        })
        if cfg.get("sweep_leftovers"):
            # on the atlas as the retints left it: what is still the bake's blue-slate above the belt, and coyote off the carrier
            W_, H_ = image.size
            px_ = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px_); px_ = px_.reshape(H_, W_, 4)
            lab_ = _lab(px_[..., :3].astype(np.float64))
            L_, a_c, b_c = lab_[..., 0], lab_[..., 1], lab_[..., 2]
            # blue-slate, not the web belt's dark green (a* under -2) nor a shadowed olive (b* over 3)
            slate = (L_ < 34.0) & (np.hypot(a_c, b_c) < 16.0) & (b_c < 3.0) & (a_c > -2.0)
            coyote = (L_ > 28.0) & (a_c > 2.5) & (b_c > 20.0)
            # the bake's own khaki, never shifted (a face of the patch's or a strap's dark vertices): lighter and less red
            # than the carrier's coyote (L* 43, a* 7), yellower than the olive
            khaki_left = (L_ > 47.0) & (b_c > 21.0) & (a_c > -1.0) & (a_c < 4.5)
            me_ = src_for_uv.data
            keep_out = glove | skin | gun_mask_f1[:n0] | cls0["boot"][:n0]
            trunk_v = (co0[:, 2] > J0["belt"] - 0.06) & (co0[:, 2] < J0["chin"]) & ~keep_out
            collar_v = (co0[:, 2] > SHOULDER_Z + 0.03) & (co0[:, 2] < J0["chin"]) & (np.hypot(co0[:, 0] - hx, co0[:, 1] - hy) < 0.14)
            arm_v = ((arm_w_f1[:n0] >= 0.25) | outer | cap) & ~keep_out
            olive_tex = _face_mask(me_, uv, (arm_v | collar_v) & trunk_v | (arm_v & ~keep_out), W_, H_) & ~carrier_tex & ~glove_tex
            trunk_tex = _face_mask(me_, uv, trunk_v, W_, H_, min_verts=3) & ~glove_tex
            # never the gun's own texels: a skirt face (one gun vertex, two on a sleeve) rasters over the gun's island, the
            # gun IS blue-slate, and the first sweep painted the receiver's rear olive, the stock's texel with it (13 Nov)
            gun_tex = _dilate(_face_mask(me_, uv, gun_mask_f1[:n0], W_, H_, min_verts=1), 2)
            olive_tex &= ~gun_tex; trunk_tex &= ~gun_tex
            _repaint(image, slate & olive_tex, RETINT["sleeve_patch"]["target"], 0.1, "blue-slate on the arms, shoulders and collar -> olive")
            _repaint(image, slate & trunk_tex & ~olive_tex, _lab(np.array([RETINT["vest"]["rgb"]], np.float64) / 255.0)[0], 0.3,
                     "blue-slate on the trunk -> the carrier's coyote")
            _repaint(image, (coyote | khaki_left) & olive_tex, RETINT["sleeve_patch"]["target"], 0.1, "coyote and unshifted khaki on the arms and shoulder caps -> olive")
            _repaint(image, khaki_left & trunk_tex & ~olive_tex, _lab(np.array([RETINT["vest"]["rgb"]], np.float64) / 255.0)[0], 0.3,
                     "unshifted khaki on the trunk -> the carrier's coyote")
            if cfg.get("sweep_navy"):
                # Round 3 (the second Opus review's "2 bake shards"): three faces a man the slate rule let through, on the
                # left shoulder strap behind (5.6 cm2) and at the nape of the collar (5.8 and 9.8 cm2). They are NAVY, not
                # slate: Lab (14.5..15.7, -4.8..-6.2, -10.5..-14.7), and the slate rule keeps a* over -2 so as not to take
                # the web belt's dark green. A texel that blue (b* under -8) is no green; it is taken only where every
                # vertex of its face stands 10 cm or more over the belt (the drop-leg rig on the thigh is navy and stays).
                # (read on the atlas as the sweeps above left it: what they already took is no longer navy)
                image.pixels.foreach_get(px_.reshape(-1)); lab_n = _lab(px_[..., :3].astype(np.float64))
                navy = (lab_n[..., 0] < 34.0) & (lab_n[..., 2] < -8.0)
                hi_v = trunk_v & (co0[:, 2] > J0["belt"] + 0.10)
                hi_tex = _face_mask(me_, uv, hi_v, W_, H_, min_verts=3) & ~glove_tex & ~gun_tex
                _repaint(image, navy & hi_tex & olive_tex, RETINT["sleeve_patch"]["target"], 0.1, "navy on the collar and shoulders -> olive")
                _repaint(image, navy & hi_tex & ~olive_tex, _lab(np.array([RETINT["vest"]["rgb"]], np.float64) / 255.0)[0], 0.3,
                         "navy on the trunk's straps -> the carrier's coyote")
            if cfg.get("sweep_hem"):
                _sweep_hem(image, src_for_uv.data, uv, co0, (~keep_out) & ~arm_v & (co0[:, 2] <= J0["belt"] + 0.10),
                           co0[:, 2] >= J0["belt"] - 0.06, glove_tex | gun_tex)
    if "stock" in cfg:
        # The texel the stock and the rail plates are painted with, re-pinned on the FINISHED atlas: the middle of a solid
        # 7 x 7 block of the gun's own island nearest the receiver's tone. The vertex texel they were built with sat on a
        # thin island of the 8k bake; at 2048 its neighbours are a sleeve's, and the stock rendered grey-green (13 Nov).
        W_, H_ = image.size
        px_ = np.empty(W_ * H_ * 4, np.float32); image.pixels.foreach_get(px_); px_ = px_.reshape(H_, W_, 4)
        own = _face_mask(src_for_uv.data, uv, gun_mask_f1[: len(uv)], W_, H_, min_verts=3)
        k_ = 3
        def box(a_):
            c_ = np.cumsum(np.cumsum(np.pad(a_, ((1, 0), (1, 0))), 0), 1)
            out_ = np.zeros_like(a_, dtype=np.float64)
            out_[k_:H_ - k_, k_:W_ - k_] = (c_[2 * k_ + 1:, 2 * k_ + 1:] - c_[:-2 * k_ - 1, 2 * k_ + 1:] - c_[2 * k_ + 1:, :-2 * k_ - 1] + c_[:-2 * k_ - 1, :-2 * k_ - 1])
            return out_ / (2 * k_ + 1) ** 2
        solid = box(own.astype(np.float64)) > 0.999
        lab_ = _lab(px_[..., :3].astype(np.float64))
        mean_ = np.stack([box(lab_[..., i]) for i in range(3)], -1)
        var_ = sum(box(lab_[..., i] ** 2) - mean_[..., i] ** 2 for i in range(3))
        de_ = np.linalg.norm(mean_ - tube_lab, axis=-1) + np.sqrt(np.maximum(var_, 0.0))
        de_[~solid] = np.inf
        ty, tx = np.unravel_index(int(np.argmin(de_)), de_.shape)
        if not np.isfinite(de_[ty, tx]) or de_[ty, tx] > 6.0:
            raise SystemExit(f"{team_id}: no solid block of the gun's island near the receiver's tone (best {de_[ty, tx]:.1f}): the stock has no texel")
        new_uv = ((tx + 0.5) / W_, (ty + 0.5) / H_)
        wme = merged["weapon"].data
        uvl_ = wme.uv_layers.active.data
        n_re = 0
        for l_ in uvl_:
            if abs(l_.uv[0] - stock_uv[0]) < 1e-6 and abs(l_.uv[1] - stock_uv[1]) < 1e-6:
                l_.uv = new_uv; n_re += 1
        log(f"{team_id}: the stock's texel re-pinned on the finished atlas: uv {np.round(new_uv, 4)}, Lab {np.round(mean_[ty, tx], 1)} "
            f"(the receiver's median {np.round(tube_lab, 1)}), block sd {math.sqrt(max(var_[ty, tx], 0.0)):.2f}; {n_re} corners moved")
        if n_re == 0:
            raise SystemExit(f"{team_id}: no corner of the weapon mesh carries the stock's texel: nothing to re-pin")
    bpy.data.objects.remove(src_for_uv, do_unlink=True)
    if "mortar" in cfg:
        # the team's one atlas (mortar_team_gear.compose_atlas): the finished body bake to its top-left quadrant, the
        # mortar's to the top-right, the texel blocks below; the glove texel the validator reads moves with the body
        import mortar_team_gear as mtg
        W0 = image.size[0]
        mtg.compose_atlas(image, merged, cfg["mortar"]["atlas_px"])
        gx, gy = GLOVE_TEXEL[team_id]
        A_ = cfg["mortar"]["atlas_px"]
        GLOVE_TEXEL[team_id] = (int(round(gx * A_ / W0)), int(round(gy * A_ * mtg.BODY_V / W0)))
        log(f"{team_id}: glove texel ({gx}, {gy}) on the {W0} bake -> {GLOVE_TEXEL[team_id]} on the atlas")
    rig.export_glb(arm_obj, path, materials=True, jpeg_quality=JPEG_QUALITY)
    _stamp_extras(path, team_id, {s["prefix"]: dict(Js[s["prefix"]], gun=dict(Jship[s["prefix"]]["gun"],
                  centre=Jship[s["prefix"]]["gun"]["centre"] + np.array([s["x"], s["y"], 0.0])), slot=(s["x"], s["y"], 0.0)) for s in figures}, gun_tris, hand_tris)
    blend_out = os.environ.get("SKINNED_BLEND_OUT")
    if blend_out:
        # The source beside the GLB carries the atlas the GLB carries: the retinted 2048 buffer, not the 8k bake the
        # importer read (the packed file is still the 8k PNG after `scale`, 70 MB, and without the retint). Each image
        # is re-made as a generated one from its own pixels and packed (a generated image packs as PNG).
        for im in list(bpy.data.images):
            if not im.size[0]:
                continue
            w_, h_ = im.size
            px_ = np.empty(w_ * h_ * 4, np.float32); im.pixels.foreach_get(px_)
            new = bpy.data.images.new(im.name + "_atlas", w_, h_, alpha=True)
            new.pixels.foreach_set(px_)
            new.pack()
            im.user_remap(new)
            name_ = im.name
            bpy.data.images.remove(im)
            new.name = name_
        os.makedirs(os.path.dirname(blend_out), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=blend_out, copy=True)
        log(f"{team_id}: scene saved to {blend_out}")
    log(f"{team_id}: wrote {os.path.relpath(path, REPO)}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = None
    if "--out" in argv:
        out = argv[argv.index("--out") + 1]; argv = [a for a in argv if a not in ("--out", out)]
    for name in argv or ["inf_squad"]:
        if name not in SOURCES:
            raise SystemExit(f"unknown team {name!r}; have {sorted(SOURCES)}")
        build_team(name, out)


if __name__ == "__main__":
    main()
