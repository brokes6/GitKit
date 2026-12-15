import { tf, tx } from "./i18n.ts";

export type Provider = "GitHub" | "GitLab";
export type NetworkMode = "auto" | "public" | "vpn";
export interface InstanceProfile {
  name: string;
  network: NetworkMode;
  vpnName: string;
  lastLogin: string;
}
export type CheckState = "ready" | "login" | "unauthorized" | "forbidden" | "network" | "timeout"
  | "rateLimit" | "certificate" | "proxy" | "service" | "missingCli" | "updateCli" | "unknown";
export interface AccountCheck { login: string | null; state: CheckState }

const key = (provider: Provider, url: string) => `gitkit.instance.${provider}.${url}`;
const clean = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 100) : "";
function profile(row?: Partial<InstanceProfile>): InstanceProfile {
  const network = row?.network === "public" || row?.network === "vpn" ? row.network : "auto";
  return { name: clean(row?.name), network, vpnName: network === "vpn" ? clean(row?.vpnName) : "", lastLogin: clean(row?.lastLogin) };
}

export function readProfile(provider: Provider, url: string): InstanceProfile {
  try { return profile(JSON.parse(localStorage.getItem(key(provider, url)) ?? "{}")); }
  catch { return profile(); }
}

export function saveProfile(provider: Provider, url: string, value: InstanceProfile | null) {
  if (value) localStorage.setItem(key(provider, url), JSON.stringify(profile(value)));
  else localStorage.removeItem(key(provider, url));
}

export function instanceName(provider: Provider, url: string) {
  const name = readProfile(provider, url).name;
  return name ? `${name} · ${url}` : url;
}

export function statusFor(rows: AccountCheck[], login?: string): CheckState {
  if (!login) return rows[0]?.state ?? "unknown";
  const exact = rows.find(row => row.login?.toLowerCase() === login.toLowerCase());
  if (exact) return exact.state;
  // An unreachable host can omit account names. Never assign another user's failure to this login.
  return rows.find(row => !row.login && row.state !== "ready")?.state
    ?? (rows.length && rows.every(row => row.state === "ready") ? "login" : "unknown");
}

export function connectionMessage(state: CheckState, url: string, settings: InstanceProfile) {
  const internal = settings.network === "vpn";
  const custom = !["https://github.com", "https://gitlab.com"].includes(url);
  switch (state) {
    case "ready": return tx("已连接");
    case "login": return tx("未检测到 CLI 登录，请在终端登录后重试。");
    case "unauthorized": return tx("身份验证失败，请重新登录。");
    case "rateLimit": return tx("请求过于频繁，请稍后重试。");
    case "forbidden": return tx("访问受限，请检查账号权限或访问策略。");
    case "network":
    case "timeout":
      if (internal) {
        const name = settings.vpnName || settings.name;
        return name ? tf("暂时无法访问，请连接 {0} VPN 后重试。", name) : tx("暂时无法访问，请连接对应的内网 VPN 后重试。");
      }
      if (custom && settings.network === "auto") return tx("暂时无法访问。若为内网实例，请连接对应的 VPN 后重试。");
      return state === "timeout" ? tx("连接超时，请检查网络后重试。") : tx("暂时无法访问，请检查网络和实例地址。");
    case "certificate": return tx("证书验证失败，请检查证书信任设置。");
    case "proxy": return tx("代理连接失败，请检查代理设置");
    case "service": return tx("服务暂时不可用，请稍后重试。");
    case "missingCli": return tx("无法启动 CLI，请在环境依赖中检查安装情况。");
    case "updateCli": return tx("请升级 GitHub CLI 后重试");
    default: return tx("暂时无法确认账号状态，请重新检测。");
  }
}

export function networkHint(provider: Provider, url: string, message: string, kind?: string): string | null {
  if (!url || !message) return null;
  const settings = readProfile(provider, url);
  if (kind && !["network", "timeout", "certificate", "proxy"].includes(kind)) return null;
  if (kind === "certificate" || /certificate|x509:|证书/i.test(message)) return connectionMessage("certificate", url, settings);
  if (kind === "proxy" || /proxyconnect|could not resolve proxy|proxy authentication|proxy connection failed|代理连接失败/i.test(message)) return connectionMessage("proxy", url, settings);
  if (kind === "timeout" || /timed? ?out|超时/i.test(message)) return connectionMessage("timeout", url, settings);
  if (kind === "network" || /could not resolve (host|hostname)|failed to connect to|connection refused|network is unreachable|no route to host|无法连接 Git(?:Hub|Lab)|could not reach GitLab|(?:cannot|could not|unable to) connect to Git(?:Lab|Hub)/i.test(message)) {
    return connectionMessage("network", url, settings);
  }
  return null;
}
