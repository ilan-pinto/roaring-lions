import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import fs from 'node:fs'; import path from 'node:path';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'draco3d.decoder': await draco3d.createDecoderModule()});
const root = process.argv[2];
function* walk(d){ for (const e of fs.readdirSync(d,{withFileTypes:true})){ const p=path.join(d,e.name); if(e.isDirectory()) yield* walk(p); else if(p.endsWith('.glb')) yield p; } }
const rows=[];
for (const f of walk(root)){
  const doc = await io.read(f);
  for (const t of doc.getRoot().listTextures()){
    const img=t.getImage(); const sz=t.getSize()||[0,0];
    const uses=[]; for (const mat of doc.getRoot().listMaterials()){ for(const [n,g] of [['base',mat.getBaseColorTexture()],['nrm',mat.getNormalTexture()],['mr',mat.getMetallicRoughnessTexture()],['occ',mat.getOcclusionTexture()],['emi',mat.getEmissiveTexture()]]) if(g===t) uses.push(n);}
    rows.push({file:path.relative(root,f),w:sz[0],h:sz[1],mime:t.getMimeType(),bytes:img.byteLength,uses:uses.join('+')});
  }
}
console.log(JSON.stringify(rows));
