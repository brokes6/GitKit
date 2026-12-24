import test from "node:test";
import assert from "node:assert/strict";
import { setCurrentLanguage } from "../src/i18n.ts";
import { statusMenuModel } from "../src/useStatusMenu.ts";

const idle = { busy: false, hasProjects: true, progress: null };

test("the menu allows opening a first project but only checks configured repositories", () => {
  const empty = statusMenuModel({ ...idle, hasProjects: false });
  assert.equal(empty.canOpen, true);
  assert.equal(empty.canCheck, false);
  assert.equal(statusMenuModel(idle).canCheck, true);
  const busy = statusMenuModel({ ...idle, busy: true });
  assert.equal(busy.canOpen, false);
  assert.equal(busy.canCheck, false);
});

test("checking and sleeping prevent duplicate checks without exposing project names", () => {
  const progress = { current: 2, total: 4, project: "private-repo", paused: false };
  const active = statusMenuModel({ ...idle, progress });
  assert.equal(active.canCheck, false);
  assert.equal(active.check, "正在检查项目 3/4");
  assert.doesNotMatch(JSON.stringify(active), /private-repo/);
  const paused = statusMenuModel({ ...idle, progress: { ...progress, paused: true } });
  assert.equal(paused.canCheck, false);
  assert.equal(paused.check, "项目检查已暂停");
});

test("the status menu follows the GitKit language including its native show and quit actions", () => {
  globalThis.localStorage = { setItem() {} };
  globalThis.document = { documentElement: {} };
  try {
    assert.equal(statusMenuModel(idle).show, "显示 GitKit");
    setCurrentLanguage("en");
    assert.deepEqual(statusMenuModel(idle), {
      show: "Show GitKit", open: "Open Project…", check: "Check for Project Updates",
      mcp: "MCP Server…", settings: "Settings…", quit: "Quit GitKit",
      canOpen: true, canCheck: true,
    });
  } finally {
    setCurrentLanguage("zh-CN");
    delete globalThis.localStorage;
    delete globalThis.document;
  }
});
