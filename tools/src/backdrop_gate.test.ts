/**
 * `pnpm validate:meshes`'s backdrop-kit gate (`check_backdrop_meshes` in
 * `tools/validate_mesh_assets.py`, GH-161) can fail.
 *
 * A gate that has only ever passed is evidence about the gate, not about the
 * thing it guards (CLAUDE.md, "Every check gets an input that makes it fail").
 * Each case below hands the REAL function a copy of the shipped kit GLB with
 * one defect constructed in it and requires the named complaint:
 *
 *   the shipped file ........................ passes (non-vacuous: it also names the exempt kit)
 *   its texture stripped .................... "must ship exactly one material/image/texture"
 *   the same file under an unlisted kit id ... "is not in TEXTURED_BACKDROP_EXEMPT"
 *   a node without rl_textured .............. "does not declare rl_textured"
 *   a node naming a piece outside the list ... "outside the closed piece list"
 *   a piece named twice (and one missing) .... "appears 2 times" / "no mesh node for piece"
 *   a piece over its triangle cap ............ "over its cap"
 *   a piece with no LOD1 twin ................ "has no LOD1 twin"
 *   an LOD1 as big as its main mesh .......... "over 40% of its main mesh"
 *   an LOD1 of the olive ..................... "the olive has no LOD1"
 *   an atlas that is not 2048 x 2048 ......... "the atlas is"
 *   malformed olives ......................... "malformed rl_olives"
 *
 * The function is stdlib-only and called in a child `python3`, so this runs
 * wherever `pnpm test` does.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const SHIPPED = path.join(REPO, 'art', 'meshes', 'backdrop', 'wadi_halam_kit.glb');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'rl-backdrop-gate-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Glb {
  json: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  bin: Buffer;
}

function parse(buf: Buffer): Glb {
  let at = 12;
  let json: Glb['json'] = {};
  let bin = Buffer.alloc(0);
  while (at < buf.readUInt32LE(8)) {
    const len = buf.readUInt32LE(at);
    const type = buf.readUInt32LE(at + 4);
    const body = buf.subarray(at + 8, at + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(body.toString('utf8'));
    else if (type === 0x004e4942) bin = Buffer.from(body);
    at += 8 + len;
  }
  return { json, bin };
}

function pack(g: Glb): Buffer {
  const j = Buffer.from(JSON.stringify(g.json), 'utf8');
  const jp = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
  const bp = Buffer.concat([g.bin, Buffer.alloc((4 - (g.bin.length % 4)) % 4, 0)]);
  const total = 12 + 8 + jp.length + 8 + bp.length;
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(total, 8);
  const ch = (len: number, type: number): Buffer => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([head, ch(jp.length, 0x4e4f534a), jp, ch(bp.length, 0x004e4942), bp]);
}

const shipped = readFileSync(SHIPPED);

/** Writes `<scratch>/<case>/<kit>.glb` from a mutated copy of the shipped file and runs the real gate on it. */
/** GH-3308: the registry holds a second built kit, whose missing file is a failure of its own: every scratch directory gets it whole. */
const HILLS = path.join(REPO, 'art', 'meshes', 'backdrop', 'limestone_hills_kit.glb');
const withHills = (dir: string): void => copyFileSync(HILLS, path.join(dir, 'limestone_hills_kit.glb'));

function gate(name: string, mutate: (g: Glb) => void, kit = 'wadi_halam_kit'): { failures: string[]; textured: string[] } {
  const g = parse(shipped);
  mutate(g);
  const dir = path.join(scratch, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${kit}.glb`), pack(g));
  withHills(dir);
  const out = execFileSync(
    'python3',
    ['-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import validate_mesh_assets as v; print(json.dumps(v.check_backdrop_meshes(sys.argv[2])))', path.join(REPO, 'tools'), dir],
    { encoding: 'utf8' }
  );
  const [failures, textured] = JSON.parse(out) as [string[], string[]];
  return { failures, textured };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The main (LOD0) mesh nodes, then the LOD1 twins. */
const meshNodes = (g: Glb): Record<string, any>[] => g.json.nodes.filter((n: Record<string, any>) => n.mesh !== undefined && n.extras?.rl_lod === undefined);
const lod1Nodes = (g: Glb): Record<string, any>[] => g.json.nodes.filter((n: Record<string, any>) => n.mesh !== undefined && n.extras?.rl_lod === 1);
/* eslint-enable @typescript-eslint/no-explicit-any */
const mention = (r: { failures: string[] }, re: RegExp): boolean => r.failures.some((f) => re.test(f));

describe('check_backdrop_meshes', () => {
  it('passes the shipped kit, and names it as NOT palette-checked', () => {
    const r = gate('shipped', () => {});
    expect(r.failures).toEqual([]);
    expect(r.textured).toEqual(['limestone_hills_kit.glb', 'wadi_halam_kit.glb']);
  });

  it('fails when a listed kit has no file at all (an empty directory is not a pass)', () => {
    const dir = path.join(scratch, 'empty');
    mkdirSync(dir, { recursive: true });
    const out = execFileSync(
      'python3',
      ['-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import validate_mesh_assets as v; print(json.dumps(v.check_backdrop_meshes(sys.argv[2])))', path.join(REPO, 'tools'), dir],
      { encoding: 'utf8' }
    );
    const [failures] = JSON.parse(out) as [string[], string[]];
    expect(failures.some((f) => /'wadi_halam_kit' is in TEXTURED_BACKDROP_EXEMPT but art\/meshes\/backdrop\/ has no such file/.test(f))).toBe(true);
  });

  it('fails a mesh with two primitives (the loader reads one mesh per node)', () => {
    const r = gate('two-primitives', (g) => {
      const n = meshNodes(g)[0];
      const prims = g.json.meshes[n.mesh].primitives;
      prims.push({ ...prims[0] });
    });
    expect(mention(r, /has 2 primitives/)).toBe(true);
  });

  it('fails a kit whose atlas was lost', () => {
    const r = gate('no-texture', (g) => {
      delete g.json.images;
      delete g.json.textures;
      for (const m of g.json.materials) delete m.pbrMetallicRoughness.baseColorTexture;
    });
    expect(mention(r, /must ship exactly one material\/image\/texture, but carries 1\/0\/0/)).toBe(true);
  });

  it('fails a kit that ships a second material', () => {
    const r = gate('two-materials', (g) => g.json.materials.push({ ...g.json.materials[0], name: 'extra' }));
    expect(mention(r, /carries 2\/1\/1/)).toBe(true);
  });

  it('fails a textured GLB in this directory that is not on the list', () => {
    const r = gate('unlisted', () => {}, 'some_other_kit');
    expect(mention(r, /carries 1 material\(s\), 1 image\(s\), 1 texture\(s\) but 'some_other_kit' is not in TEXTURED_BACKDROP_EXEMPT/)).toBe(true);
    expect(r.textured).toEqual(['limestone_hills_kit.glb']);
  });

  it('fails a node that does not declare rl_textured', () => {
    const r = gate('no-flag', (g) => delete meshNodes(g)[0].extras.rl_textured);
    expect(mention(r, /does not declare rl_textured/)).toBe(true);
  });

  it('fails a piece outside the closed list', () => {
    const r = gate('foreign-piece', (g) => (meshNodes(g)[0].extras.rl_piece = 'bd_not_a_piece'));
    expect(mention(r, /outside the closed piece list/)).toBe(true);
    expect(mention(r, /no mesh node for piece/)).toBe(true);
  });

  it('fails a piece named twice, and says which one went missing', () => {
    const r = gate('twice', (g) => {
      const [a, b] = meshNodes(g);
      b.extras.rl_piece = a.extras.rl_piece;
    });
    expect(mention(r, /appears 2 times/)).toBe(true);
    expect(mention(r, /no mesh node for piece/)).toBe(true);
  });

  it('fails a piece over its triangle cap', () => {
    const r = gate('over-cap', (g) => {
      const n = meshNodes(g).find((x) => x.extras.rl_piece === 'bd_olive');
      const prim = g.json.meshes[(n as Record<string, number>).mesh].primitives[0];
      g.json.accessors[prim.indices].count += 3 * 10; // 62 + 10 triangles against a cap of 64
    });
    expect(mention(r, /piece 'bd_olive' has 72 triangles, over its cap of 64/)).toBe(true);
  });

  it('fails a piece with no LOD1 twin', () => {
    const r = gate('no-lod1', (g) => {
      const victim = lod1Nodes(g).find((n) => n.extras.rl_piece === 'bd_taper') as Record<string, unknown>;
      victim.extras = { ...(victim.extras as object), rl_piece: 'bd_not_a_piece' }; // as good as removed from the census
    });
    expect(mention(r, /piece 'bd_taper' has no LOD1 twin/)).toBe(true);
  });

  it('fails an LOD1 twin that is as big as its main mesh', () => {
    const r = gate('fat-lod1', (g) => {
      const main = meshNodes(g).find((n) => n.extras.rl_piece === 'bd_terrace_a') as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      const twin = lod1Nodes(g).find((n) => n.extras.rl_piece === 'bd_terrace_a') as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      const count = g.json.accessors[g.json.meshes[main.mesh].primitives[0].indices].count;
      g.json.accessors[g.json.meshes[twin.mesh].primitives[0].indices].count = count;
    });
    expect(mention(r, /piece 'bd_terrace_a': LOD1 has \d+ triangles, over 40% of its main mesh's/)).toBe(true);
  });

  it('fails an LOD1 twin of the olive', () => {
    const r = gate('olive-lod1', (g) => {
      const twin = lod1Nodes(g).find((n) => n.extras.rl_piece === 'bd_terrace_a') as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      twin.extras.rl_piece = 'bd_olive';
    });
    expect(mention(r, /the olive has no LOD1/)).toBe(true);
  });

  it('fails an LOD1 twin of the house', () => {
    const r = gate('house-lod1', (g) => {
      const twin = lod1Nodes(g).find((n) => n.extras.rl_piece === 'bd_terrace_b') as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      twin.extras.rl_piece = 'bd_house';
    });
    expect(mention(r, /the house has no LOD1/)).toBe(true);
  });

  it('fails an atlas that is not 2048 x 2048', () => {
    const r = gate('small-atlas', (g) => {
      const view = g.json.bufferViews[g.json.images[0].bufferView];
      const start = view.byteOffset ?? 0;
      const jpeg = g.bin.subarray(start, start + view.byteLength);
      // The SOF0/SOF2 marker: FF C0|C2, length, precision, height (2), width (2).
      let i = 2;
      let patched = false;
      while (i + 9 < jpeg.length && !patched) {
        if (jpeg[i] === 0xff && (jpeg[i + 1] === 0xc0 || jpeg[i + 1] === 0xc2)) {
          jpeg.writeUInt16BE(1024, i + 5);
          jpeg.writeUInt16BE(1024, i + 7);
          patched = true;
        } else if (jpeg[i] === 0xff && jpeg[i + 1] !== 0xd8) i += 2 + jpeg.readUInt16BE(i + 2);
        else i += 1;
      }
      expect(patched, 'found the JPEG SOF marker to patch').toBe(true);
    });
    expect(mention(r, /the atlas is \[1024, 1024\]|the atlas is \(1024, 1024\)/)).toBe(true);
  });

  it('fails malformed olive and anchor extras', () => {
    const r = gate('bad-extras', (g) => {
      const t = meshNodes(g).find((x) => x.extras.rl_piece === 'bd_terrace_a') as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      t.extras.rl_olives = '[[1, 2]]';
      t.extras.rl_anchors = '{"not": "a list"}';
    });
    expect(mention(r, /malformed rl_olives/)).toBe(true);
    expect(mention(r, /malformed rl_anchors/)).toBe(true);
  });
});

/**
 * GH-1402 S2: the gate is per kit, from the kit registry (`tools/backdrop/kits.json`). A second kit with its own
 * closed piece list and a 1024 atlas is a registry row, not code. Each case hands the real function a kit table
 * written out here (literal oracle) and the shipped K1 bytes, under K1's name or a second kit's.
 */
type KitTable = Record<string, { pieces: Record<string, number>; no_lod1: string[]; atlas_px: number; textured: boolean }>;
const K1_PIECES = JSON.parse(readFileSync(path.join(REPO, 'tools', 'backdrop', 'kits.json'), 'utf8')).kits.wadi_halam_kit.pieces as Record<string, number>;
const K1_ROW = { pieces: K1_PIECES, no_lod1: ['bd_olive', 'bd_house'], atlas_px: 2048, textured: true };
const K2_ROW = { pieces: { bp_field_far_a: 8000, bp_eucalyptus: 64 }, no_lod1: ['bp_eucalyptus'], atlas_px: 1024, textured: true };

/** Writes the shipped K1 bytes under each of `files` in a fresh directory and runs the gate with `kits`. */
function gateKits(name: string, files: string[], kits: KitTable): string[] {
  const dir = path.join(scratch, name);
  mkdirSync(dir, { recursive: true });
  for (const f of files) writeFileSync(path.join(dir, `${f}.glb`), shipped);
  const out = execFileSync(
    'python3',
    [
      '-c',
      'import sys, json; sys.path.insert(0, sys.argv[1]); import validate_mesh_assets as v; ' +
        'k = {i: dict(r, no_lod1=set(r["no_lod1"])) for i, r in json.loads(sys.argv[3]).items()}; ' +
        'print(json.dumps(v.check_backdrop_meshes(sys.argv[2], kits=k)[0]))',
      path.join(REPO, 'tools'),
      dir,
      JSON.stringify(kits),
    ],
    { encoding: 'utf8' }
  );
  return JSON.parse(out) as string[];
}

describe('check_backdrop_meshes, per kit (GH-1402 S2)', () => {
  it('passes K1 beside a registered second kit, and holds the second kit to ITS list and atlas', () => {
    // mutation: the piece check reads the union of the kits -> the K1 pieces in the K2 file pass; the atlas check
    // reads one global edge -> the 2048 atlas in the K2 file passes
    const f = gateKits('two-kits', ['wadi_halam_kit', 'coastal_plain_kit'], { wadi_halam_kit: K1_ROW, coastal_plain_kit: K2_ROW });
    expect(f.filter((x) => x.startsWith('wadi_halam_kit.glb'))).toEqual([]);
    expect(f.some((x) => /^coastal_plain_kit\.glb: mesh node .* outside the closed piece list of 'coastal_plain_kit'/.test(x))).toBe(true);
    expect(f.some((x) => /^coastal_plain_kit\.glb: the atlas is \(2048, 2048\), expected a 1024x1024 JPEG/.test(x))).toBe(true);
    expect(f).toContain("coastal_plain_kit.glb: no mesh node for piece 'bp_field_far_a' -- a map's piece list can name it");
  });

  it("names a registered kit whose file is missing, by the registry's own name", () => {
    const f = gateKits('k2-missing', ['wadi_halam_kit'], { wadi_halam_kit: K1_ROW, coastal_plain_kit: K2_ROW });
    expect(f).toEqual(["coastal_plain_kit.glb: 'coastal_plain_kit' is in TEXTURED_BACKDROP_EXEMPT but art/meshes/backdrop/ has no such file"]);
  });

  it("reads each kit's own LOD1 rule", () => {
    // mutation: the no-LOD1 test reads a global tuple -> the olive and house pass with an empty no_lod1
    const f = gateKits('no-lod1', ['wadi_halam_kit'], { wadi_halam_kit: { ...K1_ROW, no_lod1: [] } });
    expect(f).toEqual(expect.arrayContaining([
      "wadi_halam_kit.glb: piece 'bd_house' has no LOD1 twin (rl_lod 1) -- the minimum-zoom mesh the renderer swaps in",
      "wadi_halam_kit.glb: piece 'bd_olive' has no LOD1 twin (rl_lod 1) -- the minimum-zoom mesh the renderer swaps in",
    ]));
  });

  it('loads only built rows from the registry, with their LOD1 rule and atlas edge', () => {
    // mutation: load_backdrop_kits drops the `built` test -> the unbuilt rows load
    const reg = path.join(scratch, 'kits.json');
    writeFileSync(reg, JSON.stringify({ kits: { a: { ...K1_ROW, built: true }, b: { ...K2_ROW, built: false } } }));
    const out = execFileSync(
      'python3',
      ['-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import validate_mesh_assets as v; k = v.load_backdrop_kits(sys.argv[2]); print(json.dumps({i: [sorted(r["no_lod1"]), r["atlas_px"]] for i, r in k.items()}))', path.join(REPO, 'tools'), reg],
      { encoding: 'utf8' }
    );
    expect(JSON.parse(out)).toEqual({ a: [['bd_house', 'bd_olive'], 2048] });
  });
});

describe('check_backdrop_meshes, rl_props (GH-1402 K2)', () => {
  const withProps = (name: string, props: string): string[] => {
    const g = parse(shipped);
    const t = meshNodes(g).find((x) => x.extras.rl_piece === 'bd_terrace_a') as Record<string, unknown> & { extras: Record<string, unknown> };
    t.extras.rl_props = props;
    const dir = path.join(scratch, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'wadi_halam_kit.glb'), pack(g));
    withHills(dir);
    const out = execFileSync(
      'python3',
      ['-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import validate_mesh_assets as v; print(json.dumps(v.check_backdrop_meshes(sys.argv[2])[0]))', path.join(REPO, 'tools'), dir],
      { encoding: 'utf8' }
    );
    return JSON.parse(out) as string[];
  };
  it('accepts a well-formed rl_props whose keys are pieces of the kit', () => {
    expect(withProps('props-ok', JSON.stringify({ bd_olive: [[1, 2, 3], [4.5, 0, -1]] }))).toEqual([]);
  });
  it('fails a point that is not three numbers, and a list that is not an object of lists', () => {
    // mutation: the point-length test dropped -> the two-number point passes
    expect(withProps('props-short', JSON.stringify({ bd_olive: [[1, 2]] }))).toContain("wadi_halam_kit.glb: piece 'bd_terrace_a' has a malformed rl_props");
    expect(withProps('props-list', '[[1, 2, 3]]')).toContain("wadi_halam_kit.glb: piece 'bd_terrace_a' has a malformed rl_props");
  });
  it('fails an empty rl_props, an empty point list and a non-finite coordinate', () => {
    // mutation: drop the non-empty and finite tests -> {} and NaN pass
    expect(withProps('props-empty', '{}')).toContain("wadi_halam_kit.glb: piece 'bd_terrace_a' has a malformed rl_props");
    expect(withProps('props-emptylist', JSON.stringify({ bd_olive: [] }))).toContain("wadi_halam_kit.glb: piece 'bd_terrace_a' has a malformed rl_props");
    expect(withProps('props-nan', '{"bd_olive": [[NaN, 0, 0]]}')).toContain("wadi_halam_kit.glb: piece 'bd_terrace_a' has a malformed rl_props");
    expect(withProps('props-inf', '{"bd_olive": [[Infinity, 0, 0]]}')).toContain("wadi_halam_kit.glb: piece 'bd_terrace_a' has a malformed rl_props");
  });
  it("fails a prop key the kit does not carry (the loader would throw on it)", () => {
    // mutation: the key-membership loop dropped -> passes
    expect(withProps('props-key', JSON.stringify({ bp_eucalyptus: [[0, 0, 0]] }))).toEqual([
      "wadi_halam_kit.glb: piece 'bd_terrace_a' has rl_props 'bp_eucalyptus', which is not a piece of 'wadi_halam_kit'",
    ]);
  });
});

describe('check_backdrop_meshes refuses what the registry does not know (PR 1983 review)', () => {
  /** An empty GLB: no materials, no meshes, no nodes. */
  const emptyGlb = (): Buffer => pack({ json: { asset: { version: '2.0' }, scenes: [{ nodes: [] }], nodes: [] }, bin: Buffer.alloc(0) });
  const runDir = (name: string, files: Record<string, Buffer>, kits?: KitTable): string[] => {
    const dir = path.join(scratch, name);
    mkdirSync(dir, { recursive: true });
    for (const [f, b] of Object.entries(files)) writeFileSync(path.join(dir, `${f}.glb`), b);
    const code = kits === undefined
      ? 'import sys, json; sys.path.insert(0, sys.argv[1]); import validate_mesh_assets as v; print(json.dumps(v.check_backdrop_meshes(sys.argv[2])[0]))'
      : 'import sys, json; sys.path.insert(0, sys.argv[1]); import validate_mesh_assets as v; k = {i: dict(r, no_lod1=set(r["no_lod1"])) for i, r in json.loads(sys.argv[3]).items()}; print(json.dumps(v.check_backdrop_meshes(sys.argv[2], kits=k)[0]))';
    const out = execFileSync('python3', ['-c', code, path.join(REPO, 'tools'), dir, ...(kits === undefined ? [] : [JSON.stringify(kits)])], { encoding: 'utf8' });
    return JSON.parse(out) as string[];
  };
  it('fails a stray GLB whose id is no built registry row, even one with no material and no mesh', () => {
    // mutation: an unregistered id falls back to an empty piece list -> the empty stray GLB passes
    const f = runDir('stray', { wadi_halam_kit: shipped, limestone_hills_kit: readFileSync(HILLS), stray_scratch: emptyGlb() });
    expect(f).toEqual([
      "stray_scratch.glb: 'stray_scratch' is not a built kit in tools/backdrop/kits.json -- a backdrop GLB ships only under a built registry row",
    ]);
  });
  it('fails a built untextured kit whose file is missing (not only a textured one)', () => {
    // mutation: the missing-file check reads only the textured kits -> the untextured row with no file passes
    const kits: KitTable = { wadi_halam_kit: K1_ROW, plain_untextured: { pieces: { bp_a: 10 }, no_lod1: [], atlas_px: 1024, textured: false } };
    expect(runDir('untextured-missing', { wadi_halam_kit: shipped }, kits)).toEqual([
      "plain_untextured.glb: 'plain_untextured' is a built kit in tools/backdrop/kits.json but art/meshes/backdrop/ has no such file",
    ]);
  });
});
