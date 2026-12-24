/**
 * GH-3083: the rifle tip of every figure of a team GLB, in its weapon bone's local frame (metres), measured from the file.
 *
 * Per `*_weapon` joint: of the vertices whose strongest skin weight (at least 0.5) is that joint, the rest-pose vertex furthest
 * forward (+X in the GLB's frame, which every figure faces at rest), carried through the joint's inverse bind matrix. Where a joint
 * owns several primitives (a rifle and its hand parts) the one with the most vertices is the rifle. This is the table
 * `packages/render/src/three/units/foot-muzzle.ts` keeps, and `foot_muzzle.test.ts` re-measures it from the same bytes.
 */
import { NodeIO } from '@gltf-transform/core';

export interface WeaponTip {
  readonly verts: number;
  readonly tip: [number, number, number];
  readonly butt: [number, number, number];
}

export async function measureWeaponTips(file: string): Promise<Record<string, WeaponTip>> {
  const doc = await new NodeIO().read(file);
  const best: Record<string, WeaponTip> = {};
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    const skin = node.getSkin();
    if (!mesh || !skin) continue;
    const joints = skin.listJoints();
    const ibm = skin.getInverseBindMatrices()?.getArray();
    if (!ibm) continue;
    const names = joints.map((j) => j.getName());
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const ji = prim.getAttribute('JOINTS_0');
      const wi = prim.getAttribute('WEIGHTS_0');
      if (!pos || !ji || !wi) continue;
      names.forEach((name, wIdx) => {
        if (!/_weapon$/.test(name)) return;
        const pts: number[][] = [];
        const p = [0, 0, 0];
        const jj = [0, 0, 0, 0];
        const ww = [0, 0, 0, 0];
        for (let i = 0; i < pos.getCount(); i++) {
          pos.getElement(i, p);
          ji.getElement(i, jj);
          wi.getElement(i, ww);
          let k = 0;
          for (let c = 1; c < 4; c++) if (ww[c] > ww[k]) k = c;
          if (jj[k] !== wIdx || ww[k] < 0.5) continue;
          pts.push([...p]);
        }
        if (pts.length === 0) return;
        const m = ibm.slice(wIdx * 16, wIdx * 16 + 16); // column-major
        const local = (q: number[]): [number, number, number] => [
          m[0] * q[0] + m[4] * q[1] + m[8] * q[2] + m[12],
          m[1] * q[0] + m[5] * q[1] + m[9] * q[2] + m[13],
          m[2] * q[0] + m[6] * q[1] + m[10] * q[2] + m[14],
        ];
        let tip = pts[0];
        let butt = pts[0];
        for (const q of pts) {
          if (q[0] > tip[0]) tip = q;
          if (q[0] < butt[0]) butt = q;
        }
        if (!best[name] || best[name].verts < pts.length) best[name] = { verts: pts.length, tip: local(tip), butt: local(butt) };
      });
    }
  }
  return best;
}
