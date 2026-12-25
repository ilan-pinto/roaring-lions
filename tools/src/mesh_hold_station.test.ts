/**
 * GH-1573: each man's firing fist goes to HIS OWN sculpted grip.
 *
 * A fused (Meshy) figure's fists are sculpted closed on his own carbine, so the place a fist belongs on the gun is where
 * the sculpt put it: `weaponRest^-1 . handRest`. The importer measured that on the first man of a file only, and the hold
 * gave that one station to every man, so every later man held his gun at the first man's girth: in every clip his firing
 * fist sat a fixed distance off his own grip (yah_b 17.82 mm, demo_b 21.35 mm; and, found here, the Rifle Squad's f1 5.76
 * and f2 24.56 mm, the Mortar Team's mtr_crew0 23.67 and mtr_no3 6.35 mm). The first man read, and must read, 0.0.
 *
 * Two checks, both on the shipped `art/meshes/` bytes:
 *   1. the hold's station (`describeHands`), per man: where the hold will put each fist is that man's own sculpted place.
 *      Red on the code before this fix with the numbers above (watched: reverting `stationsFor` to the shared row).
 *   2. the shipped clips, per man and per clip: how far the firing fist is from its sculpted place. Today's files were
 *      held with the shared station and cannot be rebuilt in a cloud session (their pre-motion bytes are the Blender
 *      importer's output, `rl_motion.base` "working tree"), so the men still off are PENDING_REBUILD rows, each pinned to
 *      the reading it has today. When a rebuild brings a man to 0, his row fails and must be deleted (a demotion
 *      assertion, as the gait gate's exemptions); when he moves anywhere else, it fails too.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describeHands, rlHands, stationsFor, weaponFrameOf } from './meshes/motion/hands';
import { compose, invert, type Xf } from './meshes/motion/math';
import { keyTimes, Rig, tracksOf } from './meshes/motion/rig';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** On its station: translation within this (metres), rotation within this (degrees). */
const AT_MM = 0.05;
const AT_DEG = 0.01;

const mm = (d: Xf): number => Math.hypot(d.t[0], d.t[1], d.t[2]) * 1000;
const degOf = (d: Xf): number => (2 * Math.acos(Math.min(1, Math.abs(d.r[3]))) * 180) / Math.PI;

/** Every shipped file whose hands are fused Meshy fists, read from the bytes, not from a list. */
function fusedTeams(): string[] {
  return readdirSync(MESHES)
    .filter((f) => f.endsWith('.glb'))
    .filter((f) => {
      const b = readFileSync(MESHES + f);
      const js = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { scenes?: { extras?: { rl_hands?: { source?: string } } }[] };
      return js.scenes?.[0]?.extras?.rl_hands?.source === 'meshy';
    })
    .map((f) => f.slice(0, -4))
    .sort();
}

async function rigOf(id: string): Promise<Rig> {
  return new Rig(await io.read(`${MESHES}${id}.glb`));
}

/**
 * When a man lets go of his rifle as he dies, by `clip/figure`, as the rest pass writes it on the scene (GH-2961). That the
 * bytes do let go then, and not before, is `mesh_death_rest.test.ts`'s to hold; here the fist answers up to that moment.
 */
function letsGoAt(rig: Rig): Readonly<Record<string, number>> {
  const rest = rig.doc.getRoot().listScenes()[0].getExtras().rl_rest as { letGoS?: Record<string, number> } | undefined;
  return rest?.letGoS ?? {};
}

/** The teams whose every living clip keeps the carbine in the firing fist (the Mortar Team's crew clips hold the mortar). */
const CARBINE_TEAMS = ['demo_squad', 'inf_squad', 'yahalom_squad'];

/**
 * The men today's bytes still hold off their grip, with the worst firing-fist offset over their clips (mm). Each row is
 * deleted by the rebuild that brings that man to 0 (the Mac: the importer, then hands, motion, gait, elbow, kit, encode).
 */
const PENDING_REBUILD: Record<string, number> = {
  'yahalom_squad yah_b': 17.82,
  'inf_squad f1': 5.76,
  'inf_squad f2': 24.56,
};

describe('GH-1573: a hold station per man', () => {
  it('the fused teams are found in the bytes (the checks below are not vacuous)', () => {
    expect(fusedTeams()).toEqual(expect.arrayContaining(['demo_squad', 'inf_squad', 'mortar_team', 'yahalom_squad']));
  });

  it("the hold puts every man's fists on his own sculpted grip and support (0 mm, 0 degrees), the first man included", async () => {
    const off: string[] = [];
    let men = 0;
    for (const id of fusedTeams()) {
      const rig = await rigOf(id);
      for (const p of Object.keys(rlHands(rig)!.weapons)) {
        const h = describeHands(rig, p, 'L');
        expect(h, `${id} ${p}`).toBeDefined();
        for (const [name, st] of [['fire', h!.fire], ['support', h!.support]] as const) {
          men++;
          const d = compose(invert(rig.restWorld.get(st.hand)!), st.rest);
          if (mm(d) > AT_MM || degOf(d) > AT_DEG) off.push(`${id} ${p} ${name}: ${mm(d).toFixed(2)} mm, ${degOf(d).toFixed(2)} deg`);
        }
      }
    }
    expect(men).toBeGreaterThanOrEqual(2 * 10); // 2 + 2 + 3 + 3 men, two hands each
    expect(off).toEqual([]);
  }, 120_000);

  it("the first man keeps the stored row itself, so his hold, and his bytes, do not move", async () => {
    let sawOwn = 0;
    for (const id of fusedTeams()) {
      const rig = await rigOf(id);
      const rh = rlHands(rig)!;
      const first = Object.keys(rh.weapons)[0];
      const wf = weaponFrameOf(rig, first)!;
      const own = rh.figure_stations?.[first];
      if (!own) expect(stationsFor(rig, rh, first, wf, 'L'), `${id} ${first}`).toBe(rh.stations);
      else {
        // a file imported since the fix carries the first man's own row too (at_team, GH-2955: the first such file), and
        // `stationsFor` reads it first: it is the stored row in VALUE, so his hold does not move either
        sawOwn++;
        expect(stationsFor(rig, rh, first, wf, 'L'), `${id} ${first}: his own row is the stored row`).toEqual(rh.stations);
        // falsified here: his own row moved 10 mm is no longer the stored row
        const moved = { ...rh, figure_stations: { ...rh.figure_stations, [first]: { ...own, grip: { ...own.grip, t: [own.grip.t[0] + 0.01, own.grip.t[1], own.grip.t[2]] as [number, number, number] } } } };
        expect(stationsFor(rig, moved, first, wf, 'L').grip.t[0]).not.toBe(rh.stations.grip.t[0]);
        expect(stationsFor(rig, moved, first, wf, 'L')).not.toEqual(rh.stations);
      }
      // (GH-3164's Recon Team stores a row per man too; the other men's rows differ in VALUE)
      for (const p of Object.keys(rh.weapons).slice(1)) expect(stationsFor(rig, rh, p, weaponFrameOf(rig, p)!, 'L'), `${id} ${p}`).not.toEqual(rh.stations);
    }
    expect(sawOwn, 'files whose first man carries his own row (at_team)').toBeGreaterThanOrEqual(1);
  }, 120_000);

  it("a man's own row is read by bone side, and agrees with his derivation, on either shoot side", async () => {
    let men = 0;
    for (const id of fusedTeams()) {
      const rig = await rigOf(id);
      const rh = rlHands(rig)!;
      for (const p of Object.keys(rh.weapons).slice(1)) {
        const wf = weaponFrameOf(rig, p)!;
        // Today's derivation, written back as the importer writes a row: grip on hand_L, support on hand_R.
        const d = stationsFor(rig, rh, p, wf, 'L');
        const written = { ...rh, figure_stations: { [p]: { grip: { ...d.grip, bone_side: 'L' as const }, support: { ...d.support, bone_side: 'R' as const } } } };
        for (const side of ['L', 'R'] as const) {
          const a = stationsFor(rig, written, p, wf, side), b = stationsFor(rig, rh, p, wf, side);
          expect([a.grip.t, a.support.t], `${id} ${p} ${side}`).toEqual([b.grip.t, b.support.t]);
          const h = describeHands(rig, p, side)!;
          for (const st of [h.fire, h.support]) {
            const off = compose(invert(rig.restWorld.get(st.hand)!), st.rest);
            expect(mm(off), `${id} ${p} ${side} ${st.side}`).toBeLessThanOrEqual(AT_MM);
          }
          men++;
        }
      }
    }
    expect(men).toBeGreaterThanOrEqual(2 * 6);
  }, 120_000);

  it("the shipped clips: each man's firing fist from his own sculpted grip, per clip (pending rows pinned to today)", async () => {
    const lines: string[] = [];
    const seen = new Set<string>();
    for (const id of CARBINE_TEAMS) {
      const rig = await rigOf(id);
      const anims = rig.doc.getRoot().listAnimations();
      const letGoS = letsGoAt(rig);
      expect(anims.length, id).toBeGreaterThan(8);
      for (const p of Object.keys(rlHands(rig)!.weapons)) {
        const W = rig.node(`${p}_weapon`), H = rig.node(`${p}_hand_L`);
        const sculpted = compose(invert(rig.restWorld.get(W)!), rig.restWorld.get(H)!);
        let worst = 0, keys = 0;
        for (const anim of anims) {
          const tr = tracksOf(anim);
          const name = anim.getName();
          // A corpse is the last frame of its fall: once he has let go in `fall`, the rifle in `wreck` lies on the ground.
          const letGo = letGoS[`${name.replace(/^wreck/, 'fall')}/${p}`];
          if (letGo !== undefined && name.startsWith('wreck')) continue;
          for (const t of keyTimes(tr, `${p}_hand_L`)) {
            if (letGo !== undefined && t > letGo) continue;
            const w = rig.worlds(rig.sample(tr, t));
            worst = Math.max(worst, mm(compose(invert(compose(w(W), sculpted)), w(H))));
            keys++;
          }
        }
        expect(keys, `${id} ${p}`).toBeGreaterThan(100);
        const row = `${id} ${p}`;
        seen.add(row);
        const pinned = PENDING_REBUILD[row];
        if (pinned === undefined) {
          if (worst > AT_MM) lines.push(`${row}: firing fist ${worst.toFixed(2)} mm off its grip`);
        } else if (worst <= AT_MM) {
          lines.push(`${row}: on its grip now (${worst.toFixed(2)} mm): delete its PENDING_REBUILD row`);
        } else if (Math.abs(worst - pinned) > 0.1) {
          lines.push(`${row}: ${worst.toFixed(2)} mm, pinned ${pinned} mm: the bytes moved without the rebuild that fixes them`);
        }
      }
    }
    for (const row of Object.keys(PENDING_REBUILD)) if (!seen.has(row)) lines.push(`${row}: pending row for a man not measured`);
    expect(lines).toEqual([]);
  }, 180_000);
});
