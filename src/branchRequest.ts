/** Match repository identity across HTTPS, SSH and scp-style clone URLs. */
export function requestRepository(remoteUrl: string, instanceUrl: string): string | null {
  try {
    const instance = new URL(instanceUrl);
    const scp = !remoteUrl.includes("://") && remoteUrl.match(/^(?:[^@/:]+@)?([^/:]+):(.+)$/);
    const remote = new URL(scp ? `ssh://${scp[1]}/${scp[2]}` : remoteUrl);
    if (!["https:", "http:", "ssh:"].includes(remote.protocol) || remote.hostname.toLowerCase() !== instance.hostname.toLowerCase()) return null;
    if (remote.protocol !== "ssh:" && remote.origin !== instance.origin) return null;
    let path = decodeURIComponent(remote.pathname).replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    const prefix = decodeURIComponent(instance.pathname).replace(/^\/+|\/+$/g, "");
    if (prefix && remote.protocol !== "ssh:" && path.startsWith(prefix + "/")) path = path.slice(prefix.length + 1);
    else if (prefix && remote.protocol !== "ssh:") return null;
    return path.includes("/") && !path.split("/").some(p => !p || p === "." || p === "..") ? path : null;
  } catch { return null; }
}

/** Render a pasteable command using only the validated API endpoint, never credentials. */
export function glabLoginCommand(instance: string): string | null {
  try {
    const url = new URL(instance);
    if (!["http:", "https:"].includes(url.protocol) || url.href !== url.origin + "/") return null;
    const ipv6 = url.hostname.startsWith("[");
    if (!(ipv6 ? /^\[[0-9a-f:]+\]$/i : /^[a-z0-9_][a-z0-9._-]*$/i).test(url.hostname)) return null;
    const hostname = ipv6 ? `"${url.hostname}"` : url.hostname;
    const apiHost = ipv6 ? `"${url.host}"` : url.host;
    return `glab auth login --hostname ${hostname}${url.port ? ` --api-host ${apiHost}` : ""} --api-protocol ${url.protocol.slice(0, -1)}`;
  } catch { return null; }
}

const GLAB_INSTANCES = "gitkit.glab.instances";
const LEGACY_INSTANCE = "gitkit.glab.instance";

// The first origin owns the inbox. Git operations always match the remote independently.
export function readGlabInstances(): string[] {
  try {
    const saved = localStorage.getItem(GLAB_INSTANCES);
    const rows: unknown = saved == null ? [localStorage.getItem(LEGACY_INSTANCE)] : JSON.parse(saved);
    if (!Array.isArray(rows)) return [];
    const origins = new Map<string, string>();
    for (const row of rows) {
      if (typeof row !== "string" || !glabLoginCommand(row)) continue;
      const url = new URL(row);
      if (!origins.has(url.hostname)) origins.set(url.hostname, url.origin);
    }
    return [...origins.values()];
  } catch { return []; }
}

export function saveGlabInstances(instances: string[]) {
  localStorage.setItem(GLAB_INSTANCES, JSON.stringify(instances));
  localStorage.removeItem(LEGACY_INSTANCE);
  window.dispatchEvent(new Event("gitkit-credentials-changed"));
}

export function matchGlabInstance(remoteUrl: string, instances = readGlabInstances()): string | undefined {
  if (/^https?:\/\//i.test(remoteUrl)) {
    try {
      const origin = new URL(remoteUrl).origin;
      return instances.find(instance => instance === origin);
    } catch { return undefined; }
  }
  return instances.find(instance => requestRepository(remoteUrl, instance));
}

/** An explicit server change keeps only the project path, never user info or query parameters. */
export function glabCloneTarget(remote: string, selected?: string) {
  try {
    const url = new URL(remote);
    if (!/^https?:$/.test(url.protocol) || !glabLoginCommand(selected ?? url.origin) || !requestRepository(remote, url.origin)) return null;
    const origin = selected ? new URL(selected).origin : url.origin;
    return { origin, url: selected ? origin + url.pathname : remote };
  } catch { return null; }
}
