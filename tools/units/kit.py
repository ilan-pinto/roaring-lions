"""Parts every Roaring Lions infantry team is assembled from.

The building kit's reasoning applies unchanged: consistency should be structural
and distinctness authored. So a helmet is one function call everywhere, and what
separates a mortar team from an RPG team lives in the author_*.py scripts.

**No armature.** A posture is a different arrangement of the same parts, not a
deformation of one rig. Three reasons, in order of weight:

  * It is deterministic and reviewable as code. A rig's pose is data in a .blend
    that nobody can diff; `figure(posture="kneeling")` is a line in a script.
  * It needs no rigged source model. The only one the project ever held,
    `art/src/soldier_kolos.fbx` (KolosStudios, licence never verified -- one of
    the three CONTRIBUTING.md violations the rig-contract spec recorded), was
    never read by this file and was deleted from HEAD on 2026-09-25. Every
    proportion below is a constant in this file (FIGURE_H and what derives from
    it), so rebuilding infantry depends on no external model at all.
  * It is enough. ART_PIPELINE.md section 0 states that at 40-80 px model quality
    is nearly irrelevant, and the rig contract measured infantry at 25 px wide.
    Blocky is the correct budget at that size, not a compromise.

Two rules carried over from the building kit, both easy to get wrong:

  * **Real vertex coordinates, object scale always 1.** Nothing here calls
    `obj.scale`; every part builds its geometry at final size with `from_pydata`.
  * **Every part declares `rl_role`**, which is how the renderer assigns
    materials.

One rule specific to figures:

  * **A figure is built at the origin and placed by `at`.** Composing at the
    origin and translating verts keeps every posture's contact point at z=0, so
    a kneeling figure's knee and a standing figure's boots sit on the same
    ground. Getting this wrong makes a team look like it is standing in a hole.

World scale is `dimetric.UNITS_PER_TILE` -- 3.0 units per tile, about a metre per
unit. A standing figure is 1.8 tall.
"""
import math
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from dimetric import UNITS_PER_TILE  # noqa: E402

#: Material roles. `uniform` and `webbing` are the two body tones; a unit's
#: faction picks which ramp they resolve to, so the same kit builds KDF olive and
#: militia dust without a second set of parts.
#: `boot` and `face` are separate from `webbing` so footwear and faces can leave
#: the uniform's ramp entirely -- boots are black on a real soldier and a face is
#: the one warm note on the figure, and neither reads if it is another step of the
#: same green.
#: `launcher` (GH-2955, 24 Dec 2026): a painted launch tube with its sight and stand, apart from `weapon` because the
#: renderer shades `weapon` as gunmetal and adds the sun glint to it, and a painted tube 1.2 m long drew as a white rod.
ROLES = ("uniform", "webbing", "boot", "face", "skin_shadow", "keffiyeh",
         "weapon", "metal", "wood", "charge", "launcher")

#: A standing figure, head to boot. Everything else is proportioned from it.
FIGURE_H = 1.8

#: Contact heights per posture, as a fraction of FIGURE_H. Used to keep the
#: weapon a figure carries at the right height without each author script
#: re-deriving it.
POSTURE_EYE = {"standing": 0.88, "kneeling": 0.62, "prone": 0.16}


def new_scene():
    """An empty file. Author scripts start from nothing, every time."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def save(path):
    """Write the .blend. Unit sources are tracked in plain git, like buildings."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=path)
    print(f"saved {path} ({len(bpy.data.objects)} objects)")


def tiles(n):
    """Tiles to world units."""
    return n * UNITS_PER_TILE


def _mesh(name, verts, faces, role):
    if role not in ROLES:
        raise ValueError(f"{name}: unknown role {role!r}, expected one of {ROLES}")
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    ob["rl_role"] = role
    bpy.context.collection.objects.link(ob)
    return ob


def _box_verts(size, at):
    sx, sy, sz = (s / 2.0 for s in size)
    cx, cy, cz = at
    return [
        (cx - sx, cy - sy, cz - sz), (cx + sx, cy - sy, cz - sz),
        (cx + sx, cy + sy, cz - sz), (cx - sx, cy + sy, cz - sz),
        (cx - sx, cy - sy, cz + sz), (cx + sx, cy - sy, cz + sz),
        (cx + sx, cy + sy, cz + sz), (cx - sx, cy + sy, cz + sz),
    ]


_BOX_FACES = [
    (0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1),
    (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0),
]


def box(name, size, at, role="uniform"):
    """A cuboid. `size` is (sx, sy, sz); `at` is its centre."""
    return _mesh(name, _box_verts(size, at), list(_BOX_FACES), role)


def rot_z(name, size, at, yaw, role="uniform"):
    """A cuboid yawed about its own centre, built with real coordinates.

    Needed because object rotation is as forbidden here as object scale: the
    render rig reads vertex positions to size the frame, and an unapplied
    rotation would report the unrotated box.
    """
    cx, cy, cz = at
    c, s = math.cos(yaw), math.sin(yaw)
    verts = []
    for x, y, z in _box_verts(size, (0.0, 0.0, 0.0)):
        verts.append((cx + x * c - y * s, cy + x * s + y * c, cz + z))
    return _mesh(name, verts, list(_BOX_FACES), role)


def rbox(name, size, at, yaw=0.0, chamfer=0.3, size_top=None, role="uniform"):
    """A cuboid with its four vertical edges chamfered into an octagon.

    Same reasoning `prism()`'s docstring already gives for going 4-sided ->
    10-sided ("a box has four hard corners... at any facing one of them
    points at the camera"), applied to the kit's remaining hard-surface
    gear -- pouches, plates, boots -- which `box()`/`rot_z()` still leave
    sharp. Top and bottom stay flat caps on purpose: gear is worn on a body,
    not sculpted like one, and should keep reading as structured kit rather
    than dissolve into another blob. `chamfer` is the corner cut as a
    fraction of the shorter of each cap's own x/y half-extents -- 0
    reproduces `box()` exactly, 1 is a diamond.

    `size_top`, like `prism()`'s `r_top`, lets the cap narrow going up --
    `size` alone always describes the bottom cap. A low-profile plate
    carrier is fuller at the chest than the belt, and a panel the same width
    top to bottom reads as a flat slab rather than a fitted carrier -- the
    one thing a chamfer alone cannot fix, since it only rounds a corner, it
    does not move one.
    """
    sx0, sy0, sz = (v / 2.0 for v in size)
    sx1, sy1, _ = (v / 2.0 for v in (size_top if size_top is not None else size))
    cx, cy, cz = at

    def ring(sx, sy):
        ch = max(0.0, min(1.0, chamfer)) * min(sx, sy)
        return [
            (sx - ch, sy), (sx, sy - ch), (sx, -(sy - ch)), (sx - ch, -sy),
            (-(sx - ch), -sy), (-sx, -(sy - ch)), (-sx, sy - ch), (-(sx - ch), sy),
        ]

    cyaw, syaw = math.cos(yaw), math.sin(yaw)
    n = 8
    verts = []
    for z, (sx, sy) in ((-sz, (sx0, sy0)), (sz, (sx1, sy1))):
        for x, y in ring(sx, sy):
            verts.append((cx + x * cyaw - y * syaw, cy + x * syaw + y * cyaw, cz + z))
    faces = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    faces.append(tuple(range(n)))
    faces.append(tuple(range(2 * n - 1, n - 1, -1)))
    return _mesh(name, verts, faces, role)


def tube(name, length, radius, at, yaw=0.0, pitch=0.0, sides=8, role="weapon"):
    """A capped cylinder along +x, then pitched and yawed, at real coordinates.

    `pitch` is the lever that separates an RPG from a Spike launcher in
    silhouette: level reads as one weapon, steeply up as another, and the art
    gate sees the difference where it cannot see a texture.
    """
    cx, cy, cz = at
    cp, sp = math.cos(pitch), math.sin(pitch)
    cyaw, syaw = math.cos(yaw), math.sin(yaw)
    rings = []
    for end in (-length / 2.0, length / 2.0):
        ring = []
        for k in range(sides):
            a = 2.0 * math.pi * k / sides
            y, z = radius * math.cos(a), radius * math.sin(a)
            # pitch about y, then yaw about z
            px, pz = end * cp - z * sp, end * sp + z * cp
            ring.append((cx + px * cyaw - y * syaw, cy + px * syaw + y * cyaw, cz + pz))
        rings.append(ring)
    verts = rings[0] + rings[1]
    faces = [(i, (i + 1) % sides, sides + (i + 1) % sides, sides + i) for i in range(sides)]
    faces.append(tuple(range(sides)))
    faces.append(tuple(range(2 * sides - 1, sides - 1, -1)))
    return _mesh(name, verts, faces, role)


# --- the figure ------------------------------------------------------------


def prism(name, r_bottom, r_top, height, at, sides=10, yaw=0.0, squash=1.0, role="uniform"):
    """A tapered n-sided prism, standing on +z. The limb and torso primitive.

    This exists because the first two passes built a figure entirely from
    axis-aligned cuboids, and the result did not read as a person. Two reasons,
    both structural rather than a matter of tuning sizes:

      * **A box has parallel sides.** A thigh that is the same width at the hip
        and the knee is a slab. Every limb on a body tapers, and the taper is
        what the eye uses to tell a limb from a crate.
      * **A box has four hard corners.** At any facing one of them points at the
        camera, so the outline is a staircase of right angles. Ten sides puts the
        outline within a pixel of a smooth curve at the size these render at.

    `squash` flattens the cross-section in y, so a forearm can be oval rather
    than round without needing a second primitive.
    """
    cx, cy, cz = at
    verts, faces = [], []
    cy_, sy_ = math.cos(yaw), math.sin(yaw)
    for level, r in ((0.0, r_bottom), (height, r_top)):
        for k in range(sides):
            a = 2.0 * math.pi * k / sides + math.pi / sides
            lx, ly = r * math.cos(a), r * math.sin(a) * squash
            verts.append((cx + lx * cy_ - ly * sy_, cy + lx * sy_ + ly * cy_, cz + level))
    for k in range(sides):
        n = (k + 1) % sides
        faces.append((k, n, sides + n, sides + k))
    faces.append(tuple(range(sides)))
    faces.append(tuple(range(2 * sides - 1, sides - 1, -1)))
    return _mesh(name, verts, faces, role)


def dome(name, radius, height, at, segments=10, rings=3, role="metal"):
    """A faceted half-dome. The helmet, and the reason a figure reads as a person.

    A cube head is the single thing that made the first pass look like stacked
    boxes rather than soldiers: at any facing a cube shows a hard corner where a
    head should show a curve, and a corner the width of the shoulders reads as
    cargo. Ten segments is enough that the outline is smooth once downsampled and
    cheap enough to build nine teams from.
    """
    cx, cy, cz = at
    verts, faces = [], []
    for r in range(rings + 1):
        phi = (math.pi / 2.0) * r / rings
        rr, zz = radius * math.cos(phi), height * math.sin(phi)
        for k in range(segments):
            a = 2.0 * math.pi * k / segments
            verts.append((cx + rr * math.cos(a), cy + rr * math.sin(a), cz + zz))
    for r in range(rings):
        for k in range(segments):
            a0, a1 = r * segments + k, r * segments + (k + 1) % segments
            b0, b1 = a0 + segments, a1 + segments
            faces.append((a0, a1, b1, b0))
    faces.append(tuple(range(rings * segments, (rings + 1) * segments)))
    faces.append(tuple(range(segments - 1, -1, -1)))
    return _mesh(name, verts, faces, role)


# --- organic primitives ----------------------------------------------------
#
# The three passes before this one were hard-surface by construction: cuboids,
# then tapered prisms with perfect circular cross-sections and dead-straight
# axes. Those read as machined parts however the proportions were tuned, because
# a constant cross-section and a straight axis are both things bodies never have.
#
# What follows replaces the primitive rather than the numbers, again -- but this
# time toward biology instead of merely away from boxes.


def _wobble(k, sides, amount, phase):
    """A deterministic per-vertex radius nudge, so no cross-section is a circle.

    Deterministic on purpose: Math.random has no place in an asset that must
    re-render identically, and the sim's PRNG is not available here. Two
    incommensurate harmonics give an outline that never repeats around the ring
    and never repeats between rings.
    """
    a = 2.0 * math.pi * k / sides
    return 1.0 + amount * (math.sin(a * 3.0 + phase) * 0.6 + math.sin(a * 5.0 - phase * 1.7) * 0.4)


def limb(name, waypoints, sides=9, squash=0.88, wobble=0.05, role="uniform"):
    """A limb lofted through waypoints, each `(x, y, z, radius)`.

    Three things here are the whole difference between a leg and a cone:

      * **Radius is not monotonic.** A calf swells above the ankle and narrows
        again at the knee -- 0.042 to 0.062 to 0.052. A single taper cannot do
        that, and it is the most recognisable soft-tissue cue on a human leg.
      * **The axis bends.** Waypoints carry their own x and y, so a limb bows
        instead of running straight. Straight limbs are the strongest machine
        cue a figure can have.
      * **Nine sides, not ten, plus `wobble`.** An odd ring has no mirror plane,
        and the harmonic nudge means no cross-section is a true circle. The brief
        bans perfect cylinders; this is that ban expressed in geometry.

    Rings are horizontal rather than perpendicular to the local axis. At the
    bends a body actually has -- a few degrees -- the difference is under a pixel,
    and it avoids carrying a reference frame along the curve for no visible gain.
    """
    verts, faces = [], []
    for i, (cx, cy, cz, r) in enumerate(waypoints):
        phase = i * 1.31
        for j in range(sides):
            a = 2.0 * math.pi * j / sides
            rr = r * _wobble(j, sides, wobble, phase)
            verts.append((cx + rr * math.cos(a), cy + rr * math.sin(a) * squash, cz))
    for i in range(len(waypoints) - 1):
        for j in range(sides):
            n = (j + 1) % sides
            a0, a1 = i * sides + j, i * sides + n
            faces.append((a0, a1, a1 + sides, a0 + sides))
    faces.append(tuple(range(sides)))
    faces.append(tuple(range(len(verts) - 1, len(verts) - sides - 1, -1)))
    return _mesh(name, verts, faces, role)


def blob(name, at, radius, squash=(1.0, 0.9, 0.85), sides=9, rings=3, wobble=0.06, role="uniform"):
    """An irregular ellipsoid. Joints, and the fix for "a stack of solids".

    The previous figure butt-joined its segments, so a shoulder was a corner
    where a thigh met a torso. A blob at each joint gives the silhouette a
    continuous curve across the junction, which is what stops the eye reading two
    parts instead of one limb.
    """
    cx, cy, cz = at
    sx, sy, sz = squash
    verts, faces = [], []
    for r in range(rings + 2):
        phi = math.pi * r / (rings + 1)
        rr, zz = math.sin(phi), -math.cos(phi)
        for j in range(sides):
            a = 2.0 * math.pi * j / sides
            w = _wobble(j, sides, wobble, r * 0.9)
            verts.append((cx + radius * sx * rr * math.cos(a) * w,
                          cy + radius * sy * rr * math.sin(a) * w,
                          cz + radius * sz * zz))
    for r in range(rings + 1):
        for j in range(sides):
            n = (j + 1) % sides
            a0, a1 = r * sides + j, r * sides + n
            faces.append((a0, a1, a1 + sides, a0 + sides))
    return _mesh(name, verts, faces, role)


def mitznefet(name, at, yaw=0.0, radius_min=0.19, radius_max=0.31, droop=0.12, role="uniform"):
    """The floppy, oversized, asymmetrical helmet cover.

    The single strongest silhouette-breaker on the figure, and the reason is
    geometric rather than stylistic: a helmet is a dome, a dome is the most
    machine-like form a head can have, and at 25 px a head is the first thing the
    eye resolves. This roughly doubles apparent head width and destroys the
    dome's rotational symmetry, so the head stops being a sphere from every
    facing.

    Deliberately not mirror-symmetric. Radius sweeps `radius_min` to
    `radius_max` once around, and the far side hangs `droop` lower, so the
    profile differs at every one of the 16 facings. A symmetric cover would just
    be a bigger dome.
    """
    cx, cy, cz = at
    sides = 11  # odd, so there is no facing at which two lobes line up
    verts = [(cx, cy, cz + 0.035)]
    for j in range(sides):
        a = 2.0 * math.pi * j / sides
        # One slow sweep plus a faster ripple: an oversized cloth cover hangs in
        # a few broad lobes rather than evenly.
        # `t` is 0 at the brow and 1 at the rear, so the flare and the droop both
        # grow backwards. A cover that hung evenly all round buried the face:
        # from a 30-degree camera an even skirt at crown height completely
        # encloses a head, and the figure rendered with no skin visible at all.
        # A real one clears the brow and gathers behind.
        t = 0.5 - 0.5 * math.cos(a + 0.7)
        r = radius_min + (radius_max - radius_min) * t
        r *= 1.0 + 0.09 * math.sin(a * 3.0 + 1.1)
        dz = -droop * t * t - 0.02 * t * (1.0 + math.sin(a * 2.0))
        ax = a + yaw
        verts.append((cx + r * math.cos(ax), cy + r * math.sin(ax), cz + dz))
    faces = [(0, j + 1, (j + 1) % sides + 1) for j in range(sides)]
    return _mesh(name, verts, faces, role)


def fold(name, at, size, yaw=0.0, role="uniform"):
    """A small irregular bulge -- fabric gathering at a drag point.

    Knees, elbows and the blouse over a boot. Flat palette art cannot shade a
    wrinkle, so a fold has to be geometry that shows up in the outline. At 25 px
    it is sub-pixel and does nothing; at the zoom the figure is judged at it is
    most of what separates cloth from plate.
    """
    sx, sy, sz = size
    return blob(name, at, max(sx, sy, sz) * 0.5,
                squash=(sx / max(sx, sy, sz), sy / max(sx, sy, sz), sz / max(sx, sy, sz)),
                sides=7, rings=2, wobble=0.16, role=role)


def tactical_helmet(name, at, yaw=0.0, radius=0.113, role="uniform"):
    """A modern tactical helmet: shell, rear/ear skirt, NVG mount, side rails.

    Replaces the floppy oversized cover, which was tried as a silhouette-breaker
    and abandoned for a good reason: at the size that actually broke the head's
    roundness it read as a pale mushroom cap wider than the torso, and it buried
    the face from a 30-degree camera. A shape that has to be unrecognisable to do
    its job is the wrong shape.

    The skirt is what keeps this from being a plain dome -- it drops lower at the
    rear and over the ears, so the profile is egg-shaped rather than circular and
    the back of the head reads differently from the front.
    """
    cx, cy, cz = at
    parts = [dome(f"{name}_shell", radius, 0.108, (cx, cy, cz), segments=11, role=role)]
    # Rear and ear skirt: a ring that hangs lower behind than in front.
    sides = 11
    verts, faces = [], []
    for level in (0, 1):
        for j in range(sides):
            a = 2.0 * math.pi * j / sides
            t = 0.5 - 0.5 * math.cos(a + math.pi + yaw * 0.0)   # 0 at brow, 1 at rear
            # Narrow at the brow (t=0), wide at the nape. A skirt at full
            # radius all round reached x=0.119 against the face's 0.093 and,
            # sitting a pixel above it, hid the face from a camera looking
            # down at 30 degrees -- the cause of five failed face fixes.
            r = radius * (0.84 + 0.22 * t)
            # t is 0 at the brow: the front edge stays above HEADGEAR_BROW.
            dz = -0.014 - 0.058 * t if level else 0.010
            ax = a + yaw
            verts.append((cx + r * math.cos(ax), cy + r * math.sin(ax), cz + dz))
    for j in range(sides):
        n = (j + 1) % sides
        faces.append((j, n, n + sides, j + sides))
    parts.append(_mesh(f"{name}_skirt", verts, faces, role))
    c, sn = math.cos(yaw), math.sin(yaw)

    def at_local(dx, dy, dz):
        return (cx + dx * c - dy * sn, cy + dx * sn + dy * c, cz + dz)

    parts.append(rbox(f"{name}_nvg", (0.062, 0.078, 0.050), at_local(0.088, 0.0, 0.052),
                      chamfer=0.26, role="metal"))
    for i, sgn in enumerate((-1.0, 1.0)):
        parts.append(rbox(f"{name}_rail{i}", (0.105, 0.016, 0.022),
                          at_local(0.0, sgn * (radius - 0.004), 0.012), chamfer=0.22, role="metal"))
    # NEW: rear counterweight/battery pouch, balancing the nvg mount's
    # forward mass -- Ops-Core/Team Wendy style. Built here rather than in
    # figure() so every tactical_helmet() call (standing, kneeling, prone)
    # gets it for free and stays in sync with the mount it is balancing.
    parts.append(blob(f"{name}_counterweight", at_local(-radius * 0.78, 0.0, -0.016),
                      radius * 0.46, squash=(0.75, 0.95, 0.65), role="webbing"))
    return parts


def keffiyeh(name, at, yaw=0.0, radius=0.112, role="keffiyeh"):
    """A draped head scarf: crown, then a mantle over the back and one shoulder.

    This is the enemy's silhouette channel, and it is a better one than colour --
    a drape reaching the shoulders makes the head-and-neck outline continuous,
    where a helmet leaves a clear neck gap. So an irregular reads differently from
    a regular at any facing, including from behind, and including in a pure black
    silhouette where the palette cannot help.

    Asymmetric by construction: the mantle hangs to the shoulder on one side and
    a loose tail falls in front on the other.
    """
    cx, cy, cz = at
    parts = [dome(f"{name}_crown", radius, 0.088, (cx, cy, cz), segments=10, role=role)]
    sides = 11
    verts, faces = [], []
    for level in (0, 1, 2):
        for j in range(sides):
            a = 2.0 * math.pi * j / sides
            t = 0.5 - 0.5 * math.cos(a + math.pi)          # 0 at face, 1 at nape
            # Widening and lengthening backwards: cloth gathers on the shoulders.
            r = radius * (0.88 + (0.10 + 0.40 * t) * level * 0.62)
            # Nothing hangs at the face (t=0); the drape gathers behind.
            drop = (0.0, 0.008 + 0.150 * t, 0.030 + 0.290 * t)[level]
            # One side hangs lower -- a real scarf is never even.
            drop *= 1.0 + 0.30 * math.sin(a + 1.9)
            ax = a + yaw
            verts.append((cx + r * math.cos(ax), cy + r * math.sin(ax), cz - drop))
    for level in (0, 1):
        for j in range(sides):
            n = (j + 1) % sides
            a0, a1 = level * sides + j, level * sides + n
            faces.append((a0, a1, a1 + sides, a0 + sides))
    parts.append(_mesh(f"{name}_mantle", verts, faces, role))
    c, sn = math.cos(yaw), math.sin(yaw)
    # The loose tail, over one shoulder at the front.
    tail = (cx + 0.045 * c - 0.115 * sn, cy + 0.045 * sn + 0.115 * c, cz - 0.235)
    parts.append(blob(f"{name}_tail", tail, 0.062, squash=(0.55, 0.9, 1.5),
                      sides=7, wobble=0.18, role=role))
    return parts


#: Body proportions for a 1.8 m figure, as fractions of height, plus limb radii in
#: metres. Named rather than inlined because every posture reads from the same
#: set, so a change to leg length cannot desynchronise the kneeling figure from
#: the standing one.
#:
#: The radii are the important part and they are small: a real upper arm is about
#: 0.10 m across, a thigh 0.15, a shin 0.11. The first two passes used 0.14-0.22
#: boxes for the same parts, which is why the figures read as bulky slabs however
#: the proportions were tuned. Bulk was never a proportion problem -- it was a
#: cross-section problem.
BOOT_H, SHIN_TOP, KNEE_Z, THIGH_TOP = 0.055, 0.26, 0.28, 0.50
BELT_Z, CHEST_Z, SHOULDER_Z, HEAD_Z = 0.52, 0.62, 0.80, 0.865
R_SHIN, R_KNEE, R_THIGH = 0.060, 0.070, 0.088
R_WAIST, R_CHEST, R_NECK = 0.124, 0.165, 0.052
R_UPPERARM, R_FOREARM = 0.058, 0.048
HEAD_W = 0.115

#: Where headgear sits, relative to the head centre, and the contract that makes
#: a face visible at all.
#:
#: Four attempts failed before this, and every one of them tried to push the face
#: *forward* past the headgear. That can never work: a helmet dome is radius 0.113
#: and a keffiyeh crown 0.112, both as wide as the head, so there is no forward
#: position that clears them. Skin measured 0.1% across all sixteen facings each
#: time.
#:
#: A face is visible when it is **below the brim**, not in front of it. So the
#: headgear's bottom edge is pinned at HEADGEAR_BASE and everything worn on the
#: head builds upward from there, leaving a band of face beneath it. The cranium
#: shrinks to 0.075 and hides under the headgear, which is correct anyway -- the
#: headgear is supplying the skull's volume.
HEADGEAR_BASE = 0.005      # head-centre-relative z of any headgear's lowest edge
FACE_TOP = -0.017          # the face must stay below this, or the brim covers it


def smoke_pose(frame, frames):
    """Eased pose parameters for one frame of the smoking idle.

    Returns `(reach, breath, sway)`, each 0..1-ish.

    **The easing lives here, not in the manifest.** `advancePhase` in the renderer
    steps frames at one constant fps per clip -- there is no per-frame hold, so a
    timing curve cannot be expressed. What can be expressed is *pose spacing*:
    put more frames where the motion is slow and fewer through the fast middle,
    which is how hand-drawn sprite animation has always eased. A triangle wave
    through a smoothstep does exactly that -- consecutive frames are close
    together near both extremes and far apart in the middle.

    So the hand appears to slow as it nears the mouth, hold, and slow again at the
    bottom, from uniformly-timed frames.
    """
    t = frame / float(frames)
    tri = 1.0 - abs(2.0 * t - 1.0)          # 0 -> 1 -> 0
    reach = tri * tri * (3.0 - 2.0 * tri)   # smoothstep: slow at both ends
    breath = 0.5 - 0.5 * math.cos(2.0 * math.pi * t)
    # Sway runs at half rate and out of phase, so the weight shift never lines up
    # with the breath -- two synchronised sines read as one mechanical bob.
    sway = math.sin(math.pi * t + 0.9)
    return reach, breath, sway


def figure(prefix, at, posture="standing", yaw=0.0, headgear="helmet", stride=0.0,
           arms=True, leader=False, mirror=False, loadout="regular", smoke=None):
    """One soldier, contact point at z=0 of `at`.

    Fourth pass, and the first built to an organic brief rather than away from
    boxes. What changed, in order of how much it matters at any zoom:

      * **Contrapposto.** Weight on one leg, pelvis tilted, shoulders counter-
        tilted, head yawed off the body axis. A symmetrical stance is a machine
        stance; almost nothing else on this list matters while the figure stands
        square.
      * **No mirror plane.** Limbs, kit and cover are all handed. `mirror` flips
        the handedness so a team is not three clones.
      * **Organic limbs.** `limb()` through waypoints, with the calf swelling
        above the ankle and every axis slightly bowed.
      * **Blobbed joints.** Shoulders, elbows, knees and hips are ellipsoids that
        bridge the segments, so the outline curves across a junction instead of
        cornering.
      * **The cover.** Oversized, floppy, asymmetric -- see `mitznefet`.
      * **Fabric folds** at the knee and elbow drag points, and a blouse over the
        boot.

    `stride` drives the walk cycle. `arms=False` frees the hands for a crew
    weapon. `leader` adds the radio antenna.
    """
    if posture not in POSTURE_EYE:
        raise ValueError(f"{prefix}: unknown posture {posture!r}")
    x0, y0, z0 = at
    parts = []
    c, s = math.cos(yaw), math.sin(yaw)
    H = FIGURE_H
    # Handedness. Everything below reads `hand`, so one flag makes a whole figure
    # the other way round rather than a mirrored copy of the same asset.
    hand = -1.0 if mirror else 1.0

    def place(dx, dy, dz):
        return (x0 + dx * c - dy * s, y0 + dx * s + dy * c, z0 + dz)

    def L(name, waypoints, **kw):
        parts.append(limb(f"{prefix}_{name}", [place(*w[:3]) + (w[3],) for w in waypoints], **kw))

    def BL(name, at_local, radius, **kw):
        parts.append(blob(f"{prefix}_{name}", place(*at_local), radius, **kw))

    def B(name, size, at_local, role="uniform"):
        parts.append(rot_z(f"{prefix}_{name}", size, place(*at_local), yaw, role))

    def RB(name, size, at_local, chamfer=0.3, size_top=None, role="uniform"):
        parts.append(rbox(f"{prefix}_{name}", size, place(*at_local), yaw=yaw,
                          chamfer=chamfer, size_top=size_top, role=role))

    def F(name, at_local, size, role="uniform"):
        parts.append(fold(f"{prefix}_{name}", place(*at_local), size, role=role))

    if posture == "prone":
        # Every part runs horizontally, so this branch cannot use the standing
        # primitives -- see the note that used to be here about prism().
        def C(name, length, radius, at_local, role="uniform"):
            parts.append(tube(f"{prefix}_{name}", length, radius,
                              place(*at_local), yaw=yaw, role=role))
        C("torso", 0.70, 0.125, (0.30, 0.0, 0.125))
        RB("pack", (0.32, 0.30, 0.13), (0.02, 0.02 * hand, 0.255), chamfer=0.26, role="webbing")
        for i, sgn in enumerate((-1.0, 1.0)):
            reach = sgn * stride
            # Splayed unevenly: a prone body's legs are never parallel.
            spread = 0.085 + 0.03 * (1 if sgn * hand > 0 else 0)
            C(f"leg{i}", 0.62, 0.056, (-0.42 + reach * 0.085, sgn * spread, 0.072))
            RB(f"boot{i}", (0.15, 0.13, 0.10), (-0.78 + reach * 0.085, sgn * spread, 0.06),
               chamfer=0.32, role="boot")
            C(f"arm{i}", 0.38, 0.044, (0.44 - reach * 0.075, sgn * 0.165, 0.082))
            BL(f"hand{i}", (0.62 - reach * 0.075, sgn * 0.165, 0.082), 0.043, role="skin_shadow")
            # NEW: glove, an exact uniform scale-up of hand{i} from the same
            # centre with the same squash/sides/wobble -- see the note by the
            # standing/kneeling glove{i} below for why that guarantees full
            # coverage rather than merely looking big enough.
            BL(f"glove{i}", (0.62 - reach * 0.075, sgn * 0.165, 0.082), 0.043 * 1.18, role="webbing")
        C("neck", 0.09, R_NECK, (0.66, 0.0, 0.125), "skin_shadow")
        # NEW: gaiter, a coaxial larger-radius cylinder over the same neck
        # tube -- no wobble on tube() at all, so this is a plain, exact
        # enclosure.
        C("gaiter", 0.09 * 1.15, R_NECK * 1.3, (0.66, 0.0, 0.125), "uniform")
        BL("head", (0.78, 0.0, 0.115), 0.098, squash=(1.05, 0.92, 0.9), role="face")
        # NEW: hood, same centre/squash as head, scaled up -- see the
        # standing/kneeling note on why same-squash + bigger-radius is a
        # guaranteed enclosure, not a guess.
        BL("hood", (0.78, 0.0, 0.115), 0.098 * 1.18, squash=(1.05, 0.92, 0.9), role="uniform")
        if headgear == "helmet":
            parts += tactical_helmet(f"{prefix}_helm", place(0.78, 0.0, 0.115),
                                     yaw=yaw, radius=0.106, role="uniform")
        elif headgear == "keffiyeh":
            parts += keffiyeh(f"{prefix}_kef", place(0.78, 0.0, 0.120),
                              yaw=yaw, radius=0.104)
        return parts

    # --- vertical layout, per posture ---
    if posture == "kneeling":
        drop = 0.30 * H
        parts.append(tube(f"{prefix}_shin_r", 0.38, 0.056,
                          place(-0.14, -0.11 * hand, 0.058), yaw=yaw, role="uniform"))
        RB("boot_r", (0.16, 0.14, 0.10), (0.09, -0.11 * hand, 0.055), chamfer=0.30, role="boot")
        L("thigh_r", [(-0.20, -0.115 * hand, 0.10, R_KNEE),
                      (-0.13, -0.120 * hand, 0.26, R_THIGH * 0.98),
                      (-0.10, -0.125 * hand, 0.40, R_THIGH)])
        L("shin_f", [(0.15, 0.125 * hand, 0.055, 0.048),
                     (0.16, 0.126 * hand, 0.20, 0.060),
                     (0.15, 0.128 * hand, 0.40, 0.050)])
        RB("boot_f", (0.24, 0.14, 0.10), (0.19, 0.125 * hand, 0.05), chamfer=0.30, role="boot")
        BL("knee_f", (0.16, 0.126 * hand, 0.42), R_KNEE * 1.15, role="uniform")
        # NEW: knee pad, same modern-armour read as the standing leg loop's
        # kneepad{i} -- posture-independent per the spec, so it carries over
        # here rather than being regular/standing only.
        BL("kneepad_f", (0.16, 0.126 * hand, 0.42), R_KNEE * 1.15 * 1.20,
           squash=(1.05, 0.95, 0.85), role="webbing")
        L("thigh_f", [(0.15, 0.127 * hand, 0.44, R_KNEE), (0.0, 0.122 * hand, 0.52, R_THIGH)])
        hip_tilt = 0.0
        sh_tilt = -0.012 * hand
    else:
        drop = 0.018 * abs(stride)
        if smoke is not None:
            # Breathing lowers the whole upper body very slightly on the exhale;
            # a rising chest alone reads as a shrug.
            drop += 0.010 * (1.0 - smoke[1])
        # Contrapposto. The weight leg is straight and its hip rides up; the free
        # leg's knee comes forward and inward and its heel lifts. When striding
        # the weight shifts with the stride instead, or the figure looks like it
        # is limping on one side for the whole cycle.
        weight = hand if stride == 0.0 else (hand if stride > 0 else -hand)
        # Weight oscillates rather than transferring. A real shift of weight from
        # one leg to the other cannot be done smoothly in ten frames -- it reads
        # as a twitch -- so the contrapposto breathes in depth instead of swapping
        # sides. Stated as a limit rather than shipped badly.
        hip_tilt = 0.035 * weight * (1.0 + 0.15 * smoke[2] if smoke else 1.0)
        sh_tilt = -0.022 * weight          # shoulders counter the pelvis
        for i, sgn in enumerate((-1.0, 1.0)):
            fore = sgn * stride
            bearing = sgn * weight          # +1 on the weight side
            lift = 0.0 if bearing > 0 else 0.014
            lat = sgn * 0.115 + (0.0 if bearing > 0 else -sgn * 0.022)
            knee_fwd = 0.02 if bearing > 0 else 0.055
            hz = hip_tilt * sgn * weight
            RB(f"sole{i}", (0.25, 0.135, 0.026),
               (fore * 0.26, lat, 0.013 + lift), chamfer=0.35, role="boot")
            RB(f"boot{i}", (0.17, 0.125, 0.075),
               (fore * 0.26 - 0.012, lat, 0.062 + lift), chamfer=0.30, role="boot")
            RB(f"toe{i}", (0.10, 0.115, 0.046),
               (fore * 0.26 + 0.075, lat, 0.048 + lift), chamfer=0.30, role="boot")
            # NEW: ankle cuff, bridges calf -> boot. Every other leg joint
            # (knee, hip) already has a blob; the ankle was the one butt-join
            # left on the leg.
            BL(f"cuff{i}", (fore * 0.22, lat, 0.095 + lift), 0.062,
               squash=(1.0, 0.85, 0.55), role="boot")
            # Calf swells above the ankle, then narrows into the knee.
            L(f"calf{i}", [(fore * 0.22, lat, 0.10 + lift, 0.050),
                           (fore * 0.20, lat + sgn * 0.004, 0.20 + lift, 0.070),
                           (fore * 0.17 + knee_fwd * 0.4, lat, 0.30 + lift, 0.050)])
            F(f"blouse{i}", (fore * 0.23, lat, 0.115 + lift), (0.15, 0.135, 0.05))
            BL(f"knee{i}", (fore * 0.16 + knee_fwd, lat, 0.34 + lift), R_KNEE * 1.12)
            # NEW: knee pad, webbing-toned, layered directly over knee{i} --
            # bigger and a different tone from the trouser fabric (the
            # "AirFlex" read), and it further bridges thigh<->shin.
            BL(f"kneepad{i}", (fore * 0.16 + knee_fwd, lat, 0.345 + lift), R_KNEE * 1.35,
               squash=(1.05, 0.95, 0.85), role="webbing")
            F(f"kneefold{i}", (fore * 0.16 + knee_fwd, lat + sgn * 0.01, 0.29 + lift),
              (0.13, 0.11, 0.055))
            L(f"thigh{i}", [(fore * 0.15 + knee_fwd, lat, 0.36 + lift, R_KNEE),
                            (fore * 0.11 + knee_fwd * 0.5, lat + sgn * 0.006, 0.55, R_THIGH),
                            (fore * 0.05, sgn * 0.105, 0.78 + hz, R_THIGH * 1.04)])
            # Hip: enlarged and rounder in all three axes so it overlaps
            # further into the pelvis's rest volume -- the R0 report's one
            # measured rigid-binding tear (hip0/hip1 bound to the thigh
            # bone, visible gap at peak forward swing). Same name/role.
            BL(f"hip{i}", (0.0, sgn * 0.10, 0.86 + hz), 0.072 * 1.20, squash=(1.05, 1.05, 1.05))
        RB("dropleg", (0.125, 0.09, 0.20), (0.02, 0.215 * hand, 0.40 * H), chamfer=0.28, role="webbing")

    def z(frac):
        return frac * H - drop

    # Pelvis and a torso that leans a little over the weight leg, then an S-curve
    # back so the head stays over the feet.
    lean = sh_tilt * 0.8
    L("hips", [(0.0, hip_tilt * 0.4, z(BELT_Z) - 0.09, 0.126),
               (0.0, hip_tilt * 0.5, z(BELT_Z) + 0.02, R_WAIST)], squash=0.82)
    breathe = 1.0 + (0.030 * smoke[1] if smoke else 0.0)
    L("torso", [(0.0, hip_tilt * 0.5, z(BELT_Z) + 0.05, R_WAIST),
                (0.005, lean * 0.5, z(CHEST_Z) + 0.02, R_CHEST * 0.96 * breathe),
                (0.0, lean, z(SHOULDER_Z) - 0.03, R_CHEST * breathe)], squash=0.74)
    F("hem", (0.0, hip_tilt * 0.5, z(BELT_Z) + 0.10), (0.30, 0.26, 0.07))

    # Webbing. Straps break the shoulder line, which the brief asks for and which
    # also stops the deltoid blobs reading as pauldrons.
    if loadout == "regular":
        # Issued kit: a fitted carrier with pouches in a row, and everything in
        # its place. The regularity is the point -- it is what reads as issued.
        RB("belt", (0.245, 0.255, 0.05), (0.0, hip_tilt * 0.5, z(BELT_Z) + 0.05),
           chamfer=0.22, role="webbing")
        # Carrier: chamfered and tapered narrower at the belt (bottom cap)
        # than the chest (top cap, `size_top`) -- the fuller low-profile-
        # carrier read (Crye JPC2 / Ferro Concepts Slickster), where a panel
        # the same width top to bottom reads as a flat slab.
        RB("carrier", (0.115, 0.205, 0.20), (0.09, lean * 0.6, z(CHEST_Z) + 0.05),
           chamfer=0.24, size_top=(0.125, 0.245, 0.20))
        for i, py in enumerate((-0.115, 0.005, 0.125)):   # uneven: packed by hand
            RB(f"pouch{i}", (0.105, 0.10, 0.105 + 0.012 * i),
               (0.155, py + lean * 0.5, z(CHEST_Z) + 0.02), chamfer=0.30, role="webbing")
        for i, sgn in enumerate((-1.0, 1.0)):
            L(f"strap{i}", [(0.045, sgn * 0.075 + lean, z(SHOULDER_Z) - 0.02, 0.030),
                            (0.075, sgn * 0.135 + lean * 0.7, z(CHEST_Z) + 0.13, 0.026)],
              sides=7, squash=0.7, role="webbing")
        RB("admin", (0.07, 0.13, 0.095), (0.135, lean * 0.5, z(CHEST_Z) + 0.155),
           chamfer=0.28, role="webbing")
        RB("dump", (0.10, 0.085, 0.13), (-0.10, -0.155 * hand, z(BELT_Z) + 0.02),
           chamfer=0.28, role="webbing")
        L("canteen", [(-0.13, 0.075 * hand, z(BELT_Z) - 0.075, 0.046),
                      (-0.13, 0.075 * hand, z(BELT_Z) + 0.045, 0.043)], sides=8, role="webbing")
        RB("holster", (0.08, 0.056, 0.15), (0.03, -0.215 * hand, 0.40 * H - drop),
           chamfer=0.30, role="webbing")
        # NEW: cummerbund, wraps the carrier's sides at belt height -- the
        # low-profile-carrier side-wrap read, and it thickens the torso
        # midline in silhouette next to a bare uniform.
        for i, sgn in enumerate((-1.0, 1.0)):
            RB(f"cummerbund{i}", (0.11, 0.055, 0.11),
               (0.02, sgn * 0.155, z(BELT_Z) + 0.16), chamfer=0.35, role="webbing")
    else:
        # Irregular: no carrier at all. A single bandolier across one shoulder, two
        # mismatched pouches at different heights on a plain belt, and a long
        # untucked shirt over loose trousers.
        #
        # Removing the carrier is what does the work. A plate carrier is a slab
        # that squares the torso; without it the shirt keeps the body's own taper,
        # so a militiaman reads soft where a regular reads boxed -- visible in a
        # black silhouette, which colour is not.
        L("bandolier", [(0.055, -0.145 * hand + lean, z(SHOULDER_Z) - 0.03, 0.034),
                        (0.085, 0.055 * hand + lean * 0.6, z(CHEST_Z) - 0.02, 0.030),
                        (0.070, 0.130 * hand + lean * 0.4, z(BELT_Z) + 0.09, 0.026)],
          sides=7, squash=0.62, role="webbing")
        for i, (px, py, pz, ph) in enumerate((
                (0.115, -0.075 * hand, 0.02, 0.115),
                (0.095, 0.120 * hand, -0.03, 0.095))):
            RB(f"pouch{i}", (0.095, 0.085, ph),
               (px, py + lean * 0.4, z(BELT_Z) + pz + 0.06), chamfer=0.30, role="webbing")
        RB("belt", (0.235, 0.245, 0.042), (0.0, hip_tilt * 0.5, z(BELT_Z) + 0.05),
           chamfer=0.22, role="webbing")
        # Long untucked shirt: the hem sits low and irregular over the hips.
        F("shirt_hem", (0.0, hip_tilt * 0.5, z(BELT_Z) - 0.005), (0.31, 0.27, 0.12))

    # Shoulders as blobs, not a slab: the brief's organic slope.
    for i, sgn in enumerate((-1.0, 1.0)):
        BL(f"deltoid{i}", (0.0, sgn * (R_CHEST - 0.015) + lean, z(SHOULDER_Z) - 0.035),
           0.062, squash=(1.0, 0.92, 0.85))

    # Arms, handed and unequal. The weapon side comes forward and up; the off arm
    # hangs lower and further back. Equal arms are a mannequin.
    if arms:
        for i, sgn in enumerate((-1.0, 1.0)):
            lead = sgn * hand > 0                     # the weapon side
            swing = -sgn * stride
            # Smoking: the off hand rises to the mouth on `reach`, the weapon hand
            # hangs relaxed and a little lower. Only the off arm moves, so the
            # weapon stays where the eye last saw it.
            if smoke is not None and not lead:
                reach = smoke[0]
                fwd_s = 0.055 + 0.115 * reach
                elbow_lift = 0.05 * reach
                wrist_lift = 0.30 * reach
            else:
                fwd_s = elbow_lift = wrist_lift = None
            ay = sgn * (R_CHEST + R_UPPERARM + 0.012) + lean
            fwd = (fwd_s if fwd_s is not None else (0.075 if lead else -0.03)) + swing * 0.09
            # The weapon hand drops slightly while at ease -- a relaxed one-handed
            # carry, muzzle down, per the brief.
            relax = 0.03 if (smoke is not None and lead) else 0.0
            elbow_z = z(SHOULDER_Z) - (0.24 if lead else 0.27) - relax \
                + (elbow_lift or 0.0)
            L(f"upperarm{i}", [(swing * 0.02, ay, z(SHOULDER_Z) - 0.055, R_UPPERARM),
                               (fwd * 0.5, ay + sgn * 0.006, elbow_z + 0.09, R_UPPERARM * 0.90),
                               (fwd * 0.8, ay + sgn * 0.004, elbow_z, R_UPPERARM * 0.86)])
            BL(f"elbow{i}", (fwd * 0.8, ay + sgn * 0.004, elbow_z), 0.048)
            # NEW: elbow pad, same idea as the knee pad -- webbing-toned,
            # layered directly over elbow{i}.
            BL(f"elbowpad{i}", (fwd * 0.8, ay + sgn * 0.004, elbow_z), 0.048 * 1.35,
               squash=(1.0, 0.9, 0.85), role="webbing")
            F(f"elbowfold{i}", (fwd * 0.8, ay + sgn * 0.012, elbow_z + 0.035), (0.10, 0.09, 0.05))
            wrist_z = elbow_z - (0.20 if lead else 0.23) + (wrist_lift or 0.0)
            L(f"forearm{i}", [(fwd * 0.85, ay + sgn * 0.004, elbow_z - 0.01, 0.046),
                              (fwd + (0.05 if lead else 0.0), ay, wrist_z, 0.036)])
            # Hands wrap the grip rather than ending in a block: two blobs, so a
            # fist reads as fingers over a wrist rather than a cube on a stick.
            BL(f"wrist{i}", (fwd + (0.05 if lead else 0.0), ay, wrist_z), 0.037, role="skin_shadow")
            BL(f"hand{i}", (fwd + (0.075 if lead else 0.01), ay + sgn * 0.008, wrist_z - 0.045),
               0.046, squash=(1.0, 0.82, 0.95), role="face")
            # NEW: gauntlet + glove. `wrist{i}`/`hand{i}` index the palette's
            # `skin` ramp, which reads as bright pink/terracotta specks on a
            # lit render rather than as a person -- see render_team.py's
            # BODY_PALETTE note; the reference figure is fully covered. Each
            # of these sits at the *same centre* as the part it covers, with
            # the *same* squash/sides/rings/wobble and only a bigger radius
            # -- a uniform scale about a shared centre, which is a strict
            # geometric enclosure of the covered part's surface at every
            # vertex, not merely "looks big enough". `wrist{i}`/`hand{i}`
            # keep their own name and role unchanged -- a parallel rig
            # stream binds bones by exactly those names.
            BL(f"gauntlet{i}", (fwd + (0.05 if lead else 0.0), ay, wrist_z), 0.037 * 1.18,
               role="webbing")
            BL(f"glove{i}", (fwd + (0.075 if lead else 0.01), ay + sgn * 0.008, wrist_z - 0.045),
               0.046 * 1.18, squash=(1.0, 0.82, 0.95), role="webbing")
            if smoke is not None and not lead:
                parts += cigarette(f"{prefix}_cig",
                                   place(fwd + 0.055, ay + sgn * 0.008, wrist_z - 0.030),
                                   yaw=yaw)

    # Neck and head, both yawed off the body axis: a head square to the shoulders
    # is the last symmetry to go and the most visible one.
    head_turn = 0.18 * hand
    hx, hy = 0.012 * math.cos(head_turn), 0.012 * math.sin(head_turn) + lean
    L("neck", [(0.0, lean, z(HEAD_Z) - 0.155, R_NECK * 1.05),
               (hx * 0.6, hy, z(HEAD_Z) - 0.085, R_NECK * 0.94)], sides=8, role="skin_shadow")
    # Two parts, not one, and this is the third attempt at making a face visible.
    #
    # The first two positioned a single head blob and hoped it cleared the
    # headgear; both times the skirt or mantle closed over it from a 30-degree
    # camera and skin measured 0.0%. Splitting it fixes that by construction: the
    # cranium lives under the headgear where it belongs, and the face is a
    # separate forward-and-*down* patch placed below the skirt line rather than
    # level with it. HEADGEAR_BROW is the contract -- anything worn on the head
    # must keep its front edge above it.
    # The cranium is deliberately *smaller* than a head: the headgear supplies the
    # skull's volume, and an accurate cranium simply swallows the face. At 0.098
    # it reached hx+0.100 while the face patch reached hx+0.113, so the face
    # protruded under two pixels and measured 0.1% skin across all sixteen
    # facings. Sizing the two against each other is the whole fix.
    BL("cranium", (hx - 0.008, hy, z(HEAD_Z) - 0.015), 0.075,
       squash=(1.00, 0.96, 1.02), role="skin_shadow")
    BL("face", (hx + 0.064, hy + 0.004, z(HEAD_Z) - 0.070), 0.054,
       squash=(0.94, 0.92, 1.02), role="face")
    # NEW: hood, balaclava, gaiter. `cranium`, `face` and `neck` all index
    # the palette's `skin` ramp, which reads as bright pink/terracotta
    # specks on a lit render rather than as a person -- see render_team.py's
    # BODY_PALETTE note; the reference figure is fully covered. Each of
    # these three sits at the exact same centre/waypoints as the part it
    # covers, with the same squash/sides/rings/wobble and only a bigger
    # radius -- a uniform scale about a shared centre (or, for `gaiter`, a
    # coaxial larger-radius tube with no wobble to begin with), which
    # strictly encloses the covered part's own surface at every vertex
    # rather than merely being "big enough". Applied regardless of
    # `headgear` -- a keffiyeh's mantle does not reliably cover the face
    # patch either, and the enemy figure was the one the stale
    # render_team.py comment called out worst.
    BL("hood", (hx - 0.008, hy, z(HEAD_Z) - 0.015), 0.075 * 1.18,
       squash=(1.00, 0.96, 1.02), role="uniform")
    BL("balaclava", (hx + 0.064, hy + 0.004, z(HEAD_Z) - 0.070), 0.054 * 1.18,
       squash=(0.94, 0.92, 1.02), role="uniform")
    L("gaiter", [(0.0, lean, z(HEAD_Z) - 0.155, R_NECK * 1.05 * 1.3),
                 (hx * 0.6, hy, z(HEAD_Z) - 0.085, R_NECK * 0.94 * 1.3)],
      sides=8, role="uniform")
    if headgear == "helmet":
        parts += tactical_helmet(f"{prefix}_helm",
                                 place(hx, hy, z(HEAD_Z) + HEADGEAR_BASE),
                                 yaw=yaw + head_turn, role="uniform")
        RB("chinstrap", (0.085, 0.135, 0.02), (hx + 0.03, hy, z(HEAD_Z) - 0.115),
           chamfer=0.28, role="webbing")
    elif headgear == "keffiyeh":
        parts += keffiyeh(f"{prefix}_kef",
                          place(hx, hy, z(HEAD_Z) + HEADGEAR_BASE),
                          yaw=yaw + head_turn)
    else:
        parts.append(dome(f"{prefix}_capp", 0.104, 0.11,
                          place(hx, hy, z(HEAD_Z) - 0.02), role="uniform"))

    if leader:
        parts.append(tube(f"{prefix}_antenna", 0.46, 0.009,
                          place(-0.11, -0.10 * hand, z(SHOULDER_Z) + 0.16),
                          yaw=yaw, pitch=math.radians(84.0), sides=6, role="metal"))
    return parts


# --- the casualty ------------------------------------------------------------


def sweep(name, waypoints, sides=8, role="uniform"):
    """A solid lofted along a 3-D path, rings PERPENDICULAR to the path.

    `limb()` lofts horizontal rings, which is right for a standing leg and
    wrong for a prone one: a limb lying along the ground would come out as a
    stack of discs seen edge-on. Each waypoint is `(x, y, z, rw, rh)` -- the
    half-width across the ground and the half-height above it, so a torso is
    flat and a limb round. The frame is carried along the path (up = +z,
    falling back to +y where the path itself points up), no wobble: a cloth
    sleeve on the ground is smooth, and this keeps the vertex count exact.
    """
    pts = [tuple(w[:3]) for w in waypoints]
    n = len(pts)
    verts, faces = [], []
    for i, w in enumerate(waypoints):
        a = pts[max(i - 1, 0)]
        b = pts[min(i + 1, n - 1)]
        t = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
        tl = math.sqrt(sum(c * c for c in t)) or 1.0
        t = tuple(c / tl for c in t)
        up = (0.0, 0.0, 1.0) if abs(t[2]) < 0.9 else (0.0, 1.0, 0.0)
        # side = up x t, then up' = t x side
        sx = up[1] * t[2] - up[2] * t[1]
        sy = up[2] * t[0] - up[0] * t[2]
        sz = up[0] * t[1] - up[1] * t[0]
        sl = math.sqrt(sx * sx + sy * sy + sz * sz) or 1.0
        s = (sx / sl, sy / sl, sz / sl)
        u = (t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0])
        rw, rh = (w[3], w[4]) if len(w) > 4 else (w[3], w[3])
        for j in range(sides):
            ang = 2.0 * math.pi * j / sides
            cw, ch = rw * math.cos(ang), rh * math.sin(ang)
            verts.append((pts[i][0] + s[0] * cw + u[0] * ch,
                          pts[i][1] + s[1] * cw + u[1] * ch,
                          pts[i][2] + s[2] * cw + u[2] * ch))
    for i in range(n - 1):
        for j in range(sides):
            k = (j + 1) % sides
            faces.append((i * sides + j, i * sides + k, (i + 1) * sides + k, (i + 1) * sides + j))
    faces.append(tuple(range(sides - 1, -1, -1)))
    faces.append(tuple(range((n - 1) * sides, n * sides)))
    return _mesh(name, verts, faces, role)


#: How each side's casualty lies, by `loadout`: the y of each leg at hip, knee and ankle
#: (index 0 is the left side, -y) and of the elbow and wrist. `wounded.py` reads the same
#: table for its bones and its arm IK, so geometry and rig cannot drift apart. The two
#: lie differently ON PURPOSE: lying on his front in the same kit shape, a KDF and a Sarim
#: casualty read at 0.879 silhouette IoU against each other at 64 px (limit 0.88) -- the
#: Sarim's legs are scissored and his elbows out, the KDF's trailing and tucked.
CASUALTY_POSE = {
    "regular": {"legs": {"L": (-0.085, -0.095, -0.105), "R": (0.115, 0.150, 0.175)},
                "elbow_y": 0.310, "wrist_y": 0.300},
    "irregular": {"legs": {"L": (-0.160, -0.215, -0.265), "R": (0.070, 0.075, 0.070)},
                  "elbow_y": 0.360, "wrist_y": 0.350},
}


def casualty(prefix, at=(0.0, 0.0, 0.0), headgear="helmet", loadout="regular"):
    """One wounded man, lying on his front, head toward +x. No weapon.

    The `figure(posture="prone")` death figure is one rigid tube per limb, which
    cannot crawl: an elbow and a knee are joints, and a tube has neither. This is
    the same man (same proportions, same headgear and loadout vocabulary, same
    roles) built as a rig needs him, every limb in two segments with a blob where
    they meet -- the blobs are what hide the seam when the pose changes, not
    weights (rig.py: rigid binding only).

    Part names reuse `rig.PART_BONE`'s existing suffixes on purpose (`torso`,
    `thigh0`, `calf0`, `upperarm0`, `forearm0`, `hand0`, `helm_shell` ...), so
    there is no new mapping to go stale; index 0 is the left side (-y), 1 the
    right (+y), the same handedness the standing figures use.

    `at` is the contact point: the figure's belly sits on z = 0.
    `loadout="regular"` is the KDF issue (plate carrier, helmet, gloves,
    kneepads); `"irregular"` the Sarim (bandolier, keffiyeh, bare hands).
    """
    x0, y0, z0 = at
    parts = []
    regular = loadout == "regular"
    pose = CASUALTY_POSE[loadout]

    def P(x, y, z):
        return (x0 + x, y0 + y, z0 + z)

    def SW(name, pts, sides=8, role="uniform"):
        parts.append(sweep(f"{prefix}_{name}", [P(*w[:3]) + tuple(w[3:]) for w in pts], sides, role))

    def BL(name, at_local, radius, squash=(1.0, 0.9, 0.85), role="uniform", sides=8, rings=2):
        parts.append(blob(f"{prefix}_{name}", P(*at_local), radius, squash=squash,
                          role=role, sides=sides, rings=rings))

    def RB(name, size, at_local, chamfer=0.3, role="webbing"):
        parts.append(rbox(f"{prefix}_{name}", size, P(*at_local), chamfer=chamfer, role=role))

    # Torso and hips: flat ellipses, belly on the ground.
    SW("torso", [(-0.02, 0.0, 0.098, 0.125, 0.098),
                 (0.20, 0.0, 0.108, 0.140, 0.108),
                 (0.40, 0.0, 0.122, 0.165, 0.122),
                 (0.56, 0.0, 0.112, 0.160, 0.112),
                 (0.64, 0.0, 0.085, 0.100, 0.085)], sides=8)
    BL("hips", (-0.06, 0.0, 0.098), 0.125, squash=(1.1, 1.05, 0.80))
    SW("belt", [(-0.02, 0.0, 0.106, 0.134, 0.104), (0.07, 0.0, 0.108, 0.138, 0.106)],
       sides=8, role="webbing")
    for i, sgn in enumerate((-1.0, 1.0)):
        BL(f"deltoid{i}", (0.55, sgn * 0.185, 0.100), 0.066, squash=(1.0, 0.95, 0.85))

    if regular:
        # Issued kit, seen from above because he is on his front: the carrier is
        # on his back, pouches in a row at the belt, an admin pouch between the
        # shoulder blades.
        RB("carrier", (0.30, 0.27, 0.05), (0.36, 0.0, 0.236), chamfer=0.26)
        for i, py in enumerate((-0.095, 0.0, 0.095)):
            RB(f"pouch{i}", (0.085, 0.080, 0.058 + 0.008 * i), (0.14, py, 0.205), chamfer=0.30)
        RB("admin", (0.12, 0.16, 0.06), (0.50, 0.0, 0.230), chamfer=0.28)
    else:
        SW("bandolier", [(0.50, -0.130, 0.205, 0.034, 0.016),
                         (0.30, 0.030, 0.230, 0.030, 0.016),
                         (0.10, 0.140, 0.200, 0.026, 0.014)], sides=6, role="webbing")
        for i, (px, py, ph) in enumerate(((0.10, -0.085, 0.056), (0.02, 0.120, 0.048))):
            RB(f"pouch{i}", (0.085, 0.075, ph), (px, py, 0.18), chamfer=0.30)
        parts.append(fold(f"{prefix}_shirt_hem", P(-0.02, 0.0, 0.11), (0.29, 0.28, 0.10)))

    # Legs: thigh + knee blob, calf + ankle blob + boot. Splayed unevenly --
    # a man lying hurt does not lie square.
    for i, sgn in enumerate((-1.0, 1.0)):
        y0l, y1l, y2l = pose["legs"]["L" if sgn < 0 else "R"]
        SW(f"thigh{i}", [(-0.06, y0l, 0.088, 0.088, 0.082),
                         (-0.28, (y0l + y1l) / 2, 0.080, 0.086, 0.078),
                         (-0.50, y1l, 0.066, 0.070, 0.066)], sides=7)
        BL(f"knee{i}", (-0.50, y1l, 0.068), 0.074, squash=(1.0, 1.0, 0.92))
        if regular:
            BL(f"kneepad{i}", (-0.50, y1l, 0.070), 0.074 * 1.2, squash=(0.9, 1.0, 0.88), role="webbing")
        SW(f"calf{i}", [(-0.50, y1l, 0.066, 0.064, 0.060),
                        (-0.70, (y1l + y2l) / 2, 0.060, 0.062, 0.058),
                        (-0.89, y2l, 0.050, 0.044, 0.044)], sides=7)
        BL(f"blouse{i}", (-0.89, y2l, 0.052), 0.056, squash=(1.0, 1.0, 0.90))
        RB(f"boot{i}", (0.22, 0.105, 0.098), (-0.99, y2l, 0.056), chamfer=0.32, role="boot")

    # Arms tucked in for a man on his elbows: the upper arm runs back from the
    # shoulder, the forearm forward to the hand beside the head.
    ey, wy = pose["elbow_y"], pose["wrist_y"]
    for i, sgn in enumerate((-1.0, 1.0)):
        SW(f"upperarm{i}", [(0.52, sgn * 0.190, 0.100, 0.056, 0.054),
                            (0.41, sgn * (0.190 + ey) / 2.0, 0.086, 0.054, 0.052),
                            (0.30, sgn * ey, 0.072, 0.050, 0.050)], sides=7)
        BL(f"elbow{i}", (0.30, sgn * ey, 0.072), 0.058, squash=(1.0, 1.0, 0.95), sides=7)
        SW(f"forearm{i}", [(0.30, sgn * ey, 0.066, 0.048, 0.048),
                           (0.44, sgn * (ey + wy) / 2.0, 0.062, 0.046, 0.044),
                           (0.58, sgn * wy, 0.058, 0.040, 0.040)], sides=7)
        BL(f"hand{i}", (0.63, sgn * wy, 0.056), 0.043, role="skin_shadow", sides=7)
        if regular:
            BL(f"glove{i}", (0.63, sgn * wy, 0.056), 0.043 * 1.18, role="webbing", sides=7)

    # Neck and head.
    SW("neck", [(0.62, 0.0, 0.100, 0.052, 0.052), (0.72, 0.0, 0.112, 0.050, 0.050)],
       sides=7, role="skin_shadow")
    if regular:
        SW("gaiter", [(0.64, 0.0, 0.100, 0.066, 0.066), (0.70, 0.0, 0.108, 0.066, 0.066)],
           sides=7, role="uniform")
    BL("face", (0.80, 0.0, 0.112), 0.098, squash=(1.05, 0.92, 0.9), role="face", sides=8)
    if headgear == "helmet":
        parts += tactical_helmet(f"{prefix}_helm", P(0.80, 0.0, 0.112), radius=0.106, role="uniform")
    elif headgear == "keffiyeh":
        # `keffiyeh()` drapes DOWN from an upright head (its mantle hangs 0.3 m
        # below the crown), which on a man lying on his front goes through the
        # ground. Lying, the cloth lies: a crown over the skull, the mantle laid
        # back across the neck and one shoulder, the tail out beside the cheek.
        parts.append(dome(f"{prefix}_kef_crown", 0.104, 0.088, P(0.80, 0.0, 0.122), segments=10, role="keffiyeh"))
        SW("kef_mantle", [(0.76, 0.0, 0.196, 0.100, 0.020),
                          (0.66, -0.020, 0.176, 0.125, 0.026),
                          (0.58, -0.090, 0.168, 0.140, 0.026)], sides=8, role="keffiyeh")
        BL("kef_tail", (0.74, 0.115, 0.050), 0.060, squash=(1.5, 0.55, 0.55), role="keffiyeh", sides=7)
    return parts


# --- weapons ---------------------------------------------------------------


def cigarette(name, at, yaw=0.0, role="face"):
    """A cigarette. Two pixels, and the only reason it earns them is the motion.

    The ember is NOT here. Saturated colour lives in the reserved vfx band, which
    the art gate rejects in static art by name -- correctly, since that band is
    what keeps explosions readable. The glow is `data/vfx/cigarette_ember.json`,
    spawned by the renderer.
    """
    x0, y0, z0 = at
    return [tube(name, 0.055, 0.006, (x0, y0, z0), yaw=yaw, sides=5, role=role)]


def rifle(name, at, yaw=0.0, posture="standing", aim=False):
    """A rifle held across the chest, or brought up to the shoulder to fire.

    `aim` is what makes the `fire` clip read, and it deliberately changes nothing
    about the figure's height. The clip is latched per shot, so anything that
    moved the body would bob the whole team up and down for the length of a
    firefight -- see teams._standing_posture. Pushing the weapon forward and
    level is free of that, and a rifle swinging out from the chest is the part
    that is actually visible at gameplay zoom.
    """
    z = POSTURE_EYE[posture] * FIGURE_H - (0.10 if aim else 0.16)
    reach = 0.32 if aim else 0.16
    x0, y0, z0 = at
    c, s = math.cos(yaw), math.sin(yaw)
    return [tube(name, 0.78, 0.045, (x0 + reach * c, y0 + reach * s, z0 + z), yaw=yaw, role="weapon")]


def sniper_rifle(name, at, yaw=0.0, posture="prone"):
    """Longer than a rifle, with a bipod. The length is the point: it stretches an
    already-wide prone silhouette wider.

    `posture` exists because the weapon has to follow the man. It used to be
    prone-only, so when the sniper team was given a standing `move` the figures
    stood up and left the rifle lying on the ground at their feet -- which reads as
    a dropped weapon, not as a team relocating. Carried, it rides at chest height
    and the bipod folds away.
    """
    x0, y0, z0 = at
    c, s = math.cos(yaw), math.sin(yaw)
    if posture == "prone":
        return [
            tube(name, 1.24, 0.05, (x0 + 0.42 * c, y0 + 0.42 * s, z0 + 0.26),
                 yaw=yaw, role="weapon"),
            box(f"{name}_bipod", (0.06, 0.30, 0.22),
                (x0 + 0.92 * c, y0 + 0.92 * s, z0 + 0.13), "metal"),
        ]
    # Slung across the chest of a standing figure. Shorter reach forward, so the
    # walking silhouette is a man carrying something long rather than a man with a
    # pole through him.
    carry_z = z0 + POSTURE_EYE["standing"] * 0.72
    return [
        tube(name, 1.24, 0.05, (x0 + 0.10 * c, y0 + 0.10 * s, carry_z),
             yaw=yaw, role="weapon"),
    ]


def launcher(name, at, yaw=0.0, pitch=0.0, length=1.10, radius=0.085):
    """A shoulder-fired tube. `pitch` is what separates the units that carry one.

    Level reads as a guided AT launcher on a kneeling firer; steeply up reads as
    an RPG. That angle is a real silhouette difference at 64 px, where a texture
    is not.
    """
    x0, y0, z0 = at
    c, s = math.cos(yaw), math.sin(yaw)
    parts = [tube(name, length, radius, (x0 + 0.20 * c, y0 + 0.20 * s, z0), yaw=yaw, pitch=pitch, role="weapon")]
    # Rear venturi flare, so the tube is not a plain cylinder end-on.
    parts.append(tube(f"{name}_bell", 0.18, radius * 1.7,
                      (x0 - (length * 0.42) * math.cos(pitch) * c,
                       y0 - (length * 0.42) * math.cos(pitch) * s,
                       z0 - (length * 0.42) * math.sin(pitch)),
                      yaw=yaw, pitch=pitch, role="weapon"))
    return parts


def atgm_tripod(name, at, yaw=0.0):
    """A tripod-mounted missile post: wide, low, and the widest base in the set.

    The three legs splay in plan, so the silhouette is a low triangle rather than
    a vertical mass -- deliberately the opposite of the mortar.
    """
    x0, y0, z0 = at
    parts = []
    for k in range(3):
        a = yaw + 2.0 * math.pi * k / 3.0 + math.pi / 6.0
        parts.append(box(f"{name}_leg{k}", (0.66, 0.07, 0.07),
                         (x0 + 0.30 * math.cos(a), y0 + 0.30 * math.sin(a), z0 + 0.30), "metal"))
    parts.append(box(f"{name}_post", (0.16, 0.16, 0.20), (x0, y0, z0 + 0.60), "metal"))
    parts.append(tube(f"{name}_tube", 0.86, 0.10, (x0, y0, z0 + 0.74), yaw=yaw, role="weapon"))
    parts.append(box(f"{name}_sight", (0.18, 0.26, 0.20), (x0 - 0.16, y0, z0 + 0.80), "metal"))
    return parts


def mortar(name, at, yaw=0.0, length=0.94, pitch=math.radians(74.0)):
    """A mortar on its baseplate and bipod. The one vertical spike in the set.

    Pitched steeply rather than drawn straight up: a true vertical tube reads as
    a mast or an antenna, whereas 74 degrees still reads as a weapon aimed
    somewhere. `length` is the lever that keeps two mortar-armed units apart.
    """
    x0, y0, z0 = at
    parts = [box(f"{name}_plate", (0.34, 0.34, 0.06), (x0, y0, z0 + 0.03), "metal")]
    # The tube's centre sits half its length up its own axis from the baseplate,
    # so the muzzle leans forward over the plate instead of the tube hanging in
    # the air above it. The axial offset used to be multiplied by 0.0 -- a
    # leftover that pinned the tube to the plate's x and made it read as resting
    # on the nearest crewman's shoulder.
    axial = length * 0.5
    parts.append(tube(name, length, 0.055,
                      (x0 + axial * math.cos(pitch) * math.cos(yaw),
                       y0 + axial * math.cos(pitch) * math.sin(yaw),
                       z0 + axial * math.sin(pitch) + 0.06),
                      yaw=yaw, pitch=pitch, role="weapon"))
    for sgn in (-1.0, 1.0):
        parts.append(box(f"{name}_bipod{int(sgn)}", (0.06, 0.06, 0.54),
                         (x0 + 0.16, y0 + sgn * 0.17, z0 + 0.30), "metal"))
    return parts


def demo_charge(name, at):
    """A satchel charge set on the ground: a low box, deliberately bulky."""
    return [box(name, (0.40, 0.30, 0.20), (at[0], at[1], at[2] + 0.10), "charge")]


def cable_spool(name, at):
    """A firing-cable reel, carried. A disc on edge, which is a shape no weapon
    in the set has -- it is the engineers' silhouette tell."""
    x0, y0, z0 = at
    parts = [tube(name, 0.14, 0.26, (x0, y0, z0 + 0.30), yaw=math.radians(90.0), role="metal")]
    parts.append(box(f"{name}_hub", (0.10, 0.10, 0.10), (x0, y0, z0 + 0.30), "metal"))
    return parts


def binoculars(name, at, yaw=0.0, posture="standing"):
    """Raised optics. Small, but it stops a spotter reading as a second rifleman
    by removing the long horizontal line a rifle draws."""
    z = POSTURE_EYE[posture] * FIGURE_H + 0.04
    x0, y0, z0 = at
    c, s = math.cos(yaw), math.sin(yaw)
    return [box(name, (0.16, 0.24, 0.12), (x0 + 0.16 * c, y0 + 0.16 * s, z0 + z), "metal")]


def ballistic_shield(name, at, role="metal"):
    """A handheld ballistic shield: one flat plate, 0.55 m wide and 1.20 m
    tall, stood upright about 0.28 m in front of the figure's own centre
    line, its base clearing the ground by 0.03 m -- breach_team's own tell.
    The widest single flat panel in the infantry kit, deliberately: nothing
    else in the set stands anything this large upright in front of a body --
    `demo_charge` is a low box set on the GROUND, and `yahalom_squad`'s mast
    is a 0.03 m bar held level at the hip, not a plate at all. `chamfer`
    softens the four edges so it reads as plate rather than a packing
    crate."""
    x0, y0, z0 = at
    width, height, thick = 0.55, 1.20, 0.055
    cz = z0 + 0.03 + height / 2.0
    cx = x0 + 0.28
    return [rbox(name, (thick, width, height), (cx, y0, cz), chamfer=0.12, role=role)]


def breach_pole(name, at, role="charge"):
    """A breaching pole worn slung across the back: a stout rod rising
    steeply from waist to above the shoulder, tipped with a small block
    charge -- carried, not wielded ("a pole charge they never have to use").
    Against `yahalom_squad`'s mast -- thin (0.03 m radius), held level, out
    in FRONT of the body at hip height -- this one is thicker (0.045 m),
    rides on the BACK, and stands nearly upright (roughly 80 degrees from
    horizontal) rather than level, so the two read as different objects
    rather than a different pose of the same one."""
    x0, y0, z0 = at
    low = (x0 - 0.12, y0, z0 + 0.55)
    high = (x0 + 0.10, y0, z0 + 1.78)
    dx, dz = high[0] - low[0], high[2] - low[2]
    length = math.hypot(dx, dz)
    pitch = math.atan2(dz, dx)
    mid = ((low[0] + high[0]) / 2.0, y0, (low[2] + high[2]) / 2.0)
    pole = tube(name, length, 0.045, mid, yaw=0.0, pitch=pitch, role=role)
    head = box(f"{name}_head", (0.12, 0.12, 0.16), high, role=role)
    return [pole, head]
