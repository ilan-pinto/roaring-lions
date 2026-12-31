/**
 * GH-1402 S1: the backdrop kit registry (`tools/backdrop/kits.json`) is the one table, and every other copy of a kit
 * fact agrees with it. Design: `docs/superpowers/specs/2026-12-01-map-backdrops-design.md`, section 3 item 1.
 *
 * The copies: the runtime's textured opt-out and closed piece list (`textured-backdrop.ts`), the art gate's tables
 * AS LOADED (`validate_mesh_assets.py`'s `BACKDROP_KITS` and `TEXTURED_BACKDROP_EXEMPT`, read out of a child python3:
 * since GH-1402 S2 the gate builds them from this registry, and this proves it does), the app's GLB catalogue
 * (`mesh-catalogue.ts`'s `BACKDROP_MESHES`) and the GLB on disk. A kit that is ruled but not built has no
 * copy anywhere, and must not grow one before its registry row says `built: true`.
 *
 * Falsification, run and watched (the commit messages list each): the wadi_halam_kit row removed from kits.json; a
 * cap changed in the registry; `built: false` on K1; `coastal_plain_kit` added to BACKDROP_MESHES; an atlas edge changed;
 * (S2) the gate's loader skipping `no_lod1`, or keeping an unbuilt row; a `no_lod1` piece outside the piece list.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BACKDROP_KIT_PIECES, TEXTURED_BACKDROP_KITS } from '../../packages/render/src/three/terrain/textured-backdrop';
import { BACKDROP_MESHES } from '../../packages/app/src/mesh-catalogue';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

export interface KitRow {
  label: string;
  built: boolean;
  grammar: string[];
  /** GH-3308: which slot grammar lays the kit out; absent, `valley`. */
  layout?: string;
  /** GH-3308: the `backdrop.fog_edge` a fresh block of this kit starts with (tiles); absent, none. */
  fog_edge?: number;
  glb: string | null;
  shipped: string | null;
  textured: boolean;
  atlas_px: number;
  no_lod1: string[];
  pieces: Record<string, number>;
}

/** One kit as the art gate loaded it (`load_backdrop_kits`). */
export interface GateKit {
  pieces: Record<string, number>;
  no_lod1: string[];
  atlas_px: number;
  textured: boolean;
}

/** Every other place a kit fact is written, read out of its own file. */
export interface KitCopies {
  runtimeTextured: readonly string[];
  runtimePieces: Readonly<Record<string, Readonly<Record<string, number>>>>;
  gateTextured: readonly string[];
  gateKits: Readonly<Record<string, GateKit>>;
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
  // GH-3308: the runtime keeps one closed list per kit, so each built kit is compared with its own.
  const flat = (list: Readonly<Record<string, number>>): string => JSON.stringify(Object.entries(list).sort());
  if (!same(built, Object.keys(c.runtimePieces))) out.push(`BACKDROP_KIT_PIECES names ${sorted(Object.keys(c.runtimePieces))}, the registry's built kits are ${sorted(built)}`);
  for (const id of built) {
    const mine = c.runtimePieces[id];
    if (mine !== undefined && flat(mine) !== flat(kits[id].pieces)) out.push(`${id}: BACKDROP_KIT_PIECES disagrees with the registry's pieces`);
  }
  if (!same(built, Object.keys(c.gateKits))) out.push(`the gate loaded kits ${sorted(Object.keys(c.gateKits))}, the registry's built kits are ${sorted(built)}`);
  for (const id of ids) {
    const k = kits[id];
    if (k.built) {
      if (k.glb !== `art/meshes/backdrop/${id}.glb`) out.push(`${id}: glb must be art/meshes/backdrop/${id}.glb (the id is the GLB's basename)`);
      else if (!c.onDisk(k.glb)) out.push(`${id}: ${k.glb} is not on disk`);
      if (c.catalogue[id] !== undefined && c.catalogue[id] !== k.shipped) out.push(`${id}: BACKDROP_MESHES ships ${c.catalogue[id]}, the registry says ${k.shipped}`);
      if (k.grammar.length === 0) out.push(`${id}: a built kit needs a grammar`);
      if (Object.keys(k.pieces).length === 0) out.push(`${id}: a built kit needs its piece list`);
      const g = c.gateKits[id];
      if (g !== undefined) {
        const want: GateKit = { pieces: k.pieces, no_lod1: [...k.no_lod1].sort(), atlas_px: k.atlas_px, textured: k.textured };
        const got: GateKit = { pieces: g.pieces, no_lod1: [...g.no_lod1].sort(), atlas_px: g.atlas_px, textured: g.textured };
        for (const f of ['pieces', 'no_lod1', 'atlas_px', 'textured'] as const) {
          const norm = (v: unknown): string => JSON.stringify(v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).sort() : v);
          if (norm(want[f]) !== norm(got[f])) out.push(`${id}: the gate loaded ${f} ${norm(got[f])}, the registry says ${norm(want[f])}`);
        }
      }
      for (const p of k.no_lod1) if (k.pieces[p] === undefined) out.push(`${id}: no_lod1 names ${p}, which is not one of its pieces`);
    } else {
      if (k.glb !== null || k.shipped !== null) out.push(`${id}: not built, so no GLB path yet`);
      if (c.onDisk(`art/meshes/backdrop/${id}.glb`)) out.push(`${id}: a GLB is on disk, but the registry says not built`);
      if (k.grammar.length > 0 || Object.keys(k.pieces).length > 0 || k.no_lod1.length > 0) out.push(`${id}: not built, so no grammar or pieces yet`);
    }
    if (k.layout !== undefined && k.layout !== 'valley' && k.layout !== 'hills') out.push(`${id}: layout ${JSON.stringify(k.layout)} is not valley or hills`);
    if (k.fog_edge !== undefined && !(k.fog_edge >= 0.5 && k.fog_edge <= 16)) out.push(`${id}: fog_edge ${k.fog_edge} is outside 0.5-16 tiles`);
    for (const g of k.grammar) if (g !== 'ns' && g !== 'ew') out.push(`${id}: grammar ${JSON.stringify(g)} is not ns or ew`);
  }
  return out;
}

export function readKitRegistry(): Record<string, KitRow> {
  return (JSON.parse(readFileSync(path.join(REPO, 'tools/backdrop/kits.json'), 'utf8')) as { kits: Record<string, KitRow> }).kits;
}

function realCopies(): KitCopies {
  const dump = execFileSync(
    'python3',
    [
      '-c',
      'import sys, json; sys.path.insert(0, sys.argv[1]); import validate_mesh_assets as v; ' +
        'print(json.dumps({"exempt": sorted(v.TEXTURED_BACKDROP_EXEMPT), "kits": {k: {"pieces": r["pieces"], "no_lod1": sorted(r["no_lod1"]), "atlas_px": r["atlas_px"], "textured": r["textured"]} for k, r in v.BACKDROP_KITS.items()}}))',
      path.join(REPO, 'tools'),
    ],
    { cwd: REPO, encoding: 'utf8' }
  );
  const gate = JSON.parse(dump) as { exempt: string[]; kits: Record<string, GateKit> };
  return {
    runtimeTextured: [...TEXTURED_BACKDROP_KITS],
    runtimePieces: BACKDROP_KIT_PIECES,
    gateTextured: gate.exempt,
    gateKits: gate.kits,
    catalogue: BACKDROP_MESHES,
    onDisk: (rel) => existsSync(path.join(REPO, rel)),
  };
}

// Literal oracle: a two-kit registry and copies that agree with it, written out by hand.
const K1: KitRow = { label: 'K1', built: true, grammar: ['ns'], glb: 'art/meshes/backdrop/k1.glb', shipped: 'backdrop/k1.glb', textured: true, atlas_px: 2048, no_lod1: ['bd_b'], pieces: { bd_a: 10, bd_b: 20 } };
const K2: KitRow = { label: 'K2', built: false, grammar: [], glb: null, shipped: null, textured: true, atlas_px: 1024, no_lod1: [], pieces: {} };
const GOOD: KitCopies = {
  runtimeTextured: ['k1'],
  runtimePieces: { k1: { bd_a: 10, bd_b: 20 } },
  gateTextured: ['k1'],
  gateKits: { k1: { pieces: { bd_b: 20, bd_a: 10 }, no_lod1: ['bd_b'], atlas_px: 2048, textured: true } },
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
    const drift = kitProblems({ k1: { ...K1, pieces: { bd_a: 11, bd_b: 20 } } }, GOOD);
    expect(drift[0]).toBe("k1: BACKDROP_KIT_PIECES disagrees with the registry's pieces");
    expect(drift[1]).toMatch(/^k1: the gate loaded pieces .*bd_a",10.* the registry says .*bd_a",11/);
    const gateKits = { k1: { ...GOOD.gateKits.k1, pieces: { bd_a: 10 } } };
    expect(kitProblems({ k1: K1 }, { ...GOOD, gateKits })).toEqual(['k1: the gate loaded pieces [["bd_a",10]], the registry says [["bd_a",10],["bd_b",20]]']);
  });
  it('names an unbuilt kit that grew a copy, or a GLB', () => {
    expect(kitProblems({ k1: K1, k2: K2 }, { ...GOOD, catalogue: { ...GOOD.catalogue, k2: 'backdrop/k2.glb' } })[0]).toMatch(/BACKDROP_MESHES names k1,k2/);
    expect(kitProblems({ k1: K1, k2: K2 }, { ...GOOD, onDisk: () => true })).toEqual(['k2: a GLB is on disk, but the registry says not built']);
  });
  it('names a missing GLB, a wrong path, an atlas edge and a grammar', () => {
    expect(kitProblems({ k1: K1 }, { ...GOOD, onDisk: () => false })).toEqual(['k1: art/meshes/backdrop/k1.glb is not on disk']);
    expect(kitProblems({ k1: { ...K1, glb: 'art/meshes/k1.glb' } }, GOOD)[0]).toMatch(/basename/);
    expect(kitProblems({ k1: { ...K1, atlas_px: 1024 } }, GOOD)).toEqual(['k1: the gate loaded atlas_px 2048, the registry says 1024']);
    expect(kitProblems({ k1: { ...K1, grammar: ['diag'] } }, GOOD)).toEqual(['k1: grammar "diag" is not ns or ew']);
  });
  it("names a gate that loaded another kit set, another LOD1 rule, or a no_lod1 piece the kit lacks (S2)", () => {
    expect(kitProblems({ k1: K1 }, { ...GOOD, gateKits: {} })).toEqual(['the gate loaded kits , the registry\'s built kits are k1']);
    const noLod = { k1: { ...GOOD.gateKits.k1, no_lod1: [] } };
    expect(kitProblems({ k1: K1 }, { ...GOOD, gateKits: noLod })).toEqual(['k1: the gate loaded no_lod1 [], the registry says ["bd_b"]']);
    const gateK1 = { k1: { ...GOOD.gateKits.k1, no_lod1: ['bd_b', 'bd_z'] } };
    expect(kitProblems({ k1: { ...K1, no_lod1: ['bd_b', 'bd_z'] } }, { ...GOOD, gateKits: gateK1 })).toEqual(['k1: no_lod1 names bd_z, which is not one of its pieces']);
  });
  it('names a kit whose list the runtime lacks, and lets two kits cap one name apart (GH-3308)', () => {
    const K3: KitRow = { ...K1, glb: 'art/meshes/backdrop/k3.glb', shipped: 'backdrop/k3.glb', pieces: { bd_a: 99, bd_b: 20 } };
    const both: KitCopies = {
      runtimeTextured: ['k1', 'k3'],
      runtimePieces: { ...GOOD.runtimePieces, k3: { bd_a: 99, bd_b: 20 } },
      gateTextured: ['k1', 'k3'],
      gateKits: { ...GOOD.gateKits, k3: { ...GOOD.gateKits.k1, pieces: { bd_a: 99, bd_b: 20 } } },
      catalogue: { k1: 'backdrop/k1.glb', k3: 'backdrop/k3.glb' },
      onDisk: () => true,
    };
    expect(kitProblems({ k1: K1, k3: K3 }, both)).toEqual([]);
    expect(kitProblems({ k1: K1, k3: K3 }, { ...both, runtimePieces: GOOD.runtimePieces })).toEqual(["BACKDROP_KIT_PIECES names k1, the registry's built kits are k1,k3"]);
  });
  it('names a slot grammar or a fog edge nobody can draw (GH-3308)', () => {
    expect(kitProblems({ k1: { ...K1, layout: 'hills', fog_edge: 8 } }, GOOD)).toEqual([]);
    expect(kitProblems({ k1: { ...K1, layout: 'ring', fog_edge: 40 } }, GOOD)).toEqual(['k1: layout "ring" is not valley or hills', 'k1: fog_edge 40 is outside 0.5-16 tiles']);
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
  it('holds the three ruled kits and the limestone hills (GH-3308), K1 and the hills built', () => {
    expect(Object.keys(kits).sort()).toEqual(['coastal_plain_kit', 'escarpment_kit', 'limestone_hills_kit', 'wadi_halam_kit']);
    expect(Object.keys(kits).filter((k) => kits[k].built).sort()).toEqual(['limestone_hills_kit', 'wadi_halam_kit']);
  });
});
