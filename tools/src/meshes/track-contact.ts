// GH-3089: where a vehicle GLB's tyres or tracks meet the ground, measured on the file itself.
//
// The track-mark table (`packages/render/src/three/vehicle-tracks.ts`) says how far apart a vehicle's two ruts are
// and how wide each is. This reads both off the model the game draws, so a row can be checked against it:
//
//   - the CONTACT BAND is every vertex of the live `rubber` meshes (tyres and track loops, by `extras.rl_role`) within
//     a band (`CONTACT_BAND_M`, or the caller's) of the lowest one; under a wheel, the vertices of every other live
//     mesh in the same band too (GH-3099, below);
//   - a wheeled vehicle is read wheel by wheel (the wheels are the ones `rl_running_gear` lists): each wheel's band
//     spans `|z|` from its inner to its outer edge, which gives that tyre's width and its centre line;
//   - a tracked vehicle is read side by side, the same way.
//
// GH-3099: under a WHEEL, whatever touches the ground is the tyre, whatever role its mesh was given. The Shoded
// jeep's tyres are split by its role boxes: the outer 0.21 m of each is `rubber` and the inner 0.13 m is `hull`, and
// the texture paints both as one tyre. So a wheel's patch takes every live vertex in the band inside that wheel's
// window, and `unlabelledM` says how much of the width came from meshes that are not `rubber` (nothing, on every
// other wheeled model). It is the most at any ONE wheel, not the mean, so a flap under one wheel of eight is seen. A TRACK's patch stays rubber only, because a tracked hull has other things at the ground
// (the Te'o's spade, the D9's frames); there `unlabelledM` is what such meshes would add beside the track, reported
// and not taken.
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
  /**
   * Width that comes from live meshes whose role is not `rubber`, metres: the most at any one patch. On a wheeled
   * vehicle it is INSIDE that patch's width; on a tracked one it is what those meshes would add beside the track and is not.
   */
  readonly unlabelledM: number;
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
  /** Live meshes of every other role: read only to find a tyre that is not labelled as one. */
  const others: [number, number, number][] = [];
  const roots = new Set(gltf.scenes?.[0]?.nodes ?? []);
  for (const [index, node] of gltf.nodes.entries()) {
    if (node.mesh === undefined || node.extras?.rl_wreck === true || node.extras?.rl_kit !== undefined) continue;
    const rubber = node.extras?.rl_role === 'rubber';
    const moved = node.translation !== undefined || node.rotation !== undefined || node.scale !== undefined || node.matrix !== undefined;
    // The live running gear is a scene root with no transform of its own, so its vertices are already in the vehicle's
    // frame. A file where that is not so is one this reader would misread silently, so it refuses it.
    if (rubber && moved) throw new Error(`${file}: rubber node ${node.name ?? '?'} carries a transform`);
    if (rubber && !roots.has(index)) throw new Error(`${file}: rubber node ${node.name ?? '?'} is not a scene root (a parent could move it)`);
    // A mesh of another role that is moved or parented (a turret) is not in the vehicle's frame, and is not read.
    if (!rubber && (moved || !roots.has(index))) continue;
    const into = rubber ? pts : others;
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
        into.push([bin.readFloatLE(o), bin.readFloatLE(o + 4), bin.readFloatLE(o + 8)]);
      }
    }
  }
  if (pts.length === 0) throw new Error(`${file}: no live rubber mesh`);
  let floor = Infinity;
  for (const p of pts) floor = Math.min(floor, p[1]);
  const band = pts.filter((p) => p[1] - floor < bandM);
  // The same band, measured from the same floor (the lowest RUBBER vertex), for the other roles.
  const otherBand = others.filter((p) => p[1] - floor < bandM);

  const patches: { inner: number; outer: number }[] = [];
  const unlabelled: number[] = [];
  /** One patch from its rubber vertices and the other-role vertices in the same window; `take` puts the latter in the patch. */
  const span = (group: [number, number, number][], stray: [number, number, number][], take: boolean, what: string): void => {
    if (group.length < 4) throw new Error(`${file}: ${what} has ${group.length} contact vertices`);
    let inner = Infinity;
    let outer = 0;
    for (const p of group) {
      inner = Math.min(inner, Math.abs(p[2]));
      outer = Math.max(outer, Math.abs(p[2]));
    }
    let allInner = inner;
    let allOuter = outer;
    for (const p of stray) {
      allInner = Math.min(allInner, Math.abs(p[2]));
      allOuter = Math.max(allOuter, Math.abs(p[2]));
    }
    unlabelled.push(allOuter - allInner - (outer - inner));
    patches.push(take ? { inner: allInner, outer: allOuter } : { inner, outer });
  };
  const tracked = (gear.tracks ?? []).length > 0;
  if (tracked) {
    for (const side of [1, -1]) {
      const own = band.filter((p) => Math.sign(p[2]) === side);
      // Beside the track means along its own length: the Te'o's spade is behind its tracks and is not counted.
      let back = Infinity;
      let front = -Infinity;
      for (const p of own) {
        back = Math.min(back, p[0]);
        front = Math.max(front, p[0]);
      }
      span(own, otherBand.filter((p) => Math.sign(p[2]) === side && p[0] >= back && p[0] <= front), false, `the track on side ${side}`);
    }
  } else {
    const wheels = gear.wheels ?? [];
    if (wheels.length === 0) throw new Error(`${file}: rl_running_gear lists neither wheels nor tracks`);
    for (const w of wheels) {
      const side = Math.sign(w.centre[2]);
      const under = (p: [number, number, number]): boolean => Math.sign(p[2]) === side && Math.abs(p[0] - w.centre[0]) < 0.6 * w.radius;
      span(band.filter(under), otherBand.filter(under), true, `wheel ${w.side} at x ${w.centre[0]}`);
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
    unlabelledM: Math.max(...unlabelled),
  };
}
