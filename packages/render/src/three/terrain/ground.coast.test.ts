/**
 * GH-3325, the coastal plain's ground: the map's own east and south edge. On a map whose tones carry `landFields` the
 * edge face of an open tile takes the open ground's tone and not the rock's (a rock-toned band the length of the map
 * read as a second ridge); a ridge tile's edge face keeps the rock's. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { buildGround } from './ground';
import { DECOR_RIDGE } from './shared';
import type { MeshData, TerrainInput } from './types';

const BG = '#14150F';
const TONES = {
  open: '#D9C7A7', cover: ['#8F9464', '#6E7449', '#4E5433'] as [string, string, string],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#5E4E3A', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone' as const, groveFamily: 'desert_tree' as const,
  haze: '#E0B87A',
};
const W = 6;

/** A 6 x 6 plain two levels up, so the map's east and south edge are faces; `ridge` puts a `^` tile at (5, 2) and (2, 5),
 *  and a building's tile at (3, 3) on level 0, so the open tiles west and north of it have a face that is NOT on the edge. */
function plain(ridge = false): TerrainInput {
  const blocked = new Uint8Array(W * W);
  const decor = new Uint8Array(W * W);
  if (ridge) {
    for (const t of [2 * W + 5, 5 * W + 2]) {
      blocked[t] = 1;
      decor[t] = DECOR_RIDGE;
    }
    blocked[3 * W + 3] = 1;
  }
  const elevation = new Uint8Array(W * W).fill(2);
  if (ridge) elevation[3 * W + 3] = 0;
  return { width: W, height: W, decor, elevation, blocked, cover: new Uint8Array(W * W) };
}

/** Every face triangle on the map's east edge (x = W) or south edge (z = W): its tile along the edge and its first vertex's colour. */
function edgeFaces(m: MeshData): { side: 'east' | 'south'; along: number; hex: string }[] {
  const out: { side: 'east' | 'south'; along: number; hex: string }[] = [];
  const at = (i: number, k: number): number => m.positions[i * 3 + k] as number;
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = [m.indices[i] as number, m.indices[i + 1] as number, m.indices[i + 2] as number];
    for (const [side, axis, other] of [['east', 0, 2], ['south', 2, 0]] as const) {
      if (at(a, axis) !== W || at(b, axis) !== W || at(c, axis) !== W) continue;
      const along = Math.floor(Math.min(W - 1e-6, (at(a, other) + at(b, other) + at(c, other)) / 3));
      const hex = '#' + [0, 1, 2].map((k) => Math.round((m.colors[a * 3 + k] as number) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
      out.push({ side, along, hex });
    }
  }
  return out;
}
const tonesOf = (faces: { hex: string }[]): string[] => [...new Set(faces.map((f) => f.hex))].sort();

describe('GH-3325: the map\'s own edge on the coastal plain', () => {
  it('the edge of open ground takes the open tone with `landFields`, and the rock tone without', () => {
    const today = edgeFaces(buildGround(plain(), TONES, BG));
    const coast = edgeFaces(buildGround(plain(), { ...TONES, landFields: true as const }, BG));
    // The check can fail: there ARE edge faces, on both sides, the same ones either way.
    expect(today.length).toBeGreaterThanOrEqual(4 * W);
    expect(coast.map((f) => `${f.side}${f.along}`)).toEqual(today.map((f) => `${f.side}${f.along}`));
    // ORACLE from another input, not from the builder's own sum: a map whose rock tone IS its open tone draws the same
    // edge without the switch.
    // Falsify: `tones.landFields === true ? ... tones.open ...` -> `tones.rock` in either edge colour: the lists differ.
    const sandRock = edgeFaces(buildGround(plain(), { ...TONES, rock: TONES.open }, BG));
    expect(coast).toEqual(sandRock);
    for (const side of ['east', 'south'] as const) {
      const a = tonesOf(today.filter((f) => f.side === side));
      const b = tonesOf(coast.filter((f) => f.side === side));
      expect(a, side).toHaveLength(1);
      expect(b, side).toHaveLength(1);
      expect(b[0], side).not.toBe(a[0]);
    }
  });

  it('a ridge tile on the edge keeps the rock\'s tone, and nothing off the edge moves', () => {
    const today = buildGround(plain(true), TONES, BG);
    const coast = buildGround(plain(true), { ...TONES, landFields: true as const }, BG);
    const a = edgeFaces(today);
    const b = edgeFaces(coast);
    // Falsify: drop `&& !ridgeAt(x, y)` from the east face's colour: the ridge tile at (5, 2) takes the sand's tone.
    expect(b.filter((f) => f.side === 'east' && f.along === 2)).toEqual(a.filter((f) => f.side === 'east' && f.along === 2));
    expect(b.filter((f) => f.side === 'south' && f.along === 2)).toEqual(a.filter((f) => f.side === 'south' && f.along === 2));
    expect(b.filter((f) => f.side === 'east' && f.along === 2).length).toBeGreaterThan(0);
    // The open tiles beside it do change.
    expect(b.filter((f) => f.side === 'east' && f.along === 4)).not.toEqual(a.filter((f) => f.side === 'east' && f.along === 4));
    // Positions, normals and indices are the same mesh; only colours differ, and only on the edge's faces.
    expect(Array.from(coast.positions)).toEqual(Array.from(today.positions));
    expect(Array.from(coast.indices)).toEqual(Array.from(today.indices));
    // The check can fail: there IS a face off the edge (the open tile above the building's low tile, on the line x = 3).
    // Falsify: `x === input.width - 1 && !ridgeAt(x, y)` -> `!ridgeAt(x, y)`: that face takes the sand's tone.
    let inner = 0;
    for (let i = 0; i < today.indices.length; i += 3) {
      const v = [0, 1, 2].map((k) => today.indices[i + k] as number);
      if (v.every((n) => today.positions[n * 3] === 3) && v.every((n) => (today.positions[n * 3 + 2] as number) >= 3 && (today.positions[n * 3 + 2] as number) <= 4)) inner++;
    }
    expect(inner).toBeGreaterThan(0);
    let moved = 0;
    for (let v = 0; v < today.colors.length / 3; v++) {
      const same = [0, 1, 2].every((k) => today.colors[v * 3 + k] === coast.colors[v * 3 + k]);
      if (same) continue;
      moved++;
      const x = today.positions[v * 3] as number;
      const z = today.positions[v * 3 + 2] as number;
      expect(x === W || z === W, `vertex ${v} at ${x}, ${z}`).toBe(true);
    }
    expect(moved).toBeGreaterThan(0);
  });
});
