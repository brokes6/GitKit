import { AiSettings } from "./AiSettings";
import { SettingsGroup, SettingsHeader, SettingsRow } from "./SettingsParts";
import { MigrationPreview, RepositoryUpdate, type Migration } from "./MigrationPreview";
import { backups } from "./migration";
import { InstanceCard, InstanceFields } from "./InstanceCard";
import { connectionMessage, instanceName, networkHint, readProfile, saveProfile, type AccountCheck, type InstanceProfile, type Provider } from "./instanceConnection";
import { BranchSelect } from "./BranchSelect";
import { useChoiceHighlight } from "./useChoiceHighlight";
import { SuccessIcon } from "./SuccessIcon";
import { FileTree, type FileTreeButtonProps } from "./FileTree";
import { tf, tx, translateNativeMessage, getLanguage, getCurrentLanguage, setCurrentLanguage } from "./i18n";
import type { Language } from "./i18n";
import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useDeferredValue, useTransition, createContext, useContext, Fragment, memo, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Toaster } from "sonner";
import { toast } from "./toast";
import { requestRepository, readGlabInstances, saveGlabInstances, matchGlabInstance, glabCloneTarget, glabLoginCommand } from "./branchRequest";
import { useBranchRequest, type RequestConnection } from "./useBranchRequest";
import { copyWithToast } from "./clipboard";
import { isTopDialog, useDialogFocus } from "./dialogFocus";
import { setClockActive, subscribeClock, useClockTick } from "./clock";
import { useExitPresence, useOutsideMenuPress } from "./menuPresence";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "@tauri-apps/api/core";
import { ghLoginCommand, loadGithubAccounts, readGithubAccounts, saveGithubAccounts, type GithubAccount } from "./githubCli";
import { DAILY_CHECK_DEFAULT, nextCheckLabel, shouldPresentCheck, validCheckTime } from "./dailyCheck";
import type { DailyCheck, CheckProgress, CheckSnapshot, CheckResult } from "./dailyCheck";
import {
  GitBranch, GitMerge, GitPullRequest, Download, RefreshCw,
  Layers, ChevronRight, ChevronDown, Copy, Check, GitCommit, FileText, Info,
  Moon, Sun, Monitor, Plus, Minus, X, FolderOpen, ArrowRight,
  EyeOff, Eye, Folder, AlertCircle, AlertTriangle, Cloud, GitBranchPlus, ChevronLeft,
  Trash2, Users, Bell, Github, Bot, Sparkles, Languages, RotateCcw, TerminalSquare,
  Tag as TagIcon, Square, DownloadCloud, Pencil, FolderGit2, FolderCheck, Search, MoreHorizontal,
  ArrowDown, ArrowUp, ExternalLink, Maximize2, History, ChevronsUpDown, MessageSquare, Columns3,
} from "lucide-react";
import {
  loadProjectStatusSummary, readPushInfo, invoke, pickRepoFolder, openRepo, initRepo, loadBranches, loadRemotes, loadHistory,
  loadWorkingStatus, ignoreUntracked, stageFiles, unstageFiles, loadCommitFiles, commitFileDiff, workingFileDiff, filePreview,
  attributeBranches, hasChanges, checkoutBranch, checkoutRemoteBranch, stashPush, stashList, stashApply, stashDrop, stashFiles, stashFileDiff, cherryPick, cherryPickPreflight,
  createBranch, undoBranchCreation, type BranchCreation, deleteBranch, renameBranch, removeWorktree, checkoutSync, commit as gitCommit, undoCommitPreview, undoLastCommit, fetchAll, pull, push, forcePushTarget, forcePushPreview, forcePush,
  createPullRequest, lookupBranchRequest, openPlatformRequest, type PlatformRequest, BranchInUseError, branchColor, createBranchColors, checkForUpdate, getAppVersion, discardFile, discardAll,
  checkDeps, mergePreview, loadTags, createTag, pushTag, githubCreateRepo, gitlabCreateRepo, gitRemoteAdd,
  cloneRepo, pickCloneParent, repoNameFromUrl, startWatch, stopWatch,
  cancelGitOp, isCancelled, syncLocal, revealInFileManager,
  authorColor, authorInitials, loadFileHistory, loadFileTraceDiff, loadFileBlame,
  localMergePreview, mergeLocal, loadRepoOperation, continueMerge, abortMerge, continueCherryPick, abortCherryPick, mergeTool, loadProjectOverview,
} from "./git";
import type { DepInfo, Tag, RepoInfo, CreatedRepo, CloneProgress, GitProgress, BehindBranch, WorkingTreeChanged, ForcePushPreview, FileHistoryPage, FileTraceDiff, FileBlame, LocalMergePreview, RepositoryOperation, GhAccount } from "./git";
import { buildDiffView, readDiffPreview, type DiffMark, type DiffPair, type DiffRowData } from "./diffRows";
import { captureDiffPosition, diffSource, restoreDiffPosition, type DiffPosition } from "./diffViewport";
import { useDiffReader } from "./useDiffReader";
import { DiffBlocks, DIFF_BLOCK_THRESHOLD } from "./DiffBlocks";
import { diffSyntaxKey, highlightDiffRows } from "./diffSyntax";
import { MergeRequestDiffComment, MergeRequestLineDiscussions, type MrLineCommentActions } from "./MergeRequestDiffComment";
import { isMrCommentableLine, mrCommentLineKey, mrLineDiscussionIndex } from "./mrDiffCommentHelpers";
import type { DiffSyntaxToken, DiffSyntaxPalette } from "./diffSyntax";
import { workingFileKey, workingFileCount, sameWorking, mergeWorkingPaths, shouldRefreshWorkingFile } from "./workingStatus";
import type { WorkingFile } from "./workingStatus";
import type { BranchColors } from "./branchColors";
import { LanesWorkspace } from "./lanes/LanesWorkspace";
import type { LaneMenuItem } from "./lanes/LanesWorkspace";
import { useBranchColor } from "./lanes/laneColors";
import { laneRequestItem, useLaneRequests } from "./lanes/useLaneRequests";
import { updateBackground, useBackgroundSettings } from "./lanes/backgroundSettings";
import { WorkspaceBackground } from "./lanes/PixelField";
import { LanesSettings } from "./lanes/LanesSettings";
import type { LanesSettingsProject } from "./lanes/LanesSettings";
import { relTime } from "./lanes/util";
import "./lanes/drawer.css";
import "./lanes/workspace.css";
import "./styles/diff.css";
import { DialogPresence, useDialogPresence } from "./DialogPresence";
import { Skeleton, CodeSkeleton } from "./Skeleton";
import { useAppForeground } from "./useAppForeground";
import { useStatusMenu } from "./useStatusMenu";
import { type GithubInboxAccount, MergeRequestPopover, MergeRequestDetail } from "./MergeRequests";
import type { MrSummary } from "./mergeRequestTypes";
import { useMergeRequests } from "./useMergeRequests";
import { mrCommitFiles, mrErrorMessage } from "./mergeRequestHelpers";
export type { WorkingFile } from "./workingStatus";
import "./styles/settings.css";

// ─── theme ────────────────────────────────────────────────────────────────────

export interface ThemeColors {
  bg: string;
  bgPanel: string;
  glass: string;
  glassBorder: string;
  sidebarBg: string;     // left branch/tree panel (blurred translucent surface)
  diffBg: string;        // diff / file-preview surface
  diffHeaderBg: string;  // diff sticky header (translucent diffBg)
  dialogBg: string;      // elevated surface: dialogs, popovers, detail panel
  windowBg: string;
  shadowWindow: string;
  shadowEl: string;
  border: string;
  text: string;
  textSec: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentBg: string;
  accentFg: string;
  accent2: string;     // secondary brand hue (info / links / secondary emphasis)
  accent2Bg: string;
  accent2Fg: string;
  accent3: string;     // tertiary brand hue (highlights / secondary CTAs)
  accent3Bg: string;
  accent3Fg: string;
  green: string;
  greenBg: string;
  red: string;
  redBg: string;
  amber: string;
  rowHover: string;
  rowSelected: string;
  rowSelectedAccent: string;
  rowCurrent: string;      // current-branch row highlight (neutral, not accent)
  rowCurrentHover: string;
  scrim: string;           // veil behind the sliding detail panel
  disabledBg: string;
  inputBg: string;
  inputBorder: string;
  isDark: boolean;
}

const DARK: ThemeColors = {
  bg: "#262523",
  bgPanel: "#201F1D",
  glass: "rgba(38,37,35,0.82)",
  glassBorder: "rgba(255,255,255,0.09)",
  sidebarBg: "rgba(30,29,27,0.9)",
  diffBg: "#1B1A18",
  diffHeaderBg: "rgba(27,26,24,0.9)",
  dialogBg: "rgba(33,31,29,0.99)",
  windowBg: "#171614",
  shadowWindow:
    "0 1px 0 inset rgba(255,255,255,0.07), 0 0 0 1px rgba(255,255,255,0.06), 0 32px 84px -18px rgba(0,0,0,0.72), 0 8px 24px -6px rgba(0,0,0,0.42)",
  shadowEl: "0 1px 0 inset rgba(255,255,255,0.05), 0 6px 20px -6px rgba(0,0,0,0.42), 0 1px 3px rgba(0,0,0,0.26)",
  border: "rgba(255,255,255,0.09)",
  text: "#ECE9E2",
  textSec: "#B7B1A6",
  textMuted: "#918A80",
  textFaint: "#6A645B",
  accent: "#D2795B",
  accentBg: "rgba(210,121,91,0.15)",
  accentFg: "#E9AB8D",
  accent2: "#CDA05E",
  accent2Bg: "rgba(205,160,94,0.15)",
  accent2Fg: "#E0C088",
  accent3: "#7E9C6A",
  accent3Bg: "rgba(126,156,106,0.15)",
  accent3Fg: "#A8C596",
  green: "#67B98C",
  greenBg: "rgba(103,185,140,0.10)",
  red: "#E07A5F",
  redBg: "rgba(224,122,95,0.10)",
  amber: "#E0A94E",
  rowHover: "rgba(255,255,255,0.05)",
  rowSelected: "rgba(210,121,91,0.15)",
  rowSelectedAccent: "#D2795B",
  rowCurrent: "rgba(255,255,255,0.08)",
  rowCurrentHover: "rgba(255,255,255,0.11)",
  scrim: "rgba(0,0,0,0.4)",
  disabledBg: "#303134",
  inputBg: "rgba(255,255,255,0.06)",
  inputBorder: "rgba(255,255,255,0.12)",
  isDark: true,
};

const LIGHT: ThemeColors = {
  bg: "#EFECE5",
  bgPanel: "#FCFAF6",
  glass: "rgba(244,242,236,0.86)",
  glassBorder: "rgba(40,35,30,0.11)",
  sidebarBg: "rgba(238,236,229,0.92)",
  diffBg: "#FAF9F4",
  diffHeaderBg: "rgba(250,249,244,0.92)",
  dialogBg: "#FFFFFF",
  windowBg: "#B8B2A5",
  shadowWindow:
    "0 1px 0 inset rgba(255,255,255,0.9), 0 0 0 1px rgba(40,35,30,0.08), 0 32px 84px -22px rgba(48,38,28,0.22), 0 8px 24px -8px rgba(48,38,28,0.1)",
  shadowEl: "0 1px 0 inset rgba(255,255,255,0.85), 0 6px 18px -8px rgba(48,38,28,0.14), 0 1px 3px rgba(48,38,28,0.06)",
  border: "rgba(40,35,30,0.09)",
  text: "#262523",
  textSec: "#504C46",
  textMuted: "#6F6A61",
  textFaint: "#989188",
  accent: "#C15F3C",
  accentBg: "rgba(193,95,60,0.10)",
  accentFg: "#9E4A2C",
  accent2: "#B0781E",
  accent2Bg: "rgba(176,120,30,0.10)",
  accent2Fg: "#8A5E14",
  accent3: "#5E8A4E",
  accent3Bg: "rgba(94,138,78,0.10)",
  accent3Fg: "#456B38",
  green: "#4E8A5F",
  greenBg: "rgba(78,138,95,0.10)",
  red: "#C0533F",
  redBg: "rgba(192,83,63,0.09)",
  amber: "#B0781E",
  rowHover: "rgba(40,35,30,0.045)",
  rowSelected: "rgba(193,95,60,0.10)",
  rowSelectedAccent: "#C15F3C",
  rowCurrent: "rgba(40,35,30,0.07)",
  rowCurrentHover: "rgba(40,35,30,0.10)",
  scrim: "rgba(240,238,231,0.5)",
  disabledBg: "#f2f2f2",
  inputBg: "rgba(40,35,30,0.045)",
  inputBorder: "rgba(40,35,30,0.13)",
  isDark: false,
};

// ── "晴空蓝" palette family ─────────────────────────────────────────────────
// Seeds: Primary #5C7CFA → accent, Secondary #74C0FC → accent2, Tertiary
// #CA6E00 → accent3, Neutral #1A1B1E → dark surfaces. Cool neutrals throughout
// (vs. the warm terracotta family above). Accents are deepened on the light
// variant for text contrast on near-white, and brightened on the dark variant.
const BLUE_DARK: ThemeColors = {
  bg: "#1E1F23",
  bgPanel: "#17181B",
  glass: "rgba(30,31,35,0.82)",
  glassBorder: "rgba(255,255,255,0.09)",
  sidebarBg: "rgba(26,27,31,0.9)",
  diffBg: "#141519",
  diffHeaderBg: "rgba(20,21,25,0.9)",
  dialogBg: "rgba(28,29,34,0.99)",
  windowBg: "#0F1013",
  shadowWindow:
    "0 1px 0 inset rgba(255,255,255,0.07), 0 0 0 1px rgba(255,255,255,0.06), 0 32px 84px -18px rgba(0,0,0,0.72), 0 8px 24px -6px rgba(0,0,0,0.42)",
  shadowEl: "0 1px 0 inset rgba(255,255,255,0.05), 0 6px 20px -6px rgba(0,0,0,0.42), 0 1px 3px rgba(0,0,0,0.26)",
  border: "rgba(255,255,255,0.09)",
  text: "#E6E7EB",
  textSec: "#AEB0B8",
  textMuted: "#868992",
  textFaint: "#5E616A",
  accent: "#5C7CFA",
  accentBg: "rgba(92,124,250,0.15)",
  accentFg: "#A9B9FD",
  accent2: "#74C0FC",
  accent2Bg: "rgba(116,192,252,0.15)",
  accent2Fg: "#A7D6FE",
  accent3: "#E08A1E",
  accent3Bg: "rgba(224,138,30,0.15)",
  accent3Fg: "#F0B056",
  green: "#67B98C",
  greenBg: "rgba(103,185,140,0.10)",
  red: "#EF6D6D",
  redBg: "rgba(239,109,109,0.10)",
  amber: "#E0A94E",
  rowHover: "rgba(255,255,255,0.05)",
  rowSelected: "rgba(92,124,250,0.15)",
  rowSelectedAccent: "#5C7CFA",
  rowCurrent: "rgba(255,255,255,0.08)",
  rowCurrentHover: "rgba(255,255,255,0.11)",
  scrim: "rgba(0,0,0,0.4)",
  disabledBg: "#303134",
  inputBg: "rgba(255,255,255,0.06)",
  inputBorder: "rgba(255,255,255,0.12)",
  isDark: true,
};

const BLUE_LIGHT: ThemeColors = {
  bg: "#EEF1F7",
  bgPanel: "#FCFDFF",
  glass: "rgba(243,245,249,0.86)",
  glassBorder: "rgba(30,40,60,0.11)",
  sidebarBg: "rgba(232,236,242,0.92)",
  diffBg: "#F6F8FC",
  diffHeaderBg: "rgba(246,248,252,0.92)",
  dialogBg: "#FFFFFF",
  windowBg: "#AFB6C4",
  shadowWindow:
    "0 1px 0 inset rgba(255,255,255,0.9), 0 0 0 1px rgba(30,40,60,0.08), 0 32px 84px -22px rgba(34,44,68,0.22), 0 8px 24px -8px rgba(34,44,68,0.1)",
  shadowEl: "0 1px 0 inset rgba(255,255,255,0.85), 0 6px 18px -8px rgba(34,44,68,0.14), 0 1px 3px rgba(34,44,68,0.06)",
  border: "rgba(30,35,50,0.09)",
  text: "#1A1B1E",
  textSec: "#464953",
  textMuted: "#676B76",
  textFaint: "#9499A4",
  accent: "#4263EB",
  accentBg: "rgba(66,99,235,0.10)",
  accentFg: "#3452D4",
  accent2: "#2B8AE0",
  accent2Bg: "rgba(43,138,224,0.10)",
  accent2Fg: "#1E72C4",
  accent3: "#CA6E00",
  accent3Bg: "rgba(202,110,0,0.10)",
  accent3Fg: "#9E5600",
  green: "#4E8A5F",
  greenBg: "rgba(78,138,95,0.10)",
  red: "#CE4A4A",
  redBg: "rgba(206,74,74,0.09)",
  amber: "#B0781E",
  rowHover: "rgba(30,35,50,0.045)",
  rowSelected: "rgba(66,99,235,0.10)",
  rowSelectedAccent: "#4263EB",
  rowCurrent: "rgba(30,40,60,0.07)",
  rowCurrentHover: "rgba(30,40,60,0.10)",
  scrim: "rgba(236,239,244,0.5)",
  disabledBg: "#f2f2f2",
  inputBg: "rgba(30,35,50,0.045)",
  inputBorder: "rgba(30,35,50,0.13)",
  isDark: false,
};

// ── palette factory ─────────────────────────────────────────────────────────
// Derives a full ThemeColors from a compact seed (surfaces + text ramp + three
// brand hues). Shared constants (shadows, overlays, semantic green/red/amber)
// are filled in here so a new family needs only its distinctive colours. The
// hand-tuned "warm"/"blue" families above stay explicit; new families use this.
const hexRgb = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgba = (hex: string, a: number): string => `rgba(${hexRgb(hex).join(",")},${a})`;

// A "half" describes one mode (light or dark) of a family via seed colours.
interface Half {
  bg: string; bgPanel: string; windowBg: string;
  sidebar: string; diff: string; dialog: string; // dialog: dark hex, or "#FFFFFF" on light
  text: string; textSec: string; textMuted: string; textFaint: string;
  accent: string; accentFg: string;
  accent2: string; accent2Fg: string;
  accent3: string; accent3Fg: string;
}
function buildHalf(h: Half, dark: boolean): ThemeColors {
  const ink = dark ? "255,255,255" : hexRgb(h.text).join(",");
  const line = (a: number) => `rgba(${ink},${a})`;
  const bgA = dark ? 0.15 : 0.10;
  return {
    bg: h.bg, bgPanel: h.bgPanel, windowBg: h.windowBg,
    glass: rgba(h.bg, 0.82),
    glassBorder: dark ? "rgba(255,255,255,0.09)" : line(0.12),
    sidebarBg: rgba(h.sidebar, 0.9),
    diffBg: h.diff,
    diffHeaderBg: rgba(h.diff, 0.9),
    dialogBg: dark ? rgba(h.dialog, 0.99) : h.dialog,
    shadowWindow: dark
      ? "0 1px 0 inset rgba(255,255,255,0.07), 0 0 0 1px rgba(255,255,255,0.06), 0 32px 84px -18px rgba(0,0,0,0.72), 0 8px 24px -6px rgba(0,0,0,0.42)"
      : "0 1px 0 inset rgba(255,255,255,0.9), 0 0 0 1px rgba(30,35,45,0.08), 0 32px 84px -22px rgba(30,35,45,0.22), 0 8px 24px -8px rgba(30,35,45,0.1)",
    shadowEl: dark
      ? "0 1px 0 inset rgba(255,255,255,0.05), 0 6px 20px -6px rgba(0,0,0,0.42), 0 1px 3px rgba(0,0,0,0.26)"
      : "0 1px 0 inset rgba(255,255,255,0.85), 0 6px 18px -8px rgba(30,35,45,0.14), 0 1px 3px rgba(30,35,45,0.06)",
    border: line(dark ? 0.09 : 0.09),
    text: h.text, textSec: h.textSec, textMuted: h.textMuted, textFaint: h.textFaint,
    accent: h.accent, accentBg: rgba(h.accent, bgA), accentFg: h.accentFg,
    accent2: h.accent2, accent2Bg: rgba(h.accent2, bgA), accent2Fg: h.accent2Fg,
    accent3: h.accent3, accent3Bg: rgba(h.accent3, bgA), accent3Fg: h.accent3Fg,
    green: dark ? "#67B98C" : "#4E8A5F", greenBg: dark ? "rgba(103,185,140,0.10)" : "rgba(78,138,95,0.10)",
    red: dark ? "#EF6D6D" : "#CE4A4A", redBg: dark ? "rgba(239,109,109,0.10)" : "rgba(206,74,74,0.09)",
    amber: dark ? "#E0A94E" : "#B0781E",
    rowHover: line(dark ? 0.05 : 0.045),
    rowSelected: rgba(h.accent, bgA), rowSelectedAccent: h.accent,
    rowCurrent: line(dark ? 0.08 : 0.07), rowCurrentHover: line(dark ? 0.11 : 0.10),
    scrim: dark ? "rgba(0,0,0,0.4)" : rgba(h.bg, 0.6),
    disabledBg: dark ? "#303134" : "#f2f2f2",
    inputBg: line(dark ? 0.06 : 0.045), inputBorder: line(dark ? 0.12 : 0.13),
    isDark: dark,
  };
}
function buildPalette(id: PaletteId, label: string, dark: Half, light: Half): Palette {
  return { id, label, light: buildHalf(light, false), dark: buildHalf(dark, true) };
}

// 森野绿 — emerald / forest green
const GREEN = buildPalette("green", "森野绿",
  { bg: "#181B19", bgPanel: "#121412", windowBg: "#0C0E0C",
    sidebar: "#141614", diff: "#101210", dialog: "#22251F",
    text: "#E4E9E3", textSec: "#ABB4AA", textMuted: "#848F83", textFaint: "#5B645A",
    accent: "#3FB27F", accentFg: "#83D9AE", accent2: "#2DB8A8", accent2Fg: "#7ED9CD", accent3: "#E0A44E", accent3Fg: "#F0C583" },
  { bg: "#ECF1EC", bgPanel: "#FCFEFB", windowBg: "#AEBBAE",
    sidebar: "#E7EDE6", diff: "#F5F9F4", dialog: "#FFFFFF",
    text: "#18201A", textSec: "#454C45", textMuted: "#656D64", textFaint: "#949C93",
    accent: "#1F9D63", accentFg: "#177349", accent2: "#1E93C4", accent2Fg: "#156F96", accent3: "#CA8A00", accent3Fg: "#9E6A00" });

// 暮光紫 — violet / dracula
const VIOLET = buildPalette("violet", "暮光紫",
  { bg: "#1E1B26", bgPanel: "#17141F", windowBg: "#100E17",
    sidebar: "#1A1723", diff: "#141119", dialog: "#26222F",
    text: "#E8E4F0", textSec: "#B3ADC3", textMuted: "#8A849A", textFaint: "#605A70",
    accent: "#A98BFF", accentFg: "#C9B6FF", accent2: "#FF79C6", accent2Fg: "#FFB0DE", accent3: "#59C9E8", accent3Fg: "#9BE0F2" },
  { bg: "#F0ECF8", bgPanel: "#FDFCFF", windowBg: "#B7B0C6",
    sidebar: "#EDE8F5", diff: "#F8F5FC", dialog: "#FFFFFF",
    text: "#211C2B", textSec: "#4A4358", textMuted: "#6A6378", textFaint: "#9891A6",
    accent: "#7C4DFF", accentFg: "#5B2FD6", accent2: "#D6459A", accent2Fg: "#A82F76", accent3: "#2196C4", accent3Fg: "#166F94" });

// 玫瑰 — rose / rosé pine
const ROSE = buildPalette("rose", "玫瑰",
  { bg: "#221A1E", bgPanel: "#1B1418", windowBg: "#130E11",
    sidebar: "#1E1619", diff: "#171114", dialog: "#2A2126",
    text: "#F0E4E9", textSec: "#C2ACB5", textMuted: "#98828B", textFaint: "#6C5B63",
    accent: "#EB6F92", accentFg: "#F4A6BD", accent2: "#C4A7E7", accent2Fg: "#DBC7F2", accent3: "#F6C177", accent3Fg: "#FAD6A0" },
  { bg: "#F6ECEF", bgPanel: "#FFFCFD", windowBg: "#C6B0B6",
    sidebar: "#F5E8EC", diff: "#FDF5F7", dialog: "#FFFFFF",
    text: "#2B1C22", textSec: "#56424B", textMuted: "#766169", textFaint: "#A58F97",
    accent: "#C4457A", accentFg: "#98305C", accent2: "#907AA9", accent2Fg: "#6E5A85", accent3: "#B57A1E", accent3Fg: "#8A5C12" });

// 石墨 — graphite / minimalist neutral
const GRAPHITE = buildPalette("graphite", "石墨",
  { bg: "#1B1C1E", bgPanel: "#151618", windowBg: "#0D0E0F",
    sidebar: "#18191B", diff: "#111213", dialog: "#232426",
    text: "#ECEEF2", textSec: "#B8BCC4", textMuted: "#8F949D", textFaint: "#666A72",
    accent: "#4563D3", accentFg: "#AFC0FF", accent2: "#4563D3", accent2Fg: "#AFC0FF", accent3: "#4563D3", accent3Fg: "#AFC0FF" },
  { bg: "#EFF1F4", bgPanel: "#FDFDFE", windowBg: "#B4B6BA",
    sidebar: "#EFF1F4", diff: "#F7F8FA", dialog: "#FFFFFF",
    text: "#181A1F", textSec: "#444851", textMuted: "#656A74", textFaint: "#8E939D",
    accent: "#4567F2", accentFg: "#2F50D5", accent2: "#4567F2", accent2Fg: "#2F50D5", accent3: "#4567F2", accent3Fg: "#2F50D5" });

// Theme families: each supplies a light + dark variant. `themeMode`
// (dark/light/system) still decides which variant renders; the family only
// swaps the colour set. Add new families here — the settings picker enumerates
// PALETTE_ORDER automatically.
const PALETTE_ORDER = ["warm", "blue", "green", "violet", "rose", "graphite"] as const;
type PaletteId = typeof PALETTE_ORDER[number];
interface Palette { id: PaletteId; label: string; light: ThemeColors; dark: ThemeColors }
const PALETTES: Record<PaletteId, Palette> = {
  warm: { id: "warm", label: "暖陶土", light: LIGHT, dark: DARK },
  blue: { id: "blue", label: "晴空蓝", light: BLUE_LIGHT, dark: BLUE_DARK },
  green: GREEN, violet: VIOLET, rose: ROSE, graphite: GRAPHITE,
};

const ThemeCtx = createContext<ThemeColors>(DARK);
const useTheme = () => useContext(ThemeCtx);
type ThemeMode = "dark" | "light" | "system";

// ─── constants ────────────────────────────────────────────────────────────────

const R = 10; // unified border-radius base

// ─── types ────────────────────────────────────────────────────────────────────

export interface Author { name: string; email: string; initials: string; color: string }
export interface CommitFile {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  additions: number; deletions: number; diff?: string; diffError?: boolean; diffNotice?: string;
}
export interface Commit {
  hash: string; fullHash: string; message: string; body?: string;
  author: Author; date: string; committerDate?: string; patchId?: string;
  lane: number; tags?: string[]; parents: string[];
  stats: { additions: number; deletions: number; files: number };
  files: CommitFile[];
  branchLabel?: string;       // primary branch (drives lane colour)
  branchLabels?: string[];    // every branch whose first-parent backbone reaches here
  // Reachable only from refs outside branches/remotes/tags/HEAD (for example an
  // app-internal savepoint ref). Set only while "其他引用" is switched on.
  otherRefsOnly?: boolean;
  otherRefs?: string[];       // full names of such refs pointing directly at this commit
  isStash?: boolean;          // stash tip — rendered as a single collapsed node
  stashIndex?: number;        // reflog position used by apply/drop/detail actions
  stashBranch?: string;       // branch recorded in the stash reflog subject
  // Smart-merge presentation only. The commits remain independent Git objects;
  // this list lets one logical row disclose every matching branch/hash.
  equivalentCommits?: Commit[];
}
// `worktree` — absolute path of the linked worktree holding this branch, when
// one does. Such a branch can't be checked out or deleted until it's released.
export interface Branch { name: string; remote?: string; isRemote?: boolean; ahead: number; behind: number; current: boolean; color: string; head?: string; worktree?: string; creation?: BranchCreation }
export interface Stash { hash: string; index: number; message: string; branch: string; date: string }
export interface Remote { name: string; url: string; branches: string[] }
export interface GraphRowInfo {
  passthrough: number[]; dotLane: number; hasTopLine: boolean; hasBottomLine: boolean;
  topMerges: { fromLane: number; toLane: number }[];
  bottomBranches: { fromLane: number; toLane: number }[];
  isMerge: boolean;
  colors?: {
    dot: string; line: string;
    pass: Record<number, string>;
    top: string[];
    bottom: string[];
  };
}
type GitOperationKind = "fetch" | "pull" | "push";
interface OperationContext {
  project: string;
  path: string;
  branch: string;
  target?: string;
}
type OperationOutcome = "running" | "success" | "error" | "cancelled";
interface OperationDisplay {
  kind: GitOperationKind | "other";
  title: string;
  context: OperationContext;
  progress: GitProgress | null;
  outcome: OperationOutcome;
  phase?: string;
}
export interface Project {
  id: string; name: string; branch: string; color: string; changes: number; path: string;
  initialized?: boolean;
}


// ─── helpers ──────────────────────────────────────────────────────────────────

function formatRelativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  if (diff < 60000) return tx("刚刚");
  const min = Math.floor(diff / 60000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  if (min < 60) return tf("{0} 分钟前", min);
  if (h  < 24)  return tf("{0} 小时前", h);
  if (d  < 7)   return tf("{0} 天前", d);
  return new Date(dateStr).toLocaleDateString(getCurrentLanguage(), { month: "short", day: "numeric" });
}

// Re-renders only when the visible text changes (not on every clock tick), so a
// long timeline of these costs almost nothing between minute boundaries.
function RelativeTime({ date }: { date: string }) {
  const text = useSyncExternalStore(subscribeClock, () => formatRelativeTime(date));
  return <>{text}</>;
}

function formatFullDate(dateStr: string, includeSeconds = false): string {
  return new Date(dateStr).toLocaleString(getCurrentLanguage(), {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" as const } : {}),
  });
}

function fileManagerActionLabel(): string {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent.toLocaleLowerCase();
  if (agent.includes("macintosh") || agent.includes("mac os")) return tx("在访达中打开");
  if (agent.includes("windows")) return tx("在文件资源管理器中打开");
  return tx("在文件管理器中打开");
}

// ─── Avatar ───────────────────────────────────────────────────────────────────

export function Avatar({ author, size = 28 }: { author: Pick<Author, "initials" | "color">; size?: number }) {
  const compact = size <= 18;
  return (
    <div className="flex items-center justify-center flex-shrink-0 font-semibold"
      style={{
        width: size, height: size,
        borderRadius: Math.min(R, Math.round(size / 4)),
        backgroundColor: author.color,
        backgroundImage: "linear-gradient(145deg, rgba(0, 0, 0, 0.16) 0%, rgba(0, 0, 0, 0.02) 48%, rgba(255, 255, 255, 0.28) 100%)",
        color: "#fff",
        fontSize: compact ? Math.max(9, Math.floor(size * 0.56)) : Math.floor(size * 0.4),
        lineHeight: 1,
      }}>
      {author.initials}
    </div>
  );
}

// ─── glass helper ─────────────────────────────────────────────────────────────

function glassStyle(t: ThemeColors, extra: React.CSSProperties = {}): React.CSSProperties {
  return {
    background: t.glass,
    backdropFilter: "blur(18px) saturate(135%)",
    WebkitBackdropFilter: "blur(18px) saturate(135%)",
    borderBottom: `1px solid ${t.glassBorder}`,
    ...extra,
  };
}

// ─── TitleBar ─────────────────────────────────────────────────────────────────

const THEME_META: Record<ThemeMode, { Icon: typeof Moon; label: string }> = {
  dark:   { Icon: Moon,    label: "暗色" },
  light:  { Icon: Sun,     label: "亮色" },
  system: { Icon: Monitor, label: "跟随系统" },
};

// Windows has no native overlay title bar, so we render our own controls there.
// macOS keeps its native traffic lights (Overlay title bar) and skips these.
const IS_WINDOWS = typeof navigator !== "undefined" && navigator.userAgent.includes("Windows");
const WINDOW_CONTROL_WIDTH = 44;

// Minimize / maximize / close for the borderless Windows window.
function WindowControls() {
  const t = useTheme();
  const win = getCurrentWindow();
  const hover = (bg: string, fg: string) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.background = bg; e.currentTarget.style.color = fg; },
    onMouseLeave: (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = t.textMuted; },
  });
  const cls = "flex items-center justify-center flex-shrink-0 cursor-pointer transition-colors duration-100";
  return (
    <div className="absolute inset-y-0 right-0 flex items-stretch">
      <button title={tx("最小化")} aria-label={tx("最小化窗口")} onClick={() => { void win.minimize(); }} className={cls}
        style={{ width: WINDOW_CONTROL_WIDTH, color: t.textMuted }} {...hover(t.inputBg, t.text)}>
        <Minus size={15} />
      </button>
      <button title={tx("最大化 / 还原")} aria-label={tx("最大化或还原窗口")} onClick={() => { void win.toggleMaximize(); }} className={cls}
        style={{ width: WINDOW_CONTROL_WIDTH, color: t.textMuted }} {...hover(t.inputBg, t.text)}>
        <Square size={11} />
      </button>
      <button title={tx("关闭")} aria-label={tx("关闭窗口")} onClick={() => { void win.close(); }} className={cls}
        style={{ width: WINDOW_CONTROL_WIDTH, color: t.textMuted }} {...hover("#e81123", "#fff")}>
        <X size={16} />
      </button>
    </div>
  );
}

function GlideList({ children, className = "", style, insetY = 0 }: {
  children: React.ReactNode; className?: string; style?: React.CSSProperties; insetY?: number;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const currentRowRef = useRef<HTMLElement | null>(null);

  const showRow = (row: HTMLElement) => {
    if (currentRowRef.current === row) return;
    const highlight = highlightRef.current;
    if (!highlight) return;
    if (!currentRowRef.current) highlight.style.transition = "none";
    highlight.style.height = `${row.offsetHeight - insetY * 2}px`;
    highlight.style.transform = `translate3d(0, ${row.offsetTop + insetY}px, 0)`;
    highlight.style.opacity = "1";
    currentRowRef.current = row;
    if (listRef.current) listRef.current.dataset.gliding = "true";
    if (highlight.style.transition === "none") {
      requestAnimationFrame(() => { highlight.style.transition = ""; });
    }
  };
  const hide = () => {
    currentRowRef.current = null;
    if (highlightRef.current) highlightRef.current.style.opacity = "0";
    if (listRef.current) listRef.current.dataset.gliding = "false";
  };
  const rowFrom = (target: EventTarget | null) => {
    const row = target instanceof Element ? target.closest<HTMLElement>("[data-glide-row]") : null;
    return row && listRef.current?.contains(row) ? row : null;
  };

  return (
    <div ref={listRef} className={`gk-glide-list relative flex flex-col ${className}`} style={style}
      onPointerOver={(event) => {
        if (event.pointerType !== "touch") {
          const row = rowFrom(event.target);
          if (row) showRow(row);
        }
      }}
      onPointerLeave={hide}
      onFocusCapture={(event) => {
        const row = rowFrom(event.target);
        if (row) showRow(row);
      }}
      onBlurCapture={(event) => {
        if (!listRef.current?.contains(event.relatedTarget as Node | null)) hide();
      }}
      onTransitionEndCapture={(event) => {
        if (event.target === currentRowRef.current && event.propertyName === "grid-template-rows") {
          const row = currentRowRef.current;
          if (row && highlightRef.current) highlightRef.current.style.height = `${row.offsetHeight - insetY * 2}px`;
        }
      }}>
      <div ref={highlightRef} className="gk-glide-highlight" aria-hidden="true" />
      {children}
    </div>
  );
}

function OperationCapsule({ kind, title, context, progress, outcome, settledPhase, cancelling, closing, onCancel, onEngagementChange }: {
  kind: GitOperationKind | "other";
  title: string;
  context: OperationContext;
  progress: GitProgress | null;
  outcome: OperationOutcome;
  settledPhase?: string;
  cancelling: boolean;
  closing: boolean;
  onCancel: () => void;
  onEngagementChange: (engaged: boolean) => void;
}) {
  const t = useTheme();
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const running = outcome === "running";
  const cancellable = running && (kind === "fetch" || kind === "pull");
  const errorAction = outcome === "error";
  const actionVisible = cancellable || errorAction;
  const pct = progress?.percent;
  const summaryPct = outcome === "success" ? 100 : pct;
  const phase = translateNativeMessage(cancelling
    ? tx("正在取消…")
    : settledPhase ?? progress?.phase
      ?? (kind === "push" ? tx("正在等待远程响应…") : kind === "other" ? tx("正在更新工作区…") : tx("正在连接远程…")));
  const statusColor = outcome === "success" ? t.green : outcome === "error" ? t.red
    : outcome === "cancelled" ? t.textMuted : t.accent;
  const StatusIcon = running ? RefreshCw : outcome === "success" ? Check : outcome === "error" ? AlertTriangle : X;
  const barInset = outcome === "success" ? 0 : pct != null ? 100 - pct : running ? undefined : 0;
  useEffect(() => { setCopyState("idle"); }, [outcome, settledPhase, context.path]);
  const copyErrorForAI = async () => {
    if (!errorAction || copyState === "copying") return;
    setCopyState("copying");
    try {
      const appVersion = await getAppVersion();
      const safeError = phase
        .replace(/(https?:\/\/)[^/\s@]+@/gi, "$1[REDACTED]@")
        .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,})\b/g, "[REDACTED_TOKEN]")
        .replace(/(authorization:\s*(?:bearer|basic)\s+)\S+/gi, "$1[REDACTED]");
      const operation = kind === "fetch" ? tx("获取（Fetch）") : kind === "pull" ? tx("拉取（Pull）")
        : kind === "push" ? tx("推送（Push）") : tx("切换分支");
      const report = [
        tx("请分析以下 GitKit 操作错误，并给出可能原因和安全的排查步骤。"),
        "",
        tx("## 环境"),
        tf("- GitKit 版本：{0}", appVersion ? `v${appVersion}` : tx("未知")),
        tf("- 系统环境：{0}", navigator.platform || tx("未知")),
        tf("- 运行环境：{0}", navigator.userAgent || tx("未知")),
        tf("- 语言：{0}", navigator.language || tx("未知")),
        tf("- 时间：{0}", new Date().toISOString()),
        "",
        tx("## 操作与仓库"),
        tf("- 操作：{0}", operation),
        tf("- 项目：{0}", context.project),
        tf("- 仓库路径：{0}", context.path),
        tf("- 当前分支：{0}", context.branch || tx("未检出分支")),
        ...(context.target ? [tf("- 目标分支：{0}", context.target)] : []),
        "",
        tx("## 错误信息"),
        safeError,
      ].join("\n");
      await navigator.clipboard.writeText(report);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };
  const CopyStatusIcon = copyState === "copied" ? Check : copyState === "failed" ? AlertTriangle : Copy;
  const copyLabel = copyState === "copying" ? tx("正在整理…") : copyState === "copied" ? tx("已复制，可直接粘贴")
    : copyState === "failed" ? tx("复制失败，请重试") : tx("复制错误信息给 AI");
  return (
    <aside className="gk-operation-capsule fixed" tabIndex={0}
      role={outcome === "error" ? "alert" : "status"} aria-live={outcome === "error" ? "assertive" : "polite"}
      data-outcome={outcome}
      data-closing={closing || undefined}
      onMouseEnter={() => onEngagementChange(true)}
      onMouseLeave={(e) => {
        const focused = e.currentTarget.contains(document.activeElement) ? document.activeElement : null;
        if (focused instanceof HTMLElement) focused.blur();
        onEngagementChange(false);
      }}
      onFocus={() => onEngagementChange(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onEngagementChange(false);
      }}
      aria-label={tf("{0}，项目 {1}，分支 {2}", title, context.project, context.branch)}
      style={{ right: 16, bottom: 40, zIndex: 300, background: t.dialogBg,
        border: `1px solid ${t.glassBorder}`, borderRadius: R + 6, boxShadow: t.shadowWindow,
        "--gk-operation-accent": statusColor, "--gk-operation-track": t.inputBg } as React.CSSProperties}>
      <div className="gk-operation-summary flex items-center gap-2.5 px-3.5">
        <StatusIcon size={15} className={`${running ? "animate-spin " : ""}flex-shrink-0`} aria-hidden="true" style={{ color: statusColor }} />
        <span className="text-xs font-semibold truncate flex-1" style={{ color: t.text }}>{title}</span>
        {summaryPct != null && (
          <span className="text-[11px] font-mono tabular-nums flex-shrink-0" style={{ color: t.textMuted }}>{summaryPct}%</span>
        )}
        <ChevronDown size={13} className="gk-operation-chevron flex-shrink-0" aria-hidden="true" style={{ color: t.textFaint }} />
      </div>
      <div className="gk-operation-details px-3.5 pb-3.5">
        <div className="grid gap-1.5 pt-1.5 text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-9 flex-shrink-0" style={{ color: t.textFaint }}>{tx("项目")}</span>
            <span className="truncate font-medium" style={{ color: t.textSec }} title={context.project}>{context.project}</span>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-9 flex-shrink-0" style={{ color: t.textFaint }}>{context.target ? tx("目标") : tx("分支")}</span>
            <span className="truncate font-mono" style={{ color: t.textSec }} title={context.target ?? context.branch}>
              {(context.target ?? context.branch) || tx("未检出分支")}
            </span>
          </div>
        </div>
        <div className="gk-operation-progress mt-3 overflow-hidden" aria-hidden="true">
          <div className={running && pct == null ? "gk-operation-indeterminate" : undefined}
            style={{ clipPath: barInset != null ? `inset(0 ${barInset}% 0 0 round 999px)` : undefined }} />
        </div>
        <div className={`flex gap-2 mt-2 min-w-0 ${outcome === "error" ? "items-start" : "items-center"}`}>
          <span className={outcome === "error"
            ? "gk-operation-error text-[11px] leading-relaxed break-words"
            : "text-[11px] flex-shrink-0"}
            style={{ color: outcome === "error" ? t.red : t.textSec }} title={outcome === "error" ? phase : undefined}>
            {phase}
          </span>
          {progress?.raw && !cancelling && running && (
            <span className="text-[10px] font-mono truncate flex-1" style={{ color: t.textFaint }} title={progress.raw}>
              {progress.raw}
            </span>
          )}
        </div>
        <div className="gk-operation-action-slot" data-visible={actionVisible || undefined} aria-hidden={!actionVisible}>
          <div className="overflow-hidden">
            <div className="flex justify-end pt-3">
              {cancellable ? (
                <button onClick={onCancel} disabled={cancelling}
                  className="gk-operation-cancel px-3 py-1.5 text-[11px] font-medium"
                  style={{ color: cancelling ? t.textFaint : t.textMuted, borderRadius: R - 2,
                    border: `1px solid ${t.inputBorder}`, cursor: cancelling ? "not-allowed" : "pointer",
                    "--gk-shell-hover": t.rowHover } as React.CSSProperties}>
                  {cancelling ? tx("取消中") : tx("取消")}
                </button>
              ) : errorAction ? (
                <button onClick={copyErrorForAI} disabled={copyState === "copying"}
                  className="gk-operation-copy flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium"
                  style={{ color: copyState === "copied" ? t.green : copyState === "failed" ? t.red : t.textSec,
                    background: copyState === "copied" ? t.greenBg : copyState === "failed" ? t.redBg : "transparent",
                    borderRadius: R - 2, border: `1px solid ${t.inputBorder}`,
                    cursor: copyState === "copying" ? "wait" : "pointer", "--gk-shell-hover": t.rowHover } as React.CSSProperties}>
                  <CopyStatusIcon size={12} aria-hidden="true" /> {copyLabel}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}

function remoteRefName(tag: string, remoteNames: string[]): string | null {
  for (const r of remoteNames) if (tag.startsWith(r + "/")) return tag.slice(r.length + 1);
  return null;
}

// ─── Diff rendering ─────────────────────────────────────────────────────────────

function SyntaxText({ text, tokens, marks = [] }: { text: string; tokens?: DiffSyntaxToken[]; marks?: DiffMark[] }) {
  if (!text) return <>{" "}</>;
  if (!tokens?.length && !marks.length) return <>{text}</>;
  const nodes: React.ReactNode[] = [];
  let pos = 0, tokenIndex = 0, markIndex = 0, tokenEnd = tokens?.[0]?.content.length ?? text.length;
  while (pos < text.length) {
    while (tokens && tokenEnd <= pos && tokenIndex < tokens.length) {
      tokenIndex++;
      tokenEnd = tokens[tokenIndex] ? tokenEnd + tokens[tokenIndex].content.length : text.length;
    }
    while (markIndex < marks.length && marks[markIndex].end <= pos) markIndex++;
    const mark = marks[markIndex];
    const inside = mark && pos >= mark.start;
    const end = Math.min(tokenEnd, inside ? mark.end : mark?.start ?? text.length, text.length);
    const value = text.slice(pos, end), color = tokens?.[tokenIndex]?.color;
    nodes.push(inside || color ? <span key={pos} data-diff-mark={inside ? mark.exact ? "change" : "token" : undefined}
      data-short-edit={inside && mark.exact && mark.end - mark.start <= 3 || undefined}
      style={color ? { color } : undefined}>{value}</span> : value);
    pos = end;
  }
  return <>{nodes}</>;
}

const DiffRow = memo(function DiffRow({ row, index, tokens, side, paired, decorate, dualLayout, commenting = false, onComment }: {
  row: DiffRowData; index: number; tokens?: DiffSyntaxToken[]; side?: "old" | "new"; paired?: boolean; decorate: boolean; dualLayout: boolean;
  commenting?: boolean; onComment?: (event: React.MouseEvent | React.KeyboardEvent) => void;
}) {
  const add = row.kind === "add", del = row.kind === "del", header = row.kind === "hunk";
  const oldNo = side === "new" ? null : row.oldNo, newNo = side === "old" ? null : row.newNo;
  const shared = dualLayout && row.kind === "ctx" && side === "old";
  const number = newNo ?? oldNo;
  const unifiedNumber = shared && row.newNo !== number ? row.newNo : null;
  const hunk = header ? /^(@@.*?@@)\s*(.*)$/.exec(row.text) : null;
  return <div className="gk-code-row" data-diff-index={index} data-kind={row.kind} data-side={side}
    data-paired={paired || undefined} data-diff-copy={dualLayout && row.kind === "ctx" && side === "new" || undefined} data-diff-hunk={row.hunkIndex}
    data-diff-old-line={oldNo ?? undefined} data-diff-new-line={(shared ? row.newNo : newNo) ?? undefined}
    data-commenting={commenting || undefined} tabIndex={onComment ? 0 : undefined}
    onContextMenu={onComment} onKeyDown={onComment ? event => {
      if (event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) onComment(event);
    } : undefined}>
    {header || row.kind === "meta" ? <span className="gk-diff-hunk-text" title={row.text}>
      {hunk ? <><span className="gk-diff-range">{hunk[1]}</span>{hunk[2] && <strong>{hunk[2]}</strong>}</> : row.text}
    </span> : <>
      <span className="gk-diff-gutter" data-sign={add ? "+" : del ? "−" : ""}>
        {unifiedNumber === null ? number : <><span data-gutter-unified="">{unifiedNumber}</span><span data-gutter-side="">{number}</span></>}
      </span>
      <code>{decorate || row.marks?.length ? <SyntaxText text={row.text} tokens={tokens} marks={row.marks} /> : row.text || " "}</code>
    </>}
  </div>;
});

const DiffRows = memo(function DiffRows({ model, lines, filePath, split, dualLayout, lineComments }: {
  model: ReturnType<typeof buildDiffView>; lines: string[]; filePath: string; split: boolean; dualLayout: boolean; lineComments?: MrLineCommentActions;
}) {
  const t = useTheme();
  const { rows, pairs } = model;
  const [commentRow, setCommentRow] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; row: number } | null>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuPresence = useExitPresence(menu);
  const shownMenu = menuPresence.shown;
  const discussionsByLine = useMemo(() => lineComments ? mrLineDiscussionIndex(lineComments.discussions, lineComments.refs, lineComments) : new Map(),
    [lineComments?.discussions, lineComments?.refs, lineComments?.oldPath, lineComments?.newPath]);
  useEffect(() => { if (menu) menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, [menu]);
  const focusRow = (index: number) => rowsRef.current?.querySelector<HTMLElement>('[data-diff-index="' + index + '"]')?.focus({ preventScroll: true });
  const closeMenu = (reason: MenuCloseReason) => { setMenu(null); if (menu && reason !== "outside") focusRow(menu.row); };
  const palette = useMemo<DiffSyntaxPalette>(() => ({
    name: "gitkit-" + t.accent + (t.isDark ? "-dark" : "-light"), dark: t.isDark, text: t.textSec, muted: t.textMuted,
    keyword: t.accentFg, string: t.accent3Fg, number: t.amber, function: t.accent2Fg, type: t.accent2Fg,
  }), [t]);
  const syntaxKey = useMemo(() => diffSyntaxKey(rows, lines, filePath, palette.name), [rows, lines, filePath, palette.name]);
  const [syntaxResult, setSyntaxResult] = useState<{ key: string; tokens: DiffSyntaxToken[][] | null } | null>(null);
  useEffect(() => {
    if (!syntaxKey) return;
    const controller = new AbortController();
    const apply = (tokens: DiffSyntaxToken[][] | null) => {
      if (!controller.signal.aborted) setSyntaxResult({ key: syntaxKey, tokens });
    };
    highlightDiffRows(rows, filePath, palette, syntaxKey, controller.signal, apply).then(apply);
    return () => controller.abort();
  }, [rows, filePath, palette, syntaxKey]);
  const tokens = syntaxResult?.key === syntaxKey ? syntaxResult.tokens : null;
  const renderRow = (i: number, decorate: boolean, side?: "old" | "new", paired = false, key: string | number = i) => {
    const row = rows[i];
    const diffRow = <DiffRow key={key} row={row} index={i} side={side} paired={paired} dualLayout={dualLayout} decorate={decorate} tokens={decorate ? tokens?.[i] : undefined}
      commenting={commentRow === i || menu?.row === i}
      onComment={lineComments && !lineComments.disabledReason && isMrCommentableLine(row) ? event => {
        event.preventDefault(); event.stopPropagation();
        const bounds = event.currentTarget.getBoundingClientRect();
        setMenu({ row: i, x: "clientX" in event ? event.clientX : bounds.left + 30, y: "clientY" in event ? event.clientY : bounds.bottom });
      } : undefined} />;
    if (row.skippedLines !== undefined) return <Fragment key={key}>
      <div className="gk-diff-gap" data-diff-skipped={row.skippedLines}>
        <ChevronsUpDown size={13} aria-hidden="true" />{row.skippedLines === 1 ? tx("1 行未更改") : tf("{0} 行未更改", row.skippedLines)}
      </div>{diffRow}
    </Fragment>;
    if (!lineComments || !isMrCommentableLine(row)) return diffRow;
    const discussions = discussionsByLine.get(mrCommentLineKey({ oldLine: row.oldNo, newLine: row.newNo }));
    return <Fragment key={key}>{diffRow}
      {!!discussions?.length && <MergeRequestLineDiscussions discussions={discussions} />}
      {commentRow === i && <MergeRequestDiffComment actions={lineComments} position={{ oldPath: lineComments.oldPath, newPath: lineComments.newPath, oldLine: row.oldNo, newLine: row.newNo }}
        onClose={() => { setCommentRow(null); focusRow(i); }} />}
    </Fragment>;
  };
  const renderPair = ({ left, right }: DiffPair, decorate: boolean) => {
    const i = (left ?? right)!;
    if (rows[i].kind === "hunk" || rows[i].kind === "meta") return renderRow(i, decorate);
    if (!split) return left === null || right === null || left === right ? renderRow(i, decorate)
      : <Fragment key={left}>{renderRow(left, decorate)}{renderRow(right, decorate)}</Fragment>;
    const paired = left !== null && right !== null && left !== right;
    return <div key={i} className="gk-diff-pair">
      {left !== null ? renderRow(left, decorate, "old", paired) : <div className="gk-diff-pad" aria-hidden="true" />}
      {right === null ? <div className="gk-diff-pad" aria-hidden="true" />
        : renderRow(right, decorate, "new", paired, left === right ? "new" + i : right)}
    </div>;
  };
  return <div ref={rowsRef}><DiffBlocks pairs={pairs} rows={rows} variableComments={!!lineComments} hasSyntax={!!tokens} renderPair={renderPair} />
    {shownMenu && createPortal(<div ref={menuRef}><ContextMenu x={shownMenu.x} y={shownMenu.y} closing={menuPresence.closing} onClose={closeMenu} items={[{ label: tx("评论"), Icon: MessageSquare, onClick: () => {
      if (commentRow !== null && commentRow !== shownMenu.row) {
        toast.message(tx("请先添加或取消当前行评论"));
        rowsRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
      } else { setCommentRow(shownMenu.row); rowsRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus(); }
    } }]} /></div>, document.body)}
  </div>;
});

function DiffSkeleton() {
  const t = useTheme();
  return <CodeSkeleton label={tx("正在读取差异…")} color={t.rowHover} />;
}

function DetailMenuButton({ label, items }: { label: string; items: CtxItem[] }) {
  const t = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const presence = useExitPresence(position);
  const close = (reason: MenuCloseReason) => { setPosition(null); if (reason !== "outside") triggerRef.current?.focus({ preventScroll: true }); };
  useEffect(() => {
    if (position) ref.current?.querySelector<HTMLButtonElement>(".gk-context-menu button")?.focus();
  }, [position]);
  return <div ref={ref} className="gk-detail-menu flex-shrink-0" onKeyDown={(event) => {
    if (!position) return;
    if (event.key === "Escape") { event.stopPropagation(); close("escape"); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>(".gk-context-menu button") ?? []);
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  }}>
    <button ref={triggerRef} type="button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!position}
      className="gk-detail-icon flex items-center justify-center w-7 h-7 cursor-pointer"
      style={{ color: t.textMuted, borderRadius: R - 3 }}
      onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setPosition(position ? null : { x: rect.right - 176, y: rect.bottom + 5 }); }}>
      <MoreHorizontal size={15} aria-hidden="true" />
    </button>
    {presence.shown && <ContextMenu {...presence.shown} items={items} closing={presence.closing} trigger={triggerRef} onClose={close} />}
  </div>;
}

function CommitHashButton({ hash, shortHash }: { hash: string; shortHash: string }) {
  const t = useTheme();
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return <button type="button" className="gk-detail-icon flex items-center gap-1.5 px-1 py-1 cursor-pointer"
    style={{ color: t.textMuted, borderRadius: R - 3 }} aria-label={tx("复制提交哈希")} title={copiedHash === hash ? tx("已复制") : tx("复制提交哈希")}
    onClick={async () => {
      try {
        await navigator.clipboard.writeText(hash); setCopiedHash(hash);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopiedHash(null), 1500);
      } catch { setCopiedHash(null); toast.error(tx("无法复制到剪贴板")); }
    }}>
    <SuccessIcon done={copiedHash === hash} size={13} color={t.green}><Copy size={13} /></SuccessIcon>
    <span className="sr-only" role="status">{copiedHash === hash && tx("已复制")}</span>
    <span className="font-mono text-[11px]">{shortHash}</span>
  </button>;
}

function DiffStats({ additions = 0, deletions = 0 }: { additions?: number; deletions?: number }) {
  const t = useTheme();
  return <span className="flex gap-2 flex-shrink-0 font-mono text-[11px] tabular-nums">
    {additions > 0 && <span style={{ color: t.green }}>+{additions}</span>}
    {deletions > 0 && <span style={{ color: t.red }}>−{deletions}</span>}
  </span>;
}

type ExpandDiff = (trigger: HTMLButtonElement, position: DiffPosition | null) => void;
type CloseDiff = (position: DiffPosition | null) => void;

function CodeDiffSurface({ source, filePath, diff, additions, deletions, statusLabel, statusColor,
  loading = false, diffError = false, diffNotice, diffTruncated = false, diffExtraNotice,
  onExpand, onClose, toolbar, fileActions = [], onTrace, lineComments, expanded = false, initialPosition, files, onFileSelect, countChanges = false }: {
  source: string; filePath: string; diff?: string; additions?: number; deletions?: number; countChanges?: boolean;
  statusLabel: string; statusColor: string; loading?: boolean; diffError?: boolean;
  diffNotice?: string | null; diffTruncated?: boolean; diffExtraNotice?: string;
  onExpand?: ExpandDiff; onClose?: CloseDiff; toolbar?: React.ReactNode;
  fileActions?: CtxItem[]; onTrace?: () => void; lineComments?: MrLineCommentActions;
  expanded?: boolean; initialPosition?: DiffPosition | null; files?: CommitFile[]; onFileSelect?: (file: CommitFile) => void;
}) {
  const t = useTheme();
  const preview = useMemo(() => readDiffPreview(diff ?? "", DIFF_RENDER_CAP, countChanges), [diff, countChanges]);
  const { lines } = preview;
  const notice = diffError ? tx("无法读取差异")
    : diffNotice || (diff && /^(?:Binary files .+ differ|GIT binary patch)$/m.test(diff) ? tx("二进制文件,无法预览") : null);
  const model = useMemo(() => buildDiffView(notice ? [] : lines), [lines, notice]);
  const reader = useDiffReader({ source, path: filePath, ready: !loading, model, expanded, initialPosition, files, onSelect: onFileSelect });
  const position = () => captureDiffPosition(reader.scroller.current);
  const slash = filePath.lastIndexOf("/");
  const actions = onTrace && reader.narrow ? [{ label: tx("文件追溯"), Icon: History, onClick: onTrace }, ...fileActions] : fileActions;
  const split = reader.split && !loading && !notice && lines.length > 0;
  const dualLayout = expanded && model.pairs.length > DIFF_BLOCK_THRESHOLD;
  const selectReadSide = (event: React.SyntheticEvent) => {
    const side = (event.target as Element).closest<HTMLElement>("[data-side]")?.dataset.side;
    if (side && reader.scroller.current) {
      reader.scroller.current.dataset.readSide = side;
      reader.track();
    }
  };
  return <div className="gk-diff-surface" data-split={split || undefined} style={{
    "--diff-gutter": "calc(" + model.digits + "ch + 28px)", "--diff-text": t.text, "--diff-sec": t.textSec,
    "--diff-muted": t.textMuted, "--diff-border": t.border, "--diff-bg": t.bgPanel, "--diff-chip": t.rowHover,
    "--diff-add": t.green, "--diff-del": t.red, "--diff-accent": t.accentFg,
  } as React.CSSProperties}>
    <span ref={reader.ruler} className="gk-diff-measure" aria-hidden="true" />
    <header className="gk-diff-bar">
      <span className="gk-diff-status" style={{ color: statusColor }}>{statusLabel}</span>
      <span className="gk-diff-path" title={filePath}>
        {slash >= 0 && <span>{filePath.slice(0, slash + 1)}</span>}<strong>{filePath.slice(slash + 1)}</strong>
      </span>
      <DiffStats additions={countChanges ? preview.additions : additions} deletions={countChanges ? preview.deletions : deletions} />
      <div className="gk-diff-tools">
        {expanded && files && files.length > 1 && <label className="gk-diff-file-select" title={tx("切换差异文件")}>
          <span>{tx("文件")} {reader.fileIndex + 1}/{files.length}</span><ChevronDown size={12} aria-hidden="true" />
          <select aria-label={tx("切换差异文件")} value={filePath} onChange={event => reader.selectFile(files.findIndex(f => f.path === event.target.value))}>
            {files.map(file => <option key={file.path} value={file.path}>{file.path}</option>)}
          </select>
        </label>}
        {(model.hunks > 0 || reader.nextEnabled || reader.prevEnabled) && <div className="gk-diff-jump">
          <button type="button" className="gk-diff-icon" disabled={!reader.prevEnabled} onClick={() => reader.jump(-1)}
            aria-label={tx("上一个更改点")} title={tx("上一个更改点") + " (Shift+F7)"}><ArrowUp size={14} aria-hidden="true" /></button>
          {model.hunks > 0 && <span className="gk-diff-count" title={tx("当前更改点")}>{Math.max(1, reader.active + 1)}/{model.hunks}</span>}
          <button type="button" className="gk-diff-icon" disabled={!reader.nextEnabled} onClick={() => reader.jump(1)}
            aria-label={tx("下一个更改点")} title={tx("下一个更改点") + " (F7)"}><ArrowDown size={14} aria-hidden="true" /></button>
        </div>}
        {reader.canSplit && lines.length > 0 && !notice && !loading && <div className="gk-diff-layout" role="group" aria-label={tx("差异布局")}>
          <button type="button" aria-pressed={!split} onClick={() => reader.switchLayout(false)}>{tx("单栏")}</button>
          <button type="button" aria-pressed={split} onClick={() => reader.switchLayout(true)}>{tx("并排")}</button>
        </div>}
        {onTrace && !reader.narrow && <button type="button" className="gk-diff-trace" data-gk-file-trace onClick={onTrace}>
          <History size={14} aria-hidden="true" />{tx("文件追溯")}</button>}
        {actions.length > 0 && <DetailMenuButton label={tx("更多文件操作")} items={actions} />}
        {onExpand && <button type="button" className="gk-diff-icon" data-gk-expand-diff aria-label={tx("展开文件差异")} title={tx("展开文件差异")}
          onClick={event => onExpand(event.currentTarget, position())}><Maximize2 size={14} aria-hidden="true" /></button>}
        {onClose && <button type="button" className="gk-diff-icon" onClick={() => onClose(position())}
          aria-label={tx("关闭文件差异")} title={tx("关闭文件差异") + " (Esc)"}><X size={16} aria-hidden="true" /></button>}
      </div>
    </header>
    {toolbar}
    {split && <div className="gk-diff-sides"><span>{tx("更改前")}</span><span>{tx("更改后")}</span></div>}
    <div ref={reader.scroller} className="gk-diff-scroll" data-diff-scroll="" data-diff-source={source} data-diff-split={split || undefined}
      onScroll={reader.track} onWheel={reader.cancelSmooth} onTouchStart={reader.cancelSmooth}
      onPointerDown={e => { reader.cancelSmooth(); selectReadSide(e); }} onFocusCapture={selectReadSide}>
      {loading ? <DiffSkeleton /> : notice ? <div className="gk-diff-notice"><FileText size={23} aria-hidden="true" />{notice}</div>
      : lines.length ? <>
        <DiffRows key={source} model={model} lines={lines} filePath={filePath} split={split || dualLayout} dualLayout={dualLayout} lineComments={lineComments} />
        {(diffTruncated || preview.truncated) && <div className="gk-diff-truncated">
          {tx("差异较长,仅显示前")} {DIFF_RENDER_CAP} {tx("行")}{diffExtraNotice}
        </div>}
      </> : <div className="gk-diff-notice">{tx("无差异预览")}</div>}
      {lines.length > 0 && !loading && !notice && <div key={source} data-diff-end="" aria-hidden="true" />}
    </div>
  </div>;
}

// ─── CommitDetail ─────────────────────────────────────────────────────────────

// Shared body for commit- and stash-detail panes: a file list on the left and
// the selected file's diff on the right. The header above it differs per caller.
function FileDiffView({ files, selectedFile, onFileSelect, onRevealFile, onExpand, repoPath, sourceKey, fileList = "detailed", onTrace, loading = false, emptyHint = tx("无文件更改"), lineComments }: {
  files: CommitFile[]; selectedFile: CommitFile | null;
  onFileSelect: (f: CommitFile | null) => void;
  onRevealFile?: (f: CommitFile) => void;
  onExpand?: ExpandDiff;
  repoPath: string; sourceKey: string | number;
  emptyHint?: string;
  loading?: boolean;
  fileList?: "detailed" | "compact" | "tree"; onTrace?: () => void;
  lineComments?: MrLineCommentActions;
}) {
  const t = useTheme();
  const compact = fileList !== "detailed";
  const statusStyles = {
    added:    { label: "A", color: t.green },
    modified: { label: "M", color: t.amber },
    deleted:  { label: "D", color: t.red },
    renamed:  { label: "R", color: "#60a5fa" },
  };
  const renderStatus = (file: CommitFile) => <span className="text-[12px] font-mono font-bold w-3 text-center flex-shrink-0"
    data-lk-file-status={file.status} style={{ color: statusStyles[file.status].color }}>{statusStyles[file.status].label}</span>;
  return (
    <div className="lk-drawer-file-diff flex flex-1 overflow-hidden" aria-busy={loading || undefined}>
      {/* File list */}
      <div className={`${fileList === "tree" ? "lk-commit-tree-pane" : "lk-drawer-files w-[225px]"} flex-shrink-0 overflow-y-auto`}
        style={{ borderRight: `1px solid ${t.border}` }}>
        <div className={fileList === "tree" ? undefined : "py-2"}>
          {loading ? <div role="status" aria-label={tx("正在读取差异…")}>
            {Array.from({ length: 6 }, (_, index) => <div key={index} className="flex items-center gap-2 px-4 py-3">
              <Skeleton width={12} height={12} color={t.rowHover} />
              <div className="flex flex-col gap-2 flex-1 min-w-0">
                <Skeleton width={`${72 - index % 3 * 12}%`} height={11} color={t.rowHover} />
                <Skeleton width={`${88 - index % 2 * 18}%`} height={10} color={t.rowHover} />
              </div>
            </div>)}
          </div> : files.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <GitMerge size={22} className="mx-auto mb-2 opacity-20" style={{ color: t.textMuted }} />
              <p className="text-xs" style={{ color: t.textFaint }}>{emptyHint}</p>
            </div>
          ) : fileList === "tree" ? (
            <FileTree key={diffSource(repoPath, sourceKey, "")} files={files} selectedPath={selectedFile?.path}
              label={tx("更改的文件")} onSelect={onFileSelect} renderFile={(file, name, button) => <button {...button}>
                <span aria-hidden="true" />{renderStatus(file)}<span className="lk-file-tree-name">{name}</span>
              </button>} />
          ) : files.map((file) => {
            const isSel = selectedFile?.path === file.path;
            const parts = file.path.split("/"), name = parts.pop()!;
            return (
              <div key={file.path} data-lk-selected={isSel || undefined}
                className="lk-drawer-file group relative flex items-center transition-colors"
                style={{ margin: "1px 6px", width: "calc(100% - 12px)",
                  background: isSel ? t.rowSelected : "transparent", borderRadius: R - 2 }}
                onMouseEnter={(e) => { if (!isSel) e.currentTarget.style.background = t.rowHover; }}
                onMouseLeave={(e) => { if (!isSel) e.currentTarget.style.background = "transparent"; }}>
                <button onClick={() => onFileSelect(isSel ? null : file)}
                  className="w-full flex items-center gap-2 px-3 py-2 text-left cursor-pointer">
                  {renderStatus(file)}
                  <div className="lk-drawer-file-label flex flex-col min-w-0 flex-1">
                    <span className="text-[13px] font-semibold truncate" title={file.path} style={{ color: isSel ? t.accentFg : t.text }}>{name}</span>
                    {parts.length > 0 && <span className="text-[11px] truncate" style={{ color: t.textMuted }}>{parts.join("/")}</span>}
                  </div>
                  {!compact && <div className={`flex gap-1 flex-shrink-0 font-mono text-[11px] transition-opacity ${onRevealFile
                    ? isSel ? "opacity-0" : "group-hover:opacity-0 group-focus-within:opacity-0"
                    : ""}`}>
                    {file.additions > 0 && <span style={{ color: t.green + "88" }}>+{file.additions}</span>}
                    {file.deletions > 0 && <span style={{ color: t.red   + "88" }}>−{file.deletions}</span>}
                  </div>}
                </button>
                {!compact && onRevealFile && (
                  <button onClick={() => onRevealFile(file)}
                    className={`absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 cursor-pointer transition-all duration-100 ${isSel
                      ? "opacity-100"
                      : "opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto"}`}
                    style={{ background: t.inputBg, color: t.textMuted, borderRadius: 6,
                      border: `1px solid ${t.inputBorder}` }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = t.accentBg; e.currentTarget.style.color = t.accent; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = t.inputBg; e.currentTarget.style.color = t.textMuted; }}
                    aria-label={`${fileManagerActionLabel()}：${file.path}`}
                    title={`${fileManagerActionLabel()}：${file.path}`}>
                    <FolderOpen size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {loading ? <div className="flex-1 min-w-0 pt-4" style={{ background: t.diffBg }}><DiffSkeleton /></div> : selectedFile ? (
        <CodeDiffSurface key={sourceKey} source={diffSource(repoPath, sourceKey, selectedFile.path)} filePath={selectedFile.path}
          files={files} onFileSelect={onFileSelect}
          diff={selectedFile.diff} additions={selectedFile.additions} deletions={selectedFile.deletions}
          statusLabel={statusStyles[selectedFile.status].label} statusColor={statusStyles[selectedFile.status].color}
          loading={!!repoPath && selectedFile.diff === undefined && !selectedFile.diffError}
          diffError={selectedFile.diffError} diffNotice={selectedFile.diffNotice} onExpand={onExpand} onTrace={onTrace} lineComments={lineComments}
          fileActions={compact ? [
            ...(onRevealFile ? [{ label: fileManagerActionLabel(), Icon: FolderOpen, onClick: () => onRevealFile(selectedFile) } as CtxItem] : []),
            { label: tx("复制文件路径"), Icon: Copy, onClick: () => { void copyWithToast(selectedFile.path, tx("文件路径")); } },
          ] : undefined} />
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center gap-2"
          style={{ background: t.diffBg, color: t.textFaint }}>
          <FileText size={28} opacity={0.25} />
          <span className="text-xs">{tx("点击文件查看差异")}</span>
        </div>
      )}
    </div>
  );
}

function ExpandedDiffDialog({ files, file, onFileSelect, onClose, repoPath, sourceKey, initialPosition }: {
  files: CommitFile[]; file: CommitFile; onFileSelect: (file: CommitFile) => void;
  onClose: CloseDiff; repoPath: string; sourceKey: string | number; initialPosition: DiffPosition | null;
}) {
  const t = useTheme();
  const { closing } = useDialogPresence();
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = () => onClose(captureDiffPosition(dialogRef.current?.querySelector<HTMLElement>("[data-diff-scroll]") ?? null));
  const closeRef = useRef(close);
  closeRef.current = close;
  useLayoutEffect(() => { dialogRef.current?.toggleAttribute("inert", closing); }, [closing]);
  useDialogFocus(dialogRef, !closing);
  useEffect(() => {
    if (closing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !isTopDialog(dialogRef.current)) return;
      event.preventDefault(); event.stopPropagation(); closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closing]);
  const status = {
    added: { label: "A", color: t.green }, modified: { label: "M", color: t.amber },
    deleted: { label: "D", color: t.red }, renamed: { label: "R", color: t.accent2Fg },
  }[file.status];
  return createPortal(<div className="gk-expanded-diff-overlay fixed inset-0 flex items-center justify-center" aria-hidden={closing || undefined}
    style={{ zIndex: 220, colorScheme: t.isDark ? "dark" : "light", padding: "64px clamp(12px, 2vw, 24px) 24px", pointerEvents: closing ? "none" : undefined }}>
    <div className={`absolute inset-0 ${closing ? "gk-overlay-out" : "gk-overlay-in"}`} style={{ background: "rgba(0,0,0,0.45)" }} {...press(close)} />
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={tx("展开文件差异")} tabIndex={-1}
      className={`gk-expanded-diff-card ${closing ? "gk-modal-out" : "gk-modal-in"} relative flex flex-col overflow-hidden outline-none`}
      style={{ width: "100%", height: "100%", maxWidth: 1680, background: t.dialogBg, borderRadius: 14, boxShadow: t.shadowWindow }}>
      <CodeDiffSurface expanded source={diffSource(repoPath, sourceKey, file.path)} initialPosition={initialPosition}
        filePath={file.path} diff={file.diff} additions={file.additions} deletions={file.deletions}
        statusLabel={status.label} statusColor={status.color} loading={!!repoPath && file.diff === undefined && !file.diffError}
        diffError={file.diffError} diffNotice={file.diffNotice} onClose={onClose} files={files} onFileSelect={onFileSelect} />
    </div>
  </div>, document.body);
}

function CommitDetail({ commit, selectedFile, onFileSelect, onRevealFile, onExpand, onCherryPick, onCheckout, checkoutBranch, repoPath, onTrace, filesLoading = false }: {
  commit: Commit; selectedFile: CommitFile | null; onFileSelect: (f: CommitFile | null) => void;
  onRevealFile?: (f: CommitFile) => void;
  onExpand?: ExpandDiff;
  onCherryPick?: () => void; onCheckout?: () => void; checkoutBranch?: string | null;
  repoPath: string;
  onTrace?: () => void;
  filesLoading?: boolean;
}) {
  const t = useTheme();

  return (
    <div className="flex-1 flex flex-col overflow-hidden" style={{ background: t.bgPanel }}>
      <div className="flex-shrink-0 p-5" style={{ borderBottom: `1px solid ${t.border}` }}>
        <div className="flex items-start gap-3 mb-4">
          <Avatar author={commit.author} size={32} />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold" style={{ color: t.text }}>{commit.author.name}</div>
            <div className="text-xs mt-0.5" style={{ color: t.textMuted }}>{commit.author.email}</div>
          </div>
          <div className="text-right flex-shrink-0">
            <div className="text-xs" style={{ color: t.textMuted }}><RelativeTime date={commit.committerDate ?? commit.date} /></div>
            <div className="text-[12px] mt-0.5" style={{ color: t.textFaint }} title={tx("提交时间")}>{formatFullDate(commit.committerDate ?? commit.date)}</div>
          </div>
        </div>
        <div className="text-sm font-semibold leading-snug mb-2" style={{ color: t.text }}>{commit.message}</div>
        {commit.body && (
          <div className="text-xs leading-relaxed mb-3 whitespace-pre-wrap" style={{ color: t.textMuted }}>
            {commit.body}
          </div>
        )}
        <div className="flex items-center gap-3 mt-3 flex-wrap">
          <CommitHashButton hash={commit.fullHash} shortHash={commit.hash} />
          <div className="flex items-center gap-3 ml-auto text-xs">
            {filesLoading ? <Skeleton width={108} height={12} color={t.rowHover} /> : <>
              <DiffStats additions={commit.stats.additions} deletions={commit.stats.deletions} />
              <span style={{ color: t.textMuted }}>{commit.stats.files} {tx("个文件")}</span>
            </>}
          </div>
          <DetailMenuButton label={tx("更多提交操作")} items={[
            ...(onCherryPick ? [{ label: tx("Cherry-pick 到当前分支"), Icon: GitCommit, onClick: onCherryPick } as CtxItem] : []),
            ...(onCheckout && checkoutBranch ? [{ label: tf("检出 {0} 并同步到此提交", checkoutBranch), Icon: Download, onClick: onCheckout } as CtxItem] : []),
            ...((onCherryPick || (onCheckout && checkoutBranch)) ? [{ sep: true } as CtxItem] : []),
            { label: tx("复制提交哈希"), Icon: Copy, onClick: () => { void copyWithToast(commit.fullHash, tx("提交哈希")); } },
          ]} />
        </div>
        {commit.otherRefsOnly && (
          <div className="flex items-start gap-2 mt-3 text-[11px] leading-relaxed" style={{ color: t.textMuted }}>
            <Info size={12} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <div>{tx("这个提交不属于任何分支，只能通过其他引用到达。它通常是工具生成的存档点，不会被推送。")}</div>
              {commit.otherRefs?.map(ref => <div key={ref} className="font-mono break-all" style={{ color: t.textFaint }}>
                {tf("引用：{0}", ref)}</div>)}
            </div>
          </div>
        )}
      </div>

      {commit.parents.length > 1 && (
        <div className="flex-shrink-0 px-4 py-2 text-[11px]" style={{ color: t.textMuted }}>
          {tx("比较基准")} · {tf("父提交 {0}", 1)} · {commit.parents[0].slice(0, 8)}
        </div>
      )}
      <FileDiffView files={commit.files} selectedFile={selectedFile}
        onFileSelect={onFileSelect} onRevealFile={onRevealFile} onExpand={onExpand}
        fileList="tree" onTrace={onTrace}
        repoPath={repoPath} sourceKey={commit.fullHash}
        loading={filesLoading}
        emptyHint={commit.parents.length > 1 ? tx("合并提交，无直接更改") : undefined} />
    </div>
  );
}

function FileTracePanel({ repoPath, anchor, filePath, branch, expanded, initialPosition, onExpand, onCloseExpanded, onRevealFile }: {
  repoPath: string; anchor: Commit; filePath: string; branch: string;
  expanded: boolean; initialPosition: DiffPosition | null; onExpand: ExpandDiff; onCloseExpanded: CloseDiff;
  onRevealFile: (file: CommitFile) => void;
}) {
  const t = useTheme();
  const [scope, setScope] = useState<"anchor" | "latest">("anchor");
  const [historyRetry, setHistoryRetry] = useState(0);
  const [detailRetry, setDetailRetry] = useState(0);
  const [mode, setMode] = useState<"diff" | "blame">("diff");
  const [parentIndex, setParentIndex] = useState(0);
  const historyKey = `${repoPath}\0${anchor.fullHash}\0${filePath}\0${scope}\0${branch}`;
  const generation = useRef(0);
  const [history, setHistory] = useState<(FileHistoryPage & { key: string }) | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selection, setSelection] = useState<{ key: string; hash: string; file: string } | null>(null);
  const [detail, setDetail] = useState<(FileTraceDiff & { key: string }) | null>(null);
  const [detailError, setDetailError] = useState<{ key: string; message: string } | null>(null);
  const [blame, setBlame] = useState<(FileBlame & { key: string }) | null>(null);
  const [blameError, setBlameError] = useState<{ key: string; message: string } | null>(null);
  const activeHistory = history?.key === historyKey ? history : null;
  const activeSelection = selection?.key === historyKey ? selection : null;
  const snapshotKey = activeSelection ? `${historyKey}\0${activeSelection.hash}\0${activeSelection.file}` : "";
  const detailKey = `${snapshotKey}\0${parentIndex}`;
  const activeDetail = detail?.key === detailKey ? detail : null;
  const activeBlame = blame?.key === snapshotKey ? blame : null;
  const diffError = detailError?.key === detailKey ? detailError.message : null;
  const annotationError = blameError?.key === snapshotKey ? blameError.message : null;
  const entry = activeDetail?.commit ?? activeHistory?.entries.find(c => c.fullHash === activeSelection?.hash) ?? null;
  const differentCommitter = !!entry && (entry.author.name !== entry.committer.name || entry.author.email !== entry.committer.email);
  const differentDate = !!entry && new Date(entry.date).getTime() !== new Date(entry.committerDate).getTime();
  const showCommitter = differentCommitter || differentDate;
  const showSeconds = !!entry && differentDate && formatFullDate(entry.date) === formatFullDate(entry.committerDate);

  useEffect(() => {
    let cancelled = false; ++generation.current;
    setHistory(null); setHistoryError(null); setSelection(null); setParentIndex(0); setLoadingMore(false);
    loadFileHistory(repoPath, anchor.fullHash, filePath, scope === "latest" ? branch || "HEAD" : null).then(page => {
      if (cancelled) return;
      setHistory({ ...page, key: historyKey });
      const selected = page.entries.find(c => c.fullHash === anchor.fullHash) ?? page.entries[0];
      if (selected) setSelection({ key: historyKey, hash: selected.fullHash, file: selected.file.path });
    }).catch(error => { if (!cancelled) setHistoryError(String(error)); });
    return () => { cancelled = true; ++generation.current; };
  }, [historyKey, historyRetry, repoPath, anchor.fullHash, filePath, scope, branch]);

  useEffect(() => {
    if (!activeSelection) return;
    let cancelled = false;
    setDetailError(null);
    loadFileTraceDiff(repoPath, activeSelection.hash, activeSelection.file, parentIndex).then(result => {
      if (!cancelled) setDetail({ ...result, key: detailKey });
    }).catch(error => { if (!cancelled) setDetailError({ key: detailKey, message: String(error) }); });
    return () => { cancelled = true; };
  }, [repoPath, snapshotKey, parentIndex, detailKey, detailRetry]);

  useEffect(() => {
    if (mode !== "blame" || !activeSelection) return;
    let cancelled = false;
    setBlameError(null);
    loadFileBlame(repoPath, activeSelection.hash, activeSelection.file).then(result => {
      if (!cancelled) setBlame({ ...result, key: snapshotKey });
    }).catch(error => { if (!cancelled) setBlameError({ key: snapshotKey, message: String(error) }); });
    return () => { cancelled = true; };
  }, [repoPath, snapshotKey, mode, detailRetry]);

  const selectEntry = (hash: string, file: string) => {
    if (expanded) onCloseExpanded(null);
    setSelection({ key: historyKey, hash, file }); setParentIndex(0);
  };
  const loadMore = async () => {
    if (!activeHistory || activeHistory.nextOffset === null || loadingMore) return;
    const version = generation.current;
    setLoadingMore(true); setHistoryError(null);
    try {
      const page = await loadFileHistory(repoPath, activeHistory.revision, activeHistory.file, null, activeHistory.nextOffset);
      if (version !== generation.current) return;
      setHistory(current => current?.key === historyKey ? {
        ...current, nextOffset: page.nextOffset,
        entries: [...current.entries, ...page.entries.filter(c => !current.entries.some(existing => existing.fullHash === c.fullHash))],
      } : current);
    } catch (error) { if (version === generation.current) setHistoryError(String(error)); }
    finally { if (version === generation.current) setLoadingMore(false); }
  };
  const retryButton = (retry: () => void) => <button type="button" onClick={retry}
    className="gk-detail-icon px-2 py-1 text-xs cursor-pointer" style={{ color: t.accentFg, borderRadius: R - 3 }}>{tx("重试")}</button>;
  const traceFile = activeDetail ? { ...activeDetail.commit.file, diff: activeDetail.diff,
    diffNotice: activeDetail.commit.binary ? tx("二进制文件,无法预览") : activeDetail.commit.oldPath && !activeDetail.diff.includes("@@") ? tx("文件已重命名，内容没有变化") : undefined } : null;
  const status = entry ? ({ added: ["A",t.green], modified: ["M",t.amber], deleted: ["D",t.red], renamed: ["R",t.accentFg] } as const)[entry.file.status] : ["",t.textSec];
  const blameNotice = activeBlame?.kind === "binary" ? tx("二进制文件,无法预览")
    : activeBlame?.kind === "missing" ? tx("此版本中没有该文件，请查看改动对比")
    : activeBlame?.kind === "too_large" ? tx("文件过大，无法显示逐行归属")
    : activeBlame?.kind === "empty" ? tx("文件为空") : null;

  return <div className="gk-file-trace flex-1 min-w-0 min-h-0 flex flex-col" style={{ background: t.bgPanel }}>
    <div className="flex-shrink-0 flex items-center gap-3 px-4 py-3 flex-wrap" style={{ borderBottom: `1px solid ${t.border}` }}>
      <span className="font-mono text-xs flex-1 min-w-0 truncate" title={filePath} style={{ color: t.text }}>{filePath}</span>
      <label className="flex items-center gap-2 text-[11px]" style={{ color: t.textSec }}>{tx("范围")}
        <select value={scope} aria-label={tx("追溯范围")} onChange={event => { if (expanded) onCloseExpanded(null); setScope(event.target.value as "anchor" | "latest"); }}
          className="text-[11px] px-2 py-1" style={{ color: t.textSec, background: t.inputBg, border: `1px solid ${t.inputBorder}`, borderRadius: R - 3 }}>
          <option value="anchor">{tf("截至 {0}",anchor.hash)}</option>
          <option value="latest">{branch ? tf("{0} 分支最新",branch) : tx("HEAD 最新历史")}</option>
        </select>
      </label>
    </div>
    <div className="gk-file-trace-columns flex-1 min-h-0 min-w-0">
      <aside className="gk-file-trace-history min-h-0 overflow-y-auto py-3 px-2" style={{ borderRight: `1px solid ${t.border}` }} aria-label={tx("文件改动记录")}>
        <div className="flex justify-between text-[11px] px-2 mb-2" style={{ color: t.textSec }}><span>{tx("改动记录")}</span>
          {activeHistory && <span>{tf(activeHistory.nextOffset === null ? "{0} 次" : "已加载 {0} 次",activeHistory.entries.length)}</span>}
        </div>
        {!activeHistory && !historyError && <DiffSkeleton />}
        {activeHistory?.entries.map(commit => <button type="button" key={commit.fullHash} aria-pressed={activeSelection?.hash === commit.fullHash}
          onClick={() => selectEntry(commit.fullHash,commit.file.path)}
          className="gk-trace-record w-full text-left px-3 py-3 mb-0.5 cursor-pointer"
          style={{ background: activeSelection?.hash === commit.fullHash ? t.rowSelected : undefined, borderRadius: R - 2 }}>
          <div className="text-xs font-medium mb-2 break-words" style={{ color: activeSelection?.hash === commit.fullHash ? t.accentFg : t.text }}>{commit.message}</div>
          <div className="flex items-center gap-1.5 text-[11px] flex-wrap" style={{ color: t.textSec }} title={`${commit.author.email}\n${formatFullDate(commit.date)}`}>
            <Avatar author={commit.author} size={18} /><span>{commit.author.name}</span><span><RelativeTime date={commit.date} /></span>
          </div>
          <div className="flex items-center gap-2 mt-1.5 text-[11px] flex-wrap" style={{ color: t.textSec }}>
            <span className="font-mono">{commit.hash}</span>
            {commit.fullHash === anchor.fullHash && <span style={{ color: t.accentFg }}>{tx("入口提交")}</span>}
            {commit.parents.length > 1 && <span>{tx("合并提交")}</span>}
            <span className="ml-auto"><DiffStats additions={commit.file.additions} deletions={commit.file.deletions} /></span>
          </div>
          {commit.oldPath && <div className="font-mono text-[11px] mt-1 truncate" title={`${commit.oldPath} → ${commit.file.path}`} style={{ color: t.textSec }}>{commit.oldPath} → {commit.file.path}</div>}
        </button>)}
        {activeHistory?.entries.length === 0 && !historyError && <div className="px-2 py-5 text-xs" style={{ color: t.textSec }}>{tx("此范围内没有文件改动记录")}</div>}
        {historyError && <div className="px-2 py-3 text-xs" role="alert" style={{ color: t.red }}>
          <div className="break-words">{tf("无法读取文件历史：{0}",historyError)}</div>
          {retryButton(() => activeHistory ? void loadMore() : setHistoryRetry(value => value + 1))}
        </div>}
        {activeHistory?.nextOffset != null && !historyError && <button type="button" disabled={loadingMore} onClick={() => void loadMore()}
          className="gk-detail-icon w-full px-2 py-2 mt-2 text-xs cursor-pointer disabled:opacity-50" style={{ color: t.textSec, borderRadius: R - 3 }}>
          {loadingMore ? tx("加载中…") : tx("加载更早的改动")}
        </button>}
      </aside>
      <div className="flex flex-col min-w-0 min-h-0">
        {activeSelection ? <>
          <div className="flex-shrink-0 px-4 pt-4 pb-3" style={{ borderBottom: `1px solid ${t.border}` }}>
            {entry ? <>
              <div className="text-xs font-medium mb-2 break-words" style={{ color: t.text }}>{entry.message}</div>
              <div className="text-[11px] flex items-center gap-2 flex-wrap" style={{ color: t.textSec }} title={entry.author.email}>
                <Avatar author={entry.author} size={20} /><span>{entry.author.name}</span><span>{showCommitter && tx("作者时间")} · {formatFullDate(entry.date,showSeconds)}</span>
              </div>
              {showCommitter && <div className="text-[11px] mt-1" style={{ color: t.textSec }} title={entry.committer.email}>
                {tx("提交者")} {entry.committer.name} · {tx("提交时间")} {formatFullDate(entry.committerDate,showSeconds)}
              </div>}
              {entry.body && <div className="text-xs mt-2 whitespace-pre-wrap max-h-24 overflow-y-auto" style={{ color: t.textSec }}>{entry.body}</div>}
              <div className="flex items-center gap-2 mt-2"><CommitHashButton hash={entry.fullHash} shortHash={entry.hash} />
                {entry.parents.length > 1 ? <label className="ml-auto text-[11px] flex items-center gap-2" style={{ color: t.textSec }}>{tx("比较基准")}
                  <select aria-label={tx("比较父提交")} value={parentIndex} onChange={event => setParentIndex(Number(event.target.value))}
                    className="px-1.5 py-1 font-mono" style={{ background: t.inputBg, color: t.textSec, border: `1px solid ${t.inputBorder}`, borderRadius: R - 3 }}>
                    {entry.parents.map((parent,index) => <option key={parent} value={index}>{tf("父提交 {0}",index+1)} · {parent.slice(0,8)}</option>)}
                  </select>
                </label> : <span className="ml-auto font-mono text-[11px]" style={{ color: t.textSec }}>{activeDetail?.parent?.slice(0,8) ?? (entry.parents[0]?.slice(0,8) || tx("初始版本"))} → {entry.hash}</span>}
              </div>
              {entry.oldPath && <div className="text-[11px] mt-2 break-all" style={{ color: t.textSec }}>{tf("重命名：{0} → {1}",entry.oldPath,entry.file.path)}</div>}
            </> : <DiffSkeleton />}
          </div>
          <div className="flex-shrink-0 flex gap-1 px-3 py-1" role="group" aria-label={tx("追溯内容")}
            style={{ borderBottom: `1px solid ${t.border}` }}>
            {([['diff',tx("改动对比")],['blame',tx("逐行归属")]] as const).map(([value,label]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}
              className="gk-detail-icon text-xs px-2 py-1.5 cursor-pointer" style={{ background: mode === value ? t.accentBg : "transparent", color: mode === value ? t.accentFg : t.textSec, borderRadius: R - 3 }}>{label}</button>)}
          </div>
          {mode === "diff" ? diffError ? <div className="flex-1 flex flex-col items-center justify-center gap-2 px-4 text-xs" role="alert" style={{ color: t.red }}>
            <span>{tf("无法读取差异：{0}",diffError)}</span>{retryButton(() => setDetailRetry(value => value+1))}
          </div> : <CodeDiffSurface key={detailKey} source={diffSource(repoPath, detailKey, entry?.file.path ?? activeSelection.file)} filePath={entry?.file.path ?? activeSelection.file} diff={activeDetail?.diff}
            additions={activeDetail?.commit.file.additions} deletions={activeDetail?.commit.file.deletions} statusLabel={status[0]} statusColor={status[1]}
            loading={!activeDetail} onExpand={traceFile ? onExpand : undefined}
            fileActions={entry ? [
              { label: fileManagerActionLabel(), Icon: FolderOpen, onClick: () => onRevealFile(entry.file) },
              { label: tx("复制文件路径"), Icon: Copy, onClick: () => { void copyWithToast(entry.file.path, tx("文件路径")); } },
            ] : undefined}
            diffNotice={traceFile?.diffNotice} />
          : <div className="flex-1 min-h-0 overflow-auto py-2" style={{ background: t.diffBg }}>
            {annotationError ? <div className="px-4 py-5 text-xs" role="alert" style={{ color: t.red }}>{tf("无法读取逐行归属：{0}",annotationError)}{retryButton(() => setDetailRetry(value => value+1))}</div>
            : !activeBlame ? <DiffSkeleton /> : blameNotice ? <div className="h-full flex items-center justify-center text-xs px-4" style={{ color: t.textSec }}>{blameNotice}</div>
            : <>{activeBlame.lines.map((line,index) => <div key={line.line} className="grid font-mono text-[12px] leading-6" style={{ gridTemplateColumns: "124px 40px minmax(0,1fr)" }}>
              <div style={{ background: t.bgPanel, borderRight: `1px solid ${t.border}` }}>
                {(index === 0 || activeBlame.lines[index-1].hash !== line.hash) && <button type="button"
                  className="gk-detail-icon w-full px-2 py-1 text-left cursor-pointer" style={{ color: t.textSec }}
                  title={`${line.author_name} <${line.author_email}>\n${formatFullDate(line.author_date)}\n${line.summary}\n${line.hash}`}
                  aria-label={tf("查看 {0} 的来源提交",line.author_name)} onClick={() => { selectEntry(line.hash,line.file); setMode("diff"); }}>
                  <span className="block truncate text-[11px] font-sans">{line.author_name}</span>
                  <span className="block text-[11px]" style={{ color: t.textSec }}>{line.hash.slice(0,8)}</span>
                </button>}
              </div>
              <span className="text-right pr-2 select-none" style={{ color: t.textSec }}>{line.line}</span>
              <code className="px-3 whitespace-pre-wrap break-words" style={{ color: t.textSec, overflowWrap: "anywhere" }}>{line.content || " "}</code>
            </div>)}{activeBlame.truncated && <div className="px-4 py-3 text-center text-[11px]" style={{ color: t.textSec }}>{tx("逐行归属较长，仅显示前 2000 行")}</div>}</>}
          </div>}
        </> : !activeHistory && !historyError ? <div className="flex-1 min-w-0 pt-4">
          <CodeSkeleton label={tx("正在读取文件历史…")} color={t.rowHover} />
        </div> : <div className="flex-1 flex items-center justify-center text-xs" style={{ color: t.textSec }} aria-live="polite">
          {activeHistory ? tx("选择一次改动查看详情") : tx("文件历史不可用")}
        </div>}
      </div>
    </div>
    <DialogPresence>{expanded && traceFile ? <ExpandedDiffDialog files={[traceFile]} file={traceFile} sourceKey={detailKey} initialPosition={initialPosition} onFileSelect={() => {}} onClose={onCloseExpanded} repoPath={repoPath} /> : null}</DialogPresence>
  </div>;
}

function stashTitle(stash: Stash) {
  const title = stash.message.trim();
  return !title || title === "GitKit stash" ? tx("工作区改动") : title;
}

type WorkspaceTab = "changes" | "stashes";

function WorkspaceDrawerTabs({ tab, changes, stashes, onChange }: {
  tab: WorkspaceTab; changes?: number; stashes?: number; onChange: (tab: WorkspaceTab) => void;
}) {
  return <div className="lk-workspace-tabs" role="tablist" aria-label={tx("工作区")} onKeyDown={(event) => {
    const key = event.key;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
    event.preventDefault();
    const next = key === "Home" ? "changes" : key === "End" || tab === "changes" ? "stashes" : "changes";
    onChange(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`#lk-workspace-tab-${next}`)?.focus();
  }}>
    {(["changes", "stashes"] as const).map((key) => <button key={key} type="button" role="tab"
      id={`lk-workspace-tab-${key}`} aria-controls="lk-workspace-tab-panel"
      aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} onClick={() => onChange(key)}>
      {key === "changes" ? tx("改动") : tx("储藏")}
      {(key === "changes" ? changes : stashes) !== undefined && <span className="lk-workspace-tab-count">
        {key === "changes" ? changes : stashes}
      </span>}
    </button>)}
  </div>;
}

function WorkspaceMessage({ icon, title, description, clean }: {
  icon: React.ReactNode; title: string; description?: string; clean?: boolean;
}) {
  return <div className="lk-workspace-message" data-clean={clean || undefined}>
    <span className="lk-workspace-message-icon" aria-hidden="true">{icon}</span>
    <h3>{title}</h3>
    {description && <p>{description}</p>}
  </div>;
}

function StashList({ entries, selected, onSelect }: {
  entries: Stash[]; selected: Stash | null; onSelect: (entry: Stash) => void;
}) {
  return <aside className="lk-stash-list" aria-label={tx("储藏列表")}>
    {entries.map((entry) => {
      const title = stashTitle(entry);
      const active = selected?.hash === entry.hash && selected.index === entry.index;
      return <button type="button" className="lk-stash-row" key={`${entry.hash}:${entry.index}`}
        aria-pressed={active} onClick={() => onSelect(entry)}>
        <Layers size={15} aria-hidden="true" />
        <span className="lk-stash-row-text">
          <strong className="truncate" title={title}>{title}</strong>
          <span className="lk-stash-row-meta">
            <span className="truncate" title={entry.branch}>{entry.branch || tx("来源分支未知")}</span>
            {entry.date && <time dateTime={entry.date} title={entry.date}>{relTime(entry.date)}</time>}
          </span>
        </span>
      </button>;
    })}
  </aside>;
}

function StashDetail({ stash, files, selectedFile, onFileSelect, onExpand, onApply, onDrop, onRetry, repoPath,
  branch, canApply, canDrop, stale, filesLoading, filesError }: {
  stash: Stash; files: CommitFile[]; selectedFile: CommitFile | null;
  onFileSelect: (f: CommitFile | null) => void; onApply: () => void; onDrop: () => void; onRetry: () => void;
  onExpand?: ExpandDiff;
  repoPath: string; branch: string; canApply: boolean; canDrop: boolean; stale: boolean;
  filesLoading: boolean; filesError?: string;
}) {
  const t = useTheme();
  const adds = files.reduce((s, f) => s + f.additions, 0);
  const dels = files.reduce((s, f) => s + f.deletions, 0);
  const sourceBranch = stash.branch.trim();
  const title = stashTitle(stash);
  return (
    <div className="lk-stash-detail flex-1 min-w-0 flex flex-col overflow-hidden" style={{ background: t.bgPanel }}>
      <div className="lk-stash-header flex-shrink-0">
        <div className="flex items-start gap-3 mb-3">
          <div className="flex items-center justify-center rounded-full flex-shrink-0"
            style={{ width: 40, height: 40, background: t.accentBg }}>
            <Layers size={18} style={{ color: t.accent }} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold truncate" style={{ color: t.text }} title={title}>{title}</div>
            <div className="text-xs mt-0.5 truncate" style={{ color: t.textMuted }}>{sourceBranch || tx("来源分支未知")}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onApply} disabled={!canApply}
            className="lk-stash-apply lk-button lk-button-solid flex min-w-0 items-center gap-1.5"
            title={tx("应用到工作区(保留此储藏)")}>
            <RotateCcw size={13} className="shrink-0" aria-hidden="true" />
            <span className="truncate" title={branch || undefined}>{branch ? tf("恢复到 {0}", branch) : tx("恢复到工作区")}</span>
          </button>
          <button type="button" onClick={onDrop} disabled={!canDrop} data-lk-destructive
            className="lk-stash-delete flex items-center gap-1.5 px-2.5 py-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-default"
            title={tx("删除此储藏")}>
            <Trash2 size={13} aria-hidden="true" /> <span className="text-xs font-medium">{tx("删除")}</span>
          </button>
          <div className="flex items-center gap-3 ml-auto text-xs font-mono">
            {filesLoading ? <Skeleton width={108} height={12} color={t.rowHover} /> : !filesError && <>
              <span style={{ color: t.green + "aa" }}>+{adds}</span>
              <span style={{ color: t.red + "aa" }}>−{dels}</span>
              <span style={{ color: t.textFaint }}>{files.length === 1 ? tx("1 个文件") : `${files.length} ${tx("个文件")}`}</span>
            </>}
          </div>
        </div>
        <p className="text-xs mt-2" style={{ color: t.textMuted }}>
          {stale ? tx("储藏列表已变化，请重新选择。") : tx("恢复后保留此储藏。")}
        </p>
      </div>
      {filesError ? <div className="lk-stash-placeholder" role="alert">
        <span>{tf("读取储藏失败：{0}", filesError)}</span>
        <button type="button" className="gk-detail-icon" onClick={onRetry}>{tx("重试")}</button>
      </div> : <FileDiffView files={files} selectedFile={selectedFile} onFileSelect={onFileSelect}
        onExpand={onExpand} repoPath={repoPath} sourceKey={stash.hash}
        loading={filesLoading} />}
    </div>
  );
}

// ─── WorkingFileRow ───────────────────────────────────────────────────────────

function WorkingFileRow({ file, name, button, disabled, arrived, onToggleStage, onDiscard, onIgnore }: {
  file: WorkingFile; name: string; button: FileTreeButtonProps; disabled: boolean;
  arrived: boolean;
  onIgnore?: (event: React.MouseEvent) => void;
  onToggleStage: () => void; onDiscard?: () => void;
}) {
  const statusLabel = { modified: "M", added: "A", deleted: "D", untracked: "?", renamed: "R", conflicted: "!" }[file.status];
  const discardLabel = file.status === "untracked" ? tx("删除此未跟踪文件") : tx("丢弃此文件的更改");
  const stageLabel = file.staged ? tx("取消暂存此文件") : tx("暂存此文件");
  return <div className="lk-work-file" data-arrived={arrived || undefined} data-lk-selected={button["aria-selected"] || undefined}
    onContextMenu={disabled ? undefined : onIgnore}>
    <button {...button} className={`${button.className} lk-work-file-select`}>
      <span aria-hidden="true" />
      <span className="lk-work-file-status" data-lk-file-status={file.status}>{statusLabel}</span>
      <span className="lk-work-file-text">
        <span className="lk-file-tree-name">{name}</span>
        {file.hasStaged && file.hasUnstaged && <span className="lk-work-file-partial">
          {file.staged ? tx("还有未暂存改动") : tx("部分改动已暂存")}
        </span>}
      </span>
    </button>
    <div className="lk-work-file-actions">
      {onIgnore && <button type="button" tabIndex={button.tabIndex} disabled={disabled} title={tx("在此仓库忽略")} aria-label={tx("在此仓库忽略")}
        onClick={onIgnore}><EyeOff size={13} /></button>}
      {onDiscard && <button type="button" tabIndex={button.tabIndex} disabled={disabled} title={discardLabel} aria-label={discardLabel}
        data-lk-destructive onClick={onDiscard}><RotateCcw size={13} /></button>}
      <button type="button" tabIndex={button.tabIndex} disabled={disabled} title={stageLabel} aria-label={stageLabel}
        onClick={onToggleStage}>{file.staged ? <Minus size={14} /> : <Plus size={14} />}</button>
    </div>
  </div>;
}

// ─── ChangesPanel ─────────────────────────────────────────────────────────────

function ChangesSectionHeader({ label, count, previousCount = count, action, onAction, disabled }: {
  label: string; count: number; action: string; onAction: () => void; disabled: boolean;
  previousCount?: number;
}) {
  return <div className="lk-work-group-heading">
    <h3>{label} <span key={count} data-change={count === previousCount ? undefined : count > previousCount ? "up" : "down"}>{count}</span></h3>
    {count > 0 && <button type="button" disabled={disabled} onClick={onAction}>{action}</button>}
  </div>;
}

const WorkspaceFileTree = memo(function WorkspaceFileTree({ files, staged, selectedPath, onSelect, disabled,
  onToggleStage, onIgnore, onDiscard, protectedPaths, previousCount, arrivedPath }: {
  files: WorkingFile[]; staged: boolean; selectedPath?: string; disabled: boolean;
  onSelect: (file: WorkingFile | null) => void; onToggleStage: (toIndex: boolean, target: string | string[]) => Promise<void>;
  previousCount?: number; arrivedPath?: string;
  onIgnore?: (event: React.MouseEvent, path: string) => void;
  onDiscard?: (path: string) => void; protectedPaths?: ReadonlySet<string>;
}) {
  const label = staged ? tx("已暂存") : tx("未暂存");
  return <section><FileTree files={files} selectedPath={selectedPath} onSelect={onSelect} label={label}
    renderFile={(file, name, button) => <WorkingFileRow file={file} name={name} button={button} disabled={disabled}
      arrived={file.path === arrivedPath} onToggleStage={() => onToggleStage(!staged, file.path)}
      onIgnore={onIgnore && file.status === "untracked" ? event => onIgnore(event, file.path) : undefined}
      onDiscard={onDiscard && !(file.hasStaged && protectedPaths?.has(file.path)) ? () => onDiscard(file.path) : undefined} />}>
    <ChangesSectionHeader label={label} count={files.length} previousCount={previousCount} action={staged ? tx("全部取消暂存") : tx("全部暂存")}
      onAction={() => onToggleStage(!staged, files.map(file => file.path))} disabled={disabled} />
  </FileTree></section>;
});

function ChangesPanel({ files, selectedFile, onFileSelect, currentBranch, onStage, onUnstage, busy, operationMessage, unavailable,
  identities, defaultIdentityId, projectKey, onCommit, onConfigureIdentity, onIgnore, onDiscard, onDiscardAll }: {
  files: WorkingFile[]; selectedFile: WorkingFile | null;
  onFileSelect: (f: WorkingFile | null) => void;
  currentBranch: string; busy: boolean;
  operationMessage?: string; unavailable?: string;
  onStage: (files: string[]) => Promise<boolean>; onUnstage: (files: string[]) => Promise<boolean>;
  identities: Identity[]; defaultIdentityId: string; projectKey: string;
  onCommit: (message: string, files: WorkingFile[], identity: Identity | null) => Promise<void>;
  onConfigureIdentity: () => void;
  onIgnore: (event: React.MouseEvent, file: string) => void;
  onDiscard: (file: string) => void; onDiscardAll: () => void;
}) {
  const [editingDraft, setEditingDraft] = useState(false);
  const [commitMsg, setCommitMsg] = useState(() => loadCommitDraft(projectKey));
  const [committing, setCommitting] = useState(false);

  // This panel unmounts when the detail view closes. Persist one exact draft per
  // repository so returning, switching projects, or restarting does not lose it.
  useEffect(() => { setCommitMsg(loadCommitDraft(projectKey)); }, [projectKey]);
  const updateCommitMsg = (message: string) => {
    setCommitMsg(message);
    saveCommitDraft(projectKey, message);
  };

  // Committer: a remembered per-project choice wins; otherwise the default
  // identity. Selecting one persists it for this project.
  const resolveIdentity = () => resolveIdentityId(projectKey, identities, defaultIdentityId);
  const [identityId, setIdentityId] = useState<string>(resolveIdentity);
  // Reload the remembered choice when the project changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setIdentityId(resolveIdentity()); }, [projectKey, defaultIdentityId]);
  // Fall back if the selected identity is deleted.
  useEffect(() => {
    if (identityId !== "" && !identities.some((i) => i.id === identityId)) setIdentityId(resolveIdentity());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identities]);
  const chooseIdentity = (id: string) => { setIdentityId(id); saveProjectIdentity(projectKey, id); };
  const identity = identities.find((i) => i.id === identityId) ?? null;

  const staged = useMemo(() => files.filter(file => file.staged), [files]);
  const unstaged = useMemo(() => files.filter(file => !file.staged), [files]);
  const [arrival, setArrival] = useState<{ path?: string; toIndex: boolean; staged: number; unstaged: number } | null>(null);
  useEffect(() => {
    if (!arrival) return;
    const timer = window.setTimeout(() => setArrival(null), 560);
    return () => window.clearTimeout(timer);
  }, [arrival]);
  const toggleStage = useCallback(async (toIndex: boolean, target: string | string[]) => {
    setArrival(null);
    const paths = Array.isArray(target) ? target : [target];
    if (await (toIndex ? onStage : onUnstage)(paths)) {
      // Partial files may already exist on both sides. Only mark the actual destination.
      setArrival({ path: Array.isArray(target) ? undefined : target, toIndex, staged: staged.length, unstaged: unstaged.length });
    }
  }, [onStage, onUnstage, staged.length, unstaged.length]);
  const protectedPaths = useMemo(() => new Set(staged.filter(file => file.status === "added" || file.status === "renamed")
    .map(file => file.path)), [staged]);
  const locked = busy || committing;
  const needsIdentity = identities.length === 0;
  const commitDisabled = locked || (!needsIdentity && (!commitMsg.trim() || staged.length === 0));
  const handleCommit = async () => {
    if (locked || operationMessage) return;
    if (needsIdentity) { onConfigureIdentity(); return; }
    if (!commitMsg.trim() || staged.length === 0) return;
    const submittedDraft = commitMsg;
    setCommitting(true);
    try {
      await onCommit(commitMsg.trim(), staged, identity);
      if (loadCommitDraft(projectKey) === submittedDraft) saveCommitDraft(projectKey, "");
      setCommitMsg((current) => current === submittedDraft ? "" : current);
    } catch (e) {
      toast.error(tf("提交失败：{0}", e instanceof Error ? e.message : e));
    } finally {
      setCommitting(false);
    }
  };
  const messageField = <textarea id="lk-commit-message" value={commitMsg} onChange={e => updateCommitMsg(e.target.value)}
    aria-label={tx("提交信息")} placeholder={tx("概述这次提交的改动")} rows={2} autoFocus={!files.length && editingDraft} />;
  const authorField = !needsIdentity && <label className="lk-work-author">
    <Users size={14} aria-hidden="true" /><span>{tx("提交者")}</span>
    <select value={identityId} onChange={e => chooseIdentity(e.target.value)} title={tx("该选择会记住到当前项目")}>
      {identities.map(i => <option key={i.id} value={i.id}>{i.name} · {i.email}</option>)}
      <option value="">{tx("仓库默认身份")}</option>
    </select>
  </label>;

  if (unavailable) return <WorkspaceMessage icon={<AlertCircle />} title={tx("工作区状态不可用")} description={unavailable} />;
  if (!files.length) {
    if (operationMessage) return <WorkspaceMessage icon={<GitBranch />} title={tx("仓库操作")} description={operationMessage} />;
    return <section className="lk-work-idle">
      <WorkspaceMessage clean icon={<FolderCheck />} title={tx("工作区干净")}
        description={tx("修改文件后，可以在这里查看差异并暂存。")} />
      <div className="lk-work-idle-footer">
        <div className="lk-work-idle-actions">
          <button type="button" aria-expanded={editingDraft} aria-controls={editingDraft ? "lk-work-draft" : undefined} onClick={() => setEditingDraft(open => !open)}>
            <Pencil size={14} aria-hidden="true" />{editingDraft ? tx("收起草稿") : commitMsg ? tx("编辑提交草稿") : tx("写提交草稿")}
            <ChevronDown size={13} aria-hidden="true" />
          </button>
          {needsIdentity && <button type="button" disabled={locked} onClick={onConfigureIdentity}>
            <Users size={14} aria-hidden="true" />{tx("配置提交者身份")}
          </button>}
        </div>
        {editingDraft && <div className="lk-work-draft" id="lk-work-draft">{messageField}{authorField}</div>}
      </div>
    </section>;
  }
  return <aside className="lk-work-sidebar" aria-label={tx("工作区改动")}>
    <div className="lk-work-groups">
      <WorkspaceFileTree key={`unstaged:${projectKey}`} files={unstaged} staged={false} disabled={locked}
        selectedPath={selectedFile?.staged === false ? selectedFile.path : undefined} onSelect={onFileSelect}
        previousCount={arrival?.unstaged} arrivedPath={!arrival?.toIndex ? arrival?.path : undefined}
        onToggleStage={toggleStage} onIgnore={onIgnore} onDiscard={operationMessage ? undefined : onDiscard} protectedPaths={protectedPaths} />
      <WorkspaceFileTree key={`staged:${projectKey}`} files={staged} staged disabled={locked}
        previousCount={arrival?.staged} arrivedPath={arrival?.toIndex ? arrival.path : undefined}
        selectedPath={selectedFile?.staged ? selectedFile.path : undefined} onSelect={onFileSelect} onToggleStage={toggleStage} />
      {!operationMessage && <button className="lk-work-reset" type="button" disabled={locked} onClick={onDiscardAll}
        data-lk-destructive title={tx("丢弃工作区的所有更改（reset --hard + clean）")}>
        <RotateCcw size={12} aria-hidden="true" />{tx("重置工作区…")}
      </button>}
    </div>
    <div className="lk-work-composer">
      {operationMessage ? <p className="lk-work-hint" role="status">{operationMessage}</p> : <>
        <div className="lk-work-composer-heading">
          <label htmlFor="lk-commit-message">{tx("提交信息")}</label>
          <span aria-live="polite">{tf("本次提交 {0} 个文件", staged.length)}</span>
        </div>
        {messageField}
        {staged.length > 0 && unstaged.length > 0 && <p className="lk-work-hint">{tf("{0} 个文件的未暂存改动会保留", unstaged.length)}</p>}
        {authorField}
        <button type="button" className="lk-work-submit" {...press(handleCommit)} disabled={commitDisabled}
          data-setup={needsIdentity || undefined} title={needsIdentity ? tx("请先在设置中配置提交者身份") : undefined}>
          {needsIdentity ? <Users size={14} aria-hidden="true" /> : <GitCommit size={15} aria-hidden="true" />}
          <span>{committing ? tx("提交中…") : needsIdentity ? tx("配置提交者身份") : tf("提交到 {0}", currentBranch)}</span>
        </button>
      </>}
    </div>
  </aside>;
}

// ─── WorkingFileDiff ──────────────────────────────────────────────────────────

// Human-readable byte size.
function formatBytes(n = 0): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// Render at most this many diff lines — keeps a huge file/diff from freezing
// the UI. Both the untracked preview (capped in Rust) and normal diffs use it.
const DIFF_RENDER_CAP = 2000;

function WorkingFileDiff({ file, repoPath }: { file: WorkingFile; repoPath: string }) {
  const t = useTheme();
  const statusColor = { modified: t.amber, added: t.green, deleted: t.red, untracked: t.textMuted, renamed: t.amber, conflicted: t.red }[file.status];
  const statusLabel = { modified: tx("已修改"), added: tx("新文件"), deleted: tx("已删除"), untracked: tx("未追踪"), renamed: tx("已重命名"), conflicted: tx("存在冲突") }[file.status];

  const notice =
    file.previewKind === "binary"    ? tx("二进制文件,无法预览")
    : file.previewKind === "too_large" ? tf("文件过大（{0}）,已跳过预览", formatBytes(file.previewSize))
    : file.previewKind === "empty"     ? tx("空文件")
    : file.previewKind === "missing"   ? tx("文件已不存在")
    : file.status === "renamed" && file.diff !== undefined && !file.diff.includes("@@") ? tx("文件已重命名，内容没有变化")
    : null;

  return (
    <CodeDiffSurface key={`${repoPath}:${file.path}:${file.staged}:${file.status}`} source={diffSource(repoPath, workingFileKey(file), file.path)} filePath={file.path} diff={file.diff}
      countChanges
      statusLabel={statusLabel} statusColor={statusColor}
      toolbar={<div className="flex items-center justify-between gap-3 px-4 py-2 text-[12px]" style={{ color: t.textMuted, borderBottom: `1px solid ${t.border}` }}>
        <span>{file.staged ? tx("本次提交的改动") : tx("尚未加入提交的改动")}</span>
        <span className="text-[11px] flex-shrink-0">{file.staged ? tx("HEAD → 暂存区") : tx("暂存区 → 工作区")}</span>
      </div>}
      loading={!!repoPath && file.diff === undefined && file.previewKind === undefined && !file.diffError}
      diffError={file.diffError}
      diffNotice={notice} diffTruncated={file.previewTruncated}
      diffExtraNotice={file.previewTruncated ? tf(" · 共 {0}", file.previewSize ? formatBytes(file.previewSize) : "?") : undefined} />
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────

function firstReadableFile(files: CommitFile[]): CommitFile | null {
  return files.find((f) => f.additions + f.deletions > 0) ?? files[0] ?? null;
}

const REAL_CACHE_LIMIT = 2;
const WATCHED_REPO_LIMIT = 2;
const WARM_WATCH_TTL_MS = 5 * 60_000;
const STATUS_DEBOUNCE_MS = 80;

/** Keep the expensive history/graph cache bounded. `touch=false` updates a
 * background repo without promoting it ahead of a repo the user actually used. */
function cacheRealData(cache: Map<string, RealData>, path: string, data: RealData, touch = true): void {
  if (touch) cache.delete(path);
  cache.set(path, data);
  while (cache.size > REAL_CACHE_LIMIT) {
    const oldest = cache.keys().next().value as string | undefined;
    if (!oldest) break;
    cache.delete(oldest);
  }
}

// Per-repo UI state (hidden/pinned branches, collapsed folders) persisted in
// localStorage so it survives restarts and is remembered per project.
function loadProjects(): Project[] {
  try {
    const raw = localStorage.getItem("gitkit.projects");
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((p) => p && typeof p.path === "string" && typeof p.id === "string")
      .map((p) => ({
        id: p.id, path: p.path,
        name: typeof p.name === "string" ? p.name : p.path,
        branch: typeof p.branch === "string" ? p.branch : "",
        initialized: p.initialized !== false,
        color: typeof p.color === "string" ? p.color : "#6b6bff",
        changes: 0,
      }));
  } catch { return []; }
}
function saveProjects(serialized: string): void {
  try {
    localStorage.setItem("gitkit.projects", serialized);
  } catch { /* ignore */ }
}
function loadActiveProjectId(): string {
  const projs = loadProjects();
  const stored = localStorage.getItem("gitkit.activeProjectId") ?? "";
  return projs.some((p) => p.id === stored) ? stored : (projs[0]?.id ?? "");
}
function loadThemeMode(): ThemeMode {
  const s = localStorage.getItem("gitkit.themeMode");
  return s === "light" || s === "dark" || s === "system" ? s : "dark";
}

function loadPaletteId(): PaletteId {
  const s = localStorage.getItem("gitkit.palette");
  return (PALETTE_ORDER as readonly string[]).includes(s ?? "") ? (s as PaletteId) : "graphite";
}

// Settings are mirrored locally for startup; native state owns completion/results.
function loadDailyCheck(): DailyCheck {
  try {
    const c = JSON.parse(localStorage.getItem("gitkit.dailyCheck") ?? "{}");
    return {
      enabled: !!c.enabled,
      time: validCheckTime(c.time) ? c.time : DAILY_CHECK_DEFAULT.time,
      skipWeekends: c.skipWeekends === true,
      lastRun: typeof c.lastRun === "number" && Number.isFinite(c.lastRun) ? c.lastRun : 0,
    };
  } catch { return DAILY_CHECK_DEFAULT; }
}
function saveDailyCheck(c: DailyCheck): void {
  try { localStorage.setItem("gitkit.dailyCheck", JSON.stringify(c)); } catch { /* ignore */ }
}

// Committer identities (name/email profiles), persisted across launches. Applied
// to commits later via `git -c user.name=… -c user.email=…` (no global config change).
interface Identity { id: string; name: string; email: string }
function loadIdentities(): Identity[] {
  try {
    const arr = JSON.parse(localStorage.getItem("gitkit.identities") ?? "[]");
    if (!Array.isArray(arr)) return [];
    return arr.filter((i) => i && typeof i.name === "string" && typeof i.email === "string")
      .map((i) => ({ id: String(i.id ?? i.email), name: i.name, email: i.email }));
  } catch { return []; }
}
function saveIdentities(list: Identity[]): void {
  try { localStorage.setItem("gitkit.identities", JSON.stringify(list)); } catch { /* ignore */ }
}
function loadDefaultIdentityId(): string {
  return localStorage.getItem("gitkit.defaultIdentityId") ?? "";
}

// Per-project preference maps (repo path → value), stored one JSON object per
// storage key. Bad / missing JSON degrades to an empty map.
function loadPrefMap(storeKey: string): Record<string, string> {
  try {
    const m = JSON.parse(localStorage.getItem(storeKey) ?? "{}");
    return m && typeof m === "object" && !Array.isArray(m) ? m as Record<string, string> : {};
  } catch { return {}; }
}
function setPrefMapEntry(storeKey: string, key: string, value: string): void {
  if (!key) return;
  const m = loadPrefMap(storeKey);
  m[key] = value;
  try { localStorage.setItem(storeKey, JSON.stringify(m)); } catch { /* ignore */ }
  if (storeKey === IDENTITY_PREFS) window.dispatchEvent(new Event("gitkit-identity-changed"));
  if (storeKey === ACCOUNT_PREFS) window.dispatchEvent(new Event("gitkit-credentials-changed"));
}
function deletePrefMapEntry(storeKey: string, key: string): void {
  const m = loadPrefMap(storeKey);
  delete m[key];
  try { localStorage.setItem(storeKey, JSON.stringify(m)); } catch { /* ignore */ }
  if (storeKey === IDENTITY_PREFS) window.dispatchEvent(new Event("gitkit-identity-changed"));
  if (storeKey === ACCOUNT_PREFS) window.dispatchEvent(new Event("gitkit-credentials-changed"));
}

const IDENTITY_PREFS = "gitkit.projectIdentities";
const ACCOUNT_PREFS  = "gitkit.projectGithubAccounts";
const COMMIT_DRAFTS  = "gitkit.commitDrafts";

function loadCommitDraft(projectKey: string): string {
  if (!projectKey) return "";
  const draft = loadPrefMap(COMMIT_DRAFTS)[projectKey];
  return typeof draft === "string" ? draft : "";
}
function saveCommitDraft(projectKey: string, message: string): void {
  if (!projectKey) return;
  if (message) setPrefMapEntry(COMMIT_DRAFTS, projectKey, message);
  else deletePrefMapEntry(COMMIT_DRAFTS, projectKey);
}

// Remembered committer per repo path. Returns null when the project has no
// remembered choice (→ fall back to the default identity); "" means the user
// explicitly picked the repo/global git config for this project.
function loadProjectIdentity(key: string): string | null {
  const v = loadPrefMap(IDENTITY_PREFS)[key];
  return typeof v === "string" ? v : null;
}
function resolveIdentityId(projectKey: string, identities: Identity[], defaultIdentityId: string): string {
  const remembered = loadProjectIdentity(projectKey);
  if (remembered !== null && (remembered === "" || identities.some((i) => i.id === remembered))) {
    return remembered;
  }
  return defaultIdentityId && identities.some((i) => i.id === defaultIdentityId)
    ? defaultIdentityId : (identities[0]?.id ?? "");
}
function saveProjectIdentity(key: string, id: string): void {
  setPrefMapEntry(IDENTITY_PREFS, key, id);
}

// Remembered GitHub account per repo path — set from the "记住本项目的选择"
// checkbox in the account picker, so a project with several matching accounts
// stops asking. Cleared from 设置 › 项目配置.
function loadProjectAccountId(key: string): string {
  const v = loadPrefMap(ACCOUNT_PREFS)[key];
  return typeof v === "string" ? v : "";
}
function saveProjectAccountId(key: string, id: string): void {
  setPrefMapEntry(ACCOUNT_PREFS, key, id);
}

// Remote host connection (instance URL + personal access token), for GitLab / GitHub.
interface RemoteConn { url: string; token: string }
function loadConn(key: string): RemoteConn {
  try {
    const c = JSON.parse(localStorage.getItem(key) ?? "{}");
    return { url: typeof c.url === "string" ? c.url : "", token: typeof c.token === "string" ? c.token : "" };
  } catch { return { url: "", token: "" }; }
}
// Host of a remote URL (https or scp-style git@host:path); "" for none.
function hostOf(url: string): string {
  try { if (/^https?:\/\//.test(url)) return new URL(url).host; } catch { /* fall through */ }
  const m = url.match(/^[^@]+@([^:/]+)/);
  return m ? m[1] : "";
}

interface RepoAccount extends GithubAccount { provider: "github" | "gitlab" }
interface CreatedRemote {
  account: RepoAccount; repo: CreatedRepo; name: string; isPrivate: boolean; description: string;
}
function loadRepoAccounts(): RepoAccount[] {
  const accounts: RepoAccount[] = loadGithubAccounts().map((account) => ({ ...account, provider: "github" }));
  for (const url of readGlabInstances()) {
    accounts.push({ url, login: "", id: `gitlab:${url}`, label: "", provider: "gitlab" });
  }
  return accounts;
}
function githubCandidates(remoteUrl: string): GithubAccount[] {
  return loadGithubAccounts().filter(account => requestRepository(remoteUrl, account.url));
}

// ─── Modal shell (shared style for all dialogs) ──────────────────────────────

// WKWebView (macOS) eats the first *click* when a text field is focused — the
// mousedown just blurs the field and no `click` is dispatched. So dialog controls
// act on `mousedown` (which always fires) instead, making them one-click reliable.
const press = (fn: () => void) => ({
  onMouseDown: (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.ctrlKey && navigator.platform.startsWith("Mac"))) return;
    e.preventDefault(); fn();
  },
  onKeyDown: (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) fn(); }
  },
});

type DlgIcon = typeof GitPullRequest;

export function Modal({ title, Icon, onClose, width = 480, children, footer, closing: ownClosing = false, onExited, theme, variant }: {
  title: string; Icon: DlgIcon; onClose: () => void; width?: number;
  children: React.ReactNode; footer?: React.ReactNode; closing?: boolean; onExited?: () => void;
  theme?: ThemeColors; variant?: "lanes";
}) {
  const inheritedTheme = useTheme();
  const t = theme ?? inheritedTheme;
  const presence = useDialogPresence();
  const closing = ownClosing || presence.closing;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, !closing);
  useEffect(() => {
    if (closing) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && isTopDialog(dialogRef.current)) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, closing]);
  return (
    <div data-modal-variant={variant} className="fixed inset-0 flex items-center justify-center" style={{ ...(variant ? lanesTokens(t) : {}), zIndex: 200, pointerEvents: closing ? "none" : undefined }}>
      <div className={`absolute inset-0 ${closing ? "gk-overlay-out" : "gk-overlay-in"}`}
        style={{ background: variant ? "rgba(12,16,24,0.30)" : "rgba(0,0,0,0.45)" }} {...press(onClose)} />
      <div role="dialog" aria-modal="true" aria-label={title} aria-hidden={closing || undefined}
        ref={element => { dialogRef.current = element; if (element) element.inert = closing; }}
        className={`gk-form-modal relative flex flex-col ${closing ? "gk-modal-out" : "gk-modal-in"}`}
        onAnimationEnd={(event) => {
          if (closing && event.currentTarget === event.target && event.animationName === "gk-modal-out") onExited?.();
        }}
        style={{ width, maxWidth: "calc(100vw - 32px)", maxHeight: "85vh",
        background: t.dialogBg,
        border: `1px solid ${t.glassBorder}`, borderRadius: variant ? 20 : 18, boxShadow: t.shadowWindow, overflow: "hidden" }}>
        <div className="flex-shrink-0 flex items-center gap-2.5 px-5 py-3.5" style={{ borderBottom: variant ? undefined : `1px solid ${t.border}` }}>
          <div className="gk-form-modal-icon flex items-center justify-center flex-shrink-0"
            style={{ background: t.accentBg, color: t.accent }}>
            <Icon size={15} aria-hidden="true" />
          </div>
          <span className="gk-heading text-sm font-semibold flex-1" style={{ color: t.text }}>{title}</span>
          <button {...press(onClose)}
            aria-label={tf("关闭{0}", title)} title={tx("关闭")}
            className="gk-form-modal-close flex items-center justify-center w-7 h-7 cursor-pointer" style={{ color: t.textMuted }}
            onMouseEnter={(e) => (e.currentTarget.style.background = t.inputBg)}
            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
            <X size={15} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 flex flex-col gap-4">{children}</div>
        {footer && (
          <div className="gk-modal-footer flex-shrink-0 flex items-center justify-end gap-2 px-5 py-3.5" style={{ borderTop: `1px solid ${t.border}` }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

function CommitSearchDialog({ commits, ready, errored, onClose, onSelect }: {
  commits: Commit[]; ready: boolean; errored: boolean;
  onClose: () => void; onSelect: (commit: Commit) => void;
}) {
  const t = useTheme();
  const searchBranchColor = useBranchColor();
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const deferredQuery = useDeferredValue(normalizedQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const closeActionRef = useRef<(() => void) | null>(null);
  const closeCompletedRef = useRef(false);
  const [closing, setClosing] = useState(false);
  useLayoutEffect(() => {
    dialogRef.current?.toggleAttribute("inert", closing);
  }, [closing]);
  const finishClose = useCallback(() => {
    if (closeCompletedRef.current || !closeActionRef.current) return;
    closeCompletedRef.current = true;
    const action = closeActionRef.current;
    closeActionRef.current = null;
    action();
  }, []);
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(finishClose,
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200);
    return () => window.clearTimeout(timer);
  }, [closing, finishClose]);
  const matches = useMemo(() => deferredQuery ? commits.filter((commit) => [
    commit.message, commit.body, commit.author.name, commit.author.email,
    commit.hash, commit.fullHash, commit.branchLabel,
    ...(commit.branchLabels ?? []), ...(commit.tags ?? []),
  ].filter(Boolean).join("\n").toLocaleLowerCase().includes(deferredQuery)) : commits, [commits, deferredQuery]);
  const results = matches.slice(0, 80);
  const searching = normalizedQuery !== deferredQuery;
  const closeWith = (action: () => void) => {
    if (closing || closeActionRef.current || closeCompletedRef.current) return;
    closeActionRef.current = action;
    setClosing(true);
  };
  const requestClose = () => closeWith(onClose);
  const selectCommit = (commit: Commit) => closeWith(() => onSelect(commit));
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    const dialog = inputRef.current?.closest('[role="dialog"]');
    const trapFocus = (event: KeyboardEvent) => {
      if (closeActionRef.current || closeCompletedRef.current) return;
      if (event.key === "Escape") { event.preventDefault(); requestClose(); return; }
      if (event.key !== "Tab" || !dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input'));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener("keydown", trapFocus);
    return () => { window.removeEventListener("keydown", trapFocus); previous?.focus(); };
  }, []);
  useEffect(() => { resultsRef.current?.scrollTo({ top: 0 }); }, [deferredQuery]);
  return (
    <div className="gk-search-layer fixed inset-0 flex items-start justify-center" aria-hidden={closing || undefined}
      data-dark={t.isDark || undefined} style={{ pointerEvents: closing ? "none" : undefined }}>
      <div className={`gk-search-scrim absolute inset-0 ${closing ? "gk-overlay-out" : "gk-overlay-in"}`} {...press(requestClose)} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={tx("搜索提交")}
        className={`gk-search-dialog relative flex flex-col min-h-0 overflow-hidden ${closing ? "gk-modal-out" : "gk-modal-in"}`}
        onAnimationEnd={(event) => {
          if (closing && event.currentTarget === event.target && event.animationName === "gk-modal-out") finishClose();
        }}
        style={{ background: t.dialogBg, borderColor: t.glassBorder, boxShadow: t.shadowWindow,
          "--gk-search-border": t.border, "--gk-search-chip": t.rowHover, "--gk-search-hover": t.inputBorder,
          "--gk-search-muted": t.textMuted, "--gk-search-text": t.text,
          "--gk-search-secondary": t.textSec, "--gk-search-neutral": t.inputBg } as React.CSSProperties}>
        <div className="gk-search-input-row flex items-center gap-2.5 flex-shrink-0 px-4">
          <Search size={17} className="flex-shrink-0" aria-hidden="true" />
          <input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)}
            aria-label={tx("搜索提交")} placeholder={tx("搜索消息、作者、分支或哈希…")} autoComplete="off" spellCheck={false}
            className="gk-search-input min-w-0 flex-1 bg-transparent outline-none" onKeyDown={(event) => {
              if (event.key === "ArrowDown") { event.preventDefault(); resultsRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus(); }
              if (event.key === "Enter" && results[0] && !searching && ready && !errored) { event.preventDefault(); selectCommit(results[0]); }
            }} />
          {query && <button type="button" aria-label={tx("清空搜索")}
            {...press(() => { setQuery(""); inputRef.current?.focus(); })}
            className="gk-search-clear flex items-center justify-center w-6 h-6 flex-shrink-0 cursor-pointer">
            <X size={13} aria-hidden="true" />
          </button>}
          <button type="button" aria-label={tx("关闭")} aria-keyshortcuts="Escape" {...press(requestClose)}
            className="gk-search-key gk-search-close cursor-pointer">Esc</button>
        </div>
        <div ref={resultsRef} className="gk-search-results overflow-y-auto min-h-0 p-2"
          aria-label={tx("搜索结果")} aria-busy={searching || !ready} onKeyDown={(event) => {
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            event.preventDefault();
            if (event.key === "ArrowUp" && index <= 0) { inputRef.current?.focus(); return; }
            const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : index + (event.key === "ArrowDown" ? 1 : -1);
            buttons[Math.max(0, Math.min(next, buttons.length - 1))]?.focus();
          }}>
          {!errored && !ready ? <div role="status" aria-label={tx("正在读取提交…")} aria-busy="true" className="py-1">
            {Array.from({ length: 5 }, (_, index) => <div key={index} className="flex items-center gap-2.5 px-3 py-2.5">
              <Skeleton color={t.rowHover} className="gk-search-state-icon" />
              <div className="flex flex-col gap-2 min-w-0 flex-1">
                <Skeleton width={`${76 - index % 3 * 13}%`} height={12} color={t.rowHover} />
                <Skeleton width="44%" height={10} color={t.rowHover} />
              </div>
              <Skeleton width={42} height={10} color={t.rowHover} />
            </div>)}
          </div> : errored || results.length === 0 ? (
            <div className="gk-search-empty h-full flex flex-col items-center justify-center gap-1.5 text-center px-4">
              <span className="gk-search-state-icon mb-1">
                {errored ? <AlertCircle size={18} aria-hidden="true" /> : <Search size={18} aria-hidden="true" />}
              </span>
              <strong>
                {errored ? tx("加载失败") : deferredQuery ? tx("没有匹配的提交") : tx("这个仓库还没有提交")}
              </strong>
              {(errored || (ready && deferredQuery)) && <span>
                {errored ? tx("仓库加载失败，请关闭搜索后重试") : tx("换个关键词再试")}
              </span>}
            </div>
          ) : <GlideList key={deferredQuery} className="gk-search-list gap-px">
            {results.map((commit) => {
              const branch = commit.branchLabel;
              const date = commit.committerDate ?? commit.date;
              return <button key={commit.fullHash} data-glide-row type="button" disabled={searching} onClick={() => selectCommit(commit)}
                className="gk-search-result relative flex items-center gap-2.5 w-full px-3 py-2.5 text-left cursor-pointer">
                <span className="gk-search-commit-icon" aria-hidden="true"><GitCommit size={14} /></span>
                <span className="flex flex-col gap-1 min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2 min-w-0">
                    <span className="gk-search-subject truncate" title={commit.message}>{commit.message}</span>
                    <time className="gk-search-time" dateTime={date} title={tf("提交时间：{0}", formatFullDate(date))}>{formatRelativeTime(date)}</time>
                  </span>
                  <span className="gk-search-meta">
                    <span className="gk-search-author truncate" title={commit.author.name}>{commit.author.name}</span>
                    <code className="gk-search-hash" title={commit.fullHash}>{commit.hash}</code>
                    {branch && <span className="gk-search-branch" title={branch}
                      style={{ "--gk-search-branch": searchBranchColor(branch) } as React.CSSProperties}>
                      <span className="truncate">{branch}</span>
                    </span>}
                  </span>
                </span>
              </button>;
            })}
          </GlideList>}
        </div>
        <footer className="gk-search-footer">
          <span className="gk-search-shortcuts">
            <span><kbd className="gk-search-key">↑↓</kbd>{tx("选择")}</span>
            <span><kbd className="gk-search-key">↵</kbd>{tx("打开")}</span>
            <span><kbd className="gk-search-key">Esc</kbd>{tx("关闭")}</span>
          </span>
          <span className="gk-search-count" aria-live="polite">
            {ready && !errored && (matches.length > results.length
              ? tf("显示前 {0} / {1} 条", results.length, matches.length)
              : tf("共 {0} 条提交", matches.length))}
          </span>
        </footer>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium" style={{ color: t.textMuted }}>{label}</span>
      {children}
    </label>
  );
}

// Shared confirmation, with destructive styling enabled by default.
function ConfirmDialog({ title, message, confirmLabel, busy, danger = true, onCancel, onConfirm }: {
  title: string; message: string; confirmLabel: string; busy?: boolean; danger?: boolean;
  onCancel: () => void; onConfirm: () => void;
}) {
  const t = useTheme();
  return (
    <Modal title={title} Icon={danger ? AlertTriangle : GitBranch} onClose={onCancel} width={440}
      footer={
        <>
          <button {...press(onCancel)}
            className="gk-modal-secondary px-3.5 py-2 text-xs font-medium cursor-pointer"
            style={{ color: t.textMuted, border: `1px solid ${t.inputBorder}` }}>{tx("取消")}</button>
          <button {...(busy ? {} : press(onConfirm))} disabled={busy}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold"
            style={{ background: busy ? t.disabledBg : danger ? t.red : t.accent, color: busy ? t.textMuted : "#fff",
              cursor: busy ? "not-allowed" : "pointer" }}>
            {busy && <RefreshCw size={12} className="animate-spin" />}
            {confirmLabel}
          </button>
        </>
      }>
      <div className="text-xs leading-relaxed whitespace-pre-wrap break-words" style={{ color: t.textSec }}>{message}</div>
    </Modal>
  );
}

function ModalFooter({ onCancel, onConfirm, confirmLabel, disabled, busy, danger }: {
  onCancel: () => void; onConfirm: () => void; confirmLabel: string; disabled?: boolean; busy?: boolean; danger?: boolean;
}) {
  const t = useTheme();
  const dis = !!disabled || !!busy;
  return (
    <>
      <button {...press(onCancel)}
        className="gk-modal-secondary px-3.5 py-2 text-xs font-medium cursor-pointer"
        style={{ color: t.textMuted, border: `1px solid ${t.inputBorder}` }}>{tx("取消")}</button>
      <button {...(dis ? {} : press(onConfirm))} disabled={dis}
        className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold"
        style={{ background: dis ? t.disabledBg : danger ? t.red : t.accent, color: dis ? t.textMuted : "#fff",
          cursor: dis ? "not-allowed" : "pointer" }}>
        {busy && <RefreshCw size={12} className="animate-spin" />}
        {confirmLabel}
      </button>
    </>
  );
}

interface ForcePushRequest {
  path: string;
  project: string;
  branch: string;
  ghAccount?: GithubAccount;
}

function ForcePushDialog({ request, onCancel, onConfirm }: {
  request: ForcePushRequest;
  onCancel: () => void;
  onConfirm: (preview: ForcePushPreview) => Promise<void>;
}) {
  const t = useTheme();
  const [preview, setPreview] = useState<ForcePushPreview | null>(null);
  const [error, setError] = useState("");
  const [typedBranch, setTypedBranch] = useState("");
  const [checking, setChecking] = useState(true);
  const [pushing, setPushing] = useState(false);
  const [retry, setRetry] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let cancelled = false;
    setChecking(true);
    setError("");
    setPreview(null);
    setTypedBranch("");
    forcePushPreview(request.path, request.ghAccount).then((result) => {
      if (!cancelled) {
        if (result.branch !== request.branch) setError(tx("当前分支已变化，请重新发起强制推送。"));
        else setPreview(result);
        setChecking(false);
      }
    }).catch((e) => {
      if (!cancelled) { setError(String(e)); setChecking(false); }
    });
    return () => { cancelled = true; };
  }, [request.path, request.ghAccount, retry]);
  useEffect(() => { if (preview) inputRef.current?.focus(); }, [preview]);
  const canPush = !!preview && preview.ahead > 0 && preview.behind > 0 && typedBranch.trim() === preview.remoteBranch;
  const submit = async () => {
    if (!preview || !canPush || pushing) return;
    setPushing(true);
    setError("");
    try {
      await onConfirm(preview);
    } catch (e) {
      setPreview(null); // A failed lease requires a fresh remote check.
      setError(String(e));
    } finally {
      setPushing(false);
    }
  };
  const close = () => { if (!pushing) onCancel(); };
  return (
    <Modal title={tx("强制推送")} Icon={AlertTriangle} onClose={close} width={520}
      footer={<ModalFooter onCancel={close} onConfirm={submit} confirmLabel={tx("确认强制推送")}
        disabled={!canPush} busy={pushing} danger />}>
      <div className="text-xs leading-relaxed" style={{ color: t.textSec }}>
        {tx("强制推送会改写远端分支历史。请核对目标和远端独有提交后再继续。")}
      </div>
      <div className="text-xs rounded-lg px-3 py-2.5 space-y-1" style={{ background: t.inputBg, color: t.textSec }}>
        <div>{tx("项目")}：<span style={{ color: t.text }}>{request.project}</span></div>
        <div>{tx("当前分支")}：<span style={{ color: t.text }}>{preview?.branch ?? request.branch}</span></div>
      </div>
      {checking && <div role="status" aria-label={tx("正在检查远端分支…")} aria-busy="true" className="flex flex-col gap-3">
        <Skeleton width={68} height={11} color={t.rowHover} />
        <Skeleton width="58%" height={12} color={t.rowHover} />
        <Skeleton width="82%" height={10} color={t.rowHover} />
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          {[72, 76, 58, 62].map((width, index) => <Skeleton key={index} width={`${width}%`} height={11} color={t.rowHover} />)}
        </div>
        <div className="rounded-lg px-3 py-3" style={{ background: t.inputBg }}><Skeleton width="88%" height={11} color={t.rowHover} /></div>
      </div>}
      {error && <div role="alert" className="text-xs leading-relaxed space-y-2" style={{ color: t.red }}>
        <div className="whitespace-pre-wrap break-words">{translateNativeMessage(error)}</div>
        <button type="button" onClick={() => setRetry((n) => n + 1)} disabled={checking || pushing}
          className="cursor-pointer font-medium underline underline-offset-2">{tx("重新检查")}</button>
      </div>}
      {preview && <>
        <div className="space-y-2 text-xs">
          <div style={{ color: t.textSec }}>{tx("推送目标")}</div>
          <div className="font-semibold break-all" style={{ color: t.text }}>{preview.remote}/{preview.remoteBranch}</div>
          {preview.remoteUrl && <div className="break-all" style={{ color: t.textSec }}>{tx("远端仓库")}：{preview.remoteUrl}</div>}
          <div className="grid grid-cols-2 gap-2 tabular-nums" style={{ color: t.textSec }}>
            <div>{tx("本地提交")} <code style={{ color: t.text }}>{preview.localHead.slice(0, 10)}</code></div>
            <div>{tx("远端提交")} <code style={{ color: t.text }}>{preview.remoteHead.slice(0, 10)}</code></div>
            <div>{tf("本地独有 {0} 个提交", preview.ahead)}</div>
            <div>{tf("远端独有 {0} 个提交", preview.behind)}</div>
          </div>
        </div>
        <div className="rounded-lg px-3 py-2.5 text-xs leading-relaxed" style={{ background: preview.sameTree ? t.greenBg : t.redBg, color: t.text }}>
          {preview.sameTree ? tx("两端文件内容相同，但提交历史不同。")
            : tx("远端独有提交可能从该分支历史中消失，请先核对这些改动。")}
        </div>
        {preview.remoteCommits.length > 0 && <div className="space-y-1.5 text-xs">
          <div style={{ color: t.textSec }}>{tx("远端独有提交（最多显示 5 条）")}</div>
          <div className="max-h-28 overflow-y-auto space-y-1 rounded-lg px-3 py-2" style={{ background: t.inputBg, color: t.textSec }}>
            {preview.remoteCommits.map((commit, index) => <div key={index} className="break-words">{commit}</div>)}
          </div>
        </div>}
        {preview.ahead === 0 || preview.behind === 0 ? <div className="text-xs" style={{ color: t.textSec }}>
          {preview.ahead === 0 ? tx("本地没有独有提交，不能用强制推送回退远端。") : tx("远端没有独有提交，请使用普通推送。")}
        </div> : <label className="space-y-1.5 text-xs" style={{ color: t.textSec }}>
          <span>{tf("输入分支名 {0} 以确认", preview.remoteBranch)}</span>
          <input ref={inputRef} value={typedBranch} onChange={(e) => setTypedBranch(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } }}
            autoComplete="off" spellCheck={false} className="w-full px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2"
            style={dlgCtl(t)} aria-label={tx("确认分支名")} />
        </label>}
      </>}
    </Modal>
  );
}

// Shared field control styling.
const dlgCtl = (t: ThemeColors, err = false): React.CSSProperties =>
  ({ background: t.inputBg, color: t.text, border: `1px solid ${err ? t.red + "88" : t.inputBorder}`, borderRadius: "var(--gk-radius-sm)" });

// ─── CreateRepoDialog (connect a GitHub / GitLab remote) ────────────────────

function CreateRepoDialog({ accounts, defaultName, hasHead, created, busy, onCancel, onSettings, onConfirm }: {
  accounts: RepoAccount[]; defaultName: string; hasHead: boolean; created?: CreatedRemote; busy: boolean;
  onCancel: () => void; onSettings: () => void;
  onConfirm: (account: RepoAccount, name: string, isPrivate: boolean, description: string) => void;
}) {
  const t = useTheme();
  const [accountId, setAccountId] = useState(created?.account.id ?? accounts[0]?.id ?? "");
  const [name, setName] = useState(defaultName);
  const [isPrivate, setIsPrivate] = useState(created?.isPrivate ?? true);
  const [description, setDescription] = useState(created?.description ?? "");
  const remoteCreated = !!created;
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const nameOk = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name.trim());
  const canSubmit = !!account && nameOk && !busy;
  const provider = account?.provider === "gitlab" ? "GitLab" : "GitHub";
  const accountHost = (a: RepoAccount) => a.url ? hostOf(a.url) : a.provider === "gitlab" ? "gitlab.com" : "github.com";
  const host = account ? accountHost(account) : "";
  const locked = busy || remoteCreated;

  const visBtn = (val: boolean, label: string, desc: string) => {
    const active = isPrivate === val;
    return (
      <button disabled={locked} aria-label={label} aria-pressed={active} {...press(() => { if (!locked) setIsPrivate(val); })}
        className="flex-1 flex flex-col gap-0.5 px-3 py-2 text-left cursor-pointer"
        style={{ borderRadius: R - 2, border: `1px solid ${active ? t.accent : t.inputBorder}`,
          background: active ? t.accentBg : "transparent" }}>
        <span className="text-xs font-medium" style={{ color: active ? t.accentFg : t.text }}>{label}</span>
        <span className="text-[10px]" style={{ color: t.textSec }}>{desc}</span>
      </button>
    );
  };

  return (
    <Modal title={!account ? tx("添加远程仓库") : hasHead ? tf("创建 {0} 仓库并推送", provider) : tf("创建 {0} 仓库", provider)}
      Icon={account?.provider === "gitlab" ? Cloud : Github} onClose={busy ? () => {} : onCancel} width={460}
      footer={!account ? <ModalFooter onCancel={onCancel} onConfirm={onSettings} confirmLabel={tx("打开账号设置")} />
        : <ModalFooter onCancel={onCancel}
        onConfirm={() => { if (canSubmit && account) onConfirm(account, name.trim(), isPrivate, description.trim()); }}
        confirmLabel={remoteCreated ? hasHead ? tx("连接并推送") : tx("连接仓库") : hasHead ? tx("创建并推送") : tx("创建仓库")}
        disabled={!canSubmit} busy={busy} />}>
      {!account ? <span className="text-xs leading-relaxed" style={{ color: t.textSec }}>
        {tx("请在设置中添加 GitHub 或 GitLab 账号，然后再次点击推送。")}
      </span> : <>
      <span className="text-xs leading-relaxed" style={{ color: t.textSec }}>
        {remoteCreated ? tx("远程仓库已创建，重试将继续连接该仓库。")
          : tf("将在 {0} 的所选账号下创建仓库，并连接为 origin。", host)}
      </span>
      {!hasHead && <span className="text-xs leading-relaxed" style={{ color: t.textSec }}>
        {tx("当前分支还没有提交。创建后请先在工作区提交文件，再点击推送。")}
      </span>}
      {hasHead && <span className="text-[11px]" style={{ color: t.textSec }}>{tx("仅推送已提交的内容，工作区改动不会自动提交。")}</span>}
      <Field label={tx("平台与账号")}>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={locked} aria-label={tx("平台与账号")}
            className="text-xs px-2.5 py-2 outline-none" style={dlgCtl(t)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.provider === "gitlab" ? "GitLab" : "GitHub"} · {a.label || accountHost(a)}{a.label ? ` · ${accountHost(a)}` : ""}
              </option>
            ))}
          </select>
      </Field>
      <Field label={tx("仓库名称")}>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus disabled={locked}
          aria-label={tx("仓库名称")} aria-invalid={name.length > 0 && !nameOk} aria-describedby={!nameOk ? "repo-name-hint" : undefined}
          placeholder="my-repo" className="text-xs px-2.5 py-2 outline-none font-mono"
          style={dlgCtl(t, name.length > 0 && !nameOk)} />
        {!nameOk && <span id="repo-name-hint" className="text-[11px]" style={{ color: t.textSec }}>
          {tx("使用字母、数字、点、下划线或连字符，且以字母或数字开头。")}
        </span>}
      </Field>
      <Field label={tx("可见性")}>
        <div className="flex items-center gap-2">
          {visBtn(true, tx("私有"), tx("仅自己与协作者可见"))}
          {visBtn(false, tx("公开"), tx("任何人可见"))}
        </div>
      </Field>
      <Field label={tx("描述（可选）")}>
        <input value={description} onChange={(e) => setDescription(e.target.value)} disabled={locked} aria-label={tx("描述（可选）")}
          placeholder={tx("一句话说明这个仓库")} className="text-xs px-2.5 py-2 outline-none"
          style={dlgCtl(t)} />
      </Field>
      </>}
    </Modal>
  );
}

// ─── AccountPickerDialog (which GitHub identity to use for this remote op) ──
// Shown when a remote matches 2+ configured accounts. Ticking 记住 stores the
// choice for this repo path, so later actions skip the prompt.

function AccountPickerDialog({ action, accounts, canRemember, onPick, onCancel }: {
  action: string; accounts: GithubAccount[]; canRemember: boolean;
  onPick: (account: GithubAccount, remember: boolean) => void;
  onCancel: () => void;
}) {
  const t = useTheme();
  const [remember, setRemember] = useState(false);

  return (
    <Modal title={tf("选择 GitHub 账号 · {0}", action)} Icon={Github} onClose={onCancel} width={440}>
      <span className="text-[11px]" style={{ color: t.textFaint }}>
        {tx("该远程匹配到多个 GitHub 账号,选择本次")}{action}{tx("使用的身份。")}
      </span>
      <div className="flex flex-col gap-1.5">
        {accounts.map((a) => {
          const host = a.url ? hostOf(a.url) : "github.com";
          return (
            <button key={a.id} {...press(() => onPick(a, remember))}
              className="flex items-center gap-2.5 px-3 py-2.5 text-left cursor-pointer transition-colors"
              style={{ borderRadius: R - 2, border: `1px solid ${t.border}`, background: "transparent" }}
              onMouseEnter={(e) => (e.currentTarget.style.background = t.rowHover)}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
              <div className="flex items-center justify-center rounded-full flex-shrink-0"
                style={{ width: 26, height: 26, background: t.accentBg }}>
                <Github size={13} style={{ color: t.accent }} />
              </div>
              <div className="flex flex-col min-w-0 flex-1">
                <span className="text-xs font-medium truncate" style={{ color: t.text }}>{a.label || host}</span>
                <span className="text-[11px] font-mono truncate" style={{ color: t.textMuted }}>{host} · @{a.login}</span>
              </div>
              <ArrowRight size={14} className="flex-shrink-0" style={{ color: t.textFaint }} />
            </button>
          );
        })}
      </div>
      {canRemember && (
        <button {...press(() => setRemember((v) => !v))}
          className="flex items-start gap-2 px-1 py-0.5 text-left cursor-pointer">
          <div className="flex items-center justify-center flex-shrink-0" style={{
            width: 14, height: 14, marginTop: 1, borderRadius: 4,
            background: remember ? t.accent : "transparent",
            border: `1px solid ${remember ? t.accent : t.inputBorder}` }}>
            {remember && <Check size={10} strokeWidth={3} style={{ color: t.isDark ? "#0d0d0d" : "#fff" }} />}
          </div>
          <span className="text-[11px]" style={{ color: remember ? t.text : t.textMuted }}>
            {tx("记住本项目的选择,以后不再询问")}
            <span className="block" style={{ color: t.textFaint }}>{tx("可在设置 › 项目配置中查看或删除")}</span>
          </span>
        </button>
      )}
    </Modal>
  );
}

// ─── CloneDialog (clone a remote repo over http(s)/ssh into a local folder) ──

function CloneDialog({ instances, onClose, onDone }: {
  instances: string[];
  onClose: () => void;
  onDone: (path: string) => void;
}) {
  const t = useTheme();
  const [url, setUrl] = useState("");
  const [dest, setDest] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<CloneProgress | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [choice, setChoice] = useState("");
  const [connecting, setConnecting] = useState<Provider | null>(null);
  const trimmedUrl = url.trim();
  const isHttp = /^https?:\/\//i.test(trimmedUrl);
  const ghInstances = [...new Set(loadGithubAccounts().map(account => account.url))];
  const matched = isHttp ? matchGlabInstance(trimmedUrl, instances) ?? githubCandidates(trimmedUrl)[0]?.url : undefined;
  const selected = [...instances, ...ghInstances].includes(choice) ? choice : undefined;
  const target = glabCloneTarget(trimmedUrl, selected);
  const cloneUrl = target?.url ?? trimmedUrl;
  const viaGlab = choice === "git" || !isHttp ? undefined : matchGlabInstance(cloneUrl, instances);
  const accounts = viaGlab || !isHttp || choice === "git" ? [] : githubCandidates(cloneUrl);
  const [cloneAccountId, setCloneAccountId] = useState("");
  const [rememberAccount, setRememberAccount] = useState(false);
  const ghAccount = accounts.find(a => a.id === cloneAccountId) ?? accounts[0];
  const githubRemote = !!ghAccount || !!requestRepository(cloneUrl, "https://github.com");
  const canConnectGithub = target && !viaGlab && !instances.includes(target.origin) && !!ghLoginCommand(target.origin)
    && target.origin !== "https://gitlab.com";
  const canConnectGitlab = target && !githubRemote && !ghInstances.includes(target.origin);
  const useToken = isHttp && !viaGlab && !ghAccount && (!githubRemote || choice === "git");
  const hint = err && target ? networkHint(githubRemote ? "GitHub" : "GitLab", target.origin, err) : null;
  // Accept https://, git@host:…, ssh://, git://, or any path ending in .git.
  const looksValid =
    /^(https?|ssh|git):\/\//i.test(trimmedUrl) ||
    /^[\w.-]+@[\w.-]+:/.test(trimmedUrl) ||
    /\.git$/i.test(trimmedUrl);
  const name = cloneUrl ? repoNameFromUrl(cloneUrl) : "";
  const canSubmit = !!trimmedUrl && looksValid && !!dest && !busy && !connecting && (!selected || !!target);

  const pickDest = async () => {
    if (busy) return;
    const folder = await pickCloneParent(tx("选择克隆到的文件夹"));
    if (folder) setDest(folder);
  };

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setErr(null);
    setProg({ phase: tx("准备克隆"), percent: null, raw: "" });
    const tok = useToken ? token.trim() : undefined;
    try {
      const path = await cloneRepo(cloneUrl, dest, tok, (p) => setProg(p), ghAccount, viaGlab);
      if (rememberAccount && accounts.length > 1 && ghAccount) saveProjectAccountId(path, ghAccount.id);
      toast.success(tf("已克隆仓库：{0}", name), { description: path });
      onDone(path); // parent opens it as a project & closes the dialog
    } catch (e) {
      setErr(String(e));
      setBusy(false);
      setProg(null);
    }
  };

  const cancelFooter = (
    <>
      <button {...(busy ? {} : press(onClose))} disabled={busy}
        className="gk-modal-secondary px-3.5 py-2 text-xs font-medium"
        style={{ color: busy ? t.textFaint : t.textMuted,
          border: `1px solid ${t.inputBorder}`, cursor: busy ? "not-allowed" : "pointer" }}>{tx("取消")}</button>
      <button {...(canSubmit ? press(submit) : {})} disabled={!canSubmit}
        className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold"
        style={{ background: canSubmit ? t.accent : t.inputBg, color: canSubmit ? "#fff" : t.textFaint,
          cursor: canSubmit ? "pointer" : "not-allowed" }}>
        {busy ? <RefreshCw size={12} className="animate-spin" /> : <Cloud size={12} />}
        {busy ? tx("克隆中…") : tx("克隆")}
      </button>
    </>
  );

  return (
    <Modal title={tx("克隆仓库")} Icon={Cloud} onClose={busy ? () => {} : onClose} width={480} footer={cancelFooter}>
      <Field label={tx("仓库地址（HTTP 或 SSH）")}>
        <input autoFocus value={url} onChange={(e) => {
          setUrl(e.target.value); setChoice(""); setToken(""); setCloneAccountId(""); setRememberAccount(false); setErr(null);
        }} disabled={busy}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder={tx("https://github.com/user/repo.git 或 git@github.com:user/repo.git")}
          className="text-xs px-2.5 py-2 outline-none font-mono w-full"
          style={dlgCtl(t, trimmedUrl.length > 0 && !looksValid)} />
        {trimmedUrl.length > 0 && !looksValid && (
          <span className="text-[11px]" style={{ color: t.red }}>{tx("无法识别的地址，请粘贴完整的 HTTP 或 SSH 克隆地址")}</span>
        )}
      </Field>

      <Field label={tx("克隆到")}>
        <button {...(busy ? {} : press(pickDest))} disabled={busy}
          className="flex items-center gap-2 px-2.5 py-2 text-xs text-left w-full"
          style={{ ...dlgCtl(t), cursor: busy ? "not-allowed" : "pointer" }}>
          <FolderOpen size={13} style={{ color: t.textMuted, flexShrink: 0 }} />
          <span className="truncate" style={{ color: dest ? t.text : t.textFaint }}>
            {dest || tx("选择一个文件夹…")}
          </span>
        </button>
        {dest && name && (
          <span className="text-[11px] font-mono truncate" style={{ color: t.textFaint }}>
            {tx("将克隆到：")}{dest}/{name}
          </span>
        )}
      </Field>

      {target && <Field label={tx("实例与凭据")}>
        <div className="flex items-center gap-2">
          <select aria-label={tx("实例与凭据")} value={choice} disabled={busy}
            onChange={e => { setChoice(e.target.value); setCloneAccountId(""); setRememberAccount(false); setToken(""); setErr(null); }}
            className="min-w-0 flex-1 text-xs px-2.5 py-2 outline-none" style={dlgCtl(t)}>
            <option value="">{matched ? tf("自动匹配 · {0}", instanceName(instances.includes(matched) ? "GitLab" : "GitHub", matched)) : tx("自动匹配 · 未关联此地址")}</option>
            {instances.length > 0 && <optgroup label="GitLab">
              {instances.map(instance => <option key={instance} value={instance}>{instanceName("GitLab", instance)}</option>)}
            </optgroup>}
            {ghInstances.length > 0 && <optgroup label="GitHub">
              {ghInstances.map(instance => <option key={instance} value={instance}>{instanceName("GitHub", instance)}</option>)}
            </optgroup>}
            <option value="git">{tx("使用 Git 凭据或访问令牌")}</option>
          </select>
          {canConnectGithub && <button type="button" disabled={busy} className="shrink-0 text-xs font-semibold"
            style={{ color: t.accentFg }} {...(busy ? {} : press(() => setConnecting("GitHub")))}>
            {ghInstances.includes(target.origin) ? tx("添加账号") : tx("连接 GitHub")}
          </button>}
          {canConnectGitlab && <button type="button" disabled={busy} className="shrink-0 text-xs font-semibold"
            style={{ color: t.accentFg }} {...(busy ? {} : press(() => setConnecting("GitLab")))}>
            {instances.includes(target.origin) ? tx("重新连接") : tx("连接 GitLab")}
          </button>}
        </div>
        {selected && selected !== matched && <span role="status" className="text-[11px] break-all" style={{ color: t.textSec }}>
          {tf("将从所选实例克隆：{0}", cloneUrl)}
        </span>}
        {target.origin.startsWith("http:") && <span className="text-[11px]" style={{ color: t.textMuted }}>
          {tx("HTTP 连接未加密，建议使用 HTTPS 或 SSH。")}
        </span>}
      </Field>}
      {accounts.length > 1 && <Field label={tx("选择 GitHub 账号")}>
        <select aria-label={tx("选择 GitHub 账号")} value={ghAccount.id} disabled={busy}
          onChange={e => { setCloneAccountId(e.target.value); setErr(null); }}
          className="w-full text-xs px-2.5 py-2 outline-none" style={dlgCtl(t)}>
          {accounts.map(a => <option key={a.id} value={a.id}>@{a.login}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-[11px]" style={{ color: t.textMuted }}>
          <input type="checkbox" checked={rememberAccount} disabled={busy} onChange={e => setRememberAccount(e.target.checked)} />
          {tx("记住本项目的选择,以后不再询问")}
        </label>
      </Field>}
      {useToken && (
        <Field label={tx("访问令牌（可选，私有仓库需要）")}>
          <input value={token} onChange={(e) => setToken(e.target.value)} disabled={busy}
            type="password" placeholder={tx("留空则使用 Git 凭据")}
            className="text-xs px-2.5 py-2 outline-none font-mono w-full" style={dlgCtl(t)} />
        </Field>
      )}

      {prog && (
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex items-center justify-between text-[11px]">
            <span style={{ color: t.textSec }}>{translateNativeMessage(prog.phase)}</span>
            <span className="font-mono" style={{ color: t.textMuted }}>
              {prog.percent != null ? `${prog.percent}%` : ""}
            </span>
          </div>
          <div className="w-full overflow-hidden" style={{ height: 6, background: t.inputBg, borderRadius: 999 }}>
            <div className={prog.percent == null ? "animate-pulse" : undefined}
              style={{ height: "100%", width: prog.percent != null ? `${prog.percent}%` : "100%",
                background: t.accent, borderRadius: 999, transition: "width 0.2s ease",
                opacity: prog.percent != null ? 1 : 0.45 }} />
          </div>
          {prog.raw && (
            <span className="text-[10px] font-mono truncate" style={{ color: t.textFaint }}>{translateNativeMessage(prog.raw)}</span>
          )}
        </div>
      )}

      {err && !busy && (
        <div className="flex items-start gap-1.5 text-[11px]" style={{ color: hint ? t.amber : t.red }}>
          <AlertTriangle size={13} className="flex-shrink-0 mt-px" />
          <span className="min-w-0 break-words">
            {hint && <span className="block font-semibold">{hint}</span>}
            {!hint && target && err.includes("terminal prompts disabled") &&
              <span className="block font-semibold">{tx("Git 未提供可用凭据，请检查该实例的登录状态。")}</span>}
            {translateNativeMessage(err)}
          </span>
        </div>
      )}
      <DialogPresence>{connecting && target ? <CliConnectDialog provider={connecting} initialUrl={target.origin} fixedInstance
        onClose={() => setConnecting(null)} onConnected={(origin, login) => {
          if (connecting === "GitHub") setCloneAccountId(connectGithubAccount(origin, login));
          else connectGlabInstance(origin);
          setChoice(selected ?? ""); setToken(""); setErr(null);
        }} /> : null}</DialogPresence>
    </Modal>
  );
}

// ─── CreateBranchDialog ─────────────────────────────────────────────────────

// How to treat uncommitted changes when creating (and switching to) a branch.
type DirtyMode = "carry" | "stash" | "discard";
const PREFERRED_BRANCHES = ["master", "main", "test", "pre", "dev"] as const;

function CreateBranchDialog({ branches, defaultBase, dirty, onCancel, onConfirm }: {
  branches: Branch[]; defaultBase: string; dirty: boolean;
  onCancel: () => void; onConfirm: (name: string, base: string, mode: DirtyMode) => void;
}) {
  const t = useTheme();
  const [name, setName] = useState("");
  const [base, setBase] = useState(defaultBase);
  const [mode, setMode] = useState<DirtyMode>("carry");
  const trimmed = name.trim();
  const exists = branches.some((b) => b.name === trimmed);
  const valid = trimmed.length > 0 && !exists && !/\s/.test(trimmed);
  const submit = () => { if (valid) onConfirm(trimmed, base, dirty ? mode : "carry"); };

  const MODES: { key: DirtyMode; Icon: React.ElementType; label: string; desc: string; danger?: boolean }[] = [
    { key: "carry",   Icon: ArrowRight, label: tx("带到新分支"), desc: tx("把未提交更改一起带到新分支（默认）") },
    { key: "stash",   Icon: Layers,     label: tx("储藏改动"),   desc: tx("先储藏（git stash），新分支保持干净，可稍后恢复") },
    { key: "discard", Icon: Trash2,     label: tx("放弃改动"),   desc: tx("丢弃所有未提交更改，不可撤销"), danger: true },
  ];

  return (
    <Modal title={tx("新建分支")} Icon={GitBranchPlus} onClose={onCancel} width={460}
      footer={<ModalFooter onCancel={onCancel} onConfirm={submit}
        confirmLabel={dirty && mode === "stash" ? tx("储藏并创建") : dirty && mode === "discard" ? tx("放弃并创建") : tx("创建并切换")}
        disabled={!valid} danger={dirty && mode === "discard"} />}>
      <Field label={tx("基于分支")}>
        <BranchSelect theme={t} aria-label={tx("基于分支")} value={base}
          options={branches.map(b => b.name)} preferredOptions={PREFERRED_BRANCHES} onChange={setBase} />
      </Field>
      <Field label={tx("分支名称")}>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder="feature/new-thing"
          className="text-xs px-2.5 py-2 outline-none font-mono w-full" style={dlgCtl(t, exists)} />
        {exists && <span className="text-[11px]" style={{ color: t.red }}>{tx("分支")} {trimmed} {tx("已存在")}</span>}
      </Field>

      {dirty && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-[11px]" style={{ color: t.amber }}>
            <AlertTriangle size={12} className="flex-shrink-0" />
            <span>{tx("当前有未提交的更改，选择如何处理：")}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            {MODES.map((m) => {
              const active = mode === m.key;
              const tint = m.danger ? t.red : t.accent;
              return (
                <button key={m.key} {...press(() => setMode(m.key))}
                  className="flex items-start gap-2.5 px-3 py-2 text-left cursor-pointer transition-colors"
                  style={{ borderRadius: R - 2,
                    border: `1px solid ${active ? tint : t.inputBorder}`,
                    background: active ? tint + "14" : "transparent" }}>
                  <m.Icon size={14} className="flex-shrink-0 mt-0.5" style={{ color: active ? tint : t.textMuted }} />
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="text-xs font-medium" style={{ color: active ? (m.danger ? t.red : t.text) : t.textSec }}>{m.label}</span>
                    <span className="text-[10px] leading-snug" style={{ color: t.textFaint }}>{m.desc}</span>
                  </div>
                  {active && <Check size={13} className="flex-shrink-0 mt-0.5" style={{ color: tint }} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}

// ─── RenameBranchDialog ─────────────────────────────────────────────────────
// Rename a local branch — for fixing a wrongly-named branch created by mistake.

function RenameBranchDialog({ branch, branches, onCancel, onConfirm }: {
  branch: Branch; branches: Branch[];
  onCancel: () => void; onConfirm: (newName: string) => void;
}) {
  const t = useTheme();
  const [name, setName] = useState(branch.name);
  const trimmed = name.trim();
  const exists = trimmed !== branch.name && branches.some((b) => b.name === trimmed);
  const valid = trimmed.length > 0 && trimmed !== branch.name && !exists && !/\s/.test(trimmed);
  const submit = () => { if (valid) onConfirm(trimmed); };

  return (
    <Modal title={tf("重命名分支 {0}", branch.name)} Icon={Pencil} onClose={onCancel} width={460}
      footer={<ModalFooter onCancel={onCancel} onConfirm={submit} confirmLabel={tx("重命名")} disabled={!valid} />}>
      <Field label={tx("新分支名称")}>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder="feature/right-name"
          className="text-xs px-2.5 py-2 outline-none font-mono w-full" style={dlgCtl(t, exists)} />
        {exists && <span className="text-[11px]" style={{ color: t.red }}>{tx("分支")} {trimmed} {tx("已存在")}</span>}
      </Field>
    </Modal>
  );
}

// ─── StashDialog ─────────────────────────────────────────────────────────────
// Optional title for a stash; empty falls back to the backend default.

function StashDialog({ busy, onCancel, onConfirm }: {
  busy?: boolean; onCancel: () => void; onConfirm: (message: string) => void;
}) {
  const t = useTheme();
  const [message, setMessage] = useState("");
  const submit = () => onConfirm(message.trim());

  return (
    <Modal title={tx("储藏更改")} Icon={Layers} onClose={onCancel} width={460}
      footer={<ModalFooter onCancel={onCancel} onConfirm={submit} confirmLabel={tx("储藏")} busy={busy} />}>
      <Field label={tx("储藏标题（可选）")}>
        <input autoFocus value={message} onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder={tx("GitKit stash（默认）")}
          className="text-xs px-2.5 py-2 outline-none w-full" style={dlgCtl(t)} />
      </Field>
      <span className="text-[11px]" style={{ color: t.textFaint }}>{tx("不填则使用默认标题。已跟踪与未跟踪的改动都会一起储藏。")}</span>
    </Modal>
  );
}

// ─── TagDialog ───────────────────────────────────────────────────────────────

// Create a tag on the current branch's HEAD and push it to origin — the
// release flow that drives CI. Shows existing tags for reference.
function TagDialog({ path, currentBranch, busy, onCancel, onConfirm }: {
  path: string; currentBranch: string; busy: boolean;
  onCancel: () => void; onConfirm: (name: string, message: string) => void;
}) {
  const t = useTheme();
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let alive = true;
    loadTags(path).then((ts) => { if (alive) setTags(ts); }).catch(() => { if (alive) setTags([]); });
    return () => { alive = false; };
  }, [path]);

  const trimmed = name.trim();
  const exists = (tags ?? []).some((tg) => tg.name === trimmed);
  const valid = trimmed.length > 0 && !exists && !/\s/.test(trimmed) && !busy;
  const submit = () => { if (valid) onConfirm(trimmed, message.trim()); };

  return (
    <Modal title={tx("创建 Tag 并推送")} Icon={TagIcon} onClose={onCancel} width={480}
      footer={<ModalFooter onCancel={onCancel} onConfirm={submit} confirmLabel={tx("创建并推送")} disabled={!valid} busy={busy} />}>
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium" style={{ color: t.textMuted }}>{tx("已有标签")}</span>
        <div className="flex flex-col max-h-40 overflow-y-auto"
          style={{ border: `1px solid ${t.inputBorder}`, borderRadius: R - 2, background: t.inputBg }}>
          {tags === null ? (
            <div role="status" aria-label={tx("加载中…")} aria-busy="true">
              {[84, 66, 74, 58].map((width, index) => <div key={index} className="flex items-center gap-2 px-3 py-2">
                <Skeleton width={11} height={11} color={t.rowHover} />
                <Skeleton width={width} height={11} color={t.rowHover} />
                <Skeleton width={58} height={10} color={t.rowHover} />
                <Skeleton width={52} height={10} color={t.rowHover} className="ml-auto" />
              </div>)}
            </div>
          ) : tags.length === 0 ? (
            <div className="px-3 py-2 text-[11px]" style={{ color: t.textFaint }}>{tx("还没有任何标签")}</div>
          ) : tags.map((tg) => (
            <div key={tg.name} className="flex items-center gap-2 px-3 py-1.5">
              <TagIcon size={11} className="flex-shrink-0" style={{ color: t.accent }} />
              <span className="text-xs font-mono font-medium" style={{ color: t.text }}>{tg.name}</span>
              <span className="text-[11px] font-mono" style={{ color: t.textFaint }}>{tg.target}</span>
              <span className="text-[11px] flex-1 text-right" style={{ color: t.textFaint }}>{tg.date}</span>
            </div>
          ))}
        </div>
      </div>
      <Field label={tf("新标签名（打在 {0} 的最新提交上）", currentBranch || tx("当前分支"))}>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder="v0.2.0"
          className="text-xs px-2.5 py-2 outline-none font-mono w-full" style={dlgCtl(t, exists)} />
        {exists && <span className="text-[11px]" style={{ color: t.red }}>{tx("标签")} {trimmed} {tx("已存在")}</span>}
      </Field>
      <Field label={tx("说明（可选，填了即带注释标签）")}>
        <input value={message} onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder="Release v0.2.0"
          className="text-xs px-2.5 py-2 outline-none w-full" style={dlgCtl(t)} />
      </Field>
    </Modal>
  );
}

function LocalMergeDialog({ path, branch, sources, initialSource, dirty, onCancel, onConfirm, onChanges, onStash }: {
  path: string; branch: string; sources: string[]; initialSource?: string; dirty: boolean;
  onCancel: () => void; onConfirm: (preview: LocalMergePreview) => Promise<void>;
  onChanges: () => void; onStash: () => void;
}) {
  const t = useTheme();
  const [source, setSource] = useState(initialSource && sources.includes(initialSource) ? initialSource : sources[0] ?? "");
  const [preview, setPreview] = useState<LocalMergePreview | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [merging, setMerging] = useState(false);
  const [retry, setRetry] = useState(0);
  const selectRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { selectRef.current?.focus(); }, []);
  useEffect(() => {
    if (!sources.includes(source)) setSource(sources[0] ?? "");
  }, [sources, source]);
  useEffect(() => {
    let cancelled = false;
    setPreview(null); setError("");
    if (!source || dirty) { setChecking(false); return; }
    setChecking(true);
    const timer = window.setTimeout(() => {
      localMergePreview(path, source).then((result) => {
        if (cancelled) return;
        if (result.branch !== branch) setError(tx("当前分支已变化，请关闭并重新发起合并。"));
        else setPreview(result);
      }).catch((e) => { if (!cancelled) setError(String(e)); })
        .finally(() => { if (!cancelled) setChecking(false); });
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [path, branch, source, dirty, retry]);
  const close = () => { if (!merging) onCancel(); };
  const submit = async () => {
    if (!preview || preview.source !== source || preview.branch !== branch || checking || merging || dirty || preview.kind === "up-to-date") return;
    setMerging(true); setError("");
    try { await onConfirm(preview); }
    catch (e) { setPreview(null); setError(String(e)); }
    finally { setMerging(false); }
  };
  const recoveryButtonStyle = {
    color: t.textSec, border: `1px solid ${t.inputBorder}`, borderRadius: R - 2,
    "--gk-shell-hover": t.rowHover,
  } as React.CSSProperties;
  return <Modal title={tx("合并分支")} Icon={GitMerge} width={540} onClose={close}
    footer={<ModalFooter onCancel={close} onConfirm={submit}
      confirmLabel={preview?.conflicts.length ? tx("合并并处理冲突") : tx("确认合并")}
      disabled={!preview || preview.source !== source || preview.branch !== branch || dirty || checking || preview.kind === "up-to-date"} busy={merging} />}>
    <Field label={tx("来源分支")}>
      <BranchSelect theme={t} aria-label={tx("来源分支")} buttonRef={selectRef} value={source}
        options={sources} placeholder={tx("没有可合并的分支")} disabled={merging} onChange={setSource} />
    </Field>
    <div className="flex items-center gap-2 text-xs min-w-0" style={{ color: t.textSec }}>
      <GitBranch size={14} className="flex-shrink-0" />
      <span className="truncate" title={source}>{source || tx("选择来源分支")}</span>
      <ArrowRight size={14} className="flex-shrink-0" />
      <strong className="truncate" title={branch} style={{ color: t.text }}>{branch}</strong>
    </div>
    <p className="text-xs leading-5" style={{ color: t.textSec }}>{tx("代码会合入当前分支。可以快进时直接前进，否则创建合并提交。")}</p>
    {dirty && <div role="alert" className="text-xs leading-5 space-y-2" style={{ color: t.amber }}>
      <p>{tx("当前有未提交改动，请先提交或储藏后再合并。")}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={merging} {...(merging ? {} : press(onChanges))}
          className="gk-shell-button inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium cursor-pointer"
          style={recoveryButtonStyle}>
          <Eye size={14} aria-hidden="true" />{tx("查看改动")}
        </button>
        <button type="button" disabled={merging} {...(merging ? {} : press(onStash))}
          className="gk-shell-button inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium cursor-pointer"
          style={recoveryButtonStyle}>
          <Layers size={14} aria-hidden="true" />{tx("储藏改动…")}
        </button>
      </div>
    </div>}
    {checking && <div role="status" aria-label={tx("正在预览合并…")} aria-busy="true" className="flex flex-col gap-3">
      <Skeleton width="78%" height={12} color={t.rowHover} />
      <Skeleton width="40%" height={11} color={t.rowHover} />
      <div className="rounded-lg px-3 py-2.5 flex flex-col gap-2.5" style={{ background: t.inputBg }}>
        {[76, 58, 68].map((width) => <Skeleton key={width} width={`${width}%`} height={10} color={t.rowHover} />)}
      </div>
    </div>}
    {error && <div role="alert" className="text-xs leading-5 space-y-2" style={{ color: t.red }}>
      <p className="whitespace-pre-wrap break-words">{translateNativeMessage(error)}</p>
      <button type="button" disabled={merging} onClick={() => setRetry((n) => n + 1)} className="font-medium underline underline-offset-2 cursor-pointer">{tx("重新检查")}</button>
    </div>}
    {preview && <div className="text-xs leading-5 space-y-2" aria-live="polite">
      <p style={{ color: preview.conflicts.length ? t.amber : t.green }}>
        {preview.kind === "up-to-date" ? tx("来源分支的提交已包含在当前分支中，无需合并。")
          : preview.conflicts.length ? tf("预计有 {0} 个冲突文件，合并后需要解决并暂存。", preview.conflicts.length)
          : preview.kind === "fast-forward" ? tx("可以快进合并，不会新增合并提交。") : tx("未发现冲突，将创建合并提交。")}
      </p>
      {preview.files.length > 0 && <div style={{ color: t.textSec }}>
        <p className="mb-1 font-medium">{tf("合并将影响 {0} 个文件", preview.files.length)}</p>
        <div className="max-h-40 overflow-auto rounded-lg px-3 py-2" style={{ background: t.inputBg }}>
          {preview.files.map((file) => <div key={file} className="font-mono text-[11px] break-all" style={{ color: preview.conflicts.includes(file) ? t.red : t.textSec }}>{file}</div>)}
        </div>
      </div>}
    </div>}
  </Modal>;
}

type RecoverableOperationKind = "merge" | "cherry-pick";

function OperationContinueDialog({ path, kind, identities, defaultIdentityId, onCancel, onConfirm }: {
  path: string; kind: RecoverableOperationKind; identities: Identity[]; defaultIdentityId: string;
  onCancel: () => void; onConfirm: (operation: RepositoryOperation, message: string, identity: Identity | null) => Promise<void>;
}) {
  const t = useTheme();
  const isCherryPick = kind === "cherry-pick";
  const [operation, setOperation] = useState<RepositoryOperation | null>(null);
  const [message, setMessage] = useState("");
  const draftLoaded = useRef(false);
  const [identityId, setIdentityId] = useState(() => resolveIdentityId(path, identities, defaultIdentityId));
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let cancelled = false;
    setChecking(true); setOperation(null); setError("");
    loadRepoOperation(path).then((result) => {
      if (cancelled) return;
      if (result?.kind !== kind) { setError(tx("当前操作已结束或类型已变化，请关闭后刷新。")); return; }
      setOperation(result);
      if (isCherryPick || !draftLoaded.current) { setMessage(result.message); draftLoaded.current = true; }
      requestAnimationFrame(() => messageRef.current?.focus());
    }).catch((e) => { if (!cancelled) setError(String(e)); })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [path, kind, isCherryPick, retry]);
  const close = () => { if (!busy) onCancel(); };
  const submit = async () => {
    if (!operation?.canContinue || (!isCherryPick && !message.trim()) || busy || checking) return;
    setBusy(true); setError("");
    try { await onConfirm(operation, message.trim(), identities.find((i) => i.id === identityId) ?? null); }
    catch (e) { setOperation(null); setError(String(e)); }
    finally { setBusy(false); }
  };
  return <Modal title={isCherryPick ? tx("继续 Cherry-pick") : tx("继续合并")} Icon={isCherryPick ? GitCommit : GitMerge} width={540} onClose={close}
    footer={<ModalFooter onCancel={close} onConfirm={submit} confirmLabel={isCherryPick ? tx("确认继续 Cherry-pick") : tx("完成合并提交")}
      disabled={!operation?.canContinue || (!isCherryPick && !message.trim()) || checking} busy={busy} />}>
    {checking && <div role="status" aria-label={tx("正在检查 Git 操作状态…")} aria-busy="true" className="flex flex-col gap-3">
      <Skeleton width="82%" height={12} color={t.rowHover} />
      <div className="rounded-lg px-3 py-2.5 flex flex-col gap-2.5" style={{ background: t.inputBg }}>
        {[72, 54, 64].map((width) => <Skeleton key={width} width={`${width}%`} height={10} color={t.rowHover} />)}
      </div>
    </div>}
    {error && <div role="alert" className="text-xs leading-5 space-y-2" style={{ color: t.red }}>
      <p className="whitespace-pre-wrap break-words">{translateNativeMessage(error)}</p>
      <button type="button" disabled={busy} onClick={() => setRetry((n) => n + 1)} className="underline underline-offset-2 cursor-pointer">{tx("重新检查")}</button>
    </div>}
    {operation && <>
      <p className="text-xs leading-5" style={{ color: operation.conflicts.length ? t.amber : t.textSec }}>
        {operation.conflicts.length ? tf("还有 {0} 个冲突文件，请解决并暂存后重新检查。", operation.conflicts.length)
          : operation.continueBlockedReason ? translateNativeMessage(operation.continueBlockedReason)
          : isCherryPick && !operation.stagedFiles.length ? tx("没有可提交的暂存改动，请检查解决结果或中止 Cherry-pick。")
          : isCherryPick && !operation.message.trim() ? tx("原提交说明为空，请在终端明确完成该提交，或中止 Cherry-pick。")
          : isCherryPick ? tf("将在 {0} 继续 Cherry-pick，提交当前暂存区的 {1} 个文件。", operation.branch, operation.stagedFiles.length)
          : tf("将在 {0} 完成合并，提交当前暂存区的 {1} 个文件。", operation.branch, operation.stagedFiles.length)}
      </p>
      {operation.conflicts.length > 0 && <button type="button" disabled={busy || checking} onClick={() => setRetry((n) => n + 1)}
        className="self-start text-xs underline underline-offset-2 cursor-pointer" style={{ color: t.textSec }}>{tx("重新检查")}</button>}
      <div className="max-h-36 overflow-auto rounded-lg px-3 py-2 text-[11px] font-mono" style={{ background: t.inputBg, color: t.textSec }}>
        {(operation.conflicts.length ? operation.conflicts : operation.stagedFiles).map((file) => <div key={file} className="break-all">{file}</div>)}
        {!operation.conflicts.length && !operation.stagedFiles.length && <span className="font-sans">{isCherryPick
          ? tx("当前没有可提交的暂存改动。请检查解决结果，或中止本次 Cherry-pick；GitKit 不会自动跳过提交。")
          : tx("暂存内容与当前 HEAD 相同，仍可完成合并提交。")}</span>}
      </div>
      {operation.unstagedFiles.length > 0 && <p className="text-xs" style={{ color: t.textSec }}>{tf("{0} 个文件的未暂存改动会保留", operation.unstagedFiles.length)}</p>}
    </>}
    <Field label={isCherryPick ? tx("原提交信息") : tx("合并提交信息")}>
      <textarea ref={messageRef} value={message} disabled={busy} readOnly={isCherryPick} rows={4} aria-label={isCherryPick ? tx("原提交信息") : tx("合并提交信息")} onChange={(e) => setMessage(e.target.value)}
        className="text-xs px-2.5 py-2 resize-none outline-none w-full" style={dlgCtl(t)} />
      {isCherryPick && <p className="text-[11px] leading-4" style={{ color: t.textSec }}>{tx("保留原提交作者和说明，所选身份仅用作提交者。后续提交若有冲突，将再次暂停。")}</p>}
    </Field>
    <Field label={tx("提交者")}>
      <select value={identityId} disabled={busy} aria-label={tx("提交者")} onChange={(e) => { setIdentityId(e.target.value); saveProjectIdentity(path, e.target.value); }}
        className="text-xs px-2.5 py-2 outline-none w-full" style={dlgCtl(t)}>
        {identities.map((identity) => <option key={identity.id} value={identity.id}>{identity.name} · {identity.email}</option>)}
        <option value="">{tx("仓库默认身份")}</option>
      </select>
    </Field>
  </Modal>;
}

// ─── CherryPickDialog ────────────────────────────────────────────────────────

function CherryPickDialog({ commit, branches, currentBranch, onCancel, onConfirm }: {
  commit: Commit; branches: Branch[]; currentBranch: string;
  onCancel: () => void; onConfirm: (target: string) => void;
}) {
  const t = useTheme();
  const [target, setTarget] = useState(currentBranch || branches[0]?.name || "");
  return (
    <Modal title={tx("Cherry-pick")} Icon={GitCommit} onClose={onCancel} width={480}
      footer={<ModalFooter onCancel={onCancel} onConfirm={() => onConfirm(target)} confirmLabel={tx("Cherry-pick")} disabled={!target} />}>
      <Field label={tx("要 Cherry-pick 的提交")}>
        <div className="flex items-center gap-2.5 px-3 py-2.5" style={dlgCtl(t)}>
          <span className="font-mono text-[11px] flex-shrink-0" style={{ color: t.textFaint }}>{commit.hash}</span>
          <span className="text-xs truncate" style={{ color: t.text }}>{commit.message}</span>
        </div>
      </Field>
      <Field label={tx("Cherry-pick 到分支")}>
        <BranchSelect theme={t} aria-label={tx("Cherry-pick 到分支")} value={target}
          options={branches.map(b => b.name)} labelFor={name => name === currentBranch ? name + tx("（当前）") : name}
          onChange={setTarget} />
      </Field>
      <span className="text-[11px]" style={{ color: t.textFaint }}>
        {tx("提交会被复制到所选分支;若不是当前分支,会先自动切换过去。")}
      </span>
    </Modal>
  );
}

// ─── CherryPickConflictDialog ────────────────────────────────────────────────
// Shown when the preflight predicts the cherry-pick will conflict. Lists the
// conflicting files and lets the user cancel, or continue and (optionally) hand
// the conflicts to Kaleidoscope.

function CherryPickConflictDialog({ commit, target, files, onCancel, onContinue }: {
  commit: Commit; target: string; files: string[];
  onCancel: () => void; onContinue: (useKaleidoscope: boolean) => void;
}) {
  const t = useTheme();
  const [useKal, setUseKal] = useState(false);
  const [kalReady, setKalReady] = useState(false);
  useEffect(() => {
    let alive = true;
    checkDeps()
      .then((deps) => { if (alive) setKalReady(!!deps.find((d) => d.name === "ksdiff")?.found); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const [beforeTarget, afterTarget] = tf("将 {0} Cherry-pick 到 {1} 会在 {2} 个文件产生冲突：",
    commit.hash, "{target}", files.length).split("{target}");

  return (
    <Modal title={tx("Cherry-pick 存在冲突")} Icon={AlertTriangle} width={480} onClose={onCancel}
      footer={
        <div className="flex flex-col gap-2.5 w-full">
          <div className="flex items-center justify-end gap-2">
            <button {...press(onCancel)}
              className="gk-modal-secondary px-3.5 py-2 text-xs font-medium cursor-pointer"
              style={{ color: t.textMuted, border: `1px solid ${t.inputBorder}` }}>{tx("取消")}</button>
            <button {...press(() => onContinue(useKal && kalReady))}
              className="px-3.5 py-2 text-xs font-semibold cursor-pointer"
              style={{ background: t.accent, color: "#fff" }}>{tx("继续 Cherry-pick")}</button>
          </div>
          <label className="flex items-center gap-2 self-end select-none"
            style={{ cursor: kalReady ? "pointer" : "not-allowed", opacity: kalReady ? 1 : 0.5 }}>
            <input type="checkbox" checked={useKal && kalReady} disabled={!kalReady}
              onChange={(e) => setUseKal(e.target.checked)}
              style={{ accentColor: t.accent, cursor: kalReady ? "pointer" : "not-allowed" }} />
            <span className="text-[11px]" style={{ color: t.textMuted }}>
              {tx("使用 Kaleidoscope 处理冲突")}{kalReady ? "" : tx("（未检测到，见设置→环境依赖）")}
            </span>
          </label>
        </div>
      }>
      <div className="flex items-start gap-2.5 px-3 py-2.5" style={dlgCtl(t)}>
        <span className="font-mono text-[11px] flex-shrink-0 pt-px" style={{ color: t.textFaint }}>{commit.hash}</span>
        <span className="text-xs truncate" style={{ color: t.text }}>{commit.message}</span>
      </div>
      <span className="text-[11px]" style={{ color: t.textMuted }}>
        {beforeTarget}<b style={{ color: t.text }}>{target}</b>{afterTarget}
      </span>
      <div className="flex flex-col gap-1 max-h-44 overflow-auto px-3 py-2"
        style={{ background: t.inputBg, border: `1px solid ${t.inputBorder}`, borderRadius: R - 3 }}>
        {files.map((f) => (
          <span key={f} className="text-[11px] font-mono truncate" style={{ color: t.red }}>{f}</span>
        ))}
      </div>
      <span className="text-[11px]" style={{ color: t.textFaint }}>
        {tx("继续后仓库会进入冲突解决状态。可使用 Kaleidoscope 或编辑器解决并暂存，再通过悬浮操作栏检查内容并继续 Cherry-pick，也可以中止。")}
      </span>
    </Modal>
  );
}

// ─── CreatePRDialog (merge / pull request) ───────────────────────────────────

function CreatePRDialog({ path, branches, currentBranch, initialTarget, chooseSource, remote, connection, commits, initialLookup, term, onCancel, onConfirm, onOpenRequest }: {
  path: string; branches: Branch[]; currentBranch: string; remote: Remote; connection: RequestConnection;
  chooseSource?: boolean;
  /** Preselected target branch (e.g. the lane a branch was dropped on). */
  initialTarget?: string;
  /** The lookup for `currentBranch` when the host already has one; otherwise the dialog reads it. */
  commits: Commit[]; initialLookup?: ReturnType<typeof useBranchRequest>; term: string;
  onCancel: () => void; onOpenRequest: (item: PlatformRequest) => Promise<void>;
  onConfirm: (source: string, target: string, title: string, description: string, publish: boolean) => Promise<boolean>;
}) {
  const t = useTheme();
  const [source, setSource] = useState(currentBranch);
  const otherLookup = useBranchRequest(source === currentBranch && initialLookup ? null : connection, source);
  const lookup = source === currentBranch && initialLookup ? initialLookup : otherLookup;
  const [chosenTarget, setChosenTarget] = useState(initialTarget ?? "");
  const target = chosenTarget || lookup.data?.requests[0]?.target || lookup.data?.defaultBranch || "";
  const targets = [...new Set([lookup.data?.defaultBranch, ...(lookup.data?.requests ?? []).map(item => item.target), ...remote.branches].filter((v): v is string => !!v))];
  const existing = lookup.data?.requests.find(item => item.target === target);
  const branch = branches.find(b => b.name === source);
  const tracking = branch?.remote === `${remote.name}/${source}`;
  const missingTrackingRef = !remote.branches.includes(source);
  const ahead = tracking && !!branch?.ahead;
  const [includeLocal, setIncludeLocal] = useState(false);
  const publish = missingTrackingRef || includeLocal;
  const suggestedTitle = commits.find(commit => commit.fullHash === branch?.head)?.message.split("\n")[0] || source;
  const [editedTitle, setEditedTitle] = useState<string | null>(null);
  const title = editedTitle ?? suggestedTitle;
  const [submitError, setSubmitError] = useState("");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const busyRef = useRef(false);
  const closePhase = useRef<"open" | "closing" | "closed">("open");
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const finishClose = useCallback(() => {
    if (closePhase.current !== "closing") return;
    closePhase.current = "closed";
    onCancelRef.current();
  }, []);
  const beginClose = () => {
    if (closePhase.current !== "open") return;
    closePhase.current = "closing";
    setClosing(true);
  };
  const requestClose = () => { if (!busyRef.current) beginClose(); };
  useEffect(() => {
    if (!closing) return;
    // animationend is the normal exit; also finish if animations are disabled
    // or the WebView drops the event. Reduced motion needs no visual delay.
    const timer = window.setTimeout(finishClose,
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200);
    return () => window.clearTimeout(timer);
  }, [closing, finishClose]);
  const same = source === target;
  const valid = !!lookup.data && !!target && (existing || title.trim().length > 0) && !same && !busy && !closing;
  const confirmLabel = existing ? tf("打开{0}", term) : publish ? tf("推送并创建{0}", term) : tf("创建{0}", term);

  // Live merge-conflict preview between source and target (no working-tree changes).
  const [preview, setPreview] = useState<{ state: "idle" | "checking" | "clean" | "conflict" | "error"; files: string[] }>({ state: "idle", files: [] });
  useEffect(() => {
    if (!lookup.data || existing || !path || same || !source || !target) { setPreview({ state: "idle", files: [] }); return; }
    let cancelled = false;
    setPreview((p) => ({ state: "checking", files: p.files }));
    const id = setTimeout(async () => {
      try {
        const r = await mergePreview(path, `refs/heads/${source}`, `refs/remotes/${remote.name}/${target}`);
        if (!cancelled) setPreview({ state: r.conflict ? "conflict" : "clean", files: r.files });
      } catch {
        if (!cancelled) setPreview({ state: "error", files: [] }); // degrade silently
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(id); };
  }, [path, source, target, same, existing, remote.name, lookup.data]);
  const submit = async () => {
    if (!valid || busyRef.current || closePhase.current !== "open") return;
    busyRef.current = true;
    setBusy(true);
    try {
      setSubmitError("");
      if (existing) { await onOpenRequest(existing); beginClose(); }
      else if (await onConfirm(source, target, title.trim(), desc, publish)) beginClose();
    } catch (error) { setSubmitError(String(error)); lookup.refresh(); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const targetError = lookup.error || (same ? tx("来源与目标分支不能相同") : "");
  const retryTarget = useRef<HTMLButtonElement>(null);
  const restoreRetryFocus = useRef(false);
  useEffect(() => {
    if (!restoreRetryFocus.current || (!lookup.data && !lookup.error)) return;
    restoreRetryFocus.current = false;
    if (document.activeElement === document.body) {
      if (lookup.error) document.getElementById("pr-retry-lookup")?.focus();
      else retryTarget.current?.focus();
    }
  }, [lookup.data, lookup.error]);
  return (
    <Modal title={term} Icon={GitPullRequest} onClose={requestClose} width={580} variant="lanes"
      closing={closing} onExited={finishClose}
      footer={<ModalFooter onCancel={requestClose} onConfirm={submit} confirmLabel={confirmLabel} disabled={!valid} busy={busy} />}>
      <div className="gk-request-route flex flex-col gap-2.5">
        <div className="grid grid-cols-1 gap-x-2.5 gap-y-2 min-[460px]:grid-cols-[minmax(0,1.2fr)_auto_minmax(0,1fr)] min-[460px]:items-end">
          <label className="flex min-w-0 flex-col gap-1.5">
            <span id="pr-source-label" className="text-[11px] font-medium" style={{ color: t.textSec }}>{tx("来源分支")}</span>
            <BranchSelect theme={t} value={source} options={branches.map(b => b.name)} aria-labelledby="pr-source-label"
              autoFocus={chooseSource} disabled={busy} onChange={name => {
                setSource(name); setChosenTarget(""); setEditedTitle(null); setIncludeLocal(false); setSubmitError("");
              }} />
          </label>
          <ArrowRight size={14} aria-hidden="true" className="mb-[11px] hidden min-[460px]:block" style={{ color: t.textMuted }} />
          <label className="flex min-w-0 flex-col gap-1.5">
            <span id="pr-target-label" className="text-[11px] font-medium" style={{ color: t.textSec }}>{tx("目标分支")}</span>
            <BranchSelect theme={t} buttonRef={retryTarget} value={target} options={targets} preferredOptions={PREFERRED_BRANCHES}
              aria-labelledby="pr-target-label" disabled={busy || !lookup.data} aria-invalid={same || undefined}
              aria-describedby={targetError || !lookup.data ? "pr-target-hint" : undefined} invalid={!!targetError}
              onChange={name => { setChosenTarget(name); setSubmitError(""); }} />
          </label>
          {(targetError || !lookup.data) && <div className="min-w-0 text-[11px] leading-relaxed min-[460px]:col-start-3">
            {targetError ? <>
              <p id="pr-target-hint" role="alert" className="flex items-start gap-1.5" style={{ color: t.red }}>
                <AlertCircle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="[overflow-wrap:anywhere]">{targetError}</span>
              </p>
              {lookup.error && <button id="pr-retry-lookup" type="button" className="gk-field-retry" style={{ color: t.textSec }}
                onClick={() => { restoreRetryFocus.current = true; lookup.refresh(); }}>
                <RefreshCw size={12} aria-hidden="true" />{tx("重试")}
              </button>}
            </> : <p id="pr-target-hint" role="status" style={{ color: t.textMuted }}>{tx("正在查询分支请求…")}</p>}
          </div>}
        </div>
        {!same && preview.state === "checking" && (
          <div role="status" aria-busy="true" className="flex items-center gap-1.5 text-[11px]" style={{ color: t.textSec }}>
            <RefreshCw size={12} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" />{tx("正在检测合并冲突…")}
          </div>
        )}
        {!same && preview.state === "clean" && (
          <p role="status" className="flex items-center gap-1.5 text-[11px]" style={{ color: t.textSec }}>
            <Check size={13} aria-hidden="true" className="shrink-0" style={{ color: t.green }} />
            {tx("本地预检通过 · 基于远程跟踪分支")}
          </p>
        )}
        {!same && preview.state === "conflict" && (
          <div className="flex min-w-0 flex-col gap-1.5 text-[11px]">
            <p role="status" className="flex items-center gap-1.5 font-medium" style={{ color: t.red }}>
              <AlertTriangle size={13} aria-hidden="true" className="shrink-0" />
              {tx("检测到合并冲突 ·")} {preview.files.length} {tx("个文件")}
            </p>
            <ul className="grid max-h-32 gap-1 overflow-y-auto pl-5 font-mono leading-relaxed [overflow-wrap:anywhere]" style={{ color: t.textSec }}>
              {preview.files.map(file => <li key={file}>
                {file.split("/").map((part, index) => <Fragment key={index}>{index > 0 && <>/<wbr /></>}{part}</Fragment>)}
              </li>)}
            </ul>
            <p className="pl-5" style={{ color: t.textSec }}>{tf("仍可创建{0}，冲突需在合并时解决。", term)}</p>
          </div>
        )}
      </div>

      {lookup.data && (existing ? <div className="flex flex-col gap-1 px-1">
        <span className="text-[11px]" style={{ color: t.textSec }}>{tx("已有开放请求")}</span>
        <strong className="text-sm break-words" style={{ color: t.text }}>{connection.provider === "gitlab" ? "!" : "#"}{existing.number} · {existing.title}</strong>
      </div> : <>
        <Field label={tx("标题")}><input value={title} disabled={busy} onChange={e => setEditedTitle(e.target.value)}
          placeholder={tf("{0}标题", term)} className="gk-request-field" /></Field>
        <Field label={tx("描述（可选）")}><textarea value={desc} disabled={busy} onChange={e => setDesc(e.target.value)} rows={3}
          placeholder={tx("补充说明…")} className="gk-request-field resize-y" /></Field>
        {missingTrackingRef ? <p className="text-[11px] [overflow-wrap:anywhere]" style={{ color: t.textSec }}>{tf("本地尚未记录远程分支 {0}/{1}。创建时将先推送此分支。", remote.name, source)}</p>
        : (ahead || !tracking) && <label className="flex items-center gap-2 text-[11px]" style={{ color: t.textSec }}>
          <input type="checkbox" disabled={busy} checked={includeLocal} onChange={e => setIncludeLocal(e.target.checked)} />
          {ahead ? tf("同时推送 {0} 个本地提交", branch!.ahead) : tf("创建前推送到 {0}/{1}", remote.name, source)}
        </label>}
      </>)}
      {submitError && <p role="alert" className="text-xs break-words" style={{ color: t.red }}>{submitError}</p>}
    </Modal>
  );
}

// ─── SettingsDialog ─────────────────────────────────────────────────────────

// Second-level pane: manage committer identities.
function settingsPageStyle(t: ThemeColors): React.CSSProperties {
  return {
    "--gks-text": t.text, "--gks-secondary": t.textSec, "--gks-muted": t.textMuted,
    "--gks-faint": t.textFaint, "--gks-accent": t.accent, "--gks-accent-fg": t.accentFg,
    "--gks-accent-bg": t.accentBg, "--gks-border": t.border, "--gks-input-bg": t.inputBg,
    "--gks-disabled-bg": t.disabledBg, "--gks-input-border": t.inputBorder, "--gks-dialog": t.dialogBg, "--gks-row-hover": t.rowHover,
    "--gks-canvas": t.bg, "--gks-nav": t.bgPanel, "--gks-amber": t.amber,
    "--gks-green": t.green, "--gks-green-bg": t.greenBg, "--gks-red": t.red, "--gks-red-bg": t.redBg,
  } as React.CSSProperties;
}

export function SettingsFormDialog({ title, Icon, onClose, width = 520, children }: {
  title: string; Icon: DlgIcon; onClose: () => void; width?: number; children: React.ReactNode;
}) {
  const theme = useTheme();
  return createPortal(
    <Modal title={title} Icon={Icon} onClose={onClose} width={width}>
      <div className="gk-settings-page" style={settingsPageStyle(theme)}>{children}</div>
    </Modal>, document.body);
}

function IdentitySettings({ identities, setIdentities, defaultId, setDefaultId, onOpenProjects }: {
  identities: Identity[]; setIdentities: React.Dispatch<React.SetStateAction<Identity[]>>;
  defaultId: string; setDefaultId: (id: string) => void; onOpenProjects: () => void;
}) {
  const t = useTheme();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [moreId, setMoreId] = useState<string | null>(null);
  const morePresence = useExitPresence(moreId);
  const menuRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const validName = name.trim().length > 0;
  const validEmail = /.+@.+\..+/.test(email.trim());
  const showForm = adding || editingId !== null;

  useEffect(() => { if (showForm) nameRef.current?.focus(); }, [showForm, editingId]);
  useEffect(() => {
    if (!moreId) return;
    menuRef.current?.querySelector<HTMLButtonElement>(".gk-settings-more-menu button")?.focus();
    const closeOutside = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMoreId(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation();
      menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      setMoreId(null);
    };
    document.addEventListener("mousedown", closeOutside, true);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("mousedown", closeOutside, true);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [moreId]);

  const reset = () => {
    setName(""); setEmail(""); setEditingId(null); setAdding(false); setSubmitted(false);
    const trigger = editRef.current ?? addRef.current;
    requestAnimationFrame(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); });
  };
  const submit = () => {
    if (!validName || !validEmail) { setSubmitted(true); return; }
    const n = name.trim(), e = email.trim();
    if (editingId) {
      setIdentities((prev) => prev.map((i) => i.id === editingId ? { ...i, name: n, email: e } : i));
    } else {
      const id = "id-" + Date.now();
      setIdentities((prev) => [...prev, { id, name: n, email: e }]);
      if (identities.length === 0) setDefaultId(id);
    }
    reset();
  };
  const startAdd = () => {
    setEditingId(null); setName(""); setEmail(""); setAdding(true); setSubmitted(false); setMoreId(null);
  };
  const startEdit = (i: Identity) => {
    setAdding(false); setEditingId(i.id); setName(i.name); setEmail(i.email); setSubmitted(false); setMoreId(null);
  };
  const remove = (id: string) => {
    setIdentities((prev) => {
      const next = prev.filter((i) => i.id !== id);
      if (id === defaultId) setDefaultId(next[0]?.id ?? "");
      return next;
    });
    setMoreId(null);
    if (editingId === id) reset();
  };
  const enterToSubmit = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "Enter") { event.preventDefault(); submit(); }
  };

  const form = (
    <form className="flex flex-col gap-5" noValidate onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <div className="gk-settings-fields">
        <label className="gk-settings-field" htmlFor="gk-identity-name">
          <span>{tx("名称")} <span style={{ color: t.textFaint }}>user.name</span></span>
          <input ref={nameRef} id="gk-identity-name" value={name} onChange={(event) => setName(event.target.value)}
            onKeyDown={enterToSubmit} placeholder={tx("如: User")} className="gk-settings-input"
            aria-invalid={submitted && !validName} aria-describedby={submitted && !validName ? "gk-identity-name-error" : undefined} />
          {submitted && !validName && <span id="gk-identity-name-error" className="gk-settings-error">{tx("请输入提交者名称")}</span>}
        </label>
        <label className="gk-settings-field" htmlFor="gk-identity-email">
          <span>{tx("邮箱")} <span style={{ color: t.textFaint }}>user.email</span></span>
          <input id="gk-identity-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)}
            onKeyDown={enterToSubmit} placeholder="name@example.com" className="gk-settings-input"
            aria-invalid={submitted && !validEmail} aria-describedby={submitted && !validEmail ? "gk-identity-email-error" : undefined} />
          {submitted && !validEmail && <span id="gk-identity-email-error" className="gk-settings-error">{tx("请输入有效的邮箱地址")}</span>}
        </label>
      </div>
      <div className="gk-settings-form-footer">
        <button type="button" {...press(reset)} className="gk-settings-quiet">{tx("取消")}</button>
        <button type="button" {...press(submit)} className="gk-settings-primary">{editingId ? tx("保存") : tx("添加")}</button>
      </div>
    </form>
  );

  return (
    <section className="gk-settings-page" aria-label={tx("提交者身份")}>
      <SettingsHeader title={tx("提交者身份")} description={tx("提交时使用所选名称与邮箱，不改动全局 Git 配置。")}
        action={<button ref={addRef} type="button" disabled={showForm} {...press(startAdd)} className="gk-settings-primary">
          <Plus size={14} aria-hidden="true" />{tx("新增身份")}</button>} />
      {showForm && <SettingsFormDialog title={editingId ? tx("编辑身份") : tx("新增身份")} Icon={Users} onClose={reset} width={420}>
        {form}
      </SettingsFormDialog>}
      <div className="gk-settings-list">
        {identities.length === 0 ? (
          <div className="gk-settings-empty">
            <span className="gk-settings-empty-icon"><Users size={16} aria-hidden="true" /></span>
            <h3>{tx("还没有提交者身份")}</h3>
            <p>{tx("添加名称与邮箱，即可在提交时快速选择。首个身份会自动设为默认。")}</p>
          </div>
        ) : (
          identities.map((i) => {
            const isDefault = i.id === defaultId;
            return (
              <div key={i.id} className="gk-settings-identity-row">
                <Avatar author={{ initials: authorInitials(i.name), color: authorColor(i.email) }} size={34} />
                <div className="gk-settings-identity-copy">
                  <span className="gk-settings-identity-name truncate" title={i.name}>
                    {i.name}{isDefault && <span className="gk-settings-default-label">{tx("默认")}</span>}
                  </span>
                  <span className="gk-settings-identity-email" title={i.email}>{i.email}</span>
                </div>
                <div className="gk-settings-row-actions">
                  <button ref={editingId === i.id ? editRef : undefined} type="button" disabled={showForm} {...press(() => startEdit(i))} aria-label={tf("编辑 {0}", i.name)} className="gk-settings-row-action">
                    <Pencil size={13} aria-hidden="true" /><span>{tx("编辑")}</span>
                  </button>
                  <div ref={moreId === i.id ? menuRef : undefined} className="gk-settings-more">
                    <button type="button" disabled={showForm} {...press(() => setMoreId(moreId === i.id ? null : i.id))}
                      aria-label={tf("{0} 的更多操作", i.name)} aria-expanded={moreId === i.id} className="gk-settings-more-summary">
                      <MoreHorizontal size={15} aria-hidden="true" />
                    </button>
                    {morePresence.shown === i.id && <div className="gk-settings-more-menu" data-closing={morePresence.closing || undefined}
                      aria-hidden={morePresence.closing || undefined} ref={el => { if (el) el.inert = morePresence.closing; }}>
                      {!isDefault && <button type="button" onClick={() => { setDefaultId(i.id); menuRef.current?.querySelector("button")?.focus(); setMoreId(null); }}
                        aria-label={tf("将 {0} 设为默认身份", i.name)}><Check size={13} />{tx("设为默认")}</button>}
                      <button type="button" {...press(() => remove(i.id))} className="gk-settings-danger" aria-label={tf("删除 {0}", i.name)}>
                        <Trash2 size={13} aria-hidden="true" />{tx("删除身份")}
                      </button>
                    </div>}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      <div className="gk-settings-note">
        <Info size={13} aria-hidden="true" />
        <p>{tx("仓库可单独记住提交者身份。")} <button type="button" {...press(onOpenProjects)} className="gk-settings-link">
          {tx("查看项目配置")}<ArrowRight size={12} aria-hidden="true" />
        </button></p>
      </div>
    </section>
  );
}

// WKWebView can omit click while an editor relinquishes focus. Handle the
// primary mouse press directly on macOS. Keyboard and accessibility actions
// still produce a native click with detail 0.
function cliButtonPress(action: () => void): React.ButtonHTMLAttributes<HTMLButtonElement> {
  if (!navigator.platform.startsWith("Mac")) return { onClick: action };
  return {
    onMouseDown: event => {
      if (event.button !== 0 || event.ctrlKey) return;
      event.preventDefault();
      action();
    },
    onClick: event => { if (event.detail === 0) action(); },
  };
}

type CliStep = "instance" | "login" | "checking" | "failed" | "select" | "connected";

function CliConnectDialog({ migrating, provider, initialUrl, initialLogin, fixedInstance, onClose, onConnected }: {
  migrating?: { source: string; profile: InstanceProfile; preview: (target: string, profile: InstanceProfile) => void };
  fixedInstance?: boolean;
  provider: "GitHub" | "GitLab"; initialUrl: string; initialLogin?: string; onClose: () => void; onConnected: (origin: string, login: string) => void;
}) {
  const github = provider === "GitHub";
  const cli = github ? "gh" : "glab";
  const [draft, setDraft] = useState(initialUrl);
  const [profile, setProfile] = useState(() => migrating?.profile ?? readProfile(provider, initialUrl));
  const [retryNetwork, setRetryNetwork] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [step, setStep] = useState<CliStep>("instance");
  const [logins, setLogins] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [user, setUser] = useState("");
  const [copied, setCopied] = useState(false);
  const active = useRef(true);
  const checking = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const loginCommand = (github ? ghLoginCommand : glabLoginCommand)(draft.trim());
  const origin = loginCommand ? new URL(draft.trim()).origin : "";
  const index = step === "instance" ? 0 : step === "login" ? 1 : 2;
  const steps = [tx("确认实例"), tx("终端登录"), tx("验证连接")];

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useLayoutEffect(() => { if (step !== "instance") heading.current?.focus(); }, [step]);
  const close = () => { active.current = false; onClose(); };
  const connect = useCallback((login: string) => {
    if (migrating) {
      migrating.preview(origin, { ...profile, lastLogin: login });
      return;
    }
    onConnected(origin, login);
    saveProfile(provider, origin, { ...profile, lastLogin: github ? "" : login });
    setUser(login);
    setStep("connected");
  }, [origin, provider, profile, github, onConnected, migrating]);

  const verify = useCallback(async () => {
    if (!active.current || checking.current || !origin) return;
    checking.current = true;
    setError("");
    setRetryNetwork(false);
    setNeedsLogin(false);
    setStep("checking");
    try {
      const results = await invoke<AccountCheck[]>("check_cli_instance", { provider, instanceUrl: origin });
      if (!active.current) return;
      const accounts = results.flatMap(row => row.state === "ready" && row.login ? [row.login] : []);
      if (!accounts.length) {
        const state = results.find(row => row.state !== "login" && row.state !== "unauthorized")?.state
          ?? results[0]?.state ?? "unknown";
        setError(connectionMessage(state, origin, profile));
        setRetryNetwork(["network", "timeout", "proxy", "service"].includes(state));
        const needsAuth = state === "login" || state === "unauthorized";
        setNeedsLogin(needsAuth);
        setStep(needsAuth && step === "instance" ? "login" : "failed");
        return;
      }
      if (github) {
        setLogins(accounts);
        setUser(initialLogin && accounts.includes(initialLogin) ? initialLogin : accounts[0]);
        setStep("select");
      } else connect(accounts[0]);
    } catch (cause) {
      if (active.current) { setError(String(cause)); setStep("failed"); }
    } finally { checking.current = false; }
  }, [github, origin, initialLogin, connect, provider, profile, step]);

  useEffect(() => {
    if (step !== "login" && !(step === "failed" && retryNetwork)) return;
    const retry = () => { void verify(); };
    window.addEventListener("focus", retry);
    window.addEventListener("online", retry);
    return () => { window.removeEventListener("focus", retry); window.removeEventListener("online", retry); };
  }, [step, verify, retryNetwork]);

  const back = () => {
    setError(""); setCopied(false);
    setStep(needsLogin && step === "failed" ? "login" : "instance");
  };
  const copyCommand = async () => {
    if (!loginCommand) return;
    try { await navigator.clipboard.writeText(loginCommand); setCopied(true); }
    catch { toast.error(tx("无法复制到剪贴板")); }
  };

  const next = () => {
    if (!origin) {
      setError(github ? tx("请输入 GitHub 的 HTTPS 根地址") : tx("请输入 GitLab 的 HTTP 或 HTTPS 根地址，可包含端口。"));
      return;
    }
    if (migrating && (new URL(origin).hostname === new URL(migrating.source).hostname
        || (migrating.source.startsWith("https:") && !origin.startsWith("https:")))) {
      setError(tx("请使用不同的主机，且不要从 HTTPS 降级到 HTTP"));
      return;
    }
    if (github ? readGlabInstances().includes(origin) : loadGithubAccounts().some(a => a.url === origin)) {
      setError(tx("该地址已关联其他平台，请核对实例地址。"));
      return;
    }
    if (!github && readGlabInstances().some(url => url !== origin && new URL(url).hostname === new URL(origin).hostname)) {
      setError(tx("此主机已连接其他协议或端口，请先断开原实例。"));
      return;
    }
    void verify();
  };
  return <SettingsFormDialog title={migrating ? tx("迁移 GitLab 实例") : tf("连接 {0}", provider)} Icon={TerminalSquare} onClose={close} width={480}>
    <ol className="gk-glab-steps" aria-label={tx("连接进度")}>{steps.map((label, n) => {
      const done = n < index || step === "connected";
      return <li key={n} data-state={done ? "done" : n === index ? "current" : undefined}
        aria-current={n === index && step !== "connected" ? "step" : undefined}>
        {done ? <Check size={13} aria-hidden="true" /> : <span aria-hidden="true">{n + 1}</span>}{label}
      </li>;
    })}</ol>
    {step === "instance" ? <form noValidate className="flex flex-col gap-4" onSubmit={event => { event.preventDefault(); next(); }}>
      {migrating && <p className="gk-settings-description break-all">{tf("原实例 {0}。验证新账号后预览仓库变更。", migrating.source)}</p>}
      <label className="gk-settings-field">{migrating ? tx("新实例地址") : tf("{0} 实例地址", provider)}
        <input type="url" required autoFocus readOnly={fixedInstance} value={draft} onChange={event => {
          const next = event.target.value;
          setDraft(next); setError("");
          if ((github ? ghLoginCommand : glabLoginCommand)(next.trim())) {
            const address = new URL(next.trim()).origin;
            if (!migrating && address !== origin) setProfile(readProfile(provider, address));
          }
        }}
          placeholder={github ? "https://github.com" : "https://gitlab.com"} className="gk-settings-input" aria-invalid={!!error}
          aria-describedby={error ? "glab-instance-error" : undefined} />
      </label>
      <InstanceFields value={profile} onChange={setProfile} />
      {error && <p id="glab-instance-error" role="alert" className="gk-settings-error">{error}</p>}
      <div className="gk-settings-form-footer"><button type="button" className="gk-settings-quiet" {...cliButtonPress(close)}>{tx("取消")}</button>
        <button type="button" className="gk-settings-primary" {...cliButtonPress(next)}>{tx("下一步")}</button></div>
    </form> : <>
      <div className="flex min-w-0 flex-col gap-2">
        <h3 ref={heading} tabIndex={-1} className="gk-glab-heading">
          {step === "checking" && <RefreshCw size={15} className="motion-safe:animate-spin" aria-hidden="true" />}
          {step === "login" ? tf("在终端登录 {0}", provider) : step === "checking" ? tf("正在验证 {0} 账号…", cli)
            : step === "select" ? tx("选择要关联的 GitHub 账号")
            : step === "failed" ? (retryNetwork ? tx("暂时无法验证") : tx("连接未成功")) : tf("已通过 {0} 连接 @{1}", cli, user)}
        </h3>
        {step === "login" ? <>
          {error && <p role="status" className="gk-settings-description">{error}</p>}
          {github && <p className="gk-settings-description">{tx("首次使用请先从 cli.github.com 安装 GitHub CLI。")}</p>}
          <p className="gk-settings-description">{github ? tx("运行下面的命令，按提示在浏览器中授权 GitHub CLI。") : tx("打开终端，运行下面的命令，按终端提示完成登录。")}</p>
          <div className="gk-glab-command">
            <code>{loginCommand}</code>
            <button type="button" className="gk-settings-quiet" {...cliButtonPress(() => { void copyCommand(); })}>
              {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              {copied ? tx("已复制") : tx("复制命令")}
            </button>
          </div>
          <p className="gk-settings-description">{tx("登录后回到 GitKit 会自动验证。已经登录过此实例，可以直接验证。")}</p>
        </> : <>
          <p className="gk-settings-description break-all">{origin}</p>
          {step === "select" && <select aria-label={tx("选择 GitHub 账号")} className="gk-settings-input" value={user} onChange={e => setUser(e.target.value)}>
            {logins.map(login => <option key={login} value={login}>@{login}</option>)}
          </select>}
          {step === "failed" && <p role="alert" className="gk-settings-error" style={retryNetwork ? { color: "var(--gks-amber)" } : undefined}>{error}</p>}
        </>}
      </div>
      <div className="gk-settings-form-footer">
        {(step === "login" || step === "failed") && <button type="button" className="gk-settings-quiet" {...cliButtonPress(back)}>
          {tx("上一步")}</button>}
        {step === "select" && <button type="button" className="gk-settings-quiet" {...cliButtonPress(() => setStep("login"))}>{tx("登录其他账号")}</button>}
        {step === "select" ? <button type="button" className="gk-settings-primary" {...cliButtonPress(() => {
          try { connect(user); }
          catch (cause) { setError(String(cause)); setStep("failed"); }
        })}>{tx("关联账号")}</button> : step === "checking" ? <button type="button" className="gk-settings-quiet" {...cliButtonPress(close)}>{tx("取消")}</button>
          : step === "connected" ? <button type="button" className="gk-settings-primary" {...cliButtonPress(close)}>{tx("完成")}</button>
          : <button type="button" className="gk-settings-primary" {...cliButtonPress(() => { void verify(); })}>
            {step === "failed" ? tx("重新验证") : tx("验证连接")}</button>}
      </div>
    </>}
  </SettingsFormDialog>;
}

const MR_NOTIFICATIONS_KEY = "gitkit.gitlab.notifications";
const REVIEW_SOUND_KEY = "gitkit.reviews.sound";
const REVIEW_TONE_KEY = "gitkit.reviews.tone";
const REVIEW_TONES = [
  { id: "tap", label: "轻点" },
  { id: "double", label: "双音" },
  { id: "chime", label: "清铃" },
] as const;
type ReviewTone = (typeof REVIEW_TONES)[number]["id"];

function loadMrNotifications(key = MR_NOTIFICATIONS_KEY): boolean {
  try { return localStorage.getItem(key) !== "off"; }
  catch { return true; }
}

function loadReviewTone(): ReviewTone {
  try {
    const saved = localStorage.getItem(REVIEW_TONE_KEY);
    return REVIEW_TONES.find(tone => tone.id === saved)?.id ?? REVIEW_TONES[0].id;
  } catch {
    return REVIEW_TONES[0].id;
  }
}

function MrNotificationSettings({ enabled, onChange, soundEnabled, onSoundChange, tone, onToneChange }: {
  enabled: boolean; onChange: (enabled: boolean) => void;
  soundEnabled: boolean; onSoundChange: (enabled: boolean) => void;
  tone: ReviewTone; onToneChange: (tone: ReviewTone) => void;
}) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ message: string; error?: boolean } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const audioBusy = testing || previewing || !isTauri();

  const testNotification = async () => {
    setTesting(true);
    setResult(null);
    try {
      await invoke("mr_test_notification", { english: getCurrentLanguage() === "en", sound: soundEnabled ? tone : null });
      setResult({ message: tx("已请求发送。没看到通知时，请检查系统通知设置。") });
    } catch (error) {
      setResult({ message: mrErrorMessage(error), error: true });
    } finally {
      setTesting(false);
    }
  };
  const previewTone = async () => {
    setPreviewing(true);
    setPreviewError(null);
    try {
      await invoke("mr_preview_notification_sound", { sound: tone });
    } catch (error) {
      setPreviewError(mrErrorMessage(error));
    } finally {
      setPreviewing(false);
    }
  };

  return <SettingsGroup title={tx("审阅提醒")}>
    <SettingsRow label={tx("接收提醒")} description={tx("当已关联的 GitHub 账号或 GitLab 账号收到新的审阅请求或指派时提醒。")}>
      <button type="button" className="gk-settings-switch" role="switch" aria-label={tx("审阅提醒")}
        aria-checked={enabled} onClick={() => onChange(!enabled)}><span /></button>
    </SettingsRow>
    <SettingsRow label={tx("提示音")} description={tx("收到新的审阅提醒时播放所选铃声。")}>
      <button type="button" className="gk-settings-switch" role="switch" aria-label={tx("提示音")}
        aria-checked={soundEnabled} onClick={() => onSoundChange(!soundEnabled)}><span /></button>
    </SettingsRow>
    <SettingsRow label={tx("铃声")} description={previewError && <span role="alert">{previewError}</span>}>
      <div className="gk-review-tone">
        <select className="gk-settings-input" aria-label={tx("铃声")} value={tone} onChange={event => {
          const selected = REVIEW_TONES.find(option => option.id === event.currentTarget.value);
          if (selected) {
            setPreviewError(null);
            onToneChange(selected.id);
          }
        }}>
          {REVIEW_TONES.map(option => <option key={option.id} value={option.id}>{tx(option.label)}</option>)}
        </select>
        <button type="button" className="gk-settings-secondary" disabled={audioBusy} onClick={() => void previewTone()}>{tx("试听")}</button>
      </div>
    </SettingsRow>
    <SettingsRow label={tx("系统通知")} description={<>
      <span>{tx("在系统通知设置中开启 GitKit 的桌面横幅。")}</span>
      {result && <span className="block" role={result.error ? "alert" : "status"}>{result.message}</span>}
    </>}>
      <button type="button" className="gk-settings-secondary" disabled={audioBusy} onClick={() => void testNotification()}>
        {tx("发送测试通知")}
      </button>
    </SettingsRow>
  </SettingsGroup>;
}

interface MrNotificationNotice {
  epoch: number;
  noticeId: number;
  expiresAt: number;
  mrId: number;
  count: number;
  title: string;
  description: string;
}

function connectGlabInstance(origin: string) {
  const instances = readGlabInstances();
  saveGlabInstances(instances.includes(origin) ? instances : [...instances, origin]);
}

function connectGithubAccount(url: string, login: string, id?: string) {
  const accounts = readGithubAccounts();
  const existing = accounts.find(a => a.url === url && a.login.toLowerCase() === login.toLowerCase());
  if (existing && id && existing.id !== id) throw new Error(tx("此账号已关联"));
  const accountId = id ?? existing?.id ?? crypto.randomUUID();
  const previous = accounts.find(a => a.id === accountId);
  const label = previous?.label && previous.label !== "@" + previous.login ? previous.label : "@" + login;
  saveGithubAccounts([...accounts.filter(a => a.id !== accountId), { url, login, id: accountId, label }]);
  return accountId;
}

function RepositoryUpdateDialog({ targets, paths, onClose, onChanged }: {
  targets: string[]; paths: string[]; onClose: () => void; onChanged: () => void;
}) {
  const [writing, setWriting] = useState(false);
  return <SettingsFormDialog title={tx("更新仓库地址")} Icon={Cloud} width={620} onClose={() => { if (!writing) onClose(); }}>
    <RepositoryUpdate targets={targets} paths={paths} onBusy={setWriting} onClose={onClose} onChanged={onChanged} />
  </SettingsFormDialog>;
}

function IntegrationSettings({ provider, paths = [] }: { provider: Provider; paths?: string[] }) {
  const [migration, setMigration] = useState<Migration | null>(null);
  const [updateTarget, setUpdateTarget] = useState("");
  const [writing, setWriting] = useState(false);
  const [last, setLast] = useState(() => provider === "GitLab" ? backups()[0] : undefined);
  const [address, setAddress] = useState("");
  const github = provider === "GitHub";
  const [editing, setEditing] = useState<{ url: string; account?: GithubAccount; fixed: boolean; source?: string; profile?: InstanceProfile } | null>(null);
  const [details, setDetails] = useState<{ url: string; value: InstanceProfile } | null>(null);
  const [revision, setRevision] = useState<Record<string, number>>({});
  const accounts = github ? readGithubAccounts() : [];
  const instances = github ? [...new Set(accounts.map(account => account.url))] : readGlabInstances();
  const refresh = (url: string) => setRevision(prev => ({ ...prev, [url]: (prev[url] ?? 0) + 1 }));
  const disconnect = (url: string, account?: GithubAccount) => {
    try {
      if (account) {
        const remaining = accounts.filter(a => a.id !== account.id);
        saveGithubAccounts(remaining);
        for (const [path, chosen] of Object.entries(loadPrefMap(ACCOUNT_PREFS))) {
          if (chosen === account.id) deletePrefMapEntry(ACCOUNT_PREFS, path);
        }
        if (!remaining.some(a => a.url === url)) saveProfile(provider, url, null);
      } else {
        saveGlabInstances(instances.filter(origin => origin !== url));
        saveProfile(provider, url, null);
      }
      refresh(url);
    } catch (cause) { toast.error(String(cause)); }
  };
  const add = () => setEditing({ fixed: false, url: github ? "https://github.com"
    : (!instances.length && loadConn("gitkit.gitlab").url) || "https://gitlab.com" });
  return <section className="gk-settings-page">
    <SettingsHeader title={github ? tx("GitHub 集成") : tx("GitLab 集成")}
      description={github ? tx("按仓库地址匹配实例，同一实例可关联多个 GitHub 账号。") : tx("Git 操作按仓库地址匹配实例。审阅收件箱和通知会同步所有已连接的 GitLab 账号。")}
      action={<button type="button" className="gk-settings-primary" onClick={add}>
        <Plus size={14}/>{github ? tx("添加 GitHub 实例") : tx("添加 GitLab 实例")}
      </button>} />
    {!github && last && <div className="gk-settings-sheet"><SettingsRow label={tx("上次迁移")}
      description={<span className="break-all">{last.source} → {last.target} · {new Date(last.date).toLocaleString()}</span>}>
      <button type="button" className="gk-settings-secondary"
        onClick={() => setMigration({ source: last.source, target: last.target, undo: last })}>{tx("回滚迁移")}</button>
    </SettingsRow></div>}
    {instances.length === 0 && <div className="gk-settings-sheet gk-settings-inset">
      <p className="gk-settings-description">{tf("通过 {0} 连接官方或自建实例，登录凭据由 CLI 管理。", github ? "gh" : "glab")}</p>
    </div>}
    {instances.map(url => <InstanceCard key={url + ":" + (revision[url] ?? 0)} provider={provider} url={url}
      accounts={accounts.filter(a => a.url === url)}
      onConnect={account => setEditing({ url, account, fixed: !account || !!account.login })}
      onMigrate={github ? undefined : () => setEditing({ url: "", fixed: false, source: url, profile: readProfile(provider, url) })}
      onUpdateRemotes={github ? undefined : () => setUpdateTarget(url)}
      onEdit={() => { setAddress(url); setDetails({ url, value: readProfile(provider, url) }); }}
      onDisconnect={account => disconnect(url, account)} />)}
    <DialogPresence>{updateTarget ? <RepositoryUpdateDialog targets={[updateTarget]} paths={paths}
      onClose={() => setUpdateTarget("")} onChanged={() => setLast(backups()[0])} /> : null}</DialogPresence>
    <DialogPresence>{migration ? <SettingsFormDialog title={migration.undo ? tx("回滚迁移") : tx("迁移 GitLab 实例")}
      Icon={Cloud} width={620} onClose={() => { if (!writing) setMigration(null); }}>
      <MigrationPreview migration={migration} paths={paths} onBusy={setWriting} onClose={() => setMigration(null)}
        onChanged={() => { refresh(migration.target); setLast(backups()[0]); }} />
    </SettingsFormDialog> : null}</DialogPresence>
    <DialogPresence>{editing ? <CliConnectDialog provider={provider} initialUrl={editing.url}
      migrating={editing.source && editing.profile ? { source: editing.source, profile: editing.profile,
        preview: (target, profile) => { setEditing(null); setMigration({ source: editing.source!, target, profile }); }
      } : undefined}
      initialLogin={editing.account?.login} fixedInstance={editing.fixed} onClose={() => setEditing(null)}
      onConnected={(url, login) => {
        if (github) connectGithubAccount(url, login, editing.account?.id);
        else connectGlabInstance(url);
        refresh(url);
      }} /> : null}</DialogPresence>
    <DialogPresence>{details ? <SettingsFormDialog title={tx("编辑实例")} Icon={Pencil} width={460} onClose={() => setDetails(null)}>
      <form className="flex flex-col gap-4" onSubmit={event => {
        event.preventDefault();
        try {
          if (!github && address.trim() !== details.url) {
            setEditing({ url: address.trim(), fixed: false, source: details.url, profile: details.value });
            setDetails(null);
            return;
          }
          const lastLogin = readProfile(provider, details.url).lastLogin;
          saveProfile(provider, details.url, { ...details.value, lastLogin });
          setDetails(null);
        } catch (cause) { toast.error(String(cause)); }
      }}>
        {github ? <p className="gk-settings-description break-all">{details.url}</p> :
          <label className="gk-settings-field">{tx("GitLab 实例地址")}
            <input className="gk-settings-input" type="url" required value={address} onChange={e => setAddress(e.target.value)} />
            {address.trim() !== details.url && <span className="gk-settings-description">{tx("更换地址将先验证新实例并扫描关联仓库。")}</span>}
          </label>}
        <InstanceFields value={details.value} onChange={value => setDetails({ ...details, value })} />
        <div className="gk-settings-form-footer">
          <button className="gk-settings-quiet" type="button" onClick={() => setDetails(null)}>{tx("取消")}</button>
          <button className="gk-settings-primary" type="submit">{!github && address.trim() !== details.url ? tx("迁移实例") : tx("保存")}</button>
        </div>
      </form>
    </SettingsFormDialog> : null}</DialogPresence>
  </section>;
}

// Second-level pane: theme palette and mode.
function BackgroundAppearance() {
  const saved = useBackgroundSettings();
  const styleFill = useChoiceHighlight();
  const speedFill = useChoiceHighlight();
  const [draft, setDraft] = useState<Partial<typeof saved>>({});
  const bg = { ...saved, ...draft };
  const changed = (Object.keys(draft) as (keyof typeof saved)[]).some(key => draft[key] !== saved[key]);
  const preview = (patch: Partial<typeof saved>) => setDraft(previous => ({ ...previous, ...patch }));
  const t = useTheme();
  const styles = [["plain", tx("纯色")], ["dots", tx("像素点阵")], ["waves", tx("像素波纹")], ["bars", tx("窄条光斑")], ["droplets", tx("光雨")]] as const;
  const pattern = bg.style;
  return <section className="gk-settings-group">
    <div className="gk-background-heading">
      <h3>{tx("工作区背景")}</h3>
      <button type="button" className="gk-settings-primary" disabled={!changed}
        onClick={() => { updateBackground(draft); setDraft({}); }}>{tx("应用")}</button>
    </div>
    <div className="gk-settings-sheet">
      <SettingsRow label={tx("背景样式")}>
        <div className="gk-settings-segment" role="group" aria-label={tx("背景样式")}>
          {styles.map(([style, label]) => <button key={style} type="button" aria-pressed={pattern === style}
            onClick={() => preview({ style })}>{pattern === style && styleFill}{label}</button>)}
        </div>
      </SettingsRow>
      <div className="gk-background-preview" data-theme={t.isDark ? "dark" : "light"} style={lanesTokens(t)} aria-hidden="true">
        <WorkspaceBackground preview={bg} />
        <div className="gk-background-lanes">{["feature/workspace", "main"].map(branch =>
          <div key={branch} className="lk-branch-glass" style={{ "--lk-branch": branchColor(branch) } as React.CSSProperties}>
            <span className="lk-bloom" /><strong>{branch}</strong><i /><i />
          </div>)}</div>
        <div className="gk-background-dock"><span>GitKit</span><span>main</span><b>{tx("新建分支")}</b></div>
      </div>
      {pattern !== "plain" && <>
        <SettingsRow label={tx("纹理强度")}>
          <label className="gk-background-range">
            <input aria-label={tx("纹理强度")} type="range" min={pattern === "bars" ? 15 : 20} max={pattern === "bars" ? 100 : 180} step={5} value={bg[pattern]}
              onChange={e => preview({ [pattern]: e.currentTarget.valueAsNumber })} />
            <output>{bg[pattern]}%</output>
          </label>
        </SettingsRow>
        {pattern === "bars" && <>
          <SettingsRow label={tx("条宽")}>
            <label className="gk-background-range"><input type="range" aria-label={tx("条宽")} min={10} max={26}
              value={bg.barWidth} onChange={e => preview({ barWidth: e.currentTarget.valueAsNumber })} />
              <output>{bg.barWidth} px</output></label>
          </SettingsRow>
          <SettingsRow label={tx("流动速度")}>
            <div className="gk-settings-segment" role="group" aria-label={tx("流动速度")}>
              {([1, 2] as const).map(speed => <button type="button" key={speed} aria-pressed={bg.barSpeed === speed}
                onClick={() => preview({ barSpeed: speed })}>{bg.barSpeed === speed && speedFill}{speed}×</button>)}
            </div>
          </SettingsRow>
        </>}
        <SettingsRow label={tx("背景动态")}>
          <button type="button" className="gk-settings-switch" role="switch" aria-label={tx("背景动态")}
            aria-checked={bg.animated} onClick={() => preview({ animated: !bg.animated })}><span /></button>
        </SettingsRow>
      </>}
    </div>
  </section>;
}

function AppearanceSettings({ paletteId, setPaletteId, themeMode, setThemeMode }: {
  paletteId: PaletteId; setPaletteId: (id: PaletteId) => void;
  themeMode: ThemeMode; setThemeMode: (m: ThemeMode) => void;
}) {
  // Preview each family in the variant that the current mode resolves to, so the
  // swatches match what selecting it would actually render.
  const previewDark = themeMode === "system"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : themeMode === "dark";
  const MODES: ThemeMode[] = ["light", "dark", "system"];
  const modeFill = useChoiceHighlight();

  return <section className="gk-settings-page">
    <SettingsHeader title={tx("外观")} />
    <div className="gk-settings-sheet">
      <SettingsRow label={tx("明暗模式")}>
        <div className="gk-settings-segment" role="group" aria-label={tx("明暗模式")}>
          {MODES.map(mode => {
            const { Icon, label } = THEME_META[mode];
            return <button key={mode} type="button" aria-pressed={themeMode === mode} onClick={() => setThemeMode(mode)}>
              {themeMode === mode && modeFill}<Icon size={14} aria-hidden="true" />{tx(label)}
            </button>;
          })}
        </div>
      </SettingsRow>
    </div>
    <section className="gk-settings-group">
      <h3>{tx("主题配色")}</h3>
      <div className="gk-settings-palettes">
        {PALETTE_ORDER.map(id => {
          const palette = PALETTES[id];
          const preview = previewDark ? palette.dark : palette.light;
          return <button key={id} type="button" className="gk-palette-choice" aria-pressed={id === paletteId}
            onClick={() => setPaletteId(id)}>
            <span className="gk-palette-window" aria-hidden="true" style={{ background: preview.bg, borderColor: preview.border }}>
              <span className="gk-palette-sidebar" style={{ background: preview.bgPanel, borderColor: preview.border }}>
                <i style={{ background: preview.accentBg }} /><i style={{ background: preview.border }} />
              </span>
              <span className="gk-palette-history">
                {[preview.accent, preview.accent2, preview.accent3].map((color, i) =>
                  <i key={i} style={{ color, background: preview.border }} />)}
              </span>
            </span>
            <span className="gk-palette-caption">{tx(palette.label)}{id === paletteId && <Check size={14} />}</span>
          </button>;
        })}
      </div>
    </section>
    <BackgroundAppearance />
  </section>;
}

function LanguageSettings({ language, onChange }: { language: Language; onChange: (language: Language) => void }) {
  const options: { id: Language; label: string }[] = [
    { id: "zh-CN", label: "简体中文" }, { id: "en", label: "English" },
  ];
  return <section className="gk-settings-page">
    <SettingsHeader title={tx("语言")} />
    <SettingsGroup title={tx("界面语言")}>
      {options.map(option => <label key={option.id} className="gk-settings-language-option" lang={option.id}>
        <input className="sr-only" type="radio" name="gitkit-language" checked={language === option.id}
          onChange={() => onChange(option.id)} />
        {option.label}{language === option.id && <Check size={16} aria-hidden="true" />}
      </label>)}
    </SettingsGroup>
  </section>;
}

// Second-level pane: the scheduled daily check for new upstream commits across
// every open project. Native code owns the scheduler; this pane edits settings
// or requests an immediate run.
function DailyCheckSettings({ cfg, setCfg, onRunNow, busy, progress, projectCount }: {
  cfg: DailyCheck; setCfg: (c: DailyCheck) => void;
  onRunNow: () => void; busy: boolean; progress: CheckProgress | null; projectCount: number;
}) {
  const progressLabel = busy && progress
    ? (progress.paused ? tx("休眠已中断检查，恢复后自动补查") : tf("已检查 {0}/{1} · 正在检查 {2}", progress.current, progress.total, progress.project))
    : null;
  const lastRun = projectCount === 0 ? tx("还没有打开任何项目")
    : cfg.lastRun ? tf("上次检查：{0} · 共 {1} 个项目", formatFullDate(new Date(cfg.lastRun).toISOString()), projectCount)
    : tf("将检查顶部已打开的 {0} 个项目", projectCount);
  return <section className="gk-settings-page">
    <SettingsHeader title={tx("定时检查")} description={tx("按设定时间在后台检查已打开项目。发现更新或检查失败时，前台显示汇总，后台通过 Dock 图标或任务栏提醒。")} />
    <SettingsGroup title={tx("检查计划")}>
      <SettingsRow label={tx("自动检查")} description={tx("到达设定时间后在后台检查全部项目")}>
        <button type="button" className="gk-settings-switch" role="switch" aria-label={tx("自动检查更新")}
          aria-checked={cfg.enabled} onClick={() => setCfg({ ...cfg, enabled: !cfg.enabled })}><span /></button>
      </SettingsRow>
      <SettingsRow label={tx("每天检查时间")} description={nextCheckLabel(cfg, new Date(), getLanguage()) ?? tx("开启后按设定时间执行")}>
        <input aria-label={tx("每天检查时间")} type="time" className="gk-settings-input" value={cfg.time}
          disabled={!cfg.enabled || busy} onChange={e => setCfg({ ...cfg, time: e.target.value || DAILY_CHECK_DEFAULT.time })} />
      </SettingsRow>
      <SettingsRow label={tx("跳过周末")} description={tx("周六、周日不自动检查，仍可手动检查")}>
        <button type="button" role="switch" className="gk-settings-switch" aria-label={tx("跳过周末")} aria-checked={cfg.skipWeekends}
          disabled={!cfg.enabled || busy} onClick={() => setCfg({ ...cfg, skipWeekends: !cfg.skipWeekends })}><span /></button>
      </SettingsRow>
    </SettingsGroup>
    <p className="gk-settings-description">{tx("电脑休眠期间暂停检查，不会唤醒电脑；当天恢复或重新启动软件后补查未完成的任务。当天已完成则不重复检查。")}</p>
    <SettingsGroup title={tx("手动检查")}>
      <SettingsRow label={tx("已打开的项目")} description={<span aria-live="polite">{progressLabel ?? lastRun}</span>}>
        <button type="button" onClick={onRunNow} disabled={busy || projectCount === 0} className="gk-settings-secondary">
          <RefreshCw size={13} className={busy ? "animate-spin" : undefined} />{busy ? tx("检查中") : tx("立即检查")}
        </button>
      </SettingsRow>
    </SettingsGroup>
    <p className="gk-settings-description">{tx("检查阶段只更新远程跟踪分支。统一拉取仅执行安全快进，分叉分支和有未提交更改的当前分支会保留原状。")}</p>
  </section>;
}

// Second-level pane: current version + in-app update check (download / verify /
// install / relaunch), split out from appearance into its own section.
function UpdateSettings() {
  const t = useTheme();
  const [version, setVersion] = useState<string>("");
  const [versionReading, setVersionReading] = useState(true);
  const statusShellRef = useRef<HTMLDivElement>(null);
  const statusContentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    getAppVersion().then((value) => { if (alive) setVersion(value); }).catch(() => {})
      .finally(() => { if (alive) setVersionReading(false); });
    return () => { alive = false; };
  }, []);

  type UpState =
    | { kind: "idle" | "checking" | "uptodate" }
    | { kind: "avail"; version: string; notes?: string; install: (p?: (n: number) => void) => Promise<void> }
    | { kind: "downloading"; version: string; pct: number }
    | { kind: "err"; stage: "check" | "install"; msg: string };
  const [up, setUp] = useState<UpState>({ kind: "idle" });
  const busy = up.kind === "checking" || up.kind === "downloading";
  const downloadPct = up.kind === "downloading"
    ? Math.max(0, Math.min(100, Math.round(up.pct * 100)))
    : null;
  const statusLayoutKey = up.kind === "avail"
    ? `${up.kind}:${up.version}:${up.notes ?? ""}`
    : up.kind === "downloading" ? `${up.kind}:${downloadPct === 100}` : up.kind;

  useLayoutEffect(() => {
    const shell = statusShellRef.current;
    const content = statusContentRef.current;
    if (!shell || !content) return;
    const currentHeight = shell.getBoundingClientRect().height;
    const nextHeight = up.kind === "idle" ? 0 : content.scrollHeight;
    shell.style.height = `${currentHeight}px`;
    const frame = requestAnimationFrame(() => { shell.style.height = `${nextHeight}px`; });
    return () => cancelAnimationFrame(frame);
  }, [statusLayoutKey]);

  const check = async () => {
    setUp({ kind: "checking" });
    try {
      const u = await checkForUpdate();
      if (!u) { setUp({ kind: "uptodate" }); return; }
      setUp({ kind: "avail", version: u.version, notes: u.notes, install: u.install });
    } catch (e) {
      setUp({ kind: "err", stage: "check", msg: String(e) });
    }
  };
  const install = async () => {
    if (up.kind !== "avail") return;
    const doInstall = up.install;
    const nextVersion = up.version;
    setUp({ kind: "downloading", version: nextVersion, pct: 0 });
    try {
      await doInstall((p) => setUp({ kind: "downloading", version: nextVersion, pct: p }));
    } catch (e) {
      setUp({ kind: "err", stage: "install", msg: String(e) });
    }
  };

  return (
    <div className="gk-settings-page">
      <SettingsHeader title={tx("软件更新")} description={tx("从发布服务器检查新版本。更新包经签名校验后下载、安装并重启。")} />
      <section className="gk-settings-sheet gk-update-card" aria-label={tx("GitKit 软件更新")}>
        <div className="flex items-center gap-3.5 px-4 py-4">
          <div className="flex items-center justify-center flex-shrink-0"
            style={{ width: 44, height: 44, borderRadius: R, background: t.accentBg }}>
            <GitBranch size={20} aria-hidden="true" style={{ color: t.accent }} />
          </div>
          <div className="flex flex-col min-w-0 flex-1 gap-0.5">
            <span className="gk-heading text-sm font-semibold" style={{ color: t.text }}>GitKit</span>
            <span className="text-xs" style={{ color: t.textMuted }}>
              {versionReading ? <span role="status" aria-label={tx("正在读取当前版本…")} aria-busy="true"><Skeleton width={92} height={12} color={t.rowHover} /></span>
                : version ? <>{tx("已安装")} <span className="font-mono tabular-nums">v{version}</span></> : tx("无法确认")}
            </span>
          </div>
          <button {...(busy ? {} : press(check))} disabled={busy} aria-busy={up.kind === "checking" || undefined}
            data-running={up.kind === "checking" || undefined}
            className="gk-update-check gk-settings-secondary">
            <RefreshCw size={12} aria-hidden="true" className="gk-update-check-icon" />
            {up.kind === "checking" ? tx("检查中…") : up.kind === "idle" ? tx("检查更新") : tx("重新检查")}
          </button>
        </div>

        <div ref={statusShellRef} className="gk-update-state-shell" aria-live="polite"
          aria-hidden={up.kind === "idle"}
          data-open={up.kind !== "idle" || undefined}
          style={{ boxShadow: up.kind === "idle" ? "none" : `inset 0 1px ${t.border}`,
            background: t.dialogBg }}>
          <div ref={statusContentRef} className={up.kind === "idle" ? "" : "px-4 py-3.5"}>
            {up.kind !== "idle" && <div key={up.kind} className="gk-update-state">
            {up.kind === "checking" && (
              <div role="status" aria-label={tx("正在检查新版本")} aria-busy="true" className="flex items-center gap-2.5">
                <Skeleton circle width={28} height={28} color={t.rowHover} />
                <div className="flex flex-col gap-2 min-w-0 flex-1">
                  <Skeleton width={138} height={12} color={t.rowHover} />
                  <Skeleton width="62%" height={11} color={t.rowHover} />
                </div>
              </div>
            )}

            {up.kind === "uptodate" && (
              <div className="flex items-center gap-2.5">
                <span className="flex items-center justify-center w-7 h-7 rounded-full flex-shrink-0"
                  style={{ background: t.green + "22", color: t.green }}>
                  <Check size={14} aria-hidden="true" />
                </span>
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold" style={{ color: t.text }}>{tx("已是最新版本")}</span>
                  <span className="text-[11px]" style={{ color: t.textMuted }}>{tx("当前无需更新，可以继续使用。")}</span>
                </div>
              </div>
            )}

            {up.kind === "avail" && (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex items-center justify-center w-8 h-8 flex-shrink-0"
                    style={{ borderRadius: R - 3, background: t.accent + "1F", color: t.accent }}>
                    <DownloadCloud size={16} aria-hidden="true" />
                  </span>
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <span className="text-xs font-semibold" style={{ color: t.text }}>{tx("发现新版本 v")}{up.version}</span>
                    <span className="text-[11px]" style={{ color: t.textMuted }}>
                      {version ? `v${version} → v${up.version}` : tf("准备更新到 v{0}", up.version)}
                    </span>
                  </div>
                  <button {...press(install)}
                    className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium cursor-pointer flex-shrink-0"
                    style={{ background: t.accent, color: "#fff", borderRadius: R - 3 }}>
                    <Download size={12} aria-hidden="true" /> {tx("下载并安装")}
                  </button>
                </div>
                {up.notes && (
                  <div className="pt-3" style={{ borderTop: `1px solid ${t.border}` }}>
                    <div className="text-[10px] font-semibold mb-1.5" style={{ color: t.textSec }}>{tx("更新内容")}</div>
                    <div className="text-[11px] leading-relaxed whitespace-pre-wrap overflow-auto"
                      style={{ color: t.textMuted, maxHeight: 144 }}>
                      {up.notes}
                    </div>
                  </div>
                )}
              </div>
            )}

            {up.kind === "downloading" && downloadPct != null && (
              <div className="flex flex-col gap-3" role="progressbar" aria-label={tf("正在下载 GitKit v{0}", up.version)}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={downloadPct}>
                <div className="flex items-start gap-2.5">
                  <DownloadCloud size={15} aria-hidden="true" className="flex-shrink-0 mt-0.5" style={{ color: t.accent }} />
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <span className="text-xs font-semibold" style={{ color: t.text }}>
                      {downloadPct >= 100 ? tf("正在验证并安装 v{0}", up.version) : tf("正在下载 v{0}", up.version)}
                    </span>
                    <span className="text-[11px]" style={{ color: t.textMuted }}>
                      {downloadPct >= 100 ? tx("更新包已下载，正在完成安装。") : tx("安装完成后 GitKit 将自动重启。")}
                    </span>
                  </div>
                  <span className="text-xs font-mono font-semibold tabular-nums flex-shrink-0" style={{ color: t.accentFg }}>
                    {downloadPct}%
                  </span>
                </div>
                <div className="gk-update-progress"
                  style={{ "--gk-update-accent": t.accent, "--gk-update-track": t.inputBorder } as React.CSSProperties}>
                  <span style={{ clipPath: `inset(0 ${100 - downloadPct}% 0 0 round 999px)` }} />
                </div>
              </div>
            )}

            {up.kind === "err" && (
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="flex items-center justify-center w-7 h-7 rounded-full flex-shrink-0"
                  style={{ background: t.red + "22", color: t.red }}>
                  <AlertTriangle size={14} aria-hidden="true" />
                </span>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-xs font-semibold" style={{ color: t.text }}>
                    {up.stage === "install" ? tx("更新未完成") : tx("检查更新失败")}
                  </span>
                  <span className="text-[11px] leading-relaxed break-words" style={{ color: t.red }}>{translateNativeMessage(up.msg)}</span>
                  <span className="text-[11px]" style={{ color: t.textMuted }}>{tx("请检查网络后重新尝试。")}</span>
                </div>
              </div>
            )}
            </div>}
          </div>
        </div>
      </section>
    </div>
  );
}

function DependencySettings() {
  const t = useTheme();
  const [deps, setDeps] = useState<DepInfo[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const run = async () => {
    setChecking(true); setError("");
    try { setDeps(await checkDeps()); }
    catch (e) { const message = tf("检测失败：{0}", e); setError(message); toast.error(message); }
    finally { setChecking(false); }
  };
  useEffect(() => { run(); }, []);

  const meta: Record<string, { label: string; summary: string; hint: string }> = {
    git: { label: "Git", summary: tx("仓库操作所需的核心工具"), hint: tx("核心依赖。macOS 装 Xcode Command Line Tools 或 Homebrew 即可获得。") },
    "git-lfs": { label: "Git LFS", summary: tx("用于管理仓库中的大文件"), hint: tx("许多仓库用它管理大文件。未安装时 checkout/push 的 LFS 钩子会报错。安装：brew install git-lfs && git lfs install") },
    gh: { label: "GitHub CLI (gh)", summary: tx("用于关联 GitHub 账号"), hint: tx("从 cli.github.com 安装 GitHub CLI，或使用 Homebrew 运行 brew install gh。安装后点击「重新检测」。") },
    glab: { label: "GitLab CLI (glab)", summary: tx("用于关联 GitLab 账号"), hint: tx("按 GitLab CLI 官方安装说明安装 glab，或使用 Homebrew 运行 brew install glab。安装后点击「重新检测」。") },
    ksdiff: { label: "Kaleidoscope", summary: tx("可选，用于图形化解决合并冲突"), hint: tx("可选。Cherry-pick/合并冲突时用它图形化解决。安装 Kaleidoscope.app 后，在其菜单执行「Integrations → Install ksdiff」即可。") },
  };
  const names = deps ? deps.map((d) => d.name) : Object.keys(meta);
  const initialLoading = deps === null && !error;

  const renderDependency = (name: string) => {
    const d = deps?.find((item) => item.name === name);
    const m = meta[name] ?? { label: name, summary: "", hint: "" };
    const state = !d ? "unknown" : d.found ? "found" : name === "git" ? "missing" : name === "git-lfs" ? "warning" : "optional";
    return (
      <div key={name} className="gk-settings-dependency-row">
        <TerminalSquare size={15} aria-hidden="true" />
        <div className="gk-settings-dependency-copy">
          <span className="gk-settings-dependency-name">{m.label}</span>
          {m.summary && <p className="gk-settings-dependency-summary">{m.summary}</p>}
          {initialLoading ? <>
            <Skeleton width={112} height={10} color={t.rowHover} className="my-1" />
            <Skeleton width="72%" height={10} color={t.rowHover} />
          </> : <>
            {d?.found && d.version && <span className="gk-settings-dependency-detail">{d.version}</span>}
            {d?.found && d.path && <span className="gk-settings-dependency-path">{d.path}</span>}
          </>}
          {d && !d.found && m.hint && <details className="gk-settings-help" open={name === "git" || undefined}>
            <summary>{tx("安装说明")}</summary><p className="gk-settings-dependency-hint">{m.hint}</p>
          </details>}
        </div>
        {initialLoading ? <Skeleton width={45} height={20} color={t.rowHover} /> : <span className="gk-settings-status-badge" data-state={state}>
          {d ? d.found ? tx("已安装") : tx("未找到") : tx("未检测")}
        </span>}
      </div>
    );
  };
  return (
    <section className="gk-settings-page" aria-label={tx("环境依赖")} aria-busy={checking || initialLoading}>
      <SettingsHeader title={tx("环境依赖")} description={tx("检测 GitKit 调用的命令行工具是否可用。")}
        action={<button type="button" {...press(run)} disabled={checking} className="gk-settings-secondary">
          <RefreshCw size={13} aria-hidden="true" className={checking ? "animate-spin" : undefined} />{checking ? tx("检测中…") : tx("重新检测")}</button>} />
      <SettingsGroup title={tx("仓库工具")}>{names.filter(name => name === "git" || name === "git-lfs").map(renderDependency)}</SettingsGroup>
      <SettingsGroup title={tx("可选工具")}>{names.filter(name => name !== "git" && name !== "git-lfs").map(renderDependency)}</SettingsGroup>
      {error && <div className="gk-settings-error-box" role="alert"><Info size={14} aria-hidden="true" /><span>{error}</span></div>}
      <div className="gk-settings-note"><Info size={13} aria-hidden="true" /><p>{tx("检测范围为应用可见的 PATH。")}</p></div>
    </section>
  );
}

// Per-project remembered choices (GitHub account for remote auth, committer
// identity), collected from every pref map into one row per repo path so they
// can be reviewed and cleared. Entries survive removing the project from the
// sidebar, so this is the only place stale ones can be pruned.
function ProjectPrefsSettings({ identities }: { identities: Identity[] }) {
  const t = useTheme();
  const accounts = readGithubAccounts();
  const projects = loadProjects();

  const collect = () => {
    const accMap = loadPrefMap(ACCOUNT_PREFS);
    const idMap = loadPrefMap(IDENTITY_PREFS);
    const paths = Array.from(new Set([...Object.keys(accMap), ...Object.keys(idMap)])).filter(Boolean);
    return paths.map((path) => ({ path, accountId: accMap[path] ?? "", identityId: idMap[path] }))
      .sort((a, b) => a.path.localeCompare(b.path));
  };
  const [rows, setRows] = useState(collect);

  const clear = (path: string) => {
    deletePrefMapEntry(ACCOUNT_PREFS, path);
    deletePrefMapEntry(IDENTITY_PREFS, path);
    setRows(collect);
  };
  const clearAll = () => {
    for (const r of rows) { deletePrefMapEntry(ACCOUNT_PREFS, r.path); deletePrefMapEntry(IDENTITY_PREFS, r.path); }
    setRows(collect);
  };

  const nameOf = (path: string) =>
    projects.find((p) => p.path === path)?.name || path.split(/[/\\]/).filter(Boolean).pop() || path;
  const accountLabel = (id: string) => {
    if (!id) return null;
    const a = accounts.find((x) => x.id === id);
    if (!a) return tx("账号已删除");
    return a.label || (a.url ? hostOf(a.url) : "github.com");
  };
  const identityLabel = (id: string | undefined) => {
    if (id === undefined) return null;
    if (id === "") return tx("仓库 / 全局 Git 配置");
    const i = identities.find((x) => x.id === id);
    return i ? `${i.name} <${i.email}>` : tx("身份已删除");
  };
  const chip = (label: string, value: string, stale: boolean, content: React.ReactNode = value) => (
    <span className="gk-settings-project-chip" title={value}>
      <span className="gk-settings-project-chip-label">{label}</span>
      <span className="gk-settings-project-chip-value" style={{ color: stale ? t.amber : t.textSec }}>{content}</span>
    </span>
  );

  return (
    <section className="gk-settings-page" aria-label={tx("项目配置")}>
      <SettingsHeader title={tx("项目配置")} description={tx("查看各项目记住的账号与身份。清除后，恢复为每次询问或使用默认身份。")} />
      <div className="gk-settings-list">
        {rows.length === 0 && <div className="gk-settings-empty">
          <span className="gk-settings-empty-icon"><FolderGit2 size={16} aria-hidden="true" /></span>
          <h3>{tx("还没有保存的项目配置")}</h3>
          <p>{tx("在账号选择弹窗中勾选「记住本项目的选择」即可保存。")}</p>
        </div>}
        {rows.map((r) => {
          const acc = accountLabel(r.accountId);
          const ident = identityLabel(r.identityId);
          const identity = identities.find((i) => i.id === r.identityId);
          return (
            <div key={r.path} className="gk-settings-project-row">
              <span className="gk-settings-project-icon"><FolderGit2 size={16} aria-hidden="true" /></span>
              <div className="gk-settings-project-copy">
                <span className="gk-settings-project-name" title={nameOf(r.path)}>{nameOf(r.path)}</span>
                <span className="gk-settings-project-path" title={r.path}>{r.path}</span>
                <div className="gk-settings-project-chips">
                  {acc && chip("GitHub", acc, acc === tx("账号已删除"))}
                  {ident && chip(tx("提交者"), ident, ident === tx("身份已删除"), identity ? <>{identity.name} <span className="gk-settings-mono">&lt;{identity.email}&gt;</span></> : ident)}
                </div>
              </div>
              <button type="button" {...press(() => clear(r.path))} aria-label={tf("清除 {0} 的保存配置", nameOf(r.path))}
                title={tx("删除该项目的保存配置")} className="gk-settings-row-action">
                <Trash2 size={13} aria-hidden="true" />{tx("清除")}
              </button>
            </div>
          );
        })}
      </div>
      {rows.length > 1 && <button type="button" {...press(clearAll)} className="gk-settings-secondary self-start">
        <Trash2 size={13} aria-hidden="true" />{tx("清空全部")}
      </button>}
      <div className="gk-settings-note"><Info size={13} aria-hidden="true" /><p>{tx("清除配置不会删除仓库，也不会改动 Git 配置。")}</p></div>
    </section>
  );
}

function SettingsDialog({ identities, setIdentities, defaultId, setDefaultId,
  paletteId, setPaletteId, themeMode, setThemeMode, language, setLanguage, dailyCheck, setDailyCheck,
  onRunCheckNow, checkBusy, checkProgress, projects, mrNotifications, onMrNotifications, reviewSound, onReviewSound,
  reviewTone, onReviewTone, lanesProject, initialSection = "identity", onClose }: {
  identities: Identity[]; setIdentities: React.Dispatch<React.SetStateAction<Identity[]>>;
  defaultId: string; setDefaultId: (id: string) => void;
  paletteId: PaletteId; setPaletteId: (id: PaletteId) => void;
  themeMode: ThemeMode; setThemeMode: (m: ThemeMode) => void;
  language: Language; setLanguage: (language: Language) => void;
  dailyCheck: DailyCheck; setDailyCheck: (c: DailyCheck) => void;
  onRunCheckNow: () => void; checkBusy: boolean; checkProgress: CheckProgress | null; projects: Project[];
  mrNotifications: boolean; onMrNotifications: (enabled: boolean) => void;
  reviewSound: boolean; onReviewSound: (enabled: boolean) => void;
  reviewTone: ReviewTone; onReviewTone: (tone: ReviewTone) => void;
  /** The open repository, for per-project lane settings (its trunk). */
  lanesProject?: LanesSettingsProject;
  initialSection?: "identity" | "github" | "gitlab" | "lanes" | "ai";
  onClose: () => void;
}) {
  const t = useTheme();
  const projectPaths = projects.map(p => p.path);
  const MENU = [
    { group: tx("账户"), key: "identity",   label: tx("提交者身份"), Icon: Users },
    { group: tx("账户"), key: "gitlab",     label: tx("GitLab 集成"), Icon: Cloud },
    { group: tx("账户"), key: "github",     label: tx("GitHub 集成"), Icon: Github },
    { group: tx("工作区"), key: "projects",   label: tx("项目配置"), Icon: FolderGit2 },
    { group: tx("工作区"), key: "lanes",      label: tx("分支区域"), Icon: Columns3 },
    { group: tx("工作区"), key: "daily",      label: tx("定时检查"), Icon: RefreshCw },
    { group: tx("工作区"), key: "ai",         label: "AI", Icon: Bot },
    { group: tx("偏好"), key: "notifications", label: tx("提醒"), Icon: Bell },
    { group: tx("偏好"), key: "appearance", label: tx("外观"), Icon: Sparkles },
    { group: tx("偏好"), key: "language", label: tx("语言"), Icon: Languages },
    { group: tx("系统"), key: "update",     label: tx("软件更新"), Icon: DownloadCloud },
    { group: tx("系统"), key: "deps",       label: tx("环境依赖"), Icon: TerminalSquare },
  ] as const;
  const [section, setSection] = useState<(typeof MENU)[number]["key"]>(initialSection);
  const [closing, setClosing] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    dialogRef.current?.toggleAttribute("inert", closing);
  }, [closing]);
  useDialogFocus(dialogRef, !closing);
  const closeCompletedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const finishClose = useCallback(() => {
    if (closeCompletedRef.current) return;
    closeCompletedRef.current = true;
    onCloseRef.current();
  }, []);
  const requestClose = () => setClosing(true);
  useEffect(() => {
    if (closing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isTopDialog(dialogRef.current)) setClosing(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closing]);
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(finishClose,
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200);
    return () => window.clearTimeout(timer);
  }, [closing, finishClose]);

  return (
    <div className="fixed inset-0 flex items-center justify-center" aria-hidden={closing || undefined}
      style={{ zIndex: 200, pointerEvents: closing ? "none" : undefined }}>
      <div className={`absolute inset-0 ${closing ? "gk-overlay-out" : "gk-overlay-in"}`}
        style={{ background: "rgba(0,0,0,0.45)" }} {...press(requestClose)} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="settings-title"
        className={`gk-settings-window relative flex flex-col ${closing ? "gk-modal-out" : "gk-modal-in"}`}
        onAnimationEnd={(event) => {
          if (closing && event.currentTarget === event.target && event.animationName === "gk-modal-out") finishClose();
        }}
        style={{ ...settingsPageStyle(t), width: "min(960px, calc(100vw - 32px))",
        height: "min(720px, calc(100vh - 32px))",
        background: t.dialogBg,
        border: `1px solid ${t.glassBorder}`, borderRadius: 18, boxShadow: t.shadowWindow, overflow: "hidden" }}>
        <div className="flex-shrink-0 flex items-center gap-2.5 px-4 py-3" style={{ borderBottom: `1px solid ${t.border}` }}>
          <span id="settings-title" className="gk-heading text-sm font-semibold flex-1" style={{ color: t.text }}>{tx("设置")}</span>
          <select className="gk-settings-category-picker" aria-label={tx("设置分类")} value={section}
            onChange={event => setSection(event.target.value as typeof section)}>
            {MENU.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
          <button {...press(requestClose)}
            aria-label={tx("关闭设置")} title={tx("关闭")}
            className="flex items-center justify-center w-7 h-7 cursor-pointer" style={{ color: t.textMuted, borderRadius: R - 3 }}
            onMouseEnter={(e) => (e.currentTarget.style.background = t.inputBg)}
            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
            <X size={15} />
          </button>
        </div>

        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* First-level menu */}
          <nav aria-label={tx("设置分类")} className="gk-settings-nav">
            {MENU.map((m, index) => {
              const active = section === m.key;
              return (
                <div key={m.key}>
                  {(index === 0 || MENU[index - 1].group !== m.group) && (
                    <div className="gk-settings-nav-group">{m.group}</div>
                  )}
                  <button {...press(() => setSection(m.key))} aria-current={active ? "page" : undefined}
                    className="gk-settings-nav-item">
                    <m.Icon size={15} aria-hidden="true" />
                    <span>{m.label}</span>
                  </button>
                </div>
              );
            })}
          </nav>

          {/* Second-level content */}
          <div key={section} className="gk-settings-content"><div className="gk-settings-inner">
            {section === "identity" && (
              <IdentitySettings identities={identities} setIdentities={setIdentities}
                defaultId={defaultId} setDefaultId={setDefaultId} onOpenProjects={() => setSection("projects")} />
            )}
            {section === "gitlab" && <IntegrationSettings provider="GitLab" paths={projectPaths} />}
            {section === "notifications" && (
              <section className="gk-settings-page">
                <SettingsHeader title={tx("提醒")} />
                <MrNotificationSettings enabled={mrNotifications} onChange={onMrNotifications}
                  soundEnabled={reviewSound} onSoundChange={onReviewSound} tone={reviewTone} onToneChange={onReviewTone} />
              </section>
            )}
            {section === "github" && <IntegrationSettings provider="GitHub" />}
            {section === "projects" && <ProjectPrefsSettings identities={identities} />}
            {section === "lanes" && <LanesSettings theme={t} project={lanesProject} />}
            {section === "ai" && <AiSettings projects={projects} Dialog={SettingsFormDialog} />}
            {section === "daily" && (
              <DailyCheckSettings cfg={dailyCheck} setCfg={setDailyCheck}
                onRunNow={onRunCheckNow} busy={checkBusy} progress={checkProgress} projectCount={projectPaths.length} />
            )}
            {section === "appearance" && (
              <AppearanceSettings paletteId={paletteId} setPaletteId={setPaletteId}
                themeMode={themeMode} setThemeMode={setThemeMode} />
            )}
            {section === "language" && <LanguageSettings language={language} onChange={setLanguage} />}
            {section === "update" && <UpdateSettings />}
            {section === "deps" && <DependencySettings />}
          </div></div>
        </div>
      </div>
    </div>
  );
}

// ─── Update check results ───────────────────────────────────────────────────
// One open project's outcome from a scheduled (or manual) update check, plus how
// the follow-up pull went for it.
interface UpdateRow {
  id: string; name: string; path: string;
  behind: BehindBranch[]; dirty: boolean; currentBranch: string;
  error?: string;                                   // the check itself failed
  state: "idle" | "pulling" | "done" | "failed";
  detail?: string;                                  // what the pull did / why it didn't
  overview?: boolean;                              // live homepage finding, outside the saved report
}
/** Branches a plain fast-forward can bring in — diverged ones need a real merge. */
const ffable = (r: UpdateRow) => r.behind.filter((b) => b.ahead === 0 && !(b.current && r.dirty));

function UpdatesDialog({ rows, busy, onPull, onClose, onRecheck, instances }: {
  rows: UpdateRow[]; busy: boolean;
  instances: string[]; onRecheck: () => void;
  onPull: (ids: string[]) => void; onClose: () => void;
}) {
  const t = useTheme();
  // Only projects with something a fast-forward can actually apply start ticked.
  const [sel, setSel] = useState<string[]>(() => rows.filter((r) => !r.error && ffable(r).length).map((r) => r.id));
  const toggle = (id: string) => setSel((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  // A project already pulled drops out of the selection — re-running it would be a
  // no-op, and the button going to (0) is what says the batch is finished.
  const selectable = rows.filter((r) => !r.error && r.state === "idle" && ffable(r).length);
  const chosen = sel.filter((id) => selectable.some((r) => r.id === id));
  const finished = rows.some((r) => r.state === "done" || r.state === "failed");
  const total = rows.reduce((n, r) => n + (r.error ? 0 : r.behind.reduce((m, b) => m + b.behind, 0)), 0);
  const pending = rows.filter((r) => !r.error && r.behind.length).length;
  const failed = rows.filter(row => row.error);
  const [updating, setUpdating] = useState(false);
  const [updated, setUpdated] = useState(false);

  return (
    <Modal title={pending ? tx("远程有新的提交") : rows.some((r) => r.error) ? tx("部分项目检查失败") : tx("操作已完成")} Icon={DownloadCloud} onClose={busy ? () => {} : onClose} width={560}
      footer={
        <>
          <button {...(busy ? {} : press(onClose))} disabled={busy}
            className="px-3.5 py-2 text-xs font-medium"
            style={{ color: t.textMuted, borderRadius: R - 2, border: `1px solid ${t.inputBorder}`,
              cursor: busy ? "not-allowed" : "pointer" }}>
            {finished ? tx("完成") : tx("稍后再说")}
          </button>
          <button {...(busy || !chosen.length ? {} : press(() => onPull(chosen)))} disabled={busy || !chosen.length}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold"
            style={{ background: busy || !chosen.length ? t.inputBg : t.accent,
              color: busy || !chosen.length ? t.textFaint : "#fff",
              borderRadius: R - 2, cursor: busy || !chosen.length ? "not-allowed" : "pointer" }}>
            {busy ? <RefreshCw size={12} className="animate-spin" /> : <Download size={12} />}
            {busy ? tx("拉取中…") : tf("拉取选中 ({0})", chosen.length)}
          </button>
        </>
      }>
      <div className="text-xs" style={{ color: t.textSec }}>
        {pending || failed.length ? <>
          {tf("{0} 个项目有更新，共 {1} 个提交", pending, total)}{failed.length ? tf("；{0} 个项目检查失败", failed.length) : ""}{tx("。拉取只做快进，不会产生合并提交。")}
        </> : tx("所有项目都已是最新")}
        {failed.length > 0 && instances.length > 0 && <button type="button" className="block mt-2 font-semibold"
          style={{ color: t.accent }} disabled={busy} onClick={() => updated ? onRecheck() : setUpdating(true)}>
          {updated ? tx("地址已更新，重新检查项目") : tx("更新检查失败项目的 GitLab 地址")}
        </button>}
      </div>
      <DialogPresence>{updating ? <RepositoryUpdateDialog targets={instances} paths={failed.map(row => row.path)}
        onClose={() => setUpdating(false)} onChanged={() => setUpdated(true)} /> : null}</DialogPresence>

      <div className="flex flex-col gap-1.5">
        {rows.map((r) => {
          const can = !r.error && r.state === "idle" && ffable(r).length > 0;
          const checked = can && sel.includes(r.id);
          const diverged = r.behind.filter((b) => b.ahead > 0);
          const dirtyBlocked = r.behind.some((b) => b.current && r.dirty && b.ahead === 0);
          return (
            <div key={r.id} className="flex items-start gap-2.5 px-3 py-2.5"
              style={{ borderRadius: R - 2, border: `1px solid ${checked ? t.accent + "66" : t.border}`,
                background: checked ? t.accentBg : "transparent", opacity: can || r.error ? 1 : 0.75 }}>
              <button {...(can && !busy ? press(() => toggle(r.id)) : {})}
                className="flex items-center justify-center flex-shrink-0 mt-0.5"
                style={{ width: 15, height: 15, borderRadius: 4,
                  border: `1.5px solid ${checked ? t.accent : t.inputBorder}`,
                  background: checked ? t.accent : "transparent",
                  cursor: can && !busy ? "pointer" : "not-allowed" }}>
                {checked && <Check size={10} strokeWidth={3} style={{ color: "#fff" }} />}
              </button>
              <div className="flex flex-col min-w-0 flex-1 gap-1">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold truncate" style={{ color: t.text }}>{r.name}</span>
                  {r.state === "pulling" && <RefreshCw size={11} className="animate-spin flex-shrink-0" style={{ color: t.accent }} />}
                  {r.state === "done" && <Check size={12} className="flex-shrink-0" style={{ color: t.green }} />}
                  {r.state === "failed" && <AlertTriangle size={12} className="flex-shrink-0" style={{ color: t.red }} />}
                </div>
                {r.error ? (
                  <span className="text-[11px]" style={{ color: t.red }}>{tx("检查失败：")}{translateNativeMessage(r.error)}</span>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {r.behind.map((b) => (
                      <span key={b.name} className="flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono"
                        style={{ borderRadius: R - 4, background: t.inputBg, color: t.textSec,
                          border: `1px solid ${branchColor(b.name)}44` }}>
                        <GitBranch size={9} style={{ color: branchColor(b.name) }} />
                        {b.name}
                        <span style={{ color: t.accent }}>↓{b.behind}</span>
                        {b.ahead > 0 && <span style={{ color: t.amber }}>↑{b.ahead}</span>}
                      </span>
                    ))}
                  </div>
                )}
                {r.detail && (
                  <span className="text-[11px]" style={{ color: r.state === "failed" ? t.red : t.textMuted }}>{translateNativeMessage(r.detail)}</span>
                )}
                {!r.detail && diverged.length > 0 && (
                  <span className="text-[11px]" style={{ color: t.amber }}>
                    {diverged.map((b) => b.name).join("、")} {tx("与远程有分叉,需手动合并")}
                  </span>
                )}
                {!r.detail && dirtyBlocked && (
                  <span className="text-[11px]" style={{ color: t.amber }}>
                    {r.currentBranch} {tx("有未提交更改,拉取时会跳过")}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

type RealData = { path: string; initialized: boolean; hasHead: boolean; currentBranch: string; branches: Branch[]; trackingBranches: Branch[]; branchColors: BranchColors; remotes: Remote[]; commits: Commit[]; working: WorkingFile[] };

// ─── ContextMenu ────────────────────────────────────────────────────────────────
// A single right-click menu, positioned at the cursor and clamped to the viewport.
// Only elements with real actions open one; everywhere else the native menu is
// suppressed (see the global contextmenu handler in App), so right-click is inert.
type CoverageTarget = { path: string; commit: Commit; lanes: { name: string; head: string }[] };
type LaneCoverage = { kind: "contains" | "ancestryOnly" } | { kind: "equivalent"; hash: string }
  | { kind: "unmatched"; searched: number } | { kind: "unavailable"; message: string };

function coverageStatus(row: LaneCoverage): [typeof Check, string, string?] {
  switch (row.kind) {
    case "contains": return [Check, tx("包含原提交")];
    case "equivalent": return [GitCommit, tx("等价补丁"), row.hash.slice(0, 8)];
    case "unmatched": return [Search, tx("范围内未找到"), tf("已检查 {0} 个非合并提交", row.searched)];
    case "unavailable": return [AlertTriangle, tx("无法检查"), translateNativeMessage(row.message)];
    case "ancestryOnly": return [Info, tx("未包含原提交"), tx("此提交无法比较补丁")];
  }
}

function CommitCoverageDialog({ target, onClose }: { target: CoverageTarget; onClose: () => void }) {
  const theme = useTheme();
  const [rows, setRows] = useState<LaneCoverage[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void invoke<LaneCoverage[]>("git_commit_coverage", {
      path: target.path, hash: target.commit.fullHash, tips: target.lanes.map(lane => lane.head),
    }).then(result => { if (current) setRows(result); }, cause => { if (current) setError(String(cause)); });
    return () => { current = false; };
  }, [target]);
  const counts = new Set(rows?.flatMap(row => row.kind === "unmatched" ? [row.searched] : []));
  const commonCount = counts.size === 1 ? [...counts][0] : undefined;
  return <Modal title={tx("查看提交在哪些泳道")} Icon={GitBranch} onClose={onClose} variant="lanes">
    <p className="text-sm break-words"><code>{target.commit.hash}</code> · {target.commit.message}</p>
    {error ? <p role="alert">{error}</p> : !rows ? <p role="status">{tx("正在检查泳道…")}</p> :
      <ul>{target.lanes.map((lane, i) => {
        const row = rows[i];
        const [Icon, label, detail] = coverageStatus(row);
        return <li key={lane.name} className="gk-coverage-row">
          <code className="gk-coverage-name" title={lane.name + "\n" + lane.head}>{lane.name}</code>
          <span className="gk-coverage-badge" data-kind={row.kind} title={detail}>
            <Icon size={13} aria-hidden="true" />{label}
            {row.kind === "equivalent" && <code>{detail}</code>}
            {row.kind === "unmatched" && commonCount === undefined && <small>{tf("已查 {0}", row.searched)}</small>}
          </span>
        </li>;
      })}</ul>}
    {commonCount !== undefined && <p className="gk-coverage-note">{tf("未命中的泳道各检查了 {0} 个非合并提交。", commonCount)}</p>}
    {rows?.map((row, i) => row.kind === "unavailable" || row.kind === "ancestryOnly"
      ? <p className="gk-coverage-note" key={target.lanes[i].name}>{target.lanes[i].name} · {coverageStatus(row)[2]}</p> : null)}
    <p className="text-xs" style={{ color: theme.textSec }}>{tx("按打开时的本地历史检查。等价补丁表示曾出现相同变更，之后可能已被撤销。")}</p>
  </Modal>;
}

type CtxItem =
  | { sep: true }
  | { sep?: false; label: string; Icon?: React.ElementType; danger?: boolean; onClick: () => void };
interface CtxState { x: number; y: number; items: CtxItem[] }

type MenuCloseReason = "outside" | "escape" | "select";

function ContextMenu({ x, y, items, onClose, closing = false, trigger }: {
  x: number; y: number; items: CtxItem[]; onClose: (reason: MenuCloseReason) => void; closing?: boolean; trigger?: React.RefObject<HTMLElement>;
}) {
  const t = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  useOutsideMenuPress(!closing, ref, () => onClose("outside"), trigger);
  const [pos, setPos] = useState({ left: x, top: y, originX: "left", originY: "top" });
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    let left = x, top = y;
    const opensLeft = left + r.width > window.innerWidth - 8;
    const opensUp = top + r.height > window.innerHeight - 8;
    if (opensLeft) left = window.innerWidth - r.width - 8;
    if (opensUp) top = window.innerHeight - r.height - 8;
    setPos({ left: Math.max(8, left), top: Math.max(8, top),
      originX: opensLeft ? "right" : "left", originY: opensUp ? "bottom" : "top" });
  }, [x, y, items]);
  useEffect(() => {
    if (closing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation(); onClose("escape");
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, closing]);
  return (
    <>
      <div ref={ref} className="gk-context-menu fixed" data-closing={closing || undefined} style={{
        top: pos.top, left: pos.left, zIndex: 201, minWidth: 176,
        transformOrigin: `${pos.originX} ${pos.originY}`,
        "--gk-menu-enter-y": pos.originY === "bottom" ? "5px" : "-5px",
        background: t.dialogBg,
        backdropFilter: "blur(24px) saturate(180%)", WebkitBackdropFilter: "blur(24px) saturate(180%)",
        border: `1px solid ${t.glassBorder}`, borderRadius: 14, boxShadow: t.shadowWindow, padding: 6,
      } as React.CSSProperties}>
        {items.map((it, i) => it.sep ? (
          <div key={i} role="separator" style={{ height: "1px", background: t.border, margin: "5px 6px" }} />
        ) : (
          <button key={i} disabled={closing} onClick={() => { onClose("select"); it.onClick(); }}
            className="w-full flex items-center gap-2.5 px-2 py-1.5 text-left cursor-pointer"
            style={{ borderRadius: R - 3, color: it.danger ? t.red : t.text }}
            onMouseEnter={(e) => { e.currentTarget.style.background = it.danger ? t.redBg : t.rowHover; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
            {it.Icon && <it.Icon size={13} className="flex-shrink-0" style={{ color: it.danger ? t.red : t.textMuted }} />}
            <span className="text-[12px] font-medium">{it.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}

// The GitLab merge-request detail, framed as a lanes drawer. The detail has its
// own back-to-list / back-to-workspace navigation; Esc closes it too.
function LanesRequestDrawer({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div className="lk-request-drawer gk-panel-in">{children}</div>;
}

// Map the app palette onto the lanes workspace so appearance settings apply.
function lanesTokens(t: ThemeColors): React.CSSProperties {
  return {
    "--lk-bg": t.bg, "--lk-card": t.bgPanel, "--lk-pop": t.dialogBg,
    "--lk-text": t.text, "--lk-sec": t.textSec, "--lk-muted": t.textMuted,
    "--lk-border": t.border, "--lk-accent": t.accent, "--lk-amber": t.amber, "--lk-green": t.green, "--lk-red": t.red,
  } as React.CSSProperties;
}

export default function App() {
  const [language, setLanguageState] = useState<Language>(getLanguage);
  const changeLanguage = (next: Language) => {
    setCurrentLanguage(next);
    setLanguageState(next);
  };
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const [themeMode, setThemeMode] = useState<ThemeMode>(loadThemeMode);
  const [systemIsDark, setSystemIsDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e: MediaQueryListEvent) => setSystemIsDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  useEffect(() => { localStorage.setItem("gitkit.themeMode", themeMode); }, [themeMode]);

  // ── colour palette family (warm / blue …), persisted ──
  const [paletteId, setPaletteId] = useState<PaletteId>(loadPaletteId);
  useEffect(() => { localStorage.setItem("gitkit.palette", paletteId); }, [paletteId]);
  const palette = PALETTES[paletteId] ?? PALETTES.warm;

  const effectiveDark = themeMode === "system" ? systemIsDark : themeMode === "dark";

  const theme = effectiveDark ? palette.dark : palette.light;

  // ── settings + committer identities (persisted) ──
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<"identity" | "github" | "gitlab" | "lanes" | "ai">("identity");
  const openIdentitySettings = () => { setSettingsSection("identity"); setSettingsOpen(true); };
  const [identities, setIdentities] = useState<Identity[]>(loadIdentities);
  const [defaultIdentityId, setDefaultIdentityId] = useState<string>(loadDefaultIdentityId);
  useEffect(() => { saveIdentities(identities); }, [identities]);
  useEffect(() => { localStorage.setItem("gitkit.defaultIdentityId", defaultIdentityId); }, [defaultIdentityId]);

  // ── project state (restored from last session) ──
  const [projects, setProjects] = useState<Project[]>(loadProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(loadActiveProjectId);
  const [appFocusRevision, setAppFocusRevision] = useState(0);
  const appForeground = useAppForeground();
  useEffect(() => { setClockActive(appForeground); }, [appForeground]);
  const appForegroundRef = useRef(appForeground);
  appForegroundRef.current = appForeground;
  const selectedProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const activeProject = selectedProject;
  const isReal = !!activeProject;
  const persistedProjects = useMemo(() => JSON.stringify(projects.map((p) => ({
    id: p.id, path: p.path, name: p.name, branch: p.branch, color: p.color, initialized: p.initialized,
  }))), [projects]);
  useEffect(() => { saveProjects(persistedProjects); }, [persistedProjects]);
  useEffect(() => { localStorage.setItem("gitkit.activeProjectId", activeProjectId); }, [activeProjectId]);

  const [selectedCommit, setSelectedCommit]   = useState<Commit | null>(null);
  const [commitFilesReading, setCommitFilesReading] = useState<{ path: string; hash: string; requestId: number } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedFile, setSelectedFile]       = useState<CommitFile | null>(null);
  const [fileTrace, setFileTrace] = useState<{ anchor: string; file: string } | null>(null);
  const commitDiffRequestRef = useRef(0);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab | null>(null);
  const viewChanges = workspaceTab === "changes";
  const [currentBranch, setCurrentBranch]     = useState(activeProject?.branch ?? "");
  const [selectedWorkingFile, setSelectedWorkingFile] = useState<WorkingFile | null>(null);
  const workingDiffRequestRef = useRef(0);
  const selectedWorkingRef = useRef(selectedWorkingFile);
  selectedWorkingRef.current = selectedWorkingFile;
  // Stash under inspection (with its loaded files) + the file whose diff is shown.
  const [selectedStash, setSelectedStash] = useState<(Stash & { files: CommitFile[] }) | null>(null);
  const [selectedStashFile, setSelectedStashFile] = useState<CommitFile | null>(null);
  const [stashFilesRead, setStashFilesRead] = useState<{ path: string; hash: string; error?: string } | null>(null);
  const stashDiffRequestRef = useRef(0);
  const [stashListRead, setStashListRead] = useState<{ path: string; entries?: Stash[]; error?: string } | null>(null);
  const [stashListRetry, setStashListRetry] = useState(0);
  const openStashListRef = useRef<() => void>(() => {});
  const openOperationChangesRef = useRef<() => void>(() => {});

  useLayoutEffect(() => () => { stashDiffRequestRef.current++; }, [activeProject?.path]);

  useEffect(() => {
    const focusSearch = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        if (document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        if (activeProject?.initialized !== false) setSearchOpen(!!activeProject);
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [activeProject]);

  // Right-click menu. Native (webview) menu is suppressed everywhere except text
  // fields; only elements that call openCtx get an actual menu.
  const [ctxMenu, setCtxMenu] = useState<CtxState | null>(null);
  const ctxPresence = useExitPresence(ctxMenu);
  const openCtx = (e: React.MouseEvent, items: CtxItem[]) => {
    e.preventDefault();
    setCtxMenu({ x: e.clientX, y: e.clientY, items });
  };
  useEffect(() => {
    const onNative = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, [contenteditable='true']")) return; // keep copy/paste
      e.preventDefault();
    };
    document.addEventListener("contextmenu", onNative);
    return () => document.removeEventListener("contextmenu", onNative);
  }, []);

  // ── real-repo data (loaded from the Rust git backend, cached per repo path) ──
  const [realData, setRealData] = useState<RealData | null>(null);
  const [loadError, setLoadError] = useState<{ path: string; msg: string } | null>(null);
  const [historyReadPath, setHistoryReadPath] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [checkoutTarget, setCheckoutTarget] = useState<{ path: string; branch: string; remote: boolean; dirty: boolean } | null>(null);
  const checkoutRequest = useRef(0);
  const [coverage, setCoverage] = useState<CoverageTarget | null>(null);
  const [cherryTarget, setCherryTarget] = useState<{ path: string; commit: Commit } | null>(null);
  const [cherryConflict, setCherryConflict] = useState<{ path: string; commit: Commit; target: string; files: string[] } | null>(null);
  const cherryPreflightRequest = useRef(0);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeInitialSource, setMergeInitialSource] = useState<string | undefined>();
  const [operationContinueRequest, setOperationContinueRequest] = useState<{ path: string; kind: RecoverableOperationKind } | null>(null);
  const [repoOperation, setRepoOperation] = useState<{ path: string; value: RepositoryOperation | null; error: string } | null>(null);
  const [operationRetry, setOperationRetry] = useState(0);
  const [mergeToolReady, setMergeToolReady] = useState(false);
  const [createBranchOpen, setCreateBranchOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Branch | null>(null);
  // `worktree` set → the branch is held by a linked worktree; confirming also
  // removes that worktree (destructive) before deleting the branch.
  const [deleteBranchTarget, setDeleteBranchTarget] = useState<{ branch: Branch; force: boolean; worktree?: string } | null>(null);
  const [deleteBranchBusy, setDeleteBranchBusy] = useState(false);
  const [tagDialogOpen, setTagDialogOpen] = useState(false);
  const [tagBusy, setTagBusy] = useState(false);
  const [stashDialogOpen, setStashDialogOpen] = useState(false);
  const [stashBusy, setStashBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<null | {
    title: string; message: string; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<void>;
  }>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailClosing, setDetailClosing] = useState(false); // keep mounted for the exit slide
  const [diffExpanded, setDiffExpanded] = useState(false);
  const diffExpandPositionRef = useRef<DiffPosition | null>(null);
  const diffExpandTriggerRef = useRef<HTMLButtonElement | null>(null);
  const detailPanelRef = useRef<HTMLDivElement>(null);
  const detailTriggerRef = useRef<HTMLElement | null>(null);
  const openDetail = () => {
    if (!detailOpen) detailTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFileTrace(null); setDetailClosing(false); setDetailOpen(true);
  };
  const closeDetail = () => {
    setDiffExpanded(false); setDetailOpen(false); setDetailClosing(true);
    requestAnimationFrame(() => detailTriggerRef.current?.focus({ preventScroll: true }));
  };
  const exitFileTrace = () => {
    setDiffExpanded(false); setFileTrace(null);
    requestAnimationFrame(() => {
      const panel = detailPanelRef.current;
      (panel?.querySelector<HTMLButtonElement>("[data-gk-file-trace]") ?? panel?.querySelector<HTMLButtonElement>(".gk-diff-surface .gk-detail-menu > button"))?.focus({ preventScroll: true });
    });
  };
  useEffect(() => { setFileTrace(null); setDiffExpanded(false); }, [activeProject?.path, selectedCommit?.fullHash, workspaceTab, selectedStash?.hash]);
  const openExpandedDiff: ExpandDiff = (trigger, position) => {
    diffExpandTriggerRef.current = trigger;
    diffExpandPositionRef.current = position;
    setDiffExpanded(true);
  };
  const closeExpandedDiff: CloseDiff = position => {
    setDiffExpanded(false);
    requestAnimationFrame(() => {
      const readers = detailPanelRef.current?.querySelectorAll<HTMLElement>("[data-diff-scroll]");
      const inline = Array.from(readers ?? []).find(el => el.offsetHeight && el.dataset.diffSource === position?.source);
      restoreDiffPosition(inline ?? null, position);
      const trigger = inline?.closest(".gk-diff-surface")?.querySelector<HTMLButtonElement>("[data-gk-expand-diff]")
        ?? (diffExpandTriggerRef.current?.isConnected ? diffExpandTriggerRef.current : detailPanelRef.current?.querySelector<HTMLButtonElement>("[data-gk-expand-diff]"));
      trigger?.focus({ preventScroll: true });
    });
  };
  const [gitBusy, setGitBusy] = useState<null | "fetch" | "pull" | "push">(null);
  const [undoChecking, setUndoChecking] = useState(false);
  const [forcePushRequest, setForcePushRequest] = useState<ForcePushRequest | null>(null);
  // Mirror gitBusy for background jobs that must avoid overlapping a user Git op.
  const gitBusyRef = useRef(gitBusy);
  gitBusyRef.current = gitBusy;
  const [busyLabel, setBusyLabel] = useState<string | null>(null); // generic long-running operation
  const workingOperationRef = useRef(false);
  const workingMutationEpoch = useRef(new Map<string, number>());
  // The operation lock and its visual lifetime are deliberately separate. A
  // result stays readable for at least two seconds, and an engaged capsule waits
  // for the pointer to leave before starting its exit animation.
  const [operationDisplay, setOperationDisplay] = useState<OperationDisplay | null>(null);
  const [operationClosing, setOperationClosing] = useState(false);
  const operationEngagedRef = useRef(false);
  const operationRunningRef = useRef(false);
  const operationOutcomeRef = useRef<OperationOutcome | null>(null);
  const operationErrorInspectedRef = useRef(false);
  const operationSettledAtRef = useRef<number | null>(null);
  const operationDismissTimer = useRef<number | null>(null);
  const gitOpId = useRef<string | null>(null);                      // id of the running cancellable op
  const [cancelling, setCancelling] = useState(false);              // cancel requested, awaiting unwind
  const realCache = useRef<Map<string, RealData>>(new Map());
  // Working-tree state is intentionally separate from the heavy history cache:
  // it can paint as soon as `git status` finishes, without waiting for the graph.
  const [workingSnapshot, setWorkingSnapshot] = useState<{ path: string; files: WorkingFile[]; changedPaths?: string[] } | null>(null);
  const workingPreviewContext = useRef<{ path?: string; visible: boolean; empty: boolean }>({ visible: false, empty: true });
  const workingCache = useRef<Map<string, WorkingFile[]>>(new Map());
  // A background overview read must not replace a newer watched status, even
  // after that repository moves from active to the warm watcher slot.
  const workingStatusRevisions = useRef(new Map<string, number>());
  const watchedPaths = useRef<string[]>([]); // LRU order: warm repo, active repo
  const warmWatchTimer = useRef<number | null>(null);
  const statusJobs = useRef<Map<string, {
    timer: number | null;
    inFlight: Promise<WorkingFile[]> | null;
    rerun: boolean;
    paths: Set<string>;
    full: boolean;
  }>>(new Map());
  const activePathRef = useRef<string | undefined>(activeProject?.path);
  activePathRef.current = activeProject?.path;
  const lastLoadedPath = useRef<string | null>(null);   // to tell a switch from a refresh
  const pendingViewReset = useRef(false);                // branch-changing reloads force a view reset
  useEffect(() => () => {
    if (operationDismissTimer.current != null) window.clearTimeout(operationDismissTimer.current);
  }, []);
  const cancelOperationDismiss = () => {
    if (operationDismissTimer.current != null) window.clearTimeout(operationDismissTimer.current);
    operationDismissTimer.current = null;
    setOperationClosing(false);
  };
  const dismissOperationDisplay = () => {
    if (operationDismissTimer.current != null) window.clearTimeout(operationDismissTimer.current);
    setOperationClosing(true);
    operationDismissTimer.current = window.setTimeout(() => {
      operationDismissTimer.current = null;
      operationSettledAtRef.current = null;
      operationOutcomeRef.current = null;
      operationErrorInspectedRef.current = false;
      setOperationDisplay(null);
      setOperationClosing(false);
    }, 180);
  };
  const scheduleOperationDismiss = (delay?: number) => {
    if (operationDismissTimer.current != null) window.clearTimeout(operationDismissTimer.current);
    const elapsed = operationSettledAtRef.current == null ? 2_000 : Date.now() - operationSettledAtRef.current;
    const remaining = delay ?? Math.max(0, 2_000 - elapsed);
    if (remaining === 0) { dismissOperationDisplay(); return; }
    setOperationClosing(false);
    operationDismissTimer.current = window.setTimeout(() => {
      operationDismissTimer.current = null;
      dismissOperationDisplay();
    }, remaining);
  };
  const beginOperationDisplay = (display: Omit<OperationDisplay, "outcome" | "progress">) => {
    cancelOperationDismiss();
    operationRunningRef.current = true;
    operationOutcomeRef.current = "running";
    operationErrorInspectedRef.current = false;
    operationSettledAtRef.current = null;
    setOperationDisplay({ ...display, outcome: "running", progress: null });
  };
  const updateOperationProgress = (progress: GitProgress) => {
    setOperationDisplay((current) => current ? { ...current, progress } : current);
  };
  const settleOperationDisplay = (outcome: Exclude<OperationOutcome, "running">, title: string, phase: string) => {
    operationRunningRef.current = false;
    operationOutcomeRef.current = outcome;
    operationErrorInspectedRef.current = outcome === "error" && operationEngagedRef.current;
    operationSettledAtRef.current = Date.now();
    setOperationDisplay((current) => current ? { ...current, outcome, title, phase } : current);
    if (outcome !== "error" && !operationEngagedRef.current) scheduleOperationDismiss();
  };
  const setOperationEngaged = (engaged: boolean) => {
    operationEngagedRef.current = engaged;
    if (engaged) {
      cancelOperationDismiss();
      if (!operationRunningRef.current && operationOutcomeRef.current === "error") {
        operationErrorInspectedRef.current = true;
      }
    } else if (!operationRunningRef.current) {
      if (operationOutcomeRef.current !== "error") scheduleOperationDismiss();
      else if (operationErrorInspectedRef.current) scheduleOperationDismiss(2_000);
    }
  };

  const [switching, startSwitch] = useTransition();

  // Settings owns dismissal while open; retain the drawer underneath it.
  // Otherwise Esc or a pointer press outside closes the detail overlay.
  useEffect(() => {
    if (!detailOpen || settingsOpen) return;
    const modalIsOpen = () => !!document.querySelector('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])');
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || modalIsOpen() || diffExpanded || detailPanelRef.current?.querySelector(".gk-detail-menu [aria-expanded='true']")) return;
      if (fileTrace) exitFileTrace(); else closeDetail();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (modalIsOpen() || detailPanelRef.current?.contains(e.target as Node)) return;
      if ((e.target as Element | null)?.closest?.(".gk-expanded-diff-overlay")) return;
      if ((e.target as Element | null)?.closest?.(".gk-operation-capsule, .gk-repo-operation")) return;
      if ((e.target as Element | null)?.closest?.(".gk-project-sidebar, .gk-toolbar-shell, .gk-status-bar")) return;
      if ((e.target as Element | null)?.closest?.(".gk-context-menu, [role='menu'], [role='dialog'], .gk-branch-options")) return;
      if ((e.target as Element | null)?.closest?.("[data-commit-hash], .gk-topology-legend")) return;
      // The working area, its toggle and stash shortcuts can change the drawer themselves.
      if ((e.target as Element | null)?.closest?.(".lk-working, .lk-seg-changes-toggle, .lk-dock-tools .lk-seg-wrap, [data-sonner-toast]")) return;
      e.preventDefault();
      e.stopPropagation();
      closeDetail();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onMouseDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onMouseDown, true);
    };
  }, [detailOpen, settingsOpen, diffExpanded, fileTrace, selectedCommit?.fullHash, selectedStash?.hash, workspaceTab]);

  // Data belongs to the active project only when its path matches. On a tab
  // switch this flips false on the very first (urgent) render, so the target
  // shows a skeleton immediately while its data loads — the click never blocks.
  const dataReady = !!activeProject && realData?.path === activeProject.path;
  const view = dataReady ? realData : null;
  const gitAvailable = !!view?.initialized;
  const hasHead = gitAvailable && !!view?.hasHead;
  const uninitializedRef = useRef(false);
  uninitializedRef.current = dataReady && !gitAvailable;
  const errored = !!loadError && loadError.path === activeProject?.path;
  const historyRefreshing = dataReady && historyReadPath === activeProject?.path && !errored;
  const branches   = view?.branches ?? [];
  const checkedOut = branches.find((b) => b.current && b.name === currentBranch);
  const remotes    = view?.remotes ?? [];
  const commits    = view?.commits ?? [];
  const activeWorking = workingSnapshot && workingSnapshot.path === activeProject?.path
    ? workingSnapshot.files
    : view?.working ?? [];
  const changesCount = workingFileCount(activeWorking);
  const remoteNames = useMemo(() => remotes.map((r) => r.name), [remotes]);
  // Lanes shell inputs — memoised so stack inference only reruns on new data.
  const lanesBranches = useMemo(() => branches.concat(view?.trackingBranches ?? []).filter((b) => b.head).map((b) => ({
    name: b.name, head: b.head!, current: b.current, upstream: b.remote,
    ahead: b.ahead, behind: b.behind, isRemote: b.isRemote,
  })), [branches, view?.trackingBranches]);
  const lanesCommits = useMemo(() => commits.filter((c) => !c.isStash && !c.otherRefsOnly).map((c) => ({
    hash: c.fullHash, short: c.hash, message: c.message, author: c.author.name,
    authorEmail: c.author.email, initials: c.author.initials, color: c.author.color, date: c.date, parents: c.parents,
  })), [commits]);
  // One row per path for lane 1's working area: the unstaged state wins, and
  // `staged` says whether any part of it is already in the index.
  const lanesWorking = useMemo(() => {
    const byPath = new Map<string, { path: string; status: WorkingFile["status"]; staged: boolean }>();
    for (const f of activeWorking) {
      const prev = byPath.get(f.path);
      if (!prev) byPath.set(f.path, { path: f.path, status: f.status, staged: f.staged });
      else byPath.set(f.path, { path: f.path, status: f.staged ? prev.status : f.status, staged: prev.staged || f.staged });
    }
    return [...byPath.values()];
  }, [activeWorking]);

  const selectCommit = async (commit: Commit) => {
    const requestId = ++commitDiffRequestRef.current;
    setSelectedStash(null); setSelectedStashFile(null);
    setSelectedCommit(commit);
    setSelectedFile(null);
    setCommitFilesReading(isReal && activeProject ? { path: activeProject.path, hash: commit.fullHash, requestId } : null);
    if (isReal && activeProject) {
      try {
        const files = await loadCommitFiles(activeProject.path, commit.fullHash);
        if (requestId !== commitDiffRequestRef.current) return;
        const additions = files.reduce((s, f) => s + f.additions, 0);
        const deletions = files.reduce((s, f) => s + f.deletions, 0);
        setSelectedCommit({ ...commit, files, stats: { additions, deletions, files: files.length } });
        setCommitFilesReading(null);
        // Default to the first readable file's diff so the right pane isn't empty.
        const first = firstReadableFile(files);
        if (first) {
          setSelectedFile(first);
          try {
            const diff = await commitFileDiff(activeProject.path, commit.fullHash, first.path);
            if (requestId === commitDiffRequestRef.current)
              setSelectedFile((current) => current?.path === first.path ? { ...current, diff } : current);
          } catch {
            if (requestId === commitDiffRequestRef.current)
              setSelectedFile((current) => current?.path === first.path ? { ...current, diffError: true } : current);
          }
        }
      } catch {
        if (requestId === commitDiffRequestRef.current) setCommitFilesReading(null);
        // Keep the summary when the file list is unavailable.
      }
    }
  };

  const openTimelineCommit = (commit: Commit) => {
    setWorkspaceTab(null);
    selectCommit(commit);
    openDetail();
  };

  const revealCommitFile = async (file: CommitFile) => {
    if (!activeProject) return;
    try {
      await revealInFileManager(activeProject.path, file.path);
    } catch (e) {
      toast.error(tf("{0}失败：{1}", fileManagerActionLabel(), e));
    }
  };

  const selectDetailFile = async (file: CommitFile | null) => {
    const requestId = ++commitDiffRequestRef.current;
    setSelectedFile(file ? { ...file, diffError: false } : null);
    if (file && file.diff === undefined && isReal && activeProject && selectedCommit) {
      try {
        const diff = await commitFileDiff(activeProject.path, selectedCommit.fullHash, file.path);
        if (requestId === commitDiffRequestRef.current)
          setSelectedFile((current) => current?.path === file.path ? { ...current, diff } : current);
      } catch {
        if (requestId === commitDiffRequestRef.current)
          setSelectedFile((current) => current?.path === file.path ? { ...current, diffError: true } : current);
      }
    }
  };

  // Open a stash's detail: load its files, then preselect the first with its diff.
  const openStash = async (s: Stash) => {
    if (!activeProject) return;
    const repoPath = activeProject.path;
    const requestId = ++stashDiffRequestRef.current;
    mr.backWorkspace();
    setWorkspaceTab("stashes");
    setDiffExpanded(false);
    setSelectedCommit(null); setSelectedFile(null);
    setSelectedStash({ ...s, files: [] });
    setSelectedStashFile(null);
    setStashFilesRead({ path: repoPath, hash: s.hash });
    openDetail();
    try {
      const files = await stashFiles(repoPath, s.hash);
      if (requestId !== stashDiffRequestRef.current) return;
      setSelectedStash({ ...s, files });
      setStashFilesRead(null);
      const first = firstReadableFile(files) ?? files[0] ?? null;
      if (first) {
        setSelectedStashFile(first);
        try {
          const diff = await stashFileDiff(repoPath, s.hash, first.path);
          if (requestId === stashDiffRequestRef.current)
            setSelectedStashFile((current) => current?.path === first.path ? { ...current, diff } : current);
        } catch {
          if (requestId === stashDiffRequestRef.current)
            setSelectedStashFile((current) => current?.path === first.path ? { ...current, diffError: true } : current);
        }
      }
    } catch (e) {
      if (requestId === stashDiffRequestRef.current) setStashFilesRead({ path: repoPath, hash: s.hash, error: String(e) });
    }
  };
  const selectStashFile = async (file: CommitFile | null) => {
    const requestId = ++stashDiffRequestRef.current;
    setSelectedStashFile(file ? { ...file, diffError: false } : null);
    if (file && file.diff === undefined && activeProject && selectedStash) {
      try {
        const diff = await stashFileDiff(activeProject.path, selectedStash.hash, file.path);
        if (requestId === stashDiffRequestRef.current)
          setSelectedStashFile((current) => current?.path === file.path ? { ...current, diff } : current);
      } catch {
        if (requestId === stashDiffRequestRef.current)
          setSelectedStashFile((current) => current?.path === file.path ? { ...current, diffError: true } : current);
      }
    }
  };

  const selectWorkingFile = async (file: WorkingFile | null) => {
    const requestId = ++workingDiffRequestRef.current;
    const repoPath = activeProject?.path;
    setSelectedWorkingFile(file ? { ...file, diffError: false } : null);
    // Load once: skip if a diff or a preview verdict is already attached.
    if (file && file.diff === undefined && file.previewKind === undefined && isReal && activeProject) {
      try {
        if (file.status === "untracked") {
          // git diff shows nothing for untracked files — read the file directly.
          const p = await filePreview(activeProject.path, file.path);
          setSelectedWorkingFile((current) => activePathRef.current === repoPath && requestId === workingDiffRequestRef.current && current?.path === file.path && current.staged === file.staged
            ? { ...current, diff: p.diff, previewKind: p.kind,
              previewTruncated: p.truncated, previewSize: p.size } : current);
        } else {
          const diff = await workingFileDiff(activeProject.path, file.path, file.staged, file.originalPath);
          setSelectedWorkingFile((current) => activePathRef.current === repoPath && requestId === workingDiffRequestRef.current && current?.path === file.path && current.staged === file.staged
            ? { ...current, diff } : current);
        }
      } catch {
        setSelectedWorkingFile((current) => activePathRef.current === repoPath && requestId === workingDiffRequestRef.current && current?.path === file.path && current.staged === file.staged
          ? { ...current, diffError: true } : current);
      }
    }
  };

  // Load real data whenever the active project changes. The click itself is
  // always instant: `setActiveProjectId` commits urgently, `dataReady` flips
  // false and the skeleton shows. The new repo's data is then applied inside a
  // transition (`startSwitch`) so rebuilding the whole timeline renders
  // interruptibly instead of freezing the main thread for ~1s — on a cache HIT
  // the data is already in memory (no git), on a MISS git runs off-thread first.
  // Only project switches can reuse history. An older read can fill the cache
  // between invalidation and the effect for a same-project refresh.
  const path = activeProject?.path;
  const stashSnapshot = stashListRead?.path === path ? stashListRead : null;
  const stashEntries = stashSnapshot?.entries;
  const selectedStashListed = !!selectedStash && !!stashEntries?.some(({ index, hash }) =>
    index === selectedStash.index && hash === selectedStash.hash);

  useEffect(() => {
    if (!path || !gitAvailable) return;
    let cancelled = false;
    stashList(path).then((entries) => {
      if (!cancelled) setStashListRead({ path, entries });
    }).catch((error: unknown) => {
      if (!cancelled) setStashListRead({ path, error: String(error) });
    });
    return () => { cancelled = true; };
  }, [path, gitAvailable, reloadTick, stashListRetry]);

  // Read paused operations from Git itself on switch, status change and resume.
  // Late responses never replace the selected repository's operation state.
  useEffect(() => {
    let cancelled = false;
    if (!path || !gitAvailable) { setRepoOperation(null); return; }
    loadRepoOperation(path).then((value) => {
      if (!cancelled) setRepoOperation({ path, value, error: "" });
    }).catch((e) => {
      if (!cancelled) setRepoOperation({ path, value: null, error: String(e) });
    });
    return () => { cancelled = true; };
  }, [path, gitAvailable, workingSnapshot, reloadTick, operationRetry]);
  const activeRepoOperation = repoOperation && repoOperation.path === path ? repoOperation.value : null;
  const recoverableOperation = activeRepoOperation?.kind === "merge" || activeRepoOperation?.kind === "cherry-pick";
  const operationKnown = !gitAvailable || (!!repoOperation && repoOperation.path === path && !repoOperation.error);
  const canChangeBranchState = () => {
    if (!operationKnown || activeRepoOperation) {
      toast.warning(tx("请先完成或中止当前 Git 操作，再切换分支或储藏改动。"));
      return false;
    }
    return true;
  };
  useEffect(() => {
    setMergeOpen(false); setOperationContinueRequest(null);
    setCoverage(null); setCherryTarget(null); setCherryConflict(null); cherryPreflightRequest.current++;
    setCheckoutTarget(null); checkoutRequest.current++;
  }, [path]);
  useEffect(() => {
    let cancelled = false;
    if (!recoverableOperation) { setMergeToolReady(false); return; }
    // Recheck after settings closes so installing ksdiff takes effect in the
    // paused operation without requiring a repository switch or app restart.
    if (settingsOpen) return;
    checkDeps().then((deps) => { if (!cancelled) setMergeToolReady(!!deps.find((d) => d.name === "ksdiff")?.found); })
      .catch(() => { if (!cancelled) setMergeToolReady(false); });
    return () => { cancelled = true; };
  }, [path, recoverableOperation, settingsOpen]);

  // ── resource-bounded working-tree monitor ────────────────────────────────
  // Native notifications are the primary signal. We keep at most the active
  // repo plus one warm MRU repo, coalesce bursts, and never run periodic status
  // polls while the app is idle.
  const applyWorkingStatusRef = useRef<(repoPath: string, files: WorkingFile[], changedPaths?: string[]) => void>(() => {});
  applyWorkingStatusRef.current = (repoPath, files, changedPaths) => {
    workingStatusRevisions.current.set(repoPath, (workingStatusRevisions.current.get(repoPath) ?? 0) + 1);
    workingCache.current.delete(repoPath);
    workingCache.current.set(repoPath, files);
    while (workingCache.current.size > WATCHED_REPO_LIMIT) {
      const oldest = workingCache.current.keys().next().value as string | undefined;
      if (!oldest) break;
      workingCache.current.delete(oldest);
    }

    if (activePathRef.current === repoPath) setWorkingSnapshot({ path: repoPath, files, changedPaths });
    setProjects((prev) => {
      let changed = false;
      const next = prev.map((project) => {
        if (project.path !== repoPath || project.changes === workingFileCount(files)) return project;
        changed = true;
        return { ...project, changes: workingFileCount(files) };
      });
      return changed ? next : prev;
    });

    const cached = realCache.current.get(repoPath);
    if (cached && !sameWorking(files, cached.working)) {
      cacheRealData(realCache.current, repoPath, { ...cached, working: files }, false);
    }
    setRealData((prev) => {
      if (!prev || prev.path !== repoPath || sameWorking(files, prev.working)) return prev;
      return { ...prev, working: files };
    });
  };

  const requestWorkingStatusRef = useRef<(
    repoPath: string,
    rerunIfBusy?: boolean,
    forceFull?: boolean,
  ) => Promise<WorkingFile[]>>(() => Promise.resolve([]));
  requestWorkingStatusRef.current = (repoPath, rerunIfBusy = false, forceFull = false) => {
    let job = statusJobs.current.get(repoPath);
    if (!job) {
      job = { timer: null, inFlight: null, rerun: false, paths: new Set(), full: false };
      statusJobs.current.set(repoPath, job);
    }
    if (forceFull) {
      job.full = true;
      job.paths.clear();
    }
    if (job.timer !== null) {
      window.clearTimeout(job.timer);
      job.timer = null;
    }
    if (job.inFlight) {
      if (rerunIfBusy || forceFull) job.rerun = true;
      return job.inFlight;
    }

    const changedPaths = job.full ? [] : [...job.paths];
    const full = job.full || changedPaths.length === 0;
    job.full = false;
    job.paths.clear();
    const epoch = workingMutationEpoch.current.get(repoPath) ?? 0;
    const request = loadWorkingStatus(repoPath, full ? null : changedPaths);
    const task = request
      .then((snapshot) => {
        if (epoch !== (workingMutationEpoch.current.get(repoPath) ?? 0)) {
          return workingCache.current.get(repoPath) ?? [];
        }
        const previous = workingCache.current.get(repoPath)
          ?? realCache.current.get(repoPath)?.working
          ?? [];
        // Native returns a full result when its index/ref cache is invalidated,
        // even when the event requested a path that is now clean.
        const authoritative = full || snapshot.full;
        const files = authoritative ? snapshot.files : mergeWorkingPaths(previous, changedPaths, snapshot.files);
        if (epoch !== (workingMutationEpoch.current.get(repoPath) ?? 0)) {
          return workingCache.current.get(repoPath) ?? [];
        }
        if (watchedPaths.current.includes(repoPath) || activePathRef.current === repoPath) {
          const affected = authoritative ? undefined : [...changedPaths, ...snapshot.files.flatMap((file) =>
            file.originalPath ? [file.path, file.originalPath] : [file.path])];
          applyWorkingStatusRef.current(repoPath, files, affected);
        }
        return files;
      })
      .finally(() => {
        job!.inFlight = null;
        if (job!.rerun && appForegroundRef.current && watchedPaths.current.includes(repoPath)) {
          job!.rerun = false;
          queueMicrotask(() => { void requestWorkingStatusRef.current(repoPath).catch(() => {}); });
        } else if (!watchedPaths.current.includes(repoPath) && activePathRef.current !== repoPath) {
          statusJobs.current.delete(repoPath);
        }
      });
    job.inFlight = task;
    return task;
  };

  const scheduleWorkingStatusRef = useRef<(
    repoPath: string,
    immediate?: boolean,
    paths?: string[],
    full?: boolean,
  ) => void>(() => {});
  scheduleWorkingStatusRef.current = (repoPath, immediate = false, paths = [], full = immediate) => {
    if (!appForegroundRef.current || !watchedPaths.current.includes(repoPath)) return;
    let job = statusJobs.current.get(repoPath);
    if (!job) {
      job = { timer: null, inFlight: null, rerun: false, paths: new Set(), full: false };
      statusJobs.current.set(repoPath, job);
    }
    if (full || paths.length === 0) {
      job.full = true;
      job.paths.clear();
    } else if (!job.full) {
      for (const changed of paths) job.paths.add(changed);
      if (job.paths.size > 256) {
        job.full = true;
        job.paths.clear();
      }
    }
    if (job.timer !== null) window.clearTimeout(job.timer);
    if (immediate) {
      job.timer = null;
      void requestWorkingStatusRef.current(repoPath, false, true).catch(() => {});
    } else {
      job.timer = window.setTimeout(() => {
        job!.timer = null;
        if (!appForegroundRef.current || !watchedPaths.current.includes(repoPath)) return;
        void requestWorkingStatusRef.current(repoPath, true).catch(() => {});
      }, STATUS_DEBOUNCE_MS);
    }
  };

  // Watch events still invalidate cached history while the WebView is in the
  // background. Defer the read until this repository is visible again.
  const pendingHistoryRefresh = useRef<string | null>(null);
  const failedHistoryWatches = useRef(new Set<string>());
  const historyListenerFailed = useRef(false);
  const dropWatcherRef = useRef<(repoPath: string) => void>(() => {});
  dropWatcherRef.current = (repoPath) => {
    watchedPaths.current = watchedPaths.current.filter((candidate) => candidate !== repoPath);
    const job = statusJobs.current.get(repoPath);
    if (job?.timer !== null && job?.timer !== undefined) window.clearTimeout(job.timer);
    if (job) job.rerun = false;
    if (!job?.inFlight) statusJobs.current.delete(repoPath);
    workingCache.current.delete(repoPath);
    // There will be no notifications while this repository is unwatched.
    realCache.current.delete(repoPath);
    failedHistoryWatches.current.delete(repoPath);
    void stopWatch(repoPath).catch(() => {});
  };

  // One app-wide Tauri listener serves both watcher slots. Focus/resume performs
  // one authoritative active-repo reconciliation; there is no idle interval.
  useEffect(() => {
    let stopped = false;
    let unlisten: (() => void) | null = null;
    listen<WorkingTreeChanged>("working-tree-changed", (event) => {
      const change = event.payload;
      if (stopped) return;
      if (change.initialized) {
        setProjects(previous => previous.map(project => project.path === change.path
          ? { ...project, initialized: true } : project));
      }
      if (change.history) {
        realCache.current.delete(change.path);
        if (change.path === activePathRef.current) {
          if (appForegroundRef.current) setReloadTick((n) => n + 1);
          else pendingHistoryRefresh.current = change.path;
        }
      }
      if (appForegroundRef.current && watchedPaths.current.includes(change.path)) {
        scheduleWorkingStatusRef.current(change.path, false, change.paths, change.full);
      }
    }).then((fn) => {
      if (stopped) fn();
      else { unlisten = fn; historyListenerFailed.current = false; }
    }).catch(() => { if (!stopped) historyListenerFailed.current = true; });

    return () => {
      stopped = true;
      if (unlisten) unlisten();
      if (warmWatchTimer.current !== null) window.clearTimeout(warmWatchTimer.current);
      for (const job of statusJobs.current.values()) {
        if (job.timer !== null) window.clearTimeout(job.timer);
      }
      for (const watched of watchedPaths.current) void stopWatch(watched).catch(() => {});
      watchedPaths.current = [];
      statusJobs.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!appForeground) {
      for (const job of statusJobs.current.values()) {
        if (job.timer !== null) window.clearTimeout(job.timer);
        job.timer = null;
        job.rerun = false;
      }
      return;
    }
    const active = activePathRef.current;
    if (active && (pendingHistoryRefresh.current === active || uninitializedRef.current || historyListenerFailed.current || failedHistoryWatches.current.has(active))) {
      realCache.current.delete(active);
      setReloadTick((n) => n + 1);
    }
    pendingHistoryRefresh.current = null;
    for (const watched of watchedPaths.current) scheduleWorkingStatusRef.current(watched, true);
  }, [appForeground, appFocusRevision]);

  // Promote the selected repo to the active watcher slot. Starting the watcher
  // before the status read closes the switch race: an edit during the read queues
  // exactly one follow-up reconciliation.
  useEffect(() => {
    if (!path || !gitAvailable) {
      if (!path) for (const watched of [...watchedPaths.current]) dropWatcherRef.current(watched);
      if (path && dataReady && watchedPaths.current.includes(path)) dropWatcherRef.current(path);
      return;
    }

    const cachedWorking = workingCache.current.get(path) ?? realCache.current.get(path)?.working;
    if (cachedWorking) setWorkingSnapshot({ path, files: cachedWorking });

    const next = watchedPaths.current.filter((candidate) => candidate !== path);
    next.push(path);
    while (next.length > WATCHED_REPO_LIMIT) {
      const evicted = next.shift();
      if (evicted) dropWatcherRef.current(evicted);
    }
    watchedPaths.current = next;
    void startWatch(path)
      .then(() => { failedHistoryWatches.current.delete(path); })
      .catch(() => { if (watchedPaths.current.includes(path)) failedHistoryWatches.current.add(path); })
      .finally(() => {
        if (appForegroundRef.current && watchedPaths.current.includes(path)) scheduleWorkingStatusRef.current(path, true);
      });

    if (warmWatchTimer.current !== null) window.clearTimeout(warmWatchTimer.current);
    const warm = next.length > 1 ? next[0] : undefined;
    warmWatchTimer.current = warm
      ? window.setTimeout(() => {
          warmWatchTimer.current = null;
          if (activePathRef.current !== warm) dropWatcherRef.current(warm);
        }, WARM_WATCH_TTL_MS)
      : null;
  }, [path, gitAvailable, dataReady]);

  // Closing a project releases its watcher immediately instead of waiting for
  // LRU replacement or the warm-slot timeout.
  const projectPathsKey = projects.map((project) => project.path).join("\0");
  useEffect(() => {
    const openPaths = new Set(projectPathsKey ? projectPathsKey.split("\0") : []);
    for (const watched of [...watchedPaths.current]) {
      if (!openPaths.has(watched)) dropWatcherRef.current(watched);
    }
  }, [projectPathsKey]);

  useEffect(() => {
    if (!path) {
      setHistoryReadPath(null);
      setSelectedCommit(null); setSelectedFile(null); setSelectedWorkingFile(null);
      setSelectedStash(null); setSelectedStashFile(null);
      return;
    }
    let cancelled = false;

    // A new repository starts with its detail drawer closed. Read files and
    // diffs when the user selects a commit in a lane or in search.
    const applyView = () => {
      commitDiffRequestRef.current++;
      setSelectedCommit(null); setSelectedFile(null); setSelectedWorkingFile(null);
      lastLoadedPath.current = path;
      pendingViewReset.current = false;
      setWorkspaceTab(null);
      setSelectedStash(null); setSelectedStashFile(null);
      setDetailOpen(false); setDetailClosing(false);
    };
    const syncBranch = (data: RealData) => {
      const cur = data.branches.find((b) => b.current);
      const branch = cur?.name ?? data.currentBranch;
      setCurrentBranch(branch);
      setProjects((prev) => prev.map((p) => p.path === path ? { ...p, branch, initialized: data.initialized } : p));
    };

    // Switching projects (or a branch-changing reload) resets the view;
    // a same-repo refresh (fetch/pull/push) preserves selection + detail.
    const isSwitch = lastLoadedPath.current !== path;
    // A watcher may supersede this read. Consume the reset only when applied.
    const resetView = isSwitch || pendingViewReset.current;

    const cached = isSwitch ? realCache.current.get(path) : undefined;
    if (cached) {
      setHistoryReadPath(null);
      // A cache hit is a real user access, so promote it in the bounded LRU.
      cacheRealData(realCache.current, path, cached);
      const apply = () => {
        // Status may have refreshed while this transition was queued.
        const latest = realCache.current.get(path) ?? cached;
        setRealData(latest);
        setWorkingSnapshot({ path, files: workingCache.current.get(path) ?? latest.working });
        syncBranch(latest);
        if (resetView) applyView();
      };
      startSwitch(apply);
      return () => { cancelled = true; };
    }

    if (resetView) {
      setSelectedCommit(null); setSelectedFile(null); setSelectedWorkingFile(null);
      setSelectedStash(null); setSelectedStashFile(null);
      setDetailOpen(false); setDetailClosing(false);
    }
    setHistoryReadPath(path);
    (async () => {
      try {
        setLoadError(null);
        const info = await openRepo(path);
        if (cancelled) return;
        if (!info.initialized) {
          const data: RealData = { path, initialized: false, hasHead: false, currentBranch: "",
            branches: [], trackingBranches: [], branchColors: createBranchColors([]), remotes: [], commits: [], working: [] };
          cacheRealData(realCache.current, path, data);
          applyWorkingStatusRef.current(path, []);
          setRealData(data);
          syncBranch(data);
          applyView();
          return;
        }
        const statusPromise = requestWorkingStatusRef.current(path, false, true);
        const branchesRead = loadBranches(path, true);
        const [historyBranches, remoteList, commitList, working] = await Promise.all([
          branchesRead,
          loadRemotes(path, branchesRead),
          loadHistory(path),
          statusPromise,
        ]);
        if (cancelled) return;
        attributeBranches(commitList, historyBranches);
        const colors = createBranchColors(historyBranches, realData?.path === path ? realData.branchColors : undefined,
          historyBranches.filter(branch => !branch.isRemote).map(branch => branch.name));
        const branchList = historyBranches.filter((b) => !b.isRemote)
          .map(branch => ({ ...branch, color: branchColor(branch.name, colors) }));
        // A watcher event may have produced a newer status while history loaded.
        const latestWorking = workingCache.current.get(path) ?? working;
        const data: RealData = { path, initialized: true, hasHead: info.has_head, currentBranch: info.current_branch,
          branches: branchList, trackingBranches: historyBranches.filter(b => b.isRemote), branchColors: colors, remotes: remoteList, commits: commitList, working: latestWorking };
        cacheRealData(realCache.current, path, data);
        if (cancelled) return;
        const apply = () => {
          setRealData(data);
          syncBranch(data);
          if (resetView) applyView();
        };
        if (isSwitch) startSwitch(apply); else apply();
      } catch (e) {
        if (!cancelled) setLoadError({ path, msg: String(e) });
      } finally {
        if (!cancelled) setHistoryReadPath(null);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, reloadTick]);

  const doCreateBranch = async (name: string, base: string, mode: DirtyMode = "carry") => {
    if (!activeProject) return;
    if (!canChangeBranchState()) return;
    setCreateBranchOpen(false);
    const p = activeProject.path;
    try {
      // Handle uncommitted changes first: stash them away, discard them, or (default)
      // let `checkout -b` carry them onto the new branch.
      if (mode === "stash") await stashWithSelectedIdentity(p, tf("GitKit: 新建分支 {0} 前的改动", name));
      else if (mode === "discard") await discardAll(p);
      await createBranch(p, name, base, true);
      setProjects((prev) => prev.map((pr) => pr.path === p ? { ...pr, branch: name } : pr));
      realCache.current.delete(p);
      if (activePathRef.current === p) {
        setCurrentBranch(name);
        if (mode !== "carry") setSelectedWorkingFile(null);
        pendingViewReset.current = true;
        setReloadTick((n) => n + 1);
      }
      toast.success(
        mode === "stash" ? tf("已储藏改动并创建分支 {0}", name)
        : mode === "discard" ? tf("已放弃改动并创建分支 {0}", name)
        : tf("已创建并切换到分支 {0}", name));
    } catch (e) { toast.error(tf("创建分支失败：{0}", e)); }
  };

  // Create a tag on the current HEAD and push it to origin — the release flow
  // that triggers the build CI. Keeps the dialog open if the name is rejected.
  const doCreateAndPushTag = async (name: string, message: string) => {
    if (!activeProject) return;
    const p = activeProject.path;
    const originUrl = remotes.find((r) => r.name === "origin")?.url ?? remotes[0]?.url ?? "";
    const resolved = await resolveRemoteAccount(originUrl, tx("推送标签"));
    if (!resolved) return; // account picker cancelled — don't create the tag either
    const ghAccount = resolved.account;
    setTagBusy(true);
    const tid = toast.loading(tf("正在创建并推送标签 {0}…", name));
    try {
      await createTag(p, name, message);
    } catch (e) {
      toast.error(tf("创建标签失败：{0}", e), { id: tid });
      setTagBusy(false);
      return;
    }
    realCache.current.delete(p);
    setReloadTick((n) => n + 1);
    try {
      await pushTag(p, name, ghAccount);
      toast.success(tf("标签 {0} 已创建并推送", name), { id: tid });
    } catch (e) {
      toast.error(tf("标签 {0} 已创建，但推送失败：{1}", name, e), { id: tid });
    } finally {
      setTagBusy(false);
      setTagDialogOpen(false);
    }
  };

  // ── stash: save working changes, then apply / drop saved entries ──
  const stashWithSelectedIdentity = (path: string, message: string) => {
    const identityId = resolveIdentityId(path, identities, defaultIdentityId);
    const identity = identities.find((i) => i.id === identityId);
    return stashPush(path, message, identity?.name, identity?.email);
  };
  // Open the stash dialog (optional title). Guard here so the button feedback
  // still happens even though the actual stash runs from the dialog.
  const requestStash = () => {
    if (!canChangeBranchState()) return;
    if (!activeProject || gitBusy || busyLabel) return;
    if (changesCount === 0) { toast(tx("没有可储藏的更改")); return; }
    setStashDialogOpen(true);
  };
  const doStash = async (message = "") => {
    if (!activeProject || gitBusy || busyLabel) return;
    const p = activeProject.path;
    setStashBusy(true);
    const tid = toast.loading(tx("正在储藏…"));
    try {
      await stashWithSelectedIdentity(p, message);   // empty → backend default ("GitKit stash")
      realCache.current.delete(p);
      if (activePathRef.current === p) {
        setStashListRead(null);
        setReloadTick((n) => n + 1);
      }
      setStashDialogOpen(false);
      toast.success(tx("已储藏当前更改"), { id: tid, action: {
        label: tx("查看储藏"),
        onClick: () => { if (activePathRef.current === p) openStashListRef.current(); },
      } });
    } catch (e) { toast.error(tf("储藏失败：{0}", e), { id: tid }); }
    finally { setStashBusy(false); }
  };
  const doStashApply = async ({ index, hash }: Stash) => {
    if (!canChangeBranchState()) return;
    if (!activeProject || !selectedStashListed || gitBusyRef.current || busyLabel || workingOperationRef.current) return;
    const p = activeProject.path;
    const label = tx("正在应用储藏…");
    workingOperationRef.current = true;
    workingMutationEpoch.current.set(p, (workingMutationEpoch.current.get(p) ?? 0) + 1);
    setBusyLabel(label);
    const tid = toast.loading(label);
    try {
      const { conflicts } = await stashApply(p, index, hash);
      if (conflicts.length > 0) {
        toast.warning(tf("恢复储藏时有 {0} 个文件发生冲突", conflicts.length), { id: tid,
          description: tx("原储藏已保留，请在工作区处理冲突。"),
          action: { label: tx("查看冲突"), onClick: () => {
            if (activePathRef.current === p) openOperationChangesRef.current();
          } },
        });
      } else {
        toast.success(tx("已恢复改动，原储藏已保留"), { id: tid });
      }
    } catch (e) {
      toast.error(tf("应用储藏失败：{0}", e), { id: tid });
    } finally {
      realCache.current.delete(p);
      workingMutationEpoch.current.set(p, (workingMutationEpoch.current.get(p) ?? 0) + 1);
      if (activePathRef.current === p) setReloadTick((n) => n + 1);
      scheduleWorkingStatusRef.current(p, true);
      workingOperationRef.current = false;
      setBusyLabel(null);
    }
  };
  const requestStashDrop = (entry: Stash) => {
    if (!activeProject || !selectedStashListed || gitBusy || busyLabel || confirmState) return;
    const p = activeProject.path;
    setConfirmState({
      title: tx("删除储藏"),
      message: tf("将删除储藏「{0}」。此操作不可撤销。", stashTitle(entry)),
      confirmLabel: tx("删除"),
      onConfirm: async () => {
        if (activePathRef.current !== p || gitBusyRef.current) throw new Error(tx("仓库已切换或正在执行其他 Git 操作，请重新检查"));
        try {
          await stashDrop(p, entry.index, entry.hash);
          realCache.current.delete(p);
          if (activePathRef.current === p) {
            stashDiffRequestRef.current++;
            setSelectedStash(null);
            setSelectedStashFile(null);
            setStashFilesRead(null);
            setStashListRead(null);
            setReloadTick((n) => n + 1);
          }
          toast.success(tf("已删除 stash@{{0}}", entry.index));
        } catch (e) {
          if (activePathRef.current === p) setStashListRetry((n) => n + 1);
          throw e;
        }
      },
    });
  };

  // GitHub multi-account picker. When a remote matches 2+ configured accounts,
  // remote-auth actions (push/pull/fetch/tag/PR) prompt to choose one, unless
  // this project has a remembered choice (ticked in the picker, managed in
  // 设置 › 项目配置). `chooseAccount` returns a promise the modal resolves;
  // `resolveRemoteAccount` wraps candidate selection + non-interactive fallback,
  // returning null only when the user cancels the picker.
  const [acctPicker, setAcctPicker] = useState<
    { action: string; accounts: GithubAccount[]; canRemember: boolean;
      resolve: (r: { account: GithubAccount; remember: boolean } | null) => void } | null
  >(null);
  const chooseAccount = (accounts: GithubAccount[], action: string, canRemember: boolean) =>
    new Promise<{ account: GithubAccount; remember: boolean } | null>(
      (resolve) => setAcctPicker({ action, accounts, canRemember, resolve }));
  const accountOptions = (remoteUrl: string) => {
    const accounts = matchGlabInstance(remoteUrl) ? [] : githubCandidates(remoteUrl);
    const key = activeProject?.path ?? "";
    const selected = accounts.length === 1 ? accounts[0] : accounts.find(a => a.id === loadProjectAccountId(key));
    return { accounts, selected, key };
  };
  const resolveRemoteAccount = async (
    remoteUrl: string,
    action: string,
  ): Promise<{ account?: GithubAccount } | null> => {
    const { accounts: cands, selected, key } = accountOptions(remoteUrl);
    if (selected) return { account: selected };
    if (cands.length >= 2) {
      const chosen = await chooseAccount(cands, action, !!key);
      if (!chosen) return null; // user cancelled
      if (chosen.remember && key) saveProjectAccountId(key, chosen.account.id);
      return { account: chosen.account };
    }
    return {};
  };

  // Pin the originating project, including any successfully created remote.
  // Retrying a failed local connection must not create a second remote repository.
  const [createRepoTarget, setCreateRepoTarget] = useState<{
    path: string; name: string; hasHead: boolean; created?: CreatedRemote;
  } | null>(null);
  const pendingCreatedRemotes = useRef(new Map<string, CreatedRemote>());
  const [createRepoBusy, setCreateRepoBusy] = useState(false);
  const createRepoBusyRef = useRef(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const doCreateRepoAndPush = async (selectedAccount: RepoAccount, name: string, isPrivate: boolean, description: string) => {
    if (!createRepoTarget || createRepoBusyRef.current || gitBusyRef.current || busyLabel) return;
    const target = createRepoTarget;
    const p = target.path;
    const account = target.created?.account ?? selectedAccount;
    createRepoBusyRef.current = true;
    setCreateRepoBusy(true);
    setBusyLabel(tx("正在连接远程仓库…"));
    const tid = toast.loading(tf("正在创建仓库 {0}…", name));
    try {
      const info = await openRepo(p);
      if (!info.initialized) throw new Error(tx("项目尚未初始化 Git，请重新点击推送。"));
      if (!target.created && (await loadRemotes(p)).length > 0) {
        setCreateRepoTarget(null);
        throw new Error(tx("项目已配置远程仓库，请重新点击推送。"));
      }
      const repo = target.created?.repo ?? await (account.provider === "gitlab"
        ? gitlabCreateRepo(account.url, name, isPrivate, description)
        : githubCreateRepo(account.url, account, name, isPrivate, description));
      const created = target.created ?? { account, repo, name, isPrivate, description };
      pendingCreatedRemotes.current.set(p, created);
      setCreateRepoTarget((current) => current?.path === p ? { ...current, created } : current);
      if (!repo.cloneUrl) throw new Error(tx("仓库已创建，但服务未返回有效的仓库地址，请到对应平台检查。"));
      toast.loading(tx("正在连接远程仓库…"), { id: tid });
      const origin = (await loadRemotes(p)).find((remote) => remote.name === "origin");
      if (origin && origin.url !== repo.cloneUrl) throw new Error(tx("origin 已指向其他仓库，请先在设置中核对远程地址。"));
      if (!origin) await gitRemoteAdd(p, "origin", repo.cloneUrl);
      pendingCreatedRemotes.current.delete(p);
      setCreateRepoTarget(null);
      const current = await openRepo(p);
      if (target.hasHead && current.has_head) {
        if (current.current_branch !== info.current_branch) throw new Error(tx("仓库状态已变化，请重新点击推送。"));
        toast.loading(tx("仓库已创建,正在推送…"), { id: tid });
        await push(p, account.provider === "gitlab" ? undefined : account);
        toast.success(tx("仓库已创建并推送"), { id: tid, description: repo.htmlUrl });
      } else {
        toast.success(tx("远程仓库已创建并连接；请先提交文件，再点击推送。"), { id: tid, description: repo.htmlUrl });
        if (activePathRef.current === p) { setWorkspaceTab("changes"); openDetail(); }
      }
    } catch (e) {
      toast.error(tf("创建 / 推送失败：{0}", e), { id: tid });
    } finally {
      realCache.current.delete(p);
      if (activePathRef.current === p) setReloadTick((n) => n + 1);
      createRepoBusyRef.current = false;
      setCreateRepoBusy(false);
      setBusyLabel(null);
    }
  };

  const requestInitRepo = () => {
    if (!activeProject || gitBusy || busyLabel || confirmState) return;
    const p = activeProject.path;
    setConfirmState({
      title: tx("初始化 Git 仓库"),
      message: `${tx("此项目尚未初始化 Git。是否在以下文件夹创建本地 Git 仓库？")}\n${p}\n\n${tx("初始化只创建 Git 管理目录，现有文件保持原样，不会自动提交或上传。完成后，再次点击推送可创建 GitHub / GitLab 远程仓库。")}`,
      confirmLabel: tx("同意并初始化"),
      danger: false,
      onConfirm: async () => {
        if (activePathRef.current !== p || gitBusyRef.current || busyLabel) {
          throw new Error(tx("仓库已切换或正在执行其他 Git 操作，请重新检查"));
        }
        setBusyLabel(tx("正在初始化 Git…"));
        try {
          const info = await initRepo(p);
          realCache.current.delete(p);
          workingCache.current.delete(p);
          setProjects((previous) => previous.map((project) => project.path === p
            ? { ...project, initialized: info.initialized, branch: info.current_branch } : project));
          if (activePathRef.current === p) {
            setCurrentBranch(info.current_branch);
            setRealData(null);
            setReloadTick((n) => n + 1);
          }
          toast.success(tx("Git 初始化完成，再次点击推送可创建远程仓库。"));
        } finally { setBusyLabel(null); }
      },
    });
  };

  const requestForcePush = async () => {
    if (!activeProject || !dataReady || switching || gitBusy || busyLabel || forcePushRequest) return;
    if (remotes.length === 0) { toast.error(tx("没有配置远程仓库，无法强制推送。")); return; }
    try {
      const target = await forcePushTarget(activeProject.path);
      const remoteUrl = remotes.find((r) => r.name === target.remote)?.url;
      if (!remoteUrl) throw new Error(tx("找不到当前分支的推送远端。"));
      const resolved = await resolveRemoteAccount(remoteUrl, tx("强制推送"));
      if (!resolved) return;
      setForcePushRequest({ path: activeProject.path, project: activeProject.name, branch: target.branch, ghAccount: resolved.account });
    } catch (e) { toast.error(String(e)); }
  };

  const requestUndo = async () => {
    if (!activeProject || !checkedOut || !dataReady || switching || gitBusy || busyLabel || undoChecking || confirmState) return;
    if (checkedOut.creation) {
      requestUndoBranchCreation(checkedOut.creation);
      return;
    }
    const p = activeProject.path;
    setUndoChecking(true);
    try {
      const preview = await undoCommitPreview(p);
      if (activePathRef.current !== p) return;
      if (preview.branch !== checkedOut.name || preview.head !== checkedOut.head) {
        throw new Error(tx("当前分支或最新提交已变化，请重新检查后再撤回"));
      }
      setConfirmState({
        title: tx("撤回最近一次提交"),
        message: `${tf("即将撤回 {0}：{1}", preview.head.slice(0, 7), preview.subject)}\n${tx("提交记录将被移除，文件改动保留在工作区并取消暂存。")}${preview.initial ? `\n${tx("这是初始提交，撤回后当前分支将暂时没有提交。")}` : ""}`,
        confirmLabel: tx("撤回到工作区"),
        onConfirm: async () => {
          if (activePathRef.current !== p || gitBusyRef.current || busyLabel) {
            throw new Error(tx("仓库已切换或正在执行其他 Git 操作，请重新检查"));
          }
          setBusyLabel(tx("正在撤回提交…"));
          try {
            await undoLastCommit(p, preview);
            realCache.current.delete(p);
            setSelectedCommit(null);
            setSelectedFile(null);
            setSelectedWorkingFile(null);
            setWorkspaceTab("changes");
            openDetail();
            setReloadTick((n) => n + 1);
            toast.success(tx("提交已撤回，改动已回到工作区"));
          } finally {
            setBusyLabel(null);
          }
        },
      });
    } catch (e) {
      toast.error(tf("撤回提交失败：{0}", e));
    } finally {
      setUndoChecking(false);
    }
  };

  const confirmForcePush = async (request: ForcePushRequest, preview: ForcePushPreview) => {
    if (gitBusy || busyLabel) throw new Error(tx("请等待当前 Git 操作完成"));
    setGitBusy("push");
    beginOperationDisplay({
      kind: "push", title: tx("正在强制推送…"),
      context: { project: request.project, path: request.path, branch: request.branch },
    });
    try {
      const backupRef = await forcePush(request.path, preview, request.ghAccount);
      realCache.current.delete(request.path);
      if (activePathRef.current === request.path) setReloadTick((n) => n + 1);
      setForcePushRequest(null);
      const description = tf("旧远端提交已备份到本地：{0}", backupRef);
      toast.success(tx("强制推送完成"), { description });
      settleOperationDisplay("success", tx("强制推送完成"), description);
    } catch (e) {
      settleOperationDisplay("error", tx("强制推送失败"), String(e));
      throw e;
    } finally {
      setGitBusy(null);
    }
  };

  // Fetch / pull / push. Each refreshes the repo afterwards (cache-busting reload).
  const choosingSyncAccount = useRef(false);
  const runGitAction = async (kind: "fetch" | "pull" | "push") => {
    if (!activeProject || !dataReady || switching || gitBusyRef.current || choosingSyncAccount.current || busyLabel || pullBusy || forcePushRequest || confirmState || createRepoTarget) return;
    if (!gitAvailable) {
      if (kind === "push") requestInitRepo();
      return;
    }
    const p = activeProject.path;
    const verbs = { fetch: tx("获取"), pull: tx("拉取"), push: tx("推送") } as const;
    if (remotes.length === 0) {
      if (kind === "push") {
        const created = pendingCreatedRemotes.current.get(p);
        setCreateRepoTarget({ path: p, name: created?.name ?? activeProject.name, hasHead, created });
        return;
      }
      toast.error(tf("没有配置远程仓库,无法{0}。可在设置中添加 GitHub 或 GitLab 账号后重试,或先手动 git remote add origin <url>。", verbs[kind]));
      return;
    }
    if (kind === "push" && !hasHead) {
      toast(tx("当前分支还没有提交，请先在工作区提交文件，再点击推送。"));
      setWorkspaceTab("changes"); openDetail();
      return;
    }
    const originUrl = remotes.find((r) => r.name === "origin")?.url ?? remotes[0]?.url ?? "";
    choosingSyncAccount.current = true;
    let resolved;
    let url = originUrl;
    try {
      if (kind === "push") url = (await readPushInfo(p).catch(() => null))?.accountUrl ?? "";
      if (activePathRef.current !== p) return;
      resolved = await resolveRemoteAccount(url, verbs[kind]);
    } catch (error) {
      toast.error(String(error));
      return;
    } finally {
      choosingSyncAccount.current = false;
    }
    if (!resolved || activePathRef.current !== p || gitBusyRef.current) return;
    gitBusyRef.current = kind;
    const ghAccount = resolved.account;
    const opId = crypto.randomUUID();
    gitOpId.current = opId;
    beginOperationDisplay({
      kind,
      title: tf("{0}中", verbs[kind]),
      context: { project: activeProject.name, path: p, branch: currentBranch },
    });
    setGitBusy(kind);
    setCancelling(false);
    const tid = `git-operation-${opId}`;
    let outcome: Exclude<OperationOutcome, "running"> = "success";
    let outcomeTitle = tf("{0}完成", verbs[kind]);
    let outcomePhase = tx("操作已完成");
    try {
      // A fetch also fast-forwards every local branch that is behind its
      // upstream; report what it did (and what it deliberately left alone).
      let detail: string | undefined;
      let needsAttention = false;
      let mergeUpstream: string | undefined;
      if (kind === "fetch") {
        const s = await fetchAll(p, ghAccount, opId, updateOperationProgress);
        const parts: string[] = [];
        if (s.synced.length) parts.push(tf("已同步 {0} 个分支：{1}", s.synced.length, s.synced.join("、")));
        if (s.dirtySkipped) parts.push(tx("当前分支有未提交更改,已跳过"));
        if (s.diverged.length) parts.push(tf("{0} 与远程有分叉,需手动合并", s.diverged.join("、")));
        detail = parts.join(" · ") || undefined;
        needsAttention = s.dirtySkipped || s.diverged.length > 0;
        // Only the checked-out branch can be merged from here; offer its upstream.
        const current = branches.find((b) => b.current);
        if (current && s.diverged.includes(current.name)) mergeUpstream = current.remote;
      } else if (kind === "pull") await pull(p, ghAccount, opId, updateOperationProgress);
      else await push(p, ghAccount);
      if (needsAttention) {
        // Not a clean success: something was left for the user to resolve.
        toast.warning(tf("{0}完成", verbs[kind]), {
          id: tid, description: detail,
          action: mergeUpstream ? { label: tx("去合并"), onClick: () => {
            if (activePathRef.current === p) openMergeDialogRef.current(mergeUpstream);
          } } : undefined,
        });
      } else if (kind !== "push") {
        // Push already reports success in the operation capsule and its dock control.
        toast.success(tf("{0}完成", verbs[kind]), { id: tid, description: detail });
      }
    } catch (e) {
      // A user cancel isn't a failure — dismiss quietly.
      if (isCancelled(e)) {
        outcome = "cancelled";
        outcomeTitle = tf("已取消{0}", verbs[kind]);
        outcomePhase = tx("操作已取消");
        toast(outcomeTitle, { id: tid });
      } else {
        outcome = "error";
        outcomeTitle = tf("{0}失败", verbs[kind]);
        const instance = matchGlabInstance(url);
        const hint = networkHint(instance ? "GitLab" : "GitHub", instance ?? ghAccount?.url ?? "", String(e));
        outcomePhase = hint ? hint + "\n" + String(e) : String(e);
        if (kind === "push" && activePathRef.current === p
          && /non-fast-forward|\(fetch first\)|tip of your current branch is behind/i.test(outcomePhase)) {
          setForcePushRequest({ path: p, project: activeProject.name, branch: currentBranch, ghAccount });
        }
      }
    } finally {
      // Cancellation can arrive after some refs have already changed.
      realCache.current.delete(p);
      if (activePathRef.current === p) setReloadTick((n) => n + 1);
      if (kind !== "push") {
        try {
          applyCheckSnapshot.current(await invoke<CheckSnapshot>("daily_check_reconcile"));
        } catch (error) {
          toast.error(tf("读取检查状态失败：{0}", error));
        }
      }
      setGitBusy(null);
      setCancelling(false);
      gitOpId.current = null;
      settleOperationDisplay(outcome, outcomeTitle, outcomePhase);
    }
  };

  // Cancel the in-flight fetch/pull. The backend kills its process tree, which
  // unwinds runGitAction's await into the isCancelled branch above.
  const cancelGitAction = async () => {
    const id = gitOpId.current;
    if (!id || cancelling) return;
    setCancelling(true);
    try {
      await cancelGitOp(id);
    } catch (e) {
      if (gitOpId.current !== id) return;
      setCancelling(false);
      toast.error(tf("取消失败：{0}", e));
    }
  };

  // Native scheduling keeps progressing while the WebView is suspended. Events
  // are hints; always reconcile with a snapshot on focus/reload to recover gaps.
  const [dailyCheck, setDailyCheckState] = useState<DailyCheck>(loadDailyCheck);
  const setDailyCheck = (c: DailyCheck) => { setDailyCheckState(c); saveDailyCheck(c); };
  const [checkSnapshot, setCheckSnapshot] = useState<CheckSnapshot | null>(null);
  const checkProgress = checkSnapshot?.progress ?? null;
  const checkBusy = checkProgress !== null;
  const [pullBusy, setPullBusy] = useState(false);
  const [updateRows, setUpdateRows] = useState<UpdateRow[] | null>(null);
  const [checkFocused, setCheckFocused] = useState(false);
  const [credentialRevision, setCredentialRevision] = useState(0);
  const glabInstances = useMemo(readGlabInstances, [credentialRevision]);
  useEffect(() => {
    const remotesChanged = () => {
      realCache.current.clear();
      setReloadTick(n => n + 1);
    };
    window.addEventListener("gitkit-remotes-changed", remotesChanged);
    return () => window.removeEventListener("gitkit-remotes-changed", remotesChanged);
  }, []);
  useEffect(() => {
    const credentialsChanged = () => setCredentialRevision((n) => n + 1);
    window.addEventListener("gitkit-credentials-changed", credentialsChanged);
    return () => window.removeEventListener("gitkit-credentials-changed", credentialsChanged);
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("glab_set_git_instances", { instanceUrls: glabInstances })
      .catch(error => toast.error(String(error)));
  }, [glabInstances]);
  const [mrNotifications, setMrNotifications] = useState(loadMrNotifications);
  const [reviewSound, setReviewSound] = useState(() => loadMrNotifications(REVIEW_SOUND_KEY));
  const [reviewTone, setReviewTone] = useState(loadReviewTone);
  const mrNotificationsRef = useRef(mrNotifications);
  mrNotificationsRef.current = mrNotifications;
  const saveReviewPreference = <T extends string | boolean,>(key: string, value: T, apply: (value: T) => void) => {
    try {
      localStorage.setItem(key, typeof value === "boolean" ? (value ? "on" : "off") : value);
      apply(value);
    } catch {
      toast.error(tx("无法保存通知设置，请重试"));
    }
  };
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("mr_set_notifications", { enabled: mrNotifications, sound: reviewSound ? reviewTone : null })
      .catch(error => toast.error(String(error)));
  }, [mrNotifications, reviewSound, reviewTone]);
  const mr = useMergeRequests({urls: glabInstances, credentialRevision, language});
  const worktreeVisible = detailOpen && viewChanges && mr.selectedId === null;
  useEffect(() => {
    const previous = workingPreviewContext.current;
    const entering = previous.path !== path || !previous.visible || previous.empty;
    workingPreviewContext.current = { path, visible: worktreeVisible, empty: activeWorking.length === 0 };
    if (!worktreeVisible || !path) return;
    const selected = selectedWorkingRef.current;
    // A watcher can report new contents with the same status. Only reload the affected preview.
    if (!entering && (!selected || workingSnapshot?.path !== path || !shouldRefreshWorkingFile(selected, workingSnapshot.changedPaths))) return;
    const sameSource = selected && activeWorking.find(file => workingFileKey(file) === workingFileKey(selected));
    const next = sameSource ?? activeWorking.find(file => file.path === selected?.path)
      ?? (entering ? activeWorking.find(file => !file.staged) ?? activeWorking[0] : undefined);
    if (selected || next) void selectWorkingFile(next ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workingSnapshot, path, worktreeVisible, activeWorking.length]);
  const [githubSelected, setGithubSelected] = useState(false);
  const openGithubInbox = useRef(() => {});
  openGithubInbox.current = () => { setGithubSelected(true); mr.openList(); };
  const linkedGithub = useMemo(() => loadGithubAccounts(), [credentialRevision]);
  const retryGithub = useCallback(() => {
    void invoke("github_review_retry").catch(error => toast.error(String(error)));
  }, []);
  const [githubCache, setGithubCache] = useState<GithubInboxAccount[]>([]);
  const githubAccounts = linkedGithub.map(({ url, login }) => githubCache.find(a =>
    a.url === url && a.login.toLowerCase() === login.toLowerCase()) ?? { url, login, items: null, error: null });
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let revision = 0;
    const read = async () => {
      const request = ++revision;
      try {
        const accounts = await invoke<GithubInboxAccount[]>("github_review_inbox");
        if (!disposed && request === revision) setGithubCache(accounts);
      } catch (cause) { if (!disposed) toast.error(String(cause)); }
    };
    const notices = listen<{title: string; description: string}>("github-review-notice", ({ payload }) => {
      if (!disposed && mrNotificationsRef.current) toast.info(payload.title, { description: translateNativeMessage(payload.description),
        action: { label: tx("查看待处理请求"), onClick: () => openGithubInbox.current() } });
    });
    const updates = listen("github-review-inbox-changed", () => { if (!disposed) void read(); });
    void Promise.all([notices, updates]).then(async () => {
      if (disposed) return;
      await invoke("github_review_configure", { accounts: linkedGithub.map(({ url, login }) => ({ url, login })),
        english: language === "en", enabled: mrNotifications });
      if (!disposed) await read();
    }).catch(error => { if (!disposed) toast.error(String(error)); });
    return () => { disposed = true; for (const sub of [notices, updates]) void sub.then(stop => stop()).catch(() => {}); };
  }, [linkedGithub, language, mrNotifications]);
  const githubNetworkError = githubAccounts.some(a => a.error && networkHint("GitHub", a.url, a.error));
  useEffect(() => {
    if (!githubNetworkError) return;
    window.addEventListener("focus", retryGithub);
    window.addEventListener("online", retryGithub);
    return () => { window.removeEventListener("focus", retryGithub); window.removeEventListener("online", retryGithub); };
  }, [githubNetworkError, retryGithub]);
  const inboxKey = mr.key;
  const inboxEnabled = mr.enabled;
  const inboxRef = useRef(mr);
  inboxRef.current = mr;
  const flushMrNotices = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!inboxEnabled || !mrNotifications) return;
    let disposed = false;
    const pending = new Map<string, MrNotificationNotice>();
    const displayed = new Set<string>();
    const present = (notice: MrNotificationNotice, id: string) => {
      const current = () => !disposed && mrNotificationsRef.current && inboxRef.current.key === inboxKey
        && inboxRef.current.byEpoch(notice.epoch);
      if (!current() || document.visibilityState !== "visible") return;
      pending.delete(id);
      const toastId = `gitlab-review-requested:${id}`;
      displayed.add(toastId);
      const forget = () => { displayed.delete(toastId); };
      toast.info(notice.title, { id: toastId, description: notice.description, duration: 10000,
        onDismiss: forget, onAutoClose: forget,
        action: { label: tx("查看合并请求"), onClick: () => {
          forget();
          const account = current();
          if (!account) return;
          setGithubSelected(false);
          setDiffExpanded(false);
          if (notice.count === 1 && account.snapshot?.items.some(item => item.id === notice.mrId)) {
            void inboxRef.current.select(notice.mrId, notice.epoch);
          } else inboxRef.current.backList();
        } },
      });
      void invoke("mr_ack_notification", { epoch: notice.epoch, noticeId: notice.noticeId }).catch(() => {
        // Rust still owns the timeout and system-notification fallback.
      });
    };
    const flush = () => {
      for (const [id, notice] of pending) {
        // Other hosts may have newer epochs before this one finishes connecting.
        if (Date.now() + 250 >= notice.expiresAt) pending.delete(id);
        else present(notice, id);
      }
    };
    flushMrNotices.current = flush;
    const registration = listen<MrNotificationNotice>("gitlab-review-requested", ({ payload }) => {
      if (disposed || inboxRef.current.key !== inboxKey || document.visibilityState !== "visible") return;
      pending.set(`${payload.epoch}:${payload.noticeId}`, payload);
      if (pending.size > 16) pending.delete(pending.keys().next().value!);
      flush();
    }).catch(() => undefined);
    return () => {
      disposed = true;
      flushMrNotices.current = undefined;
      displayed.forEach(id => toast.dismiss(id));
      void registration.then(unlisten => unlisten?.());
    };
  }, [inboxEnabled, inboxKey, mrNotifications]);
  useEffect(() => { flushMrNotices.current?.(); }, [mr.accounts]);
  const mrFiles = useMemo(() => mr.diffVersion ? mrCommitFiles(mr.diffVersion) : [], [mr.diffVersion, language]);
  const checkRevisionRef = useRef(-1);
  const completedCheckRef = useRef(0);
  const presentedCheckRef = useRef(0);
  const checkErrorRef = useRef("");
  const applyCheckSnapshot = useRef((_: CheckSnapshot) => {});
  applyCheckSnapshot.current = (snapshot) => {
    if (snapshot.revision < checkRevisionRef.current) return;
    checkRevisionRef.current = snapshot.revision;
    setCheckSnapshot(snapshot);
    setDailyCheckState((prev) => {
      if (prev.lastRun >= snapshot.config.lastRun) return prev;
      const next = { ...prev, lastRun: snapshot.config.lastRun };
      saveDailyCheck(next);
      return next;
    });
    if (snapshot.result && snapshot.result.id > completedCheckRef.current) {
      completedCheckRef.current = snapshot.result.id;
      realCache.current.clear();
      setReloadTick((n) => n + 1);
    }
    if (snapshot.persistenceError && snapshot.persistenceError !== checkErrorRef.current) {
      checkErrorRef.current = snapshot.persistenceError;
      toast.error(translateNativeMessage(snapshot.persistenceError));
    }
  };
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    let focusRevision = 0;
    const refresh = () => invoke<CheckSnapshot>("daily_check_reconcile").then((snapshot) => {
      if (!disposed) applyCheckSnapshot.current(snapshot);
    }).catch((error) => { if (!disposed) toast.error(tf("读取检查状态失败：{0}", error)); });
    const keep = (unlisten: () => void) => { if (disposed) unlisten(); else unlisteners.push(unlisten); };
    void listen<CheckSnapshot>("daily-check-state", ({ payload }) => {
      if (!disposed) applyCheckSnapshot.current(payload);
    }).then((unlisten) => { keep(unlisten); if (!disposed) void refresh(); })
      .catch((error) => { if (!disposed) toast.error(tf("监听检查状态失败：{0}", error)); });
    void getCurrentWindow().onFocusChanged(({ payload }) => {
      if (disposed) return;
      if (payload) setAppFocusRevision((value) => value + 1);
      const revision = ++focusRevision;
      setCheckFocused(false);
      if (payload) void refresh().then(() => { if (!disposed && revision === focusRevision) setCheckFocused(true); });
    }).then(keep).catch((error) => { if (!disposed) toast.error(tf("监听窗口状态失败：{0}", error)); });
    void getCurrentWindow().isFocused().then(async (focused) => {
      if (!focused || disposed || focusRevision !== 0) return;
      await refresh();
      if (!disposed && focusRevision === 0) setCheckFocused(true);
    }).catch((error) => { if (!disposed) toast.error(tf("读取窗口状态失败：{0}", error)); });
    return () => { disposed = true; unlisteners.forEach((unlisten) => unlisten()); };
  }, []);
  const checkProjectsKey = JSON.stringify(projects.filter((project) => project.initialized !== false).map(({ id, name, path }) => ({ id, name, path })));
  const mcpProjectsKey = JSON.stringify(projects.map(({ id, name, path, initialized }) => ({ id, name, path, initialized })));
  useEffect(() => {
    if (!isTauri()) return;
    const sync = () => {
      const repos: Pick<Project, "id" | "name" | "path" | "initialized">[] = JSON.parse(mcpProjectsKey);
      const workspace = {
        projects: repos.map(repo => {
          const id = resolveIdentityId(repo.path, identities, defaultIdentityId);
          return { ...repo, identity: identities.find(identity => identity.id === id) };
        }),
        credentials: { github: linkedGithub, preferences: loadPrefMap(ACCOUNT_PREFS) },
        gitlab: glabInstances,
      };
      void invoke<{ error?: string }>("mcp_sync", { workspace }).then(({ error }) => {
        window.dispatchEvent(new Event("gitkit-mcp-synced"));
        if (error) toast.error(tx("请在设置的 AI 菜单中检查 MCP 服务"), { description: error });
      }).catch(error => toast.error(tf("同步 MCP 仓库失败，{0}", error)));
    };
    sync();
    window.addEventListener("gitkit-identity-changed", sync);
    return () => window.removeEventListener("gitkit-identity-changed", sync);
  }, [mcpProjectsKey, identities, defaultIdentityId, linkedGithub, glabInstances]);
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<CheckSnapshot>("daily_check_configure", {
      config: dailyCheck,
      projects: JSON.parse(checkProjectsKey),
      credentials: {
        github: loadGithubAccounts(),
        preferences: loadPrefMap(ACCOUNT_PREFS),
      },
    }).then((snapshot) => applyCheckSnapshot.current(snapshot)).catch((error) => toast.error(tf("保存定时检查设置失败：{0}", error)));
  }, [dailyCheck.enabled, dailyCheck.time, dailyCheck.skipWeekends, checkProjectsKey, credentialRevision]);
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("daily_check_set_busy", { busy: !!gitBusy || !!busyLabel || pullBusy })
      .catch((error) => toast.error(tf("更新后台检查状态失败：{0}", error)));
  }, [gitBusy, busyLabel, pullBusy]);

  const showCheckResult = (result: CheckResult) => {
    presentedCheckRef.current = result.id;
    if (result.rows.length) {
      setSettingsOpen(false);
      setUpdateRows(result.rows.map((r) => ({ ...r, error: r.error ?? undefined, state: "idle" })));
    } else if (result.manual) toast.success(tx("所有项目都已是最新"));
    void invoke("daily_check_mark_viewed", { id: result.id })
      .catch((error) => toast.error(tf("保存已读状态失败：{0}", error)));
  };
  useEffect(() => {
    const result = checkSnapshot?.result ?? null;
    if (!result || presentedCheckRef.current === result.id || updateRows || pullBusy || gitBusy || busyLabel) return;
    // Re-evaluate after any dialog closes, without stacking automatic dialogs.
    const dialogs = document.querySelectorAll('[role="dialog"]');
    if (dialogs.length && !(dialogs.length === 1 && settingsOpen && result.manual)) return;
    if (shouldPresentCheck(result, checkFocused)) showCheckResult(result);
  });
  const runUpdateCheck = async () => {
    if (gitBusyRef.current || busyLabel || pullBusy) { toast(tx("请等待当前 Git 操作完成")); return; }
    try { await invoke("daily_check_now"); }
    catch (error) { toast.error(String(error)); }
  };

  // Apply the check's findings: a local fast-forward per project (the commits are
  // already fetched), reporting per project rather than failing the whole batch.
  const doPullUpdates = async (ids: string[]) => {
    if (!updateRows || pullBusy) return;
    setPullBusy(true);
    const resultId = checkSnapshot?.result?.id;
    const synced = new Map<string, string[]>();
    for (const id of ids) {
      const row = updateRows.find((r) => r.id === id);
      if (!row) continue;
      setUpdateRows((prev) => prev?.map((r) => r.id === id ? { ...r, state: "pulling", detail: undefined } : r) ?? null);
      try {
        const s = await syncLocal(row.path);
        synced.set(id, s.synced);
        const parts: string[] = [];
        if (s.synced.length) parts.push(tf("已快进 {0}", s.synced.join("、")));
        if (s.dirtySkipped) parts.push(tx("当前分支有未提交更改,已跳过"));
        if (s.diverged.length) parts.push(tf("{0} 与远程有分叉,需手动合并", s.diverged.join("、")));
        setUpdateRows((prev) => prev?.map((r) => r.id === id
          ? { ...r, state: s.synced.length ? "done" : "failed", detail: parts.join(" · ") || tx("没有可快进的分支") }
          : r) ?? null);
        realCache.current.delete(row.path);
      } catch (e) {
        setUpdateRows((prev) => prev?.map((r) => r.id === id ? { ...r, state: "failed", detail: String(e) } : r) ?? null);
      }
    }
    try {
      const snapshot = await invoke<CheckSnapshot>("daily_check_reconcile");
      applyCheckSnapshot.current(snapshot);
      const latest = snapshot.result;
      const current = new Map((latest?.rows ?? []).map((r) => [r.id, r]));
      if (latest && resultId !== undefined && latest.id === resultId) {
        setUpdateRows((prev) => prev?.map((r) => {
          const live = current.get(r.id);
          if (!ids.includes(r.id) || r.overview) return r;
          const next = { ...r, behind: live?.behind ?? [], dirty: live?.dirty ?? r.dirty,
            currentBranch: live?.currentBranch ?? r.currentBranch,
            error: live ? live.error ?? undefined : r.error };
          if (synced.has(r.id) && !synced.get(r.id)?.length && !next.behind.length) {
            return { ...next, state: "done" as const, detail: tx("所有项目都已是最新") };
          }
          return next;
        }) ?? null);
      }
    } catch (error) {
      toast.error(tf("读取检查状态失败：{0}", error));
    }
    // Homepage rows need their own current refs. Absence from a saved check
    // report does not mean an independently discovered update was resolved.
    await Promise.all(updateRows.filter((row) => row.overview && ids.includes(row.id)).map(async (row) => {
      try {
        const summary = await loadProjectOverview(row.path);
        setUpdateRows((previous) => previous?.map((currentRow) => currentRow.id === row.id && currentRow.path === row.path
          ? { ...currentRow, behind: summary.behindBranches, dirty: summary.changedFiles > 0,
            currentBranch: summary.currentBranch,
            ...(synced.has(row.id) && !summary.behindBranches.length
              ? { state: "done" as const, detail: tx("所有项目都已是最新") } : {}) }
          : currentRow) ?? null);
      } catch (error) {
        setUpdateRows((previous) => previous?.map((currentRow) => currentRow.id === row.id && currentRow.path === row.path
          ? { ...currentRow, state: "failed" as const, detail: String(error) } : currentRow) ?? null);
      }
    }));
    setPullBusy(false);
    setReloadTick((n) => n + 1);
  };

  const updateWorkingFiles = async (label: string, errorMessage: (error: unknown) => string, mutate: (path: string) => Promise<WorkingFile[]>) => {
    if (!activeProject || gitBusy || busyLabel || workingOperationRef.current) return false;
    const repoPath = activeProject.path;
    workingOperationRef.current = true;
    workingMutationEpoch.current.set(repoPath, (workingMutationEpoch.current.get(repoPath) ?? 0) + 1);
    setBusyLabel(label);
    try {
      const fresh = await mutate(repoPath);
      applyWorkingStatusRef.current(repoPath, fresh);
      return activePathRef.current === repoPath;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    } finally {
      workingMutationEpoch.current.set(repoPath, (workingMutationEpoch.current.get(repoPath) ?? 0) + 1);
      scheduleWorkingStatusRef.current(repoPath, true);
      workingOperationRef.current = false;
      setBusyLabel(null);
    }
  };

  const doStage = (files: string[], staged: boolean) => updateWorkingFiles(
    staged ? tx("正在暂存…") : tx("正在取消暂存…"),
    error => staged ? tf("暂存失败：{0}", error) : tf("取消暂存失败：{0}", error),
    repo => staged ? stageFiles(repo, files) : unstageFiles(repo, files));

  const openIgnoreMenu = (event: React.MouseEvent, file: string) => {
    const ignore = (directory: boolean) => {
      if (activePathRef.current !== path) return;
      void updateWorkingFiles(tx("正在添加忽略规则…"), error => tf("忽略失败：{0}", error),
        repo => ignoreUntracked(repo, file, directory));
    };
    const items: CtxItem[] = [{ label: tx("在此仓库忽略此文件"), Icon: EyeOff, onClick: () => ignore(false) }];
    const slash = file.lastIndexOf("/");
    if (slash > 0) items.push({ label: tf("忽略目录 {0}/", file.slice(0, slash)), Icon: Folder, onClick: () => ignore(true) });
    openCtx(event, items);
  };

  // Commit the reviewed index with the chosen identity (or repository config).
  const doCommit = async (message: string, files: WorkingFile[], identity: Identity | null) => {
    if (identities.length === 0) {
      openIdentitySettings();
      throw new Error(tx("请先在设置中配置提交者身份"));
    }
    if (!activeProject || gitBusy || busyLabel || workingOperationRef.current) throw new Error(tx("请等待当前 Git 操作完成"));
    const repoPath = activeProject.path;
    const revision = files[0]?.revision;
    if (!revision || files.some((file) => file.revision !== revision)) {
      scheduleWorkingStatusRef.current(repoPath, true);
      throw new Error(tx("暂存区已变化，请检查刷新后的改动再提交"));
    }
    workingOperationRef.current = true;
    workingMutationEpoch.current.set(repoPath, (workingMutationEpoch.current.get(repoPath) ?? 0) + 1);
    setBusyLabel(tx("提交中…"));
    try {
      const live = await openRepo(repoPath);
      if (live.current_branch !== currentBranch) {
        realCache.current.delete(repoPath);
        setReloadTick((n) => n + 1);
        throw new Error(tx("当前分支已变化，请检查刷新后的改动再提交"));
      }
      const snapshot = await gitCommit(repoPath, message, revision, identity?.name, identity?.email);
      // Advance the lane and its push count together, before the full reread.
      if (snapshot) {
        const { tip, ...committedBranch } = snapshot;
        setRealData((prev) => {
          if (!prev || prev.path !== repoPath) return prev;
          const color = branchColor(committedBranch.name, prev.branchColors);
          const branches = prev.branches.map((branch) => branch.name === committedBranch.name
            ? { ...branch, ...committedBranch, creation: undefined, color } : branch.current ? { ...branch, creation: undefined, current: false } : branch);
          if (!branches.some((branch) => branch.name === committedBranch.name)) branches.push({ ...committedBranch, color });
          const commits = tip && !prev.commits.some(c => c.fullHash === tip.fullHash)
            ? [tip, ...prev.commits] : prev.commits;
          return { ...prev, hasHead: true, currentBranch: committedBranch.name, branches, commits };
        });
        if (activePathRef.current === repoPath) setCurrentBranch(committedBranch.name);
      }
      realCache.current.delete(repoPath);
      if (activePathRef.current === repoPath) setReloadTick((n) => n + 1);
      toast.success(tf("已提交 {0} 个文件", workingFileCount(files)));
    } finally {
      workingMutationEpoch.current.set(repoPath, (workingMutationEpoch.current.get(repoPath) ?? 0) + 1);
      scheduleWorkingStatusRef.current(repoPath, true);
      workingOperationRef.current = false;
      setBusyLabel(null);
    }
  };

  // The local branch a commit can be "checked out & synced" to — the local
  // counterpart of a remote ref sitting on it (origin/X → X). Only meaningful for
  // remote-tip commits, which is exactly the "sync remote → local" case.
  const syncTargetOf = (commit: Commit): string | null => {
    for (const tag of commit.tags ?? []) {
      const rem = remoteRefName(tag, remoteNames);
      if (rem && branches.some((b) => b.name === rem)) return rem;
    }
    return null;
  };
  const doCheckoutSync = async (commit: Commit) => {
    if (!activeProject || gitBusy || busyLabel) return;
    if (!canChangeBranchState()) return;
    const branch = syncTargetOf(commit);
    if (!branch) { toast(tx("此提交没有可同步的本地分支")); return; }
    const tid = toast.loading(tf("正在检出并同步 {0}…", branch));
    try {
      await checkoutSync(activeProject.path, branch, commit.fullHash);
      setCurrentBranch(branch);
      setProjects((prev) => prev.map((p) => p.id === activeProjectId ? { ...p, branch } : p));
      realCache.current.delete(activeProject.path);
      pendingViewReset.current = true;
      setReloadTick((n) => n + 1);
      void invoke<CheckSnapshot>("daily_check_reconcile")
        .then((snapshot) => applyCheckSnapshot.current(snapshot))
        .catch((error) => toast.error(tf("读取检查状态失败：{0}", error)));
      toast.success(tf("已检出 {0} 并同步到 {1}", branch, commit.hash), { id: tid });
    } catch (e) { toast.error(tf("检出失败：{0}", e), { id: tid }); }
  };

  const runConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try { await confirmState.onConfirm(); setConfirmState(null); }
    catch (e) { toast.error(tf("操作失败：{0}", e)); }
    finally { setConfirmBusy(false); }
  };

  // Discard one file's working-tree changes (tracked → revert to HEAD; untracked
  // → delete from disk). Confirmed first — it's not undoable.
  const doDiscardFile = (file: string) => {
    if (!activeProject) return;
    const p = activeProject.path;
    const untracked = activeWorking.find((f) => f.path === file)?.status === "untracked";
    setConfirmState({
      title: untracked ? tx("删除未跟踪文件") : tx("丢弃更改"),
      message: untracked
        ? tf("将从磁盘删除未跟踪的 {0}。此操作不可撤销。", file)
        : tf("将把 {0} 恢复到 HEAD 版本,丢弃其所有未提交更改。此操作不可撤销。", file),
      confirmLabel: untracked ? tx("删除") : tx("丢弃"),
      onConfirm: async () => {
        await discardFile(p, file);
        if (selectedWorkingFile?.path === file) setSelectedWorkingFile(null);
        realCache.current.delete(p);
        setReloadTick((n) => n + 1);
        toast.success(untracked ? tf("已删除 {0}", file) : tf("已丢弃 {0} 的更改", file));
      },
    });
  };

  // Reset the whole working tree: revert tracked files + remove untracked ones.
  const doDiscardAll = () => {
    if (!activeProject) return;
    const p = activeProject.path;
    setConfirmState({
      title: tx("全部重置"),
      message: tx("将丢弃工作区的所有更改:已跟踪文件恢复到 HEAD,未跟踪文件被删除(reset --hard + clean -fd)。此操作不可撤销。"),
      confirmLabel: tx("全部重置"),
      onConfirm: async () => {
        await discardAll(p);
        setSelectedWorkingFile(null);
        realCache.current.delete(p);
        setReloadTick((n) => n + 1);
        toast.success(tx("已重置工作区"));
      },
    });
  };

  // The actual switch (from the dialog when dirty, or directly when clean).
  const performCheckout = async (branch: string, stash: boolean, remote: boolean) => {
    if (!activeProject || gitBusyRef.current || busyLabel) return;
    if (!canChangeBranchState()) return;
    const p = activeProject.path;
    const projectId = activeProject.id;
    setCheckoutTarget(null);
    beginOperationDisplay({
      kind: "other",
      title: tf("正在切换到 {0}…", branch),
      context: { project: activeProject.name, path: p, branch: currentBranch, target: branch },
    });
    setBusyLabel(tf("正在切换到 {0}…", branch));
    let outcome: Exclude<OperationOutcome, "running"> = "success";
    let outcomeTitle = tf("已切换到 {0}", branch);
    let outcomePhase = tx("工作区已更新");
    try {
      if (stash) await stashWithSelectedIdentity(p, tf("GitKit: 切换到 {0} 前的改动", branch));
      let localBranch = branch;
      if (remote) localBranch = await checkoutRemoteBranch(p, branch);
      else await checkoutBranch(p, branch);
      setProjects((prev) => prev.map((project) => project.id === projectId ? { ...project, branch: localBranch } : project));
      realCache.current.delete(p);
      if (activePathRef.current === p) {
        setCurrentBranch(localBranch);
        pendingViewReset.current = true;   // branch changed → reset to the new branch
        setReloadTick((n) => n + 1);
      }
      toast.success(stash ? tf("已储藏改动并切换到 {0}", localBranch) : tf("已切换到 {0}", localBranch));
      outcomeTitle = stash ? tf("已储藏并切换到 {0}", localBranch) : tf("已切换到 {0}", localBranch);
    } catch (e) {
      outcome = "error";
      outcomeTitle = tx("切换失败");
      outcomePhase = String(e);
    } finally {
      setBusyLabel(null);
      settleOperationDisplay(outcome, outcomeTitle, outcomePhase);
    }
  };

  // ── branch checkout ──
  // Clean tree → switch straight away (no confirm); dirty → ask (to offer stash).
  const requestCheckout = async (branch: string, remote = false) => {
    if (!isReal || !activeProject) { toast(tx("仅真实仓库支持切换分支")); return; }
    if (gitBusyRef.current || busyLabel) return;
    if (!canChangeBranchState()) return;
    if (branch === (remote ? checkedOut?.remote : currentBranch)) return;
    // git refuses to check out a branch that another worktree already holds.
    const wt = remote ? undefined : branches.find((b) => b.name === branch)?.worktree;
    if (wt) { toast(tf("分支 {0} 正被工作树占用：{1}", branch, wt)); return; }
    const repoPath = activeProject.path;
    const request = ++checkoutRequest.current;
    try {
      const dirty = await hasChanges(repoPath);
      if (request !== checkoutRequest.current || activePathRef.current !== repoPath || gitBusyRef.current) return;
      if (dirty) setCheckoutTarget({ path: repoPath, branch, remote, dirty });
      else await performCheckout(branch, false, remote);
    } catch (e) {
      if (request === checkoutRequest.current && activePathRef.current === repoPath) toast.error(String(e));
    }
  };
  const doCheckout = (stash: boolean) => {
    if (checkoutTarget && checkoutTarget.path === activePathRef.current) {
      void performCheckout(checkoutTarget.branch, stash, checkoutTarget.remote);
    }
  };

  // ── local-branch rename / delete (sidebar right-click) ──
  // Only local-only branches (no upstream) are renamable/deletable — a branch
  // already synced to a remote is left alone to avoid diverging from origin.
  const doRenameBranch = async (newName: string) => {
    if (!renameTarget || !activeProject) return;
    const b = renameTarget;
    const p = activeProject.path;
    setRenameTarget(null);
    const tid = toast.loading(tf("正在重命名 {0} → {1}…", b.name, newName));
    try {
      await renameBranch(p, b.name, newName);
      if (currentBranch === b.name) {
        setCurrentBranch(newName);
        setProjects((prev) => prev.map((pr) => pr.id === activeProjectId ? { ...pr, branch: newName } : pr));
      }
      // carry pinned / hidden membership over to the new name
      realCache.current.delete(p);
      setReloadTick((n) => n + 1);
      toast.success(tf("已重命名为 {0}", newName), { id: tid });
    } catch (e) { toast.error(tf("重命名失败：{0}", e), { id: tid }); }
  };

  const requestUndoBranchCreation = (creation: BranchCreation) => {
    const p = activeProject?.path;
    if (!p || activePathRef.current !== p || !dataReady || switching || gitBusyRef.current || busyLabel || confirmState || !canChangeBranchState()) return;
    const { name, switchTo } = creation;
    setConfirmState({
      title: tx("撤回分支创建"),
      message: switchTo
        ? tf("将切换到 {0} 并删除本地分支 {1}。未提交的改动会保留。", switchTo, name)
        : tf("将删除本地分支 {0}。", name),
      confirmLabel: tx("删除本地分支"), danger: true,
      onConfirm: async () => {
        if (activePathRef.current !== p || gitBusyRef.current) throw new Error(tx("仓库已切换或正在执行其他 Git 操作，请重新检查"));
        await runRepoMutation(p, tx("正在撤回分支创建…"), async () => {
          await undoBranchCreation(p, creation);
          if (switchTo) {
            setProjects((prev) => prev.map((project) => project.path === p ? { ...project, branch: switchTo } : project));
          }
          if (activePathRef.current === p) {
            if (switchTo) { setCurrentBranch(switchTo); pendingViewReset.current = true; }
          }
        });
        toast.success(tf("已删除分支 {0}", name));
      },
    });
  };

  const creationMenuItem = (creation: BranchCreation): CtxItem => ({
    label: tx("删除本地分支"), Icon: Trash2, danger: true, onClick: () => requestUndoBranchCreation(creation),
  });

  const requestDeleteBranch = (b: Branch) => {
    if (!isReal || !activeProject) { toast(tx("仅真实仓库支持删除分支")); return; }
    if (b.current) { toast(tx("无法删除当前所在分支,请先切换到其它分支")); return; }
    if (b.remote) { toast(tx("该分支已与远端同步,不可删除")); return; }
    setDeleteBranchTarget({ branch: b, force: false, worktree: b.worktree });
  };
  const runDeleteBranch = async () => {
    if (!deleteBranchTarget || !activeProject) return;
    const { branch: b, force, worktree } = deleteBranchTarget;
    const p = activeProject.path;
    setDeleteBranchBusy(true);
    // Once the worktree is gone the repo has already changed — every later exit
    // path (success or failure) has to refresh and stop re-attempting removal.
    let released = false;
    try {
      // git refuses to delete a branch held by a worktree — even with -D — so
      // release the worktree first. Confirmed in the dialog: this drops any
      // uncommitted work inside it.
      if (worktree) { await removeWorktree(p, worktree); released = true; }
      await deleteBranch(p, b.name, force);
      realCache.current.delete(p);
      setReloadTick((n) => n + 1);
      setDeleteBranchTarget(null);
      toast.success(tf("已删除分支 {0}", b.name));
    } catch (e) {
      const msg = String(e);
      if (released) {
        realCache.current.delete(p);
        setReloadTick((n) => n + 1);
      }
      // Branch listing can be stale (a worktree added since the last refresh) —
      // recover from the live error instead of dead-ending on it.
      const wt = released || !(e instanceof BranchInUseError) ? undefined : e.worktree;
      // `git branch -d` refuses an unmerged branch → escalate to a force confirm
      // rather than dead-ending, so the user can knowingly drop the commits.
      if (wt) {
        setDeleteBranchTarget({ branch: b, force, worktree: wt });
      } else if (!force && /not fully merged/i.test(msg)) {
        setDeleteBranchTarget({ branch: b, force: true });
      } else {
        if (released) setDeleteBranchTarget(null);
        toast.error(tf("删除失败：{0}", e));
      }
    } finally {
      setDeleteBranchBusy(false);
    }
  };

  const openOperationChanges = () => {
    mr.backWorkspace();
    setSelectedStash(null); setSelectedStashFile(null); setSelectedCommit(null);
    setWorkspaceTab("changes"); openDetail();
    const conflict = activeWorking.find((file) => file.status === "conflicted");
    if (worktreeVisible) void selectWorkingFile(conflict ?? null);
    else setSelectedWorkingFile(conflict ?? null);
  };
  openOperationChangesRef.current = openOperationChanges;
  const mergeSources = [...new Set([
    ...branches.filter((branch) => !branch.current).map((branch) => branch.name),
    ...remotes.flatMap((remote) => remote.branches.map((branch) => `${remote.name}/${branch}`)),
  ])];
  // Open the merge dialog, optionally preselecting a source (e.g. the upstream of
  // a diverged branch reported by a fetch).
  const openMergeDialog = (source?: string) => {
    if (path) realCache.current.delete(path);
    setReloadTick((n) => n + 1);
    setMergeInitialSource(source);
    setMergeOpen(true);
  };
  const openMergeDialogRef = useRef(openMergeDialog);
  openMergeDialogRef.current = openMergeDialog;
  const runRepoMutation = async (repoPath: string, label: string, action: () => Promise<void>) => {
    if (gitBusy || busyLabel || workingOperationRef.current) throw new Error(tx("请等待当前 Git 操作完成"));
    workingOperationRef.current = true;
    workingMutationEpoch.current.set(repoPath, (workingMutationEpoch.current.get(repoPath) ?? 0) + 1);
    setBusyLabel(label);
    try { await action(); }
    finally {
      workingMutationEpoch.current.set(repoPath, (workingMutationEpoch.current.get(repoPath) ?? 0) + 1);
      realCache.current.delete(repoPath);
      if (activePathRef.current === repoPath) {
        setReloadTick((n) => n + 1);
        setOperationRetry((n) => n + 1);
      }
      scheduleWorkingStatusRef.current(repoPath, true);
      workingOperationRef.current = false;
      setBusyLabel(null);
    }
  };
  const doLocalMerge = async (preview: LocalMergePreview) => {
    if (!activeProject) return;
    const repoPath = activeProject.path;
    const identityId = resolveIdentityId(repoPath, identities, defaultIdentityId);
    const identity = identities.find((item) => item.id === identityId);
    await runRepoMutation(repoPath, tx("正在合并…"), async () => {
      const result = await mergeLocal(repoPath, preview, identity?.name, identity?.email);
      if (activePathRef.current === repoPath) {
        setMergeOpen(false);
        if (result.status === "conflict") openOperationChanges();
      }
      if (result.status === "conflict") toast.warning(tf("合并遇到冲突：{0} 个文件待解决", result.operation?.conflicts.length ?? 0));
      else toast.success(result.status === "up-to-date" ? tx("当前分支已包含这些提交") : tf("已将 {0} 合并到 {1}", preview.source, preview.branch));
    });
  };
  const doContinueOperation = async (operation: RepositoryOperation, message: string, identity: Identity | null) => {
    const request = operationContinueRequest;
    if (!request || operation.kind !== request.kind) return;
    const repoPath = request.path, isCherryPick = request.kind === "cherry-pick";
    await runRepoMutation(repoPath, isCherryPick ? tx("正在继续 Cherry-pick…") : tx("正在完成合并…"), async () => {
      const remaining = isCherryPick
        ? await continueCherryPick(repoPath, operation.revision, identity?.name, identity?.email)
        : await continueMerge(repoPath, operation.revision, message, identity?.name, identity?.email);
      setOperationContinueRequest((current) => current === request ? null : current);
      if (isCherryPick && remaining) {
        if (activePathRef.current === repoPath) {
          setRepoOperation({ path: repoPath, value: remaining, error: "" });
          openOperationChanges();
        }
        toast.warning(tf("后续提交遇到冲突：{0} 个文件待解决", remaining.conflicts.length));
      } else {
        toast.success(isCherryPick ? tf("已完成 {0} 的 Cherry-pick", operation.branch) : tf("已完成 {0} 的合并", operation.branch));
      }
    });
  };
  const requestAbortOperation = async () => {
    if (!path || !recoverableOperation || !activeRepoOperation?.canAbort || busyLabel || gitBusy || workingOperationRef.current) return;
    const repoPath = path, kind = activeRepoOperation.kind;
    try {
      const operation = await loadRepoOperation(repoPath);
      if (operation?.kind !== kind || !operation.canAbort || activePathRef.current !== repoPath) {
        setOperationRetry((n) => n + 1); return;
      }
      const isCherryPick = kind === "cherry-pick";
      setConfirmState({
        title: isCherryPick ? tx("中止 Cherry-pick") : tx("中止合并"),
        confirmLabel: isCherryPick ? tx("确认中止 Cherry-pick") : tx("确认中止合并"), danger: true,
        message: isCherryPick
          ? tf("将中止 {0} 的本次 Cherry-pick 序列，返回开始 Cherry-pick 前的状态，并撤销冲突解决期间对已跟踪文件的改动。请先另行保存需要保留的编辑。", operation.branch)
            + "\n\n" + tx("中止失败时会保留当前状态并显示原因。")
          : tf("将中止 {0} 的当前合并，撤销本次合并及冲突解决期间对已跟踪文件的改动。请先另行保存需要保留的编辑。", operation.branch)
            + "\n\n" + tx("如果合并由其他工具发起，合并前未提交改动的恢复取决于 Git。中止失败时会保留当前状态并显示原因。"),
        onConfirm: () => runRepoMutation(repoPath, isCherryPick ? tx("正在中止 Cherry-pick…") : tx("正在中止合并…"), async () => {
          if (isCherryPick) await abortCherryPick(repoPath, operation.revision);
          else await abortMerge(repoPath, operation.revision);
          toast.success(isCherryPick ? tf("已中止 {0} 的 Cherry-pick", operation.branch) : tf("已中止 {0} 的合并", operation.branch));
        }),
      });
    } catch (e) { toast.error(tf("检查 Git 操作状态失败：{0}", e)); }
  };
  const runConflictTool = async () => {
    if (!path || !recoverableOperation || !activeRepoOperation) return;
    const repoPath = path, revision = activeRepoOperation.revision, isCherryPick = activeRepoOperation.kind === "cherry-pick";
    try {
      await runRepoMutation(repoPath, tx("正在处理冲突…"), () => mergeTool(repoPath, revision));
      toast.success(isCherryPick ? tx("冲突工具已关闭，请检查暂存内容后继续 Cherry-pick。") : tx("冲突工具已关闭，请检查暂存内容后继续合并。"));
    } catch (e) { toast.error(tf("打开冲突工具失败：{0}", e)); }
  };

  const requestCherryPick = (commit: Commit) => {
    if (activeProject && canChangeBranchState()) setCherryTarget({ path: activeProject.path, commit });
  };
  // Preflight first: predict conflicts without mutating the repo. Clean → apply
  // straight away; conflict → open the confirm dialog and let the user decide.
  const doCherryPick = async (target: string) => {
    if (!cherryTarget || activePathRef.current !== cherryTarget.path) return;
    const { path: repoPath, commit: c } = cherryTarget;
    const request = ++cherryPreflightRequest.current;
    setCherryTarget(null);
    try {
      const conflicts = await cherryPickPreflight(repoPath, c.fullHash, target);
      if (request !== cherryPreflightRequest.current || activePathRef.current !== repoPath) return;
      if (conflicts.length === 0) { await runCherryPick(repoPath, c, target, false); return; }
      setCherryConflict({ path: repoPath, commit: c, target, files: conflicts });
    } catch (e) {
      if (request === cherryPreflightRequest.current && activePathRef.current === repoPath) toast.error(tf("Cherry-pick 预检失败：{0}", e));
    }
  };
  // Actually run the cherry-pick (optionally routing conflicts to Kaleidoscope)
  // and reflect whatever state it lands in.
  const runCherryPick = async (repoPath: string, c: Commit, target: string, useKaleidoscope: boolean) => {
    try {
      await runRepoMutation(repoPath, tx("正在 Cherry-pick…"), async () => {
        const res = await cherryPick(repoPath, c.fullHash, target, useKaleidoscope);
        if (activePathRef.current === repoPath) {
          if (target && target !== currentBranch) { setCurrentBranch(target); pendingViewReset.current = res.status === "clean"; }
          if (res.status !== "clean") openOperationChanges();
        }
        if (res.status === "conflict") toast.warning(tf("Cherry-pick 遇到冲突：{0} 个文件待解决", res.conflicts.length));
        else if (res.status === "resolved") toast.warning(tx("冲突已解决并暂存，请检查内容后继续 Cherry-pick。"));
        else toast.success(tf("已 Cherry-pick {0} 到 {1}", c.hash, target));
      });
    } catch (e) { toast.error(tf("Cherry-pick 失败：{0}", e)); }
  };

  // Create merge/pull request.
  const prRemote = remotes.find(remote => remote.name === "origin") ?? remotes[0];
  const prUrl = prRemote?.url ?? "";
  const prContext = JSON.stringify([path, prUrl, currentBranch]);
  const [prSession, setPrSession] = useState<{ context: string; accountId?: string; chooseSource?: boolean; source?: string; target?: string } | null>(null);
  useEffect(() => { setPrSession(null); }, [prContext]);
  const currentPRContext = useRef(prContext);
  currentPRContext.current = prContext;
  const accountChoice = prSession?.context === prContext ? prSession.accountId : undefined;
  const prConnection = useMemo<RequestConnection | null>(() => {
    if (!prUrl || !path) return null;
    const cli = matchGlabInstance(prUrl, glabInstances);
    if (cli && requestRepository(prUrl, cli)) return { provider: "gitlab", instanceUrl: cli, remoteUrl: prUrl, useGlab: true };
    const accounts = githubCandidates(prUrl);
    const account = accounts.find(a => a.id === accountChoice) ?? accounts.find(a => a.id === loadProjectAccountId(path)) ?? (accounts.length === 1 ? accounts[0] : null);
    return account ? { provider: "github", instanceUrl: account.url, ghAccount: account, remoteUrl: prUrl } : null;
  }, [prUrl, path, accountChoice, credentialRevision, glabInstances]);
  const latestConnection = useRef(prConnection);
  latestConnection.current = prConnection;
  const stillHere = () => currentPRContext.current === prContext && latestConnection.current === prConnection;
  const reviewRefreshes = useRef(new Map<string, { queued: boolean; promise: Promise<void> }>());
  const refreshReviewRemote = useCallback((repoPath: string, remote: Remote, ghAccount: GhAccount | null) => {
    const key = JSON.stringify([repoPath, remote.name, remote.url]);
    const previous = reviewRefreshes.current.get(key);
    if (previous?.queued) return previous.promise;

    // A new request can finish while Git is fetching. Queue one more read so
    // the later change is observed, and batch signals that arrive before it starts.
    const ready = previous?.promise.catch(() => {}) ?? Promise.resolve();
    const refresh = { queued: true, promise: ready.then(async () => {
      refresh.queued = false;
      await invoke("git_refresh_remote_branches", {
        path: repoPath, remote: remote.name, expectedUrl: remote.url, ghAccount,
      });
      realCache.current.delete(repoPath);
      if (activePathRef.current === repoPath) setReloadTick(n => n + 1);
    }).finally(() => {
      if (reviewRefreshes.current.get(key) === refresh) reviewRefreshes.current.delete(key);
    }) };
    reviewRefreshes.current.set(key, refresh);
    return refresh.promise;
  }, []);
  const currentRequest = useBranchRequest(prConnection, hasHead ? currentBranch : "");
  const laneRequestBranches = useMemo(() =>
    lanesBranches.filter((b) => !b.isRemote).map((b) => ({ name: b.name, head: b.head })), [lanesBranches]);
  const laneInbox = prConnection?.provider === "gitlab"
    ? mr.accounts.find(account => account.url === prConnection.instanceUrl.replace(/\/+$/, "")) : undefined;
  const { requests: laneRequests, refresh: refreshLaneRequest } = useLaneRequests(hasHead ? prConnection : null, laneRequestBranches,
    laneInbox?.snapshot?.items, laneInbox?.url ?? null, (connection, request) => {
      if (!path || !prRemote || activePathRef.current !== path || latestConnection.current !== connection) return;
      if (request.source === currentBranch) currentRequest.refresh();
      void refreshReviewRemote(path, prRemote, connection.ghAccount ?? null).catch(error => {
        if (activePathRef.current === path) toast.warning(tx("远端分支刷新失败"), { description: String(error) });
      });
    });
  const requestSettingsSection = useMemo(() => prConnection?.provider
    ?? (requestRepository(prUrl, "https://github.com") || (prUrl && githubCandidates(prUrl).length) ? "github" : "gitlab"),
    [prConnection, prUrl, credentialRevision]);
  const term = requestSettingsSection === "github" ? tx("拉取请求") : tx("合并请求");
  const openRequest = async (item: PlatformRequest) => {
    if (!prConnection || !stillHere()) return;
    if (laneInbox) {
      const snapshot = laneInbox.snapshot?.items.some(row => row.id === item.id) ? laneInbox.snapshot
        : await mr.refreshAccount(laneInbox.url).catch(() => null);
      if (!stillHere() || latestConnection.current !== prConnection) return;
      if (snapshot?.items.some(row => row.id === item.id)) {
        setDiffExpanded(false); await mr.select(item.id, snapshot.epoch); return;
      }
    }
    await openPlatformRequest(item.url, prConnection.instanceUrl, prConnection.provider);
  };
  const openRequestSettings = () => { setSettingsSection(requestSettingsSection); setSettingsOpen(true); };
  const requestCreatePR = async (chooseSource = false, source?: string, target?: string) => {
    if (!path || !prRemote) return;
    if (!prConnection) {
      const accounts = githubCandidates(prUrl);
      if (accounts.length > 1) {
        const choice = await chooseAccount(accounts, term, true);
        if (!choice || !stillHere()) return;
        if (choice.remember) saveProjectAccountId(path, choice.account.id);
        setPrSession({ context: prContext, accountId: choice.account.id, chooseSource, source, target });
      } else {
        openRequestSettings();
      }
      return;
    }
    if (!chooseSource && !source && currentRequest.data?.requests.length === 1) {
      try { await openRequest(currentRequest.data.requests[0]); }
      catch (error) { toast.error(tf("打开请求失败：{0}", error)); }
      return;
    }
    currentRequest.refresh();
    setPrSession({ context: prContext, accountId: accountChoice, chooseSource, source, target });
  };
  const doCreatePR = async (source: string, target: string, title: string, description: string, publish: boolean) => {
    if (!prConnection || !prRemote || !path || !stillHere()) return false;
    const head = branches.find(b => b.name === source)?.head;
    const live = await lookupBranchRequest({ ...prConnection, source });
    if (!stillHere()) return false;
    const existing = live.requests.find(item => item.target === target);
    if (existing) { await openRequest(existing); currentRequest.refresh(); return true; }
    if (publish) {
      await runRepoMutation(path, tf("正在推送 {0}…", source), () => invoke("push_request_branch", {
        path, remote: prRemote.name, remoteUrl: prUrl, source, expectedHead: head, ghAccount: prConnection.ghAccount ?? null,
      }));
      if (!stillHere()) return false;
    }
    let item: PlatformRequest;
    try { item = await createPullRequest({ ...prConnection, source, target, title, description }); }
    catch (error) {
      if (publish) throw new Error(tf("分支已推送，请核对请求的创建结果：{0}", error));
      throw error;
    }
    if (stillHere()) {
      currentRequest.refresh();
      toast.success(tf("已创建{0}", term), { description: item.title });
      try { await openRequest(item); }
      catch (error) { toast.error(tf("打开请求失败：{0}", error)); }
    }
    return true;
  };

  const handleSelectProject = (id: string) => {
    mr.backWorkspace();
    setActiveProjectId(id);
  };

  // Open a repo at `repoPath` as a project tab (reused by "open" and "clone").
  // Switches to it if already open; otherwise adds a new tab. Returns the info.
  const openRepoAsProject = async (repoPath: string): Promise<RepoInfo> => {
    const info = await openRepo(repoPath);
    const existing = projects.find((p) => p.path === info.path);
    if (existing) {
      realCache.current.delete(info.path);
      setProjects((previous) => previous.map((project) => project.id === existing.id
        ? { ...project, initialized: info.initialized, branch: info.current_branch } : project));
      setActiveProjectId(existing.id);
      setReloadTick((n) => n + 1);
      return info;
    }
    const palette = ["#6b6bff", "#34d399", "#f59e0b", "#60a5fa", "#f472b6", "#22d3ee"];
    const id = "real-" + Date.now();
    const proj: Project = {
      id, name: info.name, branch: info.current_branch,
      color: palette[projects.length % palette.length], changes: 0, path: info.path, initialized: info.initialized,
    };
    setProjects((prev) => [...prev, proj]);
    setActiveProjectId(id);
    return info;
  };

  const handleOpenNew = async () => {
    try {
      const folder = await pickRepoFolder(tx("选择一个项目文件夹"));
      if (!folder) return;
      const info = await openRepoAsProject(folder);
      toast.success(tf("已打开项目：{0}", info.name));
    } catch (e) {
      toast.error(tf("打开失败：{0}", e));
    }
  };

  useStatusMenu(language, {
    hasProjects: projects.some(project => project.initialized !== false),
    busy: !!gitBusy || !!busyLabel || pullBusy,
    progress: checkProgress,
  }, action => {
    // The native menu has already restored the window. Never replace a draft
    // or stack another dialog over the one the user left open.
    if (settingsOpen && action === "settings") return;
    if (document.querySelector('[role="dialog"]')) {
      toast(tx("请先关闭当前对话框"));
      return;
    }
    switch (action) {
      case "open":
        if (!gitBusyRef.current && !busyLabel && !pullBusy) void handleOpenNew();
        break;
      case "check":
        if (!checkBusy) void runUpdateCheck();
        break;
      case "mcp":
        setSettingsSection("ai");
        setSettingsOpen(true);
        break;
      case "settings":
        openIdentitySettings();
        break;
    }
  });

  // Called by CloneDialog once the clone lands: open the fresh repo as a project.
  const handleCloneDone = async (clonedPath: string) => {
    setCloneOpen(false);
    try {
      await openRepoAsProject(clonedPath);
    } catch (e) {
      toast.error(tf("打开克隆的仓库失败：{0}", e));
    }
  };

  const stashFilesCurrent = stashFilesRead?.path === path && stashFilesRead?.hash === selectedStash?.hash ? stashFilesRead : null;
  const stashActionsAvailable = selectedStashListed && !switching && !gitBusy && !busyLabel && !stashBusy && !confirmState;
  const worktreeUnavailable = errored ? loadError?.msg || tx("读取仓库失败")
    : !gitAvailable ? tx("此项目尚未初始化 Git") : undefined;
  const compactWorkspace = viewChanges ? changesCount === 0 || !!worktreeUnavailable
    : workspaceTab === "stashes" && stashEntries?.length === 0 && !stashSnapshot?.error;
  const operationMessage = activeRepoOperation ? tx("仓库有未完成的操作。解决冲突并暂存后，通过上方操作栏继续；普通提交草稿会保留。")
    : !operationKnown ? (repoOperation?.path === path && repoOperation?.error
      ? tf("无法读取仓库操作状态：{0}", translateNativeMessage(repoOperation.error)) : tx("正在检查 Git 操作状态…")) : undefined;
  const detailPanel = (detailOpen || detailClosing) && dataReady ? (
              <div ref={detailPanelRef} className={`gk-detail-panel absolute top-0 bottom-0 right-0 flex flex-col overflow-hidden ${detailOpen ? "gk-panel-in" : "gk-panel-out"}`}
                data-tracing={!!fileTrace} data-workspace={workspaceTab || undefined} data-compact={compactWorkspace || undefined}
                onAnimationEnd={event => {
                  if (event.target === event.currentTarget && event.animationName === "gk-panel-out" && !detailOpen) {
                    setDetailClosing(false); setFileTrace(null);
                  }
                }}
                style={{ width: workspaceTab ? undefined : "min(1120px, 100%)", background: theme.bgPanel,
                  "--gk-detail-hover": theme.rowHover,
                  // Above the timeline's hover popovers (ref chips use z-index 50),
                  // so an expanded branch-ref overlay never bleeds over the panel.
                  zIndex: 60,
                  borderTopLeftRadius: 12,
                  borderBottomLeftRadius: 12,
                  borderLeft: `1px solid ${theme.border}`,
                  boxShadow: theme.isDark ? "-12px 0 34px rgba(0,0,0,0.32)" : "-12px 0 34px rgba(0,0,0,0.10)" } as React.CSSProperties}>
                <div className="flex-shrink-0 flex items-center gap-1 px-2.5 py-2"
                  style={{ borderBottom: `1px solid ${theme.border}`, ...glassStyle(theme) }}>
                  {fileTrace ? <>
                    <button type="button" data-gk-exit-trace onClick={exitFileTrace} className="gk-detail-icon flex items-center gap-1.5 px-2 py-1 text-xs cursor-pointer" style={{ color: theme.textMuted, borderRadius: R - 3 }}>
                      <ChevronLeft size={14} />{tx("退出追溯")}
                    </button><span className="text-xs font-medium ml-2" style={{ color: theme.text }}>{tx("文件追溯")}</span>
                  </> : workspaceTab ? <>
                    <h2 className="lk-workspace-title"><FolderGit2 size={17} aria-hidden="true" />{tx("工作区")}</h2>
                    <WorkspaceDrawerTabs tab={workspaceTab} changes={worktreeUnavailable ? undefined : changesCount}
                      stashes={stashEntries?.length} onChange={setWorkspaceTab} />
                  </>
                    : selectedCommit && !selectedStash ? <span className="text-xs px-2 py-1" style={{ color: theme.textMuted }}>{tx("提交详情")}</span> : <button {...press(closeDetail)}
                    className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium cursor-pointer"
                    style={{ color: theme.textMuted, borderRadius: R - 3 }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = theme.inputBg; e.currentTarget.style.color = theme.text; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = theme.textMuted; }}>
                    <ChevronLeft size={14} /> {tx("返回")}
                  </button>}
                  <div className="flex-1" />
                  {workspaceTab && !fileTrace && <div className="lk-workspace-location">
                    <span title={activeProject?.name}>{activeProject?.name}</span>
                    {currentBranch && <><GitBranch size={13} aria-hidden="true" /><bdi title={currentBranch}>{currentBranch}</bdi></>}
                  </div>}
                  <button {...press(closeDetail)} className="p-1.5 cursor-pointer" aria-label={workspaceTab ? tx("关闭工作区") : tx("关闭提交详情")} title={tx("关闭")}
                    style={{ color: theme.textMuted, borderRadius: R - 3 }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = theme.inputBg)}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
                    <X size={14} />
                  </button>
                </div>
                <div key={workspaceTab ?? selectedCommit?.hash ?? "empty"} className="flex-1 flex overflow-hidden gk-detail-in"
                  role={workspaceTab ? "tabpanel" : undefined} id={workspaceTab ? "lk-workspace-tab-panel" : undefined}
                  aria-labelledby={workspaceTab ? `lk-workspace-tab-${workspaceTab}` : undefined}>
                  {viewChanges ? (
                    <>
                      <ChangesPanel key={path} files={activeWorking} selectedFile={selectedWorkingFile}
                        onFileSelect={selectWorkingFile}
                        currentBranch={currentBranch}
                        identities={identities} defaultIdentityId={defaultIdentityId}
                        projectKey={path ?? ""}
                        onCommit={doCommit}
                        onConfigureIdentity={openIdentitySettings}
                        unavailable={worktreeUnavailable} operationMessage={operationMessage}
                        busy={!!gitBusy || !!busyLabel || confirmBusy}
                        onStage={(files) => doStage(files, true)}
                        onUnstage={(files) => doStage(files, false)}
                        onIgnore={openIgnoreMenu}
                        onDiscard={doDiscardFile}
                        onDiscardAll={doDiscardAll}
                        />
                      {!worktreeUnavailable && changesCount > 0 && (selectedWorkingFile ? (
                        <WorkingFileDiff file={selectedWorkingFile} repoPath={isReal ? path ?? "" : ""} />
                      ) : (
                        <WorkspaceMessage icon={<FileText />} title={tx("选择一个文件查看差异")} />
                      ))}
                    </>
                  ) : workspaceTab === "stashes" ? (
                    stashSnapshot?.error ? <div className="lk-stash-placeholder" role="alert">
                      <span>{tf("读取储藏失败：{0}", stashSnapshot.error)}</span>
                      <button type="button" className="gk-detail-icon" onClick={() => {
                        setStashListRead(null);
                        setStashListRetry((n) => n + 1);
                      }}>{tx("重试")}</button>
                    </div> : !stashEntries ? <div className="lk-stash-placeholder" role="status" aria-busy="true">
                      <Skeleton width={150} height={14} color={theme.rowHover} />
                      <span>{tx("正在读取储藏…")}</span>
                    </div> : stashEntries.length === 0 ? <WorkspaceMessage icon={<Layers />} title={tx("暂无储藏")}
                      description={tx("在更多操作中选择「储藏改动」保存工作区。")} /> : <>
                      <StashList entries={stashEntries} selected={selectedStash} onSelect={(entry) => { void openStash(entry); }} />
                      {selectedStash ? <StashDetail stash={selectedStash} files={selectedStash.files}
                        selectedFile={selectedStashFile} onFileSelect={selectStashFile} onExpand={openExpandedDiff}
                        repoPath={path ?? ""} branch={currentBranch} stale={!selectedStashListed}
                        filesLoading={!!stashFilesCurrent && !stashFilesCurrent.error} filesError={stashFilesCurrent?.error}
                        canApply={stashActionsAvailable && hasHead && operationKnown && !activeRepoOperation}
                        canDrop={stashActionsAvailable} onRetry={() => { void openStash(selectedStash); }}
                        onApply={() => { void doStashApply(selectedStash); }} onDrop={() => requestStashDrop(selectedStash)} />
                        : <div className="lk-stash-placeholder"><Layers size={23} aria-hidden="true" />
                          <span>{tx("选择一条储藏查看改动")}</span>
                        </div>}
                    </>
                  ) : selectedCommit ? (
                    <>
                    <div className="flex-1 min-w-0 min-h-0" style={{ display: fileTrace ? "none" : "flex" }} aria-hidden={!!fileTrace}>
                    <CommitDetail commit={selectedCommit} selectedFile={selectedFile}
                      onFileSelect={selectDetailFile}
                      onExpand={openExpandedDiff}
                      repoPath={isReal ? path ?? "" : ""}
                      filesLoading={!!commitFilesReading && commitFilesReading.path === path && commitFilesReading.hash === selectedCommit.fullHash}
                      onRevealFile={isReal ? revealCommitFile : undefined}
                      onTrace={isReal && selectedFile ? () => {
                        setDiffExpanded(false); setFileTrace({ anchor: selectedCommit.fullHash, file: selectedFile.path });
                        requestAnimationFrame(() => detailPanelRef.current?.querySelector<HTMLButtonElement>("[data-gk-exit-trace]")?.focus());
                      } : undefined}
                      onCherryPick={isReal ? () => requestCherryPick(selectedCommit) : undefined}
                      checkoutBranch={isReal ? syncTargetOf(selectedCommit) : null}
                      onCheckout={isReal ? () => doCheckoutSync(selectedCommit) : undefined} />
                    </div>
                    {fileTrace && isReal && path && <FileTracePanel key={`${path}:${fileTrace.anchor}:${fileTrace.file}`}
                      repoPath={path} anchor={selectedCommit} filePath={fileTrace.file} branch={currentBranch}
                      expanded={diffExpanded} initialPosition={diffExpandPositionRef.current} onExpand={openExpandedDiff} onCloseExpanded={closeExpandedDiff}
                      onRevealFile={revealCommitFile} />}
                    </>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center gap-2"
                      style={{ background: theme.bgPanel, color: theme.textFaint }}>
                      <GitCommit size={30} opacity={0.18} />
                      <span className="text-xs">{tx("选择一个提交查看详情")}</span>
                    </div>
                  )}
                </div>
              </div>
  ) : null;

  const confirmedReviews = useMemo(() => new Map<string, { instance: string; summary: MrSummary; refreshed: Set<string> }>(), [mr.key]);
  const syncReviewedMerge = useCallback((summary: MrSummary, instance: string | null | undefined) => {
    if (summary.state !== "merged" || !instance) return;
    const reviewKey = JSON.stringify([instance, summary.id]);
    const review = confirmedReviews.get(reviewKey) ?? { instance, summary, refreshed: new Set<string>() };
    confirmedReviews.set(reviewKey, review);
    for (const { path: repoPath } of projects) {
      const repoRemotes = repoPath === path ? remotes : realCache.current.get(repoPath)?.remotes;
      const remote = repoRemotes?.find(r => requestRepository(r.url, instance) === summary.projectPathWithNamespace);
      if (!remote) continue;
      const key = JSON.stringify([repoPath, remote.name, remote.url, summary.id]);
      if (review.refreshed.has(key)) continue;
      review.refreshed.add(key);
      if (repoPath === path && remote.url === prUrl) refreshLaneRequest(summary.sourceBranch, summary.id);
      // A refs refresh has its own result. The merge is already confirmed.
      void refreshReviewRemote(repoPath, remote, null).catch(error => {
        review.refreshed.delete(key);
        if (activePathRef.current === repoPath) toast.warning(tx("合并已完成，分支列表刷新失败"), { description: String(error) });
      });
    }
  }, [path, projects, prUrl, remotes, confirmedReviews, refreshLaneRequest, refreshReviewRemote]);

  // The detail can confirm a pending submission. Keep that confirmation until
  // a matching project has loaded its remotes, even if the drawer closes first.
  const reviewedSummary = mr.latest?.summary ?? mr.detail?.summary;
  useEffect(() => {
    const reviewedInstance = mr.snapshot?.instanceUrl;
    if (reviewedSummary?.state === "merged") syncReviewedMerge(reviewedSummary, reviewedInstance);
    for (const { summary, instance } of confirmedReviews.values()) {
      if (reviewedSummary?.state !== "merged" || instance !== reviewedInstance || summary.id !== reviewedSummary.id)
        syncReviewedMerge(summary, instance);
    }
  }, [reviewedSummary, mr.snapshot?.instanceUrl, syncReviewedMerge, confirmedReviews]);

  const mergeReviewedRequest: typeof mr.merge = async options => {
    try {
      const result = await mr.merge(options);
      if (result.state === "merged" && result.summary) syncReviewedMerge(result.summary, mr.snapshot?.instanceUrl);
      return result;
    } finally {
      currentRequest.refresh();
    }
  };

  const mrDetail = mr.selectedId !== null ? <MergeRequestDetail key={`${mr.key}:${mr.snapshot?.epoch}:${mr.selectedId}`}
              theme={theme} detail={mr.detail} latest={mr.latest} snapshot={mr.snapshot}
              loading={mr.loading} error={mr.error} files={mrFiles} diffVersion={mr.diffVersion}
              diffLoading={mr.diffLoading} diffError={mr.diffError} discussions={mr.discussions}
              discussionsLoading={mr.discussionsLoading} discussionsError={mr.discussionsError}
              onRefresh={async () => { await mr.refresh(); }} onReviewLatest={mr.reviewLatest} onDownloadDiff={mr.downloadDiff} onMerge={mergeReviewedRequest} onCommitMessages={mr.commitMessages} onCancel={async () => { try { return await mr.close(); } finally { currentRequest.refresh(); } }} onApprove={mr.approve} onOpenExternal={mr.openExternal}
              onBackList={mr.backList} onBackWorkspace={mr.backWorkspace} onTabChange={mr.onTabChange}
              onCreateDiffComment={mr.createDiffComment} onParticipantCandidates={mr.participantCandidates} onUpdateParticipants={mr.updateParticipants}
              renderDiff={(files, selected, onSelect, sourceKey, lineComments) => <FileDiffView files={files} selectedFile={selected}
                onFileSelect={onSelect} repoPath="" sourceKey={sourceKey} fileList="compact" lineComments={lineComments} />} /> : null;

  const canMutateBranches = dataReady && hasHead && !switching && operationKnown && !activeRepoOperation;
  const createLaneBranch = async (name: string, base: string) => {
    if (!activeProject) throw new Error(tx("请先打开仓库"));
    const p = activeProject.path;
    await createBranch(p, name, base, false);
    realCache.current.delete(p);
    if (activePathRef.current === p) setReloadTick((n) => n + 1);
  };
  const changesDrawerOpen = detailOpen && workspaceTab !== null && mr.selectedId === null;
  // Toggle the workspace drawer; a file selection always opens the changes tab.
  const openChangesPanel = (filePath?: string) => {
    if (!filePath && changesDrawerOpen) { closeDetail(); return; }
    const file = filePath
      ? activeWorking.find(f => f.path === filePath && !f.staged) ?? activeWorking.find(f => f.path === filePath)
      : undefined;
    if (!worktreeVisible) {
      mr.backWorkspace(); setWorkspaceTab("changes"); setSelectedWorkingFile(file ?? null);
      openDetail();
    } else if (file) void selectWorkingFile(file);
  };
  const openStashList = () => {
    mr.backWorkspace();
    setWorkspaceTab("stashes");
    setSelectedCommit(null); setSelectedFile(null);
    openDetail();
    requestAnimationFrame(() => detailPanelRef.current?.querySelector<HTMLButtonElement>("#lk-workspace-tab-stashes")?.focus());
  };
  openStashListRef.current = openStashList;
  const openLaneCommit = (hash: string) => {
    const commit = commits.find((c) => c.fullHash === hash);
    if (commit) openTimelineCommit(commit);
  };
  // ── merge / pull requests in the lanes ──
  const openLaneRequest = (branch: string) => {
    const request = laneRequests[branch];
    if (!request) return;
    void openRequest(laneRequestItem(request, branch)).catch((error) => toast.error(tf("打开请求失败：{0}", error)));
  };
  const pushHintKey = JSON.stringify([path, currentBranch, reloadTick, credentialRevision, language]);
  const [pushHint, setPushHint] = useState<{ key: string; text: string } | null>(null);
  const pushHintRequest = useRef(0);
  const inspectPush = async () => {
    if (!path || !dataReady || switching) return;
    const request = ++pushHintRequest.current;
    const show = (text: string) => {
      if (request === pushHintRequest.current && activePathRef.current === path) setPushHint({ key: pushHintKey, text });
    };
    show(tx("正在读取推送目标…"));
    try {
      const info = await readPushInfo(path);
      const destination = info.destination ? info.remote + "/" + info.destination : tf("{0}（由 Git 推送配置决定）", info.remote);
      const route = info.branch + " → " + destination;
      const display = (identity: string) => show(route + "\n" + tf("认证：{0}", identity));
      const url = info.accountUrl ?? "";
      if (info.transport === "ssh") return display(tx("SSH 密钥"));
      if (info.transport === "multiple") return display(tx("多个推送地址，按地址认证"));
      const pushInstance = matchGlabInstance(url, glabInstances);
      if (pushInstance) {
        display(tx("正在读取 glab 账号…"));
        try {
          const login = await invoke<string>("glab_account", { instanceUrl: pushInstance });
          display("@" + login + " · " + new URL(pushInstance).host);
        } catch { display(tx("glab 账号未确认")); }
        return;
      }
      const { accounts, selected } = accountOptions(url);
      display(selected ? "@" + selected.login + " · " + new URL(selected.url).host
        : accounts.length > 1 ? tx("推送时选择账号") : tx("由 Git 配置决定"));
    } catch { show(tx("无法确定推送目标，请检查 Git 配置")); }
  };
  const githubCount = githubAccounts.reduce((sum, account) => sum + (account.items?.length ?? 0), 0);
  const inboxCount = mr.accounts.reduce((sum, a) => sum + (a.snapshot?.total ?? 0), githubCount);
  const gitlabPending = mr.accounts.some(a => a.snapshot?.lastCheckedAt == null && !a.error && !a.snapshot?.error);
  const lanesInbox = {
    configured: mr.enabled || githubAccounts.length > 0,
    total: inboxCount || (githubAccounts.some(a => a.items === null) || gitlabPending ? null : 0),
    failed: !inboxCount && (mr.accounts.some(a => a.error || a.snapshot?.error) || githubAccounts.some(a => a.error)),
    unread: mr.accounts.reduce((sum, a) => sum + (a.snapshot?.unseenIds.length ?? 0), 0),
    anchorRef: mr.anchorRef as { current: HTMLElement | null },
    open: mr.listOpen,
    onToggle: mr.toggleList,
  };

  // Branch and commit actions for the lanes context menus.
  const laneItem = (item: CtxItem): LaneMenuItem => item.sep ? "sep"
    : { label: item.label, danger: item.danger, onClick: item.onClick,
        icon: item.Icon ? <item.Icon size={14} aria-hidden="true" /> : undefined };
  const laneCommitMenu = (hash: string, _lane: string, visible: CoverageTarget["lanes"]): LaneMenuItem[] => {
    const commit = commits.find((c) => c.fullHash === hash);
    if (!commit) return [];
    const items: CtxItem[] = [
      ...(path && isReal && !commit.isStash ? [{ label: tx("查看提交在哪些泳道"), Icon: GitBranch,
        onClick: () => setCoverage({ path, commit, lanes: visible }) } as CtxItem] : []),
      ...(isReal && !commit.isStash ? [{ label: tx("Cherry-pick 到当前分支"), Icon: GitCommit, onClick: () => requestCherryPick(commit) } as CtxItem] : []),
      { label: tx("复制提交哈希"), Icon: Copy, onClick: () => { void copyWithToast(commit.fullHash, tx("提交哈希")); } },
      { label: tx("复制提交信息"), Icon: Copy, onClick: () => { void copyWithToast(commit.message, tx("提交信息")); } },
    ];
    return items.map(laneItem);
  };
  const laneBranchMenu = (name: string): LaneMenuItem[] => {
    const b = branches.find((x) => x.name === name && !x.isRemote);
    if (!b) return [];
    const localOnly = !b.remote;
    const items: CtxItem[] = [];
    if (!b.current && canMutateBranches) {
      items.push({ label: tf("合并到当前分支（{0}）", currentBranch), Icon: GitMerge, onClick: () => openMergeDialog(b.name) }, { sep: true });
    }
    if (localOnly) items.push({ label: tx("重命名分支"), Icon: Pencil, onClick: () => setRenameTarget(b) });
    items.push({ label: tx("复制分支名"), Icon: Copy, onClick: () => { void copyWithToast(b.name, tx("分支名")); } });
    if (b.creation) items.push({ sep: true }, creationMenuItem(b.creation));
    else if (localOnly && !b.current) items.push({ sep: true }, {
      label: b.worktree ? tx("移除工作树并删除分支") : tx("删除分支"),
      Icon: Trash2, danger: true, onClick: () => requestDeleteBranch(b),
    });
    return items.map(laneItem);
  };
  const lanesMoreActions: LaneMenuItem[] = [
    { label: tx("搜索提交"), icon: <Search size={14} aria-hidden="true" />, onClick: () => setSearchOpen(true), disabled: !dataReady },
    "sep",
    { label: tx("合并"), icon: <GitMerge size={14} aria-hidden="true" />, onClick: () => openMergeDialog(), disabled: !canMutateBranches },
    { label: tx("储藏改动…"), icon: <Layers size={14} aria-hidden="true" />, onClick: requestStash, disabled: !canMutateBranches },
    { label: tx("查看储藏"), icon: <Eye size={14} aria-hidden="true" />, onClick: openStashList, disabled: !gitAvailable || switching },
    { label: tx("创建 Tag 并推送"), icon: <TagIcon size={14} aria-hidden="true" />, onClick: () => setTagDialogOpen(true),
      disabled: !(hasHead && dataReady && !switching) },
    { label: currentRequest.data?.requests.length === 1
        ? `${prConnection?.provider === "gitlab" ? "MR !" : "PR #"}${currentRequest.data.requests[0].number}`
        : tf("创建{0}", term),
      icon: <GitPullRequest size={14} aria-hidden="true" />, onClick: () => { void requestCreatePR(); },
      disabled: !(hasHead && dataReady && !switching && remotes.length > 0) },
    "sep",
    { label: checkedOut?.creation ? tx("撤回分支创建") : tx("撤回最近一次未推送提交到工作区"), icon: <RotateCcw size={14} aria-hidden="true" />,
      onClick: () => { void requestUndo(); },
      disabled: !(checkedOut && !switching && operationKnown && !activeRepoOperation
        && (checkedOut.creation || !checkedOut.remote || checkedOut.ahead > 0)) },
    { label: tx("强制推送…"), icon: <AlertTriangle size={14} aria-hidden="true" />, danger: true,
      onClick: () => { void requestForcePush(); }, disabled: !(hasHead && dataReady && !switching && remotes.length > 0) },
  ];

  return (
    <ThemeCtx.Provider value={theme}>
      {/* Fills the native macOS window */}
      <div className="flex flex-col w-full h-[100dvh] overflow-hidden"
        style={{ background: theme.bg, isolation: "isolate", colorScheme: effectiveDark ? "dark" : "light",
          "--gk-accent": theme.accent } as React.CSSProperties}>

          <Toaster position="top-center" theme={effectiveDark ? "dark" : "light"} closeButton
            toastOptions={{ style: { background: theme.glass, backdropFilter: "blur(20px)",
              border: `1px solid ${theme.glassBorder}`, color: theme.text, boxShadow: theme.shadowEl,
              fontSize: 12, fontFamily: "inherit", borderRadius: 14, paddingRight: 36 } }} />

            {(activeRepoOperation || (repoOperation && repoOperation.path === path && repoOperation.error)) && (
              <div className="gk-repo-operation-layer" style={{
                "--gk-repo-text": theme.text, "--gk-repo-muted": theme.textMuted,
                "--gk-repo-hover": theme.rowHover, "--gk-repo-accent": theme.accentFg,
                "--gk-repo-accent-bg": theme.accentBg, "--gk-repo-danger": theme.red,
                "--gk-repo-danger-bg": theme.redBg,
              } as React.CSSProperties}>
                {activeRepoOperation && path && <div role="status" className="gk-repo-operation"
                  style={{ background: theme.dialogBg, color: theme.text, boxShadow: theme.shadowEl }}>
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle size={14} aria-hidden="true" className="flex-shrink-0 mt-0.5" style={{ color: theme.amber }} />
                    <div className="min-w-0 flex-1 text-xs leading-[18px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <strong className="font-semibold truncate">{activeRepoOperation.kind === "merge" ? tx("合并尚未完成")
                          : activeRepoOperation.kind === "cherry-pick" ? tx("Cherry-pick 尚未完成") : tf("仓库有未完成的 {0} 操作", activeRepoOperation.kind)}</strong>
                        <span className="truncate" title={activeRepoOperation.branch} style={{ color: theme.textMuted }}>{activeRepoOperation.branch}</span>
                      </div>
                      <p className="mt-0.5" style={{ color: theme.textSec }}>{activeRepoOperation.conflicts.length
                        ? tf("{0} 个文件待解决。编辑后暂存，确认内容再继续。", activeRepoOperation.conflicts.length)
                        : activeRepoOperation.continueBlockedReason ? translateNativeMessage(activeRepoOperation.continueBlockedReason)
                        : activeRepoOperation.kind === "merge" ? tx("冲突已全部暂存，可以检查并完成合并。")
                        : activeRepoOperation.kind === "cherry-pick" ? !activeRepoOperation.stagedFiles.length
                          ? tx("没有可提交的暂存改动，请检查解决结果或中止 Cherry-pick。")
                          : !activeRepoOperation.message.trim() ? tx("原提交说明为空，请在终端明确完成该提交，或中止 Cherry-pick。")
                          : tx("冲突已全部暂存，可以检查并继续 Cherry-pick。")
                        : tx("请在终端完成或中止此操作，GitKit 会自动更新状态。")}</p>
                    </div>
                  </div>
                  <div className="gk-repo-operation-actions">
                    <button type="button" onClick={openOperationChanges} className="gk-repo-operation-button">
                      <Eye size={14} aria-hidden="true" />{activeRepoOperation.conflicts.length ? tx("查看冲突") : tx("查看改动")}
                    </button>
                    {recoverableOperation && <>
                      {activeRepoOperation.conflicts.length > 0 && <button type="button" onClick={() => { void runConflictTool(); }}
                        disabled={!mergeToolReady || !!busyLabel || !!gitBusy}
                        title={mergeToolReady ? tx("使用 Kaleidoscope 处理冲突") : tx("未检测到 Kaleidoscope，请在编辑器中解决冲突后暂存")}
                        className="gk-repo-operation-button">
                        <ExternalLink size={14} aria-hidden="true" />{tx("冲突工具")}
                      </button>}
                      <button type="button" onClick={() => setOperationContinueRequest({ path, kind: activeRepoOperation.kind === "cherry-pick" ? "cherry-pick" : "merge" })}
                        disabled={!activeRepoOperation.canContinue || !!busyLabel || !!gitBusy}
                        className="gk-repo-operation-button gk-repo-operation-primary">
                        {activeRepoOperation.kind === "cherry-pick" ? <GitCommit size={14} aria-hidden="true" /> : <GitMerge size={14} aria-hidden="true" />}
                        {activeRepoOperation.kind === "cherry-pick" ? tx("继续 Cherry-pick…") : tx("继续合并…")}
                      </button>
                      <button type="button" onClick={() => { void requestAbortOperation(); }} disabled={!activeRepoOperation.canAbort || !!busyLabel || !!gitBusy}
                        className="gk-repo-operation-button gk-repo-operation-danger">
                        <X size={14} aria-hidden="true" />{activeRepoOperation.kind === "cherry-pick" ? tx("中止 Cherry-pick…") : tx("中止合并…")}
                      </button>
                    </>}
                    <button type="button" onClick={() => { void revealInFileManager(path).catch((e) => toast.error(tf("打开失败：{0}", e))); }}
                      aria-label={tx("打开项目目录")} title={tx("打开项目目录")} className="gk-repo-operation-button gk-repo-operation-folder">
                      <FolderOpen size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>}
                {repoOperation && repoOperation.path === path && repoOperation.error && <div role="alert" className="gk-repo-operation flex items-center gap-3 text-xs"
                  style={{ background: theme.dialogBg, color: theme.red, boxShadow: theme.shadowEl }}>
                  <span className="flex-1 whitespace-pre-wrap break-words">{tf("无法读取仓库操作状态：{0}", translateNativeMessage(repoOperation.error))}</span>
                  <button type="button" onClick={() => setOperationRetry((n) => n + 1)} className="gk-repo-operation-button">{tx("重试")}</button>
                </div>}
              </div>
            )}
          <LanesWorkspace refreshing={historyRefreshing} theme={effectiveDark ? "dark" : "light"} tokens={lanesTokens(theme)}
            project={activeProject ? { id: activeProject.id, name: activeProject.name, path: activeProject.path } : null}
            readProjectStatus={loadProjectStatusSummary}
            projects={projects.map((p) => ({ id: p.id, name: p.name, path: p.path }))}
            status={!activeProject ? "none" : errored || (dataReady && !gitAvailable) ? "error" : !dataReady ? "loading" : "ready"}
            error={errored ? loadError?.msg : tx("此项目尚未初始化 Git")}
            branches={lanesBranches} commits={lanesCommits} changes={changesCount} working={lanesWorking}
            busy={gitBusy ?? (busyLabel || forcePushRequest || confirmState || createRepoTarget || pullBusy ? "other" : null)}
            onSelectProject={(project) => handleSelectProject(project.id)}
            onOpenProject={() => { void handleOpenNew(); }} onCloneProject={() => setCloneOpen(true)}
            onRetry={() => setReloadTick((n) => n + 1)}
            onInitialize={dataReady && !gitAvailable && !errored ? requestInitRepo : undefined}
            windowControls={IS_WINDOWS ? <WindowControls /> : undefined}
            onOpenSearch={dataReady ? () => setSearchOpen(true) : undefined}
            onCreateBranch={createLaneBranch}
            onCheckout={(branch) => { void requestCheckout(branch); }}
            onCheckoutRemote={remotes.length || view?.trackingBranches?.length ? branch => { void requestCheckout(branch, true); } : undefined}
            onFetch={gitAvailable && dataReady && !switching && remotes.length > 0 ? () => runGitAction("fetch") : undefined}
            onPull={hasHead && dataReady && !switching && operationKnown && !activeRepoOperation && remotes.length > 0 ? () => runGitAction("pull") : undefined}
            pushHint={pushHint?.key === pushHintKey ? pushHint.text : undefined} onInspectPush={inspectPush}
            pushSucceeded={operationDisplay?.kind === "push" && operationDisplay.outcome === "success" && !operationClosing
              && operationDisplay.context.path === path && operationDisplay.context.branch === currentBranch}
            onPush={activeProject && dataReady && !switching && remotes.length > 0 ? () => runGitAction("push") : undefined}
            onOpenChanges={openChangesPanel} changesOpen={changesDrawerOpen} onOpenCommit={openLaneCommit}
            onOpenSettings={() => { setSettingsSection("identity"); setSettingsOpen(true); }}
            moreActions={lanesMoreActions} commitMenu={laneCommitMenu} branchMenu={laneBranchMenu}
            requests={laneRequests} inbox={lanesInbox} onOpenRequest={openLaneRequest}
            onCreateRequest={remotes.length > 0 && hasHead ? (branch) => { void requestCreatePR(false, branch); } : undefined}
            onDropRequest={remotes.length > 0 && hasHead ? (source, target) => { void requestCreatePR(false, source, target); } : undefined}
            createRequestLabel={tf("创建{0}", term)}
            drawer={mr.selectedId !== null ? <LanesRequestDrawer onClose={mr.backWorkspace}>{mrDetail}</LanesRequestDrawer> : detailPanel}
            searchDialog={searchOpen && activeProject && (
              <CommitSearchDialog key={activeProject.id} commits={commits}
                ready={dataReady} errored={errored} onClose={() => setSearchOpen(false)}
                onSelect={(commit) => {
                  setSearchOpen(false);
                  if (commit.isStash) {
                    void openStash({ index: commit.stashIndex ?? 0, hash: commit.fullHash, message: commit.message,
                      branch: commit.stashBranch ?? "", date: commit.date });
                    return;
                  }
                  openTimelineCommit(commit);
                }} />
            )} />
          <MergeRequestPopover theme={theme} gitlabAccounts={mr.accounts} inboxKey={mr.key} open={mr.listOpen}
            onRetryGithub={retryGithub} githubAccounts={githubAccounts} githubSelected={githubAccounts.length > 0 && (githubSelected || !mr.enabled)}
            onProvider={setGithubSelected} onOpenGithub={(account, item) => {
              const target = account.url + "/" + item.repository.split("/").map(encodeURIComponent).join("/") + "/pull/" + item.number;
              void openPlatformRequest(target, account.url, "github").catch(error => toast.error(tf("打开请求失败：{0}", error)));
            }} configured={mr.enabled} anchorRef={mr.anchorRef} onClose={mr.closeList}
            onSelect={(mrId, epoch) => { setDiffExpanded(false); setDetailOpen(false); void mr.select(mrId, epoch); }} onRefresh={mr.refreshAll}
            onConfigure={() => { mr.closeList(); setSettingsSection("gitlab"); setSettingsOpen(true); }} />
        </div>

        <DialogPresence>{diffExpanded && detailOpen && !viewChanges && !fileTrace ? (
          selectedStash && selectedStashFile
            ? <ExpandedDiffDialog files={selectedStash.files} file={selectedStashFile} sourceKey={selectedStash.hash} initialPosition={diffExpandPositionRef.current}
                onFileSelect={selectStashFile} onClose={closeExpandedDiff}
                repoPath={isReal ? path ?? "" : ""} />
            : selectedCommit && selectedFile
              ? <ExpandedDiffDialog files={selectedCommit.files} file={selectedFile} sourceKey={selectedCommit.fullHash} initialPosition={diffExpandPositionRef.current}
                  onFileSelect={selectDetailFile} onClose={closeExpandedDiff}
                  repoPath={isReal ? path ?? "" : ""} />
              : null
        ) : null}</DialogPresence>

        {settingsOpen && (
          <SettingsDialog identities={identities} setIdentities={setIdentities}
            initialSection={settingsSection}
            defaultId={defaultIdentityId} setDefaultId={setDefaultIdentityId}
            paletteId={paletteId} setPaletteId={setPaletteId}
            themeMode={themeMode} setThemeMode={setThemeMode}
            language={language} setLanguage={changeLanguage}
            dailyCheck={dailyCheck} setDailyCheck={setDailyCheck}
            mrNotifications={mrNotifications} onMrNotifications={enabled => saveReviewPreference(MR_NOTIFICATIONS_KEY, enabled, setMrNotifications)}
            reviewSound={reviewSound} onReviewSound={enabled => saveReviewPreference(REVIEW_SOUND_KEY, enabled, setReviewSound)}
            reviewTone={reviewTone} onReviewTone={tone => saveReviewPreference(REVIEW_TONE_KEY, tone, setReviewTone)}
            onRunCheckNow={() => void runUpdateCheck()}
            checkBusy={checkBusy} checkProgress={checkProgress} projects={projects}
            lanesProject={path ? { path, name: activeProject?.name ?? path.split("/").pop() ?? path,
              branches: branches.filter((b) => !b.isRemote).map((b) => b.name), current: currentBranch,
              laneBranches: lanesBranches, laneCommits: lanesCommits } : undefined}
            onClose={() => setSettingsOpen(false)} />
        )}

        <DialogPresence>{updateRows ? (
          <UpdatesDialog rows={updateRows} busy={pullBusy} instances={glabInstances}
            onRecheck={() => { setUpdateRows(null); void runUpdateCheck(); }}
            onPull={doPullUpdates} onClose={() => setUpdateRows(null)} />
        ) : null}</DialogPresence>

        <DialogPresence>{createBranchOpen ? (
          <CreateBranchDialog branches={branches}
            defaultBase={currentBranch || branches[0]?.name || ""}
            dirty={changesCount > 0}
            onCancel={() => setCreateBranchOpen(false)}
            onConfirm={doCreateBranch} />
        ) : null}</DialogPresence>

        <DialogPresence>{renameTarget ? (
          <RenameBranchDialog branch={renameTarget} branches={branches}
            onCancel={() => setRenameTarget(null)}
            onConfirm={doRenameBranch} />
        ) : null}</DialogPresence>

        <DialogPresence>{stashDialogOpen ? (
          <StashDialog busy={stashBusy}
            onCancel={() => { if (!stashBusy) setStashDialogOpen(false); }}
            onConfirm={doStash} />
        ) : null}</DialogPresence>

        <DialogPresence>{deleteBranchTarget ? (
          <ConfirmDialog
            title={deleteBranchTarget.worktree ? tx("移除工作树并删除分支")
              : deleteBranchTarget.force ? tx("强制删除分支") : tx("删除分支")}
            message={deleteBranchTarget.worktree
              ? tf("分支 {0} 正被工作树占用：\n{1}\n\n继续将先移除该工作树，其中所有未提交的改动会永久丢失；若有程序（如 Claude Code 会话）正在使用它，也会一并中断。之后再删除分支{2}。", deleteBranchTarget.branch.name, deleteBranchTarget.worktree, deleteBranchTarget.force ? tx("（含未合并的提交）") : "")
              : deleteBranchTarget.force
              ? tf("分支 {0} 有未合并的提交,强制删除会永久丢失这些提交。确定继续?", deleteBranchTarget.branch.name)
              : tf("将删除本地分支 {0}。", deleteBranchTarget.branch.name)}
            confirmLabel={deleteBranchTarget.worktree ? tx("移除工作树并删除")
              : deleteBranchTarget.force ? tx("强制删除") : tx("删除")}
            busy={deleteBranchBusy}
            onCancel={() => { if (!deleteBranchBusy) setDeleteBranchTarget(null); }}
            onConfirm={runDeleteBranch} />
        ) : null}</DialogPresence>

        <DialogPresence>{createRepoTarget ? (
          <CreateRepoDialog key={createRepoTarget.path}
            accounts={createRepoTarget.created ? [createRepoTarget.created.account] : loadRepoAccounts()} defaultName={createRepoTarget.name}
            hasHead={createRepoTarget.hasHead} created={createRepoTarget.created} busy={createRepoBusy}
            onCancel={() => { if (!createRepoBusy) setCreateRepoTarget(null); }}
            onSettings={() => { setCreateRepoTarget(null); setSettingsSection("github"); setSettingsOpen(true); }}
            onConfirm={doCreateRepoAndPush} />
        ) : null}</DialogPresence>

        <DialogPresence>{cloneOpen ? (
          <CloneDialog instances={glabInstances} onClose={() => setCloneOpen(false)} onDone={handleCloneDone} />
        ) : null}</DialogPresence>

        <DialogPresence>{tagDialogOpen && activeProject ? (
          <TagDialog path={activeProject.path} currentBranch={currentBranch}
            busy={tagBusy}
            onCancel={() => { if (!tagBusy) setTagDialogOpen(false); }}
            onConfirm={doCreateAndPushTag} />
        ) : null}</DialogPresence>

        <DialogPresence>{coverage && coverage.path === path ? <CommitCoverageDialog target={coverage} onClose={() => setCoverage(null)} /> : null}</DialogPresence>
        <DialogPresence>{checkoutTarget && checkoutTarget.path === path ? (
          <Modal title={tf("切换到 {0}", checkoutTarget.branch)} Icon={GitBranch}
            onClose={() => setCheckoutTarget(null)} width={440}
            footer={
              <>
                <button {...press(() => setCheckoutTarget(null))}
                  className="px-3.5 py-2 text-xs font-medium cursor-pointer"
                  style={{ color: theme.textMuted, borderRadius: R - 2, border: `1px solid ${theme.inputBorder}` }}>{tx("取消")}</button>
                {checkoutTarget.dirty && (
                  <button {...press(() => doCheckout(false))}
                    className="px-3.5 py-2 text-xs font-medium cursor-pointer"
                    style={{ color: theme.textSec, borderRadius: R - 2, background: theme.inputBg, border: `1px solid ${theme.inputBorder}` }}>{tx("仍然切换")}</button>
                )}
                <button {...press(() => doCheckout(checkoutTarget.dirty))}
                  className="px-3.5 py-2 text-xs font-semibold cursor-pointer"
                  style={{ color: "#fff", borderRadius: R - 2, background: checkoutTarget.dirty ? theme.amber : theme.accent }}>
                  {checkoutTarget.dirty ? tx("储藏并切换") : tx("切换")}
                </button>
              </>
            }>
            <div className="flex items-start gap-2.5">
              {checkoutTarget.dirty
                ? <AlertTriangle size={15} className="flex-shrink-0 mt-0.5" style={{ color: theme.amber }} />
                : <GitBranch size={15} className="flex-shrink-0 mt-0.5" style={{ color: theme.accent }} />}
              <span className="text-xs leading-relaxed" style={{ color: theme.textSec }}>
                {tx("当前分支")} {currentBranch}。{checkoutTarget.dirty
                  ? tx("有未提交的更改,直接切换可能失败或影响改动,建议先储藏(stash)。")
                  : tx("工作区干净,可以直接切换分支。")}
              </span>
            </div>
          </Modal>
        ) : null}</DialogPresence>

        <DialogPresence>{mergeOpen && activeProject ? (
          <LocalMergeDialog key={activeProject.path} path={activeProject.path} branch={currentBranch}
            sources={mergeSources} initialSource={mergeInitialSource} dirty={activeWorking.length > 0}
            onCancel={() => setMergeOpen(false)} onConfirm={doLocalMerge}
            onChanges={() => { setMergeOpen(false); openOperationChanges(); }}
            onStash={() => { setMergeOpen(false); requestStash(); }} />
        ) : null}</DialogPresence>

        <DialogPresence>{operationContinueRequest && path === operationContinueRequest.path ? (
          <OperationContinueDialog key={`${operationContinueRequest.path}:${operationContinueRequest.kind}`}
            path={operationContinueRequest.path} kind={operationContinueRequest.kind} identities={identities} defaultIdentityId={defaultIdentityId}
            onCancel={() => setOperationContinueRequest(null)} onConfirm={doContinueOperation} />
        ) : null}</DialogPresence>

        <DialogPresence>{cherryTarget && path === cherryTarget.path ? (
          <CherryPickDialog commit={cherryTarget.commit} branches={branches} currentBranch={currentBranch}
            onCancel={() => setCherryTarget(null)} onConfirm={doCherryPick} />
        ) : null}</DialogPresence>

        <DialogPresence>{cherryConflict && path === cherryConflict.path ? (
          <CherryPickConflictDialog commit={cherryConflict.commit} target={cherryConflict.target} files={cherryConflict.files}
            onCancel={() => setCherryConflict(null)}
            onContinue={(useKaleidoscope) => {
              const info = cherryConflict;
              setCherryConflict(null);
              void runCherryPick(info.path, info.commit, info.target, useKaleidoscope);
            }} />
        ) : null}</DialogPresence>

        {prSession?.context === prContext && prConnection && prRemote && path && (
          <CreatePRDialog key={prContext + credentialRevision + (prSession.source ?? "") + ">" + (prSession.target ?? "")} path={path} branches={branches}
            currentBranch={prSession.source ?? currentBranch} initialTarget={prSession.target} term={term}
            chooseSource={prSession.chooseSource} connection={prConnection} remote={prRemote} commits={commits}
            initialLookup={prSession.source && prSession.source !== currentBranch ? undefined : currentRequest}
            onOpenRequest={openRequest} onCancel={() => setPrSession(null)} onConfirm={doCreatePR} />
        )}

        <DialogPresence>{acctPicker ? (
          <AccountPickerDialog action={acctPicker.action} accounts={acctPicker.accounts}
            canRemember={acctPicker.canRemember}
            onPick={(a, remember) => { acctPicker.resolve({ account: a, remember }); setAcctPicker(null); }}
            onCancel={() => { acctPicker.resolve(null); setAcctPicker(null); }} />
        ) : null}</DialogPresence>

        <DialogPresence>{forcePushRequest ? (
          <ForcePushDialog request={forcePushRequest}
            onCancel={() => {
              realCache.current.delete(forcePushRequest.path);
              if (activePathRef.current === forcePushRequest.path) setReloadTick((n) => n + 1);
              setForcePushRequest(null);
            }}
            onConfirm={(preview) => confirmForcePush(forcePushRequest, preview)} />
        ) : null}</DialogPresence>

        <DialogPresence>{confirmState ? (
          <ConfirmDialog title={confirmState.title} message={confirmState.message}
            confirmLabel={confirmState.confirmLabel} busy={confirmBusy} danger={confirmState.danger}
            onCancel={() => { if (!confirmBusy) setConfirmState(null); }}
            onConfirm={runConfirm} />
        ) : null}</DialogPresence>

        {/* Non-blocking operation status: repo browsing stays available while
            mutation controls remain globally locked by gitBusy / busyLabel. */}
        {operationDisplay && (
          <OperationCapsule
            kind={operationDisplay.kind}
            title={operationDisplay.title}
            context={operationDisplay.context}
            progress={operationDisplay.progress}
            outcome={operationDisplay.outcome}
            settledPhase={operationDisplay.phase}
            cancelling={cancelling}
            closing={operationClosing}
            onCancel={cancelGitAction}
            onEngagementChange={setOperationEngaged} />
        )}

        {ctxPresence.shown && (
          <ContextMenu x={ctxPresence.shown.x} y={ctxPresence.shown.y} items={ctxPresence.shown.items}
            closing={ctxPresence.closing} onClose={() => setCtxMenu(null)} />
        )}
    </ThemeCtx.Provider>
  );
}
