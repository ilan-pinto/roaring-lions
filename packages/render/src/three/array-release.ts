// Frees a static geometry's JS arrays once three has uploaded them (GH-1819, cut B).
//
// three keeps every `BufferAttribute.array` in the JS heap after `gl.bufferData`, because it may need to upload again
// (a changed range, a lost context). A static terrain chunk changes no range: it is replaced whole on a rebuild. A lost
// context is the other reason, and three does re-send every attribute from `attribute.array` on `webglcontextrestored`, so
// each holder of released arrays has a restore half that runs on that event (the review of cut B found that a lost context
// is NOT terminal here): the terrain chunks are cut again (`terrain/chunk-layer.ts`, `refreshOnContextRestore`), and the
// rigged figures are taken out of the draw and loaded again (`units/mesh-geometry-hold.ts`, `rebuildHeldOnContextRestore`).
// A new holder of this hook needs its own. In steady state the arrays are pure duplicates of what the GPU holds, and on a
// chunked map they are 20.2 MiB at 96x96.
//
// `BufferAttribute.onUpload` is three's own hook for this: it runs right after the attribute's FIRST upload. Two things
// must be settled BEFORE the arrays go, and `releaseAfterUpload` settles them at build time: the bounding sphere and
// box (three computes them lazily from the position array, on the first cull), and the size each attribute held (the
// memory inventory reports bytes a geometry uploads, which stay the GPU's cost after the heap's is gone).
//
// GH-2177: the same hook frees a rigged team's figures (`units/mesh-geometry-hold.ts`), whose arrays may share one interleaved
// buffer (armed once, on the buffer), and whose readers each have a home that needs no array.
//
// In three 0.186.1 neither WebGPU backend calls the hook (the WebGL2 fallback's call is commented out, the native utils
// never had one), so on the node path the arrays are kept and nothing is saved or lost; the WebGL build, which is the
// default, calls it. `array-release.test.ts` pins that against the installed three: a version that started calling it would
// release arrays on a path that has no restore listener.
import * as THREE from 'three';

/** What holds the array: a plain attribute, or the one buffer every attribute of an interleaved file reads through. */
export type Backing = THREE.BufferAttribute | THREE.InterleavedBuffer;

const released = new WeakMap<Backing, number>();

const backingOf = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Backing =>
  (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : (a as THREE.BufferAttribute);

/** What holds the arrays of `geometry`: each plain attribute, each interleaved buffer ONCE (its attributes share it), and the index. */
export function backingsOfGeometry(geometry: THREE.BufferGeometry): Set<Backing> {
  const backings = new Set<Backing>();
  for (const a of Object.values(geometry.attributes)) backings.add(backingOf(a));
  if (geometry.index !== null) backings.add(geometry.index);
  return backings;
}

/**
 * Arranges for every attribute of `geometry` (and its index) to drop its JS array at its first upload. Returns it. `spare` names
 * backings that stay: an interleaved file can put two meshes' attributes in one buffer, and a geometry that must keep its arrays
 * (`holdVehicleTemplateOnGpu`'s gun-out source) shares nothing with one that lets them go.
 */
export function releaseAfterUpload(geometry: THREE.BufferGeometry, spare?: ReadonlySet<Backing>): THREE.BufferGeometry {
  // Only what is missing: `GLTFLoader` sets both from the accessors' min and max, which are the file's exact numbers, and a later
  // measure that reads them (`vehicleShroudBounds`, a cull) must read the same ones it read before the hold.
  if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
  if (geometry.boundingBox === null) geometry.computeBoundingBox();
  // An interleaved file's attributes share one buffer, which three uploads (and calls back for) once; a Set arms it once.
  for (const b of backingsOfGeometry(geometry)) {
    if (spare?.has(b) === true) continue;
    if (b.array === null) continue;
    const bytes = b.array.byteLength;
    b.onUpload(() => {
      released.set(b, bytes);
      (b as unknown as { array: unknown }).array = null;
    });
  }
  return geometry;
}

/** Bytes an attribute (or an interleaved buffer) holds or held: its array's length, or the size it had before `releaseAfterUpload`. */
export function attributeBytes(a: Backing | THREE.InterleavedBufferAttribute): number {
  const b = (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? backingOf(a as THREE.InterleavedBufferAttribute) : (a as Backing);
  const arr = b.array as ArrayBufferView | null;
  return arr === null ? (released.get(b) ?? 0) : arr.byteLength;
}

/** Whether `a` has been released: its array is gone and its size is on record. */
export function isReleased(a: Backing | THREE.InterleavedBufferAttribute): boolean {
  const b = (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? backingOf(a as THREE.InterleavedBufferAttribute) : (a as Backing);
  return (b.array as unknown) === null && released.has(b);
}
