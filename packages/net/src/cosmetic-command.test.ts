// GH-1416 C2 (guard C2, runtime half): a command on the wire carries no cosmetic. `cleanCommand` rebuilds every command field by field, so a
// field it does not name never reaches `Sim.queueCommand`, and a room cannot smuggle a crest, a badge or a selection into a match through one.
// The lint fence (tools/src/lint/cosmetics-fence.test.ts) stops a module importing the catalogue; this stops a RECEIVED command carrying one.
import { describe, expect, it } from 'vitest';
import { COMMAND_KINDS, cleanCommand, parseClientMsg } from './protocol';

/** One valid command of every kind, written as literals (an oracle that imports nothing from the code under test but the function itself). */
const SAMPLES: Record<(typeof COMMAND_KINDS)[number], Record<string, unknown> | null> = {
  move: { kind: 'move', ids: [1, 2], x: 65536, y: 131072 },
  attackMove: { kind: 'attackMove', ids: [1], x: 65536, y: 65536 },
  halt: { kind: 'halt', ids: [1] },
  setStance: { kind: 'setStance', ids: [1], stance: 'hold' },
  garrison: { kind: 'garrison', ids: [1], structure: 3 },
  load: { kind: 'load', ids: [1], carrier: 4 },
  unload: { kind: 'unload', ids: [4] },
  reveal: { kind: 'reveal', side: 0, x: 65536, y: 65536 },
  callStrike: { kind: 'callStrike', caller: 2, x: 65536, y: 65536 },
  smoke: { kind: 'smoke', ids: [1], x: 65536, y: 65536 },
  rally: { kind: 'rally', officer: 2 },
  assaultOrder: { kind: 'assaultOrder', officer: 2, squads: [1, 3] },
  digIn: { kind: 'digIn', officer: 2 },
  demolish: { kind: 'demolish', ids: [1], structure: 3 },
  chargeTunnel: { kind: 'chargeTunnel', ids: [1], tunnel: 0 },
  defuse: { kind: 'defuse', ids: [1], device: 0 },
  attack: { kind: 'attack', ids: [1], target: 9 },
  rescue: { kind: 'rescue', ids: [1], target: 9 },
  tend: { kind: 'tend', ids: [1], target: 9 },
  repair: { kind: 'repair', ids: [1], target: 9 },
  build: { kind: 'build', side: 0, unit: 'inf_squad' },
  support: { kind: 'support', side: 0, support: 'mortar_barrage', x: 65536, y: 65536 },
  cancelBuild: { kind: 'cancelBuild', side: 0, line: 0, index: 0 },
  setRally: { kind: 'setRally', side: 0, line: 0, x: 65536, y: 65536 },
  clearRally: { kind: 'clearRally', side: 0, line: 0 },
  // The sim's own field-works orders never travel: refused outright, with or without a cosmetic.
  construct: null,
  cancelConstruct: null,
  raiseWorks: { kind: 'raiseWorks', side: 0, works: 'kdf_forward_camp', x: 65536, y: 65536, ids: [1] },
  cancelWorks: { kind: 'cancelWorks', side: 0, site: 1 },
  enterTunnel: { kind: 'enterTunnel', ids: [1], tunnel: 0 },
  vent: { kind: 'vent', ids: [1], mode: 'raid' },
  setupReady: { kind: 'setupReady', side: 0 },
  fortify: { kind: 'fortify', side: 0, kit: 0, x: 3, y: 4 },
  unfortify: { kind: 'unfortify', side: 0, x: 3, y: 4 },
};

/** What a hostile or merely newer client might add: every shelf kind by name, the catalogue's ids, and a whole selection. */
const SMUGGLED: Record<string, unknown> = {
  cosmetic: 'crest_ariim_roundel',
  cosmetics: ['crest_ariim_roundel', 'frame_rope'],
  crest: 'ariim-shield',
  frame: 'rope',
  badge: 'tab-alef',
  banner: 'menu_dawn_parade',
  selection: { crest: 'front-sur', frame: 'steel', badge: 'plate-ari' },
  shelf: { grants: ['cosmetic:crest_ariim_roundel'] },
};

describe('cleanCommand drops every cosmetic field (GH-1416 guard C2, runtime half)', () => {
  it('has a sample for every command kind, and the table has no kind the wire lacks', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...COMMAND_KINDS].sort());
  });

  it('accepts the 32 samples it is meant to, so the comparison below is not two nulls', () => {
    let accepted = 0;
    for (const kind of COMMAND_KINDS) {
      const sample = SAMPLES[kind];
      if (sample === null) {
        expect(cleanCommand({ kind, ids: [1] })).toBeNull();
        continue;
      }
      expect([kind, cleanCommand(sample) !== null]).toEqual([kind, true]);
      accepted++;
    }
    expect(accepted).toBe(32); // 27 + defuse (GH-7 S3) + the three officer orders (GH-298 S5) + repair (GH-10 S3)
  });

  for (const kind of COMMAND_KINDS) {
    it(`${kind}: a command carrying cosmetic fields comes out exactly as the plain one`, () => {
      const sample = SAMPLES[kind];
      const plain = cleanCommand(sample === null ? { kind, ids: [1] } : sample);
      const smuggled = cleanCommand({ ...(sample ?? { kind, ids: [1] }), ...SMUGGLED });
      expect(smuggled).toEqual(plain);
      for (const field of Object.keys(SMUGGLED)) expect(smuggled ?? {}).not.toHaveProperty(field);
    });
  }

  it('also drops them from a whole `cmd` message on the wire, at the envelope as well as the command', () => {
    const raw = JSON.stringify({ t: 'cmd', seq: 1, cmd: { ...SAMPLES.halt, ...SMUGGLED }, ...SMUGGLED });
    const msg = parseClientMsg(raw);
    expect(msg).toEqual({ t: 'cmd', seq: 1, cmd: { kind: 'halt', ids: [1] } });
    expect(JSON.stringify(msg)).not.toMatch(/crest|frame|badge|banner|cosmetic|shelf|selection/);
  });
});
