import assert from "node:assert/strict";
import test from "node:test";
import { previewColumn, previewPosition } from "../src/lanes/previewPlacement.ts";

const lane = { left: 20, right: 362, top: 72, bottom: 680 };
const row = { ...lane, top: 200, bottom: 236 };

test("preview stays outside the source lane, including edge and narrow columns", () => {
  assert.deepEqual(previewColumn(lane, 1440), { side: "right", left: 368, width: 432 });
  assert.deepEqual(previewColumn({ ...lane, left: 1050, right: 1420 }, 1440),
    { side: "left", left: 612, width: 432 });
  assert.deepEqual(previewColumn(lane, 700), { side: "right", left: 368, width: 322 });
  assert.deepEqual(previewColumn({ ...lane, left: 342, right: 680 }, 700),
    { side: "left", left: 10, width: 326 });
});

test("preview keeps its top across nearby commits and stays clear of the dock", () => {
  const initial = previewPosition(row, lane, 240, "right");
  assert.equal(initial.top, row.top);
  assert.equal(previewPosition({ ...row, top: 236, bottom: 272 }, lane, 260, "right", initial.top).top, initial.top);
  const end = previewPosition({ ...row, top: 620, bottom: 656 }, lane, 240, "right", initial.top);
  assert.equal(end.top + 240, lane.bottom);
  const tall = previewPosition(row, lane, 1100, "left");
  assert.equal(tall.top, lane.top);
  assert.equal(tall.top + tall.maxHeight, lane.bottom);
});

test("a single lane falls back above or below without hiding the selected commit", () => {
  assert.deepEqual(previewColumn(lane, 382), { side: null, left: 10, width: 362 });
  const below = previewPosition(row, lane, 300, null);
  assert.ok(below.top > row.bottom);
  const above = previewPosition({ ...row, top: 540, bottom: 576 }, lane, 800, null);
  assert.equal(above.side, "above");
  assert.ok(above.top + above.maxHeight < 540);
  assert.equal(above.top, lane.top);
});
