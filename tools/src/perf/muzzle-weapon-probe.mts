import { NodeIO } from '@gltf-transform/core';
const file = process.argv[2];
const best: Record<string, { verts: number; tip: number[]; butt: number[] }> = {};
const io = new NodeIO();
const doc = await io.read(file);
const root = doc.getRoot();
for (const node of root.listNodes()) {
  const mesh = node.getMesh();
  const skin = node.getSkin();
  if (!mesh || !skin) continue;
  const joints = skin.listJoints();
  const ibm = skin.getInverseBindMatrices()!.getArray()!;
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION')!;
    const ji = prim.getAttribute('JOINTS_0')!;
    const wi = prim.getAttribute('WEIGHTS_0')!;
    const names = joints.map((j) => j.getName());
    const weaponIdx = names.map((n, i) => (/_weapon$/.test(n) ? i : -1)).filter((i) => i >= 0);
    for (const wIdx of weaponIdx) {
      const pts: number[][] = [];
      const p = [0, 0, 0], jj = [0, 0, 0, 0], ww = [0, 0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, p); ji.getElement(i, jj); wi.getElement(i, ww);
        let k = 0; for (let c = 1; c < 4; c++) if (ww[c] > ww[k]) k = c;
        if (jj[k] !== wIdx || ww[k] < 0.5) continue;
        pts.push([...p]);
      }
      if (!pts.length) { console.log(names[wIdx], 'no vertices'); continue; }
      const m = ibm.slice(wIdx * 16, wIdx * 16 + 16); // column-major
      const toLocal = (q: number[]) => [m[0]*q[0]+m[4]*q[1]+m[8]*q[2]+m[12], m[1]*q[0]+m[5]*q[1]+m[9]*q[2]+m[13], m[2]*q[0]+m[6]*q[1]+m[10]*q[2]+m[14]];
      const ext = (f: (q: number[]) => number[]) => { const lo = [1e9,1e9,1e9], hi = [-1e9,-1e9,-1e9]; for (const q of pts) { const r = f(q); for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], r[a]); hi[a] = Math.max(hi[a], r[a]); } } return { lo: lo.map((v) => +v.toFixed(3)), hi: hi.map((v) => +v.toFixed(3)) }; };
      let tip = pts[0], butt = pts[0];
      for (const q of pts) { if (q[0] > tip[0]) tip = q; if (q[0] < butt[0]) butt = q; }
      const tl = toLocal(tip).map((v) => +v.toFixed(4)); const bl = toLocal(butt).map((v) => +v.toFixed(4));
      if (!best[names[wIdx]] || best[names[wIdx]].verts < pts.length) best[names[wIdx]] = { verts: pts.length, tip: tl, butt: bl };
      if (process.argv[3] !== '--json') console.log(names[wIdx], 'verts', pts.length, 'rest-pose(model) extent', JSON.stringify(ext((q) => q)), 'bone-local extent', JSON.stringify(ext(toLocal)), 'tip(model)', tip.map((v) => +v.toFixed(3)), 'tip(bone-local)', toLocal(tip).map((v) => +v.toFixed(3)), 'butt(bone-local)', toLocal(butt).map((v) => +v.toFixed(3)));
    }
  }
}

if (process.argv[3] === '--json') console.log(JSON.stringify(best));
