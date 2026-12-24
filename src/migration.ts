export interface MigrationPlan {
  repository: string;
  changes: { key: string; before: string; after: string }[];
  original: string;
  migrated: string;
  separate: boolean;
  submodules: boolean;
}
export interface MigrationItem { path: string; plan: MigrationPlan; linked?: string[] }
export interface MigrationRow extends Partial<MigrationItem> {
  path: string;
  selected: boolean;
  verified?: boolean;
  applied?: boolean;
  error?: string;
}

export interface MigrationSources { repository: string; origins: string[] }

// Match the backend: HTTP requires the exact origin, while SSH follows the
// hostname regardless of its port. Count a shared Git config only once.
export function sourceChoices(scans: MigrationSources[], target: string, githubHosts: string[]) {
  const destination = new URL(target);
  const excluded = new Set([destination.hostname, "github.com", ...githubHosts]);
  const sources = new Map<string, Set<string>>();
  for (const { repository, origins } of scans) {
    for (const origin of origins) {
      const url = new URL(origin);
      if (excluded.has(url.hostname) || (destination.protocol === "http:" && url.protocol === "https:")) continue;
      const repos = sources.get(origin) ?? new Set<string>();
      repos.add(repository);
      sources.set(origin, repos);
    }
  }
  const covered = new Set<string>();
  for (const [origin, repos] of sources) {
    if (origin.startsWith("ssh://")) continue;
    const ssh = "ssh://" + new URL(origin).hostname;
    for (const id of sources.get(ssh) ?? []) repos.add(id);
    covered.add(ssh);
  }
  return [...sources].filter(([source]) => !covered.has(source))
    .map(([source, repos]) => ({ source, count: repos.size }))
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}

// A linked checkout cannot be excluded independently of the main worktree.
export function groupWorktrees(rows: MigrationRow[]) {
  const grouped = new Map<string, MigrationRow>();
  const result: MigrationRow[] = [];
  for (const row of rows) {
    const id = row.plan?.repository;
    const existing = id && grouped.get(id);
    if (existing) {
      (existing.linked ??= []).push(row.path);
    } else {
      const copy = { ...row };
      if (id) grouped.set(id, copy);
      result.push(copy);
    }
  }
  return result;
}
export interface Backup {
  source: string;
  target: string;
  before: string[];
  after: string[];
  items: MigrationItem[];
  date: number;
  repositoriesOnly?: boolean;
}

const key = "gitkit.glab.migrations";
export function backups(): Backup[] {
  const data = JSON.parse(localStorage.getItem(key) ?? "[]");
  if (!Array.isArray(data)) throw new Error("Invalid migration history");
  return data;
}

export function saveBackups(history: Backup[]) {
  localStorage.setItem(key, JSON.stringify(history));
}

// Preserve the inbox slot and keep both hosts available for partial moves.
export function movedInstances(before: string[], source: string, target: string, complete: boolean) {
  return [...new Set(before.flatMap(url => url !== source ? [url] : complete ? [target] : [target, source]))];
}

export function restoredInstances(current: string[], backup: Backup, complete: boolean) {
  if (complete && JSON.stringify(current) === JSON.stringify(backup.after)) return backup.before;
  // Don't undo later edits to unrelated accounts or an explicit inbox change.
  return [...new Set([...current, backup.source])];
}

export async function inBatches<T>(items: T[], visit: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(items.length, 4) }, async () => {
    while (i < items.length) await visit(items[i++]);
  }));
}
