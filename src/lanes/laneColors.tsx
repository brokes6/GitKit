import { createContext, useContext, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { branchColor, createBranchColors, type BranchColors } from "../branchColors";
import type { LaneBranch } from "./stackModel";

type ColorFor = (name: string) => string;

const LaneColors = createContext<ColorFor>((name) => branchColor(name));

/** Resolve a branch's lane color. Outside a workspace it falls back to the name hash. */
export function useBranchColor(): ColorFor {
  return useContext(LaneColors);
}

/**
 * One color snapshot per repository. The branches on screen choose first, so
 * the visible lanes get clearly separated hues. Assignments stay put across
 * refreshes, and a branch keeps its color when it moves between lanes.
 */
export function LaneColorsProvider({ path, branches, visible, children }: {
  path: string; branches: LaneBranch[]; visible: string[]; children: ReactNode;
}) {
  const previous = useRef<{ path: string; colors?: BranchColors }>({ path });
  if (previous.current.path !== path) previous.current = { path };
  const visibleKey = visible.join("\n");
  const colors = useMemo(() => {
    const next = createBranchColors(
      branches.map(({ name, upstream, isRemote, current }) => ({ name, remote: upstream, isRemote, current })),
      previous.current.colors, visibleKey ? visibleKey.split("\n") : [],
    );
    previous.current.colors = next;
    return next;
  }, [branches, visibleKey]);
  const colorFor = useMemo<ColorFor>(() => (name) => branchColor(name, colors), [colors]);
  return <LaneColors.Provider value={colorFor}>{children}</LaneColors.Provider>;
}
