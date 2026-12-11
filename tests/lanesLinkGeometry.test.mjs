import test from "node:test";
import assert from "node:assert/strict";
import { dockGutterPath, dockPoint, facingEdges, gutterPath, linkPath, rowAnchor } from "../src/lanes/linkGeometry.ts";

const rect = (left, right, top, bottom) => ({ left, right, top, bottom });

test("uses facing card edges in both lane orders", () => {
  const left = rect(10, 110, 0, 200);
  const right = rect(140, 240, 0, 200);
  assert.deepEqual(facingEdges(left, right), [110, 140]);
  assert.deepEqual(facingEdges(right, left), [140, 110]);
});

test("keeps a visible row at its vertical centre", () => {
  const viewport = rect(0, 100, 20, 120);
  assert.deepEqual(rowAnchor(100, rect(0, 100, 20, 40), viewport), { x: 100, y: 30, clipped: null });
  assert.deepEqual(rowAnchor(100, rect(0, 100, 120, 140)), { x: 100, y: 130, clipped: null });
});

test("clamps fully and partially clipped rows to their scroll edge", () => {
  const viewport = rect(0, 100, 20, 120);
  for (const [top, bottom] of [[-20, 0], [15, 45]]) {
    assert.deepEqual(rowAnchor(100, rect(0, 100, top, bottom), viewport), { x: 100, y: 20, clipped: "up" });
  }
  for (const [top, bottom] of [[140, 160], [100, 125]]) {
    assert.deepEqual(rowAnchor(100, rect(0, 100, top, bottom), viewport), { x: 100, y: 120, clipped: "down" });
  }
});

test("clamps a row clipped at both edges toward its centre", () => {
  const viewport = rect(0, 100, 20, 120);
  assert.deepEqual(rowAnchor(100, rect(0, 100, 0, 125), viewport), { x: 100, y: 20, clipped: "up" });
  assert.deepEqual(rowAnchor(100, rect(0, 100, 15, 140), viewport), { x: 100, y: 120, clipped: "down" });
});

test("projects the lane centre onto the dock's top edge", () => {
  const dock = rect(40, 220, 260, 300);
  assert.deepEqual(dockPoint(rect(60, 160, 0, 200), dock), { x: 110, y: 260 });
  assert.deepEqual(dockPoint(rect(0, 60, 0, 200), dock), { x: 40, y: 260 });
  assert.deepEqual(dockPoint(rect(200, 280, 0, 200), dock), { x: 220, y: 260 });
});

test("uses horizontal lane tangents and vertical dock tangents", () => {
  const from = { x: 10, y: 40 };
  const to = { x: 30, y: 80 };
  assert.equal(linkPath(from, to), "M 10 40 C 21 40 19 80 30 80");
  assert.equal(linkPath(to, from), "M 30 80 C 19 80 21 40 10 40");
  assert.equal(linkPath(from, to, true), "M 10 40 C 10 62 30 58 30 80");
});

test("adjacent lanes connect directly; a skipped lane is bypassed above or below the cards", () => {
  const [left, middle, right] = [rect(10, 110, 30, 200), rect(124, 224, 30, 200), rect(238, 338, 30, 200)];
  const low = { x: 110, y: 160 }, high = { x: 238, y: 60 };
  const adjacent = { x: 124, y: 75 };
  assert.equal(gutterPath(low, adjacent, [left, middle, right]), linkPath(low, adjacent));
  const topRoute = gutterPath(low, high, [left, middle, right]);
  assert.match(topRoute, /Q 117 25 /);
  assert.match(topRoute, /Q 231 25 /);
  const bottomRoute = gutterPath({ x: 238, y: 190 }, low, [right, left, middle]);
  assert.match(bottomRoute, /Q 231 206 /);
  assert.match(bottomRoute, /Q 117 206 /);
});

test("a hidden trunk is reached around the source card and then from above the dock", () => {
  const path = dockGutterPath({ x: 20, y: 42 }, { x: 80, y: 224 }, rect(20, 130, 30, 200));
  assert.match(path, /Q 14 42 /);
  assert.match(path, /Q 14 212 /);
  assert.match(path, /L 80 224$/);
});
