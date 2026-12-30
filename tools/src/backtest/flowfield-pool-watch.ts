// GH-2432 (report-only): watch the flow-field pool from OUTSIDE the sim. Nothing under packages/sim is edited: two private Sim methods
// (TypeScript `private` is erased at runtime) are wrapped on the prototype by `watchPool` and put back by its `restore`.
//
//   evictableField  `fieldFor` calls it on a cache miss once the pool holds MAX_FLOW_FIELDS. A slot it returns (>= 0) is reused:
//                   if that slot still held a goal (`fieldGoalKey` >= 0) a KEYED goal was EVICTED: a cached field no living unit
//                   follows (`evictableField` never takes a followed one), dropped so that asking for it again recomputes it. If
//                   `recomputeFields` had already unkeyed it (key -1) nothing was lost (an unkeyed reuse). -1 means no slot could be
//                   taken and the pool grows.
//                   The wrapper reads the slot's goal and domain on return, before `fieldFor` overwrites them.
//   fieldFor        every field request. A request whose (domain, goal) was evicted earlier is a REBUILD, and its delay is the ticks
//                   since that eviction. It needs no separate miss test: an evicted goal is out of the pool until a request
//                   rebuilds it, and that rebuild clears the record, so a request for a recorded goal is always a miss.
//                   Two limits: a rebuild after a later terrain change is still counted, though that change would have unkeyed
//                   the field anyway (nothing follows it); and the key is the domain the sim resolved, so once a mid-mission
//                   boulder split separates the vehicle domain from foot, a vehicle asking for a goal whose foot field was evicted
//                   is a different field, not a rebuild.
//
// Per Sim, in a WeakMap: playtest builds one Sim a run.
import type { Sim } from '@lions/sim';

export interface PoolWatch {
  /** Keyed goals (cached fields no living unit follows) dropped to make room. */
  evictions: number;
  /** Slots reused that `recomputeFields` had already unkeyed: no goal lost. */
  unkeyedReuses: number;
  /** For each rebuild of an evicted goal, the ticks since it was evicted, in order. */
  rebuilds: number[];
  /** The tick of each eviction, in order. */
  evictionTicks: number[];
}

interface PoolInsides {
  tickCount: number;
  fields: unknown[];
  fieldGoalKey: Int32Array | number[];
  fieldDomain: Uint8Array | number[];
}

type Method = (...a: unknown[]) => unknown;

export function watchPool(simProto: object): { of: (sim: Sim) => PoolWatch; restore: () => void } {
  const proto = simProto as Record<string, Method>;
  const origEvict = proto.evictableField;
  const origFieldFor = proto.fieldFor;
  if (typeof origEvict !== 'function' || typeof origFieldFor !== 'function') throw new Error('flowfield-pool-watch: no evictableField/fieldFor on the Sim prototype -- the pool moved');
  const watches = new WeakMap<object, PoolWatch & { evictedAt: Map<string, number> }>();
  const state = (sim: object): PoolWatch & { evictedAt: Map<string, number> } => {
    let w = watches.get(sim);
    if (w === undefined) {
      w = { evictions: 0, unkeyedReuses: 0, rebuilds: [], evictionTicks: [], evictedAt: new Map() };
      watches.set(sim, w);
    }
    return w;
  };
  proto.evictableField = function watchedEvict(this: PoolInsides, ...a: unknown[]): unknown {
    const idx = origEvict.apply(this, a) as number;
    if (idx >= 0) {
      const w = state(this);
      const key = this.fieldGoalKey[idx];
      if (key >= 0) {
        w.evictions++;
        w.evictionTicks.push(this.tickCount);
        w.evictedAt.set(`${this.fieldDomain[idx]}:${key}`, this.tickCount);
      } else {
        w.unkeyedReuses++;
      }
    }
    return idx;
  };
  proto.fieldFor = function watchedFieldFor(this: PoolInsides, ...a: unknown[]): unknown {
    const idx = origFieldFor.apply(this, a) as number;
    const w = state(this);
    const k = `${this.fieldDomain[idx]}:${this.fieldGoalKey[idx]}`;
    const at = w.evictedAt.get(k);
    if (at !== undefined) {
      w.rebuilds.push(this.tickCount - at);
      w.evictedAt.delete(k);
    }
    return idx;
  };
  return {
    // A copy as it stands now: read it again after more ticks.
    of: (sim) => {
      const w = watches.get(sim);
      return w === undefined ? { evictions: 0, unkeyedReuses: 0, rebuilds: [], evictionTicks: [] } : { evictions: w.evictions, unkeyedReuses: w.unkeyedReuses, rebuilds: [...w.rebuilds], evictionTicks: [...w.evictionTicks] };
    },
    restore: () => {
      proto.evictableField = origEvict;
      proto.fieldFor = origFieldFor;
    },
  };
}
