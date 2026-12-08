// GH-2068: the unit LOD's band, its hysteresis, its part rules and the hide/restore contract. Every expected value is a literal.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyUnitLod, INFANTRY_LOD_HIDDEN_ROLES, lodHidesPart, partScreenPx, UNIT_LOD_BELOW_ZOOM, unitLodActive, VEHICLE_LOD_MIN_PX } from './unit-lod';

function part(role: string, size: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size));
  m.name = role;
  m.userData = { rl_role: role };
  return m;
}

describe('the band', () => {
  it('enters strictly below 0.7 and leaves at 0.75 (hysteresis 0.05)', () => {
    expect(UNIT_LOD_BELOW_ZOOM).toBe(0.7);
    expect(unitLodActive(0.69, false)).toBe(true);
    expect(unitLodActive(0.7, false)).toBe(false); // exactly at the edge: full art
    expect(unitLodActive(0.72, false)).toBe(false);
    expect(unitLodActive(0.72, true)).toBe(true); // held
    expect(unitLodActive(0.749, true)).toBe(true);
    expect(unitLodActive(0.75, true)).toBe(false);
    expect(unitLodActive(1, false)).toBe(false);
    expect(unitLodActive(2.5, true)).toBe(false);
  });
});

describe('what the LOD hides', () => {
  it('an infantry team drops boot, face and skin_shadow, and keeps the body, the weapon, the metal and the keffiyeh (the enemy silhouette)', () => {
    for (const r of ['boot', 'face', 'skin_shadow']) expect(lodHidesPart('infantry', r, 3, 0.5), r).toBe(true);
    for (const r of ['uniform', 'weapon', 'metal', 'webbing', 'wood', 'charge', 'keffiyeh']) expect(lodHidesPart('infantry', r, 3, 0.5), r).toBe(false);
    expect([...INFANTRY_LOD_HIDDEN_ROLES].sort()).toEqual(['boot', 'face', 'skin_shadow']);
  });

  it('a vehicle part is hidden by its size on screen: 4 px is the edge, and a kit part is judged by it like any other', () => {
    // one glTF unit is 1/3 tile, a tile edge is 32 px at zoom 1: 0.375 units at zoom 1 is exactly 4 px.
    expect(partScreenPx(0.375, 1)).toBeCloseTo(4, 6);
    expect(partScreenPx(3, 0.5)).toBeCloseTo(16, 6);
    expect(VEHICLE_LOD_MIN_PX).toBe(4);
    expect(lodHidesPart('vehicle', 'hull_metal', 0.37, 1)).toBe(true);
    expect(lodHidesPart('vehicle', 'hull_metal', 0.38, 1)).toBe(false);
    expect(partScreenPx(3, 0.125)).toBe(4); // exactly the edge: 3 units = 1 tile = 32 px, at zoom 1/8
    expect(lodHidesPart('vehicle', 'hull_metal', 3, 0.125)).toBe(false); // 4 px is still drawn
    expect(lodHidesPart('vehicle', 'hull_hull', 6, 0.35)).toBe(false); // a 6-unit hull is 22 px even at the smallest zoom
    expect(lodHidesPart('vehicle', 'kit_armour_1_hull', 6, 1)).toBe(false); // a big kit part (a cage, a skirt) keeps drawing
    expect(lodHidesPart('vehicle', 'kit_armour_1_hull', 0.37, 1)).toBe(true); // a small one (an aerial) goes by the same 4 px
    // a vehicle's role set is not the infantry's: a `boot` named part on a hull is judged by size alone
    expect(lodHidesPart('vehicle', 'boot', 6, 1)).toBe(false);
  });
});

describe('applyUnitLod', () => {
  function figure(): THREE.Group {
    const g = new THREE.Group();
    for (const r of ['uniform', 'boot', 'face', 'weapon', 'keffiyeh']) g.add(part(r, 2));
    return g;
  }
  const visibleRoles = (g: THREE.Object3D): string[] => {
    const out: string[] = [];
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) out.push(o.name); });
    return out.sort();
  };

  it('far hides exactly the LOD roles, near restores exactly them', () => {
    const g = figure();
    expect(applyUnitLod(g, 'infantry', true, 0.5)).toBe(2);
    expect(visibleRoles(g)).toEqual(['keffiyeh', 'uniform', 'weapon']);
    expect(applyUnitLod(g, 'infantry', false, 1)).toBe(2);
    expect(visibleRoles(g)).toEqual(['boot', 'face', 'keffiyeh', 'uniform', 'weapon']);
  });

  it('is idempotent: a second far call hides nothing more and a near call on full art restores nothing', () => {
    const g = figure();
    expect(applyUnitLod(g, 'infantry', false, 1)).toBe(0);
    applyUnitLod(g, 'infantry', true, 0.5);
    expect(applyUnitLod(g, 'infantry', true, 0.5)).toBe(0);
  });

  it('never un-hides a mesh something else hid, and never hides what is already hidden', () => {
    const g = figure();
    const boot = g.children[1];
    boot.visible = false; // e.g. a kit part whose tier was not bought
    expect(applyUnitLod(g, 'infantry', true, 0.5)).toBe(1); // the face only
    applyUnitLod(g, 'infantry', false, 1);
    expect(boot.visible).toBe(false);
  });

  it('does not touch the wreck copy under death_root', () => {
    const g = figure();
    const death = new THREE.Group();
    death.name = 'death_root';
    death.add(part('face', 2));
    g.add(death);
    applyUnitLod(g, 'infantry', true, 0.5);
    expect(death.children[0].visible).toBe(true);
    expect((death.children[0].userData as { rlLodHid?: boolean }).rlLodHid).toBeUndefined();
  });

  it('a vehicle part shrinks under 4 px as the zoom drops, and comes back as it rises (0.6 units: 6.4 px a unit of zoom)', () => {
    const v = new THREE.Group();
    const mid = part('hull_metal', 0.6);
    v.add(mid, part('hull_hull', 6));
    applyUnitLod(v, 'vehicle', true, 0.7); // 4.48 px
    expect(mid.visible).toBe(true);
    applyUnitLod(v, 'vehicle', false, 0.6);
    applyUnitLod(v, 'vehicle', true, 0.6); // 3.84 px
    expect(mid.visible).toBe(false);
    applyUnitLod(v, 'vehicle', false, 0.65);
    applyUnitLod(v, 'vehicle', true, 0.65); // 4.16 px
    expect(mid.visible).toBe(true);
    expect(v.children[1].visible).toBe(true);
  });
});

describe('composing with the role merge (GH-2066 C2b, PR 2102)', () => {
  it('a merged team is one `team_merged` mesh with no rl_role: the infantry cull finds nothing to hide and leaves it drawn', () => {
    const g = new THREE.Group();
    const merged = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    merged.name = 'team_merged';
    merged.userData = { rl_merged_parts: ['boot', 'face', 'uniform', 'weapon'], rl_merged_tris: { boot: 100, face: 50, uniform: 4000, weapon: 300 } };
    g.add(merged);
    expect(lodHidesPart('infantry', 'team_merged', 2, 0.4)).toBe(false);
    expect(applyUnitLod(g, 'infantry', true, 0.4)).toBe(0);
    expect(merged.visible).toBe(true);
    // the parts it was merged from are a list of NAMES on userData, never read as a role: a name in that list does not hide the mesh
    expect(applyUnitLod(g, 'infantry', false, 1)).toBe(0);
  });
});

