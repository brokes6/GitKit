import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { DiffPair, DiffRowData } from "./diffRows";

type Body = { pairs: DiffPair[]; renderPair: (pair: DiffPair, decorate: boolean) => ReactNode };
const BLOCK_SIZE = 40;
export const DIFF_BLOCK_THRESHOLD = 6 * BLOCK_SIZE;

// Short ASCII code is exactly one visual line when the measured pane fits 80
// characters. Let the browser skip those blocks with their exact scroll height.
// Long lines, tabs, CJK and discussion threads keep their natural layout.
function blockSizes(rows: DiffRowData[], pairs: DiffPair[], variableComments: boolean) {
  const blocks = [];
  for (let start = 0; start < pairs.length; start += BLOCK_SIZE) {
    let flat = !variableComments, single = 0, split = 0, bands = 0;
    const end = Math.min(start + BLOCK_SIZE, pairs.length);
    for (let i = start; flat && i < end; i++) {
      const { left, right } = pairs[i];
      const row = rows[(left ?? right)!];
      if (row.kind === "hunk" || row.kind === "meta") {
        bands += row.skippedLines === undefined ? 1 : 2;
      } else {
        const other = right !== null && right !== left ? rows[right] : null;
        flat = /^[ -~]{0,80}$/.test(row.text) && (!other || /^[ -~]{0,80}$/.test(other.text));
        single += left !== null && right !== null && left !== right ? 2 : 1;
        split++;
      }
    }
    const style = flat ? {
      "--diff-block-single": "calc(" + single + " * var(--diff-line) + " + bands + " * var(--diff-band))",
      "--diff-block-split": "calc(" + split + " * var(--diff-line) + " + bands + " * var(--diff-band))",
    } as CSSProperties : undefined;
    blocks.push({ start, style });
  }
  return blocks;
}

// Keep text and line anchors mounted for selection, search and discussion links.
const DiffBlock = memo(function DiffBlock({ pairs, renderPair, start, decorate, style }: Body & { start: number; decorate: boolean; style?: CSSProperties }) {
  return <div data-diff-block={start} data-fixed-lines={style ? "" : undefined} style={style}>
    {pairs.slice(start, start + BLOCK_SIZE).map(pair => renderPair(pair, decorate))}
  </div>;
});

export function DiffBlocks({ pairs, rows, renderPair, variableComments, hasSyntax }: Body & {
  rows: DiffRowData[]; variableComments: boolean; hasSyntax: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => new Set([0, BLOCK_SIZE]));
  const blocks = useMemo(() => pairs.length > DIFF_BLOCK_THRESHOLD && typeof IntersectionObserver !== "undefined"
    ? blockSizes(rows, pairs, variableComments) : null, [rows, pairs, variableComments]);
  useLayoutEffect(() => {
    const host = root.current;
    if (!host || !blocks || !hasSyntax) return;
    const nearby = new Set<number>();
    let timer: number | undefined, first = true;
    const decorateNearby = () => {
      const selection = host.ownerDocument.getSelection();
      setVisible(current => {
        let next = current;
        for (const start of new Set([...current, ...nearby])) {
          if (current.has(start) === nearby.has(start)) continue;
          const block = host.children[start / BLOCK_SIZE];
          if (!block) continue;
          if (selection && !selection.isCollapsed && selection.containsNode(block, true)) continue;
          if (next === current) next = new Set(current);
          if (nearby.has(start)) next.add(start);
          else next.delete(start);
        }
        return next;
      });
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const start = Number((entry.target as HTMLElement).dataset.diffBlock);
        if (entry.isIntersecting) nearby.add(start);
        else nearby.delete(start);
      }
      // The 700px margin colors approaching rows during normal reading. During
      // a fast fling, skip rebuilding syntax spans in blocks already passed.
      window.clearTimeout(timer);
      if (first) { first = false; decorateNearby(); }
      else timer = window.setTimeout(decorateNearby, 80);
    }, { root: host.closest("[data-diff-scroll]"), rootMargin: "700px 0px" });
    for (const block of host.children) observer.observe(block);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [blocks, hasSyntax]);

  if (!blocks) return <>{pairs.map(pair => renderPair(pair, true))}</>;
  return <div ref={root}>{blocks.map(({ start, style }) =>
    <DiffBlock key={start} pairs={pairs} renderPair={renderPair} start={start} style={style} decorate={visible.has(start)} />
  )}</div>;
}
