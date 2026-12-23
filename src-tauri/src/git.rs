// GitKit — Git backend. Shells out to the system `git` so that the user's
// existing SSH keys, credentials and hooks are reused as-is.

use crate::gh::GhAccount;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;
use tauri::Emitter;

mod operation;
mod snapshot_hash;
pub mod branch_creation;
pub mod local_merge;
pub mod project_overview;
pub mod project_status;
pub mod project_activity;
pub mod file_trace;
pub mod commit_coverage;
pub mod push_info;
pub mod migration;
pub mod mcp;
mod platform_request;
#[cfg(test)]
mod platform_request_tests;
pub use operation::CancelState;
use operation::GitOperation;
#[cfg(all(test, unix))]
mod operation_tests;
#[cfg(test)]
mod project_tests;
#[cfg(test)]
mod staging_tests;

/// macOS GUI apps (launched from Finder/Dock) inherit a minimal PATH — usually
/// just `/usr/bin:/bin:/usr/sbin:/sbin` — that omits Homebrew and other common
/// install dirs. So tools the user has in their terminal (notably `git-lfs`,
/// which git's checkout/merge hooks and smudge filter invoke) aren't found, and
/// operations fail with "'git-lfs' was not found on your path" even though they
/// work from a shell. Prepend the usual locations so the subprocess sees the
/// same tools the user does.
#[cfg(target_os = "macos")]
pub(crate) fn augmented_path() -> String {
    let extras = [
        "/opt/homebrew/bin", // Homebrew (Apple Silicon)
        "/opt/homebrew/sbin",
        "/usr/local/bin", // Homebrew (Intel) / manual installs
        "/usr/local/sbin",
        "/opt/local/bin", // MacPorts
    ];
    let base = std::env::var("PATH").unwrap_or_default();
    let mut parts: Vec<&str> = extras.to_vec();
    parts.extend(base.split(':').filter(|s| !s.is_empty()));
    // Dedup while preserving order (extras first, so they win).
    let mut seen = std::collections::HashSet::new();
    parts.retain(|p| seen.insert(*p));
    parts.join(":")
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn augmented_path() -> String {
    std::env::var("PATH").unwrap_or_default()
}

/// Build a `Command` that never flashes a console window on Windows. Every
/// subprocess (git polls run constantly) must go through this, otherwise each
/// spawn pops a cmd window that steals focus — on Windows the app looks like
/// it's flickering a terminal nonstop.
pub(crate) fn command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Run a git command inside `repo`, returning stdout on success or stderr on failure.
fn run_git(repo: &str, args: &[&str]) -> Result<String, String> {
    run_git_auth(repo, args, None)
}

/// Run a git command with client-side hooks disabled (`core.hooksPath=/dev/null`).
/// Used for app-driven branch/checkout/merge operations: a broken user hook — most
/// commonly a Git LFS `post-checkout` hook when `git-lfs` isn't installed — otherwise
/// makes an operation that actually succeeded ("Switched to a new branch …") report
/// failure. LFS smudge/clean *filters* are config-driven, not hooks, so large-file
/// content still materialises normally.
fn run_git_nohooks(repo: &str, args: &[&str]) -> Result<String, String> {
    let mut full: Vec<&str> = vec!["-c", "core.hooksPath=/dev/null"];
    full.extend_from_slice(args);
    run_git_auth(repo, &full, None)
}

/// True when a git error is the "git-lfs not installed" complaint printed by the
/// LFS hooks. Keep the hook failure visible to the user.
fn is_lfs_missing(err: &str) -> bool {
    err.contains("git-lfs") && err.contains("not found")
}

/// Use the connected CLI accounts for their respective HTTPS origins.
fn git_auth_command(repo: &str, args: &[&str], gh_account: Option<&GhAccount>) -> Command {
    let mut cmd = command("git");
    cmd.arg("-C").arg(repo);
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("PATH", augmented_path());
    configure_git_auth(&mut cmd, gh_account);
    cmd.args(args);
    cmd
}

fn configure_git_auth(cmd: &mut Command, gh_account: Option<&GhAccount>) {
    crate::glab::configure_git_helper(cmd);
    if let Some(account) = gh_account {
        account.configure_git(cmd);
    }
}

fn run_git_auth(repo: &str, args: &[&str], gh_account: Option<&GhAccount>) -> Result<String, String> {
    let mut cmd = git_auth_command(repo, args, gh_account);
    let out = cmd
        .output()
        .map_err(|e| format!("无法执行 git：{e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "git 命令失败".to_string()
        } else {
            err
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// Compute stable patch ids for exactly `hashes` in one pipeline. Feeding a
/// single `git log --no-walk -p` stream into `git patch-id --stable` avoids
/// spawning two git processes per commit. Patch ids deliberately ignore commit
/// metadata, so cherry-picked commits with the same diff match even though
/// their hashes and parents differ.
fn stable_patch_ids(repo: &str, hashes: &[&str]) -> Result<HashMap<String, String>, String> {
    if hashes.is_empty() {
        return Ok(HashMap::new());
    }
    let mut producer = command("git");
    producer
        .arg("-C")
        .arg(repo)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("PATH", augmented_path())
        .args([
            "log",
            "--no-walk=unsorted",
            "--stdin",
            "--pretty=format:commit %H",
            "-p",
            "--no-color",
            "--no-ext-diff",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut producer = producer
        .spawn()
        .map_err(|e| format!("无法读取提交差异：{e}"))?;
    let stdout = producer
        .stdout
        .take()
        .ok_or_else(|| "无法读取提交差异".to_string())?;

    let mut consumer = command("git");
    consumer
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("PATH", augmented_path())
        .args(["patch-id", "--stable"])
        .stdin(Stdio::from(stdout))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let consumer = match consumer.spawn() {
        Ok(child) => child,
        Err(e) => {
            let _ = producer.kill();
            let _ = producer.wait();
            return Err(format!("无法计算提交变更标识：{e}"));
        }
    };
    // Git reads every revision from stdin before walking, so writing the whole
    // list up front cannot deadlock against the downstream pipe. A write error
    // means Git exited early; its stderr below explains why.
    if let Some(mut stdin) = producer.stdin.take() {
        use std::io::Write;
        let _ = stdin.write_all(format!("{}\n", hashes.join("\n")).as_bytes());
    }
    let consumer_out = consumer
        .wait_with_output()
        .map_err(|e| format!("无法计算提交变更标识：{e}"))?;
    let producer_out = producer
        .wait_with_output()
        .map_err(|e| format!("无法读取提交差异：{e}"))?;

    if !producer_out.status.success() {
        let err = String::from_utf8_lossy(&producer_out.stderr)
            .trim()
            .to_string();
        return Err(if err.is_empty() {
            "读取提交差异失败".into()
        } else {
            err
        });
    }
    if !consumer_out.status.success() {
        let err = String::from_utf8_lossy(&consumer_out.stderr)
            .trim()
            .to_string();
        return Err(if err.is_empty() {
            "计算提交变更标识失败".into()
        } else {
            err
        });
    }

    let mut ids = HashMap::new();
    for line in String::from_utf8_lossy(&consumer_out.stdout).lines() {
        let mut fields = line.split_whitespace();
        let (Some(patch_id), Some(commit_hash)) = (fields.next(), fields.next()) else {
            continue;
        };
        ids.insert(commit_hash.to_string(), patch_id.to_string());
    }
    Ok(ids)
}

#[derive(Serialize)]
pub struct RepoInfo {
    pub path: String,
    pub name: String,
    pub current_branch: String,
    pub initialized: bool,
    pub has_head: bool,
}

/// Opening a plain directory is read-only. Repository access/configuration
/// failures must still surface instead of being mistaken for an uninitialized project.
fn open_repo_inner(path: &str) -> Result<RepoInfo, String> {
    let directory = std::path::Path::new(path)
        .canonicalize()
        .map_err(|e| format!("无法访问项目目录：{e}"))?;
    if !directory.is_dir() {
        return Err("请选择一个项目文件夹".into());
    }
    let path = directory.to_string_lossy().to_string();
    let probe = git_auth_command(&path, &["rev-parse", "--is-inside-work-tree"], None)
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("无法执行 git：{e}"))?;
    let initialized = if probe.status.success() {
        if String::from_utf8_lossy(&probe.stdout).trim() != "true" {
            return Err("该目录不是一个 Git 仓库".into());
        }
        true
    } else {
        let error = String::from_utf8_lossy(&probe.stderr).trim().to_string();
        let has_metadata = directory.ancestors().any(|parent| parent.join(".git").symlink_metadata().is_ok());
        if !error.contains("not a git repository") || has_metadata {
            return Err(if error.is_empty() { "git 命令失败".into() } else { error });
        }
        false
    };
    let top = if initialized {
        run_git(&path, &["rev-parse", "--show-toplevel"])?.trim().to_string()
    } else {
        path
    };
    let name = std::path::Path::new(&top).file_name()
        .map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "repo".into());
    let current_branch = if initialized {
        let current = run_git(&top, &["branch", "--show-current"])?.trim().to_string();
        if current.is_empty() { "HEAD".into() } else { current }
    } else {
        String::new()
    };
    let has_head = initialized && run_git(&top, &["rev-parse", "--verify", "HEAD^{commit}"]).is_ok();
    Ok(RepoInfo { path: top, name, current_branch, initialized, has_head })
}

#[tauri::command]
pub async fn open_repo(path: String) -> Result<RepoInfo, String> {
    run_blocking(move || open_repo_inner(&path)).await
}

fn init_repo_inner(path: &str) -> Result<RepoInfo, String> {
    let info = open_repo_inner(path)?;
    if info.initialized { return Ok(info); }
    // Respect init.defaultBranch; initialization neither stages nor commits files.
    run_git(&info.path, &["init"])?;
    open_repo_inner(&info.path)
}

#[tauri::command]
pub async fn git_init(path: String) -> Result<RepoInfo, String> {
    run_blocking(move || init_repo_inner(&path)).await
}

/// Reveal a working-tree file in the platform file manager. Historical commits
/// can reference files that no longer exist; in that case, open the nearest
/// existing parent directory instead. The relative path is validated so this
/// command cannot be used to escape the repository root.
#[tauri::command]
pub async fn reveal_in_file_manager(path: String, file: Option<String>) -> Result<(), String> {
    run_blocking(move || {
        use std::path::{Component, Path, PathBuf};

        let repo = Path::new(&path)
            .canonicalize()
            .map_err(|e| format!("无法访问仓库目录：{e}"))?;
        let mut requested = repo.clone();
        if let Some(relative) = file.as_deref().filter(|value| !value.trim().is_empty()) {
            let relative = Path::new(relative);
            if relative.is_absolute()
                || relative.components().any(|part| {
                    matches!(part, Component::Prefix(_) | Component::RootDir | Component::ParentDir)
                })
            {
                return Err("文件路径不在当前仓库中".into());
            }
            requested.push(relative);
        }

        let target = if requested.exists() {
            let canonical = requested
                .canonicalize()
                .map_err(|e| format!("无法访问文件位置：{e}"))?;
            if !canonical.starts_with(&repo) {
                return Err("文件路径不在当前仓库中".into());
            }
            canonical
        } else {
            let mut existing: PathBuf = requested;
            while existing != repo && !existing.exists() {
                existing.pop();
            }
            let canonical = existing
                .canonicalize()
                .map_err(|e| format!("无法访问文件位置：{e}"))?;
            if !canonical.starts_with(&repo) {
                return Err("文件路径不在当前仓库中".into());
            }
            canonical
        };
        let is_file = target.is_file();

        #[cfg(target_os = "macos")]
        let status = {
            let mut cmd = command("open");
            if is_file {
                cmd.arg("-R");
            }
            cmd.arg(&target).status()
        };

        #[cfg(target_os = "windows")]
        let status = {
            let mut cmd = command("explorer.exe");
            if is_file {
                cmd.arg(format!("/select,{}", target.to_string_lossy()));
            } else {
                cmd.arg(&target);
            }
            cmd.status()
        };

        #[cfg(target_os = "linux")]
        let status = {
            let open_target = if is_file {
                target.parent().unwrap_or(&repo)
            } else {
                &target
            };
            command("xdg-open").arg(open_target).status()
        };

        #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
        return Err("当前平台暂不支持打开文件管理器".into());

        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        match status {
            Ok(code) if code.success() => Ok(()),
            Ok(_) => Err("文件管理器未能打开该位置".into()),
            Err(e) => Err(format!("无法启动文件管理器：{e}")),
        }
    })
    .await
}

#[derive(Serialize)]
pub struct BranchInfo {
    pub name: String,
    pub short_hash: String,
    pub head_hash: String,
    pub upstream: Option<String>,
    pub current: bool,
    pub ahead: u32,
    pub behind: u32,
    pub is_remote: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub creation: Option<branch_creation::BranchCreation>,
    /// Absolute path of the *linked* worktree that has this branch checked out,
    /// if any. Such a branch can be neither checked out nor deleted from the
    /// main worktree until that worktree is removed.
    pub worktree: Option<String>,
}

/// Map `refs/heads/<name>` → worktree path for every worktree **other than the
/// one being browsed** (`git worktree list --porcelain`). The open worktree is
/// excluded by comparing against its own top level, not by position: GitKit may
/// have been pointed at a linked worktree rather than the main one, in which
/// case it is the main worktree's branch that is blocked. Detached entries have
/// no `branch` line and drop out; a failure here degrades to an empty map rather
/// than breaking branch listing.
fn linked_worktree_branches(path: &str) -> HashMap<String, String> {
    linked_worktree_branches_with(|args| run_git(path, args))
}

fn linked_worktree_branches_with(run: impl Fn(&[&str]) -> Result<String, String>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(out) = run(&["worktree", "list", "--porcelain"]) else {
        return map;
    };
    let own = run(&["rev-parse", "--show-toplevel"])
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let mut cur: Option<String> = None;
    for line in out.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            cur = Some(p.trim().to_string());
        } else if let Some(b) = line.strip_prefix("branch ") {
            match &cur {
                Some(wt) if *wt != own => {
                    map.insert(b.trim().to_string(), wt.clone());
                }
                _ => {}
            }
        } else if line.trim().is_empty() {
            cur = None;
        }
    }
    map
}

#[tauri::command]
pub async fn git_branches(path: String) -> Result<Vec<BranchInfo>, String> {
    run_blocking(move || {
    let fmt = "--format=%(refname)%1f%(objectname:short)%1f%(upstream:short)%1f%(HEAD)%1f%(symref)%1f%(objectname)%1f%(upstream:track,nobracket)";
    let out = project_overview::read_overview_refs(&path, fmt, &["refs/heads", "refs/remotes"])?;
    let worktrees = linked_worktree_branches(&path);
    let mut res = Vec::new();
    for line in out.lines() {
        if line.is_empty() {
            continue;
        }
        let f: Vec<&str> = line.split('\x1f').collect();
        if f.len() < 7 {
            continue;
        }
        let reference = f[0];
        let is_remote = reference.starts_with("refs/remotes/");
        // The symbolic default (such as origin/HEAD) is an alias, not a branch.
        if is_remote && !f[4].is_empty() {
            continue;
        }
        let namespace = if is_remote { "refs/remotes/" } else { "refs/heads/" };
        let name = reference.strip_prefix(namespace).unwrap_or(reference);
        let upstream = if f[2].is_empty() {
            None
        } else {
            Some(f[2].to_string())
        };
        let current = f[3] == "*";
        let (ahead, behind) = project_overview::parse_tracking_counts(f[6])?.unwrap_or_default();
        let worktree = if is_remote {
            None
        } else {
            worktrees.get(reference).cloned()
        };
        res.push(BranchInfo {
            name: name.to_string(),
            short_hash: f[1].to_string(),
            head_hash: f[5].to_string(),
            // Only inspect the active branch during refresh. Other local branches
            // can be checked individually when their context menu opens.
            creation: if current { branch_creation::preview(&path, name, f[5], true) } else { None },
            upstream,
            current,
            ahead,
            behind,
            is_remote,
            worktree,
        });
    }
    Ok(res)
    })
    .await
}

#[derive(Serialize)]
pub struct RemoteInfo {
    pub name: String,
    pub url: String,
}

#[tauri::command]
pub async fn git_remotes(path: String) -> Result<Vec<RemoteInfo>, String> {
    run_blocking(move || {
    let out = run_git(&path, &["remote", "-v"])?;
    let mut res: Vec<RemoteInfo> = Vec::new();
    for line in out.lines() {
        // "origin\thttps://…  (fetch)"
        let mut it = line.split_whitespace();
        let name = it.next().unwrap_or("");
        let url = it.next().unwrap_or("");
        if name.is_empty() || res.iter().any(|r| r.name == name) {
            continue;
        }
        res.push(RemoteInfo {
            name: name.to_string(),
            url: url.to_string(),
        });
    }
    Ok(res)
    })
    .await
}

#[derive(Clone, Debug, Serialize)]
pub struct CommitInfo {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub date: String,
    pub committer_date: String,
    #[serde(skip)]
    commit_timestamp: i64,
    pub patch_id: Option<String>,
    pub refs: Vec<String>,
    pub subject: String,
    pub body: String,
    // True for a stash reflog tip. Its internal index/untracked parent
    // commits are collapsed away so the graph shows one node per stash.
    pub is_stash: bool,
    // Reflog position and source branch for stash tips. Older stash entries are
    // not reachable from refs/stash, so the frontend cannot safely infer either.
    pub stash_index: Option<usize>,
    pub stash_branch: Option<String>,
    // True when the commit is reachable only from refs outside branches,
    // remotes, tags and HEAD (e.g. an app-internal savepoint ref). Only
    // populated when the caller asked for those refs to be walked.
    pub other_refs_only: bool,
}

fn head_resolves(repo: &str) -> bool {
    run_git(repo, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok()
}

/// Refs that make up the ordinary history view: branches, remotes, tags and
/// HEAD (so a detached checkout stays visible). Other namespaces such as
/// refs/cindy/savepoints, refs/pull or refs/notes are walked only on request.
fn history_ref_args(repo: &str, include_other_refs: bool) -> Vec<&'static str> {
    if include_other_refs {
        return vec!["--all"];
    }
    let mut args = vec!["--branches", "--remotes", "--tags"];
    if head_resolves(repo) {
        args.push("HEAD");
    }
    args
}

/// Commits reachable from some ref but from none of branches, remotes, tags or
/// HEAD. Stashes are excluded: they have their own node and detail view.
fn other_ref_only_commits(repo: &str) -> HashSet<String> {
    let mut args = vec![
        "rev-list", "--exclude=refs/stash", "--all",
        "--not", "--branches", "--remotes", "--tags",
    ];
    if head_resolves(repo) {
        args.push("HEAD");
    }
    run_git(repo, &args)
        .map(|out| out.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect())
        .unwrap_or_default()
}

#[derive(Clone)]
struct StashMeta {
    index: usize,
    branch: String,
}

/// Split Git's reflog subject into the branch and user-authored stash message.
/// Custom messages use `On <branch>: <message>`; implicit stashes use
/// `WIP on <branch>: <commit> <subject>`.
fn split_stash_subject(raw: &str) -> (String, String) {
    for prefix in ["WIP on ", "On "] {
        if let Some(rest) = raw.strip_prefix(prefix) {
            if let Some((branch, message)) = rest.split_once(": ") {
                return (branch.trim().to_string(), message.trim().to_string());
            }
        }
    }
    (String::new(), raw.trim().to_string())
}

/// Commits Smart Merge could fold together: never stashes or merges, and only
/// when another displayed commit shares the subject. Smart Merge also requires
/// equal subjects (and authors), so any other commit's patch-id is never read.
fn patch_id_candidates(commits: &[CommitInfo]) -> Vec<&str> {
    // Match JavaScript's String.prototype.trim, which also strips U+FEFF.
    fn subject(c: &CommitInfo) -> &str {
        c.subject.trim_matches(|ch: char| ch.is_whitespace() || ch == '\u{feff}')
    }
    let eligible = |c: &&CommitInfo| !c.is_stash && c.parents.len() <= 1;
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for c in commits.iter().filter(eligible) {
        *counts.entry(subject(c)).or_default() += 1;
    }
    commits
        .iter()
        .filter(eligible)
        .filter(|c| counts.get(subject(c)).is_some_and(|&n| n > 1))
        .map(|c| c.hash.as_str())
        .collect()
}

// Field separator \x1f, record separator \x1e.
const COMMIT_FORMAT: &str = "--pretty=format:%H\x1f%h\x1f%P\x1f%an\x1f%ae\x1f%aI\x1f%cI\x1f%ct\x1f%D\x1f%s\x1f%b\x1e";

fn parse_commit_log(out: &str) -> Vec<CommitInfo> {
    let mut commits = Vec::new();
    for rec in out.split('\x1e') {
        let rec = rec.trim_start_matches('\n');
        if rec.trim().is_empty() {
            continue;
        }
        let f: Vec<&str> = rec.split('\x1f').collect();
        if f.len() < 11 {
            continue;
        }
        let parents = if f[2].trim().is_empty() {
            vec![]
        } else {
            f[2].split_whitespace().map(|s| s.to_string()).collect()
        };
        let refs = if f[8].trim().is_empty() {
            vec![]
        } else {
            f[8]
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        };
        commits.push(CommitInfo {
            hash: f[0].to_string(),
            short_hash: f[1].to_string(),
            parents,
            author_name: f[3].to_string(),
            author_email: f[4].to_string(),
            date: f[5].to_string(),
            committer_date: f[6].to_string(),
            commit_timestamp: f[7].parse().unwrap_or_default(),
            patch_id: None,
            refs,
            subject: f[9].to_string(),
            body: f[10].to_string(),
            is_stash: false,
            stash_index: None,
            stash_branch: None,
            other_refs_only: false,
        });
    }
    commits
}

/// Date-order the combined history without ever placing a parent before one of
/// its displayed children. This matters when older stash reflog tips are added
/// after the initial `git log --date-order`: sorting their RFC 3339 strings
/// directly both ignores topology and misorders equivalent `Z` / offset dates.
fn sort_commits_date_order(commits: &mut Vec<CommitInfo>) {
    let index_by_hash: HashMap<&str, usize> = commits
        .iter()
        .enumerate()
        .map(|(index, commit)| (commit.hash.as_str(), index))
        .collect();
    let mut parents: Vec<Vec<usize>> = vec![Vec::new(); commits.len()];
    let mut child_counts = vec![0usize; commits.len()];

    for (child_index, commit) in commits.iter().enumerate() {
        for parent in &commit.parents {
            if let Some(&parent_index) = index_by_hash.get(parent.as_str()) {
                parents[child_index].push(parent_index);
                child_counts[parent_index] += 1;
            }
        }
    }

    let mut ready: BinaryHeap<(i64, Reverse<usize>, usize)> = BinaryHeap::new();
    for (index, &child_count) in child_counts.iter().enumerate() {
        if child_count == 0 {
            ready.push((commits[index].commit_timestamp, Reverse(index), index));
        }
    }

    let mut ordered = Vec::with_capacity(commits.len());
    while let Some((_, _, index)) = ready.pop() {
        ordered.push(commits[index].clone());
        for &parent_index in &parents[index] {
            child_counts[parent_index] -= 1;
            if child_counts[parent_index] == 0 {
                ready.push((
                    commits[parent_index].commit_timestamp,
                    Reverse(parent_index),
                    parent_index,
                ));
            }
        }
    }

    if ordered.len() == commits.len() {
        *commits = ordered;
    }
}

#[tauri::command]
pub async fn git_log(
    path: String,
    limit: Option<u32>,
    include_other_refs: Option<bool>,
    include_patch_ids: Option<bool>,
) -> Result<Vec<CommitInfo>, String> {
    run_blocking(move || {
    let limit = limit.unwrap_or(400);
    let include_other_refs = include_other_refs.unwrap_or(false);
    let ref_args = history_ref_args(&path, include_other_refs);
    // refs/stash reaches only the newest entry. Capture every reflog tip first,
    // then merge any older tips into the ordinary branch/tag history below.
    let stash_out = run_git(&path, &["stash", "list", "--format=%H%x1f%gs"])
        .unwrap_or_default();
    let mut stash_meta: HashMap<String, StashMeta> = HashMap::new();
    for (index, line) in stash_out.lines().filter(|line| !line.trim().is_empty()).enumerate() {
        let mut parts = line.splitn(2, '\x1f');
        let hash = parts.next().unwrap_or("").trim();
        if hash.is_empty() {
            continue;
        }
        let (branch, _) = split_stash_subject(parts.next().unwrap_or(""));
        stash_meta.insert(hash.to_string(), StashMeta { index, branch });
    }

    let max_count = format!("--max-count={limit}");
    let mut log_args: Vec<&str> = vec!["log"];
    log_args.extend(ref_args.iter().copied());
    log_args.extend(["--date-order", max_count.as_str(), COMMIT_FORMAT]);
    let out = run_git(&path, &log_args)?;
    let mut res = parse_commit_log(&out);

    // Older stash tips live only in the reflog. Read exactly those commits with
    // --no-walk so their base histories are not duplicated, then date-sort the
    // combined result back into one timeline. This also guarantees that stashes
    // older than the normal history limit remain visible.
    let existing: HashSet<&str> = res.iter().map(|c| c.hash.as_str()).collect();
    let missing_stashes: Vec<&str> = stash_meta
        .keys()
        .map(String::as_str)
        .filter(|hash| !existing.contains(hash))
        .collect();
    if !missing_stashes.is_empty() {
        let mut args = vec!["log", "--no-walk=sorted", COMMIT_FORMAT];
        args.extend(missing_stashes);
        let older = run_git(&path, &args)?;
        res.extend(parse_commit_log(&older));
        sort_commits_date_order(&mut res);
    }

    // Collapse stashes to a single node. A stash tip is a merge commit whose
    // parents are [base, index, (untracked)]; the index/untracked parents are
    // reachable via --all but belong to no branch. Hide them and keep only the
    // real base parent so the graph renders one node per stash.
    let stash_tips: HashSet<String> = stash_meta.keys().cloned().collect();
    if !stash_tips.is_empty() {
        let mut hidden: HashSet<String> = HashSet::new();
        for c in res.iter_mut() {
            if let Some(meta) = stash_meta.get(&c.hash) {
                c.is_stash = true;
                c.stash_index = Some(meta.index);
                c.stash_branch = Some(meta.branch.clone());
                for p in c.parents.iter().skip(1) {
                    hidden.insert(p.clone());
                }
                c.parents.truncate(1);
            }
        }
        res.retain(|c| !hidden.contains(&c.hash));
    }

    if include_other_refs {
        let other_only = other_ref_only_commits(&path);
        if !other_only.is_empty() {
            for c in res.iter_mut().filter(|c| !c.is_stash) {
                c.other_refs_only = other_only.contains(&c.hash);
            }
        }
    }

    // Patch-ids diff every commit they cover, so only Smart Merge asks for
    // them. They are an enhancement: history must stay available even if an
    // old or unusual Git installation cannot produce them.
    if include_patch_ids.unwrap_or(false) {
        let candidates = patch_id_candidates(&res);
        if let Ok(ids) = stable_patch_ids(&path, &candidates) {
            for c in res.iter_mut() {
                c.patch_id = ids.get(&c.hash).cloned();
            }
        }
    }

    Ok(res)
    })
    .await
}

#[derive(Debug, Serialize)]
pub struct StatusEntry {
    pub path: String,
    pub index_status: String,
    pub work_status: String,
    pub staged: bool,
    pub original_path: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct StagingStatus {
    pub entries: Vec<StatusEntry>,
    pub revision: String,
    /// True when an index/ref change required an authoritative full refresh.
    pub full: bool,
}

fn parse_status_entries(out: &str) -> Vec<StatusEntry> {
    let mut res = Vec::new();
    let mut fields = out.split('\0');
    while let Some(entry) = fields.next() {
        // Records are "XY <path>"; the trailing empty field after the last NUL and
        // any short/garbage record are skipped.
        if entry.len() < 4 {
            continue;
        }
        let x = &entry[0..1];
        let y = &entry[1..2];
        let p = entry[3..].to_string();
        // Porcelain -z puts the destination first, then the original path.
        let original_path = if x == "R" || x == "C" || y == "R" || y == "C" {
            fields.next().map(str::to_string)
        } else {
            None
        };
        let staged = x != " " && x != "?";
        res.push(StatusEntry {
            path: p,
            index_status: x.to_string(),
            work_status: y.to_string(),
            staged,
            original_path,
        });
    }
    res
}

fn read_git_status(path: &str, paths: &[String]) -> Result<Vec<StatusEntry>, String> {
    // `-z` emits NUL-separated, UNQUOTED paths. `-uall` lists untracked files
    // individually. `--no-optional-locks` prevents a read from rewriting the
    // index and feeding back into the watcher.
    let mut args = vec![
        "--literal-pathspecs".to_string(),
        "--no-optional-locks".to_string(),
        "status".to_string(),
        "--porcelain".to_string(),
        "-uall".to_string(),
        "-z".to_string(),
    ];
    if !paths.is_empty() {
        args.push("--".to_string());
        args.extend(paths.iter().cloned());
    }
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    run_git(path, &refs).map(|out| parse_status_entries(&out))
}

#[tauri::command]
pub async fn git_status(path: String) -> Result<Vec<StatusEntry>, String> {
    run_blocking(move || read_git_status(&path, &[])).await
}

fn validate_working_paths(paths: &[String]) -> Result<(), String> {
    use std::path::{Component, Path};
    for item in paths {
        let candidate = Path::new(item);
        if item.is_empty()
            || item.contains('\0')
            || candidate.is_absolute()
            || !candidate.components().any(|part| matches!(part, Component::Normal(_)))
            || candidate.components().any(|part| {
                matches!(part, Component::Prefix(_) | Component::RootDir | Component::ParentDir)
            })
        {
            return Err("工作区事件包含无效路径".into());
        }
    }
    Ok(())
}

/// Incremental status for a coalesced batch of working-tree paths. Invalid or
/// oversized batches fall back to the caller's next full reconciliation.
#[tauri::command]
pub async fn git_status_paths(path: String, paths: Vec<String>) -> Result<Vec<StatusEntry>, String> {
    run_blocking(move || {
        if paths.is_empty() || paths.len() > 256 {
            return read_git_status(&path, &[]);
        }
        validate_working_paths(&paths)?;
        read_git_status(&path, &paths)
    })
    .await
}

/// Share a lock across aliases of the same checkout without retaining closed
/// repositories forever. Git still provides its own cross-process index lock.
fn with_staging_lock<T>(path: &str, action: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    static LOCKS: OnceLock<Mutex<HashMap<std::path::PathBuf, Weak<Mutex<()>>>>> = OnceLock::new();
    let git_dir = run_git(path, &["rev-parse", "--absolute-git-dir"])?;
    let key = std::fs::canonicalize(git_dir.trim()).map_err(|e| format!("无法打开仓库：{e}"))?;
    let lock = {
        let mut locks = LOCKS.get_or_init(Mutex::default).lock().map_err(|e| e.to_string())?;
        locks.retain(|_, value| value.strong_count() > 0);
        match locks.get(&key).and_then(Weak::upgrade) {
            Some(lock) => lock,
            None => {
                let lock = Arc::new(Mutex::new(()));
                locks.insert(key, Arc::downgrade(&lock));
                lock
            }
        }
    };
    let _guard = lock.lock().map_err(|e| e.to_string())?;
    action()
}

/// Hash only commit-relevant index entries, so editing working files or Git's
/// stat-cache refresh does not invalidate a reviewed staging snapshot. No Git
/// object is written and conflict stages remain readable (unlike write-tree).
fn staging_revision(path: &str) -> Result<String, String> {
    use std::io::Write;
    let branch = run_git(path, &["symbolic-ref", "--quiet", "HEAD"]).ok();
    let head = match run_git(path, &["rev-parse", "--verify", "HEAD"]) {
        Ok(head) => head,
        Err(_) if branch.is_some() => "unborn".into(),
        Err(error) => return Err(error),
    };
    let entries = git_auth_command(path, &["--no-optional-locks", "ls-files", "--stage", "-z"], None)
        .output().map_err(|e| format!("无法执行 git：{e}"))?;
    if !entries.status.success() {
        return Err(String::from_utf8_lossy(&entries.stderr).trim().to_string());
    }
    // ls-files cannot distinguish an intent-to-add empty file from a truly
    // staged empty file. The cached raw diff captures that commit distinction.
    let staged_diff = git_auth_command(path, &["--no-optional-locks", "diff", "--cached",
        "--raw", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv", "-z"], None)
        .output().map_err(|e| format!("无法执行 git：{e}"))?;
    if !staged_diff.status.success() {
        return Err(String::from_utf8_lossy(&staged_diff.stderr).trim().to_string());
    }
    let mut input = snapshot_hash::SnapshotHasher::new();
    input.write_all(branch.as_deref().unwrap_or("detached").as_bytes())
        .and_then(|_| input.write_all(b"\0"))
        .and_then(|_| input.write_all(head.as_bytes()))
        .and_then(|_| input.write_all(b"\0"))
        .and_then(|_| input.write_all(&entries.stdout))
        .and_then(|_| input.write_all(b"\0"))
        .and_then(|_| input.write_all(&staged_diff.stdout))
        .map_err(|e| format!("无法读取暂存区快照：{e}"))?;
    Ok(input.finish())
}

#[derive(Clone, PartialEq, Eq)]
struct StagingFileStamp {
    size: u64,
    modified: Option<std::time::SystemTime>,
    created: Option<std::time::SystemTime>,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
}

fn staging_file_stamp(path: &std::path::Path) -> Result<Option<StagingFileStamp>, String> {
    let metadata = match std::fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("无法读取暂存区快照：{error}")),
    };
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    Ok(Some(StagingFileStamp {
        size: metadata.len(), modified: metadata.modified().ok(), created: metadata.created().ok(),
        #[cfg(unix)]
        identity: (metadata.dev(), metadata.ino(), metadata.ctime(), metadata.ctime_nsec()),
    }))
}

#[derive(Clone, PartialEq, Eq)]
struct StagingStamp {
    index_path: std::path::PathBuf,
    files: Vec<Option<StagingFileStamp>>,
    refs: Vec<Vec<u8>>,
    replacements: Vec<(std::path::PathBuf, Option<StagingFileStamp>)>,
}

fn staging_replacement_stamps(path: &std::path::Path,
    stamps: &mut Vec<(std::path::PathBuf, Option<StagingFileStamp>)>, seen: &mut HashSet<std::path::PathBuf>,
) -> Result<(), String> {
    let stamp = staging_file_stamp(path)?;
    stamps.push((path.to_path_buf(), stamp.clone()));
    if stamp.is_none() || !path.is_dir() { return Ok(()); }
    let canonical = std::fs::canonicalize(path).map_err(|error| format!("无法读取暂存区快照：{error}"))?;
    if !seen.insert(canonical) { return Ok(()); }
    let mut entries = std::fs::read_dir(path).map_err(|error| format!("无法读取暂存区快照：{error}"))?
        .collect::<Result<Vec<_>, _>>().map_err(|error| format!("无法读取暂存区快照：{error}"))?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries { staging_replacement_stamps(&entry.path(), stamps, seen)?; }
    Ok(())
}

impl StagingStamp {
    fn read(roots: &WatchGitRoots, path: &str) -> Result<Self, String> {
        let index_path = std::env::var_os("GIT_INDEX_FILE").map(std::path::PathBuf::from)
            .map(|index| if index.is_absolute() { index } else { std::path::Path::new(path).join(index) })
            .unwrap_or_else(|| roots.git_dir.join("index"));
        let mut files = Vec::new();
        for file in [index_path.clone(), roots.git_dir.join("HEAD"),
            roots.common_dir.join("packed-refs"), roots.common_dir.join("config"),
            roots.git_dir.join("config.worktree"), roots.common_dir.join("reftable/tables.list"),
            roots.git_dir.join("reftable/tables.list")] {
            files.push(staging_file_stamp(&file)?);
        }
        let mut refs = Vec::new();
        let mut next = roots.git_dir.join("HEAD");
        let mut seen = HashSet::new();
        // Follow symbolic refs too; a loose ref can itself point to another ref.
        while seen.insert(next.clone()) {
            let bytes = match std::fs::read(&next) {
                Ok(bytes) => bytes,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
                Err(error) => return Err(format!("无法读取暂存区快照：{error}")),
            };
            files.push(staging_file_stamp(&next)?);
            let symbolic = std::str::from_utf8(&bytes).ok()
                .and_then(|value| value.trim().strip_prefix("ref: ")).map(str::to_string);
            refs.push(bytes);
            let Some(reference) = symbolic else { break; };
            let root = if ["refs/bisect/", "refs/worktree/", "refs/rewritten/"].iter()
                .any(|prefix| reference.starts_with(prefix)) { &roots.git_dir } else { &roots.common_dir };
            next = root.join(reference);
            if seen.len() >= 32 { break; }
        }
        let replacement_base = std::env::var_os("GIT_REPLACE_REF_BASE").unwrap_or_else(|| "refs/replace".into());
        let mut replacements = Vec::new();
        staging_replacement_stamps(&roots.common_dir.join(replacement_base), &mut replacements, &mut HashSet::new())?;
        Ok(Self { index_path, files, refs, replacements })
    }
}

#[derive(Clone)]
struct CachedStaging {
    git_dir: std::path::PathBuf,
    stamp: StagingStamp,
    revision: String,
    renames: Vec<(String, String)>,
}

fn staging_cache() -> &'static Mutex<std::collections::VecDeque<CachedStaging>> {
    static CACHE: OnceLock<Mutex<std::collections::VecDeque<CachedStaging>>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

fn covers_working_path(candidate: &str, scope: &str) -> bool {
    candidate == scope || candidate.strip_prefix(scope).is_some_and(|suffix| suffix.starts_with('/'))
}

fn read_staging_status(path: &str, paths: &[String]) -> Result<StagingStatus, String> {
    let roots = WatchGitRoots::resolve(path)?;
    // Reuse a digest only while the index and relevant refs/config stay unchanged.
    // Mutations still call staging_revision directly before using a reviewed index.
    for _ in 0..3 {
        let before = StagingStamp::read(&roots, path)?;
        let cached = staging_cache().lock().map_err(|error| error.to_string())?
            .iter().find(|entry| entry.git_dir == roots.git_dir && entry.stamp == before).cloned();
        let full = paths.is_empty() || cached.is_none();
        let revision = match &cached {
            Some(entry) if !full => entry.revision.clone(),
            _ => staging_revision(path)?,
        };
        let mut scopes = if full { Vec::new() } else { paths.to_vec() };
        if let Some(cached) = &cached {
            if !full {
                for (destination, source) in &cached.renames {
                    if paths.iter().any(|scope| covers_working_path(destination, scope) || covers_working_path(source, scope)) {
                        scopes.extend([destination.clone(), source.clone()]);
                    }
                }
                scopes.sort(); scopes.dedup();
            }
        }
        let entries = read_git_status(path, &scopes)?;
        if before == StagingStamp::read(&roots, path)? {
            let renames = if full { entries.iter().filter_map(|entry| entry.original_path.as_ref()
                .map(|source| (entry.path.clone(), source.clone()))).collect() }
                else { cached.unwrap().renames };
            let mut cache = staging_cache().lock().map_err(|error| error.to_string())?;
            cache.retain(|entry| entry.git_dir != roots.git_dir);
            cache.push_back(CachedStaging { git_dir: roots.git_dir.clone(), stamp: before, revision: revision.clone(), renames });
            while cache.len() > 4 { cache.pop_front(); }
            return Ok(StagingStatus { entries, revision, full });
        }
    }
    Err("暂存区或当前分支已变化，请刷新后重新提交".into())
}

#[tauri::command]
pub async fn git_staging_status(path: String, paths: Option<Vec<String>>) -> Result<StagingStatus, String> {
    run_blocking(move || with_staging_lock(&path, || {
        let paths = paths.unwrap_or_default();
        if paths.is_empty() || paths.len() > 256 {
            return read_staging_status(&path, &[]);
        }
        validate_working_paths(&paths)?;
        read_staging_status(&path, &paths)
    })).await
}

fn stage_files_inner(path: &str, files: &[String], unstage: bool) -> Result<StagingStatus, String> {
    validate_working_paths(files)?;
    let entries = read_git_status(path, &[])?;
    let mut paths = Vec::new();
    for file in files {
        let Some(entry) = entries.iter().find(|entry| &entry.path == file) else { continue };
        if unstage {
            if !entry.staged { continue; }
        } else if entry.work_status == " " { continue; }
        paths.push(file.clone());
        // Copies must never unstage their source. A staged rename's source has
        // already left the index, so later edits stage only the destination.
        let renamed = if unstage { entry.index_status == "R" } else { entry.work_status == "R" };
        if renamed {
            if let Some(original) = &entry.original_path {
                paths.push(original.clone());
            }
        }
    }
    paths.sort();
    paths.dedup();
    if !paths.is_empty() {
        let mut args = vec!["--literal-pathspecs"];
        if unstage {
            if run_git(path, &["rev-parse", "--verify", "HEAD"]).is_ok() {
                args.extend(["reset", "-q", "HEAD", "--"]);
            } else {
                args.extend(["rm", "--cached", "-r", "-f", "--"]);
            }
        } else {
            args.extend(["add", "-A", "--"]);
        }
        args.extend(paths.iter().map(String::as_str));
        run_git(path, &args)?;
    }
    read_staging_status(path, &[])
}

fn ignore_untracked_inner(path: &str, file: &str, directory: bool) -> Result<StagingStatus, String> {
    use std::io::Write;
    validate_working_paths(&[file.to_owned()])?;
    if file.contains(['\r', '\n']) {
        return Err("无法为包含换行符的路径创建忽略规则".into());
    }
    let entries = read_git_status(path, &[file.to_owned()])?;
    if !entries.iter().any(|e| e.path == file && e.index_status == "?" && e.work_status == "?") {
        return Err("只能忽略当前未跟踪的文件，请刷新后重试".into());
    }
    let target = if directory {
        file.rsplit_once('/').ok_or("文件没有可忽略的上级目录")?.0
    } else { file };
    // A per-directory .gitignore takes precedence over info/exclude.
    if let Ok(details) = run_git(path, &["check-ignore", "-v", "-z", "--", &format!("./{target}")]) {
        let mut fields = details.split('\0');
        let source = fields.next().unwrap_or("");
        if std::path::Path::new(source).file_name().is_some_and(|name| name == ".gitignore")
            && fields.nth(1).is_some_and(|pattern| pattern.starts_with('!')) {
            return Err("此路径被 .gitignore 显式包含，请选择忽略所在目录或调整该规则".into());
        }
    }
    let roots = WatchGitRoots::resolve(path)?;
    let info = roots.common_dir.join("info");
    let exclude = info.join("exclude");
    std::fs::create_dir_all(&info).map_err(|e| e.to_string())?;
    if std::fs::symlink_metadata(&info).map_err(|e| e.to_string())?.file_type().is_symlink()
        || std::fs::symlink_metadata(&exclude).is_ok_and(|m| !m.is_file()) {
        return Err("无法写入非常规的本地忽略文件".into());
    }
    let mut rule = String::from("\n/");
    for ch in target.chars() {
        if matches!(ch, '\\' | '*' | '?' | '[' | ']' | ' ') { rule.push('\\'); }
        rule.push(ch);
    }
    if directory { rule.push('/'); }
    rule.push('\n');
    std::fs::OpenOptions::new().create(true).append(true).open(exclude)
        .and_then(|mut out| out.write_all(rule.as_bytes())).map_err(|e| e.to_string())?;
    let status = read_staging_status(path, &[])?;
    if status.entries.iter().any(|e| e.path == file) {
        return Err("已添加本地规则，但文件仍有可见改动，请检查 Git 忽略规则".into());
    }
    Ok(status)
}

#[tauri::command]
pub async fn git_ignore_untracked(path: String, file: String, directory: bool) -> Result<StagingStatus, String> {
    run_blocking(move || with_staging_lock(&path, || ignore_untracked_inner(&path, &file, directory))).await
}

#[tauri::command]
pub async fn git_stage_files(path: String, files: Vec<String>) -> Result<StagingStatus, String> {
    run_blocking(move || with_staging_lock(&path, || stage_files_inner(&path, &files, false))).await
}

#[tauri::command]
pub async fn git_unstage_files(path: String, files: Vec<String>) -> Result<StagingStatus, String> {
    run_blocking(move || with_staging_lock(&path, || stage_files_inner(&path, &files, true))).await
}

#[derive(Serialize)]
pub struct FileStat {
    pub path: String,
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
}

/// Parse paired `--numstat -z` + `--name-status -z` output into per-file stats.
/// `-z` gives NUL-separated, UNQUOTED paths (spaces / 中文 / quotes survive intact),
/// which the newline form would wrap in C-style quotes and corrupt. A rename/copy
/// carries its old + new paths as two extra NUL fields in BOTH streams; we keep the
/// new path. numstat marks a rename with an empty path column; name-status with an
/// `R`/`C` status letter.
fn parse_diff_files(numstat: &str, names: &str) -> Vec<FileStat> {
    let mut adds: std::collections::HashMap<String, (u32, u32)> = std::collections::HashMap::new();
    let mut it = numstat.split('\0');
    while let Some(field) = it.next() {
        if field.is_empty() {
            continue;
        }
        let cols: Vec<&str> = field.splitn(3, '\t').collect();
        if cols.len() < 3 {
            continue;
        }
        let a = cols[0].parse::<u32>().unwrap_or(0);
        let d = cols[1].parse::<u32>().unwrap_or(0);
        let p = if cols[2].is_empty() {
            let _old = it.next();
            it.next().unwrap_or("").to_string()
        } else {
            cols[2].to_string()
        };
        if !p.is_empty() {
            adds.insert(p, (a, d));
        }
    }
    let mut res = Vec::new();
    let mut it = names.split('\0');
    while let Some(status) = it.next() {
        if status.is_empty() {
            continue;
        }
        let letter = status.chars().next().unwrap_or('M').to_string();
        let p = if letter == "R" || letter == "C" {
            let _old = it.next();
            it.next().unwrap_or("").to_string()
        } else {
            it.next().unwrap_or("").to_string()
        };
        if p.is_empty() {
            continue;
        }
        let (a, d) = adds.get(&p).copied().unwrap_or((0, 0));
        res.push(FileStat {
            path: p,
            status: letter,
            additions: a,
            deletions: d,
        });
    }
    res
}

/// Files changed in a commit, with per-file add/delete counts.
#[tauri::command]
pub async fn commit_files(path: String, hash: String) -> Result<Vec<FileStat>, String> {
    run_blocking(move || {
        let numstat = run_git(&path, &["show", COMMIT_DIFF_BASE, "--format=", "--numstat", "-M", "-z", &hash, "--"])?;
        let names = run_git(&path, &["show", COMMIT_DIFF_BASE, "--format=", "--name-status", "-M", "-z", &hash, "--"])?;
        Ok(parse_diff_files(&numstat, &names))
    })
    .await
}

const COMMIT_DIFF_BASE: &str = "--diff-merges=first-parent";

/// Diff of a single file within a commit.
#[tauri::command]
pub async fn commit_file_diff(path: String, hash: String, file: String) -> Result<String, String> {
    run_blocking(move || run_git(&path, &["show", COMMIT_DIFF_BASE, "--format=", "-M", &hash, "--", &file])).await
}

#[derive(Serialize)]
pub struct FileContent {
    kind: String, // "text" | "binary" | "too_large" | "empty" | "missing"
    content: String,
    lines: usize,
    size: u64,
}

/// Read the selected file from a commit, stash, or the working tree. Code view
/// is loaded on demand, and the size guard runs before a Git blob is buffered.
#[tauri::command]
pub async fn git_file_content(
    path: String,
    file: String,
    hash: Option<String>,
    stash_index: Option<usize>,
    before: bool,
) -> Result<FileContent, String> {
    run_blocking(move || {
        use std::path::{Component, Path};

        const MAX_SIZE: u64 = 1_000_000;
        let empty = |kind: &str, size: u64| FileContent {
            kind: kind.into(), content: String::new(), lines: 0, size,
        };
        let relative = Path::new(&file);
        if file.is_empty()
            || file.contains('\0')
            || relative.is_absolute()
            || relative.components().any(|part| {
                matches!(part, Component::Prefix(_) | Component::RootDir | Component::ParentDir)
            })
        {
            return Err("无效的文件路径".into());
        }
        if hash.is_some() && stash_index.is_some() {
            return Err("文件版本不明确".into());
        }

        let spec = if let Some(hash) = hash {
            if !matches!(hash.len(), 40 | 64) || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err("无效的提交哈希".into());
            }
            Some(format!("{}:{file}", if before { format!("{hash}^1") } else { hash }))
        } else if let Some(index) = stash_index {
            Some(format!("stash@{{{index}}}{}:{file}", if before { "^1" } else { "" }))
        } else if before {
            Some(format!("HEAD:{file}"))
        } else {
            None
        };

        let bytes = if let Some(spec) = spec {
            let size = match run_git(&path, &["cat-file", "-s", &spec]) {
                Ok(value) => value.trim().parse::<u64>().map_err(|e| e.to_string())?,
                Err(_) => return Ok(empty("missing", 0)),
            };
            if size > MAX_SIZE { return Ok(empty("too_large", size)); }
            let output = git_auth_command(&path, &["cat-file", "blob", &spec], None)
                .output().map_err(|e| format!("无法读取文件：{e}"))?;
            if !output.status.success() { return Ok(empty("missing", 0)); }
            if output.stdout.len() as u64 > MAX_SIZE { return Ok(empty("too_large", output.stdout.len() as u64)); }
            output.stdout
        } else {
            let full = Path::new(&path).join(relative);
            let meta = match std::fs::symlink_metadata(&full) {
                Ok(value) => value,
                Err(_) => return Ok(empty("missing", 0)),
            };
            if !meta.file_type().is_file() { return Ok(empty("binary", meta.len())); }
            if meta.len() > MAX_SIZE { return Ok(empty("too_large", meta.len())); }
            let repo = std::fs::canonicalize(&path).map_err(|e| e.to_string())?;
            let resolved = std::fs::canonicalize(&full).map_err(|e| e.to_string())?;
            if !resolved.starts_with(repo) { return Err("文件不在仓库内".into()); }
            std::fs::read(&full).map_err(|e| e.to_string())?
        };

        let size = bytes.len() as u64;
        if size > MAX_SIZE { return Ok(empty("too_large", size)); }
        if size == 0 { return Ok(empty("empty", 0)); }
        if bytes.contains(&0) { return Ok(empty("binary", size)); }
        let content = match String::from_utf8(bytes) {
            Ok(value) => value,
            Err(_) => return Ok(empty("binary", size)),
        };
        Ok(FileContent { kind: "text".into(), lines: content.lines().count(), content, size })
    }).await
}

#[cfg(test)]
mod commit_detail_tests {
    use super::{commit_file_diff, commit_files, git_file_content};
    use std::process::Command;

    fn git(repo: &std::path::Path, args: &[&str]) -> String {
        let output = Command::new("git").arg("-C").arg(repo).args(args).output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8(output.stdout).unwrap().trim().to_string()
    }

    #[test]
    fn commit_details_compare_merges_with_the_first_parent() {
        let repo = std::env::temp_dir().join(format!(
            "gitkit-commit-details-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos(),
        ));
        std::fs::create_dir(&repo).unwrap();
        git(&repo, &["init", "--quiet", "-b", "main"]);
        git(&repo, &["config", "user.name", "Test"]);
        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "commit.gpgsign", "false"]);
        let commit_file = |file: &str| {
            std::fs::write(repo.join(file), format!("{file}\n")).unwrap();
            git(&repo, &["add", "--", file]);
            git(&repo, &["commit", "--quiet", "-m", file]);
            git(&repo, &["rev-parse", "HEAD"])
        };
        let root = commit_file("root.txt");
        git(&repo, &["checkout", "--quiet", "-b", "feature"]);
        let feature = commit_file("feature.txt");
        git(&repo, &["checkout", "--quiet", "main"]);
        let target = commit_file("target.txt");
        git(&repo, &["merge", "--quiet", "--no-ff", "-m", "merge feature", "feature"]);
        let merge = git(&repo, &["rev-parse", "HEAD"]);
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let path = repo.to_string_lossy().into_owned();

        for (revision, file) in [(&root, "root.txt"), (&feature, "feature.txt"), (&merge, "feature.txt")] {
            let files = runtime.block_on(commit_files(path.clone(), revision.clone())).unwrap();
            assert_eq!(files.len(), 1);
            assert_eq!(files[0].path, file);
            assert_eq!(files[0].status, "A");
            assert_eq!((files[0].additions, files[0].deletions), (1, 0));

            let diff = runtime.block_on(commit_file_diff(path.clone(), revision.clone(), file.into())).unwrap();
            let expected = if revision == &merge {
                git(&repo, &["diff", "-M", &target, &merge, "--", file])
            } else {
                git(&repo, &["show", "--format=", "-M", revision, "--", file])
            };
            assert_eq!(diff.trim(), expected);
            assert!(diff.contains(&format!("+{file}")));
        }
        std::fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn reads_the_requested_version_and_rejects_unsafe_previews() {
        let repo = std::env::temp_dir().join(format!(
            "gitkit-code-preview-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos(),
        ));
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "--quiet"]);
        std::fs::write(repo.join("file.ts"), "const value = 1;\n").unwrap();
        git(&repo, &["add", "file.ts"]);
        git(&repo, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "add"]);
        let first = git(&repo, &["rev-parse", "HEAD"]);
        std::fs::write(repo.join("file.ts"), "const value = 2;\n").unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let path = repo.to_string_lossy().into_owned();

        let committed = runtime.block_on(git_file_content(path.clone(), "file.ts".into(), Some(first), None, false)).unwrap();
        assert_eq!(committed.content, "const value = 1;\n");
        let working = runtime.block_on(git_file_content(path.clone(), "file.ts".into(), None, None, false)).unwrap();
        assert_eq!(working.content, "const value = 2;\n");

        git(&repo, &["stash", "push", "--quiet", "-m", "fixture"]);
        let stashed = runtime.block_on(git_file_content(path.clone(), "file.ts".into(), None, Some(0), false)).unwrap();
        assert_eq!(stashed.content, "const value = 2;\n");
        let stash_base = runtime.block_on(git_file_content(path.clone(), "file.ts".into(), None, Some(0), true)).unwrap();
        assert_eq!(stash_base.content, "const value = 1;\n");

        git(&repo, &["rm", "-f", "--quiet", "file.ts"]);
        git(&repo, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "delete"]);
        let deleted = git(&repo, &["rev-parse", "HEAD"]);
        let before = runtime.block_on(git_file_content(path.clone(), "file.ts".into(), Some(deleted.clone()), None, true)).unwrap();
        assert_eq!(before.content, "const value = 1;\n");
        let after = runtime.block_on(git_file_content(path.clone(), "file.ts".into(), Some(deleted), None, false)).unwrap();
        assert_eq!(after.kind, "missing");

        std::fs::write(repo.join("binary.dat"), [0, 1, 2]).unwrap();
        let binary = runtime.block_on(git_file_content(path.clone(), "binary.dat".into(), None, None, false)).unwrap();
        assert_eq!(binary.kind, "binary");
        std::fs::write(repo.join("large.txt"), vec![b'x'; 1_000_001]).unwrap();
        let large = runtime.block_on(git_file_content(path.clone(), "large.txt".into(), None, None, false)).unwrap();
        assert_eq!(large.kind, "too_large");
        assert!(runtime.block_on(git_file_content(path, "../outside".into(), None, None, false)).is_err());
        std::fs::remove_dir_all(repo).unwrap();
    }
}

/// Use the same file-level status as the changes list, including untracked files.
#[tauri::command]
pub async fn git_has_changes(path: String) -> Result<bool, String> {
    run_blocking(move || Ok(!read_git_status(&path, &[])?.is_empty())).await
}

/// Discard working-tree changes to a single file. A tracked file is reset to its
/// HEAD version (`checkout HEAD -- <file>`); an untracked file/dir is deleted
/// (`clean -fd -- <file>`). Destructive — the UI confirms first.
#[tauri::command]
pub async fn git_discard_file(path: String, file: String) -> Result<(), String> {
    run_blocking(move || {
        // `ls-files --error-unmatch` exits non-zero for a path git isn't tracking.
        let tracked = run_git(&path, &["ls-files", "--error-unmatch", "--", &file]).is_ok();
        if tracked {
            run_git(&path, &["checkout", "HEAD", "--", &file])?;
        } else {
            run_git(&path, &["clean", "-fd", "--", &file])?;
        }
        Ok(())
    })
    .await
}

/// Discard ALL working-tree changes: reset tracked files to HEAD and remove every
/// untracked file/dir. Destructive — the UI confirms first.
#[tauri::command]
pub async fn git_discard_all(path: String) -> Result<(), String> {
    run_blocking(move || with_staging_lock(&path, || {
        local_merge::ensure_no_operation(&path)?;
        run_git(&path, &["reset", "--hard", "HEAD"])?;
        run_git(&path, &["clean", "-fd"])?;
        Ok(())
    }))
    .await
}

#[derive(Serialize)]
pub struct DepInfo {
    pub name: String,
    pub found: bool,
    pub version: String,
    pub path: String,
}

/// Probe a CLI dependency: resolve its path (`command -v`) and read its version,
/// using the same augmented PATH the git subprocesses get so the result matches
/// what the app can actually run.
fn probe_dep(bin: &str, version_args: &[&str]) -> DepInfo {
    #[cfg(not(windows))]
    let mut locate = command("sh");
    #[cfg(not(windows))]
    locate.args(["-c", r#"command -v "$1""#, "sh", bin]);
    #[cfg(windows)]
    let mut locate = command("where.exe");
    #[cfg(windows)]
    locate.arg(bin);

    let path = locate.env("PATH", augmented_path())
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).lines().next().unwrap_or_default().trim().to_string())
        .unwrap_or_default();
    let version = command(bin)
        .env("PATH", augmented_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .args(version_args)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).lines().next().unwrap_or_default().trim().to_string())
        .unwrap_or_default();
    DepInfo {
        name: bin.to_string(),
        found: !path.is_empty() || !version.is_empty(),
        version,
        path,
    }
}

/// Report the installed CLI tools visible to GitKit.
#[tauri::command]
pub async fn check_deps() -> Result<Vec<DepInfo>, String> {
    run_blocking(|| {
        Ok(vec![
            probe_dep("git", &["--version"]),
            probe_dep("git-lfs", &["version"]),
            probe_dep("gh", &["--version"]),
            probe_dep("glab", &["--version"]),
            probe_dep("ksdiff", &["--version"]),
        ])
    })
    .await
}

/// Check out a branch. Fails (with git's message) if the switch is unsafe. Runs
/// off the UI thread so a slow checkout doesn't freeze the app.
#[tauri::command]
pub async fn git_checkout(path: String, branch: String) -> Result<(), String> {
    run_blocking(move || with_staging_lock(&path, || {
        local_merge::ensure_no_operation(&path)?;
        run_git_nohooks(&path, &["checkout", &branch])?;
        Ok(())
    }))
    .await
}

/// Switch to a local branch tracking the selected remote ref, creating one when needed.
#[tauri::command]
pub async fn git_checkout_remote(path: String, branch: String) -> Result<String, String> {
    run_blocking(move || with_staging_lock(&path, || {
        local_merge::ensure_no_operation(&path)?;
        let target = format!("refs/remotes/{branch}");
        let refs = project_overview::read_overview_refs(
            &path, "--format=%(refname)%1f%(symref)%1f%(upstream)%1f%(HEAD)", &["refs/heads", &target],
        )?;
        let mut target_exists = false;
        let mut tracking_branch = None;
        for line in refs.lines() {
            let fields: Vec<&str> = line.split('\x1f').collect();
            let [reference, symbolic, upstream, head] = fields.as_slice() else { continue };
            if !symbolic.is_empty() {
                continue;
            }
            if *reference == target {
                target_exists = true;
            }
            if *upstream == target && (tracking_branch.is_none() || *head == "*") {
                tracking_branch = reference.strip_prefix("refs/heads/");
            }
        }
        if !target_exists {
            return Err(format!("找不到远端分支 {branch}，请先获取远端更新"));
        }
        if let Some(name) = tracking_branch {
            run_git_nohooks(&path, &["switch", "--no-guess", "--", name])?;
            return Ok(name.to_owned());
        }
        // Git derives the local name from the remote's fetch refspec and
        // refuses to overwrite a local branch already using that name.
        run_git_nohooks(&path, &["checkout", "-l", "--track", &target, "--"])?;
        Ok(run_git(&path, &["branch", "--show-current"])?.trim_end().to_owned())
    })).await
}

/// Git's canonical empty-tree object id, used as the merge base when a commit
/// has no parent (a root commit) so `merge-tree` still has something to diff.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// Parse `git merge-tree --write-tree --name-only` output: line 1 is the merged
/// tree oid, the lines up to the first blank line are the conflicted paths, and
/// anything after is informational. Dedups while preserving order.
fn parse_merge_tree_conflicts(stdout: &str) -> Vec<String> {
    let mut files = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for line in stdout.lines().skip(1) {
        if line.is_empty() {
            break;
        }
        let f = line.trim();
        if !f.is_empty() && seen.insert(f.to_string()) {
            files.push(f.to_string());
        }
    }
    files
}

/// Paths with unmerged (conflicted) index entries — i.e. what's left to resolve
/// while a cherry-pick/merge is in progress.
fn unmerged_files(repo: &str) -> Vec<String> {
    // `-z` → NUL-separated, unquoted paths (safe for spaces / 中文).
    run_git(repo, &["diff", "--name-only", "--diff-filter=U", "-z"])
        .map(|s| {
            s.split('\0')
                .map(|l| l.to_string())
                .filter(|l| !l.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// Launch Kaleidoscope (`ksdiff`) as git's merge tool for every conflicted file.
/// The tool config is injected inline via `-c`, leaving the user's git config
/// untouched. Blocks until the user finishes resolving in Kaleidoscope.
fn launch_kaleidoscope_mergetool(repo: &str) -> Result<(), String> {
    let cmd_cfg = "mergetool.kaleidoscope.cmd=ksdiff --merge --output \"$MERGED\" \
                   --base \"$BASE\" -- \"$LOCAL\" \"$REMOTE\"";
    let out = command("git")
        .arg("-C")
        .arg(repo)
        .env("PATH", augmented_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .args([
            "-c",
            cmd_cfg,
            "-c",
            "mergetool.kaleidoscope.trustExitCode=true",
            "mergetool",
            "--tool=kaleidoscope",
            "--no-prompt",
        ])
        .output()
        .map_err(|e| format!("无法启动 Kaleidoscope：{e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "Kaleidoscope 合并未完成".to_string()
        } else {
            err
        });
    }
    Ok(())
}

/// Predict whether cherry-picking `hash` onto `target` (or the current branch)
/// would conflict, WITHOUT touching the working tree or index. Runs an in-memory
/// 3-way merge via `git merge-tree`: base = the commit's first parent, ours = the
/// target branch tip, theirs = the commit. Returns the paths that would conflict
/// (empty ⇒ the cherry-pick applies cleanly).
#[tauri::command]
pub async fn git_cherry_pick_preflight(
    path: String,
    hash: String,
    target: Option<String>,
) -> Result<Vec<String>, String> {
    run_blocking(move || {
        // "ours": the branch the commit will land on.
        let ours = target
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("HEAD")
            .to_string();
        // "base": the commit's first parent, or the empty tree for a root commit.
        let base = match run_git(&path, &["rev-parse", "--verify", "--quiet", &format!("{hash}^")]) {
            Ok(p) if !p.trim().is_empty() => p.trim().to_string(),
            _ => EMPTY_TREE.to_string(),
        };
        let out = command("git")
            .arg("-C")
            .arg(&path)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("PATH", augmented_path())
            .args([
                "merge-tree",
                "--write-tree",
                "--name-only",
                &format!("--merge-base={base}"),
                &ours,
                &hash,
            ])
            .output()
            .map_err(|e| format!("无法执行 git：{e}"))?;
        match out.status.code() {
            Some(0) => Ok(Vec::new()), // clean merge
            Some(1) => Ok(parse_merge_tree_conflicts(
                &String::from_utf8_lossy(&out.stdout),
            )),
            _ => {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Err(if err.is_empty() {
                    "Cherry-pick 预检失败".to_string()
                } else {
                    err
                })
            }
        }
    })
    .await
}

#[derive(Debug, Serialize)]
pub struct CherryPickResult {
    /// "clean" — applied cleanly; "resolved" — conflicts resolved via Kaleidoscope
    /// and paused for review/continue; "conflict" — left mid-cherry-pick with
    /// unresolved files.
    pub status: String,
    pub conflicts: Vec<String>,
}

/// Cherry-pick a commit. When `target` is given and isn't the current branch,
/// check it out first so the commit lands on that branch. A conflict is not a
/// hard error: it leaves the repo in a resolvable `CHERRY_PICK_HEAD` state and is
/// reported as `status: "conflict"`. When `use_kaleidoscope` is set, conflicts are
/// opened in Kaleidoscope and left paused for review, even when fully resolved.
#[tauri::command]
pub async fn git_cherry_pick(
    path: String,
    hash: String,
    target: Option<String>,
    use_kaleidoscope: bool,
) -> Result<CherryPickResult, String> {
    run_blocking(move || with_staging_lock(&path, || {
        local_merge::ensure_no_operation(&path)?;
        if let Some(t) = target.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let cur = run_git(&path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
            if cur.trim() != t {
                run_git(&path, &["checkout", t])?;
            }
        }
        let applied = run_git(&path, &["-c", "core.editor=true", "cherry-pick", &hash]);
        if applied.is_ok() {
            return Ok(CherryPickResult {
                status: "clean".to_string(),
                conflicts: Vec::new(),
            });
        }
        // Non-zero exit: a conflict leaves unmerged entries; anything else is a
        // genuine failure (dirty tree, empty commit, …) that we surface verbatim.
        let conflicts = unmerged_files(&path);
        if conflicts.is_empty() {
            return Err(applied.unwrap_err());
        }
        if use_kaleidoscope {
            // The tool updates files/index, then the user reviews before the
            // explicit continue action. Tool errors remain visible to the UI.
            launch_kaleidoscope_mergetool(&path)?;
            let remaining = unmerged_files(&path);
            if remaining.is_empty() {
                return Ok(CherryPickResult {
                    status: "resolved".to_string(),
                    conflicts: Vec::new(),
                });
            }
            return Ok(CherryPickResult {
                status: "conflict".to_string(),
                conflicts: remaining,
            });
        }
        Ok(CherryPickResult {
            status: "conflict".to_string(),
            conflicts,
        })
    }))
    .await
}

#[derive(Debug, Serialize)]
pub struct CommittedBranch {
    pub name: String,
    pub head_hash: String,
    pub tip: Option<CommitInfo>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
}

/// Return the current branch and its actual tip without walking the full history.
fn committed_branch(path: &str) -> Result<CommittedBranch, String> {
    let reference = run_git(path, &["symbolic-ref", "--quiet", "HEAD"])?;
    let reference = reference.trim();
    let format = "--format=%(refname)%1f%(refname:short)%1f%(objectname)%1f%(upstream)%1f%(upstream:short)";
    let refs = run_git(path, &["for-each-ref", format, reference])?;
    let fields = refs.lines().find_map(|line| {
        let fields: Vec<_> = line.split('\x1f').collect();
        (fields.len() == 5 && fields[0] == reference).then_some(fields)
    }).ok_or("无法读取分支信息")?;
    let (ahead, behind) = if fields[3].is_empty() {
        (0, 0)
    } else {
        let comparison = format!("{}...{}", fields[2], fields[3]);
        let output = run_git(path, &["rev-list", "--left-right", "--count", &comparison, "--"])?;
        let counts = output.split_whitespace().map(str::parse::<u32>)
            .collect::<Result<Vec<_>, _>>().map_err(|_| "无法读取分支提交数量")?;
        if counts.len() != 2 { return Err("无法读取分支提交数量".into()); }
        (counts[0], counts[1])
    };
    // Pin the row to the sampled SHA even if HEAD moves again. A read failure
    // must not turn a successful commit into an error or lose the push count.
    let tip = run_git(path, &["log", "-1", COMMIT_FORMAT, fields[2], "--"])
        .ok().and_then(|out| parse_commit_log(&out).into_iter().next());
    Ok(CommittedBranch {
        name: reference.strip_prefix("refs/heads/").unwrap_or(fields[1]).to_string(),
        head_hash: fields[2].to_string(),
        tip,
        upstream: if fields[4].is_empty() { None } else { Some(fields[4].to_string()) },
        ahead,
        behind,
    })
}

/// Commit the reviewed index as-is. Identity overrides remain per-command and
/// never modify repository or global configuration.
fn commit_index_inner(
    path: &str, message: &str, expected_revision: &str,
    name: Option<&str>, email: Option<&str>,
) -> Result<Option<CommittedBranch>, String> {
    if local_merge::active_operation_kind(path)?.is_some() {
        return Err("请先完成当前 Git 操作；合并请使用继续合并".into());
    }
    if message.trim().is_empty() {
        return Err("提交信息不能为空".into());
    }
    if expected_revision.is_empty() || staging_revision(path)? != expected_revision {
        return Err("暂存区或当前分支已变化，请刷新后重新提交".into());
    }
    if !run_git(path, &["ls-files", "--unmerged", "-z"])?.is_empty() {
        return Err("仍有未解决的冲突，无法提交".into());
    }
    if run_git(path, &["diff", "--cached", "--name-only", "-z"])?.is_empty() {
        return Err("没有要提交的文件".into());
    }
    let name_cfg = name.map(str::trim).filter(|value| !value.is_empty())
        .map(|value| format!("user.name={value}"));
    let email_cfg = email.map(str::trim).filter(|value| !value.is_empty())
        .map(|value| format!("user.email={value}"));
    let mut args = Vec::new();
    for config in [&name_cfg, &email_cfg].into_iter().flatten() {
        args.extend(["-c", config.as_str()]);
    }
    args.extend(["commit", "-m", message.trim()]);
    run_git(path, &args)?;
    // Once Git committed, a failed status read must not report a failed commit
    // and invite a duplicate retry. The normal repository refresh is a fallback.
    Ok(committed_branch(path).ok())
}

#[tauri::command]
pub async fn git_commit(
    path: String, message: String, expected_revision: String,
    name: Option<String>, email: Option<String>,
) -> Result<Option<CommittedBranch>, String> {
    run_blocking(move || with_staging_lock(&path, || {
        commit_index_inner(&path, &message, &expected_revision, name.as_deref(), email.as_deref())
    })).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoCommitPreview {
    pub branch: String,
    pub head: String,
    pub subject: String,
    pub initial: bool,
}

fn undo_commit_preview_inner(path: &str) -> Result<UndoCommitPreview, String> {
    let branch = run_git(path, &["branch", "--show-current"])?.trim().to_string();
    if branch.is_empty() {
        return Err("当前处于分离 HEAD 状态，无法撤回提交".into());
    }
    let head = run_git(path, &["rev-parse", "HEAD"])?.trim().to_string();
    if branch_creation::created_from(path, &branch, &head).is_some() {
        return Err("这个提交来自分支的创建起点，当前分支还没有自己的提交".into());
    }
    match run_git(path, &["rev-parse", "--symbolic-full-name", "@{upstream}"]) {
        Ok(upstream) => {
            if !upstream.trim().starts_with("refs/remotes/") {
                return Err("当前分支的上游不是远端分支，无法确认提交是否已推送".into());
            }
            if run_git(path, &["merge-base", "--is-ancestor", "@{upstream}", "HEAD"]).is_err() {
                return Err("当前分支与上游已分叉，无法安全撤回提交".into());
            }
            let ahead = run_git(path, &["rev-list", "--count", "@{upstream}..HEAD"])?;
            if ahead.trim() == "0" {
                return Err("当前分支没有未推送的提交".into());
            }
        }
        Err(_) => {
            // An untracked local branch can still have unpublished commits.
            // A configured but unresolved upstream is ambiguous, so reject it.
            if run_git(path, &["config", "--get", &format!("branch.{branch}.merge")]).is_ok() {
                return Err("当前分支的上游引用不可用，无法确认提交是否已推送".into());
            }
        }
    }
    let published = run_git(path, &["for-each-ref", "--format=%(refname)", "--contains=HEAD", "refs/remotes"])?;
    if !published.trim().is_empty() {
        return Err("最新提交已存在于远端跟踪分支，无法撤回".into());
    }
    let initial = run_git(path, &["rev-parse", "HEAD^"]).is_err();
    for state in ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"] {
        let git_path = run_git(path, &["rev-parse", "--git-path", state])?;
        let git_path = std::path::Path::new(git_path.trim());
        let git_path = if git_path.is_absolute() { git_path.to_path_buf() } else { std::path::Path::new(path).join(git_path) };
        if git_path.exists() {
            return Err("请先完成当前的合并、Cherry-pick 或变基，再撤回提交".into());
        }
    }
    Ok(UndoCommitPreview {
        branch,
        head,
        subject: run_git(path, &["log", "-1", "--format=%s"])?.trim().to_string(),
        initial,
    })
}

#[tauri::command]
pub async fn git_undo_commit_preview(path: String) -> Result<UndoCommitPreview, String> {
    run_blocking(move || undo_commit_preview_inner(&path)).await
}

fn undo_last_commit_inner(path: &str, expected_branch: &str, expected_head: &str) -> Result<(), String> {
    let preview = undo_commit_preview_inner(path)?;
    if preview.branch != expected_branch || preview.head != expected_head {
        return Err("当前分支或最新提交已变化，请重新检查后再撤回".into());
    }
    if preview.initial {
        // The first commit has no parent for `git reset`. Make the branch unborn,
        // then empty the index; neither step touches files in the worktree.
        let branch_ref = format!("refs/heads/{}", preview.branch);
        run_git(path, &["update-ref", "-d", &branch_ref, &preview.head])?;
        if let Err(error) = run_git(path, &["read-tree", "--empty"]) {
            let restore = run_git(path, &["update-ref", &branch_ref, &preview.head]);
            return Err(match restore {
                Ok(_) => error,
                Err(restore_error) => format!("{error}；恢复分支失败：{restore_error}"),
            });
        }
    } else {
        run_git(path, &["reset", "--mixed", "HEAD^"])?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_undo_last_commit(path: String, expected_branch: String, expected_head: String) -> Result<(), String> {
    run_blocking(move || with_staging_lock(&path, || undo_last_commit_inner(&path, &expected_branch, &expected_head))).await
}

// Every git op shells out to `git`, which blocks. Tauri runs synchronous `#[command]`
// fns ON THE MAIN THREAD, so a sync command that calls git freezes the whole UI for
// the duration (≈1s on a first, uncached repo load). Running the work through this
// helper hops it onto tokio's blocking pool — the UI thread stays free and the four
// parallel reads on a project switch actually run concurrently.
async fn run_blocking<T, F>(f: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| format!("任务失败：{e}"))?
}

/// What a fetch managed to sync, so the UI can say more than "done".
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FetchSummary {
    /// Local branches fast-forwarded to their upstream.
    pub synced: Vec<String>,
    /// Branches left alone because local and remote have diverged.
    pub diverged: Vec<String>,
    /// True when the current branch was behind but the working tree is dirty.
    pub dirty_skipped: bool,
}

/// Fetch all remotes (prune deleted remote branches). After fetching, every local
/// branch that is strictly behind its upstream is fast-forwarded, so a plain
/// 获取 leaves local in sync with the remote:
///   * diverged branches (any local-only commit) are never touched;
///   * the current branch is skipped while the working tree is dirty;
///   * branches checked out in a linked worktree are skipped (git refuses).
#[tauri::command]
pub async fn git_fetch(
    cancels: tauri::State<'_, CancelState>,
    path: String,
    gh_account: Option<GhAccount>,
    op_id: String,
    on_progress: tauri::ipc::Channel<GitProgress>,
) -> Result<FetchSummary, String> {
    let operation = cancels.begin(op_id)?;
    run_blocking(move || {
        // Phase 1 — download from every remote, streaming git's own progress.
        run_git_streaming(
            &path,
            &["fetch", "--all", "--prune", "--progress"],
            gh_account.as_ref(),
            "获取中",
            &on_progress,
            &operation,
        )?;
        // Phase 2 — fast-forward local branches. git prints nothing here, so
        // announce it ourselves; otherwise the bar would stall on "接收对象 100%".
        let _ = on_progress.send(GitProgress {
            phase: "更新本地分支".into(),
            percent: None,
            raw: "正在更新本地分支…".into(),
        });
        let summary = sync_tracking_branches_cancellable(&path, &operation)?;
        let _ = on_progress.send(GitProgress {
            phase: "完成".into(),
            percent: Some(100),
            raw: "获取完成".into(),
        });
        Ok(summary)
    })
    .await
}

/// Fast-forward local branches onto their upstream after a fetch. Best-effort:
/// every step is allowed to fail without failing the fetch itself.
fn sync_tracking_branches(path: &str) -> FetchSummary {
    sync_tracking_branches_with(|args| run_git(path, args))
}

fn sync_tracking_branches_cancellable(path: &str, operation: &GitOperation) -> Result<FetchSummary, String> {
    operation.check_cancelled()?;
    let summary = sync_tracking_branches_with(|args| {
        let (status, output, error) = operation.run(git_auth_command(path, args, None), |_| {})?;
        if status.success() { Ok(output) } else { Err(error) }
    });
    // Best-effort branch sync may ignore individual Git failures, never cancellation.
    operation.check_cancelled()?;
    Ok(summary)
}

fn sync_tracking_branches_with(run: impl Fn(&[&str]) -> Result<String, String>) -> FetchSummary {
    let mut sum = FetchSummary::default();
    let fmt = "%(refname:short)\x1f%(upstream)\x1f%(HEAD)";
    let Ok(out) = run(&["for-each-ref", &format!("--format={fmt}"), "refs/heads"]) else {
        return sum;
    };
    // Only read the working tree once — it can't change mid-sync.
    let dirty = run(&["status", "--porcelain"]).map(|s| !s.trim().is_empty()).unwrap_or(true);
    let worktrees = linked_worktree_branches_with(&run);

    for line in out.lines() {
        let f: Vec<&str> = line.split('\x1f').collect();
        if f.len() < 3 || f[1].is_empty() {
            continue; // no upstream → nothing to sync to
        }
        let (name, upstream, current) = (f[0], f[1], f[2] == "*");
        // Someone else's worktree owns this branch; leave it to that window.
        if !current && worktrees.contains_key(&format!("refs/heads/{name}")) {
            continue;
        }
        let Ok(counts) = run(&["rev-list", "--left-right", "--count", &format!("{name}...{upstream}")]) else {
            continue;
        };
        let nums: Vec<u32> = counts.split_whitespace().filter_map(|n| n.parse().ok()).collect();
        if nums.len() != 2 {
            continue;
        }
        let (ahead, behind) = (nums[0], nums[1]);
        if behind == 0 {
            continue; // already up to date (or only ahead — that's a push, not a fetch)
        }
        if ahead > 0 {
            sum.diverged.push(name.to_string()); // needs a real merge/rebase; never auto-resolve
            continue;
        }
        if current {
            if dirty {
                sum.dirty_skipped = true;
                continue;
            }
            // Hooks off so a missing git-lfs can't fail an otherwise fine FF.
            if run(&["-c", "core.hooksPath=/dev/null", "merge", "--ff-only", upstream]).is_ok() {
                sum.synced.push(name.to_string());
            }
        } else {
            // `fetch .` fast-forwards the ref without a checkout and refuses on
            // non-FF or a branch checked out elsewhere — git enforces safety.
            if run(&["-c", "core.hooksPath=/dev/null", "fetch", ".", &format!("{upstream}:refs/heads/{name}")]).is_ok() {
                sum.synced.push(name.to_string());
            }
        }
    }
    sum
}

/// One local branch that has fallen behind its upstream.
#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BehindBranch {
    pub name: String,
    pub upstream: String,
    pub behind: u32,
    /// Local-only commits — non-zero means diverged, which no fast-forward can fix.
    pub ahead: u32,
    pub current: bool,
}

/// What one repo's update check found.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub behind: Vec<BehindBranch>,
    /// Working tree has uncommitted changes — the current branch can't be synced.
    pub dirty: bool,
    pub current_branch: String,
}

#[tauri::command]
pub async fn git_refresh_remote_branches(
    path: String, remote: String, expected_url: String, gh_account: Option<GhAccount>,
) -> Result<(), String> {
    run_blocking(move || {
        let url = run_git(&path, &["remote", "get-url", "--", &remote])?;
        if url.trim() != expected_url {
            return Err("远程仓库地址已变化".into());
        }
        let refspec = format!("+refs/heads/*:refs/remotes/{remote}/*");
        run_git_auth(&path, &["-c", "core.hooksPath=/dev/null",
            "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=20",
            "-c", "core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15", "fetch", "--no-tags",
            "--no-recurse-submodules", "--no-write-fetch-head", "--refmap=", "--prune",
            "--", &expected_url, &refspec], gh_account.as_ref())?;
        Ok(())
    }).await
}

/// Check a repo for new upstream commits WITHOUT touching any local branch: the
/// fetch only moves remote-tracking refs, then every local branch is compared to
/// its upstream. Applying the result is a separate, explicit step
/// (`git_sync_local`) so the scheduled check can report first and pull second.
///
/// Runs unattended, so it fails fast instead of hanging: a stalled HTTP transfer
/// aborts, and ssh neither prompts nor waits long on an unreachable host.
#[tauri::command]
pub async fn git_check_updates(path: String, gh_account: Option<GhAccount>) -> Result<UpdateCheck, String> {
    check_updates(path, gh_account, None).await
}

pub(crate) async fn check_updates(
    path: String,
    gh_account: Option<GhAccount>,
    operation: Option<(CancelState, String)>,
) -> Result<UpdateCheck, String> {
    run_blocking(move || {
        let operation = operation.map(|(state, id)| state.begin(id)).transpose()?;
        let mut cmd = command("git");
        cmd.arg("-C").arg(&path);
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        cmd.env("PATH", augmented_path());
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=15");
        configure_git_auth(&mut cmd, gh_account.as_ref());
        cmd.args([
                "-c",
                "http.lowSpeedLimit=1000",
                "-c",
                "http.lowSpeedTime=20",
                "fetch",
                "--all",
                "--prune",
                "--quiet",
            ]);
        let (status, stderr) = if let Some(operation) = operation.as_ref() {
            let (status, _, stderr) = operation.run(cmd, |_| {})?;
            (status, stderr)
        } else {
            let out = cmd.output().map_err(|e| format!("无法执行 git：{e}"))?;
            (out.status, String::from_utf8_lossy(&out.stderr).into_owned())
        };
        if !status.success() {
            let err = stderr.trim().to_string();
            return Err(if err.is_empty() { "获取失败".into() } else { err });
        }
        collect_behind(&path, operation.as_ref())
    })
    .await
}

/// Compare every local branch with its upstream (read-only; assumes a fetch just ran).
pub(crate) async fn local_updates(path: String) -> Result<UpdateCheck, String> {
    run_blocking(move || collect_behind(&path, None)).await
}

fn collect_behind(path: &str, operation: Option<&GitOperation>) -> Result<UpdateCheck, String> {
    let run = |args: &[&str]| {
        if let Some(operation) = operation {
            let (status, output, error) = operation.run(git_auth_command(path, args, None), |_| {})?;
            if status.success() { Ok(output) } else { Err(error) }
        } else { run_git(path, args) }
    };
    let mut res = UpdateCheck {
        current_branch: run(&["branch", "--show-current"])?.trim().to_string(),
        dirty: !run(&["status", "--porcelain"])?.trim().is_empty(),
        behind: Vec::new(),
    };
    let fmt = "%(refname:short)\x1f%(upstream)\x1f%(HEAD)";
    let out = run(&["for-each-ref", &format!("--format={fmt}"), "refs/heads"])?;
    for line in out.lines() {
        let f: Vec<&str> = line.split('\x1f').collect();
        if f.len() < 3 || f[1].is_empty() {
            continue; // no upstream → nothing to compare against
        }
        let (name, upstream, current) = (f[0], f[1], f[2] == "*");
        let Ok(counts) = run(&["rev-list", "--left-right", "--count", &format!("{name}...{upstream}")]) else {
            continue;
        };
        let nums: Vec<u32> = counts.split_whitespace().filter_map(|n| n.parse().ok()).collect();
        if nums.len() != 2 || nums[1] == 0 {
            continue; // up to date, or only ahead — that's a push, not an update
        }
        res.behind.push(BehindBranch {
            name: name.to_string(),
            upstream: upstream.trim_start_matches("refs/remotes/").to_string(),
            behind: nums[1],
            ahead: nums[0],
            current,
        });
    }
    if let Some(operation) = operation { operation.check_cancelled()?; }
    Ok(res)
}

/// Fast-forward local branches onto their already-fetched upstreams — the "pull"
/// half of the check → pull flow. No network: the refs came in with the check.
/// Same safety rules as the tail of a fetch (diverged branches and a dirty current
/// branch are reported, never forced).
#[tauri::command]
pub async fn git_sync_local(path: String) -> Result<FetchSummary, String> {
    run_blocking(move || sync_local_inner(&path)).await
}

fn sync_local_inner(path: &str) -> Result<FetchSummary, String> {
    with_staging_lock(path, || {
        local_merge::ensure_no_operation(path)?;
        Ok(sync_tracking_branches(path))
    })
}

/// Check out `branch` and fast-forward it to `hash` (a remote commit), syncing the
/// local branch up to the remote without merging or losing history.
#[tauri::command]
pub async fn git_checkout_sync(path: String, branch: String, hash: String) -> Result<(), String> {
    run_blocking(move || with_staging_lock(&path, || {
        local_merge::ensure_no_operation(&path)?;
        // Skip the checkout when already on the target branch — re-checking-out
        // the current branch is a no-op that still fires the post-checkout hook
        // (and prints "Already on 'X'"), which is pure noise for a plain FF-sync.
        let cur = run_git(&path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
        if cur.trim() != branch.trim() {
            run_git_nohooks(&path, &["checkout", &branch])?;
        }
        run_git_nohooks(&path, &["merge", "--ff-only", &hash])?;
        Ok(())
    }))
    .await
}

/// Pull the current branch from its upstream.
#[tauri::command]
pub async fn git_pull(
    cancels: tauri::State<'_, CancelState>,
    path: String,
    gh_account: Option<GhAccount>,
    op_id: String,
    on_progress: tauri::ipc::Channel<GitProgress>,
) -> Result<(), String> {
    let operation = cancels.begin(op_id)?;
    run_blocking(move || {
        // Disable hooks (LFS post-merge/checkout) so a missing git-lfs can't fail a
        // pull that otherwise succeeds. Stream progress so
        // the UI shows the fetch phase's progress and can be cancelled.
        run_git_streaming(
            &path,
            &["-c", "core.hooksPath=/dev/null", "pull", "--progress"],
            gh_account.as_ref(),
            "拉取中",
            &on_progress,
            &operation,
        )
    })
    .await
}

/// Publish exactly the local branch shown in the PR dialog. Never force, and leave
/// its upstream alone (it may intentionally track a different remote).
#[tauri::command]
pub async fn push_request_branch(
    path: String, remote: String, remote_url: String, source: String,
    expected_head: String, gh_account: Option<GhAccount>,
) -> Result<(), String> {
    run_blocking(move || {
        run_git(&path, &["check-ref-format", &format!("refs/heads/{source}")])?;
        let urls = run_git(&path, &["remote", "get-url", "--push", "--all", "--", &remote])?;
        if urls.lines().collect::<Vec<_>>() != [remote_url.as_str()] {
            return Err("推送地址与创建请求的仓库不一致，请检查远程配置".into());
        }
        let head = run_git(&path, &["rev-parse", "--verify", &format!("refs/heads/{source}")])?;
        if head.trim() != expected_head || !matches!(expected_head.len(), 40 | 64)
            || !expected_head.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err("来源分支已变化，请重新检查后推送".into());
        }
        let refspec = format!("{expected_head}:refs/heads/{source}");
        run_git_auth(&path, &["push", "--no-follow-tags", "--", &remote, &refspec], gh_account.as_ref())?;
        Ok(())
    }).await
}

/// Push the current branch. Sets the upstream automatically if it has none.
#[tauri::command]
pub async fn git_push(path: String, gh_account: Option<GhAccount>) -> Result<(), String> {
    run_blocking(move || {
        let account = gh_account.as_ref();
        let push = |args: &[&str]| run_git_auth(&path, args, account).map(|_| ());
        let result = match push(&["push"]) {
            Err(e) if !is_lfs_missing(&e) && (e.contains("has no upstream") || e.contains("set-upstream")) => {
                let branch = run_git(&path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
                push(&["push", "--set-upstream", "origin", branch.trim()])
            }
            result => result,
        };
        result.map_err(|e| if is_lfs_missing(&e) { format!("请安装 Git LFS 后重新推送：{e}") } else { e })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForcePushPreview {
    pub remote: String,
    pub remote_url: Option<String>,
    pub branch: String,
    pub remote_branch: String,
    pub local_head: String,
    pub remote_head: String,
    pub ahead: usize,
    pub behind: usize,
    pub same_tree: bool,
    pub remote_commits: Vec<String>,
}

fn force_push_target(path: &str) -> Result<(String, String, String), String> {
    let branch = run_git(path, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .map_err(|_| "当前处于分离 HEAD 状态，无法强制推送".to_string())?
        .trim()
        .to_string();
    let remote = run_git(path, &["config", "--get", &format!("branch.{branch}.remote")])
        .map_err(|_| "当前分支没有上游远端，无法强制推送".to_string())?
        .trim()
        .to_string();
    let remote_ref = run_git(path, &["config", "--get", &format!("branch.{branch}.merge")])
        .map_err(|_| "当前分支没有上游分支，无法强制推送".to_string())?
        .trim()
        .to_string();
    if remote == "." || !remote_ref.starts_with("refs/heads/") || remote_ref == "refs/heads/" {
        return Err("仅支持推送到已配置的远端分支".into());
    }
    // The ordinary push may use a distinct push remote. Never preview one ref
    // and silently force-update another.
    let push_ref = run_git(path, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{push}"])
        .map_err(|_| "无法确认普通推送的目标分支，请检查 push.default 和上游配置".to_string())?;
    let expected_push_ref = format!("{remote}/{}", remote_ref.trim_start_matches("refs/heads/"));
    if push_ref.trim() != expected_push_ref {
        return Err("普通推送目标与上游分支不一致，无法安全地强制推送".into());
    }
    let fetch_urls = run_git(path, &["remote", "get-url", "--all", &remote])?;
    let push_urls = run_git(path, &["remote", "get-url", "--push", "--all", &remote])?;
    if fetch_urls.lines().count() != 1 || push_urls.lines().count() != 1
        || fetch_urls.trim() != push_urls.trim() {
        return Err("获取与推送地址不同，无法确认强制推送的远端状态".into());
    }
    Ok((remote, branch, remote_ref))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForcePushTarget {
    pub remote: String,
    pub branch: String,
}

#[tauri::command]
pub async fn git_force_push_target(path: String) -> Result<ForcePushTarget, String> {
    run_blocking(move || {
        let (remote, branch, _) = force_push_target(&path)?;
        Ok(ForcePushTarget { remote, branch })
    }).await
}

fn force_push_preview_inner(path: &str, gh_account: Option<&GhAccount>) -> Result<ForcePushPreview, String> {
    let (remote, branch, remote_ref) = force_push_target(path)?;
    let remote_url = run_git(path, &["remote", "get-url", "--push", &remote])
        .ok().and_then(|url| remote_web_url(&url));
    let remote_branch = remote_ref.trim_start_matches("refs/heads/");
    let tracking_ref = format!("refs/remotes/{remote}/{remote_branch}");
    let refspec = format!("+{remote_ref}:{tracking_ref}");
    // Fetch only this remote-tracking ref. git_fetch also syncs local branches,
    // which would make a force-push confirmation change the working repository.
    run_git_auth(path, &["fetch", "--no-tags", &remote, &refspec], gh_account)?;
    let local_head = run_git(path, &["rev-parse", "HEAD"])?.trim().to_string();
    let remote_head = run_git(path, &["rev-parse", &tracking_ref])?.trim().to_string();
    let counts = run_git(path, &["rev-list", "--left-right", "--count", &format!("{local_head}...{remote_head}")])?;
    let mut counts = counts.split_whitespace();
    let ahead = counts.next().and_then(|s| s.parse().ok()).ok_or("无法读取本地独有提交数")?;
    let behind = counts.next().and_then(|s| s.parse().ok()).ok_or("无法读取远端独有提交数")?;
    let local_tree = run_git(path, &["rev-parse", &format!("{local_head}^{{tree}}")])?;
    let remote_tree = run_git(path, &["rev-parse", &format!("{remote_head}^{{tree}}")])?;
    let remote_commits = run_git(path, &[
        "log", "--format=%h %s", "--max-count=5", &remote_head, "--not", &local_head,
    ])?.lines().map(str::to_string).collect();
    Ok(ForcePushPreview {
        remote, remote_url, branch, remote_branch: remote_branch.to_string(), local_head, remote_head, ahead, behind,
        same_tree: local_tree.trim() == remote_tree.trim(), remote_commits,
    })
}

#[tauri::command]
pub async fn git_force_push_preview(path: String, gh_account: Option<GhAccount>) -> Result<ForcePushPreview, String> {
    run_blocking(move || force_push_preview_inner(&path, gh_account.as_ref())).await
}

fn force_push_inner(
    path: &str, gh_account: Option<&GhAccount>, expected_remote: &str, expected_branch: &str,
    expected_remote_branch: &str,
    expected_local_head: &str, expected_remote_head: &str,
) -> Result<String, String> {
    let (remote, branch, remote_ref) = force_push_target(path)?;
    if remote != expected_remote || branch != expected_branch
        || remote_ref != format!("refs/heads/{expected_remote_branch}") {
        return Err("推送目标已变化，请重新检查远端状态".into());
    }
    let local_head = run_git(path, &["rev-parse", "HEAD"])?;
    if local_head.trim() != expected_local_head {
        return Err("本地分支已有新提交，请重新检查后再推送".into());
    }
    if !matches!(expected_remote_head.len(), 40 | 64)
        || !expected_remote_head.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("远端提交标识无效，请重新检查".into());
    }
    run_git(path, &["cat-file", "-e", &format!("{expected_remote_head}^{{commit}}")])?;
    let counts = run_git(path, &["rev-list", "--left-right", "--count", &format!("{expected_local_head}...{expected_remote_head}")])?;
    let mut counts = counts.split_whitespace();
    let ahead = counts.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
    let behind = counts.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(0);
    if ahead == 0 || behind == 0 {
        return Err("当前分支不需要强制推送，请重新检查远端状态".into());
    }
    // Preserve the old remote tip before any history rewrite, even if the push
    // subsequently fails. The ref keeps it reachable for recovery.
    let backup_ref = format!("refs/gitkit/force-push-backups/{expected_remote_head}");
    run_git(path, &["update-ref", &backup_ref, expected_remote_head])?;
    let lease = format!("--force-with-lease={remote_ref}:{expected_remote_head}");
    let target = format!("{expected_local_head}:{remote_ref}");
    run_git_auth(path, &["push", "--no-follow-tags", &lease, &remote, &target], gh_account)?;
    Ok(backup_ref)
}

#[tauri::command]
pub async fn git_force_push(
    path: String, gh_account: Option<GhAccount>, expected_remote: String, expected_branch: String,
    expected_remote_branch: String,
    expected_local_head: String, expected_remote_head: String,
) -> Result<String, String> {
    run_blocking(move || force_push_inner(
        &path, gh_account.as_ref(), &expected_remote, &expected_branch,
        &expected_remote_branch,
        &expected_local_head, &expected_remote_head,
    )).await
}

/// Create a branch `name` from `base`. When `checkout` is true, switch to it
/// (`git checkout -b`); otherwise just create it (`git branch`).
#[tauri::command]
pub async fn git_create_branch(
    path: String,
    name: String,
    base: String,
    checkout: bool,
) -> Result<(), String> {
    run_blocking(move || with_staging_lock(&path, || {
    let name = name.trim();
    let base = base.trim();
    if name.is_empty() {
        return Err("分支名称不能为空".into());
    }
    if checkout {
        local_merge::ensure_no_operation(&path)?;
        run_git_nohooks(&path, &["checkout", "-l", "-b", name, base])?;
    } else {
        run_git(&path, &["branch", "--create-reflog", "--", name, base])?;
    }
    Ok(())
    }))
    .await
}

/// Delete a local branch. `force` uses `-D` (drops unmerged commits); otherwise
/// `-d`, which refuses to delete a branch whose work isn't merged. Cannot delete
/// the currently checked-out branch (git rejects it).
#[tauri::command]
pub async fn git_delete_branch(path: String, name: String, force: bool) -> Result<(), String> {
    run_blocking(move || {
        let name = name.trim();
        if name.is_empty() {
            return Err("分支名称不能为空".into());
        }
        run_git(&path, &["branch", if force { "-D" } else { "-d" }, name]).map_err(|e| {
            // A branch checked out in a linked worktree is refused even by `-D`.
            // git's wording ("cannot delete branch 'x' used by worktree at 'y'")
            // gives no way out, so name the real blocker and the path.
            if let Some(wt) = worktree_path_from_error(&e) {
                format!("分支 {name} 正被工作树占用：{wt}\n需要先移除该工作树才能删除分支。")
            } else {
                e
            }
        })?;
        Ok(())
    })
    .await
}

/// Whether `worktree` is still listed as a worktree of this repository.
fn worktree_is_registered(path: &str, worktree: &str) -> bool {
    match run_git(path, &["worktree", "list", "--porcelain"]) {
        Ok(out) => out
            .lines()
            .filter_map(|l| l.strip_prefix("worktree "))
            .any(|p| p.trim() == worktree),
        // Can't tell → assume it's there so the caller still reports a failure.
        Err(_) => true,
    }
}

/// Pull the worktree path out of git's "used by worktree at '<path>'" error.
fn worktree_path_from_error(err: &str) -> Option<String> {
    let rest = err.split("used by worktree at ").nth(1)?;
    let rest = rest.trim_start().strip_prefix('\'')?;
    let end = rest.find('\'')?;
    Some(rest[..end].to_string())
}

/// Remove a linked worktree (`git worktree remove --force`). `--force` is
/// required because these worktrees are typically dirty — the caller is
/// expected to have confirmed the loss of uncommitted work. If the directory is
/// already gone but still registered, prune the stale record and retry.
#[tauri::command]
pub async fn git_remove_worktree(path: String, worktree: String) -> Result<(), String> {
    run_blocking(move || {
        let worktree = worktree.trim();
        if worktree.is_empty() {
            return Err("工作树路径不能为空".into());
        }
        match run_git(&path, &["worktree", "remove", "--force", worktree]) {
            Ok(_) => Ok(()),
            Err(e) => {
                let _ = run_git(&path, &["worktree", "prune"]);
                // Prune only clears *stale* records. If it dropped this one the
                // job is done; otherwise the worktree really is still there and
                // the original error is the useful one to surface.
                if !worktree_is_registered(&path, worktree) {
                    return Ok(());
                }
                run_git(&path, &["worktree", "remove", "--force", worktree])
                    .map(|_| ())
                    .map_err(|_| e)
            }
        }
    })
    .await
}

/// Rename a local branch (`git branch -m from to`). Works on the current branch
/// too. Refuses when `to` already exists (git errors, surfaced to the caller).
#[tauri::command]
pub async fn git_rename_branch(path: String, from: String, to: String) -> Result<(), String> {
    run_blocking(move || {
        let from = from.trim();
        let to = to.trim();
        if to.is_empty() {
            return Err("新分支名称不能为空".into());
        }
        run_git(&path, &["branch", "-m", from, to])?;
        Ok(())
    })
    .await
}

#[derive(serde::Serialize)]
pub struct TagInfo {
    pub name: String,
    pub target: String,
    pub date: String,
    pub subject: String,
}

/// List all tags, newest first. `target` is the short hash the tag points at,
/// `subject` the annotation message subject (or the commit subject for
/// lightweight tags).
#[tauri::command]
pub async fn git_tags(path: String) -> Result<Vec<TagInfo>, String> {
    run_blocking(move || {
        let out = run_git(
            &path,
            &[
                "for-each-ref",
                "--sort=-creatordate",
                "refs/tags",
                "--format=%(refname:short)\x1f%(objectname:short)\x1f%(creatordate:short)\x1f%(contents:subject)",
            ],
        )?;
        let mut tags = Vec::new();
        for line in out.lines() {
            if line.trim().is_empty() {
                continue;
            }
            let f: Vec<&str> = line.splitn(4, '\x1f').collect();
            tags.push(TagInfo {
                name: f.first().unwrap_or(&"").to_string(),
                target: f.get(1).unwrap_or(&"").to_string(),
                date: f.get(2).unwrap_or(&"").to_string(),
                subject: f.get(3).unwrap_or(&"").to_string(),
            });
        }
        Ok(tags)
    })
    .await
}

/// Create a tag on the current HEAD. A non-empty `message` makes it an
/// annotated tag (`git tag -a`, records tagger + date); an empty one makes a
/// lightweight tag (a bare pointer).
#[tauri::command]
pub async fn git_create_tag(path: String, name: String, message: String) -> Result<(), String> {
    run_blocking(move || {
        let name = name.trim();
        if name.is_empty() {
            return Err("标签名不能为空".into());
        }
        let msg = message.trim();
        if msg.is_empty() {
            run_git(&path, &["tag", name])?;
        } else {
            run_git(&path, &["tag", "-a", name, "-m", msg])?;
        }
        Ok(())
    })
    .await
}

/// Push a single tag to `origin`.
#[tauri::command]
pub async fn git_push_tag(path: String, name: String, gh_account: Option<GhAccount>) -> Result<(), String> {
    run_blocking(move || {
        let n = name.trim();
        if n.is_empty() {
            return Err("标签名不能为空".into());
        }
        run_git_auth(&path, &["push", "--no-follow-tags", "--", "origin", n], gh_account.as_ref()).map(|_| ())
    })
    .await
}

/// Stash working-tree changes (including untracked files), using the selected
/// commit identity when supplied without changing repository/global config.
#[tauri::command]
pub async fn git_stash_push(
    path: String,
    message: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<(), String> {
    run_blocking(move || with_staging_lock(&path, || {
    local_merge::ensure_no_operation(&path)?;
    let msg = if message.trim().is_empty() {
        "GitKit stash".to_string()
    } else {
        message
    };
    let name_cfg = name.as_deref().map(str::trim).filter(|s| !s.is_empty())
        .map(|n| format!("user.name={n}"));
    let email_cfg = email.as_deref().map(str::trim).filter(|s| !s.is_empty())
        .map(|e| format!("user.email={e}"));
    let mut args: Vec<&str> = Vec::new();
    if let Some(ref c) = name_cfg {
        args.extend(["-c", c]);
    }
    if let Some(ref c) = email_cfg {
        args.extend(["-c", c]);
    }
    args.extend(["stash", "push", "-u", "-m", &msg]);
    run_git(&path, &args)?;
    Ok(())
    }))
    .await
}

#[cfg(test)]
mod stash_identity_tests {
    use super::git_stash_push;
    use std::path::Path;
    use std::process::Command;

    fn git(repo: &Path, args: &[&str]) -> String {
        let output = Command::new("git").arg("-C").arg(repo).args(args).output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8(output.stdout).unwrap().trim().to_string()
    }

    #[test]
    fn stash_uses_selected_identity_then_falls_back_to_repo_config() {
        let repo = std::env::temp_dir().join(format!(
            "gitkit-stash-identity-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos(),
        ));
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "--quiet"]);
        git(&repo, &["config", "user.name", "Repo User"]);
        git(&repo, &["config", "user.email", "repo@example.com"]);
        std::fs::write(repo.join("file.txt"), "first\n").unwrap();
        git(&repo, &["add", "file.txt"]);
        git(&repo, &["commit", "--quiet", "-m", "initial"]);

        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let path = repo.to_string_lossy().into_owned();
        std::fs::write(repo.join("file.txt"), "second\n").unwrap();
        runtime.block_on(git_stash_push(
            path.clone(), "selected".into(), Some("Chosen User".into()), Some("chosen@example.com".into()),
        )).unwrap();
        assert_eq!(git(&repo, &["show", "-s", "--format=%an <%ae>|%cn <%ce>", "stash@{0}"]),
            "Chosen User <chosen@example.com>|Chosen User <chosen@example.com>");

        std::fs::write(repo.join("file.txt"), "third\n").unwrap();
        runtime.block_on(git_stash_push(path, "repo default".into(), None, None)).unwrap();
        assert_eq!(git(&repo, &["show", "-s", "--format=%an <%ae>|%cn <%ce>", "stash@{0}"]),
            "Repo User <repo@example.com>|Repo User <repo@example.com>");
        assert_eq!(git(&repo, &["config", "user.email"]), "repo@example.com");
        std::fs::remove_dir_all(repo).unwrap();
    }
}

#[derive(Serialize)]
pub struct StashEntry {
    hash: String,
    index: usize,
    message: String,
    branch: String,
    date: String, // ISO 8601, formatted in the interface language
}

/// List stash entries, newest first (stash@{0} first).
#[tauri::command]
pub async fn git_stash_list(path: String) -> Result<Vec<StashEntry>, String> {
    run_blocking(move || {
        // %gs = reflog subject ("On <branch>: <msg>"), %cI = ISO 8601 date.
        let out = run_git(&path, &["stash", "list", "--format=%H%x1f%gs%x1f%cI"])?;
        let mut list = Vec::new();
        for (i, line) in out.lines().enumerate() {
            if line.trim().is_empty() {
                continue;
            }
            let mut parts = line.split('\u{1f}');
            let hash = parts.next().unwrap_or("").to_string();
            let raw = parts.next().unwrap_or("");
            let date = parts.next().unwrap_or("").to_string();
            let (branch, message) = split_stash_subject(raw);
            list.push(StashEntry { hash, index: i, message, branch, date });
        }
        Ok(list)
    })
    .await
}

#[derive(Serialize)]
pub struct MergePreview {
    pub conflict: bool,
    pub files: Vec<String>,
}

/// Detect whether merging `source` into `target` would conflict, without touching
/// the working tree, index, or any refs. Uses `git merge-tree --write-tree` (git
/// 2.38+), whose exit code is 1 on conflict — so we shell out directly rather than
/// via run_git, which treats any non-zero exit as a hard error.
#[tauri::command]
pub async fn git_merge_preview(
    path: String,
    source: String,
    target: String,
) -> Result<MergePreview, String> {
    run_blocking(move || {
        let out = command("git")
            .arg("-C")
            .arg(&path)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("PATH", augmented_path())
            .args([
                "merge-tree",
                "--write-tree",
                "--name-only",
                target.as_str(),
                source.as_str(),
            ])
            .output()
            .map_err(|e| format!("无法执行 git：{e}"))?;
        let stdout = String::from_utf8_lossy(&out.stdout).to_string();
        match out.status.code().unwrap_or(-1) {
            // Clean merge: stdout is just the merged tree OID.
            0 => Ok(MergePreview { conflict: false, files: vec![] }),
            // Conflict: line 0 is the tree OID; the conflicted-file section follows,
            // one path per line (thanks to --name-only), terminated by a blank line
            // before git's informational messages.
            1 => {
                let mut files = Vec::new();
                let mut seen = std::collections::HashSet::new();
                for line in stdout.lines().skip(1) {
                    if line.trim().is_empty() {
                        break;
                    }
                    let f = line.trim().to_string();
                    if seen.insert(f.clone()) {
                        files.push(f);
                    }
                }
                Ok(MergePreview { conflict: true, files })
            }
            // Old git without --write-tree, bad ref, etc. — surface as an error so
            // the caller can degrade gracefully (skip the conflict hint).
            _ => {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Err(if err.is_empty() {
                    "无法检测合并冲突".to_string()
                } else {
                    err
                })
            }
        }
    })
    .await
}

fn verified_stash_ref(path: &str, index: usize, expected: &str) -> Result<String, String> {
    file_trace::validate_hash(expected)?;
    let entry = format!("stash@{{{index}}}");
    let current = run_git(path, &["rev-parse", "--verify", &entry]);
    if current.as_deref().map(str::trim) != Ok(expected) {
        return Err("储藏列表已变化，请刷新后重新选择".into());
    }
    Ok(entry)
}

#[derive(Debug, Serialize)]
pub struct StashApplyResult {
    /// Paths left unmerged in the index by *this* apply (empty on a clean apply).
    pub conflicts: Vec<String>,
}

/// Unique paths with unmerged index entries, read from the real index.
fn unmerged_index_paths(path: &str) -> Result<Vec<String>, String> {
    let out = run_git(path, &["ls-files", "--unmerged", "-z"])?;
    let mut paths: Vec<String> = Vec::new();
    for entry in out.split('\0').filter(|entry| !entry.is_empty()) {
        // `<mode> <object> <stage>\t<path>`
        let Some((_, file)) = entry.split_once('\t') else { continue };
        if !paths.iter().any(|known| known == file) {
            paths.push(file.to_string());
        }
    }
    Ok(paths)
}

fn stash_apply_inner(path: &str, index: usize, expected: &str) -> Result<StashApplyResult, String> {
    local_merge::ensure_no_operation(path)?;
    verified_stash_ref(path, index, expected)?;
    // A conflict that predates this apply must be resolved first; otherwise the
    // unmerged paths read afterwards could not be attributed to this stash.
    if !unmerged_index_paths(path)?.is_empty() {
        return Err("工作区仍有未解决的冲突，请先处理后再应用储藏".into());
    }
    match run_git(path, &["stash", "apply", expected]) {
        Ok(_) => Ok(StashApplyResult { conflicts: Vec::new() }),
        Err(error) => {
            let conflicts = unmerged_index_paths(path).unwrap_or_default();
            if conflicts.is_empty() { Err(error) } else { Ok(StashApplyResult { conflicts }) }
        }
    }
}

/// Apply a stash entry to the working tree (keeps the entry in the stash list).
/// A conflicted apply is not an error: the unmerged paths are returned and the
/// stash entry is kept.
#[tauri::command]
pub async fn git_stash_apply(path: String, index: usize, expected: String) -> Result<StashApplyResult, String> {
    run_blocking(move || with_staging_lock(&path, || stash_apply_inner(&path, index, &expected)))
    .await
}

/// Delete a stash entry.
#[tauri::command]
pub async fn git_stash_drop(path: String, index: usize, expected: String) -> Result<(), String> {
    run_blocking(move || with_staging_lock(&path, || {
        let entry = verified_stash_ref(&path, index, &expected)?;
        run_git(&path, &["stash", "drop", &entry])?;
        Ok(())
    }))
    .await
}

/// The untracked-files commit (third parent) of a stash made with `-u`/`-a`, if
/// any. It is a parentless commit whose tree holds only the untracked files.
fn stash_untracked_commit(path: &str, hash: &str) -> Option<String> {
    let spec = format!("{hash}^3^{{commit}}");
    let commit = run_git(path, &["rev-parse", "--verify", "--quiet", &spec]).ok()?;
    let commit = commit.trim().to_string();
    let line = run_git(path, &["rev-list", "--parents", "-n", "1", &commit]).ok()?;
    (line.split_whitespace().count() == 1).then_some(commit)
}

fn stash_files_inner(path: &str, hash: &str) -> Result<Vec<FileStat>, String> {
    file_trace::validate_hash(hash)?;
    let base = format!("{hash}^1");
    let numstat = run_git(path, &["diff", "--numstat", "-M", "-z", &base, hash])?;
    let names = run_git(path, &["diff", "--name-status", "-M", "-z", &base, hash])?;
    let mut files = parse_diff_files(&numstat, &names);
    if let Some(untracked) = stash_untracked_commit(path, hash) {
        // `--root` diffs the parentless commit against the empty tree, whatever
        // the repository's object format is.
        let numstat = run_git(path, &["diff-tree", "--root", "--no-commit-id", "-r", "--numstat", "-z", &untracked])?;
        let names = run_git(path, &["diff-tree", "--root", "--no-commit-id", "-r", "--name-status", "-z", &untracked])?;
        for file in parse_diff_files(&numstat, &names) {
            if !files.iter().any(|known| known.path == file.path) {
                files.push(file);
            }
        }
    }
    Ok(files)
}

fn stash_file_diff_inner(path: &str, hash: &str, file: &str) -> Result<String, String> {
    file_trace::validate_hash(hash)?;
    let base = format!("{hash}^1");
    let tracked = run_git(path, &["--literal-pathspecs", "diff", "-M", &base, hash, "--", file])?;
    if !tracked.is_empty() {
        return Ok(tracked);
    }
    let Some(untracked) = stash_untracked_commit(path, hash) else { return Ok(tracked) };
    let blob = format!("{untracked}:{file}");
    if run_git(path, &["cat-file", "-e", &blob]).is_err() {
        return Ok(tracked);
    }
    run_git(path, &["--literal-pathspecs", "diff-tree", "--root", "--no-commit-id", "-r", "-p", &untracked, "--", file])
}

/// Files changed in a stash. Tracked changes are diffed against the stash's base
/// commit (first parent), which sidesteps the multi-parent merge-commit quirks of
/// `git show` on a stash; untracked files (third parent) are appended as added.
#[tauri::command]
pub async fn git_stash_files(path: String, hash: String) -> Result<Vec<FileStat>, String> {
    run_blocking(move || stash_files_inner(&path, &hash)).await
}

/// Diff of a single file within a stash (tracked change or untracked addition).
#[tauri::command]
pub async fn git_stash_file_diff(path: String, hash: String, file: String) -> Result<String, String> {
    run_blocking(move || stash_file_diff_inner(&path, &hash, &file)).await
}

#[derive(Serialize)]
pub struct FilePreview {
    kind: String, // "text" | "binary" | "too_large" | "empty" | "missing"
    diff: String, // '+'-prefixed lines, so it renders as an all-additions diff
    lines: usize, // total lines in the file
    truncated: bool,
    size: u64,
}

/// Preview an untracked/new file by reading it directly (no git subprocess).
/// Guards for performance: skips files over 1 MB, detects binary via a null-byte
/// scan, and caps the returned diff to 2000 lines so rendering stays cheap.
#[tauri::command]
pub async fn file_preview(path: String, file: String) -> Result<FilePreview, String> {
    run_blocking(move || {
    const MAX_SIZE: u64 = 1_000_000;
    const MAX_LINES: usize = 2000;
    let empty = |kind: &str, size: u64| FilePreview {
        kind: kind.into(), diff: String::new(), lines: 0, truncated: false, size,
    };

    let full = std::path::Path::new(&path).join(&file);
    let meta = match std::fs::metadata(&full) {
        Ok(m) => m,
        Err(_) => return Ok(empty("missing", 0)),
    };
    let size = meta.len();
    if size == 0 {
        return Ok(empty("empty", 0));
    }
    if size > MAX_SIZE {
        return Ok(empty("too_large", size));
    }
    let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
    let sample = bytes.len().min(8192);
    if bytes[..sample].contains(&0u8) {
        return Ok(empty("binary", size));
    }
    let text = match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(_) => return Ok(empty("binary", size)),
    };
    let total = text.lines().count();
    let mut diff = String::new();
    for line in text.lines().take(MAX_LINES) {
        diff.push('+');
        diff.push_str(line);
        diff.push('\n');
    }
    Ok(FilePreview { kind: "text".into(), diff, lines: total, truncated: total > MAX_LINES, size })
    })
    .await
}

fn working_file_diff_inner(path: &str, file: &str, staged: bool, original_path: Option<&str>) -> Result<String, String> {
    let mut paths = vec![file.to_string()];
    if staged {
        if let Some(original) = original_path.filter(|original| *original != file) {
            paths.push(original.to_string());
        }
    }
    validate_working_paths(&paths)?;
    let mut args = vec!["--literal-pathspecs", "--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv"];
    if staged { args.push("--cached"); }
    args.push("--");
    args.extend(paths.iter().map(String::as_str));
    run_git(path, &args)
}

/// Staged: HEAD → index (also valid on an unborn branch). Unstaged: index → work.
#[tauri::command]
pub async fn working_file_diff(
    path: String, file: String, staged: bool, original_path: Option<String>,
) -> Result<String, String> {
    run_blocking(move || working_file_diff_inner(&path, &file, staged, original_path.as_deref())).await
}

/// Test a GitHub / GitHub Enterprise connection via `GET {api}/user`. `url` is
/// the instance root (blank/`github.com` → api.github.com; a GHE host → `{host}/api/v3`).
#[tauri::command]
pub async fn github_test(url: String, token: String) -> Result<String, String> {
    if token.trim().is_empty() {
        return Err("请填写访问令牌".into());
    }
    let base = url.trim().trim_end_matches('/');
    let api = if base.is_empty() || base.ends_with("github.com") {
        "https://api.github.com".to_string()
    } else if base.contains("api.github.com") {
        base.to_string()
    } else {
        format!("{}/api/v3", base)
    };
    let endpoint = format!("{}/user", api);
    let client = crate::network::client_builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(&endpoint)
        .header("Authorization", format!("Bearer {}", token.trim()))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "GitKit") // GitHub rejects requests with no User-Agent
        .send()
        .await
        .map_err(|e| format!("无法连接：{}", e))?;
    let status = resp.status();
    if status.is_success() {
        let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        let login = v.get("login").and_then(|x| x.as_str()).unwrap_or("");
        let name = v.get("name").and_then(|x| x.as_str()).unwrap_or("");
        Ok(if name.is_empty() { format!("@{}", login) } else { format!("{} (@{})", name, login) })
    } else if status.as_u16() == 401 {
        Err("认证失败：令牌无效或权限不足".into())
    } else if status.as_u16() == 404 {
        Err("接口未找到：请确认地址是 GitHub 实例根地址".into())
    } else {
        Err(format!("请求失败：HTTP {}", status.as_u16()))
    }
}

/// Test a self-hosted GitLab connection by calling `GET /api/v4/user` with the
/// personal access token. Runs in Rust (no browser CORS). Returns "name (@login)".
#[tauri::command]
pub async fn gitlab_test(url: String, token: String) -> Result<String, String> {
    let base = url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("请填写 GitLab 地址".into());
    }
    if token.trim().is_empty() {
        return Err("请填写访问令牌".into());
    }
    let api = format!("{}/api/v4/user", base);
    let client = crate::network::client_builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(&api)
        .header("PRIVATE-TOKEN", token.trim())
        .send()
        .await
        .map_err(|e| format!("无法连接：{}", e))?;
    let status = resp.status();
    if status.is_success() {
        let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        let name = v.get("name").and_then(|x| x.as_str()).unwrap_or("");
        let login = v.get("username").and_then(|x| x.as_str()).unwrap_or("");
        Ok(format!("{} (@{})", name, login))
    } else if status.as_u16() == 401 {
        Err("认证失败：令牌无效或权限不足".into())
    } else if status.as_u16() == 404 {
        Err("接口未找到：请确认地址是 GitLab 实例根地址".into())
    } else {
        Err(format!("请求失败：HTTP {}", status.as_u16()))
    }
}

/// Only return metadata; never forward arbitrary response fields (such as a token).
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct GitlabTokenInfo {
    name: Option<String>,
    scopes: Option<Vec<String>>,
    expires_at: Option<String>,
    active: Option<bool>,
    revoked: Option<bool>,
    #[serde(default)]
    expiry_known: bool,
    #[serde(default)]
    granular: bool,
}

fn parse_gitlab_token_info(value: serde_json::Value) -> Result<GitlabTokenInfo, String> {
    if !value.is_object() || value.get("id").and_then(|id| id.as_u64()).is_none() {
        return Err("GitLab 未返回有效的 Token 信息".into());
    }
    let expiry_known = value.get("expires_at").is_some();
    let granular = value.get("granular_scopes").and_then(|v| v.as_array())
        .is_some_and(|scopes| !scopes.is_empty());
    let mut info: GitlabTokenInfo = serde_json::from_value(value)
        .map_err(|_| "GitLab 返回的 Token 信息格式不受支持".to_string())?;
    info.expiry_known = expiry_known;
    info.granular = granular;
    Ok(info)
}

#[tauri::command]
pub async fn gitlab_token_info(url: String, token: String) -> Result<GitlabTokenInfo, String> {
    let base = url.trim().trim_end_matches('/');
    let parsed = reqwest::Url::parse(base).map_err(|_| "请填写完整的 GitLab 实例地址")?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none()
        || !parsed.username().is_empty() || parsed.password().is_some()
        || parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("请填写 http:// 或 https:// 开头的 GitLab 实例根地址".into());
    }
    if token.trim().is_empty() { return Err("请填写访问令牌".into()); }
    let client = crate::network::client_builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build().map_err(|_| "无法创建 GitLab 连接")?;
    let resp = client.get(format!("{base}/api/v4/personal_access_tokens/self"))
        .header("PRIVATE-TOKEN", token.trim()).send().await
        .map_err(|_| "无法读取 Token 信息，请检查网络或实例地址后重试")?;
    match resp.status().as_u16() {
        200 => parse_gitlab_token_info(resp.json().await
            .map_err(|_| "GitLab 返回的 Token 信息无法解析")?),
        401 => Err("无法认证 Token：可能已过期、被撤销或不支持此接口，请检测连接或更换令牌".into()),
        403 => Err("当前 Token 无权读取自身信息，无法确认有效期与权限".into()),
        404 => Err("此 GitLab 实例或令牌类型不支持 Token 信息查询，无法确认有效期与权限".into()),
        status => Err(format!("读取 Token 信息失败（HTTP {status}），请检查实例地址后重试")),
    }
}

#[cfg(test)]
mod gitlab_token_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn metadata_distinguishes_unknown_expiry_and_omits_secrets() {
        let missing = parse_gitlab_token_info(json!({"id": 1})).unwrap();
        assert!(!missing.expiry_known);
        assert!(missing.scopes.is_none());
        let unlimited = parse_gitlab_token_info(json!({
            "id": 1, "expires_at": null, "scopes": ["api"], "active": true,
            "token": "must-not-be-forwarded"
        })).unwrap();
        assert!(unlimited.expiry_known);
        assert!(unlimited.expires_at.is_none());
        assert!(!serde_json::to_string(&unlimited).unwrap().contains("must-not-be-forwarded"));
    }

    #[test]
    fn metadata_rejects_invalid_responses_and_identifies_granular_permissions() {
        for value in [json!({"message": "error"}), json!([]), json!({"id": 1, "scopes": "api"})] {
            assert!(parse_gitlab_token_info(value).is_err());
        }
        let info = parse_gitlab_token_info(json!({
            "id": 2, "granular_scopes": [{"permissions": ["read_job"]}]
        })).unwrap();
        assert!(info.granular);
    }

    #[test]
    fn token_info_rejects_invalid_addresses_before_sending_credentials() {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        for url in ["", "gitlab.example.com", "file:///tmp/test", "https://user:secret@example.com", "https://example.com?token=secret"] {
            assert!(runtime.block_on(gitlab_token_info(url.into(), "fixture".into())).is_err());
        }
    }
}

fn github_api_base(url: &str) -> String {
    let base = url.trim().trim_end_matches('/');
    if base.is_empty() || base == "https://github.com" {
        "https://api.github.com".to_string()
    } else if base == "https://api.github.com" {
        base.to_string()
    } else {
        format!("{}/api/v3", base)
    }
}

/// Open a URL in the user's default browser (cross-platform: macOS `open`,
/// Windows `cmd /C start`, other unix `xdg-open`).
pub(crate) fn open_in_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return command("open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("无法打开系统浏览器：{e}"));
    #[cfg(target_os = "windows")]
    return command("cmd")
        .args(["/C", "start", "", url])
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("无法打开系统浏览器：{e}"));
    #[cfg(all(unix, not(target_os = "macos")))]
    return command("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("无法打开系统浏览器：{e}"));

    #[allow(unreachable_code)]
    Err("当前系统不支持打开浏览器".into())
}

/// Construct a credential-free settings URL without sending a network request.
fn provider_token_settings_url(provider: &str, instance: &str, token_kind: Option<&str>) -> Result<String, String> {
    let invalid_address = || "实例地址无效，请使用不含账号、密码、参数或特殊字符的 HTTP(S) 地址".to_string();
    let base = match provider {
        "github" if instance.trim().is_empty() => "https://github.com",
        "github" => instance.trim(),
        "gitlab" if instance.trim().is_empty() => return Err("请先在设置中填写 GitLab 实例地址".into()),
        "gitlab" => instance.trim(),
        _ => return Err("不支持的代码托管平台".into()),
    };
    if instance.chars().any(char::is_control) || base.contains('\\') {
        return Err(invalid_address());
    }
    let authority = base.split_once("://").map(|(_, rest)| rest.split('/').next().unwrap_or("")).unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err(invalid_address());
    }
    let mut url = reqwest::Url::parse(base).map_err(|_| invalid_address())?;
    if !matches!(url.scheme(), "http" | "https")
        || !base.contains("://")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(invalid_address());
    }
    if provider == "github" && url.host_str() == Some("api.github.com") {
        url = reqwest::Url::parse("https://github.com").map_err(|_| invalid_address())?;
    }
    // The existing Windows browser launcher uses cmd /C start. Reject shell
    // syntax, including percent expansion, rather than forward unsafe input to it.
    // Percent-encoded/Unicode instance paths are deliberately unsupported here.
    if url.as_str().bytes().any(|byte| matches!(byte, b'%' | b'&' | b'|' | b'^' | b'<' | b'>' | b'"' | b'!' | b'(' | b')')) {
        return Err(invalid_address());
    }
    let suffix = match provider {
        "github" if token_kind == Some("fine_grained") => "/settings/personal-access-tokens",
        "github" => "/settings/tokens",
        "gitlab" => "/-/user_settings/personal_access_tokens",
        _ => unreachable!(),
    };
    let base_path = url.path().trim_end_matches('/');
    // The same Enterprise instance field accepts its REST API root for auth.
    let web_path = if provider == "github" {
        base_path.strip_suffix("/api/v3").unwrap_or(base_path)
    } else {
        base_path
    };
    let path = format!("{web_path}{suffix}");
    url.set_path(&path);
    Ok(url.into())
}

/// Open the provider's token management page; the API accepts no credential.
#[tauri::command]
pub async fn open_provider_token_settings(provider: String, url: String, token_kind: Option<String>) -> Result<String, String> {
    run_blocking(move || {
        let web_url = provider_token_settings_url(&provider, &url, token_kind.as_deref())?;
        open_in_browser(&web_url)?;
        Ok(web_url)
    })
    .await
}

#[cfg(test)]
mod provider_token_settings_tests {
    use super::provider_token_settings_url;

    #[test]
    fn github_default_and_token_kinds_select_the_management_page() {
        for kind in [None, Some("classic"), Some("oauth"), Some("unknown")] {
            assert_eq!(provider_token_settings_url("github", "", kind).unwrap(), "https://github.com/settings/tokens");
        }
        assert_eq!(provider_token_settings_url("github", "  ", Some("fine_grained")).unwrap(), "https://github.com/settings/personal-access-tokens");
        assert_eq!(provider_token_settings_url("github", "https://api.github.com/", None).unwrap(), "https://github.com/settings/tokens");
        assert_eq!(provider_token_settings_url("github", "https://api.github.com/api/v3", Some("fine_grained")).unwrap(), "https://github.com/settings/personal-access-tokens");
    }

    #[test]
    fn enterprise_and_gitlab_preserve_instance_subpaths_and_ports() {
        assert_eq!(provider_token_settings_url("github", " https://git.example.com:8443/enterprise/ ", None).unwrap(), "https://git.example.com:8443/enterprise/settings/tokens");
        assert_eq!(provider_token_settings_url("github", "http://localhost:3000/enterprise", Some("fine_grained")).unwrap(), "http://localhost:3000/enterprise/settings/personal-access-tokens");
        assert_eq!(provider_token_settings_url("github", "https://git.example.com/api/v3/", None).unwrap(), "https://git.example.com/settings/tokens");
        assert_eq!(provider_token_settings_url("github", "https://git.example.com/enterprise/api/v3", Some("fine_grained")).unwrap(), "https://git.example.com/enterprise/settings/personal-access-tokens");
        assert_eq!(provider_token_settings_url("gitlab", "https://gitlab.example.com/team/gitlab/", None).unwrap(), "https://gitlab.example.com/team/gitlab/-/user_settings/personal_access_tokens");
        assert_eq!(provider_token_settings_url("gitlab", "https://gitlab.example.com/api/v3", None).unwrap(), "https://gitlab.example.com/api/v3/-/user_settings/personal_access_tokens");
        assert_eq!(provider_token_settings_url("gitlab", "http://[::1]:3000", None).unwrap(), "http://[::1]:3000/-/user_settings/personal_access_tokens");
    }

    #[test]
    fn invalid_inputs_are_rejected_without_echoing_them() {
        for input in [
            "https://user:fixture-secret@example.com", "https://fixture-secret@example.com",
            "https://@example.com/fixture-secret", "https:///example.com/fixture-secret",
            "https://example.com?token=fixture-secret", "https://example.com/#fixture-secret",
            "https://", "https://bad host/fixture-secret", "https://example.com:invalid/fixture-secret",
            "file:///fixture-secret", "ssh://example.com/fixture-secret", "example.com/fixture-secret",
            "https://example.com/fixture-secret\n", "https://example.com\\fixture-secret",
        ] {
            let error = provider_token_settings_url("github", input, None).unwrap_err();
            assert!(!error.contains("fixture-secret"));
            assert!(!error.contains(input));
        }
        assert!(provider_token_settings_url("gitlab", "", None).is_err());
        assert!(provider_token_settings_url("unsupported", "https://example.com", None).is_err());
    }

    #[test]
    fn windows_shell_characters_and_percent_expansion_are_never_forwarded() {
        for input in [
            "https://example.com/a&calc", "https://example.com/a|calc", "https://example.com/a^calc",
            "https://example.com/a<calc", "https://example.com/a>calc", "https://example.com/a\"calc",
            "https://example.com/a!calc", "https://example.com/a(calc)", "https://example.com/%PATH%",
            "https://example.com/a%26calc", "https://example.com/a%20b", "https://example.com/中文",
        ] {
            assert!(provider_token_settings_url("gitlab", input, None).is_err(), "{input}");
        }
    }
}

/// Convert the common Git remote forms into a credential-free repository web
/// URL. Supports HTTPS, ssh://, git://, and scp-style SSH remotes.
pub(crate) fn remote_web_url(remote: &str) -> Option<String> {
    fn build(host: &str, path: &str, keep_port: bool) -> Option<String> {
        let host = host.rsplit('@').next()?.trim();
        let host = if keep_port {
            host
        } else {
            host.split(':').next()?
        };
        let path = path.split(['?', '#']).next()?.trim_matches('/');
        let path = path.strip_suffix(".git").unwrap_or(path);
        if host.is_empty()
            || path.is_empty()
            || host.chars().any(char::is_whitespace)
            || path.chars().any(char::is_whitespace)
            || path.contains('\\')
        {
            return None;
        }
        Some(format!("https://{host}/{path}"))
    }

    let remote = remote.trim();
    if let Some(rest) = remote.strip_prefix("https://") {
        let (host, path) = rest.split_once('/')?;
        return build(host, path, true);
    }
    if let Some(rest) = remote.strip_prefix("http://") {
        let (host, path) = rest.split_once('/')?;
        return build(host, path, true).map(|url| url.replacen("https://", "http://", 1));
    }
    if let Some(rest) = remote
        .strip_prefix("ssh://")
        .or_else(|| remote.strip_prefix("git://"))
    {
        let (host, path) = rest.split_once('/')?;
        return build(host, path, false);
    }
    let without_user = remote.rsplit('@').next()?;
    let (host, path) = without_user.split_once(':')?;
    build(host, path, false)
}

/// Open the repository's origin (or first web-compatible remote) in the
/// system browser. Parsing happens locally; no network request is made here.
#[tauri::command]
pub async fn open_repository_remote(path: String) -> Result<String, String> {
    run_blocking(move || {
        let output = run_git(&path, &["remote", "-v"])?;
        let mut origin = None;
        let mut fallback = None;
        for line in output.lines() {
            let mut fields = line.split_whitespace();
            let name = fields.next().unwrap_or("");
            let remote = fields.next().unwrap_or("");
            let Some(web_url) = remote_web_url(remote) else {
                continue;
            };
            if name == "origin" {
                origin.get_or_insert(web_url);
            } else {
                fallback.get_or_insert(web_url);
            }
        }
        let web_url = origin
            .or(fallback)
            .ok_or_else(|| "未找到可在浏览器中打开的远程仓库地址".to_string())?;
        open_in_browser(&web_url)?;
        Ok(web_url)
    })
    .await
}

fn platform_transport<'a>(
    client: &'a reqwest::Client,
    token: &'a str,
    use_glab: Option<bool>,
) -> platform_request::Transport<'a> {
    if use_glab == Some(true) {
        platform_request::Transport::Glab
    } else {
        platform_request::Transport::Http { client, token }
    }
}

/// Look up the platform default branch and the open pull/merge requests whose
/// source is `source` in the remote's own repository (forks are excluded).
/// `Err` = lookup failed; `Ok` with empty `requests` = no request exists.
#[tauri::command]
pub async fn lookup_branch_request(
    provider: String,
    instance_url: String,
    remote_url: String,
    gh_account: Option<GhAccount>,
    source: String,
    use_glab: Option<bool>,
) -> Result<platform_request::BranchRequestLookup, String> {
    let target = platform_request::resolve_target(&provider, &instance_url, &remote_url)?;
    let client = platform_request::http_client()?;
    let token = match gh_account {
        Some(account) if provider == "github" => account.credential(&instance_url).await?,
        _ => String::new(),
    };
    platform_request::lookup(&platform_transport(&client, &token, use_glab), &target, &source).await
}

/// Create a merge/pull request on the remote. Returns the created request's
/// identity; the caller decides whether to open it.
#[tauri::command]
pub async fn create_pull_request(
    provider: String,     // "gitlab" | "github"
    instance_url: String, // configured instance root (may be empty for github.com)
    remote_url: String,   // origin URL, to parse the project path
    gh_account: Option<GhAccount>,
    source: String,
    target: String,
    title: String,
    description: String,
    use_glab: Option<bool>,
) -> Result<platform_request::PlatformRequest, String> {
    let repo = platform_request::resolve_target(&provider, &instance_url, &remote_url)?;
    let client = platform_request::http_client()?;
    let token = match gh_account {
        Some(account) if provider == "github" => account.credential(&instance_url).await?,
        _ => String::new(),
    };
    platform_request::create(
        &platform_transport(&client, &token, use_glab),
        &repo,
        &source,
        &target,
        &title,
        &description,
    )
    .await
}

/// Open a pull/merge request web URL that belongs to the configured instance.
#[tauri::command]
pub async fn open_platform_request(url: String, instance_url: String, provider: String) -> Result<String, String> {
    run_blocking(move || {
        let url = platform_request::browser_url(&url, &instance_url, &provider)?;
        open_in_browser(&url)?;
        Ok(url)
    })
    .await
}

#[derive(Serialize)]
pub struct CreatedRepo {
    pub clone_url: String,
    pub html_url: String,
    pub full_name: String,
}

/// Create a repository on GitHub / GitHub Enterprise under the token's account
/// (`POST {api}/user/repos`) and return its URLs. Bootstraps a remote for a
/// local-only repo; the caller then wires it as `origin` and pushes.
#[tauri::command]
pub async fn github_create_repo(
    instance_url: String,
    gh_account: GhAccount,
    name: String,
    private: bool,
    description: String,
) -> Result<CreatedRepo, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("仓库名称不能为空".into());
    }
    let token = gh_account.credential(&instance_url).await?;
    let endpoint = format!("{}/user/repos", github_api_base(&instance_url));
    let body = serde_json::json!({
        "name": name,
        "private": private,
        "description": description.trim(),
        "auto_init": false,
    });
    let client = crate::network::client_builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(&endpoint)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "GitKit")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败：{}", e))?;
    let status = resp.status();
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if status.is_success() {
        Ok(CreatedRepo {
            clone_url: v.get("clone_url").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            html_url: v.get("html_url").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            full_name: v.get("full_name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        })
    } else if status.as_u16() == 401 {
        Err("请检查 gh 登录状态和网络连接".into())
    } else {
        let msg = v.get("message").and_then(|x| x.as_str()).unwrap_or("创建失败");
        // 422 usually carries a more specific reason (e.g. name already exists).
        let extra = v
            .get("errors")
            .and_then(|e| e.as_array())
            .and_then(|a| a.first())
            .and_then(|e| e.get("message").and_then(|m| m.as_str()));
        Err(match extra {
            Some(x) => format!("GitHub：{}（{}）", msg, x),
            None => format!("GitHub：{}", msg),
        })
    }
}

/// Create an empty project in the CLI account's personal GitLab namespace.
#[tauri::command]
pub async fn gitlab_create_repo(
    instance_url: String,
    name: String,
    private: bool,
    description: String,
) -> Result<CreatedRepo, String> {
    if name.trim().is_empty() { return Err("仓库名称不能为空".into()); }
    let base = crate::glab::cli_endpoint(&instance_url)?;
    let credential = crate::glab::credential(&base).await?;
    gitlab_create_project(&base, &credential, &name, private, &description).await
}

async fn gitlab_create_project(
    base: &reqwest::Url, credential: &reqwest::header::HeaderValue,
    name: &str, private: bool, description: &str,
) -> Result<CreatedRepo, String> {
    let name = name.trim();
    let response = crate::glab::request(base, "projects", Some(serde_json::json!({
        "name": name, "path": name, "description": description.trim(),
        "visibility": if private { "private" } else { "public" },
        "initialize_with_readme": false,
    })), credential).await?;
    let status = response.status();
    if status.is_redirection() {
        return Err("GitLab 地址发生重定向，请更新实例或仓库地址后重试".into());
    }
    let value: serde_json::Value = response.json().await.map_err(|_| "无法读取 glab 响应")?;
    if !status.is_success() {
        let detail = value.get("message").or_else(|| value.get("error"))
            .map(|message| message.as_str().map(str::to_owned).unwrap_or_else(|| message.to_string()))
            .unwrap_or_else(|| format!("HTTP {status}"));
        let sensitive = credential.to_str().map_err(|_| "无法读取 glab 响应")?;
        return Err(format!("GitLab：{}", detail.replace(sensitive, "••••")));
    }
    let clone_url = value.get("http_url_to_repo").and_then(|v| v.as_str()).unwrap_or("");
    let html_url = value.get("web_url").and_then(|v| v.as_str()).unwrap_or("");
    if clone_url.is_empty() || html_url.is_empty() {
        return Err("仓库已创建，但服务未返回有效的仓库地址，请到对应平台检查。".into());
    }
    Ok(CreatedRepo {
        clone_url: clone_url.into(), html_url: html_url.into(),
        full_name: value.get("path_with_namespace").and_then(|v| v.as_str()).unwrap_or(name).into(),
    })
}

/// Add a remote (`git remote add <name> <url>`) to a local repo.
#[tauri::command]
pub async fn git_remote_add(path: String, name: String, url: String) -> Result<(), String> {
    run_blocking(move || run_git(&path, &["remote", "add", &name, &url]).map(|_| ())).await
}

/// One streamed progress update from a running `git clone`, pushed to the
/// frontend over a channel. `percent` is `None` for lines that carry no
/// percentage (e.g. "Cloning into …", "remote: Enumerating objects: 1234").
#[derive(Clone, Serialize)]
pub struct CloneProgress {
    pub phase: String,        // short Chinese label for the current step
    pub percent: Option<u32>, // 0..=100 within the current step
    pub raw: String,          // the raw git line, for a detail readout
}

/// The directory name `git clone` would create for a URL: the last path segment
/// with a trailing ".git" stripped. Handles https ("https://host/group/repo.git")
/// and scp-style ssh ("git@host:group/repo.git"); falls back to "repo".
fn repo_name_from_url(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    let last = trimmed.rsplit(|c| c == '/' || c == ':').next().unwrap_or("");
    let name = last.strip_suffix(".git").unwrap_or(last).trim();
    if name.is_empty() {
        "repo".to_string()
    } else {
        name.to_string()
    }
}

/// Map a `git --progress` line (clone/fetch/pull share the same transfer phases)
/// to a short Chinese phase label. `fallback` is used for lines that carry no
/// recognizable phase (e.g. "From github.com:…") — clone passes "克隆中", fetch
/// "获取中", etc.
fn transfer_phase_label(line: &str, fallback: &str) -> String {
    let label = if line.contains("Receiving objects") {
        "接收对象"
    } else if line.contains("Resolving deltas") {
        "处理增量"
    } else if line.contains("Compressing objects") {
        "压缩对象"
    } else if line.contains("Counting objects") {
        "统计对象"
    } else if line.contains("Enumerating objects") {
        "枚举对象"
    } else if line.contains("Updating files") || line.contains("Checking out files") {
        "检出文件"
    } else if line.starts_with("Cloning") {
        "准备克隆"
    } else {
        fallback
    };
    label.to_string()
}

/// Extract the first "NN%" percentage from a git progress line, if present.
fn parse_clone_percent(line: &str) -> Option<u32> {
    let bytes = line.as_bytes();
    let pct = line.find('%')?;
    let mut start = pct;
    while start > 0 && bytes[start - 1].is_ascii_digit() {
        start -= 1;
    }
    if start == pct {
        return None;
    }
    line[start..pct].parse::<u32>().ok().map(|p| p.min(100))
}

/// One streamed progress update from a running fetch/pull, pushed to the
/// frontend over a channel. Same shape as `CloneProgress`; kept separate so the
/// two transfer flows can carry different phase vocabularies without coupling.
#[derive(Clone, Serialize)]
pub struct GitProgress {
    pub phase: String,        // short Chinese label for the current step
    pub percent: Option<u32>, // 0..=100 within the current step
    pub raw: String,          // the raw git line, for a detail readout
}

/// Run one command within the operation, splitting Git's CR/LF progress stream.
fn run_git_streaming(
    repo: &str,
    args: &[&str],
    gh_account: Option<&GhAccount>,
    fallback_phase: &str,
    on_progress: &tauri::ipc::Channel<GitProgress>,
    operation: &GitOperation,
) -> Result<(), String> {
    let mut buf = Vec::new();
    let emit = |line: &[u8]| {
        let line = String::from_utf8_lossy(line).trim().to_string();
        if !line.is_empty() {
            let _ = on_progress.send(GitProgress {
                phase: transfer_phase_label(&line, fallback_phase),
                percent: parse_clone_percent(&line),
                raw: line,
            });
        }
    };
    let (status, _, errors) = operation.run(git_auth_command(repo, args, gh_account), |bytes| {
        for &byte in bytes {
            if byte == b'\r' || byte == b'\n' {
                emit(&buf);
                buf.clear();
            } else {
                buf.push(byte);
            }
        }
    })?;
    emit(&buf);
    if !status.success() {
        let lines: Vec<_> = errors.split(['\r', '\n']).map(str::trim).filter(|l| !l.is_empty()).collect();
        let message = lines.iter().rev().find(|l| l.contains("fatal") || l.contains("error"))
            .or_else(|| lines.last()).copied().unwrap_or("操作失败");
        return Err(message.to_string());
    }
    Ok(())
}

/// Cancel the whole operation, including helpers and gaps between sync steps.
#[tauri::command]
pub async fn git_cancel(cancels: tauri::State<'_, CancelState>, op_id: String) -> Result<(), String> {
    let cancels = cancels.inner().clone();
    run_blocking(move || cancels.cancel(&op_id)).await
}

/// Clone `url` into a NEW subdirectory of `dest` (the parent folder the user
/// picked), streaming git's progress to the frontend via the `on_progress`
/// channel. Returns the absolute path of the cloned repository on success.
///
/// `token` (optional) is fed to HTTP(S) auth as `oauth2:<token>` via a one-shot
/// credential helper — the same mechanism as fetch/pull/push; SSH URLs use the
/// user's existing keys. `GIT_TERMINAL_PROMPT=0` makes auth failures fail fast
/// instead of hanging on an interactive prompt.
#[tauri::command]
pub async fn git_clone(
    url: String,
    dest: String,
    token: Option<String>,
    gh_account: Option<GhAccount>,
    glab_instance: Option<String>,
    on_progress: tauri::ipc::Channel<CloneProgress>,
) -> Result<String, String> {
    run_blocking(move || {
        let url = url.trim().to_string();
        if url.is_empty() {
            return Err("请填写仓库地址".into());
        }
        let parent = std::path::Path::new(dest.trim());
        if dest.trim().is_empty() || !parent.is_dir() {
            return Err("请选择一个有效的目标文件夹".into());
        }
        let target = parent.join(repo_name_from_url(&url));
        if target.exists() {
            return Err(format!("目标已存在，请换个位置或先删除：{}", target.display()));
        }
        let target_str = target.to_string_lossy().to_string();

        let mut cmd = command("git");
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        cmd.env("PATH", augmented_path());
        if let Some(instance) = glab_instance {
            crate::glab::configure_clone_helper(&mut cmd, &url, &instance)?;
        } else if let Some(account) = gh_account {
            account.configure_git(&mut cmd);
        } else if let Some(token) = token.filter(|t| !t.is_empty()) {
            let origin = reqwest::Url::parse(&url).ok()
                .filter(|url| matches!(url.scheme(), "http" | "https") && url.host_str().is_some_and(|host| !host.contains('*')))
                .ok_or("请填写仓库地址")?.origin().ascii_serialization();
            cmd.env("GITKIT_GL_TOKEN", token);
            cmd.arg("-c").arg(format!("credential.{origin}.helper="))
                .arg("-c").arg(format!("http.{origin}.followRedirects=false"))
                .arg("-c").arg(format!(r#"credential.{origin}.helper=!f() {{ test "$1" = get || return 0; printf 'username=oauth2\npassword=%s\n' "$GITKIT_GL_TOKEN"; }}; f"#));
        }
        cmd.args(["clone", "--progress", &url, &target_str]);
        cmd.stdout(std::process::Stdio::null());
        cmd.stderr(std::process::Stdio::piped());

        let mut child = cmd.spawn().map_err(|e| format!("无法执行 git：{e}"))?;
        let stderr = child.stderr.take().ok_or("无法读取 git 输出")?;
        let mut reader = std::io::BufReader::new(stderr);

        let _ = on_progress.send(CloneProgress {
            phase: "准备克隆".into(),
            percent: None,
            raw: format!("克隆 {url}"),
        });

        // git emits progress with '\r' (in-place refresh) and '\n' (new line), so
        // split on either. Read a byte at a time — the BufReader buffers the actual
        // syscalls, so this isn't a per-byte read on the pipe.
        let mut buf: Vec<u8> = Vec::new();
        let mut byte = [0u8; 1];
        let mut tail: Vec<String> = Vec::new(); // recent lines, for an error message
        loop {
            match std::io::Read::read(&mut reader, &mut byte) {
                Ok(0) => break,
                Ok(_) => {
                    let c = byte[0];
                    if c == b'\r' || c == b'\n' {
                        if !buf.is_empty() {
                            let line = String::from_utf8_lossy(&buf).trim().to_string();
                            buf.clear();
                            if !line.is_empty() {
                                let _ = on_progress.send(CloneProgress {
                                    phase: transfer_phase_label(&line, "克隆中"),
                                    percent: parse_clone_percent(&line),
                                    raw: line.clone(),
                                });
                                tail.push(line);
                                if tail.len() > 10 {
                                    tail.remove(0);
                                }
                            }
                        }
                    } else {
                        buf.push(c);
                    }
                }
                Err(_) => break,
            }
        }

        let status = child.wait().map_err(|e| format!("git 执行失败：{e}"))?;
        if !status.success() {
            // Prefer a fatal/error line; otherwise the last thing git printed.
            let msg = tail
                .iter()
                .rev()
                .find(|l| l.contains("fatal") || l.contains("error"))
                .cloned()
                .or_else(|| tail.last().cloned())
                .unwrap_or_else(|| "克隆失败".into());
            return Err(msg);
        }

        let _ = on_progress.send(CloneProgress {
            phase: "完成".into(),
            percent: Some(100),
            raw: "克隆完成".into(),
        });
        Ok(target_str)
    })
    .await
}

/// Both sidebar projects and the working pane retain the same OS watcher.
/// Releasing one owner must not stop the other owner's notifications.
#[derive(Clone, Default)]
pub struct WatchState(Arc<Mutex<WatchRegistry<RepoWatcher>>>, Arc<Mutex<WorkingWatchIntents>>);

struct RepoWatcher {
    _watcher: RecommendedWatcher,
    roots: RepoWatchRoots,
    instance: Arc<()>,
}

#[derive(Default)]
struct WorkingWatchIntents {
    next_revision: u64,
    pending: HashMap<String, (u64, bool)>,
}

impl WorkingWatchIntents {
    fn request(&mut self, path: &str, enabled: bool) -> u64 {
        self.next_revision += 1;
        self.pending.insert(path.to_string(), (self.next_revision, enabled));
        self.next_revision
    }

    fn finish(&mut self, path: &str, revision: u64) {
        if self.pending.get(path).is_some_and(|(current, _)| *current == revision) { self.pending.remove(path); }
    }
}

struct OwnedWatch<W> {
    _watcher: W,
    working: bool,
    project: bool,
}

struct WatchRegistry<W> {
    entries: HashMap<String, OwnedWatch<W>>,
    project_revision: Option<u64>,
    project_requested_paths: HashSet<String>,
    failed_paths: Vec<String>,
}

impl<W> Default for WatchRegistry<W> {
    fn default() -> Self {
        Self { entries: HashMap::new(), project_revision: None, project_requested_paths: HashSet::new(), failed_paths: Vec::new() }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectWatchResult {
    pub failed_paths: Vec<String>,
    pub revision: u64,
}

impl<W> WatchRegistry<W> {
    fn acquire_working(&mut self, path: String, create: impl FnOnce(&str) -> Result<W, String>) -> Result<(), String> {
        if let Some(entry) = self.entries.get_mut(&path) {
            entry.working = true;
        } else {
            let watcher = create(&path)?;
            self.entries.insert(path, OwnedWatch { _watcher: watcher, working: true, project: false });
        }
        Ok(())
    }

    fn release_working(&mut self, path: &str) {
        if let Some(entry) = self.entries.get_mut(path) { entry.working = false; }
        self.entries.retain(|_, entry| entry.working || entry.project);
    }

    fn suspend_projects(&mut self) {
        for entry in self.entries.values_mut() { entry.project = false; }
        self.entries.retain(|_, entry| entry.working);
        // Native blur may arrive before the WebView's background configuration.
        // Report the uncovered foreground cohort until a newer request resumes
        // it or explicitly disables it, including in stale configure responses.
        self.failed_paths = self.project_requested_paths.iter().cloned().collect();
        self.failed_paths.sort();
    }

    fn replace_owned_if(
        &mut self,
        path: &str,
        matches: impl FnOnce(&W) -> bool,
        create: impl FnOnce() -> Result<W, String>,
    ) -> Result<bool, String> {
        let Some(entry) = self.entries.get_mut(path) else { return Ok(false); };
        if !(entry.working || entry.project) || !matches(&entry._watcher) { return Ok(false); }
        // Keep owners and the old watch if creation fails. Only a successful
        // replacement drops the old OS registration.
        entry._watcher = create()?;
        Ok(true)
    }

    fn configure_projects(
        &mut self,
        paths: Vec<String>,
        foreground: bool,
        available: bool,
        revision: u64,
        mut create: impl FnMut(&str) -> Result<W, String>,
    ) -> ProjectWatchResult {
        if self.project_revision.is_some_and(|current| revision <= current) {
            return ProjectWatchResult { failed_paths: self.failed_paths.clone(), revision: self.project_revision.unwrap() };
        }
        self.project_revision = Some(revision);
        self.project_requested_paths = if foreground { paths.into_iter().collect() } else { HashSet::new() };
        let desired = if available { self.project_requested_paths.clone() } else { HashSet::new() };
        for (path, entry) in &mut self.entries { entry.project = desired.contains(path); }
        self.entries.retain(|_, entry| entry.working || entry.project);
        let mut ordered: Vec<String> = desired.into_iter().collect();
        ordered.sort();
        self.failed_paths = if available { Vec::new() } else { self.project_requested_paths.iter().cloned().collect() };
        for path in ordered {
            if self.entries.contains_key(&path) { continue; }
            match create(&path) {
                Ok(watcher) => { self.entries.insert(path, OwnedWatch { _watcher: watcher, working: false, project: true }); }
                Err(_) => self.failed_paths.push(path),
            }
        }
        self.failed_paths.sort();
        ProjectWatchResult { failed_paths: self.failed_paths.clone(), revision }
    }
}

/// start/stop can reach blocking workers in a different order during a rapid
/// pane switch. Record the intent before spawning, and discard late acquires.
fn apply_working_watch_request<W>(
    registry: &mut WatchRegistry<W>,
    intents: &Mutex<WorkingWatchIntents>,
    path: String,
    revision: u64,
    create: impl FnOnce(&str) -> Result<W, String>,
) -> Result<(), String> {
    let enabled = {
        let intents = intents.lock().map_err(|error| error.to_string())?;
        match intents.pending.get(&path) {
            Some((current, enabled)) if *current == revision => *enabled,
            _ => return Ok(()),
        }
    };
    let result = if enabled { registry.acquire_working(path.clone(), create) } else {
        registry.release_working(&path);
        Ok(())
    };
    let mut intents = intents.lock().map_err(|error| error.to_string())?;
    if intents.pending.get(&path).is_some_and(|(_, enabled)| !enabled) {
        registry.release_working(&path);
    }
    intents.finish(&path, revision);
    result
}

const WATCH_PATH_LIMIT: usize = 256;

#[derive(Default)]
struct WatchBatch {
    paths: HashSet<String>,
    full: bool,
    refresh_roots: bool,
    history: bool,
}

#[derive(Clone, Serialize)]
struct WorkingTreeChanged {
    path: String,
    paths: Vec<String>,
    full: bool,
    history: bool,
}

fn path_in_git(p: &std::path::Path) -> bool {
    p.components().any(|component| component.as_os_str() == ".git")
}

fn git_relative_path(p: &std::path::Path) -> String {
    p.components()
        .map(|component| component.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/")
}

fn watch_event_changes_files(kind: &notify::EventKind) -> bool {
    match kind {
        // inotify also reports OPEN for our read-only Git probes. Treating a
        // read as a change would make status reads trigger another status read.
        notify::EventKind::Access(notify::event::AccessKind::Close(notify::event::AccessMode::Write)) => true,
        notify::EventKind::Access(_) => false,
        _ => true,
    }
}

/// Working-tree writes always affect status. Inside `.git`, only metadata that
/// can change the visible working state is relevant; objects, logs and lock
/// files are intentionally ignored to avoid event storms during fetches.
fn path_triggers_status(p: &std::path::Path) -> bool {
    let mut components = p.components();
    while let Some(component) = components.next() {
        if component.as_os_str() != ".git" {
            continue;
        }
        let Some(first) = components.next().map(|item| item.as_os_str()) else {
            // Creating/replacing the .git directory or a linked-worktree .git
            // file changes the project's initialized state.
            return true;
        };
        return first == "index"
            || first == "HEAD"
            || first == "packed-refs"
            || first == "refs"
            || first == "config"
            || local_merge::is_operation_metadata(first)
            || (first == "info"
                && components.next().is_some_and(|item| item.as_os_str() == "exclude"));
    }
    true
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct WatchGitRoots {
    git_dir: std::path::PathBuf,
    common_dir: std::path::PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RepoWatchRoots {
    repo: std::path::PathBuf,
    git: Option<WatchGitRoots>,
}

impl RepoWatchRoots {
    fn resolve(path: &str) -> Result<Self, String> {
        let (repo, initialized) = project_status::probe_project_directory(path)?;
        let git = if initialized { Some(WatchGitRoots::resolve(&repo.to_string_lossy())?) } else { None };
        Ok(Self { repo, git })
    }

    fn pointer_changed(&self, event_path: &std::path::Path) -> bool {
        let pointer = self.repo.join(".git");
        event_path == pointer || (self.git.is_none() && event_path.starts_with(pointer))
    }
}

impl WatchGitRoots {
    fn resolve(path: &str) -> Result<Self, String> {
        let output = run_git(path, &["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"])?;
        let mut directories = output.lines();
        let mut resolve = || -> Result<std::path::PathBuf, String> {
            let output = directories.next().ok_or("无法读取暂存区快照")?;
            let directory = std::path::PathBuf::from(output.trim());
            let absolute = if directory.is_absolute() { directory } else { std::path::Path::new(path).join(directory) };
            std::fs::canonicalize(absolute).map_err(|e| e.to_string())
        };
        Ok(Self { git_dir: resolve()?, common_dir: resolve()? })
    }

    fn is_metadata(&self, path: &std::path::Path) -> bool {
        path.starts_with(&self.git_dir) || path.starts_with(&self.common_dir)
    }

    fn triggers_status(&self, path: &std::path::Path) -> bool {
        let relative = path.strip_prefix(&self.git_dir)
            .or_else(|_| path.strip_prefix(&self.common_dir));
        let Ok(relative) = relative else { return path_triggers_status(path); };
        // Dropping an older stash rewrites its reflog without moving the tip.
        if relative == std::path::Path::new("logs/refs/stash") { return true; }
        let mut parts = relative.components();
        let Some(first) = parts.next().map(|part| part.as_os_str()) else { return true; };
        first == "index" || first == "HEAD" || first == "packed-refs" || first == "refs"
            || first == "config" || first == "shallow" || first == "config.worktree"
            || local_merge::is_operation_metadata(first)
            || (first == "info" && parts.next().is_some_and(|part| part.as_os_str() == "exclude"))
    }

    fn changes_history(&self, path: &std::path::Path) -> bool {
        let Ok(relative) = path.strip_prefix(&self.git_dir).or_else(|_| path.strip_prefix(&self.common_dir)) else {
            return false;
        };
        if relative.starts_with("refs") {
            return !relative.extension().is_some_and(|ext| ext == "lock");
        }
        ["HEAD", "packed-refs", "config", "config.worktree", "shallow", "logs/refs/stash"].iter()
            .any(|name| relative == std::path::Path::new(name))
    }

    fn external_watch_dirs(&self, repo: &std::path::Path) -> Vec<std::path::PathBuf> {
        let mut directories = Vec::new();
        for directory in [&self.common_dir, &self.git_dir] {
            if !directory.starts_with(repo) && !directories.iter().any(|watched: &std::path::PathBuf| directory.starts_with(watched)) {
                directories.push(directory.clone());
            }
        }
        directories
    }
}

/// One shared watcher factory: ownership changes do not duplicate callbacks or
/// change the existing coalesced working-tree event contract.
fn create_repo_watcher(app: tauri::AppHandle, path: &str) -> Result<RepoWatcher, String> {
    create_repo_watcher_at(app, path, RepoWatchRoots::resolve(path)?)
}

fn create_repo_watcher_at(app: tauri::AppHandle, path: &str, watch_roots: RepoWatchRoots) -> Result<RepoWatcher, String> {
    let repo_root = watch_roots.repo.clone();
    let roots = watch_roots.git.clone();
    let external_watch_dirs = roots.as_ref().map(|roots| roots.external_watch_dirs(&repo_root)).unwrap_or_default();
    let repo = path.to_string();
    let watched_root = repo_root.clone();
    let pointer_roots = watch_roots.clone();
    let instance = Arc::new(());
    let callback_instance = Arc::clone(&instance);
    // `notify` can deliver several events for one editor save. Coalesce them
    // before crossing the Rust/WebView boundary so idle and burst CPU stay low.
    let emit_pending = Arc::new(AtomicBool::new(false));
    let batch = Arc::new(Mutex::new(WatchBatch::default()));
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if !ev.need_rescan() && !watch_event_changes_files(&ev.kind) { return; }
            let mut relevant = false;
            if let Ok(mut pending_batch) = batch.lock() {
                if ev.need_rescan() {
                    pending_batch.history = true;
                    relevant = true;
                    pending_batch.full = true;
                    pending_batch.paths.clear();
                }
                for event_path in ev.paths.iter().filter(|p| roots.as_ref().map_or_else(|| path_triggers_status(p), |roots| roots.triggers_status(p))) {
                    relevant = true;
                    if pointer_roots.pointer_changed(event_path) {
                        pending_batch.refresh_roots = true;
                        pending_batch.history = true;
                    }
                    pending_batch.history |= roots.as_ref().is_some_and(|roots| roots.changes_history(event_path));
                    if roots.as_ref().is_some_and(|roots| roots.is_metadata(event_path)) || path_in_git(event_path) {
                        pending_batch.full = true;
                        pending_batch.paths.clear();
                        continue;
                    }
                    if event_path.file_name().is_some_and(|name| {
                        name == ".gitignore" || name == ".gitmodules"
                    }) {
                        pending_batch.full = true;
                        pending_batch.paths.clear();
                        continue;
                    }
                    if pending_batch.full {
                        continue;
                    }
                    match event_path.strip_prefix(&watched_root) {
                        Ok(relative) if !relative.as_os_str().is_empty() => {
                            pending_batch.paths.insert(git_relative_path(relative));
                            if pending_batch.paths.len() > WATCH_PATH_LIMIT {
                                pending_batch.full = true;
                                pending_batch.paths.clear();
                            }
                        }
                        _ => {
                            pending_batch.full = true;
                            pending_batch.paths.clear();
                        }
                    }
                }
            }
            if relevant && !emit_pending.swap(true, Ordering::AcqRel) {
                let app = app.clone();
                let repo = repo.clone();
                let pending = Arc::clone(&emit_pending);
                let batch = Arc::clone(&batch);
                let instance = Arc::clone(&callback_instance);
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(120)).await;
                    let change = batch.lock().map(|mut current| {
                        // Release the scheduling slot while still holding the batch lock,
                        // so an arriving event always schedules another delivery.
                        pending.store(false, Ordering::Release);
                        std::mem::take(&mut *current)
                    }).unwrap_or_else(|_| WatchBatch { full: true, history: true, ..Default::default() });
                    if change.refresh_roots { refresh_repo_watch(&app, &repo, instance); }
                    let _ = app.emit(
                        "working-tree-changed",
                        WorkingTreeChanged { path: repo, paths: change.paths.into_iter().collect(), full: change.full, history: change.history },
                    );
                });
            }
        }
    })
    .map_err(|e| format!("无法创建文件监听：{e}"))?;
    watcher
        .watch(&repo_root, RecursiveMode::Recursive)
        .map_err(|e| format!("无法监听目录：{e}"))?;
    for directory in external_watch_dirs {
        watcher.watch(&directory, RecursiveMode::Recursive)
            .map_err(|e| format!("无法监听 Git 暂存区：{e}"))?;
    }
    Ok(RepoWatcher { _watcher: watcher, roots: watch_roots, instance })
}

/// A .git pointer can turn a previously plain folder into a linked worktree, or
/// move its external git-dir. Refresh only that owned watch, never on index/refs
/// writes; old queued callbacks cannot replace a newer watcher instance.
fn refresh_repo_watch(app: &tauri::AppHandle, path: &str, instance: Arc<()>) {
    use tauri::Manager;
    let state = app.state::<WatchState>();
    let registry = Arc::clone(&state.0);
    let intents = Arc::clone(&state.1);
    let app = app.clone();
    let path = path.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(mut registry) = registry.lock() else { return; };
        if !project_window_foreground(&app) { registry.suspend_projects(); }
        // A stop request may be waiting behind this worker. Respect its latest
        // intent before doing any Git or OS registration work.
        if intents.lock().ok().is_some_and(|intents| intents.pending.get(&path).is_some_and(|(_, enabled)| !enabled)) {
            registry.release_working(&path);
        }
        let Some(entry) = registry.entries.get(&path) else { return; };
        if !Arc::ptr_eq(&entry._watcher.instance, &instance) { return; }
        let Ok(roots) = RepoWatchRoots::resolve(&path) else { return; };
        if roots == entry._watcher.roots { return; }
        let _ = registry.replace_owned_if(&path,
            |watcher| Arc::ptr_eq(&watcher.instance, &instance),
            || create_repo_watcher_at(app.clone(), &path, roots));
        if !project_window_foreground(&app) { registry.suspend_projects(); }
        if intents.lock().ok().is_some_and(|intents| intents.pending.get(&path).is_some_and(|(_, enabled)| !enabled)) {
            registry.release_working(&path);
        }
    });
}

/// The working pane owns a watch independently of sidebar project ownership.
#[tauri::command]
pub async fn start_watch(app: tauri::AppHandle, state: tauri::State<'_, WatchState>, path: String) -> Result<(), String> {
    let registry = Arc::clone(&state.0);
    let intents = Arc::clone(&state.1);
    let revision = intents.lock().map_err(|error| error.to_string())?.request(&path, true);
    run_blocking(move || {
        let mut registry = registry.lock().map_err(|error| error.to_string())?;
        apply_working_watch_request(&mut registry, &intents, path, revision, |path| create_repo_watcher(app, path))
    }).await
}

#[tauri::command]
pub async fn stop_watch(state: tauri::State<'_, WatchState>, path: String) -> Result<(), String> {
    let registry = Arc::clone(&state.0);
    let intents = Arc::clone(&state.1);
    let revision = intents.lock().map_err(|error| error.to_string())?.request(&path, false);
    run_blocking(move || {
        let mut registry = registry.lock().map_err(|error| error.to_string())?;
        apply_working_watch_request(&mut registry, &intents, path, revision, |_| Err("监听请求已结束".into()))
    }).await
}

fn project_window_foreground(app: &tauri::AppHandle) -> bool {
    use tauri::Manager;
    app.get_webview_window("main").is_some_and(|window| {
        window.is_focused().unwrap_or(false) && window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true)
    })
}

/// Revision and owner mutations share one mutex. A late older foreground IPC
/// cannot reopen watches after a newer background configuration.
#[tauri::command]
pub async fn project_watch_configure(
    app: tauri::AppHandle,
    state: tauri::State<'_, WatchState>,
    paths: Vec<String>,
    foreground: bool,
    revision: u64,
) -> Result<ProjectWatchResult, String> {
    let registry = Arc::clone(&state.0);
    run_blocking(move || {
        let mut registry = registry.lock().map_err(|error| error.to_string())?;
        let available = project_window_foreground(&app);
        let mut result = registry.configure_projects(paths, foreground, available, revision, |path| {
            if !project_window_foreground(&app) { return Err("项目监听已暂停".into()); }
            create_repo_watcher(app.clone(), path)
        });
        // Focus can change while OS watchers are being installed. Native window
        // state is authoritative even when the WebView has already suspended.
        if !project_window_foreground(&app) { registry.suspend_projects(); }
        result.failed_paths = registry.failed_paths.clone();
        Ok(result)
    }).await
}

/// Called by native window events, without waiting for a suspended WebView.
pub fn suspend_project_watches(app: &tauri::AppHandle) {
    use tauri::Manager;
    let registry = Arc::clone(&app.state::<WatchState>().0);
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(mut registry) = registry.lock() {
            // An older blur worker may acquire this lock after focus and a new
            // configuration. It must not release the new foreground owners.
            if !project_window_foreground(&app) { registry.suspend_projects(); }
        }
    });
}

#[cfg(test)]
mod watch_tests {
    use super::{
        parse_commit_log, patch_id_candidates, path_triggers_status, remote_web_url, sort_commits_date_order,
        split_stash_subject, CommitInfo,
    };
    use std::path::Path;

    fn commit(hash: &str, parents: &[&str], timestamp: i64) -> CommitInfo {
        CommitInfo {
            hash: hash.into(),
            short_hash: hash.into(),
            parents: parents.iter().map(|parent| (*parent).into()).collect(),
            author_name: "Test".into(),
            author_email: "test@example.com".into(),
            date: "2026-09-14T00:00:00Z".into(),
            committer_date: "2026-09-14T00:00:00Z".into(),
            commit_timestamp: timestamp,
            patch_id: None,
            refs: Vec::new(),
            subject: hash.into(),
            body: String::new(),
            is_stash: false,
            stash_index: None,
            stash_branch: None,
            other_refs_only: false,
        }
    }

    #[test]
    fn patch_id_candidates_skip_stashes_merges_and_unique_subjects() {
        let mut same_a = commit("a", &["base"], 3);
        same_a.subject = " fix \u{feff}".into();
        let mut same_b = commit("b", &[], 2);
        same_b.subject = "fix".into();
        let mut merge = commit("m", &["a", "b"], 4);
        merge.subject = "fix".into();
        let mut stash = commit("s", &["a"], 5);
        stash.subject = "fix".into();
        stash.is_stash = true;
        let unique = commit("u", &["a"], 1);
        let commits = vec![merge, stash, same_a, same_b, unique];
        assert_eq!(patch_id_candidates(&commits), vec!["a", "b"]);
    }

    #[test]
    fn filters_git_churn_but_keeps_status_metadata() {
        assert!(path_triggers_status(Path::new("/repo/src/main.ts")));
        assert!(path_triggers_status(Path::new("/repo/.git/index")));
        assert!(path_triggers_status(Path::new("/repo/.git/HEAD")));
        assert!(path_triggers_status(Path::new("/repo/.git/refs/heads/main")));
        assert!(path_triggers_status(Path::new("/repo/.git/info/exclude")));
        assert!(path_triggers_status(Path::new("/repo/.git/config")));
        assert!(!path_triggers_status(Path::new("/repo/.git/objects/aa/bb")));
        assert!(!path_triggers_status(Path::new("/repo/.git/logs/HEAD")));
        assert!(!path_triggers_status(Path::new("/repo/.git/index.lock")));
    }

    #[test]
    fn converts_git_remotes_to_credential_free_web_urls() {
        assert_eq!(
            remote_web_url("git@github.com:openai/codex.git").as_deref(),
            Some("https://github.com/openai/codex")
        );
        assert_eq!(
            remote_web_url("ssh://git@gitlab.example.com:2222/team/app.git").as_deref(),
            Some("https://gitlab.example.com/team/app")
        );
        assert_eq!(
            remote_web_url("https://token@github.com/openai/codex.git?key=value").as_deref(),
            Some("https://github.com/openai/codex")
        );
        assert_eq!(remote_web_url("../local-repo"), None);
    }

    #[test]
    fn extracts_stash_branch_and_user_message() {
        assert_eq!(
            split_stash_subject("On flavor/first-app: 首页共享交互"),
            ("flavor/first-app".into(), "首页共享交互".into())
        );
        assert_eq!(
            split_stash_subject("WIP on main: a1b2c3d fix loading"),
            ("main".into(), "a1b2c3d fix loading".into())
        );
        assert_eq!(
            split_stash_subject("manual stash"),
            (String::new(), "manual stash".into())
        );
    }

    #[test]
    fn parses_commit_timestamp_without_shifting_refs_or_message() {
        let raw = "full\x1fshort\x1fparent\x1fTest\x1ftest@example.com\x1f2026-09-14T00:00:00Z\x1f2026-09-14T08:00:00+08:00\x1f1789344000\x1fHEAD -> main, tag: v1\x1fsubject\x1fbody\x1e";
        let commits = parse_commit_log(raw);

        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].commit_timestamp, 1_789_344_000);
        assert_eq!(commits[0].refs, ["HEAD -> main", "tag: v1"]);
        assert_eq!(commits[0].subject, "subject");
        assert_eq!(commits[0].body, "body");
    }

    #[test]
    fn date_order_never_places_a_parent_before_its_children() {
        let mut commits = vec![
            commit("child", &["parent"], 200),
            commit("parent", &[], 300),
            commit("unrelated", &[], 350),
            commit("older-stash", &["parent"], 400),
        ];

        sort_commits_date_order(&mut commits);

        assert_eq!(
            commits
                .iter()
                .map(|commit| commit.hash.as_str())
                .collect::<Vec<_>>(),
            ["older-stash", "unrelated", "child", "parent"],
        );
    }
}
