// What does one `recomputeFields` cost with the flow-field pool FULL? (#277 Task 3)
//
//   pnpm perf:recompute [-- --map=beit_sahwan_outskirts --runs=50 --live=128 --scale=80 --spot=centre --size=2 --type=<id>]
//
// `--scale=N` stretches the map (nearest neighbour, in memory, as the GH-913 probes do) to N x N, so the
// 80x80 case of the large-map design can be measured without a map on disk. `--spot=first|centre` is
// where the 2x2 goes: the first open one scanning from the top-left (the original reading), or the one
// nearest the middle of the map. Since GH-913 L2 a stake REPAIRS the followed fields instead of
// recomputing them, so the cost depends on where the stake falls; read both spots. `--size=1` stakes one tile instead of a
// 2x2: a run's stake (GH-73 B1, a tile at a time) is that case. `--type=<structure id>` stakes that catalogue type instead of
// the first one (GH-73 B5): `--type=concertina_wire --size=1` is a costed tile, whose stake and removal flip the foot cost
// and not the foot mask, so it reads the cost repair (`repair(..., costOnly)`) against the closing and opening one.
//
// Raising or removing a structure recomputes EVERY cached field (`addStructure`
// ends in `recomputeFields`). The pool is capped at MAX_FLOW_FIELDS (128), so
// the worst case is 128 full Dijkstra sweeps of a 48x48 map. Field Works stakes
// and cancels buildings mid-mission, so the number decides whether the
// recompute needs to go lazy (the plan's threshold: median over 10 ms).
//
// The pool is filled the honest way: 128 units, each ordered `exact` to its own
// goal tile, one tick. The tool asserts `flowFieldCount === 128` and that the
// map is the size it claims, so a harness that quietly measured an empty pool
// cannot print a number. Timing lives here, in tools/, never in the sim.
import { loadavg } from 'node:os';
import { Sim, fx } from '@lions/sim';
import { units, structures as structureCatalogue, parseMap, applyTerrain } from '@lions/data';
import { maps } from '@lions/data/content';

const MAX_FLOW_FIELDS = 128; // sim.ts; asserted below against flowFieldCount

function arg(name: string, fallback: string): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? fallback : hit.slice(name.length + 3);
}

const mapId = arg('map', 'beit_sahwan_outskirts') as keyof typeof maps;
const runs = Number(arg('runs', '50'));
// How many of the 128 units keep following their field. The other fields stay
// CACHED but unreferenced, which is what lazy invalidation can skip.
const live = Number(arg('live', '128'));

const scale = Number(arg('scale', '0'));
const spotMode = arg('spot', 'first');
const size = Number(arg('size', '2'));
if (size !== 1 && size !== 2) throw new Error(`--size=${size}: expected 1 or 2`);
const parsed = parseMap(maps[mapId]);
if (scale === 0 && (parsed.width !== 48 || parsed.height !== 48)) throw new Error(`${mapId} is ${parsed.width}x${parsed.height}, expected 48x48 (or pass --scale=N)`);
const map = scale === 0 ? parsed : { ...parsed, width: scale, height: scale };
const sim = new Sim({ seed: 1, width: map.width, height: map.height, capacity: 256 });

const structIdx = new Map<string, number>();
for (const [sid, spec] of Object.entries(structureCatalogue)) {
  structIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
}
if (scale === 0) {
  applyTerrain(parsed, sim);
  for (const b of parsed.structures) {
    const ti = structIdx.get(b.type);
    if (ti === undefined) throw new Error(`unknown structure type ${b.type}`);
    sim.addStructure(ti, b.tiles);
  }
} else {
  // Nearest-neighbour stretch at tile centres. Buildings become plain walls (their tiles are already in `blocked`).
  const k = scale / parsed.width;
  const at = (v: number, n: number): number => Math.min(n - 1, Math.floor((v + 0.5) / k));
  for (let y = 0; y < scale; y++) {
    for (let x = 0; x < scale; x++) {
      const src = at(y, parsed.height) * parsed.width + at(x, parsed.width);
      if (parsed.blocked[src] !== 0) sim.setBlocked(x, y, true);
      else if (parsed.boulder[src] !== 0) sim.setBoulder(x, y, true);
      if (parsed.elevation[src] !== 0) sim.setElevation(x, y, parsed.elevation[src]);
    }
  }
}

const rifle = Object.values(units).find((u) => u.role === 'infantry');
if (rifle === undefined) throw new Error('no infantry unit type in @lions/data');
const rifleIdx = sim.addUnitType(rifle);

// 128 distinct open goal tiles, 1:1 with units, so every field is followed by a living unit.
const open: number[] = [];
for (let t = 0; t < map.width * map.height; t++) if (sim.blocked[t] === 0) open.push(t);
if (open.length < MAX_FLOW_FIELDS * 2) throw new Error('not enough open tiles');
const step = Math.floor(open.length / MAX_FLOW_FIELDS);
const home = open[0];
const ids: number[] = [];
for (let i = 0; i < MAX_FLOW_FIELDS; i++) {
  const g = open[i * step];
  const id = sim.spawn(rifleIdx, 0, fx.from(home % map.width) + fx.from(0.5), fx.from(Math.floor(home / map.width)) + fx.from(0.5));
  ids.push(id);
  sim.queueCommand({
    kind: 'move',
    ids: [id],
    x: fx.from(g % map.width) + fx.from(0.5),
    y: fx.from(Math.floor(g / map.width)) + fx.from(0.5),
    exact: true,
  });
}
sim.tick();
if (sim.flowFieldCount !== MAX_FLOW_FIELDS) throw new Error(`pool holds ${sim.flowFieldCount}, expected ${MAX_FLOW_FIELDS}`);
for (const id of ids.slice(live)) sim.debugKill(id);

// A 2x2 on open ground whose four tiles are all open (scan, top-left first); with `--size=1` its top-left tile alone.
let spot = -1;
let spotDist = Infinity;
for (let y = 1; y < map.height - 2 && (spot < 0 || spotMode === 'centre'); y++) {
  for (let x = 1; x < map.width - 2; x++) {
    const t = y * map.width + x;
    if (sim.blocked[t] === 0 && sim.blocked[t + 1] === 0 && sim.blocked[t + map.width] === 0 && sim.blocked[t + map.width + 1] === 0) {
      const dist = (x - map.width / 2) ** 2 + (y - map.height / 2) ** 2;
      if (spotMode !== 'centre') {
        spot = t;
        break;
      }
      if (dist < spotDist) {
        spotDist = dist;
        spot = t;
      }
    }
  }
}
if (spot < 0) throw new Error('no open 2x2');
const tiles = size === 1 ? [spot] : [spot, spot + 1, spot + map.width, spot + map.width + 1];
const shape = size === 1 ? '1x1' : '2x2';
const typeArg = arg('type', '');
const typeIdx = typeArg === '' ? structIdx.values().next().value : structIdx.get(typeArg);
if (typeIdx === undefined) throw new Error(typeArg === '' ? 'no structure type' : `--type=${typeArg}: no such structure type`);

const addMs: number[] = [];
const removeMs: number[] = [];
// CPU time alongside wall time: on a loaded machine the wall clock includes time this process spent
// waiting for a core, and the CPU clock mostly does not. Report both; trust neither alone.
const addCpu: number[] = [];
const removeCpu: number[] = [];
const cpuMs = (a: NodeJS.CpuUsage, b: NodeJS.CpuUsage): number => (b.user + b.system - a.user - a.system) / 1e3;
for (let r = 0; r < runs + 3; r++) {
  const c0 = process.cpuUsage();
  const t0 = process.hrtime.bigint();
  const s = sim.addStructure(typeIdx, tiles);
  const t1 = process.hrtime.bigint();
  const c1 = process.cpuUsage();
  sim.removeStructure(s);
  const t2 = process.hrtime.bigint();
  const c2 = process.cpuUsage();
  if (r >= 3) {
    // three warm-up runs dropped (JIT)
    addMs.push(Number(t1 - t0) / 1e6);
    removeMs.push(Number(t2 - t1) / 1e6);
    addCpu.push(cpuMs(c0, c1));
    removeCpu.push(cpuMs(c1, c2));
  }
}

function pct(a: number[], p: number): number {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
}
const line = (name: string, a: number[]) =>
  `${name}: median ${pct(a, 0.5).toFixed(3)} ms, p95 ${pct(a, 0.95).toFixed(3)} ms, max ${Math.max(...a).toFixed(3)} ms (n=${a.length})`;
console.log(`map ${mapId}${scale === 0 ? '' : ` stretched to ${scale}x${scale}`} ${map.width}x${map.height}, ${shape}${typeArg === '' ? '' : ` ${typeArg}`} at ${spotMode} (${spot % map.width},${Math.floor(spot / map.width)}), ${sim.flowFieldCount} fields cached, ${Math.min(live, MAX_FLOW_FIELDS)} followed, node ${process.version}`);
console.log(line(`addStructure ${shape}   `, addMs));
console.log(line(`removeStructure ${shape}`, removeMs));
console.log(line('  cpu time add   ', addCpu));
console.log(line('  cpu time remove', removeCpu));
console.log(`load average ${loadavg().map((x) => x.toFixed(1)).join(' ')}`);
console.log(pct(addMs, 0.5) > 10 ? 'median > 10 ms: lazy invalidation IS needed' : 'median <= 10 ms: lazy invalidation not needed');
