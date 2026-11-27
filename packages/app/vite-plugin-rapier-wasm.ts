// GH-1874: Rapier's WASM is fetched as a file, not decoded from a base64 literal kept in the JS heap for the page's life.
//
// `@dimforge/rapier3d-deterministic-compat` (pinned at exactly 0.21.0, GH-1223) inlines its 3.1 MB `.wasm` as ONE
// base64 string literal inside its `init` (`module_or_path: X.toByteArray("AGFzbQ...").buffer`). An ES module is never
// unloaded, so once the first ragdoll loads Rapier, the menu holds that literal (3.95 MiB) and the 4.37 MB module source
// around it (V8 keeps a script's source) for the rest of the page, whatever a mission's disposer frees. That was most of
// the +28.9% the menu read after umm_zeitoun_4 in dev's memory job (run 46000373915), measured by a heap-snapshot diff of
// the first menu against the menu after the mission (`pnpm perf:memory -- --heap-snapshots=<dir>`).
//
// The same package ships the identical binary beside the module, `dist/rapier_wasm3d_bg.wasm` (byte for byte: pinned by
// `vite-plugin-rapier-wasm.test.ts`). This rewrites that one argument to `new URL('./rapier_wasm3d_bg.wasm',
// import.meta.url)`, which wasm-bindgen's init fetches and instantiates: same bytes, same physics, same package and pin,
// and no literal. Vite resolves the URL in the dev server and emits the file as an asset in a build. Dev serves the module
// unbundled (`optimizeDeps.exclude`), or the optimiser would bundle it past this transform and move the URL's base.
//
// If a version bump changes the shape, the transform THROWS: Rapier is never served half-rewritten, and never silently
// back on the literal. It also THROWS when the shipped `.wasm` is not byte for byte the inlined binary, so a green build
// is itself the proof that no physics moved (the check runs in every dev and build transform, not only in the spec).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

export const RAPIER_PACKAGE = '@dimforge/rapier3d-deterministic-compat';
export const RAPIER_WASM_FILE = 'rapier_wasm3d_bg.wasm';

/** The module this rewrites: the compat package's ESM entry. */
const RAPIER_ENTRY = /[\\/]@dimforge[\\/]rapier3d-deterministic-compat[\\/]dist[\\/]rapier\.mjs$/;

/** The inlined argument: `<ident>.toByteArray("<base64 of a wasm binary>").buffer`. `AGFzbQ` is base64 for `\0asm`. */
export const INLINED_WASM = /[A-Za-z_$][\w$]*\.toByteArray\("(AGFzbQ[A-Za-z0-9+/=]*)"\)\.buffer/g;

/**
 * `code` with the inlined WASM replaced by a URL to the shipped file. Throws unless there is exactly one literal, and
 * unless `shipped` (the bytes of the `.wasm` beside the module) is exactly the binary that literal decodes to.
 */
export function rewriteRapierWasm(code: string, shipped: Uint8Array): string {
  const hits = [...code.matchAll(INLINED_WASM)];
  if (hits.length !== 1) {
    throw new Error(`${RAPIER_PACKAGE}: expected exactly one inlined WASM literal in dist/rapier.mjs, found ${hits.length} (did the package change?)`);
  }
  const inlined = Buffer.from(hits[0]?.[1] ?? '', 'base64');
  if (!inlined.equals(Buffer.from(shipped.buffer, shipped.byteOffset, shipped.byteLength))) {
    throw new Error(`${RAPIER_PACKAGE}: dist/${RAPIER_WASM_FILE} (${shipped.byteLength} bytes) is not the inlined binary (${inlined.length} bytes); refusing to swap them`);
  }
  return code.replace(INLINED_WASM, `new URL(${JSON.stringify(`./${RAPIER_WASM_FILE}`)}, import.meta.url)`);
}

export function isRapierEntry(id: string): boolean {
  return RAPIER_ENTRY.test(id.split('?')[0] ?? id);
}

export function rapierWasmPlugin(): Plugin {
  return {
    name: 'lions:rapier-wasm',
    enforce: 'pre',
    transform(code, id) {
      if (!isRapierEntry(id)) return null;
      const file = id.split('?')[0] ?? id;
      return { code: rewriteRapierWasm(code, readFileSync(path.join(path.dirname(file), RAPIER_WASM_FILE))), map: null };
    },
  };
}
