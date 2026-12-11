import test from "node:test";
import assert from "node:assert/strict";
import { buildDiffView, parseDiffRows, readDiffPreview } from "../src/diffRows.ts";

const changed = row => (row.marks ?? []).filter(mark => mark.exact).map(mark => row.text.slice(mark.start, mark.end));
const context = row => (row.marks ?? []).filter(mark => !mark.exact).map(mark => row.text.slice(mark.start, mark.end));

test("the preview cap excludes a trailing newline and working-tree totals include the whole patch", () => {
  assert.deepEqual(readDiffPreview("+one\n-two\n", 2, true),
    { lines: ["+one", "-two"], truncated: false, additions: 1, deletions: 1 });
  assert.deepEqual(readDiffPreview("+one\n-two\n\n+three\n-four", 2, true),
    { lines: ["+one", "-two"], truncated: true, additions: 2, deletions: 2 });
  assert.deepEqual(readDiffPreview("\n", 2).lines, [""]);
  assert.deepEqual(readDiffPreview("", 2).lines, []);
  assert.equal(readDiffPreview("+one\n-two\n\n", 2).truncated, true);
});

test("later rewrite blocks retain every line in order when line matching reaches its file budget", () => {
  const lines = [];
  for (let block = 0; block < 4; block++) {
    lines.push("@@ -1,60 +1,56 @@");
    for (let i = 0; i < 60; i++) lines.push("-const oldValue" + i + " = 1;");
    for (let i = 0; i < 56; i++) lines.push("+const newValue" + i + " = 2;");
  }
  const { pairs, rows } = buildDiffView(lines);
  for (const [side, kind] of [["left", "del"], ["right", "add"]]) {
    const indices = pairs.map(pair => pair[side]).filter(index => index !== null && rows[index].kind === kind);
    assert.deepEqual(indices, rows.flatMap((row, index) => row.kind === kind ? [index] : []));
  }
});

test("the changed Git date placeholder stays readable down to the changed letter", () => {
  const { rows, pairs } = buildDiffView(["@@ -2815,2 +2815,2 @@",
    "-// reflog subject, %cr = relative date", '-git("--format=%H%x1f%gs%x1f%cr")',
    "+// reflog subject, %cI = ISO 8601 date", '+git("--format=%H%x1f%gs%x1f%cI")']);
  assert.deepEqual(pairs, [{ left: 0, right: 0 }, { left: 1, right: 3 }, { left: 2, right: 4 }]);
  assert.deepEqual(changed(rows[2]), ["r"]);
  assert.deepEqual(context(rows[2]), ["%c"]);
  assert.deepEqual(changed(rows[4]), ["I"]);
  assert.deepEqual([rows[2].oldNo, rows[2].newNo, rows[4].oldNo, rows[4].newNo], [2816, null, null, 2816]);
});

test("a rewritten comment on the same declaration compares on one visual pair", () => {
  const { rows, pairs } = buildDiffView(['-    date: String, // relative, e.g. "2 hours ago"',
    "+    date: String, // ISO 8601, formatted in the interface language"]);
  assert.deepEqual(pairs, [{left: 0, right: 1}]);
  assert.deepEqual(changed(rows[0]), ['relative, e.g. "2 hours ago"']);
  assert.deepEqual(changed(rows[1]), ["ISO 8601, formatted in the interface language"]);
});

test("separate edits leave intervening equal text plain and preserve Unicode boundaries", () => {
  const { rows } = buildDiffView(["-write('🍊', fromPort, 3000);", "+write('🍋', fromPort, 4000);"]);
  assert.deepEqual(changed(rows[0]), ["🍊", "3"]);
  assert.deepEqual(changed(rows[1]), ["🍋", "4"]);
  assert.ok(rows.every(row => (row.marks ?? []).every(mark => !row.text.slice(mark.start, mark.end).includes("fromPort"))));
});

test("inserted and deleted lines leave empty cells beside the correct version", () => {
  const { rows, pairs } = buildDiffView(["@@ -9,4 +19,5 @@", " before",
    "-const delay = 20;", "-return { previous: key };",
    "+/* unnecessary to pair this */", "+const delay = 40;", "+return { updated: key };", " after"]);
  assert.deepEqual(pairs, [{left:0,right:0}, {left:1,right:1}, {left:null,right:4}, {left:2,right:5}, {left:3,right:6}, {left:7,right:7}]);
  assert.deepEqual([rows[7].oldNo,rows[7].newNo], [12,23]);
  const single = buildDiffView(["-erase", " untouched", "+added", "\\ No newline at end of file"]);
  assert.deepEqual(single.pairs, [{left:0,right:null}, {left:1,right:1}, {left:null,right:2}, {left:3,right:3}]);
});

test("hunk gaps, partial replacement blocks and headerless untracked files preserve raw patch coordinates", () => {
  const lines = ["@@ -2805,1 +2805,1 @@", " foo", "@@ -2894,2 +2894,2 @@", "-let a = 1;", "-let b = 1;", "+let a = 2;"];
  const view = buildDiffView(lines);
  assert.equal(view.hunks, 2);
  assert.equal(view.rows[2].skippedLines, 88);
  assert.deepEqual(view.pairs.slice(-2), [{left:3,right:5}, {left:4,right:null}]);
  assert.deepEqual(parseDiffRows(["+a", "+b"]).map(row => [row.oldNo, row.newNo]), [[null,1],[null,2]]);
});

test("a dense patch keeps every raw line but bounds the file-wide highlight work", () => {
  const lines = ["@@ -1,990 +1,990 @@"];
  for (let i = 0; i < 990; i++) lines.push("-" + " abcX".repeat(32) + i, "+" + " abcY".repeat(32) + i);
  const { rows, pairs } = buildDiffView(lines);
  assert.equal(rows.length, 1981);
  assert.equal(pairs.length, 991);
  assert.equal(rows.at(-1).newNo, 990);
  const marks = rows.reduce((total,row) => total + (row.marks?.length ?? 0), 0);
  assert.ok(marks > 0 && marks <= 4096);
});
