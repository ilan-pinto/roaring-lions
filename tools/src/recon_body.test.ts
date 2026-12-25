import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { measureMenClash, readGlb } from './mesh_gait';
import { carry, clipRange, restVertices, Rig, tracksOf } from './meshes/motion/rig';
import type { V3 } from './meshes/motion/math';

/**
 * The Recon spotter looks THROUGH the scope (GH-3164). The first build of the new body gave him a carbine he aimed over
 * it, with the tripod moved 0.95 m ahead to make room, so he stood behind a scope he could not reach. Read off the
 * file's own vertices: in `kneel` (and `fire`, which is that kneel) the eyepiece end of the scope is just ahead of his
 * face, at the height of his eyes, and his carbine stays at the low ready while the other two aim theirs.
 */
const PATH = fileURLToPath(new URL('../../art/meshes/recon_zikit.glb', import.meta.url));
/** The scope box is 0.09 m high; a leg ends at its underside. */
const SCOPE_H_M = 0.091;

/** The E5 figure: he knelt 8 cm behind the eyepiece, with the scope level with his mouth (`fixtures/README.txt`). */
const RIGID = fileURLToPath(new URL('./fixtures/recon_zikit_rigid_362b6ea84.glb', import.meta.url));

async function read(clip: string, path = PATH) {
  const doc = await new NodeIO().read(path);
  const rig = new Rig(doc);
  const verts = restVertices(rig);
  const anim = doc.getRoot().listAnimations().find((a) => a.getName() === clip);
  if (!anim) throw new Error(`no ${clip} clip`);
  const tracks = tracksOf(anim);
  const world = rig.worlds(rig.sample(tracks, clipRange(tracks)[0]));
  const posed = (pick: (joint: string, role: string) => boolean): V3[] => {
    const out = verts.filter((v) => pick(v.joint.getName(), v.role)).map((v) => carry(rig, world, v.joint, v.p));
    if (out.length === 0) throw new Error(`${clip}: no vertex picked`);
    return out;
  };
  return { posed };
}

const min = (ps: readonly V3[], k: 0 | 1 | 2): number => ps.reduce((m, p) => Math.min(m, p[k]), Infinity);
const max = (ps: readonly V3[], k: 0 | 1 | 2): number => ps.reduce((m, p) => Math.max(m, p[k]), -Infinity);

/** The scope's eyepiece end less the front of his face, m, with the two point sets it was read from. */
async function optic(clip: string, path?: string) {
  const { posed } = await read(clip, path);
  const face = posed((j, role) => j === 'zk_spot_head' && role === 'face');
  const prop = posed((j) => j === 'prop');
  const scope = prop.filter((p) => p[1] > max(prop, 1) - SCOPE_H_M);
  return { face, scope, gap: min(scope, 0) - max(face, 0) };
}

describe('the Recon spotter is at his optic (GH-3164)', () => {
  const centre = (ps: readonly V3[]): number => (min(ps, 1) + max(ps, 1)) / 2;

  // The height reading below, on a file that fails it.
  it('reads the scope under the middle of the face on the figure it replaced', async () => {
    const { face, scope } = await optic('kneel', RIGID);
    expect(centre(scope)).toBeLessThan(centre(face));
  });

  it.each(['kneel', 'fire'])('%s: the eyepiece is just ahead of his face, at eye height', async (clip) => {
    const { face, scope, gap } = await optic(clip);
    expect(gap, 'eyepiece ahead of his face, m').toBeGreaterThan(0);
    expect(gap, 'eyepiece ahead of his face, m').toBeLessThan(0.08);
    expect(centre(scope), 'scope centre over the middle of his face').toBeGreaterThan(centre(face));
    expect(centre(scope), 'scope centre under the top of his face').toBeLessThan(max(face, 1));
    const across = (min(scope, 2) + max(scope, 2)) / 2 - (min(face, 2) + max(face, 2)) / 2;
    expect(Math.abs(across), 'scope off his face line, m').toBeLessThan(0.05);
  });

  it('kneel: he holds his carbine muzzle-down while the other two aim theirs', async () => {
    const { posed } = await read('kneel');
    // The height of a carbine's front tenth less that of its back tenth.
    const drop = (p: string): number => {
      const gun = posed((j) => j === `${p}_weapon`).sort((a, b) => a[0] - b[0]);
      const n = Math.max(1, Math.floor(gun.length / 10));
      const mean = (ps: V3[]) => ps.reduce((s, v) => s + v[1], 0) / ps.length;
      return mean(gun.slice(-n)) - mean(gun.slice(0, n));
    };
    expect(drop('zk_spot'), "the spotter's carbine").toBeLessThan(-0.15);
    expect(Math.abs(drop('zk_rifle')), 'the carbine man aims').toBeLessThan(0.1);
    expect(Math.abs(drop('zk_radio')), 'the radio man aims').toBeLessThan(0.1);
  });
});

describe('the radio man falls with his whip (GH-3164)', () => {
  // The rest pass throws away scraps of the sculpt that lie loose beside a dead man. The whip is built in code, 20 faces
  // on his spine with nothing holding them to him, and was taken for one.
  it('wreck: the whip is still there, at its length', async () => {
    const { posed } = await read('wreck');
    const whip = posed((j, role) => j.startsWith('zk_radio_') && role === 'metal');
    const span = Math.hypot(...([0, 1, 2] as const).map((k) => max(whip, k) - min(whip, k)));
    expect(span, 'the whip from end to end, m').toBeGreaterThan(0.7);
  });
});

describe('the three Recon men stand clear of each other and of the tripod (GH-3164)', () => {
  const CLIPS = ['down', 'fall', 'fire', 'idle', 'kneel', 'kneelIn', 'kneelOut', 'move', 'moveFire', 'pinned', 'wreck'];
  it('reads every clip the file has', () => {
    expect(readGlb(PATH).json.animations?.map((a) => a.name).sort()).toEqual(CLIPS);
  });

  // `men_clearance.test.ts` holds every team's `pinned`; this team is held in the rest too.
  it.each(CLIPS)(
    '%s: no man inside another, or inside the tripod',
    (clip) => {
      expect(measureMenClash(PATH, clip).clashes).toEqual([]);
    },
    600_000
  );
});
