/**
 * GH-3104: no prop's drawn footprint overlaps a drawn wall, fence, sandbag run or HESCO, on any shipped map, with the
 * pieces a mission adds. The sizes and the overlap test are written here by hand (dense sampling), not read from the
 * placer.
 */
import { describe, expect, it } from 'vitest';
import { maps } from '../../packages/data/src/content';
import { parseMap, type MapJson } from '../../packages/data/src/map';
import structures from '../../data/structures.json';
import { drawnProps, layoutOf, PROP_CAP, propPlacements, type PropPlacement } from '../../packages/render/src/three/terrain/prop-place';
import { buildTerrainSurface } from '../../packages/render/src/three/terrain/surface';
import { LOW_PIECE_HALF, lowPiecesOf, type PieceWorld } from '../../packages/render/src/three/terrain/prop-walls';
import type { TerrainInput } from '../../packages/render/src/three/terrain/types';
import { terrainTonesFor } from '../../packages/app/src/terrain-themes';
import { glbBounds } from './glb-readers';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repo = (p: string): string => fileURLToPath(new URL(`../../${p}`, import.meta.url));

/** Ground sizes, metres, of the placed props and of the low pieces (long side along x). */
const PROP_M: Record<string, readonly [number, number]> = {
  jersey_barrier: [1.83, 0.6],
  water_tank: [1.14, 1.05],
  satellite_dish: [0.65, 0.7],
  laundry_line: [2.02, 0.21],
  tyre_pile: [1.41, 1.28],
  rebar: [0.28, 0.31],
  wrecked_car: [4.2, 1.78],
  round_bale: [1.1, 1.1],
  culvert_pipe: [1.09, 1.7],
};
const PIECE_M: Record<string, readonly [number, number]> = {
  wall: [3, 0.6],
  fence: [3, 0.47],
  hesco: [3.02, 1.11],
  sandbag_wall: [2.98, 0.69],
};

const types = structures.types as Record<string, { low_profile?: boolean; per_tile?: boolean; rubble_cover?: number }>;

interface Piece {
  readonly x: number;
  readonly z: number;
  readonly halfX: number;
  readonly halfZ: number;
}

interface Level {
  readonly name: string;
  readonly input: TerrainInput;
  readonly world: PieceWorld;
  readonly oracle: readonly Piece[];
  /** What each single fall takes: a whole building, or one tile of a run. */
  readonly falls: readonly { readonly type: string; readonly tiles: readonly number[] }[];
}

/** A map as the renderer sees it, with `extra` structures (a mission's) on top. */
function level(name: string, mapId: keyof typeof maps, extra: readonly { type: string; tiles: readonly number[] }[] = []): Level {
  const m = parseMap(maps[mapId] as unknown as MapJson);
  const all = [...m.structures.map((s) => ({ type: s.type, tiles: s.tiles })), ...extra];
  const ids = Object.keys(types);
  const held: { type: string; x: number; y: number; x1: number; y1: number }[] = [];
  for (const s of all) {
    const xs = s.tiles.map((t) => t % m.width);
    const ys = s.tiles.map((t) => Math.floor(t / m.width));
    if (types[s.type].per_tile === true) for (let i = 0; i < xs.length; i++) held.push({ type: s.type, x: xs[i], y: ys[i], x1: xs[i], y1: ys[i] });
    else held.push({ type: s.type, x: Math.min(...xs), y: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
  }
  const blocked = m.blocked.slice();
  for (const s of held) if (types[s.type].low_profile === true) blocked[s.y * m.width + s.x] = 0;
  const world: PieceWorld = {
    width: m.width,
    height: m.height,
    structureCount: held.length,
    structures: {
      minX: held.map((s) => s.x),
      minY: held.map((s) => s.y),
      maxX: held.map((s) => s.x1),
      maxY: held.map((s) => s.y1),
      typeIdx: held.map((s) => ids.indexOf(s.type)),
    },
    structureTypes: ids.map((id) => ({ id, lowProfile: types[id].low_profile === true, perTile: types[id].per_tile === true })),
  };
  // A run reads north-south when it has a same-type neighbour above or below and none beside it.
  const at = new Set(held.map((s) => `${s.type},${s.x},${s.y}`));
  const oracle = held
    .filter((s) => types[s.type].low_profile === true)
    .map((s): Piece => {
      const size = PIECE_M[s.type];
      expect(size, `no size written for ${s.type}`).toBeDefined();
      const has = (dx: number, dy: number): boolean => at.has(`${s.type},${s.x + dx},${s.y + dy}`);
      const ns = (has(0, -1) || has(0, 1)) && !(has(-1, 0) || has(1, 0));
      const [along, thick] = [size[0] / 6, size[1] / 6];
      return { x: s.x + 0.5, z: s.y + 0.5, halfX: ns ? thick : along, halfZ: ns ? along : thick };
    });
  return {
    name,
    world,
    oracle,
    falls: all.flatMap((s) => (types[s.type].per_tile === true ? s.tiles.map((t) => ({ type: s.type, tiles: [t] })) : [s])),
    input: { width: m.width, height: m.height, decor: m.decor, elevation: m.elevation, blocked, cover: m.cover, boulder: m.boulder, propMix: terrainTonesFor(m).propMix },
  };
}

interface MissionStructure {
  readonly type: string;
  readonly at: readonly [number, number] | string;
  readonly size?: readonly [number, number];
}

function levels(): Level[] {
  const out = (Object.keys(maps) as (keyof typeof maps)[]).map((id) => level(id, id));
  for (const file of readdirSync(repo('data/missions'))) {
    if (!file.endsWith('.json')) continue;
    const mission = JSON.parse(readFileSync(repo(`data/missions/${file}`), 'utf8')) as {
      id: string;
      map: { file: string };
      structures?: MissionStructure[];
    };
    const low = (mission.structures ?? []).filter((s) => types[s.type]?.low_profile === true);
    if (low.length === 0) continue;
    const width = parseMap(maps[mission.map.file as keyof typeof maps] as unknown as MapJson).width;
    const extra = low.map((s) => {
      const [x, y] = s.at as readonly [number, number];
      const [w, h] = s.size ?? [1, 1];
      const tiles: number[] = [];
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) tiles.push((y + dy) * width + x + dx);
      return { type: s.type, tiles };
    });
    out.push(level(mission.id, mission.map.file as keyof typeof maps, extra));
  }
  return out;
}

/** Whether a sample of the prop's footprint, grown by `grow` tiles a side, lands inside a piece. */
function overlaps(p: PropPlacement, pieces: readonly Piece[], grow = 0): boolean {
  const [long, across] = PROP_M[p.kind].map((m) => m / 3 + 2 * grow);
  const th = p.yawTurns * Math.PI * 2;
  const near = pieces.filter((q) => Math.abs(q.x - p.x) < 1.6 && Math.abs(q.z - p.z) < 1.6);
  if (near.length === 0) return false;
  const ni = Math.ceil(long / 0.02);
  const nj = Math.ceil(across / 0.02);
  for (let i = 0; i <= ni; i++) {
    for (let j = 0; j <= nj; j++) {
      const a = (i / ni - 0.5) * long;
      const b = (j / nj - 0.5) * across;
      // three.js yaw about +Y maps +X to (cos, -sin).
      const x = p.x + a * Math.cos(th) + b * Math.sin(th);
      const z = p.z - a * Math.sin(th) + b * Math.cos(th);
      if (near.some((q) => Math.abs(x - q.x) <= q.halfX && Math.abs(z - q.z) <= q.halfZ)) return true;
    }
  }
  return false;
}

describe('no prop stands in a wall (GH-3104)', () => {
  it('the written piece sizes are the files, and the placer holds each low per-tile type to its own', () => {
    for (const [id, t] of Object.entries(types)) {
      if (t.low_profile !== true || t.per_tile !== true) continue;
      const half = LOW_PIECE_HALF[id];
      expect(half, id).toBeDefined();
      const b = glbBounds(repo(`art/meshes/buildings/${id}.glb`));
      for (const [axis, i] of [[0, 0], [2, 1]] as const) {
        const file = Math.max(-b.min[axis], b.max[axis]) / 3;
        expect(Math.abs(half[i] - file), `${id} axis ${axis}: ${half[i]} against ${file.toFixed(3)}`).toBeLessThan(0.006);
      }
    }
  });

  it('on every shipped map and mission layout, moving only the props that touched', () => {
    const all = levels();
    expect(all.length).toBeGreaterThanOrEqual(62);
    let touchedToday = 0;
    let untouchedLevels = 0;
    const bad: string[] = [];
    for (const l of all) {
      const today = propPlacements(l.input, PROP_CAP);
      const now = propPlacements({ ...l.input, lowPieces: lowPiecesOf(l.world) }, PROP_CAP);
      const kept = new Set(now.map((p) => JSON.stringify(p)));
      for (const p of today) {
        if (overlaps(p, l.oracle)) touchedToday++;
        // Clear by more than the hand's width: byte for byte.
        else if (!overlaps(p, l.oracle, 0.04) && !kept.has(JSON.stringify(p))) bad.push(`${l.name}: ${p.kind} moved without cause`);
      }
      // A level with no conflict is placed exactly as before, in the same order.
      if (!today.some((p) => overlaps(p, l.oracle, 0.04))) {
        untouchedLevels++;
        if (JSON.stringify(now) !== JSON.stringify(today)) bad.push(`${l.name}: changed with nothing in a piece`);
      }
      const was = new Set(today.map((p) => JSON.stringify(p)));
      for (const p of now) {
        if (overlaps(p, l.oracle)) bad.push(`${l.name}: ${p.kind} at ${p.x.toFixed(2)},${p.z.toFixed(2)} stands in a piece`);
        if (!was.has(JSON.stringify(p)) && !today.some((q) => q.kind === p.kind && Math.hypot(q.x - p.x, q.z - p.z) <= 1 + 1e-9)) {
          bad.push(`${l.name}: ${p.kind} moved more than a tile`);
        }
      }
    }
    expect(bad).toEqual([]);
    // Today's placement does put props in walls, so the sweep above is not of an empty set.
    expect(touchedToday).toBeGreaterThan(40);
    expect(untouchedLevels).toBeGreaterThan(20);
  });
});

describe('a fall moves nothing elsewhere (GH-3104)', () => {
  it('no single building or wall falling, on any map or mission layout, changes a prop off the fallen tiles', () => {
    let falls = 0;
    const bad: string[] = [];
    for (const l of levels()) {
      const input = { ...l.input, lowPieces: lowPiecesOf(l.world) };
      const layout = layoutOf(input, propPlacements(input));
      const surface = buildTerrainSurface(input);
      const before = layout.placements.map((p) => ({ key: `${p.kind} ${p.x} ${p.z} ${p.yawTurns}`, tile: Math.floor(p.z) * input.width + Math.floor(p.x) }));
      for (const fall of l.falls) {
        falls++;
        // As the sim leaves a fallen structure: its tiles open, covered by its rubble.
        const blocked = input.blocked.slice();
        const cover = input.cover.slice();
        for (const t of fall.tiles) {
          blocked[t] = 0;
          cover[t] = types[fall.type].rubble_cover ?? 0;
        }
        const after = new Set(drawnProps(layout, { ...input, blocked, cover }, surface).map((p) => `${p.kind} ${p.x} ${p.z} ${p.yawTurns}`));
        const fallen = new Set(fall.tiles);
        let kept = 0;
        for (const p of before) {
          if (after.has(p.key)) kept++;
          else if (!fallen.has(p.tile)) bad.push(`${l.name}: ${p.key} left when a ${fall.type} fell elsewhere`);
        }
        if (after.size > kept) bad.push(`${l.name}: ${after.size - kept} appeared when a ${fall.type} fell`);
      }
    }
    expect(falls).toBeGreaterThan(3000);
    expect(bad.length, bad.slice(0, 5).join('; ')).toBe(0);
  }, 60_000);
});
