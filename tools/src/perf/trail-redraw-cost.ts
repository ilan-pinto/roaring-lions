// GH-3329 (REPORT-ONLY): what one redraw of the tunnel spoil marks costs (`writeTrailInstances`, five times a second), by map size and
// number of routes. No browser and no GPU: it times the function that fills the buffers, not the upload or the draw.
//
//   npx tsx src/perf/trail-redraw-cost.ts [--runs=600] [--warmup=100]     (in tools/)
//
// The world is a real `Sim` with no units but the eyes below: routes are laid by `addTunnel` in a fixed pattern (every other one runs
// down the map, so they cross), every one is suspected, and every tile under one carries full spoil, so each tile a route crosses is
// written. That is the most a redraw can have to write on that map. Two sets of eyes:
//   all    every tile is seen at once: the walk and the writing alone.
//   units  `Sim.sideSeesTile` with 40 units spread over the map, which is what the renderer asks.
// The list of the routes' tiles (`trailTilesOf`) is made once a battlefield; its own cost is printed below the table.
// The figures are CPU time on whatever machine runs this: the conditions open the output, and the load average closes it.
import { performance } from 'node:perf_hooks';
import { Sim, TRAIL_MAX, fx, type UnitTypeJson } from '@lions/sim';
import { trailTilesOf, writeTrailInstances, type TrailInstanceInput } from '../../../packages/render/src/three/trail-mesh';
import { NODE_ENV, conditionsBlock, formatLoad, readConditions } from './capture-conditions';
import { isMain } from '../../is-main.mjs';

const EYES = 40;
const SCOUT: UnitTypeJson = {
  id: 'tr_scout', role: 'infantry', hull: { hp: 100, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 9, signature: 1 }, weapons: [],
};

function world(size: number, routes: number): { sim: Sim; routeTiles: number } {
  const sim = new Sim({ seed: 3329, width: size, height: size, capacity: EYES });
  for (let r = 0; r < routes; r++) {
    // Half the map long, with one bend, at a spacing that keeps every route on the map.
    const at = 2 + Math.floor((r * (size - 5)) / routes);
    const [a, b, c] = [Math.floor(size / 8), Math.floor(size / 3), Math.floor((size * 5) / 8)];
    const points: [number, number][] = [[a, at], [b, at], [c, at + 2]];
    sim.addTunnel({ id: `tr_${r}`, points: r % 2 === 0 ? points : points.map(([x, y]) => [y, x]), dig_tiles_per_s: 1, pre_dug: true });
  }
  const t = sim.addUnitType(SCOUT);
  for (let i = 0; i < EYES; i++) sim.spawn(t, 0, fx.from(((i * 7) % (size - 2)) + 1.5), fx.from(((i * 13) % (size - 2)) + 1.5));
  let routeTiles = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      for (let r = 0; r < routes; r++) {
        if (!sim.tunnelUnderTile(r, x, y)) continue;
        sim.trail[y * size + x] = TRAIL_MAX;
        routeTiles++;
        break;
      }
    }
  }
  return { sim, routeTiles };
}

function inputOf(sim: Sim, eyes: 'all' | 'units'): TrailInstanceInput {
  return {
    width: sim.width,
    height: sim.height,
    elevation: null,
    trail: sim.trail,
    route: trailTilesOf(sim.width, sim.height, sim.tunnelCount, (r, x, y) => sim.tunnelUnderTile(r, x, y)),
    routeLevel: () => 1,
    seenByAnyone: eyes === 'all' ? () => true : (x, y) => sim.sideSeesTile(0, x, y),
    seenByCarrier: () => false,
  };
}

const argOf = (name: string, fallback: number): number => {
  const raw = process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const n = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number above 0, got ${raw}`);
  return n;
};

function main(): void {
  for (const line of conditionsBlock(readConditions('CPU only (Node, no browser, no renderer, no GPU)', NODE_ENV))) console.log(line);
  const runs = argOf('runs', 600);
  const warmup = argOf('warmup', 100);
  console.log(`\nOne redraw of the spoil marks, ${runs} timed after ${warmup} warm-ups. Microseconds.\n`);
  console.log('| map | routes | tiles under a route | eyes | marks written | median us | p95 us |');
  console.log('|---|---:|---:|---|---:|---:|---:|');
  for (const size of [48, 96]) {
    for (const routes of [4, 16]) {
      const { sim, routeTiles } = world(size, routes);
      const out = { positions: new Float32Array(size * size * 3), alphas: new Float32Array(size * size) };
      for (const eyes of ['all', 'units'] as const) {
        const input = inputOf(sim, eyes);
        let written = 0;
        for (let i = 0; i < warmup; i++) written = writeTrailInstances(input, out);
        const us: number[] = [];
        for (let i = 0; i < runs; i++) {
          const t0 = performance.now();
          written = writeTrailInstances(input, out);
          us.push((performance.now() - t0) * 1000);
        }
        if (written === 0 || (eyes === 'all' && written !== routeTiles)) throw new Error(`trail-redraw-cost: ${written} marks written over ${routeTiles} tiles: the reading would be of something else`);
        us.sort((a, b) => a - b);
        console.log(`| ${size}x${size} | ${routes} | ${routeTiles} | ${eyes} | ${written} | ${us[Math.floor(us.length / 2)].toFixed(1)} | ${us[Math.ceil(us.length * 0.95) - 1].toFixed(1)} |`);
      }
    }
  }
  console.log('\nMaking the list, once a battlefield (median of 50):');
  for (const size of [48, 96]) {
    for (const routes of [4, 16]) {
      const { sim } = world(size, routes);
      const us = Array.from({ length: 50 }, () => {
        const t0 = performance.now();
        trailTilesOf(size, size, routes, (r, x, y) => sim.tunnelUnderTile(r, x, y));
        return (performance.now() - t0) * 1000;
      }).sort((a, b) => a - b);
      console.log(`  ${size}x${size}, ${routes} routes: ${us[25].toFixed(0)} us`);
    }
  }
  console.log(`\nLoad average at the end: ${formatLoad(NODE_ENV)}`);
}

if (isMain(import.meta.url, process.argv[1])) main();
