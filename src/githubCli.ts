import type { GhAccount } from "./git";

export interface GithubAccount extends GhAccount { id: string; label: string }
const KEY = "gitkit.gh.accounts";

export function ghLoginCommand(instance: string): string | null {
  try {
    const url = new URL(instance);
    if (url.protocol !== "https:" || url.href !== url.origin + "/" || url.port
      || url.hostname === "api.github.com"
      || !url.hostname.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))) return null;
    return `gh auth login --hostname ${url.hostname} --web`;
  } catch { return null; }
}

// Legacy tokens cannot identify a CLI login. Keep their IDs so the user can
// explicitly reconnect each account without losing per-project preferences.
export function migrateGithubAccounts(storage: Storage) {
  const previous = storage.getItem("gitkit.github.accounts");
  const single = storage.getItem("gitkit.github");
  if (previous === null && single === null) return;
  if (storage.getItem(KEY) === null) {
    const parse = (raw: string | null) => { try { return JSON.parse(raw ?? "null"); } catch { return null; } };
    const multi = parse(previous);
    const legacy = parse(single);
    const rows = Array.isArray(multi) ? multi : legacy?.token ? [{ ...legacy, id: "gh-legacy" }] : [];
    const pending = rows.filter(row => row && typeof row.token === "string" && row.token).map((row, i) => ({
      id: String(row.id ?? `gh-${i}`), label: typeof row.label === "string" ? row.label : "",
      url: typeof row.url === "string" && row.url ? row.url : "https://github.com", login: "",
    }));
    storage.setItem(KEY, JSON.stringify(pending));
  }
  storage.removeItem("gitkit.github.accounts");
  storage.removeItem("gitkit.github");
}

export function readGithubAccounts(): GithubAccount[] {
  try {
    const rows = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return rows.filter((row: GithubAccount) => row && typeof row.id === "string" && typeof row.label === "string"
      && typeof row.url === "string" && typeof row.login === "string");
  } catch { return []; }
}

export function saveGithubAccounts(rows: GithubAccount[]) {
  localStorage.setItem(KEY, JSON.stringify(rows.map(({ id, label, url, login }) => ({ id, label, url, login }))));
  window.dispatchEvent(new Event("gitkit-credentials-changed"));
}

export function loadGithubAccounts() {
  return readGithubAccounts().filter(row => row.login && ghLoginCommand(row.url));
}
