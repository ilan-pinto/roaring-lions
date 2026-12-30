// GH-3146: `shared-textures.ts` on its own. Pictures are named here by hand (`setImageKey`) or from literal bytes through a
// parser of the shape three's `GLTFParser` has; the renderer-level proof is `ThreeRenderer.shared-textures.test.ts`, and the
// files' own bytes are read in `tools/src/building_textures.test.ts`.
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { markColdTexture } from './gltf-loader';
import { disposeBuildingMeshTemplate, type BuildingMeshTemplate } from './mesh-building';
import { dropFlatMetalRoughness, imageDigest, imageKeyOf, keyGltfTextures, packNormalMaps, picturesOf, setImageKey, SharedTextures, sharedTexturesOf } from './shared-textures';

function named(key: string | null, init: (t: THREE.Texture) => void = () => {}): THREE.Texture {
  const t = new THREE.Texture();
  init(t);
  if (key !== null) setImageKey(t, key);
  return t;
}
const model = (slots: Partial<Record<'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'envMap', THREE.Texture>>): THREE.MeshStandardMaterial[] => [
  new THREE.MeshStandardMaterial(slots),
];
function disposals(t: THREE.Texture): { n: number } {
  const seen = { n: 0 };
  t.addEventListener('dispose', () => seen.n++);
  return seen;
}
const template = (materials: THREE.Material[]): BuildingMeshTemplate => ({ root: new THREE.Group(), materials, geometries: [] });

describe('imageDigest', () => {
  it('is the SHA-256 of the bytes, in hex', async () => {
    // The oracle is the published SHA-256 test vector for "abc" (FIPS 180-2, appendix B.1).
    expect(await imageDigest(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('keyGltfTextures', () => {
  /** A parser of the shape `GLTFParser` has: textures name images, images name buffer views, a view is its bytes. */
  function parsed(views: readonly string[], textures: readonly THREE.Texture[], images: readonly (number | undefined)[] = views.map((_, i) => i)) {
    const associations = new Map<unknown, { textures?: number }>(textures.map((t, i) => [t, { textures: i }]));
    const asked: number[] = [];
    const parser = {
      json: { textures: textures.map((_, i) => ({ source: i })), images: images.map((v) => (v === undefined ? { uri: 'x.jpg' } : { bufferView: v })) },
      associations,
      getDependency: async (type: string, index: number): Promise<ArrayBuffer> => {
        if (type !== 'bufferView') throw new Error(type);
        asked.push(index);
        return new TextEncoder().encode(views[index]).buffer as ArrayBuffer;
      },
    };
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: textures[0], normalMap: textures[1] ?? null })));
    return { gltf: { scene, parser }, asked };
  }

  it('names each picture by its own bytes: the same bytes the same name, other bytes another', async () => {
    const a = [new THREE.Texture(), new THREE.Texture()];
    const b = [new THREE.Texture(), new THREE.Texture()];
    await keyGltfTextures(parsed(['abc', 'normal bytes'], a).gltf);
    await keyGltfTextures(parsed(['abc', 'other normal bytes'], b).gltf);
    expect(imageKeyOf(a[0])).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(imageKeyOf(b[0])).toBe(imageKeyOf(a[0]));
    expect(imageKeyOf(a[1])).not.toBeNull();
    expect(imageKeyOf(a[1])).not.toBe(imageKeyOf(a[0]));
    expect(imageKeyOf(b[1])).not.toBe(imageKeyOf(a[1]));
  });

  it('names nothing for a picture that is not embedded, a scene with no parser, or a texture the parser does not know', async () => {
    const byUri = [new THREE.Texture()];
    await keyGltfTextures(parsed(['abc'], byUri, [undefined]).gltf);
    expect(imageKeyOf(byUri[0])).toBeNull();
    const bare = new THREE.Texture();
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: bare })));
    await keyGltfTextures({ scene });
    expect(imageKeyOf(bare)).toBeNull();
    const known = parsed(['abc'], [new THREE.Texture()]);
    const stranger = new THREE.Texture();
    known.gltf.scene.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: stranger })));
    await keyGltfTextures(known.gltf);
    expect(imageKeyOf(stranger)).toBeNull();
  });

  it('a model that cannot be named still loads, with an error and no names', async () => {
    const t = [new THREE.Texture()];
    const p = parsed(['abc'], t);
    p.gltf.parser.getDependency = async () => {
      throw new Error('the buffer is gone');
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(keyGltfTextures(p.gltf)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(imageKeyOf(t[0])).toBeNull();
    error.mockRestore();
  });
});

describe('SharedTextures.adopt', () => {
  it('points a second model at the first model\'s texture, and closes the copy it replaces', () => {
    const pool = new SharedTextures();
    const first = model({ map: named('base'), normalMap: named('normal') });
    const close = vi.fn();
    const copy = named('base', (t) => (t.image = { width: 2048, height: 2048, close }));
    const copyFreed = disposals(copy);
    const second = model({ map: copy, normalMap: named('normal') });
    expect(pool.adopt(first)).toBe(0);
    expect(pool.adopt(second)).toBe(2);
    expect(second[0].map).toBe(first[0].map);
    expect(second[0].normalMap).toBe(first[0].normalMap);
    expect(pool.size).toBe(2);
    expect(copyFreed.n).toBe(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('never shares a picture with no name, and never touches the environment map', () => {
    const pool = new SharedTextures();
    const env = named('sky');
    const a = model({ map: named(null), envMap: env });
    const b = model({ map: named(null), envMap: named('sky') });
    const mapB = b[0].map;
    const envB = b[0].envMap;
    pool.adopt(a);
    expect(pool.adopt(b)).toBe(0);
    expect(b[0].map).toBe(mapB);
    expect(b[0].envMap).toBe(envB);
    expect(pool.size).toBe(0);
    expect(picturesOf(a)).not.toContain(env);
  });

  it('does not share the same bytes under another sampling: colour and data are two textures', () => {
    const pool = new SharedTextures();
    const colour = model({ map: named('bytes', (t) => (t.colorSpace = THREE.SRGBColorSpace)) });
    const data = model({ map: named('bytes', (t) => (t.colorSpace = THREE.NoColorSpace)) });
    const repeated = model({ map: named('bytes', (t) => ((t.colorSpace = THREE.SRGBColorSpace), (t.wrapS = THREE.RepeatWrapping))) });
    pool.adopt(colour);
    expect(pool.adopt(data)).toBe(0);
    expect(pool.adopt(repeated)).toBe(0);
    expect(data[0].map).not.toBe(colour[0].map);
    expect(repeated[0].map).not.toBe(colour[0].map);
    expect(pool.size).toBe(3);
  });

  // GH-3173: each setting on its own. The list is written out here, not read from `samplingOf`.
  it.each<[string, (t: THREE.Texture) => void]>([
    ['wrapS', (t) => (t.wrapS = THREE.RepeatWrapping)],
    ['wrapT', (t) => (t.wrapT = THREE.RepeatWrapping)],
    ['magFilter', (t) => (t.magFilter = THREE.NearestFilter)],
    ['minFilter', (t) => (t.minFilter = THREE.LinearFilter)],
    ['anisotropy', (t) => (t.anisotropy = 8)],
    ['format', (t) => (t.format = THREE.RedFormat)],
    ['type', (t) => (t.type = THREE.HalfFloatType)],
    ['colorSpace', (t) => (t.colorSpace = THREE.SRGBColorSpace)],
    ['flipY', (t) => (t.flipY = false)],
    ['generateMipmaps', (t) => (t.generateMipmaps = false)],
    ['premultiplyAlpha', (t) => (t.premultiplyAlpha = true)],
    ['unpackAlignment', (t) => (t.unpackAlignment = 1)],
    ['channel', (t) => (t.channel = 1)],
    ['offset.x', (t) => (t.offset.x = 0.5)],
    ['offset.y', (t) => (t.offset.y = 0.5)],
    ['repeat.x', (t) => (t.repeat.x = 2)],
    ['repeat.y', (t) => (t.repeat.y = 2)],
    ['rotation', (t) => (t.rotation = 1)],
    ['center.x', (t) => (t.center.x = 0.5)],
    ['center.y', (t) => (t.center.y = 0.5)],
    ['mapping', (t) => (t.mapping = THREE.EquirectangularReflectionMapping)],
    ['internalFormat', (t) => (t.internalFormat = 'RGBA8')],
  ])('does not share a picture that differs only in %s, and shares it when nothing differs', (_name, change) => {
    const pool = new SharedTextures();
    const first = model({ map: named('bytes') });
    pool.adopt(first);
    const other = model({ map: named('bytes', change) });
    expect(pool.adopt(other)).toBe(0);
    expect(other[0].map).not.toBe(first[0].map);
    const same = model({ map: named('bytes') });
    expect(pool.adopt(same)).toBe(1);
    expect(same[0].map).toBe(first[0].map);
  });

  it('never makes a cold texture the shared copy: a warm model that comes later keeps its own', () => {
    // Red if a cold texture is pooled: the standing building would draw the ruin's 1x1 stand-in.
    const pool = new SharedTextures();
    const cold = named('base');
    markColdTexture(cold, new Blob(['jpeg']));
    const ruin = model({ map: cold });
    const warm = named('base');
    const standing = model({ map: warm });
    expect(pool.adopt(ruin)).toBe(0);
    expect(pool.holds(cold)).toBe(false);
    expect(pool.adopt(standing)).toBe(0);
    expect(standing[0].map).toBe(warm);
    // And a cold one that comes after a warm one takes the warm one.
    const lateCold = named('base');
    markColdTexture(lateCold, new Blob(['jpeg']));
    const lateRuin = model({ map: lateCold });
    expect(pool.adopt(lateRuin)).toBe(1);
    expect(lateRuin[0].map).toBe(warm);
  });

  it('counts a model once however often it is adopted, and one picture in two slots once', () => {
    const pool = new SharedTextures();
    const orm = named('orm');
    const a = model({ roughnessMap: orm, metalnessMap: orm });
    pool.adopt(a);
    pool.adopt(a);
    const freed = disposals(orm);
    pool.release(a);
    expect(freed.n).toBe(1);
    expect(pool.size).toBe(0);
  });
});

describe('the dispose guard', () => {
  it.each([
    ['the standing building first', 0, 1],
    ['the ruin first', 1, 0],
  ])('a texture two models draw with is freed by the last of them: %s', (_name, firstGone, lastGone) => {
    // Red without the guard: the first dispose freed the texture the other model still draws with.
    const pool = new SharedTextures();
    const shared = named('base');
    const models = [template(model({ map: shared })), template(model({ map: named('base') }))];
    for (const m of models) pool.adopt(m.materials);
    expect(models[1].materials[0]).toHaveProperty('map', shared);
    const freed = disposals(shared);
    disposeBuildingMeshTemplate(models[firstGone]);
    expect(freed.n).toBe(0);
    expect(pool.holds(shared)).toBe(true);
    expect(sharedTexturesOf(models[firstGone].materials)).toBeUndefined();
    disposeBuildingMeshTemplate(models[lastGone]);
    expect(freed.n).toBe(1);
    expect(pool.holds(shared)).toBe(false);
    expect(pool.size).toBe(0);
  });

  it('a model\'s own pictures are freed with it, every slot, and the environment map never is', () => {
    // Before GH-3146 only `map` was freed: a reload leaked the normal map.
    const own = { map: named(null), normalMap: named(null), roughnessMap: named(null), envMap: named(null) };
    const seen = { map: disposals(own.map), normalMap: disposals(own.normalMap), roughnessMap: disposals(own.roughnessMap), envMap: disposals(own.envMap) };
    disposeBuildingMeshTemplate(template(model(own)));
    expect([seen.map.n, seen.normalMap.n, seen.roughnessMap.n, seen.envMap.n]).toEqual([1, 1, 1, 0]);
  });

  it('a model that was never adopted frees its own named pictures and leaves the pool\'s alone', () => {
    // The restore after a lost context parses a file again and disposes the result at once (`restoreBuildingGeometry`).
    const pool = new SharedTextures();
    const shared = named('base');
    pool.adopt(model({ map: shared }));
    const fresh = named('base');
    const sharedFreed = disposals(shared);
    const freshFreed = disposals(fresh);
    disposeBuildingMeshTemplate(template(model({ map: fresh })));
    expect(freshFreed.n).toBe(1);
    expect(sharedFreed.n).toBe(0);
  });
});

describe('dropFlatMetalRoughness', () => {
  /** The one flat metal-roughness picture the buildings ship, by its name (`FLAT_METAL_ROUGHNESS`). */
  const FLAT = 'cd577d751fc611805c478729a0d9f35759760204a6348f253c28b82c530dc7c0';

  it('turns the flat picture into its two numbers, empties both slots and closes the picture', () => {
    const close = vi.fn();
    const orm = named(FLAT, (t) => (t.image = { width: 2048, height: 2048, close }));
    const freed = disposals(orm);
    const normal = named('normal');
    const m = new THREE.MeshStandardMaterial({ roughnessMap: orm, metalnessMap: orm, normalMap: normal, roughness: 1, metalness: 1 });
    expect(dropFlatMetalRoughness([m])).toBe(1);
    expect(m.roughnessMap).toBeNull();
    expect(m.metalnessMap).toBeNull();
    // Literals: green 204 and blue 1 of 255.
    expect(m.roughness).toBeCloseTo(0.8, 6);
    expect(m.metalness).toBeCloseTo(0.0039216, 6);
    expect(m.normalMap).toBe(normal);
    expect(freed.n).toBe(1);
    expect(close).toHaveBeenCalledTimes(1);
    // The mark a scar reads (`building-damage.ts`): this roughness was a picture, and a clone carries the mark.
    expect(m.userData.rlRoughnessWasPicture).toBe(204 / 255);
    expect(m.clone().userData.rlRoughnessWasPicture).toBe(204 / 255);
  });

  it('multiplies the factors the file gave, never replaces them', () => {
    const orm = named(FLAT);
    const m = new THREE.MeshStandardMaterial({ roughnessMap: orm, metalnessMap: orm, roughness: 0.5, metalness: 0.5 });
    dropFlatMetalRoughness([m]);
    expect(m.roughness).toBeCloseTo(0.4, 6);
    expect(m.metalness).toBeCloseTo(0.0019608, 6);
  });

  it('leaves a picture that is not on the list, one with no name, and a base colour that carries the listed bytes', () => {
    const real = named('a real metal-roughness map');
    const bare = named(null);
    const base = named(FLAT);
    const a = new THREE.MeshStandardMaterial({ roughnessMap: real, metalnessMap: real, map: base });
    const b = new THREE.MeshStandardMaterial({ roughnessMap: bare, metalnessMap: bare });
    expect(dropFlatMetalRoughness([a, b])).toBe(0);
    expect([a.roughnessMap, a.metalnessMap, a.map, b.roughnessMap]).toEqual([real, real, base, bare]);
    expect([a.roughness, a.metalness]).toEqual([1, 0]);
    expect([a.userData.rlRoughnessWasPicture, b.userData.rlRoughnessWasPicture]).toEqual([undefined, undefined]);
  });

  it('keeps a picture another slot still draws with, and drops only the flat slots', () => {
    const orm = named(FLAT);
    const freed = disposals(orm);
    const m = new THREE.MeshStandardMaterial({ roughnessMap: orm, metalnessMap: orm, aoMap: orm });
    expect(dropFlatMetalRoughness([m])).toBe(0);
    expect(m.roughnessMap).toBeNull();
    expect(m.aoMap).toBe(orm);
    expect(freed.n).toBe(0);
  });
});

describe('packNormalMaps', () => {
  it('stores a normal map in two channels and touches no other picture', () => {
    const [map, normalMap, roughnessMap] = [named('base'), named('normal'), named('orm')];
    packNormalMaps([new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap, metalnessMap: roughnessMap })]);
    expect([map.format, normalMap.format, roughnessMap.format]).toEqual([THREE.RGBAFormat, THREE.RGFormat, THREE.RGBAFormat]);
  });

  it('leaves an object-space normal map, whose blue has a sign, and a picture another slot reads', () => {
    const object = named('object');
    const both = named('both');
    packNormalMaps([
      new THREE.MeshStandardMaterial({ normalMap: object, normalMapType: THREE.ObjectSpaceNormalMap }),
      new THREE.MeshStandardMaterial({ normalMap: both, aoMap: both }),
      new THREE.MeshBasicMaterial(),
    ]);
    expect([object.format, both.format]).toEqual([THREE.RGBAFormat, THREE.RGBAFormat]);
  });
});
