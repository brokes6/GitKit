import { ActionIcon } from "./ActionIcon";
import { Fragment, memo, useCallback } from "react";
import type { CSSProperties } from "react";
import { AlertCircle, Check, ChevronRight, CornerDownRight, Ellipsis, FolderOpen, GitMerge, FilePenLine, GitBranchPlus, GitPullRequest, RefreshCw } from "lucide-react";
import { useBranchColor } from "./laneColors";
import { getLanguage, tf, tx } from "../i18n";
import { dayKey, dayLabel, parseMerge } from "./commitLabel";
import { LaneCapsule } from "./LaneCapsule";
import { BranchName } from "./BranchName";
import type { LaneFlowStep, LaneView } from "./laneLayout";
import type { LaneCommit } from "./stackModel";
import type { LaneHandlers, LaneProps, LaneRequest, LaneWorkingFile, Slot } from "./types";
import { relTime } from "./util";
import "./lane-request.css";

const stageIcons = { none: FolderOpen, loading: RefreshCw, error: AlertCircle };

export function StageMessage({ status, title, detail, action }: {
  status: keyof typeof stageIcons; title: string; detail?: string; action?: { label: string; onClick: () => void };
}) {
  const Icon = stageIcons[status];
  return <div className="lk-message" data-status={status}>
    <div className="lk-state-icon" aria-hidden="true"><Icon size={22} /></div>
    <div className="lk-message-copy" role={status === "error" ? "alert" : undefined}>
      <strong>{title}</strong>
      {detail && <p>{detail}</p>}
    </div>
    {action && <button type="button" className="lk-button lk-button-solid" onClick={action.onClick}>{action.label}</button>}
  </div>;
}

export function EmptyLane({ first, trunk, onCreate }: { first: boolean; trunk: string; onCreate: () => void }) {
  return <div className="lk-empty-lane" data-actionable={first || undefined}>
    {first && <>
      <div className="lk-state-icon" aria-hidden="true"><GitBranchPlus size={20} /></div>
      <p>{tf("从 {0} 开一条新分支", trunk)}<br />{tx("它会出现在最左边")}</p>
      <button type="button" className="lk-button" onClick={onCreate}>{tx("新建分支")}</button>
    </>}
  </div>;
}

export const Lane = memo(function Lane({ model, view, slot, index, focused, current, previewHash, working, changes, request, hasMoreActions, menuOpen, requestDrag, handlers }: LaneProps) {
  const key = slot.key;
  const pick = useCallback((branch: string) => handlers.onPick(key, branch), [handlers, key]);
  const branchColor = useBranchColor();
  const style = { "--lk-branch": branchColor(view.branch.name) } as CSSProperties;
  const isCurrent = current === view.id;
  const upstream = (current === model.trunk ? model.trunkBranch : model.nodes.get(current ?? "")?.branch)?.upstream;

  return <section className="lk-lane" data-lane-id={view.id} aria-label={view.branch.name} style={style}>
    <div className="lk-lane-top" onPointerDown={(e) => handlers.onDragStart(e, slot.key)}
      onContextMenu={(e) => handlers.onContextMenu(e, { kind: "branch", branch: view.id, slotKey: slot.key })}
      title={tx("拖动以调整区域顺序")}>
      <LaneCapsule model={model} branch={view.id} branchName={view.branch.name} role={view.role} index={index}
        laneIndex={handlers.laneIndex} current={current} onPick={pick} />
    </div>
    <div className="lk-deck">
      <article className="lk-card lk-branch-glass" data-lane-card={view.id} data-branch={view.id}
        data-focused={focused || undefined} data-current={isCurrent || undefined} style={style}
        onPointerEnter={() => handlers.onHover(view.id)} onPointerLeave={() => handlers.onHover(null)}>
        <span className="lk-bloom" aria-hidden="true" />
        <CardHeader view={view} slotKey={slot.key} current={current} upstream={upstream} request={request}
          sequential={model.longLived.length >= 2} requestDrag={requestDrag}
          hasMoreActions={hasMoreActions} menuOpen={menuOpen} handlers={handlers} />
        <div className="lk-card-body" data-lane-scroll={view.id}>
          {working.length > 0 &&
            <WorkingArea working={working} changes={changes} onOpen={handlers.onOpenChanges} />}
          {view.rows.length > 0
            ? <CommitList commits={view.rows} incoming={view.incoming} hidden={view.hidden} slot={slot} previewHash={previewHash}
              onPreview={handlers.onPreviewCommit} onOpen={handlers.onOpenCommit} onMenu={handlers.onContextMenu} />
            : <div className="lk-card-empty">{view.branch.isRemote
              ? tx("本次读取的记录中没有这个分支的提交")
              : view.merged
              ? tf("内容和 {0} 一致，没有未合并的提交", model.trunk)
              : view.empty
              ? tf("和 {0} 没有差异，可能已合并或刚创建", model.trunk)
              : tx("还没有自己的提交")}</div>}
          {!view.isTrunk && view.fork && <ForkMarker branch={view.id} fork={view.fork} trunk={model.trunk} longLived={view.longLived} />}
        </div>
        {/* A one-shot surge down the branch line after a pull, commit or new request. */}
        <span className="lk-surge" aria-hidden="true" />
      </article>
    </div>
  </section>;
});

const CardHeader = memo(function CardHeader({ view, slotKey, current, upstream, request, hasMoreActions, menuOpen, sequential, requestDrag, handlers }: {
  view: LaneView; slotKey: Slot["key"]; current?: string; upstream?: string; handlers: LaneHandlers;
  request?: LaneRequest; hasMoreActions: boolean; menuOpen: boolean; sequential: boolean; requestDrag?: LaneProps["requestDrag"];
}) {
  const { id, branch, isTrunk, rows, hidden } = view;
  const isCurrent = current === id;
  const canCheckout = branch.isRemote ? upstream !== branch.name : !isCurrent;
  const lastCommit = rows[0];
  const mergedAt = view.merged ? view.flow.find((s) => s.merge && view.fork && s.into === view.fork.base)?.merge : undefined;
  const checkoutLabel = tf("切换到 {0}", branch.name);
  const createLabel = tf("基于 {0} 新建分支", id);

  return <header className="lk-card-head" onClick={() => handlers.onFocus(slotKey, id)}
    onContextMenu={(e) => handlers.onContextMenu(e, { kind: "branch", branch: id, slotKey })}>
    <div className="lk-card-title">
      <button type="button" className="lk-card-branch" data-drag={requestDrag} aria-label={branch.name}
        title={requestDrag === "ready" ? `${id}\n${tx("拖到其他分支上，创建合并请求")}`
          : requestDrag === "unpushed" ? `${id}\n${tx("推送后可拖到其他分支上创建合并请求")}` : branch.name}
        onPointerDown={requestDrag ? (e) => handlers.onRequestDragStart(e, id) : undefined}>
        <span className="lk-dot" aria-hidden="true" />
        <BranchName name={branch.name} className="lk-card-name" />
      </button>
      <div className="lk-card-actions">
        {canCheckout && <button type="button" className="lk-icon-button" data-action="switch" data-hint={checkoutLabel} aria-label={checkoutLabel}
          onClick={(e) => { e.stopPropagation(); handlers.onCheckout(branch.name, branch.isRemote); }}><ActionIcon action="switch" /></button>}
        {!branch.isRemote && !canCheckout && <button type="button" className="lk-icon-button" data-action="branch" data-hint={createLabel} aria-label={createLabel}
          onClick={(e) => { e.stopPropagation(); handlers.onCreateFrom(slotKey, id); }}>
          <ActionIcon action="branch" />
        </button>}
        {hasMoreActions && <button type="button" className="lk-icon-button lk-branch-more" data-slot-key={slotKey}
          aria-haspopup="menu" aria-expanded={menuOpen} aria-controls={menuOpen ? "lk-lane-menu" : undefined}
          aria-label={tf("{0} 的更多操作", branch.name)} data-hint={tx("更多操作")}
          onClick={(e) => handlers.onContextMenu(e, { kind: "branch", branch: id, slotKey })}>
          <Ellipsis size={16} aria-hidden="true" />
        </button>}
      </div>
    </div>
    {/* One meta line: state tags first, then the quiet count and age. The lane's
        role (current, base, recent…) lives in the capsule above the card. */}
    <div className="lk-card-meta">
      {isCurrent && isTrunk && <span className="lk-tag">{tx("主干")}</span>}
      {view.longLived && !isTrunk && <span className="lk-tag" title={tx("会合入其他分支的长期分支，例如测试、预发环境")}>{tx("长期分支")}</span>}
      {view.merged && <span className="lk-tag lk-tag-ok" title={tf("最新提交已合并到 {0}", view.fork?.base ?? "")}>{tx("已合并")}</span>}
      {branch.isRemote && <span className="lk-tag">{tx("远端分支")}</span>}
      {!branch.isRemote && !branch.upstream && !isTrunk && <span className="lk-tag">{tx("未推送")}</span>}
      {branch.ahead > 0 && <span className="lk-tag lk-tag-ahead" title={tf("有 {0} 个提交还没推送", branch.ahead)}>↑{branch.ahead}</span>}
      {branch.behind > 0 && <span className="lk-tag lk-tag-warn" title={tf("远程有 {0} 个新提交", branch.behind)}>↓{branch.behind}</span>}
      {request && <RequestChip request={request} branch={id} onOpen={handlers.onOpenRequest} />}
      <span className="lk-card-stat">
        {tf("{0} 个提交", rows.length + hidden)}
        {mergedAt
          ? <time dateTime={mergedAt.date}>{tf("{0}合并到 {1}", relTime(mergedAt.date), mergedAt.into)}</time>
          : lastCommit && <time dateTime={lastCommit.date}>{relTime(lastCommit.date)}</time>}
      </span>
    </div>
    {view.flow.length > 0 && <MergeFlow lane={id} steps={view.flow} sequential={sequential} handlers={handlers} />}
  </header>;
});

/** "Merged into test ✓ › pre ✓ › master ○" — where this branch's work has gone. */
function MergeFlow({ lane, steps, sequential, handlers }: {
  lane: string; steps: LaneFlowStep[]; sequential: boolean; handlers: LaneHandlers;
}) {
  const branchColor = useBranchColor();
  return <div className="lk-flow" role="group" aria-label={tx("合入进度")} onClick={(e) => e.stopPropagation()}>
    <span className="lk-flow-label">{tx("合入")}</span>
    {steps.map(({ into, merge }, i) => {
      const state = !merge ? "todo" : merge.stale ? "stale" : "done";
      const title = !merge ? tf("还没合入 {0}", into)
        : merge.stale ? tf("{0} 里是旧版本（{1}），之后的提交还没合入", into, merge.hash.slice(0, 7))
        : tf("已合入 {0} · {1} · {2}", into, merge.hash.slice(0, 7), relTime(merge.date));
      return <span key={into} className="lk-flow-item">
        {i > 0 && (sequential ? <ChevronRight size={11} className="lk-flow-sep" aria-hidden="true" />
          : <span className="lk-flow-sep" aria-hidden="true">·</span>)}
        <button type="button" className="lk-flow-step" data-flow-step={into} data-state={state} title={title} aria-label={title}
          style={{ "--lk-step": branchColor(into) } as CSSProperties}
          onPointerEnter={() => merge && handlers.onHoverCommit(merge.hash)} onPointerLeave={() => handlers.onHoverCommit(null)}
          onClick={() => handlers.onRevealMerge(lane, into, merge?.hash)}>
          <span className="lk-flow-dot" data-link-dot>{state !== "todo" && <Check size={8} strokeWidth={3.5} aria-hidden="true" />}</span>
          <span className="lk-flow-name">{into}</span>
        </button>
      </span>;
    })}
  </div>;
}

function pipelineMark(status: LaneRequest["pipeline"]) {
  switch (status) {
    case "success": return { tone: "ok", label: tx("已通过") };
    case "failed": return { tone: "error", label: tx("失败") };
    case "running": return { tone: "busy", label: tx("运行中") };
    case "pending":
    case "created":
    case "preparing":
    case "waiting_for_resource": return { tone: "busy", label: tx("等待中") };
    case "canceled": return { tone: "muted", label: tx("已取消") };
    case "skipped": return { tone: "muted", label: tx("已跳过") };
    default: return null;
  }
}

function mergeMark(status: LaneRequest["mergeStatus"]) {
  switch (status) {
    case "conflict":
    case "broken_status":
    case "need_rebase": return { tone: "error", label: tx("冲突") };
    case "not_approved":
    case "approvals_syncing": return { tone: "muted", label: tx("等待审批") };
    case "mergeable": return { tone: "ok", label: tx("可以合并") };
    default: return null;
  }
}

function RequestChip({ request, branch, onOpen }: {
  request: LaneRequest; branch: string; onOpen: LaneHandlers["onOpenRequest"];
}) {
  const pipeline = request.provider === "gitlab" ? pipelineMark(request.pipeline) : null;
  const merge = mergeMark(request.mergeStatus);
  const draft = request.draft ? tx("草稿") : null;
  const pipelineLabel = pipeline && tf("流水线：{0}", pipeline.label);
  const label = [draft, request.label, pipelineLabel, merge?.label].filter(Boolean).join(" · ");

  return <button type="button" className="lk-tag lk-request-chip"
    title={`${request.title} → ${request.target}`} aria-label={label}
    onClick={(e) => { e.stopPropagation(); onOpen(branch); }}>
    {draft && <span className="lk-request-muted">{draft}</span>}
    <GitPullRequest size={11} aria-hidden="true" />
    <span>{request.label}</span>
    {pipeline && <span className={`lk-request-pipeline lk-request-${pipeline.tone}`}
      title={pipelineLabel ?? undefined} aria-hidden="true">
      {pipeline.tone === "ok" && <Check size={8} strokeWidth={3} />}
    </span>}
    {merge && <span className={`lk-request-merge lk-request-${merge.tone}`} title={merge.label} aria-hidden="true">
      {merge.tone === "ok" ? <Check size={11} /> : merge.label}
    </span>}
  </button>;
}

const WORKING_LIMIT = 3;

function directoryLabel(path: string, paths: string[]): string {
  const segments = path.split("/");
  const name = segments.pop();
  if (!segments.length) return "";
  const peers = paths.filter(other => other !== path && other.split("/").pop() === name);
  for (let depth = 1; depth < segments.length; depth++) {
    const tail = segments.slice(-depth).join("/");
    if (!peers.some(other => other.endsWith(`/${tail}/${name}`) || other === `${tail}/${name}`)) return `…/${tail}`;
  }
  return segments.join("/");
}
const STATUS_LETTER: Record<LaneWorkingFile["status"], string> = {
  modified: "M", added: "A", deleted: "D", renamed: "R", untracked: "?", conflicted: "!",
};

const WorkingArea = memo(function WorkingArea({ working, changes, onOpen }: {
  working: LaneWorkingFile[]; changes: number; onOpen: LaneHandlers["onOpenChanges"];
}) {
  const more = working.length - WORKING_LIMIT;
  const visible = working.slice(0, WORKING_LIMIT);
  const paths = working.map(file => file.path);

  return <section className="lk-working">
    <div className="lk-working-head">
      <FilePenLine size={14} aria-hidden="true" />
      <span>{tf("{0} 个未提交的改动", changes)}</span>
      <button type="button" className="lk-chip-button" onClick={() => onOpen()}>{tx("查看并提交")}</button>
    </div>
    <ul className="lk-working-files">
      {visible.map((file) => {
        const slash = file.path.lastIndexOf("/");
        const name = file.path.slice(slash + 1);
        const directory = directoryLabel(file.path, paths);
        return <li key={file.path}>
          <button type="button" className="lk-working-file" title={file.path} onClick={() => onOpen(file.path)}>
            <span className="lk-working-status" data-status={file.status}>{STATUS_LETTER[file.status]}</span>
            <span className="lk-working-name">{name}</span>
            {slash >= 0 && <span className="lk-working-directory"><bdi>{directory}</bdi></span>}
            {file.staged && <span className="lk-working-staged" title={tx("已暂存")}>
              <Check size={12} aria-hidden="true" /><span>{tx("已暂存")}</span>
            </span>}
          </button>
        </li>;
      })}
      {more > 0 && <li><button type="button" className="lk-working-file lk-working-more"
        onClick={() => onOpen()}>{tf("还有 {0} 个文件", more)}</button></li>}
    </ul>
  </section>;
});

const CommitList = memo(function CommitList({ commits, incoming, hidden, slot, previewHash, onPreview, onOpen, onMenu }: {
  commits: LaneCommit[]; incoming: number; hidden: number; slot: Slot; previewHash?: string;
  onPreview: LaneHandlers["onPreviewCommit"]; onOpen: LaneHandlers["onOpenCommit"]; onMenu: LaneHandlers["onContextMenu"];
}) {
  const branch = slot.branch;
  const locale = getLanguage() === "en" ? "en-US" : "zh-CN";
  const now = new Date();
  const days = { today: tx("今天"), yesterday: tx("昨天") };
  const clickHint = tx("单击预览提交，双击打开详情");
  return <ol className="lk-commits">
    {commits.map((c, index) => {
      const previous = commits[index - 1];
      // Rows are grouped under one date heading per day instead of repeating the date.
      const newDay = !previous || dayKey(previous.date) !== dayKey(c.date);
      const showAuthor = newDay || previous.author !== c.author || previous.authorEmail !== c.authorEmail;
      const merge = c.parents.length > 1 ? parseMerge(c.message) : null;
      const when = new Date(c.date).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
      return <Fragment key={c.hash}>
      {newDay && <li className="lk-commit-day" aria-hidden="true">
        <span className="lk-rail" /><span>{dayLabel(c.date, now, locale, days)}</span>
      </li>}
      <li data-commit-hash={c.hash} className="lk-commit" title={`${c.short} · ${c.author} · ${when}\n${c.message}\n${clickHint}`}
        data-merge={c.parents.length > 1 || undefined} data-head={index === incoming || undefined}
        role="button" tabIndex={0} aria-haspopup="dialog" aria-expanded={previewHash === c.hash}
        aria-controls={previewHash === c.hash ? "lk-commit-preview" : undefined}
        onClick={(e) => { if (e.detail <= 1) onPreview(slot, c.hash, e.currentTarget, e.detail === 0); }}
        onDoubleClick={() => onOpen(c.hash)}
        onContextMenu={(e) => onMenu(e, { kind: "commit", hash: c.hash, lane: branch })}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          if (!e.repeat) onPreview(slot, c.hash, e.currentTarget, true);
        }}>
        <span className="lk-rail" aria-hidden="true"><i /></span>
        {merge ? <MergeLine source={merge.source} target={merge.target ?? branch} />
          : <span className="lk-commit-msg">{c.message}</span>}
        <span>{index < incoming && <span className="lk-tag lk-tag-warn">{tx("仅远端")}</span>} <code className="lk-commit-hash">{c.short.slice(0, 7)}</code></span>
        {showAuthor ? <span className="lk-avatar" style={{ background: c.color }} title={c.author}>{c.initials}</span> : <span />}
      </li>
      </Fragment>;
    })}
    {hidden > 0 && <li className="lk-commit-more">{tf("还有 {0} 个提交", hidden)}</li>}
  </ol>;
});

/** A merge commit as "source → target", each in its branch colour. */
function MergeLine({ source, target }: { source: string; target: string }) {
  const branchColor = useBranchColor();
  return <span className="lk-commit-msg lk-merge-line" aria-label={tf("合并 {0} 到 {1}", source, target)}>
    <GitMerge size={12} aria-hidden="true" className="lk-merge-icon" />
    <span className="lk-merge-branch lk-merge-source" style={{ "--lk-branch": branchColor(source) } as CSSProperties}>{source}</span>
    <span className="lk-merge-arrow" aria-hidden="true">→</span>
    <span className="lk-merge-branch lk-merge-target" style={{ "--lk-branch": branchColor(target) } as CSSProperties}>{target}</span>
  </span>;
}

const ForkMarker = memo(function ForkMarker({ branch, fork, trunk, longLived }: {
  branch: string; fork: NonNullable<LaneView["fork"]>; trunk: string; longLived: boolean;
}) {
  const { base, hash, behind, explicit } = fork;
  const branchColor = useBranchColor();
  const [before, after] = tx("从 {0} 分出").split("{0}");

  return <div className="lk-fork" data-fork-anchor={branch}>
    <CornerDownRight size={13} aria-hidden="true" />
    <span className="lk-fork-origin" title={tf("从 {0} 分出", base)}>
      {before.trim() && <span>{before.trim()}</span>}
      <b style={base === trunk ? undefined : { "--lk-ink": branchColor(base) } as CSSProperties}><BranchName name={base} /></b>
      {after.trim() && <span>{after.trim()}</span>}
    </span>
    {hash && <code title={hash}>{hash.slice(0, 7)}</code>}
    {/* A long-lived branch is never "behind" its base in a way worth flagging. */}
    {behind !== null && !longLived && (behind > 0
      ? <span className="lk-tag lk-tag-warn" title={tf("{0} 在分叉之后又有 {1} 个新提交", base, behind)}>{tf("落后 {0}", behind)}</span>
      : <span className="lk-tag lk-tag-ok">{tx("最新")}</span>)}
    {explicit && <span className="lk-fork-note" title={tx("创建时记录的基础分支")}>{tx("已记录")}</span>}
  </div>;
});
