import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { CheckProgress } from "./dailyCheck";
import { invoke } from "./git.ts";
import { tf, tx, type Language } from "./i18n.ts";

type Action = "open" | "check" | "settings" | "mcp";
type MenuState = { hasProjects: boolean; busy: boolean; progress: CheckProgress | null };

export function statusMenuModel({ hasProjects, busy, progress }: MenuState) {
  return {
    show: tx("显示 GitKit"),
    open: tx("打开项目…"),
    check: !progress ? tx("检查项目更新") : progress.paused
      ? tx("项目检查已暂停") : tf("正在检查项目 {0}/{1}", progress.current + 1, progress.total),
    mcp: tx("MCP 服务…"),
    settings: tx("设置…"),
    quit: tx("退出 GitKit"),
    canOpen: !busy,
    canCheck: hasProjects && !busy && !progress,
  };
}

export function useStatusMenu(language: Language, state: MenuState, onAction: (action: Action) => void) {
  const [ready, setReady] = useState(false);
  const handler = useRef(onAction);
  useLayoutEffect(() => { handler.current = onAction; }, [onAction]);
  useEffect(() => {
    if (!isTauri() || !navigator.platform.startsWith("Mac")) return;
    let disposed = false;
    const registration = listen<Action>("gitkit-status-action", ({ payload }) => {
      if (!disposed) handler.current(payload);
    }, { target: "main" });
    void registration.then(() => { if (!disposed) setReady(true); })
      .catch(error => console.error("GitKit menu bar subscription failed", error));
    return () => { disposed = true; void registration.then(stop => stop(), () => {}); };
  }, []);

  const { hasProjects, busy, progress } = state;
  useEffect(() => {
    if (!ready) return;
    void invoke("sync_status_menu", { model: statusMenuModel({ hasProjects, busy, progress }) })
      .catch(error => console.error("GitKit menu bar update failed", error));
  }, [ready, language, hasProjects, busy, progress?.current, progress?.total, progress?.paused]);
}
