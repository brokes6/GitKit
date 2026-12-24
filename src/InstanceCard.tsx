import { useEffect, useRef, useState } from "react";
import { Github, Cloud, RefreshCw, Pencil, Plus } from "lucide-react";
import { invoke } from "./git";
import { tf, tx } from "./i18n";
import { connectionMessage, readProfile, saveProfile, statusFor, type AccountCheck, type InstanceProfile, type NetworkMode, type Provider } from "./instanceConnection";
import type { GithubAccount } from "./githubCli";

export function InstanceFields({ value, onChange }: { value: InstanceProfile; onChange: (value: InstanceProfile) => void }) {
  return <div className="gk-instance-fields">
    <label className="gk-settings-field">{tx("实例名称（可选）")}
      <input value={value.name} maxLength={64} placeholder={tx("默认使用域名")} className="gk-settings-input"
        onChange={e => onChange({ ...value, name: e.target.value })} />
    </label>
    <label className="gk-settings-field">{tx("网络环境")}
      <select className="gk-settings-input" value={value.network}
        onChange={e => onChange({ ...value, network: e.target.value as NetworkMode })}>
        <option value="auto">{tx("自动判断")}</option>
        <option value="public">{tx("公开网络")}</option>
        <option value="vpn">{tx("内网 VPN")}</option>
      </select>
    </label>
    {value.network === "vpn" && <label className="gk-settings-field col-span-full">{tx("VPN 名称（可选）")}
      <input className="gk-settings-input" value={value.vpnName} maxLength={64}
        placeholder={tx("用于连接失败时的提示")} onChange={e => onChange({ ...value, vpnName: e.target.value })} />
    </label>}
  </div>;
}

// One check per server, including when several GitHub identities share it.
function useInstanceCheck(provider: Provider, url: string) {
  const [rows, setRows] = useState<AccountCheck[]>([]);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const retry = useRef(() => {});
  useEffect(() => {
    let disposed = false, pending = false, retryOnFocus = false;
    let timer: number | undefined;
    let delay = 15000;
    const verify = async () => {
      if (disposed || pending) return;
      pending = true;
      window.clearTimeout(timer);
      setChecking(true);
      try {
        const result = await invoke<AccountCheck[]>("check_cli_instance", { provider, instanceUrl: url });
        if (disposed) return;
        setRows(result);
        setError("");
        const account = result[0];
        if (provider === "GitLab" && account?.state === "ready" && account.login) {
          const profile = readProfile(provider, url);
          if (profile.lastLogin !== account.login) {
            try { saveProfile(provider, url, { ...profile, lastLogin: account.login }); }
            catch { /* A cache write must not invalidate the verification. */ }
          }
        }
        if (result.some(row => ["network", "timeout", "service", "proxy"].includes(row.state))) {
          timer = window.setTimeout(() => { if (document.hasFocus()) void verify(); }, delay);
          delay = Math.min(delay * 2, 300000);
        } else delay = 15000;
      } catch (cause) {
        if (!disposed) { setRows([]); setError(String(cause)); }
      } finally {
        pending = false;
        if (!disposed) {
          setChecking(false);
          if (retryOnFocus) { retryOnFocus = false; void verify(); }
        }
      }
    };
    const focus = () => { if (pending) retryOnFocus = true; else void verify(); };
    retry.current = verify;
    void verify();
    window.addEventListener("focus", focus);
    window.addEventListener("online", focus);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", focus);
      window.removeEventListener("online", focus);
    };
  }, [provider, url]);
  return { rows, checking, error, retry: () => retry.current() };
}

export function InstanceCard({ provider, url, accounts, onEdit, onMigrate, onUpdateRemotes, onConnect, onDisconnect }: {
  provider: Provider; url: string; accounts: GithubAccount[];
  onUpdateRemotes?: () => void;
  onEdit: () => void; onMigrate?: () => void; onConnect: (account?: GithubAccount) => void; onDisconnect: (account?: GithubAccount) => void;
}) {
  const { rows, checking, error, retry } = useInstanceCheck(provider, url);
  const profile = readProfile(provider, url);
  const github = provider === "GitHub";
  const Icon = github ? Github : Cloud;
  const name = profile.name || url.replace(/^https?:\/\//, "");
  const [confirm, setConfirm] = useState<string | null>(null);
  return <section className="gk-settings-sheet gk-instance" aria-label={name}>
    <div className="gk-instance-top">
      <div className="gk-instance-symbol"><Icon size={18} aria-hidden="true" /></div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2"><strong className="break-all">{name}</strong>
          <span className="gk-instance-tag">{profile.network === "vpn" ? tx("内网 VPN") : profile.network === "public" ? tx("公开网络") : tx("自动判断")}</span>
        </div>
        <div className="gk-settings-description break-all">{url}</div>
      </div>
      <div className="gk-instance-actions">
        <button type="button" className="gk-settings-quiet" disabled={checking} onClick={retry} title={tx("重新检测")} aria-label={tx("重新检测")}>
          <RefreshCw size={14} className={checking ? "motion-safe:animate-spin" : ""}/></button>
        <button type="button" className="gk-settings-quiet" onClick={onEdit} title={tx("编辑实例")} aria-label={tx("编辑实例")}><Pencil size={14}/></button>
        {onMigrate && <button type="button" className="gk-settings-secondary" onClick={onMigrate}>{tx("迁移实例")}</button>}
        {github && <button type="button" className="gk-settings-secondary" onClick={() => onConnect()}><Plus size={13}/>{tx("添加账号")}</button>}
      </div>
    </div>
    {(github ? accounts : [undefined]).map(account => {
      const id = account?.id ?? url;
      const login = account ? account.login : rows[0]?.login || profile.lastLogin;
      const state = account && !account.login ? "login" : statusFor(rows, account?.login);
      const tone = checking ? "checking" : state === "ready" ? "ready" : state === "unauthorized" ? "invalid" : "warning";
      const message = checking ? tx("正在检测…") : error || connectionMessage(state, url, profile);
      return <div className="gk-instance-user" key={id}>
        <div className="flex-1 min-w-0">
          {login && <strong className="break-all">@{login}</strong>}
          <div role="status" className="gk-instance-state" data-tone={tone}>{message}</div>
        </div>
        <div className="gk-instance-actions">
          {confirm === id ? <>
            <button type="button" className="gk-settings-quiet" onClick={() => setConfirm(null)}>{tx("取消")}</button>
            <button type="button" className="gk-settings-secondary" onClick={() => { setConfirm(null); onDisconnect(account); }}>{tx("确认解除关联")}</button>
          </> : <>
            {onUpdateRemotes && <button type="button" className="gk-settings-secondary" onClick={onUpdateRemotes}>{tx("更新仓库地址")}</button>}
            {(!github || !account?.login || state === "unauthorized" || state === "login") &&
              <button type="button" className="gk-settings-quiet" onClick={() => onConnect(account)}>{tx("重新连接")}</button>}
            <button type="button" className="gk-settings-quiet" onClick={() => setConfirm(id)}>{tx("解除关联")}</button>
          </>}
        </div>
      </div>;
    })}
  </section>;
}
