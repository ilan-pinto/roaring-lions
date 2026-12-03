// GH-1360 S4: `&layout=table` (dev) keeps the spawn tables' own offsets in a Free play, for the KDF force and the Sarim one. It is what the visual gate's captures
// pass (`capture-protocol.ts`), so their frames do not depend on the start layout. Built through the real spawners on a real map, with an oracle read off the tables
// (anchor plus offset), not off the layout code.
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, parseMap, units, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { sandboxAnchors } from './sandbox-anchors';
import { standMapStructures } from './map-sim';
import { SANDBOX_KDF } from './sandbox-force';
import { sandboxSpawns } from './sandbox-spawn';
import { sarimSandboxSpawns } from './sandbox-sarim';
import { VERSUS_SARIM } from './net/versus-force';

const MAP: MapId = 'tile_green';

function world() {
  const parsed = parseMap(maps[MAP]);
  const sim = new Sim({ seed: 20261130, width: parsed.width, height: parsed.height, capacity: 256 });
  applyTerrain(parsed, sim);
  standMapStructures(sim, parsed);
  const typeOf = new Map<string, number>();
  for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
  return { sim, typeOf, anchors: sandboxAnchors(parsed) };
}

/** How far each body of `ids` stands from `at[i]` (tile units), in order. */
function offBy(sim: Sim, ids: readonly number[], at: readonly (readonly [number, number])[]): number[] {
  return ids.map((id, i) => Math.hypot(sim.state.posX[id] / 65536 - at[i][0], sim.state.posY[id] / 65536 - at[i][1]));
}

describe('&layout=table keeps the tables\' offsets in a Free play (GH-1360 S4)', () => {
  it('the KDF force: with the table layout every body stands within two tiles of its table offset from the friendly anchor; with the assembly many do not', () => {
    const want = (a: { friendly: readonly number[] }) => SANDBOX_KDF.map(([, dx, dy]) => [a.friendly[0] + dx + 0.5, a.friendly[1] + dy + 0.5] as const);
    const table = world();
    const tabled = sandboxSpawns(table.sim, table.typeOf, table.anchors, { tunnel: false, sur: false, civ: false, works: false, layout: 'table' });
    expect(Math.max(...offBy(table.sim, tabled.player, want(table.anchors)))).toBeLessThanOrEqual(2);
    const asm = world();
    const laid = sandboxSpawns(asm.sim, asm.typeOf, asm.anchors, { tunnel: false, sur: false, civ: false, works: false });
    expect(offBy(asm.sim, laid.player, want(asm.anchors)).filter((d) => d > 2).length).toBeGreaterThan(5);
    // The bodies are the same ones: ids, order and types do not depend on the layout.
    expect(tabled.player).toEqual(laid.player);
  });

  it('the Sarim force: the same, off the versus Sarim table', () => {
    const want = (a: { friendly: readonly number[] }) => VERSUS_SARIM.map(([, dx, dy]) => [a.friendly[0] + dx + 0.5, a.friendly[1] + dy + 0.5] as const);
    const table = world();
    const tabled = sarimSandboxSpawns(table.sim, table.typeOf, table.anchors, { civ: false, layout: 'table' });
    expect(Math.max(...offBy(table.sim, tabled.player, want(table.anchors)))).toBeLessThanOrEqual(2);
    const asm = world();
    const laid = sarimSandboxSpawns(asm.sim, asm.typeOf, asm.anchors, { civ: false });
    expect(offBy(asm.sim, laid.player, want(asm.anchors)).filter((d) => d > 2).length).toBeGreaterThan(5);
    expect(tabled.player).toEqual(laid.player);
  });
});
