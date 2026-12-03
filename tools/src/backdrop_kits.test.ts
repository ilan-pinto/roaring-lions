/**
 * GH-1402 S1: the backdrop kit registry (`tools/backdrop/kits.json`) is the one table, and every other copy of a kit
 * fact agrees with it. Design: `docs/superpowers/specs/2026-12-01-map-backdrops-design.md`, section 3 item 1.
 *
 * The copies: the runtime's textured opt-out and closed piece list (`textured-backdrop.ts`), the art gate's
 * (`validate_mesh_assets.py`: `TEXTURED_BACKDROP_EXEMPT`, `BACKDROP_PIECES`, `BACKDROP_ATLAS_PX`), the app's GLB
 * catalogue (`mesh-catalogue.ts`'s `BACKDROP_MESHES`) and the GLB on disk. A kit that is ruled but not built has no
 * copy anywhere, and must not grow one before its registry row says `built: true`.
 *
 * Falsification, run and watched (the commit message lists each): the wadi_halam_kit row removed from kits.json; a
 * cap changed in the registry; `built: false` on K1; `coastal_plain_kit` added to BACKDROP_MESHES; an atlas edge changed.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KIT_PIECES, TEXTURED_BACKDROP_KITS } from '../../packages/render/src/three/terrain/textured-backdrop';
import { BACKDROP_MESHES } from '../../packages/app/src/mesh-catalogue';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

export interface KitRow {
  label: string;
  built: boolean;
  grammar: string[];
  glb: string | null;
  shipped: string | null;
  textured: boolean;
  atlas_px: number;
  pieces: Record<string, number>;
}

/** Every other place a kit fact is written, read out of its own file. */
export interface KitCopies {
  runtimeTextured: readonly string[];
  runtimePieces: Readonly<Record<string, number>>;
  gateTextured: readonly string[];
  gatePieces: Readonly<Record<string, number>>;
  gateAtlasPx: number;
  catalogue: Readonly<Record<string, string>>;
  onDisk: (rel: string) => boolean;
}

const sorted = (xs: Iterable<string>): string[] => [...xs].sort();
const same = (a: Iterable<string>, b: Iterable<string>): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/** Every disagreement between the registry and a copy, or [] when they agree. */
export function kitProblems(kits: Readonly<Record<string, KitRow>>, c: KitCopies): string[] {
  const out: string[] = [];
  const ids = Object.keys(kits);
  if (ids.length === 0) return ['the registry names no kit'];
  const built = ids.filter((id) => kits[id].built);
  if (built.length === 0) out.push('the registry has no built kit');
  const texturedBuilt = built.filter((id) => kits[id].textured);
  if (!same(texturedBuilt, c.runtimeTextured)) out.push(`TEXTURED_BACKDROP_KITS is ${sorted(c.runtimeTextured)}, the registry's built textured kits are ${sorted(texturedBuilt)}`);
  if (!same(texturedBuilt, c.gateTextured)) out.push(`TEXTURED_BACKDROP_EXEMPT is ${sorted(c.gateTextured)}, the registry's built textured kits are ${sorted(texturedBuilt)}`);
  if (!same(built, Object.keys(c.catalogue))) out.push(`BACKDROP_MESHES names ${sorted(Object.keys(c.catalogue))}, the registry's built kits are ${sorted(built)}`);
  // One closed piece list today (the runtime and the gate keep a single dict): the union of the built kits' pieces.
  const union: Record<string, number> = {};
  for (const id of built) {
    for (const [p, cap] of Object.entries(kits[id].pieces)) {
      if (union[p] !== undefined && union[p] !== cap) out.push(`${p}: two built kits give it different caps`);
      union[p] = cap;
    }
  }
  if (JSON.stringify(Object.entries(union).sort()) !== JSON.stringify(Object.entries(c.runtimePieces).sort())) out.push("KIT_PIECES disagrees with the registry's pieces");
  if (JSON.stringify(Object.entries(union).sort()) !== JSON.stringify(Object.entries(c.gatePieces).sort())) out.push("BACKDROP_PIECES disagrees with the registry's pieces");
  for (const id of ids) {
    const k = kits[id];
    if (k.built) {
      if (k.glb !== `art/meshes/backdrop/${id}.glb`) out.push(`${id}: glb must be art/meshes/backdrop/${id}.glb (the id is the GLB's basename)`);
      else if (!c.onDisk(k.glb)) out.push(`${id}: ${k.glb} is not on disk`);
      if (c.catalogue[id] !== undefined && c.catalogue[id] !== k.shipped) out.push(`${id}: BACKDROP_MESHES ships ${c.catalogue[id]}, the registry says ${k.shipped}`);
      if (k.grammar.length === 0) out.push(`${id}: a built kit needs a grammar`);
      if (Object.keys(k.pieces).length === 0) out.push(`${id}: a built kit needs its piece list`);
      if (k.textured && k.atlas_px !== c.gateAtlasPx) out.push(`${id}: atlas ${k.atlas_px} px, the gate's BACKDROP_ATLAS_PX is ${c.gateAtlasPx}`);
    } else {
      if (k.glb !== null || k.shipped !== null) out.push(`${id}: not built, so no GLB path yet`);
      if (c.onDisk(`art/meshes/backdrop/${id}.glb`)) out.push(`${id}: a GLB is on disk, but the registry says not built`);
      if (k.grammar.length > 0 || Object.keys(k.pieces).length > 0) out.push(`${id}: not built, so no grammar or pieces yet`);
    }
    for (const g of k.grammar) if (g !== 'ns' && g !== 'ew') out.push(`${id}: grammar ${JSON.stringify(g)} is not ns or ew`);
  }
  return out;
}

export function readKitRegistry(): Record<string, KitRow> {
  return (JSON.parse(readFileSync(path.join(REPO, 'tools/backdrop/kits.json'), 'utf8')) as { kits: Record<string, KitRow> }).kits;
}

function realCopies(): KitCopies {
  const gate = readFileSync(path.join(REPO, 'tools/validate_mesh_assets.py'), 'utf8');
  const textured = /TEXTURED_BACKDROP_EXEMPT\s*=\s*\{([^}]*)\}/.exec(gate);
  const pieces = /BACKDROP_PIECES\s*=\s*\{([^}]*)\}/.exec(gate);
  const atlas = /BACKDROP_ATLAS_PX\s*=\s*(\d+)/.exec(gate);
  if (!textured || !pieces || !atlas) throw new Error('validate_mesh_assets.py: a backdrop table moved; update the parser');
  return {
    runtimeTextured: [...TEXTURED_BACKDROP_KITS],
    runtimePieces: KIT_PIECES,
    gateTextured: [...textured[1].matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]),
    gatePieces: Object.fromEntries([...pieces[1].matchAll(/"(bd_[a-z0-9_]+)":\s*(\d+)/g)].map((m) => [m[1], Number(m[2])])),
    gateAtlasPx: Number(atlas[1]),
    catalogue: BACKDROP_MESHES,
    onDisk: (rel) => existsSync(path.join(REPO, rel)),
  };
}

// Literal oracle: a two-kit registry and copies that agree with it, written out by hand.
const K1: KitRow = { label: 'K1', built: true, grammar: ['ns'], glb: 'art/meshes/backdrop/k1.glb', shipped: 'backdrop/k1.glb', textured: true, atlas_px: 2048, pieces: { bd_a: 10, bd_b: 20 } };
const K2: KitRow = { label: 'K2', built: false, grammar: [], glb: null, shipped: null, textured: true, atlas_px: 1024, pieces: {} };
const GOOD: KitCopies = {
  runtimeTextured: ['k1'],
  runtimePieces: { bd_a: 10, bd_b: 20 },
  gateTextured: ['k1'],
  gatePieces: { bd_b: 20, bd_a: 10 },
  gateAtlasPx: 2048,
  catalogue: { k1: 'backdrop/k1.glb' },
  onDisk: (rel) => rel === 'art/meshes/backdrop/k1.glb',
};

describe('kitProblems (literal fixtures)', () => {
  it('passes a registry its copies agree with', () => {
    expect(kitProblems({ k1: K1, k2: K2 }, GOOD)).toEqual([]);
  });
  it('names a built kit the registry lost', () => {
    expect(kitProblems({ k2: K2 }, GOOD).join('\n')).toMatch(/no built kit[\s\S]*TEXTURED_BACKDROP_KITS/);
  });
  it('names a cap that drifted on either side', () => {
    expect(kitProblems({ k1: { ...K1, pieces: { bd_a: 11, bd_b: 20 } } }, GOOD)).toEqual([
      "KIT_PIECES disagrees with the registry's pieces",
      "BACKDROP_PIECES disagrees with the registry's pieces",
    ]);
    expect(kitProblems({ k1: K1 }, { ...GOOD, gatePieces: { bd_a: 10 } })).toEqual(["BACKDROP_PIECES disagrees with the registry's pieces"]);
  });
  it('names an unbuilt kit that grew a copy, or a GLB', () => {
    expect(kitProblems({ k1: K1, k2: K2 }, { ...GOOD, catalogue: { ...GOOD.catalogue, k2: 'backdrop/k2.glb' } })[0]).toMatch(/BACKDROP_MESHES names k1,k2/);
    expect(kitProblems({ k1: K1, k2: K2 }, { ...GOOD, onDisk: () => true })).toEqual(['k2: a GLB is on disk, but the registry says not built']);
  });
  it('names a missing GLB, a wrong path, an atlas edge and a grammar', () => {
    expect(kitProblems({ k1: K1 }, { ...GOOD, onDisk: () => false })).toEqual(['k1: art/meshes/backdrop/k1.glb is not on disk']);
    expect(kitProblems({ k1: { ...K1, glb: 'art/meshes/k1.glb' } }, GOOD)[0]).toMatch(/basename/);
    expect(kitProblems({ k1: { ...K1, atlas_px: 1024 } }, GOOD)).toEqual(["k1: atlas 1024 px, the gate's BACKDROP_ATLAS_PX is 2048"]);
    expect(kitProblems({ k1: { ...K1, grammar: ['diag'] } }, GOOD)).toEqual(['k1: grammar "diag" is not ns or ew']);
  });
  it('is never vacuous', () => {
    expect(kitProblems({}, GOOD)).toEqual(['the registry names no kit']);
  });
});

describe('the shipped registry', () => {
  const kits = readKitRegistry();
  it('agrees with every copy', () => {
    expect(kitProblems(kits, realCopies())).toEqual([]);
  });
  it('holds the three ruled kits, K1 built (D2)', () => {
    expect(Object.keys(kits).sort()).toEqual(['coastal_plain_kit', 'escarpment_kit', 'wadi_halam_kit']);
    expect(Object.keys(kits).filter((k) => kits[k].built)).toEqual(['wadi_halam_kit']);
  });
});
