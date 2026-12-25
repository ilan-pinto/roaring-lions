// GH-2817, the last step of `pnpm validate:meshes`: `mesh_normals.ts` over every GLB, source and shipped. Paths given
// as arguments are read instead (to watch it go red on one file).
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { meshIO, posedFaults, storedFaults } from './mesh_normals';

const ROOTS = ['art/meshes', 'assets/meshes'].map((r) => fileURLToPath(new URL(`../../${r}/`, import.meta.url)));

async function main(): Promise<void> {
  const given = process.argv.slice(2);
  const walked = ROOTS.map((root) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.glb'))
      .sort()
      .map((f) => root + f),
  );
  // a gate that walks nothing passes everything
  if (given.length === 0 && walked.some((files) => files.length < 100)) throw new Error(`mesh normals: found only ${walked.map((f) => f.length).join(' and ')} GLBs`);
  const files = given.length > 0 ? given : walked.flat();
  const io = await meshIO();
  let failed = 0;
  for (const file of files) {
    const doc = await io.read(file);
    const faults = [...storedFaults(doc), ...posedFaults(doc)];
    if (faults.length > 0) failed++;
    for (const fault of faults) console.log(`FAIL ${file}: ${fault}`);
  }
  console.log(failed === 0 ? `mesh normals gate passed: ${files.length} GLBs, stored and posed` : `mesh normals gate FAILED: ${failed} of ${files.length} GLBs`);
  process.exitCode = failed === 0 ? 0 : 1;
}

void main();
