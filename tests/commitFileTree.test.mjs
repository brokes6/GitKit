import test from "node:test";
import assert from "node:assert/strict";
import { buildFileTree, visibleFileTreeRows } from "../src/fileTreeRows.ts";

test("compact folders keep same-named resources attached to their original changes", () => {
  const root = "config/src/main/res/";
  const files = [
    { path: root + "values/strings.xml", status: "modified" },
    { path: root + "values-en/strings.xml", status: "added" },
    { path: "README.md", status: "modified" },
  ];
  const { rows, folderPaths } = buildFileTree(files);
  assert.deepEqual(folderPaths, [root, root + "values/", root + "values-en/"]);
  assert.equal(rows[0].name, "config/src/main/res");
  assert.equal(rows[0].entry.count, 2);
  const visible = visibleFileTreeRows(rows, new Set([root + "values/"]));
  assert.deepEqual(visible.map(row => row.name), ["config/src/main/res", "values", "values-en", "strings.xml", "README.md"]);
  assert.equal(visible[3].entry, files[1]);
  assert.equal(visible[3].parent, root + "values-en/");
  assert.deepEqual(visibleFileTreeRows(rows, new Set(folderPaths)).map(row => row.entry.path), [root, "README.md"]);
});

test("a deleted file and a new directory of the same name can coexist in a commit", () => {
  const files = [
    { path: "settings", status: "deleted" },
    { path: "settings/default.json", status: "added" },
  ];
  const { rows } = buildFileTree(files);
  assert.deepEqual(rows.map(row => row.entry.path), ["settings", "settings/", "settings/default.json"]);
  const visible = visibleFileTreeRows(rows, new Set(["settings/"]));
  assert.equal(visible[0].entry, files[0]);
  assert.equal(visible.length, 2);
});

test("an untracked directory reported as a single path remains an actionable workspace entry", () => {
  const file = { path: "vendor/embedded/", status: "untracked", staged: false };
  const { rows, folderPaths } = buildFileTree([file]);
  assert.deepEqual(folderPaths, ["vendor/"]);
  assert.deepEqual(rows.map(row => row.name), ["vendor", "embedded"]);
  assert.equal(rows[1].entry, file);
});
