// GH-3089: every shipped ground vehicle leaves track marks, and a row that claims to be measured agrees with its model.
//
// The render table (`VEHICLE_TRACK_KIND`, packages/render/src/three/vehicle-tracks.ts) is closed and keyed by unit
// id: a vehicle with no row draws no ruts and nothing says so. Four shipped vehicles had none (the Kipod, the Shachaf,
// the Remetz and the Tzav). This file reads the ROSTER, so the next vehicle without a row is named here.
//
// It lives in tools/ because it needs the unit JSON, the sim's own reading of "vehicle" and the render table at once
// (packages/sim imports nothing and packages/data is a leaf).
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { unitTypeFromJson, type UnitTypeJson } from '../../packages/sim/src/sim';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRACK_FOOTPRINT, VEHICLE_TRACK_FOOTPRINT, VEHICLE_TRACK_KIND } from '../../packages/render/src/three/vehicle-tracks';
import { CONTACT_BAND_M, measureTrackContact } from './meshes/track-contact';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The toy GLB the refusal test writes: only what the reader looks at. */
interface ToyGltf {
  asset: { version: string };
  scenes: { nodes: number[]; extras?: { rl_running_gear: { wheels: { side: string; centre: number[]; radius: number }[]; tracks: { side: string }[] | null } } }[];
  nodes: { name: string; mesh?: number; children?: number[]; scale?: number[]; matrix?: number[]; extras?: { rl_role: string } }[];
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; sparse?: { count: number } }[];
  bufferViews: { buffer: number; byteOffset: number; byteLength: number }[];
  buffers: { byteLength: number }[];
}
const METRES_PER_TILE = 3;
/** A row may sit this far from its model's reading, tiles (3 mm): rounding to three places is 0.0005, and no more is allowed than twice that. */
const ROW_TOLERANCE_TILES = 0.001;
/** A reading taken a centimetre lower or higher in the contact band may move this far, tiles (1.5 cm): a tyre's shoulder is round, so its
 *  width grows a little with the band. A reading that moves more sits on a cliff (the Kipod at 8 cm moved 0.04), and is not a measurement. */
const BAND_DRIFT_TILES = 0.005;

/**
 * Rows still drawn with their kind's authored footprint. LITERALS: a vehicle added to the table without a measured row
 * is named by the test below until it gets one or is written here on purpose. Since GH-3099 that is two:
 *
 * - `moto_rpg` lays ONE mark on its centre line, so it has no spacing to measure, and its model (a team file) carries
 *   no running-gear data for the reader to find its tyres by.
 * - `officer_armour` is listed although dev has no such row: its row arrives with its unit on the GH-2843 branch, as a
 *   kind only. Listed, this file passes before and after the two meet. Its model reads as the Lavi's does (1.309 m
 *   out, 0.643 m wide), so it takes the Lavi's row when it lands.
 */
const KIND_FOOTPRINT_STILL = new Set(['moto_rpg', 'officer_armour']);

/** The sixteen measured rows as LITERALS, [half the spacing, half one mark's width] in tiles. Four are GH-3089's, twelve GH-3099's. */
const MEASURED_ROWS: Readonly<Record<string, readonly [number, number]>> = {
  apc_kipod: [0.502, 0.091],
  scout_shachaf: [0.338, 0.078],
  aa_remetz: [0.421, 0.071],
  demo_tzav: [0.5, 0.114],
  mbt_lavi: [0.436, 0.107],
  mbt_lavi_camo: [0.436, 0.107],
  spg_long_range: [0.473, 0.085],
  spg_cluster: [0.473, 0.085],
  ifv_namer: [0.547, 0.114],
  veh_ambulance: [0.547, 0.114],
  dozer_d9: [0.519, 0.13],
  apc_eitan: [0.422, 0.061],
  jeep_shoded: [0.29, 0.058],
  technical: [0.236, 0.047],
  gun_truck: [0.392, 0.068],
  rocket_battery: [0.234, 0.047],
};

/** A ground vehicle is what the sim calls one: `mobility.wheeled` as the sim resolves it (authored, else by role), and
 *  not an aircraft. `FOOT_ROLES` alone is wrong both ways (CLAUDE.md), so this never looks at the role. */
function groundVehicles(): { id: string; gear: string | undefined }[] {
  const out: { id: string; gear: string | undefined }[] = [];
  for (const [id, json] of Object.entries(units)) {
    const type = unitTypeFromJson(json as UnitTypeJson);
    if (!type.wheeled || type.isAir) continue;
    out.push({ id, gear: (json as { mobility?: { gear?: string } }).mobility?.gear });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

describe('vehicle track rows (GH-3089)', () => {
  it('the roster has ground vehicles to judge (a check that loops over nothing passes)', () => {
    const ids = groundVehicles().map((v) => v.id);
    expect(ids.length).toBeGreaterThanOrEqual(17);
    for (const known of ['mbt_lavi', 'apc_eitan', 'jeep_shoded', 'moto_rpg', 'dozer_d9']) expect(ids).toContain(known);
    for (const notOne of ['inf_squad', 'manpad_team', 'heli_peten', 'recon_drone', 'drone_swarm']) expect(ids).not.toContain(notOne);
  });

  it('every shipped ground vehicle has a row, so it leaves marks', () => {
    const missing = groundVehicles()
      .map((v) => v.id)
      .filter((id) => !(id in VEHICLE_TRACK_KIND));
    expect(missing, 'ground vehicles with no row in VEHICLE_TRACK_KIND (they draw no track marks)').toEqual([]);
  });

  it('every row names a shipped ground vehicle, and a unit authored on wheels is never a tracked row', () => {
    const byId = new Map(groundVehicles().map((v) => [v.id, v]));
    for (const [id, kind] of Object.entries(VEHICLE_TRACK_KIND)) {
      const v = byId.get(id);
      expect(v, `${id} has a row and is not a shipped ground vehicle`).toBeDefined();
      if (v?.gear === 'wheels') expect(kind, `${id} is authored gear: wheels`).not.toBe('tracked');
    }
  });

  it('a row without its own measured footprint is the motorcycle (or the officers\' vehicle)', () => {
    const unmeasured = Object.keys(VEHICLE_TRACK_KIND)
      .filter((id) => !(id in VEHICLE_TRACK_FOOTPRINT) && !KIND_FOOTPRINT_STILL.has(id))
      .sort();
    expect(unmeasured, "rows drawn with their kind's authored footprint that nobody listed").toEqual([]);
    // And nobody is both: a listed id that has since been measured comes off the list.
    expect([...KIND_FOOTPRINT_STILL].filter((id) => id in VEHICLE_TRACK_FOOTPRINT)).toEqual([]);
  });

  it('the sixteen rows are the literals, and each is its own model\'s reading to 3 mm', () => {
    expect(Object.keys(MEASURED_ROWS)).toHaveLength(16);
    expect(Object.keys(VEHICLE_TRACK_FOOTPRINT).sort()).toEqual(Object.keys(MEASURED_ROWS).sort());
    for (const [id, [gauge, halfWidth]] of Object.entries(MEASURED_ROWS)) {
      const row = VEHICLE_TRACK_FOOTPRINT[id];
      expect([row.gaugeTiles, row.halfWidthTiles], id).toEqual([gauge, halfWidth]);
      const model = measureTrackContact(path.join(REPO, 'art', 'meshes', 'vehicles', `${id}.glb`));
      expect(model.kind, `${id}: the model's running gear`).toBe(VEHICLE_TRACK_KIND[id]);
      expect(Math.abs(model.halfGaugeM / METRES_PER_TILE - gauge), `${id}: spacing, model ${(model.halfGaugeM / METRES_PER_TILE).toFixed(4)} tile`).toBeLessThan(ROW_TOLERANCE_TILES);
      expect(Math.abs(model.widthM / 2 / METRES_PER_TILE - halfWidth), `${id}: width, model ${(model.widthM / 2 / METRES_PER_TILE).toFixed(4)} tile`).toBeLessThan(ROW_TOLERANCE_TILES);
      // The ruts are under the hull: no further out than the unit's own authored half-width.
      const halfHull = (units as Record<string, { mobility?: { footprint?: { half_width_tiles?: number } } }>)[id].mobility?.footprint?.half_width_tiles;
      expect(halfHull, `${id}: mobility.footprint.half_width_tiles`).toBeDefined();
      expect(gauge + halfWidth, `${id}: outer edge of the rut against the hull's half-width`).toBeLessThanOrEqual(halfHull ?? 0);
    }
  });

  it('no row sits on a cliff of the contact band: a centimetre lower or higher, the reading is the same to 1.5 cm', () => {
    expect(CONTACT_BAND_M).toBe(0.1);
    for (const [id, [gauge, halfWidth]] of Object.entries(MEASURED_ROWS)) {
      const file = path.join(REPO, 'art', 'meshes', 'vehicles', `${id}.glb`);
      for (const band of [0.09, 0.11]) {
        const model = measureTrackContact(file, band);
        expect(Math.abs(model.halfGaugeM / METRES_PER_TILE - gauge), `${id} at ${band} m: spacing`).toBeLessThan(BAND_DRIFT_TILES);
        expect(Math.abs(model.widthM / 2 / METRES_PER_TILE - halfWidth), `${id} at ${band} m: width`).toBeLessThan(BAND_DRIFT_TILES);
      }
      // And the wheels (or the two tracks) of one vehicle agree with each other: a spread of more than 6 cm is the
      // reader seeing some patches whole and some without their shoulder.
      const at = measureTrackContact(file);
      expect(at.widthMaxM - at.widthMinM, `${id}: widest against narrowest patch`).toBeLessThan(0.06);
    }
  });

  it('the reader refuses a file it would misread, and reads the same file without the fault', () => {
    // A two-wheeled toy: each tyre is four ground vertices, |z| 0.9 to 1.3 (0.4 m wide, 1.1 m out), and four more
    // 9 cm up at |z| 0.8 to 1.4, a shoulder: inside the default band the tyre is 0.6 m wide, inside a 5 cm band 0.4.
    const dir = mkdtempSync(path.join(tmpdir(), 'track-contact-'));
    const write = (name: string, mutate: (g: ToyGltf) => void): string => {
      const verts: number[] = [];
      for (const side of [1, -1]) for (const x of [-0.1, 0.1]) for (const z of [0.9, 1.3]) verts.push(x, 0, side * z);
      for (const side of [1, -1]) for (const x of [-0.1, 0.1]) for (const z of [0.8, 1.4]) verts.push(x, 0.09, side * z);
      const bin = Buffer.alloc(verts.length * 4);
      verts.forEach((v, i) => bin.writeFloatLE(v, i * 4));
      const gltf: ToyGltf = {
        asset: { version: '2.0' },
        scenes: [{ nodes: [0], extras: { rl_running_gear: { wheels: [{ side: 'r', centre: [0, 0.5, 1.1], radius: 0.5 }, { side: 'l', centre: [0, 0.5, -1.1], radius: 0.5 }], tracks: null } } }],
        nodes: [{ name: 'hull_rubber', mesh: 0, extras: { rl_role: 'rubber' } }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 16, type: 'VEC3' }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
        buffers: [{ byteLength: bin.length }],
      };
      mutate(gltf);
      let json = Buffer.from(JSON.stringify(gltf), 'utf8');
      json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
      const head = Buffer.alloc(12);
      head.writeUInt32LE(0x46546c67, 0);
      head.writeUInt32LE(2, 4);
      head.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
      const jh = Buffer.alloc(8);
      jh.writeUInt32LE(json.length, 0);
      jh.writeUInt32LE(0x4e4f534a, 4);
      const bh = Buffer.alloc(8);
      bh.writeUInt32LE(bin.length, 0);
      bh.writeUInt32LE(0x004e4942, 4);
      const file = path.join(dir, name);
      writeFileSync(file, Buffer.concat([head, jh, json, bh, bin]));
      return file;
    };
    try {
      const toy = write('plain.glb', () => {});
      const plain = measureTrackContact(toy);
      expect(plain.kind).toBe('wheeled');
      expect(plain.patches).toBe(2);
      expect(plain.halfGaugeM).toBeCloseTo(1.1, 6);
      expect(plain.widthM).toBeCloseTo(0.6, 6);
      // The caller's band is the one used: below the shoulder the same file is 0.4 m wide.
      expect(measureTrackContact(toy, 0.05).widthM).toBeCloseTo(0.4, 6);

      // GH-3099, a tyre split between two roles: the tread (|z| 0.9 to 1.3) stays `rubber` and the shoulder ring (0.8
      // to 1.4, 9 cm up) becomes a `hull` mesh. Under a wheel the reader takes both and says how much was not rubber;
      // beside a track it reports the same 0.2 m and does not take it.
      const split = (g: ToyGltf): void => {
        g.accessors[0].count = 8;
        g.accessors.push({ bufferView: 0, byteOffset: 96, componentType: 5126, count: 8, type: 'VEC3' });
        g.meshes.push({ primitives: [{ attributes: { POSITION: 1 } }] });
        g.nodes.push({ name: 'hull_hull', mesh: 1, extras: { rl_role: 'hull' } });
        g.scenes[0].nodes = [0, 1];
      };
      const wheeledSplit = measureTrackContact(write('split.glb', split));
      expect([wheeledSplit.widthM, wheeledSplit.unlabelledM].map((v) => Number(v.toFixed(6)))).toEqual([0.6, 0.2]);
      expect(wheeledSplit.halfGaugeM).toBeCloseTo(1.1, 6);
      const trackedSplit = measureTrackContact(write('split-tracked.glb', (g) => {
        split(g);
        const gear = g.scenes[0].extras?.rl_running_gear;
        if (gear) gear.tracks = [{ side: 'r' }, { side: 'l' }];
      }));
      expect(trackedSplit.kind).toBe('tracked');
      expect([trackedSplit.widthM, trackedSplit.unlabelledM].map((v) => Number(v.toFixed(6)))).toEqual([0.4, 0.2]);
      // One wheel of the two: the figure is the most at any one wheel (0.2), not their mean (0.1), so one flap under
      // one wheel of eight is not averaged away. The widths are 0.6 and 0.4.
      const oneWheel = measureTrackContact(write('split-one.glb', (g) => {
        split(g);
        g.accessors[1].count = 4;
      }));
      expect([oneWheel.widthM, oneWheel.widthMinM, oneWheel.widthMaxM, oneWheel.unlabelledM].map((v) => Number(v.toFixed(6)))).toEqual([0.5, 0.4, 0.6, 0.2]);

      const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      expect(() => measureTrackContact(write('matrix.glb', (g) => { g.nodes[0].matrix = identity; }))).toThrow(/carries a transform/);
      expect(() => measureTrackContact(write('scale.glb', (g) => { g.nodes[0].scale = [2, 2, 2]; }))).toThrow(/carries a transform/);
      expect(() => measureTrackContact(write('child.glb', (g) => { g.nodes.push({ name: 'parent', children: [0], scale: [2, 2, 2] }); g.scenes[0].nodes = [1]; }))).toThrow(/not a scene root/);
      expect(() => measureTrackContact(write('sparse.glb', (g) => { g.accessors[0].sparse = { count: 1 }; }))).toThrow(/sparse/);
      expect(() => measureTrackContact(write('buffer.glb', (g) => { g.bufferViews[0].buffer = 1; }))).toThrow(/own binary chunk/);
      expect(() => measureTrackContact(write('nogear.glb', (g) => { delete g.scenes[0].extras; }))).toThrow(/no rl_running_gear/);
    } finally {
      for (const f of readdirSync(dir)) unlinkSync(path.join(dir, f));
      rmdirSync(dir);
    }
  });

  it('the reader reads what is drawn: the Eitan and the Namer, whose marks were drawn at less than half their spacing until GH-3099', () => {
    // Literals from the two files (23 Dec 2026).
    const eitan = measureTrackContact(path.join(REPO, 'art', 'meshes', 'vehicles', 'apc_eitan.glb'));
    expect([eitan.kind, eitan.patches]).toEqual(['wheeled', 8]);
    expect(eitan.halfGaugeM).toBeCloseTo(1.265, 2);
    expect(eitan.widthM).toBeCloseTo(0.365, 2);
    const namer = measureTrackContact(path.join(REPO, 'art', 'meshes', 'vehicles', 'ifv_namer.glb'));
    expect([namer.kind, namer.patches]).toEqual(['tracked', 2]);
    expect(namer.halfGaugeM).toBeCloseTo(1.641, 2);
    expect(namer.widthM).toBeCloseTo(0.685, 2);
    expect(eitan.halfGaugeM / METRES_PER_TILE).toBeGreaterThan(2 * TRACK_FOOTPRINT.wheeled.gaugeTiles);
  });

  it('a tyre that is not labelled as one is still measured, and the jeep is the only model that has one (GH-3099)', () => {
    // The jeep's role boxes cut its tyres: the inner 0.13 m of each is a `hull` mesh. Read as rubber alone its marks
    // were 0.214 m wide under a 0.346 m tyre, and nothing was red. LITERALS, from the files (23 Dec 2026).
    const UNLABELLED_M: Readonly<Record<string, number>> = { jeep_shoded: 0.138 };
    for (const id of Object.keys(MEASURED_ROWS)) {
      const model = measureTrackContact(path.join(REPO, 'art', 'meshes', 'vehicles', `${id}.glb`));
      // The most at any one wheel or track. 1 cm: the D9's frames reach 6 mm inside one shoe's inner edge, and that is not a mislabelled track.
      expect(Math.abs(model.unlabelledM - (UNLABELLED_M[id] ?? 0)), `${id}: ${model.unlabelledM.toFixed(3)} m of its contact is not a rubber mesh`).toBeLessThan(0.01);
    }
    const jeep = measureTrackContact(path.join(REPO, 'art', 'meshes', 'vehicles', 'jeep_shoded.glb'));
    expect(jeep.widthM).toBeCloseTo(0.346, 2);
    expect(jeep.halfGaugeM).toBeCloseTo(0.869, 2);
  });

  it('every paired vehicle is measured wider than its kind was drawn: the kind table is narrower than every model (GH-3099)', () => {
    // What "as wide as its wheels" changes, row by row. A weak check beside the model reading above: it says only that
    // no measured row is at or under the authored footprint it replaces.
    let judged = 0;
    for (const [id, [gauge, halfWidth]] of Object.entries(MEASURED_ROWS)) {
      const kind = VEHICLE_TRACK_KIND[id];
      if (kind === undefined) continue;
      judged++;
      expect(gauge, `${id}: spacing`).toBeGreaterThan(TRACK_FOOTPRINT[kind].gaugeTiles);
      expect(halfWidth, `${id}: width`).toBeGreaterThan(TRACK_FOOTPRINT[kind].halfWidthTiles);
    }
    expect(judged).toBe(16);
  });
});
