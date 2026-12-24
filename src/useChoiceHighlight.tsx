import { useLayoutEffect, useRef } from "react";

/** Render once inside the active choice. Only its background travels, never the hit target. */
export function useChoiceHighlight(axis: "horizontal" | "vertical" = "horizontal") {
  const fill = useRef<HTMLElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = fill.current;
    const from = previous.current;
    const to = node?.parentElement ?? null;
    previous.current = to;
    if (!node || !to || !from?.isConnected || from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const dx = a.left - b.left, dy = a.top - b.top;
    // Wrapped segments and long jumps through a scrolled list should not sweep across other choices.
    const slide = axis === "horizontal" ? Math.abs(dy) < 2 : Math.abs(dy) <= 3 * b.height;
    node.animate(slide ? [
      { transform: `translate(${dx}px, ${dy}px) scaleX(${a.width / b.width})` },
      { transform: "none" },
    ] : [{ opacity: .25 }, { opacity: 1 }], {
      duration: slide ? (axis === "vertical" ? 120 : 170) : 100,
      easing: "cubic-bezier(.22,.8,.24,1)",
    });
  });
  return <i className="gk-choice-fill" ref={fill} aria-hidden="true" />;
}
