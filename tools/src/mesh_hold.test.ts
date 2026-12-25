/**
 * The hold, gated on the shipped bytes (the motion pass, 5 Oct; finding #1 of
 * the motion checkpoint): both hands ON the weapon, and on an aimed clip the
 * eye over the bore -- the cheek on the stock.
 *
 * Measured before the pass, by this file's own instrument (`measureHold`) on
 * `c28de4d7`: a rifleman's worse hand 0.195-0.279 m from his weapon, his eye
 * 0.516-0.646 m above its bore, in idle, fire and moveFire alike (the rifle
 * at the hip, the support hand hanging). After: hands 0.025-0.074 m (the
 * distance from a glove's own centroid to the weapon's surface), eye
 * 0.064-0.075 m on every aimed rifle, 0.03 on the RPG (its sight sits beside
 * the cheek, the bore lower than a rifle's). The bands below sit in those gaps.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { measureHold, readGlb } from './mesh_gait';
import { MOTION_TEAMS } from './meshes/motion/teams';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

const scratch = mkdtempSync(path.join(tmpdir(), 'hold-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
/** A copy of `file` with every key of `node`'s translation track in `clip` moved `dx` metres along its parent's x. */
function withWeaponMoved(file: string, clip: string, node: string, dx: number): string {
  const raw = readFileSync(file);
  const glb = readGlb(file);
  const bin = Buffer.from(glb.bin);
  const ni = (glb.json.nodes ?? []).findIndex((n) => n.name === node);
  const anim = glb.json.animations!.find((a) => a.name === clip)!;
  const ch = anim.channels.find((c) => c.target.node === ni && c.target.path === 'translation');
  if (!ch) throw new Error(`${file}: ${node} has no translation track in ${clip}`);
  const acc = glb.json.accessors![anim.samplers[ch.sampler].output];
  const bv = glb.json.bufferViews![acc.bufferView!];
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = bv.byteStride ?? 12;
  for (let k = 0; k < acc.count; k++) bin.writeFloatLE(bin.readFloatLE(base + k * stride) + dx, base + k * stride);
  const out = Buffer.from(raw);
  bin.copy(out, 20 + raw.readUInt32LE(12) + 8);
  const f = path.join(scratch, `moved_${node}_${clip}.glb`);
  writeFileSync(f, out);
  return f;
}

/** Worse hand to the weapon's nearest vertex, metres. */
const HAND_GAP_MAX_M = 0.1;
/** Eye above the bore on an aimed clip, metres. */
const EYE_ABOVE_BORE: readonly [number, number] = [0.02, 0.12];
/**
 * The Spike has no cheek weld: its command-launch unit sits BESIDE the tube at the eye. GH-1847 seat B (the lead,
 * 29 Nov 2026: "the spike should be placed on the shoulder of the soldier"): the tube lies ON the right shoulder, its
 * canister resting on the plate carrier 9 cm behind the joint, the bore at chin height, so the eye reads ABOVE the
 * cloud's long axis -- +0.051 m in fire, moveFire and kneel, on every sample. The band was [-0.14, -0.06] round the
 * 29 Nov morning seat's -0.104 (the bore lifted clear of the shoulder top); re-centred on this one at the same 0.1 width.
 * Falsified both ways: that seat (573a9aa48's at_team.glb) reads -0.104 and fails the bottom; this one with the bore
 * 6 cm lower (`SPIKE_REST_GAP` 0.005 -> -0.055 in the importer, a one-line mutation, reverted) reads +0.106 / +0.105
 * and fails the top.
 * GH-1847 forward seat (the lead, 30 Nov: "B, further forward"): the Spike slid 0.15 m forward (SPIKE_REAR_BEHIND 0.35),
 * so the rear housing, not the canister, rests on his shoulder and the bore rides 7 cm higher, at cheek height beside
 * his head. The command-launch unit is still placed at his eye (its eyepiece at eye height, ahead of his face), so he
 * still sights through it; what moved is the tube beside it: the eye now reads UNDER the cloud's long axis, -0.033 m in
 * fire, moveFire and kneel, on every sample. Re-centred on it at the same 0.1 width. Falsified both ways: the shoulder
 * re-cut's seat (2af1e2142's at_team.glb, the rear 0.50 behind) reads +0.048 and fails the top; this one with the bore
 * 6 cm higher (`SPIKE_REST_GAP` 0.005 -> 0.065 in the importer, a one-line mutation, reverted) reads -0.087 and fails
 * the bottom.
 */
const EYE_AT_SPIKE: readonly [number, number] = [-0.083, 0.017];

/**
 * A reading that fails for a REAL defect, named with its reading and a demotion (it must still fail, or the entry goes).
 * GH-746 Meshy pilot (9 Nov, round-3 bytes): the skinned f2 (the 1.72 m body) runs with the rifle up and his lean kept,
 * and his eye dips to 0.018 m over the bore at the low point of the stride (f0 0.029, f1 0.027; the motion pass prints
 * -0.019..0.004 by its own measure): the cheek leaves the stock in the run. Fire, kneel and pinned read 0.063-0.084.
 */
const EYE_OPEN_DEFECT: Readonly<Record<string, string>> = {
  // (inf_squad f2 moveFire left on 9 Nov, round 3: a rest carry walks its moveFire upright, the eye 0.069-0.087 over the bore)
};

/**
 * The 60 mm crew (the Mortar + Spike uplift, 20 Nov 2026; `MotionTeam.mortar`): the hold owns their carbines on the walk
 * only. In idle, fire and pinned their fists are on the mortar and the rounds and the carbines hang on their slings; the
 * gunner's fists are on the carried tube on the walk too. Those holds are `mesh_hand_holds.test.ts`'s OBJECT_HOLDS. Per
 * figure, the clips in which his carbine is in his hands (literals): none for the gunner.
 */
const CARBINE_IN_HAND: Readonly<Record<string, readonly string[]>> = {
  mtr_crew0: [],
  mtr_crew1: ['move', 'moveFire'],
  mtr_no3: ['move', 'moveFire'],
  // GH-2955 (22 Dec 2026; `MotionTeam.atTeam`): the Spike gunner's fists are on the CLU's grips in every clip and his
  // carbine hangs on its sling; the observer's is in both fists across his chest where he stands and walks (the sculpt's
  // own hold, carried, not aimed) and hangs where he kneels with the glasses up. `at_team_refit.test.ts` holds each fist
  // to its station; this file reads the observer's carried carbine like a crewman's.
  at_fire: [],
  at_spot: ['idle', 'move', 'moveFire', 'pinned'],
};

const HELD = Object.entries(MOTION_TEAMS).flatMap(([team, spec]) =>
  spec.figures
    .filter((f) => f.weapon && !((spec.mortar || spec.atTeam) && CARBINE_IN_HAND[f.prefix]?.length === 0))
    .map((f) => ({ team, prefix: f.prefix, kind: f.weapon!, kneels: !!f.kneels, observes: !!f.observes, only: spec.mortar || spec.atTeam ? CARBINE_IN_HAND[f.prefix] : undefined }))
);

describe('the hold can fail on a fused (Meshy) hand', () => {
  // The fused-hand reading (the hand bone's own vertices, measureHold) must still see a hand off the gun: the shipped
  // inf_squad with f1's weapon bone carried 0.4 m along x in fire reads past HAND_GAP_MAX_M. A constructed input (0.25 m until GH-3112 put the magazine on the
  // rifle: at that it stands 84 mm from the hand the rifle has left).
  it('f1 fire with the weapon bone moved 0.4 m reads the worse hand past the limit, and the shipped bytes do not', () => {
    const file = `${MESHES}inf_squad.glb`;
    expect(measureHold(file, 'fire', 'f1').handGapM).toBeLessThan(HAND_GAP_MAX_M);
    expect(measureHold(withWeaponMoved(file, 'fire', 'f1_weapon', 0.4), 'fire', 'f1').handGapM).toBeGreaterThan(HAND_GAP_MAX_M);
  }, 60_000);
  it('every open eye defect names a held figure and clip this file reads', () => {
    for (const k of Object.keys(EYE_OPEN_DEFECT)) {
      const [team, prefix] = k.split(' ');
      expect(HELD.some((h) => h.team === team && h.prefix === prefix), k).toBe(true);
      expect(EYE_OPEN_DEFECT[k].length, 'a reason, not a name').toBeGreaterThan(20);
    }
  });
});

describe('the hold: hands on the weapon, eye over the bore', () => {
  it('reads every held figure the motion pass places', () => {
    // Rule 1 of mesh_gait.test.ts: the population first. 3 + 3 + 2 + 1 + 2 +
    // 1 + 1 + 1 + 1 + 1: inf, sarim, militia, yahalom, rpg (rifle and RPG),
    // demo, mortar No.3, MANPAD, and since spike-walk (6 Oct) the Spike and
    // the Zikit's rifleman; GH-707 P2 (22 Oct): + 2, the medics' carbines;
    // GH-709 phase 3 (22 Oct) the Chomet grenadier squad, 3: two launchers and a
    // carbine, all `rifle`-kind holds; and GH-709 Phase 7 the Zaron team's leader.
    // GH-826 unit 1 (13 Nov 2026): + 1, demo_a, the Combat Engineer who used to hold nothing.
    // GH-826 unit "Yahalom" (17 Nov 2026): + 1, yah_a, the detector bearer who used to hold a pole.
    // The Mortar + Spike uplift (20 Nov 2026): + 1, the assistant gunner, whose carbine is in his hands on the walk (the
    // bearer, the old No.3, was here already; the gunner carries the tube, CARBINE_IN_HAND).
    // GH-2955 (22 Dec 2026): the Spike gunner leaves (his fists are on the CLU, his carbine slung) and the observer, who
    // used to hold glasses and a slung carbine's grip, arrives with his carbine in both fists: 25 still.
    // GH-3164 (24 Dec 2026): + 2, the Recon spotter and radio man, who used to hold nothing.
    expect(HELD).toHaveLength(27);
  });

  for (const h of HELD) {
    // A tube keeps the importer's own carry in idle/move (apply-hold.ts), so
    // only its aimed clips are the hold's.
    // ...and a man at an optic (`FigureSpec.observes`, the Recon spotter) aims on the move only: kneeling, and in `fire`,
    // which is that kneel, he looks through his scope with the carbine at the low ready.
    const aimed = h.only ? [] : h.observes ? ['moveFire'] : ['fire', 'moveFire', ...(h.kneels ? ['kneel'] : [])];
    // ...except the Spike, whose carry is the hold's too (apply-hold.ts). A mortar crewman: his carbine at low ready on the walk.
    const ready = h.only ?? (h.kind === 'rifle' || h.kind === 'spike' ? ['idle', 'move', ...(h.observes ? ['fire', 'kneel'] : [])] : []);
    const eyeClips = h.kind === 'manpad' ? [] : aimed; // a MANPAD aims 35 deg up: no cheek weld
    for (const clip of [...ready, ...aimed]) {
      // One measurement per clip, both gates read from it.
      it(`${h.team} ${h.prefix} ${clip}: both hands on the weapon${eyeClips.includes(clip) ? ', the eye on the bore' : ''}`, () => {
        const r = measureHold(`${MESHES}${h.team}.glb`, clip, h.prefix);
        expect(r.instants, 'instants with the weapon drawn').toBeGreaterThan(0);
        expect(r.handGapM, 'worse hand to the weapon').toBeLessThan(HAND_GAP_MAX_M);
        if (!eyeClips.includes(clip)) return;
        const band = h.kind === 'spike' ? EYE_AT_SPIKE : EYE_ABOVE_BORE;
        if (`${h.team} ${h.prefix} ${clip}` in EYE_OPEN_DEFECT) {
          expect(r.eyeAboveBoreMin, `still under the band (else delete its EYE_OPEN_DEFECT entry)`).toBeLessThanOrEqual(band[0]);
          expect(r.eyeAboveBoreMax, 'eye above bore, highest').toBeLessThan(band[1]);
          return;
        }
        expect(r.eyeAboveBoreMin, 'eye above bore, lowest').toBeGreaterThan(band[0]);
        expect(r.eyeAboveBoreMax, 'eye above bore, highest').toBeLessThan(band[1]);
      }, 60_000);
    }
  }
});
