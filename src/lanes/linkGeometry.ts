export interface LinkPoint {
  x: number;
  y: number;
}

export interface LinkRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface LinkAnchor extends LinkPoint {
  clipped: "up" | "down" | null;
}

export function centerX(rect: LinkRect): number {
  return (rect.left + rect.right) / 2;
}

export function rowAnchor(x: number, row: LinkRect, viewport?: LinkRect): LinkAnchor {
  const y = (row.top + row.bottom) / 2;
  if (!viewport) return { x, y, clipped: null };

  const above = row.top < viewport.top;
  const below = row.bottom > viewport.bottom;
  // When both ends are clipped, use the edge nearest the row's centre.
  if (above && (!below || y <= (viewport.top + viewport.bottom) / 2)) {
    return { x, y: viewport.top, clipped: "up" };
  }
  if (below) return { x, y: viewport.bottom, clipped: "down" };
  return { x, y, clipped: null };
}

export function facingEdges(from: LinkRect, to: LinkRect): [number, number] {
  return centerX(from) <= centerX(to) ? [from.right, to.left] : [from.left, to.right];
}

export function dockPoint(source: LinkRect, dock: LinkRect): LinkPoint {
  return { x: Math.max(dock.left, Math.min(centerX(source), dock.right)), y: dock.top };
}

export function linkPath(from: LinkPoint, to: LinkPoint, dock = false): string {
  if (dock) {
    const dy = (to.y - from.y) * 0.55;
    return `M ${from.x} ${from.y} C ${from.x} ${from.y + dy} ${to.x} ${to.y - dy} ${to.x} ${to.y}`;
  }
  const dx = (to.x - from.x) * 0.55;
  return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y} ${to.x - dx} ${to.y} ${to.x} ${to.y}`;
}

// The turns are limited by both adjoining segments, even in a narrow gutter.
function roundCorners(points: LinkPoint[]): string {
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const radius = Math.min(5, Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2);
    path += ` L ${b.x - Math.sign(b.x - a.x) * radius} ${b.y - Math.sign(b.y - a.y) * radius}`
      + ` Q ${b.x} ${b.y} ${b.x + Math.sign(c.x - b.x) * radius} ${b.y + Math.sign(c.y - b.y) * radius}`;
  }
  const last = points[points.length - 1];
  return path + ` L ${last.x} ${last.y}`;
}

/** Endpoints sit on facing card edges. Only skip around a card when it blocks the gutter. */
export function gutterPath(from: LinkPoint, to: LinkPoint, cards: LinkRect[]): string {
  const left = Math.min(from.x, to.x), right = Math.max(from.x, to.x);
  const between = cards.filter(card => card.left >= left && card.right <= right);
  if (!between.length) return linkPath(from, to);
  const top = Math.min(...cards.map(card => card.top)) - 5;
  const bottom = Math.max(...cards.map(card => card.bottom)) + 6;
  const via = from.y + to.y - 2 * top <= 2 * bottom - from.y - to.y ? top : bottom;
  const leftTrack = (left + Math.min(...between.map(card => card.left))) / 2;
  const rightTrack = (right + Math.max(...between.map(card => card.right))) / 2;
  const [entry, exit] = from.x <= to.x ? [leftTrack, rightTrack] : [rightTrack, leftTrack];
  return roundCorners([from, { x: entry, y: from.y }, { x: entry, y: via },
    { x: exit, y: via }, { x: exit, y: to.y }, to]);
}

export function dockGutterPath(from: LinkPoint, to: LinkPoint, card: LinkRect): string {
  const x = card.left - 6;
  const y = (card.bottom + to.y) / 2;
  return roundCorners([from, { x, y: from.y }, { x, y }, { x: to.x, y }, to]);
}
