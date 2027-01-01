// What the briefing draws on the ground (GH-417, Field order): the player's
// start, the ground each objective is about, where civilians are taken to, and
// the ground the ROE protects. Pure: a list of marks in TILE units, read off
// data the mission and its map already declare.
//
// Deliberately NOT drawn: any hostile position (an HVT's tag, a garrison, a
// watch post) and any wave's origin. A recon mission is about finding exactly
// those, and a wave is often an authored surprise; a briefing that pinned them
// would hand out the intel the mission exists to earn (`intel.marked_positions`
// is the one sanctioned way to pre-reveal anything, and it is a reward). Only
// ground the briefing's own objectives and ROE already name is marked.

import { objectiveClock, type GlanceObjective } from './briefing-glance';

export type GroundMark =
  | { kind: 'start'; x: number; y: number }
  /** One zone, with every objective that targets it. `numbers` are the
   *  objectives' 1-based places in the briefing's own list, `clocks` every
   *  clock among them (a raze limit AND the hold that follows it). `refuge`
   *  when every objective on the zone is an evacuation: the zone is where
   *  people are taken to, not ground to take. */
  | { kind: 'objective'; zone: string; rect: Rect; numbers: number[]; clocks: string[]; primary: boolean; refuge: boolean }
  | { kind: 'nofire'; zone: string; rect: Rect; label: string | null };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GroundMarkInputs {
  playerStart?: readonly number[];
  zones: Readonly<Record<string, readonly number[]>>;
  /** In the order the briefing lists them (primaries first, stable). `zone` is an
   *  escort's destination (GH-3258); no other type is read by it. */
  objectives: readonly BriefingObjective[];
  flaggedZones?: readonly string[];
  zoneName?: (zoneId: string) => string | null;
}

/** One objective as the briefing reads it. */
export type BriefingObjective = GlanceObjective & { target?: string; zone?: string };

/** The mission's objectives as the briefing's glance card and ground marks read them: the seven fields and nothing else. One
 *  function (GH-3258), because the list was written out inline in main.ts and left an escort's `zone` behind, so the briefing
 *  could not mark where an escort goes whatever `groundMarks` did. */
export function briefingObjectives(
  objectives: readonly {
    type: string;
    primary: boolean;
    carries?: boolean;
    text?: string;
    seconds?: number;
    target?: string;
    zone?: string;
    threshold?: number;
    fail_after_losses?: number;
  }[]
): BriefingObjective[] {
  return objectives.map((o) => ({
    type: o.type,
    primary: o.primary,
    carries: o.carries,
    text: o.text,
    seconds: o.seconds,
    target: o.target,
    zone: o.zone,
    threshold: o.threshold,
    failAfterLosses: o.fail_after_losses,
  }));
}

/** One side of a mark, in tile units, and which way the mark's ground lies from it. */
export interface CrossingEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  inside: 'north' | 'east' | 'south' | 'west';
}

/** The one side of a mark a unit can cross, or null (GH-3258). A side that lies on the map's border is the map's edge, not a
 *  line anyone crosses; when three of the four do, the box drawn round the ground is the map's own frame plus one line, and
 *  that line is all the mark says (Mina Sahil IV's ground behind the Line is the east half of the map). Three exactly: a strip
 *  across the map has two sides to cross and a corner has two, and each still reads as a box; the whole map has none. */
export function crossingEdge(r: Rect, mapWidth: number, mapHeight: number): CrossingEdge | null {
  const west = r.x <= 0;
  const north = r.y <= 0;
  const east = r.x + r.w >= mapWidth;
  const south = r.y + r.h >= mapHeight;
  if (Number(west) + Number(north) + Number(east) + Number(south) !== 3) return null;
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  const x1 = Math.min(mapWidth, r.x + r.w);
  const y1 = Math.min(mapHeight, r.y + r.h);
  if (!west) return { x1: x0, y1: y0, x2: x0, y2: y1, inside: 'east' };
  if (!east) return { x1, y1: y0, x2: x1, y2: y1, inside: 'west' };
  if (!north) return { x1: x0, y1: y0, x2: x1, y2: y0, inside: 'south' };
  return { x1: x0, y1, x2: x1, y2: y1, inside: 'north' };
}

const rectOf = (z: readonly number[] | undefined): Rect | null =>
  z !== undefined && z.length >= 4 ? { x: z[0], y: z[1], w: z[2], h: z[3] } : null;

export function groundMarks(m: GroundMarkInputs): GroundMark[] {
  const marks: GroundMark[] = [];
  const byZone = new Map<string, Extract<GroundMark, { kind: 'objective' }>>();
  m.objectives.forEach((o, i) => {
    // The ground an objective is about: its `target`, except an escort's, whose `target` is the TAG of who is escorted and
    // whose ground is `zone`, where they have to arrive (GH-3258; the sim reads it the same way, `objectiveList`'s `zone`).
    // The escort's own text names that ground ("through to the far gate"), so marking it reveals nothing.
    const ground = o.type === 'escort' ? o.zone : o.target;
    if (ground === undefined) return;
    const rect = rectOf(m.zones[ground]);
    if (rect === null) return; // a tag, not ground: never pinned (see header)
    const clock = objectiveClock(o);
    const evac = o.type === 'evacuate_before';
    const at = byZone.get(ground);
    if (at) {
      at.numbers.push(i + 1);
      if (clock !== null && !at.clocks.includes(clock)) at.clocks.push(clock);
      at.primary ||= o.primary;
      at.refuge &&= evac;
      return;
    }
    const mark = { kind: 'objective' as const, zone: ground, rect, numbers: [i + 1], clocks: clock !== null ? [clock] : [], primary: o.primary, refuge: evac };
    byZone.set(ground, mark);
    marks.push(mark);
  });
  for (const z of m.flaggedZones ?? []) {
    const rect = rectOf(m.zones[z]);
    if (rect !== null) marks.push({ kind: 'nofire', zone: z, rect, label: m.zoneName?.(z) ?? null });
  }
  if (m.playerStart && m.playerStart.length >= 2) marks.push({ kind: 'start', x: m.playerStart[0], y: m.playerStart[1] });
  return marks;
}
