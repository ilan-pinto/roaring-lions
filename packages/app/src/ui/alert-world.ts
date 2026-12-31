/**
 * The one adapter between a running mission and `alerts.ts`'s `AlertWorld`.
 *
 * It lived inline in `main.ts` until WP-P5, where no test could reach it --
 * importing `main.ts` boots the app. Pulled out so the alert layer can be
 * fed by a REAL `Sim` and `MissionRuntime` in a test (`alert-world.test.ts`)
 * through exactly the adapter the game uses, rather than through a fixture
 * that agrees with the model by construction.
 *
 * Read-only on the sim (invariant 4): every member reads state the sim and
 * the runtime already hold. Nothing here adds an event.
 */
import { fx, type MissionJson, type MissionRuntime, type Sim } from '@lions/sim';
import { isOwnSide } from '@lions/render';
import type { Place } from './alert-place';
import { roundsFull, roundsSpent } from './rounds-card';
import type { AlertTier, AlertWave, AlertWorld } from './alerts';
import { reinforceTrigger } from './mission-notice';
import { objectivePoint, type MinimapMap } from './minimap';

type Point = { x: number; y: number };

export interface AlertWorldDeps {
  sim: Sim;
  /** Null in a sandbox, which has no mission. Read through a thunk because
   *  `main.ts` assigns its runtime after the adapter is built. */
  runtime: () => MissionRuntime | null;
  mission: MissionJson | null;
  map: Pick<MinimapMap, 'zones' | 'markers' | 'width'>;
  /** Display names by unit type id (`@lions/data`'s `units`). */
  units: Readonly<Record<string, { name?: string } | undefined>>;
  /** GH-1406: the locale-aware lookup (`unit-text.ts`'s `unitName`); when given it wins over `units`, which stays the test seam. */
  unitName?: (typeId: string) => string;
  /** Where a tile point lies from the camera, right now (`main.ts` asks the
   *  renderer's projection; a test hands in a rule). */
  placeOf: (x: number, y: number) => Place;
  /** The side the player commands (network design §5.1), 0 in single-player. */
  viewer: number;
}

export function alertWorldFor(d: AlertWorldDeps): AlertWorld {
  const { sim, map } = d;
  const markerAt = (name: string): Point | null => {
    const m = map.markers[name];
    return m === undefined ? null : { x: m[0] + 0.5, y: m[1] + 0.5 };
  };
  const typeOf = (entity: number): string => sim.unitTypes[sim.state.typeIdx[entity]]?.id ?? '';
  return {
    /**
     * `posOf` reads the position of an entity that is usually DEAD -- that is
     * the whole point of `unitLost` -- which is safe because the sim clears
     * `alive` and leaves `posX`/`posY` where the casualty fell. The bounds
     * guard is not defensive noise: an id past `entityCount` would read
     * `undefined` out of a typed array and turn into `NaN` through
     * `fx.toNumber`, which flashes nowhere and jumps the camera to nowhere,
     * silently.
     */
    posOf: (entity) => {
      if (entity < 0 || entity >= sim.entityCount) return null;
      return { x: fx.toNumber(sim.state.posX[entity]), y: fx.toNumber(sim.state.posY[entity]) };
    },
    sideOf: (entity) => sim.state.side[entity],
    typeOf,
    // The same lookup the deploy panel's `broughtFor` caller uses, so a feed
    // line and a briefing line name a unit the same way.
    unitName: (typeId) => d.unitName?.(typeId) ?? d.units[typeId]?.name ?? typeId,
    // Through `minimap.ts`'s own `objectivePoint`, so the camera lands on the
    // diamond the minimap drew, by construction.
    objectiveAt: (id) => {
      const o = d.runtime()?.objectiveList.find((x) => x.id === id);
      return o === undefined ? null : objectivePoint(o, map);
    },
    placeOf: d.placeOf,
    lossTier: (entity, typeId): AlertTier => {
      // A named veteran is a loss the brigade remembers (WP-G-E4's memorial).
      if (d.runtime()?.rosterEntryOf(entity)?.name !== undefined) return 'major';
      const type = sim.unitTypes.find((u) => u.id === typeId);
      if (type === undefined) return 'important';
      // A kamikaze drone ends its own life on purpose: spent ordnance, not a
      // loss that changes the plan.
      if (type.isKamikaze) return 'important';
      return type.isAir || type.wheeled ? 'major' : 'important';
    },
    isWoundedType: (typeId) => sim.unitTypes.find((u) => u.id === typeId)?.isWounded === true,
    // GH-3284: the unit's own magazines, read now.
    roundsSpent: (entity) => roundsSpent(sim.unitTypes[sim.state.typeIdx[entity]]?.weapons ?? [], sim.state.storesLeft, entity),
    roundsFull: (entity) => roundsFull(sim.unitTypes[sim.state.typeIdx[entity]]?.weapons ?? [], sim.state.storesLeft, entity),
    waves: (d.mission?.enemy?.waves ?? []) as readonly AlertWave[],
    objectiveDone: (id) => d.runtime()?.objectiveList.find((o) => o.id === id)?.status === 'complete',
    markerAt,
    arrivedAt: (typeId) => {
      // The dock's unit is the newest of its type on the viewer's side: the
      // runtime spawns it in the same tick it reports `built`.
      for (let i = sim.entityCount - 1; i >= 0; i--) {
        if (!isOwnSide(sim.state.side[i], d.viewer) || sim.state.alive[i] !== 1) continue;
        if (typeOf(i) !== typeId) continue;
        return { x: fx.toNumber(sim.state.posX[i]), y: fx.toNumber(sim.state.posY[i]) };
      }
      return null;
    },
    viewer: d.viewer,
    zoneAt: (zone) => {
      const z = map.zones[zone];
      return z ? { x: z[0] + z[2] / 2, y: z[1] + z[3] / 2 } : null;
    },
    zoneHolder: (zone) => d.runtime()?.incomeZones.find((z) => z.zone === zone)?.holder ?? -1,
    supplyCutAt: (zone) => {
      const rt = d.runtime();
      // Reused storage in the runtime: read it now, keep nothing.
      const line = zone === null ? rt?.convoyRoute : rt?.incomeZones.find((z) => z.zone === zone);
      const route = line?.route;
      if (!line || !route || route.length === 0 || map.width <= 0) return null;
      const span = line.cutSpan;
      const i = span !== null ? route[span[0]] : route[Math.floor(route.length / 2)];
      if (i === undefined) return null;
      return { x: (i % map.width) + 0.5, y: Math.floor(i / map.width) + 0.5 };
    },
    supplyCut: (zone) => {
      const rt = d.runtime();
      const line = zone === null ? rt?.convoyRoute : rt?.incomeZones.find((z) => z.zone === zone);
      return line?.cut ?? null;
    },
    // F4: the viewer's lines, read now (the runtime builds the list fresh).
    productionLines: () => {
      const rt = d.runtime();
      if (rt === null || (d.viewer !== 0 && d.viewer !== 1)) return [];
      return rt.productionLines(d.viewer).map((l) => ({
        contested: l.contested,
        exit: { x: fx.toNumber(l.exit[0]), y: fx.toNumber(l.exit[1]) },
      }));
    },
    reinforcement: (triggerId) => {
      const r = reinforceTrigger<{ marker?: string; at?: readonly number[] }>(d.mission ?? undefined, triggerId);
      if (r === null) return null;
      const points: Point[] = [];
      for (const u of r.units) {
        const p = u.marker !== undefined ? markerAt(u.marker) : u.at !== undefined ? { x: u.at[0] + 0.5, y: u.at[1] + 0.5 } : null;
        if (p) points.push(p);
      }
      return { label: r.label, points };
    },
  };
}
