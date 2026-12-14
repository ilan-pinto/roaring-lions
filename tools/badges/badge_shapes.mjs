// GH-1416 C4a (guard C8, docs/superpowers/specs/2026-11-15-cosmetics-shelf-design.md section 5): a badge never looks EARNED.
//
// A unit badge is a look the member bought (a company tab, a crew nameplate, a front tape). The game already has marks that say "this unit earned something":
// the kit sign (Stars of David, one to three, top-right of an icon) and the veterancy chevrons. A bought badge must not borrow either, so the SVG is checked
// for the shapes those marks are made of: a STAR (five or more points that alternate between an outer and an inner radius: this takes the pentagram and
// the hexagram, which is the kit sign) and a CHEVRON BAND (a six-vertex band bent at one point: a rank stripe). It is a geometric heuristic on the drawn
// rings, run over every shipped badge and over constructed failing inputs; a reviewer still signs the look (ST8 T6).
//
// `ringsOf` reads the rings of an SVG's paths (absolute `M`, `L`, `Z` only: the generator writes nothing else and anything else throws, so the check
// can never read a shape it does not understand and pass it).

/** The closed rings of every `<path d>` in `svg`, each a list of [x, y]. Throws on a command other than M, L or Z. */
export function ringsOf(svg) {
  const rings = [];
  for (const m of String(svg).matchAll(/<path\b[^>]*\sd="([^"]+)"/g)) {
    let cur = null;
    for (const tok of m[1].matchAll(/([A-Za-z])|(-?\d*\.?\d+)/g)) {
      if (tok[1] !== undefined) {
        const c = tok[1];
        if (c === 'M') { if (cur && cur.length) rings.push(cur); cur = []; cur.nums = []; cur.cmd = 'M'; }
        else if (c === 'L') cur.cmd = 'L';
        else if (c === 'Z') { if (cur && cur.length) rings.push(cur); cur = null; }
        else throw new Error(`badge path command "${c}" is not M, L or Z`);
      } else if (cur) {
        cur.nums.push(Number(tok[2]));
        if (cur.nums.length === 2) { cur.push([cur.nums[0], cur.nums[1]]); cur.nums = []; }
      }
    }
    if (cur && cur.length) rings.push(cur);
  }
  return rings.map((r) => r.map((p) => [p[0], p[1]]));
}

const centroid = (ring) => [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];

/** True when the ring has five or more points that alternate outer, inner, outer: a pentagram, a hexagram, any star. */
export function isStar(ring) {
  const n = ring.length;
  if (n < 10 || n % 2 !== 0) return false;
  const [cx, cy] = centroid(ring);
  const r = ring.map((p) => Math.hypot(p[0] - cx, p[1] - cy));
  const alt = (start) => {
    const outer = [];
    const inner = [];
    for (let i = 0; i < n; i++) (((i + start) % 2 === 0) ? outer : inner).push(r[i]);
    const mo = outer.reduce((a, b) => a + b, 0) / outer.length;
    const mi = inner.reduce((a, b) => a + b, 0) / inner.length;
    const spread = (xs, m) => Math.max(...xs.map((x) => Math.abs(x - m))) / m;
    return mi / mo < 0.8 && spread(outer, mo) < 0.15 && spread(inner, mi) < 0.15;
  };
  return alt(0) || alt(1);
}

/** The turn at b: the z of (b - a) x (c - b). */
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);

/** True when the ring is a chevron band: six vertices, exactly one reflex (the inner apex), the other five convex, the band bent about a vertical or horizontal axis. */
export function isChevronBand(ring) {
  if (ring.length !== 6) return false;
  const area = ring.reduce((s, p, i) => { const q = ring[(i + 1) % 6]; return s + (p[0] * q[1] - q[0] * p[1]); }, 0);
  if (area === 0) return false;
  let reflex = 0;
  for (let i = 0; i < 6; i++) {
    const c = cross(ring[(i + 5) % 6], ring[i], ring[(i + 1) % 6]);
    if (c * area < 0) reflex++;
  }
  return reflex === 1;
}

/** What a badge SVG looks like it earned, one line per finding. Empty for a plain badge. */
export function looksEarned(svg) {
  const out = [];
  ringsOf(svg).forEach((ring, i) => {
    if (isStar(ring)) out.push(`ring ${i} is a ${ring.length / 2}-point star (the kit sign and its kin mean "earned")`);
    if (isChevronBand(ring)) out.push(`ring ${i} is a chevron band (the veterancy mark means "earned")`);
  });
  return out;
}
