#!/usr/bin/env python3
"""
Roaring Lions -- cost-curve validator.

The failure mode of open contribution is not malice, it is a well-meaning
contributor shipping a unit that is quietly 30% better than everything at its
price point. Nobody notices for six months, and by then three missions are
balanced around it.

This gate prices every unit from its own stats and rejects submissions whose
listed cost falls outside a tolerance band around the fitted curve. Think of
it as an arbitrage bound: if a unit's stats say it should cost 900 logistics
and the JSON says 600, that is free alpha and CI closes it.

    python tools/validate_balance.py --units data/units --tolerance 0.18

Fitting note: the curve is refitted from the CURRENT roster on every run, so
it tracks the game's own economy rather than a hardcoded constant. That means
a single bad merge shifts the curve slightly -- which is why the gate runs on
the PR, before merge, not after.

Brigade economy Task 5 -- `--max-tier` / `--upgrade-cost-factor K`:

    python tools/validate_balance.py --units data/units --max-tier --upgrade-cost-factor 0.02

Every unit that carries an `upgrades` block (today, every `data/units/kdf/*.json`
entry) is patched by its OWN maximum tiers before the curve is fit -- the same
cumulative-delta-over-base semantics `packages/data/src/upgrades.ts`'s
`applyUpgrades`/`maxTiers` implement for the sim and for the two TypeScript
harnesses (`tools/src/backtest/playtest.ts`'s `tiers: 'max'`,
`tools/src/backtest/harness.ts`'s `unitsAtMaxTier`). `apply_upgrades` below is a
SEPARATE, deliberate re-implementation of that same function in Python, not an
import of it -- this validator has no Node runtime available to call the real
one from, and the two are pinned together by `packages/data/src/upgrades.test.ts`
reading THIS file off disk (its own describe block, "UPGRADE_PATHS pin against
tools/validate_balance.py"): it extracts every `re.compile(r"...")` source
string out of the `UPGRADE_PATHS` block below and asserts that set equals
`UPGRADE_PATHS.map(r => r.source)` on the TS side, and separately asserts this
module's own `apply_upgrades` docstring contains the phrase "summed across
tracks" -- pinning the cross-track-sum semantics textually, the cheapest check
available with no shared runtime between the two languages. A whitelist edit on
either side that the other does not mirror fails that vitest spec; the phrase
check fails if the semantics stop being described in Python even if the
Python CODE still agrees. Keep them in sync by hand regardless -- the test
catches drift, it does not prevent it.
A patched unit's cost is `logistics + K * (sum of every tier's price across every
track that unit has)` -- credits treated as a second currency added on top of the
unit's own listed logistics, not blended into the curve's inputs any other way.
`K` is never hardcoded here: it comes from `--upgrade-cost-factor` on every
invocation (`docs/campaign/economy/upgrades.md` section 5 records the value in
use, currently 0.02, as a measurement, not as a default this file bakes in).
The curve is then refit from scratch on the PATCHED roster (every non-upgrade
unit, KDF and enemy alike, contributes its ordinary unmodified row), and the
same +/-`--tolerance` band check runs against that refit -- so this run answers
"is a maxed-out KDF unit still priced fairly against everything else, including
every enemy unit, once its own tracks are paid for", not "is the unpatched
roster fairly priced" (that question is what the plain, no-flag invocation
above already answers, unchanged).
"""

import argparse
import glob
import json
import math
import os
import re
import sys

# Mirrors packages/data/src/upgrades.ts's UPGRADE_PATHS exactly (see the
# docstring above for why this is a second, hand-kept copy rather than a
# shared import). Anchored regexes over the same six field families:
# hull.hp | hull.armor.(front|side|rear) | hull.suppression_resistance |
# sensors.optics | sensors.sight_tiles | weapons[i].(accuracy|penetration).
UPGRADE_PATHS = [
    re.compile(r"^hull\.hp$"),
    re.compile(r"^hull\.armor\.(front|side|rear)$"),
    re.compile(r"^hull\.suppression_resistance$"),
    re.compile(r"^mobility\.speed_tiles_s$"),
    re.compile(r"^sensors\.optics$"),
    re.compile(r"^sensors\.sight_tiles$"),
    re.compile(r"^weapons\[\d+\]\.(accuracy|penetration)$"),
]


def _is_whitelisted(path):
    return any(p.match(path) for p in UPGRADE_PATHS)


def _parse_path(path):
    """'a.b', 'a[0].b' -> [('a', None), ('b', None)], [('a', 0), ('b', None)]."""
    segments = []
    for part in path.split("."):
        m = re.match(r"^([a-zA-Z_]+)\[(\d+)\]$", part)
        segments.append((m.group(1), int(m.group(2))) if m else (part, None))
    return segments


def _add_delta_along_path(root, path, delta, unit_id):
    """Mutates a shallow-cloned-along-the-path copy of `root` in place, the
    same discipline `addDeltaAlongPath` in upgrades.ts follows: only the
    fresh copies this call itself created are touched."""
    segments = _parse_path(path)
    container = root
    for i, (key, index) in enumerate(segments):
        is_last = i == len(segments) - 1
        if index is not None:
            arr = container.get(key)
            arr_copy = list(arr) if isinstance(arr, list) else []
            container[key] = arr_copy
            if index >= len(arr_copy):
                raise ValueError(f"apply_upgrades: {unit_id} has no {key}[{index}]")
            item_copy = dict(arr_copy[index])
            arr_copy[index] = item_copy
            if is_last:
                raise ValueError(f'apply_upgrades: malformed whitelisted path "{path}"')
            container = item_copy
            continue
        if is_last:
            current = container.get(key, 0)
            if not isinstance(current, (int, float)):
                current = 0
            container[key] = current + delta
            return
        nxt = container.get(key)
        next_copy = dict(nxt) if isinstance(nxt, dict) else {}
        container[key] = next_copy
        container = next_copy


def tier_patches(tier):
    """GH-1384: the patch(es) a tier carries -- `[patch]` for a plain tier, `[a, b]` (the two
    branch patches) for a branched one. Raises on a tier with neither `patch` nor `branches`,
    or with both: a shape this reader does not know is an error, never `{}`, so a branched tier
    can never be measured as tier 2 without a word (the casebook's "empty input" shape)."""
    if not isinstance(tier, dict):
        raise ValueError("tier is not an object")
    has_patch = "patch" in tier
    has_branches = "branches" in tier
    if has_patch and has_branches:
        raise ValueError('tier has both "patch" and "branches"')
    if has_patch:
        return [tier["patch"]]
    if has_branches:
        return [b["patch"] for b in tier["branches"]]
    raise ValueError('tier has neither "patch" nor "branches"')


def branched_tracks(unit):
    """Mirrors upgrades.ts's `branchedTracks`: the tracks whose LAST tier is branched, sorted."""
    out = []
    for name, track in (unit.get("upgrades") or {}).items():
        tiers = track.get("tiers", [])
        if tiers and "branches" in tiers[-1]:
            out.append(name)
    return sorted(out)


def max_tiers(unit):
    """Mirrors upgrades.ts's `maxTiers`: every track at its own maximum tier."""
    tracks = unit.get("upgrades")
    if not tracks:
        return {}
    return {name: len(track.get("tiers", [])) for name, track in tracks.items()}


def apply_upgrades(unit, tiers, picks=None):
    """Mirrors upgrades.ts's `applyUpgrades`: pure, returns a NEW unit. WITHIN a
    track, a tier's patch is cumulative over base, so the highest requested tier
    for a path wins over an earlier tier's value for that same path rather than
    adding to it; deltas for a path that appears on more than one track are
    summed across tracks, since two independent tracks that happen to patch the
    same path (e.g. an armour track and a survivability track both raising
    hull.hp) both contribute rather than one silently overriding the other.

    GH-1384: `picks` maps a TRACK to the branch (1 or 2) of its branched tier, keyed by
    (unit, track) as the TypeScript's `picks` is. Unlike `applyUpgrades` (which stops below an
    unpicked branched tier), this gate RAISES when it reaches a branched tier with no pick, so a
    forgotten `--branch` can never fall back to tier 2 silently."""
    out = dict(unit)
    picks = picks or {}
    tracks = unit.get("upgrades") or {}
    merged = {}
    for track_name, requested_tier in tiers.items():
        track = tracks.get(track_name)
        if not track:
            continue
        tier_list = track.get("tiers", [])
        tier_index = min(max(requested_tier, 0), len(tier_list))
        per_track = {}
        for i in range(tier_index):
            patches = tier_patches(tier_list[i])
            if len(patches) == 1:
                patch = patches[0]
            else:
                pick = picks.get(track_name)
                if pick not in (1, 2):
                    raise ValueError(
                        f"apply_upgrades: {unit.get('id', '?')} {track_name} tier {i + 1} is branched "
                        "and no branch was picked (pass --branch=1 or --branch=2 with --max-tier)"
                    )
                patch = patches[pick - 1]
            for path, delta in patch.items():
                if not _is_whitelisted(path):
                    raise ValueError(
                        f'apply_upgrades: patch path "{path}" is outside the UPGRADE_PATHS whitelist'
                    )
                per_track[path] = delta
        for path, delta in per_track.items():
            merged[path] = merged.get(path, 0) + delta
    for path, delta in merged.items():
        _add_delta_along_path(out, path, delta, unit.get("id", "?"))
    return out


def total_tier_price(unit):
    """Sum of every tier's price, across every track the unit has -- the "sum of
    all tier prices" the max-tier cost formula reads (docs/campaign/economy/
    upgrades.md section 5: unit-level, not per-track, since power itself is a
    unit-level score no single track cleanly separates)."""
    tracks = unit.get("upgrades")
    if not tracks:
        return 0
    return sum(tier.get("price", 0) for track in tracks.values() for tier in track.get("tiers", []))


def patch_to_max_tier(units, k, branch=None):
    """Every (path, unit) pair that carries an `upgrades` block, patched to its own
    max tiers with its cost bumped by `k * total_tier_price`; every other unit
    (including every enemy-faction one) passes through unchanged. Returns a NEW
    list -- `units` itself is never mutated. Gating on `u.get("upgrades")` rather
    than on faction is safe to agree with the TS side's `faction === 'kdf'` check
    (main.ts, playtest.ts's `tiers === 'max'` pre-pass) precisely because
    `validate_data.mjs` refuses to let any unit carry an `upgrades` block unless
    its own `faction` is `'kdf'` -- so by the time a unit reaches this function,
    "has upgrades" and "is KDF" are the same set of units and either gate reads
    identically."""
    out = []
    for path, u in units:
        if not u.get("upgrades"):
            out.append((path, u))
            continue
        # GH-1384: every branched track at the one uniform `branch` (upgrades.ts's `maxPicks(u, pick)`).
        # `--every-mix` passes a dict instead: the branch per unit id, one mixed vector.
        pick = branch.get(u["id"]) if isinstance(branch, dict) else branch
        picks = {t: pick for t in branched_tracks(u)} if pick is not None else {}
        patched = apply_upgrades(u, max_tiers(u), picks)
        cost = dict(patched.get("cost", {}))
        cost["logistics"] = cost.get("logistics", 0) + k * total_tier_price(u)
        patched["cost"] = cost
        out.append((path, patched))
    return out

# Exponents on the three power axes. Offense dominates, but survivability
# matters superlinearly in a game where flanking and concentration decide
# fights -- see Lanchester behaviour in GDD 5.7.
# ADDITIVE, not multiplicative. A geometric mean assumes every unit needs all
# three axes, which is false: recon drones, EOD teams and engineers are
# deliberate specialists with near-zero offense. A multiplicative model scores
# them at roughly zero no matter how good their sensors are. Additive scoring
# over roster-normalised axes prices a specialist for what it actually does.
W_OFFENSE = 0.45
W_DEFENSE = 0.35
W_MOBILITY = 0.20

# Offense is scored as expected KILLS PER MINUTE against a mixed target
# population, not raw damage. Two reasons this matters:
#   * A weapon that cannot penetrate scores zero against that class, so an
#     HMG gets full credit against infantry and none against an MBT. No
#     "minimum effectiveness" fudge factor needed.
#   * Overkill is capped. Tripling a weapon's damage past what kills the
#     target does not triple its value, which is true and which naive
#     damage-per-minute models always get wrong.
# (armor_mm, target_hp, share_of_population)
TARGET_MIX = (
    (320.0, 2500.0, 0.35),   # armour
    (60.0,  900.0,  0.25),   # light vehicles
    (8.0,   300.0,  0.40),   # infantry / soft
)

# Blast weapons defeat soft targets without penetrating anything.
BLAST_TYPES = {"he", "mortar", "rocket", "demolition"}
BLAST_EFFECT = {320.0: 0.05, 60.0: 0.30, 8.0: 1.00}

# Indirect fire (GH-709 E2). A weapon is indirect by class (the sim's INDIRECT_MASK,
# packages/sim/src/sim.ts: mortar | rocket) or by the weapon flag `indirect: true`.
# What that buys is reach without a sight line of its own: it fires on anything its
# side has identified. The standoff term below therefore reads an indirect weapon's
# whole `range_tiles`, where a direct weapon reads its `effective_range_tiles`.
INDIRECT_TYPES = {"mortar", "rocket"}

# Submunitions (GH-709 E3), mirrored from the sim (burstSubmunitions / splashDirect):
# the round bursts on the target on a hit, or on its miss point otherwise, which lands
# SCATTER_BASE + U[0, 1) tiles off the target (tuning.ts SCATTER_BASE, 0.5). Each
# bomblet lands at radius U[0, scatter) and a uniform angle from the burst centre, and
# hurts only a SOFT target (front armour under tuning.ts SOFT_ARMOR_LIMIT, 30 mm),
# with linear falloff to zero at its splash radius. The parent's own damage and
# splash are unread. Pinned against tuning.ts by tools/src/gh709_staged.test.ts.
SUB_SCATTER_BASE = 0.5
SUB_SOFT_ARMOR_LIMIT = 30.0
SUB_GRID = 64  # midpoint samples on radius and angle for the bomblet integral
SUB_GRID_OFFSET = 16  # midpoint samples on the miss offset

MAX_ENGAGE_RATE = 6.0    # kills/min ceiling -- target acquisition, not ammo
SUP_SATURATION = 3000.0  # suppression-per-min at which value saturates
SUP_MAX_VALUE = 3.0      # suppression ceiling, expressed in kills/min equivalent

MIN_ROSTER_FOR_FIT = 6


def phi(x):
    """Normal CDF -- the same penetration curve the sim uses."""
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def p_pen(penetration, armor):
    if penetration <= 0:
        return 0.0
    sigma = max(0.12 * penetration, 1e-6)
    return phi((penetration - armor) / sigma)


def is_indirect(w):
    return w.get("type") in INDIRECT_TYPES or bool(w.get("indirect"))


def standoff_range(w):
    if is_indirect(w):
        return w.get("range_tiles", w.get("effective_range_tiles", 1.0))
    return w.get("effective_range_tiles", w.get("range_tiles", 1.0))


def bomblet_reach(scatter, splash, offset_lo, offset_hi):
    """Per bomblet, against one target whose distance from the burst centre is
    U[offset_lo, offset_hi] (a single point when they are equal): the chance it
    lands inside `splash` of the target, and its expected falloff (1 - d/splash,
    0 outside). Midpoint integration over the sim's own draws: radius U[0, scatter),
    angle uniform."""
    n = SUB_GRID
    m = SUB_GRID_OFFSET
    offsets = [offset_lo] if offset_hi <= offset_lo else [
        offset_lo + (offset_hi - offset_lo) * (k + 0.5) / m for k in range(m)
    ]
    inside = 0.0
    fall = 0.0
    count = 0
    for off in offsets:
        for i in range(n):
            r = scatter * (i + 0.5) / n
            for j in range(n):
                a = 2.0 * math.pi * (j + 0.5) / n
                dx = r * math.cos(a) - off
                dy = r * math.sin(a)
                d = math.hypot(dx, dy)
                count += 1
                if d < splash:
                    inside += 1.0
                    fall += 1.0 - d / splash
    return inside / count, fall / count


def submunition_round(w):
    """Expected (damage, suppression) one round's bomblets deliver to one soft target.
    The parent's accuracy decides where the burst opens, as in the sim."""
    sub = w["submunitions"]
    acc = w.get("accuracy", 0.0)
    scatter = sub["scatter_tiles"]
    splash = sub["splash_tiles"]
    p_hit, f_hit = bomblet_reach(scatter, splash, 0.0, 0.0)
    p_miss, f_miss = bomblet_reach(scatter, splash, SUB_SCATTER_BASE, SUB_SCATTER_BASE + 1.0)
    p = acc * p_hit + (1.0 - acc) * p_miss
    f = acc * f_hit + (1.0 - acc) * f_miss
    n = sub["count"]
    return n * sub["damage"] * f, n * sub.get("suppression", 0.0) * p


def offense_score(unit):
    total = 0.0
    for w in unit.get("weapons", []):
        rof = w.get("rof_per_min", 0.0)
        dmg = w.get("damage", 0.0)
        pen = w.get("penetration", 0.0)
        sup = w.get("suppression", 0.0)
        acc = w.get("accuracy", 0.0)
        rng = standoff_range(w)
        blast = w.get("type") in BLAST_TYPES

        kpm = 0.0
        if w.get("submunitions"):
            # Bomblets: soft targets only, whatever the class; the burst point already
            # carries the parent's accuracy, so it is not applied twice.
            round_dmg, round_sup = submunition_round(w)
            for armor, hp, share in TARGET_MIX:
                if armor >= SUB_SOFT_ARMOR_LIMIT:
                    continue
                rate = rof * round_dmg / max(hp, 1.0)
                kpm += share * min(rate, MAX_ENGAGE_RATE)
            spm = rof * round_sup
        else:
            for armor, hp, share in TARGET_MIX:
                pk = BLAST_EFFECT[armor] if blast else p_pen(pen, armor)
                if pk <= 0.0:
                    continue
                rate = rof * acc * pk * dmg / max(hp, 1.0)
                kpm += share * min(rate, MAX_ENGAGE_RATE)
            spm = rof * sup

        # Suppression saturates: you cannot suppress a unit more than fully.
        # This is what stops a high-RoF MG from out-scoring a tank gun.
        kpm += SUP_MAX_VALUE * (1.0 - math.exp(-spm / SUP_SATURATION))

        # Standoff compounds -- engaging on your own terms is worth paying for.
        total += kpm * (1.0 + math.log1p(rng) * 0.25)
    return max(total, 0.05)


def defense_score(unit):
    hull = unit.get("hull", {})
    armor = hull.get("armor", {})
    hp = hull.get("hp", 1.0)

    # Weighted by realistic hit distribution: you get shot in the front most
    # of the time, but not always, and side armour is what flanking punishes.
    facing = (
        0.55 * armor.get("front", 0.0)
        + 0.30 * armor.get("side", 0.0)
        + 0.15 * armor.get("rear", 0.0)
    )

    survivability = hp * (1.0 + facing / 200.0)

    if hull.get("era"):
        survivability *= 1.15

    aps = hull.get("aps")
    if aps:
        pk = aps.get("base_pk", 0.0)
        mag = aps.get("magazine", 1)
        # Saturation is the counter, so a small magazine caps the value of
        # a high Pk. This is deliberate -- it prices the counterplay in.
        survivability *= 1.0 + pk * min(mag, 4) * 0.12

    survivability *= 1.0 + hull.get("suppression_resistance", 0.5) * 0.2
    return max(survivability, 1.0)


def mobility_score(unit):
    mob = unit.get("mobility", {})
    sen = unit.get("sensors", {})
    speed = mob.get("speed_tiles_s", 0.0)
    sight = sen.get("sight_tiles", 0.0)
    optics = sen.get("optics", 1.0)

    score = speed * 10.0 + sight * 2.0 + optics * 5.0

    # Low signature is the enemy's whole doctrine -- it must cost something.
    sig = sen.get("signature", 1.0)
    if sig > 0:
        score *= 1.0 + max(0.0, (1.0 - sig)) * 0.5

    if sen.get("thermal"):
        score *= 1.15
    if mob.get("reshapes_terrain"):
        score *= 1.25
    return max(score, 1.0)


def median(xs):
    xs = sorted(xs)
    n = len(xs)
    return xs[n // 2] if n % 2 else 0.5 * (xs[n // 2 - 1] + xs[n // 2])


def build_power_fn(units, scores=None):
    """Normalise each axis against the roster median, then weight additively.

    Normalising against the roster means the curve tracks THIS game's economy
    rather than absolute numbers, so it stays meaningful as the roster grows.
    """
    offense, defense, mobility = scores or (offense_score, defense_score, mobility_score)
    offs = [offense(u) for u in units]
    defs = [defense(u) for u in units]
    mobs = [mobility(u) for u in units]
    mo, md, mm = median(offs) or 1.0, median(defs) or 1.0, median(mobs) or 1.0

    def power_score(unit):
        return (
            W_OFFENSE * (offense(unit) / mo)
            + W_DEFENSE * (defense(unit) / md)
            + W_MOBILITY * (mobility(unit) / mm)
        )
    return power_score


def effective_cost(unit):
    c = unit.get("cost", {})
    # Intel is scarcer than logistics; weight it accordingly.
    return c.get("logistics", 0) + c.get("intel", 0) * 2.5


def fit_curve(samples):
    """Least-squares fit of log(cost) = a*log(power) + b."""
    xs = [math.log(p) for p, _ in samples]
    ys = [math.log(c) for _, c in samples]
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    den = sum((x - mx) ** 2 for x in xs)
    a = num / den if den else 1.0
    b = my - a * mx
    return a, b


def load_units(units_dir, also=()):
    """The (path, unit) rows the curve is fitted on: every JSON under `units_dir` and each `also`
    dir, sorted, civilians and `wounded` left out. Also called by tools/doctrine_balance.py
    (GH-1383), so both scripts fit the same roster."""
    found = glob.glob(os.path.join(units_dir, "**", "*.json"), recursive=True)
    for extra in also:
        found += glob.glob(os.path.join(extra, "**", "*.json"), recursive=True)
    # A dir named twice (--also overlapping --units) must not put a unit on the curve twice.
    paths = sorted({os.path.normpath(p) for p in found})
    units = []
    for p in paths:
        with open(p) as fh:
            u = json.load(fh)
        if u.get("faction") == "civilian":
            continue
        # GH-707: a `wounded` man is shed by a squad, never bought or built -- he has no
        # price and no gun, so he would be a zero on both axes of the curve.
        if u.get("role") == "wounded":
            continue
        units.append((p, u))
    return units


def worst_over_every_mix(units, k, tolerance):
    """GH-1384: the cost curve refitted and checked for EVERY pick vector over the units that branch a track (2^n of
    them, the two uniform ones included). Returns (vectors run, worst |deviation|, its unit, its vector, how many
    vectors put some unit past `tolerance`)."""
    ids = sorted(u["id"] for _, u in units if branched_tracks(u))
    # A unit reads the same under a pick whatever the others took, so each is patched once per pick and scored once.
    both = [[u for _, u in patch_to_max_tier(units, k, {uid: pick for uid in ids})] for pick in (1, 2)]

    def cached(score):
        seen = {}
        return lambda u: seen[id(u)] if id(u) in seen else seen.setdefault(id(u), score(u))

    scores = (cached(offense_score), cached(defense_score), cached(mobility_score))
    worst, worst_unit, worst_vector, bad = 0.0, None, {}, 0
    for mask in range(1 << len(ids)):
        vector = {uid: 2 if mask & (1 << i) else 1 for i, uid in enumerate(ids)}
        patched = [both[vector.get(one["id"], 1) - 1][i] for i, one in enumerate(both[0])]
        power_score = build_power_fn(patched, scores)
        rows = [(u["id"], power_score(u), effective_cost(u)) for u in patched]
        a, b = fit_curve([(power, cost) for _, power, cost in rows if cost > 0])
        over = False
        for uid, power, cost in rows:
            expected = math.exp(b) * (power ** a)
            if expected <= 0:
                continue
            dev = abs(cost - expected) / expected
            if dev > worst:
                worst, worst_unit, worst_vector = dev, uid, vector
            over = over or dev > tolerance
        bad += over
    return 1 << len(ids), worst, worst_unit, worst_vector, bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--units", default="data/units")
    ap.add_argument(
        "--also",
        action="append",
        default=[],
        metavar="DIR",
        help="extra unit directories fitted WITH --units (staged content)",
    )
    ap.add_argument("--tolerance", type=float, default=0.18)
    ap.add_argument("--report", action="store_true", help="print the whole roster")
    ap.add_argument(
        "--max-tier",
        action="store_true",
        help="patch every unit that carries an 'upgrades' block to its own maximum "
        "tiers (cost bumped by --upgrade-cost-factor * total tier price) before "
        "fitting and checking the curve",
    )
    ap.add_argument(
        "--upgrade-cost-factor",
        type=float,
        default=None,
        metavar="K",
        help="K in 'logistics + K * total tier price' -- required with --max-tier, "
        "read from docs/campaign/economy/upgrades.md section 5, never hardcoded here",
    )
    ap.add_argument(
        "--branch",
        type=int,
        choices=(1, 2),
        default=None,
        help="GH-1384: with --max-tier, put EVERY branched track of every unit on this branch "
        "(the uniform vector). Required when the roster holds a branched tier: without it the "
        "max-tier pass refuses rather than measure tier 2",
    )
    ap.add_argument(
        "--every-mix",
        action="store_true",
        help="GH-1384: with --max-tier, fit and check every mix of branch picks, not only the two uniform vectors",
    )
    args = ap.parse_args()

    if args.every_mix and (not args.max_tier or args.branch is not None):
        ap.error("--every-mix needs --max-tier and no --branch")

    if args.max_tier and args.upgrade_cost_factor is None:
        ap.error("--max-tier requires --upgrade-cost-factor K")

    units = load_units(args.units, args.also)

    if len(units) < MIN_ROSTER_FOR_FIT:
        print(f"roster has {len(units)} units, need {MIN_ROSTER_FOR_FIT} to fit a curve -- skipping")
        return 0

    if args.every_mix:
        count, worst, unit, vector, bad = worst_over_every_mix(units, args.upgrade_cost_factor, args.tolerance)
        on_two = ",".join(sorted(uid for uid, pick in vector.items() if pick == 2)) or "none"
        print(f"every mix: {count} vectors, worst deviation {worst:.4%} ({unit}; on branch 2: {on_two})")
        if bad:
            print(f"BALANCE GATE FAILED -- {bad} mix(es) put a unit past +/-{args.tolerance:.0%}")
            return 1
        print(f"balance gate passed: every mix within +/-{args.tolerance:.0%}")
        return 0

    if args.max_tier:
        try:
            units = patch_to_max_tier(units, args.upgrade_cost_factor, args.branch)
        except ValueError as err:
            print(f"max-tier pass refused: {err}")
            return 2
        branch_note = f", branch {args.branch}" if args.branch is not None else ""
        print(f"max-tier pass: every 'upgrades'-bearing unit patched, K={args.upgrade_cost_factor}{branch_note}\n")

    power_score = build_power_fn([u for _, u in units])

    samples = []
    for _, u in units:
        cost = effective_cost(u)
        if cost <= 0:
            continue
        samples.append((power_score(u), cost))

    a, b = fit_curve(samples)
    print(f"fitted curve: cost = {math.exp(b):.3f} * power^{a:.3f}  (n={len(samples)})\n")

    failures = []
    rows = []
    for path, u in units:
        power = power_score(u)
        actual = effective_cost(u)
        expected = math.exp(b) * (power ** a)
        if expected <= 0:
            continue
        dev = (actual - expected) / expected
        rows.append((u["id"], power, actual, expected, dev))
        if abs(dev) > args.tolerance:
            verdict = "UNDERPRICED" if dev < 0 else "OVERPRICED"
            failures.append(
                f"{u['id']} ({os.path.basename(path)}): {verdict} "
                f"cost={actual:.0f} expected={expected:.0f} "
                f"deviation={dev:+.1%} (limit +/-{args.tolerance:.0%})"
            )

    if args.report:
        print(f"{'unit':<20}{'power':>10}{'cost':>10}{'expected':>10}{'dev':>9}")
        for r in sorted(rows, key=lambda r: -abs(r[4])):
            print(f"{r[0]:<20}{r[1]:>10.1f}{r[2]:>10.0f}{r[3]:>10.0f}{r[4]:>+9.1%}")
        print()

    if failures:
        print(f"BALANCE GATE FAILED -- {len(failures)} unit(s) off the cost curve:\n")
        for f in failures:
            print(f"  - {f}")
        print(
            "\nEither adjust the cost, or adjust the stats. If you believe the unit "
            "is correctly priced and the curve is wrong, say so in the PR -- the "
            "curve is a heuristic and is allowed to be argued with."
        )
        return 1

    print(f"balance gate passed: {len(units)} units within +/-{args.tolerance:.0%}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
