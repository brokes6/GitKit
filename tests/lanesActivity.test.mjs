import assert from "node:assert/strict";
import test from "node:test";
import { laneActivity } from "../src/lanes/laneActivity.ts";

const idle = { head: "a", ahead: 0, behind: 0, current: false, requested: false };

test("initial display and identical refreshes leave the lane still", () => {
  assert.equal(laneActivity(undefined, idle), null);
  assert.equal(laneActivity(idle, { ...idle }), null);
});

test("checkout animates only the newly current branch", () => {
  const current = { ...idle, current: true };
  assert.equal(laneActivity(idle, current), "bloom");
  assert.equal(laneActivity(current, idle), null);
});

test("incoming commits, push and rewind move the tint without a success surge", () => {
  assert.equal(laneActivity(idle, { ...idle, behind: 2 }), "bloom");
  assert.equal(laneActivity({ ...idle, ahead: 1 }, idle), "bloom");
  assert.equal(laneActivity({ ...idle, ahead: 1, head: "b" }, idle), "bloom");
});

test("commit, completed pull and first request retain the rail surge", () => {
  assert.equal(laneActivity(idle, { ...idle, head: "b", ahead: 1 }), "surge");
  assert.equal(laneActivity({ ...idle, behind: 1 }, { ...idle, head: "b" }), "surge");
  assert.equal(laneActivity(idle, { ...idle, requested: true }), "surge");
});
