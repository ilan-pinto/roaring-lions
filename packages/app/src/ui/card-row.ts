/**
 * The unit cards as one row that scrolls sideways (GH-3387, the larger text sizes; theme.css decides when the row may not
 * wrap). A mouse wheel scrolls up and down, so it is turned into a sideways scroll here, and a card picked by key is brought
 * into view. Both do nothing to a row that shows all its cards.
 */
const LINE_PX = 16;

export function sidewaysWheel(row: HTMLElement): () => void {
  const onWheel = (ev: WheelEvent): void => {
    // A pinch arrives as a wheel with ctrlKey, and a trackpad's own sideways swipe scrolls the row already.
    if (row.scrollWidth <= row.clientWidth || ev.ctrlKey || Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
    row.scrollLeft += ev.deltaMode === 1 ? ev.deltaY * LINE_PX : ev.deltaY;
    ev.preventDefault();
  };
  row.addEventListener('wheel', onWheel, { passive: false });
  return () => row.removeEventListener('wheel', onWheel);
}

/** Scroll the row, and nothing around it, just far enough to show the whole of `card`. */
export function showCard(row: HTMLElement, card: HTMLElement): void {
  if (row.scrollWidth <= row.clientWidth) return;
  const box = row.getBoundingClientRect();
  const at = card.getBoundingClientRect();
  if (at.left < box.left) row.scrollLeft -= box.left - at.left;
  else if (at.right > box.right) row.scrollLeft += at.right - box.right;
}
