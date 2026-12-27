// GH-3223: the picture memory one GLB holds, from its image headers alone. The same count as `glb_texture_bytes` in
// `tools/validate_mesh_assets.py`: width x height x 4 x 4/3 for the mip chain, once per `images[]` entry; a KTX2
// image counts its stored levels.
const MIP_CHAIN = 4 / 3;

function imageBytes(b: Buffer): number {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return b.readUInt32BE(16) * b.readUInt32BE(20) * 4 * MIP_CHAIN;
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 <= b.length; i += 2 + b.readUInt16BE(i + 2)) {
      const marker = b[i + 1];
      // A start-of-frame marker: C0..CF but the tables (C4, C8, CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return b.readUInt16BE(i + 7) * b.readUInt16BE(i + 5) * 4 * MIP_CHAIN;
      }
    }
  }
  if (b.length >= 80 && b.toString('latin1', 1, 7) === 'KTX 20') {
    let stored = 0;
    for (let l = 0; l < Math.max(1, b.readUInt32LE(40)); l++) stored += Number(b.readBigUInt64LE(80 + 24 * l + 8));
    return stored;
  }
  throw new Error('a picture that is neither PNG, JPEG nor KTX2');
}

export function glbPictureBytes(glb: Buffer): number {
  const jsonLength = glb.readUInt32LE(12);
  const doc = JSON.parse(glb.toString('utf8', 20, 20 + jsonLength)) as {
    images?: { bufferView: number }[];
    bufferViews?: { byteOffset?: number; byteLength: number }[];
  };
  const binary = 20 + jsonLength + 8;
  return (doc.images ?? []).reduce((total, image) => {
    const view = (doc.bufferViews ?? [])[image.bufferView];
    const from = binary + (view.byteOffset ?? 0);
    return total + imageBytes(glb.subarray(from, from + view.byteLength));
  }, 0);
}
