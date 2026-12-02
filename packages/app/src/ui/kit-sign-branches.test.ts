// @vitest-environment jsdom
// GH-1994 (GH-1384 slice 3): the split corner star on a unit's icon, shipped OFF. Design 2026-11-17 section 3.3 and the lead's Q5: a split corner star, not a tick and
// not text. Oracles are LITERALS: the no-branch strings below were captured from `kitIconSignHtml`, `kitIconSignDecorHtml` and `withKitSign` on dev BEFORE this
// change, so a drift in the plain sign is seen, and the star geometry is checked against numbers written here, not recomputed from the code under test.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { units, type UpgradableUnit } from '@lions/data';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { setCatalogue } from '../i18n/t';
import { kitBranchLabel, kitIconSignDecorHtml, kitIconSignHtml, kitSummary, withKitSign, type IconBranch } from './kit-sign';

/** What dev drew, level 0 to 3, with no branch (captured before this change). */
const DEV: Record<string, string> = {
  "sign0": "",
  "decor0": "",
  "with0": "<img class=\"rl-chip__art\" src=\"x.png\" alt=\"\">",
  "sign1": "<span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"1\" role=\"img\" aria-label=\"Kit I\"><svg width=\"6.928\" height=\"8\" viewBox=\"0 0 8.66 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span>",
  "decor1": "<span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"1\" aria-hidden=\"true\"><svg width=\"6.928\" height=\"8\" viewBox=\"0 0 8.66 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span>",
  "with1": "<span class=\"rl-kit-host\"><img class=\"rl-chip__art\" src=\"x.png\" alt=\"\"><span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"1\" role=\"img\" aria-label=\"Kit I\"><svg width=\"6.928\" height=\"8\" viewBox=\"0 0 8.66 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span></span>",
  "sign2": "<span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"2\" role=\"img\" aria-label=\"Kit II\"><svg width=\"14.523\" height=\"8\" viewBox=\"0 0 18.154 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M13.824 0 L15.267 2.5 L18.154 2.5 L16.71 5 L18.154 7.5 L15.267 7.5 L13.824 10 L12.38 7.5 L9.494 7.5 L10.937 5 L9.494 2.5 L12.38 2.5 Z\" fill=\"currentColor\"/><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span>",
  "decor2": "<span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"2\" aria-hidden=\"true\"><svg width=\"14.523\" height=\"8\" viewBox=\"0 0 18.154 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M13.824 0 L15.267 2.5 L18.154 2.5 L16.71 5 L18.154 7.5 L15.267 7.5 L13.824 10 L12.38 7.5 L9.494 7.5 L10.937 5 L9.494 2.5 L12.38 2.5 Z\" fill=\"currentColor\"/><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span>",
  "with2": "<span class=\"rl-kit-host\"><img class=\"rl-chip__art\" src=\"x.png\" alt=\"\"><span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"2\" role=\"img\" aria-label=\"Kit II\"><svg width=\"14.523\" height=\"8\" viewBox=\"0 0 18.154 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M13.824 0 L15.267 2.5 L18.154 2.5 L16.71 5 L18.154 7.5 L15.267 7.5 L13.824 10 L12.38 7.5 L9.494 7.5 L10.937 5 L9.494 2.5 L12.38 2.5 Z\" fill=\"currentColor\"/><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span></span>",
  "sign3": "<span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"3\" role=\"img\" aria-label=\"Kit III\"><svg width=\"22.118\" height=\"8\" viewBox=\"0 0 27.647 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M23.317 0 L24.761 2.5 L27.647 2.5 L26.204 5 L27.647 7.5 L24.761 7.5 L23.317 10 L21.874 7.5 L18.987 7.5 L20.431 5 L18.987 2.5 L21.874 2.5 Z\" fill=\"currentColor\"/><path d=\"M13.824 0 L15.267 2.5 L18.154 2.5 L16.71 5 L18.154 7.5 L15.267 7.5 L13.824 10 L12.38 7.5 L9.494 7.5 L10.937 5 L9.494 2.5 L12.38 2.5 Z\" fill=\"currentColor\"/><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span>",
  "decor3": "<span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"3\" aria-hidden=\"true\"><svg width=\"22.118\" height=\"8\" viewBox=\"0 0 27.647 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M23.317 0 L24.761 2.5 L27.647 2.5 L26.204 5 L27.647 7.5 L24.761 7.5 L23.317 10 L21.874 7.5 L18.987 7.5 L20.431 5 L18.987 2.5 L21.874 2.5 Z\" fill=\"currentColor\"/><path d=\"M13.824 0 L15.267 2.5 L18.154 2.5 L16.71 5 L18.154 7.5 L15.267 7.5 L13.824 10 L12.38 7.5 L9.494 7.5 L10.937 5 L9.494 2.5 L12.38 2.5 Z\" fill=\"currentColor\"/><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span>",
  "with3": "<span class=\"rl-kit-host\"><img class=\"rl-chip__art\" src=\"x.png\" alt=\"\"><span class=\"rl-kit-icon rl-kit-mark\" data-kit=\"3\" role=\"img\" aria-label=\"Kit III\"><svg width=\"22.118\" height=\"8\" viewBox=\"0 0 27.647 10\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M23.317 0 L24.761 2.5 L27.647 2.5 L26.204 5 L27.647 7.5 L24.761 7.5 L23.317 10 L21.874 7.5 L18.987 7.5 L20.431 5 L18.987 2.5 L21.874 2.5 Z\" fill=\"currentColor\"/><path d=\"M13.824 0 L15.267 2.5 L18.154 2.5 L16.71 5 L18.154 7.5 L15.267 7.5 L13.824 10 L12.38 7.5 L9.494 7.5 L10.937 5 L9.494 2.5 L12.38 2.5 Z\" fill=\"currentColor\"/><path d=\"M4.33 0 L5.774 2.5 L8.66 2.5 L7.217 5 L8.66 7.5 L5.774 7.5 L4.33 10 L2.887 7.5 L0 7.5 L1.443 5 L0 2.5 L2.887 2.5 Z\" fill=\"currentColor\"/></svg></span></span>"
};
const ICON = '<img class="rl-chip__art" src="x.png" alt="">';
const lavi = units.mbt_lavi as unknown as UpgradableUnit;
const ALL3 = { armour: 3, sensors: 3, firepower: 3 };
const B1: IconBranch = { track: 'firepower', pick: 1, label: 'garage.branch.mbt_lavi.fire_control' };
const B2: IconBranch = { track: 'firepower', pick: 2, label: 'garage.branch.mbt_lavi.long_rod' };
const paths = (html: string): string[] => [...html.matchAll(/<path [^>]*>/g)].map((m) => m[0]);
/** The x extent of a path's `d` numbers (every other number is a y). */
const xs = (tag: string): number[] => {
  const d = /d="([^"]+)"/.exec(tag)?.[1] ?? '';
  return [...d.matchAll(/[ML]?(-?\d*\.?\d+) (-?\d*\.?\d+)/g)].map((m) => Number(m[1]));
};

describe('with no branch the icon is byte-identical to dev (kit levels 0 to 3)', () => {
  for (const l of [0, 1, 2, 3] as const) {
    it(`level ${l}: sign, decor and the host, with no list and with an empty one`, () => {
      expect(kitIconSignHtml(l)).toBe(DEV[`sign${l}`]);
      expect(kitIconSignHtml(l, [])).toBe(DEV[`sign${l}`]);
      expect(kitIconSignDecorHtml(l)).toBe(DEV[`decor${l}`]);
      expect(kitIconSignDecorHtml(l, [])).toBe(DEV[`decor${l}`]);
      expect(withKitSign(ICON, l)).toBe(DEV[`with${l}`]);
      expect(withKitSign(ICON, l, [])).toBe(DEV[`with${l}`]);
    });
  }
});

describe('the split corner star (Q5): shape carries the branch', () => {
  it('branch 1: the LEFT half solid, the RIGHT half outlined; branch 2 the other way (level 1: the star is 0 to 8.66 wide, its axis at 4.33)', () => {
    for (const [branch, solidLeft] of [[B1, true], [B2, false]] as const) {
      const [solid, outline, ...rest] = paths(kitIconSignHtml(1, [branch]));
      expect(rest).toEqual([]);
      expect(solid).toContain('fill="currentColor"');
      expect(solid).not.toContain('stroke');
      expect(outline).toContain('fill="none"');
      expect(outline).toContain('stroke="currentColor"');
      const sx = xs(solid ?? '');
      expect(Math.min(...sx)).toBeCloseTo(solidLeft ? 0 : 4.33, 2);
      expect(Math.max(...sx)).toBeCloseTo(solidLeft ? 4.33 : 8.66, 2);
      const ox = xs(outline ?? '');
      // The outlined half is the OTHER side, drawn inside the star's own outer edge (inset by half the stroke) so it never clips.
      expect(Math.min(...ox)).toBeGreaterThanOrEqual(solidLeft ? 4.33 - 0.001 : 0.4);
      expect(Math.max(...ox)).toBeLessThanOrEqual(solidLeft ? 8.66 - 0.4 : 4.33 + 0.001);
    }
  });

  it('is the corner star only: at level 3 the other two stars stay whole, and the markup says which branch', () => {
    const html = kitIconSignHtml(3, [B2]);
    const p = paths(html);
    expect(p).toHaveLength(4); // two whole stars, the solid half, the outlined half
    expect(p.filter((x) => /Z" fill="currentColor"\/>$/.test(x) && xs(x).length === 12)).toHaveLength(2);
    expect(html).toContain('data-branch="2"');
    expect(kitIconSignHtml(3, [B1])).toContain('data-branch="1"');
    expect(kitIconSignHtml(3)).not.toContain('data-branch');
  });

  it('draws the same shape under every colour-vision setting (it paints currentColor only and reads no setting)', () => {
    const plain = kitIconSignHtml(2, [B1]);
    for (const cvd of ['default', 'deuteranopia', 'protanopia', 'tritanopia', 'monochrome']) {
      document.documentElement.dataset.cvd = cvd;
      expect(kitIconSignHtml(2, [B1]), cvd).toBe(plain);
    }
    delete document.documentElement.dataset.cvd;
    expect(plain.replace(/currentColor/g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}|rgb|hsl|var\(|class="[^"]*(good|bad)/);
  });

  it('the decor copy is split too, and stays aria-hidden with no role or label', () => {
    const d = kitIconSignDecorHtml(2, [{ track: 'firepower', pick: 2 }]);
    expect(d).toContain('aria-hidden="true"');
    expect(d).not.toMatch(/role=|aria-label/);
    expect(d).toContain('data-branch="2"');
    expect(paths(d)).toHaveLength(3);
  });

  it('withKitSign draws the split star inside the host, after the art', () => {
    const w = withKitSign(ICON, 2, [B1]);
    expect(w.startsWith(`<span class="rl-kit-host">${ICON}<span class="rl-kit-icon`)).toBe(true);
    expect(w).toContain('data-branch="1"');
  });
});

describe('the accessible name: kit.level.branch, "{level}, {branches}"', () => {
  it('names the level and each owned branch, and a second branch is named even though one star shows the first', () => {
    expect(kitIconSignHtml(3, [B1])).toContain('aria-label="Kit III, Fire-control computer"');
    expect(kitIconSignHtml(3, [B2])).toContain('aria-label="Kit III, Long-rod round"');
    expect(kitBranchLabel(2, [B1, { track: 'sensors', pick: 2, label: 'garage.branch.ifv_namer.tungsten_belt' }])).toBe('Kit II, Fire-control computer, Tungsten belt');
  });
  it('the key is in en.json with both parameters', () => {
    expect((en as Record<string, string>)['kit.level.branch']).toBe('{level}, {branches}');
  });
  it('a pseudo capture brackets the new string (the one that goes through t())', () => {
    setCatalogue('pseudo', en as Record<string, string>, pseudo);
    try {
      const label = /aria-label="([^"]+)"/.exec(kitIconSignHtml(3, [B1]))?.[1] ?? '';
      expect(label.startsWith('⟦') && label.endsWith('⟧'), label).toBe(true);
      expect(label).not.toContain('Fire-control');
    } finally {
      setCatalogue('en', en as Record<string, string>);
    }
  });
});

describe('KitSummary.branches, filled from the picks, shipped OFF', () => {
  const picks = { firepower: 1 as const };
  it('is empty for every account while BRANCHES_OPEN is false (the production default), even with all of a branched track owned and picked', () => {
    expect(kitSummary(lavi, ALL3, picks).branches).toEqual([]);
    expect(kitSummary(lavi, ALL3, picks, ALL3).branches).toEqual([]);
  });
  it('with the switch open: one entry per branched track owned at its last tier, with the picked branch\'s label key', () => {
    expect(kitSummary(lavi, ALL3, { firepower: 1 }, ALL3, true).branches).toEqual([B1]);
    expect(kitSummary(lavi, ALL3, { firepower: 2 }, ALL3, true).branches).toEqual([B2]);
  });
  it('is empty with the switch open when the last tier is not owned, not picked, or the track is not branched', () => {
    expect(kitSummary(lavi, { ...ALL3, firepower: 2 }, picks, ALL3, true).branches).toEqual([]);
    expect(kitSummary(lavi, ALL3, {}, ALL3, true).branches).toEqual([]);
    expect(kitSummary(lavi, ALL3, { armour: 1 }, ALL3, true).branches).toEqual([]);
    expect(kitSummary(units.inf_squad as unknown as UpgradableUnit, { armour: 3, sensors: 3, firepower: 3 }, {}, undefined, true).branches).toEqual([]);
  });
  it('sorts by track and holds every branched track the unit owns (a second track needs no change to the type)', () => {
    const two = {
      id: 'two',
      upgrades: {
        sensors: { tiers: [{ price: 1, patch: { 'hull.hp': 1 } }, { price: 2, branches: [{ id: 's1', label: 'garage.branch.ifv_namer.stabilised_sight', patch: { 'hull.hp': 2 } }, { id: 's2', label: 'garage.branch.ifv_namer.tungsten_belt', patch: { 'hull.hp': 3 } }] }] },
        armour: { tiers: [{ price: 1, patch: { 'hull.hp': 1 } }, { price: 2, branches: [{ id: 'a1', label: 'garage.branch.apc_eitan.gyro_mount', patch: { 'hull.hp': 2 } }, { id: 'a2', label: 'garage.branch.apc_eitan.ap_belt', patch: { 'hull.hp': 3 } }] }] },
      },
    } as unknown as UpgradableUnit;
    const out = kitSummary(two, { armour: 2, sensors: 2 }, { sensors: 2, armour: 1 }, undefined, true).branches;
    expect(out.map((b) => [b.track, b.pick])).toEqual([['armour', 1], ['sensors', 2]]);
  });
  it('no production source passes the switch: only a test may call kitSummary with a fifth argument', () => {
    const root = join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) files.push(p);
      }
    };
    walk(root);
    let calls = 0;
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/\bkitSummary\(/g)) {
        let depth = 1;
        let commas = 0;
        for (let i = (m.index ?? 0) + m[0].length; i < text.length && depth > 0; i++) {
          const c = text[i];
          if (c === '(' || c === '[' || c === '{') depth++;
          else if (c === ')' || c === ']' || c === '}') depth--;
          else if (c === ',' && depth === 1) commas++;
        }
        if (/export function kitSummary/.test(text.slice(Math.max(0, (m.index ?? 0) - 16), (m.index ?? 0) + 12))) continue;
        calls++;
        expect(commas, `${f}`).toBeLessThanOrEqual(3);
      }
    }
    expect(calls).toBeGreaterThanOrEqual(3);
  });
});
