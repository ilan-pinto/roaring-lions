/** What the camera reads of a built ground (`buildGroundTiled`). */
export interface SeenGround {
  readonly mesh: { readonly positions: ArrayLike<number>; readonly indices: ArrayLike<number> };
  readonly indexStart: ArrayLike<number>;
}

/** One elevation level in world units (`WORLD_PER_LEVEL`), restated. */
const LEVEL = 0.255155;

export interface SightLines {
  readonly tiles: number;
  readonly open: number;
  readonly worst: number;
  readonly where: string[];
}

/**
 * A software camera, its numbers literals: the game looks from the south-east at 30 degrees above the ground, so a point
 * lands at (x - z) / sqrt 2 across and y cos 30 - (x + z) sin 30 / sqrt 2 up. 200 px a world unit is zoom 2.2 at a device
 * pixel ratio of 2 (a tile is 45.25 px along that axis at zoom 1). Every triangle of the ground near a cut tile is filled
 * into a coverage picture, grown by a `grace` so two triangles that share an edge leave no crack of their own; then
 * every pixel inside the tile's own outline (its square, from the lowest ground beside it up to its top) must be covered.
 * The ground is drawn two-sided, so any triangle on the sight line counts. A sight line through the rock that meets
 * nothing shows the dark behind the map: the black wedge between two faces that lean by different amounts.
 */
export function openSightLines(ground: SeenGround, mask: Uint8Array, elevation: Uint8Array, width: number, height: number, grace: number): SightLines {
  const PX = 200;
  const R = Math.SQRT1_2;
  const UP_Y = 0.8660254;
  const UP_XZ = 0.5 * Math.SQRT1_2;
  const sx = (px: number, pz: number): number => (px - pz) * R * PX;
  const sy = (px: number, py: number, pz: number): number => (py * UP_Y - (px + pz) * UP_XZ) * PX;
  const Pg = ground.mesh.positions;
  const Ig = ground.mesh.indices;
  let tiles = 0;
  let open = 0;
  let worst = 0;
  const where: string[] = [];
  for (let t = 0; t < width * height; t++) {
    if (mask[t] === 0) continue;
    const x = t % width;
    const y = Math.floor(t / width);
    const topY = (elevation[t] as number) * LEVEL;
    // A sight line leaves the tile going north-west and down: 1.73 along the ground for each unit it falls, 1.22 a tile axis.
    const reach = Math.ceil(topY * 1.2248) + 1;
    if (x < reach || y < reach || x + 2 >= width || y + 2 >= height) continue;
    let low = elevation[t] as number;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) low = Math.min(low, elevation[(y + dy) * width + x + dx] as number);
    const lowY = low * LEVEL;
    // And towards the camera the ground that hides the foot of the outline lies as far off as the outline is tall: two
    // tiles for a wall of six levels, three for one of eight (GH-3389, Umm Zeitoun II). A look of two tiles there calls
    // the rock's own flat top a hole.
    const ahead = Math.max(2, Math.ceil((topY - lowY) * 1.2248));
    if (x + ahead >= width || y + ahead >= height) continue;
    // The outline: the square's four corners at the two heights. Its hull on the screen is a hexagon, taken as the union of
    // the two diamonds and the four posts between them, which is what the half-plane test below walks.
    const corners: [number, number][] = [];
    for (const [cx, cz] of [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]] as [number, number][]) {
      corners.push([sx(cx, cz), sy(cx, lowY, cz)], [sx(cx, cz), sy(cx, topY, cz)]);
    }
    // Hull by gift wrapping over eight points.
    const hull: [number, number][] = [];
    let at = corners.reduce((a, b) => (b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]) ? b : a));
    const first = at;
    do {
      hull.push(at);
      let next = corners[0] as [number, number];
      for (const q of corners) {
        if (next === at) { next = q; continue; }
        const cross = (next[0] - at[0]) * (q[1] - at[1]) - (next[1] - at[1]) * (q[0] - at[0]);
        if (cross < -1e-9 || (Math.abs(cross) <= 1e-9 && Math.hypot(q[0] - at[0], q[1] - at[1]) > Math.hypot(next[0] - at[0], next[1] - at[1]))) next = q;
      }
      at = next;
    } while (at !== first && hull.length < 9);
    const x0 = Math.floor(Math.min(...hull.map((p) => p[0])));
    const x1 = Math.ceil(Math.max(...hull.map((p) => p[0])));
    const y0 = Math.floor(Math.min(...hull.map((p) => p[1])));
    const y1 = Math.ceil(Math.max(...hull.map((p) => p[1])));
    const w = x1 - x0;
    const h = y1 - y0;
    const cover = new Uint8Array(w * h);
    for (let ny = y - reach; ny <= y + ahead; ny++) {
      for (let nx = x - reach; nx <= x + ahead; nx++) {
        const n = ny * width + nx;
        for (let k = ground.indexStart[n] as number; k < (ground.indexStart[n + 1] as number); k += 3) {
          const a = Ig[k] as number;
          const b = Ig[k + 1] as number;
          const c = Ig[k + 2] as number;
          const ax = sx(Pg[a * 3] as number, Pg[a * 3 + 2] as number) - x0;
          const ay = sy(Pg[a * 3] as number, Pg[a * 3 + 1] as number, Pg[a * 3 + 2] as number) - y0;
          const bx = sx(Pg[b * 3] as number, Pg[b * 3 + 2] as number) - x0;
          const by = sy(Pg[b * 3] as number, Pg[b * 3 + 1] as number, Pg[b * 3 + 2] as number) - y0;
          const cx = sx(Pg[c * 3] as number, Pg[c * 3 + 2] as number) - x0;
          const cy = sy(Pg[c * 3] as number, Pg[c * 3 + 1] as number, Pg[c * 3 + 2] as number) - y0;
          const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1));
          const maxX = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx) + 1));
          const minY = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1));
          const maxY = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy) + 1));
          if (minX > maxX || minY > maxY) continue;
          const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
          if (Math.abs(area2) < 1e-9) continue;
          const sgn = area2 < 0 ? -1 : 1;
          const la = Math.hypot(bx - ax, by - ay);
          const lb = Math.hypot(cx - bx, cy - by);
          const lc = Math.hypot(ax - cx, ay - cy);
          for (let py = minY; py <= maxY; py++) {
            for (let px = minX; px <= maxX; px++) {
              const qx = px + 0.5;
              const qy = py + 0.5;
              // Signed distances to the three edges, in px; inside by the grace.
              if (sgn * ((bx - ax) * (qy - ay) - (by - ay) * (qx - ax)) < -grace * la) continue;
              if (sgn * ((cx - bx) * (qy - by) - (cy - by) * (qx - bx)) < -grace * lb) continue;
              if (sgn * ((ax - cx) * (qy - cy) - (ay - cy) * (qx - cx)) < -grace * lc) continue;
              cover[py * w + px] = 1;
            }
          }
        }
      }
    }
    let holes = 0;
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        if (cover[py * w + px] === 1) continue;
        const qx = px + 0.5 + x0;
        const qy = py + 0.5 + y0;
        // Inside the hull by a pixel.
        let inside = true;
        for (let i = 0; i < hull.length && inside; i++) {
          const p = hull[i] as [number, number];
          const q = hull[(i + 1) % hull.length] as [number, number];
          const d = ((q[0] - p[0]) * (qy - p[1]) - (q[1] - p[1]) * (qx - p[0])) / Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (d < 1) inside = false;
        }
        if (inside) holes++;
      }
    }
    tiles++;
    open += holes;
    worst = Math.max(worst, holes);
    if (holes > 0) where.push(`${x},${y}:${holes}`);
  }
  return { tiles, open, worst, where: where.sort((p, q) => Number(q.split(':')[1]) - Number(p.split(':')[1])).slice(0, 12) };
}
