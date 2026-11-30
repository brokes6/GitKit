import assert from "node:assert/strict";
import test from "node:test";
import { ghLoginCommand, migrateGithubAccounts, loadGithubAccounts, readGithubAccounts, saveGithubAccounts } from "../src/githubCli.ts";

test("gh browser sign-in command uses only a validated HTTPS instance host", () => {
  assert.equal(ghLoginCommand("https://github.com/"), "gh auth login --hostname github.com --web");
  assert.equal(ghLoginCommand("https://git.corp.test"), "gh auth login --hostname git.corp.test --web");
  for (const url of ["http://github.com", "https://api.github.com", "https://user@git.test", "https://git.test:8443", "https://git.test/api", "https://git.test?x=1", "https://-flag", "https://bad;host"]) {
    assert.equal(ghLoginCommand(url), null);
  }
});

test("relink keeps legacy IDs, strips stored secrets and activates only confirmed CLI accounts", t => {
  const data = new Map();
  const storage = { getItem: key => data.get(key) ?? null, removeItem: key => data.delete(key), setItem: (key, value) => data.set(key, value) };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.localStorage; delete globalThis.window; });
  storage.setItem("gitkit.github", JSON.stringify({ token: "fixture-secret" }));
  migrateGithubAccounts(storage);
  const [single] = readGithubAccounts();
  assert.equal(single.id, "gh-legacy");
  assert.deepEqual(loadGithubAccounts(), []);
  data.clear();
  storage.setItem("gitkit.github.accounts", JSON.stringify([{id:"work", label:"Work", url:"", token:"fixture-secret"}]));
  migrateGithubAccounts(storage);
  const [pending] = readGithubAccounts();
  assert.deepEqual(pending, { id:"work", label:"Work", url:"https://github.com", login:"" });
  assert.ok(!Array.from(data.values()).join("").includes("fixture-secret"));
  saveGithubAccounts([{...pending, login:"alice", token:"unexpected-secret"}]);
  migrateGithubAccounts(storage);
  assert.deepEqual(loadGithubAccounts(), [{...pending, login:"alice"}]);
  assert.ok(!Array.from(data.values()).join("").includes("unexpected-secret"));
});
