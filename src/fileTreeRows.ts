interface Folder<T> {
  path: string;
  children: Entry<T>[];
  count: number;
}
type Entry<T> = T | Folder<T>;

interface TreeRow<T> {
  entry: Entry<T>;
  name: string;
  parent: string;
  level: number;
  position: number;
  siblings: number;
}

export function buildFileTree<T extends { path: string }>(files: T[]) {
  const roots: Entry<T>[] = [];
  const folders = new Map<string, Folder<T>>();
  for (const file of files) {
    let children = roots;
    let path = "";
    for (const segment of file.path.replace(/\/$/, "").split("/").slice(0, -1)) {
      // A commit can replace a file with a directory of the same name.
      path += segment + "/";
      let folder = folders.get(path);
      if (!folder) {
        folder = { path, children: [], count: 0 };
        folders.set(path, folder);
        children.push(folder);
      }
      folder.count++;
      children = folder.children;
    }
    children.push(file);
  }

  const rows: TreeRow<T>[] = [];
  const folderPaths: string[] = [];
  function visit(entries: Entry<T>[], parent: string, level: number) {
    entries.forEach((entry, index) => {
      // Show a chain such as config/src/main/res as one expandable row.
      while ("children" in entry && entry.children.length === 1 && "children" in entry.children[0]) {
        entry = entry.children[0];
      }
      const name = entry.path.slice(parent.length).replace(/\/$/, "");
      rows.push({ entry, name, parent, level, position: index + 1, siblings: entries.length });
      if ("children" in entry) {
        folderPaths.push(entry.path);
        visit(entry.children, entry.path, level + 1);
      }
    });
  }
  visit(roots, "", 1);
  return { rows, folderPaths };
}

export function visibleFileTreeRows<T extends { path: string }>(rows: TreeRow<T>[], collapsed: ReadonlySet<string>) {
  let collapsedLevel = Infinity;
  return rows.filter(({ entry, level }) => {
    if (level > collapsedLevel) return false;
    collapsedLevel = collapsed.has(entry.path) ? level : Infinity;
    return true;
  });
}
