/**
 * How high a dying man's boots go (GH-3115), on the shipped bytes. The Mortar Team and the Grenadiers share one bought backward
 * fall: for half a second every man lay on his back with both legs straight up, 0.8 to 1.1 m, and the three were nearly in step.
 *
 * Read at the ankle joints, from the moment his hips come down past `DOWN_AT` of their standing height, against the height his own
 * knees stand at in the clip's first frame. Nothing here comes from the pass: the men and every limit are literals.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { REST_IO } from './meshes/death-rest-pass';
import { PosedMesh } from './meshes/motion/posed-mesh';
import { clipRange, Rig, tracksOf } from './meshes/motion/rig';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

/** He is on his way down once his hips are below this share of their height standing. */
const DOWN_AT = 0.8;

/**
 * Over his standing knee (m): `both` boots at the same moment, and the higher `one`. 0 is the rule. The other numbers are what the falls the
 * lead has approved read, held there: a man who pitches onto his face kicks one boot up behind him as he lands, and the Sarim man who
 * sits down backward lifts both a hand's breadth past his knees. None may grow.
 */
interface Fall {
  readonly clip: string;
  readonly both: number;
  readonly one: number;
  /** He starts seated or kneeling: how high his hips and knees stand is read from this clip. */
  readonly standsIn?: string;
  /** He goes down on his back and his boots never leave the ground: the lowest point of each, m. The last step he takes lifts one 48 mm. */
  readonly bootsDownM?: number;
}
const FALLS: Readonly<Record<string, { readonly men: readonly string[]; readonly falls: readonly Fall[]; readonly apart?: readonly (readonly [man: string, afterFirstS: number])[] }>> = {
  'mortar_team.glb': {
    men: ['mtr_crew0', 'mtr_crew1', 'mtr_no3'],
    falls: [{ clip: 'fall', both: 0, one: 0, bootsDownM: 0.06 }],
    apart: [['mtr_crew1', 0], ['mtr_crew0', 0.15], ['mtr_no3', 0.35]],
  },
  'inf_grenadier.glb': {
    men: ['gre0', 'gre1', 'gre2'],
    falls: [{ clip: 'fall', both: 0, one: 0, bootsDownM: 0.06 }],
    apart: [['gre0', 0], ['gre1', 0.15], ['gre2', 0.35]],
  },
  'sarim_rifles.glb': { men: ['sar0', 'sar1', 'sar2'], falls: [{ clip: 'fall', both: 0.045, one: 0.12 }, { clip: 'fallAlt', both: 0, one: 0.11 }] },
  'inf_squad.glb': { men: ['f0', 'f1', 'f2'], falls: [{ clip: 'fall', both: 0, one: 0.165 }] },
  'yahalom_squad.glb': { men: ['yah_a', 'yah_b'], falls: [{ clip: 'fall', both: 0, one: 0.195 }] },
  'demo_squad.glb': { men: ['demo_a', 'demo_b'], falls: [{ clip: 'fall', both: 0, one: 0.21 }] },
  'at_team.glb': { men: ['at_fire', 'at_spot'], falls: [{ clip: 'fall', both: 0, one: 0, standsIn: 'idle' }, { clip: 'fallAlt', both: 0, one: 0.225 }] },
  // GH-3164: the Rifle Squad's body and a captured fall; one boot kicks up 0.133 to 0.146 m, under the Rifle Squad's approved 0.165.
  'recon_zikit.glb': { men: ['zk_spot', 'zk_rifle', 'zk_radio'], falls: [{ clip: 'fall', both: 0, one: 0.15 }] },
};
/** GH-1572's own bytes (ca9e9c1b6), which this slice may not change: how the men lie, and the fall's first 0.3 s, where the ragdoll takes over.
 *  The Mortar Team's `wreck` is of GH-3112, which took the magazines off the men: two of them lie 3 degrees further over. The start is as it was. */
const AS_IT_WAS: Readonly<Record<string, { readonly wreck: string; readonly start: string }>> = {
  'mortar_team.glb': { wreck: '827f3a4658452d54', start: 'e11344bdbc13183b' },
  'inf_grenadier.glb': { wreck: '45509be39cf03bf8', start: 'f8053e4470baa627' },
};
const KEPT_S = 0.3;
/** The keys of a clip up to `until`, every track by name, as a digest of their bytes. */
function digest(rig: Rig, clip: string, until: number, only = ''): string {
  const hash = createHash('sha256');
  const tracks = [...tracksOf(rig.doc.getRoot().listAnimations().find((a) => a.getName() === clip)!)].sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [name, tr] of tracks.filter(([track]) => track.startsWith(only))) {
    const n = tr.times.filter((t) => t <= until + 1e-5).length;
    const k = tr.path === 'rotation' ? 4 : 3;
    hash.update(`${name} ${tr.interpolation} ${n} `);
    for (const a of [tr.times.slice(0, n), tr.values.slice(0, n * k)]) hash.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  }
  return hash.digest('hex').slice(0, 16);
}
/** The Anti-Tank Team as GH-2955 left it (b9fa4e761): where they are 0.29 s into each fall, m, and every key of the man killed in the launcher's seat, from
 *  the first to the last and lying. */
const AT_TEAM_START: Readonly<Record<string, Readonly<Record<string, readonly [number, number, number]>>>> = {
  'fall/at_fire': { pelvis: [0.201, 0.1084, 0.2613], head: [-0.0029, 0.7092, 0.2633], hand_L: [0.1329, 0.457, 0.2829], foot_R: [0.8462, 0.093, 0.1285], weapon: [0.2132, 0.6653, 0.3517] },
  'fall/at_spot': { pelvis: [-0.3613, 0.3658, -0.5027], head: [-0.2275, 0.9301, -0.6761], hand_L: [-0.2079, 0.6665, -0.5383], foot_R: [-0.0591, 0.0834, -0.5318], weapon: [-0.2201, 0.6167, -0.3328] },
  'fallAlt/at_fire': { pelvis: [0.1913, 0.8027, 0.3192], head: [-0.091, 1.3625, 0.3434], hand_L: [-0.068, 1.0489, 0.8479], foot_R: [0.1253, 0.1644, 0.0044], weapon: [-0.4069, 1.2332, 0.7982] },
  'fallAlt/at_spot': { pelvis: [-0.3657, 0.7895, -0.32], head: [-0.6567, 1.3301, -0.307], hand_L: [-0.6524, 1.0342, 0.3565], foot_R: [-0.4254, 0.1618, -0.6602], weapon: [-0.7974, 1.2956, 0.2551] },
};
const AT_TEAM_GUNNER = { fall: '440b01642dd3e323', wreck: '48e00ad9dd60e9fb' };
/** How near the men's starts come to the seconds in `apart`. */
const APART_WITHIN_S = 0.03;

/** Lying, he is still: from this long after he goes down (s), his knee's step from one instant to the next (1/96 s) changes by no more than this (m).
 *  A knee that snapped from one side of the leg to the other read 31 mm (it reads 1.6); at 96 instants a second no other check here saw it. */
const LIES_AFTER_S = 0.7;
const KNEE_JUMP_M = 0.004;

/** The names of a GLB's clips, from its JSON chunk alone. */
function clipsOf(bytes: Buffer): string[] {
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')) as { animations?: { name?: string }[] };
  return (json.animations ?? []).map((a) => a.name ?? '');
}

describe('how high a dying man\'s boots go (GH-3115)', () => {
  it('every model with a fall is read here, and every fall of it', () => {
    const found = readdirSync(MESHES).filter((f) => f.endsWith('.glb')).flatMap((f) => {
      const falls = clipsOf(readFileSync(`${MESHES}${f}`)).filter((c) => c.startsWith('fall'));
      return falls.length > 0 ? [`${f}: ${falls.sort().join(', ')}`] : [];
    });
    expect(found.sort()).toEqual(Object.entries(FALLS).map(([f, t]) => `${f}: ${t.falls.map((x) => x.clip).sort().join(', ')}`).sort());
  });

  for (const [file, team] of Object.entries(FALLS)) {
    describe(file, () => {
      let rig: Rig;
      let mesh: PosedMesh;
      beforeAll(async () => {
        rig = new Rig(await REST_IO().read(`${MESHES}${file}`));
        mesh = new PosedMesh(rig, team.men);
      });
      it.runIf(file === 'at_team.glb')('both falls start as they did, and the gunner killed at the launcher falls and lies as he did (GH-3116)', () => {
        for (const [key, joints] of Object.entries(AT_TEAM_START)) {
          const [clip, man] = key.split('/');
          const w = rig.worlds(rig.sample(tracksOf(rig.doc.getRoot().listAnimations().find((a) => a.getName() === clip)!), 0.29));
          for (const [joint, was] of Object.entries(joints)) expect.soft(Math.hypot(...w(`${man}_${joint}`).t.map((x, i) => x - was[i])), `${key}_${joint}: moved, m`).toBeLessThan(0.0005);
        }
        expect({ fall: digest(rig, 'fall', Infinity, 'at_fire_'), wreck: digest(rig, 'wreck', Infinity, 'at_fire_') }).toEqual(AT_TEAM_GUNNER);
      });
      it.runIf(file in AS_IT_WAS)('he lies to the byte as he lay before, and the first 0.3 s of his fall are as they were', () => {
        expect.soft(digest(rig, 'wreck', Infinity), 'wreck').toBe(AS_IT_WAS[file].wreck);
        expect.soft(digest(rig, 'fall', KEPT_S), 'the start of the fall').toBe(AS_IT_WAS[file].start);
      });
      for (const { clip, both, one, bootsDownM, standsIn } of team.falls) {
        const read = (): { times: number[]; stands: ReturnType<Rig['sample']>; poses: ReturnType<Rig['sample']>[]; downAt: Map<string, number> } => {
          const tr = tracksOf(rig.doc.getRoot().listAnimations().find((a) => a.getName() === clip)!);
          const [t0, t1] = clipRange(tr);
          const n = Math.round((t1 - t0) * 96);
          const times = Array.from({ length: n + 1 }, (_, i) => t0 + ((t1 - t0) * i) / n);
          const poses = times.map((t) => rig.sample(tr, t));
          const stands = standsIn ? rig.sample(tracksOf(rig.doc.getRoot().listAnimations().find((a) => a.getName() === standsIn)!), 0) : poses[0];
          const hips = (man: string, pose: ReturnType<Rig['sample']>): number => rig.worldOf(rig.node(`${man}_pelvis`), pose).t[1];
          return { times, stands, poses, downAt: new Map(team.men.map((man) => [man, poses.findIndex((pose) => hips(man, pose) < DOWN_AT * hips(man, stands))])) };
        };

        it(`${clip}: once he goes down no boot of his is higher than his knee stood, but for the falls named above`, () => {
          const { times, stands, poses, downAt } = read();
          for (const man of team.men) {
            const y = (joint: string, i: number): number => rig.worldOf(rig.node(`${man}_${joint}`), poses[i]).t[1];
            const knee = Math.min(...['L', 'R'].map((x) => rig.worldOf(rig.node(`${man}_shin_${x}`), stands).t[1]));
            expect(knee, `${man}: his knee as he stands, m`).toBeGreaterThan(0.4);
            const from = downAt.get(man)!;
            expect(from, `${man}: never goes down`).toBeGreaterThan(standsIn ? -1 : 0);
            expect(times.length - from, `${man}: instants read`).toBeGreaterThan(90);
            const ankles = times.slice(from).map((_, k) => [y('foot_L', from + k), y('foot_R', from + k)]);
            expect.soft(Math.max(...ankles.map((a) => Math.min(...a))) - knee, `${man}: both ankles at once over his knee, m`).toBeLessThanOrEqual(both);
            expect.soft(Math.max(...ankles.map((a) => Math.max(...a))) - knee, `${man}: the higher ankle over his knee, m`).toBeLessThanOrEqual(one);
          }
        });

        it.runIf(bootsDownM !== undefined)(`${clip}: his boots stay on the ground from then on`, () => {
          const { times, poses, downAt } = read();
          for (const man of team.men) {
            for (const side of ['L', 'R']) {
              const boot = mesh.pieces.filter((p) => p.man === man && !p.weapon).flatMap((p) => Array.from(p.verts).filter((v) => mesh.dominant[v].getName() === `${man}_foot_${side}`));
              expect(boot.length, `${man}: vertices of his ${side} boot`).toBeGreaterThan(50);
              const low = times.slice(downAt.get(man)!).map((_, k) => { const pos = mesh.positions(poses[downAt.get(man)! + k]); return Math.min(...boot.map((v) => pos[v * 3 + 1])); });
              expect.soft(Math.max(...low), `${man}: the most his ${side} boot leaves the ground, m`).toBeLessThan(bootsDownM!);
            }
          }
        });

        it.runIf(bootsDownM !== undefined)(`${clip}: no knee of his jumps once he lies`, () => {
          const { times, poses, downAt } = read();
          for (const man of team.men) {
            for (const side of ['L', 'R']) {
              const from = downAt.get(man)! + Math.round(LIES_AFTER_S * 96);
              const knee = poses.slice(from).map((p) => rig.worldOf(rig.node(`${man}_shin_${side}`), p).t);
              expect(knee.length, `${man}: instants read`).toBeGreaterThan(60);
              const steps = knee.slice(1).map((k, i) => Math.hypot(k[0] - knee[i][0], k[1] - knee[i][1], k[2] - knee[i][2]));
              const jumps = steps.slice(1).map((s, i) => Math.abs(s - steps[i]));
              const worst = Math.max(...jumps);
              expect.soft(worst, `${man}: his ${side} knee jumps at ${times[from + jumps.indexOf(worst) + 2].toFixed(2)} s, m`).toBeLessThan(KNEE_JUMP_M);
            }
          }
        });

        it.runIf(team.apart !== undefined)(`${clip}: the men go down one after another`, () => {
          const { times, downAt } = read();
          const first = Math.min(...downAt.values());
          for (const [man, after] of team.apart!) {
            const gap = times[downAt.get(man)!] - times[first];
            expect.soft(Math.abs(gap - after), `${man}: goes down ${gap.toFixed(2)} s after the first, wanted ${after}`).toBeLessThan(APART_WITHIN_S);
          }
        });
      }
    });
  }
});
