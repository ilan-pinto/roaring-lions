// GH-1907 census: what Free play's unordered opposition does to structures in its first 600 ticks.
//
//   cd tools && npx tsx src/probe/breach-census.ts [seed] [ticks]  > before.txt        (then again after the fix)
//
// For every map the Free play picker lists, in both Free plays (the KDF one, where the Sarim opposition is placed by `sandboxSpawns`, and
// the Sarim one, where the KDF opposition is placed by `versusSpawns` through `sarimSandboxSpawns`), the world is built the way the app
// builds it (`applyTerrain`, `standMapStructures`, every unit type the force names, the sandbox anchors), NOBODY IS ORDERED, and it runs.
// Per world it reports: how many side-1 units start within the breach reach (2.5 tiles) of a structure the breach rule may cut, how many
// rounds side 1 fires at structures by the end, how many structures are destroyed, how many of the shooters are aircraft, and the first
// tick a structure is shot. Side 0 is human-held, as in the app, so it never breaches.
import { applyTerrain, parseMap, units, type MapJson } from '../../../packages/data/src/index';
import { maps } from '../../../packages/data/src/content';
import { standMapStructures } from '../../../packages/app/src/map-sim';
import { sandboxAnchors } from '../../../packages/app/src/sandbox-anchors';
import { sandboxUnitTypes } from '../../../packages/app/src/sandbox-force';
import { sandboxSpawns } from '../../../packages/app/src/sandbox-spawn';
import { sarimSandboxSpawns, sarimSandboxUnitTypes } from '../../../packages/app/src/sandbox-sarim';
import { Sim } from '../../../packages/sim/src/sim';

const SEED = Number(process.argv[2] ?? 20261118);
const TICKS = Number(process.argv[3] ?? 600);
const EXTRAS = { tunnel: true, sur: true, civ: true, works: false };
const BREACH_RANGE_SQ = 2.5 * 2.5;

interface Row {
  readonly map: string;
  readonly flavour: 'kdf' | 'sarim';
  nearStart: number;
  rounds: number;
  aircraftRounds: number;
  lost: number;
  firstShot: number;
  shooters: string[];
  side0Rounds: number;
}

function world(mapId: string, flavour: 'kdf' | 'sarim'): Sim {
  const parsed = parseMap((maps as Record<string, MapJson>)[mapId]);
  const sim = new Sim({ seed: SEED, width: parsed.width, height: parsed.height, capacity: 256 });
  applyTerrain(parsed, sim);
  standMapStructures(sim, parsed);
  const typeOf = new Map<string, number>();
  const ids = flavour === 'kdf' ? sandboxUnitTypes(EXTRAS) : sarimSandboxUnitTypes({ civ: EXTRAS.civ });
  for (const id of ids) typeOf.set(id, sim.addUnitType((units as Record<string, unknown>)[id] as never));
  const anchors = sandboxAnchors(parsed);
  if (flavour === 'kdf') sandboxSpawns(sim, typeOf, anchors, EXTRAS);
  else sarimSandboxSpawns(sim, typeOf, anchors, { civ: EXTRAS.civ });
  return sim;
}

function measure(mapId: string, flavour: 'kdf' | 'sarim'): Row {
  const sim = world(mapId, flavour);
  const row: Row = { map: mapId, flavour, nearStart: 0, rounds: 0, aircraftRounds: 0, lost: 0, firstShot: -1, shooters: [], side0Rounds: 0 };
  const alive0 = sim.structures.alive.slice(0, sim.structureCount);
  const st = sim.state;
  // side-1 units that start within reach of a structure the rule could cut (neutral, ungarrisonable, below the ROE bar), by tile centre
  for (let i = 0; i < sim.entityCount; i++) {
    if (st.alive[i] !== 1 || st.side[i] !== 1) continue;
    for (let s = 0; s < sim.structureCount; s++) {
      if (sim.structures.alive[s] !== 1) continue;
      const dx = (st.posX[i] - sim.structures.cx[s]) / 65536;
      const dy = (st.posY[i] - sim.structures.cy[s]) / 65536;
      if (dx * dx + dy * dy <= BREACH_RANGE_SQ + 4) {
        row.nearStart++;
        break;
      }
    }
  }
  const shooters = new Set<string>();
  for (let t = 0; t < TICKS; t++) {
    for (const e of sim.tick()) {
      if (e.kind === 'fire' && e.structure !== undefined && st.side[e.shooter] === 0) row.side0Rounds++;
      if (e.kind !== 'fire' || e.structure === undefined || st.side[e.shooter] !== 1) continue;
      row.rounds++;
      if (row.firstShot < 0) row.firstShot = t;
      const type = sim.unitTypes[st.typeIdx[e.shooter]];
      shooters.add(type.id);
      if (type.isAir) row.aircraftRounds++;
    }
  }
  row.shooters = [...shooters].sort();
  for (let s = 0; s < alive0.length; s++) if (alive0[s] === 1 && sim.structures.alive[s] === 0) row.lost++;
  return row;
}

const ids = Object.keys(maps).sort();
const rows: Row[] = [];
for (const flavour of ['sarim', 'kdf'] as const) {
  for (const id of ids) {
    try {
      rows.push(measure(id, flavour));
    } catch (e) {
      console.error(`${flavour} ${id}: not run (${(e as Error).message})`);
    }
  }
}
for (const flavour of ['sarim', 'kdf'] as const) {
  const r = rows.filter((x) => x.flavour === flavour);
  const firing = r.filter((x) => x.rounds > 0);
  const air = r.filter((x) => x.aircraftRounds > 0);
  console.log(`\n=== ${flavour === 'sarim' ? 'Sarim' : 'KDF'} Free play, seed ${SEED}, ${TICKS} ticks, nobody ordered: ${r.length} maps ===`);
  console.log(`maps where side 1 fires at a structure: ${firing.length}; maps with an aircraft doing it: ${air.length}; maps with a side-1 unit near a structure at tick 0: ${r.filter((x) => x.nearStart > 0).length}`);
  console.log(`rounds at structures, total: ${r.reduce((a, x) => a + x.rounds, 0)}; structures lost, total: ${r.reduce((a, x) => a + x.lost, 0)}`);
  console.log('map                      near  rounds  air   lost  first  shooters');
  const otherLoss = r.filter((x) => x.rounds === 0 && x.lost > 0);
  if (otherLoss.length > 0) console.log(`structures lost with NO side-1 round at a structure: ${otherLoss.map((x) => `${x.map} (${x.lost}, side-0 rounds at structures ${x.side0Rounds})`).join('; ')}`);
  for (const x of firing) console.log(`${x.map.padEnd(24)} ${String(x.nearStart).padStart(4)} ${String(x.rounds).padStart(7)} ${String(x.aircraftRounds).padStart(4)} ${String(x.lost).padStart(5)} ${String(x.firstShot).padStart(6)}  ${x.shooters.join(',')}`);
}
