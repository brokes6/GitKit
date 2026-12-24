import { useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from "react";
import { ChevronRight, Folder, FolderOpen, GitBranch, RefreshCw } from "lucide-react";
import { useBranchColor } from "./laneColors";
import { remoteLaneId, treeRows } from "./stackModel";
import type { StackModel } from "./stackModel";
import { tf, tx } from "../i18n";
import { useLastValue, usePresence } from "./usePresence";
import { useChoiceHighlight } from "../useChoiceHighlight";

// ─── branch tree ────────────────────────────────────────────────────────────

const BRANCH_PAGE_SIZE = 80;

type BranchRow = { name: string; depth: number };
type FolderRow = { prefix: string; branches: BranchRow[] };
type VisibleRow = (BranchRow & { folderPrefix?: string }) | (FolderRow & { open: boolean });
type RemoteBranch = { id: string; name: string };
type RemoteFolder = { path: string; label: string; count: number; children: RemoteRow[] };
type RemoteRow = RemoteBranch | RemoteFolder;

function BranchFolder({ label, count, open, depth = 0, remote, onToggle, children }: {
  label: string; count: number; open: boolean; depth?: number; remote?: boolean;
  onToggle: () => void; children: () => ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const presence = usePresence(open, panel, 200);
  const shownChildren = useLastValue(open ? children : null);
  const Icon = open ? FolderOpen : Folder;
  return <div>
    <button type="button" className="lk-tree-row lk-tree-folder" aria-expanded={open}
      style={{ "--lk-folder-depth": depth } as CSSProperties} onClick={onToggle}>
      <ChevronRight size={12} className="lk-tree-folder-chevron" aria-hidden="true" />
      <Icon size={14} aria-hidden="true" />
      <span className="lk-tree-name">{label}/</span>
      {remote && <span className="lk-tag">{tx("远端")}</span>}
      <span className="lk-tree-count">{count}</span>
    </button>
    {presence.mounted && <div ref={panel} className="lk-tree-folder-content" {...presence.attrs}>
      <div>{shownChildren?.()}</div>
    </div>}
  </div>;
}

function groupRemoteBranches(branches: RemoteBranch[]): RemoteRow[] {
  const root: RemoteRow[] = [];
  const folders = new Map<string, RemoteFolder>();
  for (const branch of branches) {
    const segments = branch.name.split("/");
    let children = root;
    let path = "";
    for (const label of segments.slice(0, -1)) {
      path += `${label}/`;
      let folder = folders.get(path);
      if (!folder) {
        folder = { path, label, count: 0, children: [] };
        folders.set(path, folder);
        children.push(folder);
      }
      folder.count++;
      children = folder.children;
    }
    children.push(branch);
  }
  return root.flatMap(row => "path" in row && row.path === "origin/" ? row.children : [row]);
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

function SyncedBranchMark({ upstream }: { upstream?: string }) {
  if (!upstream) return null;
  const label = tf("{0} 已同步", upstream);
  return <span className="lk-tree-synced" role="img" aria-label={label} title={label}>
    <RefreshCw size={13} aria-hidden="true" />
  </span>;
}

export function BranchTree({ model, laneIndex, highlight = [], current, onPick, title, trunkInfo, checkout }: {
  model: StackModel; laneIndex: (branch: string) => number; highlight?: string[]; current?: string;
  onPick: (b: string) => void; title: string; trunkInfo?: ReactNode;
  checkout?: { local: (name: string) => void; remote?: (name: string) => void; upstream?: string };
}) {
  const branchColor = useBranchColor();
  const rows = useMemo(() => treeRows(model), [model]);
  const grouped = useMemo(() => groupBranches(rows, model), [rows, model]);
  const [limit, setLimit] = useState(BRANCH_PAGE_SIZE);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string>();
  // A newly picked branch can still be waiting for its lane to mount.
  const selected = picked ?? highlight[0] ?? current;
  const selectedFill = useChoiceHighlight("vertical");
  const [expanded, setExpanded] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const filter = query.trim().toLowerCase();
  const trunkIndex = laneIndex(model.trunk);
  const withRemotes = !!checkout?.remote;
  const { remoteRows, syncedUpstreams } = useMemo(() => {
    const syncedUpstreams = new Map<string, string>();
    const remoteRows: RemoteBranch[] = [];
    if (withRemotes) {
      const syncedRefs = new Set<string>();
      const locals = [model.trunkBranch, ...Array.from(model.nodes.values(), node => node.branch)];
      for (const local of locals) {
        if (!local?.upstream || !local.head || local.ahead || local.behind) continue;
        const id = remoteLaneId(local.upstream);
        const remote = model.remoteBranches.get(id);
        if (remote?.head !== local.head || remote.name.slice(remote.name.indexOf("/") + 1) !== local.name) continue;
        syncedUpstreams.set(local.name, remote.name);
        syncedRefs.add(id);
      }
      for (const [id, branch] of model.remoteBranches) {
        if (!syncedRefs.has(id)) remoteRows.push({ id, name: branch.name });
      }
    }
    return { remoteRows, syncedUpstreams };
  }, [model, withRemotes]);
  const matchesLocal = (name: string) => name.toLowerCase().includes(filter)
    || syncedUpstreams.get(name)?.toLowerCase().includes(filter);
  const showTrunk = !!model.trunkBranch && matchesLocal(model.trunk);
  const remoteFolders = useMemo(() => groupRemoteBranches(remoteRows), [remoteRows]);
  const sharedFolders = useMemo(() => {
    const localPaths = new Set(grouped.flatMap(row => "prefix" in row ? [`origin/${row.prefix}/`] : []));
    const shared = new Map<string, RemoteFolder>();
    for (const row of remoteFolders) {
      if ("path" in row && localPaths.has(row.path)) shared.set(row.label, row);
    }
    return shared;
  }, [grouped, remoteFolders]);
  const remoteMatches = filter
    ? remoteRows.filter(branch => branch.name.toLowerCase().includes(filter))
    : remoteFolders.filter(row => !("path" in row) || sharedFolders.get(row.label) !== row);
  const visible: VisibleRow[] = filter
    ? rows.filter(row => matchesLocal(row.name))
    : grouped.flatMap<VisibleRow>(row => {
      if (!("prefix" in row)) return [row];
      const { prefix, branches } = row;
      const currentUpstream = !!checkout?.upstream?.startsWith(`origin/${prefix}/`);
      const open = expanded.get(prefix) ?? (currentUpstream || branches.some(({ name }) => name === current || highlight.includes(name)));
      return [{ ...row, open }, ...(open ? branches.map(branch => ({ ...branch, folderPrefix: prefix })) : [])];
    });
  const branchActions = (id: string, name: string, switchBranch?: (name: string) => void) => ({
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (event.detail > 1) return;
      if (checkout) setPicked(id); // Viewing a lane does not change the checked-out branch.
      onPick(id);
    },
    onDoubleClick: switchBranch && (() => switchBranch(name)),
    onKeyDown: switchBranch && ((event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "Enter" && event.shiftKey && !event.repeat) {
        event.preventDefault();
        switchBranch(name);
      }
    }),
    "aria-keyshortcuts": switchBranch ? "Shift+Enter" : undefined,
  });
  const renderBranch = ({ name, depth }: BranchRow, prefix = "") => {
    const node = model.nodes.get(name)!;
    const at = laneIndex(name);
    return <button key={name} type="button" className="lk-tree-row" title={name}
        data-empty={node.empty || undefined}
        style={{ "--lk-depth": depth, "--lk-branch": branchColor(name) } as CSSProperties}
        {...branchActions(name, name, current !== name ? checkout?.local : undefined)}>
        {selected === name && selectedFill}
        <span className="lk-tree-indent" aria-hidden="true" />
        <span className="lk-dot" aria-hidden="true" />
        <span className="lk-tree-name">{prefix && <span className="sr-only">{prefix}/</span>}{prefix ? name.slice(prefix.length + 1) : name}</span>
        {current === name && <span className="lk-tag lk-tag-current">{tx("当前")}</span>}
        <SyncedBranchMark upstream={syncedUpstreams.get(name)} />
        <span className="lk-tree-count">{node.commits.length}</span>
        {at >= 0 && <span className="lk-tree-slot" title={tf("显示在第 {0} 个区域", at + 1)}>{at + 1}</span>}
    </button>;
  };
  const renderRemote = ({ id, name }: RemoteBranch, depth: number, prefix: string) => {
    const at = laneIndex(id);
    const isUpstream = name === checkout?.upstream;
    return <button key={id} type="button" className="lk-tree-row lk-tree-remote" title={name}
        style={{ "--lk-depth": depth + 1, "--lk-branch": branchColor(name) } as CSSProperties}
        {...branchActions(id, name, isUpstream ? undefined : checkout?.remote)}>
        {selected === id && selectedFill}
        <span className="lk-tree-indent" aria-hidden="true" />
        <span className="lk-dot" aria-hidden="true" />
        <span className="lk-tree-name">{prefix && <span className="sr-only">{prefix}</span>}{name.slice(prefix.length)}</span>
        <span className="lk-tag">{isUpstream ? tx("当前上游") : tx("远端")}</span>
        {at >= 0 && <span className="lk-tree-slot" title={tf("显示在第 {0} 个区域", at + 1)}>{at + 1}</span>}
    </button>;
  };
  let remaining = Math.max(0, limit - visible.length);
  let hasMore = visible.length > limit;
  const renderRemoteRows = (rows: RemoteRow[], depth = 0, prefix = ""): ReactNode[] => {
    const elements: ReactNode[] = [];
    for (const row of rows) {
      if (remaining === 0) { hasMore = true; break; }
      remaining--;
      if ("name" in row) {
        elements.push(renderRemote(row, depth, prefix));
        continue;
      }
      const key = `remote-folder:${row.path}`;
      const lifted = depth === 0 && row.path.startsWith("origin/");
      const open = expanded.get(key) ?? ((depth === 0 && !lifted) || !!checkout?.upstream?.startsWith(row.path));
      const children = open ? renderRemoteRows(row.children, depth + 1, row.path) : null;
      elements.push(<BranchFolder key={key} label={row.label} count={row.count} open={open} depth={depth} remote={lifted}
        onToggle={() => setExpanded(previous => new Map(previous).set(key, !open))}>{() => children}</BranchFolder>);
    }
    return elements;
  };
  const localContent = visible.slice(0, limit).map((row, index) => {
    if (!("prefix" in row)) return row.folderPrefix ? null : renderBranch(row);
    const { prefix, branches, open } = row;
    const remote = sharedFolders.get(prefix);
    const remoteChildren = open && remote ? renderRemoteRows(remote.children, 1, remote.path) : null;
    return <BranchFolder key={`folder:${prefix}`} label={prefix} count={branches.length + (remote?.count ?? 0)} open={open}
      onToggle={() => setExpanded(previous => new Map(previous).set(prefix, !open))}>
      {() => <>
        {branches.slice(0, limit - index - 1).map(branch => renderBranch(branch, prefix))}
        {remoteChildren}
      </>}
    </BranchFolder>;
  });
  const remoteContent = renderRemoteRows(remoteMatches);
  const branchCount = rows.length + remoteRows.length + Number(!!model.trunkBranch);
  return <div className="lk-tree" role="group" aria-label={title}>
    <div className="lk-tree-title">{title}</div>
    {(remoteRows.length > 0 || rows.length > BRANCH_PAGE_SIZE) && <input className="lk-input" type="search" value={query}
      aria-label={tx("搜索分支")} placeholder={tf("搜索 {0} 条分支", branchCount)}
      onChange={e => { setQuery(e.target.value); setLimit(BRANCH_PAGE_SIZE); }} />}
    {showTrunk && <button type="button" className="lk-tree-row lk-tree-trunk" title={model.trunk}
        {...branchActions(model.trunk, model.trunk, current !== model.trunk ? checkout?.local : undefined)}>
        {selected === model.trunk && selectedFill}
        <GitBranch size={13} aria-hidden="true" /><span className="lk-tree-name">{model.trunk}</span>
        {current === model.trunk && <span className="lk-tag lk-tag-current">{tx("当前")}</span>}
        <SyncedBranchMark upstream={syncedUpstreams.get(model.trunk)} />
        {trunkInfo}<em>{tx("主干")}</em>
        {trunkIndex >= 0 && <span className="lk-tree-slot" title={tf("显示在第 {0} 个区域", trunkIndex + 1)}>{trunkIndex + 1}</span>}
    </button>}
    <div className="lk-tree-scroll">
      {localContent}
      {remoteContent}
      {hasMore && <button type="button" className="lk-menu-row"
        onClick={() => setLimit(n => n + BRANCH_PAGE_SIZE)}>{tx("显示更多分支")}</button>}
      {!visible.length && !remoteMatches.length && (!showTrunk || !filter) &&
        <div className="lk-tree-none">{filter ? tx("没有匹配的分支") : tx("还没有其他本地分支")}</div>}
    </div>
  </div>;
}
