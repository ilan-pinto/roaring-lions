// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { SANDBOX_OFFICERS, SANDBOX_RUNTIME_OFFICER, sandboxUnitTypes } from '../sandbox-force';
import { sandboxSpawns } from '../sandbox-spawn';
import { officerCard, type OfficerCardView } from './officer-card';
import { Hud, type HudDeps } from './hud';

// GH-2845: what a selection shows of an officer. The HUD is given no officer deps in the last case, as a room gives none.
afterEach(() => document.body.replaceChildren());

function world() {
  const sim = new Sim({ seed: 3, width: 32, height: 32, capacity: 16 });
  const type = (id: keyof typeof units): number => sim.addUnitType(units[id] as unknown as UnitTypeJson);
  const squad = sim.spawn(type('inf_squad'), 0, fx.from(12), fx.from(10));
  const maya = sim.spawn(type('officer_infantry'), 0, fx.from(10), fx.from(10));
  sim.tick();
  return { sim, squad, maya };
}
const VIEW: OfficerCardView = officerCard({ name: 'Maya', branch: 'infantry', down: false, pinned: false, inside: false, helped: 1, orders: [] });

function draw(sim: Sim, selected: number[], officer?: HudDeps['officer']): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const hud = new Hud(host, {
    sim, getSelection: () => selected, getMission: () => null, hoverStructure: () => -1, hoverEntity: () => -1, gameVersion: '0.1',
    commander: { shai: { name: 'Shai Hammai', plate: 'Hammai', rank: 'Captain', stars: 2 }, idit: { name: 'Idit Zohar', plate: 'Zohar' } },
    ...(officer === undefined ? {} : { officer }),
  });
  hud.onTick();
  return host;
}
const deps = (chips: NonNullable<HudDeps['officer']>['chips'] = () => null): NonNullable<HudDeps['officer']> => ({
  slot: () => ({ view: VIEW, typeId: 'officer_infantry', down: false, refused: null }),
  chips, keyCap: () => 'E', tip: () => '', select: () => {}, order: () => {},
});

describe('the HUD with an officer on the field', () => {
  it('draws his card whoever is selected, and none when the HUD was given no officer', () => {
    const { sim, squad } = world();
    expect(draw(sim, [squad], deps()).querySelector('.rl-officer__name')?.textContent).toBe('Maya');
    expect(draw(sim, [squad]).querySelector('.rl-officer')).toBeNull();
  });
  it('leads a mixed selection with him, and puts the rank tab on him alone', () => {
    const { sim, squad, maya } = world();
    const chips = [...draw(sim, [squad, maya], deps()).querySelectorAll('.rl-chip')];
    expect(chips.map((c) => [c.querySelector('.rl-chip__name')?.textContent?.includes('Maya'), c.querySelector('.rl-rank') !== null])).toEqual([[true, true], [false, false]]);
    expect(draw(sim, [maya], deps()).querySelector('.rl-card__frame .rl-rank')).not.toBeNull();
    expect(draw(sim, [squad], deps()).querySelector('.rl-card__frame .rl-rank')).toBeNull();
  });
  it('keeps the rank tab off the corner the role badge has, where there is a portrait', () => {
    const css = readFileSync(join(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    expect(/\n\.rl-card__badge \{[^}]*inset-inline-start: 3px;[^}]*top: 3px;/.test(css)).toBe(true);
    expect(/\n\.rl-card__frame > \.rl-rank \{[^}]*inset-inline: auto 3px;[^}]*top: auto; bottom: 3px;/.test(css)).toBe(true);
  });
  it('says on a covered unit\'s card whose command it is under', () => {
    const { sim, squad, maya } = world();
    const facts = { under: 'Maya', recovering: false, working: false, spottedBy: null, digTicks: 0, dugIn: false };
    const host = draw(sim, [squad], deps((id) => (id === squad ? facts : null)));
    expect(host.querySelector('.rl-card')?.textContent).toContain('Under command: Maya');
    expect(draw(sim, [maya], deps((id) => (id === squad ? facts : null))).querySelector('.rl-card')?.textContent).not.toContain('Under command');
  });
});

describe('&officers in the sandbox', () => {
  const EXTRAS = { tunnel: false, sur: false, civ: false, works: true };
  it('registers all four and stands three; Sagi is left to the field-works runtime', () => {
    expect(SANDBOX_RUNTIME_OFFICER).toBe('officer_fires');
    const added = [...sandboxUnitTypes({ ...EXTRAS, officers: true })].filter((id) => !sandboxUnitTypes(EXTRAS).has(id)).sort();
    expect(added).toEqual(['officer_armour', 'officer_engineer', 'officer_fires', 'officer_infantry']);
    expect(sandboxUnitTypes({ ...EXTRAS, works: false, officers: true }).has('officer_fires')).toBe(false);
    expect(SANDBOX_OFFICERS.map(([id]) => id).sort()).toEqual(['officer_armour', 'officer_engineer', 'officer_infantry']);
  });
  it('puts them on the player\'s side, and a sandbox without the flag has none', () => {
    const count = (officers: boolean): string[] => {
      const extras = { ...EXTRAS, works: false, officers, layout: 'table' as const };
      const sim = new Sim({ seed: 1, width: 48, height: 48, capacity: 256 });
      const types = new Map([...sandboxUnitTypes(extras)].map((id) => [id, sim.addUnitType(units[id as keyof typeof units] as unknown as UnitTypeJson)]));
      sandboxSpawns(sim, types, { friendly: [24, 34], hostile: [24, 12] }, extras);
      return Array.from({ length: sim.entityCount }, (_, i) => i).filter((i) => sim.unitTypes[sim.state.typeIdx[i]].isOfficer).map((i) => `${sim.state.side[i]}:${sim.unitTypes[sim.state.typeIdx[i]].id}`).sort();
    };
    expect(count(true)).toEqual(['0:officer_armour', '0:officer_engineer', '0:officer_infantry']);
    expect(count(false)).toEqual([]);
  });
});
