// @vitest-environment jsdom
//
// GH-3350: the tick list of owned Store specials, the one block behind both doors. The oracle is literal: unit names as the player
// reads them and catalogue lines as written, never read back through the code that draws them.
import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { setCatalogue } from '../i18n/t';
import { specialsPicker } from './skirmish-specials';

const TWELVE = ['mbt_lavi_camo', 'heli_peten_gunship', 'inf_grenadier', 'inf_medic_squad', 'at_nlos_team', 'spg_long_range', 'spg_cluster', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav', 'veh_ambulance', 'air_medevac_heli'];
const boxes = (el: HTMLElement) => [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const rows = (el: HTMLElement) => boxes(el).map((b) => [b.dataset.special, b.checked, b.closest('label')?.querySelector('.rl-specials__name')?.textContent, b.closest('label')?.querySelector('.rl-specials__note')?.textContent]);
const lines = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.rl-specials__line')].filter((p) => !p.hidden).map((p) => p.textContent);
const tick = (box: HTMLInputElement, on: boolean): void => {
  box.checked = on;
  box.dispatchEvent(new Event('change', { bubbles: true }));
};

describe('the tick list of owned Store specials (GH-3350)', () => {
  it('KDF against KDF: each owned special with a partner, ticked, beside the standard unit it replaces', () => {
    const p = specialsPicker(TWELVE);
    p.show('mirror', null);
    expect(rows(p.el)).toEqual([
      ['mbt_lavi_camo', true, 'Lavi Ambush Tank', 'Replaces the Lavi MBT'],
      ['heli_peten_gunship', true, 'Peten Gunship', 'Replaces the AH-64 Peten'],
      ['inf_grenadier', true, 'Chomet Grenadier Squad', 'Replaces the Rifle Squad'],
      ['at_nlos_team', true, 'Zaron Missile Team', 'Replaces the Spike AT Team'],
      ['spg_long_range', true, "Te'o Howitzer", 'Replaces the 60mm Mortar Team'],
      ['recon_zikit', true, 'Shmamit Deep Recon Team', 'Replaces the Shoded Jeep'],
      ['ugv_recon_dog', true, 'Chadaf Recon Robot', 'Replaces the Recon Drone'],
      ['demo_tzav', true, 'Shiryonan Demolition Carrier', 'Replaces the D9 Dov'],
    ]);
    expect(p.fielded()).toEqual(['mbt_lavi_camo', 'heli_peten_gunship', 'inf_grenadier', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav']);
    // The four with no partner are named as staying home; the computer makes the same swaps; nothing says "easier".
    expect(lines(p.el)).toEqual([
      "Staying home, as this match has no camp and no standard unit for them to replace: Nemala Medic Team · Pered Armoured Ambulance · Nachlieli Medevac · Te'o Cluster Howitzer",
      'The computer makes the same swaps where it can.',
    ]);
    expect(p.el.dataset.way).toBe('swap');
  });

  it('each row is a native checkbox inside its own label, so a click, a tap and Space all tick it and a reader names it', () => {
    const p = specialsPicker(['demo_tzav']);
    p.show('mirror', null);
    const [box] = boxes(p.el);
    expect(box.type).toBe('checkbox');
    expect(box.disabled).toBe(false);
    expect(box.tabIndex).toBe(0);
    const label = box.closest('label');
    expect(label?.contains(box)).toBe(true);
    expect(label?.textContent).toBe('Shiryonan Demolition CarrierReplaces the D9 Dov');
    // A click on the label's text is a click on the box (the browser's own rule for a label that holds its control).
    document.body.appendChild(p.el);
    label?.querySelector<HTMLElement>('.rl-specials__name')?.click();
    expect(box.checked).toBe(false);
    expect(p.fielded()).toEqual([]);
    box.click();
    expect(p.fielded()).toEqual(['demo_tzav']);
    p.el.remove();
  });

  it('an unticked unit is left out, and stays unticked through a change of side and back', () => {
    const p = specialsPicker(TWELVE);
    p.show('mirror', null);
    tick(boxes(p.el).find((b) => b.dataset.special === 'inf_grenadier')!, false);
    tick(boxes(p.el).find((b) => b.dataset.special === 'mbt_lavi_camo')!, false);
    expect(p.fielded()).toEqual(['heli_peten_gunship', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav']);
    p.show('sarim', null);
    expect(p.fielded()).toEqual([]);
    p.show('mirror', null);
    expect(boxes(p.el).filter((b) => !b.checked).map((b) => b.dataset.special)).toEqual(['mbt_lavi_camo', 'inf_grenadier']);
    expect(p.fielded()).toEqual(['heli_peten_gunship', 'at_nlos_team', 'spg_long_range', 'recon_zikit', 'ugv_recon_dog', 'demo_tzav']);
    tick(boxes(p.el).find((b) => b.dataset.special === 'inf_grenadier')!, true);
    expect(p.fielded()).toContain('inf_grenadier');
  });

  it('as Sarim: no box at all, and one plain line that the standard kit is fielded', () => {
    const p = specialsPicker(TWELVE);
    p.show('sarim', null);
    expect(boxes(p.el)).toEqual([]);
    expect(p.el.querySelector<HTMLElement>('.rl-specials__list')?.hidden).toBe(true);
    expect(lines(p.el)).toEqual(['As Sarim you field the standard kit. Every special unit in the Stores is KDF.']);
    expect(p.fielded()).toEqual([]);
  });

  it('KDF against Sarim, to annihilation: all twelve join the camp menu; Sarim plays its standard kit; the match is easier', () => {
    const p = specialsPicker(TWELVE);
    p.show('kdf', null);
    expect(boxes(p.el)).toHaveLength(12);
    expect(new Set(rows(p.el).map((r) => r[3]))).toEqual(new Set(['Joins your camp menu']));
    expect(lines(p.el)).toEqual(['Sarim plays its standard kit.', 'Special units make this match easier. Leave them out for a harder fight.']);
    expect([...p.fielded()].sort()).toEqual([...TWELVE].sort());
  });

  it('KDF against Sarim, to a goal: the eight swap, the four stay home, and Sarim plays its standard kit', () => {
    const p = specialsPicker(TWELVE);
    p.show('kdf', 'camp');
    expect(boxes(p.el)).toHaveLength(8);
    expect(lines(p.el)).toEqual([
      "Staying home, as this match has no camp and no standard unit for them to replace: Nemala Medic Team · Pered Armoured Ambulance · Nachlieli Medevac · Te'o Cluster Howitzer",
      'Sarim plays its standard kit.',
      'Special units make this match easier. Leave them out for a harder fight.',
    ]);
  });

  it('the "easier" line goes when the last box is unticked, and comes back with the first', () => {
    const p = specialsPicker(['demo_tzav', 'recon_zikit']);
    p.show('kdf', 'camp');
    const easier = (): boolean => !p.el.querySelector<HTMLElement>('.rl-specials__easier')!.hidden;
    expect(easier()).toBe(true);
    const [a, b] = boxes(p.el);
    tick(a, false);
    expect(easier()).toBe(true);
    tick(b, false);
    expect(easier()).toBe(false);
    expect(lines(p.el)).toEqual(['Sarim plays its standard kit.']);
    tick(a, true);
    expect(easier()).toBe(true);
  });

  it('owning none: one line says so, and Sarim still plays its standard kit; in KDF against KDF nothing is said of the computer', () => {
    const p = specialsPicker(['mbt_lavi', 'inf_squad']);
    p.show('kdf', null);
    expect(boxes(p.el)).toEqual([]);
    expect(lines(p.el)).toEqual(['You own no special units. The Stores sell them.', 'Sarim plays its standard kit.']);
    p.show('mirror', null);
    expect(lines(p.el)).toEqual(['You own no special units. The Stores sell them.']);
  });

  it('owning only units with no partner, in a match with no camp: they are named as staying home, and nothing claims a swap', () => {
    const p = specialsPicker(['spg_cluster']);
    p.show('mirror', null);
    expect(boxes(p.el)).toEqual([]);
    expect(lines(p.el)).toEqual(["Staying home, as this match has no camp and no standard unit for them to replace: Te'o Cluster Howitzer"]);
  });

  it('?pseudo=1: every line and every note is bracketed, so none bypassed t()', () => {
    setCatalogue('pseudo', en, pseudo);
    try {
      const p = specialsPicker(TWELVE);
      for (const [m, w] of [['mirror', null], ['kdf', null], ['kdf', 'camp'], ['sarim', null]] as const) {
        p.show(m, w);
        const shown = [...lines(p.el), ...[...p.el.querySelectorAll('.rl-specials__note')].map((n) => n.textContent)];
        expect(shown.length).toBeGreaterThan(0);
        for (const text of shown) expect(text, String(text)).toMatch(/^⟦[\s\S]*⟧$/);
      }
    } finally {
      setCatalogue('en', en);
    }
  });
});
