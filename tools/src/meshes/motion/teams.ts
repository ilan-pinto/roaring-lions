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
  readonly carry?: {
    readonly forearm: 'L' | 'R';
    readonly pitchDeg: number;
    /** GH-2841: the item is on a bone of its own under that forearm, `${prefix}_${bone}` (Dalia's probe). */
    readonly bone?: string;
  };
  /** GH-2841: an empty-handed runner's arms (`motion/carry.ts`, `jogArms`): in `move` and `moveFire` the arms listed
   *  keep `swing` of their swing, with the elbow bent `flexDeg` and the forearm turned `inDeg` across the body. */
  readonly jog?: { readonly arms: readonly ('L' | 'R')[]; readonly swing: number; readonly flexDeg: number; readonly inDeg: number };
  /** An item worn on the torso that hangs near the ground (breach_team's
   *  shield, `role` on the spine): moved onto a bone `${prefix}_${bone}` of
   *  its own and, in `move` and `moveFire`, lifted up the torso until it is
   *  never lower than it stands (`motion/carry.ts`). */
  readonly lift?: { readonly role: string; readonly bone: string };
  /** GH-2841: added to the hold's formula butt pockets, the ready carry's and the aim's (forward, up, medial; metres), for a rifleman whose shoulder
   *  joint is on the humeral head (the importer's `measured_elbow` cut) and not at the armpit they were measured from
   *  (`HoldFigure.pocketShift`). */
  readonly pocketShift?: { readonly ready: readonly [number, number, number]; readonly aim: readonly [number, number, number] };
  /** GH-2841: a long item this unarmed kneeler holds in one hand, on its own bone `${prefix}_${kneelRests}`: where the
   *  kneel would carry its tip under the ground it is turned about its grip until the tip rests on it (`kneel.ts`,
   *  `restItem`). */
  readonly kneelRests?: string;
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
  /** The unit's `mobility.speed_tiles_s` (pinned against the JSON by test). */
  readonly speedTiles: number;
  /** A medic team's `carry` and `treat` (`motion/rescue.ts`), built after the kneel. */
  readonly rescue?: RescueSpec;
  /** Degrees of the pinned huddle's fold this team does NOT take from `PINNED_FOLD_DEG` (`motion/pinned.ts`), per part. The
   *  Rifle Squad's neck takes none (GH-826 step 2): with the 10 degrees the NVG tubes of the kit's tier 3 land in the support
   *  hand (17.8 mm) and the mono tubes and the mount in the support forearm (5-6 mm); with none, no pair is over 4 mm. */
  readonly pinnedFold?: Partial<Record<'spine' | 'neck' | 'head', number>>;
  /** Rigid bones (a ground prop, or a long item in the hand) laid on the ground in `pinned`: the nearest point at `x`
   *  metres ahead of the team's origin, the middle at `z` to its right, the long axis `headingDeg` from straight ahead
   *  towards the right (0 when absent). Out of the kneel's sink test (GH-2841). Never a
   *  scale to 0: the renderer cuts, instead of blending, between clips whose scales differ. */
  readonly pinnedLays?: readonly { readonly bone: string; readonly x: number; readonly z: number; readonly headingDeg?: number }[];
}

/**
 * `sig` and `rto` (GH-2841): their shoulder joints read 1.428 m up and 0.079 m behind the root; `sap`'s, the armpit cut
 * the pockets were measured on, 1.24 m and 0.03 m. The pocket is the top of the visible shoulder cap, which on this body
 * is about 1.48 m. Swept on sig, the butt this far under the unshifted pocket (which put it at the top of his helmet):
 * 0.19 (the armpit joint's own height) bowed his head until the helmet hid his face from the game camera, the worse hand
 * 0.051-0.053 m from the rifle (`measureHold`) and 117 / 78 / 51 / 25 rifle samples inside him (idle / move / fire /
 * moveFire); 0.14 read 0.043-0.045 and 78 / 50 / 43 / 25; 0.10 reads 0.036-0.039 (at_team's gunner: 0.035-0.038) and
 * 41 / 43 / 49 / 21, his head up on the sights.
 */
const HUMERAL_POCKET_SHIFT = { ready: [0.05, -0.1, 0], aim: [0.05, -0.1, 0] } as const;

/**
 * `sap` (GH-2841). Ready: the butt 3 cm further out from his chest rig. Swept on the pass's own bytes against the rifle's samples
 * and his arms' vertices inside him (`measureHeldWeaponInBody`, `measureArmInBody`; idle / move / fire / moveFire), with
 * recon_zikit's zk_rifle (the same kit rifle; 162 / 164 / 80 / 107 and 342 / 332 / 249 / 265) as the line to hold:
 * unshifted 164 / 144 / 93 / 103 and 318 / 298 / 184 / 142; [0, 0, -0.03] 138 / 133 / 79 / 80 and 303 / 268 / 153 / 125;
 * [0.02, 0.02, 0] 116 / 130 / 74 / 89 and 318 / 269 / 169 / 136; [0, 0.03, 0] 138 / 146 / 78 / 96; [0, -0.03, 0] 188 / 164
 * / 108 / 107. Further out or forward his arms (the plain cut's, 0.16 m of upper arm) do not reach: [0, 0, -0.06],
 * [0.02, 0, -0.03], [0.04, 0, 0] and [0.08, 0, 0] leave a hand 0.042-0.059 m off its grip, and the pass refuses.
 * Aim: 8 cm up and 2 cm back. On the ready shift his head pitched 77 / 62 degrees down onto the stock (fire / moveFire) and
 * the game camera saw a helmet and no face; here 48 / 31, and rifle samples inside him 72 / 44 for 79 / 80. The same shift on
 * the ready carry took his worse hand from 0.038 to 0.093 m off the rifle in idle, so the two are set apart.
 */
const SAP_POCKET_SHIFT = { ready: [0, 0, -0.03], aim: [-0.02, 0.08, 0] } as const;

/** Maya and Dalia (GH-2841): straight arms swinging 0.35 m fore and aft with open hands read as balancing at a run. */
const JOG = { swing: 0.6, flexDeg: 70, inDeg: 20 } as const;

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
  // spike-walk (6 Oct): the gunner walks upright with the Spike carried and
  // kneels to fire on the sim's brace, as rpg_team does; the spotter kneels
  // beside him. Until then he was a kneeler with no walker, on his knee in
  // every clip, `move` included.
  at_team: {
    figures: [
      { prefix: 'at_fire', weapon: 'spike', kneels: true },
      { prefix: 'at_spot', kneels: true },
    ],
    hold: true, kneel: true, formation: false, squad: true, stride: true, ground: true, speedTiles: 0.7,
    // GH-1847: the Spike lies on the gunner's shoulder, its CLU 4 cm ahead of his face, so the huddle's extra 10 degrees
    // of neck put his face into the CLU (9 tube samples inside him in `pinned`); with the neck held to the spine, as the
    // Rifle Squad's is, none.
    pinnedFold: { neck: 0 },
    // GH-1847 (the lead, 30 Nov: "the soldier should kneel when shooting"): `fire` is the finished kneel, both men down.
    fireKneels: true,
    // GH-1847 (the lead, 29 Nov): the spotter's slung carbine and his binoculars (`motion/spotter.ts`).
    spotter: { prefix: 'at_spot', raised: ['fire', 'moveFire', 'kneel'], grip: ['idle', 'move', 'pinned'], right: 'L', eyeY: 1.664 },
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
  breach_team: {
    figures: [{ prefix: 'brc_point', recoil: 'rifle', lift: { role: 'metal', bone: 'shield' } }, { prefix: 'brc_cover', recoil: 'rifle' }],
    hold: false, kneel: false, formation: false, squad: true, stride: true, ground: true, speedTiles: 0.95,
  },
  recoilless_team: { figures: [{ prefix: 'rcl_fire', recoil: 'launcher' }], hold: false, kneel: false, formation: false, stride: true, ground: true, speedTiles: 0.85 },
  // spike-walk (6 Oct): the spotter stands and walks, and the team kneels on
  // the sim's brace -- the rifleman aims his rifle in it (the hold), the
  // spotter kneels behind his tripod scope.
  recon_zikit: {
    figures: [
      { prefix: 'zk_rifle', weapon: 'rifle', kneels: true },
      { prefix: 'zk_radio', kneels: true },
      { prefix: 'zk_spot', kneels: true },
    ],
    hold: true, kneel: true, formation: false, stride: true, ground: true, speedTiles: 0.9,
  },
  // The crew-served teams' walkers (`*w`, D6): they march between positions.
  // Unit polish (14 Oct): the gunner on the gun, and a `fire` (`crew-fire.ts`).
  atgm_cell: { figures: [], hold: false, kneel: false, formation: false, stride: true, ground: true, crewFire: true, speedTiles: 0.7 },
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
  sniper_team: { figures: [], hold: false, kneel: false, formation: false, stride: false, ground: true, speedTiles: 0.45 },
  moto_rpg: { figures: [], hold: false, kneel: false, formation: false, stride: false, ground: true, speedTiles: 3.4 },
  // GH-2841: the three held officer teams (`import_meshy_officers.py`). S8 (the lead's infantry rules): each team's
  // rifleman (sig, rto, sap) holds the kit rifle in both hands on a bone of its own (the hold), and the team halts and
  // kneels to fire: `fire` is the finished kneel (`fireKneels`), `moveFire` the standing aim on the walk. Maya (rifle slung)
  // and Dalia kneel beside them; Dalia rests the probe's tip on the ground (`kneelRests`). Sagi kneels at his tripod by
  // the importer's own seat in every standing clip and walks on his D6 walker, so he is no figure of the pass. No wedge
  // (their slots are the importer's), and one player a team (`squad: false`: officer_fires shares a `prop`).
  // Sagi's folded head goes 61 mm into the standing designator, so in `pinned` it is knocked over across his front; Dalia's
  // probe, swung down by the fold, kept her on her feet, so it lies beside her right side (`pinnedLays`).
  officer_infantry: {
    figures: [{ prefix: 'maya', kneels: true, jog: { arms: ['L', 'R'], ...JOG } }, { prefix: 'sig', weapon: 'rifle', kneels: true, pocketShift: HUMERAL_POCKET_SHIFT }],
    hold: true, kneel: true, formation: false, squad: false, stride: true, ground: true, speedTiles: 0.9, fireKneels: true,
  },
  officer_fires: {
    figures: [{ prefix: 'rto', weapon: 'rifle', kneels: true, pocketShift: HUMERAL_POCKET_SHIFT }],
    hold: true, kneel: true, formation: false, squad: false, stride: true, ground: true, speedTiles: 0.9, fireKneels: true,
    // Across his front, its head to the team's right: laid straight ahead (x 0.68, z 0.5) its tip was 2.1 m out, through a wall.
    pinnedLays: [{ bone: 'prop', x: 0.59, z: 0.36, headingDeg: 102 }],
  },
  officer_engineer: {
    figures: [{ prefix: 'dalia', kneels: true, kneelRests: 'probe', carry: { forearm: 'R', pitchDeg: -25, bone: 'probe' }, jog: { arms: ['L'], ...JOG } }, { prefix: 'sap', weapon: 'rifle', kneels: true, pocketShift: SAP_POCKET_SHIFT }],
    hold: true, kneel: true, formation: false, squad: false, stride: true, ground: true, speedTiles: 0.9, fireKneels: true,
    pinnedLays: [{ bone: 'dalia_probe', x: 0, z: 0.86 }],
  },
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
