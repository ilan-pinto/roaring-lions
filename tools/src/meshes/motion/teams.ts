/**
 * Which teams the motion pass touches, and how. Data, so a reviewer can read
 * the whole scope in one place and a new team is one entry.
 *
 * Slots are glTF metres in the team's own frame: +X forward, +Z the
 * figures' anatomical right. The approved wedge (motion checkpoint, 5 Oct):
 * three figures at (+0.45, 0) and (-0.45, +-1.05); two in echelon at
 * (+0.35, -0.30) and (-0.35, +0.45). sarim_rifles takes a looser, uneven
 * wedge so it does not silhouette as inf_squad's (validate:meshes' IoU).
 */
import type { WeaponKind } from './hold';
import type { RescueSpec } from './rescue';
import type { SpotterSpec } from './spotter';

export const MOTION_VERSION = 1;

export interface FigureSpec {
  readonly prefix: string;
  /** A hand-held weapon the hold owns; absent for a figure that keeps its own arms. */
  readonly weapon?: WeaponKind;
  /** This figure drops to a knee in `kneel`/`kneelIn`/`kneelOut`. */
  readonly kneels?: boolean;
  /** ...and sits back on his rear heel there, lower than the kneel's own hip (`kneel.ts`'s `KneelSeat`): at_team's gunner,
   *  behind a tripod whose legs are 0.75 m (GH-2955). */
  readonly kneelSeat?: { readonly hipFrac: number; readonly backAnkleX: number; readonly frontAnkleX: number };
  /** He kneels to an OPTIC, not to fire (the Recon spotter, GH-3164): through `kneel`/`kneelIn`/`kneelOut` his rifle
   *  stays at the low ready and his head stays up, so his eye meets the scope on the team's `prop`. */
  readonly observes?: boolean;
  /** Target rest slot [x, z], metres. */
  readonly slot?: readonly [number, number];
  /** Extra root-level nodes that move with this figure (its kneeler body). */
  readonly companions?: readonly string[];
  /** The kick this figure's shots get at runtime (`units/squad-motion.ts`),
   *  when it is not implied by `weapon` (rifle -> rifle, a tube -> launcher). */
  readonly recoil?: 'rifle' | 'mg' | 'launcher';
  /** A long item this figure holds in one hand and CARRIES while walking
   *  (`motion/carry.ts`): in `move` and `moveFire` that arm stops swinging
   *  and the forearm holds the item `pitchDeg` above level. */
  readonly carry?: { readonly forearm: 'L' | 'R'; readonly pitchDeg: number };
  /** An item worn on the torso that hangs near the ground (breach_team's
   *  shield, `role` on the spine): moved onto a bone `${prefix}_${bone}` of
   *  its own and, in `move` and `moveFire`, tilted about the hand until the
   *  legs are behind it and lifted until it is never lower than it stands
   *  (`motion/carry.ts`). */
  readonly lift?: { readonly role: string; readonly bone: string };
}

export function recoilOf(f: FigureSpec): 'rifle' | 'mg' | 'launcher' | null {
  if (f.recoil) return f.recoil;
  if (!f.weapon) return null;
  return f.weapon === 'rifle' ? 'rifle' : 'launcher';
}

export interface MotionTeam {
  readonly dir?: string;
  readonly figures: readonly FigureSpec[];
  readonly hold: boolean;
  readonly kneel: boolean;
  readonly formation: boolean;
  readonly stride: boolean;
  /** Ground contact in the living clips (`motion/ground.ts`): no foot, knee,
   *  wheel or prop of this team under the ground in idle, fire, move or
   *  moveFire. Every rigged team (ground-debt, 6 Oct; the nine #414 grounded
   *  and the thirteen it recorded as debt), gated in `mesh_gait.test.ts`. */
  readonly ground: boolean;
  /** A spotter with a slung carbine and binoculars of his own (`motion/spotter.ts`): at_team's, GH-1847. */
  readonly spotter?: SpotterSpec;
  /** GH-1847: `fire` is rebuilt as the finished `kneel` (`motion/fire-kneels.ts`); a bracer fires from the knee. */
  readonly fireKneels?: boolean;
  /** Figures that PUMP in the `work` clip (`motion/work.ts`), built from `kneel`. */
  readonly work?: readonly string[];
  /** A rifle sling the importer bound to the rifle's joint (a mesh named `sling`, role `webbing`: `sarim_rifles`, GH-2690). The
   *  hold carries it with the rifle (`apply-hold.ts` rebinds it to the weapon bone) and keeps it out of the hand (`handPoint`).
   *  Only a team that says so: `kit.py`'s `glove{i}` is also role `webbing`, bound to the forearm, and must stay there. */
  readonly sling?: boolean;
  /** Bones drawn in `work` ALONE (a prop on the ground the crew works at): scale 1 in `work`; every other clip must
   *  key them to 0, which the pass checks (`motion/work.ts`, `showInWork`). */
  readonly workShows?: readonly string[];
  /** 'replant' (the default) re-solves the legs onto planted footpaths
   *  (`replant.ts`); 'warp' scales a captured run's own stance instead
   *  (`stride.ts`), kept for a rig the replant cannot drive. */
  readonly strideMode?: 'warp' | 'replant';
  /** Draw the team as separate men (`extras.rl_figures[].squad`). Defaults to
   *  `formation`. Needs every figure listed, and a team with a shared `prop`
   *  bone cannot be split per figure, so it stays one player. */
  readonly squad?: boolean;
  /** The crew-served gunner seated on the gun, and the team's `fire`
   *  (`motion/crew-fire.ts`): atgm_cell and mortar_crew. */
  readonly crewFire?: boolean;
  /** The 60 mm crew's own clips (`motion/mortar-crew.ts`): mortar_team. */
  readonly mortar?: boolean;
  /** The Spike team's own clips (`motion/at-team.ts`), over everything the generic steps made; run last. */
  readonly atTeam?: boolean;
  /** The unit's `mobility.speed_tiles_s` (pinned against the JSON by test). */
  readonly speedTiles: number;
  /** A medic team's `carry` and `treat` (`motion/rescue.ts`), built after the kneel. */
  readonly rescue?: RescueSpec;
  /** Degrees of the pinned huddle's fold this team does NOT take from `PINNED_FOLD_DEG` (`motion/pinned.ts`), per part. The
   *  Rifle Squad's neck takes none (GH-826 step 2): with the 10 degrees the NVG tubes of the kit's tier 3 land in the support
   *  hand (17.8 mm) and the mono tubes and the mount in the support forearm (5-6 mm); with none, no pair is over 4 mm. */
  readonly pinnedFold?: Partial<Record<'spine' | 'neck' | 'head', number>>;
  /** A figure's place moved over the ground, `[forward, anatomical right]` metres, by his prefix: for a team whose men
   *  were laid out inside each other. It moves him in every clip, his walker and his corpse with him
   *  (`motion/places.ts`), so no transition slides him. */
  readonly places?: Readonly<Record<string, readonly [number, number]>>;
  /** Where a `places` figure's corpse lies in `down`/`wreck`, from his own living spot, `[forward, right]` metres, in place
   *  of where the rig drew it (`motion/places.ts`). Not zero: a corpse twin that is also the living prone man must differ. */
  readonly corpseShift?: Readonly<Record<string, readonly [number, number]>>;
}

const rifles = (prefixes: string[], slots?: [number, number][]): FigureSpec[] =>
  prefixes.map((prefix, i) => ({ prefix, weapon: 'rifle', kneels: true, ...(slots ? { slot: slots[i] } : {}) }));

export const MOTION_TEAMS: Record<string, MotionTeam> = {
  inf_squad: {
    figures: rifles(['f0', 'f1', 'f2'], [[-0.45, 1.05], [0.45, 0], [-0.45, -1.05]]),
    hold: true, kneel: true, formation: true, stride: true, ground: true, speedTiles: 0.9,
    pinnedFold: { neck: 0 },
  },
  // GH-709 phase 3 (22 Oct): two grenadiers and a leader. The launcher is a
  // hand-held `rifle`-kind weapon to the hold (butt pocket, trigger and
  // foregrip hands, right shoulder) but its shots kick like a launcher's
  // (`recoil`), and the wedge is a little deeper than inf_squad's.
  inf_grenadier: {
    figures: [
      { prefix: 'gre0', weapon: 'rifle', recoil: 'launcher', kneels: true, slot: [-0.55, 1.0] },
      { prefix: 'gre1', weapon: 'rifle', kneels: true, slot: [0.55, 0] },
      { prefix: 'gre2', weapon: 'rifle', recoil: 'launcher', kneels: true, slot: [-0.55, -1.0] },
    ],
    hold: true, kneel: true, formation: true, stride: true, ground: true, speedTiles: 0.85,
  },
  sarim_rifles: {
    figures: rifles(['sar0', 'sar1', 'sar2'], [[-0.3, 1.15], [0.5, 0.05], [-0.6, -0.95]]),
    hold: true, kneel: true, formation: true, stride: true, ground: true, speedTiles: 0.9, sling: true,
  },
  militia_cell: {
    figures: rifles(['mil0', 'mil1'], [[0.35, -0.3], [-0.35, 0.45]]),
    hold: true, kneel: true, formation: true, stride: true, ground: true, speedTiles: 0.95, sling: true,
  },
  // Infantry upgrade unit "Yahalom" (GH-826, 17 Nov 2026): both men carry the
  // skinned Meshy body's own carbine (the mast, its tip-up carry and the
  // kneeling twin `yah_ak` went with the rigid figure). The slots stay. Both
  // kneel over the charge in `work`, carbines in both fists (the lead's
  // decision 6); the charge rides yah_b's own `yah_b_charge` bone, moves with
  // his slot (`companions`) and is drawn in `work` alone (`workShows`).
  yahalom_squad: {
    figures: [
      { prefix: 'yah_a', weapon: 'rifle', kneels: true, slot: [0.35, -0.3] },
      { prefix: 'yah_b', weapon: 'rifle', kneels: true, slot: [-0.35, 0.45], companions: ['yah_b_charge'] },
    ],
    hold: true, kneel: true, formation: true, stride: true, ground: true, speedTiles: 0.85,
    work: ['yah_a', 'yah_b'],
    workShows: ['yah_b_charge'],
  },
  rpg_team: {
    figures: [
      { prefix: 'rpg_fire', weapon: 'rpg', kneels: true, slot: [0.35, -0.3] },
      { prefix: 'rpg_load', weapon: 'rifle', kneels: true, slot: [-0.35, 0.45] },
    ],
    hold: true, kneel: true, formation: true, stride: true, ground: true, speedTiles: 0.9,
  },
  // spike-walk (6 Oct): demo_a stands and walks now, and kneels at the
  // charge on the sim's brace like everyone else. Infantry upgrade unit 1
  // (GH-826, 12 Nov): both men carry the skinned Meshy body's own carbine,
  // so demo_a is a rifleman too; he still sets the charge in `work`.
  demo_squad: {
    figures: [{ prefix: 'demo_b', weapon: 'rifle', kneels: true }, { prefix: 'demo_a', weapon: 'rifle', kneels: true }],
    hold: true, kneel: true, formation: false, stride: true, ground: true, speedTiles: 0.85,
    work: ['demo_a'],
  },
  // The Mortar + Spike uplift (the lead's approval of 20 Nov 2026, plan section 5): three men on the Rifle Squad's
  // skinned body, every one with its carbine (the hold: low ready on the walk). The crew-served clips -- the kneel at
  // the mortar, the carry, the 1.6 s fire, the huddle -- are `motion/mortar-crew.ts`'s (`mortar`), built last. A
  // crew-served team is exempt from the wedge and is not a squad rig (its mortar rides the team's `prop`).
  mortar_team: {
    figures: [
      { prefix: 'mtr_crew0', weapon: 'rifle' },
      { prefix: 'mtr_crew1', weapon: 'rifle' },
      { prefix: 'mtr_no3', weapon: 'rifle' },
    ],
    hold: true, kneel: false, formation: false, squad: false, stride: true, ground: true, mortar: true, speedTiles: 0.65,
  },
  manpad_team: {
    figures: [{ prefix: 'mpd_fire', weapon: 'manpad', kneels: true }, { prefix: 'mpd_spot' }],
    hold: true, kneel: true, formation: false, squad: true, stride: true, ground: true, speedTiles: 0.75,
  },
  // GH-2955 (the lead's rulings of 22 Dec 2026): the Spike team on the Rifle Squad's skinned body. Both men are riflemen
  // to the generic steps (each has the body's own carbine: the hold, the kneel set, the huddle, the replanted walk); the
  // team's own clips are `motion/at-team.ts`'s (`atTeam`), built last: the shouldered carry with the tripod folded, the
  // tripod deploy in `kneelIn`, the gunner at the CLU's grips in `kneel` and `fire`, the observer's glasses, the carbines
  // hanging in front. The gunner's shot kicks like a launcher's. History: spike-walk (6 Oct), GH-1847 (`fireKneels`, the
  // `spotter` step and `pinnedFold` on the rigid figure, frozen as tools/src/fixtures/at_team_rigid_970bc8826.glb).
  at_team: {
    figures: [
      // he sits back on his rear heel behind the tripod (photos 1 and 2 of the plan: the gunner low behind the sight): hip
      // joint 0.29 m up, the back ankle 0.111 m behind it, the knee on the ground ahead; his front foot 0.22 m ahead of his hip, the shin upright, behind the tripod's rear feet
      // (at the kneel's own 0.36 the tripod's left leg stood in his shin and boot, 91 samples)
      { prefix: 'at_fire', weapon: 'rifle', recoil: 'launcher', kneels: true, kneelSeat: { hipFrac: 0.33, backAnkleX: -0.111, frontAnkleX: 0.22 } },
      { prefix: 'at_spot', weapon: 'rifle', kneels: true },
    ],
    hold: true, kneel: true, formation: false, squad: true, stride: true, ground: true, speedTiles: 0.7,
    pinnedFold: { neck: 0 },
    atTeam: true,
  },
  // GH-707 P2: the Nemala Medic Team. Two bodies of one figure, each with a kit
  // carbine (low ready, aimed, and SLUNG in `carry`/`treat`: `rescue.ts`); drawn
  // as two separate men, who fall in as a pair for `carry`.
  inf_medic_squad: {
    figures: [{ prefix: 'med_a', weapon: 'rifle', kneels: true }, { prefix: 'med_b', weapon: 'rifle', kneels: true }],
    hold: true, kneel: true, formation: false, squad: true, stride: true, ground: true, speedTiles: 0.95,
    // The litter is 2.2 m (poles to x +-1.1, grips centred at 0.98), carried at hand height
    // (0.98 m) between a front bearer and a rear one 1.30 m either side of it (inside the
    // lead's +-1.35 m allowance, which `mesh_rescue.test.ts` gates).
    rescue: {
      litter: 'med_a_litter',
      bearers: [{ prefix: 'med_a', x: -1.30, z: 0 }, { prefix: 'med_b', x: 1.30, z: 0 }],
      grips: { x: 0.98, z: 0.275, y: 0.98 },
      carryMult: 0.75,
      treatHands: { forward: 0.36, across: 0.14, y: 0.35 },
    },
  },
  // Stride only: the gait gate is tree-wide, so every walker is re-timed.
  charge_squad: { figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, speedTiles: 1.9 },
  // brc_point's ballistic shield is worn on his spine and hangs to 30 mm off
  // the ground; the run drove it 148 mm in, so he lifts it to run (ground-debt).
  // GH-3141: boots crossed on the march (29 mm) and a helmet and forearm touched pinned (11 mm). Each man gives 42 mm,
  // in every clip; zero from 28 mm.
  breach_team: {
    figures: [{ prefix: 'brc_point', recoil: 'rifle', lift: { role: 'metal', bone: 'shield' } }, { prefix: 'brc_cover', recoil: 'rifle' }],
    hold: false, kneel: false, formation: false, squad: true, stride: true, ground: true, speedTiles: 0.95,
    places: { brc_point: [0.03, 0.03], brc_cover: [-0.03, -0.03] },
  },
  recoilless_team: { figures: [{ prefix: 'rcl_fire', recoil: 'launcher' }], hold: false, kneel: false, formation: false, stride: true, ground: true, speedTiles: 0.85 },
  // spike-walk (6 Oct): the spotter stands and walks, and the team kneels on
  // the sim's brace -- the rifleman aims his rifle in it (the hold), the
  // spotter kneels behind his tripod scope.
  // GH-3164: three armed men on the Rifle Squad's body; they stand on the file's own slots (no wedge places).
  recon_zikit: {
    figures: rifles(['zk_spot', 'zk_rifle', 'zk_radio']).map((f) => (f.prefix === 'zk_spot' ? { ...f, observes: true } : f)),
    // All three are down when they fire: the spotter at his optic, the other two aimed (GH-1847's precedent).
    fireKneels: true,
    hold: true, kneel: true, formation: false, stride: true, ground: true, speedTiles: 0.9,
    pinnedFold: { neck: 0 },
  },
  // The crew-served teams' walkers (`*w`, D6): they march between positions.
  // Unit polish (14 Oct): the gunner on the gun, and a `fire` (`crew-fire.ts`).
  // GH-3133: the two were laid out 0.57 m apart and knelt inside each other (103 mm at rest, 51 mm pinned). The second
  // man gives the gunner 0.34 m, to his own left and a little forward, in every clip; the gunner stays at his launcher.
  atgm_cell: {
    figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, crewFire: true, speedTiles: 0.7,
    places: { atgm_crew1: [0.08, -0.33] },
  },
  mortar_crew: { figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, crewFire: true, speedTiles: 0.6 },
  // GH-709 Phase 7: the Zaron Missile Team -- mortar_team's leader with his
  // carbine (the hold), and atgm_cell's crew-served `fire`: the gunner seated
  // at the fire-control case (`crew-fire.ts`, seat "console").
  at_nlos_team: {
    figures: [{ prefix: 'nl_lead', weapon: 'rifle' }],
    hold: true, kneel: false, formation: false, stride: true, ground: true, crewFire: true, speedTiles: 0.6,
  },
  digger_crew: { figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, speedTiles: 0.5 },
  // Ground only (ground-debt, 6 Oct): neither was through this pass before.
  // The sniper's walk is rig.py's pendulum, kept as it is -- it gains ankles
  // (`feet.ts`, for every grounded team) so a toe that digs in can be
  // planted; the bike's wheels are held out of the ground under its bob.
  // GH-3141: the two prone men's bodies crossed. Their idle, fire and pinned men are the corpse twins, which rig.py also
  // drew 0.12 m in towards each other for `down`/`wreck` (`SNIPER_CLOSE_DOWN`), so the dead lay 164 mm inside each other.
  // Each man moves 0.13 m out, the spotter a little back; the smallest zero the sweep found was 0.22 m of extra width
  // with the spotter 0.1 m back. The dead still shift 0.12 m, APART: with no shift a dead pair is the living pose to the
  // millimetre (`living_not_wreck.test.ts`).
  sniper_team: {
    figures: [], hold: false, kneel: false, formation: false, stride: false, ground: true, speedTiles: 0.45,
    places: { snp_a: [0.05, 0.12], snp_b: [-0.05, -0.12] }, corpseShift: { snp_a: [0, 0.12], snp_b: [0, -0.12] },
  },
  moto_rpg: { figures: [], hold: false, kneel: false, formation: false, stride: false, ground: true, speedTiles: 3.4 },
  // GH-709 unit 10 (22 Oct): the Chadaf recon robot, four legs on planted foot
  // paths (rig.py's dog topology). Ground only, like the bike: no figure, no
  // hold, no kneel, and no stride re-solve -- its trot is IK-planted already.
  ugv_recon_dog: { figures: [], hold: false, kneel: false, formation: false, stride: false, ground: true, speedTiles: 1.3 },
  // The civilians (`data/units/civilians.json`, 0.8 tiles/s): captured
  // Mixamo bipeds, re-timed and re-planted on their own leg bones.
  civilian_child: { dir: 'civilians', figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, speedTiles: 0.8 },
  civilian_woman: { dir: 'civilians', figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, speedTiles: 0.8 },
  farm_worker: { dir: 'civilians', figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, speedTiles: 0.8 },
  office_worker: { dir: 'civilians', figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, speedTiles: 0.8 },
};

/**
 * Steps per second a person takes at `v` metres per second. Walking
 * cadence rises from about 1.8 steps/s at 1.3 m/s; a run starts near
 * 2.6 steps/s and rises slowly with speed (a 2.7 m/s jog is about 2.8, a
 * 5.7 m/s sprint about 3.6) -- most of a runner's extra speed is a longer
 * stride, not a faster one. The approved targets: 2.8 at 2.7 m/s, about
 * 3.7 at 5.7 m/s.
 */
export function targetCadence(v: number): number {
  return v <= 2.0 ? 1.0 + 0.62 * v : 2.05 + 0.28 * v;
}

/** `tools/dimetric.py`'s UNITS_PER_TILE: one tile is three metres. */
export const MESH_METRES_PER_TILE = 3;
