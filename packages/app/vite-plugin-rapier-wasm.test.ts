/**
 * GH-1874: the Rapier the app serves holds no inlined WASM. Before this, the menu after a mission kept the compat
 * build's 3.95 MiB base64 literal and its 4.37 MB module source for the page's life (heap-snapshot diff, menu against
 * the menu after umm_zeitoun_4), and dev's memory job failed the leak row at +28.9%.
 *
 * Read against the REAL package file in node_modules, never a fixture, and the byte identity is checked against the
 * shipped `.wasm` by hash: the literal's bytes are decoded here, not imported from the plugin.
 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRapierEntry, rapierWasmPlugin, rewriteRapierWasm } from './vite-plugin-rapier-wasm';

// The render package's own dependency, through its symlink (the package's `exports` hides `package.json`).
const ENTRY = realpathSync(fileURLToPath(new URL('../render/node_modules/@dimforge/rapier3d-deterministic-compat/dist/rapier.mjs', import.meta.url)));
const WASM = path.join(path.dirname(ENTRY), 'rapier_wasm3d_bg.wasm');
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

describe('GH-1874: Rapier fetches its WASM; the page keeps no base64 copy', () => {
  const source = readFileSync(ENTRY, 'utf8');

  it('the shipped .wasm is byte for byte the binary the package inlines (so the swap moves no physics)', () => {
    const lit = /"(AGFzbQ[A-Za-z0-9+/=]+)"/.exec(source);
    expect(lit, 'no inlined wasm literal in the package').not.toBeNull();
    const inlined = Buffer.from(lit![1], 'base64');
    const file = readFileSync(WASM);
    expect(inlined.length).toBe(3_105_893);
    expect(sha(inlined)).toBe(sha(file));
  });

  it('the served module has no inlined WASM, fetches the file beside it, and is a fraction of the size', () => {
    expect(isRapierEntry(ENTRY)).toBe(true);
    const out = rewriteRapierWasm(source, readFileSync(WASM));
    expect(out).not.toMatch(/AGFzbQ/);
    expect(out).toContain('new URL("./rapier_wasm3d_bg.wasm", import.meta.url)');
    expect(source.length).toBeGreaterThan(4_000_000);
    expect(out.length).toBeLessThan(300_000);
  });

  it('a package whose shape moved is refused, never served half-rewritten', () => {
    const bytes = Buffer.from('AGFzbQEAAAA=', 'base64');
    expect(() => rewriteRapierWasm('export const x = 1;', bytes)).toThrow(/found 0/);
    const one = 'a.toByteArray("AGFzbQEAAAA=").buffer';
    expect(() => rewriteRapierWasm(`${one};${one}`, bytes)).toThrow(/found 2/);
    expect(rewriteRapierWasm(one, bytes)).toContain('new URL(');
  });

  it('a shipped .wasm that is not the inlined binary is refused at transform time (so a green build proves the bytes)', () => {
    const file = readFileSync(WASM);
    const wrong = Buffer.from(file);
    wrong[wrong.length - 1] ^= 1;
    expect(() => rewriteRapierWasm(source, wrong)).toThrow(/is not the inlined binary/);
    expect(() => rewriteRapierWasm(source, file.subarray(0, file.length - 1))).toThrow(/is not the inlined binary/);
  });

  it('the plugin hook itself rewrites the real module, runs before the others, and leaves every other module alone', () => {
    const plugin = rapierWasmPlugin();
    expect(plugin.enforce).toBe('pre');
    const hook = plugin.transform as (code: string, id: string) => { code: string } | null;
    const out = hook.call({}, source, `${ENTRY}?v=1`);
    expect(out?.code).toContain('new URL("./rapier_wasm3d_bg.wasm", import.meta.url)');
    expect(out?.code).not.toMatch(/AGFzbQ/);
    expect(hook.call({}, 'export const a = 1;', '/x/node_modules/three/build/three.module.js')).toBeNull();
  });

  it('the app registers the plugin and serves Rapier unbundled in dev (or the transform never sees it)', () => {
    const cfg = readFileSync(new URL('./vite.config.ts', import.meta.url), 'utf8');
    expect(cfg).toMatch(/^\s*rapierWasmPlugin\(\),$/m);
    expect(cfg).toMatch(/optimizeDeps:\s*\{\s*exclude:\s*\[RAPIER_PACKAGE\]\s*\}/);
    expect(isRapierEntry('/x/node_modules/three/build/three.module.js')).toBe(false);
  });
});
