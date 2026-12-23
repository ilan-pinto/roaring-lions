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
  it('stands beside the order row and the unit card in one box, and a HUD given no officer keeps today\'s stack', () => {
    const { sim, maya } = world();
    const row = draw(sim, [maya], deps()).querySelector<HTMLElement>('.rl-sel > .rl-selbox[data-officer="1"] > .rl-selrow');
    expect([...(row?.children ?? [])].map((c) => c.className)).toEqual(['rl-officer', 'rl-selcol']);
    expect([...(row?.lastElementChild?.children ?? [])].map((c) => c.classList[0])).toEqual(['rl-orders', 'rl-orders', 'rl-cluster']);
    // Every battlefield but a room gives the deps. With no officer on it the boxes are not there for the layout: an empty one
    // took a gap of its own and lifted the feed 6 px in every mission.
    expect(draw(sim, [maya], { ...deps(), slot: () => null }).querySelector<HTMLElement>('.rl-selbox')?.dataset.officer).toBe('0');
    const css = readFileSync(join(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    expect(css).toContain(".rl-selbox[data-officer='0'],\n.rl-selbox[data-officer='0'] :is(.rl-selrow, .rl-selcol) { display: contents; }");
    const bare = draw(sim, [maya]).querySelector('.rl-sel');
    expect([...(bare?.children ?? [])].map((c) => c.classList[0]).filter((c) => /rl-(sel|orders|cluster)/.test(c))).toEqual(['rl-orders', 'rl-orders', 'rl-cluster']);
  });
  it('five unit types or more take the whole width under him; four stand beside him', () => {
    const { sim, squad, maya } = world();
    const more = (['mortar_team', 'ifv_namer', 'mbt_lavi', 'inf_medic_squad'] as const).map((id, i) => sim.spawn(sim.addUnitType(units[id] as unknown as UnitTypeJson), 0, fx.from(6 + 2 * i), fx.from(20)));
    const many = (sel: number[]): string | undefined => draw(sim, sel, deps()).querySelector<HTMLElement>('.rl-selbox')?.dataset.many;
    expect([many([squad, maya, ...more.slice(0, 2)]), many([squad, maya, ...more.slice(0, 3)]), many([])]).toEqual(['0', '1', '0']);
  });
  it('one width decides the card: whole beside them where two cards and the gap fit between the minimaps, a slim row below', () => {
    const css = readFileSync(join(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    const rem = (name: string): number => Number(new RegExp(`--${name}: ([\\d.]+)rem;`).exec(css)?.[1]);
    // The box is what is left between the minimaps, whichever size they have, so the one number serves both.
    expect(css).toMatch(/\n\.rl-selbox \{[^}]*width: max\(var\(--card-w\), calc\(100% - 2 \* var\(--minimap\) - 2 \* var\(--minimap-frame\) - 2 \* var\(--s2\)\)\);/);
    const at = [...css.matchAll(/@container rl-selbox \(width (>=|<) ([\d.]+)rem\) \{/g)].map((m) => [m[1], Number(m[2])]);
    expect(at.map((a) => a[0])).toEqual(['>=', '<']);
    expect(at[0][1]).toBe(at[1][1]);
    const spare = Number(at[0][1]) - (2 * rem('card-w') + rem('s1h'));
    expect(spare).toBeGreaterThanOrEqual(0);
    expect(spare).toBeLessThan(1);
  });
  it('the slim row drops the portrait and the branch, and nothing else: the call\'s price stays', () => {
    const css = readFileSync(join(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    const from = css.indexOf('@container rl-selbox (width <');
    const slim = css.slice(from, css.indexOf('\n}', from));
    const gone = [...slim.matchAll(/\n {2}([^{}]+?) \{([^}]*)\}/g)].filter((m) => /display: none|visibility|opacity|font-size: 0/.test(m[2])).flatMap((m) => m[1].split(/,\s*/));
    expect(gone.sort()).toEqual(['.rl-officer__art', '.rl-officer__branch']);
  });
  it('his calls stand on his card and never in the order row beside it, selected or not, so in either layout they are there once', () => {
    const { sim, squad, maya } = world();
    const view = officerCard({ name: 'Maya', branch: 'infantry', down: false, pinned: false, inside: false, helped: 1, orders: (['rally', 'assault_order'] as const).map((id) => ({ id, uses: { left: 1, max: 2 }, waitTicks: 0, intel: null, hulls: null })) });
    for (const sel of [[], [squad], [maya], [maya, squad]]) {
      const host = draw(sim, sel, { ...deps(), slot: () => ({ view, typeId: 'officer_infantry', down: false, refused: null }) });
      expect([...host.querySelectorAll('.rl-sel button')].filter((b) => /Rally|Assault on my mark/.test(b.textContent ?? '')).map((b) => b.closest('.rl-officer') !== null), String(sel)).toEqual([true, true]);
      expect(host.querySelector('.rl-orders:not(.rl-orders--formation)')?.textContent, String(sel)).not.toMatch(/Rally|Assault/);
      host.remove();
    }
  });
  it('draws what the next priority call costs, free or not, in his card', () => {
    const { sim } = world();
    const line = (cost: number): string | null | undefined => {
      const view = officerCard({ name: 'Sagi', branch: 'fires', down: false, pinned: false, inside: false, helped: 0, orders: [{ id: 'call_strike', uses: null, waitTicks: 0, intel: { cost, have: 300 }, hulls: null }] });
      return draw(sim, [], { ...deps(), slot: () => ({ view, typeId: 'officer_fires', down: false, refused: null }) }).querySelector('.rl-officer__sub')?.textContent;
    };
    expect([line(0), line(250)]).toEqual(['Next call: free', 'Next call: 250 intel']);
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
  it('keeps "Commanding" readable (4.5 to 1) over the brightest ground the see-through panel can stand on', () => {
    const css = readFileSync(join(process.cwd(), 'packages/app/src/ui/theme.css'), 'utf8');
    const { ramps } = JSON.parse(readFileSync(join(process.cwd(), 'data/palette.json'), 'utf8')) as { ramps: Record<string, { colors: string[] }> };
    const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const mix = (a: number[], b: number[], share: number): number[] => a.map((v, i) => v * share + b[i] * (1 - share));
    const lum = (c: number[]): number => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
    // What the panel lets through, and what the rule makes of the green: both read off the sheet, the ground a literal white.
    const panel = Number(/--panel-bg: color-mix\(in srgb, var\(--rl-shadow-1\) (\d+)%, transparent\)/.exec(css)?.[1]) / 100;
    const tone = /\.rl-officer__status\[data-tone='good'\] \{ color: (?:var\(--good\)|color-mix\(in srgb, var\(--good\) (\d+)%, var\(--ink\)\)); \}/.exec(css);
    expect(tone).not.toBeNull();
    const text = mix(rgb(ramps.scrub.colors[0]), rgb(ramps.limestone.colors[0]), Number(tone?.[1] ?? 100) / 100);
    const behind = mix(rgb(ramps.shadow.colors[1]), [1, 1, 1], panel);
    expect((lum(text) + 0.05) / (lum(behind) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
  it('draws his "no sight" tip in amber and any other refusal in red (GH-2846)', () => {
    const { sim, squad } = world();
    const host = document.createElement('div');
    document.body.append(host);
    const hud = new Hud(host, {
      sim, getSelection: () => [squad], getMission: () => null, hoverStructure: () => -1, hoverEntity: () => -1, gameVersion: '0.1',
      commander: { shai: { name: 'Shai Hammai', plate: 'Hammai', rank: 'Captain', stars: 2 }, idit: { name: 'Idit Zohar', plate: 'Zohar' } },
    });
    const tone = (line: { text: string; bad: boolean; warn?: boolean }): string | undefined => {
      hud.showWorksTip([line], 0, 0);
      return host.querySelector('.rl-works-tip > div')?.className;
    };
    expect(tone({ text: 'a', bad: true, warn: true })).toBe('rl-warn');
    expect(tone({ text: 'b', bad: true })).toBe('rl-bad-text');
    expect(tone({ text: 'c', bad: false })).toBe('');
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
