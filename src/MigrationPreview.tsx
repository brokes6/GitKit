import { useEffect, useRef, useState } from "react";
import { invoke } from "./git";
import { tf, tx } from "./i18n";
import { readGlabInstances, saveGlabInstances } from "./branchRequest";
import { loadGithubAccounts } from "./githubCli";
import { connectionMessage, instanceName, readProfile, saveProfile, type AccountCheck, type InstanceProfile } from "./instanceConnection";
import { backups, groupWorktrees, inBatches, type MigrationRow as Row, movedInstances, restoredInstances, saveBackups, sourceChoices, type Backup, type MigrationItem, type MigrationPlan, type MigrationSources } from "./migration";

export type Migration = { source: string; target: string; profile?: InstanceProfile; undo?: Backup; repositoriesOnly?: boolean };

interface MigrationProps {
  paths: string[]; onClose: () => void; onBusy: (busy: boolean) => void; onChanged: () => void;
}

// A user can link the new instance before asking GitKit to move any remotes.
// Discover the old server from the checked-out projects without contacting it.
export function RepositoryUpdate({ targets, ...props }: MigrationProps & { targets: string[] }) {
  const paths = useRef(props.paths);
  const [target, setTarget] = useState(targets.length === 1 ? targets[0] : "");
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState(false);
  const [scans, setScans] = useState<MigrationSources[] | null>(null);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const found: MigrationSources[] = [];
    void inBatches(paths.current, async path => {
      if (cancelled) return;
      try { found.push(await invoke<MigrationSources>("migration_sources", { path })); }
      catch { /* Report unreadable paths below and show individual errors in preview. */ }
      if (!cancelled) setProgress(n => n + 1);
    }).then(() => { if (!cancelled) setScans(found); });
    return () => { cancelled = true; };
  }, []);
  const choices = scans && target ? sourceChoices(scans, target, loadGithubAccounts().map(a => new URL(a.url).hostname)) : [];
  const selected = source || (choices.length === 1 ? choices[0].source : "");
  if (preview) return <MigrationPreview {...props} paths={paths.current}
    migration={{ source: selected, target, repositoriesOnly: true }} onBack={() => setPreview(false)} />;
  return <form className="flex flex-col gap-4" onSubmit={event => {
    event.preventDefault();
    if (selected && target) setPreview(true);
  }}>
    <p className="gk-settings-description">{tx("从已打开的项目中选择旧地址。只更新仓库远端，保留当前实例和账号。")}</p>
    <label className="gk-settings-field">{tx("目标 GitLab 实例")}
      <select className="gk-settings-input" value={target} disabled={targets.length === 1} required
        onChange={event => { setTarget(event.target.value); setSource(""); }}>
        {!target && <option value="">{tx("请选择实例")}</option>}
        {targets.map(url => <option key={url} value={url}>{instanceName("GitLab", url)}</option>)}
      </select>
    </label>
    {!scans ? <p className="gk-settings-description" role="status">{tf("正在扫描仓库 {0} / {1}", progress, paths.current.length)}</p>
      : target && (choices.length ? <label className="gk-settings-field">{tx("仓库原地址")}
        <select className="gk-settings-input" value={selected} required onChange={event => setSource(event.target.value)}>
          {!selected && <option value="">{tx("请选择原地址")}</option>}
          {choices.map(({ source, count }) => <option key={source} value={source}>{source} · {tf("{0} 个仓库", count)}</option>)}
        </select>
      </label> : <p role="status" className="gk-settings-description">{tx("没有找到可迁移到此实例的其他远端。")}</p>)}
    {scans && scans.length < paths.current.length && <p className="gk-settings-error">{tf("{0} 个项目读取失败，统计尚不完整", paths.current.length - scans.length)}</p>}
    <div className="gk-settings-form-footer">
      <button type="button" className="gk-settings-quiet" onClick={props.onClose}>{tx("取消")}</button>
      <button type="submit" className="gk-settings-primary" disabled={!selected || !target}>{tx("预览仓库变更")}</button>
    </div>
  </form>;
}

export function MigrationPreview({ migration, paths, onClose, onBusy, onChanged, onBack }: MigrationProps & {
  migration: Migration; onBack?: () => void;
}) {
  const { source, target, profile, undo } = migration;
  const repositoriesOnly = undo?.repositoriesOnly ?? migration.repositoriesOnly ?? false;
  const [rows, setRows] = useState<Row[]>([]);
  const [stage, setStage] = useState<"scan" | "ready" | "verify" | "write" | "done">("scan");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const active = useRef(true);
  const initialPaths = useRef(paths);
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    const scan = async () => {
      const results: Row[] = [];
      if (undo) {
        results.push(...undo.items.map(item => ({ ...item, selected: true })));
      } else await inBatches(initialPaths.current, async path => {
        if (cancelled) return;
        try {
          const plan = await invoke<MigrationPlan>("preview_migration", { path, source, target });
          if (plan.changes.length || plan.submodules) results.push({ path, plan, selected: !!plan.changes.length });
        } catch (cause) { results.push({ path, selected: false, error: String(cause) }); }
        if (!cancelled) setProgress(n => n + 1);
      });
      if (cancelled) return;
      setRows(groupWorktrees(results.sort((a, b) => Number(b.plan?.submodules ?? false) - Number(a.plan?.submodules ?? false) || a.path.localeCompare(b.path))));
      setStage("ready");
    };
    void scan();
    return () => { cancelled = true; active.current = false; };
  }, [source, target, undo]);

  const selected = rows.filter(r => r.selected && r.plan) as (Row & MigrationItem)[];
  const instanceOnly = !repositoriesOnly && !rows.length && stage === "ready";
  const verified = selected.filter(r => r.verified);
  const ready = undo || selected.every(r => r.verified);
  const busy = stage === "write" || stage === "verify";
  const editable = !undo && stage === "ready";
  const update = (path: string, patch: Partial<Row>) =>
    setRows(prev => prev.map(r => r.path === path ? { ...r, ...patch } : r));

  async function verify() {
    setStage("verify"); setProgress(0); setError("");
    if (repositoriesOnly) {
      try {
        const accounts = await invoke<AccountCheck[]>("check_cli_instance", { provider: "GitLab", instanceUrl: target });
        if (!accounts.some(a => a.state === "ready" && a.login)) {
          throw connectionMessage(accounts[0]?.state ?? "unknown", target, readProfile("GitLab", target));
        }
      } catch (cause) { setError(String(cause)); setStage("ready"); return; }
    }
    await inBatches(selected, async ({ path, plan }) => {
      if (!active.current) return;
      try {
        await invoke("verify_migration", { path, plan, source, target });
        update(path, { verified: true, error: undefined });
      } catch (cause) { update(path, { verified: false, error: String(cause) }); }
      setProgress(n => n + 1);
    });
    setStage("ready");
  }

  async function apply() {
    onBusy(true); setStage("write"); setProgress(0); setError("");
    const before = readGlabInstances();
    const completed: MigrationItem[] = [];
    const failed: MigrationItem[] = [];
    try {
      const history = backups();
      if (undo && history[0]?.date !== undo.date) throw new Error(tx("迁移记录已改变，请重新打开设置"));
      if (!undo && repositoriesOnly && !before.includes(target)) throw new Error(tx("目标实例已解除关联"));
      if (!undo && !repositoriesOnly && !before.includes(source)) throw new Error(tx("原实例已解除关联"));
      const batch: Backup = undo ?? { source, target, before, after: before, items: [], date: Date.now(), repositoriesOnly };
      for (const { path, plan, linked } of selected) {
        // Journal each pending write first. After a crash an unchanged repository
        // is a safe no-op on restore, and unstarted projects aren't touched.
        if (!undo) saveBackups([{ ...batch, items: [...completed, { path, plan, linked }] }, ...history]);
        try {
          await invoke("apply_migration", { path, plan, source, target, undo: !!undo });
          completed.push({ path, plan, linked });
          update(path, { error: undefined, applied: true });
        } catch (cause) {
          failed.push({ path, plan, linked });
          update(path, { error: String(cause), verified: false });
        }
        setProgress(n => n + 1);
      }
      if (undo) {
        const restored = repositoriesOnly ? before : restoredInstances(before, undo, !failed.length);
        if (!repositoriesOnly) saveGlabInstances(restored);
        const unchanged = JSON.stringify(before) === JSON.stringify(undo.after);
        saveBackups(failed.length ? [{ ...undo, after: unchanged ? restored : undo.after, items: failed }, ...history.slice(1)] : history.slice(1));
      } else if (completed.length || instanceOnly) {
        const complete = completed.length === rows.length && !rows.some(r => r.plan?.submodules);
        const after = repositoriesOnly ? before : movedInstances(before, source, target, complete);
        saveBackups([{ ...batch, items: completed, after }, ...history]);
        if (!repositoriesOnly) {
          if (profile && !before.includes(target)) saveProfile("GitLab", target, profile);
          saveGlabInstances(after);
        }
      } else saveBackups(history);
      setMessage(instanceOnly ? tx("实例已更新") : tf("成功 {0} 个，失败 {1} 个", completed.length, failed.length));
    } catch (cause) { setError(String(cause)); }
    finally {
      onBusy(false); setStage("done");
      if (completed.length || instanceOnly) {
        onChanged();
        window.dispatchEvent(new Event("gitkit-remotes-changed"));
      }
    }
  }

  return <div className="flex flex-col gap-3 text-sm">
    <div className="break-all font-medium">{undo ? target : source} → {undo ? source : target}</div>
    <p className="gk-settings-description" role="status">
      {stage === "scan" ? tf("正在扫描仓库 {0} / {1}", progress, initialPaths.current.length)
        : stage === "done" ? message : busy ? tf("正在处理 {0} / {1}", progress, selected.length)
        : !rows.length ? (repositoriesOnly ? tx("没有找到匹配的仓库，未修改任何地址。") : tx("没有关联的本地仓库，仅更新实例设置。"))
        : undo ? tx("仅恢复此次迁移的远程地址，已被另行修改的仓库会跳过。")
        : tf("已选 {0} 个仓库。验证仅检查读取权限，不会推送。", selected.length)}
    </p>
    {editable && rows.length > 0 && <div className="flex flex-wrap gap-2">
      <button className="gk-settings-quiet" type="button"
        onClick={() => setRows(rows.map(r => ({ ...r, selected: !selected.length && !!r.plan?.changes.length })))}>
        {selected.length ? tx("取消全选") : tx("全选")}
      </button>
      {verified.length > 0 && selected.some(r => r.error) && <button className="gk-settings-secondary" type="button"
        onClick={() => setRows(rows.map(r => ({ ...r, selected: r.selected && !!r.verified })))}>
        {tf("仅保留已通过的 {0} 个仓库", verified.length)}
      </button>}
    </div>}
    {!!rows.length && <div className="gk-settings-sheet overflow-y-auto" style={{ maxHeight: "40vh", overflowY: "auto" }}>
      {rows.map(row => <label key={row.path} className="flex items-start gap-3 p-3 border-b last:border-0" style={{ borderColor: "var(--gks-border)" }}>
        {editable && <input type="checkbox" className="mt-1" checked={row.selected} disabled={!row.plan?.changes.length}
          onChange={e => update(row.path, { selected: e.target.checked })} />}
        <div className="min-w-0 flex flex-col gap-1 break-all">
          <strong>{row.path.split(/[\\/]/).pop()}</strong>
          <span className="gk-settings-description">{row.path}</span>
          {row.linked?.map(path => <span key={path} className="gk-settings-description">{tf("共享远程配置的工作树 {0}", path)}</span>)}
          {row.plan?.changes.map(c => <div key={c.key + c.before} className="text-xs">
            <span className="gk-settings-description">{c.key}</span>
            <code className="block">{undo ? c.after : c.before}</code>
            <code className="block">→ {undo ? c.before : c.after}</code>
          </div>)}
          {row.plan?.separate && <span className="gk-settings-description">{tx("含独立推送地址，仅修改匹配项")}</span>}
          {row.plan?.submodules && <span style={{ color: "var(--gks-amber)" }}>{tx("子模块仍引用旧主机，请手动检查 .gitmodules")}</span>}
          {row.error ? <span className="gk-settings-error">{row.error}</span> : row.selected && (stage === "done" ? row.applied : row.verified) &&
            <span className="gk-settings-description">{stage === "done" ? tx("已完成") : tx("读取验证通过")}</span>}
        </div>
      </label>)}
    </div>}
    {editable && !!selected.length && <p className="gk-settings-description">{repositoriesOnly
      ? tx("自动备份原地址。迁移和回滚都不会更改已连接的实例。")
      : tx("迁移前自动备份。全部迁移后替换实例，部分迁移时保留两个实例。")}</p>}
    {error && <p role="alert" className="gk-settings-error">{error}</p>}
    <div className="gk-settings-form-footer">
      {onBack && editable && <button type="button" className="gk-settings-quiet" onClick={onBack}>{tx("上一步")}</button>}
      <button type="button" className="gk-settings-quiet" disabled={stage === "write"} onClick={onClose}>{stage === "done" ? tx("完成") : tx("取消")}</button>
      {stage !== "done" && (stage !== "ready" || !!rows.length || instanceOnly) && <button type="button" className="gk-settings-primary" disabled={busy || (!selected.length && !instanceOnly)}
        onClick={() => void (ready ? apply() : verify())}>
        {undo ? tx("确认回滚") : instanceOnly ? tx("仅更新实例") : ready ? tx("确认迁移") : tx("验证所选仓库")}
      </button>}
    </div>
  </div>;
}
