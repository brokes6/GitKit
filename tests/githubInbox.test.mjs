import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";

const app = readFileSync(new URL("../src/MergeRequests.tsx", import.meta.url), "utf8");
const code = ts.transpileModule(app.slice(app.indexOf("function GithubInbox("), app.indexOf("export interface MergeRequestPopoverProps")), {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020 },
}).outputText;
function render(accounts) {
  const selected = [];
  const renderInbox = runInNewContext(code + "\nGithubInbox", {
    React: { createElement: (type, props, ...children) => ({ type, props, children: children.flat(Infinity) }) },
    GitPullRequest: "icon", ExternalLink: "icon", MergeRequestListSkeleton: "loading", EmptyState: "empty", Banner: "error",
    tx: x => x, translateNativeMessage: x => x, URL,
  });
  const nodes = [];
  function visit(node) {
    if (!node || typeof node !== "object") return;
    nodes.push(node);
    node.children.forEach(visit);
  }
  visit(renderInbox({ accounts, onOpen: (a, pr) => selected.push([a.login, pr.repository, pr.number]) }));
  return { nodes, selected };
}

test("both accounts can open the same PR and a failed refresh keeps previously loaded rows", () => {
  const item = { number: 8, repository: "org/repo", title: "Review", roles: 1 };
  const url = "https://github.com";
  const { nodes, selected } = render([
    { login: "personal", url, items: [item], error: null },
    { login: "work", url, items: [{ ...item, roles: 2 }, { ...item, number: 9 }], error: "HTTP 503" },
  ]);
  for (const node of nodes.filter(n => n.type === "button")) node.props.onClick();
  assert.deepEqual(selected, [["personal", "org/repo", 8], ["work", "org/repo", 8], ["work", "org/repo", 9]]);
  assert.equal(nodes.filter(n => n.type === "error").length, 1);
});

test("loading and empty account states are distinct", () => {
  const url = "https://github.com";
  const { nodes } = render([{ login: "first", url, items: null }, { login: "second", url, items: [] }]);
  assert.equal(nodes.filter(n => n.type === "loading").length, 1);
  assert.equal(nodes.filter(n => n.type === "empty").length, 1);
});
