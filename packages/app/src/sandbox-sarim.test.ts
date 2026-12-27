// GH-1381: Free play as Sarim. The two forces are the versus room's (PR 1507), placed by `versusSpawns`
// itself, on the sandbox's own anchors; the player stays side 0. Built on every map the Free play picker
// lists, through the REAL spawner `main.ts` boots with, never a copy of its loop.
import { describe, expect, it } from 'vitest';
import { Sim, TICKS_PER_SECOND } from '@lions/sim';
import { applyTerrain, parseMap, units, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { sandboxAnchors } from './sandbox-anchors';
import { standMapStructures } from './map-sim';
import { SANDBOX_CIV } from './sandbox-force';
import { sarimSandboxSpawns, sarimSandboxUnitTypes } from './sandbox-sarim';
import { VERSUS_KDF, VERSUS_SARIM } from './net/versus-force';
import { freePlayMapIds } from './ui/menu';

type UnitJson = { id: string; faction: string };
const unitJson = units as unknown as Readonly<Record<string, UnitJson>>;

/** A Free play world as `main.ts` builds one: terrain, buildings, every shipped type. */
function world(mapId: MapId): { sim: Sim; typeOf: Map<string, number>; anchors: ReturnType<typeof sandboxAnchors> } {
  const parsed = parseMap(maps[mapId]);
  const sim = new Sim({ seed: 20261118, width: parsed.width, height: parsed.height, capacity: 256 });
  applyTerrain(parsed, sim);
  standMapStructures(sim, parsed);
  const typeOf = new Map<string, number>();
  for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
  return { sim, typeOf, anchors: sandboxAnchors(parsed) };
}

const sorted = (xs: readonly string[]): string[] => [...xs].sort();
const typeIdOf = (sim: Sim, id: number): string => sim.unitTypes[sim.state.typeIdx[id]].id;

describe('the Sarim Free play force (GH-1381)', () => {
  const ids = freePlayMapIds() as MapId[];

  it('is built on every map the picker lists (the walk is not vacuous)', () => {
    // Literal: the picker's count (sandbox-menu.test.ts pins the same 57 (GH-3059: Ein Qasab); was 43 before the five Bir Tarsha maps).
    expect(ids).toHaveLength(57); // Was 56 before Ein Qasab (GH-3059), 55 before The Long Crest (GH-2003); was 48 before Khan Rafid IV's map, the two Jurf Nadi maps and the four Mina Sahil maps
  });

  it('puts the versus Sarim force on side 0 and the versus KDF force on side 1, on every listed map', () => {
    // Literals for the two forces' sizes, so the check does not read its answer off the tables alone.
    expect([VERSUS_SARIM.length, VERSUS_KDF.length]).toEqual([26, 15]);
    for (const mapId of ids) {
      const { sim, typeOf, anchors } = world(mapId);
      const force = sarimSandboxSpawns(sim, typeOf, anchors, { civ: false });
      expect(sim.entityCount, mapId).toBe(41);
      const bySide: [string[], string[]] = [[], []];
      for (let i = 0; i < sim.entityCount; i++) {
        const side = sim.state.side[i];
        expect(side === 0 || side === 1, `${mapId}: unit ${i} side ${side}`).toBe(true);
        bySide[side as 0 | 1].push(typeIdOf(sim, i));
      }
      expect(sorted(bySide[0]), `${mapId} side 0`).toEqual(sorted(VERSUS_SARIM.map(([id]) => id)));
      expect(sorted(bySide[1]), `${mapId} side 1`).toEqual(sorted(VERSUS_KDF.map(([id]) => id)));
      // Sarim's side is Sarim and its raiders (`gun_truck` is faction `rif`), never the KDF.
      for (const t of bySide[0]) expect(['sarim', 'rif'], `${mapId}: ${t}`).toContain(unitJson[t].faction);
      for (const t of bySide[1]) expect(unitJson[t].faction, `${mapId}: ${t}`).toBe('kdf');
      // `player` is the commanded side, all of it: the &civ shepherds and the HUD's own count read it.
      expect(sorted(force.player.map(String)), mapId).toEqual(
        sorted(Array.from({ length: sim.entityCount }, (_, i) => i).filter((i) => sim.state.side[i] === 0).map(String)),
      );
      expect(force.civilians, mapId).toEqual([]);
    }
  });

  it('stands the player at the friendly anchor and the KDF at the hostile one, no two ground bodies on a tile', () => {
    for (const mapId of ids) {
      const { sim, typeOf, anchors } = world(mapId);
      sarimSandboxSpawns(sim, typeOf, anchors, { civ: false });
      const st = sim.state;
      const tiles = new Set<number>();
      const centroid = [
        [0, 0, 0],
        [0, 0, 0],
      ];
      for (let i = 0; i < sim.entityCount; i++) {
        const tx = st.posX[i] >> 16;
        const ty = st.posY[i] >> 16;
        const t = ty * sim.width + tx;
        // GH-1360 S4: an aircraft has no body and no ground (design 3.1: `freeSpotNear` hands it its requested point back), so it may hover over a ground
        // unit's tile; every ground body still stands on a tile of its own. Before S4 `placeOnOpen` kept the aircraft off occupied tiles too.
        if (!sim.unitTypes[st.typeIdx[i]].isAir) {
          expect(tiles.has(t), `${mapId}: unit ${i} shares tile ${tx},${ty}`).toBe(false);
          tiles.add(t);
        }
        const c = centroid[st.side[i]];
        c[0] += tx;
        c[1] += ty;
        c[2]++;
      }
      const d = (c: number[], p: readonly number[]): number => Math.hypot(c[0] / c[2] - p[0], c[1] / c[2] - p[1]);
      expect(d(centroid[0], anchors.friendly) < d(centroid[0], anchors.hostile), `${mapId}: Sarim at the friendly end`).toBe(true);
      expect(d(centroid[1], anchors.hostile) < d(centroid[1], anchors.friendly), `${mapId}: KDF at the hostile end`).toBe(true);
    }
  });

  // "Out of contact" is a property of play, not of a tile count (the old test held the closest cross-side pair to 10 tiles, a ratchet on a proxy). What the player meets is
  // whether anyone is SHOT AT before an order is given, so that is what is held: with every unit idle, no round fired at a UNIT in the first IDLE_TICKS (600, 30 s).
  // (GH-1895.) It is NOT "no fire event": on 15 of these maps the KDF opposition cuts a wall it spawned beside from tick 1, the single-player breach rule applied to an
  // idle, goal-less unit (GH-1907, a sim question), and a test that counted those rounds read an opening firefight that never happens. The one map where units really met
  // was `beit_sahwan_4`: its heuristic anchors stood the forces 16 tiles apart (a `gun_truck` against the Lavi at tick 15), now a measured seat (`SANDBOX_SEATS`).
  const IDLE_TICKS = 600;
  /** Rounds fired over IDLE_TICKS idle ticks, at a unit (`target >= 0`) and at a structure. */
  function idleFire(mapId: MapId, orderOpposition = false): { atUnits: number; atStructures: number; firstAtUnit: number } {
    const { sim, typeOf, anchors } = world(mapId);
    sarimSandboxSpawns(sim, typeOf, anchors, { civ: false });
    if (orderOpposition) {
      // The detector's control: the same world with side 1 ORDERED at the friendly end, so rounds really are fired at units.
      const ids1: number[] = [];
      for (let id = 0; id < sim.entityCount; id++) if (sim.state.side[id] === 1 && sim.state.alive[id] === 1) ids1.push(id);
      sim.queueCommand({ kind: 'attackMove', ids: ids1, x: anchors.friendly[0] * 65536 + 32768, y: anchors.friendly[1] * 65536 + 32768 });
    }
    let atUnits = 0;
    let atStructures = 0;
    let firstAtUnit = -1;
    for (let t = 0; t < IDLE_TICKS; t++) {
      for (const e of sim.tick()) {
        if (e.kind !== 'fire') continue;
        if (e.target >= 0) {
          atUnits++;
          if (firstAtUnit < 0) firstAtUnit = sim.tickCount;
        } else atStructures++;
      }
    }
    return { atUnits, atStructures, firstAtUnit };
  }
  it(`no round is fired at a unit in the first ${IDLE_TICKS} idle ticks on any listed map (GH-1895)`, () => {
    const hit = ids.map((mapId) => ({ mapId, ...idleFire(mapId) })).filter((r) => r.atUnits > 0);
    expect(hit.map((r) => `${r.mapId}: ${r.atUnits} rounds at units from tick ${r.firstAtUnit}`), 'a map that opens in a firefight').toEqual([]);
  }, 120_000);
  it('GH-1907: an idle opposition no longer cuts the walls it spawned beside (it did, from tick 1, on 15 of these maps)', () => {
    const r = idleFire('beit_sahwan_2');
    expect(r.atStructures, 'rounds at structures').toBe(0);
    expect(r.atUnits).toBe(0);
  });
  it('the detector sees fire: the same world with the opposition ordered forward fires at units (a detector that cannot see fire proves nothing)', () => {
    const r = idleFire('beit_sahwan_2', true);
    expect(r.atUnits, 'rounds at units').toBeGreaterThan(0);
  });
  it('garrisons nobody (the roof cutaway precondition the KDF force pins too)', () => {
    for (const mapId of ids) {
      const { sim, typeOf, anchors } = world(mapId);
      sarimSandboxSpawns(sim, typeOf, anchors, { civ: true });
      for (let t = 0; t < 2 * TICKS_PER_SECOND; t++) sim.tick();
      for (let id = 0; id < sim.entityCount; id++) {
        expect([sim.state.garrisonedIn[id], sim.state.garrisonGoal[id]], `${mapId}: unit ${id}`).toEqual([-1, -1]);
      }
    }
  });

  it('&civ adds the crowd last, on side 2, one unbroken id block', () => {
    const { sim, typeOf, anchors } = world('beit_sahwan_outskirts');
    const force = sarimSandboxSpawns(sim, typeOf, anchors, { civ: true });
    expect(force.civilians).toEqual(Array.from({ length: SANDBOX_CIV.length }, (_, k) => 41 + k));
    for (const id of force.civilians) expect([sim.state.side[id], typeIdOf(sim, id)]).toEqual([2, 'civilians']);
  });
});

describe('sarimSandboxUnitTypes: the mesh roster', () => {
  it('names exactly the types the Sarim Free play places, with and without &civ', () => {
    for (const civ of [false, true]) {
      const { sim, typeOf, anchors } = world('tel_marum');
      sarimSandboxSpawns(sim, typeOf, anchors, { civ });
      const placed = new Set(Array.from({ length: sim.entityCount }, (_, i) => typeIdOf(sim, i)));
      expect(sorted([...sarimSandboxUnitTypes({ civ })]), `civ ${civ}`).toEqual(sorted([...placed]));
    }
  });
});
