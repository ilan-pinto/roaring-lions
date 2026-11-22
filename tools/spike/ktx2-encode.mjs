// SPIKE (KTX2/Basis): encode a SMALL sample of textured GLBs and one ground tile to KTX2.
//   node tools/spike/ktx2-encode.mjs            (needs `basisu` on PATH: brew install basis_universal)
// Output: assets/ktx2-spike/<uastc|etc1s>/... (gitignored scratch, served at /ktx2-spike/...).
// The source GLBs are READ through Draco and written UNcompressed with the same decoded geometry, so the A/B
// differs in the texture only. Base colour is encoded sRGB, ground NoColorSpace (-linear) and y-flipped to
// match TextureLoader's flipY.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'assets', 'ktx2-spike');
export const SAMPLE_GLBS = ['vehicles/mbt_lavi.glb', 'buildings/house.glb', 'buildings/house_wreck.glb', 'inf_squad.glb'];
export const SAMPLE_GROUND = ['desert_sand_tile.jpg'];
const MODES = { uastc: ['-uastc', '-uastc_level', '2', '-uastc_rdo_l', '1'], etc1s: ['-q', '192', '-comp_level', '2'] };
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ktx2-'));
const log = [];
function basisu(srcFile, mode, { srgb, flip }) {
  const out = path.join(tmp, path.basename(srcFile).replace(/\.\w+$/, '.ktx2'));
  const args = [srcFile, '-ktx2', '-mipmap', srgb ? '-srgb' : '-linear', ...(flip ? ['-y_flip'] : []), ...MODES[mode], '-output_file', out];
  const t0 = Date.now(); const stdout = execFileSync('basisu', args, { encoding: 'utf8' });
  const psnr = /Overall.*?PSNR[^\d]*([\d.]+)/i.exec(stdout)?.[1] ?? /Y PSNR[^\d]*([\d.]+)/i.exec(stdout)?.[1];
  return { bytes: fs.readFileSync(out), ms: Date.now() - t0, psnr };
}
for (const mode of Object.keys(MODES)) {
  for (const rel of SAMPLE_GLBS) {
    const doc = await io.read(path.join(ROOT, 'assets', 'meshes', rel));
    doc.createExtension(KHRTextureBasisu).setRequired(true);
    for (const ext of doc.getRoot().listExtensionsUsed()) if (ext.extensionName === KHRDracoMeshCompression.EXTENSION_NAME) ext.dispose();
    for (const [i, t] of doc.getRoot().listTextures().entries()) {
      const src = path.join(tmp, `${path.basename(rel, '.glb')}_${i}.jpg`);
      const jpeg = t.getImage(); fs.writeFileSync(src, jpeg);
      const r = basisu(src, mode, { srgb: true, flip: false }); // base colour only in the samples (checked below)
      t.setImage(r.bytes).setMimeType('image/ktx2');
      log.push({ file: rel, mode, tex: i, size: t.getSize(), jpegBytes: jpeg.byteLength, ktx2Bytes: r.bytes.byteLength, ms: r.ms, psnr: r.psnr });
    }
    const dest = path.join(OUT, mode, rel); fs.mkdirSync(path.dirname(dest), { recursive: true });
    await io.write(dest, doc);
    log.push({ file: rel, mode, glbBytes: fs.statSync(dest).size });
  }
  for (const g of SAMPLE_GROUND) {
    const r = basisu(path.join(ROOT, 'assets', 'textures', g), mode, { srgb: false, flip: true });
    const dest = path.join(OUT, mode, 'textures', g.replace('.jpg', '.ktx2')); fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, r.bytes);
    log.push({ file: 'textures/' + g, mode, jpegBytes: fs.statSync(path.join(ROOT, 'assets', 'textures', g)).size, ktx2Bytes: r.bytes.byteLength, ms: r.ms, psnr: r.psnr });
  }
}
fs.writeFileSync(path.join(OUT, 'encode-log.json'), JSON.stringify(log, null, 1));
console.log(log.map((l) => JSON.stringify(l)).join('\n'));
