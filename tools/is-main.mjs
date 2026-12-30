// tools/is-main.mjs
// The one entry-script test for tools (GH-2564, GH-2576). A script that runs its work only "when it is main" must
// compare like with like: import.meta.url is a percent-encoded URL of the REAL file (node realpaths the module it
// runs), while process.argv[1] is the path as typed, raw and possibly through a symlink. A hand-built
// `file://${argv[1]}`, or fileURLToPath(import.meta.url) === argv[1], is then false under a space, a hash, a percent
// sign, a non-ASCII letter or a symlinked folder, and the script exits 0 having done nothing: for a gate, a silent
// green. Plain Node with no dependencies, so a gate can import it before anything is installed.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A path's real form when it exists (symlinks resolved), else the path itself: a script being run exists, and a
 *  literal in a test need not. */
function real(p) {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

/** Is the module at `metaUrl` the script node was started with (`argv1`, i.e. process.argv[1])? */
export function isMain(metaUrl, argv1) {
  if (argv1 === undefined) return false;
  return real(fileURLToPath(metaUrl)) === real(resolve(argv1));
}
