/**
 * GH-1402 S1: `pnpm backdrop:layout` (tools/backdrop/layout_cli.py) never loses a hand edit, reads its kit from the
 * registry, and reports which committed blocks are still the grammar's output. Design:
 * `docs/superpowers/specs/2026-12-01-map-backdrops-design.md`, section 3 item 2.
 *
 * Every write goes to a copy in a temp directory (`--file`); nothing here touches data/maps. The real maps are only
 * read, by `--check`.
 *
 * Falsification, run and watched (the commit message lists each): the refusal of an existing block removed from
 * `main` (the copy is overwritten and its hand edit lost); `fresh == block` forced true in `check`; the `built` test
 * dropped from `resolve_kit`; the 48-tile literals restored in `layout_ns` (80 and 96 lose their extra north slots).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const CLI = path.join(REPO, 'tools', 'backdrop', 'layout_cli.py');
const SLOW = { timeout: 90_000 };

interface Run {
  code: number | null;
  out: string;
  err: string;
}
function cli(...args: string[]): Run {
  const r = spawnSync('python3', [CLI, ...args], { cwd: REPO, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
type MapFile = { id: string; width: number; height: number; backdrop?: { kit: string; pieces: unknown[] } } & Record<string, unknown>;
const readMap = (id: string): MapFile => JSON.parse(readFileSync(path.join(REPO, 'data', 'maps', `${id}.json`), 'utf8')) as MapFile;
const dir = mkdtempSync(path.join(tmpdir(), 'rl-backdrop-cli-'));
function copy(name: string, m: MapFile): string {
  const p = path.join(dir, `${name}.json`);
  writeFileSync(p, JSON.stringify(m, null, 2) + '\n');
  return p;
}

describe('--check', () => {
  it('reports the grammar-made block as such and a hand-edited one as hand-edited, and exits 1', SLOW, () => {
    const r = cli('--check');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^wadi_halam_4: the grammar's output \(46 pieces\)$/m);
    expect(r.out).toMatch(/^ein_qasab_3: HAND-EDITED, differs in pieces/m);
    // the census is not vacuous: every map with a block is named
    for (const id of ['qarn_hadid', 'qarn_hadid_2', 'qarn_hadid_3', 'umm_zeitoun', 'umm_zeitoun_2', 'umm_zeitoun_3', 'umm_zeitoun_4']) {
      expect(r.out).toContain(`${id}: the grammar's output (28 pieces)\n`);
    }
    expect(r.out.trim().split('\n')).toHaveLength(16); // the nine of GH-3272 and the seven hill maps
  });
});

describe('--write never loses a hand edit', () => {
  it('refuses a map that already carries a block, and leaves the file byte-identical', SLOW, () => {
    const p = copy('eq3_refuse', readMap('ein_qasab_3'));
    const before = readFileSync(p, 'utf8');
    const r = cli('--file', p, '--write');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/ein_qasab_3 already carries a backdrop block, and it is HAND-EDITED .*--write --force/);
    expect(readFileSync(p, 'utf8')).toBe(before);
  });
  it('overwrites with --force, after which --check calls it the grammar output', SLOW, () => {
    const p = copy('eq3_force', readMap('ein_qasab_3'));
    expect(cli('--file', p, '--write', '--force').code).toBe(0);
    expect(cli('--check', '--file', p).code).toBe(0);
  });
  it('writes a map with no block, from its region row, equal to the committed Wadi Halam IV block', SLOW, () => {
    const m = readMap('wadi_halam_4');
    const committed = m.backdrop;
    delete m.backdrop;
    const p = copy('wh4_fresh', m);
    const r = cli('--file', p, '--write');
    expect(r.code, r.err).toBe(0);
    expect((JSON.parse(readFileSync(p, 'utf8')) as MapFile).backdrop).toEqual(committed);
  });
});

describe('the kit comes from the registry', () => {
  it('refuses a ruled kit that is not built, an unknown kit, and --force without --write (fast: before any layout)', () => {
    const p = copy('wh2_kits', readMap('wadi_halam_2'));
    const k2 = cli('--file', p, '--kit', 'coastal_plain_kit');
    expect(k2.code).toBe(2);
    expect(k2.err).toMatch(/'coastal_plain_kit' \(K2 plain\) is ruled but not built yet/);
    expect(cli('--file', p, '--kit', 'no_such_kit').err).toMatch(/not in tools\/backdrop\/kits\.json/);
    expect(cli('--file', p, '--force').err).toMatch(/--force only means something with --write/);
  });
  it('refuses a map whose region row gives no valley axis, unless one is named', () => {
    const r = cli('--map', 'rujm_sawda');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/gives no valley axis/);
  });
});

describe('the grammar on 80 and 96 tile maps (print only)', () => {
  type Piece = { id: string; at: [number, number]; rot: number };
  const layout = (id: string): Piece[] => {
    const r = cli('--map', id, '--kit', 'wadi_halam_kit', '--valley', 'ns');
    expect(r.code, r.err).toBe(0);
    return (JSON.parse(r.out) as { pieces: Piece[] }).pieces;
  };
  it('fills every 16-tile north slot past the head wall, and reaches the far corner on both sides', SLOW, () => {
    for (const [id, n] of [['rujm_sawda', 80], ['milh_flats_l', 96]] as const) {
      const p = layout(id);
      const northWalls = p.filter((x) => x.id.startsWith('bd_wall_far') && x.rot === 90).map((x) => x.at[0]);
      expect(northWalls).toEqual(Array.from({ length: (n - 32) / 16 }, (_, k) => 40 + 16 * k));
      const westWalls = p.filter((x) => x.id.startsWith('bd_wall_far') && x.rot === 0).map((x) => x.at[1]);
      expect(westWalls).toEqual(Array.from({ length: n / 16 }, (_, k) => 8 + 16 * k));
      const northTerraces = p.filter((x) => x.id.startsWith('bd_terrace') && x.rot === 90 && x.at[0] < n).map((x) => x.at[0]);
      expect(Math.max(...northTerraces)).toBe(n - 4);
      expect(p.filter((x) => x.id === 'bd_taper').map((x) => x.at)).toEqual([[0, n + 8], [n + 8, 0]]);
    }
  });
});

describe('the hills grammar (GH-3308)', () => {
  const block = (...args: string[]): { kit: string; fog_edge?: number; seed: number; pieces: { id: string; at: number[]; rot: number; ys?: number }[] } => {
    const r = cli(...args);
    expect(r.code, r.err).toBe(0);
    return JSON.parse(r.out) as ReturnType<typeof block>;
  };
  it('lays low slopes on all four sides, corners included, with terraces behind the map only', SLOW, () => {
    const b = block('--map', 'umm_zeitoun_4');
    expect([b.kit, b.fog_edge, b.pieces.length]).toEqual(['limestone_hills_kit', 8, 28]);
    const on = (id: string, rot: number): number => b.pieces.filter((p) => p.id.startsWith(id) && p.rot === rot).length;
    expect([0, 90, 180, 270].map((r) => on('bd_slope_near', r))).toEqual([3, 3, 3, 3]);
    expect([0, 90, 180, 270].map((r) => on('bd_slope_corner', r))).toEqual([1, 1, 1, 1]);
    expect([0, 90, 180, 270].map((r) => on('bd_terrace', r))).toEqual([6, 6, 0, 0]);
    // the lead's list, in its literals: the heights behind the map, and the one height in front
    expect(b.pieces.filter((p) => p.rot === 0 && p.id.startsWith('bd_slope_near')).map((p) => p.ys)).toEqual([1.1, 0.85, 1.2]);
    expect(b.pieces.filter((p) => p.rot === 180 && p.id.startsWith('bd_slope_near')).map((p) => p.ys)).toEqual([0.93, 0.93, 0.93]);
  });
  it('gives another seed another skyline from the same heights, and the valley kit no fog edge', SLOW, () => {
    const far = (seed: string): (number | undefined)[] => block('--map', 'umm_zeitoun_4', '--seed', seed).pieces.filter((p) => p.id.startsWith('bd_slope_near') && p.rot < 180).map((p) => p.ys);
    expect(far('8')).not.toEqual(far('7'));
    expect(far('7')).toEqual(far('14'));
    expect(block('--map', 'wadi_halam_4')).not.toHaveProperty('fog_edge');
  });
  it("stands a front slope back by the region row's own distance, and nothing else moves", SLOW, () => {
    const front = (id: string, rot: number): number[][] => (readMap(id).backdrop?.pieces as { id: string; at: number[]; rot: number }[]).filter((p) => p.rot === rot && p.id.startsWith('bd_slope_near')).map((p) => p.at);
    expect(front('umm_zeitoun_3', 180)).toEqual([[50.25, 8], [50, 24], [48.25, 40]]);
    expect(front('umm_zeitoun_3', 270)).toEqual([[8, 48], [24, 48], [40, 48]]);
    expect(front('qarn_hadid_3', 270)).toEqual([[8, 48.25], [24, 48.75], [40, 48.25]]);
    expect(front('umm_zeitoun_4', 180)).toEqual([[48, 8], [48, 24], [48, 40]]);
  });
  it('writes a block into a file and leaves every other byte alone, whatever its indent', SLOW, () => {
    // qarn_hadid is written with one space and its markers on one line each; a whole-file rewrite would touch all of it.
    const text = readFileSync(path.join(REPO, 'data', 'maps', 'qarn_hadid.json'), 'utf8');
    const from = text.indexOf(' "backdrop": ');
    const end = text.indexOf('\n }', from) + '\n },\n'.length;
    const bare = text.slice(0, from) + text.slice(end);
    expect(JSON.parse(bare)).not.toHaveProperty('backdrop');
    const p = path.join(dir, 'qh1_bytes.json');
    writeFileSync(p, bare);
    expect(cli('--file', p, '--seed', '8', '--write').code).toBe(0);
    expect(readFileSync(p, 'utf8')).toBe(text);
    expect(cli('--file', p, '--write', '--force').code).toBe(0);
    expect(readFileSync(p, 'utf8')).toBe(text);
  });
  it("keeps a map's own fog edge: --check reads the block's, not the kit's", SLOW, () => {
    const m = readMap('umm_zeitoun_4');
    const p = copy('uz4_edge', { ...m, backdrop: { ...m.backdrop, fog_edge: 5 } as MapFile['backdrop'] });
    const r = cli('--check', '--file', p);
    expect([r.code, r.out.trim()]).toEqual([0, "umm_zeitoun_4: the grammar's output (28 pieces)"]);
  });
});
