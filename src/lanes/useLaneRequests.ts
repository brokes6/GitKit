import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { lookupBranchRequest, type PlatformRequest } from "../git";
import type { RequestConnection } from "../useBranchRequest";
import type { MrSummary } from "../mergeRequestTypes";
import type { LaneRequest } from "./types";

// Open merge/pull requests for the branches shown in the lanes. One lookup per
// branch, cached per connection. Keep known open requests fresh while the app
// is focused so a merge completed on the hosting service can update the lane.

const REFRESH_MS = 30_000;

interface Entry { tip: string; at: number; request: PlatformRequest | null; loading: boolean }

export function useLaneRequests(connection: RequestConnection | null, branches: { name: string; head: string }[],
  inbox: MrSummary[] | undefined, inboxInstance: string | null,
  onRequestEnded: (connection: RequestConnection, request: PlatformRequest) => void) {
  // An old account or repository read can only publish into its own cache.
  const cache = useMemo(() => new Map<string, Entry>(), [connection]);
  const onRequestEndedRef = useRef(onRequestEnded);
  onRequestEndedRef.current = onRequestEnded;
  const [revision, publish] = useReducer((n: number) => n + 1, 0);
  const read = useCallback((name: string, head: string, force = false, completedId?: number) => {
    if (!connection) return;
    const previous = cache.get(name);
    if (previous?.tip === head && (
      (!force && Date.now() - previous.at < REFRESH_MS) || (previous.loading && completedId === undefined)
    )) return;
    const oldRequest = previous?.request ?? null;
    const request = oldRequest?.id === completedId ? null : oldRequest;
    const entry: Entry = { tip: head, at: Date.now(), request, loading: true };
    cache.set(name, entry);
    if (request !== oldRequest) publish();
    void lookupBranchRequest({ ...connection, source: name }).then(data => {
      if (cache.get(name) !== entry) return;
      entry.request = data.requests.find(item => item.id !== completedId) ?? null;
      if (request && !data.requests.some(item => item.id === request.id)) {
        onRequestEndedRef.current(connection, request);
      }
      publish();
    }).catch(() => {
      if (cache.get(name) === entry) entry.at = 0;
    }).finally(() => { entry.loading = false; });
  }, [cache, connection]);

  useEffect(() => {
    if (!connection || branches.length === 0) return;
    for (const { name, head } of branches) read(name, head);
    const onFocus = () => {
      for (const { name, head } of branches) read(name, head, !!cache.get(name)?.request);
    };
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      for (const { name, head } of branches) {
        if (cache.get(name)?.request) read(name, head);
      }
    }, REFRESH_MS);
    return () => { window.removeEventListener("focus", onFocus); window.clearInterval(timer); };
  }, [branches, cache, connection, read]);

  const refresh = useCallback((source: string, completedId?: number) => {
    const branch = branches.find(b => b.name === source);
    if (branch) read(source, branch.head, true, completedId);
  }, [branches, read]);

  const requests = useMemo(() => {
    const out: Record<string, LaneRequest> = {};
    if (!connection) return out;
    const sameInbox = connection.provider === "gitlab" && !!inboxInstance
      && connection.instanceUrl.replace(/\/+$/, "") === inboxInstance.replace(/\/+$/, "");
    for (const { name } of branches) {
      const request = cache.get(name)?.request;
      if (!request) continue;
      const row = sameInbox ? inbox?.find((item) => item.id === request.id) : undefined;
      out[name] = {
        id: request.id, number: request.number,
        provider: connection.provider,
        label: `${connection.provider === "gitlab" ? "!" : "#"}${request.number}`,
        title: request.title, url: request.url, target: request.target,
        draft: row?.draft, pipeline: row?.pipelineStatus ?? null, mergeStatus: row?.detailedMergeStatus ?? null,
        inboxId: row?.id,
      };
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, cache, branches, connection, inbox, inboxInstance]);
  return { requests, refresh };
}

/** Underlying request for a lane branch, for opening it. */
export function laneRequestItem(request: LaneRequest, branch: string): PlatformRequest {
  return { id: request.id, number: request.number, url: request.url, title: request.title, target: request.target, source: branch };
}
