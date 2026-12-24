import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "./git";
import { mrErrorMessage, mrVersionChanged, reviewVersion, sameMrRefs } from "./mergeRequestHelpers";
import type { GitlabInboxAccount, MrActionResult, MrCommitMessages, MrDetail, MrDiffCommentPosition, MrDiffCommentResult, MrDiffVersion, MrDiscussion, MrDownloadedDiff, MrMergeOptions, MrMergeResult, MrParticipantCandidates, MrParticipantKind, MrParticipantsResult, MrSnapshot } from "./mergeRequestTypes";
import { tx } from "./i18n";

interface Store {
  key: string; snapshot: MrSnapshot | null; selectedId: number | null;
  detail: MrDetail | null; latest: MrDetail | null; loading: boolean; error: string | null; syncError: string | null;
  diffVersion: MrDiffVersion | null; diffLoading: boolean; diffError: string | null;
  discussions: MrDiscussion[]; discussionsLoaded: boolean; discussionsLoading: boolean; discussionsError: string | null;
}
const empty = (key: string): Store => ({ key, snapshot: null, selectedId: null, detail: null, latest: null,
  loading: false, error: null, syncError: null, diffVersion: null, diffLoading: false, diffError: null,
  discussions: [], discussionsLoaded: false, discussionsLoading: false, discussionsError: null });

/** Independent connection handshakes let public instances load while a VPN is offline. */
function useInboxAccounts(urls: string[], key: string, onChange: (previous: GitlabInboxAccount, next: GitlabInboxAccount) => void) {
  const initial = (): GitlabInboxAccount[] => urls.map(url => ({url, snapshot: null, error: null}));
  const [state, setState] = useState(() => ({key, accounts: initial()}));
  const accounts = state.key === key ? state.accounts : initial();
  const live = useRef(new Map<string, GitlabInboxAccount>());
  const sync = useRef<((url: string, force: boolean) => Promise<MrSnapshot | null>) | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const rows = new Map(initial().map(account => [account.url, account]));
    live.current = rows;
    setState({key, accounts: [...rows.values()]});
    const update = (url: string, snapshot: MrSnapshot | null, error: string | null) => {
      const previous = rows.get(url);
      if (disposed || !previous) return;
      if (previous.snapshot && snapshot && previous.snapshot.epoch === snapshot.epoch
        && previous.snapshot.revision > snapshot.revision) return;
      const next = {url, snapshot, error};
      rows.set(url, next);
      setState({key, accounts: [...rows.values()]});
      onChange(previous, next);
    };
    const fail = (url: string, cause: unknown) => update(url, rows.get(url)?.snapshot ?? null, mrErrorMessage(cause));
    const start = async () => {
      const session = await invoke<number>("mr_set_instances", {urls});
      if (disposed || !urls.length) return;
      unlisten = await listen<MrSnapshot>("merge-request-state", ({payload}) => {
        const url = payload.instanceUrl;
        if (!url || rows.get(url)?.snapshot?.epoch !== payload.epoch) return;
        update(url, payload, null);
      });
      if (disposed) { unlisten(); return; }
      const connecting = new Map<string, Promise<MrSnapshot>>();
      const connect = async (url: string) => {
        const userId = await invoke<number>("glab_account_identity", {instanceUrl:url});
        if (disposed) throw new Error(tx("账号已切换，请重新检查合并结果"));
        const snapshot = await invoke<MrSnapshot>("mr_configure", {
          session, config: {accountKey:"gitlab", url, userId, reconnect:true},
        });
        if (snapshot.instanceUrl !== url) throw new Error(tx("GitLab 账号已切换，请重新打开合并请求"));
        update(url, snapshot, null);
        return snapshot;
      };
      sync.current = async (url, force) => {
        if (disposed || !rows.has(url)) return null;
        const handshake = connecting.get(url) ?? connect(url).finally(() => connecting.delete(url));
        connecting.set(url, handshake);
        let epoch: number | undefined;
        try {
          epoch = (await handshake).epoch;
          if (disposed || rows.get(url)?.snapshot?.epoch !== epoch) return null;
          // Recover events that arrived before the configure response.
          const snapshot = force
            ? await invoke<MrSnapshot>("mr_refresh", {epoch, force:true})
            : await invoke<MrSnapshot>("mr_snapshot", {epoch});
          const current = rows.get(url)?.snapshot;
          if (disposed || current?.epoch !== epoch || snapshot.epoch !== epoch) return null;
          update(url, snapshot, null);
          return rows.get(url)?.snapshot ?? null;
        } catch (cause) {
          if (!disposed && (epoch === undefined || rows.get(url)?.snapshot?.epoch === epoch)) fail(url, cause);
          throw cause;
        }
      };
      reconnect();
    };
    const reconnect = () => {
      for (const url of urls) void sync.current?.(url, false).catch(() => {});
    };
    window.addEventListener("focus", reconnect);
    window.addEventListener("online", reconnect);
    void start().catch(cause => urls.forEach(url => fail(url, cause)));
    return () => {
      disposed = true;
      sync.current = null;
      window.removeEventListener("focus", reconnect);
      window.removeEventListener("online", reconnect);
      unlisten?.();
    };
  }, [key, onChange]);

  const refreshAccount = async (url: string) => sync.current?.(url, true) ?? null;
  const refreshAll = () => Promise.allSettled(urls.map(refreshAccount));
  const byEpoch = (epoch: number) => [...live.current.values()].find(account => account.snapshot?.epoch === epoch);
  return {accounts, byEpoch, refreshAccount, refreshAll};
}

/** Only one review is open, pinned to an account epoch as well as an MR id. */
export function useMergeRequests({ urls, credentialRevision, language }: {
  urls: string[]; credentialRevision: number; language?: string;
}) {
  const enabled = urls.length > 0 && isTauri();
  const key = JSON.stringify(["gitlab", urls, credentialRevision, enabled]);
  const keyRef = useRef(key); keyRef.current = key;
  const [stored, setStored] = useState<Store>(() => empty(key));
  const value = enabled && stored.key === key ? stored : empty(key);
  const storeRef = useRef(value); storeRef.current = value;
  const [listState, setListState] = useState<{key:string;open:boolean}>({key,open:false});
  const listOpen = listState.key === key && listState.open;
  const anchorRef = useRef<HTMLButtonElement>(null);
  const epochRef = useRef<number | null>(null);
  const detailRequest = useRef(0), diffRequest = useRef(0), discussionRequest = useRef(0);
  const diffInFlight = useRef<number | null>(null);
  // Keep just the last displayed payload across navigation. Rust owns the bounded multi-version cache.
  const lastDiff = useRef<{key:string;epoch:number;mrId:number;version:MrDiffVersion} | null>(null);
  const selectionRequest = useRef(0);
  const renderedSelection = selectionRequest.current;
  const diffCommentInFlight = useRef(false);
  const participantRequest = useRef(0), participantsInFlight = useRef(false);
  const invalidateSelection = useCallback(() => {
    epochRef.current = null;
    selectionRequest.current++;
    participantRequest.current++;
    detailRequest.current++; diffRequest.current++; discussionRequest.current++;
  }, []);
  useEffect(() => {
    invalidateSelection();
    lastDiff.current = null;
    setStored(empty(key));
  }, [key, invalidateSelection]);

  const onAccountChange = useCallback((before: GitlabInboxAccount, next: GitlabInboxAccount) => {
    const { snapshot, error } = next;
    if (keyRef.current !== key || !before.snapshot || before.snapshot.epoch !== epochRef.current) return;
    if (!snapshot || snapshot.epoch !== before.snapshot.epoch || snapshot.error?.kind === "unauthorized") {
      invalidateSelection();
      lastDiff.current = null;
      setStored(empty(key));
      return;
    }
    setStored(previous => {
      if (previous.key !== key || previous.snapshot?.epoch !== snapshot.epoch) return previous;
      const latest = snapshot.selectedDetail?.summary.id === previous.selectedId ? snapshot.selectedDetail : previous.latest;
      return { ...previous, snapshot, latest, syncError:error };
    });
  }, [key, invalidateSelection]);
  const { accounts, byEpoch, refreshAccount, refreshAll } = useInboxAccounts(urls, key, onAccountChange);
  const epochs = accounts.map(a => a.snapshot?.epoch ?? "").join(",");
  useEffect(() => {
    if (!enabled) return;
    const report = () => {
      for (const {snapshot} of accounts) {
        if (!snapshot) continue;
        const detailId = snapshot.epoch === value.snapshot?.epoch ? value.selectedId : null;
        void invoke("mr_visibility", {epoch:snapshot.epoch, visibility:{listOpen,detailId,online:navigator.onLine,language}})
          .catch(error => {
            if (keyRef.current === key && epochRef.current === snapshot.epoch)
              setStored(previous => previous.snapshot?.epoch === snapshot.epoch ? {...previous,syncError:mrErrorMessage(error)} : previous);
          });
      }
    };
    report();
    window.addEventListener("online", report); window.addEventListener("offline", report);
    return () => { window.removeEventListener("online",report); window.removeEventListener("offline",report); };
  }, [key, enabled, epochs, listOpen, value.selectedId, value.snapshot?.epoch, language]);

  const context = () => {
    const current = storeRef.current;
    if (!enabled || key !== keyRef.current || current.key !== key || !current.snapshot || epochRef.current !== current.snapshot.epoch
      || value.snapshot?.epoch !== current.snapshot.epoch || value.selectedId !== current.selectedId)
      throw new Error(tx("请先连接 GitLab 账号并等待同步完成"));
    return {key:current.key,epoch:current.snapshot.epoch};
  };
  const refresh = async () => {
    const expected = context();
    const request = detailRequest.current;
    const mrId = value.selectedId;
    const url = value.snapshot?.instanceUrl;
    if (!url || mrId === null) return;
    const snapshot = await refreshAccount(url);
    if (snapshot?.epoch !== expected.epoch || request !== detailRequest.current || keyRef.current !== key || epochRef.current !== expected.epoch) return;
    try {
      const latest = await invoke<MrDetail>("mr_detail",{mrId,epoch:expected.epoch,force:true});
      if (request === detailRequest.current && keyRef.current === key && epochRef.current === expected.epoch) {
        setStored(previous => request === detailRequest.current && previous.key === key && previous.selectedId === mrId ?
          {...previous,latest,detail:previous.detail ?? latest,loading:false,error:null} : previous);
        void loadDiscussions(true);
      }
    } catch(error) {
      if (request !== detailRequest.current || keyRef.current !== key) return;
      setStored(previous => previous.key === key ? {...previous,error:mrErrorMessage(error)} : previous);
      throw error;
    }
  };

  const select = async (mrId: number, epoch: number) => {
    const account = byEpoch(epoch);
    const snapshot = account?.snapshot;
    if (!snapshot || key !== keyRef.current) return;
    setListState({key,open:false});
    if (epochRef.current === epoch && storeRef.current.selectedId === mrId && storeRef.current.detail) return;
    invalidateSelection();
    epochRef.current = epoch;
    const request = detailRequest.current;
    setStored({...empty(key), snapshot, selectedId:mrId, loading:true, syncError:account.error});
    try {
      const detail = await invoke<MrDetail>("mr_detail",{mrId,epoch});
      if (request !== detailRequest.current || keyRef.current !== key || epochRef.current !== epoch) return;
      setStored(previous => ({...previous,detail,latest:detail,loading:false,error:null}));
    } catch (error) {
      if (request === detailRequest.current && keyRef.current === key)
        setStored(previous => ({...previous,loading:false,error:mrErrorMessage(error)}));
    }
  };

  const loadDiff = async () => {
    const current = storeRef.current;
    if (!current.detail || current.diffLoading || diffInFlight.current === diffRequest.current) return false;
    if (current.diffVersion) return true;
    const version = reviewVersion(current.detail);
    if (!version) { setStored((previous) => ({...previous,diffError:tx("GitLab 尚未提供当前审阅版本的差异，请刷新后重试")})); return false; }
    const expected = context(), mrId = current.detail.summary.id;
    const cached = lastDiff.current;
    if (cached && !current.snapshot?.error && !current.snapshot?.stale && !current.syncError && !current.error
      && cached.key === expected.key && cached.epoch === expected.epoch && cached.mrId === mrId
      && cached.version.id === version.id && sameMrRefs(cached.version.refs, version.refs)) {
      setStored(previous => ({...previous,diffVersion:cached.version,diffError:null}));
      return true;
    }
    const request = ++diffRequest.current;
    diffInFlight.current = request;
    setStored((previous) => ({...previous,diffLoading:true,diffError:null}));
    try {
      const diffVersion = await invoke<MrDiffVersion>("mr_diffs",{mrId,versionId:version.id,epoch:expected.epoch});
      if (request !== diffRequest.current || keyRef.current !== expected.key || epochRef.current !== expected.epoch) return false;
      if (diffVersion.id !== version.id || !sameMrRefs(diffVersion.refs,version.refs)) throw new Error(tx("服务器差异版本已改变，请重新审阅"));
      lastDiff.current = {...expected,mrId,version:diffVersion};
      setStored((previous) => ({...previous,diffVersion,diffLoading:false,diffError:null}));
      return true;
    } catch (error) {
      if (request === diffRequest.current && keyRef.current === expected.key)
        setStored((previous) => ({...previous,diffLoading:false,diffError:mrErrorMessage(error)}));
      return false;
    } finally {
      if (diffInFlight.current === request) diffInFlight.current = null;
    }
  };
  const loadDiscussions = async (force = false) => {
    const current = storeRef.current;
    if (!current.detail || (!force && (current.discussionsLoaded || current.discussionsLoading))) return;
    const request = ++discussionRequest.current, expected = context(), mrId = current.detail.summary.id;
    setStored((previous) => previous.key === expected.key && previous.selectedId === mrId
      ? {...previous,discussionsLoading:true,discussionsError:null} : previous);
    try {
      const discussions = await invoke<MrDiscussion[]>("mr_discussions",{mrId,epoch:expected.epoch,force});
      if (request !== discussionRequest.current || keyRef.current !== expected.key || epochRef.current !== expected.epoch) return;
      setStored((previous) => previous.key === expected.key && previous.selectedId === mrId
        ? {...previous,discussions,discussionsLoaded:true,discussionsLoading:false} : previous);
    } catch (error) {
      if (request === discussionRequest.current && keyRef.current === expected.key)
        setStored((previous) => previous.key === expected.key && previous.selectedId === mrId
          ? {...previous,discussionsLoading:false,discussionsError:mrErrorMessage(error)} : previous);
    }
  };
  const onTabChange = (tab: 'overview'|'changes'|'discussion') => {
    const failed = (error: unknown) => {
      if (keyRef.current === key) setStored((previous) => previous.key === key ? {...previous,error:mrErrorMessage(error)} : previous);
    };
    if (tab === 'changes') {
      const selection = selectionRequest.current;
      void loadDiff().then(ready => {
        if (ready && selectionRequest.current === selection && keyRef.current === key) return loadDiscussions();
      }).catch(failed);
    } else if (tab === 'discussion') void loadDiscussions().catch(failed);
  };

  const participantContext = () => {
    if (key !== keyRef.current || renderedSelection !== selectionRequest.current)
      throw new Error(tx("账号、合并请求或成员搜索已变化，请重新选择"));
    const expected = context(), current = storeRef.current;
    const detail = current.latest ?? current.detail;
    if (!detail || current.selectedId !== detail.summary.id || current.detail?.summary.id !== detail.summary.id)
      throw new Error(tx("请选择合并请求"));
    if (!current.snapshot?.user || detail.summary.author.id !== current.snapshot.user.id
      || !detail.canManageParticipants || detail.summary.state !== "opened")
      throw new Error(tx("只有创建者可以修改进行中的合并请求的指派人和审核者"));
    return {...expected,detail,mrId:detail.summary.id,selection:selectionRequest.current};
  };
  const participantCandidates = async (query: string, page: number): Promise<MrParticipantCandidates> => {
    const expected = participantContext();
    if (!Number.isSafeInteger(page) || page < 1) throw new Error(tx("成员列表页码无效"));
    const request = ++participantRequest.current, detailGeneration = detailRequest.current;
    const result = await invoke<MrParticipantCandidates>("mr_participant_candidates", {
      mrId:expected.mrId,epoch:expected.epoch,query,page,
    });
    const current = storeRef.current;
    if (request !== participantRequest.current || detailGeneration !== detailRequest.current
      || keyRef.current !== expected.key || epochRef.current !== expected.epoch
      || selectionRequest.current !== expected.selection || current.key !== expected.key
      || current.selectedId !== expected.mrId)
      throw new Error(tx("账号、合并请求或成员搜索已变化，请重新选择"));
    participantContext();
    return result;
  };
  const updateParticipants = async (kind: MrParticipantKind, userIds: number[], expectedUserIds: number[]): Promise<MrParticipantsResult> => {
    const expected = participantContext();
    if (kind !== 'assignee' && kind !== 'reviewer') throw new Error(tx("合并请求成员类型无效"));
    const validIds = (ids: number[]) => Array.isArray(ids)
      && ids.every((id) => Number.isSafeInteger(id) && id > 0) && new Set(ids).size === ids.length;
    if (!validIds(userIds) || !validIds(expectedUserIds)) throw new Error(tx("请选择有效的项目成员"));
    const currentIds = (kind === 'assignee' ? expected.detail.assignees : expected.detail.reviewers).map((user) => user.id);
    if (currentIds.length !== expectedUserIds.length || currentIds.some((id) => !expectedUserIds.includes(id)))
      throw new Error(tx("指派人或审核者已变化，请刷新后重新选择"));
    if (participantsInFlight.current) throw new Error(tx("正在保存合并请求成员，请稍候"));
    const stillSelected = () => {
      const current = storeRef.current;
      return keyRef.current === expected.key && epochRef.current === expected.epoch
        && selectionRequest.current === expected.selection && current.key === expected.key
        && current.selectedId === expected.mrId;
    };
    participantsInFlight.current = true;
    participantRequest.current++;
    // Assignment changes update the current remote detail while the reviewed source stays pinned.
    const request = ++detailRequest.current;
    try {
      let result: MrParticipantsResult;
      try {
        result = await invoke<MrParticipantsResult>("mr_update_participants", {
          mrId:expected.mrId,epoch:expected.epoch,kind,userIds:[...userIds],expectedUserIds:[...expectedUserIds],
        });
      } catch (error) {
        if (typeof error === 'object' && error && 'kind' in error && error.kind === 'uncertain')
          result = {state:'uncertain',message:mrErrorMessage(error),detail:null};
        else throw error;
      }
      if (!stillSelected()) return {
        state:'uncertain',message:tx("账号或合并请求已切换，请到原 GitLab 项目核实成员修改结果，勿重复提交"),detail:null,
      };
      if (result.detail && (result.detail.summary.id !== expected.mrId
        || result.detail.summary.projectId !== expected.detail.summary.projectId
        || result.detail.summary.iid !== expected.detail.summary.iid)) result = {
        state:'uncertain',message:tx("无法确认合并请求成员修改结果，请刷新核实，勿重复提交"),detail:null,
      };
      // Discard detail reads started before or during this mutation so they cannot restore old members.
      detailRequest.current++;
      participantRequest.current++;
      setStored((previous) => {
        if (previous.key !== expected.key || previous.selectedId !== expected.mrId) return previous;
        const snapshotDetail = previous.snapshot?.selectedDetail;
        const latest = snapshotDetail?.summary.id === expected.mrId && result.detail
          && Date.parse(snapshotDetail.summary.updatedAt) > Date.parse(result.detail.summary.updatedAt)
          ? snapshotDetail : result.detail ?? previous.latest;
        return {...previous,latest,loading:false,error:null};
      });
      return result;
    } finally {
      participantsInFlight.current = false;
      if (request === detailRequest.current) {
        detailRequest.current++;
        if (stillSelected()) setStored((previous) => previous.key === expected.key && previous.selectedId === expected.mrId
          ? {...previous,loading:false} : previous);
      }
    }
  };

  const createDiffComment = async (position: MrDiffCommentPosition, body: string): Promise<MrDiffCommentResult> => {
    const expected = context(), current = storeRef.current;
    const detail = current.detail, diffVersion = current.diffVersion;
    const reviewedVersion = detail ? reviewVersion(detail) : null;
    if (!detail || current.selectedId !== detail.summary.id || !diffVersion || !reviewedVersion
      || diffVersion.id !== reviewedVersion.id || !sameMrRefs(diffVersion.refs, reviewedVersion.refs)
      || detail.summary.sha !== diffVersion.refs.headSha || mrVersionChanged(detail, current.latest))
      throw new Error(tx("服务器差异版本已改变，请重新审阅"));
    if (!body.trim()) throw new Error(tx("请输入评论内容"));
    const file = diffVersion.files.find((file) => file.oldPath === position.oldPath && file.newPath === position.newPath);
    const validLine = (line: number | null) => line === null || (Number.isSafeInteger(line) && line > 0);
    if (!file || !file.diff || file.tooLarge || file.collapsed || !validLine(position.oldLine) || !validLine(position.newLine)
      || (position.oldLine === null && position.newLine === null))
      throw new Error(tx("请选择当前差异中的代码行"));
    if (diffCommentInFlight.current) throw new Error(tx("正在添加评论，请稍候"));
    const mrId = detail.summary.id;
    const selection = selectionRequest.current;
    const stillSelected = () => {
      const selected = storeRef.current;
      return keyRef.current === expected.key && epochRef.current === expected.epoch
        && selectionRequest.current === selection
        && selected.key === expected.key && selected.selectedId === mrId
        && !mrVersionChanged(detail, selected.detail)
        && selected.diffVersion?.id === diffVersion.id && sameMrRefs(selected.diffVersion.refs, diffVersion.refs);
    };
    diffCommentInFlight.current = true;
    // Reads started before or during a write cannot restore the old merge/discussion state.
    const request = ++detailRequest.current;
    try {
      let result: MrDiffCommentResult;
      try {
        result = await invoke<MrDiffCommentResult>("mr_create_diff_comment", {
          mrId, epoch: expected.epoch, reviewedVersionId: diffVersion.id, reviewedRefs: diffVersion.refs,
          expectedTargetBranch: detail.summary.targetBranch, body, position,
        });
      } catch (error) {
        if (typeof error === 'object' && error && 'kind' in error && error.kind === 'uncertain')
          result = {state:'uncertain',message:mrErrorMessage(error),discussion:null};
        else throw error;
      }
      if (!stillSelected()) return {
        state:'uncertain',message:tx("账号或合并请求已切换，请到原 GitLab 项目核实评论结果，勿重复提交"),discussion:null,
      };
      // A new explicit review may already be loading; let it finish and replace the pinned diff.
      const completed = request === detailRequest.current ? ++detailRequest.current : detailRequest.current;
      discussionRequest.current++;
      setStored((previous) => {
        if (previous.key !== expected.key || previous.selectedId !== mrId) return previous;
        const discussions = result.discussion
          ? [...previous.discussions.filter((discussion) => discussion.id !== result.discussion!.id), result.discussion]
          : previous.discussions;
        return {...previous,discussions,discussionsLoaded:false,discussionsLoading:false,discussionsError:null};
      });
      // A confirmed comment remains successful even if either following read fails.
      void invoke<MrDetail>("mr_detail", {mrId,epoch:expected.epoch,force:true}).then((latest) => {
        if (completed !== detailRequest.current || !stillSelected()) return;
        setStored((previous) => completed === detailRequest.current && previous.key === expected.key && previous.selectedId === mrId
          ? {...previous,latest,error:null} : previous);
      }).catch((error) => {
        if (completed !== detailRequest.current || !stillSelected()) return;
        setStored((previous) => previous.key === expected.key && previous.selectedId === mrId
          ? {...previous,error:mrErrorMessage(error)} : previous);
      });
      void loadDiscussions(true);
      return result;
    } finally {
      diffCommentInFlight.current = false;
      if (request === detailRequest.current) detailRequest.current++;
    }
  };

  const reviewLatest = async () => {
    const expected = context(), mrId = storeRef.current.selectedId;
    if (mrId === null) return;
    const request = ++detailRequest.current;
    diffRequest.current++; discussionRequest.current++;
    setStored((previous) => ({...previous,loading:true,error:null,diffLoading:false,discussionsLoading:false}));
    try {
      const detail = await invoke<MrDetail>("mr_detail",{mrId,epoch:expected.epoch,force:true});
      const version = reviewVersion(detail);
      if (!version) throw new Error(tx("GitLab 尚未提供当前审阅版本的差异，请刷新后重试"));
      const diffVersion = await invoke<MrDiffVersion>("mr_diffs",{mrId,versionId:version.id,epoch:expected.epoch});
      if (diffVersion.id !== version.id || !sameMrRefs(diffVersion.refs,version.refs)) throw new Error(tx("服务器差异版本已改变，请重新审阅"));
      if (request !== detailRequest.current || keyRef.current !== expected.key || epochRef.current !== expected.epoch) return;
      lastDiff.current = {...expected,mrId,version:diffVersion};
      setStored((previous) => ({...previous,detail,latest:detail,diffVersion,diffLoading:false,diffError:null,loading:false,
        discussions:[],discussionsLoaded:false,discussionsLoading:false,discussionsError:null}));
      void loadDiscussions(true);
    } catch (error) {
      if (request === detailRequest.current && keyRef.current === expected.key)
        setStored((previous) => ({...previous,loading:false,error:mrErrorMessage(error)}));
      throw error;
    }
  };
  const downloadDiff = async (review: MrDetail): Promise<MrDownloadedDiff | null> => {
    const expected = context(), current = storeRef.current;
    const detail = review, version = reviewVersion(detail);
    if (!current.detail || mrVersionChanged(detail, current.detail) || current.selectedId !== detail.summary.id || !version)
      throw new Error(tx("GitLab 尚未提供当前审阅版本的差异，请刷新后重试"));
    const downloaded = await invoke<MrDownloadedDiff | null>("mr_download_diff", {
      mrId: detail.summary.id, epoch: expected.epoch, reviewedVersionId: version.id,
      reviewedRefs: version.refs, expectedTargetBranch: detail.summary.targetBranch,
    });
    if (keyRef.current !== expected.key || epochRef.current !== expected.epoch
      || storeRef.current.selectedId !== detail.summary.id)
      throw new Error(tx("账号或合并请求已切换，请重新下载差异"));
    if (downloaded && (downloaded.versionId !== version.id || !sameMrRefs(downloaded.refs, version.refs)))
      throw new Error(tx("服务器差异版本已改变，请重新审阅"));
    return downloaded;
  };
  const runAction = async (command: "mr_close" | "mr_approve", reviewedSha?: string): Promise<MrActionResult> => {
    const expected = context(), current = storeRef.current, mrId = current.selectedId;
    if (mrId === null) throw new Error(tx("请选择合并请求"));
    const reviewedVersion = current.detail ? reviewVersion(current.detail) : null;
    const expectedTargetBranch = current.detail?.summary.targetBranch;
    if (command === "mr_approve" && (!reviewedSha || !expectedTargetBranch || !reviewedVersion))
      throw new Error(tx("请先查看并确认本次提交差异"));
    const revision = current.snapshot!.revision;
    // Discard reads started before, or while, a mutation is in flight.
    const request = ++detailRequest.current;
    try {
      const result = await invoke<MrActionResult>(command,{mrId,epoch:expected.epoch,...(command === "mr_approve" ? {
        reviewedSha,expectedTargetBranch,reviewedRefs:reviewedVersion!.refs,reviewedVersionId:reviewedVersion!.id,
      } : {})});
      if (keyRef.current !== expected.key || epochRef.current !== expected.epoch)
        throw new Error(tx("账号已切换，请到原 GitLab 项目核实操作结果，勿重复提交"));
      if (request !== detailRequest.current) return result;
      const completed = ++detailRequest.current;
      setStored((previous) => {
        if (completed !== detailRequest.current || previous.key !== expected.key || previous.selectedId !== mrId) return previous;
        const snapshotDetail = previous.snapshot?.selectedDetail;
        const alreadyConfirmed = snapshotDetail && (mrVersionChanged(result.detail, snapshotDetail)
          || (result.detail && Date.parse(snapshotDetail.summary.updatedAt) > Date.parse(result.detail.summary.updatedAt))
          || snapshotDetail.summary.state !== "opened"
          || (result.state === "approved" && snapshotDetail.approvals.approvedBy.some((user) => user.id === previous.snapshot?.user?.id))
          || result.state === "uncertain");
        const latest = snapshotDetail?.summary.id === mrId && previous.snapshot!.revision > revision && alreadyConfirmed
          ? snapshotDetail : result.detail?.summary.id === mrId ? result.detail : previous.latest;
        // The reviewed source/version stays pinned; only the current permissions and state change.
        return {...previous,latest,loading:false,error:null};
      });
      return result;
    } finally {
      if (request === detailRequest.current) {
        detailRequest.current++;
        if (keyRef.current === expected.key && epochRef.current === expected.epoch)
          setStored((previous) => previous.key === expected.key && previous.selectedId === mrId ? {...previous,loading:false} : previous);
      }
    }
  };
  const close = () => runAction("mr_close");
  const approve = (reviewedSha: string) => runAction("mr_approve", reviewedSha);
  const commitMessages = async (): Promise<MrCommitMessages> => {
    const expected = context(), current = storeRef.current, mrId = current.selectedId;
    const summary = current.detail?.summary;
    if (mrId === null || summary?.id !== mrId || !summary.sha || !summary.targetBranch)
      throw new Error(tx("请选择合并请求"));
    if (mrVersionChanged(current.detail, current.latest))
      throw new Error(tx("合并请求或审阅版本已变化，请重新加载提交消息"));
    // This is a read; observe the current request generation without invalidating other reads.
    const request = detailRequest.current;
    const messages = await invoke<MrCommitMessages>("mr_commit_messages", {mrId,epoch:expected.epoch});
    const selected = storeRef.current, selectedSummary = selected.detail?.summary;
    if (keyRef.current !== expected.key || epochRef.current !== expected.epoch || request !== detailRequest.current
      || selected.key !== expected.key || selected.selectedId !== mrId || selectedSummary?.id !== mrId
      || selectedSummary.projectId !== summary.projectId || selectedSummary.iid !== summary.iid
      || selectedSummary.sha !== summary.sha || selectedSummary.targetBranch !== summary.targetBranch
      || mrVersionChanged(selected.detail, selected.latest)
      || messages.mrId !== mrId || messages.projectId !== summary.projectId || messages.iid !== summary.iid
      || messages.sha !== summary.sha || messages.targetBranch !== summary.targetBranch)
      throw new Error(tx("合并请求或审阅版本已变化，请重新加载提交消息"));
    return messages;
  };
  const merge = async (options: MrMergeOptions): Promise<MrMergeResult> => {
    const expected = context(), mrId = storeRef.current.selectedId;
    if (mrId === null) throw new Error(tx("请选择合并请求"));
    const expectedTargetBranch = storeRef.current.detail?.summary.targetBranch;
    const reviewedVersion = storeRef.current.detail ? reviewVersion(storeRef.current.detail) : null;
    if (!expectedTargetBranch || !reviewedVersion) throw new Error(tx("请选择合并请求"));
    const request = ++detailRequest.current;
    try {
      const result = await invoke<MrMergeResult>("mr_merge",{mrId,epoch:expected.epoch,expectedTargetBranch,
        reviewedRefs:reviewedVersion.refs,reviewedVersionId:reviewedVersion.id,...options});
      if (keyRef.current !== expected.key || epochRef.current !== expected.epoch) throw new Error(tx("账号已切换，请重新检查合并结果"));
      return result;
    } finally {
      if (request === detailRequest.current) {
        detailRequest.current++;
        if (keyRef.current === expected.key && epochRef.current === expected.epoch)
          setStored((previous) => previous.key === expected.key && previous.selectedId === mrId ? {...previous,loading:false} : previous);
      }
    }
  };
  const openExternal = () => {
    try { const expected=context(), mrId=storeRef.current.selectedId;
      if (mrId !== null) void invoke("mr_open",{mrId,epoch:expected.epoch}).catch((error) => {
        if (keyRef.current === expected.key && epochRef.current === expected.epoch)
          setStored((previous) => previous.key === expected.key ? {...previous,error:mrErrorMessage(error)} : previous);
      });
    } catch(error) {
      if (keyRef.current === key) setStored((previous) => previous.key === key ? {...previous,error:mrErrorMessage(error)} : previous);
    }
  };
  const backWorkspace = () => {
    invalidateSelection();
    setStored(empty(key));
    setListState({key,open:false});
  };
  return {...value,accounts,byEpoch,refreshAccount,refreshAll,error:value.error || value.syncError,enabled,listOpen,anchorRef,select,refresh,onTabChange,reviewLatest,downloadDiff,createDiffComment,participantCandidates,updateParticipants,merge,close,approve,commitMessages,openExternal,backWorkspace,
    openList:()=>setListState({key,open:true}),
    toggleList:()=>setListState({key,open:!listOpen}),closeList:()=>setListState({key,open:false}),
    backList:()=>{ backWorkspace(); setListState({key,open:true}); }};
}
