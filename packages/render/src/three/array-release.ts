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
// The three.js WebGPU build has its `onUploadCallback` call commented out, so on that path the arrays are kept and
// nothing is saved or lost; the WebGL build, which is the default, calls it.
import * as THREE from 'three';

const released = new WeakMap<THREE.BufferAttribute, number>();

/** Arranges for every attribute of `geometry` (and its index) to drop its JS array at its first upload. Returns it. */
export function releaseAfterUpload(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  const attributes: THREE.BufferAttribute[] = [];
  for (const a of Object.values(geometry.attributes)) if (a instanceof THREE.BufferAttribute) attributes.push(a);
  if (geometry.index !== null) attributes.push(geometry.index);
  for (const a of attributes) {
    const bytes = a.array.byteLength;
    a.onUpload(() => {
      released.set(a, bytes);
      (a as unknown as { array: unknown }).array = null;
    });
  }
  return geometry;
}

/** Bytes an attribute holds or held: its array's length, or the size it had before `releaseAfterUpload` dropped it. */
export function attributeBytes(a: THREE.BufferAttribute): number {
  const arr = a.array as ArrayBufferView | null;
  return arr === null ? (released.get(a) ?? 0) : arr.byteLength;
}

/** Whether `a` has been released: its array is gone and its size is on record. */
export function isReleased(a: THREE.BufferAttribute): boolean {
  return (a.array as unknown) === null && released.has(a);
}
