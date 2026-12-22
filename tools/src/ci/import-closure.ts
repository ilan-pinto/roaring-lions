// GH-2546 round 2: the static import closure of a set of entry files, for the CI tests that ask "which files does this job
// read" (tools/src/ci/scoped-paths.test.ts, tools/src/ci/sparse-checkout.test.ts). TypeScript's own pre-processor finds every
// `import`, `export ... from`, `require()` and `import()` with a literal specifier, and its module resolver resolves each one
// the way the repo's code is compiled (bundler resolution, so the workspace packages resolve through their `exports` to
// source). Files under node_modules are left out: they are the install, which the lockfile pins.
//
// What a closure cannot see is a file read at RUN time (`readFileSync`, a glob, a JSON a tool opens by path). The tests that
// use it say how they cover that: the data directories are outside every safe set, and the runtime reads were traced once
// (GH-2546 round 2's commit message) and are pinned as literal paths.
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

/** The repository root, real path. */
export const REPO_ROOT = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));

const OPTIONS: ts.CompilerOptions = {
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  module: ts.ModuleKind.ESNext,
  allowJs: true,
  resolveJsonModule: true,
  allowImportingTsExtensions: true,
};

export interface Closure {
  /** Every file reached, repo-relative with `/` separators, sorted. */
  readonly files: string[];
  /** Specifiers that resolved to nothing (and are not `node:` built-ins), as `<file> -> <specifier>`. */
  readonly unresolved: string[];
}

/** The import closure of `entries` (repo-relative paths). */
export function importClosure(entries: readonly string[], root: string = REPO_ROOT): Closure {
  const seen = new Set<string>();
  const unresolved = new Set<string>();
  const stack = entries.map((e) => realpathSync(path.join(root, e)));
  while (stack.length > 0) {
    const file = stack.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const info = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const imp of info.importedFiles) {
      const resolved = ts.resolveModuleName(imp.fileName, file, OPTIONS, ts.sys).resolvedModule;
      if (!resolved) {
        if (!imp.fileName.startsWith('node:')) unresolved.add(`${path.relative(root, file)} -> ${imp.fileName}`);
        continue;
      }
      const real = realpathSync(resolved.resolvedFileName);
      if (real.split(path.sep).includes('node_modules')) continue;
      stack.push(real);
    }
  }
  const files = [...seen].map((f) => path.relative(root, f).split(path.sep).join('/')).sort();
  return { files, unresolved: [...unresolved].sort() };
}
