import test from "node:test";
import assert from "node:assert/strict";
import { glabCloneTarget, glabLoginCommand, matchGlabInstance, readGlabInstances, requestRepository, saveGlabInstances } from "../src/branchRequest.ts";

test("repository scope is bound to its instance and namespace", () => {
  const instance = "https://git.example:8443/lab";
  assert.equal(requestRepository("https://git.example:8443/lab/org/sub/api.git", instance), "org/sub/api");
  assert.equal(requestRepository("git@git.example:lab/sub/api.git", instance), "lab/sub/api");
  assert.equal(requestRepository("ssh://git@git.example:2222/org/sub/api.git", instance), "org/sub/api");
  assert.equal(requestRepository("https://git.example/lab/org/sub/api.git", instance), null);
  assert.equal(requestRepository("https://git.example:8443/other/org/api.git", instance), null);
  assert.equal(requestRepository("git@other.example:org/sub/api.git", instance), null);
});

test("CLI settings restore the explicit HTTP or HTTPS root and reject other URLs", t => {
  let saved;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: key => key === "gitkit.glab.instance" ? saved : null } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "localStorage", previous); else delete globalThis.localStorage; });
  for (const value of ["http://git.example", "http://git.example:8080", "https://git.example"]) {
    saved = value + "/";
    assert.deepEqual(readGlabInstances(), [value]);
  }
  for (saved of ["http://git.example/subpath", "ssh://git.example", "http://user@git.example"]) {
    assert.deepEqual(readGlabInstances(), []);
  }
});

test("glab sign-in instructions preserve the API endpoint and omit unsafe inputs", () => {
  assert.equal(glabLoginCommand("http://git.example"), "glab auth login --hostname git.example --api-protocol http");
  assert.equal(glabLoginCommand("https://git.example:8443/"), "glab auth login --hostname git.example --api-host git.example:8443 --api-protocol https");
  for (const bad of ["bad", "https://user:password@git.example", "https://git.example/subpath", "https://bad;host", "https://-flag", "https://git.example/?token=x"]) {
    assert.equal(glabLoginCommand(bad), null);
  }
});

test("a legacy connection survives additions, inbox changes and independent disconnects", t => {
  const first = "https://first.test", second = "http://second.test:8080";
  const entries = new Map([["gitkit.glab.instance", first + "/"]]);
  const events = [];
  for (const [key, value] of Object.entries({
    localStorage: { getItem: key => entries.get(key) ?? null, setItem: (k, v) => entries.set(k, v), removeItem: k => entries.delete(k) },
    window: { dispatchEvent: event => events.push(event.type) },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  saveGlabInstances([...readGlabInstances(), second]);
  assert.deepEqual(readGlabInstances(), [first, second]);
  assert.equal(entries.has("gitkit.glab.instance"), false);
  saveGlabInstances([second, first]);
  assert.deepEqual(readGlabInstances(), [second, first]);
  assert.equal(matchGlabInstance("git@first.test:dept/project.git"), first);
  saveGlabInstances([first]);
  assert.equal(matchGlabInstance(second + "/team/app.git"), undefined);
  saveGlabInstances([]);
  assert.deepEqual(readGlabInstances(), []);
  assert.deepEqual(events, Array(4).fill("gitkit-credentials-changed"));
  entries.set("gitkit.glab.instances", JSON.stringify([first + "/", first, "http://first.test:8080", null, "invalid", second, "https://user:pw@other.test"]));
  assert.deepEqual(readGlabInstances(), [first, second]);
});

test("GitLab selection matches the exact HTTP origin or the SSH host, independent of inbox order", () => {
  const origins = ["https://first.test", "http://second.test:8080"];
  const match = url => matchGlabInstance(url, origins);
  assert.equal(match("http://SECOND.test:8080/team/sub/app.git"), origins[1]);
  assert.equal(match("https://first.test/group/app.git"), origins[0]);
  assert.equal(match("git@second.test:team/app.git"), origins[1]);
  assert.equal(match("ssh://git@second.test:22/team/app.git"), origins[1]);
  for (const remote of ["http://first.test", "https://first.test.example", "http://second.test", "https://second.test:8080", "https://other.test"]) {
    assert.equal(match(remote + "/team/app.git"), undefined);
  }
});

test("manual clone selection shows the actual destination and drops credentials and query data", () => {
  const remote = "https://original.test/group/sub/repo.git";
  assert.deepEqual(glabCloneTarget(remote), { origin: "https://original.test", url: remote });
  assert.deepEqual(glabCloneTarget("http://user:secret@original.test/team/app.git?key=private#fragment", "https://other.test:8443"), {
    origin: "https://other.test:8443", url: "https://other.test:8443/team/app.git",
  });
  assert.equal(glabCloneTarget("git@first.test:org/app.git", "https://other.test"), null);
  assert.equal(glabCloneTarget(remote, "https://user@other.test"), null);
});
