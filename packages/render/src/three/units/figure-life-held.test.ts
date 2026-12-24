/**
 * GH-3140: every shipped figure file, AS THE GAME HAS IT (template held, vertex arrays gone after the first draw, outline
 * shells on while it lives), goes through its life: it plays each of its clips, dies by the death code to its end, is fitted
 * for a ragdoll and is evacuated. Nothing may throw and nothing may log an error.
 *
 * What this is for: code that reads a figure's vertex arrays late. Every other test of the death code builds its figures with
 * the arrays still there, so such a read passes them all and throws in the game. GH-3140's first build kept a killed civilian
 * on the ground by reading her vertices at the kill; a headless browser run found it. On that commit the four civilian cases
 * here are red (TypeError: Cannot read properties of null). `held-figure.test-support.ts` is the helper.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildFigures } from '../physics/ragdoll-rig';
import { drawScene, heldFigure, plainTemplate, shippedFigures } from './held-figure.test-support';
import { advanceMeshClipFades, applyMeshClip } from './mesh-clip';
import { beginMeshDeath, stepMeshDeath, type KillerRef, type MeshDeathEnv } from './mesh-death';
import { beginMeshEvac, stepMeshEvac } from './mesh-evac';
import { instantiateMeshUnit, type MeshUnitEntity } from './mesh-unit';
import { detachMeshSilhouette } from './silhouette';

const FIGURES = shippedFigures();
const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const SEED = { entityId: 7, deathTick: 40, away: [0.6, 0.8] as const };
const KILLERS: readonly (KillerRef | null)[] = [{ x: 5, y: 3 }, { x: 1, y: 3 }, null];
const FPS = 30;
/** The clips a living figure is seen in. */
const LIVING: ReadonlySet<string> = new Set(['idle', 'move', 'down', 'fire']);

describe('every shipped figure, as the game has it, lives and dies without reading a vertex array (GH-3140)', () => {
  it('finds the figure files: a bad glob would make every case below vacuous', () => {
    const ids = FIGURES.map((f) => f.id);
    expect(ids.length).toBeGreaterThanOrEqual(30);
    expect(ids).toContain('inf_squad');
    expect(ids.filter((id) => id.startsWith('civilians/'))).toHaveLength(4);
  });

  it.each(FIGURES.map((f) => [f.id, f] as const))(
    '%s',
    async (_id, f) => {
      const errors: unknown[][] = [];
      const error = console.error;
      console.error = (...args: unknown[]) => errors.push(args);
      const ends: string[] = [];
      try {
        const held = await heldFigure(f);
        const scene = new THREE.Scene();
        const world: MeshDeathEnv = { scene, elevation: null, width: 10, height: 10, isExplored: () => true };
        const place = (e: MeshUnitEntity): MeshUnitEntity => {
          e.root.position.set(3, 0, 3);
          scene.add(e.root);
          return e;
        };
        /** A figure that is leaving the living, as the renderer hands it on: its outline is taken off first
         *  (`ThreeRenderer.updateMeshUnits`, the prune loop, before the death, the ragdoll offer and the evacuation). */
        const leaving = (): MeshUnitEntity => {
          const e = held.spawn();
          detachMeshSilhouette(e.root);
          return e;
        };

        // Alive: each clip in turn, blending from the one before, drawn.
        const alive = place(held.spawn());
        const clips = [...alive.actions.keys()];
        expect(clips.length, f.id).toBeGreaterThan(0);
        for (const clip of clips) {
          applyMeshClip(alive, clip);
          for (let k = 0; k < 4; k++) {
            advanceMeshClipFades(alive, 1 / FPS);
            alive.mixer.update(1 / FPS);
          }
          drawScene(held.renderer, scene);
        }
        scene.remove(alive.root);

        // Killed, from each clip a living figure is seen in, by a killer in front, one behind and nobody: to the end of the death.
        for (const from of clips.filter((c) => LIVING.has(c))) {
          for (const killer of KILLERS) {
            const e = place(leaving());
            applyMeshClip(e, from, { cut: true });
            e.mixer.update(0.2);
            const d = beginMeshDeath(e, 5, killer);
            let out = stepMeshDeath(d, 1 / FPS, world);
            for (let k = 1; k < 60 * FPS && out === 'fading'; k++) {
              if (k % 6 === 0) drawScene(held.renderer, scene);
              out = stepMeshDeath(d, 1 / FPS, world);
            }
            expect(out, `${f.id} killed in ${from}: the death never ended`).not.toBe('fading');
            ends.push(out === 'removed' ? 'removed' : 'wreck');
            // What it left, if anything, is drawn too.
            drawScene(held.renderer, scene);
            scene.remove(e.root);
          }
        }
        expect(ends.length, f.id).toBeGreaterThan(0);

        // Fitted for a ragdoll: the same bodies as a figure whose arrays were never let go. (The renderer offers only a
        // soldier's rig; the fit itself reads the joint boxes for any, so it is asked of every file.)
        const fit = (e: MeshUnitEntity, t: typeof held.template): string => {
          try {
            return JSON.stringify(buildFigures(e, t, AT, SEED).figures);
          } catch (err) {
            return `threw: ${String(err)}`;
          }
        };
        const plain = await plainTemplate(f);
        expect(fit(leaving(), held.template), `${f.id}: the ragdoll fit`).toBe(fit(instantiateMeshUnit(plain, f.id), plain));

        // Evacuated: fades where she stands and is gone.
        const departing = beginMeshEvac(place(leaving()));
        let gone = false;
        for (let k = 0; k < 10 * FPS && !gone; k++) {
          gone = stepMeshEvac(departing, 1 / FPS, scene) === 'removed';
          if (k % 6 === 0 && !gone) drawScene(held.renderer, scene);
        }
        expect(gone, `${f.id}: the evacuation never ended`).toBe(true);
      } finally {
        console.error = error;
      }
      expect(errors, f.id).toEqual([]);
      // A civilian leaves nothing; every other file leaves a wreck.
      expect(new Set(ends), f.id).toEqual(new Set([f.faction === 'civilian' ? 'removed' : 'wreck']));
    },
    120_000
  );
});
