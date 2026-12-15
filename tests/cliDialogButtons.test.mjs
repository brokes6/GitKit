import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const code = app.slice(app.indexOf("function cliButtonPress"), app.indexOf("const MR_NOTIFICATIONS_KEY"));
const source = ts.transpileModule(code, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020 } }).outputText;

function buttons(platform) {
  const actions = [];
  const tree = runInNewContext(source + '\nCliConnectDialog({ provider: "GitLab", initialUrl: "https://gitlab.com", onClose: () => actions.push("close") })', {
    navigator: { platform }, actions, URL, tx: x => x, tf: x => x,
    glabLoginCommand: () => "glab auth login", readGlabInstances: () => [], useState: value => [value, () => {}],
    useRef: current => ({ current }), useLayoutEffect() {}, useEffect() {}, useCallback: fn => fn,
    invoke: () => { actions.push("verify"); return new Promise(() => {}); },
    InstanceFields: "fields", loadGithubAccounts: () => [], SettingsFormDialog: "dialog", TerminalSquare: "icon",
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
  });
  const form = tree.children.find(node => node?.type === "form");
  const [cancel, next] = form.children.at(-1).children;
  return { cancel: cancel.props, next: next.props, form: form.props, actions };
}

for (const [button, expected] of [["next", "verify"], ["cancel", "close"]]) {
  test(`macOS first mouse press activates ${button} even without click; follow-up click does not repeat`, () => {
    const ui = buttons("MacIntel");
    ui[button].onMouseDown({ button: 0, ctrlKey: false, preventDefault() {} });
    assert.deepEqual(ui.actions, [expected]);
    ui[button].onClick({ detail: 1 });
    assert.deepEqual(ui.actions, [expected]);
  });
  test(`${button} accepts a keyboard click and ignores secondary macOS presses`, () => {
    const ui = buttons("MacIntel");
    ui[button].onMouseDown({ button: 2 });
    ui[button].onMouseDown({ button: 0, ctrlKey: true });
    assert.deepEqual(ui.actions, []);
    ui[button].onClick({ detail: 0 });
    assert.deepEqual(ui.actions, [expected]);
  });
}
test("instance form submission and Windows mouse activation each validate once", () => {
  const mac = buttons("MacIntel");
  mac.form.onSubmit({ preventDefault() {} });
  assert.deepEqual(mac.actions, ["verify"]);
  const win = buttons("Win32");
  assert.equal(win.next.onMouseDown, undefined);
  win.next.onClick({ detail: 1 });
  assert.deepEqual(win.actions, ["verify"]);
});
