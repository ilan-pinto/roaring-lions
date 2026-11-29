// The dedicated versus maps: Wadi Tarfan (the three fords) and Milh Flats
// (Bir Milh), the two 48x48 1v1 maps of 2026-10-14, and Rujm Sawda, the 80x80
// network map of GH-913 (L4, 2026-11-01; not yet offered by any room). A versus map is fair by CONSTRUCTION
// before it is fair by measurement: every tile, height, marker, zone and
// building turns into its twin under a half-turn about the map centre
// (x, y) -> (W-1-x, H-1-y), the two seats are each other's twin, and a
// force spawned on either seat lands exactly where its formation says, in
// every faction pairing a room can host. Everything here is checked from the
// shipped JSON through the real loader, the real `FlowField` and the real
// `versusSpawns` -- not from the generator that wrote the maps.
//
// Falsified when written, each on wadi_tarfan's JSON, seen red, then put back:
// one row character flipped (symmetry); one elevation digit lowered
// (symmetry); `versus_1` moved one tile (seat mirror, marker pairs, the KDF
// mirror's spawn); seat 0's own tile raised to level 9 (symmetry, and the
// seat-to-seat cost, since leaving it is all descent and arriving is a climb);
// a `^` on a formation tile at (11,12) (symmetry, and all three pairings'
// spawn checks). `sandboxAnchors`' by-name read disabled turns the seat
// checks in packages/app/src/sandbox-anchors.test.ts red.
//
// Falsified again for rujm_sawda (GH-913 L4), the same four, each on the shipped
// data/maps/rujm_sawda.json, seen red, then restored by rerunning
// tools/maps/rujm_sawda/build.mjs (the file is generated, so the undo is the generator, not git):
// one row character flipped, (30,2) '.' -> '1' (symmetry); one elevation digit
// lowered, (30,2) '3' -> '2' (symmetry); `versus_1` moved from (67,67) to (68,67)
// (seat mirror, marker pairs, the KDF mirror's spawn); a `^` on a formation tile
// at (14,17), seat 0's own (2, 5) offset, with its twin left alone (symmetry, and all three pairings' spawns).
// tools/src/rujm_sawda.test.ts runs the same four, and more, against the verifier.
//
// Falsified again for wadi_tarfan_l (GH-920 B3), the same four on the shipped data/maps/wadi_tarfan_l.json, each seen red and
// then restored (the file's own text written back; build.mjs --check then confirmed it): a row character flipped, (2,2) '.' -> '1'
// (symmetry); an elevation digit lowered at (2,2) (symmetry); versus_1 moved from (75,75) to (76,75) (3 red: seat mirror, marker
// pairs, the KDF mirror's spawn); a `^` on a formation tile at (22,25), seat 0's own (2, 5) offset, its twin left alone (4 red:
// symmetry and the spawns). tools/src/large_map_verify.test.ts runs these and the census distortions against the verifier.
//
// Falsified again for milh_flats_l (GH-920 B3), the same four on the shipped data/maps/milh_flats_l.json, each seen red and then
// restored (build.mjs rewritten, --check exit 0): a row character flipped, (40,5) '.' -> '1' (symmetry); an elevation digit changed, (40,5)
// '2' -> '1' (symmetry); versus_1 moved from (75,20) to (76,20) (3 red: seat mirror, marker pairs, the KDF mirror's spawn); a `^` on a
// formation tile at (22,80), seat 0's own (2, 5) offset, its twin left alone (4 red: symmetry and the three pairings' spawns).
import { describe, expect, it } from 'vitest';
import { applyTerrain, parseMap, units, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import type { Faction } from '@lions/net';
import { FlowField } from '../../packages/sim/src/flowfield';
import { Sim } from '../../packages/sim/src/sim';
import { standMapStructures } from '../../packages/app/src/map-sim';
import { sandboxAnchors } from '../../packages/app/src/sandbox-anchors';
import { versusForceOf, versusSpawns } from '../../packages/app/src/net/versus-force';
import { roomReserved } from '../../packages/app/src/net/versus-reserved';

const VERSUS_MAPS = ['wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l'] as const;

/** Each map's side, in tiles. */
const SIDE: Record<(typeof VERSUS_MAPS)[number], number> = { wadi_tarfan: 48, milh_flats: 48, rujm_sawda: 80, wadi_tarfan_l: 96, milh_flats_l: 96 };

/** The maps that name a pair by prefix (`bluff_near_0` / `bluff_near_1`). Rujm Sawda's twins have
 *  their own names (`well_n_0` faces `well_s_1`), so its pairs are found by the mirrored tile or rect. */
const PAIRED_BY_PREFIX: readonly string[] = ['wadi_tarfan', 'milh_flats', 'wadi_tarfan_l', 'milh_flats_l'];

/** Markers with no twin, by name, and why. Milh Flats' `centre` sits on
 *  (23,23), one of the four tiles round the true centre (23.5,23.5): as a
 *  single goal it favours seat 1 by 0.6 tiles, so anything that scores held
 *  ground scores the `bir_milh` zone, which IS its own twin. */
const UNPAIRED: Record<string, readonly string[]> = { wadi_tarfan: [], milh_flats: ['centre'], rujm_sawda: ['centre'], wadi_tarfan_l: [], milh_flats_l: ['centre'] };

type Pt = readonly [number, number];
const PAIRINGS: readonly (readonly [Faction, Faction])[] = [['kdf', 'kdf'], ['kdf', 'sarim'], ['sarim', 'kdf']];

function world(id: (typeof VERSUS_MAPS)[number]) {
  const json = maps[id] as MapJson;
  const map = parseMap(json);
  const sim = new Sim({ seed: 20261014, width: map.width, height: map.height, capacity: 256 });
  applyTerrain(map, sim);
  standMapStructures(sim, map);
  const typeOf = new Map<string, number>();
  for (const [uid, u] of Object.entries(units)) typeOf.set(uid, sim.addUnitType(u as never));
  return { json, map, sim, typeOf };
}

describe.each(VERSUS_MAPS)('versus map %s', (id) => {
  const { json, map } = world(id);
  const W = map.width;
  const H = map.height;
  const mirror = (p: readonly number[]): Pt => [W - 1 - p[0], H - 1 - p[1]];
  const markers = json.markers as Record<string, readonly number[]>;
  const zones = (json.zones ?? {}) as Record<string, readonly number[]>;

  it('is a square map of its size with relief', () => {
    expect([W, H]).toEqual([SIDE[id], SIDE[id]]);
    expect(json.elevation?.length).toBe(H);
  });

  it('every tile and every height is its own half-turn twin', () => {
    const rows = json.rows;
    const elev = json.elevation ?? [];
    const off: string[] = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (rows[y][x] !== rows[H - 1 - y][W - 1 - x]) off.push(`row ${x},${y}`);
        if (elev[y][x] !== elev[H - 1 - y][W - 1 - x]) off.push(`elevation ${x},${y}`);
      }
    }
    expect(off).toEqual([]);
  });

  it('names both seats, and each is the other mirrored', () => {
    expect(markers.versus_0).toBeDefined();
    expect(markers.versus_1).toBeDefined();
    expect(mirror(markers.versus_0)).toEqual([...markers.versus_1]);
  });

  it('reads its seats by name: side 0 on versus_0, side 1 on versus_1', () => {
    const a = sandboxAnchors(json);
    expect([[...a.friendly], [...a.hostile]]).toEqual([[...markers.versus_0], [...markers.versus_1]]);
  });

  it('every marker has a twin, and every _0 marker is its _1 marker mirrored', () => {
    const at = new Set(Object.values(markers).map((p) => `${p[0]},${p[1]}`));
    const lonely = Object.entries(markers)
      .filter(([, p]) => !at.has(mirror(p).join(',')))
      .map(([n]) => n)
      .sort();
    expect(lonely).toEqual([...UNPAIRED[id]]);
    const pairs = Object.keys(markers).filter((n) => n.endsWith('_0'));
    expect(pairs.length).toBeGreaterThan(PAIRED_BY_PREFIX.includes(id) ? 3 : 2);
    expect(Object.keys(markers).length).toBeGreaterThan(6);
    for (const n of pairs) {
      // The marker standing on a `_0` marker's mirrored tile is a `_1` marker...
      const at = Object.entries(markers).find(([, p]) => mirror(markers[n]).join() === p.join());
      expect(at?.[0]?.endsWith('_1'), `${n}'s twin tile holds ${at?.[0]}`).toBe(true);
      // ...and on the two older maps it is also the same name with the suffix swapped.
      if (PAIRED_BY_PREFIX.includes(id)) {
        const twin = markers[`${n.slice(0, -2)}_1`];
        expect(twin, `${n} has no _1`).toBeDefined();
        expect(mirror(markers[n]), n).toEqual([...twin]);
      }
    }
  });

  it('every zone is a zone mirrored', () => {
    const key = (r: readonly number[]) => r.join(',');
    const have = new Set(Object.values(zones).map(key));
    for (const [n, [x, y, w, h]] of Object.entries(zones)) {
      const twin = [W - x - w, H - y - h, w, h];
      expect(have.has(key(twin)), n).toBe(true);
      if (n.endsWith('_0')) {
        const named = Object.entries(zones).find(([, r]) => key(r) === key(twin))?.[0];
        expect(named?.endsWith('_1'), `${n}'s twin rect is ${named}`).toBe(true);
        if (PAIRED_BY_PREFIX.includes(id)) expect(zones[`${n.slice(0, -2)}_1`], n).toEqual(twin);
      }
    }
  });

  it('every building is a building of the same type mirrored', () => {
    // Tiles are row-major indices, and a half-turn sends index t to W*H-1-t.
    const key = (type: string, tiles: readonly number[]) => `${type}:${[...tiles].sort((a, b) => a - b).join(' ')}`;
    const have = new Set(map.structures.map((s) => key(s.type, s.tiles)));
    expect(map.structures.length).toBeGreaterThan(0);
    for (const s of map.structures) {
      expect(have.has(key(s.type, s.tiles.map((t) => W * H - 1 - t))), key(s.type, s.tiles)).toBe(true);
    }
  });

  it('seat to seat costs the same both ways, on foot and on wheels, and armour can make it', () => {
    const { sim } = world(id);
    const cost = (mask: Uint8Array, from: readonly number[], to: readonly number[]) => {
      const f = new FlowField(W, H);
      f.compute(mask, sim.elevation, to[0], to[1]);
      return f.costAt(from[1] * W + from[0]);
    };
    for (const [domain, mask] of [['foot', sim.blocked], ['vehicle', sim.blockedVehicle]] as const) {
      const there = cost(mask, markers.versus_0, markers.versus_1);
      const back = cost(mask, markers.versus_1, markers.versus_0);
      expect(there, domain).toBe(back);
      // A finite route: unreachable reads as the field's own sentinel, far
      // above any real 48x48 cost.
      expect(there, domain).toBeGreaterThan(0);
      expect(there, domain).toBeLessThan(10 * W * H);
    }
  });

  // GH-1360 S4: a force spawned on either seat no longer stands on its table's offsets (`versusSpawns` lays each end out in the assembly, facing the
  // other end), so "lands exactly where its formation says" is retired. What fairness needs is kept and re-derived: in the mirror pairing the SAME
  // force stands on both ends as each other's half-turn twin (a layout that favoured an end would be unfair by construction), every body is the
  // table's type, on open ground of its own mask, and no two bodies of an end share a tile.
  it.each(PAIRINGS)('spawns %s against %s on the map, each end laid out facing the other, and the mirror pairing a half-turn twin', (f0, f1) => {
    const { sim, typeOf, map: parsed } = world(id);
    const anchors = sandboxAnchors(json);
    const force = versusSpawns(sim, typeOf, anchors, [f0, f1], undefined, [undefined, undefined], roomReserved(parsed, [f0, f1]));
    const tileOf = (e: number): Pt => [sim.state.posX[e] / 65536 - 0.5, sim.state.posY[e] / 65536 - 0.5];
    const wrong: string[] = [];
    for (const side of [0, 1] as const) {
      const seen = new Set<string>();
      versusForceOf(side === 0 ? f0 : f1).forEach(([uid], i) => {
        const e = force.bySide[side][i];
        const got = tileOf(e);
        const t = sim.unitTypes[sim.state.typeIdx[e]];
        if (t.id !== uid) wrong.push(`side ${side} #${i}: wanted ${uid} got ${t.id}`);
        const mask = t.moveDomain === 1 ? sim.blockedVehicle : sim.blocked;
        if (got[0] < 0 || got[1] < 0 || got[0] >= sim.width || got[1] >= sim.height || mask[got[1] * sim.width + got[0]] !== 0) wrong.push(`side ${side} ${uid} #${i}: off the map or on a closed tile ${got}`);
        if (seen.has(got.join(','))) wrong.push(`side ${side} ${uid} #${i}: a second body on tile ${got}`);
        seen.add(got.join(','));
      });
    }
    expect(wrong).toEqual([]);
    if (f0 === f1) {
      const off: string[] = [];
      force.bySide[0].forEach((e, i) => {
        const twin = mirror(tileOf(e));
        const got = tileOf(force.bySide[1][i]);
        if (twin[0] !== got[0] || twin[1] !== got[1]) off.push(`#${i} ${sim.unitTypes[sim.state.typeIdx[e]].id}: side 0 at ${tileOf(e)} wants its twin at ${twin}, side 1 stands at ${got}`);
      });
      expect(off, "the mirror ends are not each other's half-turn twin").toEqual([]);
    }
  });
});
