/**
 * GH-2670: pins on the casual queue's bindings in the two Worker configs (GH-687, PR 2664), in the style of
 * `relay-config.test.ts`: one pure function over the parsed configs, the repo's configs held to it, and constructed
 * configs proving each rule can fail. The values are literals, never read back from the config under test.
 *
 * `QUEUE` is the game Worker's own `Matchmaker` (migration `mm-v1`), never the relay's: the object polls a room's
 * /state, and a room never calls it. `/api/queue/ws` answers 503 while `QUEUE_LIMIT` is unbound, so the two travel
 * together, and the limiter's namespace must be its own: a shared `namespace_id` would make two routes spend one
 * budget.
 */
import { describe, expect, it } from 'vitest';
import { declaresSqliteClass, doBinding, readCfg, type WranglerCfg } from './wrangler-cfg';

export function queueConfigProblems(game: WranglerCfg, relay: WranglerCfg): string[] {
  const out: string[] = [];
  const queue = doBinding(game, 'QUEUE');
  if (queue === undefined) out.push('the game config binds no QUEUE');
  else {
    if (queue.class_name !== 'Matchmaker') out.push(`QUEUE binds ${queue.class_name}, not Matchmaker`);
    if (queue.script_name !== undefined) out.push(`QUEUE has script_name ${queue.script_name}: it must be the game Worker's own class`);
    const limit = (game.ratelimits ?? []).find((r) => r.name === 'QUEUE_LIMIT');
    if (limit === undefined) out.push('QUEUE is bound but ratelimit QUEUE_LIMIT is missing');
    else {
      if (limit.simple?.limit !== 6 || limit.simple.period !== 60) out.push(`QUEUE_LIMIT is ${String(limit.simple?.limit)} per ${String(limit.simple?.period)} s, not 6 per 60 s`);
      if (limit.namespace_id !== '1009') out.push(`QUEUE_LIMIT's namespace_id is ${String(limit.namespace_id)}, not 1009`);
    }
  }
  const seen = new Map<string, string>();
  // A namespace_id is account-wide, so the relay's limiters (none today) share the space with the game's.
  for (const r of [...(game.ratelimits ?? []), ...(relay.ratelimits ?? [])]) {
    if (r.namespace_id === undefined) { out.push(`ratelimit ${r.name} has no namespace_id`); continue; }
    const first = seen.get(r.namespace_id);
    if (first !== undefined) out.push(`ratelimits ${first} and ${r.name} share namespace_id ${r.namespace_id}`);
    else seen.set(r.namespace_id, r.name);
  }
  if (doBinding(relay, 'QUEUE') !== undefined) out.push('the relay config binds QUEUE');
  if (!declaresSqliteClass(game, 'mm-v1', 'Matchmaker')) out.push('the game config declares no mm-v1 migration with Matchmaker');
  return out;
}

const game = readCfg('wrangler.jsonc');
const relay = readCfg('wrangler.relay.jsonc');

/** A config that passes, written out: the constructed cases below each break one thing in it. */
const good: WranglerCfg = {
  durable_objects: { bindings: [{ name: 'ROOMS', class_name: 'MatchRoom' }, { name: 'QUEUE', class_name: 'Matchmaker' }] },
  migrations: [{ tag: 'net-v1', new_sqlite_classes: ['MatchRoom'] }, { tag: 'mm-v1', new_sqlite_classes: ['Matchmaker'] }],
  ratelimits: [
    { name: 'INGEST_LIMIT', namespace_id: '1001', simple: { limit: 20, period: 60 } },
    { name: 'ACCOUNT_OP_LIMIT', namespace_id: '1008', simple: { limit: 60, period: 60 } },
    { name: 'QUEUE_LIMIT', namespace_id: '1009', simple: { limit: 6, period: 60 } },
  ],
};
const goodRelay: WranglerCfg = { name: 'roaring-lions-relay', durable_objects: { bindings: [{ name: 'ROOMS', class_name: 'MatchRoom' }] } };
const withQueue = (b: { name: string; class_name: string; script_name?: string }): WranglerCfg => ({
  ...good,
  durable_objects: { bindings: [{ name: 'ROOMS', class_name: 'MatchRoom' }, b] },
});
const withLimit = (r: { name: string; namespace_id?: string; simple?: { limit: number; period: number } }): WranglerCfg => ({
  ...good,
  ratelimits: [...(good.ratelimits ?? []).filter((x) => x.name !== 'QUEUE_LIMIT'), r],
});

describe('the casual queue bindings (GH-2670)', () => {
  it('the repo configs: QUEUE, QUEUE_LIMIT at 6 per 60 s on 1009, unique namespaces, no QUEUE on the relay, mm-v1', () => {
    expect(queueConfigProblems(game, relay)).toEqual([]);
  });

  it('falsification: the written-out good config passes, and each broken copy says what broke', () => {
    expect(queueConfigProblems(good, goodRelay)).toEqual([]);
    expect(queueConfigProblems(withQueue({ name: 'QUEUES', class_name: 'Matchmaker' }), goodRelay)).toEqual(['the game config binds no QUEUE']);
    expect(queueConfigProblems(withQueue({ name: 'QUEUE', class_name: 'MatchRoom' }), goodRelay)).toEqual(['QUEUE binds MatchRoom, not Matchmaker']);
    expect(queueConfigProblems(withQueue({ name: 'QUEUE', class_name: 'Matchmaker', script_name: 'roaring-lions-relay' }), goodRelay)).toEqual([
      "QUEUE has script_name roaring-lions-relay: it must be the game Worker's own class",
    ]);
    expect(queueConfigProblems({ ...good, ratelimits: (good.ratelimits ?? []).filter((r) => r.name !== 'QUEUE_LIMIT') }, goodRelay)).toEqual([
      'QUEUE is bound but ratelimit QUEUE_LIMIT is missing',
    ]);
    expect(queueConfigProblems(withLimit({ name: 'QUEUE_LIMIT', namespace_id: '1009', simple: { limit: 600, period: 60 } }), goodRelay)).toEqual([
      'QUEUE_LIMIT is 600 per 60 s, not 6 per 60 s',
    ]);
    expect(queueConfigProblems(withLimit({ name: 'QUEUE_LIMIT', namespace_id: '1009', simple: { limit: 6, period: 600 } }), goodRelay)).toEqual([
      'QUEUE_LIMIT is 6 per 600 s, not 6 per 60 s',
    ]);
    expect(queueConfigProblems(withLimit({ name: 'QUEUE_LIMIT', namespace_id: '1010', simple: { limit: 6, period: 60 } }), goodRelay)).toEqual([
      "QUEUE_LIMIT's namespace_id is 1010, not 1009",
    ]);
    expect(queueConfigProblems(withLimit({ name: 'QUEUE_LIMIT', namespace_id: '1001', simple: { limit: 6, period: 60 } }), goodRelay)).toEqual([
      "QUEUE_LIMIT's namespace_id is 1001, not 1009",
      'ratelimits INGEST_LIMIT and QUEUE_LIMIT share namespace_id 1001',
    ]);
    expect(queueConfigProblems({ ...good, ratelimits: [...(good.ratelimits ?? []), { name: 'OTHER_LIMIT', namespace_id: '1009' }] }, goodRelay)).toEqual([
      'ratelimits QUEUE_LIMIT and OTHER_LIMIT share namespace_id 1009',
    ]);
    expect(queueConfigProblems(good, { ...goodRelay, durable_objects: { bindings: [{ name: 'QUEUE', class_name: 'Matchmaker', script_name: 'roaring-lions' }] } })).toEqual([
      'the relay config binds QUEUE',
    ]);
    expect(queueConfigProblems(good, { ...goodRelay, ratelimits: [{ name: 'RELAY_LIMIT', namespace_id: '1009', simple: { limit: 6, period: 60 } }] })).toEqual([
      'ratelimits QUEUE_LIMIT and RELAY_LIMIT share namespace_id 1009',
    ]);
    expect(queueConfigProblems({ ...good, migrations: [{ tag: 'net-v1', new_sqlite_classes: ['MatchRoom'] }] }, goodRelay)).toEqual([
      'the game config declares no mm-v1 migration with Matchmaker',
    ]);
    expect(queueConfigProblems({ ...good, migrations: [{ tag: 'net-v1', new_sqlite_classes: ['MatchRoom', 'Matchmaker'] }] }, goodRelay)).toEqual([
      'the game config declares no mm-v1 migration with Matchmaker',
    ]);
  });
});
