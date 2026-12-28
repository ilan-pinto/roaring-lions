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
    expect(r.out.trim().split('\n')).toHaveLength(8); // 3 before GH-3272's five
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
