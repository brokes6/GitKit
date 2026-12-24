import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AlertCircle, Copy, FolderGit2, History, RefreshCw } from "lucide-react";
import type { Project, SettingsFormDialog } from "./App";
import { DialogPresence } from "./DialogPresence";
import { SettingsGroup, SettingsHeader, SettingsRow } from "./SettingsParts";
import { getCurrentLanguage, tf, tx } from "./i18n";
import { invoke } from "./git";
import { toast } from "./toast";

type Access = "read" | "write" | "full";
type Config = { enabled: boolean; port: number; access: Access; repositories: Record<string, string> };
type Activity = { project: string; name: string; ok: boolean; time: number };
type ActivityLog = { entries: Activity[]; error: boolean };
type Status = { config: Config; running: boolean; error: string | null; toolCount: number };

function activityProject(call: Activity) {
  return call.name === "list_repositories" ? tx("项目列表") : call.project || "—";
}

function activityName(call: Activity) {
  return call.name === "unknown" ? tx("未知工具") : call.name;
}

function ActivityList({ log }: { log?: ActivityLog }) {
  const [onlyFailed, setOnlyFailed] = useState(false);
  const entries = log?.entries ?? [];
  const failed = entries.filter(call => !call.ok);
  const visible = onlyFailed ? failed : entries;
  const time = new Intl.DateTimeFormat(getCurrentLanguage(), {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  return <div className="gk-ai-log">
    <div className="gk-ai-log-header">
      <p className="gk-settings-description">{tx("仅在本机保留最近 100 条工具调用记录。")}</p>
      <label><input type="checkbox" checked={onlyFailed} onChange={event => setOnlyFailed(event.target.checked)} />
        {tf("仅看失败（{0}）", failed.length)}</label>
    </div>
    {log?.error && <p role="alert" className="gk-settings-error-box">{tx("无法读写本机日志，部分记录可能缺失。")}</p>}
    {visible.length ? <ol key={String(onlyFailed)} tabIndex={0} aria-label={tx("调用日志")} className="gk-settings-sheet gk-ai-log-entries select-text">
      {visible.map((call, index) => <li key={index} className="gk-setting-row">
        <div className="gk-setting-copy">
          <code className="gk-settings-mono">{activityName(call)}</code>
          <p title={activityProject(call)}>{activityProject(call)}</p>
        </div>
        <time dateTime={new Date(call.time).toISOString()}>{time.format(call.time)}</time>
        <span className="gk-settings-status-badge" data-state={call.ok ? "found" : "missing"}>
          {call.ok ? tx("成功") : tx("失败")}
        </span>
      </li>)}
    </ol> : <div className="gk-settings-empty" role="status">
      <span className="gk-settings-empty-icon"><History size={17} /></span>
      <p>{!log ? tx("正在读取日志…") : onlyFailed ? tx("没有失败的调用") : tx("暂无调用记录")}</p>
    </div>}
  </div>;
}

async function copyConnection(url: string, config: boolean) {
  // WebKit requires the clipboard write to start during the click. Resolve the
  // native secret inside the ClipboardItem and never put it in a toast or state.
  const text = invoke<string>("mcp_token").then(token => config ? JSON.stringify({
    mcpServers: { gitkit: { type: "http", url, headers: { Authorization: "Bearer " + token } } },
  }, null, 2) : token);
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({
        "text/plain": text.then(value => new Blob([value], { type: "text/plain" })),
      })]);
    } else {
      await navigator.clipboard.writeText(await text);
    }
    toast.success(config ? tx("已复制 MCP 配置") : tx("已复制访问令牌"));
  } catch {
    toast.error(tx("无法复制到剪贴板"));
  }
}

export function AiSettings({ projects, Dialog }: { projects: Project[]; Dialog: typeof SettingsFormDialog }) {
  const [status, setStatus] = useState<Status>();
  const [log, setLog] = useState<ActivityLog>();
  const [showLog, setShowLog] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [port, setPort] = useState("");
  const [confirm, setConfirm] = useState<"rotate" | "full" | null>(null);

  useEffect(() => {
    let active = true;
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      void invoke<Status>("mcp_status").then(result => {
        if (!active || request !== revision) return;
        setStatus(result);
        setPort(value => value || String(result.config.port));
      }).catch(e => { if (active && request === revision) setError(String(e)); });
    };
    refresh();
    window.addEventListener("gitkit-mcp-synced", refresh);
    return () => { active = false; window.removeEventListener("gitkit-mcp-synced", refresh); };
  }, []);

  useEffect(() => {
    let revision = 0;
    let active = true;
    const refresh = async () => {
      if (!active) return;
      const request = ++revision;
      try {
        const snapshot = await invoke<ActivityLog>("mcp_activity");
        if (active && request === revision) setLog(snapshot);
      } catch {
        if (active && request === revision) setLog(prev => ({ entries: prev?.entries ?? [], error: true }));
      }
    };
    const subscription = listen("mcp-activity", refresh).catch(() => undefined);
    void subscription.then(refresh);
    return () => { active = false; void subscription.then(unlisten => unlisten?.()); };
  }, []);

  async function apply(change: Partial<Config> | "rotate") {
    if (!status || busy) return;
    setError("");
    setBusy(true);
    setConfirm(null);
    try {
      if (change === "rotate") {
        await invoke("mcp_rotate_token");
        toast.success(tx("令牌已重置，请更新客户端配置。"));
      } else {
        const result = await invoke<Status>("mcp_configure", { config: { ...status.config, ...change } });
        setStatus(result);
        setPort(String(result.config.port));
      }
    } catch (e) {
      setError(tf("无法更新 MCP 设置，{0}", e));
      setStatus(await invoke<Status>("mcp_status").catch(() => status));
    } finally {
      setBusy(false);
    }
  }

  const header = <SettingsHeader title="AI" description={tx("让本机的 AI 客户端通过 MCP 操作你授权的 Git 仓库。")}
    action={status && <span role="status" className="gk-settings-status-badge"
      data-state={status.running ? "found" : status.error ? "missing" : undefined}>
      {status.running ? tx("运行中") : status.error ? tx("启动失败") : tx("已关闭")}
    </span>} />;
  if (!status) return <section className="gk-settings-page">{header}
    {error ? <p role="alert" className="gk-settings-error-box">{error}</p> : <p role="status">{tx("正在读取 MCP 设置…")}</p>}
  </section>;

  const { config, running } = status;
  const lastCall = log?.entries[0];
  const { access, repositories } = config;
  const count = projects.filter(p => repositories[p.id] === p.path).length;
  const excluded = projects.length - count;
  const url = "http://127.0.0.1:" + config.port + "/mcp";
  const validPort = /^\d+$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535;
  const portChanged = Number(port) !== config.port;
  const descriptions = {
    read: tx("可读取代码、未提交的改动、历史记录、合并预览和 GitLab 审阅内容。"),
    write: tx("还可管理分支、暂存、提交、合并、推送、创建 PR 或 MR 及参与审阅。"),
    full: tx("客户端可直接强推、删分支、丢弃改动、初始化项目，以及批准、合并或关闭 MR。"),
  };

  return <section className="gk-settings-page gk-ai-settings">
    {header}
    <SettingsGroup title={tx("本机连接")}>
      <SettingsRow label={tx("MCP 服务")} description={running
        ? <code className="gk-settings-mono select-text">{url}</code>
        : tx("开启后随 GitKit 启动，退出应用时停止。")}>
        <button type="button" className="gk-settings-switch" role="switch" aria-label={tx("MCP 服务")}
          aria-checked={config.enabled} disabled={busy || (!config.enabled && !validPort)}
          onClick={() => void apply(config.enabled ? { enabled: false } : { enabled: true, port: Number(port) })}><span /></button>
      </SettingsRow>
      {!running && <SettingsRow label={tx("监听端口")} description={validPort ? "127.0.0.1 · Streamable HTTP" : tx("请输入 1024 到 65535 之间的整数。")}>
        <div className="gk-settings-row-actions">
          <input type="number" min="1024" max="65535" className="gk-settings-input" aria-label={tx("监听端口")}
            value={port} aria-invalid={!validPort} disabled={busy} onChange={event => setPort(event.target.value)} />
          {(portChanged || config.enabled) && <button className="gk-settings-secondary" type="button" disabled={busy || !validPort}
            onClick={() => void apply({ port: Number(port) })}>{config.enabled ? tx("重试") : tx("保存")}</button>}
        </div>
      </SettingsRow>}
      {running && <>
        <SettingsRow label={tx("客户端配置")} description={tx("选择 Streamable HTTP。配置中含访问令牌，仅粘贴到可信客户端。")}>
          <button type="button" disabled={busy} className="gk-settings-primary" onClick={() => void copyConnection(url, true)}>
            <Copy size={14} />{tx("复制配置")}
          </button>
        </SettingsRow>
        <SettingsRow label={tx("访问令牌")} description={confirm === "rotate"
          ? tx("重置后，所有使用旧令牌的客户端都需要重新配置。") : tx("手动连接时，将令牌填入 Bearer Token。")}>
          <div className="gk-settings-row-actions">{confirm === "rotate" ? <>
            <button type="button" className="gk-settings-quiet" onClick={() => setConfirm(null)}>{tx("取消")}</button>
            <button type="button" className="gk-settings-secondary gk-settings-danger" onClick={() => void apply("rotate")}>{tx("确认重置")}</button>
          </> : <>
            <button type="button" className="gk-settings-quiet" disabled={busy} onClick={() => setConfirm("rotate")}><RefreshCw size={13} />{tx("重置")}</button>
            <button type="button" className="gk-settings-secondary" disabled={busy} onClick={() => void copyConnection(url, false)}>{tx("复制令牌")}</button>
          </>}</div>
        </SettingsRow>
      </>}
      <SettingsRow label={tx("调用日志")} description={lastCall
        ? tf("最近调用 · {0} · {1} · {2} · {3}", new Date(lastCall.time).toLocaleString(getCurrentLanguage()),
          activityProject(lastCall), activityName(lastCall), lastCall.ok ? tx("成功") : tx("失败"))
        : tx("仅在本机保留最近 100 条工具调用记录。")}>
        <button type="button" className="gk-settings-secondary" aria-haspopup="dialog" onClick={() => setShowLog(true)}>
          <History size={14} aria-hidden="true" />{tx("查看日志")}
        </button>
      </SettingsRow>
    </SettingsGroup>
    {(error || status.error) && <div role="alert" className="gk-settings-error-box"><AlertCircle size={15} />{error || status.error}</div>}

    <SettingsGroup title={tx("访问权限")}>
      <SettingsRow label={tf("允许使用 {0} 个工具", status.toolCount)} description={descriptions[access]}>
        <select className="gk-settings-input" aria-label={tx("访问权限")} value={access} disabled={busy}
          onChange={event => {
            const next = event.target.value as Access;
            if (next === "full") setConfirm("full");
            else void apply({ access: next });
          }}>
          <option value="read">{tx("只读")}</option>
          <option value="write">{tx("读写")}</option>
          <option value="full">{tx("完整控制")}</option>
        </select>
      </SettingsRow>
      {confirm === "full" && <SettingsRow label={tx("允许高风险操作？")} description={descriptions.full}>
        <div className="gk-settings-row-actions">
          <button type="button" className="gk-settings-quiet" onClick={() => setConfirm(null)}>{tx("取消")}</button>
          <button type="button" className="gk-settings-secondary gk-settings-danger" onClick={() => void apply({ access: "full" })}>{tx("允许完整控制")}</button>
        </div>
      </SettingsRow>}
      <SettingsRow label={excluded ? tf("已授权 {0} 个项目，已排除 {1} 个", count, excluded) : tf("已授权 {0} 个项目", count)}
        description={tx("所有客户端默认可访问当前和新增项目。取消勾选即可排除。")}>
        {projects.length > 0 && <button className="gk-settings-quiet" type="button" disabled={busy}
          onClick={() => void apply({ repositories: excluded ? Object.fromEntries(projects.map(p => [p.id, p.path])) : {} })}>
          {excluded ? tx("全选") : tx("取消全选")}
        </button>}
      </SettingsRow>
      {projects.map(project => <label key={project.id} className="gk-setting-row gk-ai-project">
        <FolderGit2 size={16} aria-hidden="true" />
        <span className="gk-settings-project-copy">
          <span className="gk-settings-project-name">{project.name}
            {project.initialized === false && <span className="gk-settings-default-label">{tx("未初始化 Git")}</span>}
          </span>
          <span className="gk-settings-project-path" title={project.path}>{project.path}</span>
        </span>
        <input type="checkbox" checked={repositories[project.id] === project.path} disabled={busy}
          onChange={event => {
            const next = { ...repositories };
            if (event.target.checked) next[project.id] = project.path;
            else delete next[project.id];
            void apply({ repositories: next });
          }} />
      </label>)}
    </SettingsGroup>
    <DialogPresence>{showLog ? <Dialog title={tx("调用日志")} Icon={History} width={560} onClose={() => setShowLog(false)}>
      <ActivityList log={log} />
    </Dialog> : null}</DialogPresence>
  </section>;
}
