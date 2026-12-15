import assert from "node:assert/strict";
import test from "node:test";
import { connectionMessage, readProfile, saveProfile, networkHint, statusFor } from "../src/instanceConnection.ts";
import { setCurrentLanguage } from "../src/i18n.ts";

const url = "https://team.example:8443";
const vpn = { network: "vpn", vpnName: "Team", name: "Internal", lastLogin: "developer" };
const store = new Map();
test.before(() => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k),
  } });
  globalThis.document = { documentElement: {} };
  setCurrentLanguage("zh-CN");
});
test.after(() => { delete globalThis.localStorage; delete globalThis.document; });

test("instance metadata is isolated by provider and origin, never containing credentials", () => {
  saveProfile("GitLab", url, { ...vpn, token: "never-save" });
  assert.deepEqual(readProfile("GitLab", url), vpn);
  assert.equal(readProfile("GitHub", url).network, "auto");
  assert.equal(readProfile("GitLab", "https://team.example").lastLogin, "");
  assert.ok(!JSON.stringify([...store.values()]).includes("never-save"));
  saveProfile("GitLab", url, null);
  assert.equal(readProfile("GitLab", url).name, "");
});

test("custom, VPN and public instances use different network hints without assuming VPN state", () => {
  const auto = readProfile("GitLab", url);
  assert.match(connectionMessage("network", url, auto), /若为内网/);
  assert.doesNotMatch(connectionMessage("timeout", "https://github.com", auto), /VPN/);
  assert.doesNotMatch(connectionMessage("network", url, { ...vpn, network:"public" }), /VPN/);
  assert.match(connectionMessage("timeout", url, vpn), /Team VPN/);
  for (const state of ["certificate", "proxy", "unknown", "service", "forbidden", "unauthorized", "login", "missingCli"]) {
    assert.doesNotMatch(connectionMessage(state, url, vpn), /VPN/);
  }
});

test("an offline account does not invalidate a different login on the same server", () => {
  const checks = [{login:"work", state:"timeout"}, {login:"personal", state:"ready"}];
  assert.equal(statusFor(checks, "PERSONAL"), "ready");
  assert.equal(statusFor(checks, "work"), "timeout");
  assert.equal(statusFor(checks, "old"), "unknown");
  assert.equal(statusFor([{login:null, state:"network"}], "work"), "network");
  assert.equal(statusFor([], "work"), "unknown");
});

test("network hints preserve the previous identity and do not mask authorization or TLS issues", () => {
  saveProfile("GitLab", url, vpn);
  for (const message of ["Could not resolve host: team.example", "glab 无法连接 GitLab，请检查实例地址、网络和代理", "Failed to connect to team.example"]) {
    assert.match(networkHint("GitLab", url, message), /Team VPN/);
  }
  assert.match(networkHint("GitLab", url, "TLS certificate is invalid", "network"), /证书/);
  assert.match(networkHint("GitLab", url, "Could not resolve proxy: p"), /代理/);
  assert.equal(networkHint("GitLab", url, "HTTP 403", "forbidden"), null);
  assert.equal(networkHint("GitHub", url, "Authentication failed"), null);
  assert.equal(readProfile("GitLab", url).lastLogin, "developer");
});
