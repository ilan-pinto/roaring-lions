// Aim a browser press at a map TILE the way the app will read it (GH-2857 B3 follow-up).
//
// `Renderer.worldToScreen` projects a world point at ground height 0; `Renderer.screenToWorld`, which the app's pointer
// uses to pick a tile (`pointerPoint` -> `worksTileAt`), corrects for the drawn elevation. On raised ground the two do not
// invert each other: B3's headless drag check aimed at tile (2,16) with `worldToScreen` and the app laid the run at (3,17),
// one tile off on both axes, so its click on a half-built tile landed on the squad beside it.
//
// `aimAtTile` closes the loop: project the tile's centre, read the pixel back through `screenToWorld`, and move the pixel
// by the projected error until the read-back sits inside the tile, near its centre. It returns null when it cannot (a
// pixel the app would read as another tile must never be pressed). Pure: it takes the two projections, so a test can hand
// it a fake renderer.

export interface TileProjection {
  worldToScreen(wx: number, wy: number): { x: number; y: number };
  screenToWorld(px: number, py: number): { x: number; y: number };
}

/** How far from the tile's centre (in tiles, each axis) a read-back may sit and still count as aimed. */
export const AIM_CENTRE_TOLERANCE = 0.3;
/** Correction steps before giving up. */
export const AIM_MAX_STEPS = 8;

/** The canvas pixel the app reads as tile (`tx`, `ty`), near its centre, or null when no step finds one. */
export function aimAtTile(view: TileProjection, tx: number, ty: number): { x: number; y: number } | null {
  const cx = tx + 0.5;
  const cy = ty + 0.5;
  const origin = view.worldToScreen(cx, cy);
  let p = { x: origin.x, y: origin.y };
  for (let step = 0; step <= AIM_MAX_STEPS; step++) {
    const w = view.screenToWorld(p.x, p.y);
    const ex = cx - w.x;
    const ey = cy - w.y;
    // Within the tolerance of the centre is inside the tile (0.3 < 0.5), so no separate tile test.
    if (Math.abs(ex) <= AIM_CENTRE_TOLERANCE && Math.abs(ey) <= AIM_CENTRE_TOLERANCE) {
      return p;
    }
    if (step === AIM_MAX_STEPS) break;
    // The world error, carried to the screen by the projection's own local map (locally affine).
    const moved = view.worldToScreen(cx + ex, cy + ey);
    p = { x: p.x + (moved.x - origin.x), y: p.y + (moved.y - origin.y) };
  }
  return null;
}

/** `aimAtTile` as one self-contained expression for a page: `new Function(`return ${src}`)()` is the function. It carries
 *  its two constants and names nothing a page lacks. tsx compiles with keepNames, which wraps a named inner function in
 *  `__name(...)`, a helper the page never defines; B3's cancel run died on exactly that, in the callback around the aim.
 *  So in the page pass the renderer itself as the view (`aim(renderer, tx, ty)`), never an object of arrows. */
export function aimAtTilePageSource(): string {
  return `(() => { const AIM_CENTRE_TOLERANCE = ${AIM_CENTRE_TOLERANCE}; const AIM_MAX_STEPS = ${AIM_MAX_STEPS}; return (${aimAtTile.toString()}); })()`;
}
