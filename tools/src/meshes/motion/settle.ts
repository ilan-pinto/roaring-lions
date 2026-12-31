/** How a rigid thing lies once it has stopped: on the facet its own weight settles it on (GH-2961). */
import { add, dot, len, norm, scale, sub, type V3 } from './math';

/** The orientation a rigid set of points settles in when laid down on the side `down` (a direction in its own frame),
 *  resting on the facet under its centre of mass; and the plane's height below that centre. */
export function settle(points: readonly V3[], com: V3, down: V3): { readonly up: V3; readonly tiltDeg: number } {
  // In a frame whose vertical is -down, the support plane z = a x + b y + c is the highest one under every point, judged
  // at the centre of mass: a three-variable linear programme, walked facet to facet.
  let up = scale(norm(down), -1);
  const first = up;
  for (let i = 0; i < 64; i++) {
    const heights = points.map((p) => dot(sub(p, com), up));
    const lo = Math.min(...heights);
    const near = points.filter((_, k) => heights[k] < lo + 0.0005).map((p) => sub(p, com));
    // The pull of the weight about the contact patch: from the nearest contact point to the foot of the centre of mass.
    const flat = near.map((p) => sub(p, scale(up, dot(p, up))));
    const foot = nearestInHull(flat);
    const lever = len(foot);
    if (lever < 0.002) break;
    // Tip about the contact, towards the centre of mass, until the next point touches.
    const dir = norm(scale(foot, -1));
    let ang = Infinity;
    const pivotAlong = dot(foot, dir);
    for (let k = 0; k < points.length; k++) {
      const p = sub(points[k], com);
      const along = dot(p, dir) - pivotAlong;
      const h = heights[k] - lo;
      if (along <= 0.001 || h < 0.0005) continue;
      ang = Math.min(ang, Math.atan2(h, along));
    }
    if (!Number.isFinite(ang) || ang > 0.6) break;
    // Turning the object so `dir` goes down by `ang` turns its own up vector towards `dir`... in its own frame, away.
    up = norm(add(scale(up, Math.cos(ang)), scale(dir, -Math.sin(ang))));
  }
  return { up, tiltDeg: (Math.acos(Math.min(1, dot(first, up))) * 180) / Math.PI };
}

/** The point nearest the origin in the convex hull of coplanar points (Gilbert's walk). */
function nearestInHull(points: readonly V3[]): V3 {
  let x = points.reduce((a, b) => (len(b) < len(a) ? b : a));
  for (let i = 0; i < 400; i++) {
    const s = points.reduce((a, b) => (dot(b, x) < dot(a, x) ? b : a));
    const d = sub(s, x);
    const dd = dot(d, d);
    if (dot(x, x) - dot(s, x) < 1e-9 || dd < 1e-14) break;
    x = add(x, scale(d, Math.min(1, Math.max(0, -dot(x, d) / dd))));
  }
  return x;
}
