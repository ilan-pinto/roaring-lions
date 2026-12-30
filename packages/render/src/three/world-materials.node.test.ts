/**
 * @vitest-environment jsdom
 *
 * GH-943 P3 (T3) gates for the soot term of the node unit twin (`world-materials.node.ts`), built by the backend's own factory body
 * from a REAL wreck material (`charredTexturedMaterial`) and compiled by three's `GLSLNodeBuilder`. Oracles are LITERALS. Each gate
 * has a one-line falsification, run by hand and listed in the commit message:
 *  - G8 the soot on numbers: weight the texel's colour instead of its luminance (`min(color * texel, 1)`) in `sootOps`;
 *  - G8 a later `color` write reaches the twin: read `color` at build (`materialColor` bound to `legacy.color.clone()`, no update);
 *  - GH-3173 the two-byte normal map: set `normalNode` to `normalMap(materialReference('normalMap'), materialReference('normalScale'))`
 *    in either twin;
 *  - GH-3173 the flat roughness number: `charred.roughness = 1` again in `charredTexturedMaterial`.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { NUMBER_OPS } from './fog-ops';
import { MATERIAL_MATHS } from './material-maths';
import { charredTexturedMaterial, SOOT_MAP_FRAGMENT, SOOT_PROGRAM_KEY, sootOps, texturedMaterial } from './world-materials';
import { createNodeBuildingMaterial } from './units/building-cut.node';
import { BuildingCutMaterials, createCutUniforms } from './units/cut-material';
import { parseRunningGear, type RunningGearSpec } from './units/running-gear';
import { runningGearMaterial } from './units/running-gear-material';
import { dropFlatMetalRoughness, packNormalMaps, setImageKey } from './units/shared-textures';
import { TeamMaskSlots, VehicleTeamMaterials } from './units/team-mask';
import { builderRenderer, compile, compileWgsl, laviMaterial, sunLights, tex, mainOf, runUpdate, taggedGeometry, uniformOf, unitDeps, unitFactory, bindingsOf } from './units/unit-twin.test-support';

describe('G8: the soot on numbers (NUMBER_OPS)', () => {
  it('colour (0.5, 0.5, 0.5) over a texel of luma 0.4 reads 0.2, and the alpha is the texel\'s', () => {
    const out = sootOps(NUMBER_OPS, [0.5, 0.5, 0.5], [0.4, 0.4, 0.4, 0.75]);
    for (let c = 0; c < 3; c++) expect(out[c]).toBeCloseTo(0.2, 12);
    expect(out[3]).toBe(0.75);
    // The LUMINANCE, not the colour: a pure red texel (luma 0.2126) greys the soot evenly.
    const red = sootOps(NUMBER_OPS, [0.5, 0.5, 0.5], [1, 0, 0, 1]);
    expect(red[0]).toBeCloseTo(0.1063, 12);
    expect(red[1]).toBeCloseTo(0.1063, 12);
    // Clamped at 1 (an albedo's ceiling).
    expect(sootOps(NUMBER_OPS, [9, 9, 9], [1, 1, 1, 1])).toEqual([1, 1, 1, 1]);
  });

  it('is the chunk the legacy wreck runs', () => {
    expect(SOOT_MAP_FRAGMENT).toContain('min( diffuseColor.rgb * dot( sampledDiffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ), vec3( 1.0 ) )');
    expect(SOOT_MAP_FRAGMENT).toContain('diffuseColor.a *= sampledDiffuseColor.a;');
  });
});

describe('G8: the soot twin', () => {
  it('replaces the map stage (no stock colour x texel) and reads the object colour; a later colour write reaches the twin', async () => {
    const d = await unitDeps();
    const wreck = charredTexturedMaterial(laviMaterial());
    expect(wreck.customProgramCacheKey()).toBe(SOOT_PROGRAM_KEY);
    const twin = unitFactory(d)(wreck);
    expect(bindingsOf(twin).applied).toEqual(['rl-soot']);
    const mesh = new THREE.Mesh(taggedGeometry(0), twin);
    // The mesh record adoption writes (`recordAdoption`), so the object update finds THIS mesh's legacy wreck.
    Object.defineProperty(mesh.userData, 'rlLegacy', { value: wreck, enumerable: false, configurable: true, writable: true });
    Object.defineProperty(wreck.userData, 'rlTwinOf', { value: twin, enumerable: false, configurable: true, writable: true });
    const frag = mainOf(compile(d, mesh, twin).fragment);
    // The texel's luminance, then min(colour x luma, 1) per channel, the texel's alpha; and nothing multiplies the colour by the texel.
    const tap = /(\w+) = texture\( \w+, \w+ \);/.exec(frag)?.[1];
    expect(tap).toBeDefined();
    const y = new RegExp(`(\\w+) = \\( \\( \\( ${tap}\\.x \\* 0\\.2126 \\) \\+ \\( ${tap}\\.y \\* 0\\.7152 \\) \\) \\+ \\( ${tap}\\.z \\* 0\\.0722 \\) \\);`).exec(frag)?.[1];
    expect(y).toBeDefined();
    expect(frag).toContain(
      `rlUnitColorSoot = vec4( min( ( uUnitColor.x * ${y} ), 1.0 ), min( ( uUnitColor.y * ${y} ), 1.0 ), min( ( uUnitColor.z * ${y} ), 1.0 ), ${tap}.w );`
    );
    expect(frag).not.toContain(`uUnitColor * ${tap}`);
    expect(frag).toContain('DiffuseColor = rlUnitColorSoot;');
    wreck.color.setRGB(0.25, 0.5, 0.75);
    const color = uniformOf(twin, 'uUnitColor');
    runUpdate(color, mesh);
    expect(color.value).toBe(wreck.color);
    expect((color.value as THREE.Color).toArray()).toEqual([0.25, 0.5, 0.75]);
    // Fully rough and dielectric, per object, as `charredTexturedMaterial` sets them.
    runUpdate(uniformOf(twin, 'uUnitRoughness'), mesh);
    runUpdate(uniformOf(twin, 'uUnitMetalness'), mesh);
    expect(uniformOf(twin, 'uUnitRoughness').value).toBe(1);
    expect(uniformOf(twin, 'uUnitMetalness').value).toBe(0);
  });
});

describe('GH-3173: a normal map stored in two bytes gets its third value worked out on the node path', () => {
  /** A bake as the loaders hand it over: base colour, tangent-space normal map, and the packing they run (or not). */
  const bake = (packed: boolean): THREE.MeshStandardMaterial => {
    const m = laviMaterial();
    const normalMap = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    normalMap.minFilter = normalMap.magFilter = THREE.LinearFilter;
    m.normalMap = normalMap;
    texturedMaterial(m);
    if (packed) packNormalMaps([m]);
    return m;
  };
  type Deps = Awaited<ReturnType<typeof unitDeps>>;
  const GEAR = parseRunningGear(
    { rl_running_gear: { version: 1, wheels: [{ side: 'r', index: 0, centre: [1, 0.4, 0.9], radius: 0.4, cutRadius: 0.41, steer: false, maxSteerRad: 0 }], tracks: [] } },
    'fixture'
  ) as RunningGearSpec;
  /** The ways a textured body becomes a node material. */
  const ROUTES: Record<string, (d: Deps, m: THREE.MeshStandardMaterial) => THREE.Material> = {
    'an unhooked bake, converted by three (a standing building)': (d, m) =>
      (builderRenderer(d) as unknown as { library: { fromMaterial(x: THREE.Material): THREE.Material } }).library.fromMaterial(m),
    'the unit twin (a burnt-out vehicle)': (d, m) => unitFactory(d)(charredTexturedMaterial(m)),
    'the unit twin (a moving vehicle with its team mark)': (d, m) => {
      const variant = new VehicleTeamMaterials(new TeamMaskSlots(['#2F6FD9', '#D93A2B', '#F2E8D5'])).materialFor(m, 0) as THREE.MeshStandardMaterial;
      const twin = unitFactory(d)(runningGearMaterial(variant, GEAR).material as THREE.MeshStandardMaterial);
      expect(bindingsOf(twin).applied).toEqual(['rl-running-gear-1', 'rl-unit-mark-3']);
      return twin;
    },
    'the cut building\'s twin': (d, m) => {
      const cut = new BuildingCutMaterials(createCutUniforms(), { cap: new THREE.Color(), interior: new THREE.Color() });
      return createNodeBuildingMaterial({ W: d.W, TSL: d.TSL as never, maths: MATERIAL_MATHS.building }, cut.materialFor(m) as THREE.MeshStandardMaterial);
    },
  };
  /** The fragment in both languages, WGSL's type suffixes cut so that one pattern reads either. */
  const programs = (d: Deps, m: THREE.Material): [string, string][] => {
    const mesh = new THREE.Mesh(taggedGeometry(0), m);
    const sun = sunLights(d);
    return [
      ['GLSL', compile(d, mesh, m, undefined, sun).fragment],
      ['WGSL', compileWgsl(d, mesh, m, sun).fragment.replaceAll('<f32>', '')],
    ];
  };
  /** Where the third value of the mapped normal comes from: the expression `normalView` takes, or the line that writes the variable it names. */
  const thirdValue = (frag: string): string => {
    const z = /normalView = normalize\( \( NORMAL_TBNViewMatrix \* vec3\( \( [\w.]+ \* [\w.]+ \), (.+) \) \) \);/.exec(frag)?.[1];
    if (z === undefined) throw new Error('spec: the program reads no normal map');
    const v = /^(\w+)\.z$/.exec(z)?.[1];
    return v === undefined ? z : (new RegExp(`\\b${v} = (.*);`).exec(frag)?.[1] ?? '');
  };
  // z = sqrt(1 - dot(xy, xy)) of the same two channels, clamped: literals off three's legacy chunk, not off the node source.
  const WORKED_OUT = /^vec3\( (\( \( (\w+) \* vec2\( 2\.0 \) \) - vec2\( 1\.0 \) \)), sqrt\( clamp\( \( 1\.0 - dot\( \1, \1 \) \), 0\.0, 1\.0 \) \) \)$/;

  it.each(Object.keys(ROUTES))('%s', async (route) => {
    const d = await unitDeps();
    for (const [lang, frag] of programs(d, ROUTES[route](d, bake(true)))) expect([lang, thirdValue(frag)]).toEqual([lang, expect.stringMatching(WORKED_OUT)]);
    // The control: a four-byte map keeps its own blue, so the pattern above can tell the two apart.
    for (const [lang, frag] of programs(d, ROUTES[route](d, bake(false)))) expect([lang, thirdValue(frag)]).toEqual([lang, expect.stringMatching(/^\( \( \w+ \* vec4\( 2\.0 \) \) - vec4\( 1\.0 \) \)$/)]);
  });

  it('is the formula the legacy program runs', () => {
    expect(THREE.ShaderChunk.normal_fragment_maps).toContain('mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );');
  });
});

describe('GH-3173: a flat metal-roughness picture that became two numbers, on the node path', () => {
  it('the wreck\'s twin draws the number alone: 0.8 rough, as 1 x 204/255 of the picture was, and no metal', async () => {
    const d = await unitDeps();
    const m = laviMaterial();
    m.roughness = m.metalness = 1; // glTF's factors under a picture
    const flat = tex();
    // The one flat picture the shipped vehicles carry, by its own bytes (a literal; `FLAT_METAL_ROUGHNESS` is not asked).
    setImageKey(flat, 'cd577d751fc611805c478729a0d9f35759760204a6348f253c28b82c530dc7c0');
    m.roughnessMap = m.metalnessMap = flat;
    dropFlatMetalRoughness([texturedMaterial(m)]);
    const wreck = charredTexturedMaterial(m);
    const twin = unitFactory(d)(wreck);
    const mesh = new THREE.Mesh(taggedGeometry(0), twin);
    Object.defineProperty(mesh.userData, 'rlLegacy', { value: wreck, enumerable: false, configurable: true, writable: true });
    for (const [name, slot, value] of [['uUnitRoughness', 'roughnessNode', 0.8], ['uUnitMetalness', 'metalnessNode', 0]] as const) {
      const n = uniformOf(twin, name);
      runUpdate(n, mesh);
      expect(n.value).toBeCloseTo(value, 12);
      // The uniform itself is the slot: no picture multiplies it a second time.
      expect((twin as unknown as Record<string, unknown>)[slot]).toBe(n);
    }
  });
});
