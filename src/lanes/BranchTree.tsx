import { useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { ChevronRight, Folder, FolderOpen, GitBranch } from "lucide-react";
import { useBranchColor } from "./laneColors";
import { treeRows } from "./stackModel";
import type { StackModel } from "./stackModel";
import { tf, tx } from "../i18n";
import { usePresence } from "./usePresence";

// ─── branch tree ────────────────────────────────────────────────────────────

const BRANCH_PAGE_SIZE = 80;

type BranchRow = { name: string; depth: number };
type FolderRow = { prefix: string; branches: BranchRow[] };
type VisibleRow = (BranchRow & { folderPrefix?: string }) | (FolderRow & { open: boolean });

function BranchFolder({ row, onToggle, children }: {
  row: FolderRow & { open: boolean }; onToggle: () => void; children: () => ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const presence = usePresence(row.open, panel, 200);
  const Icon = row.open ? FolderOpen : Folder;
  return <div>
    <button type="button" className="lk-tree-row lk-tree-folder" aria-expanded={row.open} onClick={onToggle}>
      <ChevronRight size={12} className="lk-tree-folder-chevron" aria-hidden="true" />
      <Icon size={14} aria-hidden="true" />
      <span className="lk-tree-name">{row.prefix}/</span>
      <span className="lk-tree-count">{row.branches.length}</span>
    </button>
    {presence.mounted && <div ref={panel} className="lk-tree-folder-content" {...presence.attrs}>
      <div>{children()}</div>
    </div>}
  </div>;
}

function groupBranches(rows: BranchRow[], model: StackModel) {
  const grouped: (BranchRow | FolderRow)[] = [];
  const folders = new Map<string, FolderRow>();
  const placement = new Map<string, { prefix: string; depth: number }>();
  for (const { name } of rows) {
    const slash = name.indexOf("/");
    const prefix = slash < 0 ? "" : name.slice(0, slash);
    const parent = placement.get(model.nodes.get(name)!.parent);
    const depth = parent?.prefix === prefix ? parent.depth + 1 : prefix ? 2 : 1;
    placement.set(name, { prefix, depth });
    const branch = { name, depth };
    if (!prefix) {
      grouped.push(branch);
      continue;
    }
    let folder = folders.get(prefix);
    if (!folder) {
      folder = { prefix, branches: [] };
      folders.set(prefix, folder);
      grouped.push(folder);
    }
    folder.branches.push(branch);
  }
  return grouped;
}

export function BranchTree({ model, laneIndex, highlight = [], current, onPick, title, trunkInfo }: {
  model: StackModel; laneIndex: (branch: string) => number; highlight?: string[]; current?: string;
  onPick: (b: string) => void; title: string; trunkInfo?: ReactNode;
}) {
  const branchColor = useBranchColor();
  const rows = useMemo(() => treeRows(model), [model]);
  const grouped = useMemo(() => groupBranches(rows, model), [rows, model]);
  const [limit, setLimit] = useState(BRANCH_PAGE_SIZE);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const filter = query.trim().toLowerCase();
  const trunkIndex = laneIndex(model.trunk);
  const showTrunk = !!model.trunkBranch && model.trunk.toLowerCase().includes(filter);
  const visible: VisibleRow[] = filter
    ? rows.filter(row => row.name.toLowerCase().includes(filter))
    : grouped.flatMap<VisibleRow>(row => {
      if (!("prefix" in row)) return [row];
      const { prefix, branches } = row;
      const open = expanded.get(prefix) ?? branches.some(({ name }) => name === current || highlight.includes(name));
      return [{ ...row, open }, ...(open ? branches.map(branch => ({ ...branch, folderPrefix: prefix })) : [])];
    });
  const renderBranch = ({ name, depth }: BranchRow, prefix = "") => {
    const node = model.nodes.get(name)!;
    const at = laneIndex(name);
    return <button key={name} type="button" className="lk-tree-row" title={name}
      data-active={highlight.includes(name) || undefined} data-empty={node.empty || undefined}
      style={{ "--lk-depth": depth, "--lk-branch": branchColor(name) } as CSSProperties} onClick={() => onPick(name)}>
      <span className="lk-tree-indent" aria-hidden="true" />
      <span className="lk-dot" aria-hidden="true" />
      <span className="lk-tree-name">{prefix && <span className="sr-only">{prefix}/</span>}{prefix ? name.slice(prefix.length + 1) : name}</span>
      {current === name && <span className="lk-tag lk-tag-current">{tx("当前")}</span>}
      <span className="lk-tree-count">{node.commits.length}</span>
      {at >= 0 && <span className="lk-tree-slot" title={tf("显示在第 {0} 个区域", at + 1)}>{at + 1}</span>}
    </button>;
  };
  return <div className="lk-tree" role="group" aria-label={title}>
    <div className="lk-tree-title">{title}</div>
    {rows.length > BRANCH_PAGE_SIZE && <input className="lk-input" type="search" value={query}
      aria-label={tx("搜索分支")} placeholder={tf("搜索 {0} 条分支", rows.length + Number(!!model.trunkBranch))}
      onChange={e => { setQuery(e.target.value); setLimit(BRANCH_PAGE_SIZE); }} />}
    {showTrunk && <button type="button" className="lk-tree-row lk-tree-trunk" title={model.trunk}
      data-active={highlight.includes(model.trunk) || undefined} onClick={() => onPick(model.trunk)}>
      <GitBranch size={13} aria-hidden="true" /><span className="lk-tree-name">{model.trunk}</span>
      {current === model.trunk && <span className="lk-tag lk-tag-current">{tx("当前")}</span>}
      {trunkInfo}<em>{tx("主干")}</em>
      {trunkIndex >= 0 && <span className="lk-tree-slot" title={tf("显示在第 {0} 个区域", trunkIndex + 1)}>{trunkIndex + 1}</span>}
    </button>}
    <div className="lk-tree-scroll">
      {visible.slice(0, limit).map((row, index) => {
        if (!("prefix" in row)) return row.folderPrefix ? null : renderBranch(row);
        const { prefix, branches, open } = row;
        return <BranchFolder key={`folder:${prefix}`} row={row}
          onToggle={() => setExpanded(previous => new Map(previous).set(prefix, !open))}>
          {() => branches.slice(0, limit - index - 1).map(branch => renderBranch(branch, prefix))}
        </BranchFolder>;
      })}
      {visible.length > limit && <button type="button" className="lk-menu-row"
        onClick={() => setLimit(n => n + BRANCH_PAGE_SIZE)}>{tx("显示更多分支")}</button>}
      {!visible.length && (!showTrunk || !filter) &&
        <div className="lk-tree-none">{filter ? tx("没有匹配的分支") : tx("还没有其他本地分支")}</div>}
    </div>
  </div>;
}
