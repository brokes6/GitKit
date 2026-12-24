import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { requestRepository } from "../src/branchRequest.ts";

const app = ts.createSourceFile("App.tsx", readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = [];
function visit(node) {
  if (ts.isVariableDeclaration(node) && [
    "reviewRefreshes", "refreshReviewRemote", "confirmedReviews", "syncReviewedMerge", "reviewedSummary", "mergeReviewedRequest",
  ].includes(node.name.getText(app))) {
    declarations.push("const " + node.getText(app) + ";");
  }
  if (ts.isExpressionStatement(node) && node.getText(app).startsWith("useEffect(") && node.getText(app).includes("confirmedReviews.values()")) {
    declarations.push(node.getText(app));
  }
  ts.forEachChild(node, visit);
}
visit(app);
const code = ts.transpileModule(declarations.join("\n") + "\nglobalThis.merge = mergeReviewedRequest; globalThis.refreshRemote = refreshReviewRemote;",
  {compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText;

function harness(state, project = "team/repo", otherRemotes = []) {
  const remote = {name:"origin", url:"git@gitlab.test:team/repo.git"};
  const summary = {id:7, state, projectPathWithNamespace:project, sourceBranch:"topic"};
  const fetched = [], invalidated = [], cleared = [];
  let reloads = 0, reconcile;
  const cache = new Map([["/other", { remotes: otherRemotes }]]);
  cache.delete = p => invalidated.push(p);
  const context = {
    mr:{snapshot:{instanceUrl:"https://gitlab.test"}, merge:async () => ({state, summary})},
    useCallback:fn => fn, useMemo:read => read(), useRef:current => ({ current }),
    useEffect: effect => { reconcile = effect; effect(); }, path:"/repo",
    projects:[{ path:"/repo" }, { path:"/other" }], remotes:[remote], prUrl:remote.url, requestRepository,
    currentRequest:{refresh() {}},
    invoke:async (command, args) => fetched.push([command, args.path, args.remote, args.ghAccount]),
    refreshLaneRequest:(...args) => cleared.push(args),
    realCache:{current:cache}, activePathRef:{current:"/repo"}, setReloadTick:() => reloads++,
  };
  runInNewContext(code, context);
  return {context, fetched, cleared, invalidated, reloads:() => reloads, reconcile};
}

test("detail merge updates the source badge, then reloads refs once for the reviewed repository", async () => {
  const h = harness("merged");
  await h.context.merge({});
  await h.context.merge({});
  assert.deepEqual(h.fetched, [["git_refresh_remote_branches","/repo","origin",null]]);
  assert.deepEqual(h.cleared, [["topic",7]]);
  assert.deepEqual(h.invalidated, ["/repo"]);
  assert.equal(h.reloads(), 1);
});

test("unconfirmed and unrelated merges never apply a repository refresh", async () => {
  for (const h of [harness("pending"), harness("uncertain"), harness("merged", "other/repo")]) {
    await h.context.merge({});
    assert.deepEqual(h.fetched, []);
    assert.deepEqual(h.cleared, []);
  }
  const h = harness("merged");
  h.context.activePathRef.current = "/other";
  await h.context.merge({});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.invalidated, ["/repo"]);
  assert.equal(h.reloads(), 0);
});

test("a merge from the all-projects inbox refreshes the matching open project", async () => {
  const h = harness("merged", "other/repo", [{ name: "upstream", url: "git@gitlab.test:other/repo.git" }]);
  await h.context.merge({});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.fetched, [["git_refresh_remote_branches", "/other", "upstream", null]]);
  assert.deepEqual(h.cleared, []);
  assert.deepEqual(h.invalidated, ["/other"]);
  assert.equal(h.reloads(), 0);
});

test("a confirmed merge still refreshes an inbox project first loaded after the drawer closes", async () => {
  const h = harness("merged", "other/repo");
  await h.context.merge({});
  assert.deepEqual(h.fetched, []);
  h.context.realCache.current.set("/other", {
    remotes: [{ name: "upstream", url: "git@gitlab.test:other/repo.git" }],
  });
  h.reconcile();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.fetched, [["git_refresh_remote_branches", "/other", "upstream", null]]);
});

test("a change during a remote fetch schedules one follow-up fetch", async () => {
  const h = harness("merged");
  const remote = { name: "origin", url: "git@gitlab.test:team/repo.git" };
  let finishFirst;
  let fetches = 0;
  h.context.invoke = () => ++fetches === 1 ? new Promise(resolve => { finishFirst = resolve; }) : Promise.resolve();
  const first = h.context.refreshRemote("/repo", remote, null);
  await new Promise(resolve => setImmediate(resolve));
  const followUp = h.context.refreshRemote("/repo", remote, null);
  assert.equal(h.context.refreshRemote("/repo", remote, null), followUp);
  assert.equal(fetches, 1);
  finishFirst();
  await Promise.all([first, followUp]);
  assert.equal(fetches, 2);
  assert.equal(h.reloads(), 2);
});

const laneHook = ts.transpileModule(readFileSync(new URL("../src/lanes/useLaneRequests.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

test("a previously open lane request ending after focus refresh triggers a remote read", async () => {
  const topic = { id: 42, source: "topic" };
  const ended = [];
  let onFocus, reply = [topic];
  const exports = {};
  runInNewContext(laneHook, {
    exports,
    require: name => name === "react" ? {
      useMemo: read => read(), useCallback: cb => cb, useRef: current => ({ current }),
      useReducer: () => [0, () => {}], useEffect: effect => effect(),
    } : {
      lookupBranchRequest: async () => {
        if (reply instanceof Error) throw reply;
        return { requests: reply };
      },
    },
    window: { addEventListener: (_name, handler) => { onFocus = handler; }, setInterval: () => 1 },
  });
  const connection = { provider: "github", remoteUrl: "git@github.com:team/repo.git" };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  exports.useLaneRequests(connection, [{ name: "topic", head: "abc" }], undefined, null,
    (origin, request) => ended.push([origin, request]));
  await settle();
  assert.deepEqual(ended, []);
  reply = new Error("lookup unavailable");
  onFocus();
  await settle();
  assert.deepEqual(ended, []);
  reply = [];
  onFocus();
  await settle();
  assert.deepEqual(ended, [[connection, topic]]);
});

test("identical MR numbers and project paths on different hosts refresh only their own remotes", async () => {
  const h = harness("merged", "team/repo", [{ name: "other", url: "git@other.test:team/repo.git" }]);
  h.context.mr.snapshot.instanceUrl = "https://other.test";
  await h.context.merge({});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.fetched, [["git_refresh_remote_branches","/other","other",null]]);
  h.context.mr.snapshot.instanceUrl = "https://gitlab.test";
  await h.context.merge({});
  assert.deepEqual(h.fetched[1], ["git_refresh_remote_branches","/repo","origin",null]);
});
