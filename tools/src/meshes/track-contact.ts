// GH-3089: where a vehicle GLB's tyres or tracks meet the ground, measured on the file itself.
//
// The track-mark table (`packages/render/src/three/vehicle-tracks.ts`) says how far apart a vehicle's two ruts are
// and how wide each is. This reads both off the model the game draws, so a row can be checked against it:
//
//   - the CONTACT BAND is every vertex of the live `rubber` meshes (tyres and track loops, by `extras.rl_role`) within
//     a band (`CONTACT_BAND_M`, or the caller's) of the lowest one;
//   - a wheeled vehicle is read wheel by wheel (the wheels are the ones `rl_running_gear` lists): each wheel's band
//     spans `|z|` from its inner to its outer edge, which gives that tyre's width and its centre line;
//   - a tracked vehicle is read side by side, the same way.
//
// One GLB unit is one metre, +X is forward and Z is across (the vehicle contract), so `|z|` is the distance from the
// centre line. Reads the undecoded `art/meshes/` file: the `assets/` mirror is Draco-compressed.
import { readFileSync } from 'node:fs';

/**
 * How far above the lowest rubber vertex still counts as touching the ground, metres.
 *
 * 10 cm, and not less, because of the Kipod: its six tyres are one section (0.545 m), but the outer shoulder's lowest
 * ring of vertices sits 7.8 cm up on three wheels and 8.6 to 8.8 cm up on the other three. At 8 cm the reader saw
 * half the tyres whole and half without their shoulder, and reported the mean of the two (0.446 m, "no two alike"):
 * a threshold artefact, found in review. From 9 to 15 cm the Kipod reads 0.543 to 0.547 m. A row is also checked
 * one centimetre either side of this (`vehicle_track_rows.test.ts`), so a reading on such a cliff is red.
 */
export const CONTACT_BAND_M = 0.1;

export interface TrackContact {
  readonly kind: 'wheeled' | 'tracked';
  /** Centre line of the contact patches to the vehicle's centre line, metres (the mean over wheels, or over the two tracks). */
  readonly halfGaugeM: number;
  /** Width of one tyre's or one track's contact patch, metres (the same mean). */
  readonly widthM: number;
  /** The narrowest and widest single patch, metres: a Meshy hull's tyres are not all one width. */
  readonly widthMinM: number;
  readonly widthMaxM: number;
  /** How many wheels (or tracks) were read. */
  readonly patches: number;
}

interface Gltf {
  scenes?: { nodes?: number[]; extras?: { rl_running_gear?: { wheels?: { side: string; centre: number[]; radius: number }[]; tracks?: { side: string }[] | null } } }[];
  nodes: { name?: string; mesh?: number; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[]; extras?: { rl_role?: string; rl_wreck?: boolean; rl_kit?: unknown } }[];
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; sparse?: unknown }[];
  bufferViews: { buffer?: number; byteOffset?: number; byteStride?: number }[];
}

const FLOAT = 5126;

export function measureTrackContact(file: string, bandM: number = CONTACT_BAND_M): TrackContact {
  const buf = readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as Gltf;
  const bin = buf.subarray(20 + jsonLen + 8);
  const gear = gltf.scenes?.[0]?.extras?.rl_running_gear;
  if (gear === undefined) throw new Error(`${file}: no rl_running_gear (run pnpm running-gear:meshes)`);

  const pts: [number, number, number][] = [];
  const roots = new Set(gltf.scenes?.[0]?.nodes ?? []);
  for (const [index, node] of gltf.nodes.entries()) {
    if (node.mesh === undefined || node.extras?.rl_role !== 'rubber' || node.extras.rl_wreck === true || node.extras.rl_kit !== undefined) continue;
    // The live running gear is a scene root with no transform of its own, so its vertices are already in the vehicle's
    // frame. A file where that is not so is one this reader would misread silently, so it refuses it.
    if (node.translation !== undefined || node.rotation !== undefined || node.scale !== undefined || node.matrix !== undefined) {
      throw new Error(`${file}: rubber node ${node.name ?? '?'} carries a transform`);
    }
    if (!roots.has(index)) throw new Error(`${file}: rubber node ${node.name ?? '?'} is not a scene root (a parent could move it)`);
    for (const prim of gltf.meshes[node.mesh].primitives) {
      const acc = gltf.accessors[prim.attributes.POSITION];
      if (acc.componentType !== FLOAT || acc.type !== 'VEC3') throw new Error(`${file}: POSITION is not float VEC3 (a Draco file? read art/meshes/, not assets/)`);
      if (acc.bufferView === undefined || acc.sparse !== undefined) throw new Error(`${file}: POSITION is sparse or has no buffer view`);
      const view = gltf.bufferViews[acc.bufferView];
      if ((view.buffer ?? 0) !== 0) throw new Error(`${file}: POSITION is not in the GLB's own binary chunk`);
      const stride = view.byteStride ?? 12;
      const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
      for (let i = 0; i < acc.count; i++) {
        const o = start + i * stride;
        pts.push([bin.readFloatLE(o), bin.readFloatLE(o + 4), bin.readFloatLE(o + 8)]);
      }
    }
  }
  if (pts.length === 0) throw new Error(`${file}: no live rubber mesh`);
  let floor = Infinity;
  for (const p of pts) floor = Math.min(floor, p[1]);
  const band = pts.filter((p) => p[1] - floor < bandM);

  const patches: { inner: number; outer: number }[] = [];
  const span = (group: [number, number, number][], what: string): void => {
    if (group.length < 4) throw new Error(`${file}: ${what} has ${group.length} contact vertices`);
    let inner = Infinity;
    let outer = 0;
    for (const p of group) {
      inner = Math.min(inner, Math.abs(p[2]));
      outer = Math.max(outer, Math.abs(p[2]));
    }
    patches.push({ inner, outer });
  };
  const tracked = (gear.tracks ?? []).length > 0;
  if (tracked) {
    for (const side of [1, -1]) span(band.filter((p) => Math.sign(p[2]) === side), `the track on side ${side}`);
  } else {
    const wheels = gear.wheels ?? [];
    if (wheels.length === 0) throw new Error(`${file}: rl_running_gear lists neither wheels nor tracks`);
    for (const w of wheels) {
      const side = Math.sign(w.centre[2]);
      span(band.filter((p) => Math.sign(p[2]) === side && Math.abs(p[0] - w.centre[0]) < 0.6 * w.radius), `wheel ${w.side} at x ${w.centre[0]}`);
    }
  }
  const widths = patches.map((p) => p.outer - p.inner);
  const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / a.length;
  return {
    kind: tracked ? 'tracked' : 'wheeled',
    halfGaugeM: mean(patches.map((p) => (p.inner + p.outer) / 2)),
    widthM: mean(widths),
    widthMinM: Math.min(...widths),
    widthMaxM: Math.max(...widths),
    patches: patches.length,
  };
}
