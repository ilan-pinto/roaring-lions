// GH-3223: which files `perf:affordable` reads. Split out of `affordable-set-report.ts`, which runs on import, so a test
// can drive it. A wrong folder reads full-size pictures, about four times what a half-size mission loads, so nothing
// here is allowed to go by unsaid.

export const FULL_PICTURES = 'assets/meshes';
/** GH-3179: where the half-size copies a mission loads are. */
export const HALF_PICTURES = 'assets/meshes-half';

export function parseReportArgs(
  argv: readonly string[],
  isFolder: (path: string) => boolean
): { meshes: string; mission: string | undefined } {
  let meshes = FULL_PICTURES;
  let mission: string | undefined;
  for (const a of argv) {
    if (a === '--') continue;
    if (a.startsWith('--meshes=')) meshes = a.slice('--meshes='.length).replace(/\/+$/, '');
    else if (a.startsWith('--mission=')) mission = a.slice('--mission='.length);
    else throw new Error(`unknown argument ${a}: perf:affordable takes --meshes=<folder> and --mission=<id>`);
  }
  if (!isFolder(meshes)) throw new Error(`--meshes: no such folder, ${meshes}`);
  return { meshes, mission };
}

/** The chosen folder's copy of one mesh, else the full-size file. */
export function pictureFile(meshes: string, file: string, exists: (path: string) => boolean): string {
  const copy = `${meshes}/${file}`;
  return exists(copy) ? copy : `${FULL_PICTURES}/${file}`;
}

export function sourceLine(meshes: string, readFull: readonly string[], halfExists: boolean): string {
  const lines = [`Pictures read from ${meshes}/.`];
  if (readFull.length > 0) {
    lines.push(`No copy there, so read full size from ${FULL_PICTURES}/ (${readFull.length} types): ${[...readFull].sort().join(', ')}.`);
  }
  if (meshes === FULL_PICTURES && halfExists) {
    lines.push(`WARNING: ${HALF_PICTURES}/ exists and missions load it: pass --meshes=${HALF_PICTURES}.`);
  }
  return lines.join('\n');
}
