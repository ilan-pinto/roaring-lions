/**
 * The shipped mixer, served to a bare headless page: what `pnpm audio:mix` (AU-4) and `pnpm trailer:audio` (GH-2952) share.
 *
 * `packages/render/src/audio.ts` and the modules it imports are type-stripped as they are and served under
 * `http://mix.test/`, with `@lions/sim` replaced by a module carrying only the sim's constants the mixer reads. The imports are
 * rewritten by `rewriteAudioImports` (mix-modules.ts), which throws on one it has no served path for, so a new import in
 * audio.ts fails here in node, not in the browser.
 */
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, normalize, sep } from 'node:path';
import { FIRE_SUPPORT, FS_AIR_STRIKE, FS_MORTAR_BARRAGE, WEAPON_CLASS } from '@lions/sim';
import { rewriteAudioImports } from './mix-modules';

/** The stub page's origin; the mixer module is `${MIX_ORIGIN}/audio.js` and the clips are under `${MIX_ORIGIN}/audio/`. */
export const MIX_ORIGIN = 'http://mix.test';

/** Served path -> JavaScript, for every module the mixer imports. */
export function servedAudioModules(root: string): Readonly<Record<string, string>> {
  const src = (file: string): string => readFileSync(join(root, 'packages/render/src', file), 'utf8');
  const served = (file: string): string => rewriteAudioImports(stripTypeScriptTypes(src(file)));
  return {
    '/audio.js': served('audio.ts'),
    '/radio.js': stripTypeScriptTypes(src('radio.ts')),
    '/relation.js': stripTypeScriptTypes(src('relation.ts')),
    '/engines.js': served('engines.ts'),
    // GH-782: the support modules read the sim's fire-support table and profile indices.
    '/support-voices.js': served('support-voices.ts'),
    '/support-air.js': served('three/support-air.ts'),
    '/project.js': served('project.ts'),
    '/frame-state.js': served('three/units/frame-state.ts'),
    '/sim.js':
      `export const WEAPON_CLASS = ${JSON.stringify(WEAPON_CLASS)};\n` +
      `export const FS_AIR_STRIKE = ${FS_AIR_STRIKE};\n` +
      `export const FS_MORTAR_BARRAGE = ${FS_MORTAR_BARRAGE};\n` +
      `export const FIRE_SUPPORT = ${JSON.stringify(FIRE_SUPPORT)};\n`,
  };
}

/** A clip under `assets/audio/`, by its URL path below `/audio/`; null outside that directory or for no such file. */
export function serveAudioFile(root: string, urlPath: string): Buffer | null {
  const rel = normalize(decodeURIComponent(urlPath)).replace(/^[/\\]+/, '');
  const base = join(root, 'assets', 'audio');
  const full = join(base, rel);
  if (!full.startsWith(base + sep)) return null;
  try {
    return readFileSync(full);
  } catch {
    return null;
  }
}

/** A WAV file: 16-bit PCM or 32-bit float, channels interleaved. */
export function wav(channels: Float32Array[], sampleRate: number, bits: 16 | 32): Buffer {
  const n = channels[0]?.length ?? 0;
  const ch = channels.length;
  const bps = bits / 8;
  const b = Buffer.alloc(44 + n * ch * bps);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * ch * bps, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(bits === 32 ? 3 : 1, 20);
  b.writeUInt16LE(ch, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * ch * bps, 28);
  b.writeUInt16LE(ch * bps, 32);
  b.writeUInt16LE(bits, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * ch * bps, 40);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = channels[c]?.[i] ?? 0;
      if (bits === 32) b.writeFloatLE(v, o);
      else b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), o);
      o += bps;
    }
  }
  return b;
}
