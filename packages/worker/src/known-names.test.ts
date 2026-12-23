/** GH-3004: the sets of names behind the /stats counts are the game's own. Each is held here to where the game keeps it, so a unit, a
 *  cause, an objective or a graphics-card family that is added there and not here fails; until then the page counts it as other. */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { gpuFamily, TELEMETRY_ORDER_VERBS } from '@lions/data/telemetry';
import { CAMPAIGN_OBJECTIVES } from './campaign-objectives';
import { CAMPAIGN_ORDER } from './campaign-order';
import { CAUSES_MAX, causesOf, crashHash, GPU_FAMILIES, OTHER, PLAIN_CAUSES, UNIT_IDS, UNIT_MAX } from './known-names';
import { openTestD1 } from './test-d1';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const json = <T>(dir: string): T[] => readdirSync(ROOT + dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${ROOT}${dir}/${f}`, 'utf8')) as T);
interface Mission {
  id: string;
  objectives: { id: string }[];
}

describe('the known names', () => {
  it("units: every unit file of the player's side, and no other", () => {
    const files = json<{ id: string; faction: string } | { id: string; faction: string }[]>('data/units').flat();
    expect([...UNIT_IDS].sort()).toEqual(files.filter((u) => u.faction === 'kdf').map((u) => u.id).sort());
    expect(UNIT_IDS.length).toBeGreaterThanOrEqual(30);
    for (const id of UNIT_IDS) expect(id).toMatch(/^[a-z0-9_]+$/); // a path in SQL, unquoted
  });

  it('units: every one a mission can give the player is among them', () => {
    // What `deployed` and `fromRoster` count: placements and reinforcements of the player's side. An oracle of its own: any `unit` beside a player's side.
    const known = new Set(UNIT_IDS);
    const given = new Set<string>();
    const walk = (node: unknown, force: boolean): void => {
      if (Array.isArray(node)) for (const x of node) walk(x, force);
      else if (typeof node === 'object' && node !== null) {
        const o = node as Record<string, unknown>;
        if (force && typeof o.unit === 'string') given.add(o.unit);
        for (const [k, v] of Object.entries(o)) walk(v, force || k === 'starting_force');
      }
    };
    for (const m of json<Mission>('data/missions')) walk(m, false);
    expect(given.size).toBeGreaterThan(5);
    expect([...given].filter((u) => !known.has(u))).toEqual([]);
  });

  it('objectives: every mission file, in its order; causes: the three plain ones the sim ends a mission with, then an objective each', () => {
    const missions = json<Mission>('data/missions');
    for (const id of CAMPAIGN_ORDER) {
      const objectives = missions.find((m) => m.id === id)?.objectives.map((o) => o.id);
      expect(CAMPAIGN_OBJECTIVES[id], id).toEqual(objectives);
      expect(causesOf(id), id).toEqual(['force_destroyed', 'roe_collapse', 'withdrawn', ...(objectives ?? []).map((o) => `objective:${o}`)]);
      expect(causesOf(id).length).toBeLessThanOrEqual(CAUSES_MAX);
    }
    const sim = /export type DefeatCause = ([^;]+);/.exec(readFileSync(`${ROOT}packages/sim/src/mission.ts`, 'utf8'))?.[1] ?? '';
    expect(sim.split(' | ')).toEqual([...PLAIN_CAUSES.map((c) => `'${c}'`), '{ objective: string }']);
    const schema = JSON.stringify(JSON.parse(readFileSync(`${ROOT}data/schemas/telemetry_event.schema.json`, 'utf8')));
    expect(schema).toContain(`"^(${PLAIN_CAUSES.join('|')}|objective:`);
  });

  it('graphics cards: what gpuFamily makes of the cards there are is in the list, and the list holds nothing it never makes', () => {
    const cards = [
      ...[1, 2, 3, 4, 5].map((n) => `Apple M${n} Pro`), ...[12, 14, 18].map((n) => `Apple A${n} GPU`), 'Apple GPU',
      ...['GTX 1060', 'GTX 1660 Ti', 'RTX 2070', 'RTX 3080', 'RTX 4090', 'RTX 5080'].map((n) => `ANGLE (NVIDIA, NVIDIA GeForce ${n} Direct3D11)`), 'NVIDIA Quadro P2000',
      ...['580', '6800 XT', '7900 XTX', '9070 XT'].map((n) => `AMD Radeon RX ${n}`), 'AMD Radeon Pro 5500M',
      'Intel(R) Arc(TM) A770', 'Intel(R) Iris(R) Xe Graphics', 'Intel Iris Plus', 'Intel(R) UHD Graphics 630', 'Intel(R) HD Graphics 520', 'Intel GMA',
      'Adreno (TM) 660', 'Adreno (TM) 740', 'Adreno X1', 'Mali-G78', 'Google SwiftShader', 'PowerVR', '', null,
    ];
    for (const card of cards) expect(GPU_FAMILIES, String(card)).toContain(gpuFamily(card));
    // Each family is one the client can send: its own name, or its maker's card of that series, comes back as it.
    const source: Record<string, string> = { 'Software (no GPU)': 'software', Unknown: '', Other: 'x', 'ARM Mali': 'Mali', 'Intel HD': 'Intel HD Graphics' };
    for (const f of GPU_FAMILIES) {
      const card = source[f] ?? f.replace(/(RTX|GTX) (\d\d)-series/, '$1 $200').replace(/RX (\d)000-series/, 'RX $1000').replace(/Adreno (\d)xx/, 'Adreno $100');
      expect(gpuFamily(card), f).toBe(f);
      expect(f).not.toMatch(/['|]/); // a literal in SQL, between bars
    }
    expect(new Set(GPU_FAMILIES).size).toBe(GPU_FAMILIES.length);
  });

  it('a crash hash is eight lower-case hex digits, as the client makes it', () => {
    const db = openTestD1();
    const of = (h: string | null) => (db.raw.prepare(`SELECT ${crashHash('?1')} AS h`).get(h) as { h: string | null }).h;
    expect(['0123abcf', '0123ABCF', '0123abc', '0123abcde', '0123abcg', '', null].map(of)).toEqual(['0123abcf', null, null, null, null, null, null]);
    expect(readFileSync(`${ROOT}packages/data/src/telemetry.ts`, 'utf8')).toMatch(/STACK_HASH_PATTERN = \/\^\[0-9a-f\]\{8\}\$\//);
  });

  it('the shared key is no name the game has, and no verb is spelled in a way a path cannot hold', () => {
    expect(OTHER).toBe('~other');
    for (const v of TELEMETRY_ORDER_VERBS) expect(v).toMatch(/^[A-Za-z0-9_]+$/);
  });

  it('the ceiling of one unit in one event is well past what a mission gives', () => {
    expect(UNIT_MAX).toBe(100);
    const most = Math.max(...json<Mission>('data/missions').map((m) => {
      const counts: Record<string, number> = {};
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) node.forEach(walk);
        else if (typeof node === 'object' && node !== null) {
          const o = node as { unit?: unknown; count?: unknown };
          if (typeof o.unit === 'string') counts[o.unit] = (counts[o.unit] ?? 0) + (typeof o.count === 'number' ? o.count : 1);
          Object.values(node).forEach(walk);
        }
      };
      walk((m as unknown as { starting_force?: unknown }).starting_force);
      return Math.max(0, ...Object.values(counts));
    }));
    expect(most).toBeGreaterThan(0);
    expect(most * 10).toBeLessThanOrEqual(UNIT_MAX);
  });
});
