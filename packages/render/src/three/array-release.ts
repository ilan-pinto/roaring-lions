// Frees a static geometry's JS arrays once three has uploaded them (GH-1819, cut B).
//
// three keeps every `BufferAttribute.array` in the JS heap after `gl.bufferData`, because it may need to upload again
// (a changed range, a lost context). A static terrain chunk does neither: it is replaced whole on a rebuild, and a
// lost context is terminal here (the boot-failure screen, `ui/boot-failure.ts`; nothing re-uploads). So the arrays are
// pure duplicates of what the GPU holds, and on a chunked map they are 20.2 MiB at 96x96.
//
// `BufferAttribute.onUpload` is three's own hook for this: it runs right after the attribute's FIRST upload. Two things
// must be settled BEFORE the arrays go, and `releaseAfterUpload` settles them at build time: the bounding sphere and
// box (three computes them lazily from the position array, on the first cull), and the size each attribute held (the
// memory inventory reports bytes a geometry uploads, which stay the GPU's cost after the heap's is gone).
//
// GH-2177: the same hook frees a rigged team's figures (`units/mesh-geometry-hold.ts`), whose arrays may share one interleaved
// buffer (armed once, on the buffer), and whose readers each have a home that needs no array.
//
// The three.js WebGPU build has its `onUploadCallback` call commented out, so on that path the arrays are kept and
// nothing is saved or lost; the WebGL build, which is the default, calls it.
import * as THREE from 'three';

/** What holds the array: a plain attribute, or the one buffer every attribute of an interleaved file reads through. */
type Backing = THREE.BufferAttribute | THREE.InterleavedBuffer;

const released = new WeakMap<Backing, number>();

const backingOf = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Backing =>
  (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? (a as THREE.InterleavedBufferAttribute).data : (a as THREE.BufferAttribute);

/** Arranges for every attribute of `geometry` (and its index) to drop its JS array at its first upload. Returns it. */
export function releaseAfterUpload(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  // An interleaved file's attributes share one buffer, which three uploads (and calls back for) once; a Set arms it once.
  const backings = new Set<Backing>();
  for (const a of Object.values(geometry.attributes)) backings.add(backingOf(a));
  if (geometry.index !== null) backings.add(geometry.index);
  for (const b of backings) {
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
