const GAP = 6;
const MARGIN = 10;
const MIN_SIDE_WIDTH = 280;

type Bounds = Pick<DOMRect, "top" | "bottom" | "left" | "right">;

/** Prefer a full-size preview to the right, then the left, then a narrower side. */
export function previewColumn(lane: Bounds, viewportWidth: number) {
  const width = Math.min(432, viewportWidth - 2 * MARGIN);
  const right = viewportWidth - MARGIN - GAP - lane.right;
  const left = lane.left - MARGIN - GAP;
  if (Math.max(right, left) < MIN_SIDE_WIDTH) {
    return { side: null, width, left: Math.max(MARGIN, Math.min(lane.left, viewportWidth - MARGIN - width)) };
  }
  if (right >= width || right >= left) {
    return { side: "right", left: lane.right + GAP, width: Math.min(right, width) };
  }
  return { side: "left", left: lane.left - GAP - Math.min(left, width), width: Math.min(left, width) };
}

export function previewPosition(row: Bounds, lane: Bounds, height: number, side: string | null, previousTop?: number) {
  if (side) {
    // Keep the surface still while stepping through rows alongside it.
    const top = previousTop !== undefined && row.bottom >= previousTop && row.top <= previousTop + height
      ? previousTop : row.top;
    return { side, top: Math.max(lane.top, Math.min(top, lane.bottom - height)), maxHeight: lane.bottom - lane.top };
  }
  const below = lane.bottom - row.bottom - GAP;
  const over = row.top - GAP - lane.top;
  const above = height > below && over > below;
  const maxHeight = Math.max(0, above ? over : below);
  return { side: above ? "above" : "below", maxHeight,
    top: above ? row.top - GAP - Math.min(height, maxHeight) : row.bottom + GAP };
}
