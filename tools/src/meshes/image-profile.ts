/**
 * Takes the colour profile out of the images a GLB embeds, and changes nothing else (GH-3007).
 *
 * Three squads were exported on 21-22 Dec 2026 with a 480-byte sRGB ICC profile in their base-colour JPEG. Chrome for
 * Testing 159.0.8154.6, started plainly, refuses to decode it, and the unit draws with no texture. The game never reads
 * a profile (the loader asks for `colorSpaceConversion: 'none'`), so taking it out moves no pixel.
 *
 * `encode:meshes` runs this on every source, because it is the one step every mesh goes through whichever exporter
 * wrote it. `validate_mesh_assets.check_image_profiles` refuses a profile with a reader of its own.
 */

const ICC = Buffer.from('ICC_PROFILE\0', 'latin1');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The image without its profile: a JPEG's `ICC_PROFILE` APP2 segments, a PNG's `iCCP` chunk. Every other byte is kept.
 *  Returns the SAME buffer when there is none. */
export function stripImageProfile(data: Buffer): Buffer {
  const keep: Buffer[] = [];
  let from = 0;
  let i: number;
  if (data[0] === 0xff && data[1] === 0xd8) {
    for (i = 2; i + 4 <= data.length && data[i] === 0xff && data[i + 1] !== 0xda; ) {
      const end = i + 2 + data.readUInt16BE(i + 2);
      if (data[i + 1] === 0xe2 && data.subarray(i + 4, i + 4 + ICC.length).equals(ICC)) {
        keep.push(data.subarray(from, i));
        from = end;
      }
      i = end;
    }
  } else if (data.subarray(0, 8).equals(PNG)) {
    for (i = 8; i + 8 <= data.length; ) {
      const end = i + 12 + data.readUInt32BE(i);
      if (data.toString('latin1', i + 4, i + 8) === 'iCCP') {
        keep.push(data.subarray(from, i));
        from = end;
      }
      i = end;
    }
  }
  if (from === 0) return data;
  return Buffer.concat([...keep, data.subarray(from)]);
}

interface View { buffer: number; byteOffset?: number; byteLength: number }
interface Gltf { buffers?: { byteLength: number; uri?: string }[]; bufferViews?: View[]; images?: { bufferView?: number }[] }

/** The GLB with every embedded image stripped, and the number of images changed. An untouched GLB comes back as the same
 *  buffer. The other buffer views keep their bytes and their alignment: only offsets after a shortened image move, by a
 *  multiple of 4, and the image's own tail is zero-padded. */
export function stripGlbProfiles(glb: Buffer): { glb: Buffer; changed: number } {
  if (glb.toString('latin1', 0, 4) !== 'glTF' || glb.readUInt32LE(4) !== 2) throw new Error('not a binary glTF 2 file');
  const jsonLen = glb.readUInt32LE(12);
  const js = JSON.parse(glb.toString('utf8', 20, 20 + jsonLen)) as Gltf;
  const views = js.bufferViews ?? [];
  const images = (js.images ?? []).flatMap((im) => (im.bufferView === undefined ? [] : [im.bufferView]));
  if (images.length === 0) return { glb, changed: 0 };
  const binAt = 20 + jsonLen;
  const bin = glb.subarray(binAt + 8, binAt + 8 + glb.readUInt32LE(binAt));
  const cuts: { view: number; start: number; end: number; data: Buffer }[] = [];
  for (const v of new Set(images)) {
    const { byteOffset: start = 0, byteLength } = views[v];
    const data = bin.subarray(start, start + byteLength);
    const out = stripImageProfile(data);
    if (out !== data) cuts.push({ view: v, start, end: start + byteLength, data: out });
  }
  if (cuts.length === 0) return { glb, changed: 0 };
  if (js.buffers?.length !== 1 || js.buffers[0].uri !== undefined) throw new Error('expected one buffer, the GLB chunk');

  cuts.sort((a, b) => a.start - b.start);
  const parts: Buffer[] = [];
  const moved: { from: number; by: number }[] = [];
  let at = 0;
  let by = 0;
  for (const c of cuts) {
    if (views.some((v, k) => k !== c.view && (v.byteOffset ?? 0) < c.end && (v.byteOffset ?? 0) + v.byteLength > c.start)) {
      throw new Error(`buffer view ${c.view} overlaps another view`);
    }
    const removed = c.end - c.start - c.data.length;
    const shift = removed - (removed % 4);
    parts.push(bin.subarray(at, c.start), c.data, Buffer.alloc(removed - shift));
    at = c.end;
    by += shift;
    moved.push({ from: c.end, by });
    views[c.view].byteLength = c.data.length;
  }
  parts.push(bin.subarray(at));
  for (const v of views) {
    const off = v.byteOffset ?? 0;
    const m = moved.filter((x) => off >= x.from).at(-1);
    if (m !== undefined) v.byteOffset = off - m.by;
  }
  js.buffers[0].byteLength -= by;
  const newBin = Buffer.concat(parts);
  const text = Buffer.from(JSON.stringify(js), 'utf8');
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const rest = glb.subarray(binAt + 8 + bin.length);
  const head = Buffer.alloc(20);
  glb.copy(head, 0, 0, 20);
  head.writeUInt32LE(20 + json.length + 8 + newBin.length + rest.length, 8);
  head.writeUInt32LE(json.length, 12);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(newBin.length, 0);
  glb.copy(binHead, 4, binAt + 4, binAt + 8);
  return { glb: Buffer.concat([head, json, binHead, newBin, rest]), changed: cuts.length };
}
