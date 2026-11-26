import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { backendRefusal, backendTerm, chromiumArgsFor, expectedKind, mixedBackendRefusal, parseGpuArm, urlGpuParam } from './backend';
import { envKey } from './baseline';
import { HUD_WALL_CLOCK_SETTLE_MS, QUIET_SCENARIO, captureScript } from './capture-protocol';

const BASELINES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../golden-baselines');
const RENDER_GPU = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../packages/render/src/gpu.ts');

describe('envKey: legacy keys never move', () => {
  it('reproduces every committed baseline directory name from its manifest, with no backend argument and with legacy-gl', () => {
    const dirs = readdirSync(BASELINES, { withFileTypes: true }).filter((d) => d.isDirectory());
    expect(dirs.length).toBeGreaterThan(0);
    for (const d of dirs) {
      const m = JSON.parse(readFileSync(path.join(BASELINES, d.name, 'manifest.json'), 'utf8')) as {
        platform: string;
        arch: string;
        unmaskedRenderer: string;
      };
      expect(envKey(m.platform, m.arch, m.unmaskedRenderer), d.name).toBe(d.name);
      expect(envKey(m.platform, m.arch, m.unmaskedRenderer, 'legacy-gl'), d.name).toBe(d.name);
    }
  });
  it('the node backends get their own keys', () => {
    expect(envKey('linux', 'x64', 'SwiftShader', 'node-webgl2')).toBe('linux-x64-swiftshader-wgl2');
    expect(envKey('linux', 'x64', 'SwiftShader', 'node-webgpu')).toBe('linux-x64-swiftshader-wgpu');
  });
});

describe('arms', () => {
  it('parse, with absent meaning legacy and a typo refused', () => {
    expect(parseGpuArm(undefined)).toBe('legacy');
    expect(parseGpuArm('webgpu')).toBe('webgpu');
    expect(parseGpuArm('wgpu')).toBeNull();
  });
  it('a legacy URL gains nothing; the others name their backend', () => {
    expect(urlGpuParam('legacy')).toBe('');
    expect(urlGpuParam('webgl2')).toBe('&gpu=webgl2');
    expect(chromiumArgsFor('legacy')).toEqual([]);
    expect(chromiumArgsFor('webgl2')).toEqual([]);
    expect(chromiumArgsFor('webgpu')).toContain('--enable-unsafe-webgpu');
    expect(chromiumArgsFor('webgpu')).toContain('--use-angle=swiftshader');
  });
  it('the key terms agree with the renderer package (tools may not import it, so the source text is read)', () => {
    const src = readFileSync(RENDER_GPU, 'utf8');
    expect(src).toContain("kind === 'node-webgl2' ? 'wgl2' : kind === 'node-webgpu' ? 'wgpu' : ''");
    expect(src).toContain("export type BackendKind = 'legacy-gl' | 'node-webgpu' | 'node-webgl2';");
    expect(backendTerm('node-webgl2')).toBe('wgl2');
    expect(backendTerm('node-webgpu')).toBe('wgpu');
    expect(backendTerm('legacy-gl')).toBe('');
  });
});

describe('the backend refusals (exit 2)', () => {
  it('a page that drew through another backend than the arm asked for is refused', () => {
    expect(backendRefusal('webgpu', { kind: expectedKind('webgpu'), adapter: 'a' })).toBeNull();
    expect(backendRefusal('webgpu', { kind: 'node-webgl2', adapter: 'webgl2' })).toMatch(/fallback is evidence about the fallback/);
    expect(backendRefusal('legacy', { kind: 'node-webgl2', adapter: 'webgl2' })).not.toBeNull();
    expect(backendRefusal('webgl2', undefined)).toMatch(/did not report/);
  });
  it('a run that mixes backends, or adapters, is refused', () => {
    const a = { id: 'quiet', backend: { kind: 'node-webgpu', adapter: 'x' } };
    expect(mixedBackendRefusal([a, { id: 'open', backend: { kind: 'node-webgpu', adapter: 'x' } }])).toBeNull();
    expect(mixedBackendRefusal([a, { id: 'open', backend: { kind: 'node-webgl2', adapter: 'webgl2' } }])).toMatch(/mixed backends/);
    expect(mixedBackendRefusal([a, { id: 'open', backend: { kind: 'node-webgpu', adapter: 'y' } }])).toMatch(/mixed backends/);
    expect(mixedBackendRefusal([])).toBeNull();
  });
});

describe('the node arms wait the HUD wall-clock animations out', () => {
  it('EVERY arm waits and redraws the minimap fresh, before the GPU-idle wait and the camera read', () => {
    for (const arm of [undefined, 'webgpu'] as const) {
      const script = captureScript(QUIET_SCENARIO, arm);
      expect(script).toContain(`setTimeout(r, ${HUD_WALL_CLOCK_SETTLE_MS})`);
      const fresh = script.indexOf('window.__lions.redrawMinimap(true)');
      expect(fresh).toBeGreaterThan(0);
      // T8: the async ground photograph is awaited BEFORE the fresh redraw, never after it.
      expect(script.indexOf('groundPhotoSettled')).toBeGreaterThan(0);
      expect(script.indexOf('groundPhotoSettled')).toBeLessThan(fresh);
      // the settle is the last thing before the script returns (the harness screenshots after it): the camera read follows it.
      expect(fresh).toBeLessThan(script.indexOf('const c = window.__lions.renderer.camera'));
      // and it follows the tick-0 step, so the freeze and the settle keep their order.
      expect(script.indexOf('const tick = window.__lions.step')).toBeLessThan(script.indexOf('setTimeout'));
    }
    expect(captureScript(QUIET_SCENARIO)).not.toContain('whenGpuIdle');
    expect(captureScript(QUIET_SCENARIO, 'webgpu')).toContain('whenGpuIdle');
  });
  it('EVERY arm drops the memoised ground photograph at the frozen tick, after the wait and before the first redraw (GH-1780)', () => {
    for (const arm of [undefined, 'webgpu'] as const) {
      const script = captureScript(QUIET_SCENARIO, arm);
      const retake = script.indexOf('window.__lions.renderer.retakeGroundPhoto?.()');
      expect(retake).toBeGreaterThan(0);
      expect(script.indexOf('setTimeout')).toBeLessThan(retake);
      expect(retake).toBeLessThan(script.indexOf('window.__lions.redrawMinimap();'));
      expect(retake).toBeLessThan(script.indexOf('groundPhotoSettled'));
      expect(script.indexOf('const tick = window.__lions.step')).toBeLessThan(retake);
    }
  });
  it('outlasts the longest minimap animation (PING_MS 2500, read from source: tools may not import the app)', () => {
    const src = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../packages/app/src/ui/minimap.ts'), 'utf8');
    const ping = Number(/export const PING_MS = (\d+);/.exec(src)?.[1]);
    const flash = Number(/export const FLASH_MS = (\d+);/.exec(src)?.[1]);
    expect(HUD_WALL_CLOCK_SETTLE_MS).toBeGreaterThan(Math.max(ping, flash));
  });
});
