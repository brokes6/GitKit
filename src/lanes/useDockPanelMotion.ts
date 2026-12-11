import { useLayoutEffect, useRef, type RefObject } from "react";

type DockPanel = "project" | "tree" | "more" | "create";

export function useDockPanelMotion(dockRef: RefObject<HTMLElement>, active: DockPanel | null,
  menuTrigger: RefObject<HTMLElement>, createTrigger: RefObject<HTMLButtonElement>) {
  const lastTrigger = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    const page = active && dock.querySelector<HTMLElement>(`[data-dock-page="${active}"]:not([data-state="closing"])`);
    if (page) lastTrigger.current = active === "create" ? createTrigger.current : menuTrigger.current;
    const button = lastTrigger.current;
    if (!button || !dock.contains(button)) {
      dock.removeAttribute("data-panel-open");
      return;
    }

    const measure = (expanded: boolean) => {
      const trigger = button.getBoundingClientRect();
      const buttonLeft = trigger.left - dock.getBoundingClientRect().left - dock.clientLeft;
      const width = expanded && page ? page.offsetWidth : trigger.width;
      const height = expanded && page ? page.offsetHeight : 8;
      const centered = buttonLeft + (trigger.width - width) / 2;
      const left = Math.max(0, Math.min(centered, dock.clientWidth - width));
      dock.style.setProperty("--lk-control-x", `${buttonLeft}px`);
      dock.style.setProperty("--lk-control-width", `${trigger.width}px`);
      dock.style.setProperty("--lk-control-height", `${trigger.height}px`);
      dock.style.setProperty("--lk-control-radius", getComputedStyle(button).borderRadius);
      dock.style.setProperty("--lk-panel-x", `${left}px`);
      dock.style.setProperty("--lk-panel-width", `${width}px`);
      dock.style.setProperty("--lk-panel-height", `${height}px`);
    };

    // A fully hidden panel starts at its new button. An interrupted one keeps travelling.
    if (page && !dock.hasAttribute("data-panel-open") && getComputedStyle(dock, "::before").opacity === "0") {
      dock.setAttribute("data-panel-snap", "");
      measure(false);
      getComputedStyle(dock, "::before").width;
      dock.removeAttribute("data-panel-snap");
    }
    dock.toggleAttribute("data-panel-open", !!page);
    measure(!!page);
    if (!page) return;

    // A project badge, a filtered branch tree or a neighbouring segment can change the target.
    const observer = new ResizeObserver(() => measure(true));
    observer.observe(page);
    observer.observe(dock);
    for (const segment of dock.children) observer.observe(segment);
    return () => observer.disconnect();
  }, [active, dockRef, menuTrigger, createTrigger]);
}
