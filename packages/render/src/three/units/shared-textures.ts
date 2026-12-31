// GH-3146: one texture on the graphics card for one picture, however many building models carry it.
//
// A ruin's GLB is exported with its own copy of every picture, and 11 of the 16 textured ruins carry exactly the standing
// building's bytes (`tools/src/building_textures.test.ts` names them, from the files). Each copy was a texture of its own:
// 21.3 MiB at 2048 with mipmaps, decoded when the type was first hit and uploaded on the first frame the ruin was drawn,
// which is a 28 to 39 ms stall in play. Here a picture is named by the SHA-256 of its encoded bytes (`keyGltfTextures`),
// and a model whose picture another model already holds draws with that model's texture object (`SharedTextures.adopt`):
// nothing is decoded and nothing is uploaded for it.
//
// Two rules a change must keep:
//  - A texture two models draw with is released when the LAST of them is disposed, never the first
//    (`disposeBuildingMeshTemplate` asks `sharedTexturesOf`). Its decoded copy is closed after its upload
//    (`releaseImageAfterUpload`), so one disposed early cannot be uploaded again: it would draw black.
//  - A cold texture (still encoded, `gltf-loader.ts`) never becomes the shared copy: a model that adopted it would draw
//    its 1x1 stand-in. It can adopt a warm one; with none to adopt it stays its own, as before.
//
// Without SubtleCrypto (a page that is not a secure context) no picture gets a name and nothing is shared: the game draws as
// it did before this file.
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { isColdTexture } from './gltf-loader';

const IMAGE_KEY = 'rlImageKey';

/** The name of `texture`'s picture: the SHA-256 of its encoded bytes, or null when it was never named. */
export function imageKeyOf(texture: THREE.Texture): string | null {
  const key: unknown = texture.userData[IMAGE_KEY];
  return typeof key === 'string' ? key : null;
}

/** Name `texture`'s picture. `keyGltfTextures`'s one write; exported so a test can build a named texture. */
export function setImageKey(texture: THREE.Texture, key: string): void {
  texture.userData[IMAGE_KEY] = key;
}

/** The SHA-256 of `bytes` in hex, or null where the page has no SubtleCrypto. */
export async function imageDigest(bytes: BufferSource): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) return null;
  const hash = new Uint8Array(await subtle.digest('SHA-256', bytes));
  let hex = '';
  for (const b of hash) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** The slots a glTF material's pictures arrive in. Never `envMap`: that one belongs to the scene's environment. */
const PICTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'] as const;
type PictureSlot = (typeof PICTURE_SLOTS)[number];
type Pictured = THREE.Material & Partial<Record<PictureSlot, THREE.Texture | null>>;

/** Every picture `materials` draw with, each once. */
export function picturesOf(materials: readonly THREE.Material[]): THREE.Texture[] {
  const out = new Set<THREE.Texture>();
  for (const m of materials) {
    for (const slot of PICTURE_SLOTS) {
      const t = (m as Pictured)[slot];
      if (t instanceof THREE.Texture) out.add(t);
    }
  }
  return [...out];
}

/** Every material under `root`, hidden subtrees included, each once. */
export function materialsUnder(root: THREE.Object3D): THREE.Material[] {
  const out = new Set<THREE.Material>();
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const mat of Array.isArray(m) ? m : m ? [m] : []) out.add(mat);
  });
  return [...out];
}

interface ParserLike {
  readonly json: unknown;
  readonly associations: { get(key: unknown): { textures?: number } | undefined };
  getDependency(type: string, index: number): Promise<unknown>;
}

/**
 * Name every embedded picture of a parsed GLB by its bytes. The bytes are the parser's own `bufferView` (cached from the
 * image load, so nothing is fetched or copied again); the digest runs off the main thread. A result with no parser (a test's
 * hand-built scene), a picture that is not embedded, and a page with no SubtleCrypto get no name. A failure here never fails
 * the load: the model draws with its own textures.
 */
export async function keyGltfTextures(gltf: Pick<GLTF, 'scene'> & { parser?: unknown }): Promise<void> {
  const parser = gltf.parser as ParserLike | undefined;
  if (parser === undefined || globalThis.crypto?.subtle === undefined) return;
  const json = parser.json as { textures?: { source?: number }[]; images?: { bufferView?: number }[] };
  const byView = new Map<number, Promise<string | null>>();
  const jobs: Promise<void>[] = [];
  for (const texture of picturesOf(materialsUnder(gltf.scene))) {
    const index = parser.associations.get(texture)?.textures;
    const source = index === undefined ? undefined : json.textures?.[index]?.source;
    const view = source === undefined ? undefined : json.images?.[source]?.bufferView;
    if (view === undefined) continue;
    let key = byView.get(view);
    if (key === undefined) {
      key = parser.getDependency('bufferView', view).then((bytes) => imageDigest(bytes as ArrayBuffer));
      byView.set(view, key);
    }
    jobs.push(
      key.then((k) => {
        if (k !== null) setImageKey(texture, k);
      })
    );
  }
  try {
    await Promise.all(jobs);
  } catch (err) {
    console.error('[render] could not name a model\'s pictures; it keeps its own textures:', err);
  }
}

function closeUnuploaded(texture: THREE.Texture): void {
  const image = texture.image as { close?: () => void } | null | undefined;
  texture.dispose();
  if (image && typeof image.close === 'function') image.close();
}

/**
 * A metal-roughness picture that is ONE value over its whole area, by the SHA-256 of its bytes: its green (roughness) and its
 * blue (metalness), 0 to 255.
 *
 * The nine three-map buildings and their nine ruins all ship the same 2048x2048 metal-roughness picture, as do seven vehicles and
 * the strike jet (GH-3173), and every texel of it is one value. As a texture it cost 21.3 MiB on the graphics card for each model
 * that carried it and said what two numbers say: green 204 and blue 1 (roughness 0.8, metalness 0.004), as Chromium and Firefox
 * decode it, read back from the browser. A JPEG's decoder rounds as it likes: WebKit and the test's `jpeg-js` say 203, and 203
 * here moved a few hundred pixels of a frame by one step in Chromium. `tools/src/building_textures.test.ts` decodes the shipped
 * files and pins this table both ways: an entry that is not flat, or more than one step from the decode, is red, and so is a
 * flat metal-roughness picture that is not listed. The proper cure is to stop exporting the picture; until then it is dropped here.
 */
export const FLAT_METAL_ROUGHNESS: Readonly<Record<string, { readonly green: number; readonly blue: number }>> = {
  cd577d751fc611805c478729a0d9f35759760204a6348f253c28b82c530dc7c0: { green: 204, blue: 1 },
};

/**
 * The `userData` mark of a material whose roughness was a flat picture: the number the picture held (0.8), so whatever sets
 * `roughness` later can multiply it back in (`flatRoughnessOf`). It rides `clone()`. A scar reads it (`building-damage.ts`): with
 * the picture the file's factor was 1, so the scar's lerp of the FACTOR toward 1 did nothing and the building was as rough damaged
 * as whole. The number the picture became must not be lerped either, or every damaged three-map building draws rougher.
 */
export const ROUGHNESS_WAS_PICTURE_KEY = 'rlRoughnessWasPicture';

/** GH-3173: what `material`'s roughness picture held if it was a flat one that became a number, else null. The picture used to
 *  multiply every roughness set after load: a vehicle's surface class, its scar and its burnt wreck. */
export function flatRoughnessOf(material: THREE.Material): number | null {
  const k: unknown = (material.userData as Record<string, unknown>)[ROUGHNESS_WAS_PICTURE_KEY];
  return typeof k === 'number' ? k : null;
}

/**
 * Replace a flat metal-roughness picture by the two numbers it holds: `roughness` is multiplied by its green and `metalness`
 * by its blue (glTF's channels, and three's), and the two slots are emptied. Every texel was that value, so the shading is the
 * same to within the decoder's rounding. Call it AFTER `texturedMaterial`, which reads the slots to decide whether a bake
 * ships its own factors. The picture is closed here: never decoded further, never uploaded. Returns how many were dropped.
 */
export function dropFlatMetalRoughness(materials: readonly THREE.Material[]): number {
  const dropped = new Set<THREE.Texture>();
  for (const m of materials) {
    const std = m as THREE.MeshStandardMaterial;
    if (!std.isMeshStandardMaterial) continue;
    for (const [slot, channel, factor] of [['roughnessMap', 'green', 'roughness'], ['metalnessMap', 'blue', 'metalness']] as const) {
      const t = std[slot];
      const key = t ? imageKeyOf(t) : null;
      const flat = key === null ? undefined : FLAT_METAL_ROUGHNESS[key];
      if (!t || flat === undefined) continue;
      std[factor] *= flat[channel] / 255;
      std[slot] = null;
      if (slot === 'roughnessMap') std.userData[ROUGHNESS_WAS_PICTURE_KEY] = flat[channel] / 255;
      std.needsUpdate = true;
      dropped.add(t);
    }
  }
  const still = new Set(picturesOf(materials));
  let n = 0;
  for (const t of dropped) {
    if (still.has(t)) continue;
    closeUnuploaded(t);
    n++;
  }
  return n;
}

/**
 * GH-3173: keep a normal map at two bytes a texel, not four. A tangent-space normal has length 1 and points out of the surface, so
 * its blue says nothing its red and green do not: three rebuilds it in the shader for a picture in `RGFormat` (both renderers), and
 * the alpha was never read. 10.7 MiB less for each 2048x2048 normal map, 13.3 for a 2560x2048.
 *
 * NOT the same to the bit: the shipped normal maps are JPEGs, whose blue disagrees with their red and green by about a degree on
 * average, and a mipmap's rebuilt blue is the unit one where the averaged one was shorter. Call it at load, before the picture is
 * pooled or uploaded: a texture's storage never changes format afterwards.
 */
export function packNormalMaps(materials: readonly THREE.Material[]): void {
  for (const m of materials) {
    const std = m as THREE.MeshStandardMaterial;
    const t = std.isMeshStandardMaterial ? std.normalMap : null;
    if (!t || std.normalMapType !== THREE.TangentSpaceNormalMap || t.format !== THREE.RGBAFormat) continue;
    // A picture another slot reads needs its blue.
    if (PICTURE_SLOTS.some((slot) => slot !== 'normalMap' && (std as Pictured)[slot] === t)) continue;
    t.format = THREE.RGFormat;
  }
}

/** What makes two textures over the same picture the same texture on the graphics card. */
function samplingOf(t: THREE.Texture): string {
  return [
    t.wrapS, t.wrapT, t.magFilter, t.minFilter, t.anisotropy, t.format, t.type, t.colorSpace, t.flipY, t.generateMipmaps,
    t.premultiplyAlpha, t.unpackAlignment, t.channel, t.offset.x, t.offset.y, t.repeat.x, t.repeat.y, t.rotation, t.center.x, t.center.y,
    t.mapping, t.internalFormat,
  ].join(',');
}

const adoptedBy = new WeakMap<readonly THREE.Material[], SharedTextures>();

/** The pool a template's materials were adopted by, if any. `disposeBuildingMeshTemplate` asks, so no caller can forget. */
export function sharedTexturesOf(materials: readonly THREE.Material[]): SharedTextures | undefined {
  return adoptedBy.get(materials);
}

/** One renderer's shared pictures: each named picture once, with a count of the models that draw with it. */
export class SharedTextures {
  private readonly entries = new Map<string, { readonly texture: THREE.Texture; users: number }>();
  private readonly pooled = new Set<THREE.Texture>();
  private readonly held = new Map<readonly THREE.Material[], Set<string>>();

  /** How many pictures are shared out. */
  get size(): number {
    return this.entries.size;
  }

  /** Whether `texture` is a shared copy: its release belongs to `release`, never to one model. */
  holds(texture: THREE.Texture): boolean {
    return this.pooled.has(texture);
  }

  /**
   * Point every named picture of `materials` at the shared copy, and make a warm picture nobody holds yet the shared copy.
   * A picture is the same only when its bytes AND its sampling match (the same bytes as colour and as data are two
   * textures). The model's own copy of an adopted picture is closed here, never decoded further and never uploaded.
   * Returns how many slots now draw with another model's texture.
   */
  adopt(materials: readonly THREE.Material[]): number {
    const mine = this.held.get(materials) ?? new Set<string>();
    this.held.set(materials, mine);
    adoptedBy.set(materials, this);
    const replaced = new Set<THREE.Texture>();
    let slots = 0;
    for (const m of materials) {
      for (const slot of PICTURE_SLOTS) {
        const own = (m as Pictured)[slot];
        if (!(own instanceof THREE.Texture)) continue;
        const key = imageKeyOf(own);
        if (key === null) continue;
        const id = `${key}|${samplingOf(own)}`;
        let entry = this.entries.get(id);
        if (entry === undefined) {
          if (isColdTexture(own)) continue;
          entry = { texture: own, users: 0 };
          this.entries.set(id, entry);
          this.pooled.add(own);
        } else if (entry.texture !== own) {
          (m as Pictured)[slot] = entry.texture;
          m.needsUpdate = true;
          replaced.add(own);
          slots++;
        }
        if (!mine.has(id)) {
          mine.add(id);
          entry.users++;
        }
      }
    }
    const still = new Set(picturesOf(materials));
    for (const t of replaced) if (!still.has(t) && !this.pooled.has(t)) closeUnuploaded(t);
    return slots;
  }

  /** `materials` no longer draw: each shared picture they held loses a user, and one nobody holds is released. */
  release(materials: readonly THREE.Material[]): void {
    const mine = this.held.get(materials);
    if (mine === undefined) return;
    this.held.delete(materials);
    adoptedBy.delete(materials);
    for (const id of mine) {
      const entry = this.entries.get(id);
      if (entry === undefined) continue;
      entry.users--;
      if (entry.users > 0) continue;
      this.entries.delete(id);
      this.pooled.delete(entry.texture);
      entry.texture.dispose();
    }
  }
}
