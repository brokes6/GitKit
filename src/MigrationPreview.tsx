import { useEffect, useRef, useState } from "react";
import { invoke } from "./git";
import { tf, tx } from "./i18n";
import { readGlabInstances, saveGlabInstances } from "./branchRequest";
import { saveProfile, type InstanceProfile } from "./instanceConnection";
import { backups, groupWorktrees, inBatches, type MigrationRow as Row, movedInstances, restoredInstances, saveBackups, type Backup, type MigrationItem, type MigrationPlan } from "./migration";

export type Migration = { source: string; target: string; profile?: InstanceProfile; undo?: Backup };

export function MigrationPreview({ migration, paths, onClose, onBusy, onChanged }: {
  migration: Migration; paths: string[]; onClose: () => void; onBusy: (busy: boolean) => void; onChanged: () => void;
}) {
  const { source, target, profile, undo } = migration;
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
  const instanceOnly = !rows.length && stage === "ready";
  const ready = undo || selected.every(r => r.verified);
  const busy = stage === "write" || stage === "verify";
  const editable = !undo && stage === "ready";
  const update = (path: string, patch: Partial<Row>) =>
    setRows(prev => prev.map(r => r.path === path ? { ...r, ...patch } : r));

  async function verify() {
    setStage("verify"); setProgress(0);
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
      if (!undo && !before.includes(source)) throw new Error(tx("原实例已解除关联"));
      const batch: Backup = undo ?? { source, target, before, after: before, items: [], date: Date.now() };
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
        const restored = restoredInstances(before, undo, !failed.length);
        saveGlabInstances(restored);
        const unchanged = JSON.stringify(before) === JSON.stringify(undo.after);
        saveBackups(failed.length ? [{ ...undo, after: unchanged ? restored : undo.after, items: failed }, ...history.slice(1)] : history.slice(1));
      } else if (completed.length || instanceOnly) {
        const complete = completed.length === rows.length && !rows.some(r => r.plan?.submodules);
        const after = movedInstances(before, source, target, complete);
        saveBackups([{ ...batch, items: completed, after }, ...history]);
        if (profile && !before.includes(target)) saveProfile("GitLab", target, profile);
        saveGlabInstances(after);
      } else saveBackups(history);
      setMessage(instanceOnly ? tx("实例已更新") : tf("成功 {0} 个，失败 {1} 个", completed.length, failed.length));
    } catch (cause) { setError(String(cause)); }
    finally {
      onChanged(); onBusy(false); setStage("done");
      window.dispatchEvent(new Event("gitkit-remotes-changed"));
    }
  }

  return <div className="flex flex-col gap-3 text-sm">
    <div className="break-all font-medium">{undo ? target : source} → {undo ? source : target}</div>
    <p className="gk-settings-description" role="status">
      {stage === "scan" ? tf("正在扫描仓库 {0} / {1}", progress, initialPaths.current.length)
        : stage === "done" ? message : busy ? tf("正在处理 {0} / {1}", progress, selected.length)
        : !rows.length ? tx("没有关联的本地仓库，仅更新实例设置。")
        : undo ? tx("仅恢复此次迁移的远程地址，已被另行修改的仓库会跳过。")
        : tf("已选 {0} 个仓库。验证仅检查读取权限，不会推送。", selected.length)}
    </p>
    {editable && rows.length > 0 && <button className="gk-settings-quiet self-start" type="button"
      onClick={() => setRows(rows.map(r => ({ ...r, selected: !selected.length && !!r.plan?.changes.length })))}>
      {selected.length ? tx("取消全选") : tx("全选")}
    </button>}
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
    {editable && !!selected.length && <p className="gk-settings-description">{tx("迁移前自动备份。全部迁移后替换实例，部分迁移时保留两个实例。")}</p>}
    {error && <p role="alert" className="gk-settings-error">{error}</p>}
    <div className="gk-settings-form-footer">
      <button type="button" className="gk-settings-quiet" disabled={stage === "write"} onClick={onClose}>{stage === "done" ? tx("完成") : tx("取消")}</button>
      {stage !== "done" && <button type="button" className="gk-settings-primary" disabled={busy || (!selected.length && !instanceOnly)}
        onClick={() => void (ready ? apply() : verify())}>
        {undo ? tx("确认回滚") : instanceOnly ? tx("仅更新实例") : ready ? tx("确认迁移") : tx("验证所选仓库")}
      </button>}
    </div>
  </div>;
}
