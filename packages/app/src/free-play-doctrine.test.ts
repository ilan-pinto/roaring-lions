// @vitest-environment jsdom
// GH-3305: Free play's doctrine switch (`&doctrine=<id>`, design 2026-11-17-doctrines-design.md §3): the flag, the menu a
// Free play dock then lists, and the picker's control. All behind `DOCTRINES_OPEN`.
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { units } from '@lions/data';
import { sandboxDoctrineOf } from './sandbox-help';
import { bootFlags } from './boot-flags';
import { sandboxBuildMenu } from './sandbox-works';
import { showSandbox } from './ui/menu';

const at = (q: string) => new URLSearchParams(q);
const dockIds = new Set(['mbt_lavi', 'ifv_namer', 'inf_squad', 'jeep_shoded', 'heli_peten', 'sarim_rifles']);
const all = Object.values(units);

describe('&doctrine=', () => {
  it('names a KDF pick in a KDF Free play, while the switch is on', () => {
    expect(sandboxDoctrineOf(at('doctrine=kdf_armour'), true, 'kdf', true)).toEqual({ value: 'kdf_armour' });
    expect(sandboxDoctrineOf(at(''), true, 'kdf', true)).toEqual({ value: null });
  });

  it.each([
    ['the switch is off', 'doctrine=kdf_armour', true, 'kdf', false],
    ['a mission or a room', 'doctrine=kdf_armour', false, 'kdf', true],
    ['the Sarim side', 'doctrine=kdf_armour', true, 'sarim', true],
    ['a Sarim doctrine', 'doctrine=sarim_raid', true, 'kdf', true],
    ['an unknown id', 'doctrine=__proto__', true, 'kdf', true],
  ] as const)('is ignored and said so for %s', (_name, q, freePlay, side, open) => {
    const r = sandboxDoctrineOf(at(q), freePlay, side, open);
    expect(r.value).toBeNull();
    expect(r.warning).toContain('doctrine');
  });

  it('boots with no doctrine today, and warns', () => {
    const lines: string[] = [];
    const boot = bootFlags(at('doctrine=kdf_armour'), { missionId: null, inRoom: false }, (l) => lines.push(l));
    expect(boot.doctrine).toBeNull();
    expect(lines.join(' ')).toContain('doctrine');
  });

  it('hands the boot its pick once the switch is on, and a mission none', () => {
    const open = { inRoom: false, doctrinesOpen: true };
    expect(bootFlags(at('doctrine=kdf_urban'), { missionId: null, ...open }, () => {}).doctrine).toBe('kdf_urban');
    expect(bootFlags(at('doctrine=kdf_urban'), { missionId: 'beit_sahwan_1', ...open }, () => {}).doctrine).toBeNull();
  });
});

describe("the sandbox's build menu", () => {
  it('with no pick is every loaded KDF unit at its own price', () => {
    const m = sandboxBuildMenu(all, dockIds, null);
    expect(m.units.map((u) => u.id)).toEqual(all.filter((u) => u.faction === 'kdf' && u.role !== 'wounded' && dockIds.has(u.id)).map((u) => u.id));
    expect(m.unitInfo('mbt_lavi', 0)?.logistics).toBe(906);
    expect(m.unitInfo('sarim_rifles', 0)).toBeNull();
    expect(m.unitInfo('apc_kipod', 0)).toBeNull();
    expect(m.popCap).toBeNull();
    expect(m.extraIds).toEqual([]);
  });

  it("with a pick is that doctrine's menu, in its order, at its prices and unit limit", () => {
    const m = sandboxBuildMenu(all, dockIds, 'kdf_armour');
    expect(m.units.map((u) => u.id)).toEqual(['mbt_lavi', 'ifv_namer', 'apc_eitan', 'inf_squad', 'at_team', 'mortar_team', 'recon_drone', 'dozer_d9', 'inf_medic_squad', 'apc_kipod']);
    expect(m.units.find((u) => u.id === 'mbt_lavi')!.cost.logistics).toBe(860);
    expect(m.unitInfo('mbt_lavi', 0)?.logistics).toBe(860);
    expect(m.unitInfo('apc_kipod', 0)?.logistics).toBe(562);
    expect(m.unitInfo('heli_peten', 0)).toBeNull();
    expect(m.popCap).toBe(42);
    // The boot loads these besides the sandbox's own, so each tile has a model and a type.
    expect(m.extraIds).toEqual(m.units.map((u) => u.id));
  });
});

describe('the Free play picker', () => {
  let leave: (() => void) | null = null;
  afterEach(() => {
    leave?.();
    leave = null;
    document.body.replaceChildren();
  });
  const mount = (doctrinesOpen?: boolean) => {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    leave = showSandbox(stage, {}, doctrinesOpen === undefined ? {} : { doctrinesOpen });
    const select = () => stage.querySelector<HTMLSelectElement>('.rl-sandbox__doctrine select');
    const href = () => stage.querySelector<HTMLAnchorElement>('.rl-mapcard')!.getAttribute('href')!;
    return { stage, select, href };
  };

  it('has no doctrine control while the switch is off', () => {
    expect(mount().stage.querySelector('.rl-sandbox__doctrine')).toBeNull();
  });

  it('offers the three KDF picks and none, and writes the pick into every map link', () => {
    const { select, href } = mount(true);
    expect([...select()!.options].map((o) => [o.value, o.textContent])).toEqual([['', '—'], ['kdf_armour', 'Armour'], ['kdf_airmobile', 'Airmobile'], ['kdf_urban', 'Urban']]);
    expect(href()).not.toContain('doctrine=');
    select()!.value = 'kdf_urban';
    select()!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(href()).toContain('doctrine=kdf_urban');
  });

  it('is put away on the Sarim side, and its pick leaves the links', () => {
    const { stage, select, href } = mount(true);
    select()!.value = 'kdf_urban';
    select()!.dispatchEvent(new Event('change', { bubbles: true }));
    const sarim = stage.querySelector<HTMLInputElement>('input[value="sarim"]')!;
    sarim.checked = true;
    sarim.dispatchEvent(new Event('change', { bubbles: true }));
    expect(stage.querySelector<HTMLElement>('.rl-sandbox__doctrine')!.hidden).toBe(true);
    expect(href()).not.toContain('doctrine=');
  });
});

// `main.ts` boots a whole battlefield and has no unit seam, so what it does with the pick is read from its source, as
// `content-wiring.test.ts` reads it.
describe('main.ts uses the pick', () => {
  const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'main.ts'), 'utf8');
  it.each([
    ['loads the meshes of the units the pick adds', 'sandboxBuildMenu(Object.values(units), new Set(), sandboxDoctrine).extraIds'],
    ['hands the runtime the pick\'s prices', 'unitInfo: sandboxMenu.unitInfo,'],
    ['hands the runtime the pick\'s unit limit', 'popCaps: [sandboxMenu.popCap, null] as const'],
    ['lists the pick\'s units in the dock', '? sandboxMenu.units'],
    ['shows no campaign lock on a pick\'s menu, whose full limit must read as full', 'unlock: roomMenu !== null || sandboxDoctrine !== null ? undefined : kdfUnlockGate(u, boughtUnits),'],
    ['names your doctrine in the pause menu', 'doctrine: doctrineName(versusWorld?.doctrineBySide[me].id ?? null)'],
  ])('%s', (_name, line) => {
    expect(main.split(line)).toHaveLength(2);
  });
});
