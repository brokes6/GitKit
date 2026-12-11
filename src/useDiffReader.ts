import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isTopDialog } from "./dialogFocus";
import { captureDiffPosition, diffHunk, invalidateDiffRows, restoreDiffPosition, scrollToDiffHunk, visibleHunk, type DiffPosition } from "./diffViewport";

export function useDiffReader<T extends { path: string }>({ source, path, ready, model, expanded, initialPosition, files, onSelect }: {
  source: string; path: string; ready: boolean; model: { hunks: number }; expanded: boolean; initialPosition?: DiffPosition | null;
  files?: T[]; onSelect?: (file: T) => void;
}) {
  const { hunks } = model;
  const scroller = useRef<HTMLDivElement>(null), ruler = useRef<HTMLSpanElement>(null);
  const [narrow, setNarrow] = useState(false), [canSplit, setCanSplit] = useState(false), [split, setSplit] = useState(false);
  const [active, setActive] = useState(-1);
  const opening = useRef(initialPosition), layoutAnchor = useRef<DiffPosition | null>(null);
  const splitReading = useRef<DiffPosition | null>(null);
  const pendingFile = useRef<{ path: string; last: boolean } | null>(null);
  const previous = useRef<{ source: string; hunks: number }>();
  const smoothTarget = useRef<number | null>(null), smoothTimer = useRef<number>();
  const cancelSmooth = useCallback(() => {
    window.clearTimeout(smoothTimer.current);
    smoothTarget.current = null;
  }, []);
  useEffect(() => cancelSmooth, [cancelSmooth]);
  useLayoutEffect(() => {
    if (scroller.current) invalidateDiffRows(scroller.current);
  }, [model, source, ready, split]);
  useLayoutEffect(() => {
    const header = scroller.current && diffHunk(scroller.current, active);
    header?.setAttribute("data-active-hunk", "");
    return () => header?.removeAttribute("data-active-hunk");
  }, [active, model, source, ready, split]);
  const track = () => {
    const el = scroller.current;
    if (!el || layoutAnchor.current) return;
    if (split) splitReading.current = captureDiffPosition(el);
    if (smoothTarget.current === null) setActive(splitReading.current?.hunk ?? visibleHunk(el));
  };
  const fileIndex = files?.findIndex(f => f.path === path) ?? -1;
  const selectFile = (index: number, last = false) => {
    const file = files?.[index];
    if (!file || !onSelect || file.path === path) return;
    cancelSmooth(); pendingFile.current = { path: file.path, last }; onSelect(file);
  };
  const jump = (direction: -1 | 1) => {
    const next = active + direction;
    if (next < 0 || next >= hunks) { selectFile(fileIndex + direction, direction < 0); return; }
    cancelSmooth();
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (smooth) {
      smoothTarget.current = next;
      smoothTimer.current = window.setTimeout(cancelSmooth, 650);
    }
    scrollToDiffHunk(scroller.current, next, smooth);
    setActive(next);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !ready) return;
    const last = previous.current;
    previous.current = { source, hunks };
    if (last?.source === source) {
      if (last.hunks !== hunks) setActive(visibleHunk(el));
      return;
    }
    cancelSmooth();
    const restored = restoreDiffPosition(el, opening.current ?? null);
    opening.current = null;
    if (!restored) {
      if (last) el.scrollTop = 0;
      if (pendingFile.current?.path === path && pendingFile.current.last && hunks) scrollToDiffHunk(el, hunks - 1, false);
    }
    const landed = !restored && pendingFile.current?.path === path && pendingFile.current.last;
    setActive(restored ? visibleHunk(el) : landed ? hunks - 1 : hunks ? 0 : -1);
    splitReading.current = null;
    pendingFile.current = null;
  }, [source, path, ready, hunks, cancelSmooth]);
  const switchLayout = useCallback((value: boolean, position?: DiffPosition | null) => {
    if (value === split) return;
    layoutAnchor.current = position ?? captureDiffPosition(scroller.current);
    cancelSmooth(); setSplit(value);
  }, [cancelSmooth, split]);
  useLayoutEffect(() => {
    const el = scroller.current, measure = ruler.current;
    if (!el || !measure) return;
    const resize = () => {
      const width = el.clientWidth;
      if (!width) return;
      const paneWidth = measure.offsetWidth;
      el.toggleAttribute("data-code-80", width >= paneWidth);
      setNarrow(width < 660);
      const fits = expanded && width >= 2 * paneWidth + 1;
      setCanSplit(fits);
      // The observer runs after layout. Narrower panes have already rewrapped.
      if (split && !fits) switchLayout(false, splitReading.current);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el); observer.observe(measure);
    return () => observer.disconnect();
  }, [expanded, split, switchLayout]);
  useLayoutEffect(() => {
    const anchor = layoutAnchor.current;
    if (!anchor) return;
    restoreDiffPosition(scroller.current, anchor);
    layoutAnchor.current = null;
    splitReading.current = null;
    track();
  }, [split]);
  const prevEnabled = ready && (active > 0 || fileIndex > 0);
  const nextEnabled = ready && (active + 1 < hunks || (fileIndex >= 0 && fileIndex + 1 < (files?.length ?? 0)));
  const shortcuts = useRef({ jump, prevEnabled, nextEnabled });
  shortcuts.current = { jump, prevEnabled, nextEnabled };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "F7" || event.metaKey || event.ctrlKey || event.altKey) return;
      const el = scroller.current;
      if (!el?.offsetHeight || el.closest('[inert], [aria-hidden="true"], .gk-panel-out')) return;
      if ((event.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"], [role="menu"]')) return;
      const dialog = el.closest<HTMLElement>('[role="dialog"][aria-modal="true"]');
      if (dialog ? !isTopDialog(dialog) : document.querySelector('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])')) return;
      const nav = shortcuts.current;
      if (event.shiftKey ? !nav.prevEnabled : !nav.nextEnabled) return;
      event.preventDefault(); nav.jump(event.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return { scroller, ruler, active, narrow, canSplit, split, switchLayout, jump, track, cancelSmooth, prevEnabled, nextEnabled, selectFile, fileIndex };
}
