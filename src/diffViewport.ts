export type DiffPosition = {
  source: string; index: string; oldLine?: string; newLine?: string;
  side?: string; hunk: number; offset: number;
};

export function diffSource(repo: string, revision: string | number, file: string) {
  return JSON.stringify([repo, revision, file]);
}

// Rows stay mounted while syntax, discussion height and scroll position change.
// A new patch or layout invalidates the index before restoring an anchor.
const indexes = new WeakMap<HTMLElement, { headers: NodeListOf<HTMLElement>; rows?: NodeListOf<HTMLElement> }>();
function rowIndex(scroller: HTMLElement) {
  let value = indexes.get(scroller);
  if (!value) {
    value = { headers: scroller.querySelectorAll<HTMLElement>("[data-diff-hunk]") };
    indexes.set(scroller, value);
  }
  return value;
}
export function invalidateDiffRows(scroller: HTMLElement) { indexes.delete(scroller); }
export function diffHunk(scroller: HTMLElement, index: number) {
  if (index < 0) return null;
  return indexes.get(scroller)?.headers[index] ?? scroller.querySelector<HTMLElement>('[data-diff-hunk="' + index + '"]');
}

function rowAtTop(scroller: HTMLElement, rect: DOMRect, inset: number) {
  const hit = scroller.ownerDocument.elementFromPoint(rect.left + Math.min(12, rect.width / 2), rect.top + inset);
  if (!hit || !scroller.contains(hit)) return null;
  return hit.closest<HTMLElement>("[data-diff-index]")
    ?? hit.closest(".gk-diff-pad")?.parentElement?.querySelector<HTMLElement>("[data-diff-index]") ?? null;
}

function firstAfter(nodes: NodeListOf<HTMLElement>, passed: (node: HTMLElement) => boolean) {
  let lo = 0, hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (passed(nodes[mid])) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function visibleHunk(scroller: HTMLElement) {
  const headers = rowIndex(scroller).headers;
  if (!headers.length) return -1;
  const rect = scroller.getBoundingClientRect();
  const row = rowAtTop(scroller, rect, 12);
  // A live row carries its original patch index. Looking up its hunk by number
  // avoids forcing layout in off-screen blocks on every scroll event.
  const index = row ? Number(row.dataset.diffIndex) : null;
  return Math.max(0, firstAfter(headers, index === null
    ? node => node.getBoundingClientRect().top <= rect.top + 12
    : node => Number(node.dataset.diffIndex) <= index) - 1);
}

function offsetInViewport(scroller: HTMLElement, row: HTMLElement) {
  const rect = scroller.getBoundingClientRect();
  // The modal can still be scaling in when its first layout effect runs.
  return (row.getBoundingClientRect().top - rect.top) / (rect.height / scroller.offsetHeight || 1);
}

function alignRow(scroller: HTMLElement, row: HTMLElement, offset: number, smooth = false) {
  const top = Math.max(0, scroller.scrollTop + offsetInViewport(scroller, row) - offset);
  const end = scroller.lastElementChild;
  if (end instanceof HTMLElement && end.hasAttribute("data-diff-end") && top > scroller.scrollHeight - scroller.clientHeight) {
    // A taller viewport might otherwise clamp the anchor back to an earlier
    // line. Only extend the end of this patch far enough to keep it in place.
    const contentEnd = scroller.scrollTop + offsetInViewport(scroller, end);
    end.style.height = Math.max(0, Math.ceil(top + scroller.clientHeight - contentEnd)) + "px";
  }
  scroller.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
}

export function captureDiffPosition(scroller: HTMLElement | null): DiffPosition | null {
  if (!scroller || !scroller.offsetHeight) return null;
  const split = scroller.hasAttribute("data-diff-split");
  const rect = scroller.getBoundingClientRect();
  let row = rowAtTop(scroller, rect, 1);
  if (!row) {
    // Threads, folded gaps and a modal covering this reader have no hit row.
    const indexData = rowIndex(scroller);
    const nodes = indexData.rows ??= scroller.querySelectorAll<HTMLElement>(split ? "[data-diff-index]" : "[data-diff-index]:not([data-diff-copy])");
    if (!nodes.length) return null;
    const index = firstAfter(nodes, node => node.getBoundingClientRect().bottom <= rect.top + 1);
    row = nodes[Math.min(nodes.length - 1, index)];
  }
  if (split && scroller.dataset.readSide === "new" && row.dataset.side === "old") {
    row = row.parentElement?.querySelector<HTMLElement>('[data-side="new"]') ?? row;
  }
  return { source: scroller.dataset.diffSource!, index: row.dataset.diffIndex!, side: split ? row.dataset.side : undefined,
    oldLine: row.dataset.diffOldLine, newLine: split && row.dataset.side === "old" ? undefined : row.dataset.diffNewLine, hunk: visibleHunk(scroller),
    offset: offsetInViewport(scroller, row) };
}

export function restoreDiffPosition(scroller: HTMLElement | null, position: DiffPosition | null) {
  if (!scroller || !position || position.source !== scroller.dataset.diffSource) return false;
  const split = scroller.hasAttribute("data-diff-split");
  const candidates = Array.from(scroller.querySelectorAll<HTMLElement>('[data-diff-index="' + position.index + '"]'))
    .filter(node => split || !node.hasAttribute("data-diff-copy"));
  const matchesLine = (node: HTMLElement) =>
    (position.oldLine !== undefined && position.oldLine === node.dataset.diffOldLine)
    || (position.newLine !== undefined && position.newLine === node.dataset.diffNewLine);
  const row = candidates.find(node => matchesLine(node) && node.dataset.side === position.side)
    ?? candidates.find(node => matchesLine(node) && (!split || position.newLine === undefined || node.dataset.side === "new"))
    ?? candidates.find(matchesLine)
    ?? (position.oldLine || position.newLine ? Array.from(scroller.querySelectorAll<HTMLElement>("[data-diff-index]")).find(matchesLine) : candidates[0])
    ?? scroller.querySelector<HTMLElement>('[data-diff-hunk="' + position.hunk + '"]');
  if (!row) return false;
  const side = row.dataset.side ?? position.side ?? (position.oldLine === undefined ? "new" : "old");
  scroller.dataset.readSide = side;
  alignRow(scroller, row, position.offset);
  return true;
}

export function scrollToDiffHunk(scroller: HTMLElement | null, index: number, smooth: boolean) {
  const header = scroller && diffHunk(scroller, index);
  if (!scroller || !header) return;
  alignRow(scroller, header, 6, smooth);
}
