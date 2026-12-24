import test from "node:test";
import assert from "node:assert/strict";
import { movedInstances, restoredInstances, inBatches, saveBackups, backups, sourceChoices } from "../src/migration.ts";

const source = "https://old.example", target = "https://new.example", other = "https://other.example";
test("discover an unlinked previous host, including SSH and shared checkouts without duplicate counts", () => {
  const http = "http://old.example", ssh = "ssh://old.example";
  const rows = [
    { repository: "one", origins: [http, ssh] },
    { repository: "one", origins: [http] },
    { repository: "two", origins: [ssh] },
    { repository: "three", origins: [target, "ssh://new.example", "https://github.com", "ssh://enterprise.example"] },
    { repository: "four", origins: ["ssh://other.example"] },
  ];
  assert.deepEqual(sourceChoices(rows, target, ["enterprise.example"]), [
    { source: http, count: 2 }, { source: "ssh://other.example", count: 1 },
  ]);
});
test("keep distinct origins separate and never offer an HTTPS downgrade", () => {
  const rows = [
    { repository: "one", origins: [source, source + ":8080"] },
    { repository: "two", origins: ["ssh://old.example"] },
  ];
  assert.deepEqual(sourceChoices(rows, target, []), [{ source, count: 2 }, { source: source + ":8080", count: 2 }]);
  assert.deepEqual(sourceChoices(rows, "http://new.example", []), [{ source: "ssh://old.example", count: 1 }]);
});
test("full and partial moves preserve the inbox slot and existing connections", () => {
  assert.deepEqual(movedInstances([other, source], source, target, true), [other, target]);
  assert.deepEqual(movedInstances([source, other, target], source, target, false), [target, source, other]);
  assert.deepEqual(movedInstances([target, source], source, target, true), [target]);
});
test("undo restores original order without overwriting later instance edits", () => {
  const backup = { before: [source, other], after: [target, other], source, target };
  assert.deepEqual(restoredInstances([target, other], backup, true), [source, other]);
  assert.deepEqual(restoredInstances([target, other], backup, false), [target, other, source]);
  assert.deepEqual(restoredInstances([other, target], backup, true), [other, target, source]);
});
test("persisted records survive reload and storage errors stop pending writes", () => {
  let saved;
  globalThis.localStorage = { getItem: () => saved, setItem: (_, value) => { saved = value; } };
  try {
    assert.deepEqual(backups(), []);
    const record = { source, target, items: [{ path: "/tmp/repo", plan: { changes: [] } }] };
    saveBackups([record]);
    assert.deepEqual(backups(), [record]);
    globalThis.localStorage.setItem = () => { throw new Error("full"); };
    assert.throws(() => saveBackups([]), /full/);
    assert.deepEqual(backups(), [record]);
  } finally { delete globalThis.localStorage; }
});
test("scan caps parallel Git operations and visits each project once", async () => {
  let running = 0, peak = 0;
  const visited = [], paths = Array.from({length: 12}, (_, i) => i);
  await inBatches(paths, async path => {
    visited.push(path);
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setImmediate(resolve));
    running--;
  });
  assert.equal(peak, 4);
  assert.deepEqual(visited, paths);
});
test("worktrees sharing config are selected as a single migration unit", async () => {
  const { groupWorktrees } = await import("../src/migration.ts");
  const plan = { repository: "common" };
  const rows = groupWorktrees([{ path: "a", plan }, { path: "b", plan }, { path: "c", error: "offline" }]);
  assert.deepEqual(rows, [{ path: "a", linked: ["b"], plan }, { path: "c", error: "offline" }]);
});
