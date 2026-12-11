import { memo, useId, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import type { LaneLink, LaneLinkEnd } from "./laneLayout";
import { dockGutterPath, dockPoint, facingEdges, gutterPath, rowAnchor, type LinkAnchor, type LinkRect } from "./linkGeometry";
import "./links.css";

const SVG_NS = "http://www.w3.org/2000/svg";
const lanesFor = (link: LaneLink) => [link.from, link.to].map((end) => "lane" in end ? end.lane : "dock").join(" ");
// A merge commit can appear in multiple lanes with the same link id.
const keyFor = (link: LaneLink) => JSON.stringify([link.id, lanesFor(link)]);

function rowSelector(end: Exclude<LaneLinkEnd, { dock: true }>): string {
  if ("hash" in end) return `[data-commit-hash="${CSS.escape(end.hash)}"]`;
  if ("step" in end) return `[data-flow-step="${CSS.escape(end.step)}"]`;
  return `[data-fork-anchor="${CSS.escape(end.lane)}"]`;
}

function drawEnd(marker: Element, anchor: LinkAnchor, side: "left" | "right" | "top", leader = 0) {
  marker.setAttribute("transform", `translate(${anchor.x} ${anchor.y})`);
  marker.setAttribute("data-clipped", anchor.clipped ?? "");
  marker.setAttribute("data-side", side);
  marker.firstElementChild!.setAttribute("d", leader ? `M 0 0 h ${leader}` : "");
}

export const LinkOverlay = memo(function LinkOverlay({ links, traced, hostRef, version }: {
  links: LaneLink[];
  traced: LaneLink[];
  hostRef: RefObject<HTMLElement>;
  version: unknown;
}): JSX.Element {
  const maskId = `lk-links-${useId().replace(/:/g, "")}`;
  const svgRef = useRef<SVGSVGElement>(null);
  const maskRef = useRef<SVGMaskElement>(null);
  const whiteRef = useRef<SVGRectElement>(null);
  const cardsRef = useRef<SVGGElement>(null);
  const groupsRef = useRef(new Map<string, SVGGElement>());
  const endsRef = useRef(new Map<string, SVGGElement>());
  const linksRef = useRef(links);
  const scheduleRef = useRef<() => void>();

  // The edge tabs and the actual row or header chip should read as one pair.
  useLayoutEffect(() => {
    const host = svgRef.current?.parentElement;
    const marked = new Set<HTMLElement>();
    for (const link of traced) {
      for (const end of [link.from, link.to]) {
        if (!("lane" in end)) continue;
        const row = host?.querySelector<HTMLElement>(`.lk-slot:not([data-exit]) [data-lane-card="${CSS.escape(end.lane)}"] ${rowSelector(end)}`);
        if (row) { row.dataset.linkTraced = "true"; marked.add(row); }
      }
    }
    return () => { for (const row of marked) delete row.dataset.linkTraced; };
  }, [traced, version]);

  // Keep paths out of card content even while cards overlap during a reorder.
  // Edge markers remain visible when the path is at rest.
  const [groups, ends] = useMemo(() => {
    const register = (map: Map<string, SVGGElement>, key: string) => (node: SVGGElement | null) => {
      if (node) map.set(key, node); else map.delete(key);
    };
    return [
      links.map((link) => {
        const key = keyFor(link);
        return <g key={key} ref={register(groupsRef.current, key)} className="lk-link lk-link-route" data-kind={link.kind}
          data-traced={traced.includes(link) || undefined} visibility="hidden">
          <path className="lk-link-line" pathLength="1" />
        </g>;
      }),
      links.map((link) => {
        const key = keyFor(link);
        return <g key={key} ref={register(endsRef.current, key)} className="lk-link lk-link-ends" data-kind={link.kind}
          data-traced={traced.includes(link) || undefined} visibility="hidden">
          {[0, 1].map((end) => (
            <g key={end} className="lk-link-end">
              <path className="lk-link-leader" />
              <path className="lk-link-stub" d="M 0 0 h 4" />
              <circle r="2" />
              <path className="lk-link-chevron" d="M -3 2 L 0 -2 L 3 2" />
            </g>
          ))}
        </g>;
      }),
    ];
  }, [links, traced]);

  useLayoutEffect(() => {
    // When the host and the overlay mount in the same commit, the host's ref is
    // attached after this effect runs; the overlay's own parent is the host then.
    const host = hostRef.current ?? svgRef.current?.parentElement ?? null;
    const mask = maskRef.current;
    const white = whiteRef.current;
    const cardMask = cardsRef.current;
    if (!host || !mask || !white || !cardMask) return;

    let frame: number | null = null;
    let quietUntil = 0;
    const motions = new Map<Element, Map<string, number>>();
    const observed = new Set<Element>();

    function schedule() {
      if (frame === null) frame = requestAnimationFrame(measure);
    }

    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(host);

    function measure(now: number) {
      frame = null;
      const origin = host!.getBoundingClientRect();
      const rectFor = (element: Element, viewport = false): LinkRect => {
        const rect = element.getBoundingClientRect();
        // Scroll metrics are in layout pixels; dragging can also scale the lane.
        const scaleY = viewport && element instanceof HTMLElement && element.offsetHeight
          ? rect.height / element.offsetHeight
          : 1;
        const top = rect.top - origin.top + (viewport ? element.clientTop * scaleY : 0);
        return {
          left: rect.left - origin.left, right: rect.right - origin.left, top,
          bottom: viewport ? top + element.clientHeight * scaleY : rect.bottom - origin.top,
        };
      };

      const scrolls = new Map<string, { element: Element; rect?: LinkRect }>();
      const nextObserved = new Set<Element>();
      for (const element of host!.querySelectorAll("[data-lane-scroll]")) {
        scrolls.set(element.getAttribute("data-lane-scroll")!, { element });
        nextObserved.add(element);
        if (!observed.has(element)) resizeObserver.observe(element);
      }
      for (const element of observed) {
        if (!nextObserved.has(element)) resizeObserver.unobserve(element);
      }
      observed.clear();
      for (const element of nextObserved) observed.add(element);

      const cards = Array.from(host!.querySelectorAll("[data-lane-card]"), (element) => {
        const style = getComputedStyle(element);
        return {
          element, lane: element.getAttribute("data-lane-card")!,
          rect: rectFor(element),
          radius: style.borderTopLeftRadius,
          color: style.getPropertyValue("--lk-branch").trim() || "var(--lk-muted)",
        };
      });
      const cardFor = new Map(cards.map((card) => [card.lane, card]));
      const activeLinks = linksRef.current;
      const needsDock = activeLinks.some((link) => "dock" in link.to);
      const dockElement = needsDock ? document.querySelector(".lk-dock") : null;
      const dock = dockElement ? rectFor(dockElement) : null;
      const rows = new Map<string, { element: Element; rect: LinkRect; viewport?: LinkRect } | null>();
      const cardRects = cards.map(card => card.rect);

      function findRow(end: Exclude<LaneLinkEnd, { dock: true }>) {
        const key = JSON.stringify(end);
        if (!rows.has(key)) {
          const scroll = scrolls.get(end.lane);
          const row = cardFor.get(end.lane)?.element.querySelector(rowSelector(end));
          let viewport: LinkRect | undefined;
          if (row && scroll?.element.contains(row)) {
            scroll.rect ??= rectFor(scroll.element, true);
            viewport = scroll.rect;
          }
          rows.set(key, row ? { element: row, rect: rectFor(row), viewport } : null);
        }
        return rows.get(key);
      }

      // Join the port to its marker only across known empty space. A non-final
      // flow chip has siblings to its right, so its outline is the only cue.
      function leaderOffset(row: NonNullable<ReturnType<typeof findRow>>, port: LinkAnchor, left: boolean) {
        if (port.clipped) return 0;
        if (left) {
          const dot = row.element.querySelector(".lk-rail i, :scope > svg");
          return dot ? Math.max(0, rectFor(dot).left - 2 - port.x) : 0;
        }
        if (row.element.matches("[data-flow-step]") && row.element.parentElement?.nextElementSibling) return 0;
        return Math.min(0, row.rect.right + 3 - port.x);
      }

      // Complete layout reads before writing SVG attributes.
      const geometry = activeLinks.map((link) => {
        const group = groupsRef.current.get(keyFor(link));
        const endGroup = endsRef.current.get(keyFor(link));
        if (!group || !endGroup || !("lane" in link.from)) return null;
        const source = cardFor.get(link.from.lane);
        const row = findRow(link.from);
        if (!source || !row) return { group, endGroup };
        // Keep a fading route attached to its rows until it becomes invisible.
        const drawRoute = group.hasAttribute("data-traced")
          || (!!group.children[0].getAttribute("d") && getComputedStyle(group).opacity !== "0");
        if ("dock" in link.to) {
          if (!dock) return { group, endGroup };
          const from = rowAnchor(source.rect.left, row.rect, row.viewport);
          const to = { ...dockPoint(source.rect, dock), clipped: null };
          const path = drawRoute ? dockGutterPath(from, to, source.rect) : "";
          return { group, endGroup, from, to, path, dock: true, color: source.color,
            fromLeader: path ? leaderOffset(row, from, true) : 0 };
        }
        const target = cardFor.get(link.to.lane);
        const targetRow = findRow(link.to);
        if (!target || !targetRow) return { group, endGroup };
        const [fromX, toX] = facingEdges(source.rect, target.rect);
        const from = rowAnchor(fromX, row.rect, row.viewport);
        const to = rowAnchor(toX, targetRow.rect, targetRow.viewport);
        const path = drawRoute ? gutterPath(from, to, cardRects) : "";
        return { group, endGroup, from, to, path, dock: false, color: link.kind === "merge" ? target.color : source.color,
          fromLeader: path ? leaderOffset(row, from, fromX > toX) : 0,
          toLeader: path ? leaderOffset(targetRow, to, fromX < toX) : 0 };
      });

      // Keep the white region wide enough for the dock and transformed cards.
      const left = Math.min(0, dock?.left ?? 0, ...cards.map(({ rect }) => rect.left)) - 8;
      const top = Math.min(0, ...cards.map(({ rect }) => rect.top)) - 8;
      const right = Math.max(origin.width, dock?.right ?? 0, ...cards.map(({ rect }) => rect.right)) + 8;
      const bottom = Math.max(origin.height, dock?.top ?? 0, ...cards.map(({ rect }) => rect.bottom)) + 8;
      for (const element of [mask!, white!]) {
        element.setAttribute("x", String(left));
        element.setAttribute("y", String(top));
        element.setAttribute("width", String(right - left));
        element.setAttribute("height", String(bottom - top));
      }

      for (let index = 0; index < cards.length; index++) {
        const { rect, radius } = cards[index];
        const shape = cardMask!.children[index] ?? cardMask!.appendChild(document.createElementNS(SVG_NS, "rect"));
        const [rx, ry = rx] = radius.split(" ");
        shape.setAttribute("x", String(rect.left));
        shape.setAttribute("y", String(rect.top));
        shape.setAttribute("width", String(rect.right - rect.left));
        shape.setAttribute("height", String(rect.bottom - rect.top));
        shape.setAttribute("rx", rx);
        shape.setAttribute("ry", ry);
      }
      while (cardMask!.children.length > cards.length) cardMask!.lastElementChild?.remove();

      for (const entry of geometry) {
        if (!entry) continue;
        const { group, endGroup, from, to, path, color } = entry;
        if (!from || !to) {
          group.setAttribute("visibility", "hidden");
          endGroup.setAttribute("visibility", "hidden");
          continue;
        }
        group.style.setProperty("--lk-link-color", color);
        endGroup.style.setProperty("--lk-link-color", color);
        group.children[0].setAttribute("d", path);
        drawEnd(endGroup.children[0], from, entry.dock || from.x > to.x ? "left" : "right", entry.fromLeader);
        drawEnd(endGroup.children[1], to, entry.dock ? "top" : from.x > to.x ? "right" : "left", entry.toLeader);
        group.setAttribute("visibility", "visible");
        endGroup.setAttribute("visibility", "visible");
      }

      for (const element of motions.keys()) {
        if (!host!.contains(element)) motions.delete(element);
      }
      if (motions.size || now < quietUntil || host!.querySelector("[data-dragging]")) schedule();
    }

    function onMotion(event: Event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (mask!.ownerSVGElement?.contains(target)) {
        if (event.type === "transitionend" && target.matches(".lk-link-route:not([data-traced])")) schedule();
        return;
      }
      const motion = event as TransitionEvent | AnimationEvent;
      const isTransition = "propertyName" in motion;
      const name = isTransition ? motion.propertyName : motion.animationName;
      const key = `${isTransition ? "transition" : "animation"}:${motion.pseudoElement}:${name}`;
      const counts = motions.get(target);
      if (event.type === "transitionrun" || event.type === "animationstart") {
        const active = counts ?? new Map<string, number>();
        active.set(key, (active.get(key) ?? 0) + 1);
        motions.set(target, active);
      } else if (counts) {
        const count = counts.get(key) ?? 0;
        if (count > 1) counts.set(key, count - 1);
        else counts.delete(key);
        if (!counts.size) motions.delete(target);
      }
      quietUntil = performance.now() + 100;
      schedule();
    }

    const motionEvents = [
      "transitionrun", "transitionend", "transitioncancel",
      "animationstart", "animationend", "animationcancel",
    ];
    const dragObserver = new MutationObserver(schedule);
    dragObserver.observe(host, { subtree: true, attributes: true, attributeFilter: ["data-dragging"] });
    for (const event of motionEvents) host.addEventListener(event, onMotion, true);
    host.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    scheduleRef.current = schedule;
    schedule();

    return () => {
      scheduleRef.current = undefined;
      if (frame !== null) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      dragObserver.disconnect();
      for (const event of motionEvents) host.removeEventListener(event, onMotion, true);
      host.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, [hostRef]);

  useLayoutEffect(() => {
    linksRef.current = links;
    scheduleRef.current?.();
  }, [links, traced, version]);

  return (
    <svg ref={svgRef} className="lk-link-overlay" aria-hidden="true" focusable="false">
      <defs>
        <mask ref={maskRef} id={maskId} maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse">
          <rect ref={whiteRef} fill="white" />
          <g ref={cardsRef} fill="black" />
        </mask>
      </defs>
      <g mask={`url(#${maskId})`}>{groups}</g>
      <g>{ends}</g>
    </svg>
  );
});
