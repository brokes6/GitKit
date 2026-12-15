import test from "node:test";
import assert from "node:assert/strict";
import { buildStackModel, remoteLaneId } from "../src/lanes/stackModel.ts";
import { buildLaneViews, laneLinks, selectLaneIds, touchesCommit } from "../src/lanes/laneLayout.ts";

const c = (hash, parents = [], minutesAgo = 0) => ({
  hash, short: hash, message: hash, author: "T", initials: "T", color: "#000",
  date: new Date(Date.UTC(2026, 8, 1) - minutesAgo * 60000).toISOString(), parents,
});
const b = (name, head, extra = {}) => ({ name, head, current: false, ahead: 0, behind: 0, ...extra });

// main: m1 ← m2 ← m3
// feat (from m2): f1 ← f2;  ui (stacked on feat): u1;  fix (from m3): x1;  old (from m1): o1; docs (merged, at m3)
const commits = [
  c("u1", ["f2"], 1), c("x1", ["m3"], 5), c("f2", ["f1"], 10), c("f1", ["m2"], 20),
  c("m3", ["m2"], 30), c("o1", ["m1"], 90), c("m2", ["m1"], 100), c("m1", [], 200),
];
const branches = [
  b("main", "m3"), b("feat", "f2"), b("ui", "u1", { current: true }), b("fix", "x1"), b("old", "o1"), b("docs", "m3"),
];
const model = buildStackModel(branches, commits);

test("tracing a commit matches its lane as well as its hash", () => {
  const merge = { from: { lane: "main", hash: "m1" }, to: { lane: "topic", hash: "f1" } };
  assert.ok(touchesCommit(merge, "main", "m1"));
  assert.ok(touchesCommit(merge, "topic", "f1"));
  assert.equal(touchesCommit(merge, "copy", "f1"), false);
  assert.equal(touchesCommit({ from: { lane: "topic", fork: true }, to: { dock: true } }, "topic", "f1"), false);
});

test("lanes: current, its parent, then the two most recent others", () => {
  const picks = selectLaneIds(model, { count: 4, current: "ui" });
  assert.deepEqual(picks, [
    { id: "ui", role: "current" }, { id: "feat", role: "parent" },
    { id: "fix", role: "recent" }, { id: "main", role: "recent" },
  ]);
});

test("a trunk-based current branch gets the trunk as its parent lane", () => {
  const picks = selectLaneIds(model, { count: 4, current: "fix" });
  assert.deepEqual(picks.slice(0, 2), [{ id: "fix", role: "current" }, { id: "main", role: "parent" }]);
  assert.deepEqual(picks.slice(2).map((p) => p.id), ["ui", "feat"]);
});

test("explicitly showing a remote reads its tip and keeps a same-named local lane distinct", () => {
  const name = "origin/topic";
  const remote = remoteLaneId(name);
  const model = buildStackModel([b("main", "m3"), b(name, "f2"), b(name, "x1", { isRemote: true })], commits);
  assert.ok(!selectLaneIds(model, { count: 4, current: "main" }).some(pick => pick.id === remote));

  const picks = selectLaneIds(model, { count: 4, current: "main", pins: { 2: remote } });
  const views = buildLaneViews(model, picks);
  assert.equal(views.find(view => view.id === name).branch.head, "f2");
  const preview = views.find(view => view.id === remote);
  assert.deepEqual(preview.rows.map(commit => commit.hash), ["x1", "m3", "m2", "m1"]);
  assert.equal(preview.branch.name, name);
  assert.ok(preview.branch.isRemote);
});

test("a fetched MR shows up on the target before local sync and only once after sync", () => {
  for (const target of ["main", "test"]) {
    const history = [c("merge", ["base", "feature"]), c("feature", ["base"]), c("base")];
    const view = synced => {
      const refs = [b(target, synced ? "merge" : "base", { upstream: "origin/" + target, behind: synced ? 0 : 2 }),
        b("origin/" + target, "merge", { isRemote: true }), b("topic", "feature", { current: true })];
      if (target !== "main") refs.unshift(b("main", "base"));
      return buildLaneViews(buildStackModel(refs, history), [{ id: target, role: "parent" }])[0];
    };
    const fetched = view(false), synced = view(true);
    assert.equal(fetched.rows[0]?.hash, "merge");
    assert.equal(fetched.branch.head, "base");
    assert.equal(fetched.incoming, 1);
    assert.equal(synced.incoming, 0);
    assert.deepEqual(fetched.rows.map(c => c.hash), synced.rows.map(c => c.hash));
  }
});

test("a remote merge can link directly to a local tip outside the history page", () => {
  const refs = [b("main", "old", { upstream: "origin/main", behind: 2 }), b("origin/main", "merge", { isRemote: true })];
  const model = buildStackModel(refs, [c("merge", ["old", "feature"]), c("feature", ["old"])]);
  const [target] = buildLaneViews(model, [{ id: "main", role: "parent" }]);
  assert.equal(target.rows[0]?.hash, "merge");
  assert.equal(target.incoming, 1);
});

test("only a verified upstream continuation is prepended to local rows", () => {
  for (const [ahead, upstreamTip, expected] of [[0, "new", ["new", "local"]], [1, "side", ["local"]], [0, "side", ["local"]]]) {
    const refs = [b("main", "base"), b("topic", "local", { upstream: "team/topic", ahead, behind: 1 }),
      b("team/topic", upstreamTip, { isRemote: true }), b("origin/topic", "side", { isRemote: true })];
    const history = [c("new", ["local"]), c("local", ["base"]), c("side", ["base"]), c("base")];
    const [lane] = buildLaneViews(buildStackModel(refs, history), [{ id: "topic", role: "current" }]);
    assert.deepEqual(lane.rows.map(row => row.hash), expected);
  }
});

test("on the trunk, the other three lanes are the most recent branches; ones sitting on a trunk commit go last", () => {
  const picks = selectLaneIds(model, { count: 4, current: "main" });
  assert.deepEqual(picks.map((p) => p.id), ["main", "ui", "fix", "feat"]);
  assert.ok(!picks.some((p) => p.id === "docs"));
});

test("pins override roles at their position; touched branches count as recent", () => {
  const pinned = selectLaneIds(model, { count: 4, current: "ui", pins: { 2: "old" } });
  assert.deepEqual(pinned.map((p) => p.id), ["ui", "feat", "old", "fix"]);
  assert.equal(pinned[2].role, "pinned");
  const touched = selectLaneIds(model, { count: 4, current: "ui", touched: { docs: Date.UTC(2027, 0, 1) } });
  assert.equal(touched[2].id, "docs");
});

test("fork links point at the base lane, fall back to the dock, and merges link rows", () => {
  const views = buildLaneViews(model, selectLaneIds(model, { count: 4, current: "ui" }));
  const links = laneLinks(views, model);
  assert.deepEqual(links.find((l) => l.id === "fork:ui").to, { lane: "feat", hash: "f2" });
  assert.deepEqual(links.find((l) => l.id === "fork:feat").to, { lane: "main", hash: "m2" });
  assert.deepEqual(links.find((l) => l.id === "fork:fix").to, { lane: "main", hash: "m3" });

  // Without the trunk on screen, trunk-based forks drop to the dock.
  const noTrunk = buildLaneViews(model, [{ id: "ui", role: "current" }, { id: "feat", role: "parent" }, { id: "fix", role: "recent" }]);
  assert.deepEqual(laneLinks(noTrunk, model).find((l) => l.id === "fork:fix").to, { dock: true });

  // A feature branch that merged the trunk in: its merge commit links to the trunk row.
  const merged = buildStackModel(
    [b("main", "m3"), b("topic", "fm")],
    [c("fm", ["t1", "m3"], 0), c("t1", ["m1"], 3), c("m3", ["m2"], 30), c("m2", ["m1"], 100), c("m1", [], 200)],
  );
  const mergeViews = buildLaneViews(merged, [{ id: "topic", role: "current" }, { id: "main", role: "parent" }]);
  const merge = laneLinks(mergeViews, merged).find((l) => l.kind === "merge");
  assert.deepEqual(merge && [merge.from, merge.to], [{ lane: "topic", hash: "fm" }, { lane: "main", hash: "m3" }]);
});

test("trunk lane rows reach the deepest fork on screen", () => {
  const views = buildLaneViews(model, [{ id: "main", role: "parent" }, { id: "old", role: "recent" }]);
  assert.ok(views[0].rows.some((r) => r.hash === "m1"));
});

test("a merged branch lists its commits and flow steps, and each visible merge commit links to its row", () => {
  const cc = (hash, parents = [], date = "2026-09-01T00:00:00Z") => ({
    hash, short: hash, message: hash, author: "T", initials: "T", color: "#000", date, parents,
  });
  const commits = [
    cc("M2", ["m1", "f1"], "2026-09-01T03:00:00Z"),
    cc("T3", ["T2", "h1"]), cc("T2", ["T1", "g1"]), cc("T1", ["t1", "f1"], "2026-09-01T01:00:00Z"), cc("t1", ["m1"]),
    cc("f1", ["m1"]), cc("g1", ["m1"]), cc("h1", ["m1"]), cc("m1"),
  ];
  const br = (name, head) => ({ name, head, current: name === "master", ahead: 0, behind: 0 });
  const model = buildStackModel([br("master", "M2"), br("test", "T3"), br("f", "f1")], commits);
  const views = buildLaneViews(model, [{ id: "master", role: "current" }, { id: "f", role: "recent" }, { id: "test", role: "recent" }]);
  const f = views.find((v) => v.id === "f");
  assert.equal(f.merged, true);
  assert.deepEqual(f.flow.map((s) => [s.into, s.merge?.hash ?? null]), [["test", "T1"], ["master", "M2"]]);
  assert.deepEqual(views.find((v) => v.id === "test").flow, []);
  assert.deepEqual(f.rows.map((r) => r.hash), ["f1"]);
  const mergeLinks = laneLinks(views, model).filter((l) => l.kind === "merge" && l.to.lane === "f");
  assert.deepEqual(mergeLinks.map((l) => [l.from, l.to]).sort((a, b) => a[0].lane.localeCompare(b[0].lane)), [
    [{ lane: "master", hash: "M2" }, { lane: "f", hash: "f1" }],
    [{ lane: "test", hash: "T1" }, { lane: "f", hash: "f1" }],
  ]);
  // Its recency counts the latest merge: a freshly merged branch beats an old unmerged one.
  const withOld = buildStackModel([br("master", "M2"), br("test", "T3"), br("f", "f1"), br("old", "o1")],
    [...commits, cc("o1", ["m1"], "2026-08-01T00:00:00Z")]);
  assert.deepEqual(selectLaneIds(withOld, { count: 3, current: "master" }).map((p) => p.id), ["master", "f", "test"]);
});

test("a branch keeps its history and merge links as it advances between merges", () => {
  const history = [
    c("M2", ["M1", "t2"]), c("M1", ["base", "t1"]),
    c("t3", ["t2"]), c("t2", ["t1"]), c("t1", ["base"]), c("base"),
  ];
  for (const [master, tip, rows, merged] of [
    ["M1", "t1", ["t1"], true],
    ["M1", "t2", ["t2", "t1"], false],
    ["M2", "t2", ["t2", "t1"], true],
    ["M2", "t3", ["t3", "t2", "t1"], false],
  ]) {
    const model = buildStackModel([b("master", master), b("test", tip)], history);
    const views = buildLaneViews(model, [{ id: "master", role: "current" }, { id: "test", role: "recent" }]);
    const lane = views[1];
    assert.deepEqual(lane.rows.map(row => row.hash), rows);
    assert.equal(lane.fork.hash, "base");
    assert.equal(lane.fork.behind, merged ? null : master === "M2" ? 2 : 1);
    assert.equal(lane.merged, merged);
    assert.equal(lane.empty, merged);
    assert.equal(lane.flow[0].merge.stale, !merged);
    const links = laneLinks(views, model);
    assert.deepEqual(links.find(l => l.kind === "fork").to, { lane: "master", hash: "base" });
    assert.deepEqual(links.filter(l => l.kind === "merge").map(l => [l.from.hash, l.to.hash]),
      master === "M2" ? [["M2", "t2"], ["M1", "t1"]] : [["M1", "t1"]]);
  }
});

test("a fork on the fetched trunk stays the same before and after syncing master", () => {
  const history = [
    c("M", ["base", "t1"]), c("base", ["old"]), c("old"),
    c("t2", ["t1"]), c("t1", ["base"]),
  ];
  for (const head of ["old", "M"]) {
    const model = buildStackModel([
      b("master", head, { upstream: "origin/master", behind: head === "old" ? 2 : 0 }),
      b("origin/master", "M", { isRemote: true }), b("test", "t2"),
    ], history);
    const [lane] = buildLaneViews(model, [{ id: "test", role: "current" }]);
    assert.deepEqual(lane.rows.map(row => row.hash), ["t2", "t1"]);
    assert.equal(lane.fork.hash, "base");
    assert.equal(lane.merged, false);
  }
});

test("a branch keeps loaded rows when its original fork is outside the page", () => {
  const model = buildStackModel([b("master", "M"), b("test", "t3")], [
    c("M", ["base", "t2"]), c("t3", ["t2"]), c("t2", ["t1"]), c("t1", ["base"]),
  ]);
  const [lane] = buildLaneViews(model, [{ id: "test", role: "current" }]);
  assert.deepEqual(lane.rows.map(row => row.hash), ["t3", "t2", "t1"]);
  assert.equal(lane.fork.hash, null);
  assert.equal(lane.merged, false);
});

test("lane rules from settings: named lists skip missing branches, trunk rule, merged filter", () => {
  const rules = [
    { kind: "current" },
    { kind: "named", names: ["nope", "old"] },
    { kind: "named", names: ["missing"] },
    { kind: "trunk" },
  ];
  const picks = selectLaneIds(model, { count: 4, current: "ui", rules });
  assert.deepEqual(picks, [
    { id: "ui", role: "current" }, { id: "old", role: "named" },
    { id: "fix", role: "recent" }, { id: "main", role: "named" },
  ]);
  // The current branch keeps its rule's lane even when it isn't the first rule.
  const moved = selectLaneIds(model, { count: 3, current: "ui", rules: [{ kind: "trunk" }, { kind: "recent" }, { kind: "current" }] });
  assert.deepEqual(moved.map((p) => p.id), ["main", "fix", "ui"]);
});

test("recent lanes can leave out merged branches", () => {
  const cc = (hash, parents = [], date = "2026-09-01T00:00:00Z") => ({
    hash, short: hash, message: hash, author: "T", initials: "T", color: "#000", date, parents,
  });
  const commits = [cc("M2", ["m1", "f1"], "2026-09-02T00:00:00Z"), cc("f1", ["m1"], "2026-09-01T12:00:00Z"),
    cc("o1", ["m1"], "2026-08-01T00:00:00Z"), cc("m1", [], "2026-07-01T00:00:00Z")];
  const br = (name, head) => ({ name, head, current: name === "master", ahead: 0, behind: 0 });
  const m = buildStackModel([br("master", "M2"), br("f", "f1"), br("old", "o1")], commits);
  assert.deepEqual(selectLaneIds(m, { count: 2, current: "master" }).map((p) => p.id), ["master", "f"]);
  assert.deepEqual(selectLaneIds(m, { count: 2, current: "master", includeMerged: false }).map((p) => p.id), ["master", "old"]);
});
