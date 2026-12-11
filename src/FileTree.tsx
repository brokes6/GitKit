import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, Folder, FolderOpen, FoldVertical, UnfoldVertical } from "lucide-react";
import { buildFileTree, visibleFileTreeRows } from "./fileTreeRows";
import { tx } from "./i18n";

export type FileTreeButtonProps = ComponentPropsWithRef<"button">;

export function FileTree<T extends { path: string }>({ files, selectedPath, onSelect, label, children, renderFile }: {
  files: T[];
  selectedPath?: string;
  onSelect: (file: T | null) => void;
  label: string;
  children?: ReactNode;
  renderFile: (file: T, name: string, button: FileTreeButtonProps) => ReactNode;
}) {
  const { rows, folderPaths } = useMemo(() => buildFileTree(files), [files]);
  const [collapsed, setCollapsed] = useState(() => new Set<string>());
  const visible = useMemo(() => visibleFileTreeRows(rows, collapsed), [rows, collapsed]);
  const collapsedCount = folderPaths.reduce((count, path) => count + Number(collapsed.has(path)), 0);
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const tabStop = visible.find(({ entry }) => entry.path === (focusPath ?? selectedPath)) ?? visible[0];

  // The diff reader can select a file inside a closed folder.
  useLayoutEffect(() => {
    if (!selectedPath) return;
    setCollapsed(current => {
      const next = new Set([...current].filter(path => !selectedPath.startsWith(path)));
      return next.size === current.size ? current : next;
    });
    const frame = requestAnimationFrame(() => selectedButton.current?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [selectedPath]);

  function toggleFolder(path: string) {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const { entry, parent } = visible[index];
    const folder = "children" in entry;
    let target = index;
    switch (event.key) {
      case "ArrowDown": target = Math.min(index + 1, visible.length - 1); break;
      case "ArrowUp": target = Math.max(index - 1, 0); break;
      case "Home": target = 0; break;
      case "End": target = visible.length - 1; break;
      case "ArrowRight":
        if (folder && collapsed.has(entry.path)) toggleFolder(entry.path);
        else if (folder) target = index + 1;
        break;
      case "ArrowLeft":
        if (folder && !collapsed.has(entry.path)) toggleFolder(entry.path);
        else if (parent) target = visible.findIndex(row => row.entry.path === parent);
        break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (target !== index) tree.current?.querySelectorAll<HTMLButtonElement>('[role="treeitem"]')[target]?.focus();
  }

  return <>
    <div className="lk-file-tree-heading">
      {children ?? <span>{label}</span>}
      {folderPaths.length > 0 && <>
        <button type="button" title={tx("展开所有目录")} aria-label={tx("展开所有目录")}
          disabled={!collapsedCount} onClick={() => setCollapsed(new Set())}><UnfoldVertical size={13} /></button>
        <button type="button" title={tx("收起所有目录")} aria-label={tx("收起所有目录")}
          disabled={collapsedCount === folderPaths.length} onClick={() => setCollapsed(new Set(folderPaths))}><FoldVertical size={13} /></button>
      </>}
    </div>
    {visible.length > 0 && <div ref={tree} className="lk-file-tree" role="tree" aria-label={label}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusPath(null); }}>
      {visible.map((row, index) => {
        const { entry, name, level } = row;
        const folder = "children" in entry;
        const open = folder && !collapsed.has(entry.path);
        const selected = !folder && selectedPath === entry.path;
        const Icon = open ? FolderOpen : Folder;
        const button: FileTreeButtonProps = {
          type: "button", role: "treeitem", title: entry.path, ref: selected ? selectedButton : undefined,
          "aria-level": level, "aria-posinset": row.position, "aria-setsize": row.siblings,
          "aria-expanded": folder ? open : undefined, "aria-selected": folder ? undefined : selected,
          className: "lk-file-tree-row", style: { paddingInlineStart: `min(${4 + (level - 1) * 12}px, 30%)` },
          tabIndex: row === tabStop ? 0 : -1, onFocus: () => setFocusPath(entry.path),
          onKeyDown: event => navigate(event, index),
          onClick: () => folder ? toggleFolder(entry.path) : onSelect(selected ? null : entry),
        };
        if (!folder) return <Fragment key={entry.path}>{renderFile(entry, name, button)}</Fragment>;
        return <button key={entry.path} {...button}>
          <ChevronRight size={11} className="lk-file-tree-chevron" aria-hidden="true" /><Icon size={14} aria-hidden="true" />
          <span className="lk-file-tree-name">{name}</span><span className="lk-tree-count">{entry.count}</span>
        </button>;
      })}
    </div>}
  </>;
}
