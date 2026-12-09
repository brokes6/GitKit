import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ArrowDown, ArrowRight, ArrowUp, GitBranch, X } from "lucide-react";
import { useBranchColor } from "./laneColors";
import { getCurrentLanguage, tf, tx } from "../i18n";
import type { LaneView } from "./laneLayout";
import type { LaneCommit } from "./stackModel";
import type { LaneRequest } from "./types";
import { useDismiss } from "./useDismiss";
import "./commit-preview.css";

const MARGIN = 10;
const GAP = 6;

export function CommitPreview({ anchor, keyboard, view, commit, request, onClose, onOpenCommit }: {
  anchor: HTMLElement; keyboard: boolean; view: LaneView; commit: LaneCommit; request?: LaneRequest;
  onClose: () => void; onOpenCommit: (hash: string) => void;
}) {
  const branchColor = useBranchColor();
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useMemo(() => ({ current: anchor }), [anchor]);
  const [place, setPlace] = useState({ left: 0, top: 0, maxHeight: 0, above: false });
  useDismiss(true, ref, onClose, ".lk-commit[aria-expanded='true']", trigger);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || !anchor.isConnected) return;
    const row = anchor.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight;
    const rightEdge = window.innerWidth - MARGIN;
    const bottomEdge = window.innerHeight - MARGIN;
    const left = Math.max(MARGIN, Math.min(row.left, rightEdge - width));
    const below = bottomEdge - row.bottom - GAP;
    const over = row.top - GAP - MARGIN;
    const side = row.right + GAP + width <= rightEdge ? row.right + GAP : row.left - GAP - width;
    if (height > Math.max(below, over) && side >= MARGIN) {
      setPlace({ left: side, top: Math.max(MARGIN, Math.min(row.top, bottomEdge - height)),
        maxHeight: bottomEdge - MARGIN, above: false });
      return;
    }
    const above = height > below && over > below;
    const maxHeight = Math.max(0, above ? over : below);
    const top = above ? row.top - GAP - Math.min(height, maxHeight) : row.bottom + GAP;
    setPlace({ left, top, maxHeight, above });
  }, [anchor, view, commit, request]);

  useLayoutEffect(() => {
    if (keyboard) ref.current?.focus({ preventScroll: true });
    const list = anchor.closest("[data-lane-scroll]");
    list?.addEventListener("scroll", onClose, { passive: true });
    window.addEventListener("resize", onClose);
    return () => {
      list?.removeEventListener("scroll", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, keyboard, onClose]);

  const { branch, fork } = view;
  const date = new Date(commit.date);
  const locale = getCurrentLanguage() === "en" ? "en-US" : "zh-CN";
  const dateLabel = date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const style = { left: place.left, top: place.top, maxHeight: place.maxHeight, "--lk-branch": branchColor(branch.name) } as CSSProperties;

  return <div id="lk-commit-preview" ref={ref} className="lk-popover lk-commit-preview"
    role="dialog" aria-labelledby="lk-commit-preview-branch" tabIndex={-1}
    data-above={place.above || undefined} data-keyboard={keyboard || undefined} style={style}>
    <header className="lk-preview-header">
      <span className="lk-preview-branch-icon"><GitBranch size={17} aria-hidden="true" /></span>
      <div className="lk-preview-branch">
        <strong id="lk-commit-preview-branch" title={branch.name}>{branch.name}</strong>
        <div className="lk-preview-tags">
          {branch.current && <span className="lk-tag lk-tag-current">{tx("当前")}</span>}
          {view.isTrunk && <span className="lk-tag">{tx("主干")}</span>}
          {view.longLived && !view.isTrunk && <span className="lk-tag">{tx("长期分支")}</span>}
          {view.merged && <span className="lk-tag lk-tag-ok">{tx("已合并")}</span>}
          <span title={tx("列表中的提交")}>{tf("{0} 个提交", view.rows.length + view.hidden)}</span>
        </div>
      </div>
      <button type="button" className="lk-preview-close" aria-label={tx("关闭")}
        onClick={() => { onClose(); anchor.focus({ preventScroll: true }); }}><X size={14} aria-hidden="true" /></button>
    </header>
    <dl className="lk-preview-facts">
      <dt>{tx("上游")}</dt>
      <dd>
        <span title={branch.upstream} data-muted={!branch.upstream || undefined}>{branch.upstream ?? tx("未设置上游")}</span>
        {branch.ahead > 0 && <span className="lk-preview-sync" title={tf("领先 {0} 个提交", branch.ahead)}>
          <ArrowUp size={12} aria-hidden="true" />{branch.ahead}
        </span>}
        {branch.behind > 0 && <span className="lk-preview-sync" data-behind title={tf("落后 {0} 个提交", branch.behind)}>
          <ArrowDown size={12} aria-hidden="true" />{branch.behind}
        </span>}
      </dd>
      {fork && <><dt>{tx("基于分支")}</dt><dd><span title={fork.base}>{fork.base}</span></dd></>}
      {branch.head && branch.head !== commit.hash && <>
        <dt>{tx("分支顶端")}</dt><dd><code title={branch.head}>{branch.head.slice(0, 7)}</code></dd>
      </>}
      {request && <>
        <dt>{tx(request.provider === "gitlab" ? "合并请求" : "拉取请求")}</dt>
        <dd><span title={request.title}>{request.label} → {request.target}</span></dd>
      </>}
    </dl>
    <div className="lk-preview-commit">
      <div className="lk-preview-commit-label"><span>{tx("提交")}</span><code title={commit.hash}>{commit.short}</code></div>
      <p title={commit.message}>{commit.message}</p>
      <div className="lk-preview-author">
        <span className="lk-avatar" style={{ background: commit.color }} aria-hidden="true">{commit.initials}</span>
        <span title={commit.author}>{commit.author}</span>
        <time dateTime={commit.date}>{dateLabel}</time>
      </div>
    </div>
    <button type="button" className="lk-preview-details" onClick={() => onOpenCommit(commit.hash)}>
      {tx("查看提交详情")}<ArrowRight size={13} aria-hidden="true" />
    </button>
  </div>;
}
