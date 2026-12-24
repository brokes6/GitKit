import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';

const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('App.tsx', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = ast.statements.filter(node =>
  (ts.isFunctionDeclaration(node) && ['ChangesSectionHeader', 'ChangesPanel'].includes(node.name?.text)) ||
  (ts.isVariableStatement(node) && node.declarationList.declarations.some(decl => decl.name.text === 'WorkspaceFileTree')));
assert.ok(functions.some(node => node.name?.text === 'ChangesPanel'));
const source = ts.transpileModule(functions.map(node => node.getText(ast)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React },
}).outputText;
const files = [
  { path: 'modified.ts', staged: false, status: 'modified' },
  { path: 'partial.ts', staged: true, status: 'modified', hasStaged: true },
  { path: 'partial.ts', staged: false, status: 'modified', hasStaged: true },
  { path: 'new.ts', staged: false, status: 'untracked' },
];
// Inspect the panel's header and file actions with every folder open.
function FileTree({ files, children, renderFile }) {
  return React.createElement(React.Fragment, null, children, ...files.map(file =>
    renderFile(file, file.path.split('/').at(-1), {})));
}
function descendants(element) {
  if (!React.isValidElement(element)) return [];
  if (element.type === FileTree || element.type?.name === 'WorkspaceFileTree') {
    return [element, ...descendants(element.type(element.props))];
  }
  return [element, ...React.Children.toArray(element.props.children).flatMap(descendants)];
}
const header = (tree, action) => descendants(tree).find(node => node.props.action === action);
const buttons = element => descendants(element.type(element.props)).filter(node => node.type === 'button');
const actionButton = element => buttons(element).find(node => node.props.children === element.props.action);
function countChange(tree, action) {
  const heading = header(tree, action);
  return descendants(heading.type(heading.props)).find(node => node.type === 'span').props['data-change'];
}

// Evaluate the real components with deterministic hook slots, without importing App's native startup.
function harness(extra = {}) {
  const slots = [], stageCalls = [], unstageCalls = [];
  let cursor = 0, draft = '';
  let props = { files, selectedFile: null, currentBranch: 'main', busy: false,
    identities: [{ id: 'author', name: 'Author', email: 'author@example.invalid' }],
    defaultIdentityId: 'author', projectKey: '/repo', onFileSelect() {}, onConfigureIdentity() {},
    onDiscard() {}, onDiscardAll() {}, onCommit: async () => {},
    onStage: async paths => { stageCalls.push(Array.from(paths)); },
    onUnstage: async paths => { unstageCalls.push(Array.from(paths)); }, ...extra };
  const context = { React, R: 8, tx: value => value, tf: value => value,
    useTheme: () => ({}), useEffect() {}, loadCommitDraft: () => draft,
    saveCommitDraft: (_, value) => { draft = value; }, resolveIdentityId: () => 'author',
    saveProjectIdentity() {}, workingFileKey: file => `${file.path}:${file.staged}`,
    FileTree, memo: component => component, useMemo: read => read(), useCallback: callback => callback,
    WorkingFileRow: () => null, Users: () => null, GitCommit: () => null,
    WorkspaceMessage: () => null, FolderCheck: () => null, AlertCircle: () => null,
    GitBranch: () => null, Pencil: () => null, ChevronDown: () => null, RotateCcw: () => null,
    press: callback => ({ onClick: callback }), toast: { error() {} },
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
  };
  runInNewContext(source, context);
  return { stageCalls, unstageCalls, render(next = {}) {
    props = { ...props, ...next }; cursor = 0; return context.ChangesPanel(props);
  } };
}

test('bulk action headers retain their React type across selection, status refresh and draft edits', () => {
  const panel = harness(), first = panel.render();
  const firstHeaders = ['全部暂存', '全部取消暂存'].map(action => header(first, action));
  const selected = panel.render({ selectedFile: files[0] });
  const refreshed = panel.render({ files: files.map(file => ({ ...file })) });
  descendants(refreshed).find(node => node.type === 'textarea').props.onChange({ target: { value: 'Draft' } });
  const edited = panel.render();
  for (const tree of [selected, refreshed, edited]) {
    firstHeaders.forEach(previous => assert.equal(header(tree, previous.props.action).type, previous.type,
      `${previous.props.action} must update its existing DOM rather than remount between pointer events`));
  }
});

test('one bulk stage click submits every unstaged side, including partial and untracked files', () => {
  const panel = harness(), tree = panel.render();
  actionButton(header(tree, '全部暂存')).props.onClick();
  assert.deepEqual(panel.stageCalls, [['modified.ts', 'partial.ts', 'new.ts']]);
  actionButton(header(tree, '全部取消暂存')).props.onClick();
  assert.deepEqual(panel.unstageCalls, [['partial.ts']]);
});

test('only successful single-file mutations highlight the matching side and full path', async () => {
  const moved = { path: 'a/app.ts', staged: false, status: 'modified' };
  const indexed = { ...moved, staged: true };
  const other = { ...indexed, path: 'b/app.ts' };
  const pending = Promise.withResolvers();
  const panel = harness({ files: [moved, indexed, other], onStage: () => pending.promise,
    onUnstage: async () => true });
  const rows = tree => descendants(tree).filter(node => node.props.file).map(node => node.props);
  const marked = tree => rows(tree).filter(row => row.arrived).map(row => row.file);
  const move = (tree, file) => rows(tree).find(row => row.file === file).onToggleStage();
  const staging = move(panel.render(), moved);
  assert.deepEqual(marked(panel.render()), []);
  pending.resolve(true);
  await staging;
  const staged = panel.render({ files: [indexed, other] });
  assert.deepEqual(marked(staged), [indexed]);
  assert.equal(countChange(staged, '全部暂存'), 'down');
  assert.equal(countChange(staged, '全部取消暂存'), undefined);
  await move(staged, indexed);
  const unstaged = panel.render({ files: [moved, other] });
  assert.deepEqual(marked(unstaged), [moved]);
  assert.equal(countChange(unstaged, '全部暂存'), 'up');
  assert.equal(countChange(unstaged, '全部取消暂存'), 'down');
  await move(panel.render({ onStage: async () => false }), moved);
  assert.deepEqual(marked(panel.render()), []);
});

test('bulk staging and unstaging only update counts even when a single file is left', async () => {
  const panel = harness({ files: [files[0]], onStage: async () => true, onUnstage: async () => true });
  await actionButton(header(panel.render(), '全部暂存')).props.onClick();
  const result = panel.render({ files: [{ ...files[0], staged: true }] });
  assert.equal(countChange(result, '全部取消暂存'), 'up');
  assert.ok(!descendants(result).some(row => row.props.arrived));
  await actionButton(header(result, '全部取消暂存')).props.onClick();
  const reversed = panel.render({ files: [files[0]] });
  assert.equal(countChange(reversed, '全部取消暂存'), 'down');
  assert.ok(!descendants(reversed).some(row => row.props.arrived));
});

test('busy and in-flight commit states disable both bulk actions and reset without changing header types', async () => {
  let finish;
  const panel = harness({ onCommit: () => new Promise(resolve => { finish = resolve; }) });
  const tree = panel.render(), stageType = header(tree, '全部暂存').type;
  const busy = panel.render({ busy: true });
  assert.ok(descendants(busy).find(node => node.props.className === 'lk-work-reset').props.disabled);
  for (const action of ['全部暂存', '全部取消暂存'])
    assert.ok(buttons(header(busy, action)).every(button => button.props.disabled));
  const ready = panel.render({ busy: false });
  descendants(ready).find(node => node.type === 'textarea').props.onChange({ target: { value: 'Commit' } });
  const composer = descendants(panel.render()).find(node => node.props.className === 'lk-work-composer');
  const pending = descendants(composer).find(node => node.type === 'button').props.onClick();
  const committing = panel.render();
  assert.ok(descendants(committing).find(node => node.props.className === 'lk-work-reset').props.disabled);
  for (const action of ['全部暂存', '全部取消暂存'])
    assert.ok(buttons(header(committing, action)).every(button => button.props.disabled));
  assert.equal(header(committing, '全部暂存').type, stageType);
  finish(); await pending;
  assert.equal(actionButton(header(panel.render(), '全部暂存')).props.disabled, false);
});

test('clean trees keep a collapsed editable draft and an identity shortcut without empty file groups', () => {
  let configured = false;
  const panel = harness({ files: [], identities: [], onConfigureIdentity: () => { configured = true; } });
  const idle = descendants(panel.render());
  assert.ok(idle.some(node => node.props.clean && node.props.title === '工作区干净'));
  assert.equal(idle.some(node => node.type === 'textarea' || node.type === 'aside'), false);
  idle.find(node => node.type === 'button' && node.props['aria-expanded'] === false).props.onClick();
  const expanded = descendants(panel.render());
  expanded.find(node => node.type === 'textarea').props.onChange({ target: { value: 'Keep this draft' } });
  expanded.find(node => node.type === 'button' && node.props['aria-expanded'] === true).props.onClick();
  const collapsed = descendants(panel.render());
  collapsed.find(node => node.type === 'button' && node.props.children.includes?.('配置提交者身份')).props.onClick();
  assert.equal(configured, true);
  collapsed.find(node => node.type === 'button' && node.props.children.includes?.('编辑提交草稿')).props.onClick();
  assert.equal(descendants(panel.render()).find(node => node.type === 'textarea').props.value, 'Keep this draft');
});

test('unavailable or unfinished operations cannot produce a clean confirmation', () => {
  const panel = harness({ files: [] });
  const pending = panel.render({ operationMessage: 'Checking operation' });
  assert.equal(pending.props.description, 'Checking operation');
  assert.ok(!pending.props.clean);
  const failed = panel.render({ unavailable: 'Read failed', files });
  assert.equal(failed.props.title, '工作区状态不可用');
  assert.equal(failed.props.description, 'Read failed');
});

test('only untracked rows offer the repository ignore menu for their exact path', () => {
  let opened;
  const panel = harness({ onIgnore: (_, path) => { opened = path; } });
  const rows = descendants(panel.render()).filter(node => node.props.file);
  assert.deepEqual(rows.filter(row => row.props.onIgnore).map(row => row.props.file.path), ['new.ts']);
  rows.find(row => row.props.onIgnore).props.onIgnore({});
  assert.equal(opened, 'new.ts');
});

test('partial changes keep their index side, full path and discard protection in separate trees', () => {
  const staged = { path: 'app/strings.xml', staged: true, status: 'added', hasStaged: true, hasUnstaged: true };
  const partial = { ...staged, staged: false, status: 'modified' };
  const other = { path: 'config/strings.xml', staged: false, status: 'modified' };
  const discarded = [];
  const panel = harness({ files: [staged, partial, other], selectedFile: partial, onDiscard: path => discarded.push(path) });
  const nodes = descendants(panel.render());
  const groups = nodes.filter(node => node.type === FileTree);
  assert.deepEqual(groups.map(node => node.props.selectedPath), [partial.path, undefined]);
  const rows = nodes.filter(node => node.props.file);
  const rowFor = file => rows.find(node => node.props.file === file).props;
  assert.equal(rowFor(partial).onDiscard, undefined);
  rowFor(other).onDiscard();
  rowFor(partial).onToggleStage();
  rowFor(staged).onToggleStage();
  assert.deepEqual(discarded, [other.path]);
  assert.deepEqual(panel.stageCalls, [[partial.path]]);
  assert.deepEqual(panel.unstageCalls, [[staged.path]]);
});
