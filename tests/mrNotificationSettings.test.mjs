import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { mrErrorMessage } from "../src/mergeRequestHelpers.ts";

const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const section = source.slice(source.indexOf("const MR_NOTIFICATIONS_KEY"), source.indexOf("interface MrNotificationNotice"));
const compiled = ts.transpileModule(section + "\nexport { loadMrNotifications, loadReviewTone, MrNotificationSettings, REVIEW_SOUND_KEY };", {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function fixture({ preference = null, soundPreference = null, tonePreference = null, error } = {}) {
  const state = [], calls = [];
  let cursor = 0, changed, soundChanged, toneChanged;
  const exports = {};
  runInNewContext(compiled, {
    exports, mrErrorMessage, tx: value => value, getCurrentLanguage: () => "en", isTauri: () => true,
    localStorage: { getItem: key => ({
      "gitkit.gitlab.notifications": preference,
      "gitkit.reviews.sound": soundPreference,
      "gitkit.reviews.tone": tonePreference,
    })[key] ?? null },
    async invoke(command, args) {
      calls.push([command, args.english, args.sound]);
      if (error) throw { kind: "notification", message: error };
    },
    useState(initial) {
      const slot = cursor++;
      if (!(slot in state)) state[slot] = initial;
      return [state[slot], value => { state[slot] = value; }];
    },
    SettingsGroup: "group", SettingsRow: "row",
    require: () => {
      const jsx = (type, props) => ({ type, props });
      return { jsx, jsxs: jsx, Fragment: "fragment" };
    },
  });
  const render = (enabled, soundEnabled = exports.loadMrNotifications(exports.REVIEW_SOUND_KEY),
    tone = toneChanged ?? exports.loadReviewTone()) => {
    cursor = 0;
    const node = exports.MrNotificationSettings({ enabled, soundEnabled, tone,
      onChange: value => { changed = value; }, onSoundChange: value => { soundChanged = value; },
      onToneChange: value => { toneChanged = value; } });
    const [alertRow, soundRow, toneRow, systemRow] = node.props.children;
    const [select, preview] = toneRow.props.children.props.children;
    return { toggle: alertRow.props.children.props, sound: soundRow.props.children.props, send: systemRow.props.children.props,
      select: select.props, preview: preview.props, previewError: toneRow.props.description?.props,
      result: systemRow.props.description.props.children[1]?.props };
  };
  return { ...exports, render, calls, changed: () => changed, soundChanged: () => soundChanged };
}

test("MR notifications default to on and remember when disabled", () => {
  assert.equal(fixture().loadMrNotifications(), true);
  const settings = fixture({ preference: "off" });
  assert.equal(settings.loadMrNotifications(), false);
  const { toggle } = settings.render(false);
  assert.equal(toggle["aria-checked"], false);
  toggle.onClick();
  assert.equal(settings.changed(), true);
});

test("the system test works while automatic alerts are off and reports only a request", async () => {
  const settings = fixture({ preference: "off", tonePreference: "double" });
  settings.render(false).send.onClick();
  assert.equal(settings.render(false).send.disabled, true);
  await new Promise(resolve => setImmediate(resolve));
  const { send, result } = settings.render(false);
  assert.deepEqual(settings.calls, [["mr_test_notification", true, "double"]]);
  assert.equal(send.disabled, false);
  assert.equal(result.role, "status");
  assert.match(result.children, /已请求发送/);
});

test("the sound preference is separate from automatic alerts and controls the test sound", async () => {
  const settings = fixture({ soundPreference: "off" });
  assert.equal(settings.loadMrNotifications(), true);
  const { sound, send } = settings.render(true);
  assert.equal(sound["aria-checked"], false);
  sound.onClick();
  assert.equal(settings.soundChanged(), true);
  send.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(settings.calls, [["mr_test_notification", true, null]]);
});

test("opens on the saved tone and previews the new selection while alerts and sound are disabled", async () => {
  const settings = fixture({ preference: "off", soundPreference: "off", tonePreference: "double" });
  const { select } = settings.render(false);
  assert.equal(select.value, "double");
  assert.deepEqual(Array.from(select.children, option => option.props.value), ["tap", "double", "chime"]);
  select.onChange({ currentTarget: { value: "chime" } });
  const { preview, select: updated } = settings.render(false);
  assert.equal(updated.value, "chime");
  preview.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(settings.calls, [["mr_preview_notification_sound", undefined, "chime"]]);
});

test("missing or unknown stored tones fall back to the soft tap", () => {
  assert.equal(fixture().loadReviewTone(), "tap");
  assert.equal(fixture({ tonePreference: "unrecognized" }).loadReviewTone(), "tap");
});

test("an error from the native sound preview is reported alongside the picker", async () => {
  const settings = fixture({ error: "audio output unavailable" });
  settings.render(true).preview.onClick();
  await new Promise(resolve => setImmediate(resolve));
  const { previewError } = settings.render(true);
  assert.equal(previewError.role, "alert");
  assert.match(previewError.children, /audio output unavailable/);
});

test("a native dispatch error is shown as an alert", async () => {
  const settings = fixture({ error: "notification service unavailable" });
  settings.render(true).send.onClick();
  await new Promise(resolve => setImmediate(resolve));
  const { result } = settings.render(true);
  assert.equal(result.role, "alert");
  assert.match(result.children, /notification service unavailable/);
});

const noticeEffects = source.slice(source.indexOf("  const flushMrNotices"), source.indexOf("  const mrFiles"));

function noticeFixture() {
  const code = ts.transpileModule("function attach() {" + noticeEffects + "}", {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const shown = [], acknowledged = [], cleanups = [], actions = [], selected = [];
  let receive;
  const inboxRef = { current: { key: "inbox", accounts: [],
    select(id, epoch) { selected.push([id, epoch]); },
    byEpoch(epoch) { return this.accounts.find(a => a.snapshot.epoch === epoch); } } };
  const mr = {};
  Object.defineProperty(mr, "accounts", { get: () => inboxRef.current.accounts });
  const effects = [];
  const context = {
    mr, inboxKey: "inbox", inboxEnabled: true, mrNotifications: true, mrNotificationsRef: { current: true }, inboxRef,
    document: { visibilityState: "visible" }, Date: { now: () => 100 },
    useRef: initial => ({ current: initial }),
    useEffect: effect => { effects.push(effect); cleanups.push(effect()); },
    async listen(_event, handler) { receive = payload => handler({ payload }); return () => {}; },
    toast: { info(title, options) { shown.push(title); actions.push(options); }, dismiss() {} },
    setGithubSelected() {}, setDiffExpanded() {},
    async invoke(_command, args) { acknowledged.push([args.epoch, args.noticeId]); },
    tx: value => value,
  };
  runInNewContext(code + "\nattach();", context);
  return { shown, acknowledged, actions, selected, context, receive, cleanup: cleanups[0],
    sync: (...epochs) => { inboxRef.current.accounts = epochs.map(epoch => ({ snapshot:{epoch, items:[{id:42}]} })); effects[1](); } };
}

test("a notice arriving before its inbox snapshot is only acknowledged after it is shown", () => {
  const h = noticeFixture();
  h.receive({ epoch: 5, noticeId: 8, expiresAt: 2600, title: "New review" });
  assert.deepEqual(h.shown, []);
  assert.deepEqual(h.acknowledged, []);
  h.sync(5);
  assert.deepEqual(h.shown, ["New review"]);
  assert.deepEqual(h.acknowledged, [[5, 8]]);
});

test("a stale account or a hidden renderer never acknowledges delivery", () => {
  const h = noticeFixture();
  h.sync(6);
  h.receive({ epoch: 5, noticeId: 8, expiresAt: 2600, title: "Old review" });
  h.context.document.visibilityState = "hidden";
  h.receive({ epoch: 6, noticeId: 9, expiresAt: 2600, title: "Background review" });
  assert.deepEqual(h.shown, []);
  assert.deepEqual(h.acknowledged, []);
  h.cleanup();
});

test("a notice that has already fallen back is not shown again in the renderer", () => {
  const h = noticeFixture();
  h.sync(6);
  h.receive({ epoch: 6, noticeId: 9, expiresAt: 90, title: "Expired notice" });
  assert.deepEqual(h.shown, []);
  assert.deepEqual(h.acknowledged, []);
});

test("two hosts can deliver the same notice and MR numbers in either order", () => {
  const h = noticeFixture();
  for (const epoch of [5,6]) h.receive({epoch,noticeId:1,expiresAt:2500,mrId:42,count:1,title:String(epoch)});
  h.sync(6);
  h.sync(5,6);
  assert.deepEqual(h.acknowledged, [[6,1],[5,1]]);
  assert.notEqual(h.actions[0].id,h.actions[1].id);
  h.actions.forEach(option => option.action.onClick());
  assert.deepEqual(h.selected, [[42,6],[42,5]]);
  h.sync(6);
  h.actions[1].action.onClick();
  assert.equal(h.selected.length,2);
});
