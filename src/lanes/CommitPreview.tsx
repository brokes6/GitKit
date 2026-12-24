import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ArrowDown, ArrowRight, ArrowUp, GitBranch, X } from "lucide-react";
import { useBranchColor } from "./laneColors";
import { getCurrentLanguage, tf, tx } from "../i18n";
import type { LaneLink, LaneView } from "./laneLayout";
import type { LaneCommit } from "./stackModel";
import type { LaneRequest } from "./types";
import { useDismiss } from "./useDismiss";
import { useDialogPresence } from "../DialogPresence";
import { previewColumn, previewPosition } from "./previewPlacement";
import "./commit-preview.css";

export function CommitPreview({ anchor, keyboard, view, commit, relations, request, onClose, onOpenCommit, onNavigate }: {
  anchor: HTMLElement; keyboard: boolean; view: LaneView; commit: LaneCommit; relations: LaneLink[]; request?: LaneRequest;
  onClose: () => void; onOpenCommit: (hash: string) => void;
  onNavigate: (hash: string, row: HTMLElement) => void;
}) {
  const branchColor = useBranchColor();
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useMemo(() => ({ current: anchor }), [anchor]);
  const [place, setPlace] = useState({ left: 0, top: 0, maxHeight: 0, side: "" });
  const { closing } = useDialogPresence();
  useDismiss(!closing, ref, onClose, ".lk-commit", trigger);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || !anchor.isConnected) return;
    const row = anchor.getBoundingClientRect();
    const lane = anchor.closest(".lk-card")!.getBoundingClientRect();
    const column = previewColumn(lane, window.innerWidth);
    panel.style.width = column.width + "px";
    const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight;
    setPlace(last => ({ left: column.left, ...previewPosition(row, lane, height, column.side,
      last.side === column.side ? last.top : undefined) }));
  }, [anchor, view, commit, relations, request]);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel || closing) return;
    panel.scrollTop = 0;
    if (keyboard) panel.focus({ preventScroll: true });
    const step = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const up = event.key === "ArrowUp";
      // Let a long message scroll until its edge, then continue to the next commit.
      if (event.target !== anchor && (up ? panel.scrollTop > 1
        : panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1)) return;
      event.preventDefault();
      const direction = up ? "previousElementSibling" : "nextElementSibling";
      let next = anchor[direction];
      while (next && !next.hasAttribute("data-commit-hash")) next = next[direction];
      if (!(next instanceof HTMLElement)) return;
      next.scrollIntoView({ block: "nearest", behavior: "instant" });
      onNavigate(next.dataset.commitHash!, next);
    };
    const list = anchor.closest("[data-lane-scroll]");
    // A keyboard step can scroll its new anchor into view before the scroll event arrives.
    const top = list?.scrollTop;
    const scrolled = () => { if (list?.scrollTop !== top) onClose(); };
    anchor.addEventListener("keydown", step);
    panel.addEventListener("keydown", step);
    list?.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("resize", onClose);
    return () => {
      anchor.removeEventListener("keydown", step);
      panel.removeEventListener("keydown", step);
      list?.removeEventListener("scroll", scrolled);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, keyboard, onClose, closing, onNavigate]);

  const { branch, fork } = view;
  const related = new Map<string, Set<string>>();
  for (const { kind, from, to } of relations) {
    if (!("lane" in from) || !("lane" in to)) continue;
    const incoming = from.lane === view.id;
    if (!incoming && to.lane !== view.id) continue;
    const peer = incoming ? to.lane : from.lane;
    if (kind === "fork" && incoming && peer === fork?.base) continue;
    const label = kind === "merge"
      ? (incoming ? tx("合入来源") : tx("合入目标"))
      : (incoming ? tx("分叉起点") : tx("分出分支"));
    if (!related.has(label)) related.set(label, new Set());
    related.get(label)!.add(peer);
  }
  const date = new Date(commit.date);
  const locale = getCurrentLanguage() === "en" ? "en-US" : "zh-CN";
  const dateLabel = date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const style = { left: place.left, top: place.top, maxHeight: place.maxHeight, "--lk-branch": branchColor(branch.name) } as CSSProperties;

  return <div id="lk-commit-preview" ref={ref} className="lk-popover lk-commit-preview"
    role="dialog" aria-labelledby="lk-commit-preview-title" tabIndex={-1}
    data-state={closing ? "closing" : place.maxHeight ? "open" : "entering"}
    data-side={place.side} data-keyboard={keyboard || undefined} style={style}>
    <div className="lk-preview-content" key={commit.hash}>
      <header className="lk-preview-header">
        <h2 id="lk-commit-preview-title">{commit.message || commit.short}</h2>
        <button type="button" className="lk-preview-close" aria-label={tx("关闭")}
          onClick={() => { onClose(); anchor.focus({ preventScroll: true }); }}><X size={14} aria-hidden="true" /></button>
      </header>
      <div className="lk-preview-author">
        <span className="lk-avatar" style={{ background: commit.color }} aria-hidden="true">{commit.initials}</span>
        <span title={commit.author}>{commit.author}</span>
        <time dateTime={commit.date}>{dateLabel}</time>
        <code title={commit.hash}>{commit.short}</code>
      </div>
      <dl className="lk-preview-facts">
        <dt>{tx("分支")}</dt>
        <dd className="lk-preview-branch">
          <div className="lk-preview-branch-name"><GitBranch size={13} aria-hidden="true" /><strong>{branch.name}</strong></div>
          <div className="lk-preview-tags">
            {branch.current && <span className="lk-tag lk-tag-current">{tx("当前")}</span>}
            {view.isTrunk && <span className="lk-tag">{tx("主干")}</span>}
            {view.longLived && !view.isTrunk && <span className="lk-tag">{tx("长期分支")}</span>}
            {view.merged && <span className="lk-tag lk-tag-ok">{tx("已合并")}</span>}
            <span title={tx("列表中的提交")}>{tf("{0} 个提交", view.rows.length + view.hidden)}</span>
          </div>
        </dd>
        {Array.from(related, ([label, peers]) =>
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd className="lk-preview-route">
              {Array.from(peers, peer => <span key={peer} className="lk-preview-peer"
                style={{ "--lk-stop": branchColor(peer) } as CSSProperties}><bdi>{peer}</bdi></span>)}
            </dd>
          </Fragment>)}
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
    </div>
    <button type="button" className="lk-preview-details" onClick={() => onOpenCommit(commit.hash)}>
      {tx("查看提交详情")}<ArrowRight size={13} aria-hidden="true" />
    </button>
  </div>;
}
