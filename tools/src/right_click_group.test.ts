// GH-3451: one ordinary right-click on an enemy. The app orders those of the selection that can hurt him to fire on him and
// sends the rest to where he stands (`resolveFocus` in packages/app/src/input/intents.ts). Those that fire stop where their
// guns reach, with his tile as their goal, and the rest took the first of them for the head of a queue there: in 322 of 400
// such clicks one squad or one carrier ended its order up to 12 tiles short of him and stood there. The campaign's plans and
// the computer never give the order to fire, so no playtest and no versus table can see it: this is the check that can.
// 30 of those 400 layouts, on shipped units. Without the rule 19 of them strand one.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { fx } from '../../packages/sim/src/fixed';
import { Sim, type UnitTypeJson } from '../../packages/sim/src/sim';

const U = units as unknown as Record<string, UnitTypeJson>;
const f = fx.from;
const LAYOUTS = 30;
/** The enemy: a tank that stands still and has no gun, so only where the others go is decided here. */
const FOE = { ...U.mbt_lavi, id: 'rc_foe', weapons: [], hull: { ...U.mbt_lavi.hull, hp: 20000 }, mobility: { ...U.mbt_lavi.mobility, speed_tiles_s: 0 } } as unknown as UnitTypeJson;
/** A spotter off to the side: the enemy is identified from the start, as the click needs. */
const EYE = {
  id: 'rc_eye',
  role: 'infantry',
  hull: { hp: 100, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 0 },
  sensors: { optics: 3, sight_tiles: 20, signature: 0.01 },
} as unknown as UnitTypeJson;
const FX = 46.5;
const FY = 24.5;

describe('one right-click on an enemy with a mixed selection', () => {
  it('leaves nobody behind: every unit sent along ends beside him', () => {
    let q = 1;
    const rnd = (): number => {
      q = (Math.imul(q, 1103515245) + 12345) & 0x7fffffff;
      return q / 0x7fffffff;
    };
    const stranded: string[] = [];
    let sent = 0;
    for (let k = 0; k < LAYOUTS; k++) {
      const sim = new Sim({ seed: k + 1, width: 64, height: 48, capacity: 32, humanHeld: [true, false] });
      const types: Record<string, number> = {};
      for (const id of ['mbt_lavi', 'inf_squad', 'at_team', 'ifv_namer', 'inf_medic_squad']) types[id] = sim.addUnitType(U[id]);
      const foe = sim.spawn(sim.addUnitType(FOE), 1, f(FX), f(FY), 32768);
      sim.spawn(sim.addUnitType(EYE), 0, f(FX), f(38.5));
      // 4 to 8 units, scattered over a 6 x 5 block with 2 tiles between places.
      const mix = ['mbt_lavi', 'mbt_lavi', rnd() < 0.5 ? 'at_team' : 'mbt_lavi', 'inf_squad', 'inf_squad', 'inf_squad', 'ifv_namer', 'inf_medic_squad'].slice(0, 4 + Math.floor(rnd() * 5));
      const places = Array.from({ length: 30 }, (_, c) => c);
      const x0 = 10 + rnd() * 6;
      const y0 = 14 + rnd() * 10;
      const ids = mix.map((id) => {
        const c = places.splice(Math.floor(rnd() * places.length), 1)[0];
        return sim.spawn(types[id], 0, f(x0 + (c % 6) * 2), f(y0 + Math.floor(c / 6) * 2), 0);
      });
      for (let t = 0; t < 100; t++) sim.tick();
      const firing = ids.filter((id) => sim.canFocus(id, foe) && sim.focusHurts(id, foe));
      const rest = ids.filter((id) => !firing.includes(id));
      expect(firing.length).toBeGreaterThan(0);
      expect(rest.length).toBeGreaterThan(0);
      sent += rest.length;
      sim.queueCommand({ kind: 'attack', ids: firing, target: foe });
      sim.queueCommand({ kind: 'attackMove', ids: rest, x: sim.state.posX[foe], y: sim.state.posY[foe] });
      sim.tick();
      for (let t = 0; t < 3600 && rest.some((id) => sim.state.moving[id] === 1); t++) sim.tick();
      for (const id of rest) {
        const left = Math.hypot(fx.toNumber(sim.state.posX[id]) - FX, fx.toNumber(sim.state.posY[id]) - FY);
        if (sim.state.moving[id] === 1 || left > 4) stranded.push(`click ${k}: ${sim.unitTypes[sim.state.typeIdx[id]].id} ${left.toFixed(1)} tiles away`);
      }
    }
    expect(sent).toBeGreaterThan(60);
    expect(stranded).toEqual([]);
  }, 60000);
});
